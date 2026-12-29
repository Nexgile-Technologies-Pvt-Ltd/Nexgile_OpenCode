/**
 * Days as people and programs write them into a table: `2026-03-14`, `14.03.2026`, `3/14/26`, `14 March 2026`, `14-MAR-26`, each with a time or without
 * one. `03/04/2026` is April in London and March in New York: a value says what it is sure of, and the column decides about the others.
 */
import { MAX_DAY, MIN_DAY, parseDay } from '../expr/dates.ts'
import { namesOf } from '../expr/languages.ts'
import { momentOf, writeMoment } from '../expr/zones.ts'

export type DayOrder = 'day_first' | 'month_first'

export interface WrittenDay {
  year: number
  /** In the order in which they stand there, when nobody can know which is which. */
  numbers: [first: number, second: number]
  /** The order that this value alone says. Null: it could be both. */
  order: DayOrder | null
  /** `14:30:00`. Null: a day alone. */
  time: string | null
  /** `Z` or `+01:00`, when it stands there. */
  offset: string | null
}

const TIME = '(?:(?:T|,?\\s+)(\\d{1,2}):(\\d{2})(?::(\\d{2})(?:[.,]\\d{1,9})?)?\\s*([AaPp])?\\.?(?:[Mm]\\.?)?\\s*(Z|[+-]\\d{2}:?\\d{2})?)?'
const YEAR_FIRST = new RegExp(`^(\\d{4})([-/.])(\\d{1,2})\\2(\\d{1,2})${TIME}$`)
const YEAR_LAST = new RegExp(`^(\\d{1,2})([-/.])\\s?(\\d{1,2})\\2\\s?(\\d{4}|\\d{2})${TIME}$`)
const DAY_AND_NAME = new RegExp(`^(\\d{1,2})[.\\s-]\\s?-?([\\p{L}]{3,12})[.\\s-]{1,2}(\\d{4}|\\d{2})${TIME}$`, 'u')
const NAME_AND_DAY = new RegExp(`^([\\p{L}]{3,12})\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})${TIME}$`, 'u')

const bare = (word: string): string => word.toLowerCase().replace(/\.$/, '')
let months: Map<string, number> | null = null
function monthOf(word: string): number | null {
  months ??= new Map(['en', 'de', 'de-AT'].flatMap((language) => (['months', 'short months'] as const).flatMap((list) => namesOf(language, list).map((name, index) => [bare(name), index + 1] as const))).concat([['sept', 9], ['mrz', 3], ['maerz', 3], ['okt', 10]]))
  return months.get(bare(word)) ?? null
}

/** Whoever writes two digits means one of the hundred years around today: `69` is 2069, and `70` is 1970. */
const yearOf = (text: string): number => (text.length === 4 ? Number(text) : Number(text) + (Number(text) < 70 ? 2000 : 1900))

/** Null: this is no day, by its form. Whether there is such a day in the calendar says `writtenDay`. */
export function dayIn(text: string): WrittenDay | null {
  const written = text.trim()
  if (written.length < 6 || written.length > 45 || !/\d/.test(written)) return null
  const timed = (from: readonly (string | undefined)[]): Pick<WrittenDay, 'time' | 'offset'> | null => {
    const [hour, minute, second = '00', half, offset] = from
    if (hour === undefined) return { time: null, offset: null }
    const isLate = half?.toLowerCase() === 'p'
    if (half !== undefined && (Number(hour) < 1 || Number(hour) > 12)) return null
    const hours = half === undefined ? Number(hour) : (Number(hour) % 12) + (isLate ? 12 : 0)
    if (hours > 23 || Number(minute) > 59 || Number(second) > 59) return null
    return { time: `${String(hours).padStart(2, '0')}:${minute}:${second}`, offset: offset === undefined ? null : offset === 'Z' || offset.includes(':') ? offset : `${offset.slice(0, 3)}:${offset.slice(3)}` }
  }
  const made = (year: number, numbers: [number, number], order: DayOrder | null, rest: readonly (string | undefined)[]): WrittenDay | null => {
    const time = timed(rest)
    return time && { year, numbers, order, ...time }
  }
  const [iso, last, named, american] = [YEAR_FIRST.exec(written), YEAR_LAST.exec(written), DAY_AND_NAME.exec(written), NAME_AND_DAY.exec(written)]
  if (iso) return made(Number(iso[1]), [Number(iso[4]), Number(iso[3])], 'day_first', iso.slice(5))
  if (last) {
    const numbers: [number, number] = [Number(last[1]), Number(last[3])]
    // with points nobody writes the month first
    const order = last[2] === '.' || numbers[0] > 12 ? 'day_first' : numbers[1] > 12 ? 'month_first' : null
    return made(yearOf(last[4]!), numbers, order, last.slice(5))
  }
  const month = named ? monthOf(named[2]!) : american ? monthOf(american[1]!) : null
  if (month === null) return null
  return named ? made(yearOf(named[3]!), [Number(named[1]), month], 'day_first', named.slice(4)) : made(Number(american![3]), [Number(american![2]), month], 'day_first', american!.slice(4))
}

/** `2026-03-14`, or null when the calendar has no such day. */
export function writtenDay({ year, numbers, order }: WrittenDay, otherwise: DayOrder): string | null {
  const [day, month] = (order ?? otherwise) === 'day_first' ? numbers : [numbers[1], numbers[0]]
  const text = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  const at = parseDay(text)
  return at === null || at < MIN_DAY || at > MAX_DAY ? null : text
}

/** A day with a time, as a moment: by its own offset, or by the clock of the table. A day alone is its midnight. */
export function writtenMoment(day: string, time: string | null, offset: string | null, zone: string): string | null {
  if (offset !== null) return `${day}T${time ?? '00:00:00'}${offset}`
  const [hour = 0, minute = 0, second = 0] = (time ?? '00:00:00').split(':').map(Number)
  // an hour that the clocks leave out in spring is counted from the hour before
  return writeMoment(momentOf({ day: parseDay(day)!, time: BigInt(hour * 3600 + minute * 60 + second) * 1_000_000_000n }, zone).moment, zone)
}
