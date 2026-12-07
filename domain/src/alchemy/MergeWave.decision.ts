/**
 * MergeWave.decision.ts
 * The wave merges only when every known item is Done.
 * An open item is ItemsNotDone. A jump is IllegalTransition.
 */

import * as Domain from "@alchemy.run/domain"
import { Wave } from "./Wave.aggregate.ts"
import { PlanFrontier, PlanFrontierId } from "./PlanFrontier.aggregate.ts"
import { MergeWave, WaveMerged } from "./MergeWave.command.ts"
import { ItemsNotDone } from "./ItemsNotDone.rejection.ts"
import { IllegalTransition } from "./IllegalTransition.rejection.ts"

const FRONTIER = PlanFrontierId.make("plan")

export class MergeWhenAllDone extends Domain.Decision(MergeWave, {
  reads: { wave: Wave, frontier: PlanFrontier },
  keyOf: (cmd) => ({ wave: cmd.waveId, frontier: FRONTIER }),
  decide: ({ wave, frontier }) => {
    if (wave.state._tag !== "Verifying") {
      return new IllegalTransition({ from: wave.state._tag, command: "MergeWave" })
    }
    const open = Object.entries(frontier.state.status).filter(([, s]) => s !== "Done").map(([id]) => id)
    if (open.length > 0 || Object.keys(frontier.state.status).length === 0) {
      return new ItemsNotDone({ open })
    }
    return [wave.record(new WaveMerged())]
  },
  transitions: ({ before, after, events }) =>
    events.length === 0 || (before.wave._tag === "Verifying" && after.wave._tag === "Merged"),
}) {}
