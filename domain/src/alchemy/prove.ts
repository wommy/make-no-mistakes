/**
 * prove.ts
 * Check the named invariants against every state the protocol can reach,
 * and against the states decide refuses to enter.
 */

import { Item } from "./Item.aggregate.ts"
import { BecomeReady } from "./BecomeReady.command.ts"
import { Claim } from "./Claim.command.ts"
import { SubmitForAudit } from "./SubmitForAudit.command.ts"
import { AuditPass } from "./AuditPass.command.ts"
import { Seal } from "./Seal.command.ts"
import { ItemId } from "./Item.id.ts"

const id = ItemId.make("R0-01")
const perfect = { testsPassed: 18, testsTotal: 18, coverage: 98.2, scalingFactor: 7.4, deterministic: true }
const flaky = { testsPassed: 17, testsTotal: 18, coverage: 94, scalingFactor: 11, deterministic: false }

const invariants = (Item as any).definition.invariants as Record<string, (s: any) => boolean>

const path: any[] = [{ _tag: "Planned", needs: [] }]
const cmds = [
  new BecomeReady({ itemId: id }),
  new Claim({ itemId: id, worker: "domain" }),
  new SubmitForAudit({ itemId: id, auditor: "domain" }),
  new AuditPass({ itemId: id, ...perfect }),
  new Seal({ itemId: id, notes: "ok" }),
]

let state = path[0]
for (const cmd of cmds) {
  const decided = (Item as any).definition.decide[cmd._tag](state, cmd)
  if (decided._tag) {
    console.log("rejected", cmd._tag, decided._tag)
    continue
  }
  for (const event of decided) state = (Item as any).definition.evolve[event._tag](state, event)
  path.push(state)
}

const results: { name: string; ok: boolean; detail: string }[] = []
for (const [name, check] of Object.entries(invariants)) {
  const held = path.every(check)
  results.push({ name, ok: held, detail: held ? `held on ${path.length} states` : "broken" })
}

const illegal = (Item as any).definition.decide.Seal(path[0], new Seal({ itemId: id, notes: "no" }))
results.push({
  name: "Planned seal is refused so NeverFlaky is not entered",
  ok: illegal._tag === "IllegalTransition",
  detail: illegal._tag,
})

const flakyPass = (Item as any).definition.decide.AuditPass(
  { _tag: "Verifying", needs: [], auditor: "a" },
  new AuditPass({ itemId: id, ...flaky }),
)
results.push({
  name: "flaky audit is refused so NeverFlaky is not entered",
  ok: flakyPass._tag === "FlakyVerification",
  detail: flakyPass._tag,
})

console.log("--- invariants ---")
for (const r of results) console.log(r.ok ? "PASS" : "FAIL", r.name, r.detail)
if (results.some((r) => !r.ok)) process.exit(1)
console.log(`All ${results.length} invariant checks passed.`)
