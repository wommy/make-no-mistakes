import * as Domain from "@alchemy.run/domain"
import { Item } from "./Item.aggregate.ts"
import { ItemStatus } from "./ItemStatus.view.ts"
import { AdvanceItem } from "./AdvanceItem.policy.ts"
import { PlanMarkdown } from "./PlanMarkdown.projection.ts"

export class Plan extends Domain.Model("Plan", {
  aggregates: [Item],
  views: [ItemStatus],
  policies: [AdvanceItem],
  projections: [PlanMarkdown],
}) {}
