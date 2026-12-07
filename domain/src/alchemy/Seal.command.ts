import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { ItemId } from "./Item.id.ts"
import { IllegalTransition } from "./IllegalTransition.rejection.ts"
import { FlakyVerification } from "./FlakyVerification.rejection.ts"

export class Sealed extends Domain.Event("Sealed", {
  sealedAt: Schema.String,
  notes: Schema.String,
}) {}

export class Seal extends Domain.Command("Seal", {
  input: { itemId: ItemId, notes: Schema.String },
  events: [Sealed],
  rejects: [IllegalTransition, FlakyVerification],
}) {}
