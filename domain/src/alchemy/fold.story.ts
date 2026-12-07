import { Story } from "@alchemy.run/domain/Story"
import { Layer } from "effect"
import { Plan } from "./Plan.model.ts"
import { FoldStatus } from "./FoldStatus.command.ts"
import { StatusFolded } from "./FoldStatus.command.ts"
import { PlanFrontier, PlanFrontierId } from "./PlanFrontier.aggregate.ts"
import { FoldStatusLive } from "./FoldStatus.policy.ts"
import { BecameReady } from "./BecomeReady.command.ts"
import { Item } from "./Item.aggregate.ts"
import { ItemId } from "./Item.id.ts"

const story = Story.make(Plan, { layer: FoldStatusLive })
const frontier = PlanFrontier.ref(PlanFrontierId.make("plan"))

try {
  await story(
    Story.when(new FoldStatus({ frontierId: PlanFrontierId.make("plan"), itemId: ItemId.make("F0-01"), status: "Ready" })),
    Story.then(frontier, new StatusFolded({ itemId: ItemId.make("F0-01"), status: "Ready" })),
  )
  console.log("PASS fold command records a row")
} catch (e) {
  console.log("FAIL", String(e).slice(0, 400))
  process.exit(1)
}
