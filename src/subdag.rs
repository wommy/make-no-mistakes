// Compound sub-DAG layout and architectural layer band separation.
// Guarantees zero sub-node overlaps, zero viewport clipping, edge-lane routing
// around intermediate layers, and strictly disjoint phase bands.

use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap, HashSet};

use crate::layout::{BandRect, BoxNode, BoxRect, Layout, LayoutEdge, Point, SubGraph, SubLayout};
use crate::plan::compare_natural_phase;

const SUB_PAD_X: f64 = 12.0;
const SUB_PAD_Y: f64 = 12.0;
const SUB_GAP_X: f64 = 12.0;
const SUB_GAP_Y: f64 = 22.0;
const SUB_LANE_W: f64 = 8.0;
const SUB_LANE_GAP: f64 = 10.0;
const SUB_BOX_PAD_X: f64 = 12.0;
const SUB_BOX_PAD_TOP: f64 = 8.0;
const SUB_BOX_PAD_BOT: f64 = 12.0;
const SUB_MAX_ROW_NODES: i32 = 4;

const BAND_HEADER_H: f64 = 72.0;
const BAND_PAD_TOP: f64 = 18.0;
const BAND_PAD_BOT: f64 = 24.0;
const BAND_GAP: f64 = 32.0;
const BAND_EXTRA_PAD_X: f64 = 22.0;
const BAND_TOP_MARGIN: f64 = 18.0;

