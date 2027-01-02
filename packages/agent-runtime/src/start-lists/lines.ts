/**
 * Makes the input of a workflow out of a line of a table (#2215; docs/agents/start-lists.md): which column fills which field, and what a cell means there. What
 * cannot be read is said for its line, its column and its field, in one word that the Console says in the language of the person. Pure.
 */
import { clockAt, momentOf, parseDay, writeMoment } from '@nexgile/agent-spec/expr'
import { type FieldPlace, fieldPlaces, guessWriting, readCell, schemaAt, type Writing } from '@nexgile/agent-spec/make-tests'
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import { hasLostDigits } from '@nexgile/file-readers/long-numbers'
import type { Json, JsonObject } from '../contracts/index.ts'
import type { StartCell, StartLine } from '../documents/index.ts'
import type { FieldCode } from '../triggers/index.ts'

/** What is wrong with a cell, before the workflow has seen it. The other words are those of an input that somebody has typed. */
export const CELL_CODES = ['formula', 'not_a_number', 'not_whole', 'not_yes_no', 'not_an_option', 'not_a_day', 'not_a_moment', 'not_a_list', 'other_currency', 'digits_lost', 'too_many_cells'] as const
export type CellCode = (typeof CELL_CODES)[number]

/** Where a field gets its value: out of a column, or the same one for every line. */
export type TakenFrom = { column: string } | { always: Json }
export type TakenFields = Readonly<Record<string, TakenFrom>>

export interface TableField extends FieldPlace {
  /** Files cannot come out of a table. */
  isFile: boolean
  /** It has rows of its own, so no cell holds it. */
  hasRows: boolean
}
const isFile = (schema: DataSchema): boolean => (schema.type === 'string' ? schema.format === 'file' : schema.type === 'array' && isFile(schema.items))
const hasRows = (schema: DataSchema): boolean => schema.type === 'object' || (schema.type === 'array' && (schema.items.type === 'object' || schema.items.type === 'array'))

/** The fields of an input in their order, those of a group by their places. */
export const fieldsOfTable = (input: ObjectData): TableField[] => fieldPlaces(input).map((field) => {
  const schema = schemaAt(input, field.id.split('.'))!
  return { ...field, isFile: isFile(schema), hasRows: hasRows(schema) }
})

const plain = (name: string): string => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('ß', 'ss').replace(/[^\p{L}\p{N}]/gu, '')
/** `Betrag (EUR)` and `Betrag in EUR` say what stands in the column and how. */
const withoutUnit = (name: string): string => name.replace(/\s*[([].*[)\]]\s*$/, '').replace(/\s+in\s+\p{L}{2,5}$/iu, '')

/** The columns whose headings are called like a field. Each of them fills one. A person looks at it and can say something else. */
export function proposeFields(fields: readonly TableField[], columns: readonly string[]): Record<string, TakenFrom> {
  const left = new Set(columns)
  const taken: Record<string, TakenFrom> = {}
  const last = (title: string): string => title.split(': ').at(-1)!
  const ways: ReadonlyArray<(field: TableField, column: string) => boolean> = [
    ({ id }, column) => column === id,
    ({ id, title }, column) => plain(column) === plain(id) || plain(column) === plain(title),
    ({ id, title }, column) => [id, title].some((name) => plain(name) === plain(withoutUnit(column))),
    // the field of a group by its own name, when no other field is called so
    ({ id, title }, column) => id.includes('.') && fields.filter((one) => plain(last(one.title)) === plain(last(title))).length === 1 && plain(withoutUnit(column)) === plain(last(title)),
  ]
  for (const fits of ways) {
    for (const field of fields) {
      if (taken[field.id] || field.isFile || field.hasRows) continue
      const column = [...left].find((one) => plain(one) !== '' && fits(field, one))
      if (column === undefined) continue
      left.delete(column)
      taken[field.id] = { column }
    }
  }
  // in the order of the form
  return Object.fromEntries(fields.flatMap(({ id }) => (taken[id] ? [[id, taken[id]]] : [])))
}

