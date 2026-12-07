/**
 * PlanOwnership.aggregate.ts
 * Keyed by worker. Free or Holding one item.
 * Two claims for one worker read this instance. Exactly one wins.
 */

import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { Held, Released } from "./Held.event.ts"
import { ItemId } from "./Item.id.ts"

export const WorkerId = Schema.String.pipe(Schema.brand("WorkerId"))
export type WorkerId = typeof WorkerId.Type

const State = Schema.Union([
  Schema.TaggedStruct("Free", {}),
  Schema.TaggedStruct("Holding", { itemId: ItemId }),
])

export class PlanOwnership extends Domain.Aggregate("PlanOwnership", {
  id: WorkerId,
  state: State,
  initial: { _tag: "Free" },
  events: [Held, Released],
  evolve: {
    Held: (_, e) => ({ _tag: "Holding" as const, itemId: e.itemId }),
    Released: () => ({ _tag: "Free" as const }),
  },
}) {}
