/**
 * OLD-2: what the pieces that wait will cost, as a range. Pure.
 *
 * Reckoned in tokens of input: the code, what each job reads before it, and the answer for each piece, which costs four times as much. A piece
 * of 400 lines gets the same short answer as one of four, so the characters alone would say far too much for code in long pieces. What a
 * token costs, the jobs that ended say. Before that it is what the agent's other work cost lately, or the price entered for the model
 * (`agent-jobs/token-price.ts`), and only without both it is assumed.
 */
import { KNOWN, WRITTEN } from '../agent-jobs/token-price.ts'
import { BATCH_CHARS, BATCH_PIECES } from './batches.ts'

/** US dollars for a million tokens of input, while nothing says what the model costs: a small model, and a large one. */
export const ASSUMED = { low: 0.15, high: 3 } as const
/** Jobs that have to end before their cost says something. */
export const MEASURED_FROM = 3
/** The next pieces are never quite like the last ones. */
const WIDTH = 0.3
/** So many of the pieces need a third look, as a part of what the first two read. */
const THIRDS = 0.25
const CHARS_OF_TOKEN = 4
/** Written for one piece, with what the agent thinks of it, as a real model did (bench/old-systems/README.md). */
const ANSWER = 400
/** Read before the first piece: what the agent is told of itself, of the task and of the answer; most of it comes from the model's cache. */
const BEFORE_PIECES = 2_000

/** What one job, or several, needs for so many looks at so many characters. */
const tokensOf = (looks: number, chars: number, jobs = 1) => jobs * BEFORE_PIECES + chars / CHARS_OF_TOKEN + looks * ANSWER * WRITTEN

/** Up to the next cent; what a sum of fractions is off by makes none. */
const cents = (usd: number) => Math.ceil(usd * 100 - 1e-6) / 100

/** `left`: the looks that agents still take, and their characters. `ended`: what each job that answered read, and for how many pieces. `price`: of a token, as far as it is known before. Null when nothing waits. */
export function estimateOf(left: { looks: number; chars: number; thirds: number }, ended: ReadonlyArray<{ chars: number; pieces: number; costUsd: number }>, price: number | null = null): { lowUsd: number; highUsd: number; measured: boolean } | null {
  if (left.looks === 0) return null
  const more = left.looks > left.thirds ? 1 + THIRDS : 1
  const [looks, chars] = [left.looks * more, left.chars * more]
  const tokens = tokensOf(looks, chars, Math.max(Math.ceil(chars / BATCH_CHARS), Math.ceil(looks / BATCH_PIECES)))
  if (ended.length < MEASURED_FROM && price !== null) return { lowUsd: cents(tokens * price * KNOWN.low), highUsd: cents(tokens * price * KNOWN.high), measured: false }
  if (ended.length < MEASURED_FROM) return { lowUsd: cents((tokens * ASSUMED.low) / 1e6), highUsd: cents((tokens * ASSUMED.high) / 1e6), measured: false }
  const middle = (tokens * ended.reduce((n, j) => n + j.costUsd, 0)) / ended.reduce((n, j) => n + tokensOf(j.pieces, j.chars), 0)
  return { lowUsd: cents(middle * (1 - WIDTH)), highUsd: cents(middle * (1 + WIDTH)), measured: true }
}
