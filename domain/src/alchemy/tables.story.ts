/**
 * tables.story.ts
 * The fold is pure. Events in, items and wave out.
 */

import { Effect } from "effect"
import { MemoryPlanTables } from "./PlanTables.projection.ts"

await Effect.runPromise(
  MemoryPlanTables.apply([
    { id: "Item/R0-01:1", itemId: "R0-01", kind: "BecameReady", at: "1" },
    { id: "Item/R0-01:2", itemId: "R0-01", kind: "Sealed", at: "2" },
    { id: "PlanGraph/plan:1", itemId: "plan", kind: "NeedDeclared", at: "3", from: "R0-02", to: "R0-01" },
  ]),
)
const snap = await Effect.runPromise(MemoryPlanTables.snapshot())
const ok =
  snap.events.length === 3 &&
  snap.items.some((i) => i.id === "R0-01" && i.status === "Done") &&
  snap.edges.some((e) => e.from === "R0-02" && e.to === "R0-01") &&
  snap.wave === "Merged"
console.log(ok ? "PASS" : "FAIL", "events write, items and edges fold, wave is Merged", JSON.stringify(snap))
if (!ok) process.exit(1)
