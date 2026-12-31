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
export const RULES_MEASURED_FROM = 20

/**
 * OLD-3: the cost with that of checking rules: of those that wait (`open`), at what one cost until now (`ended`: jobs, the rules
 * they were asked about, and their cost), and of those that the areas left will bring, as much more as it was until now.
 */
export function withChecks(estimate: RecoveryEstimate, spentUsd: number, checks: { open: number; ended: { rules: number; costUsd: number }; /** The run has no areas. */ only?: boolean; /** TIM-3: what one rule costs with the models of the run, thought or measured. */ each?: Record<'low' | 'high', number> }): RecoveryEstimate {
  const { open, ended } = checks
  const isMeasured = ended.rules >= RULES_MEASURED_FROM && ended.costUsd > 0
  const rate = ended.costUsd / Math.max(1, ended.rules)
  // a rule that is wrong is read once more at least
  const one = checks.each ?? (isMeasured ? { low: rate, high: rate * 2.5 } : ASSUMED_RULE)
  const written = spentUsd - ended.costUsd
  const share = isMeasured && written > 0 ? ended.costUsd / written : 0
  const of = (usd: number, each: number) => cents(spentUsd + (usd - spentUsd) * (1 + share) + open * each)
  return { ...estimate, lowUsd: of(estimate.lowUsd, one.low), highUsd: of(estimate.highUsd, one.high), ...(checks.only ? { basis: isMeasured ? ('measured' as const) : ('assumed' as const) } : {}) }
}

/** DGN-2: US dollars for a page of the system's design, before anything is measured. */
export const ASSUMED_PAGE = { low: 0.05, high: 0.5 } as const
/** Pages differ more from each other than areas do: how far below and above the middle those that are left may be. */
const PAGE_RANGE = { low: 0.6, high: 1.6 } as const
const meanOf = (numbers: readonly number[]) => numbers.reduce((n, x) => n + x, 0) / numbers.length

/** DGN-2: the cost with that of the pages that are left, at what one cost until now (`ended`), or (before three have ended) at the usual cost of one (TIM-3: `assumed`, with the models of a word). */
export function withPages(estimate: RecoveryEstimate, pages: { left: number; ended: readonly number[]; assumed?: { low: number; high: number } }): RecoveryEstimate {
  const costs = pages.ended.filter((usd) => usd > 0)
  const each = costs.length >= MEASURED_FROM ? { low: meanOf(costs) * PAGE_RANGE.low, high: meanOf(costs) * PAGE_RANGE.high } : (pages.assumed ?? ASSUMED_PAGE)
  return { ...estimate, lowUsd: cents(estimate.lowUsd + pages.left * each.low), highUsd: cents(estimate.highUsd + pages.left * each.high) }
}

const DAY_MS = 86_400_000
const MINUTE_MS = 60_000
/** A running area is never quite over before it is. */
const RUNNING_LEAST = 0.1

/** A rule that is wrong is written again and looked at once more. */
const CHECK_RANGE = { low: 0.8, high: 1.5 } as const

/** An area as the time counts it: how long its answers worked until now, all of its tries. */
export interface TimedArea {
  repositoryId: string | null
  files: number
  state: 'waiting' | 'running' | 'done' | 'failed'
  workedMs: number
  /** DGN-2: it is a page of the system's design, which has no files of its own. */
  isPage?: boolean
}

/**
 * Two areas work at the same time, but one repository is worked on by one at a time: so the time is that of all areas on
 * two workers, or of the longest repository when that is more. When what is left costs more than the organisation's long
 * runs may cost in a day, the run waits for the next day, and for as many as it needs.
 *
 * DGN-2: the pages of the design come after the areas, two at a time whatever repository they are about (`pagesToCome`: those that have no row yet). They
 * take what one took until now, or as long as an area while none has ended.
 *
 * `atOnce`: of a run with a tree (WHL-3), how many branches write at the same time, also in one repository, and then as many of its pages.
 *
 * `checksMs`: how long the rules take that wait for their check, and those of the areas to come. They are checked while the others write, and after them.
 *
 * `money`: what the areas that are left will cost (as a range), what the limit of a day leaves today, and what a whole day has.
 */
