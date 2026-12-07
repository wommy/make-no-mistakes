/**
 * Item status machine (Effect Machine style, schema-first).
 * Hierarchical later; this is the flat protocol for a single goal/module.
 *
 * States and events are Schemas so the machine is Effect-native.
 * Guards read from the PlanState view (Needs Done, files free, etc.).
 */

import { Schema } from "effect"

export const ItemState = Schema.TaggedUnion({
  Planned: {},
  Ready: {},
  Active: { worker: Schema.String },
  Verifying: { auditor: Schema.String },
  Verified: {},
  Done: { sealedAt: Schema.Date },
  Blocked: { reason: Schema.String },
  Deferred: {},
})
export type ItemState = Schema.Schema.Type<typeof ItemState>

export const ItemEvent = Schema.TaggedUnion({
  BecomeReady: {},
  Claim: { worker: Schema.String },
  SubmitForAudit: { auditor: Schema.String },
  AuditPass: {},
  AuditFail: { reason: Schema.String },
  Seal: { sealedAt: Schema.Date },
  Block: { reason: Schema.String },
  Unblock: {},
  Defer: {},
})
export type ItemEvent = Schema.Schema.Type<typeof ItemEvent>

/**
 * Pure transition function — the core of the machine.
 * In a full Effect Machine this would be the .handle() tree with entry/exit Effects.
 */
export const transition = (state: ItemState, event: ItemEvent): ItemState => {
  switch (state._tag) {
    case "Planned":
      if (event._tag === "BecomeReady") return { _tag: "Ready" }
      if (event._tag === "Block") return { _tag: "Blocked", reason: event.reason }
      if (event._tag === "Defer") return { _tag: "Deferred" }
      return state
    case "Ready":
      if (event._tag === "Claim") return { _tag: "Active", worker: event.worker }
      if (event._tag === "Block") return { _tag: "Blocked", reason: event.reason }
      return state
    case "Active":
      if (event._tag === "SubmitForAudit") return { _tag: "Verifying", auditor: event.auditor }
      if (event._tag === "Block") return { _tag: "Blocked", reason: event.reason }
      return state
    case "Verifying":
      if (event._tag === "AuditPass") return { _tag: "Verified" }
      if (event._tag === "AuditFail") return { _tag: "Active", worker: "rework" } // simplified
      return state
    case "Verified":
      if (event._tag === "Seal") return { _tag: "Done", sealedAt: event.sealedAt }
      return state
    case "Blocked":
      if (event._tag === "Unblock") return { _tag: "Ready" }
      return state
    case "Deferred":
      if (event._tag === "Unblock") return { _tag: "Planned" }
      return state
    default:
      return state
  }
}

/** Legal transitions only — used as a guard before recording StatusTransitioned */
export const isLegal = (state: ItemState, event: ItemEvent): boolean => {
  const next = transition(state, event)
  return next !== state || (event._tag === "BecomeReady" && state._tag === "Planned")
}
