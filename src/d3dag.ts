// Sugiyama layered graph layout using d3-dag with count-balanced layers,
// aspect-ratio targeting, crossing reduction, horizontal narrowing, nested
// sub-DAG sizing, and disjoint phase bands.

import { coordCenter, decrossDfs, graph, layerSeparation, layeringSimplex, sugiyama, twolayerAgg } from "d3-dag";
import { narrow } from "./narrow.ts";
import { applyGroupBands, enforceGroupBands, layoutSubDag, orderedGroups } from "./subdag.ts";
import type { Graph, Layout, Point, SubLayout } from "./layout.ts";
export { layoutSubDag } from "./subdag.ts";

const PAD = 20;
const GAP: [number, number] = [26, 54];

// The Sugiyama operators after layering (layers below), and whether narrow.ts
// places each layer again after d3-dag's coordinates.
export interface Operators { decross: any; coord: any; narrow: boolean }

export const operators: Operators = {
  decross: decrossSweeps([decrossDfs().topDown(true), decrossDfs().topDown(false)], 4),
  coord: coordCenter(),
  narrow: true,
};

// Edges to unknown nodes are dropped. d3-dag needs a graph without cycles, so
// a depth-first search in the input order reverses each edge back to a node on
// its path, and that edge is drawn upward, as ELK draws it. Two edges between
// the same pair of nodes (or one each way in a cycle) are laid out once and
// both drawn on that route. An edge from a node to itself is drawn as a loop
// on the node's right side.
// prev is the layering of an earlier layout (Layout.layers), from which the
// layers start instead of network simplex (see layers below), and prevAt its
// boxes' centers, from which the order in each layer starts (decrossSeeded
// below) and each node of a split row keeps the half it was in (splitRows).
export function d3dagLayout(g: Graph, ops: Operators = operators, prev?: Record<string, number>, prevAt?: Record<string, { x: number; y: number }>, prevEdges?: Layout["edges"], prevK?: number): Omit<Layout, "key"> {
  const hasSubdags = g.nodes.some((n) => n.subdag && n.subdag.nodes.length > 0);
  const hasGroups = g.nodes.some((n) => typeof n.group === "string" && n.group !== "");
  if (!hasSubdags && !hasGroups) {
    return layoutOnce(g, ops, prev, prevAt, prevEdges, prevK, false)!;
  }
  const sublayouts: Record<string, SubLayout> = {};
  const sizedNodes = g.nodes.map((n) => {
    if (!n.subdag || n.subdag.nodes.length === 0) return n;
    const { outerW, outerH, sublayout } = layoutSubDag(n.subdag, n.w, n.headerH ?? 96);
    sublayouts[n.id] = sublayout;
    return { ...n, w: outerW, h: outerH };
  });
  const sizedGraph: Graph = { nodes: sizedNodes, edges: g.edges, groupOrder: g.groupOrder };
  const base = layoutOnce(sizedGraph, ops, prev, prevAt, prevEdges, prevK, false)!;
  const result = hasGroups ? applyGroupBands(base, sizedNodes, g.groupOrder) : base;
  if (hasSubdags) result.sublayouts = sublayouts;
  return result;
}

// The boxes' centers of a layout, as a relayout reads them (prevAt).
const centers = (l: Omit<Layout, "key">) => Object.fromEntries(Object.entries(l.boxes).map(([id, b]) => [id, { x: b.x, y: b.y }]));

function layoutOnce(g: Graph, ops: Operators, prev: Record<string, number> | undefined, prevAt: Record<string, { x: number; y: number }> | undefined, prevEdges: Layout["edges"] | undefined, prevK: number | undefined, earlierOnly: boolean): Omit<Layout, "key"> | undefined {
  const known = new Map(g.nodes.map((n, i) => [n.id, i]));
  const edges = g.edges.filter(([a, b]) => known.has(a) && known.has(b));
  const out: number[][] = g.nodes.map(() => []);
  for (const [a, b] of edges) if (a !== b) out[known.get(a)!].push(known.get(b)!);
  const back = new Set<string>();
  // 0: not seen, 1: on the path, 2: finished.
  const mark = new Uint8Array(g.nodes.length);
  for (let r = 0; r < g.nodes.length; r++) {
    if (mark[r]) continue;
    const stack: [number, number][] = [[r, 0]];
    mark[r] = 1;
    while (stack.length) {
      const top = stack[stack.length - 1];
      const [v, i] = top;
      if (i === out[v].length) { mark[v] = 2; stack.pop(); continue; }
      top[1]++;
      const w = out[v][i];
      if (mark[w] === 1) back.add(`${v} ${w}`);
      else if (mark[w] === 0) { mark[w] = 1; stack.push([w, 0]); }
    }
  }
  // The pair of nodes an edge is laid out between, top to bottom, and whether it was turned.
  const pair = (a: string, b: string): [number, number, boolean] => {
    const s = known.get(a)!, t = known.get(b)!;
    return back.has(`${s} ${t}`) ? [t, s, true] : [s, t, false];
  };

  const dag = graph<{ id: string; w: number; h: number }, undefined>();
  const nodes = g.nodes.map((n) => dag.node({ id: n.id, w: n.w, h: n.h }));
  const links = new Map<string, any>();
  for (const [a, b] of edges) {
    if (a === b) continue;
    const [s, t] = pair(a, b);
    const k = `${s} ${t}`;
    if (!links.has(k)) links.set(k, dag.link(nodes[s], nodes[t]));
  }
  const index = new Map(nodes.map((n, i) => [n, i]));
  const parents = nodes.map((n) => [...n.parents()].map((p) => index.get(p)!));
  const children = nodes.map((n) => [...n.children()].map((c) => index.get(c)!));
  // sugiyama with the layers fixed: d3-dag 1.2.2 calls layering(graph,
  // layerSeparation) and takes the value returned as the last layer's index.
  const run = (y: Int32Array, decross: any) => sugiyama()
    .layering(() => { let last = 0; nodes.forEach((n, i) => { n.y = y[i]; last = Math.max(last, y[i]); }); return last; })
    .decross(decross)
    .coord(ops.coord)
    .nodeSize((n: any) => [n.data.w, n.data.h])
    .gap(GAP)(dag as any);
  const had = (n: any) => prev && prevAt && Object.hasOwn(prevAt, n.data.id) && Object.hasOwn(prev, n.data.id);
  // A piece of a long edge starts where the earlier drawing of that edge
  // crossed its layer's earlier height (the mean y of the layer's nodes), so
  // the seeded order is the earlier picture's order.
  const route = new Map<string, Point[]>();
  for (const e of prevEdges ?? []) {
    const p = e.points;
    if (e.from !== e.to && p.length) route.set(`${e.from} ${e.to}`, p[0].y <= p[p.length - 1].y ? p : [...p].reverse());
  }
  const alongIn = (rows: Int32Array) => {
    if (!prevAt || !prevEdges) return undefined;
    const sum = new Map<number, [number, number]>();
    nodes.forEach((n, i) => { if (had(n)) { const v = sum.get(rows[i]) ?? [0, 0]; v[0] += prevAt[n.data.id].y; v[1]++; sum.set(rows[i], v); } });
    return (s: number, t: number, l: number) => {
      const ids = [nodes[s].data.id, nodes[t].data.id];
      const p = route.get(`${ids[0]} ${ids[1]}`) ?? route.get(`${ids[1]} ${ids[0]}`);
      const h = sum.get(l);
      if (!p || !h) return NaN;
      const yy = h[0] / h[1];
      if (yy < p[0].y || yy > p[p.length - 1].y) return NaN;
      // The first point at or below yy, by binary search: a route has a point
      // in each layer it crosses, so a scan would be O(span) per piece and
      // O(span^2) per edge; this is O(log span) per piece.
      let lo = 1, hi = p.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (p[mid].y >= yy) hi = mid; else lo = mid + 1; }
      return p[lo - 1].x + ((yy - p[lo - 1].y) / (p[lo].y - p[lo - 1].y || 1)) * (p[lo].x - p[lo - 1].x);
    };
  };
  const groupOrder = orderedGroups(g.nodes, g.groupOrder);
  const groupRankMap = new Map(groupOrder.map((id, idx) => [id, idx]));
  const nodeGroupRanks = groupOrder.length > 1
    ? Int32Array.from(g.nodes, (n) => (n.group ? (groupRankMap.get(n.group) ?? -1) : -1))
    : null;
  const enforceGroups = (y: Int32Array): Int32Array =>
    nodeGroupRanks ? enforceGroupBands(y, nodeGroupRanks, parents, children) : y;

  const seedX = () => Float64Array.from(nodes, (n) => (had(n) ? prevAt![n.data.id].x : NaN));
  // Draws layers balanced at row limit rowLimitUsed, seeded from the earlier
  // layout or from scratch.
  const draw = (balancedRaw: Int32Array, rowLimitUsed: number, seeded: boolean): Omit<Layout, "key"> => {
    const balanced = enforceGroups(balancedRaw);
    let width = 0, height = 0;
    let x: Float64Array;
    if (seeded) x = seedPlaces(seedX(), parents, children);
    else {
      ({ width, height } = run(balanced, ops.decross));
      x = Float64Array.from(nodes, (n) => n.x);
    }
    // A node in the lower of the two rows its earlier layer was drawn in is 1,
    // in the upper or a row not split 0, and a node with no earlier place -1.
    let half: Int8Array | undefined;
    if (seeded) {
      const top = new Map<number, number>();
      for (const n of nodes) if (had(n)) top.set(prev![n.data.id], Math.min(top.get(prev![n.data.id]) ?? Infinity, prevAt![n.data.id].y));
      half = Int8Array.from(nodes, (n) => (had(n) ? (prevAt![n.data.id].y > top.get(prev![n.data.id])! ? 1 : 0) : -1));
    }
    const split = splitRows(balanced, x, half, parents, children, rowLimitUsed);
    // From an earlier layout, the rows after the split start from the earlier
    // picture in the same way, so that a relayout moves few nodes.
    if (seeded) {
      const rows = split ?? balanced;
      ({ width, height } = run(rows, decrossSeeded(index, x, rows, alongIn(rows))));
    } else if (split) ({ width, height } = run(split, decrossFrom(index, x, split)));

    // Left sides and tops, and each link's route from the source's bottom to
    // the target's top. d3-dag's points run from the source's center to the
    // target's center through one point in each layer between.
    let kids = nodes.map((n) => ({ id: n.data.id, x: n.x - n.data.w / 2, y: n.y - n.data.h / 2, width: n.data.w, height: n.data.h }));
    const routes = new Map<string, Point[]>();
    for (const [k, link] of links) {
      const p: Point[] = link.points.map(([x, y]: [number, number]) => ({ x, y }));
      const [s, t] = k.split(" ").map(Number);
      p[0] = { x: p[0].x, y: kids[s].y + kids[s].height };
      p[p.length - 1] = { x: p[p.length - 1].x, y: kids[t].y };
      routes.set(k, p);
    }
    let w = width;
    if (ops.narrow) {
      // narrow reads an ELK layout: each point in a layer between is a short
      // vertical run through the layer's middle, which it takes for an edge lane.
      const ks = [...links.keys()];
      const placed = narrow({
        children: kids,
        edges: ks.map((k, i) => {
          const [s, t] = k.split(" ").map(Number);
          const p = routes.get(k)!;
          return {
            id: `e${i}`, sources: [kids[s].id], targets: [kids[t].id],
            sections: [{ startPoint: p[0], endPoint: p[p.length - 1], bendPoints: p.slice(1, -1).flatMap((q) => [{ x: q.x, y: q.y - 1 }, { x: q.x, y: q.y + 1 }]) }],
          };
        }),
      });
      kids = placed.children;
      placed.edges.forEach((e, i) => {
        const sec = e.sections![0];
        routes.set(ks[i], [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint]);
      });
      w = 0;
      for (const c of kids) w = Math.max(w, c.x + c.width);
      for (const p of routes.values()) for (const q of p) w = Math.max(w, q.x);
    }

    const boxes: Layout["boxes"] = {};
    for (const c of kids) boxes[c.id] = { x: c.x + c.width / 2 + PAD, y: c.y + c.height / 2 + PAD, w: c.width, h: c.height };
    const drawn: Layout["edges"] = [];
    for (const [a, b] of edges) {
      if (a === b) {
        const A = boxes[a], x = A.x + A.w / 2, d = GAP[0] / 2;
        drawn.push({ from: a, to: b, points: [{ x, y: A.y - 8 }, { x: x + d, y: A.y - 8 }, { x: x + d, y: A.y + 8 }, { x, y: A.y + 8 }] });
        continue;
      }
      const [s, t, flip] = pair(a, b);
      const p = routes.get(`${s} ${t}`)!.map((q) => ({ x: q.x + PAD, y: q.y + PAD }));
      if (flip) p.reverse();
      drawn.push({ from: a, to: b, points: p });
    }
    const kept: Record<string, number> = {};
    nodes.forEach((n, i) => { kept[n.data.id] = balanced[i]; });
    return { w: w + 2 * PAD, h: height + 2 * PAD, boxes, edges: drawn, layers: kept, rowLimit: rowLimitUsed };
  };

  const size = sizesOf(nodes);
  const ratio = (l: Omit<Layout, "key">) => l.w / l.h;
  const old = prev ? fromPrevious(nodes.map((n) => (Object.hasOwn(prev, n.data.id) ? prev[n.data.id] : undefined)), parents, children) : null;
  let best: Omit<Layout, "key"> | undefined, e = 1;
  let base: Int32Array | undefined;
  const scratch = () => (base ??= scratchLayers(dag, nodes, parents, children));
  if (old) {
    const { y, K } = prevK === undefined ? fitLayers(old, size, parents, children, 1) : { K: scaledK(prevK, nodes.length, prev!), y: layersAt(old, parents, children, scaledK(prevK, nodes.length, prev!)) };
    const R = counts(y).length;
    // The settling relayout (earlierOnly) starts from layers fitLayers just
    // chose from scratch, which the bound would only check against themselves
    // at the cost of a second network simplex.
    if (earlierOnly || R <= ROOM * pathNodes(parents, children) || R <= ROOM * counts(fitLayers(scratch(), size, parents, children, 1).y).length) {
      best = draw(y, K, !!prevAt);
      if (!outside(ratio(best)) || earlierOnly) return best;
    }
  }
  if (earlierOnly) return undefined;
  scratch();
  const drawnAt = new Set<number>();
  for (;;) {
    const f = fitLayers(base!, size, parents, children, e);
    if (drawnAt.has(f.K) || (best && outside(f.ratio) >= outside(ratio(best)))) break;
    drawnAt.add(f.K);
    const l = draw(f.y, f.K, false);
    if (!best || outside(ratio(l)) < outside(ratio(best))) best = l;
    if (!outside(ratio(l))) break;
    e = ratio(l) / (f.ratio / e);
  }
  const settled = layoutOnce(g, ops, best!.layers, centers(best!), best!.edges, best!.rowLimit, true);
  if (settled && JSON.stringify(settled.layers) === JSON.stringify(best!.layers) && settled.h === best!.h && outside(ratio(settled)) <= outside(ratio(best!))) return settled;
  return best!;
}

