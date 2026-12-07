import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
export class IllegalTransition extends Domain.Rejection("IllegalTransition", {
  from: Schema.String,
  command: Schema.String,
}) {}
