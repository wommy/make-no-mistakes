/**
 * PlanFrontier.aggregate.ts
 * One map of item statuses. BecomeReady reads it so a need that is not Done
 * is a rejection, not a later surprise.
 */

import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { StatusFolded } from "./FoldStatus.command.ts"

export const PlanFrontierId = Schema.String.pipe(Schema.brand("PlanFrontierId"))
export type PlanFrontierId = typeof PlanFrontierId.Type

const State = Schema.TaggedStruct("Frontier", {
  rows: Schema.Array(Schema.Struct({ itemId: Schema.String, status: Schema.String })),
})

export class PlanFrontier extends Domain.Aggregate("PlanFrontier", {
  id: PlanFrontierId,
  state: State,
  initial: { _tag: "Frontier", rows: [] },
  events: [StatusFolded],
  evolve: {
    StatusFolded: (s, e) => ({
      _tag: "Frontier" as const,
      rows: [...s.rows.filter((r) => r.itemId !== e.itemId), { itemId: e.itemId, status: e.status }],
    }),
  },
}) {}
