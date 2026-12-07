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
import { AdvanceWaveLive } from "./AdvanceWave.policy.ts"
import { FoldStatusLive } from "./FoldStatus.policy.ts"
import { ExpireClaimLive } from "./ExpireClaim.policy.ts"
import { VerifyItemLive } from "./VerifyItem.saga.ts"
import { PlanMarkdownLive, MemoryPlanStore, PlanStore } from "./PlanMarkdown.projection.ts"
import { PlanTablesLive, MemoryPlanTables, PlanTablesStore, renderPlan } from "./PlanTables.projection.ts"
import { BenchmarkLive } from "./Benchmark.external.ts"
import { PlanRowsLive } from "./PlanRows.query.ts"

const handlers = Layer.mergeAll(
  AdvanceItemLive,
  AdvanceWaveLive,
  FoldStatusLive,
  ExpireClaimLive,
  VerifyItemLive,
  PlanMarkdownLive,
  PlanTablesLive,
  PlanRowsLive,
  BenchmarkLive,
).pipe(
  Layer.provide(Layer.succeed(PlanStore, MemoryPlanStore)),
  Layer.provide(Layer.succeed(PlanTablesStore, MemoryPlanTables)),
)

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

const port = Number(process.env.PORT ?? 3457)
Bun.serve({
  port,
  fetch: async (request) => {
    const url = new URL(request.url)
    if (url.pathname === "/tables") {
      const snap = await Effect.runPromise(MemoryPlanTables.snapshot())
      return Response.json(snap)
    }
    if (url.pathname === "/plan.md") {
      const snap = await Effect.runPromise(MemoryPlanTables.snapshot())
      return new Response(renderPlan(snap), { headers: { "content-type": "text/markdown" } })
    }
    const effectRequest = HttpServerRequest.fromWeb(request)
    const response = await Effect.runPromise(
      handler.pipe(
        Effect.provideService(HttpServerRequest.HttpServerRequest, effectRequest),
        Effect.provide(NodeFileSystem.layer),
        Effect.provide(NodePath.layer),
      ),
    )
    const web = HttpServerResponse.toWeb(response)
    if (request.method === "POST" && !web.ok) {
      const fail = await web.clone().json().catch(() => null) as { _tag?: string; message?: string } | null
      return Response.json({ rejected: fail?._tag ?? "Unknown", detail: fail }, { status: web.status })
    }
    if (request.method === "POST" && web.ok) {
      const body = await web.clone().json().catch(() => null) as { commits?: { stream: string; version: number }[] } | null
      const itemId = url.pathname.replace("/", "")
      for (const c of body?.commits ?? []) {
        await Effect.runPromise(MemoryPlanTables.apply([{
          id: `${c.stream}:${c.version}`,
          itemId: c.stream.split("/")[1] ?? itemId,
          kind: url.pathname.slice(1),
          at: String(c.version),
        }]))
      }
    }
    return web
  },
})
console.log(`PlanHttp listening on ${port}`)
