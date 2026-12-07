/**
 * prove.ts
 * Alchemy Prove on Item. Verify.model on Plan so the decision that records
 * NeedDeclared is part of the proof.
 */

import * as Prove from "@alchemy.run/domain/Prove"
import * as Verify from "@alchemy.run/domain/Verify"
import { NodeFileSystem, NodePath } from "@effect/platform-node"
import { Effect } from "effect"
import { Item } from "./Item.aggregate.ts"
import { Plan } from "./Plan.model.ts"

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
    Verify.model(Plan).pipe(Effect.provide(NodeFileSystem.layer), Effect.provide(NodePath.layer)),
  )
  console.log("Plan Verify: verified")
  console.log(Verify.render(model).slice(0, 400))
} catch (e) {
  console.log("Plan Verify:")
  console.log(String((e as any)?.message || e).slice(0, 500))
}