// The most rows an earlier layering keeps, as a multiple of the rows the
// graph needs: the larger of its longest path (in nodes) and the rows of a
// layout from scratch at the K fitLayers chooses. fromPrevious never gives
// rows back (it keeps at least the earlier number), so without this bound the
// rows grow with each relayout while the drawing stays in BAND: on the
// plan-shaped graph of 500 nodes 48 rows became 60 in 20 relayouts (longest
// path 46), its edges longer by as much. 1.25 is the bound the task set
// (row count at most 1.25 x the longest path, or the count the shape needs);
// it leaves room for the earlier layers to hold while nodes come and go.
const ROOM = 1.25;

// A topological order by Kahn's algorithm: the nodes with no parent first, then
// each node once all its parents are placed. The first `len` entries of `order`
// are placed; on a graph with a cycle the nodes on it and after it are not, and
// `order` holds 0 past `len`. `edges` counts the edges out of the placed nodes.
// Complexity: O(n + m).
export function topoOrder(parents: number[][], children: number[][]): { order: Int32Array; len: number; edges: number } {
  const n = parents.length, order = new Int32Array(n), waiting = Int32Array.from(parents, (p) => p.length);
  let len = 0, edges = 0;
  for (let i = 0; i < n; i++) if (!waiting[i]) order[len++] = i;
  for (let k = 0; k < len; k++) for (const c of children[order[k]]) { edges++; if (--waiting[c] === 0) order[len++] = c; }
  return { order, len, edges };
}

// The number of nodes on the longest path, by a topological order.
// Complexity: O(n + m).
export function pathNodes(parents: number[][], children: number[][]): number {
  const { order, len } = topoOrder(parents, children), depth = new Int32Array(parents.length).fill(1);
  let most = 0;
  for (let k = 0; k < len; k++) {
    const v = order[k];
    most = Math.max(most, depth[v]);
    for (const c of children[v]) depth[c] = Math.max(depth[c], depth[v] + 1);
  }
  return most;
}

// How far w/h r lies outside BAND, as a ratio: 0 inside, log(BAND[0] / r)
// below and log(r / BAND[1]) above, so that 1:5 and 2:1 (a factor of two
// from the band's ends) count alike.
function outside(r: number): number {
  return Math.max(0, Math.log(BAND[0] / r), Math.log(r / BAND[1]));
}

export const BAND: [number, number] = [0.4, 0.6];
const TARGET = 0.5;

// The layers, top = 0, every edge going down at least one layer, every source
// (no parents, some children) exactly one layer above its highest child unless
// that layer holds K nodes, and K, the row limit they were balanced at.
// From an earlier layering with its K (prev, prevK) they start from it
// (fromPrevious, which puts an added source directly above its highest
// child), at K = prevK times the number of nodes over the earlier number,
// rounded to the nearest: for an unchanged graph the same layers and K.
// Otherwise they start from base layers (scratchLayers, or fromPrevious when
// prev comes without a K) and K is chosen for the shape (fitLayers).
// d3dagLayout then draws them and, if the drawing is outside BAND, lays the
// graph out from scratch with K corrected by the drawn shape.
export function layers(dag: any, nodes: any[], parents: number[][], children: number[][], prev?: Record<string, number>, prevK?: number, work?: Work): { y: Int32Array; K: number } {
  const old = prev ? fromPrevious(nodes.map((n) => (Object.hasOwn(prev, n.data.id) ? prev[n.data.id] : undefined)), parents, children, work) : null;
  if (old && prevK !== undefined) {
    const K = scaledK(prevK, nodes.length, prev!);
    return { y: layersAt(old, parents, children, K, work), K };
  }
  const base = old ?? scratchLayers(dag, nodes, parents, children, work);
  const { y, K } = fitLayers(base, sizesOf(nodes), parents, children, 1, work);
  return { y, K };
}

