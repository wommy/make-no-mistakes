/**
 * blocks.story.ts
 * Stories against the real model. The policy claims a ready item and seals a verified one.
 * Every event the policy records is asserted.
 */

import { Story } from "@alchemy.run/domain/Story"
import { Layer } from "effect"
import { ItemId } from "./Item.id.ts"
import { Item } from "./Item.aggregate.ts"
import { Plan } from "./Plan.model.ts"
import { BecomeReady, BecameReady } from "./BecomeReady.command.ts"
import { Claim, Claimed } from "./Claim.command.ts"
import { SubmitForAudit, SubmittedForAudit } from "./SubmitForAudit.command.ts"
import { AuditPass, AuditPassed } from "./AuditPass.command.ts"
import { Sealed } from "./Seal.command.ts"
import { ItemStatus } from "./ItemStatus.view.ts"
import { AdvanceItemLive } from "./AdvanceItem.policy.ts"
import { PlanMarkdownLive, MemoryPlanStore, PlanStore } from "./PlanMarkdown.projection.ts"

const perfect = { testsPassed: 18, testsTotal: 18, coverage: 98.2, scalingFactor: 7.4, deterministic: true }

const story = Story.make(Plan, {
  layer: Layer.mergeAll(AdvanceItemLive, PlanMarkdownLive).pipe(Layer.provide(Layer.succeed(PlanStore, MemoryPlanStore))),
})

const item = Item.ref(ItemId.make("R0-01"))

const results: { name: string; ok: boolean; detail: string }[] = []

const run = async (name: string, steps: Parameters<typeof story>[0][]) => {
  try {
    await story(...steps)
    results.push({ name, ok: true, detail: "passed" })
  } catch (e) {
    results.push({ name, ok: false, detail: String(e).slice(0, 400) })
  }
}

await run("policy claims a ready item and the view is Active", [
  Story.when(new BecomeReady({ itemId: item.id })),
  Story.then(item, new BecameReady()),
  Story.then(item, new Claimed({ worker: "domain" })),
  Story.view(ItemStatus, item, { status: "Active", worker: "domain" }),
])

await run("policy seals a verified item and the view is Done", [
  Story.given(
    item,
    new BecameReady(),
    new Claimed({ worker: "domain" }),
    new SubmittedForAudit({ auditor: "domain" }),
  ),
  Story.when(new AuditPass({ itemId: item.id, ...perfect })),
  Story.then(item, new AuditPassed(perfect)),
  Story.then(item, new Sealed({ sealedAt: "policy", notes: "sealed by policy" }) as any),
  Story.view(ItemStatus, item, { status: "Done", notes: "sealed by policy" }),
])

console.log("--- Alchemy block stories ---")
for (const r of results) console.log(r.ok ? "PASS" : "FAIL", r.name, r.detail)
const failed = results.filter((r) => !r.ok)
if (failed.length) process.exit(1)
console.log(`All ${results.length} block stories passed.`)
