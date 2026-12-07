/**
 * Session.middleware.ts
 * Declares the auth middleware. The server Layer verifies headers and provides CurrentActor.
 */

import * as Schema from "effect/Schema"
import * as RpcMiddleware from "effect/rpc/RpcMiddleware"
import { CurrentActor } from "./CurrentActor.context.ts"

export class Unauthorized extends Schema.TaggedError<Unauthorized>()("Unauthorized", {}) {}

export class Session extends RpcMiddleware.Service<Session, { provides: typeof CurrentActor }>()(
  "Plan/Session",
  { error: Unauthorized },
) {}
