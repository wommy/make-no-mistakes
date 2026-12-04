/**
 * Wave.policy.ts
 *
 * Policy sketch: when every item in the current wave is Verified,
 * prepare the wave for merge (record a WavePrepared event).
 *
 * Alchemy Domain: a policy reacts to events and may send further commands.
 * It never holds long-term state of its own beyond a checkpoint.
 * Here it is pure so we can dogfood without the full runtime.
 */

import type { PlanState, GoalId } from "../domain.ts"

export interface WavePrepared {
  readonly _tag: "WavePrepared"
  readonly items: readonly GoalId[]
}

export const prepareWaveIfReady = (state: PlanState): WavePrepared | null => {
  // A wave is the set of currently Verified items whose Needs are all Done or Verified.
  const verified: GoalId[] = []
  for (const g of state.goals.values()) {
    if (g.status._tag !== "Verified") continue
    const depsOk = g.needs.every((n) => {
      const need = state.goals.get(n)
      return need && (need.status._tag === "Done" || need.status._tag === "Verified")
    })
    if (depsOk) verified.push(g.id)
  }
  if (verified.length === 0) return null
  return { _tag: "WavePrepared", items: verified }
}
