/**
 * PlanGraph.aggregate.ts
 * One instance holds every need edge. The Need decision reads it so a
 * cycle of any length is refused before an event is recorded.
 */

import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { NeedDeclared } from "./DeclareNeed.command.ts"

export const PlanGraphId = Schema.String.pipe(Schema.brand("PlanGraphId"))
export type PlanGraphId = typeof PlanGraphId.Type

const State = Schema.TaggedStruct("Graph", {
  edges: Schema.Array(Schema.Struct({ from: Schema.String, to: Schema.String })),
})

export class PlanGraph extends Domain.Aggregate("PlanGraph", {
  id: PlanGraphId,
  state: State,
  initial: { _tag: "Graph", edges: [] },
  events: [NeedDeclared],
  evolve: {
    NeedDeclared: (s, e) => ({
      _tag: "Graph" as const,
      edges: s.edges.some((x) => x.from === e.from && x.to === e.to) ? s.edges : [...s.edges, { from: e.from, to: e.to }],
    }),
  },
}) {}
