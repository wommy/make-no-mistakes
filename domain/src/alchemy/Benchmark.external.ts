/**
 * Benchmark.external.ts
 * The 1x→8x run lives outside the model. A story stubs it; a Layer is the real runner.
 */

import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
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
