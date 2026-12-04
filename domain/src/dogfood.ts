/**
 * Dogfood runner — plans the rewrite of make-no-mistakes using the domain.
 * Run with: node --experimental-strip-types src/dogfood.ts
 * (or after effect is installed)
 */

import { Effect, HashMap } from "effect"
import * as D from "./domain.ts"
import { transition } from "./machines/item.ts"

const plan = Effect.gen(function* () {
  let s = D.emptyState

  const rings = [
    ["R0", "Domain Kernel"],
    ["R1", "Event-Sourced Aggregate + Views"],
    ["R2", "Status Machines"],
    ["R3", "Command Protocol"],
    ["R4", "Reactive Viewer"],
    ["R5", "Self-hosting"],
  ] as const

  for (const [id, title] of rings) {
    s = D.evolve(s, { _tag: "RingDefined", id: id as D.RingId, title })
  }

  const goals = [
    { id: "R0-01", ring: "R0", title: "Schemas + Status union", size: "S" as const, hard: false },
    { id: "R0-02", ring: "R0", title: "Graph acyclicity + levels", size: "M" as const, hard: true },
    { id: "R1-01", ring: "R1", title: "Full evolve + replay + modules", size: "M" as const, hard: false },
    { id: "R1-02", ring: "R1", title: "Status consistency + ready view", size: "M" as const, hard: false },
    { id: "R2-01", ring: "R2", title: "Item machine transitions", size: "L" as const, hard: true },
    { id: "R3-01", ring: "R3", title: "Command → decide → event", size: "L" as const, hard: true },
    { id: "R4-01", ring: "R4", title: "Stream DAG to d3-dag", size: "M" as const, hard: false },
    { id: "R5-01", ring: "R5", title: "Domain finishes remaining work", size: "L" as const, hard: true },
  ]

  for (const g of goals) {
    s = D.evolve(s, {
      _tag: "GoalAdded",
      id: g.id as D.GoalId,
      ring: g.ring as D.RingId,
      title: g.title,
      size: g.size,
      hard: g.hard,
      files: [`src/${g.id}.ts`] as D.Path[],
    })
  }

  const deps = [
    ["R0-02", "R0-01"],
    ["R1-01", "R0-02"],
    ["R1-02", "R1-01"],
    ["R2-01", "R1-02"],
    ["R3-01", "R2-01"],
    ["R4-01", "R1-02"],
    ["R5-01", "R3-01"],
    ["R5-01", "R4-01"],
  ] as const

  for (const [from, to] of deps) {
    const ev = yield* D.decideGoalDependency(s, from as D.GoalId, to as D.GoalId)
    s = D.evolve(s, ev)
  }

  // Modules under R0-01
  s = D.evolve(s, {
    _tag: "ModuleAdded",
    parent: "R0-01" as D.GoalId,
    id: "schemas" as D.ModuleId,
    title: "Status + Event tagged unions",
    files: ["src/domain.ts"] as D.Path[],
  })
  s = D.evolve(s, {
    _tag: "ModuleAdded",
    parent: "R0-01" as D.GoalId,
    id: "status" as D.ModuleId,
    title: "Status machine types",
    files: ["src/machines/item.ts"] as D.Path[],
  })
  s = D.evolve(s, {
    _tag: "ModuleDependencyDeclared",
    parent: "R0-01" as D.GoalId,
    from: "status" as D.ModuleId,
    to: "schemas" as D.ModuleId,
  })

  const acyclic = yield* D.checkAcyclic(s)
  const consistent = yield* D.checkStatusConsistency(s)
  const ready = D.readyGoals(s)

  // Drive one item through the machine
  let item = { _tag: "Planned" as const }
  item = transition(item, { _tag: "BecomeReady" })
  item = transition(item, { _tag: "Claim", worker: "agent-1" })

  return {
    rings: HashMap.size(s.rings),
    goals: HashMap.size(s.goals),
    modules: HashMap.size(s.modules),
    events: s.events.length,
    acyclic,
    statusConsistent: consistent,
    ready: ready.map((g) => g.id),
    sampleItemState: item,
  }
})

Effect.runPromise(plan).then((r) => {
  console.log(JSON.stringify(r, null, 2))
}).catch((e) => {
  console.error(e)
  process.exit(1)
})
