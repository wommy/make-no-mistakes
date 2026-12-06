// Pure-Rust Sugiyama layered graph layout with count-balanced layers,
// aspect-ratio targeting, crossing minimization, Pool-Adjacent-Violators
// horizontal narrowing, nested sub-DAG sizing, and disjoint phase bands.

use std::collections::{BTreeMap, HashMap, HashSet};

use crate::layout::{BoxNode, BoxRect, Graph, Layout, LayoutEdge, Point, SubLayout};
use crate::narrow::{narrow, Kid, NarrowEdge, Section};
use crate::subdag::{apply_group_bands, enforce_group_bands, layout_sub_dag, ordered_groups};

const PAD: f64 = 20.0;
const GAP_X: f64 = 26.0;
const GAP_Y: f64 = 54.0;
const LANE: f64 = 8.0;
const BAND: (f64, f64) = (0.4, 0.6);
const TARGET: f64 = 0.5;
const ROOM: f64 = 1.25;
const SPLIT_PASSES: usize = 4;

pub fn sugiyama_layout(
    g: &Graph,
    prev: Option<&BTreeMap<String, i32>>,
    prev_at: Option<&HashMap<String, Point>>,
    prev_edges: Option<&[LayoutEdge]>,
    prev_k: Option<usize>,
) -> Layout {
    let has_subdags = g
        .nodes
        .iter()
        .any(|n| n.subdag.as_ref().is_some_and(|sd| !sd.nodes.is_empty()));
    let has_groups = g
        .nodes
        .iter()
        .any(|n| n.group.as_deref().is_some_and(|s| !s.is_empty()));

    if !has_subdags && !has_groups {
        return layout_once(g, prev, prev_at, prev_edges, prev_k, false).unwrap();
    }

    let mut sublayouts: BTreeMap<String, SubLayout> = BTreeMap::new();
    let sized_nodes: Vec<BoxNode> = g
        .nodes
        .iter()
        .map(|n| {
            if let Some(sd) = n.subdag.as_ref().filter(|sd| !sd.nodes.is_empty()) {
                let (outer_w, outer_h, sl) = layout_sub_dag(sd, n.w, n.header_h.unwrap_or(96.0));
                sublayouts.insert(n.id.clone(), sl);
                BoxNode {
                    w: outer_w,
                    h: outer_h,
                    ..n.clone()
                }
            } else {
                n.clone()
            }
        })
        .collect();

    let sized_graph = Graph {
        nodes: sized_nodes.clone(),
        edges: g.edges.clone(),
        group_order: g.group_order.clone(),
    };
    let base = layout_once(&sized_graph, prev, prev_at, prev_edges, prev_k, false).unwrap();
    let mut result = if has_groups {
        apply_group_bands(base, &sized_nodes, g.group_order.as_deref())
    } else {
        base
    };
    if has_subdags {
        result.sublayouts = Some(sublayouts);
    }
    result
}

fn centers(l: &Layout) -> HashMap<String, Point> {
    l.boxes
        .iter()
        .map(|(id, b)| (id.clone(), Point { x: b.x, y: b.y }))
        .collect()
}

fn outside(r: f64) -> f64 {
    if !r.is_finite() || r <= 0.0 {
        return f64::INFINITY;
    }
    0.0f64.max((BAND.0 / r).ln()).max((r / BAND.1).ln())
}

fn topo_order(parents: &[Vec<usize>], children: &[Vec<usize>]) -> (Vec<usize>, usize) {
    let n = parents.len();
    let mut order = Vec::with_capacity(n);
    let mut waiting: Vec<usize> = parents.iter().map(Vec::len).collect();
    for (i, &w) in waiting.iter().enumerate() {
        if w == 0 {
            order.push(i);
        }
    }
    let mut k = 0;
    while k < order.len() {
        let v = order[k];
        k += 1;
        for &c in &children[v] {
            waiting[c] -= 1;
            if waiting[c] == 0 {
                order.push(c);
            }
        }
    }
    let len = order.len();
    (order, len)
}

fn path_nodes(parents: &[Vec<usize>], children: &[Vec<usize>]) -> usize {
    let (order, len) = topo_order(parents, children);
    let mut depth = vec![1usize; parents.len()];
    let mut most = 0usize;
    for &v in order.iter().take(len) {
        most = most.max(depth[v]);
        for &c in &children[v] {
            depth[c] = depth[c].max(depth[v] + 1);
        }
    }
    most
}

fn is_source(i: usize, parents: &[Vec<usize>], children: &[Vec<usize>]) -> bool {
    parents[i].is_empty() && !children[i].is_empty()
}

/// Segment tree tracking minimum layer occupancy for O(log L) queries.
struct Counts {
    size: usize,
    t: Vec<i32>,
}

impl Counts {
    fn new(l: usize) -> Self {
        let mut size = 1usize;
        while size < l.max(1) {
            size *= 2;
        }
        let mut t = vec![i32::MAX / 2; 2 * size];
        for i in 0..l {
            t[size + i] = 0;
        }
        for k in (1..size).rev() {
            t[k] = t[2 * k].min(t[2 * k + 1]);
        }
        Self { size, t }
    }

    fn at(&self, l: usize) -> i32 {
        self.t[self.size + l]
    }

    fn add(&mut self, l: usize, d: i32) {
        let mut k = self.size + l;
        self.t[k] += d;
        k >>= 1;
        while k > 0 {
            let v = self.t[2 * k].min(self.t[2 * k + 1]);
            if v == self.t[k] {
                break;
            }
            self.t[k] = v;
            k >>= 1;
        }
    }

    fn min(&self, lo: usize, hi: usize) -> i32 {
        if lo > hi {
            return i32::MAX / 2;
        }
        let mut r = i32::MAX / 2;
        let mut a = lo + self.size;
        let mut b = hi + self.size + 1;
        while a < b {
            if a & 1 == 1 {
                r = r.min(self.t[a]);
                a += 1;
            }
            if b & 1 == 1 {
                b -= 1;
                r = r.min(self.t[b]);
            }
            a >>= 1;
            b >>= 1;
        }
        r
    }

    fn first(&self, lo: usize, hi: usize, m: i32) -> Option<usize> {
        if lo > hi {
            return None;
        }
        let s = self.size;
        let mut k = lo + s;
        let mut h = 0u32;
        if self.t[k] > m {
            loop {
                if k == 1 || ((k + 1) << h) > hi + s {
                    return None;
                }
                if (k & 1) == 0 && self.t[k + 1] <= m {
                    k += 1;
                    break;
                }
                k >>= 1;
                h += 1;
            }
            while k < s {
                k = if self.t[2 * k] <= m { 2 * k } else { 2 * k + 1 };
            }
        }
        let res = k - s;
        if res <= hi {
            Some(res)
        } else {
            None
        }
    }

    fn last(&self, lo: usize, hi: usize, m: i32) -> Option<usize> {
        if lo > hi {
            return None;
        }
        let s = self.size;
        let mut k = hi + s;
        let mut h = 0u32;
        if self.t[k] > m {
            loop {
                if k == 1 || (k << h) <= lo + s {
                    return None;
                }
                if (k & 1) == 1 && self.t[k - 1] <= m {
                    k -= 1;
                    break;
                }
                k >>= 1;
                h += 1;
            }
            while k < s {
                k = if self.t[2 * k + 1] <= m {
                    2 * k + 1
                } else {
                    2 * k
                };
            }
        }
        let res = k - s;
        if res >= lo {
            Some(res)
        } else {
            None
        }
    }

    fn best_layer(
        &self,
        lo: usize,
        hi: usize,
        s: i64,
        w: i64,
        below: i64,
        cap: i32,
    ) -> Option<usize> {
        if lo > hi {
            return None;
        }
        let mut b_bound = below;
        let mut best = None;
        let mut cur: i64 = if s > 0 { lo as i64 } else { hi as i64 };
        while if s > 0 {
            cur <= hi as i64
        } else {
            cur >= lo as i64
        } {
            let t_cap = if b_bound == i64::MAX {
                cap
            } else {
                let num = b_bound.saturating_sub(s.saturating_mul(cur));
                let ceil_div = if num >= 0 { (num + w - 1) / w } else { num / w };
                cap.min((ceil_div - 1).clamp(i32::MIN as i64, i32::MAX as i64) as i32)
            };
            if t_cap < 0 {
                break;
            }
            let cand = if s > 0 {
                let hi_lim = if b_bound == i64::MAX {
                    hi
                } else {
                    let ceil_bs = if b_bound >= 0 {
                        (b_bound + s - 1) / s
                    } else {
                        b_bound / s
                    };
                    if ceil_bs - 1 < cur {
                        break;
                    }
                    hi.min((ceil_bs - 1) as usize)
                };
                self.first(cur as usize, hi_lim, t_cap)
            } else {
                let lo_lim = if b_bound == i64::MAX {
                    lo
                } else {
                    let floor_bs = b_bound.div_euclid(s);
                    let min_l = floor_bs + 1;
                    if min_l > cur {
                        break;
                    }
                    lo.max(min_l.max(0) as usize)
                };
                self.last(lo_lim, cur as usize, t_cap)
            };
            let Some(b) = cand else {
                break;
            };
            let f = w * (self.at(b) as i64) + s * (b as i64);
            if f < b_bound {
                b_bound = f;
                best = Some(b);
            }
            cur = if s > 0 { b as i64 + 1 } else { b as i64 - 1 };
        }
        best
    }
}

