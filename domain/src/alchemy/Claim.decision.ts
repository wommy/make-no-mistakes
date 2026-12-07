/**
 * Claim.decision.ts
 * Reads the item and the worker's hold. The actor must be the worker.
 * A hold that is already Holding is AlreadyClaimed. Two claims for one
 * worker read one instance, so exactly one wins.
 */

import * as Domain from "@alchemy.run/domain"
import * as Effect from "effect/Effect"
import { Item } from "./Item.aggregate.ts"
import { PlanOwnership, WorkerId } from "./PlanOwnership.aggregate.ts"
import { Claim, Claimed } from "./Claim.command.ts"
import { Held } from "./Held.event.ts"
import { IllegalTransition } from "./IllegalTransition.rejection.ts"
import { AlreadyClaimed, NotTheActor } from "./AlreadyClaimed.rejection.ts"
import { CurrentActor } from "./CurrentActor.context.ts"

export class ClaimOne extends Domain.Decision(Claim, {
  reads: { item: Item, hold: PlanOwnership },
  keyOf: (cmd) => ({ item: cmd.itemId, hold: WorkerId.make(cmd.worker) }),
  decide: Effect.fn(function* ({ item, hold }, cmd) {
    const actor = yield* CurrentActor
    if (actor.id !== cmd.worker) return yield* new NotTheActor({ worker: cmd.worker, actor: actor.id })
    if (item.state._tag !== "Ready") return yield* new IllegalTransition({ from: item.state._tag, command: "Claim" })
    if (hold.state._tag === "Holding") return yield* new AlreadyClaimed({ worker: cmd.worker, holding: hold.state.itemId })
    return [item.record(new Claimed({ worker: cmd.worker })), hold.record(new Held({ itemId: cmd.itemId }))]
  }),
  transitions: ({ before, after, events }) =>
    events.length === 0 || (before.item._tag === "Ready" && after.item._tag === "Active" && before.hold._tag === "Free" && after.hold._tag === "Holding"),
}) {}
