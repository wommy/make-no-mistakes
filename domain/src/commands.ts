/**
 * Command handler — agents send structural Commands; status changes
 * go through the Item protocol (decideItem / evolveItem).
 * There is no TransitionStatus or SealItem path.
 */

import { Effect } from "effect"
import * as D from "./domain.ts"

export const handle = (state: D.PlanState, cmd: D.Command) =>
  Effect.gen(function* () {
    switch (cmd._tag) {
      case "AddGoal":
        return D.evolve(state, {
          _tag: "GoalAdded",
          id: cmd.id,
          ring: cmd.ring,
          title: cmd.title,
          size: cmd.size,
          hard: cmd.hard,
          files: cmd.files,
        })
      case "DeclareGoalDependency": {
        const ev = yield* D.decideGoalDependency(state, cmd.from, cmd.to)
        return D.evolve(state, ev)
      }
    }
  })
