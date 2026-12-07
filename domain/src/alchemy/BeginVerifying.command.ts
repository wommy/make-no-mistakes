import * as Domain from "@alchemy.run/domain"
import { WaveId } from "./Wave.id.ts"
import { IllegalTransition } from "./IllegalTransition.rejection.ts"

export class VerifyingBegun extends Domain.Event("VerifyingBegun", {}) {}
export class BeginVerifying extends Domain.Command("BeginVerifying", {
  input: { waveId: WaveId },
  events: [VerifyingBegun],
  rejects: [IllegalTransition],
}) {}
