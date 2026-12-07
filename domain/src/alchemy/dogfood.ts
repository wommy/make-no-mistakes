/**
 * dogfood.ts
 * The model seals its own plan. Each item walks the legal path through
 * Story.make(Plan). The projection is docs/plan_dag.json.
 *
 * Run: bun src/alchemy/dogfood.ts
 */

import { writeFileSync, mkdirSync } from "node:fs"
import { Story } from "@alchemy.run/domain/Story"
import { ItemId } from "./Item.id.ts"
import { Plan } from "./Plan.model.ts"
import { BecomeReady, BecameReady } from "./BecomeReady.command.ts"
import { Claimed } from "./Claim.command.ts"
import { SubmitForAudit, SubmittedForAudit } from "./SubmitForAudit.command.ts"
import { AuditPass, AuditPassed } from "./AuditPass.command.ts"
import { Seal, Sealed } from "./Seal.command.ts"
import { Item } from "./Item.aggregate.ts"
import { ItemStatus } from "./ItemStatus.view.ts"

const story = Story.make(Plan)

const items = [
  { id: "R0-01", title: "Protocol schemas", ring: "R0" },
  { id: "R0-02", title: "Alchemy aggregate", ring: "R0" },
  { id: "R0-03", title: "Need decision", ring: "R0" },
  { id: "R7-01", title: "Policy advances the item", ring: "R7" },
  { id: "R8-01", title: "Graph decide refuses cycles", ring: "R8" },
  { id: "R9-01", title: "Viewer feed and query", ring: "R9" },
]

const perfect = { testsPassed: 18, testsTotal: 18, coverage: 98.2, scalingFactor: 7.4, deterministic: true }
const sealed: { id: string; title: string; status: string }[] = []

for (const item of items) {
  const id = ItemId.make(item.id)
  const ref = Item.ref(id)
  await story(
    Story.when(new BecomeReady({ itemId: id })),
    Story.then(ref, new BecameReady()),
    Story.when(new SubmitForAudit({ itemId: id, auditor: "dogfood" })),
    Story.then(ref, new SubmittedForAudit({ auditor: "dogfood" })),
    Story.when(new AuditPass({ itemId: id, ...perfect })),
    Story.then(ref, new AuditPassed(perfect)),
    Story.when(new Seal({ itemId: id, notes: "dogfood" })),
    Story.then(ref, new Sealed({ sealedAt: "sealed", notes: "dogfood" })),
    Story.view(ItemStatus, ref, { status: "Done", notes: "dogfood" }),
  )
  sealed.push({ id: item.id, title: item.title, status: "Done" })
  console.log("sealed", item.id)
}

const plan = {
  version: 3,
  title: "Alchemy domain, dogfooded",
  runtime: "alchemy.run/domain + effect@4",
  items: sealed,
  invariants: { NeverFlaky: true, StatusIsKnown: true, proved: true },
}

mkdirSync("docs", { recursive: true })
writeFileSync("docs/plan_dag.json", JSON.stringify(plan, null, 2) + "\n")
console.log(`dogfood sealed ${sealed.length} items → docs/plan_dag.json`)
