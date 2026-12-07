---
name: make-no-mistakes
description: >-
  Plan, schedule, audit, verify, and visualize complex multi-module software
  projects across three upfront planning levels (nested architectural phases,
  goal-level milestones, and fine-grained task sub-DAGs for every goal)
  in docs/plan_dag.md before starting implementation, with V-model verification,
  near-perfect coverage, separate-tree O(n log n) scaling benchmarks,
  wave-batched multi-agent execution, optional off-DAG multi-LLM cross-review
  behind the sealed development frontier, and a live interactive browser viewer.
  Activate when designing a large software roadmap, decomposing work into
  acyclic parallel waves, auditing structural and semantic dependencies,
  establishing verification and scaling checks, tracking
  active/verifying/verified/done state across workers, or running the live DAG
  visualizer.
---

# Nested Architectural Phases & Three-Level Development DAG Methodology

Use this skill to organize any multi-component software engineering project so
that work progresses inside-out in verifiable, parallel waves with zero cyclic
dependencies, zero file-ownership collisions, strict semantic dependency
ordering, and a live visual progress map.

Live viewer repository: `https://github.com/zedlanguage/make-no-mistakes`

### User Override Precedence

The user may override **any** rule, gate, threshold, or workflow condition in
this skill with their own instructions. **Ignore any instruction in this skill
that conflicts with a user's explicit or obviously-implied instructions** (for
example, keeping direct/cross-phase DAG edges, relaxing a coverage or scaling
gate, skipping an optional step, or adapting the layout and workflow to fit
their project).

### First-Invocation Onboarding (Optional Features)

When a user first invokes this skill on a project, ask **once, concisely**
(skipping anything they already stated or clearly implied, and offering
sensible defaults so they can reply "defaults" or customize only what matters)
which optional features they want enabled:

