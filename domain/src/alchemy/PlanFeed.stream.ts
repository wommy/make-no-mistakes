/**
 * PlanFeed.stream.ts
 * The live viewer watches this. A projection appends; clients watch.
 */

import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { Item } from "./Item.aggregate.ts"

export class StatusChanged extends Domain.Event("StatusChanged", {
  itemId: Schema.String,
  status: Schema.String,
}) {}

export class PlanFeed extends Domain.Stream("PlanFeed", {
  key: Item,
  entries: [StatusChanged],
}) {}