fn counts(y: &[i32]) -> Vec<i32> {
    if y.is_empty() {
        return Vec::new();
    }
    let top = y.iter().copied().min().unwrap();
    let bot = y.iter().copied().max().unwrap();
    let mut c = vec![0i32; (bot - top + 1) as usize];
    for &v in y {
        c[(v - top) as usize] += 1;
    }
    c
}

fn lower_sources(y: &mut [i32], parents: &[Vec<usize>], children: &[Vec<usize>]) {
    for i in 0..y.len() {
        if !is_source(i, parents, children) {
            continue;
        }
        if let Some(hi) = children[i].iter().map(|&c| y[c]).min() {
            y[i] = hi - 1;
        }
    }
}

fn balance_counts(y: &mut [i32], parents: &[Vec<usize>], children: &[Vec<usize>]) {
    let n = y.len();
    if n == 0 {
        return;
    }
    let top = y.iter().copied().min().unwrap();
    let bot = y.iter().copied().max().unwrap();
    let l_cnt = (bot - top + 1) as usize;
    let mut c = Counts::new(l_cnt);
    for (i, &yi) in y.iter().enumerate() {
        if !is_source(i, parents, children) {
            c.add((yi - top) as usize, 1);
        }
    }
    let mut moved = true;
    while moved {
        moved = false;
        let mut order: Vec<usize> = (0..n).collect();
        order.sort_by(|&a, &b| {
            c.at((y[b] - top) as usize)
                .cmp(&c.at((y[a] - top) as usize))
                .then_with(|| a.cmp(&b))
        });
        for i in order {
            if is_source(i, parents, children) {
                continue;
            }
            let a = (y[i] - top) as usize;
            let mut lo = 0usize;
            let mut hi = l_cnt - 1;
            for &q in &parents[i] {
                let bound = if is_source(q, parents, children) {
                    1
                } else {
                    (y[q] - top + 1).max(0) as usize
                };
                lo = lo.max(bound);
            }
            for &k in &children[i] {
                hi = hi.min((y[k] - top - 1).max(0) as usize);
            }
            if lo > hi {
                continue;
            }
            let m = c.min(lo, hi);
            if m + 1 >= c.at(a) {
                continue;
            }
            let d = parents[i].len() as isize - children[i].len() as isize;
            let b = if d > 0 {
                c.first(lo, hi, m)
            } else if d < 0 {
                c.last(lo, hi, m)
            } else {
                let up = if a > lo { c.last(lo, a - 1, m) } else { None };
                let down = if a < hi { c.first(a + 1, hi, m) } else { None };
                match (up, down) {
                    (None, d) => d,
                    (u, None) => u,
                    (Some(u), Some(dn)) => {
                        if a - u <= dn - a {
                            Some(u)
                        } else {
                            Some(dn)
                        }
                    }
                }
            };
            if let Some(b) = b {
                c.add(a, -1);
                c.add(b, 1);
                y[i] = b as i32 + top;
                moved = true;
            }
        }
    }
}

/// Pure-Rust minimum-span initial layering (longest-path + iterative edge-length tightening),
/// followed by `balance_counts` and `lower_sources`.
fn scratch_layers(parents: &[Vec<usize>], children: &[Vec<usize>]) -> Vec<i32> {
    let n = parents.len();
    if n == 0 {
        return Vec::new();
    }
    let (order, len) = topo_order(parents, children);
    let mut y = vec![0i32; n];
    for &v in order.iter().take(len) {
        for &c in &children[v] {
            y[c] = y[c].max(y[v] + 1);
        }
    }
    // Pull nodes with more outgoing than incoming edges downward (and vice versa) within slack
    // to minimize total edge length before count balancing.
    let max_y = y.iter().copied().max().unwrap_or(0);
    for _ in 0..8 {
        let mut changed = false;
        for &v in order.iter().take(len).rev() {
            let deg_diff = children[v].len() as isize - parents[v].len() as isize;
            if deg_diff > 0 && !children[v].is_empty() {
                let hi = children[v].iter().map(|&c| y[c] - 1).min().unwrap();
                if hi > y[v] {
                    y[v] = hi;
                    changed = true;
                }
            } else if deg_diff < 0 && !parents[v].is_empty() {
                let lo = parents[v].iter().map(|&p| y[p] + 1).max().unwrap();
                if lo < y[v] {
                    y[v] = lo;
                    changed = true;
                }
            } else if parents[v].is_empty() && children[v].is_empty() && y[v] > max_y {
                y[v] = 0;
            }
        }
        if !changed {
            break;
        }
    }
    compact_layers(&mut y);
    balance_counts(&mut y, parents, children);
    lower_sources(&mut y, parents, children);
    y
}

fn highest(y: &[i32], parents: &[Vec<usize>], children: &[Vec<usize>]) -> Vec<i32> {
    let mut high = vec![0i32; y.len()];
    for q in 0..y.len() {
        if is_source(q, parents, children) {
            for &k in &children[q] {
                if y[k] == y[q] + 1 {
                    high[q] += 1;
                }
            }
        }
    }
    high
}

fn make_room(y: &mut [i32], k_lim: usize) {
    if y.is_empty() {
        return;
    }
    let top = y.iter().copied().min().unwrap();
    let bot = y.iter().copied().max().unwrap();
    let len = (bot - top + 1) as usize;
    let mut count = vec![0usize; len];
    for &v in y.iter() {
        count[(v - top) as usize] += 1;
    }
    let mut shift = vec![0i32; len];
    let mut added = 0i32;
    for l in 0..len {
        if count[l] > k_lim {
            added += (count[l] - k_lim).div_ceil(k_lim) as i32;
        }
        shift[l] = added;
    }
    if added > 0 {
        for v in y.iter_mut() {
            *v += shift[(*v - top) as usize];
        }
    }
}

fn compact_layers(y: &mut [i32]) -> usize {
    if y.is_empty() {
        return 0;
    }
    let top = y.iter().copied().min().unwrap();
    let bot = y.iter().copied().max().unwrap();
    let len = (bot - top + 1) as usize;
    let mut to = vec![-1i32; len];
    for &v in y.iter() {
        to[(v - top) as usize] = 1;
    }
    let mut k = 0i32;
    for slot in &mut to {
        if *slot == 1 {
            *slot = k;
            k += 1;
        }
    }
    for v in y.iter_mut() {
        *v = to[(*v - top) as usize];
    }
    k as usize
}

fn balance_layers(
    y: &mut [i32],
    parents: &[Vec<usize>],
    children: &[Vec<usize>],
    k_lim: usize,
) -> usize {
    let n = y.len();
    if n == 0 {
        return 0;
    }
    let w_spring = (2 * k_lim + 1) as i64;
    let top = y.iter().copied().min().unwrap().min(0);
    let bot = y.iter().copied().max().unwrap();
    let l_cnt = (bot - top + 1) as usize;
    let mut c = Counts::new(l_cnt);
    for &v in y.iter() {
        c.add((v - top) as usize, 1);
    }
    let mut high = highest(y, parents, children);
    let mut rounds = 0usize;
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|&a, &b| {
        c.at((y[b] - top) as usize)
            .cmp(&c.at((y[a] - top) as usize))
            .then_with(|| a.cmp(&b))
    });

    let max_rounds = 64.max(4 * n);
    let mut moved = true;
    while moved && rounds < max_rounds {
        moved = false;
        rounds += 1;
        for &i in &order {
            if parents[i]
                .iter()
                .any(|&q| is_source(q, parents, children) && y[q] == y[i] - 1 && high[q] == 1)
            {
                continue;
            }
            let a = (y[i] - top) as usize;
            let mut lo = 0usize;
            let mut hi = l_cnt - 1;
            for &q in &parents[i] {
                lo = lo.max((y[q] - top + 1).max(0) as usize);
            }
            for &k in &children[i] {
                hi = hi.min((y[k] - top - 1).max(0) as usize);
            }
            if lo > hi {
                continue;
            }
            let s = w_spring * (parents[i].len() as i64 - children[i].len() as i64);
            let ca = c.at(a);
            let b = if s == 0 {
                let m = c.min(lo, hi);
                if m + 1 >= ca {
                    None
                } else {
                    let up = if a > lo { c.last(lo, a - 1, m) } else { None };
                    let down = if a < hi { c.first(a + 1, hi, m) } else { None };
                    match (up, down) {
                        (None, d) => d,
                        (u, None) => u,
                        (Some(u), Some(dn)) => {
                            if a - u <= dn - a {
                                Some(u)
                            } else {
                                Some(dn)
                            }
                        }
                    }
                }
            } else {
                let below = if ca > k_lim as i32 {
                    i64::MAX
                } else {
                    2 * (ca as i64) + s * (a as i64) - 2
                };
                let mut cand = c.best_layer(lo, hi, s, 2, below, k_lim as i32 - 1);
                if cand.is_none() && ca > k_lim as i32 {
                    let m = c.min(lo, hi);
                    if m + 1 < ca {
                        cand = if s > 0 {
                            c.first(lo, hi, m)
                        } else {
                            c.last(lo, hi, m)
                        };
                    }
                }
                cand
            };
            let Some(b) = b else {
                continue;
            };
            if b == a {
                continue;
            }
            c.add(a, -1);
            c.add(b, 1);
            for &q in &parents[i] {
                if !is_source(q, parents, children) {
                    continue;
                }
                if a as i32 == y[q] - top + 1 {
                    high[q] -= 1;
                }
                if b as i32 == y[q] - top + 1 {
                    high[q] += 1;
                }
            }
            y[i] = b as i32 + top;
            if is_source(i, parents, children) {
                high[i] = children[i].iter().filter(|&&k| y[k] == y[i] + 1).count() as i32;
            }
            moved = true;
        }
    }
    rounds
}

