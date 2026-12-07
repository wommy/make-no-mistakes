/**
 * legal.ts
 * Transition authority shared by the protocol and the Item machine.
 * The machine config and decide both answer to this table.
 */

export type FromTag = "Planned" | "Ready" | "Active" | "Verifying" | "Verified" | "Done" | "Blocked" | "Deferred"
export type CommandTag = "BecomeReady" | "Claim" | "SubmitForAudit" | "AuditPass" | "Seal"

export const legalEdges: ReadonlyArray<{ from: FromTag; command: CommandTag; requiresPerfect?: boolean }> = [
  { from: "Planned", command: "BecomeReady" },
  { from: "Ready", command: "Claim" },
  { from: "Active", command: "SubmitForAudit" },
  { from: "Verifying", command: "AuditPass", requiresPerfect: true },
  { from: "Verified", command: "Seal", requiresPerfect: true },
]

export function isLegalEdge(from: string, command: string): boolean {
  return legalEdges.some((e) => e.from === from && e.command === command)
}

export function requiresPerfect(from: string, command: string): boolean {
  return legalEdges.some((e) => e.from === from && e.command === command && e.requiresPerfect === true)
}
