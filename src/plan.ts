// Pure parser, validator, and summarizer for two-level plan_dag.md files
// (macro DAG + optional phase table + optional ## Status +
// nested module sub-DAGs + optional ## Completion log).

import { renderCompletionMarkdown, renderStatusMarkdown } from "./markdown.ts";

export type NodeState =
  | "unstarted"
  | "active"
  | "verifying"
  | "verified"
  | "done"
  | "waiting"
  | "blocked";

export interface PhaseDef {
  id: string;
  name: string;
}

export interface PlanRow {
  id: string;
  level: number;
  title: string;
  size: string;
  hard: boolean;
  needs: string[];
  pinnedNeeds: string[];
  files: string[];
  negativeControl: string | null;
}

export interface SubPlanRow {
  parent: string;
  id: string;
  title: string;
  needs: string[];
  pinnedNeeds: string[];
  files: string[];
  negativeControl: string | null;
}

export interface CompletionLogEntry {
  id: string;
  completedAt: string | null;
  rawTimestamp: string | null;
  invalidTimestamp: boolean;
  order: number;
  markdown: string | null;
}

export interface ViewSubNode {
  parent: string;
  id: string;
  title: string;
  cleanTitle: string;
  short: string;
  owner: string;
  files: string[];
  needs: string[];
  pinnedNeeds: string[];
  dependents: string[];
  negativeControl: string | null;
  state: NodeState;
  ready: boolean;
}

export interface SubEdge {
  from: string;
  to: string;
}

export interface ViewNode {
  id: string;
  level: number;
  title: string;
  cleanTitle: string;
  short: string;
  phase: string;
  owner: string;
  files: string[];
  size: string;
  hard: boolean;
  gate: boolean;
  needs: string[];
  pinnedNeeds: string[];
  dependents: string[];
  negativeControl: string | null;
  state: NodeState;
  ready: boolean;
  completedAt: string | null;
  completionOrder: number | null;
  completionMarkdown: string | null;
  completionHtml: string | null;
  subnodes: ViewSubNode[];
  subedges: SubEdge[];
}

export interface PhaseSummary {
  id: string;
  name: string;
  total: number;
  done: number;
  verified: number;
  verifying: number;
  active: number;
  ready: number;
  blocked: number;
}

export interface ProgressCounts {
  total: number;
  done: number;
  verified: number;
  verifying: number;
  active: number;
  ready: number;
  waiting: number;
  deferred: number;
  blocked: number;
}

export interface GraphSummary {
  total: number;
  done: number;
  verified: number;
  verifying: number;
  active: number;
  ready: number;
  waiting: number;
  deferred: number;
  blocked: number;
  subdagParents: number;
  subnodeTotal: number;
  subnodeDone: number;
  phasesProgress: ProgressCounts;
  goals: ProgressCounts;
  tasks: ProgressCounts;
  wave: string;
  phaseOrder: string[];
  phases: PhaseSummary[];
}

export interface PlanGraphState {
  title: string;
  statusMarkdown: string | null;
  statusHtml: string | null;
  summary: GraphSummary;
  nodes: ViewNode[];
  problems: string[];
}

export function splitUnescapedPipes(line: string): string[] {
  return line.split(/(?<!\\)\|/);
}

function parseNeedsCell(raw: string): { needs: string[]; pinnedNeeds: string[] } {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed.toLowerCase() === "none") {
    return { needs: [], pinnedNeeds: [] };
  }
  const needs: string[] = [];
  const pinnedNeeds: string[] = [];
  const seenNeeds = new Set<string>();
  const seenPinned = new Set<string>();
  for (const part of trimmed.split(/,\s*/)) {
    const token = part.trim();
    if (token === "") continue;
    const pinned = token.endsWith("!") && token.length > 1;
    const id = (pinned ? token.slice(0, -1) : token).trim();
    if (id === "") continue;
    if (!seenNeeds.has(id)) {
      seenNeeds.add(id);
      needs.push(id);
    }
    if (pinned && !seenPinned.has(id)) {
      seenPinned.add(id);
      pinnedNeeds.push(id);
    }
  }
  return { needs, pinnedNeeds };
}

function parseFilesCell(raw: string): string[] {
  const trimmed = raw.trim();
  if (trimmed === "") return [];
  return trimmed
    .split(",")
    .map((s) => s.trim().replaceAll("`", ""))
    .filter((s) => s !== "");
}

function isNegativeControlHeader(cell: string): boolean {
  const norm = cell.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  return (
    norm === "negative control" ||
    norm === "neg control" ||
    norm === "negcontrol" ||
    norm === "must fail" ||
    norm === "falsification" ||
    norm === "control"
  );
}

function parseNegativeControlCell(raw: string): string | null {
  const cleaned = raw.trim().replaceAll("\\|", "|");
  if (cleaned === "" || cleaned === "-" || cleaned === "–" || cleaned === "—" || cleaned.toLowerCase() === "none") {
    return null;
  }
  return cleaned;
}

export function parseTitle(markdown: string): string {
  const m = /^#\s+(.+)$/m.exec(markdown);
  return m ? m[1].trim() : "Project Plan DAG";
}

export function parseWaveHint(markdown: string): string {
  const m = /^Current wave:\s*(.+)$/m.exec(markdown);
  return m ? m[1].trim() : "";
}

