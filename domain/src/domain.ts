/**
 * Expanded domain kernel — module sub-DAGs + status consistency + commands.
 * Effect-TS native, Alchemy-Domain style. Dogfood of make-no-mistakes.
 */

import { Effect, Schema, Option, HashMap, Array as A } from "effect"
import * as Graph from "effect/Graph"

export const RingId = Schema.String.pipe(Schema.brand("RingId"))
export type RingId = Schema.Schema.Type<typeof RingId>
export const GoalId = Schema.String.pipe(Schema.brand("GoalId"))
export type GoalId = Schema.Schema.Type<typeof GoalId>
export const ModuleId = Schema.String.pipe(Schema.brand("ModuleId"))
export type ModuleId = Schema.Schema.Type<typeof ModuleId>
export const Path = Schema.String.pipe(Schema.brand("Path"))
export type Path = Schema.Schema.Type<typeof Path>
export const ActorId = Schema.String.pipe(Schema.brand("ActorId"))
export type ActorId = Schema.Schema.Type<typeof ActorId>
export const Size = Schema.Literal("S", "M", "L")
export type Size = Schema.Schema.Type<typeof Size>

export const Status = Schema.TaggedUnion({
  Planned: {},
  Ready: {},
  Active: { worker: ActorId },
  Verifying: { auditor: ActorId },
  Verified: {},
  Done: { sealedAt: Schema.Date },
  Blocked: { reason: Schema.String },
  Deferred: {},
})
export type Status = Schema.Schema.Type<typeof Status>

export const RingDefined = Schema.TaggedStruct("RingDefined", { id: RingId, title: Schema.String })
export const GoalAdded = Schema.TaggedStruct("GoalAdded", {
  id: GoalId, ring: RingId, title: Schema.String, size: Size, hard: Schema.Boolean, files: Schema.Array(Path),
})
export const ModuleAdded = Schema.TaggedStruct("ModuleAdded", {
  parent: GoalId, id: ModuleId, title: Schema.String, files: Schema.Array(Path),
})
export const GoalDependencyDeclared = Schema.TaggedStruct("GoalDependencyDeclared", {
  from: GoalId, to: GoalId,
})
export const ModuleDependencyDeclared = Schema.TaggedStruct("ModuleDependencyDeclared", {
  parent: GoalId, from: ModuleId, to: ModuleId,
})
export const StatusTransitioned = Schema.TaggedStruct("StatusTransitioned", {
  item: Schema.Union(GoalId, ModuleId), to: Status, actor: ActorId, reason: Schema.optional(Schema.String),
})
export const ItemSealed = Schema.TaggedStruct("ItemSealed", {
  item: GoalId, testsPassed: Schema.Number, testsTotal: Schema.Number,
  coverage: Schema.Number, scalingFactor: Schema.Number, notes: Schema.String,
})

export const DomainEvent = Schema.Union(
  RingDefined, GoalAdded, ModuleAdded,
  GoalDependencyDeclared, ModuleDependencyDeclared,
  StatusTransitioned, ItemSealed,
)
export type DomainEvent = Schema.Schema.Type<typeof DomainEvent>

export interface Goal {
  readonly id: GoalId
  readonly ring: RingId
  readonly title: string
  readonly size: Size
  readonly hard: boolean
  readonly files: readonly Path[]
  readonly needs: readonly GoalId[]
  readonly status: Status
}
export interface Module {
  readonly parent: GoalId
  readonly id: ModuleId
  readonly title: string
  readonly files: readonly Path[]
  readonly needs: readonly ModuleId[]
  readonly status: Status
}
export interface PlanState {
  readonly rings: HashMap.HashMap<RingId, string>
  readonly goals: HashMap.HashMap<GoalId, Goal>
  readonly modules: HashMap.HashMap<string, Module> // key = `${parent}:${id}`
  readonly events: readonly DomainEvent[]
}

export const emptyState: PlanState = {
  rings: HashMap.empty(),
  goals: HashMap.empty(),
  modules: HashMap.empty(),
  events: [],
}

const moduleKey = (parent: GoalId, id: ModuleId) => `${parent}:${id}`

