/**
 * VerifyItem.saga.ts
 * Activities: call the benchmark, then audit. A flaky result fails the step.
 * The policy starts this and does not wait.
 */

import * as Domain from "@alchemy.run/domain"
import * as Effect from "effect/Effect"
import { Activity } from "effect/workflow"
import { ItemId } from "./Item.id.ts"
import { Item } from "./Item.aggregate.ts"
import { Benchmark } from "./Benchmark.external.ts"
import { AuditPass } from "./AuditPass.command.ts"
import { FlakyVerification } from "./FlakyVerification.rejection.ts"
import { FailVerification } from "./FailVerification.command.ts"

const isPerfect = (v: { testsPassed: number; testsTotal: number; coverage: number; scalingFactor: number; deterministic: boolean }) =>
  v.testsPassed === v.testsTotal && v.testsTotal > 0 && v.coverage >= 95 && v.scalingFactor <= 9 && v.deterministic

export class VerifyItem extends Domain.Saga("VerifyItem", {
  key: ItemId,
  input: { itemId: ItemId },
  rejects: [FlakyVerification],
}) {}

export const VerifyItemLive = VerifyItem.toLayer(
  Effect.gen(function* () {
    const items = yield* Item
    const bench = yield* Benchmark
    return Effect.fn(function* ({ itemId }) {
      const result = yield* Activity.make({
        name: "benchmark",
        execute: bench.run({ itemId }),
      })
      if (!isPerfect(result)) {
        yield* Activity.make({
          name: "fail",
          execute: items.send(new FailVerification({ itemId, reason: "benchmark not perfect" })),
        })
        return yield* new FlakyVerification({ reason: "benchmark not perfect" })
      }
      yield* Activity.make({
        name: "audit",
        execute: items.send(new AuditPass({ itemId, ...result })).pipe(Effect.catchTag("IllegalTransition", () => Effect.void)),
      })
    })
  }),
)
