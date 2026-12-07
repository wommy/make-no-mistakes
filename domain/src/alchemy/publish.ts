/**
 * publish.ts
 * Internal surfaces over PlanApi. Not a public API: payloads are the domain's.
 */

import * as DomainHttp from "@alchemy.run/domain/Http"
import * as DomainAi from "@alchemy.run/domain/Ai"
import * as DomainCli from "@alchemy.run/domain/Cli"
import { PlanApi } from "./Plan.api.ts"

const expose = ["BecomeReady", "Claim", "SubmitForAudit", "AuditPass", "Seal", "DeclareNeed", "PlanRows"] as const

export const PlanHttp = DomainHttp.toHttpApi(PlanApi, { expose })
export const PlanMcp = DomainAi.toMcp(PlanApi, { expose })
export const PlanCli = DomainCli.toCli(PlanApi, { expose, url: "http://localhost:3000" })

console.log("http", PlanHttp ? "ok" : "missing")
console.log("mcp", PlanMcp ? "ok" : "missing")
console.log("cli", PlanCli ? "ok" : "missing")
