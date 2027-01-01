/**
 * What a look at a watched number means (USE-6 #2470, docs/cloud/company-map-watched-numbers.md). Pure: a value, what was before it, and the answer whether somebody is told.
 *
 * It compares exact numbers, so that a value which is exactly the limit is neither under nor over it, however it was written.
 */
import { compare, divide, multiply, negate, parseExact, round, subtract, wholeNumber, writeExact, type Exact } from '@nexgile/agent-spec/expr'
import type { NumberLookState, NumberWatchIs } from '@nexgile/platform-client'

const DAY_MS = 86_400_000
/** The clocks change twice a year, and a day has an hour less then. What is asked each hour waits for all of them. */
const SLACK_MS = 2 * 3_600_000

export interface Rule {
  is: NumberWatchIs
  /** The limit, or of a change its percentage. Null where nothing is there to count. */
  limit: string | null
}

const sizeOf = (value: Exact): Exact => (value.num < 0n ? negate(value) : value)
const exact = (text: string): Exact => {
  const value = parseExact(text)
  if (value === null) throw new Error('The value of a number of the company map is no number.')
  return value
}

/** Whether it is not as it should be. Null: nobody can say, because there is nothing to hold it against. */
export function holds({ is, limit }: Rule, value: string | null, before: string | null): boolean | null {
  if (is === 'no_value') return value === null
  // no value is no fall: whoever wants to hear of that says so
  if (value === null) return is === 'changes' && before === null ? null : false
  const now = exact(value)
  if (is === 'under') return compare(now, exact(limit!)) < 0
  if (is === 'over') return compare(now, exact(limit!)) > 0
  if (before === null) return null
  const was = exact(before)
  // from nothing to something is a change of more than any percentage
  if (was.num === 0n) return now.num !== 0n
  return compare(multiply(sizeOf(subtract(now, was)), wholeNumber(100)), multiply(sizeOf(was), exact(limit!))) > 0
}

/** By how many percent it changed, to one digit. Null: from nothing, or from a loss, there is no percentage that somebody could read. */
export function changeOf(value: string | null, before: string | null): string | null {
  if (value === null || before === null) return null
  const was = exact(before)
  if (was.num <= 0n) return null
  const said = writeExact(round(divide(multiply(subtract(exact(value), was), wholeNumber(100)), was), 1))
  return 'text' in said ? said.text.replace(/\.0$/, '') : null
}

export interface Before {
  /** At so many looks in a row it was so. */
  inARow: number
  /** When the look was due that was told last. */
  toldDue: Date | null
  /** What was told last has been so at every look since. */
  isTold: boolean
}
export interface Judged {
  state: Extract<NumberLookState, 'fine' | 'first' | 'quiet' | 'told'>
  inARow: number
  /** The same for the next look. */
  isTold: boolean
}

/** When something may be said again. */
export const quietUntil = (toldDue: Date, quietDays: number): Date => new Date(toldDue.getTime() + quietDays * DAY_MS)

export function judge(isSo: boolean | null, { inARow, toldDue, isTold }: Before, { twice, quietDays, hourly }: { twice: boolean; quietDays: number; hourly: boolean }, dueAt: Date): Judged {
  if (isSo !== true) return { state: 'fine', inARow: 0, isTold: false }
  const times = inARow + 1
  if (toldDue !== null && dueAt.getTime() < quietUntil(toldDue, quietDays).getTime() - (hourly ? 0 : SLACK_MS)) return { state: 'quiet', inARow: times, isTold }
  if (twice && times < 2) return { state: 'first', inARow: times, isTold }
  return { state: 'told', inARow: times, isTold: true }
}
