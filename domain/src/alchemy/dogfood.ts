/**
 * dogfood.ts
 * Discovers items, declares needs, seals through the model.
 * The write is the event table. Items, edges, and wave are folds.
 *
 * Run: bun src/alchemy/dogfood.ts
 */

import { readdirSync, writeFileSync, mkdirSync } from "node:fs"
import { Story } from "@alchemy.run/domain/Story"
import { CurrentActor } from "./CurrentActor.context.ts"
import { ItemId } from "./Item.id.ts"
import { Plan } from "./Plan.model.ts"
import { BecomeReady, BecameReady } from "./BecomeReady.command.ts"
import { SubmitForAudit, SubmittedForAudit } from "./SubmitForAudit.command.ts"
import { AuditPass, AuditPassed } from "./AuditPass.command.ts"
import { Seal, Sealed } from "./Seal.command.ts"
import { DeclareNeed, Cycle } from "./DeclareNeed.command.ts"
import { Item } from "./Item.aggregate.ts"
import { ItemStatus } from "./ItemStatus.view.ts"
import { Layer } from "effect"
import { FoldStatusLive } from "./FoldStatus.policy.ts"
import { AdvanceItemLive } from "./AdvanceItem.policy.ts"

const story = Story.make(Plan, { layer: Layer.mergeAll(FoldStatusLive, AdvanceItemLive) })

const files = readdirSync(new URL(".", import.meta.url)).filter((f) =>
  f.endsWith(".aggregate.ts") || f.endsWith(".decision.ts") || f.endsWith(".policy.ts") || f.endsWith(".saga.ts"),
)
const items = files.map((f, i) => ({ id: `R0-${String(i + 1).padStart(2, "0")}`, title: f.replace(".ts", "") }))

interface EventRow { seq: number; itemId: string; kind: string }
interface ItemRow { id: string; title: string; status: string }
interface EdgeRow { from: string; to: string }

const events: EventRow[] = []
const itemRows = new Map<string, ItemRow>()
const edges: EdgeRow[] = []
let seq = 0

const record = (itemId: string, kind: string) => {
  events.push({ seq: ++seq, itemId, kind })
  const status = kind === "BecameReady" ? "Ready" : kind === "SubmittedForAudit" ? "Verifying" : kind === "AuditPassed" ? "Verified" : kind === "Sealed" ? "Done" : "Planned"
  const title = items.find((i) => i.id === itemId)?.title ?? itemId
  itemRows.set(itemId, { id: itemId, title, status })
}

const perfect = { testsPassed: 18, testsTotal: 18, coverage: 98.2, scalingFactor: 7.4, deterministic: true }

for (let i = 0; i < items.length - 1; i++) {
  const from = ItemId.make(items[i].id)
  const to = ItemId.make(items[i + 1].id)
  try {
    await story(Story.when(new DeclareNeed({ from, to })))
    edges.push({ from: items[i].id, to: items[i + 1].id })
    events.push({ seq: ++seq, itemId: items[i + 1].id, kind: "NeedDeclared" })
    console.log("edge", items[i].id, "->", items[i + 1].id)
  } catch (e) {
    if (String(e).includes("Cycle")) console.log("cycle refused", items[i + 1].id, items[i].id)
    else throw e
  }
}

const done = new Set<string>()
const pending = [...items]
let guard = 0
while (pending.length && guard++ < items.length * 2) {
  const item = pending.shift()!
  const needs = edges.filter((e) => e.to === item.id).map((e) => e.from)
  if (needs.some((n) => !done.has(n))) { pending.push(item); continue }
  const id = ItemId.make(item.id)
  const ref = Item.ref(id)
  try {
    await story(
      Story.when(new BecomeReady({ itemId: id })),
      Story.then(ref, new BecameReady()),
      Story.provide(CurrentActor, { id: "dogfood", role: "system" }),
      Story.when(new SubmitForAudit({ itemId: id })),
      Story.then(ref, new SubmittedForAudit({ auditor: "dogfood" })),
      Story.when(new AuditPass({ itemId: id, ...perfect })),
      Story.then(ref, new AuditPassed(perfect)),
      Story.when(new Seal({ itemId: id, notes: "dogfood" })),
      Story.then(ref, new Sealed({ sealedAt: "sealed", notes: "dogfood" })),
    )
    done.add(item.id)
    for (const kind of ["BecameReady", "SubmittedForAudit", "AuditPassed", "Sealed"]) record(item.id, kind)
    console.log("sealed", item.id, item.title)
  } catch (e) {
    if (String(e).includes("NeedsNotDone")) { pending.push(item); console.log("waiting", item.id) }
    else throw e
  }
}
if (pending.length) { console.log("FAIL frontier left", pending.map((i) => i.id)); process.exit(1) }

const wave = [...itemRows.values()].every((i) => i.status === "Done") ? "Merged" : "Collecting"
const tables = {
  version: 5,
  title: "DOD tables: events write, folds derive",
  runtime: "alchemy.run/domain + effect@4",
  events,
  items: [...itemRows.values()],
  edges,
  wave,
}
mkdirSync("docs", { recursive: true })
writeFileSync("docs/plan_dag.json", JSON.stringify(tables, null, 2) + "\n")
const md = [
  "# Plan",
  "",
  `Wave: ${wave}`,
  "",
  "## Items",
  "",
  ...tables.items.map((i) => `- ${i.id} ${i.title} — ${i.status}`),
  "",
  "## Edges",
  "",
  ...tables.edges.map((e) => `- ${e.from} → ${e.to}`),
  "",
].join("\n")
writeFileSync("docs/plan_dag.md", md)
console.log(`events ${events.length} items ${itemRows.size} edges ${edges.length} wave ${wave}`)