function scaledK(prevK: number, n: number, prev: Record<string, number>): number {
  return Math.max(1, Math.round((prevK * n) / Object.keys(prev).length));
}

// Box widths and heights by node index.
function sizesOf(nodes: any[]): { w: Float64Array; h: Float64Array } {
  return { w: Float64Array.from(nodes, (n) => n.data.w), h: Float64Array.from(nodes, (n) => n.data.h) };
}

// Layers from scratch, before any row limit: network simplex, then nodes other
// than sources moved to less crowded layers until none can (balanceCounts),
// then every source put directly above its highest child (lowerSources).
// None of it depends on K, so fitLayers tries every K from the same base.
export function scratchLayers(dag: any, nodes: any[], parents: number[][], children: number[][], work?: Work): Int32Array {
  // network simplex is d3-dag's and its steps are not counted.
  layeringSimplex()(dag, layerSeparation);
  const y = Int32Array.from(nodes, (n) => n.y);
  balanceCounts(y, parents, children, undefined, work);
  lowerSources(y, parents, children, work);
  return y;
}

export function layersAt(base: Int32Array, parents: number[][], children: number[][], K: number, work?: Work): Int32Array {
  let y = layersOnce(base, parents, children, K, work);
  let q = excess(y, K);
  while (q > 0) {
    const z = layersOnce(y, parents, children, K, work);
    const r = excess(z, K);
    if (r >= q) break;
    y = z;
    q = r;
  }
  return y;
}

// balanceLayers' Q for layers y at K: the sum over rows of max(0, c - K)^2.
function excess(y: Int32Array, K: number): number {
  let q = 0;
  for (const c of counts(y)) if (c > K) q += (c - K) * (c - K);
  return q;
}

// One round of layersAt (see its comment above for the rounds).
function layersOnce(base: Int32Array, parents: number[][], children: number[][], K: number, work?: Work): Int32Array {
  const y = Int32Array.from(base);
  makeRoom(y, K, work);
  // Each call ends where it can move nothing, so once a call after the first
  // moves nothing (returns 1, or 0 for no nodes), neither can move: the other
  // ended at these same layers.
  for (let k = 0; ; k++) if ((k % 2 ? spreadSources(y, parents, children, K, undefined, undefined, work) : balanceLayers(y, parents, children, K, undefined, undefined, work)) <= 1 && k > 0) break;
  compactLayers(y, work);
  return y;
}

const LANE = 8;
export function shapeOf(y: Int32Array, size: { w: ArrayLike<number>; h: ArrayLike<number> }, parents: number[][], children: number[][], work?: Work, minLimit = 0): { w: number; h: number } {
  const n = y.length;
  if (!n) return { w: 2 * PAD, h: 2 * PAD };
  const rows = splitRows(y, Int32Array.from({ length: n }, (_, i) => i), undefined, parents, children, minLimit) ?? y;
  let R = 0;
  for (const v of rows) R = Math.max(R, v + 1);
  const sum = new Float64Array(R), tall = new Float64Array(R), count = new Int32Array(R), lanes = new Int32Array(R + 1);
  let m = 0;
  for (let i = 0; i < n; i++) {
    const r = rows[i];
    sum[r] += size.w[i];
    tall[r] = Math.max(tall[r], size.h[i]);
    count[r]++;
    for (const c of children[i]) { m++; if (rows[c] > r + 1) { lanes[r + 1]++; lanes[rows[c]]--; } }
  }
  let w = 0, h = GAP[1] * (R - 1), run = 0;
  for (let r = 0; r < R; r++) {
    run += lanes[r];
    w = Math.max(w, sum[r] + GAP[0] * (count[r] - 1) + LANE * run);
    h += tall[r];
  }
  // splitRows sorts the counts and each split row: about n log2 n comparisons.
  if (work) work.steps += 3 * n + m + 2 * R + Math.ceil(n * Math.log2(n + 1));
  return { w: w + 2 * PAD, h: h + 2 * PAD };
}

export function fitLayers(base: Int32Array, size: { w: ArrayLike<number>; h: ArrayLike<number> }, parents: number[][], children: number[][], e: number, work?: Work): { y: Int32Array; K: number; ratio: number } {
  const n = base.length;
  const probed = new Map<number, { y: Int32Array; ratio: number }>();
  const probe = (K: number) => {
    let p = probed.get(K);
    if (!p) {
      const y = layersAt(base, parents, children, K, work);
      const s = shapeOf(y, size, parents, children, work, K);
      probed.set(K, (p = { y, ratio: (e * s.w) / s.h }));
    }
    return p;
  };
  const c = counts(base);
  let most = 1, wide = 0, tall = 0;
  for (const v of c) most = Math.max(most, v);
  for (let i = 0; i < n; i++) { wide += size.w[i]; tall += size.h[i]; }
  const pitchW = n ? wide / n + GAP[0] : 1, pitchH = n ? tall / n + GAP[1] : 1;
  const guessed = (K: number) => (e * K * pitchW) / (Math.max(c.length, Math.ceil(n / K)) * pitchH);
  // The guess grows with K: the largest K in [1, most] where it is at most
  // TARGET, by bisection on the formula.
  let a = 1, b = most;
  while (a < b) { const k = (a + b + 1) >> 1; if (guessed(k) <= TARGET) a = k; else b = k - 1; }
  if (work) work.steps += n + c.length + Math.ceil(Math.log2(most + 1));
  let lo = 1, hi = most + 1, K = a, slow = 0;
  for (;;) {
    const width = hi - lo, r = probe(K).ratio;
    if (r >= BAND[0] && r <= BAND[1]) return { K, ...probe(K) };
    if (r < BAND[0]) lo = K; else hi = K;
    if (hi - lo <= 1) break;
    // w/h ~ K^2 put at TARGET from this probe, or, after two probes in a row
    // that did not halve the interval, its middle.
    slow = 2 * (hi - lo) > width ? slow + 1 : 0;
    K = Math.min(hi - 1, Math.max(lo + 1, slow >= 2 ? (lo + hi) >> 1 : Math.round(K * Math.sqrt(TARGET / r))));
  }
  if (hi <= most && outside(probe(hi).ratio) < outside(probe(lo).ratio)) return { K: hi, ...probe(hi) };
  return { K: lo, ...probe(lo) };
}

// The node count of each layer of y (top at its least value).
function counts(y: Int32Array): Int32Array {
  let top = Infinity, bottom = -Infinity;
  for (const v of y) { top = Math.min(top, v); bottom = Math.max(bottom, v); }
  const c = new Int32Array(y.length ? bottom - top + 1 : 0);
  for (const v of y) c[v - top]++;
  return c;
}

// Layers for the graph from an earlier layering, old[i] being node i's
// earlier layer or undefined for a node added since; null when no node has
// one. With the earlier top layer as layer 0 and H the larger of the earlier
// number of layers and the number of nodes on the longest path, each node has
// an earliest layer (the nodes on the longest path from a source to it, less
// one) and a latest (H - 1 less the nodes on the longest path from it to a
// sink). Each node's earlier layer is moved into that range, and then, in
// topological order, below its lowest parent if an edge added (or turned)
// since would point up or sideways; that pushes it and, by the same rule, its
// descendants down. An added node starts at its earliest layer. Last, an added
// source goes one layer above its highest child.
// The layers stay within H: a node's layer is at most its latest, as its
// moved earlier layer is, and its parents' layers are at most their latest,
// which are below its own. Without the range an added edge from a deep node to
// a high one pushed the high one's descendants below the deep one: on a
// plan-shaped graph of 4,000 nodes one such edge took 372 layers to 694 (a
// layout from scratch has 372) and the layout from 10 s to 32 s. A valid
// earlier layering of an unchanged graph lies within the range already, so it
// is kept. Removed nodes and edges need nothing: removing one never makes an
// edge point up.
// Complexity tradeoff: O(n + m) for a topological order and three sweeps over
// every edge. A worklist from the added edges alone would touch only the nodes
// pushed down, but finding the added edges (a set difference with the earlier
// graph) is O(n + m) already, and the range needs every longest path, so it
// would not change the order of the cost; the balancing passes after it cost
// O((n + m) log L) each.
export function fromPrevious(old: (number | undefined)[], parents: number[][], children: number[][], work?: Work): Int32Array | null {
  const n = old.length;
  let top = Infinity, bottom = -Infinity;
  for (const v of old) if (v !== undefined) { top = Math.min(top, v); bottom = Math.max(bottom, v); }
  if (top === Infinity) return null;
  const { order, edges: m } = topoOrder(parents, children);
  const early = new Int32Array(n), late = new Int32Array(n);
  let H = bottom - top + 1;
  for (const v of order) for (const c of children[v]) early[c] = Math.max(early[c], early[v] + 1);
  for (const v of order) H = Math.max(H, early[v] + 1);
  late.fill(H - 1);
  for (let k = n - 1; k >= 0; k--) { const v = order[k]; for (const c of children[v]) late[v] = Math.min(late[v], late[c] - 1); }
  const y = new Int32Array(n);
  for (const v of order) {
    const was = old[v];
    let at = was === undefined ? early[v] : Math.min(Math.max(was - top, early[v]), late[v]);
    for (const p of parents[v]) at = Math.max(at, y[p] + 1);
    y[v] = at;
  }
  for (let i = 0; i < n; i++) {
    if (old[i] !== undefined || parents[i].length || !children[i].length) continue;
    let hi = Infinity;
    for (const c of children[i]) hi = Math.min(hi, y[c]);
    y[i] = hi - 1;
  }
  // Eight sweeps over the nodes and at most four over the edges.
  if (work) work.steps += 8 * n + 4 * m;
  return y;
}