// Parses optional `Gate nodes: P0-01, P0-02` (or singular `Gate node:`) header
// metadata lines outside fenced code blocks. Direct edges targeting a gate node
// are preserved under transitive reduction (Rule B) and phase-skipping checks (Rule A).
export function parseGateNodes(markdown: string): string[] {
  const lines = markdown.replaceAll("\r\n", "\n").split("\n");
  let fenceChar = "";
  let fenceLen = 0;
  const gates: string[] = [];
  const seen = new Set<string>();

  for (const line of lines) {
    if (fenceChar !== "") {
      const closeM = /^\s*(`{3,}|~{3,})\s*$/.exec(line);
      if (closeM && closeM[1][0] === fenceChar && closeM[1].length >= fenceLen) {
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }
    const openM = /^\s*(`{3,}|~{3,})/.exec(line);
    if (openM) {
      fenceChar = openM[1][0];
      fenceLen = openM[1].length;
      continue;
    }
    const m = /^Gate\s+nodes?:\s*(.+)$/i.exec(line);
    if (!m) continue;
    const raw = m[1].trim();
    if (raw === "" || raw.toLowerCase() === "none") continue;
    for (const part of raw.split(/,\s*/)) {
      const cleaned = stripBackticks(part).replace(/!$/, "").trim();
      if (cleaned !== "" && !seen.has(cleaned)) {
        seen.add(cleaned);
        gates.push(cleaned);
      }
    }
  }
  return gates;
}

// Extracts an optional top-level `## Status` section under the tracking
// document's normal `## ` heading structure. Any `# ` or `## ` heading outside
// a fenced code block terminates the section cleanly; `###` and deeper headings
// plus general Markdown are preserved.
export function parseStatusSection(markdown: string): string | null {
  const lines = markdown.replaceAll("\r\n", "\n").split("\n");
  let fenceChar = "";
  let fenceLen = 0;
  let start = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fenceChar !== "") {
      const closeM = /^\s*(`{3,}|~{3,})\s*$/.exec(line);
      if (closeM && closeM[1][0] === fenceChar && closeM[1].length >= fenceLen) {
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }
    const openM = /^\s*(`{3,}|~{3,})/.exec(line);
    if (openM) {
      fenceChar = openM[1][0];
      fenceLen = openM[1].length;
      continue;
    }
    if (/^##\s+Status\s*$/i.test(line)) {
      start = i + 1;
      break;
    }
  }
  if (start < 0) return null;

  fenceChar = "";
  fenceLen = 0;
  const body: string[] = [];
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    if (fenceChar !== "") {
      body.push(line);
      const closeM = /^\s*(`{3,}|~{3,})\s*$/.exec(line);
      if (closeM && closeM[1][0] === fenceChar && closeM[1].length >= fenceLen) {
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }
    const openM = /^\s*(`{3,}|~{3,})/.exec(line);
    if (openM) {
      fenceChar = openM[1][0];
      fenceLen = openM[1].length;
      body.push(line);
      continue;
    }
    if (/^#{1,2}(?:\s|$)/.test(line)) break;
    body.push(line);
  }

  const trimmed = body.join("\n").trim();
  return trimmed === "" ? null : trimmed;
}

const TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?\s*(Z|UTC|[+-]\d{2}:?\d{2})?)?$/i;

// Parses an ISO-like date or UTC/offset timestamp strictly, rejecting invalid
// calendar dates (such as Feb 30) and returning a canonical ISO string + epoch ms.
export function parseCompletionTimestamp(raw: string): { iso: string; ms: number } | null {
  let s = raw.trim();
  if (s.startsWith("`") && s.endsWith("`") && s.length >= 2) s = s.slice(1, -1).trim();
  const m = TIMESTAMP_RE.exec(s);
  if (!m) return null;

  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dateProbe = new Date(Date.UTC(year, month - 1, day));
  if (
    dateProbe.getUTCFullYear() !== year ||
    dateProbe.getUTCMonth() !== month - 1 ||
    dateProbe.getUTCDate() !== day
  ) {
    return null;
  }

  if (m[4] === undefined) {
    return { iso: `${m[1]}-${m[2]}-${m[3]}`, ms: Date.UTC(year, month - 1, day) };
  }

  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = m[6] !== undefined ? Number(m[6]) : 0;
  if (hour > 23 || minute > 59 || second > 59) return null;

  const msPart = m[7] !== undefined ? `.${m[7].padEnd(3, "0")}` : "";
  const tzRaw = (m[8] ?? "").trim().toUpperCase();
  let tz = "Z";
  if (tzRaw !== "" && tzRaw !== "Z" && tzRaw !== "UTC") {
    const compact = /^[+-]\d{4}$/.test(tzRaw);
    const tzNorm = compact ? `${tzRaw.slice(0, 3)}:${tzRaw.slice(3)}` : tzRaw;
    const offH = Number(tzNorm.slice(1, 3));
    const offM = Number(tzNorm.slice(4, 6));
    if (offH > 23 || offM > 59) return null;
    tz = tzNorm;
  }

  const isoInput = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${String(second).padStart(2, "0")}${msPart}${tz}`;
  const ms = Date.parse(isoInput);
  if (!Number.isFinite(ms)) return null;
  return { iso: new Date(ms).toISOString().replace(/\.000Z$/, "Z"), ms };
}

function stripBackticks(token: string): string {
  const t = token.trim();
  return t.startsWith("`") && t.endsWith("`") && t.length >= 2 ? t.slice(1, -1).trim() : t;
}

function parseCompletionHeader(rawHeader: string): { id: string; rawTimestamp: string | null } | null {
  const cleaned = rawHeader.trim().replace(/\s+#+\s*$/, "").trim();
  if (cleaned === "") return null;

  const parenM = /^(`?[^\s`]+`?)\s*\(([^)]+)\)\s*$/.exec(cleaned);
  if (parenM) {
    return { id: stripBackticks(parenM[1]), rawTimestamp: parenM[2].trim() };
  }

  const spacedSepM = /^(`?[^\s`]+`?)\s+(?:—|–|--|-|\|)\s+(.+)$/.exec(cleaned);
  if (spacedSepM) {
    return { id: stripBackticks(spacedSepM[1]), rawTimestamp: spacedSepM[2].trim() };
  }

  const tightSepM = /^(`?[^\s`—–|]+`?)\s*(?:—|–|\|)\s*(.+)$/.exec(cleaned);
  if (tightSepM) {
    return { id: stripBackticks(tightSepM[1]), rawTimestamp: tightSepM[2].trim() };
  }

  const bareM = /^(`?[^\s`]+`?)$/.exec(cleaned);
  if (bareM) {
    return { id: stripBackticks(bareM[1]), rawTimestamp: null };
  }

  const spaceM = /^(`?[^\s`]+`?)\s+(.+)$/.exec(cleaned);
  if (spaceM) {
    return { id: stripBackticks(spaceM[1]), rawTimestamp: spaceM[2].trim() };
  }

  return null;
}

