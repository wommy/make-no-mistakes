import * as Schema from "effect/Schema"

export const PlanFrontierId = Schema.String.pipe(Schema.brand("PlanFrontierId"))
export type PlanFrontierId = typeof PlanFrontierId.Type
