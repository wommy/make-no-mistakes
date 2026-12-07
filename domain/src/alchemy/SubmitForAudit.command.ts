import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { ItemId } from "./Item.id.ts"
import { IllegalTransition } from "./IllegalTransition.rejection.ts"
import { Session } from "./Session.middleware.ts"

export class SubmittedForAudit extends Domain.Event("SubmittedForAudit", { auditor: Schema.String }) {}

export class SubmitForAudit extends Domain.Command("SubmitForAudit", {
  middleware: [Session],
  input: { itemId: ItemId },
  events: [SubmittedForAudit],
  rejects: [IllegalTransition],
}) {}