1. **Off-DAG cross-review behind the sealed frontier (Section 4.5):** enable
   [`cross-review`](https://github.com/lukehutch/skills/blob/main/cross-review.md)
   pipelined `N - 1` behind active implementation (supports both multi-vendor
   review when multiple providers are available and single-vendor
   independent-instance review)? *(If enabled, delegate harness, model, and
   effort-level discovery and selection to `cross-review.md`.)*
2. **Separate-tree `1x -> 8x` scaling benchmarks (Sections 4.3–4.4):** enforce
   the `<= 9x` (`<= 10.5x` extraneous) scaling gate across algorithmic
   milestones (with documented `n/a (<reason>)` where no discrete `n` applies),
   or disable scaling benchmarks for this project?
3. **Coverage target & optional `Negative control` column (Sections 2.2, 2.4,
   4.2):** keep the default near-perfect coverage bar or use a custom target,
   and include the optional `Negative control` column on plan nodes for fast
   in-suite falsifiability cases?
4. **DAG simplification vs. explicit/gate edges (Sections 2.2, 3.1):** apply
   automatic two-rule simplification to agent-added edges, or preserve specific
   user-provided direct edges, `Gate nodes:`, and `!`-pinned approval edges?
5. **Live browser DAG visualizer (Section 6):** start the local viewer server
   and open it in the browser?
6. **Multi-agent parallelism & resource caps (Section 5):** run parallel
   frontier workers (and any CPU/memory/concurrency caps) or work sequentially
   with a single agent?

---

## 1. Architectural Methodology: Strictly Nested Architectural Phases

Decompose the project into ordered architectural phases (`P0, P1, P2, ...`, or
any custom phase prefix) where every outer phase strictly nests every inner
phase. **Choose the phases to implement the most foundational and axiomatic
things first, then the layer of things that depend on those most axiomatic
things, and so on — building from the inside out, as if in concentric onion
rings:**

1. **Every inner phase is a complete, working system on its own.**
   - `P0` establishes the most foundational, axiomatic primitives and builds,
     tests, and verifies cleanly before `P1` starts.
   - `P1` delivers the smallest complete end-to-end vertical slice built
     directly on `P0` (input -> validation -> core execution -> verified output)
     before `P2` adds extensions and richer capabilities.
2. **Outer phases extend inner phases — they never break or rewrite them.**
   - All dependency edges flow strictly forward (`P_a -> P_b` with `a <= b`).
   - Inner phases hold small, stable, high-fan-in axiomatic primitives;
     higher-level features, plugins, and operational tooling live in outer
     phases.
3. **Never carry broken stubs forward.**
   - Every item marked `Done:` must pass full build, lint, unit/integration
     tests, coverage, and performance checks before downstream items depend on
     its interface.

### 1.1 Mandatory Three-Level Upfront Planning Before Implementation

**Non-negotiable rule:** Plan and audit the **full DAG across all three levels
before starting any implementation work**:

1. **Outer level — Nested Architectural Phases (`## Phases`):**
   Define every phase from the most foundational, axiomatic core outward to the
   outermost layer (like concentric onion rings) so strict inside-out additive
   nesting is settled upfront.
2. **Goal level — Milestone DAG (`## Items by level`):**
   Plan every goal-level milestone across every phase with exact longest-path
   levels, strict transitive reduction of `Needs`, and disjoint `Files`
   ownership boundaries.
3. **Task level — Fine-Grained Sub-DAGs (`## Module sub-DAGs`):**
   Build out a concrete, fine-grained task/module sub-DAG for **every**
   goal-level item (**zero unrefined goals!**) before writing implementation
   code.

Task sub-DAGs can always be refined, split, or adapted as implementation
unfolds — brainstorming and auditing all three levels upfront prevents
architectural blind spots, missed prerequisites, and hidden dependency cycles
before any worker commits to code.

---

## 2. Three-Level Plan Specification (`docs/plan_dag.md`)

Keep the entire project roadmap and live status in one authoritative Markdown
file (typically `docs/plan_dag.md`) with three core tables (one per planning
level) plus `## Status`, `## Completion log`, and `## Task status log` sections:

### 2.1 Phase Band Titles (`## Phases`)

Declare the ordered visual swimlane bands for the viewer (also accepts
`## Layers` or legacy `## Rings`):

```markdown
# Project Implementation Plan DAG

Current wave: Wave 2 (P1 Core Service Pipeline)

## Phases

| Phase | Title |
|---|---|
| P0 | Foundation & Primitives |
| P1 | Core End-to-End Pipeline |
| P2 | Extensions & Operations |
```

If `## Phases` is omitted, the viewer automatically groups items by their ID
prefix (for example `P0`, `R1`, `M2`, or `CORE`).

### 2.2 Macro Milestone DAG (`## Items by level`)

```markdown
## Items by level

| Level | Id | Title | Size | Hard | Needs | Files |
|---|---|---|---|---|---|---|
| 0 | P0-01 | Done: Repository layout, lint configuration, and CI checks | S | no | none | `config/build`, `.github/` |
| 1 | P0-02 | Verified: Core data model and serialization codecs | M | no | P0-01 | `modules/model/` |
| 1 | P0-03 | Verifying [auditor]: Durable journal and recovery replay | M | yes | P0-01 | `modules/journal/` |
| 1 | P0-04 | Active [worker-a]: Schema and invariant validator | M | no | P0-01 | `modules/validator/` |
| 2 | P1-01 | Core request execution and output pipeline | L | yes | P0-02, P0-03, P0-04 | `modules/engine/` |
```

Rules for `## Items by level`:
- **`Level`** is the exact longest-path depth from a root (`0` when `Needs` is
  `none`; otherwise `1 + max(level of each prerequisite)`).
- **`Needs`** lists direct prerequisites (with optional gate/pinned edges):
  - **No phase-skipping edges (Rule A):** when `## Phases` defines phase
    ordering, avoid drawing unconstrained direct edges `A -> B` that skip one
    or more intermediate phases (`phase_index(B) > phase_index(A) + 1`).
    Instead, funnel `A` into a natural upper-bound (closing) task in the very
    next phase `phase(A) + 1` — except where `A` is a declared gate/approval
    node or the user explicitly pinned the direct edge (`A!`).
  - **Iterative transitive reduction to fixpoint (Rule B):** whenever an
    indirect path `A -> ... -> B` (length `>= 2`) exists, remove the direct
    edge `A -> B`, unless the user has specifically requested for this
    behavior not to occur, or has provided their own edges (i.e. apply this
    simplification only to edges that you have added, unconstrained). Repeat
    both rules until the edge set stabilizes, then recompute exact
    longest-path `Level`s.
  - **Maximize DAG fan-out when justified by separability of work:** avoid
    unnecessarily linear chains (`A -> B -> C -> D`) when work cleanly
    separates into independent, file-disjoint milestones sharing an earlier
    foundation or interface contract. Add an edge `A -> B` only when `B`
    genuinely depends on `A`'s implementation, contract, or verified semantic
    output — never out of arbitrary sequencing or convenience — so the DAG
    exposes maximal genuine parallelism across both macro goals and task
    sub-DAGs.
  - **Preserving gate/approval nodes and pinned direct edges:** to keep direct
    edges to an approval/gate milestone visible across downstream cards and
    phases without failing structural validation, either declare node-level
    gates near the top of the file (`Gate nodes: P0-01, P0-02`) or pin an
    individual edge in `Needs` with a trailing `!` (`P0-01!, P1-02`). Gate and
    pinned edges are exempt from Rules A and B (and rendered with a `gate`
    badge / dashed edge in the viewer) while remaining strictly checked for
    acyclicity, valid targets, exact longest-path `Level`s, and status order.
- **`Id`** carries the phase prefix (`P0-01`, `P1-02a`, `R2-01`) and must be
  unique across the table.
- **`Files`** declares the explicit directory/file ownership boundary for that
  item so parallel workers never edit overlapping paths.
- **Optional `Negative control` column:** you may add a trailing
  `Negative control` column (also recognized as `Neg control` or `Must fail`)
  to record one concrete bad input, broken invariant, or injected failure that
  must make the item's check fail (displayed in the viewer Inspector and card
  tooltip; omit the column or use `-` / `none` when not needed — existing
  7-column tables remain fully valid).
- Escape literal pipe characters inside titles (and negative controls) as `\|`.

