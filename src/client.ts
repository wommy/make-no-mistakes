// Generic live DAG viewer client: subscribes to SSE /api/events, fetches
// /api/state, requests compound/compact Sugiyama layouts from /api/layout, and
// renders phase bands, nested code-module sub-DAGs inside macro boxes,
// bold macro edges and arrowheads, hover/click transitive dependency cones,
// search/filters, and an interactive Inspector + Live Queue sidebar.

import {
  activeTarget,
  type Bounds,
  cycleIndex,
  fitView,
  formatZoomPercent,
  MIN_ZOOM,
  zoomToScale,
  zoomView,
} from "./viewport.js";

type NodeState = "unstarted" | "active" | "verifying" | "verified" | "done" | "waiting" | "blocked";
interface SubNode {
  parent: string; id: string; title: string; cleanTitle: string; short: string;
  owner: string; files: string[]; needs: string[]; pinnedNeeds?: string[]; dependents: string[];
  negativeControl?: string | null;
  state: NodeState; ready: boolean;
}
interface SubEdge { from: string; to: string }
interface Node {
  id: string; level: number; title: string; cleanTitle: string; short: string;
  phase: string; owner: string; files: string[]; size: string; hard: boolean;
  gate?: boolean;
  needs: string[]; pinnedNeeds?: string[]; dependents: string[];
  negativeControl?: string | null;
  state: NodeState; ready: boolean;
  completedAt: string | null; completionOrder: number | null;
  completionMarkdown: string | null; completionHtml: string | null;
  subnodes: SubNode[]; subedges: SubEdge[];
}
interface PhaseSummary {
  id: string; name: string; total: number; done: number; verified: number;
  verifying: number; active: number; ready: number; blocked: number;
}
interface ProgressCounts {
  total: number; done: number; verified: number; verifying: number; active: number;
  ready: number; waiting: number; deferred: number; blocked: number;
}
interface GraphSummary {
  total: number; done: number; verified: number; verifying: number; active: number;
  ready: number; waiting: number; deferred: number; blocked: number;
  subdagParents: number; subnodeTotal: number; subnodeDone: number;
  phasesProgress?: ProgressCounts; goals?: ProgressCounts; tasks?: ProgressCounts;
  wave: string; phaseOrder: string[]; phases: PhaseSummary[];
}
interface State {
  now: number;
  title: string;
  statusMarkdown: string | null;
  statusHtml: string | null;
  summary: GraphSummary;
  nodes: Node[];
  problems: string[];
  machine: {
    load: string;
    branch: string | null;
    head: string | null;
    origin: string | null;
    ahead: number;
  };
}
interface Point { x: number; y: number }
interface BoxRect { x: number; y: number; w: number; h: number }
interface BandRect { id: string; y: number; h: number; headerH: number }
interface SubLayout {
  headerH: number; padX: number; padTop: number; padBot: number;
  w: number; h: number;
  boxes: Record<string, BoxRect>;
  edges: { from: string; to: string; points: Point[] }[];
}
interface Layout {
  key: string; w: number; h: number;
  boxes: Record<string, BoxRect>;
  edges: { from: string; to: string; points: Point[] }[];
  bands?: BandRect[];
  sublayouts?: Record<string, SubLayout>;
}

const TICK_MS = 60_000;
const CARD_W = 320;
const CARD_H = 112;
const CARD_LIVE_W = 340;
const CARD_LIVE_H = 116;
const COMPOUND_MIN_W = 340;
const COMPOUND_HEADER_H = 92;
const SUB_NODE_W = 136;
const SUB_NODE_H = 50;
const SVG_NS = "http://www.w3.org/2000/svg";

const STATE_LABELS: Record<string, string> = {
  done: "Done",
  verified: "Verified",
  verifying: "Verifying",
  active: "Active",
  ready: "Ready",
  unstarted: "Waiting",
  waiting: "Deferred",
  blocked: "Blocked",
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${s}s`;
}

function effectiveStatus(n: { state: NodeState; ready: boolean }): string {
  return n.state === "unstarted" && n.ready ? "ready" : n.state;
}

function sizeOf(n: Node): { w: number; h: number } {
  if (showSubDags && n.subnodes.length > 0) return { w: COMPOUND_MIN_W, h: CARD_LIVE_H };
  if (n.state === "active" || n.state === "verifying" || n.state === "verified") {
    return { w: CARD_LIVE_W, h: CARD_LIVE_H };
  }
  return { w: CARD_W, h: CARD_H };
}

function smoothPath(pts: Point[]): string {
  if (pts.length < 2) return "";
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2;
    const my = (pts[i].y + pts[i + 1].y) / 2;
    d += ` Q${pts[i].x},${pts[i].y} ${mx},${my}`;
  }
  const end = pts[pts.length - 1];
  d += ` L${end.x},${end.y}`;
  return d;
}

// Header layout: title/wave/progress/counts/search/tools + phase ribbon & status filters.
const top = el("header");
const rowMain = el("div", "hdr-row hdr-main");
const brand = el("div", "brand");
const liveDot = el("span", "live-dot connecting");
liveDot.title = "Connecting to live DAG server…";
const titleEl = el("h1", "", "Project Plan DAG");
const waveBadge = el("span", "wave-badge");
const problemBtn = el("button", "problem-pill");
problemBtn.type = "button";
problemBtn.style.display = "none";
problemBtn.addEventListener("click", () => showProblems());
brand.append(liveDot, titleEl, waveBadge, problemBtn);

const counts = el("div", "counts");
const machine = el("div", "machine");

const searchWrap = el("div", "search-wrap");
const search = el("input");
search.type = "search";
search.placeholder = "Find id, module, owner, file… (/)";
search.setAttribute("aria-label", "Find a node or module");
const searchMeta = el("div", "search-nav");
searchMeta.style.display = "none";
const searchCount = el("span", "search-count");
const searchPrevBtn = el("button", "search-step", "◀");
searchPrevBtn.type = "button";
searchPrevBtn.title = "Previous match ([)";
searchPrevBtn.setAttribute("aria-label", "Previous match");
const searchNextBtn = el("button", "search-step", "▶");
searchNextBtn.type = "button";
searchNextBtn.title = "Next match (])";
searchNextBtn.setAttribute("aria-label", "Next match");
searchMeta.append(searchCount, searchPrevBtn, searchNextBtn);
searchWrap.append(search, searchMeta);

const tools = el("div", "tools");
function button(label: string, help: string, act: () => void, cls = ""): HTMLButtonElement {
  const b = el("button", cls, label);
  b.type = "button";
  b.title = help;
  b.addEventListener("click", act);
  tools.append(b);
  return b;
}

rowMain.append(brand, counts, searchWrap, tools, machine);

const rowHierarchy = el("div", "hdr-row hdr-hierarchy");
const hierProgress = el("div", "hier-progress");
rowHierarchy.append(hierProgress);

const rowFilters = el("div", "hdr-row hdr-filters");
const filterStatus = el("div", "filter-status");
const legend = el("div", "legend");
const legendButtons = new Map<string, HTMLButtonElement>();
for (const [key, cls, label] of [
  ["done", "done", "● Done"],
  ["verified", "verified", "✓ Verified"],
  ["verifying", "verifying", "◈ Verifying"],
  ["active", "active", "◐ Active"],
  ["ready", "ready", "○ Ready"],
  ["unstarted", "unstarted", "○ Waiting"],
  ["waiting", "waiting", "◌ Deferred"],
  ["blocked", "blocked", "◌ Blocked"],
]) {
  const b = el("button", `chip ${cls}`, label);
  b.type = "button";
  b.title = `Filter by ${label.slice(2)}`;
  b.addEventListener("click", () => toggleStatusFilter(key));
  legendButtons.set(key, b);
  legend.append(b);
}
rowFilters.append(filterStatus, legend);
top.append(rowMain, rowHierarchy, rowFilters);

const stage = el("main");
const world = el("div", "world");
const svg = document.createElementNS(SVG_NS, "svg");
const bandLayer = svgEl("g", { class: "bands" });
const edgeLayer = svgEl("g", { class: "edges" });
const nodeLayer = el("div", "nodes");
world.append(svg, nodeLayer);

// Subtle, discoverable canvas gesture bar (dismissible per browser session).
const canvasHint = el("div", "canvas-hint");
const hintText = el(
  "span",
  "",
  "Drag to pan · Scroll to zoom · Click card to inspect · Double-click to focus · Hover for dependency cone",
);
const hintHelpBtn = el("button", "hint-action", "Shortcuts (?)");
hintHelpBtn.type = "button";
const hintCloseBtn = el("button", "hint-close", "×");
hintCloseBtn.type = "button";
hintCloseBtn.title = "Hide tip";
hintCloseBtn.setAttribute("aria-label", "Hide tip");
canvasHint.append(hintText, hintHelpBtn, hintCloseBtn);
canvasHint.addEventListener("pointerdown", (ev) => ev.stopPropagation());
canvasHint.addEventListener("pointerup", (ev) => ev.stopPropagation());
try {
  if (sessionStorage.getItem("mnm-hide-hint") === "1") canvasHint.style.display = "none";
} catch {
  // Ignore storage restrictions.
}
hintCloseBtn.addEventListener("click", () => {
  canvasHint.style.display = "none";
  try {
    sessionStorage.setItem("mnm-hide-hint", "1");
  } catch {
    // Ignore storage restrictions.
  }
});

// Interactive Help & Shortcuts modal dialog.
const helpBackdrop = el("div", "help-backdrop");
helpBackdrop.hidden = true;
const helpDialog = el("div", "help-dialog");
helpDialog.setAttribute("role", "dialog");
helpDialog.setAttribute("aria-modal", "true");
helpDialog.setAttribute("aria-label", "Viewer controls and keyboard shortcuts");
const helpHead = el("div", "help-head");
const helpCloseBtn = el("button", "detail-close", "×");
helpCloseBtn.type = "button";
helpCloseBtn.title = "Close help (Esc)";
helpCloseBtn.setAttribute("aria-label", "Close help");
helpHead.append(el("h2", "", "Controls & Shortcuts"), helpCloseBtn);
const helpBody = el("div", "help-body");
const gesturesSec = el("div", "help-section");
gesturesSec.append(el("h3", "", "Canvas & Navigation"));
const gesturesList = el("ul", "help-list");
for (const [action, desc] of [
  ["Drag canvas", "Pan around the DAG"],
  ["Scroll wheel / pinch", "Zoom smoothly around the cursor"],
  ["Click goal or sub-task card", "Inspect details, files, and jump chips"],
  ["Double-click any card", "Zoom and focus that goal or sub-task"],
  ["Hover any card", "Highlight upstream (blue) and downstream (teal) dependency cones"],
  ["Click phase band or top bar", "Filter and frame that phase, goal, or sub-task"],
]) {
  const li = el("li");
  li.append(el("strong", "", action), document.createTextNode(` — ${desc}`));
  gesturesList.append(li);
}
gesturesSec.append(gesturesList);

const keysSec = el("div", "help-section");
keysSec.append(el("h3", "", "Keyboard Shortcuts"));
const keysGrid = el("div", "help-keys");
for (const [key, desc] of [
  ["/", "Focus search box"],
  ["0", "Fit entire DAG (Fit all)"],
  ["1", "Reset zoom to 100%"],
  ["+ / -", "Zoom in / Zoom out"],
  ["a", "Focus active work"],
  ["l", "Focus live frontier"],
  ["s", "Toggle Sub-DAGs (On / Compact)"],
  ["[ / ]", "Previous / Next matching or active goal"],
  ["Esc", "Close help, clear selection, or clear search"],
  ["?", "Open or close this help guide"],
]) {
  const row = el("div", "help-key-row");
  row.append(el("kbd", "", key), el("span", "", desc));
  keysGrid.append(row);
}
keysSec.append(keysGrid);
helpBody.append(gesturesSec, keysSec);
helpDialog.append(helpHead, helpBody);
helpBackdrop.append(helpDialog);

stage.append(world, canvasHint);

const side = el("aside");
const detail = el("section", "detail");
const statusBox = el("section", "status-panel");
const queueBox = el("section", "log");
side.append(detail, statusBox, queueBox);
document.body.append(top, stage, side, helpBackdrop);

let current: State | null = null;
let pageTitle = "Project Plan DAG";
let nodeById = new Map<string, Node>();
let selected: string | null = null;
let selectedSub: { parent: string; id: string } | null = null;
let hovered: string | null = null;
let hoveredSub: { parent: string; id: string } | null = null;
let statusFilter: string | null = null;
let phaseFilter: string | null = null;
let showSubDags = true;

let freshBody = "";
let drawnKey = "";
let layoutNote = "";
let positions = new Map<string, BoxRect>();
let extent = { w: 1, h: 1 };
let view = { x: 0, y: 0, k: 1 };
let minZoom = MIN_ZOOM;
let placed = false;
const cards = new Map<string, HTMLElement>();
const filledFrom = new Map<string, string>();
let lastLayout: Layout | null = null;

let zoomLabelBtn: HTMLButtonElement | null = null;

function applyView(): void {
  world.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.k})`;
  if (zoomLabelBtn) zoomLabelBtn.textContent = formatZoomPercent(view.k);
}

