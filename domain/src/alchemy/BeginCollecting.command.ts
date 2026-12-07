import * as Domain from "@alchemy.run/domain"
import { WaveId } from "./Wave.id.ts"
import { IllegalTransition } from "./IllegalTransition.rejection.ts"

export class CollectingBegun extends Domain.Event("CollectingBegun", {}) {}
export class BeginCollecting extends Domain.Command("BeginCollecting", {
  input: { waveId: WaveId },
  events: [CollectingBegun],
  rejects: [IllegalTransition],
}) {}
