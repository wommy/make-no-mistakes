/**
 * Wave.machine.ts
 * Hierarchical wave lifecycle (Effect Machine style, pure for now).
 * Planned → Collecting → Verifying → Prepared → Merged
 * Guards read from the Plan view (all items Verified, deps sealed).
 */

export const WaveState = {
  Planned: {},
  Collecting: { items: [] as string[] },
  Verifying: { items: [] as string[] },
  Prepared: { items: [] as string[] },
  Merged: { items: [] as string[], sealedAt: "" },
}

export type WaveState =
  | { _tag: "Planned" }
  | { _tag: "Collecting"; items: string[] }
  | { _tag: "Verifying"; items: string[] }
  | { _tag: "Prepared"; items: string[] }
  | { _tag: "Merged"; items: string[]; sealedAt: string }

export type WaveEvent =
  | { _tag: "StartCollecting"; items: string[] }
  | { _tag: "AllVerified" }
  | { _tag: "Prepare" }
  | { _tag: "Merge"; sealedAt: string }
  | { _tag: "Fail"; reason: string }

export const transitionWave = (state: WaveState, event: WaveEvent): WaveState => {
  switch (state._tag) {
    case "Planned":
      if (event._tag === "StartCollecting") return { _tag: "Collecting", items: event.items }
      return state
    case "Collecting":
      if (event._tag === "AllVerified") return { _tag: "Verifying", items: state.items }
      return state
    case "Verifying":
      if (event._tag === "Prepare") return { _tag: "Prepared", items: state.items }
      if (event._tag === "Fail") return { _tag: "Collecting", items: state.items }
      return state
    case "Prepared":
      if (event._tag === "Merge") return { _tag: "Merged", items: state.items, sealedAt: event.sealedAt }
      return state
    default:
      return state
  }
}