function frame(bounds: Bounds, maxZoom?: number): void {
  const next = fitView(bounds, stage.getBoundingClientRect(), maxZoom);
  if (next) {
    view = next;
    // A huge graph can fit below the normal wheel floor. Keep that overview reachable.
    minZoom = Math.min(MIN_ZOOM, next.k);
    applyView();
  }
}

function fit(ids?: string[], maxZoom?: number): void {
  const isAll = !ids || ids.length === 0;
  const list = isAll ? positions.keys() : ids;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const id of list) {
    const b = positions.get(id);
    if (!b) continue;
    x0 = Math.min(x0, b.x - b.w / 2);
    x1 = Math.max(x1, b.x + b.w / 2);
    y0 = Math.min(y0, b.y - b.h / 2);
    y1 = Math.max(y1, b.y + b.h / 2);
  }
  if (x0 === Infinity) return;
  if (isAll && extent.w > 0 && extent.h > 0) {
    // Phase labels and paths can extend beyond the layout's nominal SVG viewport.
    x0 = Math.min(x0, 0);
    x1 = Math.max(x1, extent.w);
    y0 = Math.min(y0, 0);
    y1 = Math.max(y1, extent.h);
    try {
      const ink = svg.getBBox();
      if (ink.width > 0 || ink.height > 0) {
        x0 = Math.min(x0, ink.x);
        x1 = Math.max(x1, ink.x + ink.width);
        y0 = Math.min(y0, ink.y);
        y1 = Math.max(y1, ink.y + ink.height);
      }
    } catch {
      // Ignore getBBox() errors when SVG is hidden or unrendered.
    }
  } else if (ids && lastLayout?.bands && current) {
    const phases = new Set(ids.map((id) => nodeById.get(id)?.phase).filter(Boolean));
    for (const band of lastLayout.bands) {
      if (phases.has(band.id)) {
        y0 = Math.min(y0, band.y);
        y1 = Math.max(y1, band.y + band.h);
      }
    }
  }
  frame({ left: x0, right: x1, top: y0, bottom: y1 }, maxZoom);
}

function zoomAt(cx: number, cy: number, factor: number): void {
  view = zoomView(view, cx, cy, factor, minZoom);
  applyView();
}

stage.addEventListener("wheel", (ev) => {
  ev.preventDefault();
  const r = stage.getBoundingClientRect();
  zoomAt(ev.clientX - r.left, ev.clientY - r.top, Math.exp(-ev.deltaY * 0.0015));
}, { passive: false });

let drag: { x: number; y: number } | null = null;
stage.addEventListener("pointerdown", (ev) => {
  if (ev.button !== 0) return;
  drag = { x: ev.clientX, y: ev.clientY };
  stage.setPointerCapture(ev.pointerId);
});
stage.addEventListener("pointermove", (ev) => {
  if (!drag) return;
  view.x += ev.clientX - drag.x;
  view.y += ev.clientY - drag.y;
  drag = { x: ev.clientX, y: ev.clientY };
  applyView();
});
stage.addEventListener("pointerup", (ev) => {
  const d = drag;
  drag = null;
  const near = d !== null && Math.abs(ev.clientX - d.x) < 3 && Math.abs(ev.clientY - d.y) < 3;
  try {
    stage.releasePointerCapture(ev.pointerId);
  } catch {
    // Ignore if capture was not acquired.
  }
  if (!near) return;
  const hits = document.elementsFromPoint(ev.clientX, ev.clientY);
  const subHit = hits.find(
    (e) => e instanceof HTMLElement && e.dataset.subid && e.dataset.parent,
  ) as HTMLElement | undefined;
  if (subHit) {
    selectSub(subHit.dataset.parent!, subHit.dataset.subid!);
    return;
  }
  const hit = hits.find((e) => e instanceof HTMLElement && e.dataset.id) as HTMLElement | undefined;
  if (hit) {
    select(hit.dataset.id ?? null);
    return;
  }
  const bandHit = hits.find(
    (e) => e instanceof Element && e.getAttribute("data-band-phase"),
  );
  if (bandHit) {
    const pid = bandHit.getAttribute("data-band-phase");
    if (pid) togglePhaseFilter(pid);
    return;
  }
  select(null);
});
stage.addEventListener("dblclick", (ev) => {
  const hits = document.elementsFromPoint(ev.clientX, ev.clientY);
  const subHit = hits.find(
    (e) => e instanceof HTMLElement && e.dataset.subid && e.dataset.parent,
  ) as HTMLElement | undefined;
  if (subHit) {
    const parentId = subHit.dataset.parent!;
    const subId = subHit.dataset.subid!;
    selectSub(parentId, subId);
    focusTarget(parentId, subId);
    return;
  }
  const hit = hits.find((e) => e instanceof HTMLElement && e.dataset.id) as HTMLElement | undefined;
  if (hit?.dataset.id) {
    select(hit.dataset.id);
    focusTarget(hit.dataset.id);
  }
});

function centerOf(): Point {
  const r = stage.getBoundingClientRect();
  return { x: r.width / 2, y: r.height / 2 };
}

const zoomGroup = el("div", "zoom-group");
const zoomOutBtn = el("button", "zoom-btn", "−");
zoomOutBtn.type = "button";
zoomOutBtn.title = "Zoom out (-)";
zoomOutBtn.setAttribute("aria-label", "Zoom out");
zoomOutBtn.addEventListener("click", () => { const c = centerOf(); zoomAt(c.x, c.y, 1 / 1.3); });

zoomLabelBtn = el("button", "zoom-readout", "100%");
zoomLabelBtn.type = "button";
zoomLabelBtn.title = "Reset zoom to 100% (1)";
zoomLabelBtn.addEventListener("click", () => {
  const c = centerOf();
  view = zoomToScale(view, c.x, c.y, 1.0, minZoom);
  applyView();
});

const zoomInBtn = el("button", "zoom-btn", "+");
zoomInBtn.type = "button";
zoomInBtn.title = "Zoom in (+)";
zoomInBtn.setAttribute("aria-label", "Zoom in");
zoomInBtn.addEventListener("click", () => { const c = centerOf(); zoomAt(c.x, c.y, 1.3); });

zoomGroup.append(zoomOutBtn, zoomLabelBtn, zoomInBtn);
tools.append(zoomGroup);

const fitAllBtn = button("Fit all", "Fit the entire DAG to the canvas without clearing filters (0)", () => fit());
const focusActiveBtn = button(
  "Focus active",
  "Center active work in the selected goal, or the first active item in plan order (a)",
  focusActive,
);
fitAllBtn.disabled = focusActiveBtn.disabled = true;
button("Focus live", "Focus active, verifying, verified, and ready items with neighbors (l)", () => fit(focusIds(), 0.95));
const subDagBtn = button("Sub-DAGs: On", "Toggle nested module sub-DAGs inside macro boxes (s)", () => toggleSubDags());
subDagBtn.classList.add("toggle-on");
const resetBtn = button("Reset", "Clear search, filters, and selection", () => resetFilters());
resetBtn.disabled = true;
const helpBtn = button("? Help", "Show viewer controls and keyboard shortcuts (?)", () => toggleHelp(), "help-btn");

function toggleHelp(force?: boolean): void {
  const next = force ?? helpBackdrop.hidden;
  helpBackdrop.hidden = !next;
  helpBtn.classList.toggle("toggle-on", next);
}
hintHelpBtn.addEventListener("click", () => toggleHelp(true));
helpCloseBtn.addEventListener("click", () => toggleHelp(false));
helpBackdrop.addEventListener("click", (ev) => {
  if (ev.target === helpBackdrop) toggleHelp(false);
});

function pulseElement(elem: HTMLElement | null | undefined): void {
  if (!elem) return;
  elem.classList.remove("focused-flash");
  void elem.offsetWidth;
  elem.classList.add("focused-flash");
}

