/**
 * Item.aggregate.ts — Alchemy Domain aggregate.
 * One instance per plan item. decide refuses illegal jumps and flaky seals.
 * evolve only applies. State is derived from events.
 */

import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { ItemId } from "./Item.id.ts"
import { BecomeReady, BecameReady } from "./BecomeReady.command.ts"
import { Claim, Claimed } from "./Claim.command.ts"
import { SubmitForAudit, SubmittedForAudit } from "./SubmitForAudit.command.ts"
import { AuditPass, AuditPassed } from "./AuditPass.command.ts"
import { Seal, Sealed } from "./Seal.command.ts"
import { IllegalTransition } from "./IllegalTransition.rejection.ts"
import { CurrentActor } from "./CurrentActor.context.ts"
import * as Effect from "effect/Effect"
import { FlakyVerification } from "./FlakyVerification.rejection.ts"
import { FailVerification, VerificationFailed } from "./FailVerification.command.ts"
import { Expire, ClaimExpired } from "./Expire.command.ts"

const Verification = Schema.Struct({
  testsPassed: Schema.Number,
  testsTotal: Schema.Number,
  coverage: Schema.Number,
  scalingFactor: Schema.Number,
  deterministic: Schema.Boolean,
})

const State = Schema.Union([
  Schema.TaggedStruct("Planned", {}),
  Schema.TaggedStruct("Ready", {}),
  Schema.TaggedStruct("Active", { worker: Schema.String }),
  Schema.TaggedStruct("Verifying", { auditor: Schema.String }),
  Schema.TaggedStruct("Verified", {
    testsPassed: Schema.Number,
    testsTotal: Schema.Number,
    coverage: Schema.Number,
    scalingFactor: Schema.Number,
    deterministic: Schema.Boolean,
  }),
  Schema.TaggedStruct("Done", { sealedAt: Schema.String, notes: Schema.String }),
])

const isPerfect = (v: typeof Verification.Type) =>
  v.testsPassed === v.testsTotal &&
  v.testsTotal > 0 &&
  v.coverage >= 95 &&
  v.scalingFactor <= 9 &&
  v.deterministic === true

export class Item extends Domain.Aggregate("Item", {
  id: ItemId,
  state: State,
  initial: { _tag: "Planned" },
  commands: [SubmitForAudit, AuditPass, Seal, FailVerification, Expire],
  events: [BecameReady, Claimed, ClaimExpired],
  keyOf: (cmd) => cmd.itemId,
  decide: {
Claim: Effect.fn(function* (s) {
      if (s._tag !== "Ready") return yield* new IllegalTransition({ from: s._tag, command: "Claim" })
      const actor = yield* CurrentActor
      return [new Claimed({ worker: actor.id })]
    }),
    SubmitForAudit: Effect.fn(function* (s) {
      if (s._tag !== "Active") return yield* new IllegalTransition({ from: s._tag, command: "SubmitForAudit" })
      const actor = yield* CurrentActor
      return [new SubmittedForAudit({ auditor: actor.id })]
    }),
    AuditPass: (s, cmd) => {
      if (s._tag !== "Verifying") return new IllegalTransition({ from: s._tag, command: "AuditPass" })
      if (!isPerfect(cmd)) {
        return new FlakyVerification({
          reason: `tests ${cmd.testsPassed}/${cmd.testsTotal}, coverage ${cmd.coverage}%, scaling ${cmd.scalingFactor}x, deterministic=${cmd.deterministic}`,
        })
      }
      return [new AuditPassed({
        testsPassed: cmd.testsPassed,
        testsTotal: cmd.testsTotal,
        coverage: cmd.coverage,
        scalingFactor: cmd.scalingFactor,
        deterministic: cmd.deterministic,
      })]
    },
    FailVerification: (_s, cmd) => [new VerificationFailed({ reason: cmd.reason })],
    Expire: (s, cmd) => (s._tag === "Active" ? [new ClaimExpired({ worker: cmd.worker })] : []),
    Seal: (s, cmd) => {
      if (s._tag !== "Verified") return new IllegalTransition({ from: s._tag, command: "Seal" })
      if (!isPerfect(s)) return new FlakyVerification({ reason: "Verified state is not perfect" })
      return [new Sealed({ sealedAt: "sealed", notes: cmd.notes })]
    },
  },
  invariants: {
    NeverFlaky: (s) => s._tag !== "Verified" && s._tag !== "Done" || ("deterministic" in s ? isPerfect(s) : true),
    StatusIsKnown: (s) => typeof s._tag === 'string',
  },
  evolve: {
    BecameReady: () => ({ _tag: "Ready" as const }),
    Claimed: (_, e) => ({ _tag: "Active" as const, worker: e.worker }),
    ClaimExpired: (s) => (s._tag === "Active" ? { _tag: "Ready" as const } : s),
    SubmittedForAudit: (_, e) => ({ _tag: "Verifying" as const, auditor: e.auditor }),
    AuditPassed: (s, e) => ({
      _tag: "Verified" as const,
      testsPassed: e.testsPassed,
      testsTotal: e.testsTotal,
      coverage: e.coverage,
      scalingFactor: e.scalingFactor,
      deterministic: e.deterministic,
    }),
    Sealed: (_, e) => ({ _tag: "Done" as const, sealedAt: e.sealedAt, notes: e.notes }),
    VerificationFailed: (s) => (s._tag === "Verifying" ? { _tag: "Active" as const, worker: s.auditor } : s),
  },
}) {}
