/**
 * Item.machine.ts
 * The same legal edges as the domain, in a second representation.
 * A test fails if the two sets diverge.
 */

import { createMachine } from "xstate"

export const itemMachine = createMachine({
  id: "Item",
  initial: "Planned",
  states: {
    Planned: { on: { BecomeReady: { target: "Ready" } } },
    Ready: { on: { Claim: { target: "Active" } } },
    Active: { on: { SubmitForAudit: { target: "Verifying" }, Release: { target: "Ready" } } },
    Verifying: { on: { AuditPass: { target: "Verified" }, FailVerification: { target: "Active" } } },
    Verified: { on: { Seal: { target: "Done" } } },
    Done: {},
  },
})

export const domainEdges = [
  ["Planned", "BecomeReady", "Ready"],
  ["Ready", "Claim", "Active"],
  ["Active", "SubmitForAudit", "Verifying"],
  ["Active", "Release", "Ready"],
  ["Verifying", "AuditPass", "Verified"],
  ["Verifying", "FailVerification", "Active"],
  ["Verified", "Seal", "Done"],
] as const

export const machineEdges = () => {
  const out: [string, string, string][] = []
  for (const [from, state] of Object.entries(itemMachine.config.states ?? {})) {
    for (const [event, target] of Object.entries(state.on ?? {})) {
      const to = typeof target === "string" ? target : (target as { target: string }).target
      out.push([from, event, to])
    }
  }
  return out
}
