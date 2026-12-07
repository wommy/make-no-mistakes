/**
 * Item.story.ts — Alchemy stories against the real model.
 * Given / when / then. Illegal jumps and flaky seals are refused.
 */

import { Story } from "@alchemy.run/domain/Story"
import { ItemId } from "./Item.id.ts"
import { Item } from "./Item.aggregate.ts"
import { Plan } from "./Plan.model.ts"
import { BecomeReady, BecameReady } from "./BecomeReady.command.ts"
import { Claim, Claimed } from "./Claim.command.ts"
import { SubmitForAudit, SubmittedForAudit } from "./SubmitForAudit.command.ts"
import { AuditPass, AuditPassed } from "./AuditPass.command.ts"
import { Seal, Sealed } from "./Seal.command.ts"
import { IllegalTransition } from "./IllegalTransition.rejection.ts"
import { FlakyVerification } from "./FlakyVerification.rejection.ts"
import { CurrentActor } from "./CurrentActor.context.ts"

const story = Story.make(Plan)
const item = Item.ref(ItemId.make("R0-01"))
const perfect = { testsPassed: 18, testsTotal: 18, coverage: 98.2, scalingFactor: 7.4, deterministic: true }

const results: { name: string; ok: boolean; detail: string }[] = []

const run = async (name: string, steps: Parameters<typeof story>[0][]) => {
  try {
    await story(...steps)
    results.push({ name, ok: true, detail: "passed" })
  } catch (e) {
    results.push({ name, ok: false, detail: String(e).slice(0, 200) })
  }
}

await run("Planned seals are refused", [
  Story.when(new Seal({ itemId: item.id, notes: "illegal" })),
  Story.rejected(new IllegalTransition({ from: "Planned", command: "Seal" })),
])

await run("flaky AuditPass is refused", [
  Story.given(item, new BecameReady(), new Claimed({ worker: "a" }), new SubmittedForAudit({ auditor: "b" })),
  Story.when(new AuditPass({ itemId: item.id, testsPassed: 17, testsTotal: 18, coverage: 94, scalingFactor: 11, deterministic: false })),
  Story.rejected(new FlakyVerification({ reason: "tests 17/18, coverage 94%, scaling 11x, deterministic=false" })),
])

await run("perfect path seals", [
  Story.when(new BecomeReady({ itemId: item.id })),
  Story.then(item, new BecameReady()),
  Story.provide(CurrentActor, { id: "domain", role: "system" }),
  Story.when(new Claim({ itemId: item.id })),
  Story.then(item, new Claimed({ worker: "domain" })),
  Story.when(new SubmitForAudit({ itemId: item.id, auditor: "domain" })),
  Story.then(item, new SubmittedForAudit({ auditor: "domain" })),
  Story.when(new AuditPass({ itemId: item.id, ...perfect })),
  Story.then(item, new AuditPassed(perfect)),
  Story.when(new Seal({ itemId: item.id, notes: "sealed" })),
])

console.log("--- Alchemy stories ---")
for (const r of results) console.log(r.ok ? "PASS" : "FAIL", r.name, r.detail)
const failed = results.filter((r) => !r.ok)
if (failed.length) process.exit(1)
console.log(`All ${results.length} Alchemy stories passed.`)
