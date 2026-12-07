/**
 * Need.decision.ts
 * Reads both items and the plan graph. Refuses any cycle, not only a direct one.
 */

import * as Domain from "@alchemy.run/domain"
import * as Graph from "effect/Graph"
import { Item } from "./Item.aggregate.ts"
import { PlanGraph, PlanGraphId } from "./PlanGraph.aggregate.ts"
import { DeclareNeed, NeedDeclared, Cycle } from "./DeclareNeed.command.ts"

const PLAN = PlanGraphId.make("plan")

const wouldCycle = (edges: ReadonlyArray<{ from: string; to: string }>, from: string, to: string) => {
  const next = [...edges, { from, to }]
  const g = Graph.directed<string, string>((m) => {
    const idx = new Map<string, number>()
    const ids = new Set<string>([from, to])
    for (const e of next) { ids.add(e.from); ids.add(e.to) }
    for (const id of ids) idx.set(id, Graph.addNode(m, id) as number)
    for (const e of next) Graph.addEdge(m, idx.get(e.from)!, idx.get(e.to)!, "needs")
  })
  return !Graph.isAcyclic(g)
}

export class Need extends Domain.Decision(DeclareNeed, {
  reads: { from: Item, to: Item, graph: PlanGraph },
  keyOf: (cmd) => ({ from: cmd.from, to: cmd.to, graph: PLAN }),
  decide: ({ from, to, graph }, cmd) => {
    if (from.id === to.id || wouldCycle(graph.state.edges, cmd.from, cmd.to)) {
      return new Cycle({ from: cmd.from, to: cmd.to })
    }
    return [
      from.record(new NeedDeclared({ from: cmd.from, to: cmd.to })),
      to.record(new NeedDeclared({ from: cmd.from, to: cmd.to })),
      graph.record(new NeedDeclared({ from: cmd.from, to: cmd.to })),
    ]
  },
}) {}
