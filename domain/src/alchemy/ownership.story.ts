/**
 * ownership.story.ts
 * A worker holds one item. A second claim for that worker is AlreadyClaimed.
 * A claim that names someone else is NotTheActor.
 */

import { Story } from "@alchemy.run/domain/Story"
import { ItemId } from "./Item.id.ts"
import { Item } from "./Item.aggregate.ts"
import { Plan } from "./Plan.model.ts"
import { BecameReady } from "./BecomeReady.command.ts"
import { Claim, Claimed } from "./Claim.command.ts"
import { CurrentActor } from "./CurrentActor.context.ts"

const story = Story.make(Plan)
const a = Item.ref(ItemId.make("O0-01"))
const b = Item.ref(ItemId.make("O0-02"))

const results: { name: string; ok: boolean; detail: string }[] = []
const run = async (name: string, steps: Parameters<typeof story>[0][]) => {
  try { await story(...steps); results.push({ name, ok: true, detail: "passed" }) }
  catch (e) { results.push({ name, ok: false, detail: String(e).slice(0, 400) }) }
}

await run("a second claim for the same worker is refused", [
  Story.given(a, new BecameReady()),
  Story.given(b, new BecameReady()),
  Story.provide(CurrentActor, { id: "domain", role: "system" }),
  Story.when(new Claim({ itemId: a.id, worker: "domain" })),
  Story.then(a, new Claimed({ worker: "domain" })),
  Story.when(new Claim({ itemId: b.id, worker: "domain" })),
  Story.rejected({ _tag: "AlreadyClaimed" } as any),
])

await run("a claim that names someone else is refused", [
  Story.given(a, new BecameReady()),
  Story.provide(CurrentActor, { id: "other", role: "agent" }),
  Story.when(new Claim({ itemId: a.id, worker: "domain" })),
  Story.rejected({ _tag: "NotTheActor" } as any),
])

console.log("--- ownership ---")
for (const r of results) console.log(r.ok ? "PASS" : "FAIL", r.name, r.detail)
if (results.some((r) => !r.ok)) process.exit(1)
