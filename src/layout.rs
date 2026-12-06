// Canonical graph hashing and async Sugiyama layout worker + cache manager.

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::sugiyama::sugiyama_layout;

pub const METHOD: &str = "make-no-mistakes sugiyama-compound v1";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SubBox {
    pub id: String,
    pub w: f64,
    pub h: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SubGraph {
    pub nodes: Vec<SubBox>,
    pub edges: Vec<(String, String)>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoxNode {
    pub id: String,
    pub w: f64,
    pub h: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub header_h: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subdag: Option<SubGraph>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Graph {
    pub nodes: Vec<BoxNode>,
    pub edges: Vec<(String, String)>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group_order: Option<Vec<String>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct BoxRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BandRect {
    pub id: String,
    pub y: f64,
    pub h: f64,
    pub header_h: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct LayoutEdge {
    pub from: String,
    pub to: String,
    pub points: Vec<Point>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubLayout {
    pub header_h: f64,
    pub pad_x: f64,
    pub pad_top: f64,
    pub pad_bot: f64,
    pub w: f64,
    pub h: f64,
    pub boxes: BTreeMap<String, BoxRect>,
    pub edges: Vec<LayoutEdge>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Layout {
    pub key: String,
    pub w: f64,
    pub h: f64,
    pub boxes: BTreeMap<String, BoxRect>,
    pub edges: Vec<LayoutEdge>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bands: Option<Vec<BandRect>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sublayouts: Option<BTreeMap<String, SubLayout>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layers: Option<BTreeMap<String, i32>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub row_limit: Option<usize>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LayoutReply {
    pub layout: Option<Layout>,
    pub fresh: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutStatus {
    pub fresh: bool,
    pub age_ms: Option<u64>,
    pub running_ms: Option<u64>,
    pub waiting: bool,
    pub failed: bool,
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn sorted_graph(g: &Graph) -> Graph {
    let mut nodes: Vec<BoxNode> = g
        .nodes
        .iter()
        .map(|n| {
            let group = n.group.as_ref().filter(|s| !s.is_empty()).cloned();
            let subdag = n
                .subdag
                .as_ref()
                .filter(|sd| !sd.nodes.is_empty())
                .map(|sd| {
                    let mut sn = sd.nodes.clone();
                    sn.sort_by(|a, b| a.id.cmp(&b.id));
                    let mut se = sd.edges.clone();
                    se.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
                    SubGraph {
                        nodes: sn,
                        edges: se,
                    }
                });
            BoxNode {
                id: n.id.clone(),
                w: n.w,
                h: n.h,
                group,
                header_h: n.header_h,
                subdag,
            }
        })
        .collect();
    nodes.sort_by(|a, b| a.id.cmp(&b.id));

    let mut edges = g.edges.clone();
    edges.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));

    let group_order = g.group_order.as_ref().filter(|go| !go.is_empty()).cloned();

    Graph {
        nodes,
        edges,
        group_order,
    }
}

pub fn graph_key(g: &Graph) -> String {
    let canonical = sorted_graph(g);
    let json = serde_json::to_string(&canonical).unwrap_or_default();
    let mut hasher = Sha256::new();
    hasher.update(json.as_bytes());
    let digest = hasher.finalize();
    let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    format!("{METHOD} {hex}")
}

pub fn compute_default_layout(g: &Graph, prev: Option<&Layout>) -> Result<Layout, String> {
    let prev_ok = prev.filter(|p| p.key.starts_with(&format!("{METHOD} ")));
    let prev_layers = prev_ok.and_then(|p| p.layers.as_ref());
    let prev_at: Option<HashMap<String, Point>> = prev_ok.and_then(|p| {
        prev_layers.map(|_| {
            p.boxes
                .iter()
                .map(|(id, b)| (id.clone(), Point { x: b.x, y: b.y }))
                .collect()
        })
    });
    let prev_edges = prev_ok
        .filter(|_| prev_layers.is_some())
        .map(|p| p.edges.as_slice());
    let prev_k = prev_ok
        .filter(|_| prev_layers.is_some())
        .and_then(|p| p.row_limit);

    let mut l = sugiyama_layout(g, prev_layers, prev_at.as_ref(), prev_edges, prev_k);
    l.key = graph_key(g);
    Ok(l)
}

type ComputeFn = Arc<dyn Fn(&Graph, Option<&Layout>) -> Result<Layout, String> + Send + Sync>;
type SaveFn = Arc<dyn Fn(&BTreeMap<String, Layout>) + Send + Sync>;

struct PendingJob {
    key: String,
    graph: Graph,
}

struct RunningJob {
    mode: String,
    key: String,
    at: u64,
}

struct LayoutsInner {
    done: BTreeMap<String, Layout>,
    want: HashMap<String, PendingJob>,
    want_order: VecDeque<String>,
    failed: HashMap<String, String>,
    asked: HashMap<String, String>,
    running: Option<RunningJob>,
    shutdown: bool,
}

pub struct Layouts {
    state: Arc<(Mutex<LayoutsInner>, Condvar)>,
    worker: Mutex<Option<JoinHandle<()>>>,
}

impl Layouts {
    pub fn new(compute: ComputeFn, saved: BTreeMap<String, Layout>, save: SaveFn) -> Self {
        let state = Arc::new((
            Mutex::new(LayoutsInner {
                done: saved,
                want: HashMap::new(),
                want_order: VecDeque::new(),
                failed: HashMap::new(),
                asked: HashMap::new(),
                running: None,
                shutdown: false,
            }),
            Condvar::new(),
        ));

        let worker_state = Arc::clone(&state);
        let handle = thread::Builder::new()
            .name("mnm-layout".into())
            .spawn(move || loop {
                let job = {
                    let (lock, cv) = &*worker_state;
                    let mut guard = lock.lock().unwrap();
                    loop {
                        if guard.shutdown {
                            return;
                        }
                        if let Some(mode) = guard.want_order.pop_front() {
                            if let Some(pending) = guard.want.remove(&mode) {
                                let prev = guard.done.get(&mode).cloned();
                                guard.running = Some(RunningJob {
                                    mode: mode.clone(),
                                    key: pending.key.clone(),
                                    at: now_ms(),
                                });
                                break (mode, pending, prev);
                            }
                        } else {
                            guard = cv.wait(guard).unwrap();
                        }
                    }
                };

                let (mode, pending, prev) = job;
                let res = (compute)(&pending.graph, prev.as_ref());

                let snapshot = {
                    let (lock, _) = &*worker_state;
                    let mut guard = lock.lock().unwrap();
                    guard.running = None;
                    match res {
                        Ok(mut layout) => {
                            layout.key = pending.key;
                            layout.at = Some(now_ms());
                            guard.done.insert(mode, layout);
                            Some(guard.done.clone())
                        }
                        Err(err) => {
                            eprintln!("layout of {mode} failed: {err}");
                            guard.failed.insert(mode, pending.key);
                            None
                        }
                    }
                };

                if let Some(done_map) = snapshot {
                    (save)(&done_map);
                }
            })
            .expect("spawn layout worker thread");

        Self {
            state,
            worker: Mutex::new(Some(handle)),
        }
    }

    pub fn request(&self, mode: &str, graph: &Graph) -> LayoutReply {
        let canonical = sorted_graph(graph);
        let key = graph_key(&canonical);
        let (lock, cv) = &*self.state;
        let mut guard = lock.lock().unwrap();
        guard.asked.insert(mode.to_string(), key.clone());
        let have = guard.done.get(mode).cloned();
        if have.as_ref().is_some_and(|l| l.key == key) {
            return LayoutReply {
                layout: have,
                fresh: true,
                error: None,
            };
        }
        if guard.failed.get(mode).is_some_and(|k| k == &key) {
            return LayoutReply {
                layout: have,
                fresh: false,
                error: Some("layout failed; see the server log".to_string()),
            };
        }
        if guard
            .running
            .as_ref()
            .is_some_and(|r| r.mode == mode && r.key == key)
        {
            guard.want.remove(mode);
        } else {
            let is_new = !guard.want.contains_key(mode);
            guard.want.insert(
                mode.to_string(),
                PendingJob {
                    key,
                    graph: canonical,
                },
            );
            if is_new {
                guard.want_order.push_back(mode.to_string());
            }
            cv.notify_one();
        }
        LayoutReply {
            layout: have,
            fresh: false,
            error: None,
        }
    }

    pub fn status(&self, mode: &str, now: u64) -> LayoutStatus {
        let (lock, _) = &*self.state;
        let guard = lock.lock().unwrap();
        let have = guard.done.get(mode);
        let asked = guard.asked.get(mode);
        LayoutStatus {
            fresh: have.is_some() && asked.is_some() && have.unwrap().key == *asked.unwrap(),
            age_ms: have.and_then(|l| l.at).map(|at| now.saturating_sub(at)),
            running_ms: guard
                .running
                .as_ref()
                .filter(|r| r.mode == mode)
                .map(|r| now.saturating_sub(r.at)),
            waiting: guard.want.contains_key(mode),
            failed: asked.is_some() && guard.failed.get(mode) == asked,
        }
    }

    pub fn shutdown(&self) {
        {
            let (lock, cv) = &*self.state;
            let mut guard = lock.lock().unwrap();
            guard.shutdown = true;
            cv.notify_all();
        }
        if let Some(handle) = self.worker.lock().unwrap().take() {
            let _ = handle.join();
        }
    }
}

impl Drop for Layouts {
    fn drop(&mut self) {
        self.shutdown();
    }
}
