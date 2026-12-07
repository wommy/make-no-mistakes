/**
 * decide.ts
 * Invariants live inside decide, not as a post-check.
 * A command that would violate acyclicity, status consistency,
 * or ownership disjointness is refused before any event is recorded.
 */

import { decideItem, type ItemCommand, type ItemStatus, type Rejection } from "./Item.protocol.ts"
import { acyclic, statusConsistent, ownershipDisjoint } from "./invariants.ts"

export interface GoalView {
  id: string
  needs: string[]
  files: string[]
  status: ItemStatus
}

export type InvariantRejection =
  | { _tag: "InvariantViolated"; name: string; reason: string }

export function decideWithInvariants(
  goals: Map<string, GoalView>,
  itemId: string,
  cmd: ItemCommand,
): ReturnType<typeof decideItem> | InvariantRejection {
  const g = goals.get(itemId)
  if (!g) return { _tag: "MissingItem", item: itemId }

  // Protocol decide first — illegal transitions and flaky seals never reach invariants
  const protocol = decideItem(g.status, cmd)
  if (protocol._tag === "IllegalTransition" || protocol._tag === "FlakyOrIncompleteVerification" || protocol._tag === "MissingItem") {
    return protocol
  }

  // Hypothetical next status for invariant checks
  const nextStatus = protocol._tag === "Sealed"
    ? { _tag: "Done" as const, sealedAt: (protocol as any).sealedAt, notes: (protocol as any).notes }
    : protocol._tag === "AuditPassed"
    ? { _tag: "Verified" as const, ...protocol }
    : protocol._tag === "BecameReady"
    ? { _tag: "Ready" as const }
    : protocol._tag === "Claimed"
    ? { _tag: "Active" as const, worker: (protocol as any).worker }
    : protocol._tag === "SubmittedForAudit"
    ? { _tag: "Verifying" as const, auditor: (protocol as any).auditor }
    : g.status

  const hypo = new Map(goals)
  hypo.set(itemId, { ...g, status: nextStatus as ItemStatus })

  const checks = [
    acyclic(hypo),
    statusConsistent(hypo),
    ownershipDisjoint(hypo),
  ]
  for (const c of checks) {
    if (!c.holds) {
      return { _tag: "InvariantViolated", name: c.name, reason: c.reason ?? "invariant failed" }
    }
  }
  return protocol
}
