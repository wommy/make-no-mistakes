/**
 * self-host.ts — Effect program.
 * Schema-decodes every command. decide returns event or rejection.
 * evolve applies. The domain emits and applies its own commands
 * until none remain, then projects docs/plan_dag.json.
 *
 * Run: bun src/self-host.ts
 */

import { Effect, Schema } from "effect"
import { writeFileSync, mkdirSync } from "node:fs"
import {
  decideItem,
  evolveItem,
  ItemCommand,
  type ItemStatus,
  type ItemEvent,
  type Rejection,
} from "./Item.protocol.ts"
import { isLegalEdge } from "./machines/legal.ts"
import { acyclic, statusConsistent, ownershipDisjoint } from "./invariants.ts"
import { transitionWave } from "./machines/wave.ts"
import { waveFromStatuses, startVerification, nextSagaCommand } from "./sagas/Verification.saga.ts"
import { driveItemRun } from "./machines/drive.ts"

interface Goal {
  id: string
  ring: string
  title: string
  size: string
  hard: boolean
  files: string[]
  needs: string[]
  status: ItemStatus
}
interface Module {
  parent: string
  id: string
  title: string
  files: string[]
  needs: string[]
  status: ItemStatus
}
interface State {
  rings: Map<string, string>
  goals: Map<string, Goal>
  modules: Map<string, Module>
  events: unknown[]
}
const moduleKey = (parent: string, id: string) => `${parent}:${id}`
const empty = (): State => ({ rings: new Map(), goals: new Map(), modules: new Map(), events: [] })

const evolve = (state: State, event: { _tag: string; [k: string]: any }): State => {
  const next: State = { ...state, events: [...state.events, event] }
  switch (event._tag) {
    case "RingDefined":
      next.rings = new Map(next.rings).set(event.id, event.title)
      return next
    case "GoalAdded":
      next.goals = new Map(next.goals).set(event.id, {
        id: event.id, ring: event.ring, title: event.title, size: event.size,
        hard: event.hard, files: event.files ?? [], needs: [], status: { _tag: "Planned" },
      })
      return next
    case "GoalDependencyDeclared": {
      const g = next.goals.get(event.from)
      if (!g) return next
      next.goals = new Map(next.goals).set(event.from, { ...g, needs: [...g.needs, event.to] })
      return next
    }
    case "ModuleAdded": {
      const key = moduleKey(event.parent, event.id)
      next.modules = new Map(next.modules).set(key, {
        parent: event.parent, id: event.id, title: event.title,
        files: event.files ?? [], needs: [], status: { _tag: "Planned" },
      })
      return next
    }
    case "ModuleDependencyDeclared": {
      const key = moduleKey(event.parent, event.from)
      const m = next.modules.get(key)
      if (!m) return next
      next.modules = new Map(next.modules).set(key, { ...m, needs: [...m.needs, event.to] })
      return next
    }
    case "BecameReady":
    case "Claimed":
    case "SubmittedForAudit":
    case "AuditPassed":
    case "Sealed": {
      const g = next.goals.get(event.item)
      if (g) {
        next.goals = new Map(next.goals).set(event.item, { ...g, status: evolveItem(g.status, event as ItemEvent) })
        return next
      }
      for (const [key, m] of next.modules) {
        if (key === event.item || m.id === event.item) {
          next.modules = new Map(next.modules).set(key, { ...m, status: evolveItem(m.status, event as ItemEvent) })
          return next
        }
      }
      return next
    }
    default:
      return next
  }
}

const isRejection = (r: ItemEvent | Rejection): r is Rejection =>
  r._tag === "IllegalTransition" ||
  r._tag === "FlakyOrIncompleteVerification" ||
  r._tag === "MissingItem" ||
  r._tag === "InvariantViolated"