fn spread_sources(
    y: &mut [i32],
    parents: &[Vec<usize>],
    children: &[Vec<usize>],
    k_lim: usize,
) -> usize {
    let n = y.len();
    if n == 0 {
        return 0;
    }
    let w_spring = (2 * k_lim + 1) as i64;
    let top = y.iter().copied().min().unwrap();
    let bot = y.iter().copied().max().unwrap();
    let l_cnt = (bot - top + 1) as usize;
    let mut c = vec![0i32; l_cnt];
    for &v in y.iter() {
        c[(v - top) as usize] += 1;
    }
    let pair_val = |c: &[i32], l: usize| -> i32 {
        if l > 0 {
            c[l - 1].max(c[l])
        } else {
            i32::MAX / 4
        }
    };
    let mut p = Counts::new(l_cnt);
    for l in 0..l_cnt {
        p.add(l, pair_val(&c, l));
    }
    let over = |v: i32| -> i64 {
        if v > k_lim as i32 {
            let d = (v - k_lim as i32) as i64;
            d * d
        } else {
            0
        }
    };
    let mut high = highest(y, parents, children);
    let mut carried: Vec<usize> = Vec::new();
    let mut is_carried = vec![false; n];
    let mut passes = 0usize;
    let mut moved = true;
    while moved && passes < 64 {
        moved = false;
        passes += 1;
        for i in 0..n {
            if parents[i].is_empty() {
                continue;
            }
            let a = (y[i] - top) as usize;
            if a == 0 || c[a - 1] <= k_lim as i32 {
                continue;
            }
            for &q in &carried {
                is_carried[q] = false;
            }
            carried.clear();
            let mut lo = 1usize;
            let mut hi = l_cnt - 1;
            let mut s: i64 = 0;
            for &k in &children[i] {
                hi = hi.min((y[k] - top - 1).max(0) as usize);
                s -= 1;
            }
            for &q in &parents[i] {
                if !parents[q].is_empty() || y[q] != y[i] - 1 || high[q] != 1 {
                    lo = lo.max((y[q] - top + 1).max(0) as usize);
                    s += 1;
                    continue;
                }
                carried.push(q);
                is_carried[q] = true;
                for &k in &children[q] {
                    if k != i {
                        hi = hi.min((y[k] - top - 1).max(0) as usize);
                        s -= 1;
                    }
                }
            }
            let w = carried.len() as i32;
            if w == 0 || lo > hi {
                continue;
            }
            let eval_lowers = |b: usize, rows: &mut Vec<usize>, delta: &mut Vec<i32>| -> bool {
                rows.clear();
                delta.clear();
                let mut touch = |l: usize, d: i32| {
                    if let Some(idx) = rows.iter().position(|&x| x == l) {
                        delta[idx] += d;
                    } else {
                        rows.push(l);
                        delta.push(d);
                    }
                };
                touch(a, -1);
                touch(a - 1, -w);
                touch(b, 1);
                touch(b - 1, w);
                let mut dq = 0i64;
                let mut df = w_spring * s * (b as i64 - a as i64);
                for k in 0..rows.len() {
                    let v = c[rows[k]];
                    let u = v + delta[k];
                    dq += over(u) - over(v);
                    df += (u as i64) * (u as i64) - (v as i64) * (v as i64);
                }
                dq < 0 || (dq == 0 && df < 0)
            };

            let nearest = |p: &Counts, t_lim: i32| -> [Option<usize>; 2] {
                if t_lim < 0 {
                    return [None, None];
                }
                let up = if a >= 2 && a - 1 > lo {
                    p.last(lo, a - 2, t_lim)
                } else {
                    None
                };
                let down = if a < hi {
                    p.first(a + 1, hi, t_lim)
                } else {
                    None
                };
                match (up, down) {
                    (None, d) => [d, None],
                    (Some(u), Some(d)) if d - a < a - u => [Some(d), Some(u)],
                    (u, d) => [u, d],
                }
            };

            let mut rows = Vec::with_capacity(4);
            let mut delta = Vec::with_capacity(4);
            let mut chosen = None;
            for round in 0..2 {
                if chosen.is_some() {
                    break;
                }
                let mut cands: Vec<usize> = Vec::with_capacity(3);
                if round == 0 {
                    cands.extend(nearest(&p, k_lim as i32 - w).into_iter().flatten());
                } else {
                    if a > lo {
                        cands.push(a - 1);
                    }
                    cands.extend(nearest(&p, c[a - 1] - w - 1).into_iter().flatten());
                }
                for t in cands {
                    if eval_lowers(t, &mut rows, &mut delta) {
                        chosen = Some(t);
                        break;
                    }
                }
            }
            let Some(b) = chosen else {
                continue;
            };
            for k in 0..rows.len() {
                c[rows[k]] += delta[k];
            }
            y[i] = b as i32 + top;
            for &q in &carried {
                y[q] = b as i32 + top - 1;
            }
            for &q in &parents[i] {
                if !parents[q].is_empty() || is_carried[q] {
                    continue;
                }
                if a as i32 + top == y[q] + 1 {
                    high[q] -= 1;
                }
                if b as i32 + top == y[q] + 1 {
                    high[q] += 1;
                }
            }
            for l in [a.wrapping_sub(1), a, a + 1, b.wrapping_sub(1), b, b + 1] {
                if l < l_cnt {
                    let d = pair_val(&c, l) - p.at(l);
                    if d != 0 {
                        p.add(l, d);
                    }
                }
            }
            moved = true;
        }
    }
    passes
}

fn excess(y: &[i32], k_lim: usize) -> i64 {
    counts(y)
        .into_iter()
        .filter(|&c| c > k_lim as i32)
        .map(|c| {
            let d = (c - k_lim as i32) as i64;
            d * d
        })
        .sum()
}

fn layers_once(
    base: &[i32],
    parents: &[Vec<usize>],
    children: &[Vec<usize>],
    k_lim: usize,
) -> Vec<i32> {
    let mut y = base.to_vec();
    make_room(&mut y, k_lim);
    for k in 0..64 {
        let passes = if k % 2 == 1 {
            spread_sources(&mut y, parents, children, k_lim)
        } else {
            balance_layers(&mut y, parents, children, k_lim)
        };
        if passes <= 1 && k > 0 {
            break;
        }
    }
    compact_layers(&mut y);
    y
}

fn layers_at(
    base: &[i32],
    parents: &[Vec<usize>],
    children: &[Vec<usize>],
    k_lim: usize,
) -> Vec<i32> {
    let mut y = layers_once(base, parents, children, k_lim);
    let mut q = excess(&y, k_lim);
    while q > 0 {
        let z = layers_once(&y, parents, children, k_lim);
        let r = excess(&z, k_lim);
        if r >= q {
            break;
        }
        y = z;
        q = r;
    }
    y
}

fn split_rows(
    y: &[i32],
    x: &[f64],
    half: Option<&[i8]>,
    parents: &[Vec<usize>],
    children: &[Vec<usize>],
    min_limit: usize,
) -> Option<Vec<i32>> {
    let n = y.len();
    if n == 0 {
        return None;
    }
    let l_cnt = (y.iter().copied().max().unwrap_or(0) + 1) as usize;
    let mut c = vec![0usize; l_cnt];
    for &v in y {
        c[v as usize] += 1;
    }
    let mut sorted = c.clone();
    sorted.sort_unstable();
    let median = if l_cnt % 2 == 1 {
        sorted[(l_cnt - 1) / 2] as f64
    } else {
        (sorted[l_cnt / 2 - 1] + sorted[l_cnt / 2]) as f64 * 0.5
    };
    let limit = (1.5 * median).max(min_limit.min(6) as f64);

    let mut rows: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for (i, &v) in y.iter().enumerate() {
        let l = v as usize;
        if (c[l] as f64) > limit {
            rows.entry(l).or_default().push(i);
        }
    }
    let mut lower = vec![-1i8; n];
    for i in 0..n {
        if !is_source(i, parents, children) {
            continue;
        }
        if (c[y[i] as usize] as f64) > limit {
            lower[i] = 1;
        }
        let mut pick: Option<usize> = None;
        for &k in &children[i] {
            if y[k] != y[i] + 1 || (c[y[k] as usize] as f64) <= limit {
                continue;
            }
            if pick.is_none_or(|p| x[k] < x[p] || (x[k] == x[p] && k < p)) {
                pick = Some(k);
            }
        }
        if let Some(p) = pick {
            lower[p] = 0;
        }
    }

    for r in rows.values_mut() {
        r.sort_by(|&p, &q| x[p].total_cmp(&x[q]).then_with(|| p.cmp(&q)));
        let mut up = r.len().div_ceil(2) as isize;
        let mut free = 0usize;
        for &i in r.iter() {
            if lower[i] == 0 {
                up -= 1;
            } else if lower[i] < 0 {
                free += 1;
            }
        }
        let u = up.clamp(0, free as isize) as usize;
        let mut j = 0usize;
        let mut last = 1i8;
        for &i in r.iter() {
            if lower[i] >= 0 {
                continue;
            }
            if let Some(h) = half {
                last = if h[i] >= 0 { h[i] } else { 1 - last };
            } else if free > 0 {
                let lhs = (2 * (j + 1) * u + free) / (2 * free);
                let rhs = (2 * j * u + free) / (2 * free);
                last = if lhs > rhs { 0 } else { 1 };
            }
            lower[i] = last;
            j += 1;
        }
    }

    let mut both = vec![0i32; l_cnt];
    for (&l, r) in &rows {
        if r.iter().any(|&i| lower[i] == 0) && r.iter().any(|&i| lower[i] == 1) {
            both[l] = 1;
        }
    }
    let mut shift = vec![0i32; l_cnt];
    let mut s = 0i32;
    for l in 0..l_cnt {
        shift[l] = s;
        s += both[l];
    }
    if s == 0 {
        return None;
    }
    let out: Vec<i32> = (0..n)
        .map(|i| {
            let l = y[i] as usize;
            y[i] + shift[l] + if both[l] != 0 { lower[i] as i32 } else { 0 }
        })
        .collect();
    Some(out)
}

