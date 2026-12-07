/**
 * ExpireClaim.policy.ts
 * Claimed arms a release. Sealed cancels it.
 * The command id is stable, so a redelivery replaces the same deadline.
 */

import * as Domain from "@alchemy.run/domain"
import * as Effect from "effect/Effect"
import { Item } from "./Item.aggregate.ts"
import { Claimed } from "./Claim.command.ts"
import { Sealed } from "./Seal.command.ts"
import { Release } from "./Release.command.ts"
import { ItemId } from "./Item.id.ts"

export class ExpireClaim extends Domain.Policy("ExpireClaim", {
  from: Item,
  on: [Claimed, Sealed],
}) {}

export const ExpireClaimLive = ExpireClaim.toLayer(
  Effect.gen(function* () {
    const items = yield* Item
    return Effect.fn(function* ({ source, event }) {
      const commandId = `release-${source.id}`
      if (event._tag === "Claimed") {
        yield* items.schedule(
          new Release({ itemId: ItemId.make(source.id), worker: event.worker }),
          { after: "1 hour", commandId },
        )
      }
      if (event._tag === "Sealed") {
        yield* items.unschedule(source, commandId).pipe(
          Effect.catchTag("NotScheduled", () => Effect.void),
          Effect.catchTag("AlreadyCancelled", () => Effect.void),
          Effect.catchTag("AlreadyExecuted", () => Effect.void),
        )
      }
    })
  }),
)
