/**
 * Verification.saga.ts
 * Drives a wave from item statuses.
 * Collecting while any item is before Verified.
 * Verifying when every item is Verified or Done.
 * Prepared when every item is Done.
 * Merged when the wave seals.
 */

export type ItemSnap = { id: string; status: string }

export type SagaStep =
  | { _tag: "SubmitForAudit"; item: string }
  | { _tag: "AuditPass"; item: string }
  | { _tag: "Seal"; item: string }
  | { _tag: "PrepareWave" }
  | { _tag: "MergeWave" }
  | { _tag: "Done" }

export interface VerificationSagaState {
  readonly items: readonly ItemSnap[]
  readonly phase: "collecting" | "verifying" | "prepared" | "merged" | "done"
}

export const startVerification = (items: readonly ItemSnap[]): VerificationSagaState => ({
  items,
  phase: items.length === 0 ? "done" : "collecting",
})

const allAtLeast = (items: readonly ItemSnap[], tags: string[]) =>
  items.every((i) => tags.includes(i.status))

export const nextSagaCommand = (
  s: VerificationSagaState,
): { step: SagaStep; next: VerificationSagaState } => {
  if (s.phase === "done" || s.items.length === 0) {
    return { step: { _tag: "Done" }, next: { ...s, phase: "done" } }
  }

  if (s.phase === "collecting") {
    if (allAtLeast(s.items, ["Verified", "Done"])) {
      return { step: { _tag: "PrepareWave" }, next: { ...s, phase: "verifying" } }
    }
    const active = s.items.find((i) => i.status === "Active")
    if (active) return { step: { _tag: "SubmitForAudit", item: active.id }, next: s }
    const verifying = s.items.find((i) => i.status === "Verifying")
    if (verifying) return { step: { _tag: "AuditPass", item: verifying.id }, next: s }
    return { step: { _tag: "Done" }, next: s }
  }

  if (s.phase === "verifying") {
    if (allAtLeast(s.items, ["Done"])) {
      return { step: { _tag: "MergeWave" }, next: { ...s, phase: "prepared" } }
    }
    const verified = s.items.find((i) => i.status === "Verified")
    if (verified) return { step: { _tag: "Seal", item: verified.id }, next: s }
    return { step: { _tag: "Done" }, next: s }
  }

  if (s.phase === "prepared") {
    return { step: { _tag: "Done" }, next: { ...s, phase: "merged" } }
  }

  return { step: { _tag: "Done" }, next: { ...s, phase: "done" } }
}

/** Advance the wave machine from a status snapshot. */
export function waveFromStatuses(
  items: readonly ItemSnap[],
  transition: (state: any, event: any) => any,
): any {
  if (items.length === 0) {
    return { _tag: "Merged", items: [], sealedAt: new Date().toISOString() }
  }
  let wave: any = { _tag: "Planned" }
  wave = transition(wave, { _tag: "StartCollecting", items: items.map((i) => i.id) })
  if (allAtLeast(items, ["Verified", "Done"])) {
    wave = transition(wave, { _tag: "AllVerified" })
  }
  if (allAtLeast(items, ["Done"])) {
    wave = transition(wave, { _tag: "Prepare" })
    wave = transition(wave, { _tag: "Merge", sealedAt: new Date().toISOString() })
  }
  return wave
}
