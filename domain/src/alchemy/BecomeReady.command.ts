import * as Domain from "@alchemy.run/domain"
import { ItemId } from "./Item.id.ts"
import { IllegalTransition } from "./IllegalTransition.rejection.ts"

export class BecameReady extends Domain.Event("BecameReady", {}) {}

export class BecomeReady extends Domain.Command("BecomeReady", {
  input: { itemId: ItemId },
  events: [BecameReady],
  rejects: [IllegalTransition],
}) {}
