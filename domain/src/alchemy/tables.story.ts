/**
 * tables.story.ts
 * The fold is pure. Events in, items and wave out.
 * The log is durable, so this story uses its own rows and ignores prior ones.
 */

import { Effect } from "effect"
import { MemoryPlanTables } from "./PlanTables.projection.ts"

await Effect.runPromise(
  MemoryPlanTables.apply([
    { id: "Item/story-1:1", itemId: "story-1", kind: "BecameReady", at: "1" },
    { id: "Item/story-1:2", itemId: "story-1", kind: "Sealed", at: "2" },
    { id: "PlanGraph/plan:story", itemId: "plan", kind: "NeedDeclared", at: "3", from: "story-2", to: "story-1" },
  ]),
)
const snap = await Effect.runPromise(MemoryPlanTables.snapshot())
const ok =
  snap.events.some((e) => e.itemId === "story-1" && e.kind === "Sealed") &&
  snap.items.some((i) => i.id === "story-1" && i.status === "Done") &&
  snap.edges.some((e) => e.from === "story-2" && e.to === "story-1") &&
  typeof snap.wave === "string"
console.log(ok ? "PASS" : "FAIL", "events write, items and edges fold", JSON.stringify({
  story: snap.items.find((i) => i.id === "story-1"),
  edge: snap.edges.find((e) => e.from === "story-2"),
  wave: snap.wave,
}))
if (!ok) process.exit(1)