export interface FieldsProblem {
  field: string
  why: 'no_such_field' | 'no_such_column' | 'is_file' | 'has_rows' | 'missing'
}
/** What does not go together in a form, a table and what a person has chosen. */
export function checkFields(fields: readonly TableField[], columns: readonly string[], taken: TakenFields): FieldsProblem[] {
  const byId = new Map(fields.map((one) => [one.id, one]))
  const problems = Object.entries(taken).flatMap(([id, from]): FieldsProblem[] => {
    const field = byId.get(id)
    if (!field) return [{ field: id, why: 'no_such_field' }]
    if (field.isFile) return [{ field: id, why: 'is_file' }]
    if (!('column' in from)) return []
    return field.hasRows ? [{ field: id, why: 'has_rows' }] : columns.includes(from.column) ? [] : [{ field: id, why: 'no_such_column' }]
  })
  const missing = fields.filter(({ id, required }) => required && !Object.hasOwn(taken, id)).map(({ id }): FieldsProblem => ({ field: id, why: 'missing' }))
  return [...problems, ...missing]
}

/** How the texts of the columns in use are written, as far as they show it. What a spreadsheet has as a number or a day needs no guess. */
export function writingOf(columns: readonly string[], lines: readonly StartLine[], fields: readonly TableField[], taken: TakenFields): Writing & { isSure: { decimal: boolean; days: boolean } } {
  const wanted = new Map(fields.map(({ id, type }) => [id, type]))
  const textsOf = (types: readonly string[]): string[] => {
    const places = Object.entries(taken).flatMap(([id, from]) => ('column' in from && types.includes(wanted.get(id) ?? '') ? [columns.indexOf(from.column)] : []))
    return lines.flatMap(({ cells }) => places.flatMap((at) => (typeof cells[at] === 'string' && cells[at] !== '' ? [cells[at]] : [])))
  }
  const [numbers, days] = [textsOf(['decimal', 'integer']), textsOf(['date', 'date-time'])]
  const [ofNumbers, ofDays] = [guessWriting(numbers), guessWriting(days)]
  const isMarked = (text: string): boolean => /[.,]/.test(text)
  return {
    decimal: ofNumbers.decimal,
    // whoever writes 1.234,56 most often writes the day first
    days: days.length > 0 && !ofDays.isSure.days ? guessWriting([...days, ...numbers]).days : ofDays.days,
    isSure: { decimal: ofNumbers.isSure.decimal || !numbers.some(isMarked), days: ofDays.isSure.days || days.length === 0 },
  }
}

const EXACT: Writing = { decimal: '.', days: 'ymd' }
/** Behind a time: `14:30Z`, `14:30 UTC`, `14:30+01:00`. */
const ZONE = /(?:Z|UTC|GMT|[+-]\d{2}(?::?\d{2})?)$/i

export type CellRead = { value: Json | undefined } | { code: CellCode }

/** `timeZone`: of the workflow. A time in a table without a zone is one by this clock. */
export function valueOf(cell: StartCell, schema: DataSchema, { writing, timeZone }: { writing: Writing; timeZone: string }): CellRead {
  if (schema.type === 'array') return listOf(cell, schema, { writing, timeZone })
  const isNumber = schema.type === 'integer' || (schema.type === 'string' && schema.format === 'decimal')
  const isDay = schema.type === 'string' && (schema.format === 'date' || schema.format === 'date-time')
  if (typeof cell !== 'string' && !isNumber && !isDay && hasLostDigits(cell.is)) return { code: 'digits_lost' }
  // a time of a spreadsheet has its seconds too
  if (typeof cell !== 'string' && schema.type === 'string' && schema.format === 'time') return { value: cell.is.replace(/^(\d{2}:\d{2}):00$/, '$1') }
  const [text, how] = typeof cell === 'string' ? [cell, writing] : isNumber ? [cell.is, EXACT] : isDay ? [cell.is.replace('T', ' '), EXACT] : [cell.shown, writing]
  // a day is a number for a spreadsheet, and for nobody else
  if (isNumber && typeof cell !== 'string' && /^\d{4}-\d{2}-\d{2}|:/.test(cell.is)) return { code: schema.type === 'integer' ? 'not_whole' : 'not_a_number' }
  const read = readCell(text, schema, how)
  if (!('value' in read)) return { code: read.code === 'formula' ? 'formula' : codeOf(schema, text) }
  const { value } = read
  if (typeof value !== 'string' || schema.type !== 'string' || schema.format === undefined) return { value }
  if (schema.format === 'date-time' && !ZONE.test(text.trim())) {
    const moment = byClock(value, timeZone)
    return moment === null ? { code: 'not_a_moment' } : { value: moment }
  }
  return { value: value.trim() }
}

