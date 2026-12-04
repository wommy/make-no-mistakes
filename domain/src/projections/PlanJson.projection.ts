/**
 * PlanJson.projection.ts
 *
 * Primary projection: writes structured docs/plan_dag.json.
 * The Markdown viewer becomes a pure view over this JSON.
 * Bidirectional: project(state) → JSON; load(json) → state seed.
 *
 * Never sends commands. Always replayable.
 */

import { HashMap } from "effect"
import type { PlanState, GoalId, Status } from "../domain.ts"
import { computeLevelsPure } from "../levels.ts"
import { projectCurrentDAG } from "../views/CurrentDAG.view.ts"

export interface PlanJsonRing {
  id: string
  title: string
}

export interface PlanJsonStatus {
  tag: "Planned" | "Ready" | "Active" | "Verifying" | "Verified" | "Done" | "Blocked" | "Deferred"
  worker?: string
  auditor?: string
  reason?: string
  sealedAt?: string
}

export interface PlanJsonGoal {
  id: string
  ring: string
  level: number
  title: string
  size: "S" | "M" | "L"
  hard: boolean
  needs: string[]
  files: string[]
  status: PlanJsonStatus
}

export interface PlanJsonModule {
  parent: string
  id: string
  title: string
  needs: string[]
  files: string[]
  status: PlanJsonStatus
}

export interface PlanJsonSeal {
  item: string
  testsPassed: number
  testsTotal: number
  coverage: number
  scalingFactor: number
  notes: string
}

export interface PlanJson {
  version: 1
  title: string
  currentWave: string
  rings: PlanJsonRing[]
  goals: PlanJsonGoal[]
  modules: PlanJsonModule[]
  ready: string[]
  seals: PlanJsonSeal[]
}

const toStatus = (s: Status): PlanJsonStatus => {
  switch (s._tag) {
    case "Active": return { tag: "Active", worker: s.worker as string }
    case "Verifying": return { tag: "Verifying", auditor: s.auditor as string }
    case "Blocked": return { tag: "Blocked", reason: s.reason }
    case "Done": return { tag: "Done", sealedAt: s.sealedAt.toISOString() }
    default: return { tag: s._tag }
  }
}

export const projectPlanJson = (state: PlanState, title = "make-no-mistakes Domain Kernel"): PlanJson => {
  const dag = projectCurrentDAG(state)
  const goalMap = new Map(
    [...HashMap.toEntries(dag.goals)].map(([id, g]) => [id as string, { needs: g.needs as readonly string[] }]),
  )
  const levels = computeLevelsPure(goalMap)

  const goals: PlanJsonGoal[] = [...HashMap.values(dag.goals)]
    .map((g) => ({
      id: g.id as string,
      ring: g.ring as string,
      level: levels.get(g.id as string) ?? 0,
      title: g.title,
      size: g.size,
      hard: g.hard,
      needs: [...g.needs] as string[],
      files: [...g.files] as string[],
      status: toStatus(g.status),
    }))
    .sort((a, b) => a.level - b.level || a.id.localeCompare(b.id))

  const modules: PlanJsonModule[] = [...HashMap.values(dag.modules)].map((m) => ({
    parent: m.parent as string,
    id: m.id as string,
    title: m.title,
    needs: [...m.needs] as string[],
    files: [...m.files] as string[],
    status: toStatus(m.status),
  }))

  const seals: PlanJsonSeal[] = state.events
    .filter((e) => e._tag === "ItemSealed")
    .map((e) => ({
      item: e.item as string,
      testsPassed: e.testsPassed,
      testsTotal: e.testsTotal,
      coverage: e.coverage,
      scalingFactor: e.scalingFactor,
      notes: e.notes,
    }))

  const ready = dag.ready as string[]
  const active = goals.filter((g) => g.status.tag === "Active").map((g) => g.id)
  const currentWave = active.length ? active.join(", ") : ready.join(", ") || "none"

  return {
    version: 1,
    title,
    currentWave,
    rings: [...HashMap.toEntries(state.rings)].map(([id, t]) => ({ id: id as string, title: t })),
    goals,
    modules,
    ready,
    seals,
  }
}

/** Load a PlanJson back into a minimal state seed (for round-trip checks). */
export const loadPlanJson = (json: PlanJson) => ({
  rings: json.rings,
  goals: json.goals.map((g) => ({
    id: g.id,
    ring: g.ring,
    title: g.title,
    size: g.size,
    hard: g.hard,
    needs: g.needs,
    files: g.files,
    status: g.status,
  })),
  modules: json.modules,
  ready: json.ready,
  seals: json.seals,
})
