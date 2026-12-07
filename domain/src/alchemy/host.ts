/**
 * host.ts
 * Listens and answers. POST /BecomeReady with a command body.
 * OpenAPI at /openapi.json.
 *
 * Run: bun src/alchemy/host.ts
 */

import * as Layer from "effect/Layer"
import * as Effect from "effect/Effect"
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder"
import * as HttpRouter from "effect/http/HttpRouter"
import * as HttpPlatform from "effect/http/HttpPlatform"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import * as Etag from "effect/http/Etag"
import * as Domain from "@alchemy.run/domain"
import { NodeFileSystem, NodePath } from "@effect/platform-node"
import { Plan } from "./Plan.model.ts"
import { PlanHttp } from "./publish.ts"
import { AdvanceItemLive } from "./AdvanceItem.policy.ts"
import { VerifyItemLive } from "./VerifyItem.saga.ts"
import { PlanMarkdownLive, MemoryPlanStore, PlanStore } from "./PlanMarkdown.projection.ts"
import { BenchmarkLive } from "./Benchmark.external.ts"
import { PlanRowsLive } from "./PlanRows.query.ts"

const handlers = Layer.mergeAll(
  AdvanceItemLive,
  VerifyItemLive,
  PlanMarkdownLive,
  PlanRowsLive,
  BenchmarkLive,
).pipe(Layer.provide(Layer.succeed(PlanStore, MemoryPlanStore)))

const model = Layer.provide((Plan as any).layer(handlers), Domain.InMemory as any)

const app = HttpApiBuilder.layer(PlanHttp.api, { openapiPath: "/openapi.json" }).pipe(
  Layer.provide(PlanHttp.layer),
  Layer.provide(model),
  Layer.provide(BenchmarkLive),
  Layer.provide([HttpPlatform.layer, Etag.layer, NodeFileSystem.layer, NodePath.layer]),
)

const handler = await Effect.runPromise(
  Effect.scoped(HttpRouter.toHttpEffect(app)).pipe(
    Effect.provide(NodeFileSystem.layer),
    Effect.provide(NodePath.layer),
  ),
)

const port = Number(process.env.PORT ?? 3456)
Bun.serve({
  port,
  fetch: async (request) => {
    const effectRequest = HttpServerRequest.fromWeb(request)
    const response = await Effect.runPromise(
      handler.pipe(
        Effect.provideService(HttpServerRequest.HttpServerRequest, effectRequest),
        Effect.provide(NodeFileSystem.layer),
        Effect.provide(NodePath.layer),
      ),
    )
    return HttpServerResponse.toWeb(response)
  },
})
console.log(`PlanHttp listening on ${port}`)
