/**
 * CurrentActor.context.ts
 * Who is asking. Middleware provides it; decide can read it.
 */

import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"

export const Actor = Schema.Struct({ id: Schema.String, role: Schema.Literals(["agent", "system"]) })
export class CurrentActor extends Domain.RequestContext<CurrentActor>()("Plan/CurrentActor", Actor) {}
