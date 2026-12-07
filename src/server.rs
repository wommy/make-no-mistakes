// Lightweight, low-memory pure-std HTTP/1.1 + SSE live DAG viewer server.

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, UNIX_EPOCH};

use notify::event::{AccessKind, AccessMode, ModifyKind};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::cli::ServerConfig;
use crate::layout::{compute_default_layout, now_ms, Graph, Layout, Layouts};
use crate::markdown::escape_html;
use crate::plan::{build_plan_state, GraphSummary, ViewNode};

const FALLBACK_INDEX_HTML: &str = include_str!("../web/index.html");
const FALLBACK_STYLE_CSS: &str = include_str!("../web/style.css");
const FALLBACK_CLIENT_JS: &str = include_str!("../web/client.js");
const FALLBACK_VIEWPORT_JS: &str = include_str!("../web/viewport.js");

const MAX_BODY_BYTES: usize = 32 * 1024 * 1024;
const DEBOUNCE_MS: u64 = 200;
const POLL_INTERVAL_MS: u64 = 2000;
const PING_INTERVAL_MS: u64 = 25_000;

fn is_web_asset_name(name: &str) -> bool {
    if name.is_empty()
        || name.starts_with('.')
        || name.contains('/')
        || name.contains('\\')
        || name.contains("..")
        || !name.bytes().all(|b| b.is_ascii_graphic())
    {
        return false;
    }
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".js") || lower.ends_with(".css") || lower.ends_with(".html")
}

fn asset_content_type(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if lower.ends_with(".js") {
        "text/javascript; charset=utf-8"
    } else {
        "text/html; charset=utf-8"
    }
}

fn fallback_asset(name: &str) -> Option<&'static [u8]> {
    match name {
        "index.html" => Some(FALLBACK_INDEX_HTML.as_bytes()),
        "style.css" => Some(FALLBACK_STYLE_CSS.as_bytes()),
        "client.js" => Some(FALLBACK_CLIENT_JS.as_bytes()),
        "viewport.js" => Some(FALLBACK_VIEWPORT_JS.as_bytes()),
        _ => None,
    }
}

fn sha256_bytes(bytes: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hasher.finalize().into()
}

/// Returns true only for filesystem events that may modify/create/remove/rename a file.
/// Ignores read-only `Access(Open)` / `Access(Close(Read))` (which Linux `inotify` emits
/// on every `open()`/`read()`, including our own `fs::read()`, `git`, and `rustc include_str!`)
/// as well as metadata-only `Modify(Metadata(_))` (`atime` updates).
fn is_mutation_event(kind: &EventKind) -> bool {
    matches!(
        kind,
        EventKind::Create(_)
            | EventKind::Modify(ModifyKind::Data(_) | ModifyKind::Name(_) | ModifyKind::Any)
            | EventKind::Remove(_)
            | EventKind::Access(AccessKind::Close(AccessMode::Write))
            | EventKind::Any
    )
}

struct CachedAsset {
    sig: (u128, u64),
    hash: [u8; 32],
    bytes: Vec<u8>,
}

struct WebAssets {
    dir: Option<PathBuf>,
    cache: Mutex<HashMap<String, CachedAsset>>,
}

impl WebAssets {
    fn new(dir: Option<PathBuf>) -> Arc<Self> {
        let assets = Arc::new(Self {
            dir,
            cache: Mutex::new(HashMap::new()),
        });
        assets.reload_all();
        assets
    }

    fn load(&self, name: &str) -> Option<Vec<u8>> {
        if !is_web_asset_name(name) {
            return None;
        }
        if let Some(ref dir) = self.dir {
            let path = dir.join(name);
            if let Some(sig) = file_sig(&path) {
                {
                    let cache = self.cache.lock().unwrap();
                    if let Some(entry) = cache.get(name) {
                        if entry.sig == sig {
                            return Some(entry.bytes.clone());
                        }
                    }
                }
                if let Ok(bytes) = fs::read(&path) {
                    let hash = sha256_bytes(&bytes);
                    let mut cache = self.cache.lock().unwrap();
                    cache.insert(
                        name.to_string(),
                        CachedAsset {
                            sig,
                            hash,
                            bytes: bytes.clone(),
                        },
                    );
                    return Some(bytes);
                }
                // Transient read failure during atomic save: serve last good cached copy if present.
                let cache = self.cache.lock().unwrap();
                if let Some(entry) = cache.get(name) {
                    return Some(entry.bytes.clone());
                }
            } else {
                // File removed from disk: drop stale cache entry before falling back.
                self.cache.lock().unwrap().remove(name);
            }
        }
        fallback_asset(name).map(|b| b.to_vec())
    }

    fn reload_all(&self) {
        let Some(ref dir) = self.dir else {
            return;
        };
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        let mut present = Vec::new();
        for entry in entries.flatten() {
            let Some(name) = entry.file_name().to_str().map(String::from) else {
                continue;
            };
            if !is_web_asset_name(&name) {
                continue;
            }
            let path = entry.path();
            if let (Some(sig), Ok(bytes)) = (file_sig(&path), fs::read(&path)) {
                let hash = sha256_bytes(&bytes);
                present.push((name, sig, hash, bytes));
            }
        }
        let mut cache = self.cache.lock().unwrap();
        let names: std::collections::HashSet<&str> =
            present.iter().map(|(n, _, _, _)| n.as_str()).collect();
        cache.retain(|k, _| names.contains(k.as_str()));
        for (name, sig, hash, bytes) in present {
            cache.insert(name, CachedAsset { sig, hash, bytes });
        }
    }

    fn content_hashes(&self) -> BTreeMap<String, [u8; 32]> {
        let cache = self.cache.lock().unwrap();
        cache.iter().map(|(k, v)| (k.clone(), v.hash)).collect()
    }

