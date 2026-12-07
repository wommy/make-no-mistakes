import * as Domain from "@alchemy.run/domain"
import { Item } from "./Item.aggregate.ts"
import { PlanGraph } from "./PlanGraph.aggregate.ts"
import { Wave } from "./Wave.aggregate.ts"
import { PlanFrontier } from "./PlanFrontier.aggregate.ts"
import { ItemStatus } from "./ItemStatus.view.ts"
import { AdvanceItem } from "./AdvanceItem.policy.ts"
import { AdvanceWave } from "./AdvanceWave.policy.ts"
import { FoldStatus } from "./FoldStatus.policy.ts"
import { PlanMarkdown } from "./PlanMarkdown.projection.ts"
import { PlanTablesProjection } from "./PlanTables.projection.ts"
import { Need } from "./Need.decision.ts"
import { ReadyWhenNeedsDone } from "./BecomeReady.decision.ts"
import { MergeWhenAllDone } from "./MergeWave.decision.ts"
import { VerifyItem } from "./VerifyItem.saga.ts"
import { PlanFeed } from "./PlanFeed.stream.ts"
import { PlanRows } from "./PlanRows.query.ts"

export class Plan extends Domain.Model("Plan", {
  aggregates: [Item, PlanGraph, Wave, PlanFrontier],
  decisions: [Need, ReadyWhenNeedsDone, MergeWhenAllDone],
  views: [ItemStatus],
  policies: [AdvanceItem, AdvanceWave, FoldStatus],
  projections: [PlanMarkdown, PlanTablesProjection],
  sagas: [VerifyItem],
  streams: [PlanFeed],
  queries: [PlanRows],
}) {}
