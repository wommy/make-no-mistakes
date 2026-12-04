# make-no-mistakes — Effect-TS Domain Kernel (dogfooded)

The planner planning itself. Pure TypeScript, run with Bun.

## Projection model

- **Primary store:** `docs/plan_dag.json` — structured, typed, bidirectional.
- **Markdown view:** `docs/plan_dag.md` — pure render of the JSON for the existing d3-dag viewer.
- **Event log** is the single source of truth. Both JSON and Markdown derive from it.

## Protocol (illegal jumps are impossible)

There is no `TransitionStatus` command. The only commands that change an item are:

- `BecomeReady` (only from Planned) → `BecameReady`
- `Claim` (only from Ready) → `Claimed`
- `SubmitForAudit` (only from Active) → `SubmittedForAudit`
- `AuditPass` (only from Verifying) → `AuditPassed`
- `Seal` (only from Verified) → `Sealed`

`decide` returns that single event or a typed `IllegalTransition` rejection. `evolve` only applies. A `Planned → Done` jump cannot be constructed.

| Block | File |
|-------|------|
| Aggregate / Protocol | `src/Item.protocol.ts` |
| Item machine (xstate-effect) | `src/machines/Item.machine.ts` |
| Views | `src/views/*.view.ts` |
| Projection | `src/projections/PlanJson.projection.ts` |
| Machines | `src/machines/wave.ts` |
| Saga | `src/sagas/Verification.saga.ts` |
| Policy | `src/policies/Wave.policy.ts` |
| Invariants | `src/invariants.ts` |
| Self-host | `src/self-host.ts` |

## Run

```bash
bun src/self-host.ts
```

The domain seeds the plan, seals the kernel, then repeatedly applies the Commands it itself emits until the ready set is empty or everything is Done. Invariants are checked. The Wave machine and Verification saga run over whatever remains. `docs/plan_dag.json` is the structured output.
