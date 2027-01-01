/**
 * Cells as people type them, and as a spreadsheet holds them.
 *
 *   any                         every value, also `*` and `-`
 *   DE                          one value
 *   DE, AT, CH                  one of a list; numbers with a comma stand between semicolons
 *   not (DE, AT)   != DE        every other value
 *   >= 1000 and < 5000          from one end to another, also `[1000, 5000)`, `1000 - 5000`, `1000..5000`, `from 1000 to less than 5000`
 *   ${input.a} > ${input.b}     an expression; one without `${` begins with `expr:`
 *   "any"                       in straight quotation marks: exactly this text, with every sign in it
 *   „any“ «any» ‚any‘           in those of a text program: this text
 *
 * A cell means what a person sees in it. Whoever copies it from Word, a web page or a PDF gets signs with it that nobody sees, blanks of
 * another width and other quotation marks, and none of them makes it another value.
 *
 * What can mean two things is never guessed: `1.234` is a thousand in one country and one and a bit in another, and `03/04/2027` is a day
 * in April or in March. The answer is then a sentence that says how to write each of them.
 */
import { startOf } from '../cut/index.ts'
import { type Expr, type Json, parseExpression, writeReference } from '../expr/index.ts'
import { quoted } from '../make-tests/expect.ts'
import { plainDay, plainNumber, readCell, type Writing } from '../make-tests/past/read-cell.ts'
import type { DataSchema, ListData } from '../schema/data.ts'
import { checkData } from '../schema/data-check.ts'
import type { Cell, Range } from '../schema/rules.ts'
import { asSeen, asTyped, withoutStrange } from '../signs/index.ts'
import { lineOf } from './axes.ts'

export type { Writing } from '../make-tests/past/read-cell.ts'

export type Wrong = { ok: false; code: 'empty' | 'unclear' | 'wrong'; message: string }
/** `null`: the input can be anything. */
export type ReadCondition = { ok: true; cell: Cell | null } | Wrong
/** `undefined`: the row gives nothing for this field. */
export type ReadResult = { ok: true; value: Json | undefined } | Wrong

export interface ReadCellOptions {
  /** What is known about how the numbers and days are written. Without it, what can mean two things is a mistake. */
  writing?: Partial<Writing>
}

const wrong = (message: string, code: Wrong['code'] = 'wrong'): Wrong => ({ ok: false, code, message })
const shown = (text: string): string => `"${text.length > 40 ? `${startOf(text, 40)}…` : text}"`

type Scalar = string | number | boolean
type Read<Value> = { ok: true; value: Value } | Wrong

/** A list of texts reads as a list of values, or as the first mistake in it. */
function eachOf(texts: readonly string[], schema: DataSchema, writing: Partial<Writing>): Read<Scalar[]> {
  const values: Scalar[] = []
  for (const text of texts) {
    const read = readValue(text, schema, writing)
    if (!read.ok) return read
    if (!values.includes(read.value)) values.push(read.value)
  }
  return { ok: true, value: values }
}

// --- One value --------------------------------------------------------------------------------------------------------------------------

const WRITINGS: readonly Writing[] = (['.', ','] as const).flatMap((decimal) => (['ymd', 'dmy', 'mdy'] as const).map((days) => ({ decimal, days })))
/** `1.234`: either a thousand or three digits after the point. */
const THREE_BEHIND = /^([+-]?)(\d{1,3})[.,](\d{3})$/
/** Text programs make other marks of the straight ones, and each country has its own: the mark that opens, and those that can close it. */
const MARKS: Readonly<Record<string, string>> = { '“': '”“', '„': '“”', '”': '”', '«': '»', '»': '«»', '‘': '’', '‚': '‘’', '’': '’', '‹': '›', '›': '‹›', "'": "'" }
const STRAIGHT = /^"((?:[^"]|"")*)"$/
/** The text between two quotation marks, or null. With a blank beside each mark, as in French: `« DE »`. */
function insideOf(text: string): string | null {
  const straight = STRAIGHT.exec(text)
  if (straight) return straight[1]!.replaceAll('""', '"')
  const closing = text.length > 1 ? MARKS[text[0]!] : undefined
  if (!closing?.includes(text.at(-1)!)) return null
  const inside = text.slice(1, -1)
  // “a” or “b” is no single text
  return [...inside].some((sign) => sign === text[0] || sign === text.at(-1)) ? null : inside.trim()
}

