/**
 * AdvanceWave.policy.ts
 * Claimed begins Collecting. SubmittedForAudit begins Verifying. Sealed merges.
 * Each send is idempotent on IllegalTransition, so a redelivery does nothing.
 */

import * as Domain from "@alchemy.run/domain"
import * as Effect from "effect/Effect"
import { Item } from "./Item.aggregate.ts"
import { Claimed } from "./Claim.command.ts"
import { SubmittedForAudit } from "./SubmitForAudit.command.ts"
import { Sealed } from "./Seal.command.ts"
import { Wave } from "./Wave.aggregate.ts"
import { WaveId } from "./Wave.id.ts"
import { BeginCollecting } from "./BeginCollecting.command.ts"
import { BeginVerifying } from "./BeginVerifying.command.ts"
import { MergeWave } from "./MergeWave.command.ts"

const plan = WaveId.make("plan")

export class AdvanceWave extends Domain.Policy("AdvanceWave", {
  from: Item,
  on: [Claimed, SubmittedForAudit, Sealed],
}) {}

export const AdvanceWaveLive = AdvanceWave.toLayer(
  Effect.gen(function* () {
    const waves = yield* Wave
    return Effect.fn(function* ({ event }) {
      if (event._tag === "Claimed") {
        yield* waves.send(new BeginCollecting({ waveId: plan })).pipe(Effect.catchTag("IllegalTransition", () => Effect.void))
      }
      if (event._tag === "SubmittedForAudit") {
        yield* waves.send(new BeginVerifying({ waveId: plan })).pipe(Effect.catchTag("IllegalTransition", () => Effect.void))
      }
      if (event._tag === "Sealed") {
        yield* waves.send(new MergeWave({ waveId: plan })).pipe(Effect.catchTag("IllegalTransition", () => Effect.void), Effect.catchTag("ItemsNotDone", () => Effect.void))
      }
    })
  }),
)
