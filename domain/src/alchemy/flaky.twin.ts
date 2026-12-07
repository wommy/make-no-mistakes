/**
 * flaky.twin.ts
 * A flaky AuditPass does not move the machine. A perfect one does.
 */

import { createActor } from "xstate"
import { itemMachine } from "./Item.machine.ts"

const to = (events: { type: string; [k: string]: unknown }[]) => {
  const actor = createActor(itemMachine).start()
  for (const e of events) actor.send(e)
  return actor.getSnapshot().value
}

const perfect = { type: "AuditPass", testsPassed: 18, testsTotal: 18, coverage: 98.2, scalingFactor: 7.4, deterministic: true }
const flaky = { ...perfect, type: "AuditPass", deterministic: false }

const path = [
  { type: "BecomeReady" },
  { type: "Claim" },
  { type: "SubmitForAudit" },
]

const flakyStays = to([...path, flaky]) === "Verifying"
const perfectMoves = to([...path, perfect]) === "Verified"
console.log(flakyStays && perfectMoves ? "PASS" : "FAIL", "machine refuses a flaky audit", { flaky: to([...path, flaky]), perfect: to([...path, perfect]) })
if (!flakyStays || !perfectMoves) process.exit(1)
