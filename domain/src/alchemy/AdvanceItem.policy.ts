/**
 * AdvanceItem.policy.ts
 * When an item becomes Ready, claim it. When it is Verified, seal it.
 * Idempotent: Already* rejections are ignored. No long-term state.
 */

import * as Domain from "@alchemy.run/domain"
import * as Effect from "effect/Effect"
import { Item } from "./Item.aggregate.ts"
import { BecameReady } from "./BecomeReady.command.ts"
import { AuditPassed } from "./AuditPass.command.ts"
import { Claim } from "./Claim.command.ts"
import { Seal } from "./Seal.command.ts"
import { ItemId } from "./Item.id.ts"

export class AdvanceItem extends Domain.Policy("AdvanceItem", {
  from: Item,
  on: [BecameReady, AuditPassed],
}) {}

export const AdvanceItemLive = AdvanceItem.toLayer(
  Effect.gen(function* () {
    const items = yield* Item
    return Effect.fn(function* ({ source, event }) {
      if (event._tag === "BecameReady") {
        yield* items
          .send(new Claim({ itemId: ItemId.make(source.id), worker: "domain" }))
          .pipe(Effect.catchTag("IllegalTransition", () => Effect.void))
      }
      if (event._tag === "AuditPassed") {
        yield* items
          .send(new Seal({ itemId: ItemId.make(source.id), notes: "sealed by policy" }))
          .pipe(Effect.catchTag("IllegalTransition", () => Effect.void), Effect.catchTag("FlakyVerification", () => Effect.void))
      }
    })
  }),
)
