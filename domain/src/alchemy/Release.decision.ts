/**
 * Release.decision.ts
 * Never rejects. Records Released on the hold, and ClaimExpired on the item
 * only when it is Active. A late expiry after seal records nothing on the item.
 */

import * as Domain from "@alchemy.run/domain"
import { Item } from "./Item.aggregate.ts"
import { PlanOwnership, WorkerId } from "./PlanOwnership.aggregate.ts"
import { Release } from "./Release.command.ts"
import { ClaimExpired } from "./Expire.command.ts"
import { Released } from "./Held.event.ts"

export class ReleaseHold extends Domain.Decision(Release, {
  reads: { item: Item, hold: PlanOwnership },
  keyOf: (cmd) => ({ item: cmd.itemId, hold: WorkerId.make(cmd.worker) }),
  decide: ({ item, hold }) => {
    const events = [hold.record(new Released())]
    if (item.state._tag === "Active") events.push(item.record(new ClaimExpired({ worker: "released" })))
    return events
  },
}) {}
