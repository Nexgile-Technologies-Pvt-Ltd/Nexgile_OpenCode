/**
 * The cells of a test set in a table (EVA-6). A spreadsheet writes many of them in another way than they came: 480.00 as 480, 007 as 7, 1-2 as 02. Jan, a day as people write it there, and a sign that its character set
 * does not have as "?". `isSameCell` knows these, so that only what a person has changed counts as changed.
 */
import { parseDay } from '../../expr/dates.ts'
import type { Json } from '../../schema/values.ts'
import { plainDay, plainNumber, type Writing } from '../past/read-cell.ts'

/** Characters of one cell. A spreadsheet takes 32,767 and loses what stands behind them. */
export const LONGEST_CELL = 30_000
/** Of a text that is longer, for people to know it by. */
const CUT = 1_000

const FORMULA = /^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/
const PLAIN_NUMBER = /^[+-]?(?:\d[\d.,]*|\.\d+)(?:e[+-]?\d+)?$/i

const plain = (value: Json | undefined): string => (value === undefined || value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value))
export const isTooLong = (value: Json | undefined): boolean => plain(value).length > LONGEST_CELL
/** The value as the text of a cell. A spreadsheet would work out what begins with "=": a sign in front of it keeps it a text. */
export function cellOf(value: Json | undefined): string {
  const text = plain(value).toWellFormed()
  const short = text.length > LONGEST_CELL ? `${text.slice(0, CUT).replace(/[\ud800-\udbff]$/, '')}…` : text
  return typeof value === 'string' && FORMULA.test(short) && !PLAIN_NUMBER.test(short) ? `'${short}` : short
}
/** What a person typed into it, without that sign. */
export const typedIn = (cell: string): string => (cell.startsWith("'") && FORMULA.test(cell.slice(1)) ? cell.slice(1) : cell)

// ── what a spreadsheet makes of a cell ───────────────────────────────────────

const WORDS: ReadonlyArray<ReadonlySet<string>> = [new Set(['true', 'wahr', 'vrai', 'verdadero', 'verdadeiro', 'vero', 'waar', 'prawda']), new Set(['false', 'falsch', 'faux', 'falso', 'onwaar', 'fałsz'])]
const LANGUAGES = ['en', 'de', 'fr', 'es', 'it', 'nl', 'pt', 'pl', 'cs', 'sv', 'da', 'nb', 'fi', 'hu', 'tr', 'ro']
let months: Map<string, number> | null = null
/** `mrz`, `mar`, `mars`: the number of the month. */
function monthOf(word: string): number | undefined {
  if (!months) {
    months = new Map()
    for (const language of LANGUAGES) {
      for (const month of ['short', 'long'] as const) {
        const format = new Intl.DateTimeFormat(language, { month, timeZone: 'UTC' })
        // what two languages share means the same in both, but for a few that nobody has beside each other in one table
        for (let at = 0; at < 12; at++) for (const name of [plainWord(format.format(Date.UTC(2026, at, 1)))]) if (!months.has(name)) months.set(name, at + 1)
      }
    }
    // as the German table writes March
    months.set('mrz', 3)
  }
  const said = plainWord(word)
  return months.get(said) ?? months.get(said.slice(0, 3))
}
const plainWord = (word: string): string => word.normalize('NFKD').replace(/[^\p{L}]/gu, '').toLowerCase()

/** The numbers of a day in the order in which they stand, a month with a name as its number. Null: this is no day. */
function numbersOfDay(text: string): number[] | null {
  const parts = text.trim().replace(/\.$/, '').split(/[\s\-/.,]+/).filter((part) => part !== '')
  if (parts.length < 2 || parts.length > 3) return null
  const numbers = parts.map((part) => (/^\d{1,4}$/.test(part) ? Number(part) : (monthOf(part) ?? NaN)))
  return numbers.some(Number.isNaN) ? null : numbers
}

const LOOKS_LIKE_A_DAY = /^\s*(?:\d{1,4}\s*[-/.]\s*(?:\d{1,2}|\p{L}{3,9})(?:\s*[-/.]\s*\d{1,4})?|\p{L}{3,9}[\s-]?\d{1,4}|\d{1,2}[.\s]*\p{L}{3,9})\s*$/u

/** `1-2` came back as `02. Jan`, or `3/4/26` as `04.03.2026`: the same numbers, in the order of that country, and perhaps with the year of today. */
function isSameDay(was: string, now: string): boolean {
  const day = parseDay(was)
  if (day !== null) return (['ymd', 'dmy', 'mdy'] as const).some((days) => plainDay(now, { days }) === was) || isDayWith(was, now)
  if (!LOOKS_LIKE_A_DAY.test(was)) return false
  const [before, after] = [numbersOfDay(was.replace(/(\p{L})(\d)/gu, '$1 $2')), numbersOfDay(now)]
  if (!before || !after) return false
  const short = (number: number) => (number > 99 ? number % 100 : number)
  const left = after.map(short)
  for (const number of before.map(short)) {
    const at = left.indexOf(number)
    if (at < 0) return false
    left.splice(at, 1)
  }
  // more than was there can only be a year or the first of a month
  return left.length === 0 || (before.length === 2 && left.length === 1)
}
/** `31. Dez 26` for a day that was written whole. */
function isDayWith(was: string, now: string): boolean {
  const found = numbersOfDay(now)
  const [year, month, day] = was.split('-').map(Number) as [number, number, number]
  return found?.length === 3 && [year, year % 100].some((one) => [[day, month, one], [month, day, one], [one, month, day]].some((order) => order.every((number, at) => number === found[at])))
}