    fn dir_signature(&self) -> Option<Vec<(String, u128, u64)>> {
        let dir = self.dir.as_ref()?;
        let entries = fs::read_dir(dir).ok()?;
        let mut sigs = Vec::new();
        for entry in entries.flatten() {
            let Some(name) = entry.file_name().to_str().map(String::from) else {
                continue;
            };
            if !is_web_asset_name(&name) {
                continue;
            }
            if let Some((mtime, len)) = file_sig(&entry.path()) {
                sigs.push((name, mtime, len));
            }
        }
        sigs.sort_by(|a, b| a.0.cmp(&b.0));
        Some(sigs)
    }
}

#[derive(Serialize)]
struct MachineInfo {
    load: String,
    branch: Option<String>,
    head: Option<String>,
    origin: Option<String>,
    ahead: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ApiState {
    now: u64,
    title: String,
    status_markdown: Option<String>,
    status_html: Option<String>,
    summary: GraphSummary,
    nodes: Vec<ViewNode>,
    problems: Vec<String>,
    machine: MachineInfo,
}

#[derive(Deserialize)]
struct LayoutPostBody {
    mode: String,
    graph: Graph,
}

struct SseHub {
    clients: Mutex<Vec<TcpStream>>,
    signal: (Mutex<SseSignal>, Condvar),
}

struct SseSignal {
    plan_dirty_since: Option<Instant>,
    assets_dirty_since: Option<Instant>,
    shutdown: bool,
}

impl SseHub {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            clients: Mutex::new(Vec::new()),
            signal: (
                Mutex::new(SseSignal {
                    plan_dirty_since: None,
                    assets_dirty_since: None,
                    shutdown: false,
                }),
                Condvar::new(),
            ),
        })
    }

    fn add_client(&self, stream: TcpStream) {
        let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
        self.clients.lock().unwrap().push(stream);
    }

    fn notify_changed(&self) {
        let (lock, cv) = &self.signal;
        let mut g = lock.lock().unwrap();
        g.plan_dirty_since = Some(Instant::now());
        cv.notify_all();
    }

    fn notify_assets_changed(&self) {
        let (lock, cv) = &self.signal;
        let mut g = lock.lock().unwrap();
        g.assets_dirty_since = Some(Instant::now());
        cv.notify_all();
    }

    fn broadcast(&self, payload: &[u8]) {
        let mut clients = self.clients.lock().unwrap();
        clients.retain_mut(|stream| {
            if stream.write_all(payload).is_err() {
                return false;
            }
            stream.flush().is_ok()
        });
    }

    fn shutdown(&self) {
        {
            let (lock, cv) = &self.signal;
            let mut g = lock.lock().unwrap();
            g.shutdown = true;
            cv.notify_all();
        }
        let mut clients = self.clients.lock().unwrap();
        for s in clients.drain(..) {
            let _ = s.shutdown(std::net::Shutdown::Both);
        }
    }
}

struct SharedState {
    config: ServerConfig,
    assets: Arc<WebAssets>,
    layouts: Layouts,
    sse: Arc<SseHub>,
}

pub struct AppServer {
    addr: SocketAddr,
    shared: Arc<SharedState>,
    shutdown_flag: Arc<AtomicBool>,
    _watchers: Vec<RecommendedWatcher>,
    accept_thread: Option<JoinHandle<()>>,
    ticker_thread: Option<JoinHandle<()>>,
}

impl AppServer {
    pub fn start(config: ServerConfig) -> Result<Self, String> {
        let bind_addr = format!("{}:{}", config.host, config.port);
        let listener = TcpListener::bind(&bind_addr)
            .map_err(|e| format!("failed to bind {bind_addr}: {e}"))?;
        let addr = listener
            .local_addr()
            .map_err(|e| format!("local_addr failed: {e}"))?;

        let sse = SseHub::new();
        let assets = WebAssets::new(config.web_dir.clone());

        let saved: BTreeMap<String, Layout> = fs::read_to_string(&config.cache_path)
            .ok()
            .and_then(|txt| serde_json::from_str(&txt).ok())
            .unwrap_or_default();

        let sse_for_save = Arc::clone(&sse);
        let cache_for_save = config.cache_path.clone();
        let layouts = Layouts::new(
            Arc::new(|g, prev| {
                let t0 = Instant::now();
                let res = compute_default_layout(g, prev);
                if res.is_ok() {
                    let ms = t0.elapsed().as_millis();
                    eprintln!("layout ({} nodes) finished in {} ms", g.nodes.len(), ms);
                }
                res
            }),
            saved,
            Arc::new(move |done| {
                sse_for_save.notify_changed();
                if let Some(parent) = cache_for_save.parent() {
                    let _ = fs::create_dir_all(parent);
                }
                if let Ok(json) = serde_json::to_string(done) {
                    let _ = fs::write(&cache_for_save, json);
                }
            }),
        );

        let mut watchers = Vec::new();
        if let Some(parent) = config.plan_path.parent() {
            if let Some(name) = config.plan_path.file_name().and_then(|n| n.to_str()) {
                if let Some(w) = watch_dir(parent, vec![name.to_string()], Arc::clone(&sse)) {
                    watchers.push(w);
                }
            }
        }
        if let Some(ref repo) = config.repo_dir {
            for (rel, names) in [
                (".git", vec!["packed-refs".into(), "HEAD".into()]),
                (".git/refs/heads", vec!["main".into(), "master".into()]),
                (
                    ".git/refs/remotes/origin",
                    vec!["main".into(), "master".into()],
                ),
            ] {
                if let Some(w) = watch_dir(&repo.join(rel), names, Arc::clone(&sse)) {
                    watchers.push(w);
                }
            }
        }

        if let Some(ref web_dir) = config.web_dir {
            if let Some(w) = watch_web_dir(web_dir, Arc::clone(&sse)) {
                watchers.push(w);
            }
        }

        let shared = Arc::new(SharedState {
            config: config.clone(),
            assets: Arc::clone(&assets),
            layouts,
            sse: Arc::clone(&sse),
        });
        let shutdown_flag = Arc::new(AtomicBool::new(false));

        // Background debounce + 2s mtime fallback (plan + web assets) + 25s SSE ping thread.
        let ticker_sse = Arc::clone(&sse);
        let ticker_plan = config.plan_path.clone();
        let ticker_assets = Arc::clone(&assets);
        let ticker_thread = thread::Builder::new()
            .name("mnm-ticker".into())
            .spawn(move || run_ticker(ticker_sse, ticker_plan, ticker_assets))
            .map_err(|e| format!("failed to spawn ticker thread: {e}"))?;

        let accept_shared = Arc::clone(&shared);
        let accept_shutdown = Arc::clone(&shutdown_flag);
        let accept_thread = thread::Builder::new()
            .name("mnm-accept".into())
            .spawn(move || {
                for incoming in listener.incoming() {
                    if accept_shutdown.load(Ordering::SeqCst) {
                        break;
                    }
                    let Ok(stream) = incoming else {
                        continue;
                    };
                    if accept_shutdown.load(Ordering::SeqCst) {
                        break;
                    }
                    let st = Arc::clone(&accept_shared);
                    let _ = thread::Builder::new()
                        .name("mnm-http".into())
                        .stack_size(512 * 1024)
                        .spawn(move || handle_connection(stream, st));
                }
            })
            .map_err(|e| format!("failed to spawn accept thread: {e}"))?;

        Ok(Self {
            addr,
            shared,
            shutdown_flag,
            _watchers: watchers,
            accept_thread: Some(accept_thread),
            ticker_thread: Some(ticker_thread),
        })
    }

    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    pub fn join(mut self) {
        if let Some(h) = self.accept_thread.take() {
            let _ = h.join();
        }
    }

