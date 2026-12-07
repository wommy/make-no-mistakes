/**
 * PlanRows.query.ts
 * Serves the projection's store. Handler scopes rows to the asked item.
 */

import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import * as Effect from "effect/Effect"
import { ItemId } from "./Item.id.ts"
import { PlanMarkdown, PlanStore } from "./PlanMarkdown.projection.ts"

export class PlanRows extends Domain.Query("PlanRows", {
  input: { itemId: ItemId },
  success: Schema.Struct({ id: Schema.String, kind: Schema.String }),
  paged: true,
  waitsFor: [PlanMarkdown],
}) {}

export const PlanRowsLive = PlanRows.toLayer(
  Effect.gen(function* () {
    const store = yield* PlanStore
    return Effect.fn(function* ({ itemId }) {
      const rows = yield* store.rows()
      const entries = rows.filter((r) => r.itemId === itemId).map((r) => ({ id: r.id, kind: r.kind }))
      return { entries, cursor: null }
    })
  }),
  { take: { default: 50, max: 200 } },
)
