/**
 * PlanTables.projection.ts
 * The DOD store. Three tables, one write path.
 * events is append-only. items and edges are folds. wave is a fold of items.
 * Markdown is derived from these, never the other way.
 */

import * as Domain from "@alchemy.run/domain"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type { RuntimeContext } from "alchemy/RuntimeContext"
import { Item } from "./Item.aggregate.ts"
import { PlanGraph } from "./PlanGraph.aggregate.ts"
import { BecameReady } from "./BecomeReady.command.ts"
import { Claimed } from "./Claim.command.ts"
import { SubmittedForAudit } from "./SubmitForAudit.command.ts"
import { AuditPassed } from "./AuditPass.command.ts"
import { Sealed } from "./Seal.command.ts"
import { NeedDeclared } from "./DeclareNeed.command.ts"

export interface EventRow {
  seq: string
  itemId: string
  kind: string
  at: string
}
export interface ItemRow {
  id: string
  status: string
}
export interface EdgeRow {
  from: string
  to: string
}

export interface PlanTables {
  events: ReadonlyArray<EventRow>
  items: ReadonlyArray<ItemRow>
  edges: ReadonlyArray<EdgeRow>
  wave: string
}

const statusOf = (kind: string) =>
  kind === "BecameReady" ? "Ready"
  : kind === "Claimed" ? "Active"
  : kind === "SubmittedForAudit" ? "Verifying"
  : kind === "AuditPassed" ? "Verified"
  : kind === "Sealed" ? "Done"
  : "Planned"

const waveOf = (items: ReadonlyArray<ItemRow>) => {
  if (items.length === 0) return "Planned"
  if (items.every((i) => i.status === "Done")) return "Merged"
  if (items.some((i) => i.status === "Verifying" || i.status === "Verified")) return "Verifying"
  if (items.some((i) => i.status === "Active" || i.status === "Ready")) return "Collecting"
  return "Planned"
}

const events = new Map<string, EventRow>()
const items = new Map<string, ItemRow>()
const edges = new Map<string, EdgeRow>()

export class PlanTablesStore extends Context.Service<PlanTablesStore, {
  readonly apply: (batch: ReadonlyArray<{ id: string; itemId: string; kind: string; at: string; from?: string; to?: string }>) => Effect.Effect<void, never, RuntimeContext>
  readonly snapshot: () => Effect.Effect<PlanTables, never, RuntimeContext>
}>()("Plan/PlanTablesStore") {}

export const MemoryPlanTables = PlanTablesStore.of({
  apply: (batch) => Effect.sync(() => {
    for (const row of batch) {
      events.set(row.id, { seq: row.id, itemId: row.itemId, kind: row.kind, at: row.at })
      if (row.kind === "NeedDeclared" && row.from && row.to) {
        edges.set(`${row.from}->${row.to}`, { from: row.from, to: row.to })
      } else {
        items.set(row.itemId, { id: row.itemId, status: statusOf(row.kind) })
      }
    }
  }),
  snapshot: () => Effect.sync(() => {
    const itemRows = [...items.values()]
    return { events: [...events.values()], items: itemRows, edges: [...edges.values()], wave: waveOf(itemRows) }
  }),
})

export class PlanTablesProjection extends Domain.Projection("PlanTables", {
  from: [Item],
  key: Item,
  on: [BecameReady, Claimed, SubmittedForAudit, AuditPassed, Sealed],
}) {}

export const PlanTablesLive = PlanTablesProjection.toLayer(
  Effect.gen(function* () {
    const store = yield* PlanTablesStore
    return Effect.fn(function* (batch) {
      yield* store.apply(
        batch.map(({ key, event, envelope }) => ({
          id: `${envelope.stream}:${envelope.seq}`,
          itemId: key.id,
          kind: event._tag,
          at: String(envelope.at),
          from: event._tag === "NeedDeclared" ? (event as { from: string }).from : undefined,
          to: event._tag === "NeedDeclared" ? (event as { to: string }).to : undefined,
        })),
      )
    })
  }),
  { batch: { size: 1 } },
)
