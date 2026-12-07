/**
 * ItemStatus.view.ts
 * One row per item. Folds the protocol events into the status a client reads.
 * Clients never read the aggregate.
 */

import * as Domain from "@alchemy.run/domain"
import * as Schema from "effect/Schema"
import { Item } from "./Item.aggregate.ts"
import { BecameReady } from "./BecomeReady.command.ts"
import { Claimed } from "./Claim.command.ts"
import { SubmittedForAudit } from "./SubmitForAudit.command.ts"
import { AuditPassed } from "./AuditPass.command.ts"
import { Sealed } from "./Seal.command.ts"

export class ItemStatus extends Domain.View("ItemStatus", {
  from: [Item],
  key: Item,
  state: Schema.Struct({
    status: Schema.String,
    worker: Schema.optional(Schema.String),
    auditor: Schema.optional(Schema.String),
    coverage: Schema.optional(Schema.Number),
    notes: Schema.optional(Schema.String),
  }),
  initial: { status: "Planned" },
  evolve: {
    BecameReady: (v) => ({ ...v, status: "Ready" }),
    Claimed: (v, e: typeof Claimed.Type) => ({ ...v, status: "Active", worker: e.worker }),
    SubmittedForAudit: (v, e: typeof SubmittedForAudit.Type) => ({ ...v, status: "Verifying", auditor: e.auditor }),
    AuditPassed: (v, e: typeof AuditPassed.Type) => ({ ...v, status: "Verified", coverage: e.coverage }),
    Sealed: (v, e: typeof Sealed.Type) => ({ ...v, status: "Done", notes: e.notes }),
  },
  version: 1,
}) {}