interface Figure { digits: string; exponent: number; isMinus: boolean }
/** `480.50` as 4805 and -1: the same for each way to write a number. */
function figureOf(text: string): Figure | null {
  const found = /^([+-]?)(\d+)(?:\.(\d+))?(?:e([+-]?\d{1,4}))?$/i.exec(text)
  if (!found) return null
  const [, sign, whole, rest = '', power = '0'] = found
  const all = `${whole}${rest}`.replace(/^0+/, '')
  const digits = all.replace(/0+$/, '')
  return { digits, exponent: digits === '' ? 0 : Number(power) - rest.length + (all.length - digits.length), isMinus: sign === '-' && digits !== '' }
}
/** Of these digits a spreadsheet keeps, and it shows six of a long number. */
const KEPT = 15
function isSameNumber(was: string, now: string): boolean {
  const before = figureOf(was.trim().replace(/^\.(?=\d)/, '0.'))
  if (!before) return false
  const text = now.trim().replace(/\s?[%€$£]$/u, '')
  // 1,23457E+18
  const powers = /^([+-]?\d)(?:[.,](\d+))?E([+-]?\d+)$/i.exec(text)
  if (powers) {
    const shown = figureOf(`${powers[1]}${powers[2] ? `.${powers[2]}` : ''}e${powers[3]}`)!
    const { digits, isLonger } = rounded(before.digits, 1 + (powers[2]?.length ?? 0))
    return shown.isMinus === before.isMinus && sizeOf(before) + (isLonger ? 1 : 0) === sizeOf(shown) && digits === shown.digits
  }
  return (['.', ','] as const).some((decimal) => {
    const read = plainNumber(text, { decimal })
    const after = read === null ? null : figureOf(read)
    if (!after || after.isMinus !== before.isMinus) return false
    if (after.digits === before.digits) return after.exponent === before.exponent || after.digits === ''
    return before.digits.length > KEPT && sizeOf(before) === sizeOf(after) && before.digits.slice(0, KEPT).replace(/0+$/, '') === after.digits
  })
}
/** How many digits stand before the point. */
const sizeOf = ({ digits, exponent }: Figure): number => digits.length + exponent
/** `isLonger`: 999 became 1000. */
function rounded(digits: string, places: number): { digits: string; isLonger: boolean } {
  if (digits.length <= places) return { digits, isLonger: false }
  const kept = String(BigInt(digits.slice(0, places)) + (Number(digits[places]) >= 5 ? 1n : 0n))
  return { digits: kept.replace(/0+$/, ''), isLonger: kept.length > places }
}

const TIME = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/
const timeOf = (text: string): string | null => {
  const [, hours, minutes, seconds = '00'] = TIME.exec(text.trim()) ?? []
  return hours === undefined ? null : `${Number(hours)}:${minutes}:${seconds}`
}

let western: Set<string> | null = null
/** The signs of the character set in which Excel writes "CSV" where people read Latin letters. */
const isWestern = (sign: string): boolean => {
  western ??= new Set([...new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 256 }, (_, at) => at))])
  return western.has(sign)
}
/** Each sign that this character set does not have came back as "?", or as "_", once for each half of it. */
function isSameButLost(was: string, now: string): boolean {
  if (!/[?_]/.test(now) || [...was].every(isWestern)) return false
  let at = 0
  for (const sign of was) {
    if (now.startsWith(sign, at)) at += sign.length
    else if (isWestern(sign)) return false
    else {
      const lost = /^[?_]{1,2}/.exec(now.slice(at, at + sign.length))
      // an accent that stands beside its letter is taken together with it
      if (!lost && !/^\p{M}/u.test(sign)) return false
      at += lost?.[0].length ?? 0
    }
  }
  return at === now.length
}

const sameLines = (text: string): string => text.replace(/\r\n?/g, '\n')

/** Whether this cell says what it said when the file was written. */
export function isSameCell(was: string, now: string): boolean {
  const [before, after] = [sameLines(was), sameLines(now)]
  if (before === after || before.trimEnd() === after.trimEnd()) return true
  if (before.trim() === '' || after.trim() === '') return false
  if (WORDS.some((words) => words.has(before.toLowerCase()) && words.has(after.trim().toLowerCase()))) return true
  const time = timeOf(before)
  return (time !== null && time === timeOf(after)) || isSameNumber(before, after) || isSameDay(before.trim(), after) || isSameButLost(before, after)
}

/** How the program wrote its numbers and days, worked out from cells whose value is known. */
export function writingOf(pairs: Iterable<readonly [was: string, now: string]>, separator: string): Writing {
  const votes = { comma: 0, point: 0, dmy: 0, mdy: 0, ymd: 0 }
  for (const [was, now] of pairs) {
    if (parseDay(was) !== null) {
      for (const days of ['ymd', 'dmy', 'mdy'] as const) if (plainDay(now, { days }) === was) votes[days]++
    } else if (/^[+-]?\d+\.\d*[1-9]\d*$/.test(was) && now.length < 40) {
      const before = JSON.stringify(figureOf(was))
      for (const [name, decimal] of [['comma', ','], ['point', '.']] as const) {
        const read = plainNumber(now.trim(), { decimal })
        if (read !== null && JSON.stringify(figureOf(read)) === before) votes[name]++
      }
    }
  }
  const isComma = votes.comma === votes.point ? separator === ';' : votes.comma > votes.point
  const [first] = (['ymd', 'dmy', 'mdy'] as const).toSorted((a, b) => votes[b] - votes[a])
  return { decimal: isComma ? ',' : '.', days: votes[first!] === 0 ? (isComma ? 'dmy' : 'ymd') : first! }
}
