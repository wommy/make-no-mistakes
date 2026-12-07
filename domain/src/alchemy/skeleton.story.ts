/**
 * skeleton.story.ts
 * Decision refuses a self-need and a direct cycle. Benchmark adapter returns perfect or flaky.
 */

import { Story } from "@alchemy.run/domain/Story"
import { ItemId } from "./Item.id.ts"
import { Plan } from "./Plan.model.ts"
import { DeclareNeed, NeedDeclared, Cycle } from "./DeclareNeed.command.ts"
import { Benchmark, BenchmarkLive } from "./Benchmark.external.ts"
import { Effect } from "effect"

const story = Story.make(Plan)
const a = ItemId.make("R0-01")
const b = ItemId.make("R0-02")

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
  Story.when(new DeclareNeed({ from: a, to: a })),
  Story.rejected(new Cycle({ from: a, to: a })),
])

await run("a mutual need is a cycle", [
  Story.when(new DeclareNeed({ from: a, to: b })),
  Story.when(new DeclareNeed({ from: b, to: a })),
  Story.rejected(new Cycle({ from: b, to: a })),
])

const bench = await Effect.runPromise(BenchmarkLive.pipe(Effect.provide(BenchmarkLive)) as any).catch(() => null)
const perfect = await Effect.runPromise(
  Effect.gen(function* () {
    const b = yield* Benchmark
    return yield* b.run({ itemId: a })
  }).pipe(Effect.provide(BenchmarkLive)),
)
results.push({
  name: "benchmark adapter returns perfect",
  ok: perfect.deterministic === true && perfect.coverage >= 95,
  detail: JSON.stringify(perfect),
})

console.log("--- skeleton stories ---")
for (const r of results) console.log(r.ok ? "PASS" : "FAIL", r.name, r.detail)
if (results.some((r) => !r.ok)) process.exit(1)
console.log(`All ${results.length} skeleton stories passed.`)
