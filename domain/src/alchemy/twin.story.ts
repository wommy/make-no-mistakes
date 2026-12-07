/**
 * twin.story.ts
 * The machine and the domain list the same edges. A missing edge fails.
 */

import { domainEdges, machineEdges } from "./Item.machine.ts"

const same = (a: readonly (readonly string[])[], b: readonly (readonly string[])[]) =>
  a.length === b.length && a.every((e) => b.some((x) => x[0] === e[0] && x[1] === e[1] && x[2] === e[2]))

const ok = same(domainEdges, machineEdges())
console.log(ok ? "PASS" : "FAIL", "machine edges match the domain", machineEdges())
if (!ok) process.exit(1)