// Puts every source (a node with no parents) one layer above its highest
// child. A source's children are not sources, so moving one source changes no
// other source's place, and one pass in any order gives every source its
// place. A node with neither parents nor children stays where it is.
// Returns the number of sources moved.
export function lowerSources(y: Int32Array, parents: number[][], children: number[][], work?: Work): number {
  let moved = 0, steps = y.length;
  for (let i = 0; i < y.length; i++) {
    if (!isSource(i, parents, children)) continue;
    let hi = Infinity;
    steps += children[i].length;
    for (const c of children[i]) hi = Math.min(hi, y[c]);
    if (y[i] !== hi - 1) moved++;
    y[i] = hi - 1;
  }
  if (work) work.steps += steps;
  return moved;
}

export interface Work { steps: number }

// A source here is a node with no parents and at least one child: lowerSources
// puts it directly above its highest child, balanceCounts never moves it, and
// balanceLayers moves it only out of a row over K or, with the spring of its
// edges, down toward that child (see balanceLayers).
function isSource(i: number, parents: number[][], children: number[][]): boolean {
  return !parents[i].length && children[i].length > 0;
}

export function balanceCounts(y: Int32Array, parents: number[][], children: number[][], onMove?: (i: number, from: number, to: number) => void, work?: Work): number {
  const n = y.length;
  if (!n) return 0;
  let top = Infinity, bottom = -Infinity;
  for (const v of y) { top = Math.min(top, v); bottom = Math.max(bottom, v); }
  const L = bottom - top + 1;
  const c = countsFor(L, work);
  for (let i = 0; i < n; i++) if (!isSource(i, parents, children)) c.add(y[i] - top, 1);
  // A pass reads every node and the edges of every node other than a
  // source: perPass steps, the same in each pass, so the loop below counts
  // nothing per node (see Work).
  let perPass = 4 * n;
  if (work) for (let i = 0; i < n; i++) if (!isSource(i, parents, children)) perPass += parents[i].length + children[i].length;
  let passes = 0, steps = 2 * n;
  for (let moved = true; moved;) {
    moved = false;
    passes++;
    // The nodes of the most crowded layers first, as counted at the start of
    // the pass, by a counting sort (O(n + L)); in index order within a count.
    const start = new Int32Array(n + 2);
    for (let i = 0; i < n; i++) start[n - c.at(y[i] - top) + 1]++;
    for (let k = 1; k <= n + 1; k++) start[k] += start[k - 1];
    const order = new Int32Array(n);
    for (let i = 0; i < n; i++) order[start[n - c.at(y[i] - top)]++] = i;
    steps += perPass;
    for (const i of order) {
      if (isSource(i, parents, children)) continue;
      const a = y[i] - top;
      let lo = 0, hi = L - 1;
      for (const q of parents[i]) lo = Math.max(lo, isSource(q, parents, children) ? 1 : y[q] - top + 1);
      for (const k of children[i]) hi = Math.min(hi, y[k] - top - 1);
      const m = c.min(lo, hi);
      if (m + 1 >= c.at(a)) continue;
      const d = parents[i].length - children[i].length;
      let b: number;
      if (d > 0) b = c.first(lo, hi, m);
      else if (d < 0) b = c.last(lo, hi, m);
      else {
        const up = a > lo ? c.last(lo, a - 1, m) : -1;
        const down = a < hi ? c.first(a + 1, hi, m) : -1;
        b = up < 0 ? down : down < 0 || a - up <= down - a ? up : down;
      }
      c.add(a, -1);
      c.add(b, 1);
      y[i] = b + top;
      onMove?.(i, a + top, b + top);
      moved = true;
    }
  }
  if (work) work.steps += steps;
  return passes;
}

export function balanceLayers(y: Int32Array, parents: number[][], children: number[][], K: number, onMove?: (i: number, from: number, to: number) => void, W = 2 * K + 1, work?: Work): number {
  const n = y.length;
  if (!n) return 0;
  let top = 0, bottom = -Infinity;
  for (const v of y) { top = Math.min(top, v); bottom = Math.max(bottom, v); }
  const L = bottom - top + 1;
  const c = countsFor(L, work);
  for (let i = 0; i < n; i++) c.add(y[i] - top, 1);
  const high = highest(y, parents, children, work);
  let rounds = 0, steps = 2 * n;
  // ver[i] counts the reads of i; a wait holds the version it was made at,
  // so a later read of i voids it.
  const ver = new Int32Array(n);
  // queued[i] = r if i is queued for round r; next holds round r + 1.
  const queued = new Int32Array(n);
  let next: number[] = [];
  const queue = (i: number) => { if (queued[i] !== rounds + 1) { queued[i] = rounds + 1; next.push(i); } };
  // Waits on a rise, key l * (n + 2) + v: nodes of layer l to read again
  // when c[l] rises to v. Waits on a fall, key t * 2S + k for node k of a
  // segment tree over the layers: nodes to read again when a layer under k
  // falls to t. Counts change by 1 per move, so a count that passes a value
  // reaches it.
  let S = 1;
  while (S < L) S *= 2;
  const depth = Math.log2(S) + 1;
  const rises = new Map<number, number[]>(), falls = new Map<number, number[]>();
  // fallsAt[t]: the waits on a fall to t not yet woken (voided ones included),
  // so that a move skips the walk up the tree when none waits on the count
  // its layer falls to.
  const fallsAt = new Int32Array(Math.max(n, K) + 2);
  const hold = (m: Map<number, number[]>, key: number, i: number) => {
    const w = m.get(key);
    if (w) w.push(i, ver[i]); else m.set(key, [i, ver[i]]);
  };
  const wake = (m: Map<number, number[]>, key: number) => {
    const w = m.get(key);
    if (!w) return;
    m.delete(key);
    steps += w.length / 2;
    for (let j = 0; j < w.length; j += 2) if (ver[w[j]] === w[j + 1]) queue(w[j]);
  };
  const onRise = (i: number, l: number, v: number) => { steps++; hold(rises, l * (n + 2) + v, i); };
  const onFall = (i: number, lo: number, hi: number, t: number) => {
    if (t < 0) return;
    for (let x = lo + S, z = hi + S + 1; x < z; x >>= 1, z >>= 1) {
      steps++;
      if (x & 1) { fallsAt[t]++; hold(falls, t * 2 * S + x++, i); }
      if (z & 1) { fallsAt[t]++; hold(falls, t * 2 * S + --z, i); }
    }
  };
  // i, in layer a with slack lo..hi, moves once c[a] - c[l] >= 2 for a layer
  // l of its slack other than a, or, with room >= 0, once a layer of the
  // slack falls to room. With g = c[a] - (the least count of those layers),
  // that takes r rises of a and f falls of the least with r + f >= 2 - g.
  // Waiting for d = ceil((2 - g) / 2) of either misses none, as r, f <= d - 1
  // give r + f <= 2d - 2 < 2 - g.
  const gap = (i: number, a: number, lo: number, hi: number, room: number) => {
    const m = Math.min(a > lo ? c.min(lo, a - 1) : Infinity, a < hi ? c.min(a + 1, hi) : Infinity);
    if (m === Infinity) return;
    const ca = c.at(a), d = Math.ceil((2 - (ca - m)) / 2);
    onRise(i, a, ca + d);
    onFall(i, lo, hi, Math.max(room, m - d));
  };
  // Reads node i: moves it if a move is allowed, else leaves waits for the
  // counts that would allow one. Returns whether it moved.
  const read = (i: number): boolean => {
    ver[i]++;
    steps += 4 + 2 * parents[i].length + children[i].length;
    if (parents[i].some((q) => isSource(q, parents, children) && y[q] === y[i] - 1 && high[q] === 1)) return false;
    const a = y[i] - top;
    let lo = 0, hi = L - 1;
    for (const q of parents[i]) lo = Math.max(lo, y[q] - top + 1);
    for (const k of children[i]) hi = Math.min(hi, y[k] - top - 1);
    if (lo > hi) return false;
    const s = W * (parents[i].length - children[i].length);
    const ca = c.at(a);
    let b: number;
    if (s === 0) {
      // Only the counts matter: a move needs c[b] + 1 < c[a], which leaves
      // room in b when a is not full.
      const m = c.min(lo, hi);
      if (m + 1 >= ca) { gap(i, a, lo, hi, -1); return false; }
      const up = a > lo ? c.last(lo, a - 1, m) : -1;
      const down = a < hi ? c.first(a + 1, hi, m) : -1;
      b = up < 0 ? down : down < 0 || a - up <= down - a ? up : down;
    } else {
      // f(b) = 2 c[b] + s b, so the change in F is f(b) - f(a) + 2.
      b = c.bestLayer(lo, hi, s, 2, ca > K ? Infinity : 2 * ca + s * a - 2, K - 1);
      if (b < 0 && ca > K) {
        // Out of a full row with no room in the slack: to the least crowded
        // layer if, with it, it holds fewer nodes than a did.
        const m = c.min(lo, hi);
        if (m + 1 < ca) b = s > 0 ? c.first(lo, hi, m) : c.last(lo, hi, m);
        else gap(i, a, lo, hi, K - 1);
      } else if (b < 0) {
        // |s| >= 2K + 1 outweighs any difference of counts, so with c[a] <= K
        // i moves iff a layer of its slack on the side its edges pull it to
        // has room: it waits for one to fall to K - 1, or for a to pass K.
        onRise(i, a, K + 1);
        if (s > 0) onFall(i, lo, a - 1, K - 1); else onFall(i, a + 1, hi, K - 1);
      }
      if (b < 0) return false;
    }
    c.add(a, -1);
    c.add(b, 1);
    const t = c.at(a);
    steps++;
    if (fallsAt[t]) {
      steps += depth;
      for (let k = a + S; k; k >>= 1) {
        const w = falls.get(t * 2 * S + k);
        if (w) { fallsAt[t] -= w.length / 2; wake(falls, t * 2 * S + k); }
      }
    }
    wake(rises, b * (n + 2) + c.at(b));
    // A parent's slack widens only if i was its one highest child and moved
    // down, a child's only if i was its one lowest parent and moved up. Both
    // are queued on the direction alone: testing "one highest child" scans
    // the parent's children, O(n) a move when n sources share a child, and
    // grew 62.3 times at 8k on sharedChild (d3dag.test.ts); a needless read
    // costs O(deg + K log L) and moves nothing.
    steps += parents[i].length;
    for (const q of parents[i]) {
      if (b > a) queue(q);
      if (!isSource(q, parents, children)) continue;
      const was = high[q];
      if (a === y[q] - top + 1) high[q]--;
      if (b === y[q] - top + 1) high[q]++;
      // q's children are held below it only while it has one highest child.
      if ((was === 1) !== (high[q] === 1)) { steps += children[q].length; for (const k of children[q]) queue(k); }
    }
    if (b < a) { steps += children[i].length; for (const k of children[i]) queue(k); }
    queue(i);
    y[i] = b + top;
    // A source that moved has new highest children: O(C) for its C children.
    // They need no read for it: moved up, they are queued above; it cannot
    // move down while a child is directly below it, so a move down holds
    // children, never frees one.
    if (isSource(i, parents, children)) {
      high[i] = 0;
      steps += children[i].length;
      for (const k of children[i]) if (y[k] === y[i] + 1) high[i]++;
    }
    onMove?.(i, a + top, b + top);
    return true;
  };
  // Round 1 reads every node, those of the most crowded layers first, as
  // counted at the start, by a counting sort (O(n + L)); in index order
  // within a count. Each later round reads the nodes queued in the one
  // before, in the order queued.
  const start = new Int32Array(n + 2);
  for (let i = 0; i < n; i++) start[n - c.at(y[i] - top) + 1]++;
  for (let k = 1; k <= n + 1; k++) start[k] += start[k - 1];
  const first = new Int32Array(n);
  for (let i = 0; i < n; i++) first[start[n - c.at(y[i] - top)]++] = i;
  steps += n;
  for (let order: ArrayLike<number> = first; order.length; ) {
    rounds++;
    for (let j = 0; j < order.length; j++) read(order[j]);
    order = next;
    next = [];
  }
  if (work) work.steps += steps;
  return rounds;
}

