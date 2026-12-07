/**
 * Benchmark.external.ts
 * Memory adapter returns perfect for any id that does not contain "flaky".
 */

import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import * as Effect from "effect/Effect"
import { ItemId } from "./Item.id.ts"

export class Benchmark extends Domain.ExternalSystem("Benchmark", {
  run: {
    args: { itemId: ItemId },
    success: {
      testsPassed: Schema.Number,
      testsTotal: Schema.Number,
      coverage: Schema.Number,
      scalingFactor: Schema.Number,
      deterministic: Schema.Boolean,
    },
  },
}) {}

const perfect = { testsPassed: 18, testsTotal: 18, coverage: 98.2, scalingFactor: 7.4, deterministic: true }
const flaky = { testsPassed: 17, testsTotal: 18, coverage: 94, scalingFactor: 11, deterministic: false }

export const BenchmarkLive = Benchmark.toLayer(
  Effect.succeed({
    run: ({ itemId }) => Effect.succeed(String(itemId).includes("flaky") ? flaky : perfect),
  }),
)