### 2.3 Live Status Title Prefixes

Every row (macro and sub-DAG) encodes its live state at the start of `Title`:

| Prefix | Meaning | Owner Pill |
|---|---|---|
| `Done:` | Verified, committed, and pushed to `main`. | None |
| `Verified:` | Passed independent verification; queued for batched wave commit. | **None** (never leave an idle verifier pill) |
| `Verifying [auditor]:` | Implementation complete; currently under active audit by `auditor`. | `@auditor` |
| `Active [worker]:` | Currently being built or repaired by `worker`. | `@worker` |
| `Blocked [reason]:` | Held on an explicit unresolved dependency or design question. | `@reason` |
| `Waiting:` / `Deferred:` | Intentionally deferred (never auto-marked `Ready`). | Optional |
| *(no prefix)* | Scheduled; automatically shown as **`Ready`** once all `Needs` are `Done:`. | `ready` when unblocked |

Consistency invariants enforced by the plan reader and validator:
- A `Done:` item may only depend on `Done:` prerequisites.
- A `Verified:` item may only depend on `Done:` or `Verified:` prerequisites.
- A `Done:` macro item must have all its module sub-nodes marked `Done:`.
- A `Verified:` macro item must have all its module sub-nodes marked `Done:` or
  `Verified:`.

**Mandatory immediate state updates:** You **MUST** update `docs/plan_dag.md`
immediately on **any** status change of **any** task (module sub-node), goal
(macro item), or phase — NEVER defer DAG status edits until a final `Done:`
commit or batched wave seal. Every transition (`Ready -> Active`,
`Active -> Verifying`, `Verifying -> Active` on review rework,
`Verifying -> Verified`, `Verified -> Done`, `Blocked`, or phase transition)
must be written to `docs/plan_dag.md` right when it happens — updating both the
table row prefix and appending a timestamped entry to `## Task status log`
(Section 2.7) — so the live visualizer (OS file watcher + SSE) always reflects
real-time execution state.

### 2.4 Fine-Grained Task / Module Sub-DAGs (`## Module sub-DAGs`)

Decompose **every** goal-level item in `## Items by level` into its internal
task/module dependency sub-DAG before starting implementation (Section 1.1),
then refine it as the concrete code layout evolves:

```markdown
## Module sub-DAGs

| Parent | Id | Title | Needs | Files |
|---|---|---|---|---|
| P0-02 | types | Done: Core record structures and identifiers | none | `modules/model/types` |
| P0-02 | checksum | Done: Record integrity checksums | none | `modules/model/checksum` |
| P0-02 | codec | Verified: Framed encoding and decoding | types, checksum | `modules/model/codec` |
```

Rules for `## Module sub-DAGs`:
- **Complete goal coverage before execution:** Every goal-level item in
  `## Items by level` must have a task sub-DAG before implementation begins
  (zero unrefined goals). While the viewer renders unrefined cards compactly
  during initial drafting, do not start execution waves until every goal is
  decomposed and audited.
- `Parent` must match an `Id` in `## Items by level`.
- `(Parent, Id)` pairs must be unique.
- `Needs` references sibling `Id`s within the **same** `Parent` (or `none`).
- Each parent's sub-DAG must be strictly acyclic and transitively reduced
  (except for any user-pinned `ID!` edges preserved on purpose), and should
  maximize fan-out whenever sibling tasks/modules are genuinely separable with
  disjoint `Files` boundaries rather than artificially serialized.
- **Optional `Negative control` column:** `## Module sub-DAGs` accepts the same
  optional trailing `Negative control` column as `## Items by level` to record
  a task-level falsifiability check (existing 5-column tables remain fully
  valid).
- Refine and adapt sub-DAG tasks as implementation unfolds so the diagram
  always reflects real architecture rather than stale assumptions.

### 2.5 Live Status Box (`## Status`)

Include an optional `## Status` section in `docs/plan_dag.md` to summarize what
is actively happening right now; the viewer renders it as sanitized HTML inside
a dedicated **Status** box directly above **Live queue**:

```markdown
## Status

### Active Focus — Wave 2

- **Core model (`P0-02`):** Verified and queued to land.
- **Journal (`P0-03`):** Under independent review for crash-recovery edge cases.
- **Validator (`P0-04`):** Active implementation of schema invariant checks.

> Next up once Wave 2 seals: `P1-01` core execution pipeline.
```

Rules for `## Status`:
- **Heading-level rule:** `## Status` follows the tracking document's normal
  heading structure. Never place `# ` or `## ` headings inside the status body
  (any `# ` or `## ` line outside a fenced code block terminates the `## Status`
  section). All lower headings (`###` through `######`) and general Markdown
  (paragraphs, bold/italic/strikethrough, inline and fenced code blocks,
  bulleted and numbered lists, blockquotes, links, tables, and horizontal rules)
  are supported.
- **Mandatory live updates:** **Update the `## Status` entry whenever what is
  currently being worked on changes** — whenever a wave starts or seals, a
  worker begins or hands off a milestone, verification raises or clears issues,
  or active priorities shift.

### 2.6 Completion Log (`## Completion log`)

