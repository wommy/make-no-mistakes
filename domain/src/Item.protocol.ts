/**
 * Item protocol — Alchemy Domain style.
 *
 * Illegal jumps (Planned → Done) are impossible: no command produces them.
 * Flaky / incomplete verification is an impossible state for Seal:
 * Seal / AuditPass only record their events when testsPassed === testsTotal,
 * coverage >= 95, scalingFactor <= 9, and deterministic: true.
 * Otherwise decide returns FlakyOrIncompleteVerification rejection.
 * evolve only applies events that have already been decided.
 */

export type ItemStatus =
  | { _tag: "Planned" }
  | { _tag: "Ready" }
  | { _tag: "Active"; worker: string }
  | { _tag: "Verifying"; auditor: string }
  | { _tag: "Verified"; testsPassed: number; testsTotal: number; coverage: number; scalingFactor: number; deterministic: boolean }
  | { _tag: "Done"; sealedAt: string; notes: string }
  | { _tag: "Blocked"; reason: string }
  | { _tag: "Deferred" }

export type ItemEvent =
  | { _tag: "BecameReady" }
  | { _tag: "Claimed"; worker: string }
  | { _tag: "SubmittedForAudit"; auditor: string }
  | { _tag: "AuditPassed"; testsPassed: number; testsTotal: number; coverage: number; scalingFactor: number; deterministic: boolean }
  | { _tag: "Sealed"; sealedAt: string; notes: string }
  | { _tag: "Blocked"; reason: string }

export type Rejection =
  | { _tag: "IllegalTransition"; from: string; command: string }
  | { _tag: "FlakyOrIncompleteVerification"; reason: string }
  | { _tag: "MissingItem"; item: string }

export type BecomeReady = { _tag: "BecomeReady"; item: string }
export type Claim = { _tag: "Claim"; item: string; worker: string }
export type SubmitForAudit = { _tag: "SubmitForAudit"; item: string; auditor: string }
export type AuditPass = {
  _tag: "AuditPass"
  item: string
  testsPassed: number
  testsTotal: number
  coverage: number
  scalingFactor: number
  deterministic: boolean
}
export type Seal = { _tag: "Seal"; item: string; notes: string }

export type ItemCommand = BecomeReady | Claim | SubmitForAudit | AuditPass | Seal

const isPerfectDeterministic = (v: { testsPassed: number; testsTotal: number; coverage: number; scalingFactor: number; deterministic: boolean }) =>
  v.testsPassed === v.testsTotal && v.testsTotal > 0 && v.coverage >= 95 && v.scalingFactor <= 9 && v.deterministic === true

/**
 * decide: pure. Returns the single event this command may record, or a Rejection.
 * Planned → Done is unrepresentable. Flaky/incomplete Seal is unrepresentable.
 */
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
      if (!isPerfectDeterministic(cmd)) {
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
      if (!isPerfectDeterministic(status)) {
        return {
          _tag: "FlakyOrIncompleteVerification",
          reason: "Verified state does not meet deterministic perfect criteria",
        }
      }
      return { _tag: "Sealed", sealedAt: new Date().toISOString(), notes: cmd.notes }
  }
}

/** evolve: total. Only applies already-decided events. Never decides. */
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