    pub fn close(&mut self) {
        self.shutdown_flag.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect(self.addr);
        self.shared.sse.shutdown();
        self.shared.layouts.shutdown();
        if let Some(h) = self.accept_thread.take() {
            let _ = h.join();
        }
        if let Some(h) = self.ticker_thread.take() {
            let _ = h.join();
        }
    }
}

impl Drop for AppServer {
    fn drop(&mut self) {
        self.close();
    }
}

fn watch_dir(dir: &Path, names: Vec<String>, sse: Arc<SseHub>) -> Option<RecommendedWatcher> {
    if !dir.exists() {
        return None;
    }
    let mut watcher = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
        let Ok(ev) = res else { return };
        if !is_mutation_event(&ev.kind) {
            return;
        }
        let matched = ev.paths.iter().any(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|fname| names.iter().any(|wanted| wanted == fname))
        });
        if matched {
            sse.notify_changed();
        }
    })
    .ok()?;
    watcher.watch(dir, RecursiveMode::NonRecursive).ok()?;
    Some(watcher)
}

fn watch_web_dir(dir: &Path, sse: Arc<SseHub>) -> Option<RecommendedWatcher> {
    if !dir.exists() {
        return None;
    }
    let mut watcher = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
        let Ok(ev) = res else { return };
        if !is_mutation_event(&ev.kind) {
            return;
        }
        let matched = ev.paths.iter().any(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(is_web_asset_name)
        });
        if matched {
            sse.notify_assets_changed();
        }
    })
    .ok()?;
    watcher.watch(dir, RecursiveMode::NonRecursive).ok()?;
    Some(watcher)
}

fn file_sig(path: &Path) -> Option<(u128, u64)> {
    let meta = fs::metadata(path).ok()?;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    Some((mtime, meta.len()))
}

fn run_ticker(sse: Arc<SseHub>, plan_path: PathBuf, assets: Arc<WebAssets>) {
    let mut last_plan_sig = file_sig(&plan_path);
    let mut last_web_sig = assets.dir_signature();
    let mut last_web_hashes = assets.content_hashes();
    let mut last_poll = Instant::now();
    let mut last_ping = Instant::now();
    let debounce = Duration::from_millis(DEBOUNCE_MS);
    let poll_interval = Duration::from_millis(POLL_INTERVAL_MS);
    let ping_interval = Duration::from_millis(PING_INTERVAL_MS);

    loop {
        let (emit_plan, emit_assets, shutdown) = {
            let (lock, cv) = &sse.signal;
            let mut g = lock.lock().unwrap();
            if g.shutdown {
                return;
            }
            let take_ready = |sig: &mut SseSignal, now: Instant| -> (bool, bool) {
                let p = sig
                    .plan_dirty_since
                    .is_some_and(|t| now.saturating_duration_since(t) >= debounce);
                if p {
                    sig.plan_dirty_since = None;
                }
                let a = sig
                    .assets_dirty_since
                    .is_some_and(|t| now.saturating_duration_since(t) >= debounce);
                if a {
                    sig.assets_dirty_since = None;
                }
                (p, a)
            };

            let now = Instant::now();
            let (ep, ea) = take_ready(&mut g, now);
            if ep || ea {
                (ep, ea, false)
            } else {
                let next_poll =
                    poll_interval.saturating_sub(now.saturating_duration_since(last_poll));
                let next_ping =
                    ping_interval.saturating_sub(now.saturating_duration_since(last_ping));
                let mut wait_dur = next_poll.min(next_ping);
                if let Some(t) = g.plan_dirty_since {
                    wait_dur =
                        wait_dur.min(debounce.saturating_sub(now.saturating_duration_since(t)));
                }
                if let Some(t) = g.assets_dirty_since {
                    wait_dur =
                        wait_dur.min(debounce.saturating_sub(now.saturating_duration_since(t)));
                }
                let (mut ng, _) = cv.wait_timeout(g, wait_dur).unwrap();
                if ng.shutdown {
                    (false, false, true)
                } else {
                    let (ep2, ea2) = take_ready(&mut ng, Instant::now());
                    (ep2, ea2, false)
                }
            }
        };

        if shutdown {
            return;
        }
        if emit_assets {
            assets.reload_all();
            last_web_sig = assets.dir_signature();
            let cur_hashes = assets.content_hashes();
            if cur_hashes != last_web_hashes {
                last_web_hashes = cur_hashes;
                sse.broadcast(b"event: reload\ndata: assets\n\n");
            }
        }
        if emit_plan {
            last_plan_sig = file_sig(&plan_path);
            sse.broadcast(b"data: change\n\n");
        }

        let now = Instant::now();
        if now.saturating_duration_since(last_poll) >= poll_interval {
            last_poll = now;
            if let Some(sig) = file_sig(&plan_path) {
                if last_plan_sig.is_some() && last_plan_sig != Some(sig) {
                    sse.notify_changed();
                }
                last_plan_sig = Some(sig);
            }
            if let Some(sig) = assets.dir_signature() {
                if last_web_sig.is_some() && last_web_sig.as_ref() != Some(&sig) {
                    sse.notify_assets_changed();
                }
                last_web_sig = Some(sig);
            }
        }
        if now.saturating_duration_since(last_ping) >= ping_interval {
            last_ping = now;
            sse.broadcast(b": ping\n\n");
        }
    }
}