function focusTarget(goalId: string, taskId?: string): void {
  const card = cards.get(goalId);
  const box = positions.get(goalId);
  if (!card || !box) return;

  // Anchor to the final world box, not the card's animated screen position during a relayout.
  let left = box.x - box.w / 2, top = box.y - box.h / 2;
  let width = box.w, height = box.h;
  const task = taskId && card.querySelector<HTMLElement>(`.subnode[data-subid="${CSS.escape(taskId)}"]`);
  if (task) {
    // Walk only the task's local offsets, including the borders of its containing blocks.
    // In compact mode no task box exists, so the visible goal represents its active work.
    for (let child: HTMLElement = task; child !== card;) {
      const parent = child.offsetParent;
      if (!(parent instanceof HTMLElement)) return;
      left += child.offsetLeft + parent.clientLeft;
      top += child.offsetTop + parent.clientTop;
      child = parent;
    }
    width = task.offsetWidth;
    height = task.offsetHeight;
    frame({ left, top, right: left + width, bottom: top + height });
    pulseElement(task);
    return;
  }
  frame({ left, top, right: left + width, bottom: top + height });
  pulseElement(card);
}

function focusActive(): void {
  const target = current && activeTarget(current.nodes, positions, selected, selectedSub?.id);
  if (!target) return;
  focusTarget(target.goal, target.task);
}

function toggleSubDags(): void {
  showSubDags = !showSubDags;
  subDagBtn.textContent = showSubDags ? "Sub-DAGs: On" : "Sub-DAGs: Compact";
  subDagBtn.classList.toggle("toggle-on", showSubDags);
  if (!showSubDags) {
    selectedSub = null;
    hoveredSub = null;
  }
  freshBody = "";
  if (current) {
    void relayout(current).then(() => {
      if (current) render(current);
      fit(focusIds(), 0.95);
    });
  }
}

function resetFilters(): void {
  statusFilter = null;
  phaseFilter = null;
  search.value = "";
  selected = null;
  selectedSub = null;
  for (const [, card] of cards) card.classList.remove("selected");
  detail.replaceChildren();
  updateFilterChips();
  applyHighlightAndFilters();
  if (current) renderLiveQueue(current);
  fit();
}

function toggleStatusFilter(key: string): void {
  statusFilter = statusFilter === key ? null : key;
  updateFilterChips();
  applyHighlightAndFilters();
  if (statusFilter) {
    const ids = matchingIds();
    if (ids.length > 0) fit(ids);
  }
}

function togglePhaseFilter(phase: string): void {
  phaseFilter = phaseFilter === phase ? null : phase;
  updateFilterChips();
  applyHighlightAndFilters();
  if (phaseFilter) {
    const ids = matchingIds();
    if (ids.length > 0) fit(ids);
  }
}

function stepMatch(delta: number): void {
  if (!current) return;
  const q = search.value.trim();
  const hasFilter = phaseFilter !== null || statusFilter !== null || q !== "";
  const pool = hasFilter
    ? matchingIds()
    : current.nodes
        .filter((n) => n.state === "active" || n.state === "verifying" || n.state === "verified" || n.ready)
        .map((n) => n.id);
  const candidates = pool.length > 0 ? pool : current.nodes.map((n) => n.id);
  if (candidates.length === 0) return;
  const curIdx = selected ? candidates.indexOf(selected) : -1;
  const nextIdx = cycleIndex(curIdx, candidates.length, delta);
  if (nextIdx < 0) return;
  const nextId = candidates[nextIdx];
  select(nextId);
  focusTarget(nextId);
}

searchPrevBtn.addEventListener("click", () => stepMatch(-1));
searchNextBtn.addEventListener("click", () => stepMatch(1));

function updateFilterChips(): void {
  for (const [k, btn] of legendButtons) btn.classList.toggle("active-filter", statusFilter === k);
  for (const cell of hierProgress.querySelectorAll<HTMLElement>(".hier-cell.phase")) {
    cell.classList.toggle("active-filter", phaseFilter === cell.dataset.phase);
  }
  for (const grp of bandLayer.querySelectorAll<SVGGElement>(".phase-band-hdr-group")) {
    grp.classList.toggle("active-filter", phaseFilter === grp.getAttribute("data-band-phase"));
  }
  for (const cell of hierProgress.querySelectorAll<HTMLElement>(".hier-cell.goal")) {
    cell.classList.toggle("selected", selected === cell.dataset.id && !selectedSub);
  }
  for (const cell of hierProgress.querySelectorAll<HTMLElement>(".hier-cell.task")) {
    cell.classList.toggle(
      "selected",
      selectedSub !== null && cell.dataset.parent === selectedSub.parent && cell.dataset.subid === selectedSub.id,
    );
  }

  const q = search.value.trim();
  const hasFilter = phaseFilter !== null || statusFilter !== null || q !== "";
  const matches = hasFilter ? matchingIds() : [];
  resetBtn.disabled = !hasFilter && selected === null && selectedSub === null;

  if (q !== "" && current) {
    searchMeta.style.display = "";
    const curPos = selected ? matches.indexOf(selected) : -1;
    searchCount.textContent = matches.length === 0
      ? "0 matches"
      : curPos >= 0
        ? `${curPos + 1}/${matches.length}`
        : `${matches.length} ${matches.length === 1 ? "match" : "matches"}`;
    searchCount.classList.toggle("empty", matches.length === 0);
    searchPrevBtn.disabled = searchNextBtn.disabled = matches.length === 0;
  } else {
    searchMeta.style.display = "none";
  }

  filterStatus.replaceChildren();
  if (phaseFilter) {
    const pInfo = current?.summary.phases.find((p) => p.id === phaseFilter);
    const pill = el(
      "button",
      "active-filter-pill",
      `Phase: ${phaseFilter}${pInfo && pInfo.name !== pInfo.id ? ` · ${pInfo.name}` : ""} ×`,
    );
    pill.type = "button";
    pill.title = "Clear phase filter";
    pill.addEventListener("click", () => togglePhaseFilter(phaseFilter!));
    filterStatus.append(pill);
  }
  if (statusFilter) {
    const pill = el("button", "active-filter-pill", `Status: ${STATE_LABELS[statusFilter] ?? statusFilter} ×`);
    pill.type = "button";
    pill.title = "Clear status filter";
    pill.addEventListener("click", () => toggleStatusFilter(statusFilter!));
    filterStatus.append(pill);
  }
  if (q !== "") {
    const pill = el("button", "active-filter-pill", `Search: “${q.length > 22 ? `${q.slice(0, 20)}…` : q}” ×`);
    pill.type = "button";
    pill.title = "Clear search query";
    pill.addEventListener("click", () => {
      search.value = "";
      updateFilterChips();
      applyHighlightAndFilters();
    });
    filterStatus.append(pill);
  }
  if (hasFilter && current) {
    const summaryPill = el("span", "filter-match-count", `Showing ${matches.length}/${current.nodes.length}`);
    filterStatus.append(summaryPill);
    if (matches.length > 0) {
      const fitMatchesBtn = el("button", "fit-matches-btn", "Fit matches");
      fitMatchesBtn.type = "button";
      fitMatchesBtn.title = "Zoom canvas to fit matching goals";
      fitMatchesBtn.addEventListener("click", () => fit(matches));
      filterStatus.append(fitMatchesBtn);
    }
  }
}

function subMatchesQuery(sn: SubNode, query: string): boolean {
  if (query === "") return false;
  const hay = `${sn.id} ${sn.cleanTitle} ${sn.owner} ${sn.files.join(" ")} ${sn.negativeControl ?? ""}`.toLowerCase();
  return hay.includes(query);
}

function matchesFilter(n: Node, query: string): boolean {
  if (phaseFilter && n.phase !== phaseFilter) return false;
  if (statusFilter && effectiveStatus(n) !== statusFilter) return false;
  if (query !== "") {
    const hay = `${n.id} ${n.cleanTitle} ${n.owner} ${n.files.join(" ")} ${n.phase} ${n.negativeControl ?? ""}`.toLowerCase();
    const subHit = n.subnodes.some((sn) => subMatchesQuery(sn, query));
    if (!hay.includes(query) && !subHit) return false;
  }
  return true;
}

function matchingIds(): string[] {
  if (!current) return [];
  const q = search.value.trim().toLowerCase();
  if (!phaseFilter && !statusFilter && q === "") return current.nodes.map((n) => n.id);
  return current.nodes.filter((n) => matchesFilter(n, q)).map((n) => n.id);
}

search.addEventListener("input", () => {
  updateFilterChips();
  applyHighlightAndFilters();
});
search.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") {
    search.value = "";
    search.blur();
    updateFilterChips();
    applyHighlightAndFilters();
    return;
  }
  if (ev.key !== "Enter") return;
  const ids = matchingIds();
  if (ids.length === 1) {
    select(ids[0]);
    focusTarget(ids[0]);
  } else if (ids.length > 1) {
    fit(ids);
  }
});

document.addEventListener("keydown", (ev) => {
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const target = ev.target as HTMLElement | null;
  const inInput = target !== null && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
  if (ev.key === "Escape") {
    if (!helpBackdrop.hidden) {
      toggleHelp(false);
      return;
    }
    if (inInput) return;
    if (selected !== null || selectedSub !== null) {
      select(null);
      return;
    }
    if (statusFilter !== null || phaseFilter !== null || search.value.trim() !== "") {
      resetFilters();
    }
    return;
  }
  if (inInput) return;
  if (ev.key === "/") {
    ev.preventDefault();
    search.focus();
    search.select();
  } else if (ev.key === "?") {
    ev.preventDefault();
    toggleHelp();
  } else if (ev.key === "+" || ev.key === "=") {
    ev.preventDefault();
    const c = centerOf();
    zoomAt(c.x, c.y, 1.3);
  } else if (ev.key === "-") {
    ev.preventDefault();
    const c = centerOf();
    zoomAt(c.x, c.y, 1 / 1.3);
  } else if (ev.key === "0") {
    ev.preventDefault();
    fit();
  } else if (ev.key === "1") {
    ev.preventDefault();
    const c = centerOf();
    view = zoomToScale(view, c.x, c.y, 1.0, minZoom);
    applyView();
  } else if (ev.key === "a" || ev.key === "A") {
    if (!focusActiveBtn.disabled) {
      ev.preventDefault();
      focusActive();
    }
  } else if (ev.key === "l" || ev.key === "L") {
    ev.preventDefault();
    fit(focusIds(), 0.95);
  } else if (ev.key === "s" || ev.key === "S") {
    ev.preventDefault();
    toggleSubDags();
  } else if (ev.key === "[") {
    ev.preventDefault();
    stepMatch(-1);
  } else if (ev.key === "]") {
    ev.preventDefault();
    stepMatch(1);
  }
});

