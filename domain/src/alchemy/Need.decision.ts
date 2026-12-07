/**
 * Need.decision.ts
 * A need spans two items. The decision reads both and records on both, or refuses.
 */

import * as Domain from "@alchemy.run/domain"
import { Item } from "./Item.aggregate.ts"
import { DeclareNeed, NeedDeclared, Cycle } from "./DeclareNeed.command.ts"

export class Need extends Domain.Decision(DeclareNeed, {
  reads: { from: Item, to: Item },
  keyOf: (cmd) => ({ from: cmd.from, to: cmd.to }),
  decide: ({ from, to }, cmd) =>
    from.id === to.id
      ? new Cycle({ from: cmd.from, to: cmd.to })
      : [
          from.record(new NeedDeclared({ from: cmd.from, to: cmd.to })),
          to.record(new NeedDeclared({ from: cmd.from, to: cmd.to })),
        ],
}) {}
