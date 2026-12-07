import * as Schema from "effect/Schema"
export const WaveId = Schema.String.pipe(Schema.brand("WaveId"))
export type WaveId = typeof WaveId.Type
