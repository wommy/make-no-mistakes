/**
 * compensation.story.ts
 * A flaky benchmark leaves VerificationFailed and the saga Rejected.
 */

import { Story } from "@alchemy.run/domain/Story"
import { CurrentActor } from "./CurrentActor.context.ts"
import { Layer } from "effect"
import { ItemId } from "./Item.id.ts"
import { Item } from "./Item.aggregate.ts"
import { Plan } from "./Plan.model.ts"
import { BecomeReady, BecameReady } from "./BecomeReady.command.ts"
import { Claimed } from "./Claim.command.ts"
import { SubmitForAudit, SubmittedForAudit } from "./SubmitForAudit.command.ts"
import { VerificationFailed } from "./FailVerification.command.ts"
import { AdvanceItemLive } from "./AdvanceItem.policy.ts"
import { VerifyItemLive, VerifyItem } from "./VerifyItem.saga.ts"
import { Benchmark } from "./Benchmark.external.ts"
import { PlanMarkdownLive, MemoryPlanStore, PlanStore } from "./PlanMarkdown.projection.ts"
import { FlakyVerification } from "./FlakyVerification.rejection.ts"

const driven = Story.make(Plan, {
  layer: Layer.mergeAll(AdvanceItemLive, VerifyItemLive, PlanMarkdownLive).pipe(
    Layer.provide(Layer.succeed(PlanStore, MemoryPlanStore)),
  ),
  stub: [Benchmark],
})

const id = ItemId.make("flaky-1")
const item = Item.ref(id)
const flaky = { testsPassed: 17, testsTotal: 18, coverage: 94, scalingFactor: 11, deterministic: false }

try {
  await driven(
    Story.when(new BecomeReady({ itemId: id })),
    Story.then(item, new BecameReady(), new Claimed({ worker: "domain" })),
    Story.provide(CurrentActor, { id: "domain", role: "system" }),
  Story.when(new SubmitForAudit({ itemId: id })),
    Story.then(item, new SubmittedForAudit({ auditor: "domain" })),
    Story.call(Benchmark.run, { itemId: id }),
    Story.succeed(Benchmark.run, flaky),
    Story.then(item, new VerificationFailed({ reason: "benchmark not perfect" })),
    Story.saga(VerifyItem, id, { _tag: "Rejected", rejection: new FlakyVerification({ reason: "benchmark not perfect" }) } as any),
  )
  console.log("PASS flaky benchmark records VerificationFailed and rejects the saga")
} catch (e) {
  console.error("FAIL", String(e).slice(0, 500))
  process.exit(1)
}
