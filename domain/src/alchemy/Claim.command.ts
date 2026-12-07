import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { ItemId } from "./Item.id.ts"
import { IllegalTransition } from "./IllegalTransition.rejection.ts"

export class Claimed extends Domain.Event("Claimed", { worker: Schema.String }) {}

export class Claim extends Domain.Command("Claim", {
  input: { itemId: ItemId, worker: Schema.String },
  events: [Claimed],
  rejects: [IllegalTransition],
}) {}
