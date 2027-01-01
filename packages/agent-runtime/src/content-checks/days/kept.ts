/**
 * How a case keeps its days (GRD-7). Beside the words stands what they mean, `3 May` and `--05-03`: so the same day has the same number however it is written, and
 * whoever moves it knows whether `04/05/2026` was in April.
 *
 * An area can move the days of a case. All of them move by the same number of weeks, back in time and different for each case, so that a Monday stays a Monday
 * and seven days stay seven. How far is kept with the values of the case, encrypted like them, and goes with them.
 */
import { numberOfPerson, personOf } from '../persons.ts'
import { type HowRead, daysIn, howRead, meaningOf, movedForModel, movedWords, withYear, type WrittenDays, yearsOf } from './moved.ts'

/** Between the words and what they mean. No text has this sign. */
const BETWEEN = '\u001F'

export const keptDay = (words: string, meaning: string): string => `${words}${BETWEEN}${meaning}`
/** The words of a day as the case keeps it. */
const wordsOfKept = (kept: string): string => kept.split(BETWEEN, 1)[0]!
/** What stood in the text, of a value of any kind as the case keeps it. */
export const givenOf = (kind: string, kept: string): string => (kind === 'date' ? wordsOfKept(kept) : kept)
const meaningOfKept = (kept: string): string => kept.slice(wordsOfKept(kept).length + 1)
/** By what the same value is found again: what it means and how it is written. */
export const keyOfDay = (kept: string): string => `${meaningOfKept(kept)} ${wordsOfKept(kept).toLowerCase().replace(/\s+/g, ' ')}`

/** The year of a day without one, where nobody says another: most of what people write is about the days around them. */
export const thisYear = (): number => new Date().getUTCFullYear()

/** A day as it stood in a text, as its case keeps it, and what a model may read of it. Words that nobody can read as a day are kept as they are. */
export interface DayToHide {
  kept: string
  /** `year`: the year alone. A number: another day, so many days later. Null: nothing. */
  shown(as: 'year' | number): string | null
}
export function dayToHide(words: string, how: HowRead): DayToHide {
  const read = daysIn(words, how)
  return {
    kept: read ? keptDay(words, meaningOf(read, how.year)) : words,
    shown: (as) => (read === null ? null : as === 'year' ? yearsOf(read) || null : movedForModel(read, as, how.year)),
  }
}

/** How the days of each of these texts are read. `all`: the days of every text that is looked at together: they say whether 04/05 is in April where one text does not. */
export function howInTexts(all: readonly string[]): (ofText: readonly string[]) => HowRead {
  const { monthFirst } = howRead(all, false)
  return (ofText) => {
    const how = howRead(ofText, monthFirst)
    return { ...how, year: how.year ?? thisYear() }
  }
}

/** The first and the last day that a value means, as days of the calendar. Of a month its middle. Empty: nobody can say. */
export const daysOfKept = (kept: string): number[] => daysOfMeaning(meaningOfKept(kept))
export const daysOfMeaning = (meaning: string): number[] => meaning.split('..').flatMap((one) => dayOfCalendar(one) ?? [])
/** `2026-05-03` as the days since the beginning of 1970. */
function dayOfCalendar(meaning: string): number | null {
  const at = Date.parse(meaning.length === 7 ? `${meaning}-15` : meaning)
  return Number.isNaN(at) ? null : at / 86_400_000
}

/** Gives numbers to the days of a case, one after the other: the same day keeps its number, and each way to write it is a spelling, as with the names of a person. */
export class Days {
  private readonly days = new Map<string, { day: number; spellings: number }>()

  constructor(
    /** `value`: null when the key that opens it is not here. */
    known: ReadonlyArray<{ number: number; value: string | null }>,
    private last: number,
  ) {
    for (const { number, value } of known) {
      const { person: day, spelling } = personOf(number)
      this.last = Math.max(this.last, day)
      const meaning = value === null ? '' : meaningOfKept(value)
      const before = this.days.get(meaning)
      if (meaning !== '' && (!before || before.spellings < spelling)) this.days.set(meaning, { day, spellings: spelling })
    }
  }