// high[q] for each source q: the number of its children in the layer directly
// below it, its highest children. O(n + m).
function highest(y: Int32Array, parents: number[][], children: number[][], work?: Work): Int32Array {
  const high = new Int32Array(y.length);
  let steps = y.length;
  for (let q = 0; q < y.length; q++) if (isSource(q, parents, children)) for (const k of children[q]) { steps++; if (y[k] === y[q] + 1) high[q]++; }
  if (work) work.steps += steps;
  return high;
}

export function spreadSources(y: Int32Array, parents: number[][], children: number[][], K: number, onMove?: (i: number, from: number, to: number) => void, W = 2 * K + 1, work?: Work): number {
  const n = y.length;
  if (!n) return 0;
  let top = Infinity, bottom = -Infinity;
  for (const v of y) { top = Math.min(top, v); bottom = Math.max(bottom, v); }
  const L = bottom - top + 1;
  const c = new Int32Array(L);
  for (let i = 0; i < n; i++) c[y[i] - top]++;
  const pair = (l: number) => (l ? Math.max(c[l - 1], c[l]) : 0x3fffffff);
  const p = countsFor(L, work);
  for (let l = 0; l < L; l++) p.add(l, pair(l));
  const fix = (l: number) => { if (l < 0 || l >= L) return; const d = pair(l) - p.at(l); if (d) p.add(l, d); };
  const over = (v: number) => (v > K ? (v - K) * (v - K) : 0);
  const high = highest(y, parents, children, work);
  const carried: number[] = [], isCarried = new Uint8Array(n);
  const rows: number[] = [], delta: number[] = [];
  let passes = 0, steps = 2 * n + L;
  for (let moved = true; moved;) {
    moved = false;
    passes++;
    // Each node is read once a pass.
    steps += n;
    for (let i = 0; i < n; i++) {
      if (!parents[i].length) continue;
      const a = y[i] - top;
      if (c[a - 1] <= K) continue;
      // The sources that have i as their only highest child move with it.
      for (const q of carried) isCarried[q] = 0;
      if (work) steps += carried.length + children[i].length + parents[i].length;
      carried.length = 0;
      let lo = 1, hi = L - 1, s = 0;
      for (const k of children[i]) { hi = Math.min(hi, y[k] - top - 1); s--; }
      for (const q of parents[i]) {
        if (parents[q].length || y[q] !== y[i] - 1 || high[q] !== 1) { lo = Math.max(lo, y[q] - top + 1); s++; continue; }
        carried.push(q);
        isCarried[q] = 1;
        if (work) steps += children[q].length;
        for (const k of children[q]) if (k !== i) { hi = Math.min(hi, y[k] - top - 1); s--; }
      }
      const w = carried.length;
      if (!w) continue;
      // The exact change in Q and F (balanceLayers) over the rows touched by
      // a move to b; true if it lowers Q, or keeps Q and lowers F.
      const lowers = (b: number) => {
        if (b < 0) return false;
        rows.length = 0; delta.length = 0;
        const touch = (l: number, d: number) => { const k = rows.indexOf(l); if (k >= 0) delta[k] += d; else { rows.push(l); delta.push(d); } };
        touch(a, -1); touch(a - 1, -w); touch(b, 1); touch(b - 1, w);
        let dQ = 0, dF = W * s * (b - a);
        for (let k = 0; k < rows.length; k++) {
          const v = c[rows[k]], u = v + delta[k];
          dQ += over(u) - over(v);
          dF += u * u - v * v;
        }
        return dQ < 0 || (dQ === 0 && dF < 0);
      };
      // Candidates, in two rounds, the second only if the first finds no
      // move: first the nearer and the farther of the nearest layers above
      // and below where b - 1 and b have room for the move (neither holds
      // more than K - w nodes); then the layer of the sources themselves, and
      // the nearer and the farther of the nearest layers where neither b - 1
      // nor b holds c[a - 1] - w nodes or more.
      const nearest = (T: number) => {
        const up = T >= 0 && a - 1 > lo ? p.last(lo, a - 2, T) : -1;
        const down = T >= 0 && a < hi ? p.first(a + 1, hi, T) : -1;
        return up < 0 || (down >= 0 && down - a < a - up) ? [down, up] : [up, down];
      };
      let b = -1;
      for (let round = 0; b < 0 && round < 2; round++) {
        const ts = round ? [a - 1 >= lo ? a - 1 : -1, ...nearest(c[a - 1] - w - 1)] : nearest(K - w);
        // Each candidate tried (t >= 0) is 4 steps, counted here so that no
        // closure writes steps, which would keep it in memory, not a register.
        for (const t of ts) {
          if (work && t >= 0) steps += 4;
          if (lowers(t)) { b = t; break; }
        }
      }
      if (b < 0) continue;
      for (let k = 0; k < rows.length; k++) c[rows[k]] += delta[k];
      y[i] = b + top;
      if (work) steps += carried.length + parents[i].length;
      for (const q of carried) y[q] = b + top - 1;
      for (const q of parents[i]) {
        if (parents[q].length || isCarried[q]) continue;
        if (a + top === y[q] + 1) high[q]--;
        if (b + top === y[q] + 1) high[q]++;
      }
      for (const l of [a - 1, a, a + 1, b - 1, b, b + 1]) fix(l);
      onMove?.(i, a + top, b + top);
      moved = true;
    }
  }
  if (work) work.steps += steps;
  return passes;
}

