/**
 * Item.protocol.ts — Effect Schema is the source of truth.
 * decide returns an event or a Schema-tagged rejection.
 * evolve only applies. Planned → Done is unrepresentable.
 * AuditPass / Seal record only when the payload is perfect.
 */

import { Schema } from "effect"

export const ItemStatus = Schema.Union([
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
  Schema.TaggedStruct("Blocked", { reason: Schema.String }),
  Schema.TaggedStruct("Deferred", {}),
])
export type ItemStatus = Schema.Schema.Type<typeof ItemStatus>

export const ItemEvent = Schema.Union([
  Schema.TaggedStruct("BecameReady", {}),
  Schema.TaggedStruct("Claimed", { worker: Schema.String }),
  Schema.TaggedStruct("SubmittedForAudit", { auditor: Schema.String }),
  Schema.TaggedStruct("AuditPassed", {
    testsPassed: Schema.Number,
    testsTotal: Schema.Number,
    coverage: Schema.Number,
    scalingFactor: Schema.Number,
    deterministic: Schema.Boolean,
  }),
  Schema.TaggedStruct("Sealed", { sealedAt: Schema.String, notes: Schema.String }),
  Schema.TaggedStruct("Blocked", { reason: Schema.String }),
])
export type ItemEvent = Schema.Schema.Type<typeof ItemEvent>

export const Rejection = Schema.Union([
  Schema.TaggedStruct("IllegalTransition", { from: Schema.String, command: Schema.String }),
  Schema.TaggedStruct("FlakyOrIncompleteVerification", { reason: Schema.String }),
  Schema.TaggedStruct("MissingItem", { item: Schema.String }),
  Schema.TaggedStruct("InvariantViolated", { name: Schema.String, reason: Schema.String }),
])
export type Rejection = Schema.Schema.Type<typeof Rejection>

export const BecomeReady = Schema.TaggedStruct("BecomeReady", { item: Schema.String })
export const Claim = Schema.TaggedStruct("Claim", { item: Schema.String, worker: Schema.String })
export const SubmitForAudit = Schema.TaggedStruct("SubmitForAudit", { item: Schema.String, auditor: Schema.String })
export const AuditPass = Schema.TaggedStruct("AuditPass", {
  item: Schema.String,
  testsPassed: Schema.Number,
  testsTotal: Schema.Number,
  coverage: Schema.Number,
  scalingFactor: Schema.Number,
  deterministic: Schema.Boolean,
})
export const Seal = Schema.TaggedStruct("Seal", { item: Schema.String, notes: Schema.String })

export const ItemCommand = Schema.Union([BecomeReady, Claim, SubmitForAudit, AuditPass, Seal])
export type ItemCommand = Schema.Schema.Type<typeof ItemCommand>

export const isPerfect = (v: {
  testsPassed: number
  testsTotal: number
  coverage: number
  scalingFactor: number
  deterministic: boolean
}) =>
  v.testsPassed === v.testsTotal &&
  v.testsTotal > 0 &&
  v.coverage >= 95 &&
  v.scalingFactor <= 9 &&
  v.deterministic === true

export function decideItem(status: ItemStatus, cmd: ItemCommand): ItemEvent | Rejection {
  switch (cmd._tag) {
    case "BecomeReady":
      return status._tag === "Planned"
        ? { _tag: "BecameReady" }
        : { _tag: "IllegalTransition", from: status._tag, command: "BecomeReady" }
    case "Claim":
      return status._tag === "Ready"
        ? { _tag: "Claimed", worker: cmd.worker }
        : { _tag: "IllegalTransition", from: status._tag, command: "Claim" }
    case "SubmitForAudit":
      return status._tag === "Active"
        ? { _tag: "SubmittedForAudit", auditor: cmd.auditor }
        : { _tag: "IllegalTransition", from: status._tag, command: "SubmitForAudit" }
    case "AuditPass":
      if (status._tag !== "Verifying") {
        return { _tag: "IllegalTransition", from: status._tag, command: "AuditPass" }
      }
      if (!isPerfect(cmd)) {
        return {
          _tag: "FlakyOrIncompleteVerification",
          reason: `tests ${cmd.testsPassed}/${cmd.testsTotal}, coverage ${cmd.coverage}%, scaling ${cmd.scalingFactor}x, deterministic=${cmd.deterministic}`,
        }
      }
      return {
        _tag: "AuditPassed",
        testsPassed: cmd.testsPassed,
        testsTotal: cmd.testsTotal,
        coverage: cmd.coverage,
        scalingFactor: cmd.scalingFactor,
        deterministic: cmd.deterministic,
      }
    case "Seal":
      if (status._tag !== "Verified") {
        return { _tag: "IllegalTransition", from: status._tag, command: "Seal" }
      }
      if (!isPerfect(status)) {
        return { _tag: "FlakyOrIncompleteVerification", reason: "Verified state is not perfect" }
      }
      return { _tag: "Sealed", sealedAt: new Date().toISOString(), notes: cmd.notes }
  }
}

export function evolveItem(status: ItemStatus, event: ItemEvent): ItemStatus {
  switch (event._tag) {
    case "BecameReady":
      return { _tag: "Ready" }
    case "Claimed":
      return { _tag: "Active", worker: event.worker }
    case "SubmittedForAudit":
      return { _tag: "Verifying", auditor: event.auditor }
    case "AuditPassed":
      return {
        _tag: "Verified",
        testsPassed: event.testsPassed,
        testsTotal: event.testsTotal,
        coverage: event.coverage,
        scalingFactor: event.scalingFactor,
        deterministic: event.deterministic,
      }
    case "Sealed":
      return { _tag: "Done", sealedAt: event.sealedAt, notes: event.notes }
    case "Blocked":
      return { _tag: "Blocked", reason: event.reason }
    default:
      return status
  }
}
