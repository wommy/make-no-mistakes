import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { ItemId } from "./Item.id.ts"
import { IllegalTransition } from "./IllegalTransition.rejection.ts"
import { FlakyVerification } from "./FlakyVerification.rejection.ts"

export class AuditPassed extends Domain.Event("AuditPassed", {
  testsPassed: Schema.Number,
  testsTotal: Schema.Number,
  coverage: Schema.Number,
  scalingFactor: Schema.Number,
  deterministic: Schema.Boolean,
}) {}

export class AuditPass extends Domain.Command("AuditPass", {
  input: {
    itemId: ItemId,
    testsPassed: Schema.Number,
    testsTotal: Schema.Number,
    coverage: Schema.Number,
    scalingFactor: Schema.Number,
    deterministic: Schema.Boolean,
  },
  events: [AuditPassed],
  rejects: [IllegalTransition, FlakyVerification],
}) {}
