/**
 * What a model has written about days that were moved (GRD-7). It read `[date 1 kfzqt 12 April 2026]` for 3 May, and works out that the money is there two weeks
 * later. It writes `[date 0 kfzqt 26 April 2026]`, or only `26 April 2026`, or `2026-04-26` where a tool wants a day in this form. Each of them becomes a sign
 * with the number 0 here, and the true day takes its place wherever a value does.
 *
 * In what a tool gets, every day is one of the case: the model knows no others. In a text for people it can also name a day of history, so a day with a
 * year counts only near the days of the case. Such a day of history stays one when the model writes its text again: it has read its own text since then, as it
 * reads everything, and so the day was hidden and is near itself.
 */
import { atOnce } from '../../clock/index.ts'
import { besideIn } from '../beside.ts'
import type { CaseMove } from '../hidden-values.ts'
import { signOf, type SignPlace, signsIn, withShown } from '../signs.ts'
import { findDates } from './find-days.ts'
import { daysOfKept, daysOfMeaning, isWorkedOut, numberOfWorkedOut, shownOfKept, thisYear, withYearThatCounts } from './kept.ts'
import { type HowRead, daysIn, howRead, meaningOf, type WrittenDays } from './moved.ts'

export interface DaysOfCase {
  move: CaseMove
  /** By their signs, as the case keeps them. */
  known: ReadonlyMap<string, string>
}

/** So far from the days of a case, a day in a text for people is one of the case. */
const NEAR_DAYS = 400

const inOneForm = (words: string): string => words.toLowerCase().replace(/\s+/g, ' ').trim()

interface Place {
  start: number
  end: number
  text: string
}

/** `before`: the texts that the model has written before this one. */
export function daysAsSigns(text: string, days: DaysOfCase, { isForTool, before = [] }: { isForTool: boolean; before?: readonly string[] }): string {
  const signs = signsIn(text)
  // where the model has read them
  const near = [...days.known.values()].flatMap(daysOfKept).map((day) => day + days.move.days)
  const places = signs.flatMap((sign): Place[] => {
    const meant = asMeant(sign, days, near)
    return meant === null ? [] : [{ start: sign.start, end: sign.end, text: meant }]
  })
  const ownDays = new Set(isForTool ? [] : before.flatMap((one) => plainDaysIn(one, signsIn(one)).found.flatMap(({ read }) => sameDay(read) ?? [])))
  places.push(...plainDays(text, signs, days, near, isForTool, ownDays))
  let [out, at] = ['', 0]
  for (const place of places.sort((a, b) => a.start - b.start)) {
    out += text.slice(at, place.start) + place.text
    at = place.end
  }
  return out + text.slice(at)
}

/** A sign in which the model has put another day, or the same one in another form, is one that it has worked out. Null: it stands as it was given. */
function asMeant({ kind, number, sign, shown }: SignPlace, { move, known }: DaysOfCase, near: readonly number[]): string | null {
  if (kind !== 'date' || shown === undefined) return null
  if (isWorkedOut(number)) return workedOut(shown, number === numberOfWorkedOut(true), move, near)
  const kept = known.get(sign)
  if (kept === undefined) return null
  const given = shownOfKept(kept, move.days)
  if (given !== null && inOneForm(given) === inOneForm(shown)) return null
  return daysIn(shown, { monthFirst: false, year: null }) ? workedOut(shown, false, move, near) : withShown(sign, given)
}

const workedOut = (words: string, monthFirst: boolean, { tag, days }: CaseMove, near: readonly number[]): string =>
  withShown(signOf('date', numberOfWorkedOut(monthFirst), tag), withYearThatCounts(words, monthFirst, near, days))

interface Written {
  start: number
  end: number
  words: string
}
function writtenIn(text: string): Written[] {
  const found: Written[] = []
  atOnce(findDates(text, besideIn(text), (_kind, start, end, words) => void found.push({ start, end, words })))
  return found
}

/** Whether there is anything in a text that `daysAsSigns` looks at. */
export const holdsDays = (text: string): boolean => signsIn(text).some(({ kind, shown }) => kind === 'date' && shown !== undefined) || writtenIn(text).length > 0

/** The days of a text that stand in no sign. */
function plainDaysIn(text: string, signs: readonly SignPlace[]): { found: Array<Written & { read: WrittenDays }>; how: HowRead } {
  const found = writtenIn(text).filter(({ start, end }) => !signs.some((sign) => sign.start < end && start < sign.end))
  // the longest one, where two lie over each other
  const alone = found.toSorted((a, b) => b.end - b.start - (a.end - a.start)).reduce<Written[]>((kept, one) => (kept.some(({ start, end }) => start < one.end && one.start < end) ? kept : [...kept, one]), [])
  const how: HowRead = { monthFirst: howRead(alone.map(({ words }) => words), false).monthFirst, year: null }
  const days = alone.flatMap((one) => {
    const read = daysIn(one.words, how)
    return read ? [{ ...one, read }] : []
  })
  return { found: days, how }
}
/** Null: without a year nobody can say which day of history it is. */
const sameDay = (read: WrittenDays): string | null => (read.days.some(({ y }) => y === null) ? null : meaningOf(read, null))

function plainDays(text: string, signs: readonly SignPlace[], { move }: DaysOfCase, near: readonly number[], isForTool: boolean, ownDays: ReadonlySet<string>): Place[] {
  const { found, how } = plainDaysIn(text, signs)
  return found.flatMap(({ start, end, words, read }) => {
    if (ownDays.size > 0 && ownDays.has(sameDay(read) ?? '')) return []
    const isOfCase = isForTool || read.days.every(({ y }) => y === null) || daysOfMeaning(meaningOf(read, thisYear())).some((day) => near.some((other) => Math.abs(day - other) <= NEAR_DAYS))
    return isOfCase ? [{ start, end, text: workedOut(words, how.monthFirst && /^\d{1,2}[/-]\d/.test(words), move, near) }] : []
  })
}
