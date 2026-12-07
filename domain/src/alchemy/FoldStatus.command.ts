import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { ItemId } from "./Item.id.ts"

export class StatusFolded extends Domain.Event("StatusFolded", {
  itemId: ItemId,
  status: Schema.String,
}) {}