/** Whole numbers and amounts. */
export const isOfNumbers = (schema: DataSchema): boolean => schema.type === 'integer' || (schema.type === 'string' && schema.format === 'decimal')

/** `value` of a field that is no list. The text is trimmed and not empty. */
function readValue(text: string, schema: DataSchema, writing: Partial<Writing>): Read<Scalar> {
  const inside = insideOf(text)
  const isText = schema.type === 'string' && lineOf(schema) === null
  if (isText) {
    const value = inside ?? unprotected(text)
    const same = inside !== null || !schema.enum ? value : (schema.enum.find((one) => one === value) ?? schema.enum.find((one) => one.normalize('NFC').toLowerCase() === value.toLowerCase()) ?? value)
    return fitting(schema.format === 'time' && /^\d:/.test(same) ? `0${same}` : same, schema)
  }
  const plain = (inside ?? text).trim()
  if (schema.type === 'string' && schema.format === 'date-time' && !/(?:Z|UTC|GMT|[+-]\d{2}:?\d{2}|:\d{2}\s?[+-]\d{2})$/i.test(plain) && /\d:\d{2}|\s\d{1,2}\.\d{2}(?!\d)/.test(plain)) return wrong(`Say the time zone of ${shown(plain)} too: "Z" at its end for UTC, or "+01:00".`)
  // a moment in the form of the files is taken as it stands, with its parts of a second
  if (schema.type === 'string' && schema.format === 'date-time' && checkData({ type: 'string', format: 'date-time' }, plain).length === 0) return fitting(plain, schema)
  const isNumber = isOfNumbers(schema)
  // digits behind the point have no place in a whole number, so these three are a part of it
  if (schema.type === 'integer' && THREE_BEHIND.test(plain)) return fitting(Number(plain.replace(/[.,]/, '')), schema)
  if (isNumber && /^[+-]?0[.,]\d+$/.test(plain)) return finished(readCell(plain, schema, { decimal: plain.includes(',') ? ',' : '.', days: 'ymd' }), schema)
  // the thousands of India, or three numbers that somebody wrote in one cell
  if (isNumber && /^\d{1,2}(?:,\d{2})+,\d{3}$/.test(plain)) return wrong(`${shown(plain)} can mean ${plain.replaceAll(',', '')} or ${plain.replaceAll(',', '; ')}. Write one of the two.`)
  // days with points between them have the day first wherever people write them so
  const asked = { decimal: writing.decimal, days: writing.days ?? (/^\d{1,2}\.\s?\d{1,2}\.\s?\d{2}/.test(plain) ? 'dmy' : undefined) }
  let first: Wrong | null = null
  const found = new Set<Scalar>()
  // a cell that does not follow what is known about the others can still have one meaning
  for (const ways of [WRITINGS.filter(({ decimal, days }) => decimal === (asked.decimal ?? decimal) && days === (asked.days ?? days)), WRITINGS]) {
    if (found.size > 0) break
    for (const way of ways) {
      const read = finished(readCell(plain, schema, way), schema)
      if (read.ok) found.add(read.value)
      else first ??= read
    }
  }
  const [one, other] = found
  // the sentence names one form, and here every form was tried
  if (one === undefined) return isNumber && !first?.message.includes('whole number') && !first?.message.includes(' is in ') ? wrong(`${shown(plain)} is no number. Write it as 1234.56.`) : first!
  if (other === undefined) return { ok: true, value: one }
  return wrong(`${shown(plain)} can mean ${writeScalar(one, schema)} or ${writeScalar(other, schema)}. Write one of the two.`, 'unclear')
}

const finished = (read: ReturnType<typeof readCell>, schema: DataSchema): Read<Scalar> =>
  'message' in read ? wrong(read.message) : read.value === undefined ? wrong('Here has to be a value.') : fitting(read.value as Scalar, schema)

/** A value that the shape of the field refuses is a mistake here already, and not only in a run. */
function fitting(value: Scalar, schema: DataSchema): Read<Scalar> {
  const [problem] = checkData(schema, value)
  return problem ? wrong(problem.message) : { ok: true, value }
}