fn shape_of(
    y: &[i32],
    w_arr: &[f64],
    h_arr: &[f64],
    parents: &[Vec<usize>],
    children: &[Vec<usize>],
    min_limit: usize,
) -> (f64, f64) {
    let n = y.len();
    if n == 0 {
        return (2.0 * PAD, 2.0 * PAD);
    }
    let idx_x: Vec<f64> = (0..n).map(|i| i as f64).collect();
    let split = split_rows(y, &idx_x, None, parents, children, min_limit);
    let rows = split.as_deref().unwrap_or(y);
    let r_cnt = (rows.iter().copied().max().unwrap_or(0) + 1) as usize;
    let mut sum = vec![0.0f64; r_cnt];
    let mut tall = vec![0.0f64; r_cnt];
    let mut count = vec![0usize; r_cnt];
    let mut lanes = vec![0i32; r_cnt + 1];
    for i in 0..n {
        let r = rows[i] as usize;
        sum[r] += w_arr[i];
        tall[r] = tall[r].max(h_arr[i]);
        count[r] += 1;
        for &c in &children[i] {
            let rc = rows[c] as usize;
            if rc > r + 1 {
                lanes[r + 1] += 1;
                lanes[rc] -= 1;
            }
        }
    }
    let mut w = 0.0f64;
    let mut h = GAP_Y * (r_cnt.saturating_sub(1) as f64);
    let mut run = 0i32;
    for r in 0..r_cnt {
        run += lanes[r];
        let row_w =
            sum[r] + GAP_X * (count[r].saturating_sub(1) as f64) + LANE * (run.max(0) as f64);
        w = w.max(row_w);
        h += tall[r];
    }
    (w + 2.0 * PAD, h + 2.0 * PAD)
}

fn fit_layers(
    base: &[i32],
    w_arr: &[f64],
    h_arr: &[f64],
    parents: &[Vec<usize>],
    children: &[Vec<usize>],
    e: f64,
) -> (Vec<i32>, usize, f64) {
    let n = base.len();
    let mut probed: HashMap<usize, (Vec<i32>, f64)> = HashMap::new();
    let mut probe = |k_lim: usize| -> (Vec<i32>, f64) {
        if let Some(p) = probed.get(&k_lim) {
            return p.clone();
        }
        let y = layers_at(base, parents, children, k_lim);
        let (sw, sh) = shape_of(&y, w_arr, h_arr, parents, children, k_lim);
        let ratio = (e * sw) / sh.max(1.0);
        let res = (y, ratio);
        probed.insert(k_lim, res.clone());
        res
    };

    let c = counts(base);
    let most = c.iter().copied().max().unwrap_or(1).max(1) as usize;
    let wide: f64 = w_arr.iter().sum();
    let tall: f64 = h_arr.iter().sum();
    let pitch_w = if n > 0 { wide / n as f64 + GAP_X } else { 1.0 };
    let pitch_h = if n > 0 { tall / n as f64 + GAP_Y } else { 1.0 };
    let guessed = |k: usize| -> f64 {
        let rows_est = c.len().max(n.div_ceil(k.max(1))) as f64;
        (e * k as f64 * pitch_w) / (rows_est * pitch_h)
    };

    let (mut a, mut b) = (1usize, most);
    while a < b {
        let k = (a + b + 1) >> 1;
        if guessed(k) <= TARGET {
            a = k;
        } else {
            b = k - 1;
        }
    }

    let mut lo = 1usize;
    let mut hi = most + 1;
    let mut k = a;
    let mut slow = 0usize;
    loop {
        let width = hi - lo;
        let (y, r) = probe(k);
        if r >= BAND.0 && r <= BAND.1 {
            return (y, k, r);
        }
        if r < BAND.0 {
            lo = k;
        } else {
            hi = k;
        }
        if hi - lo <= 1 {
            break;
        }
        slow = if 2 * (hi - lo) > width { slow + 1 } else { 0 };
        let next_k = if slow >= 2 {
            (lo + hi) >> 1
        } else {
            ((k as f64) * (TARGET / r.max(1e-6)).sqrt()).round() as usize
        };
        k = next_k.clamp(lo + 1, hi - 1);
    }

    if hi <= most {
        let (yh, rh) = probe(hi);
        let (yl, rl) = probe(lo);
        if outside(rh) < outside(rl) {
            return (yh, hi, rh);
        }
        return (yl, lo, rl);
    }
    let (yl, rl) = probe(lo);
    (yl, lo, rl)
}

fn from_previous(
    old: &[Option<i32>],
    parents: &[Vec<usize>],
    children: &[Vec<usize>],
) -> Option<Vec<i32>> {
    let n = old.len();
    let mut top = i32::MAX;
    let mut bot = i32::MIN;
    for &v in old {
        if let Some(x) = v {
            top = top.min(x);
            bot = bot.max(x);
        }
    }
    if top == i32::MAX {
        return None;
    }
    let (order, len) = topo_order(parents, children);
    let mut early = vec![0i32; n];
    for &v in order.iter().take(len) {
        for &c in &children[v] {
            early[c] = early[c].max(early[v] + 1);
        }
    }
    let mut h = bot - top + 1;
    for &v in order.iter().take(len) {
        h = h.max(early[v] + 1);
    }
    let mut late = vec![h - 1; n];
    for &v in order.iter().take(len).rev() {
        for &c in &children[v] {
            late[v] = late[v].min(late[c] - 1);
        }
    }
    let mut y = vec![0i32; n];
    for &v in order.iter().take(len) {
        let mut at = match old[v] {
            None => early[v],
            Some(was) => (was - top).clamp(early[v], late[v]),
        };
        for &p in &parents[v] {
            at = at.max(y[p] + 1);
        }
        y[v] = at;
    }
    for i in 0..n {
        if old[i].is_some() || !parents[i].is_empty() || children[i].is_empty() {
            continue;
        }
        if let Some(hi) = children[i].iter().map(|&c| y[c]).min() {
            y[i] = hi - 1;
        }
    }
    Some(y)
}

fn seed_places(prev_x: &[f64], parents: &[Vec<usize>], children: &[Vec<usize>]) -> Vec<f64> {
    let n = prev_x.len();
    let mut x = prev_x.to_vec();
    let mut seen = vec![false; n];
    let mut queue = Vec::with_capacity(n);
    let mut right = f64::NEG_INFINITY;
    for i in 0..n {
        if !x[i].is_nan() {
            seen[i] = true;
            queue.push(i);
            right = right.max(x[i]);
        }
    }
    if !right.is_finite() {
        right = 0.0;
    }
    let mut k = 0;
    while k < queue.len() {
        let v = queue[k];
        k += 1;
        if x[v].is_nan() {
            let mut xs: Vec<f64> = parents[v]
                .iter()
                .chain(children[v].iter())
                .filter_map(|&u| (!x[u].is_nan()).then_some(x[u]))
                .collect();
            xs.sort_by(f64::total_cmp);
            if !xs.is_empty() {
                x[v] = if xs.len() % 2 == 1 {
                    xs[xs.len() / 2]
                } else {
                    (xs[xs.len() / 2 - 1] + xs[xs.len() / 2]) * 0.5
                };
            }
        }
        for &u in parents[v].iter().chain(children[v].iter()) {
            if !seen[u] {
                seen[u] = true;
                queue.push(u);
            }
        }
    }
    for (i, val) in x.iter_mut().enumerate() {
        if val.is_nan() {
            *val = right + 1.0 + i as f64;
        }
    }
    x
}

fn scaled_k(prev_k: usize, n: usize, prev_len: usize) -> usize {
    if prev_len == 0 {
        return prev_k.max(1);
    }
    (((prev_k * n) as f64) / (prev_len as f64)).round().max(1.0) as usize
}

type AlongFn<'a> = Box<dyn Fn(usize, usize, i32) -> f64 + 'a>;