fn read_text(path: &Path) -> String {
    fs::read_to_string(path).unwrap_or_default()
}

fn git_in(dir: Option<&Path>, args: &[&str]) -> Option<String> {
    let dir = dir?;
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

fn build_api_state(config: &ServerConfig) -> ApiState {
    let plan_md = read_text(&config.plan_path);
    let loadavg = fs::read_to_string("/proc/loadavg")
        .ok()
        .map(|s| s.split_whitespace().take(3).collect::<Vec<_>>().join(" "))
        .unwrap_or_default();
    let repo = config.repo_dir.as_deref();
    let branch = git_in(repo, &["rev-parse", "--abbrev-ref", "HEAD"]);
    let head = git_in(repo, &["rev-parse", "--short", "HEAD"]);
    let origin = git_in(repo, &["rev-parse", "--short", "origin/main"]);
    let ahead = git_in(repo, &["rev-list", "--count", "origin/main..HEAD"])
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);

    let built = build_plan_state(&plan_md, &config.title);
    ApiState {
        now: now_ms(),
        title: built.title,
        status_markdown: built.status_markdown,
        status_html: built.status_html,
        summary: built.summary,
        nodes: built.nodes,
        problems: built.problems,
        machine: MachineInfo {
            load: loadavg,
            branch,
            head,
            origin,
            ahead,
        },
    }
}

struct HttpRequest {
    method: String,
    path: String,
    query: HashMap<String, String>,
    body: Vec<u8>,
}

fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
        } else if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
            out.push(bytes[i]);
            i += 1;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_target(target: &str) -> (String, HashMap<String, String>) {
    let mut query = HashMap::new();
    let (path, qs) = match target.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (target, None),
    };
    if let Some(qs) = qs {
        for pair in qs.split('&') {
            if pair.is_empty() {
                continue;
            }
            let (k, v) = match pair.split_once('=') {
                Some((k, v)) => (percent_decode(k), percent_decode(v)),
                None => (percent_decode(pair), String::new()),
            };
            query.insert(k, v);
        }
    }
    (path.to_string(), query)
}

fn read_http_request(reader: &mut BufReader<&TcpStream>) -> Result<Option<HttpRequest>, String> {
    let mut req_line = String::new();
    let n = reader
        .read_line(&mut req_line)
        .map_err(|e| format!("read request line: {e}"))?;
    if n == 0 {
        return Ok(None);
    }
    let parts: Vec<&str> = req_line.split_whitespace().collect();
    if parts.len() < 2 {
        return Err("malformed HTTP request line".into());
    }
    let method = parts[0].to_string();
    let (path, query) = parse_target(parts[1]);

    let mut content_length: usize = 0;
    let mut chunked = false;
    loop {
        let mut line = String::new();
        let read_n = reader
            .read_line(&mut line)
            .map_err(|e| format!("read header: {e}"))?;
        if read_n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim();
            if key == "content-length" {
                content_length = val
                    .parse::<usize>()
                    .map_err(|_| "invalid Content-Length".to_string())?;
                if content_length > MAX_BODY_BYTES {
                    return Err("request body too large".into());
                }
            } else if key == "transfer-encoding" && val.to_ascii_lowercase().contains("chunked") {
                chunked = true;
            }
        }
    }

    let mut body = Vec::new();
    if chunked {
        loop {
            let mut size_line = String::new();
            reader
                .read_line(&mut size_line)
                .map_err(|e| format!("read chunk size: {e}"))?;
            let hex = size_line.trim().split(';').next().unwrap_or("").trim();
            let size =
                usize::from_str_radix(hex, 16).map_err(|_| format!("invalid chunk size: {hex}"))?;
            if size == 0 {
                let mut trailer = String::new();
                let _ = reader.read_line(&mut trailer);
                break;
            }
            if body.len() + size > MAX_BODY_BYTES {
                return Err("chunked body too large".into());
            }
            let start = body.len();
            body.resize(start + size, 0);
            reader
                .read_exact(&mut body[start..])
                .map_err(|e| format!("read chunk body: {e}"))?;
            let mut crlf = [0u8; 2];
            let _ = reader.read_exact(&mut crlf);
        }
    } else if content_length > 0 {
        body.resize(content_length, 0);
        reader
            .read_exact(&mut body)
            .map_err(|e| format!("read body: {e}"))?;
    }

    Ok(Some(HttpRequest {
        method,
        path,
        query,
        body,
    }))
}

fn status_reason(code: u16) -> &'static str {
    match code {
        200 => "OK",
        400 => "Bad Request",
        404 => "Not Found",
        405 => "Method Not Allowed",
        _ => "Internal Server Error",
    }
}