function focusIds(): string[] {
  if (!current) return [];
  const ids = new Set<string>();
  for (const n of current.nodes) {
    if (n.state === "active" || n.state === "verifying" || n.state === "verified" || n.ready) {
      ids.add(n.id);
      for (const p of n.needs) ids.add(p);
      for (const d of n.dependents) ids.add(d);
    }
  }
  return ids.size > 0 ? [...ids] : current.nodes.map((n) => n.id);
}

function edgesOf(s: State): [string, string][] {
  const out: [string, string][] = [];
  for (const n of s.nodes) for (const need of n.needs) out.push([need, n.id]);
  return out;
}

function ancestorsOf(id: string): Set<string> {
  const seen = new Set<string>();
  const stack = [...(nodeById.get(id)?.needs ?? [])];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (seen.has(cur)) continue;
    seen.add(cur);
    const n = nodeById.get(cur);
    if (n) for (const p of n.needs) if (!seen.has(p)) stack.push(p);
  }
  return seen;
}

function descendantsOf(id: string): Set<string> {
  const seen = new Set<string>();
  const stack = [...(nodeById.get(id)?.dependents ?? [])];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (seen.has(cur)) continue;
    seen.add(cur);
    const n = nodeById.get(cur);
    if (n) for (const d of n.dependents) if (!seen.has(d)) stack.push(d);
  }
  return seen;
}

function subAncestorsOf(parent: Node, subId: string): Set<string> {
  const byId = new Map(parent.subnodes.map((s) => [s.id, s]));
  const seen = new Set<string>();
  const stack = [...(byId.get(subId)?.needs ?? [])];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (seen.has(cur)) continue;
    seen.add(cur);
    const s = byId.get(cur);
    if (s) for (const p of s.needs) if (!seen.has(p)) stack.push(p);
  }
  return seen;
}

function subDescendantsOf(parent: Node, subId: string): Set<string> {
  const byId = new Map(parent.subnodes.map((s) => [s.id, s]));
  const seen = new Set<string>();
  const stack = [...(byId.get(subId)?.dependents ?? [])];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (seen.has(cur)) continue;
    seen.add(cur);
    const s = byId.get(cur);
    if (s) for (const d of s.dependents) if (!seen.has(d)) stack.push(d);
  }
  return seen;
}

function makeMarker(id: string, cls: string, w = 20, h = 16): SVGMarkerElement {
  const m = svgEl("marker", {
    id,
    viewBox: "0 0 10 8",
    refX: "8.8",
    refY: "4",
    markerWidth: String(w),
    markerHeight: String(h),
    orient: "auto",
    markerUnits: "userSpaceOnUse",
  });
  m.append(svgEl("path", { d: "M 0 0.5 L 9.5 4 L 0 7.5 z", class: cls }));
  return m;
}

async function relayout(s: State): Promise<void> {
  const mode = showSubDags ? "compound" : "compact";
  const graph: Record<string, unknown> = {
    nodes: s.nodes.map((n) => {
      const sz = sizeOf(n);
      const base: Record<string, unknown> = { id: n.id, w: sz.w, h: sz.h };
      if (n.phase) base.group = n.phase;
      if (showSubDags && n.subnodes.length > 0) {
        base.headerH = COMPOUND_HEADER_H;
        base.subdag = {
          nodes: n.subnodes.map((sn) => ({ id: sn.id, w: SUB_NODE_W, h: SUB_NODE_H })),
          edges: n.subedges.map((e): [string, string] => [e.from, e.to]),
        };
      }
      return base;
    }),
    edges: edgesOf(s),
  };
  if (s.summary.phaseOrder.length > 0) graph.groupOrder = s.summary.phaseOrder;

  const body = JSON.stringify({ mode, graph });
  if (body === freshBody) return;
  const res = await fetch("/api/layout", { method: "POST", body });
  if (!res.ok) throw new Error(String(res.status));
  const answer = await res.json() as { layout: Layout | null; fresh: boolean; error?: string };
  if (answer.fresh) freshBody = body;
  layoutNote = answer.fresh ? "" : answer.error ?? "laying out";
  if (answer.layout && answer.layout.key !== drawnKey) {
    lastLayout = answer.layout;
    draw(answer.layout, s);
  }
}

function drawBands(l: Layout, s: State): void {
  bandLayer.replaceChildren();
  const phases = s.summary.phases;
  if (phases.length === 0) return;
  const phaseById = new Map(phases.map((p) => [p.id, p]));

  let bandList: BandRect[] = l.bands ?? [];
  if (bandList.length === 0) {
    const bounds = new Map<string, { y0: number; y1: number }>();
    for (const n of s.nodes) {
      if (!n.phase) continue;
      const b = l.boxes[n.id];
      if (!b) continue;
      const cur = bounds.get(n.phase);
      const topY = b.y - b.h / 2;
      const botY = b.y + b.h / 2;
      if (!cur) bounds.set(n.phase, { y0: topY, y1: botY });
      else {
        cur.y0 = Math.min(cur.y0, topY);
        cur.y1 = Math.max(cur.y1, botY);
      }
    }
    bandList = phases.flatMap((p) => {
      const b = bounds.get(p.id);
      if (!b) return [];
      const y = Math.max(4, b.y0 - 82);
      return [{ id: p.id, y, h: b.y1 - y + 22, headerH: 64 }];
    });
  }

  const padX = 12;
  const bandW = Math.max(420, l.w - padX * 2);
  let idx = 0;
  for (const band of bandList) {
    const p = phaseById.get(band.id);
    if (!p) continue;
    const parity = idx % 2 === 0 ? "even" : "odd";
    const statusCls =
      p.done === p.total
        ? " all-done"
        : p.active > 0 || p.verifying > 0 || p.verified > 0
          ? " has-live"
          : "";

    const rect = svgEl("rect", {
      x: String(padX),
      y: String(band.y),
      width: String(bandW),
      height: String(band.h),
      rx: "16",
      class: `phase-band ${parity}${statusCls}`,
    });

    const hdrH = band.headerH;
    const hdrGroup = svgEl("g", {
      class: `phase-band-hdr-group${phaseFilter === p.id ? " active-filter" : ""}`,
      "data-band-phase": p.id,
    });
    const hdrTitle = svgEl("title");
    hdrTitle.textContent = `Click to filter & focus phase ${p.id} · ${p.name}`;
    const hdrBg = svgEl("rect", {
      x: String(padX + 1),
      y: String(band.y + 1),
      width: String(bandW - 2),
      height: String(hdrH),
      rx: "15",
      class: `phase-band-hdr ${parity}${statusCls}`,
      "data-band-phase": p.id,
    });

    const sep = svgEl("line", {
      x1: String(padX + 1),
      y1: String(band.y + hdrH),
      x2: String(padX + bandW - 1),
      y2: String(band.y + hdrH),
      class: `phase-band-sep${statusCls}`,
    });

    const badgeW = Math.max(78, p.id.length * 22 + 28);
    const badgeH = 44;
    const badgeX = padX + 18;
    const badgeY = band.y + Math.round((hdrH - badgeH) / 2);
    const badgeBg = svgEl("rect", {
      x: String(badgeX),
      y: String(badgeY),
      width: String(badgeW),
      height: String(badgeH),
      rx: "10",
      class: `phase-badge-bg${statusCls}`,
    });
    const badgeTxt = svgEl("text", {
      x: String(badgeX + badgeW / 2),
      y: String(band.y + Math.round(hdrH / 2) + 11),
      "text-anchor": "middle",
      class: `phase-badge-text${statusCls ? " on-accent" : ""}`,
    });
    badgeTxt.textContent = p.id;

    const compactHdr = bandW < 1150;
    const titleX = badgeX + badgeW + 20;
    const titleTxt = svgEl("text", {
      x: String(titleX),
      y: String(compactHdr ? band.y + 31 : band.y + Math.round(hdrH / 2) + 11),
      class: compactHdr ? "phase-band-title compact" : "phase-band-title",
    });
    titleTxt.textContent = p.name;

    const countsTxt: string[] = [`${p.done}/${p.total} done`];
    if (p.verified > 0) countsTxt.push(`${p.verified} verified`);
    if (p.verifying > 0) countsTxt.push(`${p.verifying} verifying`);
    if (p.active > 0) countsTxt.push(`${p.active} active`);
    if (p.ready > 0) countsTxt.push(`${p.ready} ready`);
    if (p.blocked > 0) countsTxt.push(`${p.blocked} blocked`);
    const metaTxt = svgEl("text", {
      x: String(compactHdr ? titleX : padX + bandW - 24),
      y: String(compactHdr ? band.y + 57 : band.y + Math.round(hdrH / 2) + 9),
      "text-anchor": compactHdr ? "start" : "end",
      class: `phase-band-meta${compactHdr ? " compact" : ""}${statusCls}`,
    });
    metaTxt.textContent = countsTxt.join(compactHdr ? " · " : "  ·  ");

    hdrGroup.append(hdrTitle, hdrBg, badgeBg, badgeTxt, titleTxt, metaTxt);
    bandLayer.append(rect, hdrGroup, sep);
    idx++;
  }
}

function draw(l: Layout, s: State): void {
  drawnKey = l.key;
  extent = { w: l.w, h: l.h };
  positions = new Map(Object.entries(l.boxes));
  svg.setAttribute("width", String(extent.w));
  svg.setAttribute("height", String(extent.h));
  nodeLayer.style.width = `${extent.w}px`;
  nodeLayer.style.height = `${extent.h}px`;

  svg.replaceChildren();
  const defs = svgEl("defs");
  defs.append(
    makeMarker("arrow-default", "arrow-fill default", 20, 16),
    makeMarker("arrow-met", "arrow-fill met", 20, 16),
    makeMarker("arrow-up", "arrow-fill up", 24, 18),
    makeMarker("arrow-down", "arrow-fill down", 24, 18),
  );
  svg.append(defs, bandLayer, edgeLayer);
  drawBands(l, s);

  edgeLayer.replaceChildren();
  const stateOf = new Map(s.nodes.map((n) => [n.id, n.state]));
  for (const e of l.edges) {
    if (e.points.length < 2) continue;
    const path = svgEl("path", { d: smoothPath(e.points) });
    path.dataset.from = e.from;
    path.dataset.to = e.to;
    const met = stateOf.get(e.from) === "done";
    const fromNode = nodeById.get(e.from);
    const toNode = nodeById.get(e.to);
    const pinned = Boolean(fromNode?.gate || toNode?.pinnedNeeds?.includes(e.from));
    path.setAttribute("class", `edge${met ? " met" : ""}${pinned ? " pinned" : ""}`);
    path.setAttribute("marker-end", met ? "url(#arrow-met)" : "url(#arrow-default)");
    edgeLayer.append(path);
  }
  applyHighlightAndFilters();
}

