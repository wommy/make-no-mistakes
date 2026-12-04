# make-no-mistakes Domain Kernel

Current wave: R3-01, R4-01

## Rings

| Ring | Title |
|------|--------|
| R0 | Domain Kernel |
| R1 | Views + Projections |
| R2 | Status Machines |
| R3 | Command Protocol |
| R4 | JSON Projection + Markdown View |
| R5 | Self-hosting |

## Items by level

| Level | Id | Title | Size | Hard | Needs | Files |
|-------|----|-------|------|------|-------|-------|
| 0 | R0-01 | Done: Core Schemas + Status union | S | no | none | `src/domain.ts` |
| 1 | R0-02 | Done: Acyclicity + levels | M | yes | R0-01 | `src/domain.ts`, `src/levels.ts` |
| 2 | R1-01 | Done: Full evolve + replay + modules | M | no | R0-02 | `src/domain.ts` |
| 3 | R1-02 | Done: Status consistency + ready view | M | no | R1-01 | `src/domain.ts` |
| 4 | R1-03 | Done: CurrentDAG + ReadySet views | M | no | R1-02 | `src/views/` |
| 4 | R2-01 | Done: Item status machine | L | yes | R1-02 | `src/machines/item.ts` |
| 5 | R3-01 | Active [agent]: Command service | L | yes | R2-01 | `src/commands.ts` |
| 5 | R4-01 | Active [agent]: PlanJson projection (structured store) | M | no | R1-03 | `src/projections/PlanJson.projection.ts` |
| 6 | R4-02 | Markdown view over JSON | S | no | R4-01 | `src/views/PlanMarkdown.view.ts` |
| 7 | R5-01 | Domain finishes remaining work | L | yes | R3-01, R4-02 | `docs/plan_dag.json` |

## Status

Ready: none

---
Generated from docs/plan_dag.json. JSON is the structured store; Markdown is a view.
