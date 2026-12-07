/**
 * drive.ts — the Item machine is the actor the Effect program drives.
 * createEffectActor starts it. send moves it. taggedState is the snapshot.
 */

import { Effect, Schema } from "effect"
import { createEffectActor, send, taggedState, waitFor } from "@xstate/effect"
import { itemMachine } from "./Item.machine.ts"

const perfect = {
  testsPassed: 18,
  testsTotal: 18,
  coverage: 98.2,
  scalingFactor: 7.4,
  deterministic: true,
}

export const driveItem = Effect.gen(function* () {
  const actor = yield* createEffectActor(itemMachine)
  const tags: string[] = []

  const step = (event: { type: string; [k: string]: unknown }, expect: string) =>
    Effect.gen(function* () {
      yield* send(actor, event as any)
      const snap = yield* waitFor(actor, (s) => s.matches(expect), { timeout: "2 seconds" })
      tags.push(taggedState(snap)._tag)
    })

  yield* step({ type: "BECOME_READY" }, "ready")
  yield* step({ type: "CLAIM", worker: "domain" }, "active")
  yield* step({ type: "SUBMIT_FOR_AUDIT", auditor: "domain" }, "verifying")
  yield* step({ type: "AUDIT_PASS", ...perfect }, "verified")
  yield* step({ type: "SEAL", notes: "actor sealed" }, "done")

  return tags
})

export const driveItemRun = () => Effect.runPromise(Effect.scoped(driveItem))
