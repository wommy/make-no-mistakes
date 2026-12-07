# make-no-mistakes (MNM)

Hierarchical task-structuring methodology, LLM agent skill, and live browser visualizer for complex multi-module software projects.

## Task Dependency DAG View

<a href="examples/sample_plan_dag.png"><img src="examples/sample_plan_dag.png" width="100%" alt="Rendered example nested architectural layer DAG with module sub-DAGs" /></a>

This example was rendered by the MNM DAG viewer from the live status markdown file that your agent will update as it builds your system: [`examples/sample_plan_dag.md`](examples/sample_plan_dag.md).

## Architectural Discipline

`make-no-mistakes` organizes large engineering efforts upfront across **three planning levels** before implementation starts — strictly nested architectural phases (`## Phases`), an audited goal-level milestone DAG (`## Items by level`), and fine-grained task/module sub-DAGs for **every** goal (`## Module sub-DAGs`, refined as code unfolds) — giving you real-time oversight as agents build, verify, and land each wave.

This tool and methodology were created as the live engineering progress tracker for the development of the [Zed programming language](https://github.com/zedlanguage/zed), and are packaged here (`https://github.com/zedlanguage/make-no-mistakes`) as a standalone, project-agnostic viewer and reusable LLM skill.

---

## Core Capabilities

- **Deep Three-Level Upfront Task Structuring (Planned Before Implementation):**
  - **1. Outer Level — Nested Architectural Phases (`## Phases`, also accepting `## Layers` or legacy `## Rings`):** Partition a large project into strictly nested phases (`P0`–`P9`, `R0`–`R9`, or any custom phase scheme) from the most foundational and axiomatic core outward, where every inner phase forms a complete, verified working system that outer phases extend without breaking.
  - **2. Goal Level — Audited Milestone DAG (`## Items by level`):** Plan every goal-level milestone across every phase as a strictly acyclic, transitively reduced dependency graph with exact longest-path levels, disjoint file-ownership boundaries, and an optional `Negative control` column for per-node falsifiability cases (shown in the viewer Inspector and searchable).
  - **3. Task Level — Fine-Grained Sub-DAGs for Every Goal (`## Module sub-DAGs`):** Build out a fine-grained internal task/module sub-DAG for **every** goal-level item (zero unrefined goals) before writing implementation code — surfacing blind spots and hidden dependency cycles early while remaining easy to refine and adapt as implementation unfolds (switchable on the fly via `Sub-DAGs: On / Compact`).
- **Real-Time Oversight as Implementation Unfolds:**
  - **Live Status Box (`## Status`), Per-Task Status Log (`## Task status log`), & Completion Log (`## Completion log`):** When nothing is selected, the sidebar renders the overall `## Status` summary above **Live queue** (with reverse-chronological **Completed** cards). When a **goal** or **task** is selected, the sidebar hides the overall status and live queue and instead displays only the chronological status updates (newest at top) for that task or across every task within that goal.
  - **Live Execution State Tracking:** Watch in real time what agents are actively building (`Active [worker]`), what is currently under independent review (`Verifying [auditor]`), what has passed verification and is queued to land (`Verified`, with no stale owner pill), what is automatically unblocked next (`Ready`), what is committed (`Done`), and what is `Waiting`, `Deferred`, or `Blocked`.
  - **Live Reload & Dependency Cones:** Watches `plan_dag.md` via native OS file notifications plus a 2-second mtime fallback and SSE push. Hover or click any macro milestone or internal module to trace its full upstream prerequisites and downstream dependents, inspect owned files and statuses, filter by phase or state, or search across IDs, modules, owners, and paths.
- **Built-in Structural Validation & Mandatory Dependency Auditing:**
  - Automatically checks acyclicity, exact longest-path `Level` monotonicity, no unconstrained phase-skipping edges (`phase_index(B) <= phase_index(A) + 1` when `## Phases` is declared), iterative transitive reduction (preserving user-declared `Gate nodes:` and per-edge `ID!` pinned links as dashed edges with `gate` badges), valid parent/sub-node references, and `Done:` / `Verified:` status consistency on every load and live edit.
  - Pairs automated structural validation with [`SKILL.md`](SKILL.md)'s mandatory line-by-line semantic dependency audit and two-rule iterative DAG simplification (funneling cross-phase dependencies into an upper-bound task in the next phase, then removing implied direct edges until stabilized) so graphs stay clean and no downstream consumer ever bypasses an essential upstream prerequisite.
- **V-Model Engineering, Near-Perfect Coverage, `O(n log n)` Scaling & Merge-and-Seal Rule:**
  - Guides projects with [V-model](https://en.wikipedia.org/wiki/V-model_(software_development)) rigor tailored to what is being architected — pairing each decomposition level with matching verification, requiring correctness and completeness tests targeting near-perfect to perfect coverage, and enforcing separate-tree `1x -> 8x` scaling benchmarks (`<= 9x`, or `<= 10.5x` only in extraneous cases, with a documented `n/a (<reason>)` path where no honest discrete `n` applies) so each layer runs in `O(1)`, `O(n)`, or `O(n log n)` and composing layers preserves roughly `O(n log n)` end-to-end scaling.
  - Enforces a strict **Merge-and-Seal Rule** while always giving explicit or obviously-implied user instructions precedence over any default gate or condition in the skill.
- **Optional Off-DAG Cross-Review Behind the Frontier (Multi-Vendor or Single-Vendor):**
  - On first invocation, asks the user concisely which optional features to enable (including off-DAG [`cross-review`](https://github.com/lukehutch/skills/blob/main/cross-review.md), `1x -> 8x` scaling benchmarks, coverage/negative-control options, edge simplification overrides, live visualizer, and worker parallelism).
  - Supports both multi-vendor cross-review (preferred when multiple providers are installed) and single-vendor independent-instance mode (with harness, model, and effort-level discovery handled by `cross-review.md`), batching reviews at cohesive architectural boundaries behind the sealed frontier (`N - 1`) without ever blocking the forward DAG.
- **Native Rust Binary (Zero Node.js, Tiny Memory Footprint, Live UI Asset Reload):** Compiles to a single self-contained Rust executable with pure-Rust Sugiyama layout + PAV narrowing and pure-`std` HTTP/1.1 + SSE server (~4.7 MB RSS vs ~95 MB under Node.js). Automatically watches `web/` (`index.html`, `style.css`, `client.js`, `viewport.js`, and any extra `.js`/`.css`/`.html` assets) and hot-reloads UI edits into open browsers without rebuilding the Rust binary, falling back to compiled-in embedded assets when run standalone.

---

## Installation

Clone the repository and run `./install.sh` to build the Rust viewer (`cargo` required; install via [rustup](https://rustup.rs)) and install the `make-no-mistakes` skill into **Claude Code**, **Codex**, and **Antigravity**:

```bash
git clone https://github.com/zedlanguage/make-no-mistakes.git
cd make-no-mistakes
./install.sh
```

By default, `./install.sh` runs `cargo build --release` (when `target/release/make-no-mistakes` is not yet built) and symlinks this checkout into all three standard skill directories so `git pull` keeps every tool up to date:

| Tool | Skill discovery directory |
|---|---|
| Claude Code | `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/make-no-mistakes` |
| Codex | `${CODEX_HOME:-$HOME/.codex}/skills/make-no-mistakes` |
| Antigravity | `${GEMINI_HOME:-$HOME/.gemini}/skills/make-no-mistakes` |

### Installer Options

```bash
# Install into specific tools only:
./install.sh --claude
./install.sh --codex --antigravity

# Copy files (and built binary) instead of symlinking, or overwrite an existing non-symlink directory:
./install.sh --copy --force

# Skip `cargo build --release` (skill files only):
./install.sh --no-build

# Uninstall from all (or selected) tools:
./install.sh --uninstall
./install.sh --codex --uninstall
```

---

## Quickstart

```bash
# Build and try the bundled sample project right away:
cargo run --release

# Or launch the compiled binary against any project's plan_dag.md:
./target/release/make-no-mistakes \
  --plan /path/to/your-project/docs/plan_dag.md \
  --repo /path/to/your-project \
  --port 4317
```

Open `http://127.0.0.1:4317/` in your browser.

- **Fit all** (`0`) centers the entire DAG after panning or zooming, without clearing the search or filters.
- **Focus active** (`a`) takes you to active work in the selected goal, or the first goal with active work in plan order. It centers the active task when expanded (unless you selected the active goal itself), and the containing goal when compact. The button is disabled when nothing is active.
- **Focus live** (`l`) keeps the wider overview of active, verifying, verified, and ready goals with their neighbors.
- **Zoom readout & controls** (`−`, clickable `100%`, `+`), **Search match stepping** (`◀` / `▶`, `Fit matches`, removable filter pills), **double-click card to focus**, **clickable goal & task progress bar cells**, **Inspector `Focus` / `Copy ID`**, and a discoverable **`? Help`** controls/shortcuts guide keep every action visible and intuitive.

To run detached in the background:

```bash
setsid -f ./target/release/make-no-mistakes \
  --plan /path/to/your-project/docs/plan_dag.md \
  --repo /path/to/your-project \
  --port 4317 > /tmp/make-no-mistakes.log 2>&1
```

### CLI Options & Environment Variables

| Flag | Environment Variable | Default | Description |
|---|---|---|---|
| `--plan <path>` | `DAG_PLAN` | `./docs/plan_dag.md` or `examples/sample_plan_dag.md` | Path to the Markdown plan DAG file |
| `--repo <path>` | `DAG_REPO` | *(none)* | Optional git repository root for live `HEAD / origin` status badge |
| `--web <dir>` | `DAG_WEB` | Auto-detected `web/` (or embedded fallback) | Directory of JS/HTML/CSS assets to watch and hot-reload without rebuilding Rust |
| `--port <num>` | `PORT` | `4317` | HTTP listen port |
| `--host <addr>` | `HOST` | `127.0.0.1` | HTTP bind address |
| `--title <text>` | `DAG_TITLE` | First `# Heading` in `plan_dag.md` | Optional header and HTML title override |
| `--cache <path>` | `DAG_CACHE` | Per-plan file in OS temp dir | Optional JSON path for cached layouts |

---

## `plan_dag.md` Format

See [`examples/sample_plan_dag.md`](examples/sample_plan_dag.md) (rendered in [`examples/sample_plan_dag.png`](examples/sample_plan_dag.png)) for a complete working example.

```markdown
# My Project Plan DAG

Current wave: Wave 2 (P1 Core Engine)

## Status

### Wave 2 Focus

- `P1-01` **verified** and queued to land; `P1-02` actively in progress.

## Phases

| Phase | Title |
|---|---|
| P0 | Foundation & Primitives |
| P1 | Core Engine |

## Items by level

| Level | Id | Title | Size | Hard | Needs | Files |
|---|---|---|---|---|---|---|
| 0 | P0-01 | Done: Workspace setup | S | no | none | `config/build` |
| 1 | P1-01 | Verified: Core storage | L | yes | P0-01 | `modules/storage/` |
| 1 | P1-02 | Active [worker-a]: Query API | M | no | P0-01 | `modules/query/` |

## Module sub-DAGs

| Parent | Id | Title | Needs | Files |
|---|---|---|---|---|
| P1-01 | memtable | Done: Ordered memtable | none | `modules/storage/memtable` |
| P1-01 | reader | Verified: Block reader | memtable | `modules/storage/reader` |

## Completion log

### P0-01 — 2026-11-28T18:00Z

Workspace layout and CI checks sealed (`14/14` tests passing, `98.1%` lines, `1x -> 8x` scaling `7.6x`). Fixed non-deterministic path ordering in clean checkouts.

## Task status log

### P1-01/reader — 2026-11-29T09:15Z [Active]

Started implementing binary-search block reader and LRU page cache.

### P1-01/reader — 2026-11-29T11:30Z [Verified]

Passed audit and `1x -> 8x` scaling check (`1.18x` `O(log n)` instructions); queued to land.
```

---

## Using as an LLM Agent Skill

This repository includes a self-contained [`SKILL.md`](SKILL.md) following the standard YAML-frontmatter agent skill format (`name: make-no-mistakes`).

To install globally for Claude Code, Codex, and Antigravity, run `./install.sh` (see [Installation](#installation)). For a single repository, symlink or copy this directory into your workspace skills folder (for example `.agents/skills/make-no-mistakes/`). Any agent activating `make-no-mistakes` receives the complete nested architectural layers methodology, `plan_dag.md` schema (including `## Status` and `## Completion log`), mandatory structural and semantic dependency audit checklist, V-model verification and `O(n log n)` scaling discipline, optional off-DAG multi-LLM [`cross-review`](https://github.com/lukehutch/skills/blob/main/cross-review.md) workflow behind the sealed frontier, wave-batched multi-agent workflow, and live viewer commands without needing any prior project context.

---

## Running Tests

```bash
cargo test
```

## License

Licensed under the [MIT License](LICENSE).
