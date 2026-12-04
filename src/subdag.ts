// Compound sub-DAG layout and architectural layer band separation.
// Guarantees zero sub-node overlaps, zero viewport clipping, edge-lane routing
// around intermediate layers, and strictly disjoint phase bands.

import type { BandRect, Graph, Layout, Point, SubGraph, SubLayout } from "./layout.ts";

const SUB_PAD_X = 12;
const SUB_PAD_Y = 12;
const SUB_GAP_X = 12;
const SUB_GAP_Y = 22;
const SUB_LANE_W = 8;
const SUB_LANE_GAP = 10;
const SUB_BOX_PAD_X = 12;
const SUB_BOX_PAD_TOP = 8;
const SUB_BOX_PAD_BOT = 12;
const SUB_MAX_ROW_NODES = 4;

const BAND_HEADER_H = 72;
const BAND_PAD_TOP = 18;
const BAND_PAD_BOT = 24;
const BAND_GAP = 32;
const BAND_EXTRA_PAD_X = 22;
const BAND_TOP_MARGIN = 18;

function topoOrderLocal(
  parents: number[][],
  children: number[][],
): { order: Int32Array; len: number } {
  const n = parents.length;
  const order = new Int32Array(n);
  const waiting = Int32Array.from(parents, (p) => p.length);
  let len = 0;
  for (let i = 0; i < n; i++) if (waiting[i] === 0) order[len++] = i;
  for (let k = 0; k < len; k++) {
    for (const c of children[order[k]]) {
      if (--waiting[c] === 0) order[len++] = c;
    }
  }
  return { order, len };
}

function compareNaturalGroup(a: string, b: string): number {
  const ma = /^([A-Za-z]+)(\d+)$/.exec(a);
  const mb = /^([A-Za-z]+)(\d+)$/.exec(b);
  if (ma && mb && ma[1] === mb[1]) return Number(ma[2]) - Number(mb[2]);
  return a < b ? -1 : a > b ? 1 : 0;
}

// Resolves canonical vertical ordering of group/phase bands. Respects explicit
// `groupOrder` (e.g. from `## Phases` in plan_dag.md) first, then sorts any
// remaining auto-detected prefixes in natural alphanumeric order.
export function orderedGroups(nodes: Graph["nodes"], explicitOrder?: readonly string[]): string[] {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const n of nodes) {
    if (n.group && !seen.has(n.group)) {
      seen.add(n.group);
      list.push(n.group);
    }
  }
  if (explicitOrder && explicitOrder.length > 0) {
    const rank = new Map(explicitOrder.map((id, i) => [id, i]));
    list.sort((a, b) => {
      const ra = rank.get(a);
      const rb = rank.get(b);
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      return compareNaturalGroup(a, b);
    });
    return list;
  }
  list.sort(compareNaturalGroup);
  return list;
}

// Ensures every group occupies a strictly disjoint, monotonically ordered range
// of layers whenever all inter-group edges agree with group order.
export function enforceGroupBands(
  balanced: Int32Array,
  groupRanks: Int32Array,
  parents: number[][],
  children: number[][],
): Int32Array {
  const n = balanced.length;
  for (let u = 0; u < n; u++) {
    const ru = groupRanks[u];
    if (ru < 0) continue;
    for (const v of children[u]) {
      const rv = groupRanks[v];
      if (rv >= 0 && ru > rv) return balanced;
    }
  }
  const y = new Int32Array(balanced);
  const { order, len } = topoOrderLocal(parents, children);
  const topoPos = new Int32Array(n);
  for (let k = 0; k < len; k++) topoPos[order[k]] = k;

  let maxRank = -1;
  for (let i = 0; i < n; i++) if (groupRanks[i] > maxRank) maxRank = groupRanks[i];
  const byRank: number[][] = Array.from({ length: maxRank + 1 }, () => []);
  for (let i = 0; i < n; i++) if (groupRanks[i] >= 0) byRank[groupRanks[i]].push(i);

  let minStart = 0;
  for (let r = 0; r <= maxRank; r++) {
    const members = byRank[r];
    if (members.length === 0) continue;
    members.sort((a, b) => topoPos[a] - topoPos[b]);
    let curMin = Infinity;
    for (const v of members) curMin = Math.min(curMin, y[v]);
    const shift = Math.max(0, minStart - curMin);
    if (shift > 0) for (const v of members) y[v] += shift;
    let groupMax = minStart;
    for (const v of members) {
      let lb = minStart;
      for (const p of parents[v]) lb = Math.max(lb, y[p] + 1);
      if (y[v] < lb) y[v] = lb;
      if (y[v] > groupMax) groupMax = y[v];
    }
    minStart = groupMax + 1;
  }
  for (let k = 0; k < len; k++) {
    const v = order[k];
    for (const p of parents[v]) if (y[v] <= y[p]) y[v] = y[p] + 1;
  }
  const used = [...new Set(y)].sort((a, b) => a - b);
  const remap = new Map(used.map((val, idx) => [val, idx]));
  for (let i = 0; i < n; i++) y[i] = remap.get(y[i])!;
  return y;
}

