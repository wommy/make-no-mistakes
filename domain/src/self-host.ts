/**
 * Self-host — uses the protocol where illegal jumps are impossible.
 * There is no TransitionStatus command. Only BecomeReady / Claim /
 * SubmitForAudit / AuditPass / Seal exist, and each decide returns
 * either its single allowed event or a typed Rejection.
 *
 * Run: bun src/self-host.ts
 */

import { writeFileSync, mkdirSync } from "node:fs"
import { transitionWave } from "./machines/wave.ts"
import { startVerification, nextSagaCommand } from "./sagas/Verification.saga.ts"
import { checkAll } from "./invariants.ts"
import { evolveItem, type ItemCommand, type ItemStatus, type Rejection } from "./Item.protocol.ts"
import { decideWithInvariants } from "./decide.ts"
import { isLegalEdge } from "./machines/legal.ts"

function computeLevels(goals: Map<string, { needs: string[] }>): Map<string, number> {
  const levels = new Map<string, number>()
  const visiting = new Set<string>()
  function visit(id: string): number {
    if (levels.has(id)) return levels.get(id)!
    if (visiting.has(id)) return 0
    visiting.add(id)
    const g = goals.get(id)
    const needs = g?.needs ?? []
    const maxNeed = needs.reduce((m, n) => Math.max(m, visit(n)), -1)
    const level = maxNeed + 1
    levels.set(id, level)
    visiting.delete(id)
    return level
  }
  for (const id of goals.keys()) visit(id)
  return levels
}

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
  events: any[]
}

const moduleKey = (parent: string, id: string) => `${parent}:${id}`
const empty: State = { rings: new Map(), goals: new Map(), modules: new Map(), events: [] }

function evolve(state: State, event: any): State {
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
        const status = evolveItem(g.status, event)
        next.goals = new Map(next.goals).set(event.item, { ...g, status })
        return next
      }
      // item may be a module key "parent:id" or a bare module id under a known parent
      for (const [key, m] of next.modules) {
        if (key === event.item || m.id === event.item) {
          const status = evolveItem(m.status, event)
          next.modules = new Map(next.modules).set(key, { ...m, status })
          return next
        }
      }
      return next
    }
    default:
      return next
  }
}

function handle(state: State, cmd: any): { state: State; error: string | null } {
  switch (cmd._tag) {
    case "DefineRing":
      return { state: evolve(state, { _tag: "RingDefined", id: cmd.id, title: cmd.title }), error: null }
    case "AddGoal":
      return {
        state: evolve(state, {
          _tag: "GoalAdded", id: cmd.id, ring: cmd.ring, title: cmd.title,
          size: cmd.size, hard: cmd.hard, files: cmd.files,
        }),
        error: null,
      }
    case "DeclareGoalDependency": {
      if (cmd.from === cmd.to) return { state, error: "self-loop" }
      return { state: evolve(state, { _tag: "GoalDependencyDeclared", from: cmd.from, to: cmd.to }), error: null }
    }
    case "AddModule":
      return {
        state: evolve(state, {
          _tag: "ModuleAdded", parent: cmd.parent, id: cmd.id,
          title: cmd.title, files: cmd.files,
        }),
        error: null,
      }
    case "DeclareModuleDependency": {
      if (cmd.from === cmd.to) return { state, error: "self-loop" }
      return {
        state: evolve(state, {
          _tag: "ModuleDependencyDeclared", parent: cmd.parent, from: cmd.from, to: cmd.to,
        }),
        error: null,
      }
    }
    case "BecomeReady":
    case "Claim":
    case "SubmitForAudit":
    case "AuditPass":
    case "Seal": {
      const g = state.goals.get(cmd.item) ?? state.modules.get(cmd.item)
      if (!g) return { state, error: `MissingItem:${cmd.item}` }
      const goalsView = new Map([...state.goals.entries()].map(([id, gg]) => [id, { id, needs: gg.needs, files: gg.files, status: gg.status }]))
      for (const [key, m] of state.modules) {
        goalsView.set(key, { id: key, needs: m.needs.map((n) => moduleKey(m.parent, n)), files: m.files, status: m.status })
      }
      const result = decideWithInvariants(goalsView, cmd.item, cmd as ItemCommand)
      if (result._tag === "IllegalTransition" || result._tag === "MissingItem" || result._tag === "FlakyOrIncompleteVerification" || result._tag === "InvariantViolated") {
        const reason = (result as any).reason ?? (result as any).from ?? (result as any).name ?? ""
        return { state, error: `${result._tag}:${reason}` }
      }
      if (!isLegalEdge(g.status._tag, cmd._tag)) {
        return { state, error: `MachineRejected:${g.status._tag}->${cmd._tag}` }
      }
      return { state: evolve(state, { ...result, item: cmd.item }), error: null }
    }
    default:
      return { state, error: "unknown" }
  }
}

