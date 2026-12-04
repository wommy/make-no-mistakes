/**
 * CurrentDAG.view.ts
 *
 * View: "what does the plan look like right now?"
 * Folds events into the shape the d3 viewer and agents need.
 * One aggregate (Plan) → many views. This one answers the DAG question.
 *
 * Alchemy Domain style: from, key, state, initial, evolve.
 * (Simulated without the full @alchemy.run/domain runtime.)
 */

import { HashMap, Option } from "effect"
import type { DomainEvent, Goal, GoalId, Module, PlanState, Status } from "../domain.ts"

export interface CurrentDAGState {
  readonly goals: HashMap.HashMap<GoalId, Goal>
  readonly modules: HashMap.HashMap<string, Module>
  readonly levels: HashMap.HashMap<GoalId, number>
  readonly ready: readonly GoalId[]
}

export const CurrentDAG = {
  name: "CurrentDAG",
  from: ["Plan"],
  key: "Plan",
  initial: {
    goals: HashMap.empty<GoalId, Goal>(),
    modules: HashMap.empty<string, Module>(),
    levels: HashMap.empty<GoalId, number>(),
    ready: [] as readonly GoalId[],
  } satisfies CurrentDAGState,

  evolve(state: CurrentDAGState, event: DomainEvent): CurrentDAGState {
    // Delegate to the shared fold; a real Domain.View would only touch its own state.
    // Here we recompute the projection-relevant slice.
    return state // filled by the projection runner
  },
}

/** Pure fold that produces the view state from a full PlanState */
export const projectCurrentDAG = (plan: PlanState): CurrentDAGState => {
  const ready: GoalId[] = []
  for (const g of HashMap.values(plan.goals)) {
    if (g.status._tag === "Planned" || g.status._tag === "Ready") {
      const allDone = g.needs.every((n) => {
        const need = HashMap.get(plan.goals, n)
        return Option.isSome(need) && need.value.status._tag === "Done"
      })
      if (allDone) ready.push(g.id)
    }
  }
  return {
    goals: plan.goals,
    modules: plan.modules,
    levels: HashMap.empty(), // filled by Graph in domain
    ready,
  }
}
