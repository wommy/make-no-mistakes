# Domain kernel

The planner plans itself.

## Steps

1. Seed rings, goals, and needs.
2. Apply emitted Commands until none remain.
3. Project `docs/plan_dag.json`.

Done when every goal is `Done`, every invariant holds, and `rejected` lists every refused command.

```bash
bun src/self-host.ts
bun src/Item.story.ts
```

## Protocol

`decide` returns one event. `evolve` applies it.

| From | Command | Event |
|------|---------|-------|
| Planned | BecomeReady | BecameReady |
| Ready | Claim | Claimed |
| Active | SubmitForAudit | SubmittedForAudit |
| Verifying | AuditPass | AuditPassed |
| Verified | Seal | Sealed |

`AuditPass` and `Seal` record only when the payload is perfect: `testsPassed === testsTotal > 0`, coverage ≥ 95, scaling ≤ 9, `deterministic: true`.

`decideWithInvariants` records the event only when the next state is acyclic, status-consistent, and ownership-disjoint.

## Pointers

| Leading word | File |
|--------------|------|
| protocol | `src/Item.protocol.ts` |
| decide | `src/decide.ts` |
| story | `src/Item.story.ts` |
| machine | `src/machines/legal.ts` |
| self-host | `src/self-host.ts` |
| projection | `src/projections/PlanJson.projection.ts` |

JSON is the store. Markdown is a view.
