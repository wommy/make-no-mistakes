/**
 * wave.story.ts
 * Planned cannot merge. The path advances the wave: Collecting, then Verifying, then Merged.
 */

import { Story } from "@alchemy.run/domain/Story"
import { Layer } from "effect"
import { ItemId } from "./Item.id.ts"
import { Item } from "./Item.aggregate.ts"
import { Plan } from "./Plan.model.ts"
import { BecomeReady, BecameReady } from "./BecomeReady.command.ts"
import { Claimed } from "./Claim.command.ts"
import { SubmitForAudit, SubmittedForAudit } from "./SubmitForAudit.command.ts"
import { AuditPass, AuditPassed } from "./AuditPass.command.ts"
import { Sealed } from "./Seal.command.ts"
import { Wave } from "./Wave.aggregate.ts"
import { WaveId } from "./Wave.id.ts"
import { MergeWave, WaveMerged } from "./MergeWave.command.ts"
import { CollectingBegun } from "./BeginCollecting.command.ts"
import { VerifyingBegun } from "./BeginVerifying.command.ts"
import { AdvanceWaveLive } from "./AdvanceWave.policy.ts"
import { AdvanceItemLive } from "./AdvanceItem.policy.ts"
import { CurrentActor } from "./CurrentActor.context.ts"

const story = Story.make(Plan, { layer: Layer.mergeAll(AdvanceItemLive, AdvanceWaveLive) })
const item = Item.ref(ItemId.make("W0-01"))
const wave = Wave.ref(WaveId.make("plan"))
const perfect = { testsPassed: 18, testsTotal: 18, coverage: 98.2, scalingFactor: 7.4, deterministic: true }

const results: { name: string; ok: boolean; detail: string }[] = []
const run = async (name: string, steps: Parameters<typeof story>[0][]) => {
  try { await story(...steps); results.push({ name, ok: true, detail: "passed" }) }
  catch (e) { results.push({ name, ok: false, detail: String(e).slice(0, 400) }) }
}

await run("Planned cannot merge", [
  Story.when(new MergeWave({ waveId: wave.id })),
  Story.rejected({ _tag: "IllegalTransition" } as any),
])

await run("claim begins Collecting, audit begins Verifying, seal merges", [
  Story.provide(CurrentActor, { id: "domain", role: "system" }),
  Story.when(new BecomeReady({ itemId: item.id })),
  Story.then(item, new BecameReady()),
  Story.then(item, new Claimed({ worker: "domain" })),
  Story.then(wave, new CollectingBegun()),
  Story.when(new SubmitForAudit({ itemId: item.id, auditor: "domain" })),
  Story.then(item, new SubmittedForAudit({ auditor: "domain" })),
  Story.then(wave, new VerifyingBegun()),
  Story.given(item, new AuditPassed(perfect)),
  Story.when(new AuditPass({ itemId: item.id, ...perfect })),
  Story.then(item, new AuditPassed(perfect)),
  Story.then(item, new Sealed({ sealedAt: "sealed", notes: "sealed by policy" }) as any),
  Story.then(wave, new WaveMerged()),
])

console.log("--- wave ---")
for (const r of results) console.log(r.ok ? "PASS" : "FAIL", r.name, r.detail)
if (results.some((r) => !r.ok)) process.exit(1)
