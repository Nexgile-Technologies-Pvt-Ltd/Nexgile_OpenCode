/**
 * TRC-4: the days a source's own columns give a document. They are values from outside: anything that is no day says nothing.
 */
import { KNOWLEDGE_VALIDITY_FIRST_DAY, KNOWLEDGE_VALIDITY_LAST_DAY } from '@nexgile/platform-client'

export interface SourceDays {
  /** `YYYY-MM-DD`. */
  from: string | null
  to: string | null
}

const isDay = (day: string): boolean => {
  const at = new Date(`${day}T00:00:00Z`)
  return Number.isFinite(at.getTime()) && at.toISOString().startsWith(day) && day >= KNOWLEDGE_VALIDITY_FIRST_DAY && day <= KNOWLEDGE_VALIDITY_LAST_DAY
}

/** The two as they are kept: an end before the start is a mistake there, and says nothing. */
export function cleanDays({ from, to }: SourceDays): SourceDays {
  const [first, last] = [from, to].map((day) => (day !== null && /^\d{4}-\d{2}-\d{2}$/.test(day) && isDay(day) ? day : null)) as [string | null, string | null]
  return first !== null && last !== null && first > last ? { from: null, to: null } : { from: first, to: last }
}

/**
 * The calendar day a SharePoint column says. A column with a date and no time holds the midnight at which the day begins at
 * its site, in UTC: 1 July in Vienna is `2027-06-30T22:00:00Z`, in Seattle `2027-07-01T07:00:00Z`. Graph does not say the
 * site's time zone. So the day is the one whose midnight is nearest, from UTC-10 (Hawaii) to UTC+13 (New Zealand in summer).
 */
export function dayOfColumn(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text
  const at = /^\d{4}-\d{2}-\d{2}T/.test(text) ? Date.parse(text) : Number.NaN
  return Number.isFinite(at) ? new Date(at + 13 * 60 * 60_000).toISOString().slice(0, 10) : null
}
