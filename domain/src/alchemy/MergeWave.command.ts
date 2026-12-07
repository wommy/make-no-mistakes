import * as Domain from "@alchemy.run/domain"
import { WaveId } from "./Wave.id.ts"
import { IllegalTransition } from "./IllegalTransition.rejection.ts"

export class WaveMerged extends Domain.Event("WaveMerged", {}) {}
export class MergeWave extends Domain.Command("MergeWave", {
  input: { waveId: WaveId },
  events: [WaveMerged],
  rejects: [IllegalTransition],
}) {}
