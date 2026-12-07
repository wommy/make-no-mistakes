/**
 * FoldStatus.policy.ts
 * Every item fact updates the frontier map. BecomeReady reads that map.
 */

import * as Domain from "@alchemy.run/domain"
import * as Effect from "effect/Effect"
import { Item } from "./Item.aggregate.ts"
import { BecameReady } from "./BecomeReady.command.ts"
import { Claimed } from "./Claim.command.ts"
import { SubmittedForAudit } from "./SubmitForAudit.command.ts"
import { AuditPassed } from "./AuditPass.command.ts"
import { Sealed } from "./Seal.command.ts"
import { PlanFrontier, PlanFrontierId } from "./PlanFrontier.aggregate.ts"
import { FoldStatus as FoldStatusCmd } from "./FoldStatus.command.ts"
import { ItemId } from "./Item.id.ts"

const frontier = PlanFrontierId.make("plan")

const statusOf = (tag: string) =>
  tag === "BecameReady" ? "Ready"
  : tag === "Claimed" ? "Active"
  : tag === "SubmittedForAudit" ? "Verifying"
  : tag === "AuditPassed" ? "Verified"
  : tag === "Sealed" ? "Done"
  : "Planned"

export class FoldStatus extends Domain.Policy("FoldStatus", {
  from: Item,
  on: [BecameReady, Claimed, SubmittedForAudit, AuditPassed, Sealed],
}) {}

export const FoldStatusLive = FoldStatus.toLayer(
  Effect.gen(function* () {
    const frontiers = yield* PlanFrontier
    return Effect.fn(function* ({ source, event }) {
      yield* frontiers.send(new FoldStatusCmd({ frontierId: frontier, itemId: ItemId.make(source.id), status: statusOf(event._tag) }))
    })
  }),
)