// Inserts vertical header clearance and inter-band gaps between phase groups,
// shifting boxes and edge points piecewise-linearly so edges remain attached
// and zero boxes cross any band boundary.
export function applyGroupBands(
  layout: Omit<Layout, "key">,
  nodes: Graph["nodes"],
  explicitOrder?: readonly string[],
): Omit<Layout, "key"> {
  const groupOrder = orderedGroups(nodes, explicitOrder);
  if (groupOrder.length === 0) return layout;

  const groupNodes = new Map<string, string[]>();
  const groupOf = new Map<string, string>();
  for (const n of nodes) {
    if (!n.group || !layout.boxes[n.id]) continue;
    groupOf.set(n.id, n.group);
    let list = groupNodes.get(n.group);
    if (!list) groupNodes.set(n.group, (list = []));
    list.push(n.id);
  }
  const activeGroups = groupOrder.filter((g) => (groupNodes.get(g)?.length ?? 0) > 0);
  if (activeGroups.length === 0) return layout;

  const rawMin: number[] = [];
  const rawMax: number[] = [];
  for (const g of activeGroups) {
    let mn = Infinity, mx = -Infinity;
    for (const id of groupNodes.get(g)!) {
      const b = layout.boxes[id];
      mn = Math.min(mn, b.y - b.h / 2);
      mx = Math.max(mx, b.y + b.h / 2);
    }
    rawMin.push(mn);
    rawMax.push(mx);
  }
  for (let i = 1; i < activeGroups.length; i++) {
    if (rawMax[i - 1] >= rawMin[i]) return layout;
  }

  const dy = new Array<number>(activeGroups.length).fill(0);
  dy[0] = Math.max(0, BAND_TOP_MARGIN + BAND_HEADER_H + BAND_PAD_TOP - rawMin[0]);
  for (let i = 1; i < activeGroups.length; i++) {
    const prevBandBot = rawMax[i - 1] + dy[i - 1] + BAND_PAD_BOT;
    const needMin = prevBandBot + BAND_GAP + BAND_HEADER_H + BAND_PAD_TOP;
    dy[i] = Math.max(dy[i - 1], needMin - rawMin[i]);
  }

  const shiftY = (y: number): number => {
    if (y <= rawMax[0]) return y + dy[0];
    for (let i = 1; i < activeGroups.length; i++) {
      if (y < rawMin[i]) {
        const span = Math.max(1e-6, rawMin[i] - rawMax[i - 1]);
        const t = (y - rawMax[i - 1]) / span;
        const y0 = rawMax[i - 1] + dy[i - 1];
        const y1 = rawMin[i] + dy[i];
        return y0 + t * (y1 - y0);
      }
      if (y <= rawMax[i]) return y + dy[i];
    }
    return y + dy[activeGroups.length - 1];
  };

  const groupIdx = new Map(activeGroups.map((g, i) => [g, i]));
  const boxes: Layout["boxes"] = {};
  for (const [id, b] of Object.entries(layout.boxes)) {
    const gi = groupIdx.get(groupOf.get(id) ?? "");
    boxes[id] = {
      x: b.x + BAND_EXTRA_PAD_X,
      y: gi !== undefined ? b.y + dy[gi] : shiftY(b.y),
      w: b.w,
      h: b.h,
    };
  }
  const edges = layout.edges.map((e) => ({
    from: e.from,
    to: e.to,
    points: e.points.map((pt) => ({ x: pt.x + BAND_EXTRA_PAD_X, y: shiftY(pt.y) })),
  }));
  const bands: BandRect[] = activeGroups.map((id, i) => {
    const y0 = rawMin[i] + dy[i];
    const y1 = rawMax[i] + dy[i];
    const y = y0 - BAND_HEADER_H - BAND_PAD_TOP;
    return { id, y, h: (y1 + BAND_PAD_BOT) - y, headerH: BAND_HEADER_H };
  });
  let maxH = layout.h;
  for (const b of Object.values(boxes)) {
    maxH = Math.max(maxH, b.y + b.h / 2 + BAND_PAD_BOT + BAND_TOP_MARGIN);
  }
  for (const band of bands) maxH = Math.max(maxH, band.y + band.h + BAND_TOP_MARGIN);
  return {
    ...layout,
    w: layout.w + 2 * BAND_EXTRA_PAD_X,
    h: maxH,
    boxes,
    edges,
    bands,
  };
}

