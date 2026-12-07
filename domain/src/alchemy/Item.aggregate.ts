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
import { NeedDeclared } from "./DeclareNeed.command.ts"
import { FlakyVerification } from "./FlakyVerification.rejection.ts"

const Verification = Schema.Struct({
  testsPassed: Schema.Number,
  testsTotal: Schema.Number,
  coverage: Schema.Number,
  scalingFactor: Schema.Number,
  deterministic: Schema.Boolean,
})

const State = Schema.Union([
  Schema.TaggedStruct("Planned", { needs: Schema.Array(Schema.String) }),
  Schema.TaggedStruct("Ready", { needs: Schema.Array(Schema.String) }),
  Schema.TaggedStruct("Active", { needs: Schema.Array(Schema.String), worker: Schema.String }),
  Schema.TaggedStruct("Verifying", { needs: Schema.Array(Schema.String), auditor: Schema.String }),
  Schema.TaggedStruct("Verified", {
    needs: Schema.Array(Schema.String),
    testsPassed: Schema.Number,
    testsTotal: Schema.Number,
    coverage: Schema.Number,
    scalingFactor: Schema.Number,
    deterministic: Schema.Boolean,
  }),
  Schema.TaggedStruct("Done", { needs: Schema.Array(Schema.String), sealedAt: Schema.String, notes: Schema.String }),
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
  initial: { _tag: "Planned", needs: [] },
  commands: [BecomeReady, Claim, SubmitForAudit, AuditPass, Seal],
  events: [NeedDeclared],
  keyOf: (cmd) => cmd.itemId,
  decide: {
    BecomeReady: (s) =>
      s._tag === "Planned"
        ? [new BecameReady()]
        : new IllegalTransition({ from: s._tag, command: "BecomeReady" }),
    Claim: (s, cmd) =>
      s._tag === "Ready"
        ? [new Claimed({ worker: cmd.worker })]
        : new IllegalTransition({ from: s._tag, command: "Claim" }),
    SubmitForAudit: (s, cmd) =>
      s._tag === "Active"
        ? [new SubmittedForAudit({ auditor: cmd.auditor })]
        : new IllegalTransition({ from: s._tag, command: "SubmitForAudit" }),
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
    Seal: (s, cmd) => {
      if (s._tag !== "Verified") return new IllegalTransition({ from: s._tag, command: "Seal" })
      if (!isPerfect(s)) return new FlakyVerification({ reason: "Verified state is not perfect" })
      return [new Sealed({ sealedAt: "sealed", notes: cmd.notes })]
    },
  },
  invariants: {
    NeverFlaky: (s) => s._tag !== "Verified" && s._tag !== "Done" || ("deterministic" in s ? isPerfect(s) : true),
    NeedsAreStrings: (s) => Array.isArray(s.needs),
  },
  evolve: {
    BecameReady: (s) => ({ _tag: "Ready" as const, needs: s.needs }),
    Claimed: (s, e) => ({ _tag: "Active" as const, needs: s.needs, worker: e.worker }),
    SubmittedForAudit: (s, e) => ({ _tag: "Verifying" as const, needs: s.needs, auditor: e.auditor }),
    AuditPassed: (s, e) => ({
      _tag: "Verified" as const,
      needs: s.needs,
      testsPassed: e.testsPassed,
      testsTotal: e.testsTotal,
      coverage: e.coverage,
      scalingFactor: e.scalingFactor,
      deterministic: e.deterministic,
    }),
    Sealed: (s, e) => ({ _tag: "Done" as const, needs: s.needs, sealedAt: e.sealedAt, notes: e.notes }),
    NeedDeclared: (s, e) => (s.needs.includes(e.to) ? s : { ...s, needs: [...s.needs, e.to] }),
  },
}) {}