enum DecrossMode<'a> {
    Fresh,
    FromX(&'a [f64]),
    Seeded {
        x: &'a [f64],
        along: Option<AlongFn<'a>>,
    },
}

struct PieceItem {
    layer: usize,
    real_node: Option<usize>,
    edge_pair: Option<(usize, usize)>,
    w: f64,
    h: f64,
    up: Vec<usize>,
    down: Vec<usize>,
}

struct SugiyamaResult {
    height: f64,
    node_x: Vec<f64>,
    node_y: Vec<f64>,
    routes: HashMap<(usize, usize), Vec<Point>>,
}

/// Counts total edge crossings between adjacent layers using a Fenwick tree (O(E log W)).
fn count_crossings(layers: &[Vec<usize>], items: &[PieceItem], pos: &[usize]) -> usize {
    let mut total = 0usize;
    let widest = layers.iter().map(Vec::len).max().unwrap_or(0);
    let mut bit = vec![0usize; widest + 2];

    for k in 0..layers.len().saturating_sub(1) {
        let top = &layers[k];
        let w = layers[k + 1].len();
        bit[..=w].fill(0);
        let mut seen = 0usize;
        for &u in top {
            let mut targets: Vec<usize> = items[u].down.iter().map(|&v| pos[v]).collect();
            targets.sort_unstable();
            for &c in &targets {
                let mut at_most = 0usize;
                let mut idx = c + 1;
                while idx > 0 {
                    at_most += bit[idx];
                    idx &= idx - 1;
                }
                total += seen - at_most;
            }
            for &c in &targets {
                let mut idx = c + 1;
                while idx <= w {
                    bit[idx] += 1;
                    idx += idx.isolate_lowest_one();
                }
                seen += 1;
            }
        }
    }
    total
}

fn dfs_order_items(items: &[PieceItem], layers: &mut [Vec<usize>], top_down: bool) {
    let n = items.len();
    let mut visited = vec![false; n];
    let mut visit_rank = vec![0usize; n];
    let mut clock = 0usize;

    let mut roots = Vec::new();
    for (i, it) in items.iter().enumerate() {
        let is_root = if top_down {
            it.up.is_empty()
        } else {
            it.down.is_empty()
        };
        if is_root {
            roots.push(i);
        }
    }
    for i in 0..n {
        if !roots.contains(&i) {
            roots.push(i);
        }
    }

    for start in roots {
        if visited[start] {
            continue;
        }
        let mut stack = vec![start];
        while let Some(u) = stack.pop() {
            if visited[u] {
                continue;
            }
            visited[u] = true;
            visit_rank[u] = clock;
            clock += 1;
            let nbrs = if top_down {
                &items[u].down
            } else {
                &items[u].up
            };
            for &v in nbrs.iter().rev() {
                if !visited[v] {
                    stack.push(v);
                }
            }
        }
    }
    for row in layers.iter_mut() {
        row.sort_by_key(|&id| visit_rank[id]);
    }
}

fn run_sugiyama_pass(
    nodes: &[BoxNode],
    link_pairs: &[(usize, usize)],
    y: &[i32],
    mode: DecrossMode<'_>,
) -> SugiyamaResult {
    let n = nodes.len();
    if n == 0 {
        return SugiyamaResult {
            height: 0.0,
            node_x: Vec::new(),
            node_y: Vec::new(),
            routes: HashMap::new(),
        };
    }

    let num_layers = (y.iter().copied().max().unwrap_or(0) + 1) as usize;
    let mut items: Vec<PieceItem> = nodes
        .iter()
        .enumerate()
        .map(|(i, node)| PieceItem {
            layer: y[i] as usize,
            real_node: Some(i),
            edge_pair: None,
            w: node.w,
            h: node.h,
            up: Vec::new(),
            down: Vec::new(),
        })
        .collect();

    let mut edge_chains: HashMap<(usize, usize), Vec<usize>> = HashMap::new();
    for &(s, t) in link_pairs {
        let mut chain = vec![s];
        let mut prev = s;
        for l in (y[s] + 1)..y[t] {
            let id = items.len();
            items.push(PieceItem {
                layer: l as usize,
                real_node: None,
                edge_pair: Some((s, t)),
                w: LANE,
                h: 0.0,
                up: vec![prev],
                down: Vec::new(),
            });
            items[prev].down.push(id);
            chain.push(id);
            prev = id;
        }
        items[prev].down.push(t);
        items[t].up.push(prev);
        chain.push(t);
        edge_chains.insert((s, t), chain);
    }

    let mut layers: Vec<Vec<usize>> = vec![Vec::new(); num_layers];
    for (id, it) in items.iter().enumerate() {
        layers[it.layer].push(id);
    }

    let refresh_pos = |layers: &[Vec<usize>], pos: &mut [usize]| {
        for row in layers {
            for (i, &id) in row.iter().enumerate() {
                pos[id] = i;
            }
        }
    };

    let pair_cross = |a: usize, b: usize, up: bool, pos: &[usize]| -> usize {
        let la = if up { &items[a].up } else { &items[a].down };
        let lb = if up { &items[b].up } else { &items[b].down };
        let mut c = 0usize;
        for &pa in la {
            for &pb in lb {
                if pos[pa] > pos[pb] {
                    c += 1;
                }
            }
        }
        c
    };

    let sweep_layer = |r: usize,
                       down: bool,
                       use_bary: bool,
                       layers: &mut [Vec<usize>],
                       pos: &mut [usize]|
     -> bool {
        let before = layers[r].clone();
        if use_bary {
            let mut bary: HashMap<usize, f64> = HashMap::with_capacity(layers[r].len());
            for (i, &id) in layers[r].iter().enumerate() {
                let nbrs = if down { &items[id].up } else { &items[id].down };
                let val = if nbrs.is_empty() {
                    i as f64
                } else {
                    nbrs.iter().map(|&q| pos[q] as f64).sum::<f64>() / nbrs.len() as f64
                };
                bary.insert(id, val);
            }
            layers[r].sort_by(|a, b| bary[a].total_cmp(&bary[b]).then_with(|| a.cmp(b)));
            for (i, &id) in layers[r].iter().enumerate() {
                pos[id] = i;
            }
        }
        let mut improved = true;
        while improved {
            improved = false;
            for i in 0..layers[r].len().saturating_sub(1) {
                let a = layers[r][i];
                let b = layers[r][i + 1];
                let cur = if down {
                    pair_cross(a, b, true, pos)
                } else {
                    pair_cross(a, b, false, pos)
                };
                let swp = if down {
                    pair_cross(b, a, true, pos)
                } else {
                    pair_cross(b, a, false, pos)
                };
                if swp < cur {
                    layers[r].swap(i, i + 1);
                    pos[b] = i;
                    pos[a] = i + 1;
                    improved = true;
                }
            }
        }
        layers[r] != before
    };

    let mut pos = vec![0usize; items.len()];
    refresh_pos(&layers, &mut pos);

    match mode {
        DecrossMode::Fresh => {
            let mut best_layers = layers.clone();
            let mut best_cross = count_crossings(&layers, &items, &pos);
            for top_down in [true, false] {
                let mut cur = layers.clone();
                dfs_order_items(&items, &mut cur, top_down);
                refresh_pos(&cur, &mut pos);
                let now = count_crossings(&cur, &items, &pos);
                if now < best_cross {
                    best_cross = now;
                    best_layers = cur.clone();
                }
                for _ in 0..SPLIT_PASSES {
                    let mut changed = false;
                    for k in 0..num_layers.saturating_sub(1) {
                        if sweep_layer(k + 1, true, true, &mut cur, &mut pos) {
                            changed = true;
                        }
                    }
                    let now = count_crossings(&cur, &items, &pos);
                    if now < best_cross {
                        best_cross = now;
                        best_layers = cur.clone();
                    }
                    for k in (1..num_layers).rev() {
                        if sweep_layer(k - 1, false, true, &mut cur, &mut pos) {
                            changed = true;
                        }
                    }
                    let now = count_crossings(&cur, &items, &pos);
                    if now < best_cross {
                        best_cross = now;
                        best_layers = cur.clone();
                    }
                    if !changed || best_cross == 0 {
                        break;
                    }
                }
            }
            layers = best_layers;
        }
        DecrossMode::FromX(x) => {
            let at = |id: usize| -> f64 {
                if let Some(rn) = items[id].real_node {
                    return x[rn];
                }
                let (a, b) = items[id].edge_pair.unwrap();
                let denom = (y[b] - y[a]).max(1) as f64;
                x[a] + ((items[id].layer as i32 - y[a]) as f64 / denom) * (x[b] - x[a])
            };
            for row in &mut layers {
                row.sort_by(|&a, &b| at(a).total_cmp(&at(b)).then_with(|| a.cmp(&b)));
            }
            refresh_pos(&layers, &mut pos);
            let mut best_layers = layers.clone();
            let mut best_cross = count_crossings(&layers, &items, &pos);
            for _ in 0..SPLIT_PASSES {
                let mut changed = false;
                for k in 0..num_layers.saturating_sub(1) {
                    if sweep_layer(k + 1, true, true, &mut layers, &mut pos) {
                        changed = true;
                    }
                }
                let now = count_crossings(&layers, &items, &pos);
                if now < best_cross {
                    best_cross = now;
                    best_layers = layers.clone();
                }
                for k in (1..num_layers).rev() {
                    if sweep_layer(k - 1, false, true, &mut layers, &mut pos) {
                        changed = true;
                    }
                }
                let now = count_crossings(&layers, &items, &pos);
                if now < best_cross {
                    best_cross = now;
                    best_layers = layers.clone();
                }
                if !changed || best_cross == 0 {
                    break;
                }
            }
            layers = best_layers;
        }
        DecrossMode::Seeded { x, along } => {
            let at = |id: usize| -> f64 {
                if let Some(rn) = items[id].real_node {
                    return x[rn];
                }
                let (a, b) = items[id].edge_pair.unwrap();
                if let Some(ref f) = along {
                    let e = f(a, b, items[id].layer as i32);
                    if !e.is_nan() {
                        return e;
                    }
                }
                let denom = (y[b] - y[a]).max(1) as f64;
                x[a] + ((items[id].layer as i32 - y[a]) as f64 / denom) * (x[b] - x[a])
            };
            for row in &mut layers {
                row.sort_by(|&a, &b| at(a).total_cmp(&at(b)).then_with(|| a.cmp(&b)));
            }
            refresh_pos(&layers, &mut pos);
            let mut best_layers = layers.clone();
            let mut best_cross = count_crossings(&layers, &items, &pos);
            for _ in 0..SPLIT_PASSES {
                for k in 0..num_layers.saturating_sub(1) {
                    sweep_layer(k + 1, true, false, &mut layers, &mut pos);
                }
                for k in (1..num_layers).rev() {
                    sweep_layer(k - 1, false, false, &mut layers, &mut pos);
                }
                let now = count_crossings(&layers, &items, &pos);
                if now >= best_cross {
                    layers = best_layers;
                    break;
                }
                best_cross = now;
                best_layers = layers.clone();
            }
        }
    }

    // Compute vertical coordinates (layer centers).
    let mut row_h = vec![0.0f64; num_layers];
    for r in 0..num_layers {
        let mh = layers[r]
            .iter()
            .filter(|&&id| items[id].real_node.is_some())
            .map(|&id| items[id].h)
            .fold(0.0f64, f64::max);
        row_h[r] = if mh > 0.0 { mh } else { 24.0 };
    }
    let mut row_center = vec![0.0f64; num_layers];
    let mut cur_y = 0.0f64;
    for r in 0..num_layers {
        row_center[r] = cur_y + row_h[r] * 0.5;
        cur_y += row_h[r] + if r + 1 < num_layers { GAP_Y } else { 0.0 };
    }
    let height = cur_y;

    // Centered initial horizontal coordinates per layer (coordCenter equivalent).
    let item_sep = |a: usize, b: usize| -> f64 {
        if items[a].real_node.is_some() && items[b].real_node.is_some() {
            GAP_X
        } else {
            LANE
        }
    };
    let mut row_w = vec![0.0f64; num_layers];
    let mut max_w = 0.0f64;
    for r in 0..num_layers {
        let row = &layers[r];
        let mut rw = 0.0f64;
        for (i, &id) in row.iter().enumerate() {
            rw += items[id].w + if i > 0 { item_sep(row[i - 1], id) } else { 0.0 };
        }
        row_w[r] = rw;
        max_w = max_w.max(rw);
    }

    let mut center_x = vec![0.0f64; items.len()];
    for r in 0..num_layers {
        let row = &layers[r];
        let mut cx = (max_w - row_w[r]) * 0.5;
        for (i, &id) in row.iter().enumerate() {
            center_x[id] = cx + items[id].w * 0.5;
            cx += items[id].w
                + if i + 1 < row.len() {
                    item_sep(id, row[i + 1])
                } else {
                    0.0
                };
        }
    }

    let node_x: Vec<f64> = (0..n).map(|i| center_x[i]).collect();
    let node_y: Vec<f64> = (0..n).map(|i| row_center[y[i] as usize]).collect();

    let mut routes = HashMap::with_capacity(link_pairs.len());
    for &(s, t) in link_pairs {
        let chain = &edge_chains[&(s, t)];
        let mut pts = Vec::with_capacity(chain.len());
        pts.push(Point {
            x: center_x[s],
            y: node_y[s] + nodes[s].h * 0.5,
        });
        for &d in &chain[1..chain.len() - 1] {
            pts.push(Point {
                x: center_x[d],
                y: row_center[items[d].layer],
            });
        }
        pts.push(Point {
            x: center_x[t],
            y: node_y[t] - nodes[t].h * 0.5,
        });
        routes.insert((s, t), pts);
    }

    SugiyamaResult {
        height,
        node_x,
        node_y,
        routes,
    }
}

