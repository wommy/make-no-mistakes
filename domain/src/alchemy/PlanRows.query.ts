/**
 * PlanRows.query.ts
 * Serves the projection's store. Clients never read the aggregate.
 */

import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { ItemId } from "./Item.id.ts"
import { PlanMarkdown } from "./PlanMarkdown.projection.ts"

export class PlanRows extends Domain.Query("PlanRows", {
  input: { itemId: ItemId },
  success: Schema.Struct({ id: Schema.String, kind: Schema.String }),
  paged: true,
  waitsFor: [PlanMarkdown],
}) {}
