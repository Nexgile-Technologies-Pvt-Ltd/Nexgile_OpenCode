/**
 * RPO-7.1: what a long recovery run will cost, as a range. Until three areas have ended there is nothing to measure, and
 * the range is the usual cost of a file with a least for each area. After that it is what a file cost in the areas that
 * ended (the tries that failed are part of it), and the range is as wide as those areas differ from each other: narrower
 * the more of them there are.
 *
 * RPO-7.3: how long it will take, measured in the same way (`timeLeftOf`). Nothing is said before three areas are done.
 */
import { RECOVERY_LIMITS, type RecoveryEstimate, type RecoveryTimeLeft } from '@nexgile/platform-client'

/** US dollars for each file, and at least for an area, before anything is measured. The skill says 0.02 for a file. */
export const ASSUMED = { low: { file: 0.01, area: 0.1 }, high: { file: 0.05, area: 0.5 } } as const
/** Areas that have to end before their cost says something. */
export const MEASURED_FROM = 3
/** The range is at least this much below and above the middle: the next areas are never quite like the last ones. */
const LEAST_WIDTH = 0.2
/** What is left takes at least this part of what a file took in the cheapest area: no area is for nothing. */
const LEAST_RATE = 0.5

const cents = (usd: number) => Math.round(usd * 100) / 100

/** What one file took in the areas that ended (at least three), and how far below and above that the areas that are left may be. */
function measured(ended: ReadonlyArray<{ files: number; took: number }>, areasLeft: number): { rate: number; low: number; high: number } {
  const files = ended.reduce((n, a) => n + a.files, 0)
  const rate = ended.reduce((n, a) => n + a.took, 0) / files
  // how far the areas are from the middle, each counted by its files; few areas show less than there is
  const variance = ended.reduce((n, a) => n + a.files * (a.took / a.files - rate) ** 2, 0) / files
  const spread = Math.sqrt((variance * ended.length) / (ended.length - 2)) / rate
  // wide enough for the error of the mean of the areas measured, and of the mean of those that are left
  const width = Math.max(LEAST_WIDTH, 2.5 * spread * Math.sqrt(1 / ended.length + 1 / areasLeft))
  const cheapest = Math.min(...ended.map((a) => a.took / a.files)) / rate
  return { rate, low: Math.max(LEAST_RATE * cheapest, 1 - width), high: 1 + width }
}

/** `assumed`: the usual cost of other work than writing the rules of an area, before anything is measured. */
export function estimateOf(o: { assumed?: Record<'low' | 'high', { file: number; area: number }>; spentUsd: number; ended: ReadonlyArray<{ files: number; costUsd: number }>; left: { areas: number; files: number } }): RecoveryEstimate {
  const { spentUsd, ended, left, assumed = ASSUMED } = o
  const costs = ended.filter((a) => a.costUsd > 0)
  if (left.areas === 0) return { lowUsd: cents(spentUsd), highUsd: cents(spentUsd), basis: costs.length >= MEASURED_FROM ? 'measured' : 'assumed', areas: costs.length }
  if (costs.length < MEASURED_FROM) {
    const of = ({ file, area }: { file: number; area: number }) => cents(spentUsd + Math.max(left.files * file, left.areas * area))
    return { lowUsd: of(assumed.low), highUsd: of(assumed.high), basis: 'assumed', areas: costs.length }
  }
  const { rate, low, high } = measured(costs.map((a) => ({ files: a.files, took: a.costUsd })), left.areas)
  const middle = left.files * rate
  return { lowUsd: cents(spentUsd + middle * low), highUsd: cents(spentUsd + middle * high), basis: 'measured', areas: costs.length }
}

/** OLD-3: US dollars for the check of one rule, writing it again with it, before anything is measured. */
export const ASSUMED_RULE = { low: 0.003, high: 0.03 } as const
/** Rules that have to be read before their cost says something. */
const RULES_MEASURED_FROM = 20

/**
 * OLD-3: the cost with that of checking rules: of those that wait (`open`), at what one cost until now (`ended`: jobs, the rules
 * they were asked about, and their cost), and of those that the areas left will bring, as much more as it was until now.
 */