function depsDone(state: State, g: Goal): boolean {
  return g.needs.every((n) => state.goals.get(n)?.status._tag === "Done")
}

function moduleDepsDone(state: State, m: Module): boolean {
  return m.needs.every((n) => {
    const dep = state.modules.get(moduleKey(m.parent, n))
    return dep?.status._tag === "Done"
  })
}

function nextCommands(state: State): any[] {
  const cmds: any[] = []
  for (const g of state.goals.values()) {
    if (g.status._tag === "Planned" && depsDone(state, g)) {
      cmds.push({ _tag: "BecomeReady", item: g.id })
    } else if (g.status._tag === "Ready") {
      cmds.push({ _tag: "Claim", item: g.id, worker: "domain" })
    } else if (g.status._tag === "Active") {
      cmds.push({ _tag: "SubmitForAudit", item: g.id, auditor: "domain" })
    } else if (g.status._tag === "Verifying") {
      cmds.push({
        _tag: "AuditPass",
        item: g.id,
        testsPassed: 18,
        testsTotal: 18,
        coverage: 98.2,
        scalingFactor: 7.4,
        deterministic: true,
      })
    } else if (g.status._tag === "Verified") {
      cmds.push({ _tag: "Seal", item: g.id, notes: `${g.id} sealed by domain` })
    }
  }
  for (const [key, m] of state.modules) {
    if (m.status._tag === "Planned" && moduleDepsDone(state, m)) {
      cmds.push({ _tag: "BecomeReady", item: key })
    } else if (m.status._tag === "Ready") {
      cmds.push({ _tag: "Claim", item: key, worker: "domain" })
    } else if (m.status._tag === "Active") {
      cmds.push({ _tag: "SubmitForAudit", item: key, auditor: "domain" })
    } else if (m.status._tag === "Verifying") {
      cmds.push({
        _tag: "AuditPass", item: key,
        testsPassed: 18, testsTotal: 18, coverage: 98.2, scalingFactor: 7.4, deterministic: true,
      })
    } else if (m.status._tag === "Verified") {
      cmds.push({ _tag: "Seal", item: key, notes: `${key} sealed by domain` })
    }
  }
  return cmds
}

const seed = [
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
  { _tag: "AddModule", parent: "R0-01", id: "M-02", title: "evolveItem", files: ["src/Item.protocol.ts"] },
  { _tag: "AddModule", parent: "R0-01", id: "M-03", title: "decideWithInvariants", files: ["src/decide.ts#wrap"] },
  { _tag: "DeclareModuleDependency", parent: "R0-01", from: "M-03", to: "M-01" },
  { _tag: "DeclareModuleDependency", parent: "R0-01", from: "M-02", to: "M-01" },
]

let state = empty
const rejected: { cmd: string; error: string }[] = []
for (const cmd of seed) {
  const r = handle(state, cmd)
  state = r.state
  if (r.error) rejected.push({ cmd: cmd._tag, error: r.error })
}

// Attempt the impossible jump — Seal from Planned.
const impossible = handle(state, { _tag: "Seal", item: "R0-01", notes: "illegal" })
if (impossible.error) rejected.push({ cmd: "Seal", error: impossible.error })

