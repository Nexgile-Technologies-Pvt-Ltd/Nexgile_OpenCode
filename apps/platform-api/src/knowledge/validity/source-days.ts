/**
 * TRC-4: the days a source's own columns give a document. They are values from outside: anything that is no day says nothing.
 */
import type { SourceDays } from '@nexgile/document-systems/days'
import { KNOWLEDGE_VALIDITY_FIRST_DAY, KNOWLEDGE_VALIDITY_LAST_DAY } from '@nexgile/platform-client'

export { dayOfColumn, type SourceDays } from '@nexgile/document-systems/days'

const isDay = (day: string): boolean => {
  const at = new Date(`${day}T00:00:00Z`)
  return Number.isFinite(at.getTime()) && at.toISOString().startsWith(day) && day >= KNOWLEDGE_VALIDITY_FIRST_DAY && day <= KNOWLEDGE_VALIDITY_LAST_DAY
}

/** The two as they are kept: an end before the start is a mistake there, and says nothing. */
export function cleanDays({ from, to }: SourceDays): SourceDays {
  const [first, last] = [from, to].map((day) => (day !== null && /^\d{4}-\d{2}-\d{2}$/.test(day) && isDay(day) ? day : null)) as [string | null, string | null]
  return first !== null && last !== null && first > last ? { from: null, to: null } : { from: first, to: last }
}