function codeOf(schema: DataSchema, text: string): CellCode {
  if (schema.type === 'boolean') return 'not_yes_no'
  if (schema.type === 'integer') return 'not_whole'
  if (schema.type !== 'string') return 'not_a_list'
  if (schema.enum) return 'not_an_option'
  if (schema.format === 'date') return 'not_a_day'
  if (schema.format === 'date-time') return 'not_a_moment'
  // it is an amount, and only its currency is another one
  return schema.currency !== undefined && 'value' in readCell(text, { ...schema, currency: undefined }, { decimal: '.', days: 'ymd' }) ? 'other_currency' : 'not_a_number'
}

/** `2027-03-28T14:30:00Z`, read as a time on the clock of this zone. Null: this clock was put forward over it. */
function byClock(written: string, zone: string): string | null {
  const [, date, hours, minutes, seconds] = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(written)!
  const day = parseDay(date!)
  if (day === null) return null
  const time = BigInt(Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1_000_000_000n
  const { moment, isThere } = momentOf({ day, time }, zone)
  return isThere && clockAt(moment, zone).day === day ? writeMoment(moment, zone) : null
}

/** `a; b; c`, or each on a line of its cell. Options and numbers can have commas between them, and a free text can have one in it. */
function listOf(cell: StartCell, schema: Extract<DataSchema, { type: 'array' }>, how: { writing: Writing; timeZone: string }): CellRead {
  const text = (typeof cell === 'string' ? cell : cell.shown).trim()
  if (text === '') return { value: undefined }
  if (text.startsWith('[')) {
    const read = readCell(text, schema, how.writing)
    return 'value' in read ? read : { code: 'not_a_list' }
  }
  const isFree = schema.items.type === 'string' && !schema.items.enum && schema.items.format === undefined
  const sign = /[;\n]/.test(text) ? /[;\n]/ : isFree || (schema.items.type === 'string' && schema.items.format === 'decimal') ? null : /,/
  const values: Json[] = []
  for (const one of sign === null ? [text] : text.split(sign)) {
    if (one.trim() === '') continue
    const read = valueOf(sign === null ? cell : one.trim(), schema.items, how)
    if ('code' in read) return read
    if (read.value !== undefined) values.push(read.value)
  }
  return { value: values }
}

export interface LineProblem {
  /** `customer.country`. Empty: it is the whole line (`too_many_cells`). */
  field: string
  code: CellCode | FieldCode
}
export interface MadeLine {
  line: number
  input: JsonObject
  problems: LineProblem[]
}

/** The input of each line. What a cell does not say is left out, and then the workflow says whether it needs it. */
export function inputsOf(input: ObjectData, { columns, lines, taken, writing, timeZone }: { columns: readonly string[]; lines: readonly StartLine[]; taken: TakenFields; writing: Writing; timeZone: string }): MadeLine[] {
  const places = Object.entries(taken).map(([id, from]) => {
    const path = id.split('.')
    return { id, path, schema: schemaAt(input, path)!, from, at: 'column' in from ? columns.indexOf(from.column) : -1 }
  })
  return lines.map(({ line, cells, isTooLong }) => {
    const made: JsonObject = {}
    const problems: LineProblem[] = isTooLong ? [{ field: '', code: 'too_many_cells' }] : []
    for (const { id, path, schema, from, at } of places) {
      const read: CellRead = 'column' in from ? valueOf(cells[at] ?? '', schema, { writing, timeZone }) : { value: from.always }
      if ('code' in read) problems.push({ field: id, code: read.code })
      else if (read.value !== undefined) put(made, path, read.value)
    }
    return { line, input: made, problems }
  })
}

function put(into: JsonObject, path: readonly string[], value: Json): void {
  let at = into
  for (const name of path.slice(0, -1)) {
    if (!Object.hasOwn(at, name)) Object.defineProperty(at, name, { value: {}, enumerable: true, writable: true, configurable: true })
    at = at[name] as JsonObject
  }
  // a field can have a name that every object knows
  Object.defineProperty(at, path.at(-1)!, { value, enumerable: true, writable: true, configurable: true })
}
