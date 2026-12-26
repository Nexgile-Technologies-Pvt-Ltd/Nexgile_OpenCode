/** For which cases, and on which days, an approved page holds, what it needs its owner for, and which of two holds more closely. Pure. */
import type { Json, JsonObject } from '../contracts/index.ts'
import { dayAfter, dayOf, END_NOTICE_DAYS } from '../ledger/index.ts'
import type { ApprovedPageRow, PageNeed } from '../store/index.ts'

/** `{ country: ['DE', 'AT'] }`: only when the field "country" of the case has one of these values. Empty: for every case. */
export type HoldsFor = Readonly<Record<string, readonly string[]>>

const wordOf = (value: Json | undefined): string | null => (typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : null)

/** `about`: the input of the step. A field that is not in it fits nothing: nobody has said that the case is one of these. */
export const isForCase = (holdsFor: HoldsFor, about: JsonObject): boolean =>
  Object.entries(holdsFor).every(([field, values]) => {
    const word = Object.hasOwn(about, field) ? wordOf(about[field]) : null
    return word !== null && values.includes(word)
  })

/** `day`: as `2026-12-25`, in the time zone of the area. */
export const isOnDay = ({ from, until }: { from: string; until: string }, day: string): boolean => from <= day && day <= until

/** What a page needs its owner for on this day. Null: nothing. The day comes last: a page with a newer version stays one after its last day. */
export function needOf({ newerVersion, from, until, approvedAt }: Pick<ApprovedPageRow, 'newerVersion' | 'from' | 'until' | 'approvedAt'>, day: string, timeZone: string): PageNeed | null {
  if (newerVersion !== null) return 'newer'
  if (day > until) return 'over'
  const isNear = (from: string) => until <= dayAfter(from, END_NOTICE_DAYS)
  // whoever approved it for so few days knows when it ends
  return day >= from && isNear(day) && !isNear(dayOf(approvedAt, timeZone)) ? 'ends' : null
}

/**
 * Whether a page for some cases comes before another one of which the same case is also one: the rule for Germany before the one for
 * everywhere, and the one for bulky goods in Germany before the one for Germany. Two that name different fields are not closer than each other.
 */
export function isCloser(a: HoldsFor, b: HoldsFor): boolean {
  const isPart = (x: HoldsFor, y: HoldsFor) => Object.entries(y).every(([field, values]) => Object.hasOwn(x, field) && x[field]!.every((value) => values.includes(value)))
  return isPart(a, b) && !isPart(b, a)
}