/** `'=1+1` and `="=1+1"` are how a spreadsheet keeps a text that looks like a formula. */
const unprotected = (text: string): string => (/^'[=@+-]/.test(text) ? text.slice(1) : (/^="([^"]*)"$/.exec(text)?.[1] ?? text))

/** A point and three digits read as a thousand in half of the world. One more digit makes it clear. */
function writeScalar(value: Scalar, schema: DataSchema): string {
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (typeof value === 'number') return String(value)
  return schema.type === 'string' && schema.format === 'decimal' && THREE_BEHIND.test(value) && !/^[+-]?0\./.test(value) ? `${value}0` : value
}

// --- Several values ---------------------------------------------------------------------------------------------------------------------

/** Here a value begins: at the start, or behind a sign that divides two. */
const BEGINS = /(?:^|[,;\n])\s*$/

/**
 * Cuts a text at one of the signs, but not inside quotation marks. They count where a value begins with one that is closed later: in
 * `12" pipe, 19" rack` they stand for inches, and there are two values. Empty pieces are left out.
 */
function pieces(text: string, isCut: (sign: string, next: string) => boolean): string[] {
  const all = ['']
  let isOpen = false
  for (let at = 0; at < text.length; at++) {
    const [sign, next] = [text[at]!, text[at + 1] ?? '']
    if (!isOpen && isCut(sign, next)) {
      all.push('')
      continue
    }
    if (isOpen && sign === '"' && next === '"') all[all.length - 1] += text[at++]!
    else if (isOpen && sign === '"') isOpen = false
    else if (!isOpen && (sign === '"' || MARKS[sign] !== undefined) && BEGINS.test(all.at(-1)!)) {
      if (sign === '"') isOpen = text.includes('"', at + 1)
      else {
        const end = endOfMarks(text, at)
        all[all.length - 1] += text.slice(at, end)
        at = end
      }
    }
    all[all.length - 1] += text[at]!
  }
  return all.map((piece) => piece.trim()).filter((piece) => piece !== '')
}

/** Where the marks of a text program end that begin here: the next one that closes them and has nothing of the value behind it. `start`: there is none, and this one is an apostrophe. */
function endOfMarks(text: string, start: number): number {
  const closing = MARKS[text[start]!]!
  for (let at = start + 1; at < text.length; at++) if (closing.includes(text[at]!) && /^\s*(?:$|[,;\n])/.test(text.slice(at + 1))) return at
  return start
}

function listOf(text: string, schema: DataSchema): string[] {
  const strong = pieces(text, (sign) => sign === ';' || sign === '\n')
  const hasStrong = strong.length > 1 || /[;\n]\s*$/.test(text)
  if (hasStrong) return strong
  // 1,234 is one number, and 1, 234 are two
  return pieces(text, (sign, next) => sign === ',' && (lineOf(schema) === null || /\s|^$/.test(next)))
}

// --- Conditions -------------------------------------------------------------------------------------------------------------------------

/** Straight quotation marks where a value begins: in them every sign counts. */
const EXACT = /(?<=^|[\s,;([])"(?:[^"]|"")*"/g
/** A day as Japanese, Chinese and Korean write it, and as their spreadsheets show it. */
const DAY_IN_WORDS = /(\d{4}) ?[年년] ?(\d{1,2}) ?[月월] ?(\d{1,2}) ?[日일]/g
const onLine = (text: string): string => asTyped(text).replace(/[\u2010\u2011]/g, '-').replace(DAY_IN_WORDS, (_, year: string, month: string, day: string) => `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`)
/** The text of a cell as a person sees it. In a number and a day, Word's hyphen that never ends a line is a hyphen, and `１２` is 12. */
function plainOf(text: string, schema: DataSchema): string {
  const seen = (part: string): string => (isOnLine(schema) ? onLine(asSeen(part)) : asSeen(part))
  let [plain, at] = ['', 0]
  for (const { 0: exact, index } of text.matchAll(EXACT)) [plain, at] = [plain + seen(text.slice(at, index)) + exact, index + exact.length]
  return (plain + seen(text.slice(at))).trim()
}
const isOnLine = (schema: DataSchema): boolean => lineOf(schema.type === 'array' ? schema.items : schema) !== null

const ANY = new Set(['any', '*', '-', '–', '—', '－'])
const NOT = /^not\s*\(([\s\S]*)\)$/i
const NOT_EQUAL = /^(?:!=|<>|≠)\s*([\s\S]+)$/

/** A condition of a row. An empty cell is a mistake until the person says "any". */
export function readCondition(name: string, text: string, schema: DataSchema, { writing = {} }: ReadCellOptions = {}): ReadCondition {
  const plain = plainOf(text, schema)
  if (plain === '') return wrong('Write a condition, or "any" when this input can be anything.', 'empty')
  if (ANY.has(plain.toLowerCase())) return { ok: true, cell: null }
  const formula = /^expr:\s*([\s\S]*)$/i.exec(plain)
  if (formula) return formula[1] === '' ? wrong('Write an expression after "expr:".') : { ok: true, cell: { expr: formula[1]! } }
  if (plain.includes('${') && listOf(plain, schema).some((piece) => piece.includes('${') && insideOf(piece) === null)) return { ok: true, cell: { expr: plain } }
  if (schema.type === 'array' || schema.type === 'object') return wrong(`Only an expression can ask about a ${schema.type === 'array' ? 'list' : 'group of fields'}, such as "${schema.type === 'array' ? `contains(\${input.${name}}, 'x')` : `\${input.${name}.field} == 'x'`}".`)

  const except = NOT.exec(plain)?.[1] ?? NOT_EQUAL.exec(plain)?.[1]
  if (except !== undefined) {
    const read = eachOf(listOf(except, schema), schema, writing)
    if (!read.ok) return read
    const reference = `\${input.${name}}`
    const all = read.value.map((value) => (typeof value === 'string' && lineOf(schema) === null ? quoted(value) : String(value)))
    if (all.length === 0) return wrong('Write the values that do not fit between the brackets.')
    if (all.includes(null)) return wrong('A text with "${" in it cannot stand after "not".')
    return { ok: true, cell: { expr: all.length === 1 ? `${reference} != ${all[0]}` : `not one_of(${[reference, ...all].join(', ')})` } }
  }

  const line = lineOf(schema)
  if (line) {
    const range = readRange(plain, schema, writing)
    if (range) {
      if (!range.ok) return range
      const { more, at_least, less, at_most } = range.value
      const [low, high] = [more ?? at_least, less ?? at_most]
      if (low !== undefined && high !== undefined && line.unitsOf(low)! > line.unitsOf(high)!) return wrong(`${low} is more than ${high}, so nothing lies between them.`)
      return { ok: true, cell: range.value }
    }
  }
  const values = listOf(plain, schema)
  if (values.length === 0) return wrong(`${shown(plain)} is no value.`)
  const read = eachOf(values, schema, writing)
  if (!read.ok) return read
  return { ok: true, cell: read.value.length === 1 ? read.value[0]! : read.value }
}

const SIGNS: ReadonlyArray<readonly [RegExp, keyof Range]> = [
  [/^(?:>=|=>|≥|at least\b|from\b|since\b)/i, 'at_least'],
  [/^(?:<=|=<|≤|at most\b|up to\b|until\b)/i, 'at_most'],
  [/^(?:>|more than\b|over\b|above\b|after\b)/i, 'more'],
  [/^(?:<|less than\b|under\b|below\b|before\b)/i, 'less'],
]
const signAt = (text: string) => {
  for (const [pattern, end] of SIGNS) {
    const found = pattern.exec(text)?.[0]
    if (found !== undefined) return { end, length: found.length }
  }
  return null
}
/** Between the two ends of a range. A plain dash needs blanks around it, because days and numbers below zero have one too. */
const BETWEEN = [/\s*(?:\.\.\.?|…)\s*/, /\s+(?:to|-|–|—)\s+/i, /\s*[–—]\s*/] as const
const NOTHING_THERE = /^(?:|\.\.\.|…|[+-]?∞)$/

/** Null: this is no range. */
function readRange(text: string, schema: DataSchema, writing: Partial<Writing>): Read<Range> | null {
  const brackets = /^([[\](])([\s\S]*)([\])[])$/.exec(text)
  if (brackets) {
    const [, open, inside, close] = brackets as unknown as [string, string, string, string]
    const both = twoOf(inside, true)
    // (120.00) is how an accountant writes an amount below zero
    if (!both) return /^\([\d.,]+\)$/.test(text) ? null : wrong(`Write the two ends of a range as "${open}1000; 5000${close}".`)
    return rangeOf([[open === '[' ? 'at_least' : 'more', both[0]], [close === ']' ? 'at_most' : 'less', both[1]]], schema, writing)
  }
  const first = signAt(text)
  if (first) {
    const behind = text.slice(first.length)
    // the second sign stands behind a blank or another word: > 1000 and < 5000, >1000 <5000, from 1000 to less than 5000
    for (const { index } of behind.matchAll(/\S+/g)) {
      if (index === 0 && !/^\s/.test(behind) && signAt(behind)) return wrong(`Two signs follow each other in ${shown(text)}.`)
      const second = /\S/.test(behind.slice(0, index)) ? signAt(behind.slice(index)) : null
      if (!second) continue
      const one = behind.slice(0, index).replace(/(?:[,;&]|\b(?:and|to|but))\s*$/i, '')
      return rangeOf([[first.end, one], [second.end, behind.slice(index + second.length)]], schema, writing)
    }
    const both = /^from\b/i.test(text) ? twoOf(behind, false) : null
    if (both) return rangeOf([['at_least', both[0]], ['at_most', both[1]]], schema, writing)
    return rangeOf([[first.end, behind]], schema, writing)
  }
  const both = twoOf(text, false)
  return both && both.every((end) => end !== '') ? rangeOf([['at_least', both[0]], ['at_most', both[1]]], schema, writing) : null
}

function twoOf(text: string, inBrackets: boolean): [string, string] | null {
  for (const cut of inBrackets ? [/\s*;\s*/, /\s*,\s+/, ...BETWEEN, /,/] : BETWEEN) {
    const both = text.split(cut)
    if (both.length === 2) return [both[0]!.trim(), both[1]!.trim()]
  }
  const numbers = inBrackets ? null : /^([\d.,]+)-([\d.,]+)$/.exec(text)
  return numbers && [numbers[1]!, numbers[2]!]
}

function rangeOf(ends: ReadonlyArray<readonly [keyof Range, string]>, schema: DataSchema, writing: Partial<Writing>): Read<Range> {
  const range: Record<string, Scalar> = {}
  for (const [end, text] of ends) {
    const plain = text.trim()
    if (NOTHING_THERE.test(plain)) {
      if (ends.length > 1) continue
      return wrong('Write a value after the sign.')
    }
    // an end may lie outside of what the field allows: "at least 0" of an amount that begins at 0.01
    const read = readValue(plain, withoutEnds(schema), writing)
    if (!read.ok) return read
    range[end] = read.value
  }
  if (Object.keys(range).length === 0) return wrong('Write at least one end of the range, or "any".')
  if ((range.more !== undefined && range.at_least !== undefined) || (range.less !== undefined && range.at_most !== undefined) || Object.keys(range).length < ends.filter(([, text]) => !NOTHING_THERE.test(text.trim())).length) return wrong('Both signs name the same end of the range.')
  return { ok: true, value: range as Range }
}

function withoutEnds(schema: DataSchema): DataSchema {
  if (schema.type !== 'string' && schema.type !== 'integer') return schema
  const { minimum: _minimum, maximum: _maximum, enum: _enum, ...rest } = schema
  return rest as DataSchema
}

const ENDS = [['at_least', '>='], ['more', '>'], ['at_most', '<='], ['less', '<']] as const

/** The condition as text. `readCondition` makes the same condition of it again. */
export function writeCondition(name: string, cell: Cell | null | undefined, schema: DataSchema): string {
  if (cell === null || cell === undefined) return 'any'
  if (typeof cell === 'object' && !Array.isArray(cell)) {
    if ('expr' in cell) return exceptOf(name, cell.expr, schema) ?? (cell.expr.includes('${') ? cell.expr : `expr: ${cell.expr}`)
    return ENDS.flatMap(([end, sign]) => (cell[end] === undefined ? [] : [`${sign} ${writeScalar(cell[end], schema)}`])).join(' and ')
  }
  const isRead = (text: string, as: Cell): boolean => {
    const read = readCondition(name, text, schema)
    return read.ok && JSON.stringify(read.cell) === JSON.stringify(as)
  }
  const isText = schema.type === 'string' && lineOf(schema) === null
  const inQuotes = (value: Scalar): string => (typeof value === 'string' && isText ? `"${value.replaceAll('"', '""')}"` : writeScalar(value, schema))
  const write = (value: Scalar): string => (isText && typeof value === 'string' && (value.startsWith('"') || !isRead(value, value)) ? inQuotes(value) : writeScalar(value, schema))
  if (!Array.isArray(cell)) return write(cell)
  const list = cell.map(write).join(', ')
  // "!=" and "b;" are only themselves, and at the beginning or in the middle of a list they mean something for all of it
  return !isText || cell.length < 2 || isRead(list, cell) ? list : cell.map(inQuotes).join(', ')
}

/** The values of `not one_of(${input.country}, 'DE', 'AT')` and of `${input.country} != 'DE'`. Null for every other expression. */
export function exceptedIn(name: string, text: string, schema: DataSchema): (string | number | boolean)[] | null {
  const parsed = parseExpression(text)
  if (!parsed.ok) return null
  const { expr } = parsed
  const isInput = (one: Expr | undefined) => one?.kind === 'reference' && writeReference(one.reference) === `\${input.${name}}`
  const values = expr.kind === 'compare' && expr.op === '!=' && isInput(expr.left) ? [expr.right] : expr.kind === 'not' && expr.of.kind === 'call' && expr.of.name === 'one_of' && isInput(expr.of.args[0]) ? expr.of.args.slice(1) : null
  if (!values) return null
  const cells = values.flatMap((one) => (one.kind === 'literal' ? [one.type === 'whole' && schema.type === 'integer' ? Number(one.value) : one.value] : []))
  return cells.length < values.length ? null : cells
}

/** `not one_of(${input.country}, 'DE', 'AT')` is `not (DE, AT)`. Null for every other expression. */
function exceptOf(name: string, text: string, schema: DataSchema): string | null {
  const cells = exceptedIn(name, text, schema)
  if (!cells) return null
  return cells.length === 1 ? `!= ${writeCondition(name, cells[0]!, schema)}` : `not (${writeCondition(name, cells, schema)})`
}

// --- Results ----------------------------------------------------------------------------------------------------------------------------

/** What a row gives for one field. An empty cell gives nothing. A text with `${…}` in it takes the values of the case. */
export function readResult(text: string, schema: DataSchema, { writing = {} }: ReadCellOptions = {}): ReadResult {
  const plain = plainOf(text, schema)
  if (plain === '') return { ok: true, value: undefined }
  if (plain === 'null' && schema.nullable) return { ok: true, value: null }
  if (schema.type === 'array') return readList(plain, text.trim(), schema, writing)
  if (schema.type === 'object') return readJson(text.trim(), 'a group of fields as JSON, such as { "name": "x" }')
  // a blank that keeps a line together stays in a text that people read
  const whole = withoutStrange(text).normalize('NFC').trim()
  if (plain.includes('${')) return { ok: true, value: whole }
  // the whole cell is the text: a comma or a sign in it means nothing
  if (schema.type === 'string' && lineOf(schema) === null && !schema.enum) return fitting(unprotected(whole), schema)
  return readValue(plain, schema, writing)
}

/** `json`: the text with every sign as it was typed. */
function readList(text: string, json: string, schema: ListData, writing: Partial<Writing>): ReadResult {
  if (/^[[{]/.test(json)) {
    const read = readJson(json, 'a list as JSON, such as ["a", "b"]')
    if (read.ok) return read
  }
  if (schema.items.type === 'object' || schema.items.type === 'array') return wrong('Write this list as JSON, such as [{ "name": "x" }].')
  if (/^\$\{[^}]*\}$/.test(text)) return { ok: true, value: text }
  return eachOf(listOf(text, schema.items), schema.items, writing)
}

function readJson(text: string, what: string): ReadResult {
  if (/^\$\{[^}]*\}$/.test(text)) return { ok: true, value: text }
  try {
    return { ok: true, value: JSON.parse(text) as Json }
  } catch {
    return wrong(`Write ${what}.`)
  }
}

/** The result as text. `readResult` makes the same result of it again. */
export function writeResult(value: Json | undefined, schema: DataSchema): string {
  if (value === undefined) return ''
  if (typeof value === 'string' && value.includes('${')) return value
  if (Array.isArray(value) && value.length > 0 && schema.type === 'array' && value.every((one) => typeof one !== 'object')) {
    const text = value.map((one) => writeCondition('x', one, schema.items)).join(', ')
    const read = readResult(text, schema)
    if (read.ok && JSON.stringify(read.value) === JSON.stringify(value)) return text
  }
  return typeof value === 'object' ? JSON.stringify(value) : writeScalar(value, schema)
}

// --- What a paste looks like ------------------------------------------------------------------------------------------------------------

/** The parts of a cell that may be a number or a day, for `guessWriting`: `> 1.000,00 and < 5.000,00` has two. */
export const numbersIn = (text: string): string[] => (text.match(/\d(?:[\d.,/'’\u00a0-]*\d)?/g) ?? []).filter((one) => plainNumber(one, { decimal: '.' }) !== null || plainNumber(one, { decimal: ',' }) !== null || (['ymd', 'dmy', 'mdy'] as const).some((days) => plainDay(one, { days }) !== null))
