/**
 * VerifyItem.saga.ts
 * Long process: submit, wait for the benchmark, audit, seal.
 * A policy starts it and does not wait. Compensation records a failure fact.
 */

import * as Domain from "@alchemy.run/domain"
import * as Effect from "effect/Effect"
import { ItemId } from "./Item.id.ts"
import { Item } from "./Item.aggregate.ts"
import { FlakyVerification } from "./FlakyVerification.rejection.ts"

export class VerifyItem extends Domain.Saga("VerifyItem", {
  key: ItemId,
  input: { itemId: ItemId },
  rejects: [FlakyVerification],
}) {}

export const VerifyItemLive = VerifyItem.toLayer(
  Effect.gen(function* () {
    const items = yield* Item
    return Effect.fn(function* ({ itemId }) {
      yield* Effect.log(`verify ${itemId}`)
      return items
    })
  }),
)
