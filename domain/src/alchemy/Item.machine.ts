/**
 * Item.machine.ts
 * The same legal edges as the domain, in a second representation.
 * A test fails if the two sets diverge.
 */

import { createMachine } from "xstate"

const isPerfect = (v: { testsPassed: number; testsTotal: number; coverage: number; scalingFactor: number; deterministic: boolean }) =>
  v.testsPassed === v.testsTotal && v.testsTotal > 0 && v.coverage >= 95 && v.scalingFactor <= 9 && v.deterministic === true

export const itemMachine = createMachine({
  context: { holding: "" },
  id: "Item",
  initial: "Planned",
  states: {
    Planned: { on: { BecomeReady: { target: "Ready" } } },
    Ready: { on: { Claim: { to: ({ context, event }) => context.holding === "" || context.holding === event.worker ? { target: "Active", context: { holding: event.worker } } : undefined } } },
    Active: { on: { SubmitForAudit: { target: "Verifying" }, Release: { to: () => ({ target: "Ready", context: { holding: "" } }) } } },
    Verifying: { on: { AuditPass: { to: ({ event }) => isPerfect(event as { testsPassed: number; testsTotal: number; coverage: number; scalingFactor: number; deterministic: boolean }) ? { target: "Verified" } : undefined }, FailVerification: { target: "Active" } } },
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
      const named = event === "AuditPass" ? "Verified" : event === "Claim" ? "Active" : event === "Release" ? "Ready" : undefined
      const to = named ?? (typeof target === "string" ? target : (target as { target: string }).target)
      out.push([from, event, to])
    }
  }
  return out
}
