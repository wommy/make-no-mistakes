/**
 * rollback.story.ts
 * A failed verification returns the item to Active. It does not stay Verifying.
 */

import { Story } from "@alchemy.run/domain/Story"
import { ItemId } from "./Item.id.ts"
import { Item } from "./Item.aggregate.ts"
import { Plan } from "./Plan.model.ts"
import { BecameReady } from "./BecomeReady.command.ts"
import { Claimed } from "./Claim.command.ts"
import { SubmittedForAudit } from "./SubmitForAudit.command.ts"
import { FailVerification, VerificationFailed } from "./FailVerification.command.ts"
import { ItemStatus } from "./ItemStatus.view.ts"

const story = Story.make(Plan)
const item = Item.ref(ItemId.make("B0-01"))

await story(
  Story.given(item, new BecameReady(), new Claimed({ worker: "domain" }), new SubmittedForAudit({ auditor: "domain" })),
  Story.when(new FailVerification({ itemId: item.id, reason: "flaky" })),
  Story.then(item, new VerificationFailed({ reason: "flaky" })),
  Story.view(ItemStatus, item, { status: "Active" }),
)
console.log("PASS failed verification returns to Active")
