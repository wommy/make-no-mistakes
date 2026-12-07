/**
 * Pure longest-path levels (no Effect Graph required for the projection).
 * Level = 0 if no needs, else 1 + max(level of needs).
 * Used by the Markdown projection so the existing viewer sees correct levels.
 */

export function computeLevelsPure(
  goals: ReadonlyMap<string, { needs: readonly string[] }>,
): Map<string, number> {
  const levels = new Map<string, number>()
  const visiting = new Set<string>()
  const visited = new Set<string>()

  function visit(id: string): number {
    if (levels.has(id)) return levels.get(id)!
    if (visiting.has(id)) return 0 // cycle; caller should have rejected
    visiting.add(id)
    const g = goals.get(id)
    const needs = g?.needs ?? []
    const maxNeed = needs.reduce((m, n) => Math.max(m, visit(n)), -1)
    const level = maxNeed + 1
    levels.set(id, level)
    visiting.delete(id)
    visited.add(id)
    return level
  }

  for (const id of goals.keys()) visit(id)
  return levels
}
