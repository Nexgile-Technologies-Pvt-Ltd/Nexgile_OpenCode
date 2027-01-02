/** Makes a value of a package out of the cell of a table: an amount, a day, yes or no, one of a few words. */
import { startOf } from '../../cut/index.ts'
import { parseDay } from '../../expr/dates.ts'
import type { DataSchema } from '../../schema/data.ts'
import type { Json } from '../../schema/values.ts'
import { asSeen } from '../../signs/index.ts'
import type { UnusableCode } from './read-file.ts'

/** How the file writes numbers and days. A person confirms it, because 1.234 and 03/04/2026 are two things each. */
export interface Writing {
  /** What stands before the cents. */
  decimal: '.' | ','
  /** The order of day, month and year. */
  days: 'ymd' | 'dmy' | 'mdy'
}

export type CellValue = { value: Json | undefined } | { code: UnusableCode; message: string }

const wrong = (code: UnusableCode, message: string): CellValue => ({ code, message })
const shown = (text: string): string => `"${text.length > 40 ? `${startOf(text, 40)}…` : text}"`

/** `=A1*2`, `=HYPERLINK(…)`, `@SUM(…)`, `+cmd|…`. A phone number, an amount and a list with dashes are none. */
const FORMULA = /^(?:=|[@+-][\p{L}_.]+ ?[(|!])/u
/** What a spreadsheet shows in place of a value, also in German, French and Spanish. */
const SHEET_ERROR = /^#(?:N\/?A|NV|REF!|BEZUG!|VALUE!|WERT!|VALEUR!|¡VALOR!|DIV\/0!|NAME\?|NUM!|ZAHL!|NULL!|SPILL!|CALC!)$/
/** `="00123"`: how a spreadsheet keeps the zeros at the start. */
const KEPT_TEXT = /^="([^"]*)"$/

/** The text of a cell, or why it is none. Nothing here ever works a formula out. */
export function textOf(cell: string): { text: string } | { code: UnusableCode; message: string } {
  const text = KEPT_TEXT.exec(cell)?.[1] ?? cell
  if (text === cell && FORMULA.test(cell.trimStart())) return { code: 'formula', message: 'This cell holds a formula and not its value. Save the table with its values.' }
  if (SHEET_ERROR.test(cell.trim())) return { code: 'formula', message: `This cell holds ${cell.trim()}, an error of a spreadsheet.` }
  return { text }
}

const YES = new Set(['true', 'yes', 'y', 'ja', 'j', 'oui', 'si', 'sí', 'sim', 'wahr', 'vrai', '1', 'x'])
const NO = new Set(['false', 'no', 'n', 'nein', 'non', 'não', 'falsch', 'faux', '0', '-'])

/** `undefined`: the cell is empty. */
export function readCell(cell: Json | undefined, schema: DataSchema, writing: Writing): CellValue {
  if (cell === undefined || cell === null) return { value: undefined }
  if (typeof cell !== 'string') return fromJson(cell, schema)
  const read = textOf(cell)
  if (!('text' in read)) return read
  // signs that nobody sees are no part of a number, a day or a word of a list. A free text stays as the file has it.
  const text = asSeen(read.text).trim()
  // what a program puts around numbers so that they stand right beside Hebrew or Arabic
  const figures = text.replace(DIRECTION, '').trim()
  if (text === '') return { value: undefined }
  switch (schema.type) {
    case 'boolean': {
      const word = text.toLowerCase()
      return YES.has(word) ? { value: true } : NO.has(word) ? { value: false } : wrong('not_readable', `${shown(text)} is neither yes nor no.`)
    }
    case 'integer': {
      const number = plainNumber(figures, writing)
      return number !== null && /^-?\d+(?:\.0+)?$/.test(number) && Number.isSafeInteger(Number(number)) ? { value: Number(number) } : wrong('not_readable', `${shown(text)} is no whole number.`)
    }
    case 'string': return readText(schema.format === undefined ? text : figures, read.text, schema, writing)
    case 'array':
    case 'object':
      try {
        return { value: JSON.parse(read.text) as Json }
      } catch {
        return wrong('not_readable', `This field needs a ${schema.type === 'array' ? 'list' : 'group of fields'}, and a cell holds one value.`)
      }
  }
}

