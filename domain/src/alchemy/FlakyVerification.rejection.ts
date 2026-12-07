import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
export class FlakyVerification extends Domain.Rejection("FlakyVerification", {
  reason: Schema.String,
}) {}
