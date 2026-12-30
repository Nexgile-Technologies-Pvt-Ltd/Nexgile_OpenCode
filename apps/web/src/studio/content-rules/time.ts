/** The time of a report about the ready sets (GRD-1), without React. Days are days of the calendar, as `2026-12-31`, and belong to no time zone. */
import { dayAfter, daysBetween, isLawSetId, type LawSetId } from '@nexgile/agent-spec/content-rules'
import { STUDIO_RULES_PERIOD_LIMITS, STUDIO_RUNTIME_LIMITS } from '@nexgile/platform-client'

export interface Time { from: string; to: string }
/** What a report is about. Null: every set that was in use, and every Runtime. */
export interface AskedReport extends Time { set: LawSetId | null; runtime: string | null }

const DAY = /^\d{4}-\d\d-\d\d$/
/** 2027-02-30 is no day. */
export const isDay = (text: string): boolean => DAY.test(text) && !Number.isNaN(Date.parse(text)) && new Date(`${text}T00:00:00.000Z`).toISOString().slice(0, 10) === text

export const QUICK_TIMES = ['lastMonth', 'thisMonth', 'last90'] as const
export type QuickTime = (typeof QUICK_TIMES)[number]
/** `today` where the person sits. A month is read whole, also the one that is not over: the report says until which day it is. */
export function timeOf(quick: QuickTime, today: string): Time {
  const first = `${today.slice(0, 8)}01`
  switch (quick) {
    case 'lastMonth': return { from: `${dayAfter(first, -1).slice(0, 8)}01`, to: dayAfter(first, -1) }
    case 'thisMonth': return { from: first, to: dayAfter(`${dayAfter(first, 32).slice(0, 8)}01`, -1) }
    case 'last90': return { from: dayAfter(today, -90), to: dayAfter(today, -1) }
  }
}

export type TimeProblem = 'missing' | 'before' | 'toCome' | 'long' | 'old'
export const MOST_DAYS = STUDIO_RULES_PERIOD_LIMITS.days
export const DAYS_BACK = STUDIO_RUNTIME_LIMITS.proofDays
/** What the server would refuse, said before anybody waits. The day may be over somewhere already, or not yet: at the edges the server decides. */
export function problemsOf({ from, to }: Time, today: string): { from?: TimeProblem; to?: TimeProblem } {
  if (!isDay(from)) return { from: 'missing', ...(!isDay(to) && { to: 'missing' }) }
  if (!isDay(to)) return { to: 'missing' }
  if (from > dayAfter(today, 1)) return { from: 'toCome' }
  if (from < dayAfter(today, -DAYS_BACK)) return { from: 'old' }
  if (to < from) return { to: 'before' }
  return daysBetween(from, to) > MOST_DAYS ? { to: 'long' } : {}
}

/** The report that an address names, or null. */
export function askedIn(query: URLSearchParams): AskedReport | null {
  const [from, to, set, runtime] = ['from', 'to', 'set', 'runtime'].map((name) => query.get(name))
  return from && to && isDay(from) && isDay(to) ? { from, to, set: set && isLawSetId(set) ? set : null, runtime: runtime && /^[0-9a-f-]{36}$/.test(runtime) ? runtime : null } : null
}