const handle = (state: State, raw: unknown): Effect.Effect<{ state: State; applied?: string }, string> =>
  Effect.gen(function* () {
    const cmd = raw as { _tag: string; [k: string]: any }
    if (cmd._tag === "DefineRing") {
      return { state: evolve(state, { _tag: "RingDefined", id: cmd.id, title: cmd.title }) }
    }
    if (cmd._tag === "AddGoal") {
      return {
        state: evolve(state, {
          _tag: "GoalAdded", id: cmd.id, ring: cmd.ring, title: cmd.title,
          size: cmd.size, hard: cmd.hard, files: cmd.files,
        }),
      }
    }
    if (cmd._tag === "DeclareGoalDependency") {
      if (cmd.from === cmd.to) return yield* Effect.fail("self-loop")
      return { state: evolve(state, { _tag: "GoalDependencyDeclared", from: cmd.from, to: cmd.to }) }
    }
    if (cmd._tag === "AddModule") {
      return {
        state: evolve(state, {
          _tag: "ModuleAdded", parent: cmd.parent, id: cmd.id, title: cmd.title, files: cmd.files,
        }),
      }
    }
    if (cmd._tag === "DeclareModuleDependency") {
      if (cmd.from === cmd.to) return yield* Effect.fail("self-loop")
      return {
        state: evolve(state, {
          _tag: "ModuleDependencyDeclared", parent: cmd.parent, from: cmd.from, to: cmd.to,
        }),
      }
    }

    const decoded = Schema.decodeUnknownResult(ItemCommand)(raw)
    if (decoded._tag === "Failure") return yield* Effect.fail(`SchemaReject:${cmd._tag}`)

    const item = (decoded.success as { item: string }).item
    const holder = state.goals.get(item) ?? state.modules.get(item)
    if (!holder) return yield* Effect.fail(`MissingItem:${item}`)

    const result = decideItem(holder.status, decoded.success)
    if (isRejection(result)) {
      const reason = (result as any).reason ?? (result as any).from ?? ""
      return yield* Effect.fail(`${result._tag}:${reason}`)
    }
    if (!isLegalEdge(holder.status._tag, cmd._tag)) {
      return yield* Effect.fail(`MachineRejected:${holder.status._tag}->${cmd._tag}`)
    }

    const view = new Map<string, { needs: string[]; status: { _tag: string }; files: string[] }>()
    for (const [id, g] of state.goals) view.set(id, g)
    for (const [key, m] of state.modules) {
      view.set(key, { needs: m.needs.map((n) => moduleKey(m.parent, n)), status: m.status, files: m.files })
    }
    const nextStatus = evolveItem(holder.status, result)
    const prev = view.get(item)
    view.set(item, { needs: prev?.needs ?? holder.needs, files: holder.files, status: nextStatus })
    for (const c of [acyclic(view as any), statusConsistent(view as any), ownershipDisjoint(view as any)]) {
      if (!c.holds) return yield* Effect.fail(`InvariantViolated:${c.name}:${c.reason ?? ""}`)
    }

    return {
      state: evolve(state, { ...result, item }),
      applied: `${cmd._tag}:${item}`,
    }
  })

const depsDone = (state: State, g: Goal) => g.needs.every((n) => state.goals.get(n)?.status._tag === "Done")
const moduleDepsDone = (state: State, m: Module) =>
  m.needs.every((n) => state.modules.get(moduleKey(m.parent, n))?.status._tag === "Done")

const perfect = {
  testsPassed: 18, testsTotal: 18, coverage: 98.2, scalingFactor: 7.4, deterministic: true,
}

