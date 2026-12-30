/** PAS-1: what the pieces of work that wait will cost, as a range. Pure. */
import { PAST_WORK_PROMPT_LIMITS } from '@nexgile/spec-model/past-work'
import { ASSUMED, KNOWN, WRITTEN } from '../agent-jobs/token-price.ts'

/** Jobs that have to end before their cost says something. */
const MEASURED_FROM = 3
/** The next pieces of work are never quite like the last ones. */
const WIDTH = 0.3
/** Read of one piece of work, and written for it; and read before the first one: the task, the features, what the agent is told of itself. As a real model used them. */
const OF_WORK = 60
const FOR_WORK = 25
const BEFORE = 5_000
/** The phases, and putting items together, on top of the reading. */
const AFTER = 0.1

/** Up to the next cent; what a sum of fractions is off by makes none. */
const cents = (usd: number) => Math.ceil(usd * 100 - 1e-6) / 100

/** `ended`: what each job that answered read and cost. `price`: of a token, as far as it is known before. Null when nothing waits. */
export function estimateOf(works: number, ended: ReadonlyArray<{ works: number; costUsd: number }>, price: number | null): { lowUsd: number; highUsd: number } | null {
  if (works === 0) return null
  if (ended.length >= MEASURED_FROM) {
    const middle = (works * (1 + AFTER) * ended.reduce((n, j) => n + j.costUsd, 0)) / ended.reduce((n, j) => n + j.works, 0)
    return { lowUsd: cents(middle * (1 - WIDTH)), highUsd: cents(middle * (1 + WIDTH)) }
  }
  const tokens = (1 + AFTER) * (Math.ceil(works / PAST_WORK_PROMPT_LIMITS.works) * BEFORE + works * (OF_WORK + FOR_WORK * WRITTEN))
  if (price !== null) return { lowUsd: cents(tokens * price * KNOWN.low), highUsd: cents(tokens * price * KNOWN.high) }
  return { lowUsd: cents((tokens * ASSUMED.low) / 1e6), highUsd: cents((tokens * ASSUMED.high) / 1e6) }
}