// Parses an optional top-level `## Completion log` section containing
// `### <Id>` or `### <Id> — <ISO timestamp>` entries. Terminates on any `# `
// or `## ` heading outside a fenced code block; ignores hashes inside fences.
export function parseCompletionLog(markdown: string): CompletionLogEntry[] {
  const lines = markdown.replaceAll("\r\n", "\n").split("\n");
  let fenceChar = "";
  let fenceLen = 0;
  let start = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fenceChar !== "") {
      const closeM = /^\s*(`{3,}|~{3,})\s*$/.exec(line);
      if (closeM && closeM[1][0] === fenceChar && closeM[1].length >= fenceLen) {
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }
    const openM = /^\s*(`{3,}|~{3,})/.exec(line);
    if (openM) {
      fenceChar = openM[1][0];
      fenceLen = openM[1].length;
      continue;
    }
    if (/^##\s+Completion\s+log\s*$/i.test(line)) {
      start = i + 1;
      break;
    }
  }
  if (start < 0) return [];

  const entries: CompletionLogEntry[] = [];
  let cur: { id: string; rawTimestamp: string | null; body: string[] } | null = null;
  fenceChar = "";
  fenceLen = 0;

  const flush = () => {
    if (!cur) return;
    const trimmedBody = cur.body.join("\n").trim();
    const parsedTs = cur.rawTimestamp !== null ? parseCompletionTimestamp(cur.rawTimestamp) : null;
    entries.push({
      id: cur.id,
      completedAt: parsedTs ? parsedTs.iso : null,
      rawTimestamp: cur.rawTimestamp,
      invalidTimestamp: cur.rawTimestamp !== null && parsedTs === null,
      order: entries.length,
      markdown: trimmedBody === "" ? null : trimmedBody,
    });
    cur = null;
  };

  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    if (fenceChar !== "") {
      if (cur) cur.body.push(line);
      const closeM = /^\s*(`{3,}|~{3,})\s*$/.exec(line);
      if (closeM && closeM[1][0] === fenceChar && closeM[1].length >= fenceLen) {
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }
    const openM = /^\s*(`{3,}|~{3,})/.exec(line);
    if (openM) {
      fenceChar = openM[1][0];
      fenceLen = openM[1].length;
      if (cur) cur.body.push(line);
      continue;
    }
    if (/^#{1,2}(?:\s|$)/.test(line)) break;
    const h3 = /^###\s+(.+)$/.exec(line);
    if (h3) {
      flush();
      const hdr = parseCompletionHeader(h3[1]);
      if (hdr && hdr.id !== "") {
        cur = { id: hdr.id, rawTimestamp: hdr.rawTimestamp, body: [] };
      }
      continue;
    }
    if (cur) cur.body.push(line);
  }
  flush();
  return entries;
}