  numberFor(value: string): { number: number; last: number } {
    const meaning = meaningOfKept(value)
    const known = meaning === '' ? undefined : this.days.get(meaning)
    const one = known && known.spellings < MOST_SPELLINGS ? { day: known.day, spellings: known.spellings + 1 } : { day: ++this.last, spellings: 1 }
    if (meaning !== '') this.days.set(meaning, one)
    return { number: numberOfPerson(one.day, one.spellings), last: this.last }
  }
}
const MOST_SPELLINGS = 999

// ── moved ───────────────────────────────────────────────────────────────────

const WEEK = 7
/** While a run is recorded, and when its recording is played (ADK-3): what a model answered then has to say the same day now. Only in development. */
export const MOVE_OF_RECORDINGS = -WEEK * 26
/** By how many days those of a new case move: 3 to 104 weeks, back in time. With 2 weeks, "June 1959" would stay as it is. */
export function newMove(): number {
  let number = 256
  while (number >= 204) number = crypto.getRandomValues(new Uint8Array(1))[0]!
  return -WEEK * (3 + (number % 102))
}

/** `2026-05-03` for the words of one whole day. Null: they say none, or can mean two, as `04/05/2026` does. */
export function isoDay(words: string): string | null {
  const [one, other] = [false, true].map((monthFirst) => daysIn(words, { monthFirst, year: null })).map((read) => read && meaningOf(read, null))
  return one && one === other && /^\d{4}-\d{2}-\d{2}$/.test(one) ? one : null
}

const yearIn = (meaning: string): number | null => (/^\d{4}/.test(meaning) ? Number(meaning.slice(0, 4)) : null)
/** The days of a value as they were read when it was hidden. */
const readAgain = (kept: string): { read: WrittenDays; year: number | null } | null => {
  const [words, meaning] = [wordsOfKept(kept), meaningOfKept(kept)]
  if (meaning === '') return null
  const year = yearIn(meaning)
  for (const monthFirst of [false, true]) {
    const read = daysIn(words, { monthFirst, year })
    if (read && meaningOf(read, year) === meaning) return { read, year }
  }
  return null
}

/** What a model reads in the place of a day: `12 April 2026`. Null: nobody can say. */
export function shownOfKept(kept: string, by: number): string | null {
  const again = readAgain(kept)
  return again && movedForModel(again.read, by, again.year)
}

/** The sign of a day that a model has worked out from those it was given. Its number is 0, and `0.2` where the month stands first: `[date 0 kfzqt 5 May 2026]`. */
export const numberOfWorkedOut = (monthFirst: boolean): number => (monthFirst ? 1 : 0)
export const isWorkedOut = (number: number): boolean => number <= 1
/**
 * The words of a day that a model has worked out, with its year where that decides which day it is: from 3 March 2027 to the same day a year later are 366 days, and
 * one year before 365. `near`: the days that the model has read, and one without a year is near them.
 */
export function withYearThatCounts(words: string, monthFirst: boolean, near: readonly number[], by: number): string {
  const read = daysIn(words, { monthFirst, year: null })
  if (!read || near.length === 0 || read.days.some(({ y }) => y !== null)) return words
  const usual = thisYear()
  const far = (year: number): number => Math.min(...daysOfMeaning(meaningOf(read, year)).flatMap((day) => near.map((other) => Math.abs(day - other))))
  const year = [usual, usual - 1, usual + 1, usual - 2, usual + 2, usual - 3].reduce((best, one) => (far(one) < far(best) ? one : best))
  return movedWords(read, -by, year) === movedWords(read, -by, usual) ? words : withYear(words, year, read.monthFirst)
}
/** The true day in the place of one that a model has worked out, in the way in which it was written. */
export function trueDay({ number, shown }: { number: number; shown?: string }, by: number): string | undefined {
  const how = { monthFirst: number === 1, year: thisYear() }
  const read = shown === undefined ? null : daysIn(shown, how)
  return read ? movedWords(read, -by, how.year) : undefined
}
