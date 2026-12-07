import { Effect } from "effect"
import { program } from "./aggregate.ts"

const plan = await Effect.runPromise(program)
console.log("Wrote docs/plan_dag.json and docs/plan_dag.md")
console.log("--- rejected ---")
for (const r of plan.rejected) console.log(r.cmd, r.error)
console.log("--- applied ---", plan.applied.length)
console.log("--- acyclic ---", plan.acyclic)
console.log("--- actor ---", plan.actorTags.join(" -> "))
console.log("--- goals ---")
for (const g of plan.goals) console.log(g.level, g.id, g.status.tag)
console.log("--- modules ---")
for (const m of plan.modules) console.log(m.id, m.status.tag)