// Reverse-chronological comparator for Completed items:
// 1. Valid `completedAt` timestamps descending (newest first), ahead of untimestamped items;
// 2. Later entries in `## Completion log` (`completionOrder` descending), ahead of unlogged items;
// 3. Higher DAG `level` first;
// 4. Deterministic natural reverse ID tie-breaker.
export function compareCompletedNodes(
  a: Pick<ViewNode, "id" | "level" | "completedAt" | "completionOrder">,
  b: Pick<ViewNode, "id" | "level" | "completedAt" | "completionOrder">,
): number {
  const ta = a.completedAt !== null ? Date.parse(a.completedAt) : NaN;
  const tb = b.completedAt !== null ? Date.parse(b.completedAt) : NaN;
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

export function sortCompletedNodes<T extends Pick<ViewNode, "id" | "level" | "completedAt" | "completionOrder">>(
  nodes: readonly T[],
): T[] {
  return [...nodes].sort(compareCompletedNodes);
}

export function parseTitleStatus(title: string): {
  state: NodeState | null;
  owner: string;
  clean: string;
} {
  const m =
    /^(Done|Verified|Verifying|Active|Blocked|Waiting|Deferred)(?:\s*\[([^\]]+)\])?:\s*(.*)$/.exec(
      title.trim(),
    );
  if (m) {
    const kind = m[1];
    const owner = (m[2] ?? "").trim();
    const clean = m[3].trim();
    if (kind === "Done") return { state: "done", owner: "", clean };
    if (kind === "Verified") return { state: "verified", owner: "", clean };
    if (kind === "Verifying") return { state: "verifying", owner, clean };
    if (kind === "Active") return { state: "active", owner, clean };
    if (kind === "Blocked") return { state: "blocked", owner, clean };
    return { state: "waiting", owner, clean };
  }
  if (/^Done\b/.test(title.trim())) {
    return {
      state: "done",
      owner: "",
      clean: title.trim().replace(/^Done(?:\s*\([^)]*\))?:?\s*/, "").trim(),
    };
  }
  return { state: null, owner: "", clean: title.trim() };
}

