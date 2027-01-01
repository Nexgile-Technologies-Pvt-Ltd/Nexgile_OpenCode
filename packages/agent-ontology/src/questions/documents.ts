/**
 * The values of documents as expressions of MongoDB (KNW-6, docs/agents/questions.md). In a table a column has one sort, and here each document says for itself what
 * it holds: a number in one and a text in the next, a day as a text, a list where the others have one value. So every field that a question needs is read by what the
 * map says about it, once, and what is no such value is nothing. After that a condition has nothing left to be careful about, and an operator never fails.
 *
 * Nothing here is a text of a question: those stand in a `Beside`, which is a value for the database and never a field, an operator or a step.
 */
import { FAR } from './clock.ts'

/** A value that is handed over as a value of the database: `at` is its place among the texts of the question. */
export class Beside {
  constructor(
    /**
     * `moment`: a time in UTC, as JSON has it. `about`: a number with 64 bits, for a comparison that only has to be close. `begins`: everything that begins as this text does, in big and small letters,
     * as a list of patterns (`beginningsOf`).
     */
    readonly kind: 'text' | 'number' | 'about' | 'moment' | 'id' | 'uuid' | 'pattern' | 'begins',
    readonly text: string,
    readonly at: number | null = null,
  ) {}
}
/** An expression, or a part of a step. */
export type Part = string | number | boolean | null | Beside | Part[] | { [name: string]: Part }

export const number = (text: string): Beside => new Beside('number', text)
/** `2027-03-31 22:00:00` in UTC. */
export const moment = (time: string): Beside => new Beside('moment', `${time.replace(' ', 'T')}.000Z`)
export const dayAt = (day: string): Beside => moment(`${day} 00:00:00`)

export const NUMBERS = ['int', 'long', 'double', 'decimal']
const typeOf = (of: Part): Part => ({ $type: of })
const isOneOf = (of: Part, types: string[]): Part => ({ $in: [typeOf(of), types] })
const isSort = (of: Part, type: string): Part => ({ $eq: [typeOf(of), type] })
export const converted = (of: Part, to: string): Part => ({ $convert: { input: of, to, onError: null, onNull: null } })
export const named = (name: string, of: Part, inside: (value: string) => Part): Part => ({ $let: { vars: { [name]: of }, in: inside(`$$${name}`) } })
export const chosen = (when: Part, then: Part, otherwise: Part = null): Part => ({ $cond: [when, then, otherwise] })

/** The largest number that MongoDB has. What is no number, and one without an end, lies outside of it. */
const [LEAST, MOST] = [number('-9.999999999999999999999999999999999E+6144'), number('9.999999999999999999999999999999999E+6144')]

/** Whether a text is written so. Of what is no text it is false. */
const isWritten = (path: string, how: string): Part => ({ $and: [isSort(path, 'string'), { $regexMatch: { input: chosen(isSort(path, 'string'), path), regex: how } }] })
/** `1204.50`, `-3`, `1.2e5`. */
export const WRITTEN_NUMBER = '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?$'
/**
 * Another sort of the same value. Only a text that is written so is handed over: a text that turns out to be none costs the database a hundred times as much, which adds
 * up to seconds in a large collection.
 */
export const readAs = (path: string, to: 'decimal' | 'double' | 'objectId'): Part => chosen(isWritten(path, to === 'objectId' ? '^[0-9a-fA-F]{24}$' : WRITTEN_NUMBER), converted(path, to))

/** What people take for a number, also where a program has written it as a text: `1204.50`. */
export const numberIn = (path: string): Part => named('n', chosen(isOneOf(path, NUMBERS), converted(path, 'decimal'), readAs(path, 'decimal')), (value) => chosen({ $and: [{ $gte: [value, LEAST] }, { $lte: [value, MOST] }] }, value))

const letters = (value: string): Part => chosen({ $eq: [{ $trim: { input: value } }, ''] }, null, value)
/** What can be written in one way, besides a text itself. */
export const WRITABLE = [...NUMBERS, 'objectId', 'date', 'bool']
/**
 * Every value that can be written in one way. A text without a letter is nothing. `mayBeBinary`: some of them are a UUID, which stays as it is until it is written into an
 * answer. The sort is asked for first: from MongoDB 8 on, a whole document, a list and a pattern become a text too, and something binary ends the question with an error.
 */
export const textIn = (path: string, mayBeBinary: boolean): Part =>
  named('s', chosen(isOneOf(path, mayBeBinary ? ['string', 'binData'] : ['string']), path, chosen(isOneOf(path, WRITABLE), converted(path, 'string'))), (value) =>
    mayBeBinary ? chosen(isSort(value, 'binData'), value, letters(value)) : letters(value))

/** A number means yes as it does in a table: everything but zero. */
export const flagIn = (path: string): Part => ({ $switch: { branches: [{ case: isSort(path, 'bool'), then: path }, { case: isOneOf(path, NUMBERS), then: { $ne: [path, 0] } }], default: null } })

/** How a time or a day has to begin that somebody has written as a text. Others, such as 03.04.2027, can be read in two ways, so nobody reads them. */
const WRITTEN_DAY = '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
const isWrittenDay = (path: string): Part => isWritten(path, WRITTEN_DAY)

/**
 * What is worked out of a time, except on the last day there is and on the first one, and beyond them. They stand for "without an end" and for "nobody has filled it in", so they are the same day by every
 * clock, and the database writes no year after 9999. `of`: a time or nothing, which comes before every time.
 */
