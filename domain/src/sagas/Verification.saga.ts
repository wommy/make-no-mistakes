/**
 * Verification.saga.ts
 * Long-running process: for a wave, drive each item through audit → seal,
 * then prepare the merge. Saga owns the steps; policy starts it.
 * Pure sketch of the Effect Machine / Alchemy Saga pattern.
 */

export type SagaStep =
  | { _tag: "SubmitForAudit"; item: string }
  | { _tag: "AuditPass"; item: string }
  | { _tag: "Seal"; item: string }
  | { _tag: "PrepareWave" }
  | { _tag: "Done" }

export interface VerificationSagaState {
  readonly items: readonly string[]
  readonly index: number
  readonly phase: "audit" | "seal" | "prepare" | "done"
}

export const startVerification = (items: readonly string[]): VerificationSagaState => ({
  items,
  index: 0,
  phase: "audit",
})

export const nextSagaCommand = (s: VerificationSagaState): { step: SagaStep; next: VerificationSagaState } => {
  if (s.phase === "done" || s.items.length === 0) {
    return { step: { _tag: "Done" }, next: { ...s, phase: "done" } }
  }
  const item = s.items[s.index]
  if (s.phase === "audit") {
    return {
      step: { _tag: "SubmitForAudit", item },
      next: { ...s, phase: "seal" },
    }
  }
  if (s.phase === "seal") {
    const nextIndex = s.index + 1
    if (nextIndex >= s.items.length) {
      return { step: { _tag: "Seal", item }, next: { ...s, phase: "prepare" } }
    }
    return {
      step: { _tag: "Seal", item },
      next: { items: s.items, index: nextIndex, phase: "audit" },
    }
  }
  if (s.phase === "prepare") {
    return { step: { _tag: "PrepareWave" }, next: { ...s, phase: "done" } }
  }
  return { step: { _tag: "Done" }, next: s }
}