function applySubHighlight(): void {
  const focusSub = hoveredSub ?? selectedSub;
  const q = search.value.trim().toLowerCase();

  for (const [parentId, card] of cards) {
    const parent = nodeById.get(parentId);
    if (!parent || parent.subnodes.length === 0) continue;
    const subElems = card.querySelectorAll<HTMLElement>(".subnode");
    const subEdgeElems = card.querySelectorAll<SVGPathElement>(".sub-edge");
    if (subElems.length === 0) continue;

    const activeInThis = focusSub !== null && focusSub.parent === parentId ? focusSub.id : null;
    const upSubs = activeInThis ? subAncestorsOf(parent, activeInThis) : null;
    const downSubs = activeInThis ? subDescendantsOf(parent, activeInThis) : null;
    const subById = new Map(parent.subnodes.map((s) => [s.id, s]));

    for (const elSub of subElems) {
      const sid = elSub.dataset.subid ?? "";
      const sn = subById.get(sid);
      const isSelected = selectedSub !== null && selectedSub.parent === parentId && selectedSub.id === sid;
      const isFocus = activeInThis === sid;
      const isUp = upSubs !== null && upSubs.has(sid);
      const isDown = downSubs !== null && downSubs.has(sid);
      const isFound = q !== "" && sn !== undefined && subMatchesQuery(sn, q);
      const dim = activeInThis !== null && !isFocus && !isUp && !isDown;
      elSub.classList.toggle("sub-selected", isSelected);
      elSub.classList.toggle("sub-focus", isFocus);
      elSub.classList.toggle("sub-rel-up", isUp);
      elSub.classList.toggle("sub-rel-down", isDown);
      elSub.classList.toggle("sub-found", isFound);
      elSub.classList.toggle("sub-dim", dim);
    }

    const prefix = `sa-${parentId}`;
    for (const p of subEdgeElems) {
      const from = p.dataset.from ?? "";
      const to = p.dataset.to ?? "";
      const met = subById.get(from)?.state === "done";
      let isUpEdge = false;
      let isDownEdge = false;
      if (activeInThis !== null && upSubs && downSubs) {
        if ((to === activeInThis || upSubs.has(to)) && upSubs.has(from)) isUpEdge = true;
        else if ((from === activeInThis || downSubs.has(from)) && downSubs.has(to)) isDownEdge = true;
      }
      const dim = activeInThis !== null && !isUpEdge && !isDownEdge;
      p.classList.toggle("met", met);
      p.classList.toggle("sub-lit-up", isUpEdge);
      p.classList.toggle("sub-lit-down", isDownEdge);
      p.classList.toggle("sub-dim", dim);
      if (isUpEdge) p.setAttribute("marker-end", `url(#${prefix}-up)`);
      else if (isDownEdge) p.setAttribute("marker-end", `url(#${prefix}-down)`);
      else p.setAttribute("marker-end", met ? `url(#${prefix}-met)` : `url(#${prefix}-default)`);
    }
  }
}

function applyHighlightAndFilters(): void {
  const focus = hoveredSub?.parent ?? hovered ?? selectedSub?.parent ?? selected;
  const upNodes = focus ? ancestorsOf(focus) : null;
  const downNodes = focus ? descendantsOf(focus) : null;
  const q = search.value.trim().toLowerCase();
  const hasFilter = phaseFilter !== null || statusFilter !== null || q !== "";

  for (const [id, card] of cards) {
    const n = nodeById.get(id);
    if (!n) continue;
    const matched = !hasFilter || matchesFilter(n, q);
    const found = q !== "" && matched;
    const isFocus = focus === id;
    const isUp = upNodes !== null && upNodes.has(id);
    const isDown = downNodes !== null && downNodes.has(id);
    const dimByFocus = focus !== null && !isFocus && !isUp && !isDown;
    const dimByFilter = hasFilter && !matched;
    card.classList.toggle("found", found);
    card.classList.toggle("rel-up", isUp);
    card.classList.toggle("rel-down", isDown);
    card.classList.toggle("dim", dimByFocus || dimByFilter);
  }

  for (const p of edgeLayer.querySelectorAll<SVGPathElement>("path")) {
    const from = p.dataset.from ?? "";
    const to = p.dataset.to ?? "";
    const fromNode = nodeById.get(from);
    const toNode = nodeById.get(to);
    const met = fromNode?.state === "done";

    let isUpEdge = false;
    let isDownEdge = false;
    let isDirect = false;
    if (focus !== null && upNodes && downNodes) {
      if ((to === focus || upNodes.has(to)) && upNodes.has(from)) {
        isUpEdge = true;
        isDirect = to === focus;
      } else if ((from === focus || downNodes.has(from)) && downNodes.has(to)) {
        isDownEdge = true;
        isDirect = from === focus;
      }
    }

    const filterDim =
      hasFilter && fromNode && toNode && !matchesFilter(fromNode, q) && !matchesFilter(toNode, q);
    const focusDim = focus !== null && !isUpEdge && !isDownEdge;

    p.classList.toggle("met", met);
    p.classList.toggle("lit-up", isUpEdge);
    p.classList.toggle("lit-down", isDownEdge);
    p.classList.toggle("lit-direct", isDirect);
    p.classList.toggle("dim", focusDim || Boolean(filterDim));
    if (isUpEdge) p.setAttribute("marker-end", "url(#arrow-up)");
    else if (isDownEdge) p.setAttribute("marker-end", "url(#arrow-down)");
    else p.setAttribute("marker-end", met ? "url(#arrow-met)" : "url(#arrow-default)");
  }

  applySubHighlight();
}

function stat(parent: HTMLElement, label: string, value: string, cls = ""): HTMLElement {
  const box = el("div", `stat ${cls}`);
  box.append(el("b", "", value), el("span", "", label));
  parent.append(box);
  return box;
}

function fillHeaderRow(n: Node): HTMLElement {
  const head = el("div", "head");
  head.append(el("span", "code", n.id));
  if (n.size) head.append(el("span", "size", n.size));
  if (n.hard) {
    const hard = el("span", "hard", "hard");
    hard.title = "Hard: requires careful design and verification";
    head.append(hard);
  }
  if (n.gate) {
    const gate = el("span", "gate", "gate");
    gate.title = "Gate / approval node — direct edges to this node are preserved under transitive reduction";
    head.append(gate);
  }
  if (n.negativeControl) {
    const neg = el("span", "neg-ctrl-pill", "neg-ctrl");
    neg.title = `Negative control (must fail): ${n.negativeControl}`;
    head.append(neg);
  }
  if (n.subnodes.length > 0) {
    const doneSubs = n.subnodes.filter((s) => s.state === "done").length;
    const pill = el("span", "sub-count", `${doneSubs}/${n.subnodes.length} mods`);
    pill.title = `${doneSubs} of ${n.subnodes.length} internal modules done`;
    head.append(pill);
  }
  if (n.state === "verified") {
    const badge = el("span", "owner-pill verified", "verified");
    badge.title = "Passed verification and queued for batched wave commit";
    head.append(badge);
  } else if (n.owner && n.state !== "done") {
    head.append(el("span", `owner-pill ${n.state}`, `@${n.owner}`));
  } else if (n.state === "active" || n.state === "verifying") {
    head.append(el("span", `owner-pill ${n.state}`, STATE_LABELS[n.state]));
  } else if (n.ready) {
    head.append(el("span", "owner-pill ready", "ready"));
  }
  return head;
}

function fill(card: HTMLElement, n: Node, sublayout?: SubLayout): void {
  const head = fillHeaderRow(n);
  const body = el("div", "card-desc", n.cleanTitle || n.short);

  if (showSubDags && sublayout && n.subnodes.length > 0) {
    const hdr = el("div", "node-header");
    hdr.style.height = `${sublayout.headerH}px`;
    hdr.append(head, body);

    const vp = el("div", "sub-viewport");
    vp.style.width = `${sublayout.w}px`;
    vp.style.height = `${sublayout.h}px`;
    vp.style.margin = `${sublayout.padTop}px ${sublayout.padX}px ${sublayout.padBot}px`;

    const subSvg = svgEl("svg", {
      class: "sub-svg",
      width: String(sublayout.w),
      height: String(sublayout.h),
    });
    const prefix = `sa-${n.id}`;
    const defs = svgEl("defs");
    defs.append(
      makeMarker(`${prefix}-default`, "arrow-fill default", 10, 8),
      makeMarker(`${prefix}-met`, "arrow-fill met", 10, 8),
      makeMarker(`${prefix}-up`, "arrow-fill up", 11, 9),
      makeMarker(`${prefix}-down`, "arrow-fill down", 11, 9),
    );
    subSvg.append(defs);

    const subById = new Map(n.subnodes.map((s) => [s.id, s]));
    for (const e of sublayout.edges) {
      if (e.points.length < 2) continue;
      const met = subById.get(e.from)?.state === "done";
      const pinned = Boolean(subById.get(e.to)?.pinnedNeeds?.includes(e.from));
      const path = svgEl("path", {
        d: smoothPath(e.points),
        class: `sub-edge${met ? " met" : ""}${pinned ? " pinned" : ""}`,
        "marker-end": met ? `url(#${prefix}-met)` : `url(#${prefix}-default)`,
      });
      path.dataset.from = e.from;
      path.dataset.to = e.to;
      subSvg.append(path);
    }

    const subNodesEl = el("div", "sub-nodes");
    for (const sn of n.subnodes) {
      const sb = sublayout.boxes[sn.id];
      if (!sb) continue;
      const snEl = el("div", `subnode ${sn.state}${sn.ready ? " ready" : ""}`);
      snEl.dataset.parent = n.id;
      snEl.dataset.subid = sn.id;
      snEl.style.left = `${sb.x - sb.w / 2}px`;
      snEl.style.top = `${sb.y - sb.h / 2}px`;
      snEl.style.width = `${sb.w}px`;
      snEl.style.height = `${sb.h}px`;
      const stLabel = STATE_LABELS[effectiveStatus(sn)] ?? sn.state;
      snEl.title = `${n.id} / ${sn.id} [${stLabel}]${sn.owner ? ` (@${sn.owner})` : ""}\n${sn.cleanTitle}${sn.files.length ? `\nFiles: ${sn.files.join(", ")}` : ""}${sn.negativeControl ? `\nNegative control: ${sn.negativeControl}` : ""}`;

      const sHead = el("div", "sub-head");
      sHead.append(el("span", "sub-dot"), el("span", "sub-code", sn.id));
      const sDesc = el("div", "sub-desc", sn.cleanTitle || sn.short);
      snEl.append(sHead, sDesc);

      snEl.addEventListener("pointerenter", (ev) => {
        ev.stopPropagation();
        hoveredSub = { parent: n.id, id: sn.id };
        applyHighlightAndFilters();
      });
      snEl.addEventListener("pointerleave", (ev) => {
        ev.stopPropagation();
        if (hoveredSub && hoveredSub.parent === n.id && hoveredSub.id === sn.id) {
          hoveredSub = null;
          applyHighlightAndFilters();
        }
      });
      subNodesEl.append(snEl);
    }

    vp.append(subSvg, subNodesEl);
    card.replaceChildren(hdr, vp);
    return;
  }

  card.replaceChildren(head, body);
}