// Node counts per layer in a segment tree of minimums. It adds to `seen` the
// tree nodes add, first and last visit, a field increment per call; only
// CountedCounts, which countsFor gives when the caller passed a Work, reads it.
class Counts {
  protected size = 1;
  protected seen = 0;
  private t: Int32Array;
  constructor(L: number) {
    while (this.size < L) this.size *= 2;
    this.t = new Int32Array(2 * this.size).fill(0x7fffffff);
    for (let l = 0; l < L; l++) this.t[this.size + l] = 0;
    for (let k = this.size - 1; k > 0; k--) this.t[k] = Math.min(this.t[2 * k], this.t[2 * k + 1]);
  }
  at(l: number): number { return this.t[this.size + l]; }
  add(l: number, d: number): void {
    let k = this.size + l, seen = 1;
    this.t[k] += d;
    // An ancestor whose least count is unchanged leaves those above it as
    // they were, so the walk up stops there.
    for (k >>= 1; k; k >>= 1) {
      seen++;
      const v = Math.min(this.t[2 * k], this.t[2 * k + 1]);
      if (v === this.t[k]) break;
      this.t[k] = v;
    }
    this.seen += seen;
  }
  // The least count in layers lo..hi.
  min(lo: number, hi: number): number {
    let r = 0x7fffffff;
    for (let a = lo + this.size, b = hi + this.size + 1; a < b; a >>= 1, b >>= 1) {
      if (a & 1) r = Math.min(r, this.t[a++]);
      if (b & 1) r = Math.min(r, this.t[--b]);
    }
    return r;
  }
  // The layer b in lo..hi with at most cap nodes and the least f(b) = w c[b]
  // + s b below `below`, the topmost of equals for s > 0 and the bottommost
  // for s < 0, or -1 if no such f(b) is below it. For s > 0 that layer has fewer nodes than every layer
  // above it in lo..hi (a layer above with as few would have a smaller f), so
  // it is one of the layers where the count, read from lo down, reaches a new
  // least value; for s < 0 likewise read from hi up. Those layers are visited
  // in order, each found by `first` (or `last`) with the largest count that
  // could still bring f below the best so far, T = min(cap, ceil((B - s b) /
  // w) - 1) at the next layer b. Each layer visited has at most T nodes, and
  // the next T is below that layer's count whether or not it improved B, so
  // the counts visited fall strictly: at most cap + 1 visits, each O(log L).
  // Complexity tradeoff: scanning every layer of the slack is O(L) per node
  // and O(n L) per pass, which the whole-spine test in d3dag.test.ts showed
  // growing 87 times at 8n. A segment tree of f for each distinct s would
  // answer in O(log L) but cost O(S log L) per move for S distinct values
  // of s. This walk is O((cap + 1) log L); its worst case needs a node whose
  // slack holds a staircase of layers of cap, cap - 1, ..., 0 nodes.
  bestLayer(lo: number, hi: number, s: number, w: number, below: number, cap: number): number {
    let B = below, best = -1;
    for (let cur = s > 0 ? lo : hi; s > 0 ? cur <= hi : cur >= lo;) {
      const T = Math.min(cap, Math.ceil((B - s * cur) / w) - 1);
      if (T < 0) break;
      const b = s > 0 ? this.first(cur, Math.min(hi, Math.ceil(B / s) - 1), T) : this.last(Math.max(lo, Math.floor(B / s) + 1), cur, T);
      if (b < 0) break;
      const f = w * this.at(b) + s * b;
      if (f < B) { B = f; best = b; }
      cur = s > 0 ? b + 1 : b - 1;
    }
    return best;
  }
  first(lo: number, hi: number, m: number): number {
    if (lo > hi) return -1;
    const t = this.t, S = this.size;
    let k = lo + S, h = 0, seen = 1;
    if (t[k] > m) {
      for (;;) {
        if (k === 1 || ((k + 1) << h) - S > hi) { this.seen += seen; return -1; }
        if (!(k & 1) && t[k + 1] <= m) { k++; break; }
        k >>= 1; h++; seen++;
      }
      for (; k < S; seen++) k = t[2 * k] <= m ? 2 * k : 2 * k + 1;
    }
    this.seen += seen;
    return k - S <= hi ? k - S : -1;
  }
  last(lo: number, hi: number, m: number): number {
    if (lo > hi) return -1;
    const t = this.t, S = this.size;
    let k = hi + S, h = 0, seen = 1;
    if (t[k] > m) {
      for (;;) {
        if (k === 1 || (k << h) - S - 1 < lo) { this.seen += seen; return -1; }
        if (k & 1 && t[k - 1] <= m) { k--; break; }
        k >>= 1; h++; seen++;
      }
      for (; k < S; seen++) k = t[2 * k + 1] <= m ? 2 * k + 1 : 2 * k;
    }
    this.seen += seen;
    return k - S >= lo ? k - S : -1;
  }
}

class CountedCounts extends Counts {
  private readonly work: Work;
  constructor(L: number, work: Work) {
    super(L);
    this.work = work;
    work.steps += 2 * this.size;
  }
  add(l: number, d: number): void {
    super.add(l, d);
    this.count();
  }
  min(lo: number, hi: number): number {
    for (let a = lo + this.size, b = hi + this.size + 1; a < b; a = (a + (a & 1)) >> 1, b = (b - (b & 1)) >> 1) this.work.steps++;
    return super.min(lo, hi);
  }
  first(lo: number, hi: number, m: number): number {
    const b = super.first(lo, hi, m);
    this.count();
    return b;
  }
  last(lo: number, hi: number, m: number): number {
    const b = super.last(lo, hi, m);
    this.count();
    return b;
  }
  private count(): void {
    this.work.steps += this.seen;
    this.seen = 0;
  }
}

export const countsFor = (L: number, work?: Work): Counts => (work ? new CountedCounts(L, work) : new Counts(L));

export function makeRoom(y: Int32Array, K: number, work?: Work): number {
  const n = y.length;
  if (!n) return 0;
  let top = Infinity, bottom = -Infinity;
  for (const v of y) { top = Math.min(top, v); bottom = Math.max(bottom, v); }
  const count = new Int32Array(bottom - top + 1);
  for (const v of y) count[v - top]++;
  // shift[l]: the empty layers inserted above layer l and every layer above it.
  const shift = new Int32Array(count.length);
  let added = 0;
  for (let l = 0; l < count.length; l++) {
    if (count[l] > K) added += Math.ceil((count[l] - K) / K);
    shift[l] = added;
  }
  if (added) for (let i = 0; i < n; i++) y[i] += shift[y[i] - top];
  if (work) work.steps += 3 * n + 2 * count.length;
  return added;
}

// Drops empty layers and puts the top layer at 0, keeping the order of the
// layers; returns the number of layers. An edge that went down still goes down.
export function compactLayers(y: Int32Array, work?: Work): number {
  if (!y.length) return 0;
  let top = Infinity, bottom = -Infinity;
  for (const v of y) { top = Math.min(top, v); bottom = Math.max(bottom, v); }
  const to = new Int32Array(bottom - top + 1);
  for (const v of y) to[v - top] = 1;
  let k = 0;
  for (let l = 0; l < to.length; l++) to[l] = to[l] ? k++ : -1;
  for (let i = 0; i < y.length; i++) y[i] = to[y[i] - top];
  if (work) work.steps += 3 * y.length + 2 * to.length;
  return k;
}

export function splitRows(y: Int32Array, x: ArrayLike<number>, half?: Int8Array, parents?: number[][], children?: number[][], minLimit = 0): Int32Array | null {
  const n = y.length;
  let L = 0;
  for (const v of y) L = Math.max(L, v + 1);
  const c = new Int32Array(L);
  for (const v of y) c[v]++;
  const sorted = Int32Array.from(c).sort();
  const median = L % 2 ? sorted[(L - 1) / 2] : (sorted[L / 2 - 1] + sorted[L / 2]) / 2;
  // Never split rows that are already at or under min(minLimit, 6) cards wide,
  // so small/medium DAGs with a low median row count (1-3) keep sibling cards
  // on one horizontal row instead of stacking 4-6 cards vertically.
  const limit = Math.max(1.5 * median, Math.min(minLimit, 6));
  const rows = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    if (c[y[i]] > limit) {
      let r = rows.get(y[i]);
      if (!r) rows.set(y[i], (r = []));
      r.push(i);
    }
  }
  // 1 for a node going to the lower half, 0 for the upper, -1 not decided.
  const lower = new Int8Array(n).fill(-1);
  // A source in a split row is directly above its highest child only from the
  // lower half, and a child in a split row only from the upper half, so every
  // source of a split row goes to the lower half, and for every source whose
  // children in the layer just below are in a split row, the leftmost of them
  // goes to the upper half. Children are never sources, so no node is asked
  // for both halves.
  if (children) {
    for (let i = 0; i < n; i++) {
      if (!isSource(i, parents!, children)) continue;
      if (c[y[i]] > limit) lower[i] = 1;
      let pick = -1;
      for (const k of children[i]) {
        if (y[k] !== y[i] + 1 || !(c[y[k]] > limit)) continue;
        if (pick < 0 || x[k] < x[pick] || (x[k] === x[pick] && k < pick)) pick = k;
      }
      if (pick >= 0) lower[pick] = 0;
    }
  }
  for (const r of rows.values()) {
    r.sort((p, q) => x[p] - x[q] || p - q);
    // The other nodes, F of them in x order, fill the upper half to half the
    // row, ceil(|r| / 2), spread evenly from left to right: free node j goes up
    // when floor((j + 1) u / F + 1/2) > floor(j u / F + 1/2), for u of them going up. With
    // no forced node that is every other node, starting with the first. Given
    // half, a node keeps its earlier half and one with none takes the other
    // half from the node to its left.
    let up = Math.ceil(r.length / 2), F = 0;
    for (const i of r) if (lower[i] === 0) up--; else if (lower[i] < 0) F++;
    const u = Math.max(0, Math.min(F, up));
    let j = 0, last = 1;
    for (const i of r) {
      if (lower[i] >= 0) continue;
      if (half) last = half[i] >= 0 ? half[i] : 1 - last;
      else last = Math.floor((2 * (j + 1) * u + F) / (2 * F)) > Math.floor((2 * j * u + F) / (2 * F)) ? 0 : 1;
      lower[i] = last;
      j++;
    }
  }
  // A row is split only if both halves get a node. A row whose nodes all go
  // to one half (a row of sources all go to the lower) stays one row: split,
  // it would leave an empty row, and over row 0 no edge passes through it,
  // a layer d3-dag rejects.
  const both = new Uint8Array(L);
  for (const [l, r] of rows) if (r.some((i) => lower[i] === 0) && r.some((i) => lower[i] === 1)) both[l] = 1;
  const shift = new Int32Array(L);
  let s = 0;
  for (let l = 0; l < L; l++) { shift[l] = s; s += both[l]; }
  if (!s) return null;
  const out = new Int32Array(n);
  for (let i = 0; i < n; i++) out[i] = y[i] + shift[y[i]] + (both[y[i]] ? lower[i] : 0);
  return out;
}

