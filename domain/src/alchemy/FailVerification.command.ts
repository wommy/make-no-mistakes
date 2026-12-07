/**
 * FailVerification.command.ts
 * Compensation fact. Always records, so a saga that sends it has no refusal.
 */

import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { ItemId } from "./Item.id.ts"

export class VerificationFailed extends Domain.Event("VerificationFailed", {
  reason: Schema.String,
}) {}

export class FailVerification extends Domain.Command("FailVerification", {
  key: ItemId,
  input: { itemId: ItemId, reason: Schema.String },
  events: [VerificationFailed],
  rejects: [],
}) {}
