import * as Domain from "@alchemy.run/domain"
import { Item } from "./Item.aggregate.ts"

export class Plan extends Domain.Model("Plan", {
  aggregates: [Item],
}) {}