fn write_response(stream: &mut TcpStream, status: u16, content_type: &str, body: &[u8]) {
    let header = format!(
        "HTTP/1.1 {status} {}\r\nContent-Type: {content_type}\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        status_reason(status),
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
}

fn handle_connection(mut stream: TcpStream, shared: Arc<SharedState>) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(15)));

    let req = {
        let mut reader = BufReader::new(&stream);
        match read_http_request(&mut reader) {
            Ok(Some(r)) => r,
            Ok(None) => return,
            Err(err) => {
                write_response(
                    &mut stream,
                    400,
                    "text/plain; charset=utf-8",
                    err.as_bytes(),
                );
                return;
            }
        }
    };

    match req.path.as_str() {
        "/" => {
            let plan_md = read_text(&shared.config.plan_path);
            let page_title = build_plan_state(&plan_md, &shared.config.title).title;
            let template_bytes = shared
                .assets
                .load("index.html")
                .unwrap_or_else(|| FALLBACK_INDEX_HTML.as_bytes().to_vec());
            let template = String::from_utf8_lossy(&template_bytes);
            let html = template.replace("{{TITLE}}", &escape_html(&page_title));
            write_response(
                &mut stream,
                200,
                "text/html; charset=utf-8",
                html.as_bytes(),
            );
        }
        "/api/events" => {
            let header = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nConnection: keep-alive\r\n\r\nretry: 2000\n\n";
            if stream.write_all(header.as_bytes()).is_ok() && stream.flush().is_ok() {
                let _ = stream.set_read_timeout(None);
                shared.sse.add_client(stream);
            }
        }
        "/api/state" => {
            let state = build_api_state(&shared.config);
            match serde_json::to_vec(&state) {
                Ok(json) => write_response(&mut stream, 200, "application/json", &json),
                Err(e) => write_response(&mut stream, 500, "text/plain", e.to_string().as_bytes()),
            }
        }
        "/api/layout" => match req.method.as_str() {
            "GET" => {
                let mode = req
                    .query
                    .get("mode")
                    .map(String::as_str)
                    .unwrap_or("compound");
                let st = shared.layouts.status(mode, now_ms());
                let json = serde_json::to_vec(&st).unwrap();
                write_response(&mut stream, 200, "application/json", &json);
            }
            "POST" => match serde_json::from_slice::<LayoutPostBody>(&req.body) {
                Ok(payload) => {
                    let reply = shared.layouts.request(&payload.mode, &payload.graph);
                    let json = serde_json::to_vec(&reply).unwrap();
                    write_response(&mut stream, 200, "application/json", &json);
                }
                Err(e) => write_response(&mut stream, 500, "text/plain", e.to_string().as_bytes()),
            },
            _ => write_response(&mut stream, 405, "text/plain", b"method not allowed"),
        },
        other => {
            if let Some(name) = other.strip_prefix('/') {
                if let Some(bytes) = shared.assets.load(name) {
                    write_response(&mut stream, 200, asset_content_type(name), &bytes);
                    return;
                }
            }
            write_response(&mut stream, 404, "text/plain", b"not found");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::layout::{BoxNode, LayoutReply, LayoutStatus, SubBox, SubGraph};

    fn http_request(
        addr: SocketAddr,
        method: &str,
        target: &str,
        body: Option<&[u8]>,
    ) -> (u16, String, Vec<u8>) {
        let mut s = TcpStream::connect(addr).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let req = match body {
            Some(b) => format!(
                "{method} {target} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                b.len()
            ),
            None => format!("{method} {target} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n"),
        };
        s.write_all(req.as_bytes()).unwrap();
        if let Some(b) = body {
            s.write_all(b).unwrap();
        }
        s.flush().unwrap();
        let mut raw = Vec::new();
        s.read_to_end(&mut raw).unwrap();
        let sep = raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
        let head = String::from_utf8_lossy(&raw[..sep]).into_owned();
        let status: u16 = head
            .lines()
            .next()
            .unwrap()
            .split_whitespace()
            .nth(1)
            .unwrap()
            .parse()
            .unwrap();
        (status, head, raw[sep + 4..].to_vec())
    }

    #[test]
    fn serves_ui_api_layout_and_sse_live_reload() {
        let dir = std::env::temp_dir().join(format!(
            "mnm-rust-server-test-{}-{}",
            std::process::id(),
            now_ms()
        ));
        fs::create_dir_all(&dir).unwrap();
        let plan_copy = dir.join("plan_dag.md");
        let cache_file = dir.join("cache.json");
        let sample_md = include_str!("../examples/sample_plan_dag.md");
        fs::write(&plan_copy, sample_md).unwrap();

        let mut app = AppServer::start(ServerConfig {
            plan_path: plan_copy.clone(),
            repo_dir: None,
            web_dir: None,
            port: 0,
            host: "127.0.0.1".into(),
            title: String::new(),
            cache_path: cache_file,
        })
        .unwrap();
        let addr = app.addr();

        // 1. HTML, CSS, JS assets
        let (st, _, body) = http_request(addr, "GET", "/", None);
        assert_eq!(st, 200);
        let html = String::from_utf8(body).unwrap();
        assert!(html.contains("<title>Atlas Embedded Storage Engine Plan DAG</title>"));

        let (st, _, body) = http_request(addr, "GET", "/style.css", None);
        assert_eq!(st, 200);
        assert!(String::from_utf8(body).unwrap().contains(".phase-band"));

        let (st, _, body) = http_request(addr, "GET", "/client.js", None);
        assert_eq!(st, 200);
        assert!(String::from_utf8(body).unwrap().contains("EventSource"));

        let (st, head, body) = http_request(addr, "GET", "/viewport.js", None);
        assert_eq!(st, 200);
        assert!(head.contains("text/javascript"));
        assert!(String::from_utf8(body)
            .unwrap()
            .contains("export function fitView"));

        // 2. /api/state
        let (st, _, body) = http_request(addr, "GET", "/api/state", None);
        assert_eq!(st, 200);
        let state: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(state["title"], "Atlas Embedded Storage Engine Plan DAG");
        assert_eq!(state["problems"].as_array().unwrap().len(), 0);
        assert_eq!(state["summary"]["total"], 9);
        assert_eq!(state["summary"]["subdagParents"], 5);
        assert_eq!(state["summary"]["subnodeTotal"], 16);
        assert_eq!(state["summary"]["phasesProgress"]["done"], 1);
        assert_eq!(state["summary"]["goals"]["done"], 3);
        assert_eq!(state["summary"]["tasks"]["done"], 12);
        assert!(state["machine"]["head"].is_null());

        // 3. POST /api/layout (compound + compact) and GET /api/layout?mode=...
        let parsed = build_plan_state(sample_md, "");
        for mode in ["compound", "compact"] {
            let compound = mode == "compound";
            let graph = Graph {
                group_order: Some(parsed.summary.phase_order.clone()),
                nodes: parsed
                    .nodes
                    .iter()
                    .map(|n| BoxNode {
                        id: n.id.clone(),
                        w: if compound && !n.subnodes.is_empty() {
                            340.0
                        } else {
                            320.0
                        },
                        h: 112.0,
                        group: Some(n.phase.clone()),
                        header_h: if compound && !n.subnodes.is_empty() {
                            Some(92.0)
                        } else {
                            None
                        },
                        subdag: if compound && !n.subnodes.is_empty() {
                            Some(SubGraph {
                                nodes: n
                                    .subnodes
                                    .iter()
                                    .map(|s| SubBox {
                                        id: s.id.clone(),
                                        w: 136.0,
                                        h: 50.0,
                                    })
                                    .collect(),
                                edges: n
                                    .subedges
                                    .iter()
                                    .map(|e| (e.from.clone(), e.to.clone()))
                                    .collect(),
                            })
                        } else {
                            None
                        },
                    })
                    .collect(),
                edges: parsed
                    .nodes
                    .iter()
                    .flat_map(|n| n.needs.iter().map(move |p| (p.clone(), n.id.clone())))
                    .collect(),
            };
            let req_body =
                serde_json::to_vec(&serde_json::json!({ "mode": mode, "graph": graph })).unwrap();
            let mut reply: Option<LayoutReply> = None;
            for _ in 0..100 {
                let (st, _, b) = http_request(addr, "POST", "/api/layout", Some(&req_body));
                assert_eq!(st, 200);
                let r: LayoutReply = serde_json::from_slice(&b).unwrap();
                assert!(r.error.is_none());
                if r.fresh {
                    reply = Some(r);
                    break;
                }
                thread::sleep(Duration::from_millis(20));
            }
            let r = reply.expect("layout did not finish");
            let l = r.layout.unwrap();
            assert_eq!(l.boxes.len(), 9);
            assert_eq!(l.bands.as_ref().unwrap().len(), 3);
            if compound {
                assert_eq!(l.sublayouts.as_ref().unwrap().len(), 5);
            }

            let (st, _, b) = http_request(addr, "GET", &format!("/api/layout?mode={mode}"), None);
            assert_eq!(st, 200);
            let ls: LayoutStatus = serde_json::from_slice(&b).unwrap();
            assert!(ls.fresh);
            assert!(!ls.failed);
        }

        // 4. 405 & 404
        let (st, _, _) = http_request(addr, "DELETE", "/api/layout", None);
        assert_eq!(st, 405);
        let (st, _, _) = http_request(addr, "GET", "/does-not-exist", None);
        assert_eq!(st, 404);

        // 5. SSE live reload when plan_dag.md is modified
        let mut sse = TcpStream::connect(addr).unwrap();
        sse.set_read_timeout(Some(Duration::from_secs(4))).unwrap();
        sse.write_all(b"GET /api/events HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
            .unwrap();
        let mut buf = [0u8; 4096];
        let mut acc = String::new();
        while !acc.contains("retry:") {
            let n = sse.read(&mut buf).unwrap();
            assert!(n > 0);
            acc.push_str(&String::from_utf8_lossy(&buf[..n]));
        }

        let updated = sample_md
            .replace("| 2 | P1-01 | Verified:", "| 2 | P1-01 | Done:")
            .replace("| P1-01 | reader | Verified:", "| P1-01 | reader | Done:");
        fs::write(&plan_copy, updated).unwrap();
        let deadline = Instant::now() + Duration::from_secs(4);
        while !acc.contains("data: change") && Instant::now() < deadline {
            if let Ok(n) = sse.read(&mut buf) {
                if n > 0 {
                    acc.push_str(&String::from_utf8_lossy(&buf[..n]));
                }
            }
        }
        assert!(
            acc.contains("data: change"),
            "expected SSE change event, got: {acc}"
        );
        drop(sse);

        let (st, _, body) = http_request(addr, "GET", "/api/state", None);
        assert_eq!(st, 200);
        let new_state: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(new_state["summary"]["goals"]["done"], 4);
        assert_eq!(new_state["summary"]["tasks"]["done"], 13);

        app.close();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn watches_and_reloads_html_css_js_assets_without_restart() {
        let dir = std::env::temp_dir().join(format!(
            "mnm-web-reload-test-{}-{}",
            std::process::id(),
            now_ms()
        ));
        let web_dir = dir.join("web");
        fs::create_dir_all(&web_dir).unwrap();
        let plan_copy = dir.join("plan_dag.md");
        let cache_file = dir.join("cache.json");
        fs::write(&plan_copy, include_str!("../examples/sample_plan_dag.md")).unwrap();
        fs::write(
            web_dir.join("index.html"),
            "<html><title>{{TITLE}}</title><body>v1</body></html>",
        )
        .unwrap();
        fs::write(web_dir.join("style.css"), "body { color: red; }").unwrap();
        fs::write(web_dir.join("client.js"), "console.log('v1');").unwrap();

        let mut app = AppServer::start(ServerConfig {
            plan_path: plan_copy,
            repo_dir: None,
            web_dir: Some(web_dir.clone()),
            port: 0,
            host: "127.0.0.1".into(),
            title: "Reload Demo".into(),
            cache_path: cache_file,
        })
        .unwrap();
        let addr = app.addr();

        // Initial disk contents served.
        let (st, _, body) = http_request(addr, "GET", "/", None);
        assert_eq!(st, 200);
        let html = String::from_utf8(body).unwrap();
        assert!(html.contains("<title>Reload Demo</title>"));
        assert!(html.contains("v1"));

        let (st, _, body) = http_request(addr, "GET", "/style.css", None);
        assert_eq!(st, 200);
        assert_eq!(String::from_utf8(body).unwrap(), "body { color: red; }");

        // Reject traversal / non-asset names.
        let (st, _, _) = http_request(addr, "GET", "/../plan_dag.md", None);
        assert_eq!(st, 404);
        let (st, _, _) = http_request(addr, "GET", "/plan_dag.md", None);
        assert_eq!(st, 404);

        // Subscribe to SSE before editing UI assets.
        let mut sse = TcpStream::connect(addr).unwrap();
        sse.set_read_timeout(Some(Duration::from_secs(4))).unwrap();
        sse.write_all(b"GET /api/events HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
            .unwrap();
        let mut buf = [0u8; 4096];
        let mut acc = String::new();
        while !acc.contains("retry:") {
            let n = sse.read(&mut buf).unwrap();
            assert!(n > 0);
            acc.push_str(&String::from_utf8_lossy(&buf[..n]));
        }

        // Update HTML, CSS, JS, and add a new helper JS file without restarting the server.
        fs::write(
            web_dir.join("index.html"),
            "<html><title>{{TITLE}}</title><body>v2</body></html>",
        )
        .unwrap();
        fs::write(web_dir.join("style.css"), "body { color: blue; }").unwrap();
        fs::write(web_dir.join("client.js"), "console.log('v2');").unwrap();
        fs::write(web_dir.join("helper.js"), "export const v = 2;").unwrap();

        let deadline = Instant::now() + Duration::from_secs(4);
        while !acc.contains("event: reload") && Instant::now() < deadline {
            if let Ok(n) = sse.read(&mut buf) {
                if n > 0 {
                    acc.push_str(&String::from_utf8_lossy(&buf[..n]));
                }
            }
        }
        assert!(
            acc.contains("event: reload\ndata: assets"),
            "expected SSE reload event, got: {acc}"
        );
        drop(sse);

        let (st, _, body) = http_request(addr, "GET", "/", None);
        assert_eq!(st, 200);
        assert!(String::from_utf8(body).unwrap().contains("v2"));

        let (st, _, body) = http_request(addr, "GET", "/style.css", None);
        assert_eq!(st, 200);
        assert_eq!(String::from_utf8(body).unwrap(), "body { color: blue; }");

        let (st, _, body) = http_request(addr, "GET", "/client.js", None);
        assert_eq!(st, 200);
        assert_eq!(String::from_utf8(body).unwrap(), "console.log('v2');");

        let (st, head, body) = http_request(addr, "GET", "/helper.js", None);
        assert_eq!(st, 200);
        assert!(head.contains("text/javascript"));
        assert_eq!(String::from_utf8(body).unwrap(), "export const v = 2;");

        app.close();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn mutation_event_filter_ignores_reads_and_metadata_only() {
        use notify::event::{CreateKind, DataChange, MetadataKind, RemoveKind, RenameMode};

        assert!(!is_mutation_event(&EventKind::Access(AccessKind::Open(
            AccessMode::Any
        ))));
        assert!(!is_mutation_event(&EventKind::Access(AccessKind::Close(
            AccessMode::Read
        ))));
        assert!(!is_mutation_event(&EventKind::Access(AccessKind::Read)));
        assert!(!is_mutation_event(&EventKind::Modify(
            ModifyKind::Metadata(MetadataKind::Any)
        )));
        assert!(!is_mutation_event(&EventKind::Other));

        assert!(is_mutation_event(&EventKind::Access(AccessKind::Close(
            AccessMode::Write
        ))));
        assert!(is_mutation_event(&EventKind::Modify(ModifyKind::Data(
            DataChange::Any
        ))));
        assert!(is_mutation_event(&EventKind::Modify(ModifyKind::Name(
            RenameMode::To
        ))));
        assert!(is_mutation_event(&EventKind::Create(CreateKind::File)));
        assert!(is_mutation_event(&EventKind::Remove(RemoveKind::File)));
    }

    #[test]
    fn reads_and_single_edits_do_not_trigger_sse_refresh_loop() {
        let dir = std::env::temp_dir().join(format!(
            "mnm-no-loop-test-{}-{}",
            std::process::id(),
            now_ms()
        ));
        let web_dir = dir.join("web");
        fs::create_dir_all(&web_dir).unwrap();
        let plan_copy = dir.join("plan_dag.md");
        let cache_file = dir.join("cache.json");
        let sample_md = include_str!("../examples/sample_plan_dag.md");
        fs::write(&plan_copy, sample_md).unwrap();
        fs::write(
            web_dir.join("index.html"),
            "<html><title>{{TITLE}}</title><body>v1</body></html>",
        )
        .unwrap();
        fs::write(web_dir.join("style.css"), "body { color: red; }").unwrap();
        fs::write(web_dir.join("client.js"), "console.log('v1');").unwrap();

        let mut app = AppServer::start(ServerConfig {
            plan_path: plan_copy.clone(),
            repo_dir: None,
            web_dir: Some(web_dir.clone()),
            port: 0,
            host: "127.0.0.1".into(),
            title: "No Loop Demo".into(),
            cache_path: cache_file,
        })
        .unwrap();
        let addr = app.addr();

        let mut sse = TcpStream::connect(addr).unwrap();
        sse.set_read_timeout(Some(Duration::from_millis(150)))
            .unwrap();
        sse.write_all(b"GET /api/events HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
            .unwrap();
        let mut buf = [0u8; 4096];
        let mut acc = String::new();
        let init_deadline = Instant::now() + Duration::from_secs(3);
        while !acc.contains("retry:") && Instant::now() < init_deadline {
            if let Ok(n) = sse.read(&mut buf) {
                if n > 0 {
                    acc.push_str(&String::from_utf8_lossy(&buf[..n]));
                }
            }
        }
        assert!(acc.contains("retry:"));

        // 1. Read-only operations (like `cargo build` / `include_str!` / `/api/state`) must emit 0 SSE events.
        let _ = fs::read(web_dir.join("index.html")).unwrap();
        let _ = fs::read(web_dir.join("style.css")).unwrap();
        let _ = fs::read(web_dir.join("client.js")).unwrap();
        let _ = fs::read(&plan_copy).unwrap();
        assert_eq!(http_request(addr, "GET", "/api/state", None).0, 200);
        assert_eq!(http_request(addr, "GET", "/client.js", None).0, 200);

        let drain_for = |sse: &mut TcpStream, acc: &mut String, dur: Duration| {
            let until = Instant::now() + dur;
            let mut b = [0u8; 4096];
            while Instant::now() < until {
                if let Ok(n) = sse.read(&mut b) {
                    if n > 0 {
                        acc.push_str(&String::from_utf8_lossy(&b[..n]));
                    }
                }
            }
        };

        drain_for(&mut sse, &mut acc, Duration::from_millis(650));
        assert_eq!(
            acc.matches("event: reload").count(),
            0,
            "read-only asset access triggered reload: {acc}"
        );
        assert_eq!(
            acc.matches("data: change").count(),
            0,
            "read-only plan access triggered change: {acc}"
        );

        // 2. Single web asset edit must emit exactly ONE reload event (never self-retriggering via reload_all).
        fs::write(web_dir.join("client.js"), "console.log('v2');").unwrap();
        let deadline = Instant::now() + Duration::from_secs(3);
        while acc.matches("event: reload").count() == 0 && Instant::now() < deadline {
            if let Ok(n) = sse.read(&mut buf) {
                if n > 0 {
                    acc.push_str(&String::from_utf8_lossy(&buf[..n]));
                }
            }
        }
        assert_eq!(acc.matches("event: reload").count(), 1);

        // Simulate browser reload fetching assets + no-op write with identical bytes: still no extra reloads.
        assert_eq!(http_request(addr, "GET", "/", None).0, 200);
        assert_eq!(http_request(addr, "GET", "/client.js", None).0, 200);
        fs::write(web_dir.join("client.js"), "console.log('v2');").unwrap();
        drain_for(&mut sse, &mut acc, Duration::from_millis(750));
        assert_eq!(
            acc.matches("event: reload").count(),
            1,
            "asset reload looped or fired on unchanged bytes: {acc}"
        );

        // 3. Single plan edit + subsequent /api/state fetches must emit exactly ONE change event.
        let updated = sample_md.replace("| 2 | P1-01 | Verified:", "| 2 | P1-01 | Done:");
        fs::write(&plan_copy, updated).unwrap();
        let deadline = Instant::now() + Duration::from_secs(3);
        while acc.matches("data: change").count() == 0 && Instant::now() < deadline {
            if let Ok(n) = sse.read(&mut buf) {
                if n > 0 {
                    acc.push_str(&String::from_utf8_lossy(&buf[..n]));
                }
            }
        }
        assert_eq!(acc.matches("data: change").count(), 1);
        assert_eq!(http_request(addr, "GET", "/api/state", None).0, 200);
        assert_eq!(http_request(addr, "GET", "/api/state", None).0, 200);
        drain_for(&mut sse, &mut acc, Duration::from_millis(750));
        assert_eq!(
            acc.matches("data: change").count(),
            1,
            "plan watcher self-triggered on /api/state read: {acc}"
        );

        drop(sse);
        app.close();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn install_script_passes_syntax_symlink_copy_force_and_uninstall() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let script = root.join("install.sh");

        let syntax = Command::new("bash")
            .arg("-n")
            .arg(&script)
            .status()
            .unwrap();
        assert!(syntax.success());

        let help = Command::new("bash")
            .arg(&script)
            .arg("--help")
            .output()
            .unwrap();
        assert!(help.status.success());
        let help_txt = String::from_utf8_lossy(&help.stdout);
        assert!(help_txt.contains("--claude"));
        assert!(help_txt.contains("--codex"));
        assert!(help_txt.contains("--antigravity"));
        assert!(help_txt.contains("--no-build"));
        assert!(help_txt.contains("--uninstall"));

        let home = std::env::temp_dir().join(format!(
            "mnm-install-test-{}-{}",
            std::process::id(),
            now_ms()
        ));
        fs::create_dir_all(&home).unwrap();

        let run_install = |args: &[&str], extra: &[(&str, &Path)]| {
            let mut cmd = Command::new("bash");
            cmd.arg(&script)
                .args(args)
                .current_dir(&root)
                .env("HOME", &home);
            for (k, v) in extra {
                cmd.env(k, v);
            }
            cmd.output().unwrap()
        };

        let claude = home.join(".claude/skills/make-no-mistakes");
        let codex = home.join(".codex/skills/make-no-mistakes");
        let agy = home.join(".gemini/skills/make-no-mistakes");

        let out = run_install(&["--no-build"], &[]);
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        for dest in [&claude, &codex, &agy] {
            assert!(fs::symlink_metadata(dest).unwrap().file_type().is_symlink());
            assert_eq!(fs::read_link(dest).unwrap(), root);
        }

        // Idempotent second run
        let out2 = run_install(&["--no-build"], &[]);
        assert!(out2.status.success());
        assert!(String::from_utf8_lossy(&out2.stdout).contains("already linked"));

        // Selective uninstall
        assert!(run_install(&["--codex", "--uninstall"], &[])
            .status
            .success());
        assert!(!codex.exists());
        assert!(claude.exists());
        assert!(agy.exists());
        assert!(run_install(&["--uninstall"], &[]).status.success());

        // Refuse overwrite non-symlink without --force
        fs::create_dir_all(&claude).unwrap();
        fs::write(claude.join("custom.txt"), "keep").unwrap();
        let fail = run_install(&["--claude", "--no-build"], &[]);
        assert!(!fail.status.success());
        assert!(claude.join("custom.txt").exists());

        // Overwrite with --copy --force
        let ok_copy = run_install(&["--claude", "--copy", "--force", "--no-build"], &[]);
        assert!(ok_copy.status.success());
        assert!(!fs::symlink_metadata(&claude)
            .unwrap()
            .file_type()
            .is_symlink());
        assert!(claude.join("SKILL.md").exists());
        assert!(claude.join("Cargo.toml").exists());
        assert!(claude.join("web/client.js").exists());
        assert!(!claude.join("custom.txt").exists());

        assert!(run_install(&["--claude", "--uninstall"], &[])
            .status
            .success());
        assert!(!claude.exists());

        let _ = fs::remove_dir_all(&home);
    }
}
