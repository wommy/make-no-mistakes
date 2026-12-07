/**
 * expiry.story.ts
 * Claim arms a release. An hour later the item is Ready again.
 */

import { Story } from "@alchemy.run/domain/Story"
import { Layer } from "effect"
import { ItemId } from "./Item.id.ts"
import { Item } from "./Item.aggregate.ts"
import { Plan } from "./Plan.model.ts"
import { BecomeReady, BecameReady } from "./BecomeReady.command.ts"
import { Claim, Claimed } from "./Claim.command.ts"
import { ClaimExpired } from "./Expire.command.ts"
import { CurrentActor } from "./CurrentActor.context.ts"
import { ExpireClaimLive } from "./ExpireClaim.policy.ts"
import { AdvanceItemLive } from "./AdvanceItem.policy.ts"

const story = Story.make(Plan, { layer: Layer.mergeAll(AdvanceItemLive, ExpireClaimLive) })
const item = Item.ref(ItemId.make("E0-01"))

const results: { name: string; ok: boolean; detail: string }[] = []
const run = async (name: string, steps: Parameters<typeof story>[0][]) => {
  try { await story(...steps); results.push({ name, ok: true, detail: "passed" }) }
  catch (e) { results.push({ name, ok: false, detail: String(e).slice(0, 500) }) }
}

await run("an hour after claim the item is Ready again", [
  Story.provide(CurrentActor, { id: "domain", role: "system" }),
  Story.when(new BecomeReady({ itemId: item.id })),
  Story.then(item, new BecameReady()),
  Story.then(item, new Claimed({ worker: "domain" })),
  Story.advance("1 hour"),
  Story.then(item, new ClaimExpired({ worker: "domain" })),
])

console.log("--- expiry ---")
for (const r of results) console.log(r.ok ? "PASS" : "FAIL", r.name, r.detail)
if (results.some((r) => !r.ok)) process.exit(1)
