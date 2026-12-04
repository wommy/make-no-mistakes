# Agents

Context pointers for the domain kernel. Reach a file when its leading word appears.

| Leading word | Reach | When |
|--------------|-------|------|
| protocol | `src/Item.protocol.ts` | decide, evolve, rejection, perfect, Seal, AuditPass |
| decide | `src/decide.ts` | invariant, acyclic, statusConsistent, ownership |
| story | `src/Item.story.ts` | prove, given/when/then, impossible |
| machine | `src/machines/Item.machine.ts` | xstate-effect, setupEffect, tagged state |
| self-host | `src/self-host.ts` | dogfood, emit commands, project JSON |
| projection | `src/projections/PlanJson.projection.ts` | plan_dag.json, structured store |

Single source of truth for status transitions is the protocol. The machine encodes the same edges. Stories are the completion criterion.
