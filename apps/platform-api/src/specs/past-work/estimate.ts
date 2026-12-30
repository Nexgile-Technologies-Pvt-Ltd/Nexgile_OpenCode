/** PAS-1: which readings an agent thinks about, and what the pieces of work that wait will cost, as a range. Pure. */
import { PAST_WORK_PROMPT_LIMITS } from '@nexgile/spec-model/past-work'
import { ASSUMED, KNOWN, WRITTEN } from '../agent-jobs/token-price.ts'

/**
 * So many jobs of a reading think about what they read, the newest work first: what people remember is put under the right feature
 * more often then. Of the rest each piece is settled at once, which costs a tenth and takes seconds: a long history would cost more
 * than it is worth otherwise.
 */
export const CAREFUL_JOBS = 20

export interface EndedRead {
  works: number
  costUsd: number
  /** It thought about them. */
  careful: boolean
}

/** Jobs that have to end before their cost says something. */
const MEASURED_FROM = 3
/** The next pieces of work are never quite like the last ones. */
const WIDTH = 0.3
/** Read of one piece of work, and written for it, with and without thinking; and read before the first one: the task, the features, what the agent is told of itself. As a real model used them. */
const OF_WORK = 45
const FOR_WORK = { careful: 160, quick: 13 }
const BEFORE = 12_500
/** What a piece costs without thinking, of what it costs with it, before the first such job ended. */
const QUICK_SHARE = { low: 0.05, high: 0.25 }
/** The phases, and putting items together, on top of the reading. */
const AFTER = 0.1

/** Up to the next cent; what a sum of fractions is off by makes none. */
const cents = (usd: number) => Math.ceil(usd * 100 - 1e-6) / 100

type Range = { low: number; high: number }
/** What a piece costs in US dollars, as jobs that ended say it. Null: too few did. */
function measured(ended: readonly EndedRead[]): Range | null {
  if (ended.length < MEASURED_FROM) return null
  const one = ended.reduce((n, j) => n + j.costUsd, 0) / ended.reduce((n, j) => n + j.works, 0)
  return { low: one * (1 - WIDTH), high: one * (1 + WIDTH) }
}

/** `ended`: the jobs that answered. `carefulJobs`: how many jobs may still think. `price`: of a token, as far as it is known before. Null when nothing waits. */
export function estimateOf(works: number, ended: readonly EndedRead[], carefulJobs: number, price: number | null): { lowUsd: number; highUsd: number } | null {
  if (works === 0) return null
  const known: Range = price === null ? { low: ASSUMED.low / 1e6, high: ASSUMED.high / 1e6 } : { low: price * KNOWN.low, high: price * KNOWN.high }
  const thoughtOf = Math.min(works, Math.max(0, carefulJobs) * PAST_WORK_PROMPT_LIMITS.works)
  const bySize = (n: number, written: number): Range => {
    const tokens = Math.ceil(n / PAST_WORK_PROMPT_LIMITS.works) * BEFORE + n * (OF_WORK + written * WRITTEN)
    return { low: tokens * known.low, high: tokens * known.high }
  }
  const of = (n: number, each: Range | null, written: number): Range => (each ? { low: n * each.low, high: n * each.high } : bySize(n, written))
  const careful = measured(ended.filter((j) => j.careful))
  const quick = measured(ended.filter((j) => !j.careful)) ?? (careful && { low: careful.low * QUICK_SHARE.low, high: careful.high * QUICK_SHARE.high })
  const [first, rest] = [of(thoughtOf, careful, FOR_WORK.careful), of(works - thoughtOf, quick, FOR_WORK.quick)]
  return { lowUsd: cents((1 + AFTER) * (first.low + rest.low)), highUsd: cents((1 + AFTER) * (first.high + rest.high)) }
}
