import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"

export class ItemsNotDone extends Domain.Rejection("ItemsNotDone", {
  open: Schema.Array(Schema.String),
}) {}
