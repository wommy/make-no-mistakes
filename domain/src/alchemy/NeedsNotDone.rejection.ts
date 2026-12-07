import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { ItemId } from "./Item.id.ts"

export class NeedsNotDone extends Domain.Rejection("NeedsNotDone", {
  itemId: ItemId,
  waiting: Schema.Array(Schema.String),
}) {}
