/**
 * PlanMarkdown.projection.ts
 *
 * Projection: writes the Markdown store the existing d3-dag viewer owns.
 * Never sends commands. Always replayable.
 *
 * Alchemy Domain: a projection consumes events into a store you own
 * (here, docs/plan_dag.md). Views answer questions; projections write outside.
 */

import { HashMap } from "effect"
import type { DomainEvent, PlanState } from "../domain.ts"
import { projectCurrentDAG } from "../views/CurrentDAG.view.ts"
import { computeLevelsPure } from "../levels.ts"

export const PlanMarkdown = {
  name: "PlanMarkdown",
  from: ["Plan"],
  key: "Plan",
  on: [
    "RingDefined",
    "GoalAdded",
    "ModuleAdded",
    "GoalDependencyDeclared",
    "ModuleDependencyDeclared",
    "StatusTransitioned",
    "ItemSealed",
  ],
  description: "Renders the current plan as plan_dag.md for the existing viewer.",
}

const statusPrefix = (s: { _tag: string; worker?: string; auditor?: string; reason?: string }) => {
  switch (s._tag) {
    case "Done": return "Done: "
    case "Verified": return "Verified: "
    case "Active": return `Active [${s.worker ?? "worker"}]: `
    case "Verifying": return `Verifying [${s.auditor ?? "auditor"}]: `
    case "Blocked": return `Blocked [${s.reason ?? "reason"}]: `
    case "Ready": return ""
    default: return ""
  }
}

export const renderPlanMarkdown = (state: PlanState): string => {
  const dag = projectCurrentDAG(state)
  const goalMap = new Map(
    [...HashMap.toEntries(dag.goals)].map(([id, g]) => [id as string, { needs: g.needs as readonly string[] }]),
  )
  const levels = computeLevelsPure(goalMap)
  const lines: string[] = []

  lines.push("## Rings\n")
  lines.push("| Ring | Title |")
  lines.push("|------|--------|")
  for (const [id, title] of HashMap.toEntries(state.rings)) {
    lines.push(`| ${id} | ${title} |`)
  }
  lines.push("")

  lines.push("## Items by level\n")
  lines.push("| Level | Id | Title | Size | Hard | Needs | Files |")
  lines.push("|-------|----|-------|------|------|-------|-------|")
  const sorted = [...HashMap.values(dag.goals)].sort((a, b) => {
    const la = levels.get(a.id as string) ?? 0
    const lb = levels.get(b.id as string) ?? 0
    return la - lb || (a.id as string).localeCompare(b.id as string)
  })
  for (const g of sorted) {
    const level = levels.get(g.id as string) ?? 0
    const needs = g.needs.length ? g.needs.join(", ") : "none"
    const files = g.files.map((f) => `\`${f}\``).join(", ")
    const title = `${statusPrefix(g.status)}${g.title}`
    lines.push(`| ${level} | ${g.id} | ${title} | ${g.size} | ${g.hard ? "yes" : "no"} | ${needs} | ${files} |`)
  }
  lines.push("")

  lines.push("## Module sub-DAGs\n")
  lines.push("| Parent | Id | Title | Needs | Files |")
  lines.push("|--------|----|-------|-------|-------|")
  for (const m of HashMap.values(dag.modules)) {
    const needs = m.needs.length ? m.needs.join(", ") : "none"
    const files = m.files.map((f) => `\`${f}\``).join(", ")
    const title = `${statusPrefix(m.status)}${m.title}`
    lines.push(`| ${m.parent} | ${m.id} | ${title} | ${needs} | ${files} |`)
  }
  lines.push("")

  lines.push("## Status\n")
  lines.push(`Ready: ${dag.ready.join(", ") || "none"}`)
  lines.push("")

  lines.push("## Completion log\n")
  for (const e of state.events) {
    if (e._tag === "ItemSealed") {
      lines.push(`### ${e.item} — sealed`)
      lines.push(`${e.notes} (${e.testsPassed}/${e.testsTotal} tests, ${e.coverage}% coverage, ${e.scalingFactor}x scaling)`)
      lines.push("")
    }
  }

  return lines.join("\n")
}

/** Replayable: given any event log, produce the Markdown the viewer expects. */
export const projectMarkdown = (events: readonly DomainEvent[], fold: (events: readonly DomainEvent[]) => PlanState): string =>
  renderPlanMarkdown(fold(events))
