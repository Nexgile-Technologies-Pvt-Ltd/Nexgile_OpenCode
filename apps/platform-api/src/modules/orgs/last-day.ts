/** The last day of a membership or a guest's access (SGN-10), a day in UTC, and when somebody is asked before it. */
import type { Tx } from '@nexgile/db'

export const DAY_MS = 86_400_000

/** The day (UTC) of a time, as `YYYY-MM-DD`. */
export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10)
/** An access of a last day ends with that day (UTC): the first moment of the next one. */
export const endsAtOf = (day: string): Date => new Date(Date.parse(`${day}T00:00:00.000Z`) + DAY_MS)
/** The last day of an access that ends at `at`. */
export const lastDayOf = (at: Date): string => dayOf(new Date(at).getTime() - 1)

type Fragment = ReturnType<Tx['fragment']>

/** Days before the end that somebody is asked (`GUEST_LIMITS.askDays`): the first time, and the last. */
const FIRST = 14
const LAST = 1
const before = (now: Date, days: number) => new Date(now.getTime() + days * DAY_MS)

/** What `ending_told` starts with: an access for a week is not asked about on the day it is given. */
export const toldAtStart = (endsAt: Date, now: number): 14 | 1 | null => {
  const left = endsAt.getTime() - now
  return left <= LAST * DAY_MS ? LAST : left <= FIRST * DAY_MS ? FIRST : null
}

/** The SQL condition that somebody is to be asked now about the row `a` (`ends_at`, `ending_told`). */
export const askNow = (tx: Pick<Tx, 'fragment'>, now: Date, a: Fragment): Fragment =>
  tx.fragment`((${a}.ending_told is null and ${a}.ends_at <= ${before(now, FIRST)}) or (${a}.ending_told = ${FIRST} and ${a}.ends_at <= ${before(now, LAST)}))`

/** What `ending_told` of such a row becomes. */
export const askedNow = (tx: Pick<Tx, 'fragment'>, now: Date, a: Fragment): Fragment => tx.fragment`(case when ${a}.ends_at <= ${before(now, LAST)} then ${LAST}::smallint else ${FIRST}::smallint end)`
