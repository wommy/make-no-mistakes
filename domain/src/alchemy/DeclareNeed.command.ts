import * as Domain from "@alchemy.run/domain"
import { ItemId } from "./Item.id.ts"
import { IllegalTransition } from "./IllegalTransition.rejection.ts"

export class NeedDeclared extends Domain.Event("NeedDeclared", { from: ItemId, to: ItemId }) {}
export class Cycle extends Domain.Rejection("Cycle", { from: ItemId, to: ItemId }) {}

export class DeclareNeed extends Domain.Command("DeclareNeed", {
  input: { from: ItemId, to: ItemId },
  events: [NeedDeclared],
  rejects: [IllegalTransition, Cycle],
}) {}