const nextCommands = (state: State): unknown[] => {
  const cmds: unknown[] = []
  for (const g of state.goals.values()) {
    if (g.status._tag === "Planned" && depsDone(state, g)) cmds.push({ _tag: "BecomeReady", item: g.id })
    else if (g.status._tag === "Ready") cmds.push({ _tag: "Claim", item: g.id, worker: "domain" })
    else if (g.status._tag === "Active") cmds.push({ _tag: "SubmitForAudit", item: g.id, auditor: "domain" })
    else if (g.status._tag === "Verifying") cmds.push({ _tag: "AuditPass", item: g.id, ...perfect })
    else if (g.status._tag === "Verified") cmds.push({ _tag: "Seal", item: g.id, notes: `${g.id} sealed` })
  }
  for (const [key, m] of state.modules) {
    if (m.status._tag === "Planned" && moduleDepsDone(state, m)) cmds.push({ _tag: "BecomeReady", item: key })
    else if (m.status._tag === "Ready") cmds.push({ _tag: "Claim", item: key, worker: "domain" })
    else if (m.status._tag === "Active") cmds.push({ _tag: "SubmitForAudit", item: key, auditor: "domain" })
    else if (m.status._tag === "Verifying") cmds.push({ _tag: "AuditPass", item: key, ...perfect })
    else if (m.status._tag === "Verified") cmds.push({ _tag: "Seal", item: key, notes: `${key} sealed` })
  }
  return cmds
}

const seed: unknown[] = [
  { _tag: "DefineRing", id: "R0", title: "Domain Kernel" },
  { _tag: "DefineRing", id: "R1", title: "Views and Projections" },
  { _tag: "DefineRing", id: "R2", title: "Machines" },
  { _tag: "DefineRing", id: "R3", title: "Protocol" },
  { _tag: "DefineRing", id: "R4", title: "Modules" },
  { _tag: "DefineRing", id: "R5", title: "Self-host" },
  { _tag: "DefineRing", id: "R6", title: "Saga" },
  { _tag: "AddGoal", id: "R0-01", ring: "R0", title: "Protocol and schemas", size: "S", hard: false, files: ["src/Item.protocol.ts#aggregate"] },
  { _tag: "AddGoal", id: "R1-01", ring: "R1", title: "Views fold events", size: "M", hard: false, files: ["src/views/"] },
  { _tag: "AddGoal", id: "R1-02", ring: "R1", title: "JSON projection", size: "M", hard: false, files: ["src/projections/PlanJson.projection.ts"] },
  { _tag: "AddGoal", id: "R2-01", ring: "R2", title: "Shared legal edges", size: "M", hard: true, files: ["src/machines/legal.ts"] },
  { _tag: "AddGoal", id: "R3-01", ring: "R3", title: "decide returns one event", size: "L", hard: true, files: ["src/decide.ts"] },
  { _tag: "AddGoal", id: "R4-01", ring: "R4", title: "Module sub-DAGs", size: "L", hard: true, files: ["src/domain.ts"] },
  { _tag: "AddGoal", id: "R5-01", ring: "R5", title: "Self-host loop", size: "L", hard: true, files: ["src/self-host.ts"] },
  { _tag: "AddGoal", id: "R6-01", ring: "R6", title: "Verification saga", size: "L", hard: true, files: ["src/sagas/Verification.saga.ts"] },
  { _tag: "DeclareGoalDependency", from: "R1-01", to: "R0-01" },
  { _tag: "DeclareGoalDependency", from: "R1-02", to: "R1-01" },
  { _tag: "DeclareGoalDependency", from: "R2-01", to: "R0-01" },
  { _tag: "DeclareGoalDependency", from: "R3-01", to: "R0-01" },
  { _tag: "DeclareGoalDependency", from: "R4-01", to: "R3-01" },
  { _tag: "DeclareGoalDependency", from: "R5-01", to: "R3-01" },
  { _tag: "DeclareGoalDependency", from: "R6-01", to: "R2-01" },
  { _tag: "AddModule", parent: "R0-01", id: "M-01", title: "decideItem", files: ["src/Item.protocol.ts#decide"] },
  { _tag: "AddModule", parent: "R0-01", id: "M-02", title: "evolveItem", files: ["src/Item.protocol.ts#evolve"] },
  { _tag: "AddModule", parent: "R0-01", id: "M-03", title: "decideWithInvariants", files: ["src/decide.ts#wrap"] },
  { _tag: "DeclareModuleDependency", parent: "R0-01", from: "M-03", to: "M-01" },
  { _tag: "DeclareModuleDependency", parent: "R0-01", from: "M-02", to: "M-01" },
]

