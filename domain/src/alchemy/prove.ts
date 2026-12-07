/**
 * prove.ts
 * Runs Alchemy Prove against Item, and a local walk of the legal path.
 * Unbounded needs arrays are proved only for short lists; that bound is reported.
 */

import * as Prove from "@alchemy.run/domain/Prove"
import { NodeFileSystem, NodePath } from "@effect/platform-node"
import { Effect } from "effect"
import { Item } from "./Item.aggregate.ts"
import { BecomeReady } from "./BecomeReady.command.ts"
import { Claim } from "./Claim.command.ts"
import { SubmitForAudit } from "./SubmitForAudit.command.ts"
import { AuditPass } from "./AuditPass.command.ts"
import { Seal } from "./Seal.command.ts"
import { ItemId } from "./Item.id.ts"

const id = ItemId.make("R0-01")
const perfect = { testsPassed: 18, testsTotal: 18, coverage: 98.2, scalingFactor: 7.4, deterministic: true }
const flaky = { testsPassed: 17, testsTotal: 18, coverage: 94, scalingFactor: 11, deterministic: false }
const def = (Item as any).definition

let state: any = { _tag: "Planned", needs: [] }
for (const cmd of [
  new BecomeReady({ itemId: id }),
  new Claim({ itemId: id, worker: "domain" }),
  new SubmitForAudit({ itemId: id, auditor: "domain" }),
  new AuditPass({ itemId: id, ...perfect }),
  new Seal({ itemId: id, notes: "ok" }),
]) {
  const decided = def.decide[cmd._tag](state, cmd)
  if (decided._tag) throw new Error(`legal path rejected ${cmd._tag}`)
  for (const event of decided) state = def.evolve[event._tag](state, event)
  for (const [name, check] of Object.entries(def.invariants as Record<string, (s: any) => boolean>)) {
    if (!check(state)) throw new Error(`${name} broken after ${cmd._tag}`)
  }
}
console.log("local walk: NeverFlaky and NeedsAreStrings hold on the legal path")

const illegal = def.decide.Seal({ _tag: "Planned", needs: [] }, new Seal({ itemId: id, notes: "no" }))
const flakyPass = def.decide.AuditPass({ _tag: "Verifying", needs: [], auditor: "a" }, new AuditPass({ itemId: id, ...flaky }))
if (illegal._tag !== "IllegalTransition" || flakyPass._tag !== "FlakyVerification") {
  throw new Error("refused paths changed")
}
console.log("local walk: Planned seal and flaky audit stay refused")

const program = Prove.invariants(Item, {
  source: new URL("./Item.aggregate.ts", import.meta.url),
}).pipe(Effect.provide(NodeFileSystem.layer), Effect.provide(NodePath.layer))

try {
  const report = await Effect.runPromise(program)
  console.log("Alchemy Prove:", Prove.proved(report) ? "proved" : "not proved")
  console.log(Prove.render(report).slice(0, 600))
} catch (e) {
  const msg = String((e as any)?.message || e)
  console.log("Alchemy Prove bound:", msg.includes("short lists") ? "proved for short lists only (unbounded needs)" : "failed")
  if (!msg.includes("short lists")) {
    console.error(msg.slice(0, 400))
    process.exit(1)
  }
}
