import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { ItemId } from "./Item.id.ts"

export class AlreadyClaimed extends Domain.Rejection("AlreadyClaimed", {
  worker: Schema.String,
  holding: ItemId,
}) {}

export class NotTheActor extends Domain.Rejection("NotTheActor", {
  worker: Schema.String,
  actor: Schema.String,
}) {}
