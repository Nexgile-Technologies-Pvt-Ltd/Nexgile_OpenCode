/**
 * How many working days lie between two days, in the questions and the numbers of a company (docs/agents/questions.md, "How many working days"). Which days those are, a word of its map says once: the
 * days of the week, the public holidays of a place, and the days on which the company is closed.
 *
 * Each day has a number of its own: how many working days there are from a Monday long ago up to this day, and with it. What lies between two days is the one number less the other, so each source works
 * out the numbers of its own days, and no line has to go through a calendar.
 */
import { parseDay } from '../expr/dates.ts'
import { holidaysOf, isHolidayPlace } from '../holidays/index.ts'
import type { MapWord } from '../schema/words.ts'
import { WEEKDAYS, type Weekday } from '../work-times/index.ts'

export interface WorkingDays {
  week: readonly Weekday[]
  /** A place such as `de-be`. Null: public holidays are days like all others. */
  holidays: string | null
  /** Days on which the company is closed, whatever day of the week it is. */
  closed: readonly string[]
}
/** What counts where nobody has said anything. */
export const USUAL_DAYS: WorkingDays = { week: ['mon', 'tue', 'wed', 'thu', 'fri'], holidays: null, closed: [] }

/** A word of the map that says on which days people work. */
export interface SaidDays extends WorkingDays {
  /** Of the word. */
  id: string
  title: string
  /** Nobody has approved it yet: it counts for whoever names it, and where nothing else is said. */
  isDraft?: true
}
/** What a word of the map says, with what counts where it says nothing. */
export const daysOfWord = ({ week, holidays, days_off: closed }: NonNullable<MapWord['working_days']>): WorkingDays => ({ week: week ?? USUAL_DAYS.week, holidays: holidays ?? null, closed: closed ?? [] })
/** What the words of a map say of the days on which people work. */
export const workingDaysSaid = (words: Readonly<Record<string, Pick<MapWord, 'title' | 'working_days'>>>, isInUse: (id: string) => boolean): SaidDays[] =>
  Object.entries(words).flatMap(([id, { title, working_days: days }]) => (days && isInUse(id) ? [{ id, title, ...daysOfWord(days) }] : []))
/** Of a map that is still being written: what a draft says counts too, and what somebody stopped does not. */
export const workingDaysIn = (words: Readonly<Record<string, Pick<MapWord, 'title' | 'working_days' | 'state'>>>): SaidDays[] =>
  workingDaysSaid(words, (id) => words[id]!.state !== 'outdated').map((one) => (words[one.id]!.state === 'approved' ? one : { ...one, isDraft: true }))
const same = (title: string): string => title.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()
/**
 * The days that count: those of the word with this title, or those that all words say where none is named. `of` is null where nobody has said anything, and Monday to Friday count then. Null: no word has
 * this title, or none is named and two words say different things.
 */
export function daysCounted(said: readonly SaidDays[], named: string | null): { days: WorkingDays; of: SaidDays | null } | null {
  const approved = said.filter(({ isDraft }) => !isDraft)
  const counting = approved.length > 0 ? approved : said
  const [first] = counting
  if (named !== null) { const one = said.find(({ title }) => same(title) === same(named)); return one ? { days: one, of: one } : null }
  if (first === undefined) return { days: USUAL_DAYS, of: null }
  return counting.every((one) => writeWorkingDays(one) === writeWorkingDays(first)) ? { days: first, of: first } : null
}

/** A Monday. All of these numbers count from it. */
const FIRST = parseDay('1900-01-01')!
/** For these years the public holidays are left out. */
export const HOLIDAY_YEARS = { first: 2000, last: 2040 } as const

/** The days as one text, as they stand in a tree: `mon tue wed thu fri; de-be; 2026-12-24 2026-12-31`. */
export const writeWorkingDays = ({ week, holidays, closed }: WorkingDays): string =>
  `${WEEKDAYS.filter((one) => week.includes(one)).join(' ')}; ${holidays ?? '-'}; ${closed.length === 0 ? '-' : [...new Set(closed)].sort().join(' ')}`

/** The same, in the way in which a program counts by it. */
export interface CountedDays {
  /** How many of the days of a week, from Monday up to this one and with it, are working days: seven numbers. */
  upTo: readonly number[]
  /** The days that would be working days and are none, in their order. */
  free: readonly string[]
}
const known = new Map<string, CountedDays>()

/** Reads what `writeWorkingDays` has written. */
export function countedDays(text: string): CountedDays {
  const before = known.get(text)
  if (before) return before
  const [week = '', place = '', closed = ''] = text.split('; ')
  const days = new Set(week.split(' '))
  if (days.size === 0 || [...days].some((one) => !(WEEKDAYS as readonly string[]).includes(one)) || (place !== '-' && !isHolidayPlace(place))) throw new Error('These are no working days.')
  let count = 0
  const upTo = WEEKDAYS.map((one) => (count += days.has(one) ? 1 : 0))
  const years = place === '-' ? [] : Array.from({ length: HOLIDAY_YEARS.last - HOLIDAY_YEARS.first + 1 }, (_, at) => HOLIDAY_YEARS.first + at)
  const all = new Set([...years.flatMap((year) => holidaysOf(place, year)), ...(closed === '-' ? [] : closed.split(' '))])
  const made: CountedDays = { upTo, free: [...all].filter((day) => days.has(WEEKDAYS[weekdayOf(parseDay(day)!)]!)).sort() }
  known.set(text, made)
  if (known.size > 50) known.delete(known.keys().next().value!)
  return made
}
/** 0 is Monday. */
const weekdayOf = (day: number): number => (((day - FIRST) % 7) + 7) % 7

/** The number of a working day. Of a day that is none it is the number of the last one before it. */
export function numberOfWorkingDay(text: string, day: string): number {
  const { upTo, free } = countedDays(text)
  const at = parseDay(day)!
  const weekday = weekdayOf(at)
  return ((at - weekday - FIRST) / 7) * upTo[6]! + upTo[weekday]! - countTo(free, day)
}
/** How many of these days there are up to this one, and with it. */
function countTo(days: readonly string[], day: string): number {
  let [low, high] = [0, days.length]
  while (low < high) {
    const middle = (low + high) >> 1
    if (days[middle]! <= day) low = middle + 1
    else high = middle
  }
  return low
}