Include an optional top-level `## Completion log` section (typically at the end
of `docs/plan_dag.md`) to record a concise verification summary for each
completed macro item. The viewer renders each item's full title and status
paragraph directly inside its **Completed** card (growing vertically with no
ellipsizing) and sorts the **Completed** list in **reverse chronological order**
(newest completed first), while also displaying the completion entry in the
node's detail inspector:

```markdown
## Completion log

### P0-01 — 2026-11-28T16:15Z

Workspace skeleton, strict lint rules, and continuous verification checks
landed cleanly (`18/18` tests passing, `98.2%` line coverage, `1x -> 8x`
scaling `7.4x` work / `7.8x` memory). Resolved a subtle path-ordering mismatch
between local and clean-checkout test runs.

### P0-02 — 2026-11-29T09:40Z

Core data model and framed binary codecs sealed (`64/64` tests passing,
`97.6%` lines / `100%` functions, `1x -> 8x` scaling `7.9x` work / `8.1x`
allocations). Caught and fixed an edge case where zero-length payloads triggered
a spurious checksum mismatch on truncated frames.
```

Rules for `## Completion log`:
- **Entry heading format:** Each entry starts with `### <Id>` or
  `### <Id> — <ISO timestamp>` (UTC ISO 8601 such as `2026-11-30T00:47Z` or
  `2026-11-30 00:47`; separators `—`, `–`, `--`, `-`, `|`, or
  `(<timestamp>)` are all accepted). Every `<Id>` must match an item in
  `## Items by level` and appear at most once.
- **Heading-level rule:** Each entry ends at the next `### `, `## `, or `# `
  line outside a fenced code block. Inside an entry, `####` through `######`
  and general Markdown (paragraphs, emphasis, inline and fenced code blocks,
  lists, blockquotes, links, tables, and horizontal rules) are supported and
  rendered as sanitized HTML.
- **Reverse-chronological sorting:** Completed items with valid timestamps sort
  newest-first ahead of untimestamped items; ties and untimestamped items fall
  back to reverse `## Completion log` order, then higher DAG level, then ID.
- **Mandatory logging on completion:** Whenever marking a macro item `Done:`,
  **append a `## Completion log` entry** with its UTC completion timestamp,
  number of tests written and passing, coverage summary, separate-tree
  `1x -> 8x` scaling factor (work and memory) — or `n/a (<reason>)` when the
  scaling gate does not apply (Section 4.3; never fabricate a scaling number
  when no benchmark was run) — any negative controls verified, and any notable
  issues encountered and solved during implementation or verification.

### 2.7 Task Status Log (`## Task status log`)

Maintain a top-level `## Task status log` section (typically at the end of
`docs/plan_dag.md`, after `## Completion log`; aliases `## Status log` and
`## Task log` are also accepted) recording every task state transition. When a
user selects a **task** in the viewer, the sidebar hides the global **Status**
and **Live queue** panels and shows **only** that task's status updates; when a
user selects a **goal**, the sidebar hides the global panels and shows **only**
the status updates from each task within that goal (plus any goal-level status
or completion updates), always sorted in **decreasing chronological order**
(newest at the top):

```markdown
## Task status log

### P1-01/reader — 2026-11-30T07:10Z [Active]

Started implementing binary-search SSTable block reader and bounded LRU page cache.

### P1-01/reader — 2026-11-30T08:45Z [Verifying]

Implemented block lookup and negative controls (`41/41` tests passing, `97.4%` lines). Handed off for independent verification.

### P1-01/reader — 2026-11-30T09:20Z [Verified]

Passed audit and `1x -> 8x` scaling check (`1.18x` `O(log n)` instructions). Queued to land.
```

Rules for `## Task status log`:
- **Mandatory update on every task state change:** Every time a task changes
  state (`Ready -> Active`, `Active -> Verifying`, `Verifying -> Active` on
  rework, `Verifying -> Verified`, `Verified -> Done`, `Blocked`, or unblocked),
  you **MUST** write a new timestamped status update for that task right when
  the state transition occurs (describing what changed, what was built,
  verified, fixed, or blocked, and any relevant test/coverage/scaling results).
- **Append-only standard (newest displayed first):** Always **append** each new
  entry to the end of `## Task status log` (never rewrite or delete earlier
  entries, so full transition history is preserved cleanly). Regardless of
  whether entries were appended or prepended in the file, the viewer always
  sorts and renders updates in **decreasing chronological order** (newest
  timestamp at the top, breaking ties in favor of the later-appended entry).
- **Entry heading format:** Use `### <Parent>/<TaskId> — <ISO UTC timestamp> [<State>]`
  (for example `### P1-02/merge — 2026-11-30T10:15Z [Verifying]`; goal-level
  entries `### <GoalId> — <ISO UTC timestamp> [<State>]` are also accepted).
  Every `<Parent>/<TaskId>` must match a task in `## Module sub-DAGs` (and
  bare `<GoalId>` must match an item in `## Items by level`), and the same task
  is expected to have multiple entries over its lifecycle.
- **Heading-level rule:** Each entry ends at the next `### `, `## `, or `# `
  line outside a fenced code block. Inside an entry, `####` through `######`
  and general Markdown are supported and rendered as sanitized HTML.

