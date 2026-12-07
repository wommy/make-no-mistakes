/**
 * PlanMarkdown.projection.ts
 * Writes the plan the viewer reads. Never sends commands, so it can always be replayed.
 * Idempotent: rows keyed by stream:seq.
 */

import * as Domain from "@alchemy.run/domain"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type { RuntimeContext } from "alchemy/RuntimeContext"
import { Item } from "./Item.aggregate.ts"
import { BecameReady } from "./BecomeReady.command.ts"
import { Claimed } from "./Claim.command.ts"
import { SubmittedForAudit } from "./SubmitForAudit.command.ts"
import { AuditPassed } from "./AuditPass.command.ts"
import { Sealed } from "./Seal.command.ts"
import { PlanFeed, StatusChanged } from "./PlanFeed.stream.ts"

export interface PlanRow {
  id: string
  itemId: string
  kind: string
  at: string
}

export class PlanStore extends Context.Service<PlanStore, {
  readonly record: (rows: ReadonlyArray<PlanRow>) => Effect.Effect<void, never, RuntimeContext>
  readonly rows: () => Effect.Effect<ReadonlyArray<PlanRow>, never, RuntimeContext>
}>()("Plan/PlanStore") {}

export const MemoryPlanStore = PlanStore.of({
  record: (rows) => Effect.sync(() => { for (const r of rows) memory.set(r.id, r) }),
  rows: () => Effect.sync(() => [...memory.values()]),
})
const memory = new Map<string, PlanRow>()

export class PlanMarkdown extends Domain.Projection("PlanMarkdown", {
  from: [Item],
  key: Item,
  on: [BecameReady, Claimed, SubmittedForAudit, AuditPassed, Sealed],
  writes: [PlanFeed],
}) {}

export const PlanMarkdownLive = PlanMarkdown.toLayer(
  Effect.gen(function* () {
    const store = yield* PlanStore
    const feed = yield* PlanFeed
    return Effect.fn(function* (batch) {
      yield* store.record(
        batch.map(({ key, event, envelope }) => ({
          id: `${envelope.stream}:${envelope.seq}`,
          itemId: key.id,
          kind: event._tag,
          at: String(envelope.at),
        })),
      )
      for (const { key, event } of batch) {
        yield* feed.append({ key, event } as any, new StatusChanged({ itemId: key.id, status: event._tag }))
      }
    })
  }),
  { batch: { size: 50, wait: "100 millis" } },
)