export const evolve = (state: PlanState, event: DomainEvent): PlanState => {
  const next: PlanState = { ...state, events: [...state.events, event] }
  switch (event._tag) {
    case "RingDefined":
      return { ...next, rings: HashMap.set(next.rings, event.id, event.title) }
    case "GoalAdded":
      return {
        ...next,
        goals: HashMap.set(next.goals, event.id, {
          id: event.id, ring: event.ring, title: event.title, size: event.size,
          hard: event.hard, files: event.files, needs: [], status: { _tag: "Planned" },
        }),
      }
    case "ModuleAdded":
      return {
        ...next,
        modules: HashMap.set(next.modules, moduleKey(event.parent, event.id), {
          parent: event.parent, id: event.id, title: event.title,
          files: event.files, needs: [], status: { _tag: "Planned" },
        }),
      }
    case "GoalDependencyDeclared": {
      const g = HashMap.get(next.goals, event.from)
      if (Option.isNone(g)) return next
      return {
        ...next,
        goals: HashMap.set(next.goals, event.from, {
          ...g.value, needs: [...g.value.needs, event.to],
        }),
      }
    }
    case "ModuleDependencyDeclared": {
      const key = moduleKey(event.parent, event.from)
      const m = HashMap.get(next.modules, key)
      if (Option.isNone(m)) return next
      return {
        ...next,
        modules: HashMap.set(next.modules, key, {
          ...m.value, needs: [...m.value.needs, event.to],
        }),
      }
    }
    case "StatusTransitioned": {
      if (HashMap.has(next.goals, event.item as GoalId)) {
        const g = HashMap.get(next.goals, event.item as GoalId)
        if (Option.isSome(g)) {
          return { ...next, goals: HashMap.set(next.goals, event.item as GoalId, { ...g.value, status: event.to }) }
        }
      }
      // module status (simplified lookup)
      for (const [k, m] of HashMap.toEntries(next.modules)) {
        if (m.id === event.item) {
          return { ...next, modules: HashMap.set(next.modules, k, { ...m, status: event.to }) }
        }
      }
      return next
    }
    case "ItemSealed": {
      const g = HashMap.get(next.goals, event.item)
      if (Option.isSome(g)) {
        return {
          ...next,
          goals: HashMap.set(next.goals, event.item, {
            ...g.value, status: { _tag: "Done", sealedAt: new Date() },
          }),
        }
      }
      return next
    }
    default: return next
  }
}

export const buildGoalGraph = (state: PlanState) =>
  Graph.directed<GoalId, string>((mutable) => {
    for (const id of HashMap.keys(state.goals)) Graph.addNode(mutable, id)
    for (const [id, g] of HashMap.toEntries(state.goals)) {
      for (const need of g.needs) Graph.addEdge(mutable, need, id, "needs")
    }
  })

export const checkAcyclic = (state: PlanState) =>
  Effect.sync(() => Graph.isAcyclic(buildGoalGraph(state)))

export class CycleError extends Schema.TaggedError<CycleError>()("CycleError", { message: Schema.String }) {}
export class StatusConsistencyError extends Schema.TaggedError<StatusConsistencyError>()(
  "StatusConsistencyError", { item: Schema.String, reason: Schema.String },
) {}

export const decideGoalDependency = (state: PlanState, from: GoalId, to: GoalId) =>
  Effect.gen(function* () {
    if (from === to) return yield* new CycleError({ message: "self-loop" })
    const hypo: PlanState = {
      ...state,
      goals: HashMap.modify(state.goals, from, (g) => ({ ...g, needs: [...g.needs, to] })),
    }
    if (!Graph.isAcyclic(buildGoalGraph(hypo))) {
      return yield* new CycleError({ message: `${from} → ${to} creates cycle` })
    }
    return { _tag: "GoalDependencyDeclared" as const, from, to }
  })

/** Status consistency: Done only depends on Done; Verified only on Done|Verified */
export const checkStatusConsistency = (state: PlanState) =>
  Effect.gen(function* () {
    for (const g of HashMap.values(state.goals)) {
      if (g.status._tag === "Done") {
        for (const need of g.needs) {
          const n = HashMap.get(state.goals, need)
          if (Option.isNone(n) || n.value.status._tag !== "Done") {
            return yield* new StatusConsistencyError({
              item: g.id, reason: `Done item depends on non-Done ${need}`,
            })
          }
        }
      }
      if (g.status._tag === "Verified") {
        for (const need of g.needs) {
          const n = HashMap.get(state.goals, need)
          if (Option.isNone(n) || (n.value.status._tag !== "Done" && n.value.status._tag !== "Verified")) {
            return yield* new StatusConsistencyError({
              item: g.id, reason: `Verified item depends on non-sealed ${need}`,
            })
          }
        }
      }
    }
    return true
  })

export const readyGoals = (state: PlanState): readonly Goal[] =>
  A.filter(HashMap.values(state.goals), (g) => {
    if (g.status._tag !== "Planned" && g.status._tag !== "Ready") return false
    return g.needs.every((need) => {
      const n = HashMap.get(state.goals, need)
      return Option.isSome(n) && n.value.status._tag === "Done"
    })
  })

export const replay = (events: readonly DomainEvent[]): PlanState =>
  events.reduce(evolve, emptyState)

// ---------------------------------------------------------------------------
// Commands (what agents send instead of editing Markdown)
// ---------------------------------------------------------------------------

export const AddGoal = Schema.TaggedStruct("AddGoal", {
  id: GoalId, ring: RingId, title: Schema.String, size: Size, hard: Schema.Boolean, files: Schema.Array(Path),
})
export const DeclareGoalDependency = Schema.TaggedStruct("DeclareGoalDependency", {
  from: GoalId, to: GoalId,
})
export const TransitionStatus = Schema.TaggedStruct("TransitionStatus", {
  item: Schema.Union(GoalId, ModuleId), to: Status, actor: ActorId, reason: Schema.optional(Schema.String),
})
export const SealItem = Schema.TaggedStruct("SealItem", {
  item: GoalId, testsPassed: Schema.Number, testsTotal: Schema.Number,
  coverage: Schema.Number, scalingFactor: Schema.Number, notes: Schema.String,
})

export const Command = Schema.Union(AddGoal, DeclareGoalDependency, TransitionStatus, SealItem)
export type Command = Schema.Schema.Type<typeof Command>