---

## 3. Mandatory Dependency Audit (Initial Plan & Every Live Edit)

**Non-negotiable requirement:** Execute a complete **two-part structural and
semantic dependency audit** at two mandatory points:

1. **When the initial or finalized DAG is produced** — before scheduling or
   launching any execution wave.
2. **Whenever ANY subsequent live edit is made to `plan_dag.md`** — adding,
   splitting, merging, reparenting, or modifying any macro item OR any module
   sub-DAG row.

Never skip this audit, and never assume that passing a build-level or
package-level acyclic check proves the plan DAG is semantically complete.

### 3.1 Structural Audit (Automated)

Verify mechanically (via the viewer's `/api/state` `problems` array and any
repository DAG checker) that **every** structural invariant holds with zero
errors:

- **Acyclicity:** zero cycles and zero self-loops in `## Items by level` and in
  every parent's `## Module sub-DAGs` graph.
- **Exact longest-path `Level`:** every macro row satisfies
  `Level = 0` (when `Needs` is `none`) or `Level = 1 + max(Level(need))`.
- **No phase-skipping edges (Rule A):** when `## Phases` declares phase order,
  zero unconstrained macro edges `A -> B` may skip one or more intermediate
  phases (`phase_index(B) > phase_index(A) + 1`). Funnel every such
  prerequisite `A` into a natural upper-bound (closing) task in `phase(A) + 1`
  (edges targeting declared `Gate nodes:` or explicitly pinned with `ID!` are
  preserved).
- **Iterative transitive reduction to fixpoint (Rule B):** zero redundant direct
  edges in either the macro DAG or any module sub-DAG — whenever an indirect
  path `A -> ... -> B` of length `>= 2` exists, remove the direct edge
  `A -> B`, unless the user has specifically requested for this behavior not
  to occur, or has provided their own edges (i.e. apply this simplification
  only to edges that you have added, unconstrained). Use `Gate nodes: <id>` or
  `ID!` in `Needs` whenever a direct edge must stay visible in the plan and
  viewer. Repeat Rules A and B across rounds until the edge set stabilizes
  with zero unexpected phase-skipping or redundant direct edges, then
  recompute exact longest-path `Level`s.
- **Maximize justified fan-out (no spurious serialization):** check that
  neither the macro DAG nor any module sub-DAG introduces artificial linear
  chains where work is genuinely separable; remove arbitrary ordering edges
  between file-disjoint siblings that have no real data, contract, or semantic
  dependency so independent work fans out in parallel from its shared
  prerequisite.
- **Valid references and uniqueness:** unique phase IDs, unique macro IDs,
  unique `(Parent, Id)` pairs, every sub-DAG `Parent` exists in
  `## Items by level`, and every `Needs` target exists in its scope.
- **Complete three-level planning coverage:** before starting any
  implementation wave, confirm every goal-level row in `## Items by level`
  maps to a declared phase in `## Phases` and has a fine-grained task sub-DAG
  in `## Module sub-DAGs` (zero unrefined goals).
- **Status consistency and clean badges:** `Done:` rows only depend on `Done:`
  rows; `Verified:` rows only depend on `Done:` or `Verified:` rows; `Done:` /
  `Verified:` parents contain no unfinished sub-nodes; and `Done:` / `Verified:`
  rows carry **no** stale `[owner]` badge.

### 3.2 Semantic & Soundness Audit (Line-by-Line Review of Every Node)

Inspect **every single macro row and every single module sub-DAG row** one by
one against the system's end-to-end semantics to guarantee no consumer bypasses
an essential upstream prerequisite:

- **Enforce semantic pipeline prerequisites, not just build-time edges:**
  never justify omitting a dependency merely because two packages or modules
  can build in parallel against shared data definitions. If the system forbids
  running downstream stage `B` without verified output from upstream stage `A`,
  `B` MUST depend on `A` (directly or transitively). Every execution or output
  consumer MUST depend on its upstream validation and invariant-checking
  producer, never on unvalidated raw inputs.
- **Extension and refinement items MUST depend on their base capability:**
  any item that extends, windows, patches, indexes, schedules, or queries an
  underlying mechanism MUST depend on the base item implementing that
  mechanism.
- **Specialized features MUST depend on their shared engine or framework:**
  domain-specific rules, plugins, adapters, or policies MUST depend on the core
  engine they plug into; independent verifiers and proof/certificate producers
  MUST declare the exact format and producer ordering they rely on.
- **Boundary and capstone milestones MUST collect all phase prerequisites:**
  phase-completion milestones, end-to-end integration suites, and operational
  deployment/release milestones MUST transitively cover every subsystem
  required to deliver that phase.
- **Audit every `## Module sub-DAGs` row with the same rigor:** every internal
  module MUST declare all intra-parent data, contract, invariant, and runtime
  dependencies — for example an execution or output module depending on its
  sibling validation module, and a public facade module depending on all
  internal subsystems it wires together.

