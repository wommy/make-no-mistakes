/**
 * ReadySet.view.ts
 * View: "which goals can start right now?"
 */

import { HashMap, Option } from "effect"
import type { GoalId, PlanState } from "../domain.ts"

export const ReadySet = {
  name: "ReadySet",
  from: ["Plan"],
  key: "Plan",
  state: "readonly GoalId[]",
  initial: [] as readonly GoalId[],
}

export const projectReadySet = (state: PlanState): readonly GoalId[] => {
  const ready: GoalId[] = []
  for (const g of HashMap.values(state.goals)) {
    if (g.status._tag !== "Planned" && g.status._tag !== "Ready") continue
    const ok = g.needs.every((n) => {
      const need = HashMap.get(state.goals, n)
      return Option.isSome(need) && need.value.status._tag === "Done"
    })
    if (ok) ready.push(g.id)
  }
  return ready
}
