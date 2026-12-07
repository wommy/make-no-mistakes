import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { Session } from "./Session.middleware.ts"
import { ItemId } from "./Item.id.ts"
import { IllegalTransition } from "./IllegalTransition.rejection.ts"
import { Held } from "./Held.event.ts"
import { AlreadyClaimed, NotTheActor } from "./AlreadyClaimed.rejection.ts"

export class Claimed extends Domain.Event("Claimed", { worker: Schema.String }) {}

export class Claim extends Domain.Command("Claim", {
  middleware: [Session],
  input: { itemId: ItemId, worker: Schema.String },
  events: [Claimed, Held],
  rejects: [IllegalTransition, AlreadyClaimed, NotTheActor],
}) {}