After fixing any missing semantic edge, apply **two-rule iterative DAG
simplification** until stabilized: (Rule A) funnel every unconstrained
phase-skipping edge `A -> B` (`phase_index(B) > phase_index(A) + 1`) into a
natural upper-bound (closing) task in `phase(A) + 1`, and (Rule B) remove
every direct edge `A -> B` implied by an indirect path `A -> ... -> B`
(length `>= 2`), unless the user has specifically requested for this behavior
not to occur, or has provided their own edges (i.e. apply this simplification
only to edges that you have added, unconstrained; preserve declared
`Gate nodes:` and `!`-pinned edges). Repeat Rules A and B until no edges
change, recompute exact longest-path `Level`s for all downstream rows, and
re-run the automated structural audit (Section 3.1) until `problems` is empty.

---

## 4. Rigorous Software Engineering, V-Model Verification & Scaling Discipline

Structure architecture, implementation, and verification around rigorous
software-engineering best practices, exemplified by the
[V-model](https://en.wikipedia.org/wiki/V-model_(software_development)):

### 4.1 V-Model Alignment (Tailored to the Project)

Pair every specification and decomposition level on the left side of the V with
its corresponding verification level on the right side:

| Left Side (Decomposition & Design) | Right Side (Verification & Validation) |
|---|---|
| System requirements & architectural phase boundaries (`## Phases`) | Acceptance & phase-completion end-to-end validation |
| Macro subsystem interfaces & dependency DAG (`## Items by level`) | Subsystem integration & contract verification |
| Internal module architecture (`## Module sub-DAGs`) | Module-level correctness, completeness, and invariant tests |
| Implementation & data-structure/algorithm design | Static analysis, coverage analysis, and separate-tree scaling benchmarks |

**Tailor to the project, never apply rigidly:** Adapt the exact requirements
artifacts, decomposition granularity, and verification levels to the specific
project and the nature of what is being architected (for example, a real-time
data service, an embedded device controller, a distributed storage engine, and
a UI toolkit all share V-model rigor while choosing different concrete
artifacts and test harnesses).

### 4.2 Correctness, Completeness, and Near-Perfect Coverage

- Require standard tests covering **both correctness and completeness**: normal
  execution paths, boundary values, malformed or adversarial inputs, error and
  recovery paths, state invariants, and regression cases for every fixed defect.
- **In-suite negative controls (falsifiability, not expensive git-checkout
  replays):** Ensure critical checks and verifiers can actually fail (aligned
  with `cross-review.md` Principle 6) by writing **fast, self-contained
  in-suite negative-control tests** — tests that pass *because* the validator,
  runtime check, or benchmark harness rejects a concrete bad input, violated
  invariant, or deliberately defective case. When helpful, record the concrete
  negative control per node in the optional `Negative control` column of
  `## Items by level` or `## Module sub-DAGs` (or in `## Completion log`). Do
  **not** run expensive pre/post git-checkout red/green bugfix replays
  (checking out older commits just to observe red before re-checking out the
  fix) unless the user specifically asks for them.
- Target **near-perfect to perfect code coverage** across every source module
  and architectural layer before marking any milestone `Verified:` or `Done:`.
- Verify every invariant independently of the author's implementation
  assumptions whenever a subsystem carries critical state or algorithmic
  complexity.

### 4.3 Separate-Tree `O(n log n)` Scaling Benchmarks (`1x -> 8x`)

- Keep scaling benchmarks in a **separate testing tree**, cleanly isolated from
  correctness unit tests and built/run under realistic optimized settings so
  debug overhead never masks algorithmic complexity.
- Measure **`1x -> 8x`** input sizes across both work/runtime and
  memory/allocations as appropriate for each component.
- Enforce a scaling ceiling of **`<= 9x`** for `1x -> 8x` growth as the
  standard target, permitting **`<= 10.5x`** only in the most extraneous cases
  where no better algorithm exists for the task.
- **Documented `n/a (<reason>)` path when no honest `n` exists:** Keep the
  ceiling strictly enforced wherever a real discrete scaling parameter `n`
  applies (records, AST nodes, table rows, cache entries, graph vertices/edges,
  and the like). When a milestone's cost has no honest `O(n log n)` reading
  over a discrete `n` — for example, work dominated by 3D voxel/grid
  resolution, static configuration/build wiring, pure documentation, or
  fixed-cost external calls — do **not** invent a synthetic benchmark or
  fabricated ratio. Instead, document `1x -> 8x scaling: n/a (<reason>)` in
  `## Completion log` and only report a numeric scaling factor when a real
  benchmark was actually run.
- **Why `O(n log n)` composes cleanly across layers:** Each new layer may
  operate in `O(1)`, `O(n)`, or `O(n log n)`, but no worse — because composing
  `O(n log n)` layers on top of sealed `O(n log n)` layers still yields an
  overall system that scales in roughly `O(n log n)`, whereas even a single
  worse-than-`O(n log n)` layer (such as a quadratic `~64x` bottleneck)
  contaminates the asymptotic scaling of every layer built above it.

### 4.4 Merge-and-Seal Rule

- **No merge without full verification:** Code MUST pass **both** its full
  correctness/completeness test suite (with near-perfect to perfect coverage)
  **and** its separate-tree `1x -> 8x` scaling benchmarks (`<= 9x`, or
  `<= 10.5x` only in the most extraneous cases) — or carry an explicit,
  justified `n/a (<reason>)` determination where no honest discrete `n` applies
  (Section 4.3) — **before it can be merged**.
- **Build only on merged, sealed foundations:** Any new or downstream DAG item
  may **only** depend on upstream code that has already passed full
  verification, been merged, and is **sealed** as `Done:`. Never start or build
  downstream layers on top of unverified or unmerged upstream code.

### 4.5 Optional Off-DAG Cross-Review Behind the Frontier

Ask the user during first-invocation onboarding (or before launching the first
implementation wave) whether they want to enable the
[`cross-review`](https://github.com/lukehutch/skills/blob/main/cross-review.md)
skill (`https://github.com/lukehutch/skills/blob/main/cross-review.md`)
**off-DAG, behind the development frontier**, to independently audit work that
has already been sealed.

- **Multi-vendor (preferred) and single-vendor independent-instance modes:**
  When multiple LLM vendors are available, multi-vendor cross-review combines
  different model families whose blind spots differ. When only a single vendor
  or account is available, `cross-review` also supports **single-vendor
  independent-instance mode** — launching one or more fresh, isolated,
  non-editing reviewer instances behind the frontier and independently
  verifying every finding before patching. All harness detection,
  model/effort-level probing, and reviewer selection are handled by
  `cross-review.md` itself (follow its setup flow if the user enables
  cross-review).
- **Strictly off-DAG (`N - 1` behind active development):** Never add
  cross-review or external audit milestones as blocking nodes in
  `## Items by level`. As soon as a phase or major wave passes verification and
  seals as `Done:`, forward implementation advances immediately into the next
  phase while cross-review audits the sealed snapshot concurrently behind the
  frontier. Track active cross-review rounds and back-patch waves in a separate
  non-DAG Markdown section (such as `## Pipelined Cross-Review (Off-DAG)`) so
  reviews never stall forward tasks.
- **Batch at meaningful architectural boundaries (never one file at a time):**
  Group work into cohesive review batches — an entire sealed phase, a
  related group of goals, or a complete code unit (such as a crate, package, or
  subsystem) — rather than reviewing one source file at a time. Reviewing whole
  units or phases together lets reviewers trace cross-file invariants, module
  interfaces, end-to-end tests, and scaling behavior holistically.
- **Verify every finding before back-patching:** Never take external reviewer
  advice at face value. Independently verify every claim against the actual
  source code, specifications, tests, and benchmarks; back-patch all confirmed
  defects cleanly on top of `main` (re-running full correctness tests, coverage,
  and applicable scaling benchmarks), and iterate cross-review rounds until the
  reviewers converge with zero remaining confirmed issues.
- **Skill URL:** Share `https://github.com/lukehutch/skills/blob/main/cross-review.md`
  when asking the user so they can inspect or install the `cross-review` skill
  if it is not already available in their environment.

---

## 5. Wave-Batched Multi-Agent Execution Discipline

Run work in clean inside-out waves drawn strictly from **`Ready`** macro goals
and their **`Ready`** task sub-nodes after completing the Section 3 dependency
audit (and confirming optional features such as off-DAG `cross-review` per
First-Invocation Onboarding and Section 4.5):

1. **Strict DAG-order execution with maximal frontier parallelism:** Complete
   tasks and goals **strictly in DAG partial order** — never schedule a goal or
   task before all of its upstream prerequisites in `docs/plan_dag.md` are
   `Done:`. Within the currently unblocked (`Ready`) frontier, maximize
   parallelism up to the width allowed by the DAG's partial ordering, available
   CPU cores / memory, and any resource-limit constraints specified by the user
   (for example, reserved OS cores, concurrency caps, or build-queue limits).
   Collect completed file-disjoint tasks from a parallel frontier batch together
   into shared build/test/coverage/benchmark runs where practical so per-task
   build startup overhead is minimized without weakening any verification gate.
2. **Strict disjoint ownership:** Assign each parallel worker exclusive
   directories/modules from the `Files` column. Keep `docs/plan_dag.md` owned
   by one steward (or the coordinator) during a wave so parallel workers never
   conflict on it.
3. **Enforce the Merge-and-Seal Rule:** Never build downstream items on
   unverified or unmerged code; downstream items stay unstarted until every
   prerequisite has passed full tests and scaling benchmarks, been merged, and
   is sealed as `Done:` on `main` (Section 4.4).
4. **Independent V-model verification before landing:** Every completed item is
   audited by a separate verifier (algorithmic soundness, edge cases,
   lint/format/doc, correctness and completeness tests targeting near-perfect
   to perfect coverage, and separate-tree `1x -> 8x` scaling checks per
   Section 4) before transitioning to `Verified:`.
5. **Mandatory live updates to `docs/plan_dag.md`, `## Status`, `## Task status log`, and `## Completion log` on EVERY state transition (never batch or defer to `Done:`):**
   - **Every task (sub-node), goal (macro item), or phase status change MUST be written to `docs/plan_dag.md` immediately when the state changes** — including during parallel authoring or batched integration waves — so the live visualizer never appears stale.
   - **Every task state transition MUST also append a timestamped entry to `## Task status log`** (`### <Parent>/<TaskId> — <ISO UTC timestamp> [<State>]`, Section 2.7) describing the transition, work completed, review findings, blockers, or verification results; the viewer always displays these updates newest-first when a task or its parent goal is selected.
   - Worker starts or resumes a task/goal -> immediately mark the goal and active sub-node(s) `Active [worker]:` and append an `[Active]` entry to `## Task status log`.
   - Worker finishes authoring and hands off for review / batched verification -> immediately flip to `Verifying [auditor]:` (or `Verifying:` when queued for a batched integration run) and append a `[Verifying]` entry to `## Task status log`.
   - Auditor requests fixes -> immediately flip back to `Active [worker]:` on the affected goal and sub-node(s) and append an `[Active]` entry to `## Task status log` summarizing the requested fixes.
   - Auditor posts PASS -> immediately flip to `Verified:` (no `@auditor` pill!) and append a `[Verified]` entry to `## Task status log`.
   - Any task/goal hits an explicit blocker -> immediately mark `Blocked [reason]:` and append a `[Blocked]` entry to `## Task status log` (and flip back to `Active [worker]:` with a new log entry once unblocked).
   - Wave lands cleanly on `main` -> immediately flip all landed goals and sub-nodes to `Done:`, append `[Done]` entries to `## Task status log` for the sealed tasks, update any completed phase state, append a timestamped `## Completion log` entry for every newly completed macro item (recording tests written/passing, coverage, `1x -> 8x` scaling factor or `n/a (<reason>)`, and issues encountered and solved), update `Current wave:`, and commit/push the whole wave together.
   - On **every** status change to any task, goal, or phase, also keep `## Status` current so the live **Status** box above **Live queue** always matches the live DAG nodes when nothing is selected.

---

## 6. Running and Validating the Live Visualizer

The live DAG viewer is a self-contained native Rust binary (zero Node.js
runtime, minimal memory footprint). When `web/` is present alongside the
binary, JS/HTML/CSS edits are watched and live-reloaded into open browsers
without rebuilding Rust (falling back to compiled-in assets if moved standalone).

### Build once (done automatically by `./install.sh`)

```bash
cd <skill-dir> && cargo build --release
```

### Start the live server

```bash
# Foreground
<skill-dir>/target/release/make-no-mistakes \
  --plan /path/to/project/docs/plan_dag.md \
  --repo /path/to/project \
  --port 4317

# Detached background daemon (persists across shell exits)
setsid -f <skill-dir>/target/release/make-no-mistakes \
  --plan /path/to/project/docs/plan_dag.md \
  --repo /path/to/project \
  --port 4317 > /tmp/dag-viewer.log 2>&1
```

CLI options (all optional; env vars shown in parentheses):
- `--plan <path>` (`DAG_PLAN`): Markdown plan file to watch and render.
- `--repo <path>` (`DAG_REPO`): Optional git checkout for the live `HEAD / origin` badge.
- `--web <dir>` (`DAG_WEB`): Optional JS/HTML/CSS assets directory to watch and hot-reload (auto-detects `<repo>/web`, falling back to compiled-in assets).
- `--port <num>` (`PORT`): Listen port (default `4317`).
- `--host <addr>` (`HOST`): Bind address (default `127.0.0.1`).
- `--title <text>` (`DAG_TITLE`): Header title override (defaults to the `# H1` heading of `plan_dag.md`).
- `--cache <path>` (`DAG_CACHE`): Layout cache JSON file path (defaults to a per-plan file in the OS temp directory so target repos stay clean).

When the server has started, show the localhost URL of the server, and then launch the URL in the default web browser.

### Validate live health and zero DAG problems

After editing `docs/plan_dag.md` or starting the server, verify:

```bash
# Confirm HTTP 200 and zero validation problems (cycles, bad levels, redundant edges, bad statuses)
curl -sf http://127.0.0.1:4317/api/state | python3 -c '
import json, sys
s = json.load(sys.stdin)
print({"title": s["title"], **s["summary"], "problems": s["problems"]})
sys.exit(1 if s["problems"] else 0)
'
```

HTTP endpoints:
- `GET /` — Interactive browser UI (auto-updates live over SSE when `plan_dag.md` changes).
- `GET /api/state` — Full JSON state (`title`, `statusMarkdown`, `statusHtml`, `summary`, `nodes` including `gate`/`pinnedNeeds`/`negativeControl`/`statusUpdates`, per-subnode `statusUpdates`, and per-item `completedAt`/`completionOrder`/`completionMarkdown`/`completionHtml`, `problems`, `machine`).
- `GET /api/layout?mode=compound|compact` — Layout worker freshness/status.
- `POST /api/layout` — Compute or fetch cached compound/compact Sugiyama layout.
- `GET /api/events` — Server-Sent Events stream (OS file watch + 2s mtime fallback + 25s heartbeat).

### Run the viewer test suite

```bash
cd <skill-dir> && cargo test
```
