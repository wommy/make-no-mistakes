/**
 * Need.decision.ts
 * Reads both items. Refuses a self-need and a direct cycle (to already needs from).
 * Records NeedDeclared on both so each carries the edge.
 */

import * as Domain from "@alchemy.run/domain"
import { Item } from "./Item.aggregate.ts"
import { DeclareNeed, NeedDeclared, Cycle } from "./DeclareNeed.command.ts"

const needsOf = (state: { needs?: readonly string[] }) => state.needs ?? []

export class Need extends Domain.Decision(DeclareNeed, {
  reads: { from: Item, to: Item },
  keyOf: (cmd) => ({ from: cmd.from, to: cmd.to }),
  decide: ({ from, to }, cmd) => {
    if (from.id === to.id) return new Cycle({ from: cmd.from, to: cmd.to })
    if (needsOf(to.state).includes(from.id)) return new Cycle({ from: cmd.from, to: cmd.to })
    return [
      from.record(new NeedDeclared({ from: cmd.from, to: cmd.to })),
      to.record(new NeedDeclared({ from: cmd.from, to: cmd.to })),
    ]
  },
}) {}
