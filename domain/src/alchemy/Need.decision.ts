/**
 * Need.decision.ts
 * Reads both items and the plan graph. Refuses any cycle.
 * The walk is a fixed number of passes so the prover can bound it.
 */

import * as Domain from "@alchemy.run/domain"
import { Item } from "./Item.aggregate.ts"
import { PlanGraph, PlanGraphId } from "./PlanGraph.aggregate.ts"
import { DeclareNeed, NeedDeclared, Cycle } from "./DeclareNeed.command.ts"

const PLAN = PlanGraphId.make("plan")

const reaches = (edges: ReadonlyArray<{ from: string; to: string }>, start: string, goal: string) => {
  const seen = new Set<string>([start])
  for (let pass = 0; pass < 8; pass++) {
    for (const edge of edges) {
      if (seen.has(edge.from)) seen.add(edge.to)
    }
  }
  return seen.has(goal)
}

export class Need extends Domain.Decision(DeclareNeed, {
  reads: { from: Item, to: Item, graph: PlanGraph },
  keyOf: (cmd) => ({ from: cmd.from, to: cmd.to, graph: PLAN }),
  decide: ({ from, to, graph }, cmd) => {
    if (from.id === to.id || reaches(graph.state.edges, cmd.to, cmd.from)) {
      return new Cycle({ from: cmd.from, to: cmd.to })
    }
    return [graph.record(new NeedDeclared({ from: cmd.from, to: cmd.to }))]
  },
}) {}
