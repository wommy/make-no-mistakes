/**
 * merge.story.ts
 * A wave with an open item cannot merge. A wave whose items are all Done can.
 */

import { Story } from "@alchemy.run/domain/Story"
import { Layer } from "effect"
import { Plan } from "./Plan.model.ts"
import { Wave } from "./Wave.aggregate.ts"
import { WaveId } from "./Wave.id.ts"
import { PlanFrontier, PlanFrontierId } from "./PlanFrontier.aggregate.ts"
import { StatusFolded } from "./FoldStatus.command.ts"
import { ItemId } from "./Item.id.ts"
import { MergeWave, WaveMerged } from "./MergeWave.command.ts"
import { CollectingBegun } from "./BeginCollecting.command.ts"
import { VerifyingBegun } from "./BeginVerifying.command.ts"
import { FoldStatusLive } from "./FoldStatus.policy.ts"

const story = Story.make(Plan, { layer: FoldStatusLive })
const wave = Wave.ref(WaveId.make("plan"))
const frontier = PlanFrontier.ref(PlanFrontierId.make("plan"))

const results: { name: string; ok: boolean; detail: string }[] = []
const run = async (name: string, steps: Parameters<typeof story>[0][]) => {
  try { await story(...steps); results.push({ name, ok: true, detail: "passed" }) }
  catch (e) { results.push({ name, ok: false, detail: String(e).slice(0, 400) }) }
}

await run("an open item refuses merge", [
  Story.given(wave, new CollectingBegun(), new VerifyingBegun()),
  Story.given(frontier, new StatusFolded({ itemId: ItemId.make("M0-01"), status: "Active" })),
  Story.when(new MergeWave({ waveId: wave.id })),
  Story.rejected({ _tag: "ItemsNotDone" } as any),
])

await run("all Done merges", [
  Story.given(wave, new CollectingBegun(), new VerifyingBegun()),
  Story.given(frontier, new StatusFolded({ itemId: ItemId.make("M0-02"), status: "Done" })),
  Story.when(new MergeWave({ waveId: wave.id })),
  Story.then(wave, new WaveMerged()),
])

console.log("--- merge ---")
for (const r of results) console.log(r.ok ? "PASS" : "FAIL", r.name, r.detail)
if (results.some((r) => !r.ok)) process.exit(1)
