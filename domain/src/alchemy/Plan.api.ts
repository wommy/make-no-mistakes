/**
 * Plan.api.ts
 * The agent surface. Explicit lists so a kind left out is a choice, not an accident.
 */

import * as Domain from "@alchemy.run/domain"
import { Plan } from "./Plan.model.ts"

export class PlanApi extends Domain.Api("PlanApi", {
  model: Plan,
  commands: ["BecomeReady", "Claim", "SubmitForAudit", "AuditPass", "Seal", "DeclareNeed"],
  views: ["ItemStatus"],
  streams: ["PlanFeed"],
  queries: ["PlanRows"],
}) {}