fn topo_order_local(parents: &[Vec<usize>], children: &[Vec<usize>]) -> (Vec<usize>, usize) {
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

pub fn ordered_groups(nodes: &[BoxNode], explicit_order: Option<&[String]>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut list = Vec::new();
    for n in nodes {
        if let Some(g) = &n.group {
            if !g.is_empty() && seen.insert(g.clone()) {
                list.push(g.clone());
            }
        }
    }
    if let Some(exp) = explicit_order {
        if !exp.is_empty() {
            let rank: HashMap<&str, usize> = exp
                .iter()
                .enumerate()
                .map(|(i, id)| (id.as_str(), i))
                .collect();
            list.sort_by(|a, b| match (rank.get(a.as_str()), rank.get(b.as_str())) {
                (Some(ra), Some(rb)) => ra.cmp(rb),
                (Some(_), None) => Ordering::Less,
                (None, Some(_)) => Ordering::Greater,
                (None, None) => compare_natural_phase(a, b),
            });
            return list;
        }
    }
    list.sort_by(|a, b| compare_natural_phase(a, b));
    list
}

pub fn enforce_group_bands(
    balanced: &[i32],
    group_ranks: &[i32],
    parents: &[Vec<usize>],
    children: &[Vec<usize>],
) -> Vec<i32> {
    let n = balanced.len();
    for u in 0..n {
        let ru = group_ranks[u];
        if ru < 0 {
            continue;
        }
        for &v in &children[u] {
            let rv = group_ranks[v];
            if rv >= 0 && ru > rv {
                return balanced.to_vec();
            }
        }
    }

    let mut y = balanced.to_vec();
    let (order, len) = topo_order_local(parents, children);
    let mut topo_pos = vec![0usize; n];
    for (k, &v) in order.iter().take(len).enumerate() {
        topo_pos[v] = k;
    }

    let max_rank = group_ranks.iter().copied().max().unwrap_or(-1);
    if max_rank < 0 {
        return y;
    }
    let mut by_rank: Vec<Vec<usize>> = vec![Vec::new(); (max_rank + 1) as usize];
    for (i, &r) in group_ranks.iter().enumerate() {
        if r >= 0 {
            by_rank[r as usize].push(i);
        }
    }

    let mut min_start = 0i32;
    for members in &mut by_rank {
        if members.is_empty() {
            continue;
        }
        members.sort_by_key(|&a| topo_pos[a]);
        let cur_min = members.iter().map(|&v| y[v]).min().unwrap_or(0);
        let shift = (min_start - cur_min).max(0);
        if shift > 0 {
            for &v in members.iter() {
                y[v] += shift;
            }
        }
        let mut group_max = min_start;
        for &v in members.iter() {
            let mut lb = min_start;
            for &p in &parents[v] {
                lb = lb.max(y[p] + 1);
            }
            if y[v] < lb {
                y[v] = lb;
            }
            if y[v] > group_max {
                group_max = y[v];
            }
        }
        min_start = group_max + 1;
    }

    for &v in order.iter().take(len) {
        for &p in &parents[v] {
            if y[v] <= y[p] {
                y[v] = y[p] + 1;
            }
        }
    }

    let mut used: Vec<i32> = y.clone();
    used.sort_unstable();
    used.dedup();
    let remap: HashMap<i32, i32> = used
        .into_iter()
        .enumerate()
        .map(|(idx, val)| (val, idx as i32))
        .collect();
    for val in &mut y {
        *val = remap[val];
    }
    y
}

pub fn apply_group_bands(
    layout: Layout,
    nodes: &[BoxNode],
    explicit_order: Option<&[String]>,
) -> Layout {
    let group_order = ordered_groups(nodes, explicit_order);
    if group_order.is_empty() {
        return layout;
    }

    let mut group_nodes: HashMap<&str, Vec<&str>> = HashMap::new();
    let mut group_of: HashMap<&str, &str> = HashMap::new();
    for n in nodes {
        let Some(g) = n.group.as_deref() else {
            continue;
        };
        if g.is_empty() || !layout.boxes.contains_key(&n.id) {
            continue;
        }
        group_of.insert(n.id.as_str(), g);
        group_nodes.entry(g).or_default().push(n.id.as_str());
    }
    let active_groups: Vec<String> = group_order
        .into_iter()
        .filter(|g| group_nodes.get(g.as_str()).is_some_and(|v| !v.is_empty()))
        .collect();
    if active_groups.is_empty() {
        return layout;
    }

    let mut raw_min = Vec::with_capacity(active_groups.len());
    let mut raw_max = Vec::with_capacity(active_groups.len());
    for g in &active_groups {
        let mut mn = f64::INFINITY;
        let mut mx = f64::NEG_INFINITY;
        for &id in &group_nodes[g.as_str()] {
            let b = &layout.boxes[id];
            mn = mn.min(b.y - b.h * 0.5);
            mx = mx.max(b.y + b.h * 0.5);
        }
        raw_min.push(mn);
        raw_max.push(mx);
    }
    for i in 1..active_groups.len() {
        if raw_max[i - 1] >= raw_min[i] {
            return layout;
        }
    }

    let mut dy = vec![0.0f64; active_groups.len()];
    dy[0] = (BAND_TOP_MARGIN + BAND_HEADER_H + BAND_PAD_TOP - raw_min[0]).max(0.0);
    for i in 1..active_groups.len() {
        let prev_band_bot = raw_max[i - 1] + dy[i - 1] + BAND_PAD_BOT;
        let need_min = prev_band_bot + BAND_GAP + BAND_HEADER_H + BAND_PAD_TOP;
        dy[i] = dy[i - 1].max(need_min - raw_min[i]);
    }

    let shift_y = |y: f64| -> f64 {
        if y <= raw_max[0] {
            return y + dy[0];
        }
        for i in 1..active_groups.len() {
            if y < raw_min[i] {
                let span = (raw_min[i] - raw_max[i - 1]).max(1e-6);
                let t = (y - raw_max[i - 1]) / span;
                let y0 = raw_max[i - 1] + dy[i - 1];
                let y1 = raw_min[i] + dy[i];
                return y0 + t * (y1 - y0);
            }
            if y <= raw_max[i] {
                return y + dy[i];
            }
        }
        y + dy[active_groups.len() - 1]
    };

    let group_idx: HashMap<&str, usize> = active_groups
        .iter()
        .enumerate()
        .map(|(i, g)| (g.as_str(), i))
        .collect();

    let mut boxes = BTreeMap::new();
    for (id, b) in &layout.boxes {
        let new_y = group_of
            .get(id.as_str())
            .and_then(|g| group_idx.get(g))
            .map(|&gi| b.y + dy[gi])
            .unwrap_or_else(|| shift_y(b.y));
        boxes.insert(
            id.clone(),
            BoxRect {
                x: b.x + BAND_EXTRA_PAD_X,
                y: new_y,
                w: b.w,
                h: b.h,
            },
        );
    }

    let edges: Vec<LayoutEdge> = layout
        .edges
        .into_iter()
        .map(|e| LayoutEdge {
            from: e.from,
            to: e.to,
            points: e
                .points
                .into_iter()
                .map(|pt| Point {
                    x: pt.x + BAND_EXTRA_PAD_X,
                    y: shift_y(pt.y),
                })
                .collect(),
        })
        .collect();

    let bands: Vec<BandRect> = active_groups
        .iter()
        .enumerate()
        .map(|(i, id)| {
            let y0 = raw_min[i] + dy[i];
            let y1 = raw_max[i] + dy[i];
            let y = y0 - BAND_HEADER_H - BAND_PAD_TOP;
            BandRect {
                id: id.clone(),
                y,
                h: (y1 + BAND_PAD_BOT) - y,
                header_h: BAND_HEADER_H,
            }
        })
        .collect();

    let mut max_h = layout.h;
    for b in boxes.values() {
        max_h = max_h.max(b.y + b.h * 0.5 + BAND_PAD_BOT + BAND_TOP_MARGIN);
    }
    for band in &bands {
        max_h = max_h.max(band.y + band.h + BAND_TOP_MARGIN);
    }

    Layout {
        w: layout.w + 2.0 * BAND_EXTRA_PAD_X,
        h: max_h,
        boxes,
        edges,
        bands: Some(bands),
        ..layout
    }
}

struct LayerItem {
    idx: usize,
    layer: usize,
    real_node: Option<usize>,
    w: f64,
    h: f64,
    up: Vec<usize>,
    down: Vec<usize>,
}

pub fn layout_sub_dag(sub: &SubGraph, min_outer_w: f64, header_h: f64) -> (f64, f64, SubLayout) {
    let n = sub.nodes.len();
    if n == 0 {
        let outer_w = min_outer_w.ceil();
        let outer_h = header_h.ceil();
        return (
            outer_w,
            outer_h,
            SubLayout {
                header_h,
                pad_x: SUB_BOX_PAD_X,
                pad_top: SUB_BOX_PAD_TOP,
                pad_bot: SUB_BOX_PAD_BOT,
                w: 0.0,
                h: 0.0,
                boxes: BTreeMap::new(),
                edges: Vec::new(),
            },
        );
    }

    let index_of: HashMap<&str, usize> = sub
        .nodes
        .iter()
        .enumerate()
        .map(|(i, node)| (node.id.as_str(), i))
        .collect();
    let raw_edges: Vec<(&str, &str)> = sub
        .edges
        .iter()
        .filter(|(a, b)| {
            a != b && index_of.contains_key(a.as_str()) && index_of.contains_key(b.as_str())
        })
        .map(|(a, b)| (a.as_str(), b.as_str()))
        .collect();

    let mut raw_out = vec![Vec::new(); n];
    for &(a, b) in &raw_edges {
        raw_out[index_of[a]].push(index_of[b]);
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
            if idx == raw_out[v].len() {
                mark[v] = 2;
                stack.pop();
                continue;
            }
            stack.last_mut().unwrap().1 += 1;
            let w = raw_out[v][idx];
            if mark[w] == 1 {
                back.insert((v, w));
            } else if mark[w] == 0 {
                mark[w] = 1;
                stack.push((w, 0));
            }
        }
    }

    let mut parents = vec![Vec::new(); n];
    let mut children = vec![Vec::new(); n];
    struct Oriented<'a> {
        s: usize,
        t: usize,
        flip: bool,
        from: &'a str,
        to: &'a str,
    }
    let mut oriented = Vec::with_capacity(raw_edges.len());
    let mut dedup_order = Vec::new();
    let mut dedup = HashSet::new();
    for &(a, b) in &raw_edges {
        let ia = index_of[a];
        let ib = index_of[b];
        let flip = back.contains(&(ia, ib));
        let (s, t) = if flip { (ib, ia) } else { (ia, ib) };
        oriented.push(Oriented {
            s,
            t,
            flip,
            from: a,
            to: b,
        });
        if dedup.insert((s, t)) {
            dedup_order.push((s, t));
            children[s].push(t);
            parents[t].push(s);
        }
    }

    let (order, len) = topo_order_local(&parents, &children);
    let mut layer = vec![0usize; n];
    for &v in order.iter().take(len) {
        for &c in &children[v] {
            if layer[c] < layer[v] + 1 {
                layer[c] = layer[v] + 1;
            }
        }
    }
    let mut num_layers = layer.iter().copied().max().unwrap_or(0) + 1;
    let mut row_counts = vec![0i32; num_layers];
    for &l in &layer {
        row_counts[l] += 1;
    }

    for k in (0..len).rev() {
        let v = order[k];
        if children[v].is_empty() {
            continue;
        }
        let max_allowed = children[v]
            .iter()
            .map(|&c| layer[c].saturating_sub(1))
            .min()
            .unwrap_or(num_layers - 1);
        if max_allowed > layer[v] {
            let mut best_l = layer[v];
            for cand in (layer[v] + 1..=max_allowed).rev() {
                if row_counts[cand] < SUB_MAX_ROW_NODES {
                    best_l = cand;
                    break;
                }
            }
            if best_l != layer[v] {
                row_counts[layer[v]] -= 1;
                layer[v] = best_l;
                row_counts[best_l] += 1;
            }
        }
    }
    for i in 0..n {
        if parents[i].is_empty() && children[i].is_empty() && num_layers > 1 {
            row_counts[layer[i]] -= 1;
            let mut best_l = 0;
            for l in 1..num_layers {
                if row_counts[l] <= row_counts[best_l] {
                    best_l = l;
                }
            }
            layer[i] = best_l;
            row_counts[best_l] += 1;
        }
    }

    let mut used_layers = layer.clone();
    used_layers.sort_unstable();
    used_layers.dedup();
    let layer_map: HashMap<usize, usize> = used_layers
        .iter()
        .enumerate()
        .map(|(idx, &l)| (l, idx))
        .collect();
    for l in &mut layer {
        *l = layer_map[l];
    }
    num_layers = used_layers.len();

    let mut items: Vec<LayerItem> = sub
        .nodes
        .iter()
        .enumerate()
        .map(|(i, node)| LayerItem {
            idx: i,
            layer: layer[i],
            real_node: Some(i),
            w: node.w,
            h: node.h,
            up: Vec::new(),
            down: Vec::new(),
        })
        .collect();

    let mut edge_chains: HashMap<(usize, usize), Vec<usize>> = HashMap::new();
    for &(s, t) in &dedup_order {
        let mut chain = vec![s];
        let mut prev_item = s;
        for l in (layer[s] + 1)..layer[t] {
            let id = items.len();
            items.push(LayerItem {
                idx: id,
                layer: l,
                real_node: None,
                w: SUB_LANE_W,
                h: 0.0,
                up: vec![prev_item],
                down: Vec::new(),
            });
            items[prev_item].down.push(id);
            chain.push(id);
            prev_item = id;
        }
        items[prev_item].down.push(t);
        items[t].up.push(prev_item);
        chain.push(t);
        edge_chains.insert((s, t), chain);
    }

    let mut rows: Vec<Vec<usize>> = vec![Vec::new(); num_layers];
    for it in &items {
        rows[it.layer].push(it.idx);
    }

    let mut pos = vec![0usize; items.len()];
    let refresh_pos = |r: usize, rows: &[Vec<usize>], pos: &mut [usize]| {
        for (i, &id) in rows[r].iter().enumerate() {
            pos[id] = i;
        }
    };
    for r in 0..num_layers {
        refresh_pos(r, &rows, &mut pos);
    }

    let pair_crossings = |a: usize, b: usize, up: bool, pos: &[usize]| -> usize {
        let la = if up { &items[a].up } else { &items[a].down };
        let lb = if up { &items[b].up } else { &items[b].down };
        let mut c = 0;
        for &pa in la {
            for &pb in lb {
                if pos[pa] > pos[pb] {
                    c += 1;
                }
            }
        }
        c
    };

    for sweep in 0..6 {
        let down_sweep = sweep % 2 == 0;
        for step in 0..num_layers {
            let r = if down_sweep {
                step
            } else {
                num_layers - 1 - step
            };
            if (down_sweep && r == 0) || (!down_sweep && r == num_layers - 1) {
                continue;
            }
            let mut bary: HashMap<usize, f64> = HashMap::with_capacity(rows[r].len());
            for (i, &id) in rows[r].iter().enumerate() {
                let nbrs = if down_sweep {
                    &items[id].up
                } else {
                    &items[id].down
                };
                let val = if nbrs.is_empty() {
                    i as f64
                } else {
                    nbrs.iter().map(|&q| pos[q] as f64).sum::<f64>() / nbrs.len() as f64
                };
                bary.insert(id, val);
            }
            rows[r].sort_by(|a, b| bary[a].total_cmp(&bary[b]).then_with(|| a.cmp(b)));
            refresh_pos(r, &rows, &mut pos);

            let mut improved = true;
            while improved {
                improved = false;
                for i in 0..rows[r].len().saturating_sub(1) {
                    let a = rows[r][i];
                    let b = rows[r][i + 1];
                    let cur = (if r > 0 {
                        pair_crossings(a, b, true, &pos)
                    } else {
                        0
                    }) + (if r + 1 < num_layers {
                        pair_crossings(a, b, false, &pos)
                    } else {
                        0
                    });
                    let swp = (if r > 0 {
                        pair_crossings(b, a, true, &pos)
                    } else {
                        0
                    }) + (if r + 1 < num_layers {
                        pair_crossings(b, a, false, &pos)
                    } else {
                        0
                    });
                    if swp < cur {
                        rows[r].swap(i, i + 1);
                        pos[b] = i;
                        pos[a] = i + 1;
                        improved = true;
                    }
                }
            }
        }
    }

    let mut row_h = vec![0.0f64; num_layers];
    for r in 0..num_layers {
        let mh = rows[r]
            .iter()
            .filter(|&&id| items[id].real_node.is_some())
            .map(|&id| items[id].h)
            .fold(0.0f64, f64::max);
        row_h[r] = if mh > 0.0 { mh } else { 24.0 };
    }
    let mut row_top = vec![0.0f64; num_layers];
    let mut row_bot = vec![0.0f64; num_layers];
    let mut row_center = vec![0.0f64; num_layers];
    let mut cur_y = SUB_PAD_Y;
    for r in 0..num_layers {
        row_top[r] = cur_y;
        row_bot[r] = cur_y + row_h[r];
        row_center[r] = cur_y + row_h[r] * 0.5;
        cur_y = row_bot[r] + SUB_GAP_Y;
    }
    let vp_h = (row_bot[num_layers - 1] + SUB_PAD_Y).ceil();

    let item_sep = |a: usize, b: usize| -> f64 {
        if items[a].real_node.is_some() && items[b].real_node.is_some() {
            SUB_GAP_X
        } else {
            SUB_LANE_GAP
        }
    };

    let mut max_row_w = 0.0f64;
    for row in &rows {
        let mut rw = 0.0f64;
        for (i, &id) in row.iter().enumerate() {
            rw += items[id].w + if i > 0 { item_sep(row[i - 1], id) } else { 0.0 };
        }
        max_row_w = max_row_w.max(rw);
    }
    let min_vp_w = (min_outer_w - 2.0 * SUB_BOX_PAD_X).max(0.0);
    let vp_w = min_vp_w.max(max_row_w + 2.0 * SUB_PAD_X).ceil();
    let inner_lo = SUB_PAD_X;
    let inner_hi = vp_w - SUB_PAD_X;

    let mut x_left = vec![0.0f64; items.len()];
    for row in &rows {
        let mut rw = 0.0f64;
        for (i, &id) in row.iter().enumerate() {
            rw += items[id].w + if i > 0 { item_sep(row[i - 1], id) } else { 0.0 };
        }
        let mut cx = inner_lo + (inner_hi - inner_lo - rw) * 0.5;
        for (i, &id) in row.iter().enumerate() {
            x_left[id] = cx;
            cx += items[id].w
                + if i + 1 < row.len() {
                    item_sep(id, row[i + 1])
                } else {
                    0.0
                };
        }
    }

    let place_row = |row: &[usize], targets: &[f64], weights: &[f64], x_left: &mut [f64]| {
        let k = row.len();
        if k == 0 {
            return;
        }
        let mut off = vec![0.0f64; k];
        for i in 1..k {
            off[i] = off[i - 1] + items[row[i - 1]].w + item_sep(row[i - 1], row[i]);
        }
        let mut pv: Vec<f64> = Vec::with_capacity(k);
        let mut pw: Vec<f64> = Vec::with_capacity(k);
        let mut pn: Vec<usize> = Vec::with_capacity(k);
        for i in 0..k {
            let mut v = targets[i] - off[i];
            let mut vw = weights[i];
            let mut cnt = 1usize;
            while let Some(&last_v) = pv.last() {
                if last_v < v {
                    break;
                }
                let v2 = pv.pop().unwrap();
                let w2 = pw.pop().unwrap();
                v = (v * vw + v2 * w2) / (vw + w2);
                vw += w2;
                cnt += pn.pop().unwrap();
            }
            pv.push(v);
            pw.push(vw);
            pn.push(cnt);
        }
        let max_v = inner_hi - (off[k - 1] + items[row[k - 1]].w);
        let mut i = 0;
        for p in 0..pv.len() {
            let v = pv[p].clamp(inner_lo, max_v);
            for _ in 0..pn[p] {
                x_left[row[i]] = v + off[i];
                i += 1;
            }
        }
    };

    for sweep in 0..6 {
        let down_sweep = sweep % 2 == 0;
        for step in 0..num_layers {
            let r = if down_sweep {
                step
            } else {
                num_layers - 1 - step
            };
            let row = &rows[r];
            let mut targets = vec![0.0f64; row.len()];
            let mut weights = vec![0.0f64; row.len()];
            for (i, &id) in row.iter().enumerate() {
                let it = &items[id];
                let nbrs: Vec<usize> = if sweep < 2 {
                    if down_sweep {
                        it.up.clone()
                    } else {
                        it.down.clone()
                    }
                } else {
                    it.up.iter().chain(it.down.iter()).copied().collect()
                };
                if nbrs.is_empty() {
                    targets[i] = x_left[id];
                    weights[i] = 0.05;
                } else {
                    let avg_center = nbrs
                        .iter()
                        .map(|&q| x_left[q] + items[q].w * 0.5)
                        .sum::<f64>()
                        / nbrs.len() as f64;
                    targets[i] = avg_center - it.w * 0.5;
                    weights[i] = if it.real_node.is_none() {
                        4.0
                    } else {
                        nbrs.len() as f64
                    };
                }
            }
            place_row(row, &targets, &weights, &mut x_left);
        }
    }

    let center_x = |id: usize| x_left[id] + items[id].w * 0.5;
    let mut boxes = BTreeMap::new();
    for (i, node) in sub.nodes.iter().enumerate() {
        boxes.insert(
            node.id.clone(),
            BoxRect {
                x: center_x(i),
                y: row_center[layer[i]],
                w: node.w,
                h: node.h,
            },
        );
    }

    let mut out_port_x: HashMap<(usize, usize), f64> = HashMap::new();
    let mut in_port_x: HashMap<(usize, usize), f64> = HashMap::new();
    let mut out_by_node: Vec<Vec<((usize, usize), f64)>> = vec![Vec::new(); n];
    let mut in_by_node: Vec<Vec<((usize, usize), f64)>> = vec![Vec::new(); n];
    for (&key, chain) in &edge_chains {
        let s = chain[0];
        let t = chain[chain.len() - 1];
        out_by_node[s].push((key, center_x(chain[1])));
        in_by_node[t].push((key, center_x(chain[chain.len() - 2])));
    }
    let spread_ports = |node_idx: usize,
                        entries: &mut Vec<((usize, usize), f64)>,
                        target: &mut HashMap<(usize, usize), f64>| {
        if entries.is_empty() {
            return;
        }
        entries.sort_by(|a, b| a.1.total_cmp(&b.1).then_with(|| a.0.cmp(&b.0)));
        let cx = center_x(node_idx);
        let span = items[node_idx].w * 0.52;
        let count = entries.len();
        for (i, &(key, _)) in entries.iter().enumerate() {
            let frac = if count == 1 {
                0.0
            } else {
                i as f64 / (count - 1) as f64 - 0.5
            };
            target.insert(key, cx + frac * span);
        }
    };
    for i in 0..n {
        spread_ports(i, &mut out_by_node[i], &mut out_port_x);
        spread_ports(i, &mut in_by_node[i], &mut in_port_x);
    }

    let mut edges = Vec::with_capacity(oriented.len());
    for e in &oriented {
        let key = (e.s, e.t);
        let chain = &edge_chains[&key];
        let sb = &boxes[&sub.nodes[e.s].id];
        let tb = &boxes[&sub.nodes[e.t].id];
        let mut pts = Vec::with_capacity(chain.len() * 2);
        pts.push(Point {
            x: out_port_x.get(&key).copied().unwrap_or(sb.x),
            y: sb.y + sb.h * 0.5,
        });
        for &d in &chain[1..chain.len() - 1] {
            let dx = center_x(d);
            let r = items[d].layer;
            pts.push(Point {
                x: dx,
                y: row_top[r],
            });
            pts.push(Point {
                x: dx,
                y: row_bot[r],
            });
        }
        pts.push(Point {
            x: in_port_x.get(&key).copied().unwrap_or(tb.x),
            y: tb.y - tb.h * 0.5,
        });
        if e.flip {
            pts.reverse();
        }
        edges.push(LayoutEdge {
            from: e.from.to_string(),
            to: e.to.to_string(),
            points: pts,
        });
    }

    let outer_w = (vp_w + 2.0 * SUB_BOX_PAD_X).ceil();
    let outer_h = (header_h + SUB_BOX_PAD_TOP + vp_h + SUB_BOX_PAD_BOT).ceil();
    (
        outer_w,
        outer_h,
        SubLayout {
            header_h,
            pad_x: SUB_BOX_PAD_X,
            pad_top: SUB_BOX_PAD_TOP,
            pad_bot: SUB_BOX_PAD_BOT,
            w: vp_w,
            h: vp_h,
            boxes,
            edges,
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::layout::SubBox;

    #[test]
    fn ordered_groups_respects_explicit_and_natural_order() {
        let nodes = vec![
            BoxNode {
                id: "a".into(),
                w: 100.0,
                h: 40.0,
                group: Some("ALPHA".into()),
                header_h: None,
                subdag: None,
            },
            BoxNode {
                id: "b".into(),
                w: 100.0,
                h: 40.0,
                group: Some("R10".into()),
                header_h: None,
                subdag: None,
            },
            BoxNode {
                id: "c".into(),
                w: 100.0,
                h: 40.0,
                group: Some("R2".into()),
                header_h: None,
                subdag: None,
            },
            BoxNode {
                id: "d".into(),
                w: 100.0,
                h: 40.0,
                group: Some("CORE".into()),
                header_h: None,
                subdag: None,
            },
        ];
        assert_eq!(
            ordered_groups(&nodes, Some(&["CORE".into(), "ALPHA".into()])),
            vec!["CORE", "ALPHA", "R2", "R10"]
        );
        assert_eq!(
            ordered_groups(&nodes, None),
            vec!["ALPHA", "CORE", "R2", "R10"]
        );
    }

    #[test]
    fn layout_sub_dag_handles_empty_skip_layer_and_cycles() {
        let (ew, eh, _) = layout_sub_dag(
            &SubGraph {
                nodes: vec![],
                edges: vec![],
            },
            320.0,
            92.0,
        );
        assert_eq!(ew, 320.0);
        assert_eq!(eh, 92.0);

        let (ow, oh, sl) = layout_sub_dag(
            &SubGraph {
                nodes: vec![
                    SubBox {
                        id: "a".into(),
                        w: 136.0,
                        h: 50.0,
                    },
                    SubBox {
                        id: "b".into(),
                        w: 136.0,
                        h: 50.0,
                    },
                    SubBox {
                        id: "c".into(),
                        w: 136.0,
                        h: 50.0,
                    },
                    SubBox {
                        id: "d".into(),
                        w: 136.0,
                        h: 50.0,
                    },
                    SubBox {
                        id: "iso".into(),
                        w: 136.0,
                        h: 50.0,
                    },
                ],
                edges: vec![
                    ("a".into(), "b".into()),
                    ("a".into(), "c".into()),
                    ("b".into(), "d".into()),
                    ("c".into(), "d".into()),
                    ("a".into(), "d".into()),
                    ("d".into(), "a".into()),
                ],
            },
            340.0,
            92.0,
        );
        assert!(ow >= 340.0);
        assert!(oh > 92.0);
        assert_eq!(sl.boxes.len(), 5);
        let skip = sl
            .edges
            .iter()
            .find(|e| e.from == "a" && e.to == "d")
            .unwrap();
        assert!(skip.points.len() >= 4);
    }
}
