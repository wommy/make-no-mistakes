/**
 * Command handler — agents send Commands; the domain decides and evolves.
 * This is the surface that replaces direct Markdown mutation.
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
      case "TransitionStatus":
        return D.evolve(state, {
          _tag: "StatusTransitioned",
          item: cmd.item,
          to: cmd.to,
          actor: cmd.actor,
          reason: cmd.reason,
        })
      case "SealItem":
        return D.evolve(state, {
          _tag: "ItemSealed",
          item: cmd.item,
          testsPassed: cmd.testsPassed,
          testsTotal: cmd.testsTotal,
          coverage: cmd.coverage,
          scalingFactor: cmd.scalingFactor,
          notes: cmd.notes,
        })
    }
  })