export function timeLeftOf(o: { now: number; areas: readonly TimedArea[]; pagesToCome?: number; atOnce?: number; checksMs?: number; money: { lowUsd: number; highUsd: number; todayUsd: number; dayUsd: number; limitUsd: number } }): RecoveryTimeLeft | null {
  const { money, now } = o
  const isOpen = (a: TimedArea) => a.state === 'waiting' || a.state === 'running'
  const hasEnded = (a: TimedArea) => (a.state === 'done' || a.state === 'failed') && a.workedMs > 0
  const areas = o.areas.filter((a) => !a.isPage)
  const pages = o.areas.filter((a) => a.isPage)
  const left = areas.filter(isOpen)
  const ended = areas.filter((a) => hasEnded(a) && a.files > 0)
  const pagesLeft = [...pages.filter(isOpen).map((p) => p.workedMs), ...Array.from({ length: o.pagesToCome ?? 0 }, () => 0)]
  const pagesEnded = pages.filter(hasEnded).map((p) => p.workedMs)
  const isMeasured = ended.length >= MEASURED_FROM && areas.filter((a) => a.state === 'done').length >= MEASURED_FROM
  const checksMs = o.checksMs ?? 0
  const isWritten = left.length + pagesLeft.length === 0
  if (isWritten ? checksMs === 0 : !(isMeasured || (left.length === 0 && pagesEnded.length >= MEASURED_FROM))) return null
  const { rate, low, high } = left.length > 0 ? measured(ended.map((a) => ({ files: a.files, took: a.workedMs })), left.length) : { rate: 0, low: 0, high: 0 }
  const atOnce = o.atOnce ?? RECOVERY_LIMITS.areasAtOnce
  const chains = new Map<string | number | null, number>()
  for (const [i, a] of left.entries()) {
    const chain = o.atOnce === undefined ? a.repositoryId : i
    const whole = a.files * rate
    const ms = a.state === 'running' ? Math.max(whole * RUNNING_LEAST, whole - a.workedMs) : whole
    chains.set(chain, (chains.get(chain) ?? 0) + ms)
  }
  const middle = Math.max([...chains.values()].reduce((n, ms) => n + ms, 0) / atOnce, ...chains.values())
  const page = pagesLeft.length === 0 ? 0 : meanOf(pagesEnded.length > 0 ? pagesEnded : ended.map((a) => a.workedMs))
  const ofPages = pagesLeft.reduce((n, worked) => n + Math.max(page * RUNNING_LEAST, page - worked), 0) / Math.min(atOnce, Math.max(1, pagesLeft.length))
  const untilTomorrow = DAY_MS - (now % DAY_MS)
  const withNights = (ms: number, usd: number) => {
    const more = usd - money.todayUsd
    if (more <= 0) return ms
    const nights = Math.ceil(more / money.dayUsd)
    // what is left for the last day, at the pace of the whole
    return Math.max(ms, untilTomorrow + (nights - 1) * DAY_MS + (ms * (more - (nights - 1) * money.dayUsd)) / usd)
  }
  const minutes = (ms: number) => Math.max(1, Math.round(ms / MINUTE_MS))
  // half of the writing goes on beside the checks
  const withChecks = (writing: number, checks: number) => writing + Math.max(0, checks - writing / 2)
  return {
    lowMinutes: minutes(withNights(withChecks(middle * low + ofPages * PAGE_RANGE.low, checksMs * CHECK_RANGE.low), money.lowUsd)),
    highMinutes: minutes(withNights(withChecks(middle * high + ofPages * PAGE_RANGE.high, checksMs * CHECK_RANGE.high), money.highUsd)),
    areas: left.length > 0 || pagesEnded.length === 0 ? ended.length : pagesEnded.length,
    dailyLimitUsd: money.highUsd > money.todayUsd ? money.limitUsd : null,
  }
}