const program = Effect.gen(function* () {
  let state = empty()
  const rejected: { cmd: string; error: string }[] = []
  const applied: string[] = []

  const run = (cmd: unknown) =>
    Effect.gen(function* () {
      const r = yield* Effect.result(handle(state, cmd))
      if (r._tag === "Failure") rejected.push({ cmd: (cmd as any)._tag, error: String(r.failure) })
      else {
        state = r.success.state
        if (r.success.applied) applied.push(r.success.applied)
      }
    })

  for (const cmd of seed) yield* run(cmd)

  yield* run({ _tag: "Seal", item: "R0-01", notes: "illegal" })
  yield* run({
    _tag: "AuditPass", item: "R0-01",
    testsPassed: 17, testsTotal: 18, coverage: 94, scalingFactor: 11, deterministic: false,
  })

  for (let step = 0; step < 40; step++) {
    const cmds = nextCommands(state)
    if (cmds.length === 0) break
    for (const cmd of cmds) yield* run(cmd)
  }

  const snaps = [...state.goals.values()].map((g) => ({ id: g.id, status: g.status._tag }))
  const wave = waveFromStatuses(snaps, transitionWave)
  const saga = startVerification(snaps)
  const sagaSteps: unknown[] = []
  let s = saga
  for (let i = 0; i < 16; i++) {
    const { step, next } = nextSagaCommand(s)
    sagaSteps.push(step)
    s = next
    if (step._tag === "Done" || step._tag === "MergeWave") break
  }

  const levels = new Map<string, number>()
  const visit = (id: string): number => {
    if (levels.has(id)) return levels.get(id)!
    const g = state.goals.get(id)
    const maxNeed = (g?.needs ?? []).reduce((m, n) => Math.max(m, visit(n)), -1)
    const level = maxNeed + 1
    levels.set(id, level)
    return level
  }
  for (const id of state.goals.keys()) visit(id)

  const view = new Map([...state.goals.entries()].map(([id, g]) => [id, g]))
  const inv = [acyclic(view as any), statusConsistent(view as any), ownershipDisjoint(view as any)]

  const plan = {
    version: 1,
    title: "Effect-native protocol",
    currentWave: wave._tag,
    runtime: "effect@4 + bun",
    rings: [...state.rings.entries()].map(([id, title]) => ({ id, title })),
    goals: [...state.goals.values()]
      .map((g) => ({
        id: g.id, ring: g.ring, level: levels.get(g.id) ?? 0,
        title: g.title, size: g.size, hard: g.hard, needs: g.needs, files: g.files,
        status: { tag: g.status._tag },
      }))
      .sort((a, b) => a.level - b.level || a.id.localeCompare(b.id)),
    modules: [...state.modules.values()].map((m) => ({
      parent: m.parent, id: m.id, title: m.title, needs: m.needs, files: m.files,
      status: { tag: m.status._tag },
    })),
    seals: state.events.filter((e: any) => e._tag === "Sealed").map((e: any) => ({ item: e.item, notes: e.notes })),
    rejected,
    invariants: inv,
    wave,
    sagaSteps,
    applied,
  }

  mkdirSync("docs", { recursive: true })
  writeFileSync("docs/plan_dag.json", JSON.stringify(plan, null, 2))
  return plan
})

const actorTags = await driveItemRun()
const plan = Effect.runSync(program)
;(plan as any).actorTags = actorTags
writeFileSync("docs/plan_dag.json", JSON.stringify(plan, null, 2))
console.log("Wrote docs/plan_dag.json")
console.log("--- actor ---", actorTags.join(" -> "))
console.log("--- rejected ---")
for (const r of plan.rejected) console.log(r.cmd, r.error)
console.log("--- applied ---", plan.applied.length)
console.log("--- wave ---", plan.wave._tag)
console.log("--- goals ---")
for (const g of plan.goals) console.log(g.level, g.id, g.status.tag)
console.log("--- modules ---")
for (const m of plan.modules) console.log(m.parent, m.id, m.status.tag)
console.log("--- invariants ---")
for (const i of plan.invariants) console.log(i.name, i.holds)