export const withinTime = (of: Part, last: (time: string) => Part, first: (time: string) => Part, others: (time: string) => Part): Part => named('w', of, (time) => ({
  $switch: {
    branches: [
      { case: { $gte: [time, dayAt(FAR.last)] }, then: last(time) },
      { case: { $gte: [time, dayAt(FAR.second)] }, then: others(time) },
      { case: isSort(time, 'date'), then: first(time) },
    ],
    default: null,
  },
}))
/** The day of a time by a clock, as its midnight in UTC. */
export const dayOf = (of: Part, zone: string): Part => withinTime(of, () => dayAt(FAR.last), () => dayAt(FAR.first), (time) =>
  named('p', { $dateToParts: { date: time, timezone: zone } }, (parts) => ({ $dateFromParts: { year: `${parts}.year`, month: `${parts}.month`, day: `${parts}.day` } })))

/** `20261104`, as a text or as a whole number, and the text of it. Everything else is no value. */
const digitsIn = (path: string): Part =>
  named('n', chosen(isOneOf(path, NUMBERS), converted(path, 'long')), (whole) =>
    chosen({ $and: [{ $gte: [whole, 10_000_101] }, { $lte: [whole, 99_991_231] }, { $eq: [whole, path] }] }, converted(whole, 'string'), chosen(isWritten(path, '^[1-9][0-9]{7}$'), path)))

/** A day without a clock, as its midnight in UTC. `zone`: by which clock the database keeps a day that it has as a time. `isInDigits`: the map says that it stands there as `20261104`. */
export const dayIn = (path: string, zone: string, isInDigits = false): Part => ({
  $switch: {
    branches: [
      { case: isSort(path, 'date'), then: dayOf(path, zone) },
      { case: isWrittenDay(path), then: { $dateFromString: { dateString: { $substrBytes: [path, 0, 10] }, format: '%Y-%m-%d', onError: null, onNull: null } } },
    ],
    default: isInDigits ? { $dateFromString: { dateString: digitsIn(path), format: '%Y%m%d', onError: null, onNull: null } } : null,
  },
})
/** A time. `zone`: the clock of a text that does not say one. */
export const momentIn = (path: string, zone: string): Part => {
  const read = (more: { [name: string]: Part } = {}): Part => ({ $dateFromString: { dateString: path, ...more, onError: null, onNull: null } })
  return {
    $switch: {
      branches: [
        { case: isSort(path, 'date'), then: path },
        { case: isSort(path, 'timestamp'), then: converted(path, 'date') },
        // the first one is refused for a text that names a clock itself
        { case: isWrittenDay(path), then: zone === 'UTC' ? read() : { $ifNull: [read({ timezone: zone }), read()] } },
      ],
      default: null,
    },
  }
}

const DAY_MS = 86_400_000
/** Whole days between two midnights in UTC. */
export const daysFrom = (from: Part, to: Part): Part => ({ $toLong: { $divide: [{ $subtract: [to, from] }, DAY_MS] } })

/** Two are the same only when both of them are something. */
export const isThere = (of: Part): Part => ({ $ne: [of, null] })
export const allOf = (parts: Part[]): Part => (parts.length === 1 ? parts[0]! : { $and: parts })
export const divided = (left: Part, right: Part): Part => named('d', right, (value) => chosen({ $in: [value, [null, 0]] }, null, { $divide: [left, value] }))

/** A text in which no sign means anything but itself, for a comparison in which big and small letters are the same. */
export const patternOf = (text: string): string => text.replace(/[^\p{L}\p{N}]/gu, (sign) => (sign.charCodeAt(0) < 128 ? (sign >= ' ' ? `\\${sign}` : `\\x{${sign.charCodeAt(0).toString(16)}}`) : sign))

/** With so many of them an index is read at 64 places, which is as good as at one. */
const MOST_BEGINNINGS = 64
/** Signs that are the same letter for a pattern in which capitals do not count, beside the two of a keyboard: the sign for Kelvin, and the long s. */
const ALSO: Readonly<Record<string, string>> = { k: '\u212a', s: '\u017f' }
/**
 * The patterns of everything that begins as this text does, whatever letters are big: `^mi`, `^Mi`, `^mI`, `^MI`. The database finds each of them in an index by its beginning, and for one pattern in which
 * capitals do not count it goes through the whole index. They end where they would be too many, or at a letter that is on no keyboard, so they may let too many through and never too few.
 */
export function beginningsOf(text: string): string[] {
  let all = ['']
  for (const sign of text) {
    if (/[^\x20-\x7e]/.test(sign)) break
    const small = sign.toLowerCase()
    const forms = small === sign.toUpperCase() ? [sign] : [small, small.toUpperCase(), ...(ALSO[small] ?? '')]
    if (all.length * forms.length > MOST_BEGINNINGS) break
    all = all.flatMap((begin) => forms.map((form) => begin + form))
  }
  return all.map((begin) => `^${patternOf(begin)}`)
}

/** A path of the map in its parts: `lines[].sku` lies in the list `lines`, of which each item has a `sku`. */
export const withoutLists = (path: string): string => path.replaceAll('[]', '')
/** Each list on the way, from the outside: `lines[]`, `lines[].parts[]`. */
export const listsIn = (path: string): string[] => [...path.matchAll(/\[\](?=\.|$)/g)].map(({ index }) => path.slice(0, index + 2))
