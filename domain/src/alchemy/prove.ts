/**
 * prove.ts
 * Alchemy Prove on Item. Verify.model on Plan so the decision that records
 * NeedDeclared is part of the proof.
 */

import * as Prove from "@alchemy.run/domain/Prove"
import * as Verify from "@alchemy.run/domain/Verify"
import { NodeFileSystem, NodePath } from "@effect/platform-node"
import { Effect, Layer } from "effect"
import { Story } from "@alchemy.run/domain/Story"
import { Item } from "./Item.aggregate.ts"
import { Plan } from "./Plan.model.ts"
import { PlanApi } from "./Plan.api.ts"
import { AdvanceItemLive } from "./AdvanceItem.policy.ts"
import { AdvanceWaveLive } from "./AdvanceWave.policy.ts"
import { FoldStatusLive } from "./FoldStatus.policy.ts"
import { ExpireClaimLive } from "./ExpireClaim.policy.ts"
import { VerifyItemLive } from "./VerifyItem.saga.ts"
import { PlanMarkdownLive, MemoryPlanStore, PlanStore } from "./PlanMarkdown.projection.ts"
import { PlanTablesLive, MemoryPlanTables, PlanTablesStore } from "./PlanTables.projection.ts"
import { Benchmark } from "./Benchmark.external.ts"
import { PlanRowsLive } from "./PlanRows.query.ts"

try {
  const report = await Effect.runPromise(
    Prove.invariants(Item, { source: new URL("./Item.aggregate.ts", import.meta.url) }).pipe(
      Effect.provide(NodeFileSystem.layer),
      Effect.provide(NodePath.layer),
    ),
  )
  console.log("Item Prove: proved")
  console.log(Prove.render(report).slice(0, 400))
} catch (e) {
  console.log("Item Prove bound:")
  console.log(String((e as any)?.message || e).slice(0, 500))
}

try {
  const model = await Effect.runPromise(
    Verify.model(Plan, {
    depth: 3,
    apis: [PlanApi],
    source: new URL("./Plan.model.ts", import.meta.url),
    story: Story.make(Plan, { layer: Layer.mergeAll(AdvanceItemLive, AdvanceWaveLive, FoldStatusLive, ExpireClaimLive, VerifyItemLive, PlanMarkdownLive, PlanTablesLive, PlanRowsLive).pipe(Layer.provide(Layer.succeed(PlanStore, MemoryPlanStore)), Layer.provide(Layer.succeed(PlanTablesStore, MemoryPlanTables))), stub: [Benchmark] }),
  }).pipe(Effect.provide(NodeFileSystem.layer), Effect.provide(NodePath.layer)),
  )
  console.log("Plan Verify: verified")
  const transitions = model.rules.filter((r) => r.kind === "transition")
  console.log("transitions", transitions.length)
  for (const r of transitions.slice(0, 8)) console.log("-", r.name ?? r.kind, r.status)
} catch (e) {
  console.log("Plan Verify:")
  console.log(String((e as any)?.message || e).slice(0, 500))
}
