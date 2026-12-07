/**
 * PlanFrontier.aggregate.ts
 * One map of item statuses. BecomeReady reads it so a need that is not Done
 * is a rejection, not a later surprise.
 */

import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { FoldStatus, StatusFolded } from "./FoldStatus.command.ts"

import { PlanFrontierId } from "./PlanFrontier.id.ts"
export { PlanFrontierId }

const State = Schema.TaggedStruct("Frontier", {
  rows: Schema.Array(Schema.Struct({ itemId: Schema.String, status: Schema.String })),
})

export class PlanFrontier extends Domain.Aggregate("PlanFrontier", {
  id: PlanFrontierId,
  state: State,
  initial: { _tag: "Frontier", rows: [] },
  commands: [FoldStatus],
  keyOf: (cmd) => cmd.frontierId,
  events: [StatusFolded],
  decide: {
    FoldStatus: (_s, cmd) => [new StatusFolded({ itemId: cmd.itemId, status: cmd.status })],
  },
  evolve: {
    StatusFolded: (s, e) => ({
      _tag: "Frontier" as const,
      rows: [...s.rows.filter((r) => r.itemId !== e.itemId), { itemId: e.itemId, status: e.status }],
    }),
  },
}) {}