function topoOrderSubnodes(subnodes: SubNode[]): SubNode[] {
  if (subnodes.length <= 1) return [...subnodes];
  const idx = new Map(subnodes.map((s, i) => [s.id, i]));
  const indeg = new Map(subnodes.map((s) => [s.id, 0]));
  const adj = new Map<string, string[]>(subnodes.map((s) => [s.id, []]));
  const byId = new Map(subnodes.map((s) => [s.id, s]));
  for (const s of subnodes) {
    for (const need of s.needs) {
      if (!idx.has(need) || need === s.id) continue;
      adj.get(need)!.push(s.id);
      indeg.set(s.id, (indeg.get(s.id) ?? 0) + 1);
    }
  }
  const ready = subnodes.filter((s) => (indeg.get(s.id) ?? 0) === 0);
  const out: SubNode[] = [];
  while (ready.length > 0) {
    ready.sort((a, b) => (idx.get(a.id) ?? 0) - (idx.get(b.id) ?? 0));
    const cur = ready.shift()!;
    out.push(cur);
    for (const dep of adj.get(cur.id) ?? []) {
      const next = (indeg.get(dep) ?? 1) - 1;
      indeg.set(dep, next);
      if (next === 0) ready.push(byId.get(dep)!);
    }
  }
  if (out.length < subnodes.length) {
    const seen = new Set(out.map((s) => s.id));
    for (const s of subnodes) if (!seen.has(s.id)) out.push(s);
  }
  return out;
}

function phaseCellStatus(p: PhaseSummary): string {
  if (p.total > 0 && p.done === p.total) return "done";
  if (p.total > 0 && p.done + p.verified === p.total) return "verified";
  if (p.blocked > 0) return "blocked";
  if (p.active > 0) return "active";
  if (p.verifying > 0) return "verifying";
  if (p.verified > 0) return "verified";
  if (p.ready > 0) return "ready";
  return "unstarted";
}

function progressSummaryTooltip(label: string, p: ProgressCounts): string {
  const parts: string[] = [`${p.done} done`];
  if (p.verified > 0) parts.push(`${p.verified} verified`);
  if (p.verifying > 0) parts.push(`${p.verifying} verifying`);
  if (p.active > 0) parts.push(`${p.active} active`);
  if (p.ready > 0) parts.push(`${p.ready} ready`);
  if (p.blocked > 0) parts.push(`${p.blocked} blocked`);
  if (p.waiting > 0) parts.push(`${p.waiting} waiting`);
  if (p.deferred > 0) parts.push(`${p.deferred} deferred`);
  return `${label}: ${p.done + p.verified}/${p.total} completed (${parts.join(", ")})`;
}

function makeSummaryLabel(label: string, p: ProgressCounts): HTMLElement {
  const cell = el("div", "hier-summary");
  cell.append(
    el("span", "hier-summary-key", `${label}: `),
    el("b", "", `${p.done + p.verified}/${p.total}`),
  );
  cell.title = progressSummaryTooltip(label, p);
  return cell;
}

function renderHierarchyProgress(s: State): void {
  const sum = s.summary;
  waveBadge.textContent = sum.wave || "Live DAG";
  waveBadge.style.display = sum.wave ? "" : "none";

  if (s.problems.length > 0) {
    problemBtn.textContent = `${s.problems.length} DAG ${s.problems.length === 1 ? "problem" : "problems"}`;
    problemBtn.style.display = "";
  } else {
    problemBtn.style.display = "none";
  }

  hierProgress.replaceChildren();
  if (s.nodes.length === 0) return;

  const cmpGoals = (a: Node, b: Node) =>
    a.level - b.level || a.id.localeCompare(b.id, undefined, { numeric: true });

  const hasPhases = sum.phases.length > 0;
  const groups: { phase: PhaseSummary | null; goals: Node[] }[] = [];
  if (hasPhases) {
    for (const p of sum.phases) {
      const goals = s.nodes.filter((n) => n.phase === p.id).sort(cmpGoals);
      if (goals.length > 0) groups.push({ phase: p, goals });
    }
    const unphased = s.nodes.filter((n) => !n.phase).sort(cmpGoals);
    if (unphased.length > 0) groups.push({ phase: null, goals: unphased });
  } else {
    groups.push({ phase: null, goals: [...s.nodes].sort(cmpGoals) });
  }

  const slotsByGoal = new Map<string, number>();
  let totalSlots = 0;
  for (const grp of groups) {
    for (const g of grp.goals) {
      const slots = Math.max(1, g.subnodes.length);
      slotsByGoal.set(g.id, slots);
      totalSlots += slots;
    }
  }
  if (totalSlots === 0) return;

  const trackCols = `repeat(${totalSlots}, minmax(0, 1fr))`;

  // Row 1: Phases (spans across all child goals/tasks; click filters/focuses phase).
  if (hasPhases) {
    const phaseTrack = el("div", "hier-track phases");
    phaseTrack.style.gridTemplateColumns = trackCols;
    for (const grp of groups) {
      let phaseSlots = 0;
      let taskTotal = 0;
      let taskDoneVer = 0;
      for (const g of grp.goals) {
        phaseSlots += slotsByGoal.get(g.id) ?? 1;
        taskTotal += g.subnodes.length;
        for (const sn of g.subnodes) {
          if (sn.state === "done" || sn.state === "verified") taskDoneVer++;
        }
      }
      if (grp.phase) {
        const p = grp.phase;
        const st = phaseCellStatus(p);
        const btn = el(
          "button",
          `hier-cell phase ${st}${phaseFilter === p.id ? " active-filter" : ""}`,
          p.id,
        );
        btn.type = "button";
        btn.dataset.phase = p.id;
        btn.style.gridColumn = `span ${phaseSlots}`;
        const goalDoneVer = p.done + p.verified;
        const breakdown = p.verified > 0 ? ` (${p.done} done, ${p.verified} verified)` : "";
        btn.title = `${p.id} · ${p.name} — Goals: ${goalDoneVer}/${p.total}${breakdown}${taskTotal > 0 ? ` · Tasks: ${taskDoneVer}/${taskTotal}` : ""}`;
        btn.addEventListener("click", () => togglePhaseFilter(p.id));
        phaseTrack.append(btn);
      } else {
        const span = el("div", "hier-cell phase unstarted", "…");
        span.style.gridColumn = `span ${phaseSlots}`;
        span.title = `Ungrouped goals (${grp.goals.length})`;
        phaseTrack.append(span);
      }
    }
    const phasesProg: ProgressCounts = sum.phasesProgress ?? {
      total: sum.phases.length,
      done: sum.phases.filter((p) => p.total > 0 && p.done === p.total).length,
      verified: sum.phases.filter((p) => p.total > 0 && p.done < p.total && p.done + p.verified === p.total).length,
      verifying: sum.phases.filter((p) => p.verifying > 0).length,
      active: sum.phases.filter((p) => p.active > 0).length,
      ready: sum.phases.filter((p) => p.ready > 0).length,
      waiting: 0,
      deferred: 0,
      blocked: sum.phases.filter((p) => p.blocked > 0).length,
    };
    hierProgress.append(phaseTrack, makeSummaryLabel("Phases", phasesProg));
  }

  // Row 2: Goals (each goal spans across its sub-tasks below; click selects & pans).
  const goalTrack = el("div", "hier-track goals");
  goalTrack.style.gridTemplateColumns = trackCols;
  for (const grp of groups) {
    for (const g of grp.goals) {
      const slots = slotsByGoal.get(g.id) ?? 1;
      const st = effectiveStatus(g);
      const cell = el("button", `hier-cell goal ${st}${selected === g.id ? " selected" : ""}`);
      cell.type = "button";
      cell.dataset.id = g.id;
      cell.style.gridColumn = `span ${slots}`;
      const stLabel = STATE_LABELS[st] ?? st;
      const ownerPart = g.owner && g.state !== "done" && g.state !== "verified" ? ` (@${g.owner})` : "";
      const taskDoneVer = g.subnodes.filter((sn) => sn.state === "done" || sn.state === "verified").length;
      const taskPart = g.subnodes.length > 0 ? ` — ${taskDoneVer}/${g.subnodes.length} tasks` : "";
      cell.title = `${g.id}: ${g.cleanTitle || g.title} [${stLabel}]${ownerPart}${taskPart}`;
      cell.setAttribute("aria-label", cell.title);
      cell.addEventListener("click", () => {
        select(g.id);
        fit([g.id, ...g.needs, ...g.dependents], 1.0);
      });
      goalTrack.append(cell);
    }
  }
  const goalsProg: ProgressCounts = sum.goals ?? {
    total: sum.total,
    done: sum.done,
    verified: sum.verified,
    verifying: sum.verifying,
    active: sum.active,
    ready: sum.ready,
    waiting: sum.waiting,
    deferred: sum.deferred,
    blocked: sum.blocked,
  };
  hierProgress.append(goalTrack, makeSummaryLabel("Goals", goalsProg));

  // Row 3: Tasks (uniform 1/N width; goals without sub-tasks get 1 slot to stay aligned).
  const tasksProg: ProgressCounts = sum.tasks ?? {
    total: sum.subnodeTotal,
    done: sum.subnodeDone,
    verified: 0,
    verifying: 0,
    active: 0,
    ready: 0,
    waiting: Math.max(0, sum.subnodeTotal - sum.subnodeDone),
    deferred: 0,
    blocked: 0,
  };
  if (tasksProg.total > 0) {
    const taskTrack = el("div", "hier-track tasks");
    taskTrack.style.gridTemplateColumns = trackCols;
    for (const grp of groups) {
      for (const g of grp.goals) {
        const parentActionable =
          g.state === "done" ||
          g.state === "verified" ||
          g.state === "verifying" ||
          g.state === "active" ||
          g.ready;
        if (g.subnodes.length === 0) {
          const st = effectiveStatus(g);
          const cell = el("button", `hier-cell task placeholder ${st}`);
          cell.type = "button";
          cell.dataset.parent = g.id;
          cell.style.gridColumn = "span 1";
          const stLabel = STATE_LABELS[st] ?? st;
          cell.title = `${g.id}: ${g.cleanTitle || g.title} [${stLabel}]`;
          cell.setAttribute("aria-label", cell.title);
          cell.addEventListener("click", () => {
            select(g.id);
            focusTarget(g.id);
          });
          taskTrack.append(cell);
          continue;
        }
        const ordered = topoOrderSubnodes(g.subnodes);
        for (const sn of ordered) {
          const st = sn.state === "unstarted" ? (sn.ready && parentActionable ? "ready" : "unstarted") : sn.state;
          const cell = el("button", `hier-cell task ${st}`);
          cell.type = "button";
          cell.dataset.parent = g.id;
          cell.dataset.subid = sn.id;
          cell.style.gridColumn = "span 1";
          const stLabel = STATE_LABELS[st] ?? st;
          const ownerPart = sn.owner && sn.state !== "done" && sn.state !== "verified" ? ` (@${sn.owner})` : "";
          cell.title = `${g.id}/${sn.id}: ${sn.cleanTitle || sn.title} [${stLabel}]${ownerPart}`;
          cell.setAttribute("aria-label", cell.title);
          cell.addEventListener("click", () => {
            if (showSubDags) {
              selectSub(g.id, sn.id);
              focusTarget(g.id, sn.id);
            } else {
              select(g.id);
              focusTarget(g.id);
            }
          });
          taskTrack.append(cell);
        }
      }
    }
    hierProgress.append(taskTrack, makeSummaryLabel("Tasks", tasksProg));
  }
  updateFilterChips();
}

