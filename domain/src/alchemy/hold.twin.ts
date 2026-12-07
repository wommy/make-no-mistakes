/**
 * hold.twin.ts
 * A claim while this item is already held by someone else does not move.
 * A release clears the hold, and the next claim is taken.
 */

import { createActor } from "xstate"
import { itemMachine } from "./Item.machine.ts"

const actor = createActor(itemMachine).start()
actor.send({ type: "BecomeReady" })
actor.send({ type: "Claim", worker: "domain" })
const held = actor.getSnapshot().value
actor.send({ type: "Release" })
const freed = actor.getSnapshot().value
actor.send({ type: "Claim", worker: "other" })
const next = actor.getSnapshot().value
const ok = held === "Active" && freed === "Ready" && next === "Active"
console.log(ok ? "PASS" : "FAIL", "release clears the hold", { held, freed, next })
if (!ok) process.exit(1)
