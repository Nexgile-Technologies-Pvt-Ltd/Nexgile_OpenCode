/** OLD-2: what the pieces that wait will cost, as a range. Pure. */

/** US dollars for 1,000 characters of code and one look, before anything is measured: a small model, and a large one that thinks (bench/old-systems). */
export const ASSUMED = { low: 0.001, high: 0.01 } as const
/** Jobs that have to end before their cost says something. */
export const MEASURED_FROM = 3
/** The next pieces are never quite like the last ones. */
const WIDTH = 0.3
/** So many of the pieces need a third look, as a part of what the first two read. */
const THIRDS = 0.15

/** Up to the next cent; what a sum of fractions is off by makes none. */
const cents = (usd: number) => Math.ceil(usd * 100 - 1e-6) / 100

/** `left`: the characters that agents still read, each look counted. Null when nothing waits. */
export function estimateOf(left: { looks: number; chars: number; thirds: number }, ended: ReadonlyArray<{ chars: number; costUsd: number }>): { lowUsd: number; highUsd: number; measured: boolean } | null {
  if (left.looks === 0) return null
  const chars = left.chars * (left.looks > left.thirds ? 1 + THIRDS : 1)
  const read = ended.reduce((n, j) => n + j.chars, 0)
  if (ended.length < MEASURED_FROM || read === 0) return { lowUsd: cents((chars / 1_000) * ASSUMED.low), highUsd: cents((chars / 1_000) * ASSUMED.high), measured: false }
  const middle = (chars * ended.reduce((n, j) => n + j.costUsd, 0)) / read
  return { lowUsd: cents(middle * (1 - WIDTH)), highUsd: cents(middle * (1 + WIDTH)), measured: true }
}
