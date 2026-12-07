/**
 * FoldStatus.command.ts
 * Never rejects. A policy sends it. The frontier records the row.
 */

import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { ItemId } from "./Item.id.ts"
import { PlanFrontierId } from "./PlanFrontier.id.ts"

export class StatusFolded extends Domain.Event("StatusFolded", {
  itemId: ItemId,
  status: Schema.String,
}) {}

export class FoldStatus extends Domain.Command("FoldStatus", {
  key: PlanFrontierId,
  input: { frontierId: PlanFrontierId, itemId: ItemId, status: Schema.String },
  events: [StatusFolded],
  rejects: [],
}) {}
