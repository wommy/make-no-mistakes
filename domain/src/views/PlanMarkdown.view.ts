/**
 * PlanMarkdown.view.ts
 *
 * View over the JSON projection: renders plan_dag.json → plan_dag.md
 * so the existing d3-dag viewer keeps working.
 * Pure; no commands.
 */

import type { PlanJson } from "../projections/PlanJson.projection.ts"

const statusPrefix = (s: { tag: string; worker?: string; auditor?: string; reason?: string }) => {
  switch (s.tag) {
    case "Done": return "Done: "
    case "Verified": return "Verified: "
    case "Active": return `Active [${s.worker ?? "worker"}]: `
    case "Verifying": return `Verifying [${s.auditor ?? "auditor"}]: `
    case "Blocked": return `Blocked [${s.reason ?? "reason"}]: `
    default: return ""
  }
}

export const renderMarkdownFromJson = (json: PlanJson): string => {
  const lines: string[] = []
  lines.push(`# ${json.title}\n`)
  lines.push(`Current wave: ${json.currentWave}\n`)

  lines.push("## Rings\n")
  lines.push("| Ring | Title |")
  lines.push("|------|--------|")
  for (const r of json.rings) lines.push(`| ${r.id} | ${r.title} |`)
  lines.push("")

  lines.push("## Items by level\n")
  lines.push("| Level | Id | Title | Size | Hard | Needs | Files |")
  lines.push("|-------|----|-------|------|------|-------|-------|")
  for (const g of json.goals) {
    const needs = g.needs.length ? g.needs.join(", ") : "none"
    const files = g.files.map((f) => `\`${f}\``).join(", ")
    lines.push(`| ${g.level} | ${g.id} | ${statusPrefix(g.status)}${g.title} | ${g.size} | ${g.hard ? "yes" : "no"} | ${needs} | ${files} |`)
  }
  lines.push("")

  if (json.modules.length) {
    lines.push("## Module sub-DAGs\n")
    lines.push("| Parent | Id | Title | Needs | Files |")
    lines.push("|--------|----|-------|-------|-------|")
    for (const m of json.modules) {
      const needs = m.needs.length ? m.needs.join(", ") : "none"
      const files = m.files.map((f) => `\`${f}\``).join(", ")
      lines.push(`| ${m.parent} | ${m.id} | ${statusPrefix(m.status)}${m.title} | ${needs} | ${files} |`)
    }
    lines.push("")
  }

  lines.push("## Status\n")
  lines.push(`Ready: ${json.ready.join(", ") || "none"}`)
  lines.push("")

  if (json.seals.length) {
    lines.push("## Completion log\n")
    for (const s of json.seals) {
      lines.push(`### ${s.item}`)
      lines.push(`${s.notes} (${s.testsPassed}/${s.testsTotal} tests, ${s.coverage}% coverage, ${s.scalingFactor}x scaling)`)
      lines.push("")
    }
  }

  lines.push("---")
  lines.push("Generated from docs/plan_dag.json. The JSON is the structured store; this Markdown is a view.")
  return lines.join("\n")
}
