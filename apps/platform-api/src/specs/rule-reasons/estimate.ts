/**
 * SOU-5: what the rules that wait will cost, as a range. Pure.
 *
 * A rule is read with up to five wishes, and the answer names those that fit. What a rule costs, the jobs that ended say. Before that it is
 * reckoned in tokens with the price of the model that sorts, and only without a price it is assumed (`agent-jobs/token-price.ts`).
 */
import { ASSUMED, KNOWN, WRITTEN } from '../agent-jobs/token-price.ts'
import { BATCH_RULES } from './batches.ts'

/** Jobs that have to end before their cost says something. */
export const MEASURED_FROM = 3
/** The next rules are never quite like the last ones. */
const WIDTH = 0.3
/** Tokens for one rule with its candidates, as a real model read and wrote them, and those before the first rule of a job. */
const READ = 900
const ANSWER = 130
const BEFORE = 3_500

/** Up to the next cent; what a sum of fractions is off by makes none. */
const cents = (usd: number) => Math.ceil(usd * 100 - 1e-6) / 100

/** `price`: US dollars of one token that is read, as far as it is known. Null when nothing waits. */
export function estimateOf(rules: number, ended: ReadonlyArray<{ rules: number; costUsd: number }>, price: number | null): { lowUsd: number; highUsd: number; measured: boolean } | null {
  if (rules === 0) return null
  if (ended.length >= MEASURED_FROM) {
    const middle = (rules * ended.reduce((n, j) => n + j.costUsd, 0)) / ended.reduce((n, j) => n + j.rules, 0)
    return { lowUsd: cents(middle * (1 - WIDTH)), highUsd: cents(middle * (1 + WIDTH)), measured: true }
  }
  const tokens = Math.ceil(rules / BATCH_RULES) * BEFORE + rules * (READ + ANSWER * WRITTEN)
  const [low, high] = price === null ? [ASSUMED.low / 1e6, ASSUMED.high / 1e6] : [price * KNOWN.low, price * KNOWN.high]
  return { lowUsd: cents(tokens * low), highUsd: cents(tokens * high), measured: false }
}