let lastStatusHtml: string | null | undefined = undefined;
function renderStatusBox(s: State): void {
  const html = s.statusHtml ?? null;
  if (html === lastStatusHtml) return;
  lastStatusHtml = html;
  if (!html) {
    statusBox.replaceChildren();
    return;
  }
  const card = el("div", "status-card md-content");
  card.innerHTML = html;
  statusBox.replaceChildren(el("h2", "", "Status"), card);
}

function compareCompleted(a: Node, b: Node): number {
  const ta = a.completedAt ? Date.parse(a.completedAt) : NaN;
  const tb = b.completedAt ? Date.parse(b.completedAt) : NaN;
  const aHas = Number.isFinite(ta);
  const bHas = Number.isFinite(tb);
  if (aHas && bHas && ta !== tb) return tb - ta;
  if (aHas !== bHas) return aHas ? -1 : 1;
  if (a.completionOrder !== null && b.completionOrder !== null && a.completionOrder !== b.completionOrder) {
    return b.completionOrder - a.completionOrder;
  }
  if ((a.completionOrder !== null) !== (b.completionOrder !== null)) {
    return a.completionOrder !== null ? -1 : 1;
  }
  if (a.level !== b.level) return b.level - a.level;
  return b.id.localeCompare(a.id, undefined, { numeric: true });
}

function formatCompletedAt(iso: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

function renderLiveQueue(s: State): void {
  const prevScroll = queueBox.scrollTop;
  queueBox.replaceChildren(el("h2", "", "Live queue"));
  const completed = s.nodes.filter((n) => n.state === "done").sort(compareCompleted);
  const sections: [string, string, Node[]][] = [
    ["Active now", "active", s.nodes.filter((n) => n.state === "active")],
    ["Under verification", "verifying", s.nodes.filter((n) => n.state === "verifying")],
    ["Verified (queued to land)", "verified", s.nodes.filter((n) => n.state === "verified")],
    ["Ready next", "ready", s.nodes.filter((n) => n.ready)],
    ["Blocked", "blocked", s.nodes.filter((n) => n.state === "blocked")],
    ["Completed", "done", completed],
  ];
  for (const [heading, cls, items] of sections) {
    if (items.length === 0) continue;
    queueBox.append(el("div", `queue-head ${cls}`, `${heading} (${items.length})`));
    for (const n of items) {
      const isSelected = n.id === selected && !selectedSub;
      if (cls === "done") {
        const card = el("article", `queue-item done${isSelected ? " selected" : ""}`);
        card.setAttribute("role", "button");
        card.tabIndex = 0;
        const topLine = el("div", "queue-top");
        topLine.append(el("b", "", n.id));
        if (n.completedAt) {
          const ts = el("span", "queue-time", formatCompletedAt(n.completedAt));
          ts.title = n.completedAt;
          topLine.append(ts);
        }
        topLine.append(el("span", "queue-lvl", `L${n.level}`));
        card.append(topLine, el("div", "queue-desc", n.cleanTitle || n.short));
        if (n.completionHtml) {
          const note = el("div", "queue-completion md-content");
          note.innerHTML = n.completionHtml;
          card.append(note);
        }
        const activate = () => {
          select(n.id);
          fit([n.id, ...n.needs, ...n.dependents], 1.0);
        };
        card.addEventListener("click", (ev) => {
          const target = ev.target as HTMLElement | null;
          if (target?.closest("a")) return;
          if (window.getSelection()?.toString()) return;
          activate();
        });
        card.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            activate();
          }
        });
        queueBox.append(card);
        continue;
      }

      const row = el("button", `queue-item ${cls}${isSelected ? " selected" : ""}`);
      row.type = "button";
      const topLine = el("div", "queue-top");
      topLine.append(el("b", "", n.id));
      if (n.owner && n.state !== "verified") {
        topLine.append(el("span", "queue-owner", `@${n.owner}`));
      }
      topLine.append(el("span", "queue-lvl", `L${n.level}`));
      row.append(topLine, el("div", "queue-desc", n.cleanTitle || n.short));
      row.addEventListener("click", () => {
        select(n.id);
        fit([n.id, ...n.needs, ...n.dependents], 1.0);
      });
      queueBox.append(row);
    }
  }
  queueBox.scrollTop = prevScroll;
}

function render(s: State): void {
  current = s;
  pageTitle = s.title || "Project Plan DAG";
  document.title = pageTitle;
  nodeById = new Map(s.nodes.map((n) => [n.id, n]));
  const live = new Set(s.nodes.map((n) => n.id));
  for (const [id, card] of cards) {
    if (!live.has(id)) {
      card.remove();
      cards.delete(id);
      filledFrom.delete(id);
    }
  }
  for (const n of s.nodes) {
    let card = cards.get(n.id);
    if (!card) {
      card = el("article");
      card.dataset.id = n.id;
      card.addEventListener("pointerenter", () => {
        if (hovered !== n.id) {
          hovered = n.id;
          applyHighlightAndFilters();
        }
      });
      card.addEventListener("pointerleave", () => {
        if (hovered === n.id) hovered = null;
        if (hoveredSub && hoveredSub.parent === n.id) hoveredSub = null;
        applyHighlightAndFilters();
      });
      cards.set(n.id, card);
      nodeLayer.append(card);
    }
    const p = positions.get(n.id);
    card.style.display = p ? "" : "none";
    if (!p) continue;
    const sublayout = showSubDags ? lastLayout?.sublayouts?.[n.id] : undefined;
    const hasSub = Boolean(sublayout && n.subnodes.length > 0);
    card.className = `node ${n.state}${n.ready ? " ready" : ""}${hasSub ? " has-subdag" : ""}${n.id === selected && !selectedSub ? " selected" : ""}`;
    card.style.left = `${p.x - p.w / 2}px`;
    card.style.top = `${p.y - p.h / 2}px`;
    card.style.width = `${p.w}px`;
    card.style.height = `${p.h}px`;
    card.title = `${n.id}: ${n.title}${n.files.length ? `\nFiles: ${n.files.join(", ")}` : ""}`;
    const from = `${showSubDags ? "1" : "0"}|${drawnKey}|${JSON.stringify(n)}`;
    if (filledFrom.get(n.id) !== from) {
      fill(card, n, sublayout);
      filledFrom.set(n.id, from);
    }
  }
  fitAllBtn.disabled = positions.size === 0 || live.size === 0;
  focusActiveBtn.disabled = !activeTarget(s.nodes, positions, null);
  if (lastLayout) drawBands(lastLayout, s);
  applyHighlightAndFilters();

  if (!placed && positions.size > 0) {
    placed = true;
    fit(focusIds(), 0.95);
  }

  renderHierarchyProgress(s);

  const sum = s.summary;
  counts.replaceChildren();
  stat(counts, "done", `${sum.done}/${sum.total}`);
  stat(counts, "verified", String(sum.verified), sum.verified > 0 ? "verified" : "");
  stat(counts, "verifying", String(sum.verifying), sum.verifying > 0 ? "verify" : "");
  stat(counts, "active", String(sum.active), sum.active > 0 ? "warn" : "");
  stat(counts, "ready", String(sum.ready), sum.ready > 0 ? "ready" : "");
  stat(counts, "waiting", String(sum.waiting));
  if (sum.deferred > 0) stat(counts, "deferred", String(sum.deferred));
  if (sum.blocked > 0) stat(counts, "blocked", String(sum.blocked), "bad");

  machine.replaceChildren();
  if (s.machine.head) {
    const label = s.machine.branch ? `${s.machine.branch} / origin` : "HEAD / origin";
    stat(machine, label, `${s.machine.head}${s.machine.origin ? ` / ${s.machine.origin}` : ""}`);
    if (s.machine.ahead > 0) stat(machine, "ahead", String(s.machine.ahead));
  }
  if (s.machine.load) stat(machine, "load", s.machine.load);

  renderStatusBox(s);
  renderLiveQueue(s);
  if (selectedSub) showSubDetail(selectedSub.parent, selectedSub.id);
  else if (selected) showDetail(selected);
}

function makeJumpChip(id: string, badge?: string): HTMLButtonElement {
  const target = nodeById.get(id);
  const st = target ? effectiveStatus(target) : "unstarted";
  const b = el("button", `jump-chip ${st}`);
  b.type = "button";
  b.append(document.createTextNode(id));
  if (badge) b.append(el("span", "jump-pin", badge));
  if (target) {
    const note = badge ? ` [${badge}]` : "";
    b.title = `${target.cleanTitle || target.title}${note}`;
  }
  b.addEventListener("click", () => {
    select(id);
    const deps = target ? [...target.needs, ...target.dependents] : [];
    fit([id, ...deps], 1.0);
  });
  return b;
}

function makeSubJumpChip(parentId: string, sn: SubNode, badge?: string): HTMLButtonElement {
  const st = effectiveStatus(sn);
  const b = el("button", `jump-chip ${st}`);
  b.type = "button";
  b.append(document.createTextNode(sn.id));
  if (badge) b.append(el("span", "jump-pin", badge));
  b.title = `${sn.id}: ${sn.cleanTitle || sn.title}${badge ? ` [${badge}]` : ""}`;
  b.addEventListener("click", () => {
    selectSub(parentId, sn.id);
    fit([parentId], 1.15);
  });
  return b;
}

