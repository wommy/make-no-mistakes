/**
 * BecomeReady.decision.ts
 * The sealed frontier. An item becomes Ready only when every need is Done.
 * A missing need is a rejection. No needs means ready.
 */

import * as Domain from "@alchemy.run/domain"
import { Item } from "./Item.aggregate.ts"
import { PlanGraph, PlanGraphId } from "./PlanGraph.aggregate.ts"
import { PlanFrontier, PlanFrontierId } from "./PlanFrontier.aggregate.ts"
import { BecomeReady, BecameReady } from "./BecomeReady.command.ts"
import { NeedsNotDone } from "./NeedsNotDone.rejection.ts"
import { IllegalTransition } from "./IllegalTransition.rejection.ts"

const PLAN = PlanGraphId.make("plan")
const FRONTIER = PlanFrontierId.make("plan")

export class ReadyWhenNeedsDone extends Domain.Decision(BecomeReady, {
  reads: { item: Item, graph: PlanGraph, frontier: PlanFrontier },
  keyOf: (cmd) => ({ item: cmd.itemId, graph: PLAN, frontier: FRONTIER }),
  decide: ({ item, graph, frontier }, cmd) => {
    if (item.state._tag !== "Planned") {
      return new IllegalTransition({ from: item.state._tag, command: "BecomeReady" })
    }
    const waiting = graph.state.edges
      .filter((e) => e.to === item.id)
      .map((e) => e.from)
      .filter((from) => !frontier.state.rows.some((r) => r.itemId === from && r.status === "Done"))
    if (waiting.length > 0) return new NeedsNotDone({ itemId: cmd.itemId, waiting })
    return [item.record(new BecameReady())]
  },
  transitions: ({ before, after, events }) =>
    events.length === 0 || (before.item._tag === "Planned" && after.item._tag === "Ready"),
}) {}
