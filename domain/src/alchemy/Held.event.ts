import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { ItemId } from "./Item.id.ts"

export class Held extends Domain.Event("Held", { itemId: ItemId }) {}
export class Released extends Domain.Event("Released", {}) {}
