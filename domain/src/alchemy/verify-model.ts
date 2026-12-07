/**
 * verify-model.ts
 * Verify the Plan model through its Api.
 */

import * as Verify from "@alchemy.run/domain/Verify"
import { NodeFileSystem, NodePath } from "@effect/platform-node"
import { Effect } from "effect"
import { Plan } from "./Plan.model.ts"
import { PlanApi } from "./Plan.api.ts"

try {
  const report = await Effect.runPromise(
    Verify.model(Plan, { apis: [PlanApi], source: new URL("./Plan.model.ts", import.meta.url), depth: 2, budget: 40, allow: { truncated: true } }).pipe(
      Effect.provide(NodeFileSystem.layer),
      Effect.provide(NodePath.layer),
    ),
  )
  console.log("Plan Verify: verified")
  console.log(Verify.render(report).slice(0, 600))
} catch (e) {
  console.log("Plan Verify:")
  console.log(String((e as any)?.message || e).slice(0, 800))
}
