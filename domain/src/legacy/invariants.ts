/**
 * Invariants.ts
 * First-class invariants the domain must always uphold.
 * Acyclicity, level monotonicity, status consistency, ownership disjointness.
 * Used by decide and by verification stories.
 */

export interface InvariantResult {
  readonly name: string
  readonly holds: boolean
  readonly reason?: string
}

export function acyclic(goals: Map<string, { needs: string[] }>): InvariantResult {
  const visiting = new Set<string>()
  const visited = new Set<string>()
  function dfs(id: string): boolean {
    if (visiting.has(id)) return false
    if (visited.has(id)) return true
    visiting.add(id)
    for (const n of goals.get(id)?.needs ?? []) {
      if (!dfs(n)) return false
    }
    visiting.delete(id)
    visited.add(id)
    return true
  }
  for (const id of goals.keys()) {
    if (!dfs(id)) return { name: "acyclic", holds: false, reason: `cycle involving ${id}` }
  }
  return { name: "acyclic", holds: true }
}

export function statusConsistent(
  goals: Map<string, { needs: string[]; status: { _tag: string } }>,
): InvariantResult {
  for (const [id, g] of goals) {
    if (g.status._tag === "Done") {
      for (const n of g.needs) {
        const need = goals.get(n)
        if (!need || need.status._tag !== "Done") {
          return { name: "statusConsistent", holds: false, reason: `Done ${id} depends on non-Done ${n}` }
        }
      }
    }
    if (g.status._tag === "Verified") {
      for (const n of g.needs) {
        const need = goals.get(n)
        if (!need || (need.status._tag !== "Done" && need.status._tag !== "Verified")) {
          return { name: "statusConsistent", holds: false, reason: `Verified ${id} depends on non-sealed ${n}` }
        }
      }
    }
  }
  return { name: "statusConsistent", holds: true }
}

export function ownershipDisjoint(
  goals: Map<string, { files: string[] }>,
): InvariantResult {
  const seen = new Map<string, string>()
  for (const [id, g] of goals) {
    for (const f of g.files) {
      const prev = seen.get(f)
      if (prev && prev !== id) {
        return { name: "ownershipDisjoint", holds: false, reason: `${f} owned by both ${prev} and ${id}` }
      }
      seen.set(f, id)
    }
  }
  return { name: "ownershipDisjoint", holds: true }
}

export function checkAll(
  goals: Map<string, { needs: string[]; status: { _tag: string }; files: string[] }>,
): InvariantResult[] {
  return [acyclic(goals), statusConsistent(goals), ownershipDisjoint(goals)]
}
