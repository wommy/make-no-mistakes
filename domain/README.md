# Domain kernel

The planner plans itself. Run with Bun.

## Steps

1. Seed the plan with rings, goals, and needs.
2. Apply the Commands the domain emits until the ready set is empty.
3. Project `docs/plan_dag.json`.

Completion: every goal is `Done`, every invariant holds, every illegal or flaky command appears in `rejected`.

```bash
bun src/self-host.ts
bun src/Item.story.ts
```

## Protocol

`decide` returns one event or a rejection. `evolve` applies that event.

| From | Command | Event |
|------|---------|-------|
| Planned | BecomeReady | BecameReady |
| Ready | Claim | Claimed |
| Active | SubmitForAudit | SubmittedForAudit |
| Verifying | AuditPass (perfect) | AuditPassed |
| Verified (perfect) | Seal | Sealed |

Perfect means `testsPassed === testsTotal > 0`, coverage ≥ 95, scaling ≤ 9, `deterministic: true`.

Any other transition is a rejection (`IllegalTransition` or `FlakyOrIncompleteVerification`). Invariants (acyclic, statusConsistent, ownershipDisjoint) refuse inside `decide` before an event is recorded.

## Pointers

| Need | File |
|------|------|
| Protocol (decide / evolve) | `src/Item.protocol.ts` |
| Invariants inside decide | `src/decide.ts` |
| Stories | `src/Item.story.ts` |
| Item machine | `src/machines/Item.machine.ts` |
| Self-host loop | `src/self-host.ts` |
| JSON projection | `src/projections/PlanJson.projection.ts` |

JSON is the structured store. Markdown is a view of it.