// Crossing reduction for the rows after splitRows, starting from the order of
// the run before the split: each node at its x there, each piece of a long edge
// at the point of the straight line between its ends' x in its row, so the
// rows that were not split start as they were and a split row's halves keep
// their order. Two-layer sweeps then improve on it (SPLIT_PASSES).
const SPLIT_PASSES = 4;
function decrossFrom(index: Map<any, number>, x: Float64Array, y: Int32Array): any {
  const at = (s: any): number => {
    if (s.data.role === "node") return x[index.get(s.data.node)!];
    const a = index.get(s.data.link.source)!, b = index.get(s.data.link.target)!;
    return x[a] + ((s.data.layer - y[a]) / (y[b] - y[a])) * (x[b] - x[a]);
  };
  const start = (rows: any[][]) => {
    for (const row of rows) {
      const k = new Map(row.map((s) => [s, at(s)]));
      row.sort((p, q) => k.get(p)! - k.get(q)!);
    }
  };
  return decrossSweeps([start], SPLIT_PASSES);
}

export function seedPlaces(prevX: Float64Array, parents: number[][], children: number[][]): Float64Array {
  const n = prevX.length;
  const x = Float64Array.from(prevX);
  // Breadth-first from every node with an earlier x, with a visited set.
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  let len = 0;
  for (let i = 0; i < n; i++) if (!Number.isNaN(x[i])) { seen[i] = 1; queue[len++] = i; }
  let right = -Infinity;
  for (let i = 0; i < n; i++) if (!Number.isNaN(x[i])) right = Math.max(right, x[i]);
  if (right === -Infinity) right = 0;
  for (let k = 0; k < len; k++) {
    const v = queue[k];
    if (Number.isNaN(x[v])) {
      const xs: number[] = [];
      for (const u of parents[v]) if (!Number.isNaN(x[u])) xs.push(x[u]);
      for (const u of children[v]) if (!Number.isNaN(x[u])) xs.push(x[u]);
      xs.sort((p, q) => p - q);
      x[v] = xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2;
    }
    for (const u of parents[v]) if (!seen[u]) { seen[u] = 1; queue[len++] = u; }
    for (const u of children[v]) if (!seen[u]) { seen[u] = 1; queue[len++] = u; }
  }
  for (let i = 0; i < n; i++) if (Number.isNaN(x[i])) x[i] = right + 1 + i;
  return x;
}

export function decrossSeeded(index: Map<any, number>, x: Float64Array, y: Int32Array, along?: (s: number, t: number, l: number) => number, work?: Work): any {
  const at = (s: any): number => {
    if (s.data.role === "node") return x[index.get(s.data.node)!];
    const a = index.get(s.data.link.source)!, b = index.get(s.data.link.target)!;
    const e = along ? along(a, b, s.data.layer) : NaN;
    return Number.isNaN(e) ? x[a] + ((s.data.layer - y[a]) / (y[b] - y[a])) * (x[b] - x[a]) : e;
  };
  return (layers: any[][]) => {
    let N = 0;
    for (const row of layers) {
      const k = new Map(row.map((s) => [s, at(s)]));
      row.sort(work ? (p, q) => (work.steps++, k.get(p)! - k.get(q)!) : (p, q) => k.get(p)! - k.get(q)!);
      N += row.length;
    }
    if (work) work.steps += 3 * N;
    const { step, removed, keep, undo } = sweeper(layers, undefined, work);
    // The crossings removed at the best order seen; the seeded order is 0.
    let most = 0;
    for (;;) {
      for (let k = 0; k + 1 < layers.length; k++) step(k + 1, true);
      for (let k = layers.length - 1; k > 0; k--) step(k - 1, false);
      const now = removed();
      if (now <= most) { undo(); break; }
      most = now;
      keep();
    }
  };
}

export function decrossSweeps(inits: ((layers: any[][]) => void)[], passes: number): (layers: any[][]) => void {
  const agg = twolayerAgg();
  return (layers) => {
    let best = crossings(layers), kept = layers.map((l) => l.slice());
    for (const init of inits) {
      init(layers);
      const { step, count } = sweeper(layers, agg);
      let changed = true;
      for (let p = 0; p < passes && changed; p++) {
        changed = false;
        for (let k = 0; k + 1 < layers.length; k++) if (step(k + 1, true)) changed = true;
        let now = count();
        if (now < best) { best = now; kept = layers.map((l) => l.slice()); }
        for (let k = layers.length - 1; k > 0; k--) if (step(k - 1, false)) changed = true;
        now = count();
        if (now < best) { best = now; kept = layers.map((l) => l.slice()); }
      }
    }
    layers.splice(0, layers.length, ...kept);
  };
}

