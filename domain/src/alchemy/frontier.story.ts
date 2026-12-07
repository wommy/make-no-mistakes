/**
 * frontier.story.ts
 * An item with a need that is not Done cannot become Ready.
 * An item with no needs can.
 */

import { Story } from "@alchemy.run/domain/Story"
import { Layer } from "effect"
import { ItemId } from "./Item.id.ts"
import { Item } from "./Item.aggregate.ts"
import { Plan } from "./Plan.model.ts"
import { BecomeReady, BecameReady } from "./BecomeReady.command.ts"
import { DeclareNeed } from "./DeclareNeed.command.ts"
import { FoldStatusLive } from "./FoldStatus.policy.ts"

const story = Story.make(Plan, { layer: FoldStatusLive })
const a = Item.ref(ItemId.make("F0-01"))
const b = Item.ref(ItemId.make("F0-02"))

const results: { name: string; ok: boolean; detail: string }[] = []
const run = async (name: string, steps: Parameters<typeof story>[0][]) => {
  try { await story(...steps); results.push({ name, ok: true, detail: "passed" }) }
  catch (e) { results.push({ name, ok: false, detail: String(e).slice(0, 500) }) }
}

await run("no needs: BecomeReady records BecameReady", [
  Story.when(new BecomeReady({ itemId: a.id })),
  Story.then(a, new BecameReady()),
])

await run("a need that is not Done refuses BecomeReady", [
  Story.when(new DeclareNeed({ from: a.id, to: b.id })),
  Story.when(new BecomeReady({ itemId: b.id })),
  Story.rejected({ _tag: "NeedsNotDone" } as any),
])

console.log("--- frontier ---")
for (const r of results) console.log(r.ok ? "PASS" : "FAIL", r.name, r.detail)
if (results.some((r) => !r.ok)) process.exit(1)
