/**
 * Release.command.ts
 * A claim expires. This command never rejects, so a policy can schedule it.
 */

import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { ItemId } from "./Item.id.ts"

export class ClaimExpired extends Domain.Event("ClaimExpired", {}) {}

export class Release extends Domain.Command("Release", {
  input: { itemId: ItemId, worker: Schema.String },
  events: [ClaimExpired],
}) {}
