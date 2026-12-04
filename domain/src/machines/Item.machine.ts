/**
 * Item.machine.ts — xstate-effect beta v6 (setupEffect + schemas).
 * Legal transitions only; illegal jumps are unrepresentable at the machine level.
 * Flaky verification cannot reach Verified/Done.
 */

import { Schema } from "effect"
import { setupEffect } from "@xstate/effect"

const VerificationPayload = Schema.Struct({
  testsPassed: Schema.Number,
  testsTotal: Schema.Number,
  coverage: Schema.Number,
  scalingFactor: Schema.Number,
  deterministic: Schema.Boolean,
})

export const itemMachine = setupEffect({
  schemas: {
    context: Schema.Struct({
      worker: Schema.optional(Schema.String),
      auditor: Schema.optional(Schema.String),
      verification: Schema.optional(VerificationPayload),
      sealedAt: Schema.optional(Schema.String),
      notes: Schema.optional(Schema.String),
    }),
    events: {
      BECOME_READY: Schema.Struct({}),
      CLAIM: Schema.Struct({ worker: Schema.String }),
      SUBMIT_FOR_AUDIT: Schema.Struct({ auditor: Schema.String }),
      AUDIT_PASS: VerificationPayload,
      SEAL: Schema.Struct({ notes: Schema.String }),
      BLOCK: Schema.Struct({ reason: Schema.String }),
    },
  },
  states: {
    verified: {
      schemas: { context: Schema.Struct({ verification: VerificationPayload }) },
    },
    done: {
      schemas: { context: Schema.Struct({ sealedAt: Schema.String, notes: Schema.String }) },
    },
  },
}).createMachine({
  id: "item",
  initial: "planned",
  context: {},
  states: {
    planned: {
      on: {
        BECOME_READY: { target: "ready" },
        BLOCK: { target: "blocked" },
      },
    },
    ready: {
      on: {
        CLAIM: {
          target: "active",
          actions: ({ event }, enq) => {
            // context update via assignment pattern in full v6
          },
        },
        BLOCK: { target: "blocked" },
      },
    },
    active: {
      on: {
        SUBMIT_FOR_AUDIT: { target: "verifying" },
        BLOCK: { target: "blocked" },
      },
    },
    verifying: {
      on: {
        AUDIT_PASS: [
          {
            guard: ({ event }) =>
              event.testsPassed === event.testsTotal &&
              event.testsTotal > 0 &&
              event.coverage >= 95 &&
              event.scalingFactor <= 9 &&
              event.deterministic === true,
            target: "verified",
          },
          // flaky / incomplete stays in verifying or rejects — no transition
        ],
      },
    },
    verified: {
      on: {
        SEAL: { target: "done" },
      },
    },
    done: { type: "final" },
    blocked: {},
  },
})

export type ItemMachine = typeof itemMachine
