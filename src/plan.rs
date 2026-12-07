// Pure parser, validator, and summarizer for two-level plan_dag.md files
// (macro DAG + optional phase table + optional ## Status +
// nested module sub-DAGs + optional ## Completion log).

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

use serde::Serialize;

use crate::markdown::{
    match_fence_close, match_fence_open, render_completion_markdown, render_status_markdown,
    split_unescaped_pipes,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum NodeState {
    Unstarted,
    Active,
    Verifying,
    Verified,
    Done,
    Waiting,
    Blocked,
}

impl NodeState {
    pub fn as_str(self) -> &'static str {
        match self {
            NodeState::Unstarted => "unstarted",
            NodeState::Active => "active",
            NodeState::Verifying => "verifying",
            NodeState::Verified => "verified",
            NodeState::Done => "done",
            NodeState::Waiting => "waiting",
            NodeState::Blocked => "blocked",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct PhaseDef {
    pub id: String,
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlanRow {
    pub id: String,
    pub level: i32,
    pub title: String,
    pub size: String,
    pub hard: bool,
    pub needs: Vec<String>,
    pub pinned_needs: Vec<String>,
    pub files: Vec<String>,
    pub negative_control: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SubPlanRow {
    pub parent: String,
    pub id: String,
    pub title: String,
    pub needs: Vec<String>,
    pub pinned_needs: Vec<String>,
    pub files: Vec<String>,
    pub negative_control: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CompletionLogEntry {
    pub id: String,
    pub completed_at: Option<String>,
    pub raw_timestamp: Option<String>,
    pub invalid_timestamp: bool,
    pub order: usize,
    pub markdown: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TaskStatusLogEntry {
    pub target: String,
    pub parent: String,
    pub sub_id: Option<String>,
    pub state: Option<NodeState>,
    pub state_label: Option<String>,
    pub timestamp: Option<String>,
    pub timestamp_ms: Option<i64>,
    pub raw_timestamp: Option<String>,
    pub invalid_timestamp: bool,
    pub order: usize,
    pub markdown: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusUpdate {
    pub target: String,
    pub parent: String,
    pub sub_id: Option<String>,
    pub state: Option<NodeState>,
    pub state_label: Option<String>,
    pub timestamp: Option<String>,
    pub timestamp_ms: Option<i64>,
    pub order: usize,
    pub markdown: Option<String>,
    pub html: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewSubNode {
    pub parent: String,
    pub id: String,
    pub title: String,
    pub clean_title: String,
    pub short: String,
    pub owner: String,
    pub files: Vec<String>,
    pub needs: Vec<String>,
    pub pinned_needs: Vec<String>,
    pub dependents: Vec<String>,
    pub negative_control: Option<String>,
    pub state: NodeState,
    pub ready: bool,
    pub status_updates: Vec<StatusUpdate>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct SubEdge {
    pub from: String,
    pub to: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewNode {
    pub id: String,
    pub level: i32,
    pub title: String,
    pub clean_title: String,
    pub short: String,
    pub phase: String,
    pub owner: String,
    pub files: Vec<String>,
    pub size: String,
    pub hard: bool,
    pub gate: bool,
    pub needs: Vec<String>,
    pub pinned_needs: Vec<String>,
    pub dependents: Vec<String>,
    pub negative_control: Option<String>,
    pub state: NodeState,
    pub ready: bool,
    pub completed_at: Option<String>,
    pub completion_order: Option<usize>,
    pub completion_markdown: Option<String>,
    pub completion_html: Option<String>,
    pub status_updates: Vec<StatusUpdate>,
    pub subnodes: Vec<ViewSubNode>,
    pub subedges: Vec<SubEdge>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct PhaseSummary {
    pub id: String,
    pub name: String,
    pub total: usize,
    pub done: usize,
    pub verified: usize,
    pub verifying: usize,
    pub active: usize,
    pub ready: usize,
    pub blocked: usize,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct ProgressCounts {
    pub total: usize,
    pub done: usize,
    pub verified: usize,
    pub verifying: usize,
    pub active: usize,
    pub ready: usize,
    pub waiting: usize,
    pub deferred: usize,
    pub blocked: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphSummary {
    pub total: usize,
    pub done: usize,
    pub verified: usize,
    pub verifying: usize,
    pub active: usize,
    pub ready: usize,
    pub waiting: usize,
    pub deferred: usize,
    pub blocked: usize,
    pub subdag_parents: usize,
    pub subnode_total: usize,
    pub subnode_done: usize,
    pub phases_progress: ProgressCounts,
    pub goals: ProgressCounts,
    pub tasks: ProgressCounts,
    pub wave: String,
    pub phase_order: Vec<String>,
    pub phases: Vec<PhaseSummary>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanGraphState {
    pub title: String,
    pub status_markdown: Option<String>,
    pub status_html: Option<String>,
    pub summary: GraphSummary,
    pub nodes: Vec<ViewNode>,
    pub problems: Vec<String>,
}

fn parse_needs_cell(raw: &str) -> (Vec<String>, Vec<String>) {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("none") {
        return (Vec::new(), Vec::new());
    }
    let mut needs = Vec::new();
    let mut pinned = Vec::new();
    let mut seen_needs = HashSet::new();
    let mut seen_pinned = HashSet::new();
    for part in trimmed.split(',') {
        let token = part.trim();
        if token.is_empty() {
            continue;
        }
        let is_pinned = token.len() > 1 && token.ends_with('!');
        let id = if is_pinned {
            token[..token.len() - 1].trim()
        } else {
            token
        };
        if id.is_empty() {
            continue;
        }
        if seen_needs.insert(id.to_string()) {
            needs.push(id.to_string());
        }
        if is_pinned && seen_pinned.insert(id.to_string()) {
            pinned.push(id.to_string());
        }
    }
    (needs, pinned)
}

fn parse_files_cell(raw: &str) -> Vec<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    trimmed
        .split(',')
        .map(|s| s.trim().replace('`', ""))
        .filter(|s| !s.is_empty())
        .collect()
}

fn is_negative_control_header(cell: &str) -> bool {
    let mut norm = String::new();
    let mut prev_space = true;
    for ch in cell.trim().chars() {
        let mapped = match ch {
            '_' | '-' => ' ',
            c if c.is_ascii_whitespace() => ' ',
            c => c.to_ascii_lowercase(),
        };
        if mapped == ' ' {
            if !prev_space {
                norm.push(' ');
                prev_space = true;
            }
        } else {
            norm.push(mapped);
            prev_space = false;
        }
    }
    let norm = norm.trim();
    matches!(
        norm,
        "negative control"
            | "neg control"
            | "negcontrol"
            | "must fail"
            | "falsification"
            | "control"
    )
}

fn parse_negative_control_cell(raw: &str) -> Option<String> {
    let cleaned = raw.trim().replace("\\|", "|");
    if cleaned.is_empty()
        || cleaned == "-"
        || cleaned == "–"
        || cleaned == "—"
        || cleaned.eq_ignore_ascii_case("none")
    {
        return None;
    }
    Some(cleaned)
}

pub fn parse_title(markdown: &str) -> String {
    for line in markdown.lines() {
        if let Some(rest) = line.strip_prefix("# ") {
            let trimmed = rest.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        } else if let Some(rest) = line.strip_prefix("#\t") {
            let trimmed = rest.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
    }
    "Project Plan DAG".to_string()
}

pub fn parse_wave_hint(markdown: &str) -> String {
    for line in markdown.lines() {
        if let Some(rest) = line.strip_prefix("Current wave:") {
            let trimmed = rest.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
    }
    String::new()
}

fn strip_backticks(token: &str) -> &str {
    let t = token.trim();
    if t.len() >= 2 && t.starts_with('`') && t.ends_with('`') {
        t[1..t.len() - 1].trim()
    } else {
        t
    }
}

pub fn parse_gate_nodes(markdown: &str) -> Vec<String> {
    let normalized = markdown.replace("\r\n", "\n");
    let mut fence_char = '\0';
    let mut fence_len = 0usize;
    let mut gates = Vec::new();
    let mut seen = HashSet::new();

    for line in normalized.split('\n') {
        if fence_char != '\0' {
            if match_fence_close(line, fence_char, fence_len) {
                fence_char = '\0';
                fence_len = 0;
            }
            continue;
        }
        if let Some((ch, len, _)) = match_fence_open(line) {
            fence_char = ch;
            fence_len = len;
            continue;
        }
        let Some(colon) = line.find(':') else {
            continue;
        };
        let key = line[..colon].trim();
        let mut parts = key.split_whitespace();
        let first = parts.next().unwrap_or("");
        let second = parts.next().unwrap_or("");
        let third = parts.next();
        if third.is_some()
            || !first.eq_ignore_ascii_case("gate")
            || !(second.eq_ignore_ascii_case("node") || second.eq_ignore_ascii_case("nodes"))
        {
            continue;
        }
        let raw = line[colon + 1..].trim();
        if raw.is_empty() || raw.eq_ignore_ascii_case("none") {
            continue;
        }
        for part in raw.split(',') {
            let cleaned = strip_backticks(part).trim_end_matches('!').trim();
            if !cleaned.is_empty() && seen.insert(cleaned.to_string()) {
                gates.push(cleaned.to_string());
            }
        }
    }
    gates
}

fn is_h1_or_h2_heading(line: &str) -> bool {
    let hashes = line.bytes().take_while(|&b| b == b'#').count();
    if hashes != 1 && hashes != 2 {
        return false;
    }
    match line.as_bytes().get(hashes) {
        None => true,
        Some(b) => b.is_ascii_whitespace(),
    }
}

pub fn parse_status_section(markdown: &str) -> Option<String> {
    let normalized = markdown.replace("\r\n", "\n");
    let lines: Vec<&str> = normalized.split('\n').collect();
    let mut fence_char = '\0';
    let mut fence_len = 0usize;
    let mut start = None;

    for (i, &line) in lines.iter().enumerate() {
        if fence_char != '\0' {
            if match_fence_close(line, fence_char, fence_len) {
                fence_char = '\0';
                fence_len = 0;
            }
            continue;
        }
        if let Some((ch, len, _)) = match_fence_open(line) {
            fence_char = ch;
            fence_len = len;
            continue;
        }
        if let Some(rest) = line.strip_prefix("##") {
            if rest.starts_with(|c: char| c.is_ascii_whitespace())
                && rest.trim().eq_ignore_ascii_case("status")
            {
                start = Some(i + 1);
                break;
            }
        }
    }
    let start = start?;

    fence_char = '\0';
    fence_len = 0;
    let mut body = Vec::new();
    for &line in &lines[start..] {
        if fence_char != '\0' {
            body.push(line);
            if match_fence_close(line, fence_char, fence_len) {
                fence_char = '\0';
                fence_len = 0;
            }
            continue;
        }
        if let Some((ch, len, _)) = match_fence_open(line) {
            fence_char = ch;
            fence_len = len;
            body.push(line);
            continue;
        }
        if is_h1_or_h2_heading(line) {
            break;
        }
        body.push(line);
    }
    let joined = body.join("\n");
    let trimmed = joined.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

fn is_leap_year(year: i32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
}

fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap_year(year) {
                29
            } else {
                28
            }
        }
        _ => 0,
    }
}

/// Howard Hinnant's civil date -> days since 1970-01-01.
fn days_from_civil(year: i32, month: u32, day: u32) -> i64 {
    let y = year as i64 - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let m = month as u64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + day as u64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe as i64 - 719_468
}

/// Howard Hinnant's days since 1970-01-01 -> (year, month, day).
fn civil_from_days(z: i64) -> (i32, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = (y + if m <= 2 { 1 } else { 0 }) as i32;
    (year, m as u32, d as u32)
}

fn parse_fixed_digits(s: &str, len: usize) -> Option<u32> {
    if s.len() != len || !s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    s.parse().ok()
}

/// Strictly parses an ISO-like date or UTC/offset timestamp, rejecting invalid
/// calendar dates (such as Feb 30) and returning a canonical ISO string + epoch ms.
pub fn parse_completion_timestamp(raw: &str) -> Option<(String, i64)> {
    let s = strip_backticks(raw.trim());
    if s.len() < 10 {
        return None;
    }
    let bytes = s.as_bytes();
    if bytes[4] != b'-' || bytes[7] != b'-' {
        return None;
    }
    let year = parse_fixed_digits(&s[0..4], 4)? as i32;
    let month = parse_fixed_digits(&s[5..7], 2)?;
    let day = parse_fixed_digits(&s[8..10], 2)?;
    if !(1..=12).contains(&month) || day < 1 || day > days_in_month(year, month) {
        return None;
    }

    let days = days_from_civil(year, month, day);
    if s.len() == 10 {
        return Some((format!("{year:04}-{month:02}-{day:02}"), days * 86_400_000));
    }

    if !matches!(bytes[10], b'T' | b't' | b' ') {
        return None;
    }
    let rest = &s[11..];
    if rest.len() < 5 || rest.as_bytes()[2] != b':' {
        return None;
    }
    let hour = parse_fixed_digits(&rest[0..2], 2)?;
    let minute = parse_fixed_digits(&rest[3..5], 2)?;
    if hour > 23 || minute > 59 {
        return None;
    }

    let mut idx = 5usize;
    let mut second = 0u32;
    let mut millis = 0i64;
    if rest.as_bytes().get(idx) == Some(&b':') {
        if rest.len() < idx + 3 {
            return None;
        }
        second = parse_fixed_digits(&rest[idx + 1..idx + 3], 2)?;
        if second > 59 {
            return None;
        }
        idx += 3;
        if rest.as_bytes().get(idx) == Some(&b'.') {
            idx += 1;
            let frac_start = idx;
            while idx < rest.len() && rest.as_bytes()[idx].is_ascii_digit() {
                idx += 1;
            }
            let frac = &rest[frac_start..idx];
            if frac.is_empty() || frac.len() > 3 {
                return None;
            }
            let mut padded = frac.to_string();
            while padded.len() < 3 {
                padded.push('0');
            }
            millis = padded.parse().ok()?;
        }
    }

    let tz_raw = rest[idx..].trim();
    let offset_ms: i64 = if tz_raw.is_empty()
        || tz_raw.eq_ignore_ascii_case("Z")
        || tz_raw.eq_ignore_ascii_case("UTC")
    {
        0
    } else {
        let sign = match tz_raw.as_bytes().first().copied() {
            Some(b'+') => 1i64,
            Some(b'-') => -1i64,
            _ => return None,
        };
        let tz_body = &tz_raw[1..];
        let (off_h, off_m) = if tz_body.len() == 4 {
            (
                parse_fixed_digits(&tz_body[0..2], 2)?,
                parse_fixed_digits(&tz_body[2..4], 2)?,
            )
        } else if tz_body.len() == 5 && tz_body.as_bytes()[2] == b':' {
            (
                parse_fixed_digits(&tz_body[0..2], 2)?,
                parse_fixed_digits(&tz_body[3..5], 2)?,
            )
        } else {
            return None;
        };
        if off_h > 23 || off_m > 59 {
            return None;
        }
        sign * ((off_h as i64) * 3_600_000 + (off_m as i64) * 60_000)
    };

    let local_ms = days * 86_400_000
        + (hour as i64) * 3_600_000
        + (minute as i64) * 60_000
        + (second as i64) * 1000
        + millis;
    let utc_ms = local_ms - offset_ms;

    let utc_days = utc_ms.div_euclid(86_400_000);
    let rem_ms = utc_ms.rem_euclid(86_400_000);
    let (uy, um, ud) = civil_from_days(utc_days);
    let uh = rem_ms / 3_600_000;
    let umin = (rem_ms % 3_600_000) / 60_000;
    let usec = (rem_ms % 60_000) / 1000;
    let ums = rem_ms % 1000;
    let iso = if ums == 0 {
        format!("{uy:04}-{um:02}-{ud:02}T{uh:02}:{umin:02}:{usec:02}Z")
    } else {
        format!("{uy:04}-{um:02}-{ud:02}T{uh:02}:{umin:02}:{usec:02}.{ums:03}Z")
    };
    Some((iso, utc_ms))
}

fn parse_completion_header(raw_header: &str) -> Option<(String, Option<String>)> {
    let mut cleaned = raw_header.trim();
    // Strip trailing ` ###` if present.
    let without_hash = cleaned.trim_end_matches('#').trim_end();
    if without_hash.len() < cleaned.len()
        && !without_hash.is_empty()
        && cleaned[without_hash.len()..].starts_with(|c: char| c.is_ascii_whitespace())
    {
        cleaned = without_hash;
    }
    if cleaned.is_empty() {
        return None;
    }

    // 1. `<id> (<ts>)`
    if cleaned.ends_with(')') {
        if let Some(open) = cleaned.find('(') {
            let left = cleaned[..open].trim();
            let inside = cleaned[open + 1..cleaned.len() - 1].trim();
            if !left.is_empty()
                && !left.contains(char::is_whitespace)
                && !inside.is_empty()
                && !inside.contains(')')
            {
                return Some((strip_backticks(left).to_string(), Some(inside.to_string())));
            }
        }
    }

    // Split first whitespace-delimited token (or token before tight em/en-dash/pipe).
    let first_ws = cleaned.find(char::is_whitespace);
    if let Some(ws_idx) = first_ws {
        let tok = strip_backticks(&cleaned[..ws_idx]);
        let rest = cleaned[ws_idx..].trim_start();
        for sep in ["—", "–", "--", "-", "|"] {
            if let Some(after) = rest.strip_prefix(sep) {
                if after.starts_with(char::is_whitespace) {
                    let ts = after.trim();
                    if !ts.is_empty() {
                        return Some((tok.to_string(), Some(ts.to_string())));
                    }
                }
            }
        }
    }

    // Tight separator: `ID—ts`, `ID–ts`, `ID|ts`
    for sep in ["—", "–", "|"] {
        if let Some(pos) = cleaned.find(sep) {
            let left = cleaned[..pos].trim();
            let right = cleaned[pos + sep.len()..].trim();
            if !left.is_empty() && !left.contains(char::is_whitespace) && !right.is_empty() {
                return Some((strip_backticks(left).to_string(), Some(right.to_string())));
            }
        }
    }

    if let Some(ws_idx) = first_ws {
        let tok = strip_backticks(&cleaned[..ws_idx]);
        let rest = cleaned[ws_idx..].trim();
        if !tok.is_empty() && !rest.is_empty() {
            return Some((tok.to_string(), Some(rest.to_string())));
        }
    }

    let tok = strip_backticks(cleaned);
    if tok.is_empty() {
        None
    } else {
        Some((tok.to_string(), None))
    }
}

pub fn parse_completion_log(markdown: &str) -> Vec<CompletionLogEntry> {
    let normalized = markdown.replace("\r\n", "\n");
    let lines: Vec<&str> = normalized.split('\n').collect();
    let mut fence_char = '\0';
    let mut fence_len = 0usize;
    let mut start = None;

    for (i, &line) in lines.iter().enumerate() {
        if fence_char != '\0' {
            if match_fence_close(line, fence_char, fence_len) {
                fence_char = '\0';
                fence_len = 0;
            }
            continue;
        }
        if let Some((ch, len, _)) = match_fence_open(line) {
            fence_char = ch;
            fence_len = len;
            continue;
        }
        if let Some(rest) = line.strip_prefix("##") {
            if rest.starts_with(|c: char| c.is_ascii_whitespace()) {
                let words: Vec<&str> = rest.split_whitespace().collect();
                if words.len() == 2
                    && words[0].eq_ignore_ascii_case("completion")
                    && words[1].eq_ignore_ascii_case("log")
                {
                    start = Some(i + 1);
                    break;
                }
            }
        }
    }
    let Some(start) = start else {
        return Vec::new();
    };

    let mut entries = Vec::new();
    let mut cur: Option<(String, Option<String>, Vec<&str>)> = None;
    fence_char = '\0';
    fence_len = 0;

    let flush = |cur: &mut Option<(String, Option<String>, Vec<&str>)>,
                 entries: &mut Vec<CompletionLogEntry>| {
        if let Some((id, raw_ts, body)) = cur.take() {
            let joined = body.join("\n");
            let trimmed_body = joined.trim();
            let parsed_ts = raw_ts.as_deref().and_then(parse_completion_timestamp);
            let invalid_timestamp = raw_ts.is_some() && parsed_ts.is_none();
            let order = entries.len();
            entries.push(CompletionLogEntry {
                id,
                completed_at: parsed_ts.map(|(iso, _)| iso),
                raw_timestamp: raw_ts,
                invalid_timestamp,
                order,
                markdown: if trimmed_body.is_empty() {
                    None
                } else {
                    Some(trimmed_body.to_string())
                },
            });
        }
    };

    for &line in &lines[start..] {
        if fence_char != '\0' {
            if let Some((_, _, ref mut body)) = cur {
                body.push(line);
            }
            if match_fence_close(line, fence_char, fence_len) {
                fence_char = '\0';
                fence_len = 0;
            }
            continue;
        }
        if let Some((ch, len, _)) = match_fence_open(line) {
            fence_char = ch;
            fence_len = len;
            if let Some((_, _, ref mut body)) = cur {
                body.push(line);
            }
            continue;
        }
        if is_h1_or_h2_heading(line) {
            break;
        }
        if let Some(rest) = line.strip_prefix("###") {
            if rest.starts_with(|c: char| c.is_ascii_whitespace()) {
                flush(&mut cur, &mut entries);
                if let Some((id, raw_ts)) = parse_completion_header(rest) {
                    if !id.is_empty() {
                        cur = Some((id, raw_ts, Vec::new()));
                    }
                }
                continue;
            }
        }
        if let Some((_, _, ref mut body)) = cur {
            body.push(line);
        }
    }
    flush(&mut cur, &mut entries);
    entries
}

fn parse_state_tag(raw: &str) -> (Option<NodeState>, Option<String>) {
    let label = raw.trim();
    if label.is_empty() {
        return (None, None);
    }
    let first = label
        .split(|c: char| c.is_ascii_whitespace() || matches!(c, '[' | ':' | '(' | '·' | '@'))
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    let state = match first.as_str() {
        "done" => Some(NodeState::Done),
        "verified" => Some(NodeState::Verified),
        "verifying" => Some(NodeState::Verifying),
        "active" => Some(NodeState::Active),
        "blocked" => Some(NodeState::Blocked),
        "waiting" | "deferred" => Some(NodeState::Waiting),
        "ready" | "unstarted" => Some(NodeState::Unstarted),
        _ => None,
    };
    (state, Some(label.to_string()))
}

/// Extracts a matching trailing `[...]` tag (supporting nested brackets such as `[Active [worker]]`).
fn split_trailing_bracket(s: &str) -> (&str, Option<&str>) {
    let trimmed = s.trim();
    if !trimmed.ends_with(']') {
        return (trimmed, None);
    }
    let bytes = trimmed.as_bytes();
    let mut depth = 0usize;
    let mut open_idx = None;
    for i in (0..bytes.len()).rev() {
        match bytes[i] {
            b']' => depth += 1,
            b'[' => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    open_idx = Some(i);
                    break;
                }
            }
            _ => {}
        }
    }
    if let Some(open) = open_idx {
        let left = trimmed[..open].trim();
        let inside = trimmed[open + 1..trimmed.len() - 1].trim();
        if !left.is_empty() && !inside.is_empty() {
            return (left, Some(inside));
        }
    }
    (trimmed, None)
}

fn parse_task_status_header(raw_header: &str) -> Option<(String, Option<String>, Option<String>)> {
    let mut cleaned = raw_header.trim();
    let without_hash = cleaned.trim_end_matches('#').trim_end();
    if without_hash.len() < cleaned.len()
        && !without_hash.is_empty()
        && cleaned[without_hash.len()..].starts_with(|c: char| c.is_ascii_whitespace())
    {
        cleaned = without_hash;
    }
    if cleaned.is_empty() {
        return None;
    }

    // Standard form: `<target> — <timestamp> [<State>]` (or `<target> [<State>]`).
    let (without_tail, mut state_raw) = split_trailing_bracket(cleaned);

    // Also allow leading state tag before separator: `<target> [<State>] — <timestamp>`.
    let mut header_for_ts = without_tail.to_string();
    if state_raw.is_none() {
        if let Some(ws_idx) = without_tail.find(char::is_whitespace) {
            let target_tok = &without_tail[..ws_idx];
            let rest = without_tail[ws_idx..].trim_start();
            if rest.starts_with('[') {
                let bytes = rest.as_bytes();
                let mut depth = 0usize;
                let mut close_idx = None;
                for (idx, &b) in bytes.iter().enumerate() {
                    if b == b'[' {
                        depth += 1;
                    } else if b == b']' {
                        depth = depth.saturating_sub(1);
                        if depth == 0 {
                            close_idx = Some(idx);
                            break;
                        }
                    }
                }
                if let Some(close) = close_idx {
                    let inside = rest[1..close].trim();
                    let after = rest[close + 1..].trim();
                    if !inside.is_empty() {
                        state_raw = Some(inside);
                        header_for_ts = if after.is_empty() {
                            target_tok.to_string()
                        } else {
                            format!("{target_tok} {after}")
                        };
                    }
                }
            }
        }
    }

    let (target, raw_ts) = parse_completion_header(&header_for_ts)?;
    Some((target, raw_ts, state_raw.map(String::from)))
}

fn is_task_status_log_heading(line: &str) -> bool {
    let Some(rest) = line.strip_prefix("##") else {
        return false;
    };
    if !rest.starts_with(|c: char| c.is_ascii_whitespace()) {
        return false;
    }
    let words: Vec<&str> = rest.split_whitespace().collect();
    matches!(
        words.len(),
        2 if (words[0].eq_ignore_ascii_case("status") || words[0].eq_ignore_ascii_case("task"))
            && words[1].eq_ignore_ascii_case("log")
    ) || matches!(
        words.len(),
        3 if words[0].eq_ignore_ascii_case("task")
            && words[1].eq_ignore_ascii_case("status")
            && words[2].eq_ignore_ascii_case("log")
    )
}

/// Parses an optional `## Task status log` (also accepting `## Status log` or
/// `## Task log`) section containing chronological `### <Parent>/<TaskId> — <ISO timestamp> [<State>]`
/// (or goal-level `### <GoalId> — <ISO timestamp> [<State>]`) status updates.
pub fn parse_task_status_log(markdown: &str) -> Vec<TaskStatusLogEntry> {
    let normalized = markdown.replace("\r\n", "\n");
    let lines: Vec<&str> = normalized.split('\n').collect();
    let mut fence_char = '\0';
    let mut fence_len = 0usize;
    let mut start = None;

    for (i, &line) in lines.iter().enumerate() {
        if fence_char != '\0' {
            if match_fence_close(line, fence_char, fence_len) {
                fence_char = '\0';
                fence_len = 0;
            }
            continue;
        }
        if let Some((ch, len, _)) = match_fence_open(line) {
            fence_char = ch;
            fence_len = len;
            continue;
        }
        if is_task_status_log_heading(line) {
            start = Some(i + 1);
            break;
        }
    }
    let Some(start) = start else {
        return Vec::new();
    };

    struct PendingTaskStatus<'a> {
        target: String,
        raw_ts: Option<String>,
        raw_state: Option<String>,
        body: Vec<&'a str>,
    }

    let mut entries = Vec::new();
    let mut cur: Option<PendingTaskStatus<'_>> = None;
    fence_char = '\0';
    fence_len = 0;

    let flush = |cur: &mut Option<PendingTaskStatus<'_>>, entries: &mut Vec<TaskStatusLogEntry>| {
        if let Some(PendingTaskStatus {
            target,
            raw_ts,
            raw_state,
            body,
        }) = cur.take()
        {
            let joined = body.join("\n");
            let trimmed_body = joined.trim();
            let parsed_ts = raw_ts.as_deref().and_then(parse_completion_timestamp);
            let invalid_timestamp = raw_ts.is_some() && parsed_ts.is_none();
            let (timestamp, timestamp_ms) = match parsed_ts {
                Some((iso, ms)) => (Some(iso), Some(ms)),
                None => (None, None),
            };
            let (state, state_label) = match raw_state.as_deref() {
                Some(s) => parse_state_tag(s),
                None => (None, None),
            };
            let (parent, sub_id) = match target.split_once('/') {
                Some((p, sub)) => (p.trim().to_string(), Some(sub.trim().to_string())),
                None => (target.clone(), None),
            };
            let order = entries.len();
            entries.push(TaskStatusLogEntry {
                target,
                parent,
                sub_id,
                state,
                state_label,
                timestamp,
                timestamp_ms,
                raw_timestamp: raw_ts,
                invalid_timestamp,
                order,
                markdown: if trimmed_body.is_empty() {
                    None
                } else {
                    Some(trimmed_body.to_string())
                },
            });
        }
    };

    for &line in &lines[start..] {
        if fence_char != '\0' {
            if let Some(ref mut pending) = cur {
                pending.body.push(line);
            }
            if match_fence_close(line, fence_char, fence_len) {
                fence_char = '\0';
                fence_len = 0;
            }
            continue;
        }
        if let Some((ch, len, _)) = match_fence_open(line) {
            fence_char = ch;
            fence_len = len;
            if let Some(ref mut pending) = cur {
                pending.body.push(line);
            }
            continue;
        }
        if is_h1_or_h2_heading(line) {
            break;
        }
        if let Some(rest) = line.strip_prefix("###") {
            if rest.starts_with(|c: char| c.is_ascii_whitespace()) {
                flush(&mut cur, &mut entries);
                if let Some((target, raw_ts, raw_state)) = parse_task_status_header(rest) {
                    if !target.is_empty() {
                        cur = Some(PendingTaskStatus {
                            target,
                            raw_ts,
                            raw_state,
                            body: Vec::new(),
                        });
                    }
                }
                continue;
            }
        }
        if let Some(ref mut pending) = cur {
            pending.body.push(line);
        }
    }
    flush(&mut cur, &mut entries);
    entries
}

/// Decreasing chronological order (newest at the top):
/// 1. Valid `timestamp_ms` descending, ahead of untimestamped entries;
/// 2. Higher `order` (later appended entry in `## Task status log`) descending.
pub fn compare_status_updates(a: &StatusUpdate, b: &StatusUpdate) -> Ordering {
    match (a.timestamp_ms, b.timestamp_ms) {
        (Some(ta), Some(tb)) if ta != tb => return tb.cmp(&ta),
        (Some(_), None) => return Ordering::Less,
        (None, Some(_)) => return Ordering::Greater,
        _ => {}
    }
    b.order.cmp(&a.order)
}

#[cfg(test)]
fn compare_natural_id(a: &str, b: &str) -> Ordering {
    let mut ai = a.bytes().peekable();
    let mut bi = b.bytes().peekable();
    loop {
        match (ai.peek().copied(), bi.peek().copied()) {
            (None, None) => return a.cmp(b),
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(ac), Some(bc)) if ac.is_ascii_digit() && bc.is_ascii_digit() => {
                let mut an = String::new();
                while let Some(&c) = ai.peek() {
                    if c.is_ascii_digit() {
                        an.push(c as char);
                        ai.next();
                    } else {
                        break;
                    }
                }
                let mut bn = String::new();
                while let Some(&c) = bi.peek() {
                    if c.is_ascii_digit() {
                        bn.push(c as char);
                        bi.next();
                    } else {
                        break;
                    }
                }
                let at = an.trim_start_matches('0');
                let bt = bn.trim_start_matches('0');
                let cmp = at.len().cmp(&bt.len()).then_with(|| at.cmp(bt));
                if cmp != Ordering::Equal {
                    return cmp;
                }
            }
            (Some(ac), Some(bc)) => {
                let cmp = ac
                    .to_ascii_lowercase()
                    .cmp(&bc.to_ascii_lowercase())
                    .then_with(|| ac.cmp(&bc));
                if cmp != Ordering::Equal {
                    return cmp;
                }
                ai.next();
                bi.next();
            }
        }
    }
}

#[cfg(test)]
pub fn compare_completed_nodes(a: &ViewNode, b: &ViewNode) -> Ordering {
    let ta = a
        .completed_at
        .as_deref()
        .and_then(parse_completion_timestamp)
        .map(|(_, ms)| ms);
    let tb = b
        .completed_at
        .as_deref()
        .and_then(parse_completion_timestamp)
        .map(|(_, ms)| ms);
    match (ta, tb) {
        (Some(xa), Some(xb)) if xa != xb => return xb.cmp(&xa),
        (Some(_), None) => return Ordering::Less,
        (None, Some(_)) => return Ordering::Greater,
        _ => {}
    }
    match (a.completion_order, b.completion_order) {
        (Some(oa), Some(ob)) if oa != ob => return ob.cmp(&oa),
        (Some(_), None) => return Ordering::Less,
        (None, Some(_)) => return Ordering::Greater,
        _ => {}
    }
    if a.level != b.level {
        return b.level.cmp(&a.level);
    }
    compare_natural_id(&b.id, &a.id)
}

#[cfg(test)]
pub fn sort_completed_nodes(nodes: &[ViewNode]) -> Vec<ViewNode> {
    let mut out = nodes.to_vec();
    out.sort_by(compare_completed_nodes);
    out
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TitleStatus {
    pub state: Option<NodeState>,
    pub owner: String,
    pub clean: String,
}

pub fn parse_title_status(title: &str) -> TitleStatus {
    let trimmed = title.trim();
    for (prefix, state, keep_owner) in [
        ("Done", NodeState::Done, false),
        ("Verified", NodeState::Verified, false),
        ("Verifying", NodeState::Verifying, true),
        ("Active", NodeState::Active, true),
        ("Blocked", NodeState::Blocked, true),
        ("Waiting", NodeState::Waiting, true),
        ("Deferred", NodeState::Waiting, true),
    ] {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            if let Some(after_colon) = rest.strip_prefix(':') {
                return TitleStatus {
                    state: Some(state),
                    owner: String::new(),
                    clean: after_colon.trim().to_string(),
                };
            }
            let ws_rest = rest.trim_start();
            if let Some(after_bracket) = ws_rest.strip_prefix('[') {
                if let Some(close) = after_bracket.find(']') {
                    if let Some(after_colon) = after_bracket[close + 1..].strip_prefix(':') {
                        let owner = if keep_owner {
                            after_bracket[..close].trim().to_string()
                        } else {
                            String::new()
                        };
                        return TitleStatus {
                            state: Some(state),
                            owner,
                            clean: after_colon.trim().to_string(),
                        };
                    }
                }
            }
        }
    }

    if let Some(rest) = trimmed.strip_prefix("Done") {
        let boundary = rest
            .chars()
            .next()
            .map(|c| !(c.is_ascii_alphanumeric() || c == '_'))
            .unwrap_or(true);
        if boundary {
            let mut s = rest.trim_start();
            if let Some(after_paren) = s.strip_prefix('(') {
                if let Some(close) = after_paren.find(')') {
                    s = after_paren[close + 1..].trim_start();
                }
            }
            s = s.strip_prefix(':').unwrap_or(s).trim();
            return TitleStatus {
                state: Some(NodeState::Done),
                owner: String::new(),
                clean: s.to_string(),
            };
        }
    }

    TitleStatus {
        state: None,
        owner: String::new(),
        clean: trimmed.to_string(),
    }
}

pub fn short_label(title: &str) -> String {
    let text = parse_title_status(title).clean.replace('`', "");
    let mut split_idx = text.len();
    for pat in [":", ";", "(", " - "] {
        if let Some(pos) = text.find(pat) {
            split_idx = split_idx.min(pos);
        }
    }
    let head = text[..split_idx].trim();
    let clause = if head.contains(' ') {
        head
    } else {
        text.as_str()
    };
    if clause.chars().count() <= 42 {
        return clause.to_string();
    }
    let mut out = String::new();
    for word in clause.split(' ') {
        let next_len = if out.is_empty() {
            word.chars().count()
        } else {
            out.chars().count() + 1 + word.chars().count()
        };
        if next_len > 40 {
            break;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(word);
    }
    if out.is_empty() {
        out = clause.chars().take(40).collect();
    }
    out.push('…');
    out
}

pub fn parse_phases(markdown: &str) -> Vec<PhaseDef> {
    let normalized = markdown.replace("\r\n", "\n");
    let lines: Vec<&str> = normalized.split('\n').collect();
    let start = lines.iter().position(|l| {
        if let Some(rest) = l.strip_prefix("##") {
            if rest.starts_with(|c: char| c.is_ascii_whitespace()) {
                let first = rest.split_whitespace().next().unwrap_or("");
                return first.eq_ignore_ascii_case("phases")
                    || first.eq_ignore_ascii_case("layers")
                    || first.eq_ignore_ascii_case("rings");
            }
        }
        false
    });
    let Some(start) = start else {
        return Vec::new();
    };
    let mut phases = Vec::new();
    for &line in &lines[start + 1..] {
        if line.starts_with("## ") {
            break;
        }
        if !line.starts_with('|') {
            continue;
        }
        let p = split_unescaped_pipes(line);
        if p.len() < 4 {
            continue;
        }
        let id = p[1].trim();
        let name = p[2..p.len() - 1].join("|").trim().replace("\\|", "|");
        if id.is_empty()
            || id.bytes().all(|b| b == b'-')
            || id.eq_ignore_ascii_case("phase")
            || id.eq_ignore_ascii_case("layer")
            || id.eq_ignore_ascii_case("ring")
            || id.eq_ignore_ascii_case("id")
        {
            continue;
        }
        phases.push(PhaseDef {
            id: id.to_string(),
            name: if name.is_empty() {
                id.to_string()
            } else {
                name
            },
        });
    }
    phases
}

pub fn parse_plan(markdown: &str) -> Vec<PlanRow> {
    let normalized = markdown.replace("\r\n", "\n");
    let lines: Vec<&str> = normalized.split('\n').collect();
    let start = lines
        .iter()
        .position(|l| l.starts_with("## Items by level"));
    let Some(start) = start else {
        return Vec::new();
    };
    let mut rows = Vec::new();
    let mut has_neg_col = false;
    let mut seen_header = false;
    for &line in &lines[start + 1..] {
        if line.starts_with("## ") {
            break;
        }
        if !line.starts_with('|') {
            continue;
        }
        let p = split_unescaped_pipes(line);
        let n = p.len();
        if n < 9 {
            continue;
        }
        let first_cell = p[1].trim();
        if !seen_header
            && !first_cell.bytes().all(|b| b == b'-')
            && !(!first_cell.is_empty() && first_cell.bytes().all(|b| b.is_ascii_digit()))
        {
            seen_header = true;
            has_neg_col = n >= 10 && is_negative_control_header(&p[n - 2]);
            continue;
        }
        if first_cell.is_empty() {
            continue;
        }
        let Ok(level) = first_cell.parse::<i32>() else {
            continue;
        };
        let use_neg = has_neg_col && n >= 10;
        let tail = usize::from(use_neg);
        let (needs, pinned_needs) = parse_needs_cell(&p[n - 3 - tail]);
        rows.push(PlanRow {
            id: p[2].trim().to_string(),
            level,
            title: p[3..n - 5 - tail].join("|").trim().replace("\\|", "|"),
            size: p[n - 5 - tail].trim().to_string(),
            hard: p[n - 4 - tail].trim().eq_ignore_ascii_case("yes"),
            needs,
            pinned_needs,
            files: parse_files_cell(&p[n - 2 - tail]),
            negative_control: if use_neg {
                parse_negative_control_cell(&p[n - 2])
            } else {
                None
            },
        });
    }
    rows
}

pub fn parse_sub_plan(markdown: &str) -> Vec<SubPlanRow> {
    let normalized = markdown.replace("\r\n", "\n");
    let lines: Vec<&str> = normalized.split('\n').collect();
    let start = lines
        .iter()
        .position(|l| l.starts_with("## Module sub-DAGs"));
    let Some(start) = start else {
        return Vec::new();
    };
    let mut rows = Vec::new();
    let mut has_neg_col = false;
    let mut seen_header = false;
    for &line in &lines[start + 1..] {
        if line.starts_with("## ") {
            break;
        }
        if !line.starts_with('|') {
            continue;
        }
        let p = split_unescaped_pipes(line);
        let n = p.len();
        if n < 7 {
            continue;
        }
        let parent = p[1].trim();
        let id = p[2].trim();
        if !seen_header && parent.eq_ignore_ascii_case("parent") {
            seen_header = true;
            has_neg_col = n >= 8 && is_negative_control_header(&p[n - 2]);
            continue;
        }
        if parent.is_empty()
            || id.is_empty()
            || parent.eq_ignore_ascii_case("parent")
            || parent.bytes().all(|b| b == b'-')
        {
            continue;
        }
        let use_neg = has_neg_col && n >= 8;
        let tail = usize::from(use_neg);
        let (needs, pinned_needs) = parse_needs_cell(&p[n - 3 - tail]);
        rows.push(SubPlanRow {
            parent: parent.to_string(),
            id: id.to_string(),
            title: p[3..n - 3 - tail].join("|").trim().replace("\\|", "|"),
            needs,
            pinned_needs,
            files: parse_files_cell(&p[n - 2 - tail]),
            negative_control: if use_neg {
                parse_negative_control_cell(&p[n - 2])
            } else {
                None
            },
        });
    }
    rows
}

pub fn phase_of(id: &str, declared_phases: &[PhaseDef]) -> String {
    if !declared_phases.is_empty() {
        let mut sorted: Vec<&PhaseDef> = declared_phases.iter().collect();
        sorted.sort_by_key(|a| std::cmp::Reverse(a.id.len()));
        for p in sorted {
            if id == p.id {
                return p.id.clone();
            }
            if let Some(rest) = id.strip_prefix(&p.id) {
                if rest.starts_with(['-', '.', ':', '_']) {
                    return p.id.clone();
                }
            }
        }
    }
    let bytes = id.as_bytes();
    let alpha_len = bytes.iter().take_while(|b| b.is_ascii_alphabetic()).count();
    if alpha_len > 0 {
        let digit_len = bytes[alpha_len..]
            .iter()
            .take_while(|b| b.is_ascii_digit())
            .count();
        if digit_len > 0 {
            let end = alpha_len + digit_len;
            let boundary = bytes
                .get(end)
                .map(|b| !(b.is_ascii_alphanumeric() || *b == b'_'))
                .unwrap_or(true);
            if boundary {
                return id[..end].to_string();
            }
        }
        if matches!(bytes.get(alpha_len), Some(b'-' | b'_' | b'.' | b':')) {
            return id[..alpha_len].to_string();
        }
    }
    String::new()
}

pub(crate) fn compare_natural_phase(a: &str, b: &str) -> Ordering {
    fn split(s: &str) -> Option<(&str, u64)> {
        let alpha = s.bytes().take_while(|b| b.is_ascii_alphabetic()).count();
        if alpha == 0 || alpha == s.len() {
            return None;
        }
        let num_str = &s[alpha..];
        if !num_str.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        Some((&s[..alpha], num_str.parse().ok()?))
    }
    if let (Some((ap, an)), Some((bp, bn))) = (split(a), split(b)) {
        if ap == bp {
            return an.cmp(&bn);
        }
    }
    a.cmp(b)
}

pub struct ShapeNode<'a> {
    pub id: &'a str,
    pub needs: Vec<&'a str>,
    pub keep_needs: Vec<&'a str>,
}

pub fn shape_problems(nodes: &[ShapeNode<'_>], global_keep_targets: &HashSet<&str>) -> Vec<String> {
    let by_id: HashMap<&str, &ShapeNode<'_>> = nodes.iter().map(|n| (n.id, n)).collect();
    let mut ancestors: HashMap<&str, HashSet<&str>> = HashMap::new();
    let mut on_stack: HashSet<&str> = HashSet::new();
    let mut pending: Vec<(&str, usize)> = Vec::new();
    let mut problems = Vec::new();

    for root in nodes {
        if ancestors.contains_key(root.id) {
            continue;
        }
        pending.push((root.id, 0));
        on_stack.insert(root.id);
        while let Some((top_id, next_idx)) = pending.last().copied() {
            let needs: Vec<&str> = by_id
                .get(top_id)
                .map(|n| {
                    n.needs
                        .iter()
                        .copied()
                        .filter(|req| by_id.contains_key(req))
                        .collect()
                })
                .unwrap_or_default();
            if next_idx < needs.len() {
                pending.last_mut().unwrap().1 += 1;
                let need = needs[next_idx];
                if on_stack.contains(need) {
                    if let Some(from) = pending.iter().position(|(id, _)| *id == need) {
                        let cycle: Vec<&str> = pending[from..].iter().map(|(id, _)| *id).collect();
                        problems.push(format!("CYCLE OF NEEDS: {} -> {need}", cycle.join(" -> ")));
                    }
                } else if !ancestors.contains_key(need) {
                    pending.push((need, 0));
                    on_stack.insert(need);
                }
                continue;
            }
            let mut all = HashSet::new();
            for need in needs {
                all.insert(need);
                if let Some(sub) = ancestors.get(need) {
                    for &a in sub {
                        all.insert(a);
                    }
                }
            }
            ancestors.insert(top_id, all);
            on_stack.remove(top_id);
            pending.pop();
        }
    }

    for n in nodes {
        let needs: Vec<&str> = n
            .needs
            .iter()
            .copied()
            .filter(|x| by_id.contains_key(x))
            .collect();
        let keep: HashSet<&str> = n.keep_needs.iter().copied().collect();
        for &x in &needs {
            if keep.contains(x) || global_keep_targets.contains(x) {
                continue;
            }
            if let Some(&via) = needs
                .iter()
                .find(|&&y| y != x && ancestors.get(y).is_some_and(|a| a.contains(x)))
            {
                problems.push(format!(
                    "REDUNDANT NEED: {} needs {x}, already implied through {via}; remove the edge",
                    n.id
                ));
            }
        }
    }

    problems
}

pub fn build_plan_state(markdown: &str, title_override: &str) -> PlanGraphState {
    let title = if title_override.trim().is_empty() {
        parse_title(markdown)
    } else {
        title_override.trim().to_string()
    };
    let wave_hint = parse_wave_hint(markdown);
    let status_markdown = parse_status_section(markdown);
    let status_html = status_markdown.as_deref().map(render_status_markdown);
    let declared_phases = parse_phases(markdown);
    let declared_gates = parse_gate_nodes(markdown);
    let plan_rows = parse_plan(markdown);
    let sub_rows = parse_sub_plan(markdown);
    let completion_entries = parse_completion_log(markdown);
    let task_status_entries = parse_task_status_log(markdown);
    let mut problems: Vec<String> = Vec::new();

    let mut phase_name_by_id: HashMap<String, String> = HashMap::new();
    let mut declared_order: Vec<String> = Vec::new();
    for p in &declared_phases {
        if phase_name_by_id.contains_key(&p.id) {
            problems.push(format!("DUPLICATE PHASE: {}", p.id));
            continue;
        }
        phase_name_by_id.insert(p.id.clone(), p.name.clone());
        declared_order.push(p.id.clone());
    }

    let mut unique_rows: Vec<PlanRow> = Vec::new();
    let mut row_by_id: HashMap<String, usize> = HashMap::new();
    for r in plan_rows {
        if row_by_id.contains_key(&r.id) {
            problems.push(format!("DUPLICATE ID: {}", r.id));
            continue;
        }
        row_by_id.insert(r.id.clone(), unique_rows.len());
        unique_rows.push(r);
    }

    let mut dependents_map: HashMap<String, Vec<String>> = HashMap::new();
    let mut status_by_id: HashMap<String, NodeState> = HashMap::new();
    let mut meta_by_id: HashMap<String, TitleStatus> = HashMap::new();
    for r in &unique_rows {
        let meta = parse_title_status(&r.title);
        status_by_id.insert(r.id.clone(), meta.state.unwrap_or(NodeState::Unstarted));
        meta_by_id.insert(r.id.clone(), meta);
    }

    for r in &unique_rows {
        for need in &r.needs {
            if need == &r.id {
                problems.push(format!("SELF NEED: {} -> {}", r.id, r.id));
                continue;
            }
            if !row_by_id.contains_key(need) {
                problems.push(format!("UNKNOWN NEED: {} needs unknown id {need}", r.id));
                continue;
            }
            dependents_map
                .entry(need.clone())
                .or_default()
                .push(r.id.clone());
        }
    }

    let mut gate_set: HashSet<String> = HashSet::new();
    for g in &declared_gates {
        if !row_by_id.contains_key(g) {
            problems.push(format!(
                "UNKNOWN GATE NODE: {g} does not match any item in ## Items by level"
            ));
            continue;
        }
        gate_set.insert(g.clone());
    }

    let valid_needs_of = |r: &PlanRow| -> Vec<String> {
        r.needs
            .iter()
            .filter(|n| *n != &r.id && row_by_id.contains_key(*n))
            .cloned()
            .collect()
    };
    let valid_pinned_of = |r: &PlanRow| -> Vec<String> {
        r.pinned_needs
            .iter()
            .filter(|n| *n != &r.id && row_by_id.contains_key(*n))
            .cloned()
            .collect()
    };

    let macro_shape_nodes: Vec<ShapeNode<'_>> = unique_rows
        .iter()
        .map(|r| ShapeNode {
            id: r.id.as_str(),
            needs: r
                .needs
                .iter()
                .filter(|n| *n != &r.id && row_by_id.contains_key(*n))
                .map(String::as_str)
                .collect(),
            keep_needs: r
                .pinned_needs
                .iter()
                .filter(|n| *n != &r.id && row_by_id.contains_key(*n))
                .map(String::as_str)
                .collect(),
        })
        .collect();
    let gate_str_set: HashSet<&str> = gate_set.iter().map(String::as_str).collect();
    let macro_shape = shape_problems(&macro_shape_nodes, &gate_str_set);
    let has_macro_cycle = macro_shape.iter().any(|p| p.starts_with("CYCLE OF NEEDS:"));
    problems.extend(macro_shape);

    if !declared_order.is_empty() {
        let phase_index: HashMap<&str, usize> = declared_order
            .iter()
            .enumerate()
            .map(|(i, id)| (id.as_str(), i))
            .collect();
        for r in &unique_rows {
            let phase_b = phase_of(&r.id, &declared_phases);
            let Some(&idx_b) = phase_index.get(phase_b.as_str()) else {
                continue;
            };
            let pinned: HashSet<String> = valid_pinned_of(r).into_iter().collect();
            for need in valid_needs_of(r) {
                if gate_set.contains(&need) || pinned.contains(&need) {
                    continue;
                }
                let phase_a = phase_of(&need, &declared_phases);
                if let Some(&idx_a) = phase_index.get(phase_a.as_str()) {
                    if idx_b > idx_a + 1 {
                        let next_phase = &declared_order[idx_a + 1];
                        problems.push(format!(
                            "PHASE-SKIPPING NEED: {} ({phase_b}) needs {need} ({phase_a}), skipping intermediate phase(s); funnel {need} into an upper-bound task in {next_phase} and simplify transitive edges",
                            r.id
                        ));
                    }
                }
            }
        }
    }

    if !has_macro_cycle {
        for r in &unique_rows {
            let valid = valid_needs_of(r);
            let expected_level = valid
                .iter()
                .map(|n| unique_rows[row_by_id[n]].level + 1)
                .max()
                .unwrap_or(0);
            if r.level != expected_level {
                problems.push(format!(
                    "LEVEL MISMATCH: {} has level {}, expected {expected_level} from its needs",
                    r.id, r.level
                ));
            }
            let st = status_by_id[&r.id];
            if st == NodeState::Done {
                for need in &valid {
                    if status_by_id[need] != NodeState::Done {
                        problems.push(format!(
                            "DONE BEFORE NEED: {} is Done but {need} is not Done",
                            r.id
                        ));
                    }
                }
            } else if st == NodeState::Verified {
                for need in &valid {
                    let ns = status_by_id[need];
                    if ns != NodeState::Done && ns != NodeState::Verified {
                        problems.push(format!(
                            "VERIFIED BEFORE NEED: {} is Verified but {need} is {}",
                            r.id,
                            ns.as_str()
                        ));
                    }
                }
            }
        }
    }

    let mut nodes: Vec<ViewNode> = unique_rows
        .iter()
        .map(|r| {
            let meta = &meta_by_id[&r.id];
            let state = status_by_id[&r.id];
            let valid_needs = valid_needs_of(r);
            let ready = state == NodeState::Unstarted
                && valid_needs
                    .iter()
                    .all(|n| status_by_id[n] == NodeState::Done);
            ViewNode {
                id: r.id.clone(),
                level: r.level,
                title: r.title.clone(),
                clean_title: meta.clean.clone(),
                short: short_label(&r.title),
                phase: phase_of(&r.id, &declared_phases),
                owner: meta.owner.clone(),
                files: r.files.clone(),
                size: r.size.clone(),
                hard: r.hard,
                gate: gate_set.contains(&r.id),
                needs: valid_needs,
                pinned_needs: valid_pinned_of(r),
                dependents: dependents_map.remove(&r.id).unwrap_or_default(),
                negative_control: r.negative_control.clone(),
                state,
                ready,
                completed_at: None,
                completion_order: None,
                completion_markdown: None,
                completion_html: None,
                status_updates: Vec::new(),
                subnodes: Vec::new(),
                subedges: Vec::new(),
            }
        })
        .collect();

    let node_idx_by_id: HashMap<String, usize> = nodes
        .iter()
        .enumerate()
        .map(|(i, n)| (n.id.clone(), i))
        .collect();

    let mut seen_completion: HashSet<String> = HashSet::new();
    for entry in completion_entries {
        let Some(&idx) = node_idx_by_id.get(&entry.id) else {
            problems.push(format!(
                "COMPLETION LOG UNKNOWN ID: {} does not match any item in ## Items by level",
                entry.id
            ));
            continue;
        };
        if !seen_completion.insert(entry.id.clone()) {
            problems.push(format!("COMPLETION LOG DUPLICATE ID: {}", entry.id));
            continue;
        }
        if entry.invalid_timestamp {
            if let Some(raw_ts) = &entry.raw_timestamp {
                problems.push(format!(
                    "COMPLETION LOG INVALID TIMESTAMP: {} has invalid timestamp \"{raw_ts}\"",
                    entry.id
                ));
            }
        }
        let target = &mut nodes[idx];
        target.completed_at = entry.completed_at;
        target.completion_order = Some(entry.order);
        target.completion_html = entry.markdown.as_deref().map(render_completion_markdown);
        target.completion_markdown = entry.markdown;
    }

    let mut sub_by_parent: HashMap<String, Vec<SubPlanRow>> = HashMap::new();
    let mut sub_parent_order: Vec<String> = Vec::new();
    let mut seen_sub: HashSet<(String, String)> = HashSet::new();
    for sub in sub_rows {
        if !node_idx_by_id.contains_key(&sub.parent) {
            problems.push(format!(
                "SUBDAG UNKNOWN PARENT: {}/{} references unknown parent {}",
                sub.parent, sub.id, sub.parent
            ));
            continue;
        }
        if !seen_sub.insert((sub.parent.clone(), sub.id.clone())) {
            problems.push(format!("SUBDAG DUPLICATE ID: {}/{}", sub.parent, sub.id));
            continue;
        }
        if !sub_by_parent.contains_key(&sub.parent) {
            sub_parent_order.push(sub.parent.clone());
        }
        sub_by_parent
            .entry(sub.parent.clone())
            .or_default()
            .push(sub);
    }

    let empty_global: HashSet<&str> = HashSet::new();
    for parent_id in sub_parent_order {
        let list = &sub_by_parent[&parent_id];
        let parent_idx = node_idx_by_id[&parent_id];
        let parent_state = nodes[parent_idx].state;
        let sub_ids: HashSet<&str> = list.iter().map(|s| s.id.as_str()).collect();
        let mut sub_state: HashMap<&str, NodeState> = HashMap::new();
        let mut sub_meta: HashMap<&str, TitleStatus> = HashMap::new();
        let mut sub_dependents: HashMap<&str, Vec<String>> = HashMap::new();
        let mut subedges: Vec<SubEdge> = Vec::new();

        for s in list {
            let meta = parse_title_status(&s.title);
            sub_state.insert(s.id.as_str(), meta.state.unwrap_or(NodeState::Unstarted));
            sub_meta.insert(s.id.as_str(), meta);
        }
        for s in list {
            for need in &s.needs {
                if need == &s.id {
                    problems.push(format!("SUBDAG CYCLE ({parent_id}): {} -> {}", s.id, s.id));
                    continue;
                }
                if !sub_ids.contains(need.as_str()) {
                    problems.push(format!(
                        "SUBDAG UNKNOWN NEED ({parent_id}): {} needs unknown sub-node {need}",
                        s.id
                    ));
                    continue;
                }
                sub_dependents
                    .entry(need.as_str())
                    .or_default()
                    .push(s.id.clone());
                subedges.push(SubEdge {
                    from: need.clone(),
                    to: s.id.clone(),
                });
            }
        }
        let local_shape_nodes: Vec<ShapeNode<'_>> = list
            .iter()
            .map(|s| ShapeNode {
                id: s.id.as_str(),
                needs: s
                    .needs
                    .iter()
                    .filter(|need| *need != &s.id && sub_ids.contains(need.as_str()))
                    .map(String::as_str)
                    .collect(),
                keep_needs: s
                    .pinned_needs
                    .iter()
                    .filter(|need| *need != &s.id && sub_ids.contains(need.as_str()))
                    .map(String::as_str)
                    .collect(),
            })
            .collect();
        for p in shape_problems(&local_shape_nodes, &empty_global) {
            problems.push(format!("SUBDAG ({parent_id}) {p}"));
        }

        let mut view_subs = Vec::with_capacity(list.len());
        for s in list {
            let meta = &sub_meta[s.id.as_str()];
            let st = sub_state[s.id.as_str()];
            let valid_needs: Vec<String> = s
                .needs
                .iter()
                .filter(|need| *need != &s.id && sub_ids.contains(need.as_str()))
                .cloned()
                .collect();
            if st == NodeState::Done {
                for need in &valid_needs {
                    if sub_state[need.as_str()] != NodeState::Done {
                        problems.push(format!(
                            "SUBDAG DONE BEFORE NEED ({parent_id}): {} is Done but {need} is not Done",
                            s.id
                        ));
                    }
                }
            } else if st == NodeState::Verified {
                for need in &valid_needs {
                    let ns = sub_state[need.as_str()];
                    if ns != NodeState::Done && ns != NodeState::Verified {
                        problems.push(format!(
                            "SUBDAG VERIFIED BEFORE NEED ({parent_id}): {} is Verified but {need} is {}",
                            s.id,
                            ns.as_str()
                        ));
                    }
                }
            }
            if parent_state == NodeState::Done && st != NodeState::Done {
                problems.push(format!(
                    "SUBDAG INCOMPLETE IN DONE PARENT ({parent_id}): {} is {} while parent {parent_id} is Done",
                    s.id,
                    st.as_str()
                ));
            }
            if parent_state == NodeState::Verified
                && st != NodeState::Done
                && st != NodeState::Verified
            {
                problems.push(format!(
                    "SUBDAG INCOMPLETE IN VERIFIED PARENT ({parent_id}): {} is {} while parent {parent_id} is Verified",
                    s.id,
                    st.as_str()
                ));
            }
            let ready = st == NodeState::Unstarted
                && valid_needs
                    .iter()
                    .all(|need| sub_state[need.as_str()] == NodeState::Done);
            view_subs.push(ViewSubNode {
                parent: parent_id.clone(),
                id: s.id.clone(),
                title: s.title.clone(),
                clean_title: meta.clean.clone(),
                short: short_label(&s.title),
                owner: meta.owner.clone(),
                files: s.files.clone(),
                needs: valid_needs,
                pinned_needs: s
                    .pinned_needs
                    .iter()
                    .filter(|need| *need != &s.id && sub_ids.contains(need.as_str()))
                    .cloned()
                    .collect(),
                dependents: sub_dependents.remove(s.id.as_str()).unwrap_or_default(),
                negative_control: s.negative_control.clone(),
                state: st,
                ready,
                status_updates: Vec::new(),
            });
        }
        nodes[parent_idx].subnodes = view_subs;
        nodes[parent_idx].subedges = subedges;
    }

    // Validate and attach `## Task status log` entries (sorted newest-first).
    for entry in task_status_entries {
        if entry.invalid_timestamp {
            if let Some(raw_ts) = &entry.raw_timestamp {
                problems.push(format!(
                    "TASK STATUS LOG INVALID TIMESTAMP: {} has invalid timestamp \"{raw_ts}\"",
                    entry.target
                ));
            }
        }
        let html = entry.markdown.as_deref().map(render_completion_markdown);
        let update = StatusUpdate {
            target: entry.target.clone(),
            parent: entry.parent.clone(),
            sub_id: entry.sub_id.clone(),
            state: entry.state,
            state_label: entry.state_label,
            timestamp: entry.timestamp,
            timestamp_ms: entry.timestamp_ms,
            order: entry.order,
            markdown: entry.markdown,
            html,
        };
        let Some(&node_idx) = node_idx_by_id.get(&entry.parent) else {
            problems.push(format!(
                "TASK STATUS LOG UNKNOWN TARGET: {} does not match any item in ## Items by level",
                entry.target
            ));
            continue;
        };
        if let Some(ref sid) = entry.sub_id {
            if let Some(sub) = nodes[node_idx].subnodes.iter_mut().find(|s| s.id == *sid) {
                sub.status_updates.push(update);
            } else {
                problems.push(format!(
                    "TASK STATUS LOG UNKNOWN TARGET: {} does not match any task in ## Module sub-DAGs",
                    entry.target
                ));
            }
        } else {
            nodes[node_idx].status_updates.push(update);
        }
    }
    for n in &mut nodes {
        n.status_updates.sort_by(compare_status_updates);
        for sn in &mut n.subnodes {
            sn.status_updates.sort_by(compare_status_updates);
        }
    }

    // Deduplicate problems preserving order.
    let mut seen_prob = HashSet::new();
    let dedup_problems: Vec<String> = problems
        .into_iter()
        .filter(|p| seen_prob.insert(p.clone()))
        .collect();

    let summary = summarize_graph(&nodes, &phase_name_by_id, &declared_order, &wave_hint);
    PlanGraphState {
        title,
        status_markdown,
        status_html,
        summary,
        nodes,
        problems: dedup_problems,
    }
}

pub fn summarize_graph(
    nodes: &[ViewNode],
    phase_names: &HashMap<String, String>,
    declared_order: &[String],
    wave_hint: &str,
) -> GraphSummary {
    let mut goals = ProgressCounts {
        total: nodes.len(),
        ..Default::default()
    };
    let mut tasks = ProgressCounts::default();
    let mut subdag_parents = 0usize;
    let mut phase_map: HashMap<String, PhaseSummary> = HashMap::new();

    for n in nodes {
        let parent_actionable = matches!(
            n.state,
            NodeState::Done | NodeState::Verified | NodeState::Verifying | NodeState::Active
        ) || n.ready;

        if !n.subnodes.is_empty() {
            subdag_parents += 1;
            tasks.total += n.subnodes.len();
            for sn in &n.subnodes {
                match sn.state {
                    NodeState::Done => tasks.done += 1,
                    NodeState::Verified => tasks.verified += 1,
                    NodeState::Verifying => tasks.verifying += 1,
                    NodeState::Active => tasks.active += 1,
                    NodeState::Blocked => tasks.blocked += 1,
                    NodeState::Waiting => tasks.deferred += 1,
                    NodeState::Unstarted => {
                        if sn.ready && parent_actionable {
                            tasks.ready += 1;
                        } else {
                            tasks.waiting += 1;
                        }
                    }
                }
            }
        }

        match n.state {
            NodeState::Done => goals.done += 1,
            NodeState::Verified => goals.verified += 1,
            NodeState::Verifying => goals.verifying += 1,
            NodeState::Active => goals.active += 1,
            NodeState::Blocked => goals.blocked += 1,
            NodeState::Waiting => goals.deferred += 1,
            NodeState::Unstarted => {
                if n.ready {
                    goals.ready += 1;
                } else {
                    goals.waiting += 1;
                }
            }
        }

        if !n.phase.is_empty() {
            let p = phase_map
                .entry(n.phase.clone())
                .or_insert_with(|| PhaseSummary {
                    id: n.phase.clone(),
                    name: phase_names
                        .get(&n.phase)
                        .cloned()
                        .unwrap_or_else(|| n.phase.clone()),
                    total: 0,
                    done: 0,
                    verified: 0,
                    verifying: 0,
                    active: 0,
                    ready: 0,
                    blocked: 0,
                });
            p.total += 1;
            match n.state {
                NodeState::Done => p.done += 1,
                NodeState::Verified => p.verified += 1,
                NodeState::Verifying => p.verifying += 1,
                NodeState::Active => p.active += 1,
                NodeState::Blocked => p.blocked += 1,
                NodeState::Unstarted if n.ready => p.ready += 1,
                _ => {}
            }
        }
    }

    let declared_rank: HashMap<&str, usize> = declared_order
        .iter()
        .enumerate()
        .map(|(i, id)| (id.as_str(), i))
        .collect();
    let mut phases: Vec<PhaseSummary> = phase_map.into_values().collect();
    phases.sort_by(|a, b| {
        match (
            declared_rank.get(a.id.as_str()),
            declared_rank.get(b.id.as_str()),
        ) {
            (Some(ra), Some(rb)) => ra.cmp(rb),
            (Some(_), None) => Ordering::Less,
            (None, Some(_)) => Ordering::Greater,
            (None, None) => compare_natural_phase(&a.id, &b.id),
        }
    });
    let phase_order: Vec<String> = phases.iter().map(|p| p.id.clone()).collect();

    let mut phases_progress = ProgressCounts {
        total: phases.len(),
        ..Default::default()
    };
    for p in &phases {
        if p.total > 0 && p.done == p.total {
            phases_progress.done += 1;
        } else if p.total > 0 && p.done + p.verified == p.total {
            phases_progress.verified += 1;
        } else if p.blocked > 0 {
            phases_progress.blocked += 1;
        } else if p.active > 0 {
            phases_progress.active += 1;
        } else if p.verifying > 0 {
            phases_progress.verifying += 1;
        } else if p.ready > 0 {
            phases_progress.ready += 1;
        } else {
            phases_progress.waiting += 1;
        }
    }

    let wave = if !wave_hint.is_empty() {
        wave_hint.to_string()
    } else if let Some(live) = phases
        .iter()
        .find(|p| p.active > 0 || p.verifying > 0 || p.verified > 0 || p.ready > 0)
    {
        format!("{} · {}", live.id, live.name)
    } else {
        String::new()
    };

    GraphSummary {
        total: goals.total,
        done: goals.done,
        verified: goals.verified,
        verifying: goals.verifying,
        active: goals.active,
        ready: goals.ready,
        waiting: goals.waiting,
        deferred: goals.deferred,
        blocked: goals.blocked,
        subdag_parents,
        subnode_total: tasks.total,
        subnode_done: tasks.done,
        phases_progress,
        goals,
        tasks,
        wave,
        phase_order,
        phases,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_helpers_phases_prefixes_and_short_labels() {
        let md = "# Atlas Engine DAG\n\nCurrent wave: Wave 2 · Core Storage\n";
        assert_eq!(parse_title(md), "Atlas Engine DAG");
        assert_eq!(parse_wave_hint(md), "Wave 2 · Core Storage");
        assert_eq!(parse_title("no heading"), "Project Plan DAG");
        assert_eq!(
            split_unescaped_pipes(r"| 0 | A | Foo \| Bar | S |"),
            vec!["", " 0 ", " A ", r" Foo \| Bar ", " S ", ""]
        );

        let phases_md = "## Phases\n| Phase | Title |\n|---|---|\n| P0 | Foundation |\n| P1 | Core \\| Engine |\n";
        assert_eq!(
            parse_phases(phases_md),
            vec![
                PhaseDef {
                    id: "P0".into(),
                    name: "Foundation".into()
                },
                PhaseDef {
                    id: "P1".into(),
                    name: "Core | Engine".into()
                },
            ]
        );
        let legacy_md = "## Rings\n| Ring | Title |\n|---|---|\n| R0 | Bootstrap |\n";
        assert_eq!(parse_phases(legacy_md)[0].id, "R0");

        let declared = vec![
            PhaseDef {
                id: "P1".into(),
                name: "One".into(),
            },
            PhaseDef {
                id: "P10".into(),
                name: "Ten".into(),
            },
            PhaseDef {
                id: "CORE".into(),
                name: "Core".into(),
            },
        ];
        assert_eq!(phase_of("P10-01", &declared), "P10");
        assert_eq!(phase_of("P1-02", &declared), "P1");
        assert_eq!(phase_of("CORE_03", &declared), "CORE");
        assert_eq!(phase_of("R2-01", &[]), "R2");
        assert_eq!(phase_of("OPS-04", &[]), "OPS");

        let done = parse_title_status("Done [alice]: Finished task");
        assert_eq!(done.state, Some(NodeState::Done));
        assert_eq!(done.owner, "");
        assert_eq!(done.clean, "Finished task");

        let verified = parse_title_status("Verified [bob]: Clean");
        assert_eq!(verified.state, Some(NodeState::Verified));
        assert_eq!(verified.owner, "");

        let active = parse_title_status("Active [worker-1]: Building");
        assert_eq!(active.state, Some(NodeState::Active));
        assert_eq!(active.owner, "worker-1");

        assert!(short_label("Active [w]: This is an extremely long title that definitely exceeds forty two characters cleanly").ends_with('…'));
    }

    #[test]
    fn validates_sample_plan_dag_and_completion_log() {
        let sample = include_str!("../examples/sample_plan_dag.md");
        let state = build_plan_state(sample, "");
        assert_eq!(state.problems, Vec::<String>::new());
        assert_eq!(state.title, "Atlas Embedded Storage Engine Plan DAG");
        assert_eq!(state.summary.total, 9);
        assert_eq!(state.summary.subdag_parents, 5);
        assert_eq!(state.summary.subnode_total, 16);
        assert_eq!(state.summary.subnode_done, 12);
        assert!(state
            .status_html
            .as_deref()
            .unwrap()
            .contains("<h3>Wave 2 Snapshot</h3>"));

        let done_nodes = sort_completed_nodes(
            &state
                .nodes
                .iter()
                .filter(|n| n.state == NodeState::Done)
                .cloned()
                .collect::<Vec<_>>(),
        );
        let ids: Vec<&str> = done_nodes.iter().map(|n| n.id.as_str()).collect();
        assert_eq!(ids, vec!["P0-03", "P0-02", "P0-01"]);
        assert_eq!(
            done_nodes[0].completed_at.as_deref(),
            Some("2026-11-29T19:10:00Z")
        );
        assert_eq!(done_nodes[0].completion_order, Some(2));
        assert!(done_nodes[0]
            .completion_html
            .as_deref()
            .unwrap()
            .contains("92/92"));
    }

    #[test]
    fn parses_timestamps_strictly_and_handles_all_separators() {
        assert_eq!(
            parse_completion_timestamp("2026-11-30T00:47Z").unwrap().0,
            "2026-11-30T00:47:00Z"
        );
        assert_eq!(
            parse_completion_timestamp("2026-11-30 00:47").unwrap().0,
            "2026-11-30T00:47:00Z"
        );
        assert_eq!(
            parse_completion_timestamp("2026-11-30 00:47:19 UTC")
                .unwrap()
                .0,
            "2026-11-30T00:47:19Z"
        );
        assert_eq!(
            parse_completion_timestamp("2026-11-30T00:47:19-07:00")
                .unwrap()
                .0,
            "2026-11-30T07:47:19Z"
        );
        assert_eq!(
            parse_completion_timestamp("2026-11-30T00:47:19+0200")
                .unwrap()
                .0,
            "2026-11-29T22:47:19Z"
        );
        assert_eq!(
            parse_completion_timestamp("2026-11-30").unwrap().0,
            "2026-11-30"
        );
        assert!(parse_completion_timestamp("2026-02-30T12:00Z").is_none());
        assert!(parse_completion_timestamp("2026-11-30T25:00Z").is_none());
        assert!(parse_completion_timestamp("not-a-timestamp").is_none());
    }

    #[test]
    fn validates_gate_nodes_pinned_edges_and_negative_controls() {
        let md = r#"# Gate & Neg Test

Gate nodes: `P0-01`

## Phases
| Phase | Title |
| --- | --- |
| P0 | Spec & Approval |
| P1 | Core Build |
| P2 | Integration |

## Items by level
| Level | Id | Title | Size | Hard | Needs | Files | Negative control |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | P0-01 | Done: Spec approval gate | S | no | none | docs/spec.md | Unsigned spec must fail check |
| 1 | P1-01 | Done: Core \| engine | M | yes | P0-01 | src/core.rs | Corrupt frame \| CRC must fail |
| 2 | P1-02 | Done: Core API | M | no | P0-01, P1-01 | src/api.rs | none |
| 3 | P2-01 | End-to-end integration | M | no | P0-01, P1-01!, P1-02 | src/e2e.rs | - |

## Module sub-DAGs
| Parent | Id | Title | Needs | Files | Must fail |
| --- | --- | --- | --- | --- | --- |
| P2-01 | spec_check | Done: Verify contract | none | src/e2e_check.rs | Bad version must fail |
| P2-01 | runner | Run pipeline | spec_check | src/e2e_run.rs | — |
| P2-01 | report | Emit final report | spec_check!, runner | src/e2e_report.rs | Empty input returns Err |
"#;
        assert_eq!(parse_gate_nodes(md), vec!["P0-01"]);
        let s = build_plan_state(md, "");
        assert_eq!(s.problems, Vec::<String>::new());
        let p0 = s.nodes.iter().find(|n| n.id == "P0-01").unwrap();
        assert!(p0.gate);
        assert_eq!(
            p0.negative_control.as_deref(),
            Some("Unsigned spec must fail check")
        );

        let p1 = s.nodes.iter().find(|n| n.id == "P1-01").unwrap();
        assert_eq!(p1.title, "Done: Core | engine");
        assert_eq!(
            p1.negative_control.as_deref(),
            Some("Corrupt frame | CRC must fail")
        );

        let p2 = s.nodes.iter().find(|n| n.id == "P2-01").unwrap();
        assert_eq!(p2.needs, vec!["P0-01", "P1-01", "P1-02"]);
        assert_eq!(p2.pinned_needs, vec!["P1-01"]);
        assert_eq!(p2.negative_control, None);

        let report = p2.subnodes.iter().find(|sn| sn.id == "report").unwrap();
        assert_eq!(report.needs, vec!["spec_check", "runner"]);
        assert_eq!(report.pinned_needs, vec!["spec_check"]);
        assert_eq!(
            report.negative_control.as_deref(),
            Some("Empty input returns Err")
        );
    }

    #[test]
    fn reports_structural_and_status_problems() {
        let md = r#"# Bad Plan

Gate nodes: P0-01, GHOST

## Phases
| Phase | Title |
|---|---|
| P0 | Zero |
| P0 | Dup |
| P1 | One |
| P2 | Two |

## Items by level
| Level | Id | Title | Size | Hard | Needs | Files |
|---|---|---|---|---|---|---|
| 0 | P0-01 | Active [w]: Root | S | no | none | a.rs |
| 0 | P0-01 | Dup id | S | no | none | b.rs |
| 1 | P1-01 | Done: Done before need | S | no | P0-01 | c.rs |
| 2 | P2-01 | Skips phase & redundant | S | no | P0-01, P1-01 | d.rs |
| 1 | P1-02 | Self & unknown | S | no | P1-02, MISSING | e.rs |
"#;
        let s = build_plan_state(md, "");
        assert!(s.problems.iter().any(|p| p.contains("DUPLICATE PHASE: P0")));
        assert!(s.problems.iter().any(|p| p.contains("DUPLICATE ID: P0-01")));
        assert!(s
            .problems
            .iter()
            .any(|p| p.contains("UNKNOWN GATE NODE: GHOST")));
        assert!(s
            .problems
            .iter()
            .any(|p| p.contains("DONE BEFORE NEED: P1-01")));
        assert!(s
            .problems
            .iter()
            .any(|p| p.contains("SELF NEED: P1-02 -> P1-02")));
        assert!(s
            .problems
            .iter()
            .any(|p| p.contains("UNKNOWN NEED: P1-02 needs unknown id MISSING")));
        // P0-01 is a declared Gate node so P2-01 -> P0-01 is exempt from REDUNDANT and PHASE-SKIPPING.
        assert!(!s
            .problems
            .iter()
            .any(|p| p.contains("REDUNDANT NEED: P2-01")));
        assert!(!s
            .problems
            .iter()
            .any(|p| p.contains("PHASE-SKIPPING NEED: P2-01")));
    }

    #[test]
    fn reports_phase_skipping_redundant_cycles_subdag_and_completion_log_errors() {
        let md = r#"# Validation Test

## Status

### Active Focus
```bash
# hash inside code fence must not terminate Status
## double hash inside code fence must not terminate Status
```

## Phases
| Phase | Title |
|---|---|
| P0 | Base |
| P1 | Mid |
| P2 | Top |

## Items by level
| Level | Id | Title | Size | Hard | Needs | Files |
|---|---|---|---|---|---|---|
| 0 | P0-01 | Done: Base | S | no | none | a.rs |
| 1 | P1-01 | Done: Mid | S | no | P0-01 | b.rs |
| 2 | P2-01 | Active [w1]: Top | S | no | P0-01, P1-01 | c.rs |

## Module sub-DAGs
| Parent | Id | Title | Needs | Files |
|---|---|---|---|---|
| NOPE | x | Orphan | none | x.rs |
| P0-01 | m1 | Active [w1]: Incomplete in done | none | m1.rs |
| P2-01 | r1 | Active [w1]: Base | none | r1.rs |
| P2-01 | r2 | Done: Premature done | r1 | r2.rs |
| P2-01 | r3 | Redundant | r1, r2 | r3.rs |

## Completion log

### P0-01 — 2026-11-28T10:00Z
First.

### P0-01 -- 2026-11-29 12:00
Duplicate.

### GHOST (2026-11-30T00:00Z)
Unknown.

### P1-01 | not-a-date
Bad date.
"#;
        let status = parse_status_section(md).unwrap();
        assert!(status.contains("## double hash inside code fence"));

        let s = build_plan_state(md, "");
        assert!(s
            .problems
            .iter()
            .any(|p| p.contains("PHASE-SKIPPING NEED: P2-01")));
        assert!(s
            .problems
            .iter()
            .any(|p| p.contains("REDUNDANT NEED: P2-01")));
        assert!(s
            .problems
            .iter()
            .any(|p| p.contains("SUBDAG UNKNOWN PARENT: NOPE/x")));
        assert!(s
            .problems
            .iter()
            .any(|p| p.contains("SUBDAG INCOMPLETE IN DONE PARENT (P0-01)")));
        assert!(s
            .problems
            .iter()
            .any(|p| p.contains("SUBDAG DONE BEFORE NEED (P2-01)")));
        assert!(s
            .problems
            .iter()
            .any(|p| p.contains("SUBDAG (P2-01) REDUNDANT NEED: r3")));
        assert!(s
            .problems
            .iter()
            .any(|p| p.contains("COMPLETION LOG DUPLICATE ID: P0-01")));
        assert!(s
            .problems
            .iter()
            .any(|p| p.contains("COMPLETION LOG UNKNOWN ID: GHOST")));
        assert!(s
            .problems
            .iter()
            .any(|p| p.contains("COMPLETION LOG INVALID TIMESTAMP: P1-01")));
    }

    #[test]
    fn parses_task_status_log_and_sorts_newest_first_regardless_of_file_order() {
        let md = r#"# Task Status Log Test

## Items by level
| Level | Id | Title | Size | Hard | Needs | Files |
|---|---|---|---|---|---|---|
| 0 | P0-01 | Active [w1]: Core engine | M | no | none | src/core.rs |

## Module sub-DAGs
| Parent | Id | Title | Needs | Files |
|---|---|---|---|---|
| P0-01 | parser | Done: Parser module | none | src/parser.rs |
| P0-01 | eval | Active [w1]: Evaluator | parser | src/eval.rs |

## Task status log

### P0-01/parser — 2026-12-01T10:00Z [Active]
Started parser implementation.

### P0-01/parser — 2026-12-01T12:30Z [Done]
All `32/32` tests pass with **98%** coverage.

### P0-01/parser — 2026-12-01T11:15Z [Verifying]
Out-of-order prepended-style middle timestamp; must still sort between Done and Active.

### P0-01/eval [Active [w1]] — 2026-12-02T09:00Z
Implementing evaluator loop.

### P0-01 — 2026-12-02T10:00Z [Active]
Goal-level update on `P0-01`.

### P0-01/ghost — 2026-12-02T11:00Z [Active]
Unknown task should be flagged.

### P0-01/eval — not-a-timestamp [Blocked]
Bad timestamp should be flagged.
"#;
        let s = build_plan_state(md, "");
        assert!(s
            .problems
            .iter()
            .any(|p| p.contains("TASK STATUS LOG UNKNOWN TARGET: P0-01/ghost")));
        assert!(s
            .problems
            .iter()
            .any(|p| p.contains("TASK STATUS LOG INVALID TIMESTAMP: P0-01/eval")));

        let goal = &s.nodes[0];
        assert_eq!(goal.status_updates.len(), 1);
        assert_eq!(goal.status_updates[0].state, Some(NodeState::Active));
        assert_eq!(
            goal.status_updates[0].timestamp.as_deref(),
            Some("2026-12-02T10:00:00Z")
        );

        let parser = goal.subnodes.iter().find(|sn| sn.id == "parser").unwrap();
        assert_eq!(parser.status_updates.len(), 3);
        let ts: Vec<&str> = parser
            .status_updates
            .iter()
            .map(|u| u.timestamp.as_deref().unwrap())
            .collect();
        assert_eq!(
            ts,
            vec![
                "2026-12-01T12:30:00Z",
                "2026-12-01T11:15:00Z",
                "2026-12-01T10:00:00Z"
            ]
        );
        assert_eq!(parser.status_updates[0].state, Some(NodeState::Done));
        assert!(parser.status_updates[0]
            .html
            .as_deref()
            .unwrap()
            .contains("<strong>98%</strong>"));

        let eval = goal.subnodes.iter().find(|sn| sn.id == "eval").unwrap();
        assert_eq!(eval.status_updates.len(), 2);
        // Timestamped entry sorts ahead of untimestamped entry.
        assert_eq!(
            eval.status_updates[0].timestamp.as_deref(),
            Some("2026-12-02T09:00:00Z")
        );
        assert_eq!(eval.status_updates[0].state, Some(NodeState::Active));
        assert_eq!(
            eval.status_updates[0].state_label.as_deref(),
            Some("Active [w1]")
        );
        assert_eq!(eval.status_updates[1].timestamp, None);
        assert_eq!(eval.status_updates[1].state, Some(NodeState::Blocked));
    }
}