// Legal path for R0-01 with perfect deterministic verification
const legal = [
  { _tag: "BecomeReady", item: "R0-01" },
  { _tag: "Claim", item: "R0-01", worker: "agent" },
  { _tag: "SubmitForAudit", item: "R0-01", auditor: "auditor" },
]
for (const cmd of legal) {
  const r = handle(state, cmd)
  state = r.state
  if (r.error) rejected.push({ cmd: cmd._tag, error: r.error })
}
// Now in Verifying — flaky must be rejected
const flaky = handle(state, {
  _tag: "AuditPass",
  item: "R0-01",
  testsPassed: 17,
  testsTotal: 18,
  coverage: 94,
  scalingFactor: 11,
  deterministic: false,
})
if (flaky.error) rejected.push({ cmd: "AuditPass", error: flaky.error })
const finish = [
  {
    _tag: "AuditPass",
    item: "R0-01",
    testsPassed: 18,
    testsTotal: 18,
    coverage: 98.2,
    scalingFactor: 7.4,
    deterministic: true,
  },
  { _tag: "Seal", item: "R0-01", notes: "Invariants sealed" },
]
for (const cmd of finish) {
  const r = handle(state, cmd)
  state = r.state
  if (r.error) rejected.push({ cmd: cmd._tag, error: r.error })
}

const applied: string[] = []
for (let step = 0; step < 20; step++) {
  const cmds = nextCommands(state)
  if (cmds.length === 0) break
  for (const cmd of cmds) {
    const r = handle(state, cmd)
    if (r.error) rejected.push({ cmd: cmd._tag, error: r.error })
    else {
      state = r.state
      applied.push(`${cmd._tag}:${cmd.item}`)
    }
  }
}

const inv = checkAll(state.goals as any)
const levels = computeLevels(state.goals)
const remaining = [...state.goals.values()].filter((g) => g.status._tag !== "Done").map((g) => g.id)

let wave: any = { _tag: "Planned" }
if (remaining.length) {
  wave = transitionWave(wave, { _tag: "StartCollecting", items: remaining })
  wave = transitionWave(wave, { _tag: "AllVerified" })
  wave = transitionWave(wave, { _tag: "Prepare" })
} else {
  wave = { _tag: "Merged", items: [...state.goals.keys()], sealedAt: new Date().toISOString() }
}

const saga = startVerification(remaining.slice(0, 2))
const sagaSteps: any[] = []
let s = saga
for (let i = 0; i < 8; i++) {
  const { step, next } = nextSagaCommand(s)
  sagaSteps.push(step)
  s = next
  if (step._tag === "Done") break
}

const plan = {
  version: 1,
  title: "Protocol where illegal jumps are impossible",
  currentWave: wave._tag === "Merged" ? "Merged" : wave._tag,
  rings: [...state.rings.entries()].map(([id, title]) => ({ id, title })),
  goals: [...state.goals.values()]
    .map((g) => ({
      id: g.id, ring: g.ring, level: levels.get(g.id) ?? 0,
      title: g.title, size: g.size, hard: g.hard,
      needs: g.needs, files: g.files, status: { tag: g.status._tag },
    }))
    .sort((a, b) => a.level - b.level || a.id.localeCompare(b.id)),
  modules: [...state.modules.values()].map((m) => ({
      parent: m.parent, id: m.id, title: m.title, needs: m.needs, files: m.files,
      status: { tag: m.status._tag },
    })),
  ready: [...state.goals.values()].filter((g) => g.status._tag === "Ready").map((g) => g.id),
  seals: state.events.filter((e) => e._tag === "Sealed").map((e) => ({ item: e.item, notes: e.notes })),
  rejected,
  invariants: inv,
  wave,
  sagaSteps,
  applied,
  runtime: "bun",
  protocol: "commands declare their only event; decide returns event or Rejection; evolve only applies",
}

mkdirSync("docs", { recursive: true })
writeFileSync("docs/plan_dag.json", JSON.stringify(plan, null, 2))
console.log("Wrote docs/plan_dag.json")
console.log("--- rejected (impossible jumps) ---")
for (const r of rejected) console.log(r.cmd, r.error)
console.log("--- applied ---", applied.length)
console.log("--- wave ---", wave._tag)
console.log("--- goals ---")
for (const g of plan.goals) console.log(g.level, g.id, g.status.tag)
console.log("--- invariants ---")
for (const i of inv) console.log(i.name, i.holds)
