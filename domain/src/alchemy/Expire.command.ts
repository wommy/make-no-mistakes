/**
 * Expire.command.ts
 * An aggregate command that never rejects, so a policy can schedule it.
 * Records ClaimExpired only from Active. A late expiry records nothing.
 */

import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { ItemId } from "./Item.id.ts"

export class ClaimExpired extends Domain.Event("ClaimExpired", {
  worker: Schema.String,
}) {}

export class Expire extends Domain.Command("Expire", {
  input: { itemId: ItemId, worker: Schema.String },
  events: [ClaimExpired],
  rejects: [],
}) {}