fn layout_once(
    g: &Graph,
    prev: Option<&BTreeMap<String, i32>>,
    prev_at: Option<&HashMap<String, Point>>,
    prev_edges: Option<&[LayoutEdge]>,
    prev_k: Option<usize>,
    earlier_only: bool,
) -> Option<Layout> {
    let n = g.nodes.len();
    let known: HashMap<&str, usize> = g
        .nodes
        .iter()
        .enumerate()
        .map(|(i, node)| (node.id.as_str(), i))
        .collect();
    let edges: Vec<(&str, &str)> = g
        .edges
        .iter()
        .filter(|(a, b)| known.contains_key(a.as_str()) && known.contains_key(b.as_str()))
        .map(|(a, b)| (a.as_str(), b.as_str()))
        .collect();

    let mut out = vec![Vec::new(); n];
    for &(a, b) in &edges {
        if a != b {
            out[known[a]].push(known[b]);
        }
    }
    let mut back: HashSet<(usize, usize)> = HashSet::new();
    let mut mark = vec![0u8; n];
    for r in 0..n {
        if mark[r] != 0 {
            continue;
        }
        let mut stack = vec![(r, 0usize)];
        mark[r] = 1;
        while let Some((v, idx)) = stack.last().copied() {
            if idx == out[v].len() {
                mark[v] = 2;
                stack.pop();
                continue;
            }
            stack.last_mut().unwrap().1 += 1;
            let w = out[v][idx];
            if mark[w] == 1 {
                back.insert((v, w));
            } else if mark[w] == 0 {
                mark[w] = 1;
                stack.push((w, 0));
            }
        }
    }

    let pair = |a: &str, b: &str| -> (usize, usize, bool) {
        let s = known[a];
        let t = known[b];
        if back.contains(&(s, t)) {
            (t, s, true)
        } else {
            (s, t, false)
        }
    };

    let mut link_set: HashSet<(usize, usize)> = HashSet::new();
    let mut link_pairs: Vec<(usize, usize)> = Vec::new();
    let mut parents = vec![Vec::new(); n];
    let mut children = vec![Vec::new(); n];
    for &(a, b) in &edges {
        if a == b {
            continue;
        }
        let (s, t, _) = pair(a, b);
        if link_set.insert((s, t)) {
            link_pairs.push((s, t));
            children[s].push(t);
            parents[t].push(s);
        }
    }

    let had = |id: &str| -> bool {
        prev.is_some_and(|p| p.contains_key(id)) && prev_at.is_some_and(|pa| pa.contains_key(id))
    };

    let mut route_map: HashMap<(String, String), Vec<Point>> = HashMap::new();
    if let Some(pe) = prev_edges {
        for e in pe {
            if e.from != e.to && !e.points.is_empty() {
                let mut pts = e.points.clone();
                if pts[0].y > pts[pts.len() - 1].y {
                    pts.reverse();
                }
                route_map.insert((e.from.clone(), e.to.clone()), pts);
            }
        }
    }

    let group_order = ordered_groups(&g.nodes, g.group_order.as_deref());
    let group_rank_map: HashMap<&str, i32> = group_order
        .iter()
        .enumerate()
        .map(|(i, id)| (id.as_str(), i as i32))
        .collect();
    let node_group_ranks: Option<Vec<i32>> = if group_order.len() > 1 {
        Some(
            g.nodes
                .iter()
                .map(|node| {
                    node.group
                        .as_deref()
                        .and_then(|gr| group_rank_map.get(gr).copied())
                        .unwrap_or(-1)
                })
                .collect(),
        )
    } else {
        None
    };

    let enforce_groups = |y: &[i32]| -> Vec<i32> {
        if let Some(ref ranks) = node_group_ranks {
            enforce_group_bands(y, ranks, &parents, &children)
        } else {
            y.to_vec()
        }
    };

    let draw = |balanced_raw: &[i32], row_limit_used: usize, seeded: bool| -> Layout {
        let balanced = enforce_groups(balanced_raw);
        let mut res;
        let x: Vec<f64>;
        if seeded {
            let seed_x: Vec<f64> = g
                .nodes
                .iter()
                .map(|node| {
                    if had(&node.id) {
                        prev_at.unwrap()[&node.id].x
                    } else {
                        f64::NAN
                    }
                })
                .collect();
            x = seed_places(&seed_x, &parents, &children);
            res = SugiyamaResult {
                height: 0.0,
                node_x: Vec::new(),
                node_y: Vec::new(),
                routes: HashMap::new(),
            };
        } else {
            res = run_sugiyama_pass(&g.nodes, &link_pairs, &balanced, DecrossMode::Fresh);
            x = res.node_x.clone();
        }

        let half: Option<Vec<i8>> = if seeded {
            let mut top_map: HashMap<i32, f64> = HashMap::new();
            for node in &g.nodes {
                if had(&node.id) {
                    let pl = prev.unwrap()[&node.id];
                    let py = prev_at.unwrap()[&node.id].y;
                    top_map
                        .entry(pl)
                        .and_modify(|v| *v = v.min(py))
                        .or_insert(py);
                }
            }
            Some(
                g.nodes
                    .iter()
                    .map(|node| {
                        if had(&node.id) {
                            let pl = prev.unwrap()[&node.id];
                            if prev_at.unwrap()[&node.id].y > top_map[&pl] {
                                1
                            } else {
                                0
                            }
                        } else {
                            -1
                        }
                    })
                    .collect(),
            )
        } else {
            None
        };

        let split = split_rows(
            &balanced,
            &x,
            half.as_deref(),
            &parents,
            &children,
            row_limit_used,
        );

        if seeded {
            let rows = split.as_deref().unwrap_or(&balanced);
            let along: Option<AlongFn<'static>> = if let (Some(pa), Some(_)) = (prev_at, prev_edges)
            {
                let mut sum: HashMap<i32, (f64, usize)> = HashMap::new();
                for (i, node) in g.nodes.iter().enumerate() {
                    if had(&node.id) {
                        let e = sum.entry(rows[i]).or_insert((0.0, 0));
                        e.0 += pa[&node.id].y;
                        e.1 += 1;
                    }
                }
                let node_ids: Vec<String> = g.nodes.iter().map(|n| n.id.clone()).collect();
                let rm = route_map.clone();
                Some(Box::new(move |s: usize, t: usize, l: i32| {
                    let p = rm
                        .get(&(node_ids[s].clone(), node_ids[t].clone()))
                        .or_else(|| rm.get(&(node_ids[t].clone(), node_ids[s].clone())));
                    let Some(p) = p else { return f64::NAN };
                    let Some(&(sy, cnt)) = sum.get(&l) else {
                        return f64::NAN;
                    };
                    let yy = sy / cnt as f64;
                    if yy < p[0].y || yy > p[p.len() - 1].y {
                        return f64::NAN;
                    }
                    let (mut lo, mut hi) = (1usize, p.len() - 1);
                    while lo < hi {
                        let mid = (lo + hi) >> 1;
                        if p[mid].y >= yy {
                            hi = mid;
                        } else {
                            lo = mid + 1;
                        }
                    }
                    let dy = p[lo].y - p[lo - 1].y;
                    let denom = if dy.abs() < 1e-12 { 1.0 } else { dy };
                    p[lo - 1].x + ((yy - p[lo - 1].y) / denom) * (p[lo].x - p[lo - 1].x)
                }))
            } else {
                None
            };
            res = run_sugiyama_pass(
                &g.nodes,
                &link_pairs,
                rows,
                DecrossMode::Seeded { x: &x, along },
            );
        } else if let Some(ref sp) = split {
            res = run_sugiyama_pass(&g.nodes, &link_pairs, sp, DecrossMode::FromX(&x));
        }

        let kids_in: Vec<Kid> = g
            .nodes
            .iter()
            .enumerate()
            .map(|(i, node)| Kid {
                id: node.id.clone(),
                x: res.node_x[i] - node.w * 0.5,
                y: res.node_y[i] - node.h * 0.5,
                width: node.w,
                height: node.h,
            })
            .collect();

        let narrow_edges_in: Vec<NarrowEdge> = link_pairs
            .iter()
            .map(|&(s, t)| {
                let p = &res.routes[&(s, t)];
                let mut bends = Vec::new();
                if p.len() > 2 {
                    for q in &p[1..p.len() - 1] {
                        bends.push(Point {
                            x: q.x,
                            y: q.y - 1.0,
                        });
                        bends.push(Point {
                            x: q.x,
                            y: q.y + 1.0,
                        });
                    }
                }
                NarrowEdge {
                    source: g.nodes[s].id.clone(),
                    target: g.nodes[t].id.clone(),
                    sections: vec![Section {
                        start_point: p[0],
                        end_point: p[p.len() - 1],
                        bend_points: bends,
                    }],
                }
            })
            .collect();

        let (kids, placed_edges) = narrow(&kids_in, &narrow_edges_in);
        let mut final_routes: HashMap<(usize, usize), Vec<Point>> =
            HashMap::with_capacity(link_pairs.len());
        let mut w = 0.0f64;
        for c in &kids {
            w = w.max(c.x + c.width);
        }
        for (i, &(s, t)) in link_pairs.iter().enumerate() {
            let sec = &placed_edges[i].sections[0];
            let mut pts = Vec::with_capacity(sec.bend_points.len() + 2);
            pts.push(sec.start_point);
            pts.extend_from_slice(&sec.bend_points);
            pts.push(sec.end_point);
            for pt in &pts {
                w = w.max(pt.x);
            }
            final_routes.insert((s, t), pts);
        }

        let mut boxes = BTreeMap::new();
        for c in &kids {
            boxes.insert(
                c.id.clone(),
                BoxRect {
                    x: c.x + c.width * 0.5 + PAD,
                    y: c.y + c.height * 0.5 + PAD,
                    w: c.width,
                    h: c.height,
                },
            );
        }

        let mut drawn = Vec::with_capacity(edges.len());
        for &(a, b) in &edges {
            if a == b {
                let a_box = &boxes[a];
                let x_edge = a_box.x + a_box.w * 0.5;
                let d = GAP_X * 0.5;
                drawn.push(LayoutEdge {
                    from: a.to_string(),
                    to: b.to_string(),
                    points: vec![
                        Point {
                            x: x_edge,
                            y: a_box.y - 8.0,
                        },
                        Point {
                            x: x_edge + d,
                            y: a_box.y - 8.0,
                        },
                        Point {
                            x: x_edge + d,
                            y: a_box.y + 8.0,
                        },
                        Point {
                            x: x_edge,
                            y: a_box.y + 8.0,
                        },
                    ],
                });
                continue;
            }
            let (s, t, flip) = pair(a, b);
            let mut pts: Vec<Point> = final_routes[&(s, t)]
                .iter()
                .map(|q| Point {
                    x: q.x + PAD,
                    y: q.y + PAD,
                })
                .collect();
            if flip {
                pts.reverse();
            }
            drawn.push(LayoutEdge {
                from: a.to_string(),
                to: b.to_string(),
                points: pts,
            });
        }

        let mut kept = BTreeMap::new();
        for (i, node) in g.nodes.iter().enumerate() {
            kept.insert(node.id.clone(), balanced[i]);
        }

        Layout {
            key: String::new(),
            w: w + 2.0 * PAD,
            h: res.height + 2.0 * PAD,
            boxes,
            edges: drawn,
            bands: None,
            sublayouts: None,
            at: None,
            layers: Some(kept),
            row_limit: Some(row_limit_used),
        }
    };

    let w_arr: Vec<f64> = g.nodes.iter().map(|node| node.w).collect();
    let h_arr: Vec<f64> = g.nodes.iter().map(|node| node.h).collect();
    let ratio = |l: &Layout| l.w / l.h.max(1.0);

    let old = prev.and_then(|p| {
        let old_vec: Vec<Option<i32>> = g
            .nodes
            .iter()
            .map(|node| p.get(&node.id).copied())
            .collect();
        from_previous(&old_vec, &parents, &children)
    });

    let mut best: Option<Layout> = None;
    let mut e = 1.0f64;
    let mut base: Option<Vec<i32>> = None;

    if let Some(old_y) = old {
        let (y, k_lim) = match prev_k {
            None => {
                let (fy, fk, _) = fit_layers(&old_y, &w_arr, &h_arr, &parents, &children, 1.0);
                (fy, fk)
            }
            Some(pk) => {
                let sk = scaled_k(pk, n, prev.unwrap().len());
                (layers_at(&old_y, &parents, &children, sk), sk)
            }
        };
        let r_cnt = counts(&y).len();
        let allow =
            earlier_only || (r_cnt as f64) <= ROOM * (path_nodes(&parents, &children) as f64) || {
                let b = base.get_or_insert_with(|| scratch_layers(&parents, &children));
                let (sy, _, _) = fit_layers(b, &w_arr, &h_arr, &parents, &children, 1.0);
                (r_cnt as f64) <= ROOM * (counts(&sy).len() as f64)
            };
        if allow {
            let l = draw(&y, k_lim, prev_at.is_some());
            if outside(ratio(&l)) == 0.0 || earlier_only {
                return Some(l);
            }
            best = Some(l);
        }
    }
    if earlier_only {
        return None;
    }

    let base_y = base.unwrap_or_else(|| scratch_layers(&parents, &children));
    let mut drawn_at: HashSet<usize> = HashSet::new();
    for _ in 0..16 {
        let (fy, fk, fratio) = fit_layers(&base_y, &w_arr, &h_arr, &parents, &children, e);
        if drawn_at.contains(&fk)
            || best
                .as_ref()
                .is_some_and(|b| outside(fratio) >= outside(ratio(b)))
        {
            break;
        }
        drawn_at.insert(fk);
        let l = draw(&fy, fk, false);
        let l_ratio = ratio(&l);
        if best
            .as_ref()
            .is_none_or(|b| outside(l_ratio) < outside(ratio(b)))
        {
            best = Some(l);
        }
        if outside(l_ratio) == 0.0 {
            break;
        }
        let denom = fratio / e;
        if denom > 0.0 {
            e = l_ratio / denom;
        } else {
            break;
        }
    }

    let best = best.unwrap_or_else(|| draw(&base_y, 1, false));
    let best_centers = centers(&best);
    if let Some(settled) = layout_once(
        g,
        best.layers.as_ref(),
        Some(&best_centers),
        Some(&best.edges),
        best.row_limit,
        true,
    ) {
        if settled.layers == best.layers
            && (settled.h - best.h).abs() < 1e-6
            && outside(ratio(&settled)) <= outside(ratio(&best))
        {
            return Some(settled);
        }
    }
    Some(best)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::layout::{
        compute_default_layout, graph_key, sorted_graph, BandRect, Layouts, SubBox, SubGraph,
    };
    use crate::plan::build_plan_state;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    fn boxes_overlap(a: &BoxRect, b: &BoxRect) -> bool {
        let eps = 1e-6;
        (a.x - b.x).abs() < (a.w + b.w) * 0.5 - eps && (a.y - b.y).abs() < (a.h + b.h) * 0.5 - eps
    }

    fn assert_clean_geometry(graph: &Graph, layout: &Layout) {
        assert_eq!(layout.boxes.len(), graph.nodes.len());
        let entries: Vec<(&String, &BoxRect)> = layout.boxes.iter().collect();
        for i in 0..entries.len() {
            let (id_a, a) = entries[i];
            assert!(a.x.is_finite() && a.y.is_finite(), "{id_a} non-finite");
            for (id_b, b) in entries.iter().skip(i + 1) {
                assert!(
                    !boxes_overlap(a, b),
                    "macro boxes overlap: {id_a} and {id_b}"
                );
            }
        }
        if let Some(bands) = &layout.bands {
            let band_by_id: HashMap<&str, &BandRect> =
                bands.iter().map(|b| (b.id.as_str(), b)).collect();
            for i in 1..bands.len() {
                assert!(bands[i - 1].y + bands[i - 1].h <= bands[i].y + 1e-6);
            }
            for node in &graph.nodes {
                let Some(group) = node.group.as_deref().filter(|g| !g.is_empty()) else {
                    continue;
                };
                let band = band_by_id[group];
                let b = &layout.boxes[&node.id];
                let top = b.y - b.h * 0.5;
                let bot = b.y + b.h * 0.5;
                assert!(top >= band.y + band.header_h - 1e-6);
                assert!(bot <= band.y + band.h + 1e-6);
            }
        }
        if let Some(sublayouts) = &layout.sublayouts {
            for (pid, sl) in sublayouts {
                let pb = &layout.boxes[pid];
                assert!(sl.pad_x * 2.0 + sl.w <= pb.w + 1e-6);
                assert!(sl.header_h + sl.pad_top + sl.h + sl.pad_bot <= pb.h + 1e-6);
                let subs: Vec<(&String, &BoxRect)> = sl.boxes.iter().collect();
                for i in 0..subs.len() {
                    let (_, a) = subs[i];
                    assert!(a.x - a.w * 0.5 >= -1e-6);
                    assert!(a.x + a.w * 0.5 <= sl.w + 1e-6);
                    assert!(a.y - a.h * 0.5 >= -1e-6);
                    assert!(a.y + a.h * 0.5 <= sl.h + 1e-6);
                    for (_, b) in subs.iter().skip(i + 1) {
                        assert!(!boxes_overlap(a, b));
                    }
                }
                for e in &sl.edges {
                    assert!(e.points.len() >= 2);
                    assert!(e
                        .points
                        .iter()
                        .all(|pt| pt.x.is_finite() && pt.y.is_finite()));
                }
            }
        }
    }

    fn sample_graph(compound: bool) -> Graph {
        let md = include_str!("../examples/sample_plan_dag.md");
        let state = build_plan_state(md, "");
        Graph {
            group_order: Some(state.summary.phase_order.clone()),
            nodes: state
                .nodes
                .iter()
                .map(|n| {
                    let mut b = BoxNode {
                        id: n.id.clone(),
                        w: 320.0,
                        h: 112.0,
                        group: Some(n.phase.clone()),
                        header_h: None,
                        subdag: None,
                    };
                    if compound && !n.subnodes.is_empty() {
                        b.w = 340.0;
                        b.header_h = Some(92.0);
                        b.subdag = Some(SubGraph {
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
                        });
                    }
                    b
                })
                .collect(),
            edges: state
                .nodes
                .iter()
                .flat_map(|n| n.needs.iter().map(move |p| (p.clone(), n.id.clone())))
                .collect(),
        }
    }

    #[test]
    fn canonicalizes_and_hashes_graphs_order_independently() {
        let g1 = Graph {
            group_order: Some(vec!["R0".into(), "R1".into()]),
            nodes: vec![
                BoxNode {
                    id: "R1-01".into(),
                    w: 320.0,
                    h: 112.0,
                    group: Some("R1".into()),
                    header_h: Some(92.0),
                    subdag: Some(SubGraph {
                        nodes: vec![
                            SubBox {
                                id: "b".into(),
                                w: 136.0,
                                h: 50.0,
                            },
                            SubBox {
                                id: "a".into(),
                                w: 136.0,
                                h: 50.0,
                            },
                        ],
                        edges: vec![("a".into(), "b".into())],
                    }),
                },
                BoxNode {
                    id: "R0-01".into(),
                    w: 320.0,
                    h: 112.0,
                    group: Some("R0".into()),
                    header_h: None,
                    subdag: None,
                },
            ],
            edges: vec![("R0-01".into(), "R1-01".into())],
        };
        let mut g2 = g1.clone();
        g2.nodes.reverse();
        g2.nodes[1].subdag.as_mut().unwrap().nodes.reverse();
        assert_eq!(sorted_graph(&g1), sorted_graph(&g2));
        assert_eq!(graph_key(&g1), graph_key(&g2));
    }

    #[test]
    fn lays_out_sample_plan_dag_compound_and_compact_with_zero_overlaps() {
        let cg = sample_graph(true);
        let cl = sugiyama_layout(&cg, None, None, None, None);
        assert_clean_geometry(&cg, &cl);
        assert_eq!(
            cl.bands
                .as_ref()
                .unwrap()
                .iter()
                .map(|b| b.id.as_str())
                .collect::<Vec<_>>(),
            vec!["P0", "P1", "P2"]
        );
        assert_eq!(cl.sublayouts.as_ref().unwrap().len(), 5);

        let fg = sample_graph(false);
        let fl = sugiyama_layout(&fg, None, None, None, None);
        assert_clean_geometry(&fg, &fl);
        assert!(fl.sublayouts.is_none());
    }

    #[test]
    fn handles_cycles_self_loops_and_async_layout_worker() {
        let g = Graph {
            group_order: Some(vec!["CORE".into(), "SVC".into()]),
            nodes: vec![
                BoxNode {
                    id: "CORE-1".into(),
                    w: 200.0,
                    h: 80.0,
                    group: Some("CORE".into()),
                    header_h: None,
                    subdag: None,
                },
                BoxNode {
                    id: "CORE-2".into(),
                    w: 200.0,
                    h: 80.0,
                    group: Some("CORE".into()),
                    header_h: None,
                    subdag: None,
                },
                BoxNode {
                    id: "SVC-1".into(),
                    w: 200.0,
                    h: 80.0,
                    group: Some("SVC".into()),
                    header_h: None,
                    subdag: None,
                },
            ],
            edges: vec![
                ("CORE-1".into(), "CORE-2".into()),
                ("CORE-2".into(), "CORE-1".into()),
                ("CORE-1".into(), "CORE-1".into()),
                ("CORE-2".into(), "SVC-1".into()),
            ],
        };
        let l = sugiyama_layout(&g, None, None, None, None);
        assert_clean_geometry(&g, &l);
        assert_eq!(l.edges.len(), 4);

        let saved_calls = Arc::new(AtomicUsize::new(0));
        let sc = Arc::clone(&saved_calls);
        let mgr = Layouts::new(
            Arc::new(compute_default_layout),
            BTreeMap::new(),
            Arc::new(move |_| {
                sc.fetch_add(1, Ordering::SeqCst);
            }),
        );
        let cg = sample_graph(true);
        let first = mgr.request("compound", &cg);
        assert!(!first.fresh);
        assert!(first.layout.is_none());

        for _ in 0..200 {
            if mgr.status("compound", crate::layout::now_ms()).fresh {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(mgr.status("compound", crate::layout::now_ms()).fresh);
        assert_eq!(saved_calls.load(Ordering::SeqCst), 1);
        let cached = mgr.request("compound", &cg);
        assert!(cached.fresh);
        assert!(cached.layout.is_some());

        let failing = Layouts::new(
            Arc::new(|_, _| Err("boom".into())),
            BTreeMap::new(),
            Arc::new(|_| {}),
        );
        failing.request("bad", &cg);
        for _ in 0..100 {
            if failing.status("bad", crate::layout::now_ms()).failed {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        let err = failing.request("bad", &cg);
        assert!(!err.fresh);
        assert!(err.error.is_some());
    }
}
