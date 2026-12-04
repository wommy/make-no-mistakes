/**
 * Item.story.ts
 * Given/when/then specifications that the impossible states stay impossible.
 * Run with: bun domain/src/Item.story.ts
 */

import { decideItem, evolveItem, type ItemStatus, type ItemCommand } from "./Item.protocol.ts"

type Result = { name: string; passed: boolean; detail: string }

const results: Result[] = []

function check(name: string, cond: boolean, detail: string) {
  results.push({ name, passed: cond, detail })
}

// Story: Planned cannot jump to Done
{
  const status: ItemStatus = { _tag: "Planned" }
  const cmd: ItemCommand = { _tag: "Seal", item: "R0-01", notes: "illegal" }
  const r = decideItem(status, cmd)
  check(
    "Planned → Seal is rejected",
    r._tag === "IllegalTransition",
    `got ${r._tag}`,
  )
}

// Story: flaky AuditPass is rejected
{
  const status: ItemStatus = { _tag: "Verifying", auditor: "agent" }
  const cmd: ItemCommand = {
    _tag: "AuditPass",
    item: "R0-01",
    testsPassed: 17,
    testsTotal: 18,
    coverage: 94,
    scalingFactor: 11,
    deterministic: false,
  }
  const r = decideItem(status, cmd)
  check(
    "Flaky AuditPass is rejected",
    r._tag === "FlakyOrIncompleteVerification",
    `got ${r._tag}`,
  )
}

// Story: perfect deterministic AuditPass is accepted and evolves to Verified
{
  const status: ItemStatus = { _tag: "Verifying", auditor: "agent" }
  const cmd: ItemCommand = {
    _tag: "AuditPass",
    item: "R0-01",
    testsPassed: 18,
    testsTotal: 18,
    coverage: 98,
    scalingFactor: 7.4,
    deterministic: true,
  }
  const r = decideItem(status, cmd)
  check("Perfect AuditPass accepted", r._tag === "AuditPassed", `got ${r._tag}`)
  if (r._tag === "AuditPassed") {
    const next = evolveItem(status, r)
    check(
      "Evolve to Verified with payload",
      next._tag === "Verified" && next.testsPassed === 18 && next.deterministic === true,
      `status ${next._tag}`,
    )
  }
}

// Story: Seal only from Verified that is itself perfect
{
  const badVerified: ItemStatus = {
    _tag: "Verified",
    testsPassed: 10,
    testsTotal: 18,
    coverage: 80,
    scalingFactor: 12,
    deterministic: false,
  }
  const r1 = decideItem(badVerified, { _tag: "Seal", item: "R0-01", notes: "nope" })
  check("Seal from imperfect Verified rejected", r1._tag === "FlakyOrIncompleteVerification", `got ${r1._tag}`)

  const goodVerified: ItemStatus = {
    _tag: "Verified",
    testsPassed: 18,
    testsTotal: 18,
    coverage: 98,
    scalingFactor: 7.4,
    deterministic: true,
  }
  const r2 = decideItem(goodVerified, { _tag: "Seal", item: "R0-01", notes: "ok" })
  check("Seal from perfect Verified accepted", r2._tag === "Sealed", `got ${r2._tag}`)
}

// Story: Claim only from Ready
{
  const r = decideItem({ _tag: "Planned" }, { _tag: "Claim", item: "x", worker: "a" })
  check("Claim from Planned rejected", r._tag === "IllegalTransition", `got ${r._tag}`)
}


import { decideWithInvariants } from "./decide.ts"

// Story: Done depending on non-Done is refused by decide
{
  const goals = new Map([
    ["R0-01", { id: "R0-01", needs: [], files: ["a.ts"], status: { _tag: "Planned" as const } }],
    ["R1-01", { id: "R1-01", needs: ["R0-01"], files: ["b.ts"], status: { _tag: "Verified" as const, testsPassed: 18, testsTotal: 18, coverage: 98, scalingFactor: 7, deterministic: true } }],
  ])
  const r = decideWithInvariants(goals, "R1-01", { _tag: "Seal", item: "R1-01", notes: "too soon" })
  check(
    "Seal that would make Done depend on non-Done is rejected",
    r._tag === "InvariantViolated",
    `got ${r._tag}`,
  )
}

console.log("--- Item stories ---")
for (const r of results) {
  console.log(r.passed ? "PASS" : "FAIL", r.name, r.detail)
}
const failed = results.filter((r) => !r.passed)
if (failed.length) {
  console.error(`${failed.length} story failures`)
  process.exit(1)
}
console.log(`All ${results.length} stories passed. Impossible states remain impossible.`)
