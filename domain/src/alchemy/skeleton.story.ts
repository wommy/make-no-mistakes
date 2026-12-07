/**
 * skeleton.story.ts
 * Decision refuses self, mutual, and A→B→C→A. Benchmark adapter returns perfect.
 * Policy starts VerifyItem; the story answers the benchmark and asserts the stream.
 */

import { Story } from "@alchemy.run/domain/Story"
import { CurrentActor } from "./CurrentActor.context.ts"
import { Layer } from "effect"
import { Effect } from "effect"
import { ItemId } from "./Item.id.ts"
import { Item } from "./Item.aggregate.ts"
import { Plan } from "./Plan.model.ts"
import { DeclareNeed, Cycle } from "./DeclareNeed.command.ts"
import { Benchmark, BenchmarkLive } from "./Benchmark.external.ts"
import { BecomeReady, BecameReady } from "./BecomeReady.command.ts"
import { Claimed } from "./Claim.command.ts"
import { SubmitForAudit, SubmittedForAudit } from "./SubmitForAudit.command.ts"
import { AuditPassed } from "./AuditPass.command.ts"
import { Sealed } from "./Seal.command.ts"
import { AdvanceItemLive } from "./AdvanceItem.policy.ts"
import { VerifyItemLive, VerifyItem } from "./VerifyItem.saga.ts"
import { PlanMarkdownLive, MemoryPlanStore, PlanStore } from "./PlanMarkdown.projection.ts"
import { PlanFeed, StatusChanged } from "./PlanFeed.stream.ts"
import { PlanRows, PlanRowsLive } from "./PlanRows.query.ts"
import { ItemStatus } from "./ItemStatus.view.ts"

const story = Story.make(Plan)
const a = ItemId.make("R0-01")
const b = ItemId.make("R0-02")
const c = ItemId.make("R0-03")

const driven = Story.make(Plan, {
  layer: Layer.mergeAll(AdvanceItemLive, VerifyItemLive, PlanMarkdownLive, PlanRowsLive, BenchmarkLive).pipe(
    Layer.provide(Layer.succeed(PlanStore, MemoryPlanStore)),
  ),
  stub: [Benchmark],
})

const results: { name: string; ok: boolean; detail: string }[] = []
const run = async (name: string, fn: () => Promise<void>) => {
  try {
    await fn()
    results.push({ name, ok: true, detail: "passed" })
  } catch (e) {
    results.push({ name, ok: false, detail: String(e).slice(0, 400) })
  }
}

await run("self-need is a cycle", () =>
  story(Story.when(new DeclareNeed({ from: a, to: a })), Story.rejected(new Cycle({ from: a, to: a }))),
)

await run("mutual need is a cycle", () =>
  story(
    Story.when(new DeclareNeed({ from: a, to: b })),
    Story.when(new DeclareNeed({ from: b, to: a })),
    Story.rejected(new Cycle({ from: b, to: a })),
  ),
)

await run("A→B→C→A is a cycle", () =>
  story(
    Story.when(new DeclareNeed({ from: a, to: b })),
    Story.when(new DeclareNeed({ from: b, to: c })),
    Story.when(new DeclareNeed({ from: c, to: a })),
    Story.rejected(new Cycle({ from: c, to: a })),
  ),
)

const item = Item.ref(a)
const perfect = { testsPassed: 18, testsTotal: 18, coverage: 98.2, scalingFactor: 7.4, deterministic: true }

await run("policy starts the saga; stream records the path", () =>
  driven(
    Story.when(new BecomeReady({ itemId: a })),
    Story.then(item, new BecameReady(), new Claimed({ worker: "domain" })),
    Story.provide(CurrentActor, { id: "domain", role: "system" }),
  Story.when(new SubmitForAudit({ itemId: a })),
    Story.then(item, new SubmittedForAudit({ auditor: "domain" })),
    Story.call(Benchmark.run, { itemId: a }),
    Story.succeed(Benchmark.run, perfect),
    Story.then(item, new AuditPassed(perfect)),
    Story.then(item, new Sealed({ sealedAt: "policy", notes: "sealed by policy" }) as any),
    Story.view(ItemStatus, item, { status: "Done", notes: "sealed by policy" }),
    Story.saga(VerifyItem, a, { _tag: "Completed", result: undefined } as any),
    Story.streamed(PlanFeed, item, new StatusChanged({ itemId: a, status: "BecameReady" })),
    Story.query(PlanRows, { itemId: a }, [{ kind: "BecameReady" }]),
  ),
)

const perfectRun = await Effect.runPromise(
  Effect.gen(function* () {
    const bench = yield* Benchmark
    return yield* bench.run({ itemId: a })
  }).pipe(Effect.provide(BenchmarkLive)),
)
results.push({
  name: "benchmark adapter returns perfect",
  ok: perfectRun.deterministic === true && perfectRun.coverage >= 95,
  detail: JSON.stringify(perfectRun),
})

console.log("--- skeleton stories ---")
for (const r of results) console.log(r.ok ? "PASS" : "FAIL", r.name, r.detail)
if (results.some((r) => !r.ok)) process.exit(1)
console.log(`All ${results.length} skeleton stories passed.`)