function readText(text: string, whole: string, schema: Extract<DataSchema, { type: 'string' }>, writing: Writing): CellValue {
  if (schema.enum) {
    const same = schema.enum.find((one) => one === whole) ?? schema.enum.find((one) => one.trim() === text) ?? schema.enum.find((one) => one.normalize('NFC').trim().toLowerCase() === text.toLowerCase())
    return same === undefined ? wrong('not_readable', `${shown(text)} is none of: ${schema.enum.slice(0, 10).join(', ')}. Say what it means.`) : { value: same }
  }
  if (schema.format === 'decimal') {
    const { amount, currencies } = withoutCurrency(text)
    if (currencies !== null && schema.currency !== undefined && !currencies.includes(schema.currency)) return wrong('not_readable', `${shown(text)} is in ${nameOf(currencies)}, and this field is in ${schema.currency}.`)
    const number = plainNumber(amount, writing)
    return number === null ? wrong('not_readable', `${shown(text)} is no amount in the form ${writing.decimal === ',' ? '1.234,56' : '1,234.56'}.`) : { value: number }
  }
  if (schema.format === 'date') {
    const day = plainDay(text, writing)
    return day === null ? wrong('not_readable', `${shown(text)} is no day in the form ${FORMS[writing.days]}.`) : { value: day }
  }
  if (schema.format === 'date-time') {
    const moment = plainMoment(text, writing)
    return moment === null ? wrong('not_readable', `${shown(text)} is no moment in the form ${FORMS[writing.days]} 14:30.`) : { value: moment }
  }
  // blanks inside a text may mean something, those behind it do not
  return { value: whole.trimEnd() }
}

const FORMS: Record<Writing['days'], string> = { ymd: '2026-12-31', dmy: '31.12.2026', mdy: '12/31/2026' }

/** A value of a JSON file has a type already. */
function fromJson(value: Json, schema: DataSchema): CellValue {
  if (schema.type === 'string' && typeof value === 'number') {
    // more digits than a number of JSON can hold were lost before anybody could see them
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) return wrong('not_readable', 'This number is too long for JSON, and its last digits are lost. Write it as text.')
    const text = String(value)
    return /e/i.test(text) ? wrong('not_readable', `${text} is no amount. Write it as text.`) : { value: text }
  }
  if (schema.type === 'boolean' && (value === 0 || value === 1)) return { value: value === 1 }
  return { value }
}

/**
 * What stands beside an amount in place of the three letters, and what it can mean: a yen and a yuan have the same sign, four countries
 * write "kr", and many have a dollar. Nobody with a euro has one, so `$` still says something.
 */
const SIGNS: ReadonlyMap<string, readonly string[]> = new Map([
  ['$', 'USD ARS AUD BBD BMD BND BSD BZD CAD CLP COP CUP DOP FJD GYD HKD JMD KYD LRD MXN NAD NZD SBD SGD SRD TTD TWD UYU XCD'.split(' ')], ['us$', ['USD']], ['a$', ['AUD']], ['c$', ['CAD']], ['ca$', ['CAD']], ['nz$', ['NZD']], ['s$', ['SGD']], ['hk$', ['HKD']], ['mx$', ['MXN']], ['r$', ['BRL']],
  ['€', ['EUR']], ['euro', ['EUR']], ['£', 'GBP EGP FKP GIP LBP SDG SHP SSP SYP'.split(' ')], ['e£', ['EGP']], ['fr', ['CHF']], ['kr', ['SEK', 'NOK', 'DKK', 'ISK']], ['zł', ['PLN']], ['kč', ['CZK']], ['ft', ['HUF']], ['lei', ['RON', 'MDL']], ['лв', ['BGN']],
  ['₽', ['RUB']], ['₴', ['UAH']], ['₺', ['TRY']], ['tl', ['TRY']], ['₪', ['ILS']], ['r', ['ZAR']], ['₦', ['NGN']],
  ['₹', ['INR']], ['rs', ['INR', 'PKR', 'LKR', 'NPR']], ['¥', ['JPY', 'CNY']], ['￥', ['JPY', 'CNY']], ['円', ['JPY']], ['元', ['CNY', 'TWD']], ['₩', ['KRW']], ['₫', ['VND']], ['฿', ['THB']], ['₱', ['PHP']], ['rp', ['IDR']],
])
/** `undefined`: these letters are no currency. */
const currenciesOf = (mark: string): readonly string[] | undefined => (/^[A-Z]{3}$/.test(mark) ? [mark] : SIGNS.get(mark.toLowerCase().replace(/\.$/, '')))

/** Those of a sign, as they are said to a person: by their letters, or by the sign when it has too many of them. */
const nameOf = (currencies: readonly string[]): string => (currencies.length < 5 ? currencies.join(' or ') : ([...SIGNS].find(([, all]) => all === currencies)?.[0] ?? currencies.join(' or ')))

interface Amount {
  amount: string
  /** Those that it can be in. Null when nothing says it. */
  currencies: readonly string[] | null
}

