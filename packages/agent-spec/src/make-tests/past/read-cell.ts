/** Makes a value of a package out of the cell of a table: an amount, a day, yes or no, one of a few words. */
import { parseDay } from '../../expr/dates.ts'
import type { DataSchema } from '../../schema/data.ts'
import type { Json } from '../../schema/values.ts'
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
const shown = (text: string): string => `"${text.length > 40 ? `${text.slice(0, 40)}…` : text}"`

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
  const text = read.text.trim()
  if (text === '') return { value: undefined }
  switch (schema.type) {
    case 'boolean': {
      const word = text.toLowerCase()
      return YES.has(word) ? { value: true } : NO.has(word) ? { value: false } : wrong('not_readable', `${shown(text)} is neither yes nor no.`)
    }
    case 'integer': {
      const number = plainNumber(text, writing)
      return number !== null && /^-?\d+(?:\.0+)?$/.test(number) && Number.isSafeInteger(Number(number)) ? { value: Number(number) } : wrong('not_readable', `${shown(text)} is no whole number.`)
    }
    case 'string': return readText(text, read.text, schema, writing)
    case 'array':
    case 'object':
      try {
        return { value: JSON.parse(text) as Json }
      } catch {
        return wrong('not_readable', `This field needs a ${schema.type === 'array' ? 'list' : 'group of fields'}, and a cell holds one value.`)
      }
  }
}

function readText(text: string, whole: string, schema: Extract<DataSchema, { type: 'string' }>, writing: Writing): CellValue {
  if (schema.enum) {
    const same = schema.enum.find((one) => one === text) ?? schema.enum.find((one) => one.toLowerCase() === text.toLowerCase())
    return same === undefined ? wrong('not_readable', `${shown(text)} is none of: ${schema.enum.slice(0, 10).join(', ')}. Say what it means.`) : { value: same }
  }
  if (schema.format === 'decimal') {
    const [amount, currency] = withoutCurrency(text)
    if (currency !== null && schema.currency !== undefined && currency !== schema.currency) return wrong('not_readable', `${shown(text)} is in ${currency}, and this field is in ${schema.currency}.`)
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

const SIGNS: Record<string, string> = { '€': 'EUR', '£': 'GBP', '¥': 'JPY', $: 'USD' }

/** `EUR 1.234,56`, `1.234,56 €`. A dollar sign is read as nothing: many countries have one. */
function withoutCurrency(text: string): [amount: string, currency: string | null] {
  const found = /^(-?)\s*(?:([A-Z]{3})\b|([€£¥$]))\s*(-?.*)$/u.exec(text) ?? null
  if (found) return [`${found[1]}${found[4]}`, found[2] ?? (found[3] === '$' ? null : SIGNS[found[3]!]!)]
  const behind = /^(.*?)\s*(?:\b([A-Z]{3})|([€£¥$]))$/u.exec(text)
  return behind ? [behind[1]!, behind[2] ?? (behind[3] === '$' ? null : SIGNS[behind[3]!]!)] : [text, null]
}

/** Between thousands stands the other sign, a blank or an apostrophe, always the same one. */
const NUMBERS = {
  ',': /^([+-]?)(\d{1,3}(?:([.\u00a0\u202f '’])\d{3})(?:\3\d{3})*|\d+)(?:,(\d+))?$/u,
  '.': /^([+-]?)(\d{1,3}(?:([,\u00a0\u202f '’])\d{3})(?:\3\d{3})*|\d+)(?:\.(\d+))?$/u,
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

/** `31.12.2026` as `2026-12-31`. A year with two digits is one of this century. A time behind the day is left out. */
export function plainDay(text: string, { days }: Pick<Writing, 'days'>): string | null {
  const day = text.replace(/[T ]\d{1,2}:\d{2}.*$/, '').trim()
  const found = /^(\d{1,4})[-./](\d{1,2})[-./](\d{1,4})$/.exec(day)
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
  const time = /[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(text)
  if (day === null || !time || Number(time[1]) > 23 || Number(time[2]) > 59 || Number(time[3] ?? 0) > 59) return null
  const zone = time[4] ?? 'Z'
  return `${day}T${time[1]!.padStart(2, '0')}:${time[2]}:${time[3] ?? '00'}${zone.length === 5 ? `${zone.slice(0, 3)}:${zone.slice(3)}` : zone}`
}

/**
 * How a file most likely writes its numbers and days, for a person to confirm. `isSure` is false when no value tells: 1.234 can be two
 * amounts, and 03/04/2026 two days.
 */
export function guessWriting(cells: Iterable<Json | undefined>): Writing & { isSure: { decimal: boolean; days: boolean } } {
  const votes = { comma: 0, dot: 0, dmy: 0, mdy: 0, ymd: 0 }
  for (const cell of cells) {
    if (typeof cell !== 'string') continue
    const text = cell.trim()
    const day = /^(\d{1,4})[-./](\d{1,2})[-./](\d{1,4})(?:[T ]|$)/.exec(text)
    if (day) {
      const [first, second] = [Number(day[1]), Number(day[2])]
      if (day[1]!.length === 4) votes.ymd++
      else if (first > 12 && first <= 31) votes.dmy++
      else if (second > 12 && second <= 31) votes.mdy++
      continue
    }
    const [amount] = withoutCurrency(text)
    if (/,\d{1,2}-?$|\.\d{3},\d|,\d{4,}$/.test(amount) && plainNumber(amount, { decimal: ',' }) !== null) votes.comma++
    else if (/\.\d{1,2}-?$|,\d{3}\.\d|\.\d{4,}$/.test(amount) && plainNumber(amount, { decimal: '.' }) !== null) votes.dot++
  }
  const days = (['dmy', 'mdy', 'ymd'] as const).reduce((best, one) => (votes[one] > votes[best] ? one : best), 'ymd')
  return {
    decimal: votes.comma > votes.dot ? ',' : '.',
    days: votes[days] > 0 ? days : votes.comma > votes.dot ? 'dmy' : 'ymd',
    isSure: { decimal: votes.comma > 0 !== votes.dot > 0, days: [votes.dmy, votes.mdy, votes.ymd].filter((count) => count > 0).length === 1 },
  }
}