function makeDetailFocusBtn(goalId: string, taskId?: string): HTMLButtonElement {
  const btn = el("button", "detail-action", "Focus");
  btn.type = "button";
  btn.title = taskId ? `Center ${goalId}/${taskId} on canvas` : `Center ${goalId} on canvas`;
  btn.addEventListener("click", () => focusTarget(goalId, taskId));
  return btn;
}

function makeCopyIdBtn(text: string): HTMLButtonElement {
  const btn = el("button", "detail-action", "Copy ID");
  btn.type = "button";
  btn.title = `Copy "${text}" to clipboard`;
  btn.addEventListener("click", () => {
    const done = () => {
      btn.textContent = "Copied!";
      setTimeout(() => { btn.textContent = "Copy ID"; }, 1200);
    };
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(done).catch(() => {});
    }
  });
  return btn;
}

function makeDetailCloseBtn(): HTMLButtonElement {
  const closeBtn = el("button", "detail-close", "×");
  closeBtn.type = "button";
  closeBtn.title = "Close inspector (Esc)";
  closeBtn.setAttribute("aria-label", "Close inspector");
  closeBtn.addEventListener("click", () => select(null));
  return closeBtn;
}

function showProblems(): void {
  if (!current || current.problems.length === 0) return;
  selected = null;
  selectedSub = null;
  const heading = el("div", "detail-head");
  heading.append(el("h2", "", `Validation problems (${current.problems.length})`), makeDetailCloseBtn());
  detail.replaceChildren(heading);
  for (const p of current.problems) detail.append(el("div", "problem-item", p));
}

function showSubDetail(parentId: string, subId: string): void {
  const parent = nodeById.get(parentId);
  const sn = parent?.subnodes.find((s) => s.id === subId);
  if (!parent || !sn) {
    detail.replaceChildren();
    return;
  }

  const heading = el("div", "detail-head");
  const backBtn = el("button", "back-chip", `← ${parent.id}`);
  backBtn.type = "button";
  backBtn.title = `Back to parent ${parent.id}`;
  backBtn.addEventListener("click", () => select(parent.id));
  heading.append(backBtn, el("h2", "", sn.id));
  const stKey = effectiveStatus(sn);
  const actions = el("div", "detail-actions");
  actions.append(makeDetailFocusBtn(parent.id, sn.id), makeCopyIdBtn(`${parent.id}/${sn.id}`), makeDetailCloseBtn());
  heading.append(el("span", `chip ${stKey}`, STATE_LABELS[stKey] ?? stKey), actions);

  detail.replaceChildren(heading, el("p", "detail-title", sn.cleanTitle || sn.title));

  const facts = el("div", "stats");
  stat(facts, "parent", parent.id);
  stat(
    facts,
    "owner",
    sn.state === "verified"
      ? "queued to land"
      : sn.owner
        ? `@${sn.owner}`
        : parent.state !== "verified" && parent.owner
          ? `@${parent.owner}`
          : "none",
  );
  stat(facts, "needs", String(sn.needs.length));
  stat(facts, "unblocks", String(sn.dependents.length));
  detail.append(facts);

  if (sn.negativeControl) {
    const negRow = el("div", "detail-group");
    negRow.append(
      el("span", "group-label", "Negative control (must fail):"),
      el("div", "neg-ctrl-box", sn.negativeControl),
    );
    detail.append(negRow);
  }

  if (sn.files.length > 0) {
    const fRow = el("div", "detail-group");
    fRow.append(el("span", "group-label", "Files:"));
    const pills = el("div", "pill-list");
    for (const f of sn.files) pills.append(el("code", "file-pill", f));
    fRow.append(pills);
    detail.append(fRow);
  }
  const subMap = new Map(parent.subnodes.map((s) => [s.id, s]));
  if (sn.needs.length > 0) {
    const up = el("div", "detail-group");
    up.append(el("span", "group-label", `Intra-box prerequisites (${sn.needs.length}):`));
    const pills = el("div", "pill-list");
    const pinnedSet = new Set(sn.pinnedNeeds ?? []);
    for (const req of sn.needs) {
      const target = subMap.get(req);
      if (target) pills.append(makeSubJumpChip(parent.id, target, pinnedSet.has(req) ? "pinned" : undefined));
    }
    up.append(pills);
    detail.append(up);
  }
  if (sn.dependents.length > 0) {
    const down = el("div", "detail-group");
    down.append(el("span", "group-label", `Intra-box unblocks (${sn.dependents.length}):`));
    const pills = el("div", "pill-list");
    for (const dep of sn.dependents) {
      const target = subMap.get(dep);
      if (target) pills.append(makeSubJumpChip(parent.id, target));
    }
    down.append(pills);
    detail.append(down);
  }
}

function showDetail(id: string): void {
  const n = nodeById.get(id);
  if (!n) {
    detail.replaceChildren();
    return;
  }

  const heading = el("div", "detail-head");
  heading.append(el("h2", "", n.id));
  if (n.phase) {
    const pInfo = current?.summary.phases.find((p) => p.id === n.phase);
    heading.append(el("span", "phase-tag", pInfo ? `${pInfo.id} · ${pInfo.name}` : n.phase));
  }
  if (n.gate) {
    const gTag = el("span", "gate", "gate");
    gTag.title = "Gate / approval node — direct edges to this node are preserved under transitive reduction";
    heading.append(gTag);
  }
  const stKey = effectiveStatus(n);
  const actions = el("div", "detail-actions");
  actions.append(makeDetailFocusBtn(n.id), makeCopyIdBtn(n.id), makeDetailCloseBtn());
  heading.append(el("span", `chip ${stKey}`, STATE_LABELS[stKey] ?? stKey), actions);

  detail.replaceChildren(heading, el("p", "detail-title", n.cleanTitle || n.title));

  const facts = el("div", "stats");
  stat(facts, "level", `L${n.level}`);
  stat(facts, "size", n.size || "–");
  stat(facts, "owner", n.state === "verified" ? "queued to land" : n.owner ? `@${n.owner}` : "none");
  stat(facts, "hard", n.hard ? "yes" : "no", n.hard ? "bad" : "");
  detail.append(facts);

  if (n.negativeControl) {
    const negRow = el("div", "detail-group");
    negRow.append(
      el("span", "group-label", "Negative control (must fail):"),
      el("div", "neg-ctrl-box", n.negativeControl),
    );
    detail.append(negRow);
  }

  if (n.completedAt || n.completionHtml) {
    const cRow = el("div", "detail-group");
    const cHead = el("div", "detail-completion-head");
    cHead.append(el("span", "group-label", "Completion update:"));
    if (n.completedAt) {
      const ts = el("span", "queue-time", formatCompletedAt(n.completedAt));
      ts.title = n.completedAt;
      cHead.append(ts);
    }
    cRow.append(cHead);
    if (n.completionHtml) {
      const body = el("div", "detail-completion md-content");
      body.innerHTML = n.completionHtml;
      cRow.append(body);
    }
    detail.append(cRow);
  }

  if (n.files.length > 0) {
    const fRow = el("div", "detail-group");
    fRow.append(el("span", "group-label", "Files / modules:"));
    const pills = el("div", "pill-list");
    for (const f of n.files) pills.append(el("code", "file-pill", f));
    fRow.append(pills);
    detail.append(fRow);
  }
  if (n.subnodes.length > 0) {
    const mRow = el("div", "detail-group");
    const doneCount = n.subnodes.filter((s) => s.state === "done").length;
    mRow.append(el("span", "group-label", `Module sub-DAG (${doneCount}/${n.subnodes.length} done):`));
    const pills = el("div", "pill-list");
    for (const sn of n.subnodes) pills.append(makeSubJumpChip(n.id, sn));
    mRow.append(pills);
    detail.append(mRow);
  }
  if (n.needs.length > 0) {
    const up = el("div", "detail-group");
    up.append(el("span", "group-label", `Prerequisites (${n.needs.length}):`));
    const pills = el("div", "pill-list");
    const pinnedSet = new Set(n.pinnedNeeds ?? []);
    for (const req of n.needs) {
      const reqNode = nodeById.get(req);
      const badge = reqNode?.gate ? "gate" : pinnedSet.has(req) ? "pinned" : undefined;
      pills.append(makeJumpChip(req, badge));
    }
    up.append(pills);
    detail.append(up);
  }
  if (n.dependents.length > 0) {
    const down = el("div", "detail-group");
    down.append(el("span", "group-label", `Unblocks (${n.dependents.length}):`));
    const pills = el("div", "pill-list");
    for (const dep of n.dependents) pills.append(makeJumpChip(dep));
    down.append(pills);
    detail.append(down);
  }
}

function selectSub(parentId: string, subId: string): void {
  selected = parentId;
  selectedSub = { parent: parentId, id: subId };
  for (const [, card] of cards) card.classList.remove("selected");
  updateFilterChips();
  applyHighlightAndFilters();
  if (current) renderLiveQueue(current);
  showSubDetail(parentId, subId);
}

function select(id: string | null): void {
  selected = id;
  selectedSub = null;
  for (const [cid, card] of cards) card.classList.toggle("selected", cid === id);
  updateFilterChips();
  applyHighlightAndFilters();
  if (current) renderLiveQueue(current);
  if (id) showDetail(id);
  else detail.replaceChildren();
}

let lastGood = 0;
function lost(): void {
  titleEl.textContent =
    lastGood === 0 ? `${pageTitle}: no server` : `${pageTitle}: server lost ${duration(Date.now() - lastGood)} ago`;
  titleEl.classList.add("lost");
  liveDot.className = "live-dot lost";
  liveDot.title = "Disconnected from live server — reconnecting automatically";
}

let reading = false;
let again = false;
async function refresh(): Promise<void> {
  if (reading) {
    again = true;
    return;
  }
  reading = true;
  try {
    const res = await fetch("/api/state");
    if (!res.ok) throw new Error(String(res.status));
    const s = await res.json() as State;
    await relayout(s);
    render(s);
    lastGood = Date.now();
    titleEl.textContent = layoutNote ? `${pageTitle}: ${layoutNote}` : pageTitle;
    titleEl.classList.remove("lost");
    liveDot.className = "live-dot connected";
    liveDot.title = `Live sync active (updated ${new Date(lastGood).toLocaleTimeString()})`;
  } catch {
    lost();
  }
  reading = false;
  if (again) {
    again = false;
    void refresh();
  }
}

const events = new EventSource("/api/events");
events.addEventListener("open", () => void refresh());
events.addEventListener("message", () => {
  if (document.visibilityState === "visible") void refresh();
});
events.addEventListener("error", () => lost());
setInterval(() => {
  if (document.visibilityState === "visible") void refresh();
}, TICK_MS);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void refresh();
});
