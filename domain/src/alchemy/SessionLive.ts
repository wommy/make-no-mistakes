/**
 * SessionLive.ts
 * Server half. Reads x-actor and x-role headers and provides CurrentActor.
 * Missing or bad headers fail with Unauthorized.
 */

import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import { Session, Unauthorized } from "./Session.middleware.ts"
import { CurrentActor } from "./CurrentActor.context.ts"

const actorOf = (headers: Record<string, string | undefined>) => {
  const id = headers["x-actor"]
  const role = headers["x-role"]
  if (!id || (role !== "agent" && role !== "system")) return Option.none()
  return Option.some({ id, role })
}

export const SessionLive = Layer.succeed(Session, (effect, { headers }) =>
  Option.match(actorOf(headers as Record<string, string | undefined>), {
    onNone: () => Effect.fail(new Unauthorized()),
    onSome: (actor) => Effect.provideService(effect, CurrentActor, actor),
  }),
)
