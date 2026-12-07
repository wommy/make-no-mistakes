/**
 * skeleton.story.ts
 * The decision refuses a self-need. The rest of the skeleton is declared on the model.
 */

import { Story } from "@alchemy.run/domain/Story"
import { ItemId } from "./Item.id.ts"
import { Plan } from "./Plan.model.ts"
import { DeclareNeed, Cycle } from "./DeclareNeed.command.ts"

const story = Story.make(Plan)
const id = ItemId.make("R0-01")

const results: { name: string; ok: boolean; detail: string }[] = []
const run = async (name: string, steps: Parameters<typeof story>[0][]) => {
  try {
    await story(...steps)
    results.push({ name, ok: true, detail: "passed" })
  } catch (e) {
    results.push({ name, ok: false, detail: String(e).slice(0, 300) })
  }
}

await run("a need from an item to itself is a cycle", [
  Story.when(new DeclareNeed({ from: id, to: id })),
  Story.rejected(new Cycle({ from: id, to: id })),
])

console.log("--- skeleton stories ---")
for (const r of results) console.log(r.ok ? "PASS" : "FAIL", r.name, r.detail)
if (results.some((r) => !r.ok)) process.exit(1)
console.log(`All ${results.length} skeleton stories passed.`)
