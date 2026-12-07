/**
 * Plan.api.ts
 * The agent surface. Commands and views the model already has.
 */

import * as Domain from "@alchemy.run/domain"
import { Plan } from "./Plan.model.ts"

export class PlanApi extends Domain.Api("PlanApi", {
  model: Plan,
}) {}