export function shortLabel(title: string): string {
  const text = parseTitleStatus(title).clean.replaceAll("`", "");
  const head = text.split(/[:;(]| - /)[0].trim();
  const clause = head.includes(" ") ? head : text;
  if (clause.length <= 42) return clause;
  let out = "";
  for (const word of clause.split(" ")) {
    if ((out + " " + word).length > 40) break;
    out = out === "" ? word : out + " " + word;
  }
  return (out === "" ? clause.slice(0, 40) : out) + "…";
}

// Parses an optional `## Phases` (also accepting `## Layers` or legacy `## Rings`) Markdown table:
// `| Phase | Title |` (also accepts `Layer` or `Ring` as the first header cell).
export function parsePhases(markdown: string): PhaseDef[] {
  const lines = markdown.split("\n");
  const start = lines.findIndex((l) => /^##\s+(Phases|Layers|Rings)\b/i.test(l));
  if (start < 0) return [];
  const phases: PhaseDef[] = [];
  for (let i = start + 1; i < lines.length && !lines[i].startsWith("## "); i++) {
    const line = lines[i];
    if (!line.startsWith("|")) continue;
    const p = splitUnescapedPipes(line);
    if (p.length < 4) continue;
    const id = p[1].trim();
    const name = p.slice(2, p.length - 1).join("|").trim().replaceAll("\\|", "|");
    if (
      id === "" ||
      /^-+$/.test(id) ||
      /^(phase|layer|ring|id)$/i.test(id)
    ) {
      continue;
    }
    phases.push({ id, name: name || id });
  }
  return phases;
}

export function parsePlan(markdown: string): PlanRow[] {
  const lines = markdown.split("\n");
  const start = lines.findIndex((l) => l.startsWith("## Items by level"));
  if (start < 0) return [];
  const rows: PlanRow[] = [];
  let hasNegCol = false;
  let seenHeader = false;
  for (let i = start + 1; i < lines.length && !lines[i].startsWith("## "); i++) {
    const line = lines[i];
    if (!line.startsWith("|")) continue;
    const p = splitUnescapedPipes(line);
    const n = p.length;
    if (n < 9) continue;
    const firstCell = p[1].trim();
    if (!seenHeader && !/^-+$/.test(firstCell) && !/^\d+$/.test(firstCell)) {
      seenHeader = true;
      hasNegCol = n >= 10 && isNegativeControlHeader(p[n - 2]);
      continue;
    }
    const level = Number(firstCell);
    if (!Number.isInteger(level) || firstCell === "") continue;
    const useNeg = hasNegCol && n >= 10;
    const tail = useNeg ? 1 : 0;
    const parsedNeeds = parseNeedsCell(p[n - 3 - tail]);
    rows.push({
      id: p[2].trim(),
      level,
      title: p.slice(3, n - 5 - tail).join("|").trim().replaceAll("\\|", "|"),
      size: p[n - 5 - tail].trim(),
      hard: p[n - 4 - tail].trim().toLowerCase() === "yes",
      needs: parsedNeeds.needs,
      pinnedNeeds: parsedNeeds.pinnedNeeds,
      files: parseFilesCell(p[n - 2 - tail]),
      negativeControl: useNeg ? parseNegativeControlCell(p[n - 2]) : null,
    });
  }
  return rows;
}

export function parseSubPlan(markdown: string): SubPlanRow[] {
  const lines = markdown.split("\n");
  const start = lines.findIndex((l) => l.startsWith("## Module sub-DAGs"));
  if (start < 0) return [];
  const rows: SubPlanRow[] = [];
  let hasNegCol = false;
  let seenHeader = false;
  for (let i = start + 1; i < lines.length && !lines[i].startsWith("## "); i++) {
    const line = lines[i];
    if (!line.startsWith("|")) continue;
    const p = splitUnescapedPipes(line);
    const n = p.length;
    if (n < 7) continue;
    const parent = p[1].trim();
    const id = p[2].trim();
    if (!seenHeader && /^parent$/i.test(parent)) {
      seenHeader = true;
      hasNegCol = n >= 8 && isNegativeControlHeader(p[n - 2]);
      continue;
    }
    if (parent === "" || id === "" || /^parent$/i.test(parent) || /^-+$/.test(parent)) continue;
    const useNeg = hasNegCol && n >= 8;
    const tail = useNeg ? 1 : 0;
    const parsedNeeds = parseNeedsCell(p[n - 3 - tail]);
    rows.push({
      parent,
      id,
      title: p.slice(3, n - 3 - tail).join("|").trim().replaceAll("\\|", "|"),
      needs: parsedNeeds.needs,
      pinnedNeeds: parsedNeeds.pinnedNeeds,
      files: parseFilesCell(p[n - 2 - tail]),
      negativeControl: useNeg ? parseNegativeControlCell(p[n - 2]) : null,
    });
  }
  return rows;
}

// Resolves a macro node's phase ID. Checks declared `## Phases` prefixes
// longest-first so e.g. `P10-01` matches `P10` rather than `P1`, then falls
// back to generic ID prefixes such as `P0`, `R1`, `M2`, or `CORE`.
export function phaseOf(id: string, declaredPhases: readonly PhaseDef[] = []): string {
  if (declaredPhases.length > 0) {
    const sorted = [...declaredPhases].sort((a, b) => b.id.length - a.id.length);
    for (const p of sorted) {
      if (
        id === p.id ||
        id.startsWith(`${p.id}-`) ||
        id.startsWith(`${p.id}.`) ||
        id.startsWith(`${p.id}:`) ||
        id.startsWith(`${p.id}_`)
      ) {
        return p.id;
      }
    }
  }
  const alphaNum = /^([A-Za-z]+\d+)\b/.exec(id);
  if (alphaNum) return alphaNum[1];
  const alphaSep = /^([A-Za-z]+)[-_.:]/.exec(id);
  if (alphaSep) return alphaSep[1];
  return "";
}

function compareNaturalPhase(a: string, b: string): number {
  const ma = /^([A-Za-z]+)(\d+)$/.exec(a);
  const mb = /^([A-Za-z]+)(\d+)$/.exec(b);
  if (ma && mb && ma[1] === mb[1]) return Number(ma[2]) - Number(mb[2]);
  return a < b ? -1 : a > b ? 1 : 0;
}

// Detects cycles and redundant transitive edges (transitive reduction check).
// Direct edges explicitly pinned via `ID!` (`keepNeeds`) or pointing to a
// declared gate node (`globalKeepTargets`) are preserved without emitting
// `REDUNDANT NEED`, while cycles remain strictly forbidden.
export function shapeProblems(
  nodes: { id: string; needs: string[]; keepNeeds?: readonly string[] }[],
  globalKeepTargets: ReadonlySet<string> = new Set(),
): string[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const ancestors = new Map<string, Set<string>>();
  const onStack = new Set<string>();
  const pending: { id: string; next: number }[] = [];
  const problems: string[] = [];

  for (const root of nodes) {
    if (ancestors.has(root.id)) continue;
    pending.push({ id: root.id, next: 0 });
    onStack.add(root.id);
    while (pending.length > 0) {
      const top = pending[pending.length - 1];
      const needs = (byId.get(top.id)?.needs ?? []).filter((n) => byId.has(n));
      if (top.next < needs.length) {
        const need = needs[top.next++];
        if (onStack.has(need)) {
          const from = pending.findIndex((p) => p.id === need);
          problems.push(
            `CYCLE OF NEEDS: ${pending.slice(from).map((p) => p.id).join(" -> ")} -> ${need}`,
          );
        } else if (!ancestors.has(need)) {
          pending.push({ id: need, next: 0 });
          onStack.add(need);
        }
        continue;
      }
      const all = new Set<string>();
      for (const need of needs) {
        all.add(need);
        for (const a of ancestors.get(need) ?? []) all.add(a);
      }
      ancestors.set(top.id, all);
      onStack.delete(top.id);
      pending.pop();
    }
  }

  for (const n of nodes) {
    const needs = n.needs.filter((x) => byId.has(x));
    const keep = new Set(n.keepNeeds ?? []);
    for (const x of needs) {
      if (keep.has(x) || globalKeepTargets.has(x)) continue;
      const via = needs.find((y) => y !== x && ancestors.get(y)?.has(x));
      if (via !== undefined) {
        problems.push(
          `REDUNDANT NEED: ${n.id} needs ${x}, already implied through ${via}; remove the edge`,
        );
      }
    }
  }
  return problems;
}

export function buildPlanState(markdown: string, titleOverride = ""): PlanGraphState {
  const title = titleOverride.trim() || parseTitle(markdown);
  const waveHint = parseWaveHint(markdown);
  const statusMarkdown = parseStatusSection(markdown);
  const statusHtml = statusMarkdown !== null ? renderStatusMarkdown(statusMarkdown) : null;
  const declaredPhases = parsePhases(markdown);
  const declaredGates = parseGateNodes(markdown);
  const planRows = parsePlan(markdown);
  const subRows = parseSubPlan(markdown);
  const completionEntries = parseCompletionLog(markdown);
  const problems: string[] = [];

  const phaseNameById = new Map<string, string>();
  const declaredOrder: string[] = [];
  for (const p of declaredPhases) {
    if (phaseNameById.has(p.id)) {
      problems.push(`DUPLICATE PHASE: ${p.id}`);
      continue;
    }
    phaseNameById.set(p.id, p.name);
    declaredOrder.push(p.id);
  }

  const uniqueRows: PlanRow[] = [];
  const rowById = new Map<string, PlanRow>();
  for (const r of planRows) {
    if (rowById.has(r.id)) {
      problems.push(`DUPLICATE ID: ${r.id}`);
      continue;
    }
    rowById.set(r.id, r);
    uniqueRows.push(r);
  }

  const dependentsMap = new Map<string, string[]>();
  const statusById = new Map<string, NodeState>();
  const metaById = new Map<string, ReturnType<typeof parseTitleStatus>>();

  for (const r of uniqueRows) {
    const meta = parseTitleStatus(r.title);
    metaById.set(r.id, meta);
    statusById.set(r.id, meta.state ?? "unstarted");
  }

  for (const r of uniqueRows) {
    for (const need of r.needs) {
      if (need === r.id) {
        problems.push(`SELF NEED: ${r.id} -> ${r.id}`);
        continue;
      }
      if (!rowById.has(need)) {
        problems.push(`UNKNOWN NEED: ${r.id} needs unknown id ${need}`);
        continue;
      }
      let deps = dependentsMap.get(need);
      if (!deps) dependentsMap.set(need, (deps = []));
      deps.push(r.id);
    }
  }

  const gateSet = new Set<string>();
  for (const g of declaredGates) {
    if (!rowById.has(g)) {
      problems.push(`UNKNOWN GATE NODE: ${g} does not match any item in ## Items by level`);
      continue;
    }
    gateSet.add(g);
  }

  const validNeedsOf = (r: PlanRow) => r.needs.filter((n) => n !== r.id && rowById.has(n));
  const validPinnedOf = (r: PlanRow) => r.pinnedNeeds.filter((n) => n !== r.id && rowById.has(n));
  const macroShape = shapeProblems(
    uniqueRows.map((r) => ({ id: r.id, needs: validNeedsOf(r), keepNeeds: validPinnedOf(r) })),
    gateSet,
  );
  problems.push(...macroShape);

  // Flag macro edges that skip one or more intermediate declared phases
  // (exempting edges explicitly pinned with `!` or targeting a declared gate node).
  if (declaredOrder.length > 0) {
    const phaseIndex = new Map<string, number>();
    for (let i = 0; i < declaredOrder.length; i++) phaseIndex.set(declaredOrder[i], i);
    for (const r of uniqueRows) {
      const phaseB = phaseOf(r.id, declaredPhases);
      const idxB = phaseIndex.get(phaseB);
      if (idxB === undefined) continue;
      const pinned = new Set(validPinnedOf(r));
      for (const need of validNeedsOf(r)) {
        if (gateSet.has(need) || pinned.has(need)) continue;
        const phaseA = phaseOf(need, declaredPhases);
        const idxA = phaseIndex.get(phaseA);
        if (idxA !== undefined && idxB > idxA + 1) {
          const nextPhase = declaredOrder[idxA + 1];
          problems.push(
            `PHASE-SKIPPING NEED: ${r.id} (${phaseB}) needs ${need} (${phaseA}), skipping intermediate phase(s); funnel ${need} into an upper-bound task in ${nextPhase} and simplify transitive edges`,
          );
        }
      }
    }
  }

  // Check exact longest-path level monotonicity and Done/Verified consistency.
  const hasMacroCycle = macroShape.some((p) => p.startsWith("CYCLE OF NEEDS:"));
  if (!hasMacroCycle) {
    for (const r of uniqueRows) {
      const valid = validNeedsOf(r);
      const expectedLevel =
        valid.length === 0 ? 0 : Math.max(...valid.map((n) => rowById.get(n)!.level + 1));
      if (r.level !== expectedLevel) {
        problems.push(
          `LEVEL MISMATCH: ${r.id} has level ${r.level}, expected ${expectedLevel} from its needs`,
        );
      }
      const st = statusById.get(r.id)!;
      if (st === "done") {
        for (const need of valid) {
          if (statusById.get(need) !== "done") {
            problems.push(`DONE BEFORE NEED: ${r.id} is Done but ${need} is not Done`);
          }
        }
      } else if (st === "verified") {
        for (const need of valid) {
          const ns = statusById.get(need);
          if (ns !== "done" && ns !== "verified") {
            problems.push(`VERIFIED BEFORE NEED: ${r.id} is Verified but ${need} is ${ns}`);
          }
        }
      }
    }
  }

  const nodes: ViewNode[] = uniqueRows.map((r) => {
    const meta = metaById.get(r.id)!;
    const state = statusById.get(r.id)!;
    const validNeeds = validNeedsOf(r);
    return {
      id: r.id,
      level: r.level,
      title: r.title,
      cleanTitle: meta.clean,
      short: shortLabel(r.title),
      phase: phaseOf(r.id, declaredPhases),
      owner: meta.owner,
      files: r.files,
      size: r.size,
      hard: r.hard,
      gate: gateSet.has(r.id),
      needs: validNeeds,
      pinnedNeeds: validPinnedOf(r),
      dependents: dependentsMap.get(r.id) ?? [],
      negativeControl: r.negativeControl,
      state,
      ready: state === "unstarted" && validNeeds.every((n) => statusById.get(n) === "done"),
      completedAt: null,
      completionOrder: null,
      completionMarkdown: null,
      completionHtml: null,
      subnodes: [],
      subedges: [],
    };
  });

  // Validate and attach optional `## Completion log` entries.
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const seenCompletion = new Set<string>();
  for (const entry of completionEntries) {
    const target = nodeMap.get(entry.id);
    if (!target) {
      problems.push(`COMPLETION LOG UNKNOWN ID: ${entry.id} does not match any item in ## Items by level`);
      continue;
    }
    if (seenCompletion.has(entry.id)) {
      problems.push(`COMPLETION LOG DUPLICATE ID: ${entry.id}`);
      continue;
    }
    seenCompletion.add(entry.id);
    if (entry.invalidTimestamp && entry.rawTimestamp !== null) {
      problems.push(
        `COMPLETION LOG INVALID TIMESTAMP: ${entry.id} has invalid timestamp "${entry.rawTimestamp}"`,
      );
    }
    target.completedAt = entry.completedAt;
    target.completionOrder = entry.order;
    target.completionMarkdown = entry.markdown;
    target.completionHtml = entry.markdown !== null ? renderCompletionMarkdown(entry.markdown) : null;
  }

  // Validate and attach intra-parent code-module sub-DAGs.
  const subByParent = new Map<string, SubPlanRow[]>();
  const seenSub = new Set<string>();
  for (const sub of subRows) {
    if (!nodeMap.has(sub.parent)) {
      problems.push(
        `SUBDAG UNKNOWN PARENT: ${sub.parent}/${sub.id} references unknown parent ${sub.parent}`,
      );
      continue;
    }
    const key = `${sub.parent}\0${sub.id}`;
    if (seenSub.has(key)) {
      problems.push(`SUBDAG DUPLICATE ID: ${sub.parent}/${sub.id}`);
      continue;
    }
    seenSub.add(key);
    let list = subByParent.get(sub.parent);
    if (!list) subByParent.set(sub.parent, (list = []));
    list.push(sub);
  }

  for (const [parentId, list] of subByParent) {
    const parentNode = nodeMap.get(parentId)!;
    const subIds = new Set(list.map((s) => s.id));
    const subState = new Map<string, NodeState>();
    const subMeta = new Map<string, ReturnType<typeof parseTitleStatus>>();
    const subDependents = new Map<string, string[]>();
    const subedges: SubEdge[] = [];

    for (const s of list) {
      const meta = parseTitleStatus(s.title);
      subMeta.set(s.id, meta);
      subState.set(s.id, meta.state ?? "unstarted");
    }
    for (const s of list) {
      for (const need of s.needs) {
        if (need === s.id) {
          problems.push(`SUBDAG CYCLE (${parentId}): ${s.id} -> ${s.id}`);
          continue;
        }
        if (!subIds.has(need)) {
          problems.push(
            `SUBDAG UNKNOWN NEED (${parentId}): ${s.id} needs unknown sub-node ${need}`,
          );
          continue;
        }
        let deps = subDependents.get(need);
        if (!deps) subDependents.set(need, (deps = []));
        deps.push(s.id);
        subedges.push({ from: need, to: s.id });
      }
    }
    const localShape = shapeProblems(
      list.map((s) => ({
        id: s.id,
        needs: s.needs.filter((need) => need !== s.id && subIds.has(need)),
        keepNeeds: s.pinnedNeeds.filter((need) => need !== s.id && subIds.has(need)),
      })),
    );
    for (const p of localShape) problems.push(`SUBDAG (${parentId}) ${p}`);

    parentNode.subnodes = list.map((s): ViewSubNode => {
      const meta = subMeta.get(s.id)!;
      const st = subState.get(s.id)!;
      const validNeeds = s.needs.filter((need) => need !== s.id && subIds.has(need));
      if (st === "done") {
        for (const need of validNeeds) {
          if (subState.get(need) !== "done") {
            problems.push(
              `SUBDAG DONE BEFORE NEED (${parentId}): ${s.id} is Done but ${need} is not Done`,
            );
          }
        }
      } else if (st === "verified") {
        for (const need of validNeeds) {
          const ns = subState.get(need);
          if (ns !== "done" && ns !== "verified") {
            problems.push(
              `SUBDAG VERIFIED BEFORE NEED (${parentId}): ${s.id} is Verified but ${need} is ${ns}`,
            );
          }
        }
      }
      if (parentNode.state === "done" && st !== "done") {
        problems.push(
          `SUBDAG INCOMPLETE IN DONE PARENT (${parentId}): ${s.id} is ${st} while parent ${parentId} is Done`,
        );
      }
      if (parentNode.state === "verified" && st !== "done" && st !== "verified") {
        problems.push(
          `SUBDAG INCOMPLETE IN VERIFIED PARENT (${parentId}): ${s.id} is ${st} while parent ${parentId} is Verified`,
        );
      }
      return {
        parent: parentId,
        id: s.id,
        title: s.title,
        cleanTitle: meta.clean,
        short: shortLabel(s.title),
        owner: meta.owner,
        files: s.files,
        needs: validNeeds,
        pinnedNeeds: s.pinnedNeeds.filter((need) => need !== s.id && subIds.has(need)),
        dependents: subDependents.get(s.id) ?? [],
        negativeControl: s.negativeControl,
        state: st,
        ready: st === "unstarted" && validNeeds.every((need) => subState.get(need) === "done"),
      };
    });
    parentNode.subedges = subedges;
  }

  const summary = summarizeGraph(nodes, phaseNameById, declaredOrder, waveHint);
  return { title, statusMarkdown, statusHtml, summary, nodes, problems: [...new Set(problems)] };
}

export function summarizeGraph(
  nodes: ViewNode[],
  phaseNames: Map<string, string> = new Map(),
  declaredOrder: readonly string[] = [],
  waveHint = "",
): GraphSummary {
  const goals: ProgressCounts = {
    total: nodes.length,
    done: 0,
    verified: 0,
    verifying: 0,
    active: 0,
    ready: 0,
    waiting: 0,
    deferred: 0,
    blocked: 0,
  };
  const tasks: ProgressCounts = {
    total: 0,
    done: 0,
    verified: 0,
    verifying: 0,
    active: 0,
    ready: 0,
    waiting: 0,
    deferred: 0,
    blocked: 0,
  };
  let subdagParents = 0;
  const phaseMap = new Map<string, PhaseSummary>();

  for (const n of nodes) {
    const parentActionable =
      n.state === "done" ||
      n.state === "verified" ||
      n.state === "verifying" ||
      n.state === "active" ||
      n.ready;
    if (n.subnodes.length > 0) {
      subdagParents++;
      tasks.total += n.subnodes.length;
      for (const sn of n.subnodes) {
        if (sn.state === "done") tasks.done++;
        else if (sn.state === "verified") tasks.verified++;
        else if (sn.state === "verifying") tasks.verifying++;
        else if (sn.state === "active") tasks.active++;
        else if (sn.state === "blocked") tasks.blocked++;
        else if (sn.state === "waiting") tasks.deferred++;
        else if (sn.ready && parentActionable) tasks.ready++;
        else tasks.waiting++;
      }
    }
    if (n.state === "done") goals.done++;
    else if (n.state === "verified") goals.verified++;
    else if (n.state === "verifying") goals.verifying++;
    else if (n.state === "active") goals.active++;
    else if (n.state === "blocked") goals.blocked++;
    else if (n.state === "waiting") goals.deferred++;
    else if (n.ready) goals.ready++;
    else goals.waiting++;

    if (n.phase) {
      let p = phaseMap.get(n.phase);
      if (!p) {
        p = {
          id: n.phase,
          name: phaseNames.get(n.phase) ?? n.phase,
          total: 0,
          done: 0,
          verified: 0,
          verifying: 0,
          active: 0,
          ready: 0,
          blocked: 0,
        };
        phaseMap.set(n.phase, p);
      }
      p.total++;
      if (n.state === "done") p.done++;
      else if (n.state === "verified") p.verified++;
      else if (n.state === "verifying") p.verifying++;
      else if (n.state === "active") p.active++;
      else if (n.state === "blocked") p.blocked++;
      else if (n.ready) p.ready++;
    }
  }

  const declaredRank = new Map(declaredOrder.map((id, i) => [id, i]));
  const phases = [...phaseMap.values()].sort((a, b) => {
    const ra = declaredRank.get(a.id);
    const rb = declaredRank.get(b.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return compareNaturalPhase(a.id, b.id);
  });
  const phaseOrder = phases.map((p) => p.id);

  const phasesProgress: ProgressCounts = {
    total: phases.length,
    done: 0,
    verified: 0,
    verifying: 0,
    active: 0,
    ready: 0,
    waiting: 0,
    deferred: 0,
    blocked: 0,
  };
  for (const p of phases) {
    if (p.total > 0 && p.done === p.total) phasesProgress.done++;
    else if (p.total > 0 && p.done + p.verified === p.total) phasesProgress.verified++;
    else if (p.blocked > 0) phasesProgress.blocked++;
    else if (p.active > 0) phasesProgress.active++;
    else if (p.verifying > 0) phasesProgress.verifying++;
    else if (p.ready > 0) phasesProgress.ready++;
    else phasesProgress.waiting++;
  }

  let wave = waveHint;
  if (!wave) {
    const livePhase = phases.find(
      (p) => p.active > 0 || p.verifying > 0 || p.verified > 0 || p.ready > 0,
    );
    wave = livePhase ? `${livePhase.id} · ${livePhase.name}` : "";
  }

  return {
    total: goals.total,
    done: goals.done,
    verified: goals.verified,
    verifying: goals.verifying,
    active: goals.active,
    ready: goals.ready,
    waiting: goals.waiting,
    deferred: goals.deferred,
    blocked: goals.blocked,
    subdagParents,
    subnodeTotal: tasks.total,
    subnodeDone: tasks.done,
    phasesProgress,
    goals,
    tasks,
    wave,
    phaseOrder,
    phases,
  };
}