export function withChecks(estimate: RecoveryEstimate, spentUsd: number, checks: { open: number; ended: { rules: number; costUsd: number }; /** The run has no areas. */ only?: boolean }): RecoveryEstimate {
  const { open, ended } = checks
  const isMeasured = ended.rules >= RULES_MEASURED_FROM && ended.costUsd > 0
  const rate = ended.costUsd / Math.max(1, ended.rules)
  // a rule that is wrong is read once more at least
  const one = isMeasured ? { low: rate, high: rate * 2.5 } : ASSUMED_RULE
  const written = spentUsd - ended.costUsd
  const share = isMeasured && written > 0 ? ended.costUsd / written : 0
  const of = (usd: number, each: number) => cents(spentUsd + (usd - spentUsd) * (1 + share) + open * each)
  return { ...estimate, lowUsd: of(estimate.lowUsd, one.low), highUsd: of(estimate.highUsd, one.high), ...(checks.only ? { basis: isMeasured ? ('measured' as const) : ('assumed' as const) } : {}) }
}

const DAY_MS = 86_400_000
const MINUTE_MS = 60_000
/** A running area is never quite over before it is. */
const RUNNING_LEAST = 0.1

/** An area as the time counts it: how long its answers worked until now, all of its tries. */
export interface TimedArea {
  repositoryId: string | null
  files: number
  state: 'waiting' | 'running' | 'done' | 'failed'
  workedMs: number
}

/**
 * Two areas work at the same time, but one repository is worked on by one at a time: so the time is that of all areas on
 * two workers, or of the longest repository when that is more. When what is left costs more than the organisation's long
 * runs may cost in a day, the run waits for the next day, and for as many as it needs.
 *
 * `atOnce`: of a run with a tree (WHL-3), how many branches write at the same time, also in one repository.
 *
 * `money`: what the areas that are left will cost (as a range), what the limit of a day leaves today, and what a whole day has.
 */
export function timeLeftOf(o: { now: number; areas: readonly TimedArea[]; atOnce?: number; money: { lowUsd: number; highUsd: number; todayUsd: number; dayUsd: number; limitUsd: number } }): RecoveryTimeLeft | null {
  const { areas, money, now } = o
  const left = areas.filter((a) => a.state === 'waiting' || a.state === 'running')
  const ended = areas.filter((a) => (a.state === 'done' || a.state === 'failed') && a.files > 0 && a.workedMs > 0)
  if (left.length === 0 || ended.length < MEASURED_FROM || areas.filter((a) => a.state === 'done').length < MEASURED_FROM) return null
  const { rate, low, high } = measured(ended.map((a) => ({ files: a.files, took: a.workedMs })), left.length)
  const chains = new Map<string | number | null, number>()
  for (const [i, a] of left.entries()) {
    const chain = o.atOnce === undefined ? a.repositoryId : i
    const whole = a.files * rate
    const ms = a.state === 'running' ? Math.max(whole * RUNNING_LEAST, whole - a.workedMs) : whole
    chains.set(chain, (chains.get(chain) ?? 0) + ms)
  }
  const middle = Math.max([...chains.values()].reduce((n, ms) => n + ms, 0) / (o.atOnce ?? RECOVERY_LIMITS.areasAtOnce), ...chains.values())
  const untilTomorrow = DAY_MS - (now % DAY_MS)
  const withNights = (ms: number, usd: number) => {
    const more = usd - money.todayUsd
    if (more <= 0) return ms
    const nights = Math.ceil(more / money.dayUsd)
    // what is left for the last day, at the pace of the whole
    return Math.max(ms, untilTomorrow + (nights - 1) * DAY_MS + (ms * (more - (nights - 1) * money.dayUsd)) / usd)
  }
  const minutes = (ms: number) => Math.max(1, Math.round(ms / MINUTE_MS))
  return {
    lowMinutes: minutes(withNights(middle * low, money.lowUsd)),
    highMinutes: minutes(withNights(middle * high, money.highUsd)),
    areas: ended.length,
    dailyLimitUsd: money.highUsd > money.todayUsd ? money.limitUsd : null,
  }
}