type Lists = { at: Int32Array; id: Int32Array; count: Float64Array };
type Gains = { most: Float64Array; size: number; stale: Int32Array; n: number; marked: Uint8Array; seen: Int32Array; epoch: number };
function sweeper(layers: any[][], base?: (top: any[], bottom: any[], down: boolean) => void, work?: Work): { step: (k: number, down: boolean) => boolean; count: (work?: Work) => number; removed: () => number; keep: () => void; undo: () => void } {
  const id = new Map<any, number>(), piece: any[] = [], order: Int32Array[] = [];
  let widest = 0;
  for (const l of layers) {
    const o = new Int32Array(l.length);
    l.forEach((s, i) => { o[i] = piece.length; id.set(s, piece.length); piece.push(s); });
    order.push(o);
    widest = Math.max(widest, l.length);
  }
  const n = piece.length, L = order.length;
  // Each piece's neighbors in the layer above (ups) and below (downs), as ids
  // with edge counts: piece v's are at at[v] ..< at[v + 1], in order of their
  // positions (sortList).
  const lists = (read: (s: any) => Iterable<[any, number]>): Lists => {
    const at = new Int32Array(n + 1), ids: number[] = [], counts: number[] = [];
    for (let v = 0; v < n; v++) {
      for (const [e, c] of read(piece[v])) { ids.push(id.get(e)!); counts.push(c); }
      at[v + 1] = ids.length;
    }
    return { at, id: Int32Array.from(ids), count: Float64Array.from(counts) };
  };
  const ups = lists((s) => s.parentCounts()), downs = lists((s) => s.childCounts());
  if (work) work.steps += 2 * n + ups.id.length + downs.id.length;
  const pos = new Int32Array(n);
  for (const o of order) o.forEach((v, i) => { pos[v] = i; });
  // Most pieces are pieces of long edges, with one neighbor and nothing to sort.
  const sortList = (nb: Lists, v: number) => {
    const a = nb.at[v], d = nb.at[v + 1] - a;
    if (d < 2) return;
    const by = Array.from({ length: d }, (_, q) => a + q).sort(work ? (p, q) => (work.steps++, pos[nb.id[p]] - pos[nb.id[q]]) : (p, q) => pos[nb.id[p]] - pos[nb.id[q]]);
    const ids = by.map((e) => nb.id[e]), counts = by.map((e) => nb.count[e]);
    for (let q = 0; q < d; q++) { nb.id[a + q] = ids[q]; nb.count[a + q] = counts[q]; }
    if (work) work.steps += 2 * d;
  };
  for (let v = 0; v < n; v++) { sortList(ups, v); sortList(downs, v); }
  // The gain of swapping u, v (u left of v) against the layer of their
  // neighbors in nb.
  const gain = (nb: Lists, u: number, v: number): number => {
    const a0 = nb.at[u], a1 = nb.at[u + 1], b0 = nb.at[v], b1 = nb.at[v + 1];
    let total = 0, below = 0, j = b0, all = 0, read = 0;
    for (let q = b0; q < b1; q++) all += nb.count[q];
    for (let p = a0; p < a1; p++) {
      const at = pos[nb.id[p]];
      while (j < b1 && pos[nb.id[j]] < at) below += nb.count[j++];
      let same = 0, q = j;
      for (; q < b1 && pos[nb.id[q]] === at; q++) same += nb.count[q];
      read += q - j;
      total += nb.count[p] * (below - (all - below - same));
    }
    if (work) work.steps += 1 + a1 - a0 + 2 * (b1 - b0) + read;
    return total;
  };
  const trees: (Gains | null)[] = new Array(2 * L).fill(null);
  const lefts = new Int32Array(32), rights = new Int32Array(32);
  const lower = new Int32Array(Math.max(1, widest)), upper = new Int32Array(Math.max(1, widest));
  // The nodes above leaves stale[0 ..< m] get the larger gain of their two
  // children, level by level from the leaves, each node once.
  const lift = (t: Gains) => {
    const { most, seen } = t, e = ++t.epoch;
    let from = lower, to = upper, len = t.n, steps = 0;
    for (let q = 0; q < len; q++) from[q] = t.size + t.stale[q];
    while (len) {
      let m = 0;
      for (let q = 0; q < len; q++) {
        const p = from[q] >> 1;
        if (p && seen[p] !== e) { seen[p] = e; most[p] = Math.max(most[2 * p], most[2 * p + 1]); to[m++] = p; }
      }
      steps += len;
      [from, to] = [to, from];
      len = m;
    }
    if (work) work.steps += steps;
  };
  // Layer k's tree against the layer above (down) or below, built or brought
  // up to date.
  const gainsOf = (k: number, down: boolean): Gains => {
    const j = 2 * k + (down ? 0 : 1), nb = down ? ups : downs, o = order[k], w = o.length;
    const t = trees[j];
    if (t) {
      for (let q = 0; q < t.n; q++) {
        const i = t.stale[q];
        t.marked[i] = 0;
        t.most[t.size + i] = gain(nb, o[i], o[i + 1]);
      }
      lift(t);
      t.n = 0;
      return t;
    }
    let size = 1;
    while (size < w - 1) size <<= 1;
    const most = new Float64Array(2 * size).fill(-Infinity);
    for (let i = 0; i + 1 < w; i++) most[size + i] = gain(nb, o[i], o[i + 1]);
    for (let v = size - 1; v > 0; v--) most[v] = Math.max(most[2 * v], most[2 * v + 1]);
    if (work) work.steps += 2 * size;
    const pairs = Math.max(0, w - 1);
    return (trees[j] = { most, size, stale: new Int32Array(pairs), n: 0, marked: new Uint8Array(pairs), seen: new Int32Array(size), epoch: 0 });
  };
  const mark = (t: Gains | null, i: number) => {
    if (t && i >= 0 && i < t.marked.length && !t.marked[i]) { t.marked[i] = 1; t.stale[t.n++] = i; }
  };
  // Marks in t the pairs on both sides of each of u's neighbors in nb.
  const near = (t: Gains | null, nb: Lists, u: number): number => {
    if (!t) return 0;
    for (let e = nb.at[u]; e < nb.at[u + 1]; e++) { const i = pos[nb.id[e]]; mark(t, i - 1); mark(t, i); }
    return nb.at[u + 1] - nb.at[u];
  };
  // u at b and v at b + 1 are next to each other in the list (back) of each
  // neighbor p of u (from) whose list also holds v: they change places there.
  const relink = (from: Lists, back: Lists, u: number, v: number, b: number): number => {
    let steps = 0;
    for (let e = from.at[u]; e < from.at[u + 1]; e++) {
      const p = from.id[e], end = back.at[p + 1];
      let lo = back.at[p], hi = end - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (pos[back.id[mid]] < b) lo = mid + 1;
        else hi = mid;
        steps++;
      }
      steps++;
      if (lo + 1 < end && back.id[lo + 1] === v) {
        back.id[lo] = v; back.id[lo + 1] = u;
        const c = back.count[lo]; back.count[lo] = back.count[lo + 1]; back.count[lo + 1] = c;
      }
    }
    return steps;
  };
  // The swaps since keep(), as layer and position, and the crossings removed.
  const log: number[] = [];
  let gone = 0, kept = 0, logging = !base;
  // Swaps the pieces at b and b + 1 of layer k, in the layer, the order and
  // the sorted lists, and marks the leaves the swap can change.
  const swap = (k: number, b: number) => {
    const o = order[k], u = o[b], v = o[b + 1], row = layers[k];
    if (logging) { gone += gain(ups, u, v) + gain(downs, u, v); log.push(k, b); }
    let steps = 8 + relink(ups, downs, u, v, b) + relink(downs, ups, u, v, b);
    o[b] = v; o[b + 1] = u; pos[v] = b; pos[u] = b + 1;
    const s = row[b]; row[b] = row[b + 1]; row[b + 1] = s;
    for (let i = b - 1; i <= b + 1; i++) { mark(trees[2 * k], i); mark(trees[2 * k + 1], i); }
    if (k > 0) steps += near(trees[2 * k - 1], ups, u) + near(trees[2 * k - 1], ups, v);
    if (k + 1 < L) steps += near(trees[2 * k + 2], downs, u) + near(trees[2 * k + 2], downs, v);
    if (work) work.steps += steps;
  };
  const step = (k: number, down: boolean): boolean => {
    const layer = layers[k], o = order[k], w = o.length;
    let changed = false, steps = 0;
    // A base step and the swaps after it could, in principle, give back the
    // order before the step; changed compares with it, as d3-dag does.
    const before = base ? o.slice() : null;
    if (base) {
      if (down) base(layers[k - 1], layer, true);
      else base(layer, layers[k + 1], false);
      for (let i = 0; i < w; i++) {
        const v = id.get(layer[i])!;
        if (v !== o[i]) { changed = true; o[i] = v; }
        pos[v] = i;
      }
      steps += 2 * w;
      if (changed) {
        // Every position in layer k may have changed: the lists into it are
        // sorted again and the trees that read it built again.
        if (k > 0) { for (const p of order[k - 1]) sortList(downs, p); steps += order[k - 1].length; trees[2 * k - 1] = null; }
        if (k + 1 < L) { for (const p of order[k + 1]) sortList(ups, p); steps += order[k + 1].length; trees[2 * k + 2] = null; }
        trees[2 * k] = trees[2 * k + 1] = null;
      }
    }
    const { most, size } = gainsOf(k, down), nb = down ? ups : downs;
    // The ranges still to scan, each of two or more pieces, disjoint, so at
    // most w / 2 at once: range q is los[q] ..< his[q].
    const los = new Int32Array(w >> 1), his = new Int32Array(w >> 1);
    let ranges = 0;
    if (w >= 2) { los[0] = 0; his[0] = w; ranges = 1; }
    while (ranges) {
      // The pairs lo ..< hi - 1 of the range lo ..< hi, left to right: the
      // leaf of the first, the nodes over the pairs between (lefts[0 ..< nl]
      // then rights[nr - 1 ... 0]), the leaf of the last.
      const lo = los[--ranges], hi = his[ranges];
      let top = 0, at = 0, nl = 0, nr = 0;
      if (most[size + lo] > top) { top = most[size + lo]; at = size + lo; }
      for (let a = size + lo + 1, b = size + hi - 2; a < b; a >>= 1, b >>= 1) {
        if (a & 1) lefts[nl++] = a++;
        if (b & 1) rights[nr++] = --b;
        steps++;
      }
      for (let q = 0; q < nl; q++) if (most[lefts[q]] > top) { top = most[lefts[q]]; at = lefts[q]; }
      for (let q = nr - 1; q >= 0; q--) if (most[rights[q]] > top) { top = most[rights[q]]; at = rights[q]; }
      if (hi - 2 > lo && most[size + hi - 2] > top) { top = most[size + hi - 2]; at = size + hi - 2; }
      steps += 3 + nl + nr;
      if (!at) continue;
      for (; at < size; steps++) at = most[2 * at] === top ? 2 * at : 2 * at + 1;
      const best = at - size;
      swap(k, best);
      changed = true;
      // The new pairs at best - 1 and best + 1, where they lie in the range.
      if (best - 1 >= lo) most[size + best - 1] = gain(nb, o[best - 1], o[best]);
      if (best + 1 <= hi - 2) most[size + best + 1] = gain(nb, o[best + 1], o[best + 2]);
      if (best + 1 - lo >= 2) { los[ranges] = lo; his[ranges++] = best + 1; }
      if (hi - best - 1 >= 2) { los[ranges] = best + 1; his[ranges++] = hi; }
    }
    if (before) {
      changed = false;
      for (let i = 0; i < w; i++) if (o[i] !== before[i]) changed = true;
      steps += 2 * w;
    }
    if (work) work.steps += steps;
    return changed;
  };
  const removed = () => gone;
  const keep = () => { log.length = 0; kept = gone; };
  const undo = () => {
    logging = false;
    for (let q = log.length - 2; q >= 0; q -= 2) swap(log[q], log[q + 1]);
    logging = !base;
    log.length = 0;
    gone = kept;
  };
  // The crossings between each two adjacent layers: the edges from the upper
  // layer in order of their upper end, each list of one piece in order of the
  // lower end, and the crossings the inversions of the lower ends, counted
  // with a Fenwick tree (Barth, Juenger and Mutzel 2004). Steps as crossings
  // counts them.
  const tree = new Float64Array(widest + 1);
  const count = (work?: Work): number => {
    let total = 0, steps = 0;
    for (let k = 0; k + 1 < L; k++) {
      const top = order[k], w = order[k + 1].length;
      tree.fill(0, 0, w + 1);
      let seen = 0;
      steps += 2 * w;
      for (let t = 0; t < top.length; t++) {
        const a = downs.at[top[t]], b = downs.at[top[t] + 1];
        // Edges of earlier upper pieces ending right of c cross this one;
        // edges of the same piece do not, so they are added after all are
        // counted.
        for (let e = a; e < b; e++) {
          const c = pos[downs.id[e]];
          let atMost = 0;
          for (let i = c + 1; i > 0; i -= i & -i) atMost += tree[i];
          total += downs.count[e] * (seen - atMost);
        }
        for (let e = a; e < b; e++) {
          const c = pos[downs.id[e]], m = downs.count[e];
          for (let i = c + 1; i <= w; i += i & -i) tree[i] += m;
          seen += m;
        }
        if (work) {
          steps += 1 + b - a;
          for (let e = a; e < b; e++) {
            const c = pos[downs.id[e]];
            for (let i = c + 1; i > 0; i -= i & -i) steps++;
            for (let i = c + 1; i <= w; i += i & -i) steps++;
          }
        }
      }
    }
    if (work) work.steps += steps;
    return total;
  };
  return { step, count, removed, keep, undo };
}

// Crossings between each two adjacent layers, each edge counted with its
// multiplicity, as d3-dag counts them. work, if given, counts the steps (see
// Work): each piece and edge read, each comparison of a sort and each node of
// the Fenwick tree visited.
// Complexity tradeoff: O(N + E log w) for N pieces and E edges, the
// neighbor lists read once into flat arrays (sweeper); the passes of
// decrossSeeded and decrossSweeps count on their sweeper's arrays instead.
export function crossings(layers: any[][], work?: Work): number {
  return sweeper(layers).count(work);
}
