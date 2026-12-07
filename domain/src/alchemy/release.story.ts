/**
 * release.story.ts
 * A release from Active records ClaimExpired and returns the item to Ready.
 * A release after Done records nothing on the item.
 */

import { Story } from "@alchemy.run/domain/Story"
import { ItemId } from "./Item.id.ts"
import { Item } from "./Item.aggregate.ts"
import { Plan } from "./Plan.model.ts"
import { BecameReady } from "./BecomeReady.command.ts"
import { Claimed } from "./Claim.command.ts"
import { Sealed } from "./Seal.command.ts"
import { Expire, ClaimExpired } from "./Expire.command.ts"
import { CurrentActor } from "./CurrentActor.context.ts"

const story = Story.make(Plan)
const item = Item.ref(ItemId.make("X0-01"))

const results: { name: string; ok: boolean; detail: string }[] = []
const run = async (name: string, steps: Parameters<typeof story>[0][]) => {
  try { await story(...steps); results.push({ name, ok: true, detail: "passed" }) }
  catch (e) { results.push({ name, ok: false, detail: String(e).slice(0, 400) }) }
}

await run("Active expires back to Ready", [
  Story.given(item, new BecameReady(), new Claimed({ worker: "domain" })),
  Story.provide(CurrentActor, { id: "domain", role: "system" }),
  Story.when(new Expire({ itemId: item.id, worker: "domain" })),
  Story.then(item, new ClaimExpired({ worker: "domain" })),
])

await run("a late release after Done records nothing on the item", [
  Story.given(item, new BecameReady(), new Claimed({ worker: "domain" }), new Sealed({ sealedAt: "sealed", notes: "n" })),
  Story.provide(CurrentActor, { id: "domain", role: "system" }),
  Story.when(new Expire({ itemId: item.id, worker: "domain" })),
])

console.log("--- release ---")
for (const r of results) console.log(r.ok ? "PASS" : "FAIL", r.name, r.detail)
if (results.some((r) => !r.ok)) process.exit(1)
