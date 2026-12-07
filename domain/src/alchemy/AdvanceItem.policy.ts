/**
 * AdvanceItem.policy.ts
 * Ready → claim. SubmittedForAudit → start VerifyItem (do not wait).
 * AuditPassed → seal. Idempotent on the rejections it expects.
 */

import * as Domain from "@alchemy.run/domain"
import * as Effect from "effect/Effect"
import { Item } from "./Item.aggregate.ts"
import { BecameReady } from "./BecomeReady.command.ts"
import { SubmittedForAudit } from "./SubmitForAudit.command.ts"
import { AuditPassed } from "./AuditPass.command.ts"
import { Claim } from "./Claim.command.ts"
import { ClaimOne } from "./Claim.decision.ts"
import { Seal } from "./Seal.command.ts"
import { ItemId } from "./Item.id.ts"
import { VerifyItem } from "./VerifyItem.saga.ts"
import { CurrentActor } from "./CurrentActor.context.ts"

export class AdvanceItem extends Domain.Policy("AdvanceItem", {
  from: Item,
  on: [BecameReady, SubmittedForAudit, AuditPassed],
}) {}

export const AdvanceItemLive = AdvanceItem.toLayer(
  Effect.gen(function* () {
    const items = yield* Item
    const claims = yield* ClaimOne
    const verify = yield* VerifyItem
    return Effect.fn(function* ({ source, event }) {
      if (event._tag === "BecameReady") {
        yield* claims
          .send(new Claim({ itemId: ItemId.make(source.id), worker: "domain" })).pipe(Effect.provideService(CurrentActor, { id: "domain", role: "system" as const }))
          .pipe(Effect.catchTag("IllegalTransition", () => Effect.void))
      }
      if (event._tag === "SubmittedForAudit") {
        yield* verify.start(source, { itemId: ItemId.make(source.id) })
      }
      if (event._tag === "AuditPassed") {
        yield* items
          .send(new Seal({ itemId: ItemId.make(source.id), notes: "sealed by policy" }))
          .pipe(Effect.catchTag("IllegalTransition", () => Effect.void), Effect.catchTag("FlakyVerification", () => Effect.void))
      }
    })
  }),
)
