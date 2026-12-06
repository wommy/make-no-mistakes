// Narrows a layered layout within the width of its widest packed row using
// monotonic Pool-Adjacent-Violators sweeps while preserving layer order,
// minimum horizontal spacing, and vertical edge lanes.

use std::collections::HashMap;

use crate::layout::Point;

const NODE_NODE: f64 = 26.0;
const EDGE_NODE: f64 = 8.0;
const EDGE_EDGE: f64 = 8.0;
const SWEEPS: usize = 8;

const W_LANE_LANE: f64 = 8.0;
const W_NODE_LANE: f64 = 2.0;
const W_NODE_NODE: f64 = 1.0;

#[derive(Clone, Debug)]
pub struct Kid {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Debug)]
pub struct Section {
    pub start_point: Point,
    pub end_point: Point,
    pub bend_points: Vec<Point>,
}

#[derive(Clone, Debug)]
pub struct NarrowEdge {
    pub source: String,
    pub target: String,
    pub sections: Vec<Section>,
}

#[derive(Clone, Copy)]
struct Stop {
    o: usize,
    off: f64,
}

#[derive(Clone, Copy)]
struct Piece {
    o: usize,
    my_off: f64,
    its_off: f64,
    wt: f64,
}

pub fn narrow(kids: &[Kid], edges: &[NarrowEdge]) -> (Vec<Kid>, Vec<NarrowEdge>) {
    if kids.is_empty() {
        return (Vec::new(), Vec::new());
    }
    let mut by_top: Vec<usize> = (0..kids.len()).collect();
    by_top.sort_by(|&a, &b| kids[a].y.total_cmp(&kids[b].y));

    let mut layer = vec![0usize; kids.len()];
    let mut top: Vec<f64> = Vec::new();
    let mut bot: Vec<f64> = Vec::new();
    for &i in &by_top {
        let c = &kids[i];
        if let Some(last) = top.len().checked_sub(1) {
            if c.y < bot[last] {
                layer[i] = last;
                bot[last] = bot[last].max(c.y + c.height);
                continue;
            }
        }
        top.push(c.y);
        bot.push(c.y + c.height);
        layer[i] = top.len() - 1;
    }

    let nl = top.len();
    let mid: Vec<f64> = top
        .iter()
        .zip(bot.iter())
        .map(|(&t, &b)| (t + b) * 0.5)
        .collect();

    let mut x0: Vec<f64> = kids.iter().map(|c| c.x).collect();
    let mut w: Vec<f64> = kids.iter().map(|c| c.width).collect();
    let mut is_node: Vec<bool> = vec![true; kids.len()];
    let index: HashMap<&str, usize> = kids
        .iter()
        .enumerate()
        .map(|(i, c)| (c.id.as_str(), i))
        .collect();
    let mut lane_at: HashMap<(usize, i64), usize> = HashMap::new();

    let mut lane = |k: usize,
                    x: f64,
                    layer: &mut Vec<usize>,
                    x0: &mut Vec<f64>,
                    w: &mut Vec<f64>,
                    is_node: &mut Vec<bool>|
     -> usize {
        let key = (k, (x * 4.0).round() as i64);
        if let Some(&o) = lane_at.get(&key) {
            return o;
        }
        let o = layer.len();
        layer.push(k);
        x0.push(x);
        w.push(0.0);
        is_node.push(false);
        lane_at.insert(key, o);
        o
    };

    let first_mid_below = |y: f64| -> usize {
        let (mut lo, mut hi) = (0usize, nl);
        while lo < hi {
            let m = (lo + hi) >> 1;
            if mid[m] < y {
                lo = m + 1;
            } else {
                hi = m;
            }
        }
        lo
    };

    let mut stops: Vec<Vec<Stop>> = Vec::with_capacity(edges.len());
    for e in edges {
        let s = index[e.source.as_str()];
        let t = index[e.target.as_str()];
        let mut st = Vec::new();
        for sec in &e.sections {
            let mut p = Vec::with_capacity(sec.bend_points.len() + 2);
            p.push(sec.start_point);
            p.extend_from_slice(&sec.bend_points);
            p.push(sec.end_point);

            st.push(Stop {
                o: s,
                off: p[0].x - kids[s].x,
            });
            for i in 1..p.len() {
                if (p[i].x - p[i - 1].x).abs() > 0.01 {
                    continue;
                }
                let y1 = p[i].y.min(p[i - 1].y);
                let y2 = p[i].y.max(p[i - 1].y);
                let mut ks = Vec::new();
                let mut k = first_mid_below(y1);
                while k < nl && mid[k] <= y2 {
                    if k != layer[s] && k != layer[t] {
                        ks.push(k);
                    }
                    k += 1;
                }
                if p[i].y < p[i - 1].y {
                    ks.reverse();
                }
                for k in ks {
                    let o = lane(k, p[i].x, &mut layer, &mut x0, &mut w, &mut is_node);
                    st.push(Stop { o, off: 0.0 });
                }
            }
            st.push(Stop {
                o: t,
                off: p[p.len() - 1].x - kids[t].x,
            });
        }
        stops.push(st);
    }

    let n = layer.len();
    let mut pieces: Vec<Vec<Piece>> = vec![Vec::new(); n];
    for st in &stops {
        for i in 1..st.len() {
            let a = st[i - 1];
            let b = st[i];
            let wt = if is_node[a.o] && is_node[b.o] {
                W_NODE_NODE
            } else if is_node[a.o] || is_node[b.o] {
                W_NODE_LANE
            } else {
                W_LANE_LANE
            };
            pieces[a.o].push(Piece {
                o: b.o,
                my_off: a.off,
                its_off: b.off,
                wt,
            });
            pieces[b.o].push(Piece {
                o: a.o,
                my_off: b.off,
                its_off: a.off,
                wt,
            });
        }
    }

    let mut rows: Vec<Vec<usize>> = vec![Vec::new(); nl];
    for (o, &l) in layer.iter().enumerate() {
        rows[l].push(o);
    }
    for r in &mut rows {
        r.sort_by(|&a, &b| x0[a].total_cmp(&x0[b]).then_with(|| a.cmp(&b)));
    }

    let sep = |a: usize, b: usize| -> f64 {
        if is_node[a] && is_node[b] {
            NODE_NODE
        } else if is_node[a] || is_node[b] {
            EDGE_NODE
        } else {
            EDGE_EDGE
        }
    };

    let mut width = 0.0f64;
    for r in &rows {
        let mut s = 0.0f64;
        for (i, &o) in r.iter().enumerate() {
            s += w[o] + if i > 0 { sep(r[i - 1], o) } else { 0.0 };
        }
        width = width.max(s);
    }

    let mut min_x = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    for o in 0..n {
        min_x = min_x.min(x0[o]);
        max_x = max_x.max(x0[o] + w[o]);
    }
    let scale = if max_x > min_x {
        width / (max_x - min_x)
    } else {
        0.0
    };
    let mut x = vec![0.0f64; n];
    for o in 0..n {
        x[o] = (x0[o] - min_x) * scale;
    }

    let place_row = |r: &[usize], t: &[f64], wt: &[f64], x: &mut [f64]| {
        let k = r.len();
        if k == 0 {
            return;
        }
        let mut off = vec![0.0f64; k];
        for i in 1..k {
            off[i] = off[i - 1] + w[r[i - 1]] + sep(r[i - 1], r[i]);
        }
        let mut pv: Vec<f64> = Vec::with_capacity(k);
        let mut pw: Vec<f64> = Vec::with_capacity(k);
        let mut pn: Vec<usize> = Vec::with_capacity(k);
        for i in 0..k {
            let mut v = t[i] - off[i];
            let mut vw = wt[i];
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
        let hi = width - (off[k - 1] + w[r[k - 1]]);
        let mut i = 0;
        for p in 0..pv.len() {
            let v = pv[p].clamp(0.0, hi);
            for _ in 0..pn[p] {
                x[r[i]] = v + off[i];
                i += 1;
            }
        }
    };

    for r in &rows {
        let init_t: Vec<f64> = r.iter().map(|&o| x[o]).collect();
        let init_wt = vec![1.0f64; r.len()];
        place_row(r, &init_t, &init_wt, &mut x);
    }

    for s in 0..SWEEPS {
        for q in 0..nl {
            let r = &rows[if s % 2 == 0 { q } else { nl - 1 - q }];
            let mut t = vec![0.0f64; r.len()];
            let mut wt = vec![0.0f64; r.len()];
            for (i, &o) in r.iter().enumerate() {
                if pieces[o].is_empty() {
                    t[i] = x[o];
                    wt[i] = 0.01;
                    continue;
                }
                let mut c: Vec<(f64, f64)> = pieces[o]
                    .iter()
                    .map(|p| (x[p.o] + p.its_off - p.my_off, p.wt))
                    .collect();
                c.sort_by(|a, b| a.0.total_cmp(&b.0));
                let total: f64 = c.iter().map(|p| p.1).sum();
                let mut acc = 0.0;
                let mut j = 0;
                while j < c.len() && acc + c[j].1 < total * 0.5 {
                    acc += c[j].1;
                    j += 1;
                }
                t[i] = if (acc + c[j].1 - total * 0.5).abs() <= 1e-12 && j + 1 < c.len() {
                    (c[j].0 + c[j + 1].0) * 0.5
                } else {
                    c[j].0
                };
                wt[i] = total;
            }
            place_row(r, &t, &wt, &mut x);
        }
    }

    let out_kids: Vec<Kid> = kids
        .iter()
        .enumerate()
        .map(|(i, c)| Kid {
            id: c.id.clone(),
            x: x[i],
            y: c.y,
            width: c.width,
            height: c.height,
        })
        .collect();

    let out_edges: Vec<NarrowEdge> = edges
        .iter()
        .enumerate()
        .map(|(j, e)| {
            let st = &stops[j];
            let mut bend_points = Vec::new();
            if st.len() > 2 {
                for stop in &st[1..st.len() - 1] {
                    let o = stop.o;
                    bend_points.push(Point {
                        x: x[o],
                        y: top[layer[o]],
                    });
                    bend_points.push(Point {
                        x: x[o],
                        y: bot[layer[o]],
                    });
                }
            }
            let sections = if st.is_empty() {
                Vec::new()
            } else {
                let a = st[0];
                let b = st[st.len() - 1];
                vec![Section {
                    start_point: Point {
                        x: x[a.o] + a.off,
                        y: kids[a.o].y + kids[a.o].height,
                    },
                    end_point: Point {
                        x: x[b.o] + b.off,
                        y: kids[b.o].y,
                    },
                    bend_points,
                }]
            };
            NarrowEdge {
                source: e.source.clone(),
                target: e.target.clone(),
                sections,
            }
        })
        .collect();

    (out_kids, out_edges)
}