/** `EUR 1.234,56`, `1.234,56 €`, `-$5.00 USD`, `(5,00 zł)`. What is no currency stays in the amount, which then is none. */
function withoutCurrency(text: string): Amount {
  const inside = /^\((.*)\)$/u.exec(text)
  if (inside) {
    const { amount, currencies } = withoutCurrency(inside[1]!.trim())
    return { amount: `(${amount})`, currencies }
  }
  let [amount, currencies]: [string, Amount['currencies']] = [text, null]
  const before = /^([+−-]?)\s*([^\d\s()+−-]+)\s*(?=[\d(+−-])(.*)$/u.exec(amount)
  const first = before ? currenciesOf(before[2]!) : undefined
  if (first !== undefined) [amount, currencies] = [`${before![1]}${before![3]}`, first]
  const behind = /^(.*[\d)-])\s*([^\d\s()+−-]+)$/u.exec(amount)
  const last = behind ? currenciesOf(behind[2]!) : undefined
  if (last === undefined) return { amount, currencies }
  const both = currencies?.filter((one) => last.includes(one)) ?? last
  // two that are not the same: nobody can say which one is meant
  return both.length === 0 ? { amount: text, currencies: null } : { amount: behind![1]!, currencies: both }
}

const DIRECTION = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g

/** Between thousands stands the other sign, a blank or an apostrophe, always the same one. India puts one after each two digits before them: `12,34,567.00`. */
const NUMBERS = {
  ',': /^([+-]?)(\d{1,3}(?:([.\u00a0\u202f '’])\d{3})(?:\3\d{3})*|\d+)(?:,(\d+))?$/u,
  '.': /^([+-]?)(\d{1,3}(?:([,\u00a0\u202f '’])\d{3})(?:\3\d{3})*|\d{1,2}(?:,\d{2})+,\d{3}|\d+)(?:\.(\d+))?$/u,
}

/** `1.234,56` as `1234.56`. Also `(120.00)` and `120.00-`, as accountants write what is owed. Null when a sign is in the wrong place. */
export function plainNumber(text: string, { decimal }: Pick<Writing, 'decimal'>): string | null {
  const minus = /^\((.*)\)$/.exec(text)?.[1] ?? /^(.*\d) ?-$/.exec(text)?.[1]
  const amount = (minus ?? text).replace(/^−/, '-').trim()
  const found = NUMBERS[decimal].exec(amount)
  if (!found || (minus !== undefined && found[1] !== '')) return null
  const whole = found[2]!.replace(/\D/g, '').replace(/^0+(?=\d)/, '')
  return `${minus !== undefined || found[1] === '-' ? '-' : ''}${whole}${found[4] === undefined ? '' : `.${found[4]}`}`
}

/** Three numbers, also with a blank behind the dots as `31. 12. 2026` or a Bulgarian "г." for the year, and what stands behind the day. */
const DAY = /^(\d{1,4})(?:[-/]|\.\s?)(\d{1,2})(?:[-/]|\.\s?)(\d{1,4})\.?(?:\s?г\.)?(?:(?:,?\s+|T)(\d{1,2}[:.]\d{2}.*))?$/
/** `14:30`, `14.30 Uhr`, a Bulgarian `14:30 ч.`, `2:30:00 PM`, `14:30:00.123+01`, `14:30 UTC`. */
const TIME = /^(\d{1,2})([:.])(\d{2})(?:\2(\d{2})(?:[.,]\d+)?)?(?:\s*([ap])\.?\s?m\.?|\s*(?:Uhr|ч\.?))?\s*(Z|UTC|GMT|[+-]\d{2}(?::?\d{2})?)?$/i

/** `31.12.2026` as `2026-12-31`. A year with two digits is one of this century. A time behind the day is left out. */
export function plainDay(text: string, { days }: Pick<Writing, 'days'>): string | null {
  const found = DAY.exec(text.trim())
  if (!found) return null
  const [, a, b, c] = found as unknown as [string, string, string, string]
  // four digits in front are a year, whatever the others look like
  const [year, month, date] = a.length === 4 || days === 'ymd' ? [a, b, c] : days === 'dmy' ? [c, b, a] : [c, a, b]
  if ((year.length !== 4 && year.length !== 2) || date.length > 2) return null
  const written = `${year.length === 2 ? `20${year}` : year}-${month.padStart(2, '0')}-${date.padStart(2, '0')}`
  return parseDay(written) === null ? null : written
}

/** Without a zone it is read as UTC. */
function plainMoment(text: string, writing: Writing): string | null {
  const day = plainDay(text, writing)
  const time = TIME.exec(DAY.exec(text)?.[4] ?? '')
  if (day === null || !time) return null
  const [, hour, , minute, second = '00', half, zone = 'Z'] = time as unknown as [string, string, string, string, string?, string?, string?]
  // midnight is 12:00 AM and noon 12:00 PM
  const hours = half === undefined ? Number(hour) : Number(hour) > 12 ? 24 : (Number(hour) % 12) + (half.toLowerCase() === 'p' ? 12 : 0)
  if (hours > 23 || Number(minute) > 59 || Number(second) > 59) return null
  const digits = zone.slice(1).replace(':', '').padEnd(4, '0')
  return `${day}T${String(hours).padStart(2, '0')}:${minute}:${second}${/^[+-]/.test(zone) ? `${zone[0]}${digits.slice(0, 2)}:${digits.slice(2)}` : 'Z'}`
}

/**
 * How a file most likely writes its numbers and days, for a person to confirm. `isSure` is false when no value tells: 1.234 can be two
 * amounts, and 03/04/2026 two days.
 */
export function guessWriting(cells: Iterable<Json | undefined>): Writing & { isSure: { decimal: boolean; days: boolean } } {
  const votes = { comma: 0, dot: 0, dmy: 0, mdy: 0, ymd: 0 }
  const short: ShortDay[] = []
  /** 03/04/2026: the year stands behind, and nobody knows which one is the month. */
  let either = 0
  for (const cell of cells) {
    if (typeof cell !== 'string') continue
    const text = asSeen(cell).replace(DIRECTION, '').trim()
    const day = DAY.exec(text)
    if (day) {
      const [, first, second, third] = day as unknown as ShortDay
      if (first.length === 4) votes.ymd++
      else if (third.length < 3) short.push(day as unknown as ShortDay)
      else if (Number(first) > 12 && Number(first) <= 31) votes.dmy++
      else if (Number(second) > 12 && Number(second) <= 31) votes.mdy++
      // 01.02.2027: with points between them the day comes first, in every country that writes them so
      else if (/^\d+\./.test(text)) votes.dmy++
      else either++
      continue
    }
    const { amount } = withoutCurrency(text)
    if (/,\d{1,2}[-)]?$|\.\d{3},\d|,\d{4,}$/.test(amount) && plainNumber(amount, { decimal: ',' }) !== null) votes.comma++
    else if (/\.\d{1,2}[-)]?$|,\d{3}\.\d|\.\d{4,}$/.test(amount) && plainNumber(amount, { decimal: '.' }) !== null) votes.dot++
  }
  const isYearKnown = voteOfShort(short, votes)
  const days = (['dmy', 'mdy', 'ymd'] as const).reduce((best, one) => (votes[one] > votes[best] ? one : best), 'ymd')
  return {
    decimal: votes.comma > votes.dot ? ',' : '.',
    days: votes[days] > 0 ? days : either > 0 || votes.comma > votes.dot ? 'dmy' : 'ymd',
    isSure: { decimal: votes.comma > 0 !== votes.dot > 0, days: [votes.dmy, votes.mdy, votes.ymd].filter((count) => count > 0).length === 1 && isYearKnown },
  }
}

type ShortDay = readonly [whole: string, first: string, second: string, third: string]

/**
 * Days whose year has two digits: 26/12/31 is the last day of 2026 in Japan, and the 26th of December 2031 in Spain. A file holds many
 * days and few years, so the year is where fewer different numbers stand. False when that does not tell. Beside days with a whole year it is
 * not asked: the others may be the numbers of versions.
 */
function voteOfShort(days: readonly ShortDay[], votes: { dmy: number; mdy: number; ymd: number }): boolean {
  if (days.length === 0) return true
  const [firsts, lasts] = ([1, 3] as const).map((at) => new Set(days.map((day) => Number(day[at])))) as [Set<number>, Set<number>]
  const isAlone = votes.dmy + votes.mdy + votes.ymd === 0
  const isNoDay = (one: number) => one === 0 || one > 31
  const monthFirst = days.filter(([, , second]) => Number(second) > 12).length
  const [isFirst, isLast] = [[...firsts].some(isNoDay) || firsts.size * 2 <= lasts.size, [...lasts].some(isNoDay) || lasts.size * 2 <= firsts.size || monthFirst > 0]
  if (isAlone && isFirst && !isLast) votes.ymd += days.length
  else {
    votes.mdy += monthFirst
    votes.dmy += days.filter(([, first]) => Number(first) > 12).length
  }
  return !isAlone || isFirst !== isLast
}
