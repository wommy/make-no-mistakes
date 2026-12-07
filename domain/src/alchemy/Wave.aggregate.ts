/**
 * Wave.aggregate.ts
 * The plan has a phase. Legal edges only: Planned → Collecting → Verifying → Merged.
 * A jump is a rejection, not a row.
 */

import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { WaveId } from "./Wave.id.ts"
import { BeginCollecting, CollectingBegun } from "./BeginCollecting.command.ts"
import { BeginVerifying, VerifyingBegun } from "./BeginVerifying.command.ts"
import { MergeWave, WaveMerged } from "./MergeWave.command.ts"
import { IllegalTransition } from "./IllegalTransition.rejection.ts"

const State = Schema.Union([
  Schema.TaggedStruct("Planned", {}),
  Schema.TaggedStruct("Collecting", {}),
  Schema.TaggedStruct("Verifying", {}),
  Schema.TaggedStruct("Merged", {}),
])

export class Wave extends Domain.Aggregate("Wave", {
  id: WaveId,
  state: State,
  initial: { _tag: "Planned" },
  commands: [BeginCollecting, BeginVerifying, MergeWave],
  keyOf: (cmd) => cmd.waveId,
  decide: {
    BeginCollecting: (s) =>
      s._tag === "Planned" ? [new CollectingBegun()] : new IllegalTransition({ from: s._tag, command: "BeginCollecting" }),
    BeginVerifying: (s) =>
      s._tag === "Collecting" ? [new VerifyingBegun()] : new IllegalTransition({ from: s._tag, command: "BeginVerifying" }),
    MergeWave: (s) =>
      s._tag === "Verifying" ? [new WaveMerged()] : new IllegalTransition({ from: s._tag, command: "MergeWave" }),
  },
  evolve: {
    CollectingBegun: () => ({ _tag: "Collecting" as const }),
    VerifyingBegun: () => ({ _tag: "Verifying" as const }),
    WaveMerged: () => ({ _tag: "Merged" as const }),
  },
}) {}