// Layered Sugiyama layout for an internal code-module sub-DAG inside a macro
// box. Guarantees zero sub-node overlaps, zero viewport clipping, and dedicated
// edge lanes around intermediate rows.
export function layoutSubDag(
  sub: SubGraph,
  minOuterW: number,
  headerH: number,
): { outerW: number; outerH: number; sublayout: SubLayout } {
  const n = sub.nodes.length;
  if (n === 0) {
    const outerW = Math.ceil(minOuterW);
    const outerH = Math.ceil(headerH);
    return {
      outerW,
      outerH,
      sublayout: {
        headerH,
        padX: SUB_BOX_PAD_X,
        padTop: SUB_BOX_PAD_TOP,
        padBot: SUB_BOX_PAD_BOT,
        w: 0,
        h: 0,
        boxes: {},
        edges: [],
      },
    };
  }

  const indexOf = new Map(sub.nodes.map((node, i) => [node.id, i]));
  const rawEdges = sub.edges.filter(([a, b]) => a !== b && indexOf.has(a) && indexOf.has(b));

  const rawOut: number[][] = Array.from({ length: n }, () => []);
  for (const [a, b] of rawEdges) rawOut[indexOf.get(a)!].push(indexOf.get(b)!);
  const back = new Set<string>();
  const mark = new Uint8Array(n);
  for (let r = 0; r < n; r++) {
    if (mark[r]) continue;
    const stack: [number, number][] = [[r, 0]];
    mark[r] = 1;
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const [v, idx] = top;
      if (idx === rawOut[v].length) {
        mark[v] = 2;
        stack.pop();
        continue;
      }
      top[1]++;
      const w = rawOut[v][idx];
      if (mark[w] === 1) back.add(`${v} ${w}`);
      else if (mark[w] === 0) {
        mark[w] = 1;
        stack.push([w, 0]);
      }
    }
  }

  const parents: number[][] = Array.from({ length: n }, () => []);
  const children: number[][] = Array.from({ length: n }, () => []);
  const oriented: { s: number; t: number; flip: boolean; from: string; to: string }[] = [];
  const dedup = new Set<string>();
  for (const [a, b] of rawEdges) {
    const ia = indexOf.get(a)!, ib = indexOf.get(b)!;
    const flip = back.has(`${ia} ${ib}`);
    const s = flip ? ib : ia;
    const t = flip ? ia : ib;
    oriented.push({ s, t, flip, from: a, to: b });
    const key = `${s} ${t}`;
    if (!dedup.has(key)) {
      dedup.add(key);
      children[s].push(t);
      parents[t].push(s);
    }
  }

  const { order, len } = topoOrderLocal(parents, children);
  const layer = new Int32Array(n);
  for (let k = 0; k < len; k++) {
    const v = order[k];
    for (const c of children[v]) if (layer[c] < layer[v] + 1) layer[c] = layer[v] + 1;
  }
  let numLayers = 1;
  for (let i = 0; i < n; i++) numLayers = Math.max(numLayers, layer[i] + 1);
  const rowCounts = new Int32Array(numLayers);
  for (let i = 0; i < n; i++) rowCounts[layer[i]]++;

  for (let k = len - 1; k >= 0; k--) {
    const v = order[k];
    if (children[v].length === 0) continue;
    let maxAllowed = numLayers - 1;
    for (const c of children[v]) maxAllowed = Math.min(maxAllowed, layer[c] - 1);
    if (maxAllowed > layer[v]) {
      let bestL = layer[v];
      for (let cand = maxAllowed; cand > layer[v]; cand--) {
        if (rowCounts[cand] < SUB_MAX_ROW_NODES) {
          bestL = cand;
          break;
        }
      }
      if (bestL !== layer[v]) {
        rowCounts[layer[v]]--;
        layer[v] = bestL;
        rowCounts[bestL]++;
      }
    }
  }
  for (let i = 0; i < n; i++) {
    if (parents[i].length === 0 && children[i].length === 0 && numLayers > 1) {
      rowCounts[layer[i]]--;
      let bestL = 0;
      for (let l = 1; l < numLayers; l++) {
        if (rowCounts[l] <= rowCounts[bestL]) bestL = l;
      }
      layer[i] = bestL;
      rowCounts[bestL]++;
    }
  }

  const usedLayers = [...new Set(layer)].sort((a, b) => a - b);
  const layerMap = new Map(usedLayers.map((l, idx) => [l, idx]));
  for (let i = 0; i < n; i++) layer[i] = layerMap.get(layer[i])!;
  numLayers = usedLayers.length;

  interface LayerItem {
    idx: number;
    layer: number;
    realNode: number;
    w: number;
    h: number;
    up: number[];
    down: number[];
  }
  const items: LayerItem[] = sub.nodes.map((node, i) => ({
    idx: i,
    layer: layer[i],
    realNode: i,
    w: node.w,
    h: node.h,
    up: [],
    down: [],
  }));
  const edgeChains = new Map<string, number[]>();
  for (const key of dedup) {
    const [s, t] = key.split(" ").map(Number);
    const chain: number[] = [s];
    let prevItem = s;
    for (let l = layer[s] + 1; l < layer[t]; l++) {
      const id = items.length;
      items.push({ idx: id, layer: l, realNode: -1, w: SUB_LANE_W, h: 0, up: [prevItem], down: [] });
      items[prevItem].down.push(id);
      chain.push(id);
      prevItem = id;
    }
    items[prevItem].down.push(t);
    items[t].up.push(prevItem);
    chain.push(t);
    edgeChains.set(key, chain);
  }

  const rows: number[][] = Array.from({ length: numLayers }, () => []);
  for (const it of items) rows[it.layer].push(it.idx);

  const pos = new Int32Array(items.length);
  const refreshPos = (r: number) => {
    const row = rows[r];
    for (let i = 0; i < row.length; i++) pos[row[i]] = i;
  };
  for (let r = 0; r < numLayers; r++) refreshPos(r);

  const pairCrossings = (r: number, a: number, b: number, dir: "up" | "down"): number => {
    const la = dir === "up" ? items[a].up : items[a].down;
    const lb = dir === "up" ? items[b].up : items[b].down;
    let c = 0;
    for (const pa of la) for (const pb of lb) if (pos[pa] > pos[pb]) c++;
    return c;
  };

  for (let sweep = 0; sweep < 6; sweep++) {
    const downSweep = sweep % 2 === 0;
    for (let step = 0; step < numLayers; step++) {
      const r = downSweep ? step : numLayers - 1 - step;
      if ((downSweep && r === 0) || (!downSweep && r === numLayers - 1)) continue;
      const dir = downSweep ? "up" : "down";
      const bary = new Map<number, number>();
      for (let i = 0; i < rows[r].length; i++) {
        const it = items[rows[r][i]];
        const nbrs = dir === "up" ? it.up : it.down;
        if (nbrs.length === 0) bary.set(it.idx, i);
        else bary.set(it.idx, nbrs.reduce((sum, q) => sum + pos[q], 0) / nbrs.length);
      }
      rows[r].sort((a, b) => (bary.get(a)! - bary.get(b)!) || (a - b));
      refreshPos(r);
      let improved = true;
      while (improved) {
        improved = false;
        for (let i = 0; i + 1 < rows[r].length; i++) {
          const a = rows[r][i], b = rows[r][i + 1];
          const cur =
            (r > 0 ? pairCrossings(r, a, b, "up") : 0) +
            (r + 1 < numLayers ? pairCrossings(r, a, b, "down") : 0);
          const swp =
            (r > 0 ? pairCrossings(r, b, a, "up") : 0) +
            (r + 1 < numLayers ? pairCrossings(r, b, a, "down") : 0);
          if (swp < cur) {
            rows[r][i] = b;
            rows[r][i + 1] = a;
            pos[b] = i;
            pos[a] = i + 1;
            improved = true;
          }
        }
      }
    }
  }

  const rowH = new Float64Array(numLayers);
  for (let r = 0; r < numLayers; r++) {
    let mh = 0;
    for (const id of rows[r]) if (items[id].realNode >= 0) mh = Math.max(mh, items[id].h);
    rowH[r] = mh || 24;
  }
  const rowTop = new Float64Array(numLayers);
  const rowBot = new Float64Array(numLayers);
  const rowCenter = new Float64Array(numLayers);
  let curY = SUB_PAD_Y;
  for (let r = 0; r < numLayers; r++) {
    rowTop[r] = curY;
    rowBot[r] = curY + rowH[r];
    rowCenter[r] = curY + rowH[r] / 2;
    curY = rowBot[r] + SUB_GAP_Y;
  }
  const vpH = Math.ceil(rowBot[numLayers - 1] + SUB_PAD_Y);

  const itemSep = (a: number, b: number) =>
    items[a].realNode >= 0 && items[b].realNode >= 0 ? SUB_GAP_X : SUB_LANE_GAP;
  let maxRowW = 0;
  for (let r = 0; r < numLayers; r++) {
    const row = rows[r];
    let rw = 0;
    for (let i = 0; i < row.length; i++) {
      rw += items[row[i]].w + (i > 0 ? itemSep(row[i - 1], row[i]) : 0);
    }
    maxRowW = Math.max(maxRowW, rw);
  }
  const minVpW = Math.max(0, minOuterW - 2 * SUB_BOX_PAD_X);
  const vpW = Math.ceil(Math.max(minVpW, maxRowW + 2 * SUB_PAD_X));
  const innerLo = SUB_PAD_X;
  const innerHi = vpW - SUB_PAD_X;

  const xLeft = new Float64Array(items.length);
  const centerX = (id: number) => xLeft[id] + items[id].w / 2;

  for (let r = 0; r < numLayers; r++) {
    const row = rows[r];
    let rw = 0;
    for (let i = 0; i < row.length; i++) {
      rw += items[row[i]].w + (i > 0 ? itemSep(row[i - 1], row[i]) : 0);
    }
    let cx = innerLo + (innerHi - innerLo - rw) / 2;
    for (let i = 0; i < row.length; i++) {
      xLeft[row[i]] = cx;
      cx += items[row[i]].w + (i + 1 < row.length ? itemSep(row[i], row[i + 1]) : 0);
    }
  }

  const placeRow = (row: number[], targets: Float64Array, weights: Float64Array) => {
    const k = row.length;
    if (k === 0) return;
    const off = new Float64Array(k);
    for (let i = 1; i < k; i++) {
      off[i] = off[i - 1] + items[row[i - 1]].w + itemSep(row[i - 1], row[i]);
    }
    const pv: number[] = [], pw: number[] = [], pn: number[] = [];
    for (let i = 0; i < k; i++) {
      let v = targets[i] - off[i], vw = weights[i], cnt = 1;
      while (pv.length > 0 && pv[pv.length - 1] >= v) {
        const v2 = pv.pop()!, w2 = pw.pop()!;
        v = (v * vw + v2 * w2) / (vw + w2);
        vw += w2;
        cnt += pn.pop()!;
      }
      pv.push(v);
      pw.push(vw);
      pn.push(cnt);
    }
    const maxV = innerHi - (off[k - 1] + items[row[k - 1]].w);
    for (let p = 0, i = 0; p < pv.length; p++) {
      const v = Math.min(maxV, Math.max(innerLo, pv[p]));
      for (let j = 0; j < pn[p]; j++, i++) xLeft[row[i]] = v + off[i];
    }
  };

  for (let sweep = 0; sweep < 6; sweep++) {
    const downSweep = sweep % 2 === 0;
    for (let step = 0; step < numLayers; step++) {
      const r = downSweep ? step : numLayers - 1 - step;
      const row = rows[r];
      const targets = new Float64Array(row.length);
      const weights = new Float64Array(row.length);
      for (let i = 0; i < row.length; i++) {
        const it = items[row[i]];
        const nbrs = sweep < 2 ? (downSweep ? it.up : it.down) : [...it.up, ...it.down];
        if (nbrs.length === 0) {
          targets[i] = xLeft[it.idx];
          weights[i] = 0.05;
        } else {
          const avgCenter = nbrs.reduce((sum, q) => sum + centerX(q), 0) / nbrs.length;
          targets[i] = avgCenter - it.w / 2;
          weights[i] = it.realNode < 0 ? 4 : nbrs.length;
        }
      }
      placeRow(row, targets, weights);
    }
  }

  const boxes: SubLayout["boxes"] = {};
  for (let i = 0; i < n; i++) {
    const node = sub.nodes[i];
    boxes[node.id] = { x: centerX(i), y: rowCenter[layer[i]], w: node.w, h: node.h };
  }

  const outPortX = new Map<string, number>();
  const inPortX = new Map<string, number>();
  const outByNode: { key: string; nextX: number }[][] = Array.from({ length: n }, () => []);
  const inByNode: { key: string; prevX: number }[][] = Array.from({ length: n }, () => []);
  for (const [key, chain] of edgeChains) {
    const s = chain[0], t = chain[chain.length - 1];
    outByNode[s].push({ key, nextX: centerX(chain[1]) });
    inByNode[t].push({ key, prevX: centerX(chain[chain.length - 2]) });
  }
  const spreadPorts = (
    nodeIdx: number,
    entries: { key: string; sortX: number }[],
    targetMap: Map<string, number>,
  ) => {
    if (entries.length === 0) return;
    entries.sort((a, b) => a.sortX - b.sortX || (a.key < b.key ? -1 : 1));
    const cx = centerX(nodeIdx);
    const span = items[nodeIdx].w * 0.52;
    const count = entries.length;
    for (let i = 0; i < count; i++) {
      const frac = count === 1 ? 0 : i / (count - 1) - 0.5;
      targetMap.set(entries[i].key, cx + frac * span);
    }
  };
  for (let i = 0; i < n; i++) {
    spreadPorts(i, outByNode[i].map((e) => ({ key: e.key, sortX: e.nextX })), outPortX);
    spreadPorts(i, inByNode[i].map((e) => ({ key: e.key, sortX: e.prevX })), inPortX);
  }

  const edges: SubLayout["edges"] = [];
  for (const e of oriented) {
    const key = `${e.s} ${e.t}`;
    const chain = edgeChains.get(key)!;
    const sb = boxes[sub.nodes[e.s].id];
    const tb = boxes[sub.nodes[e.t].id];
    const pts: Point[] = [{ x: outPortX.get(key) ?? sb.x, y: sb.y + sb.h / 2 }];
    for (let k = 1; k < chain.length - 1; k++) {
      const d = chain[k];
      const dx = centerX(d);
      const r = items[d].layer;
      pts.push({ x: dx, y: rowTop[r] }, { x: dx, y: rowBot[r] });
    }
    pts.push({ x: inPortX.get(key) ?? tb.x, y: tb.y - tb.h / 2 });
    if (e.flip) pts.reverse();
    edges.push({ from: e.from, to: e.to, points: pts });
  }

  const outerW = Math.ceil(vpW + 2 * SUB_BOX_PAD_X);
  const outerH = Math.ceil(headerH + SUB_BOX_PAD_TOP + vpH + SUB_BOX_PAD_BOT);
  return {
    outerW,
    outerH,
    sublayout: {
      headerH,
      padX: SUB_BOX_PAD_X,
      padTop: SUB_BOX_PAD_TOP,
      padBot: SUB_BOX_PAD_BOT,
      w: vpW,
      h: vpH,
      boxes,
      edges,
    },
  };
}
