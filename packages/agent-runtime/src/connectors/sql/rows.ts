/** From the rows of a database to the output of a read, as its schema names it. */
import { columnsByField, nameTwice } from '@nexgile/agent-ontology/evidence'
import { decimalProblem, fitAnswer, pathText, type DataSchema } from '@nexgile/agent-spec/schema'
import type { Json } from '../../contracts/index.ts'
import { rounded } from '../numbers.ts'
import { NOTHING_FOUND } from '../output.ts'
import type { Column, RawAnswer } from './driver.ts'
import { SqlFailure } from './failure.ts'
import { numberText, toJson, type ColumnKind, type Lost, type SimpleKind } from './values.ts'

export interface Shaped {
  output: Json
  notes: string[]
}

const LOST: Record<Lost, (column: string, rows: string) => string> = {
  file: (column) => `The column "${column}" holds files and is left out.`,
  no_number: (column, rows) => `In ${rows} "${column}" is no number (NaN or infinity). It is left out there.`,
  no_day: (column, rows) => `In ${rows} "${column}" is no day between the years 1 and 9999 ("infinity", for example). It is left out there.`,
  no_time: (column, rows) => `In ${rows} "${column}" is 24:00, the end of a day, which is no time of a clock. It is left out there.`,
  no_clock: (column, rows) => `In ${rows} "${column}" is a time before 0:00 or after 24:00, which is a span and no time of a clock. It is left out there.`,
  no_flag: (column, rows) => `In ${rows} "${column}" is neither 0 nor 1, so nobody can say whether it means yes or no. It is left out there.`,
  unreadable: (column, rows) => `In ${rows} "${column}" could not be read. It is left out there.`,
}

const MIDNIGHT = /^\d{4}-\d\d-\d\d[ T]00:00:00(\.0+)?$/

export function shapeRows({ columns, rows, kinds, notes: said = [] }: RawAnswer, schema: DataSchema | null, zone: { name: string; isGiven: boolean }): Shaped {
  const names = columns.map(({ name }) => name)
  const twice = nameTwice(names)
  if (twice !== undefined) throw new SqlFailure('refused', 'bad_query', twice === '' ? 'A column of the query has no name. Give it the name of a field of the output with "as".' : `Two columns of the query have the name "${twice}".`)

  const row = schema?.type === 'array' ? schema.items : schema
  const fields = row?.type === 'object' ? row.properties : null
  // the watch over the map asks in the same way, so that it knows what a read takes
  const byField = fields && new Map([...columnsByField(Object.keys(fields), names)].map(([field, index]) => [index, field]))
  const wanted = columns.flatMap((column, index) => (!byField ? [{ index, field: column.name }] : byField.has(index) ? [{ index, field: byField.get(index)! }] : []))
  if (fields) {
    const missing = Object.keys(fields).find((field) => row?.type === 'object' && row.required?.includes(field) && !wanted.some((one) => one.field === field))
    if (missing !== undefined) throw new SqlFailure('refused', 'bad_answer', `No column of this read gives the field "${missing}" of its output.`)
  }

  const lost = new Map<string, { why: Lost; column: string; rows: number }>()
  const short = new Map<string, number>()
  const otherwise = new Map<string, number>()
  let unclear = 0
  let isZoneNeeded = false
  const read = (text: string | null, { kind, name: column, compared }: Column, data: DataSchema | undefined): Json | undefined => {
    if (text === null) return data && data.nullable !== true ? undefined : null
    // a day that the database keeps with a time of day, as SQL Server's old type does
    if (kind === 'local_moment' && data?.type === 'string' && data.format === 'date' && MIDNIGHT.test(text)) return text.slice(0, 10)
    isZoneNeeded ||= kind === 'local_moment'
    const result = toJson(text, data ? formOf(kind, data) : kind, { name: zone.name, onUnclear: () => unclear++ })
    if ('value' in result) {
      if (!data || result.value === null) return data && data.nullable !== true ? undefined : result.value
      const isFloat = (typeof kind === 'object' ? kind.list : kind) === 'float'
      let isShorter = false
      // the last digits of such a number come from the arithmetic of the machine: `0.30000000000000004` is `0.3`
      const value = asWanted(result.value, data, (number) => {
        const less = isFloat ? rounded(number) : null
        isShorter ||= less !== null
        return less ?? number
      })
      if (isShorter) short.set(column, (short.get(column) ?? 0) + 1)
      const choice = compared && asChoice(value, data, compared)
      if (choice === undefined) return value
      otherwise.set(column, (otherwise.get(column) ?? 0) + 1)
      return choice
    }
    const key = `${result.lost} ${column}`
    lost.set(key, { why: result.lost, column, rows: (lost.get(key)?.rows ?? 0) + 1 })
    return data && data.nullable !== true ? undefined : null
  }

  if (row && row.type !== 'object' && columns.length === 0) throw new SqlFailure('refused', 'bad_answer', 'This read gives no column at all.')
  const result: Json[] = rows.map((cells, at) => {
    const columnAt = (index: number): Column => (kinds ? { ...columns[index]!, kind: kinds[at]![index]! } : columns[index]!)
    // a list of single values, or one single value, comes from the first column
    if (row && row.type !== 'object') return read(cells[0] ?? null, columnAt(0), row) ?? null
    const made: Record<string, Json> = {}
    for (const { index, field } of wanted) {
      const value = read(cells[index]!, columnAt(index), fields?.[field])
      if (value !== undefined) made[field] = value
    }
    return made
  })

  const notes = [...said, ...[...lost.values()].map(({ why, column, rows: count }) => LOST[why](column, count === 1 ? 'one row' : `${count} rows`))]
  for (const [column, count] of short) notes.push(`In ${count === 1 ? 'one row' : `${count} rows`} "${column}" has more digits behind the point than an amount can have. The database does not keep it exactly, and it is rounded to six.`)
  for (const [column, count] of otherwise) notes.push(`In ${count === 1 ? 'one row' : `${count} rows`} "${column}" is written in another way than in the choices of the output. For the database it is the same value, and it is given as the choice.`)
  if (unclear > 0) notes.push(`${unclear === 1 ? 'One time falls' : `${unclear} times fall`} into a night when the clock changes, and the database does not say on which side. The earlier one is taken.`)
  if (!zone.isGiven && isZoneNeeded) notes.push('The database keeps times without a zone, and the connection does not say which one is meant. They are taken as UTC.')

  if (schema === null) return { output: result, notes }
  if (schema.type !== 'array' && result.length > 1) throw new SqlFailure('refused', 'several_rows', 'This read gives one row, and the database has several. Name the row with its key, or make the output a list.')
  if (schema.type !== 'array' && result.length === 0) return { output: null, notes: [...notes, NOTHING_FOUND] }
  const fitted = fitAnswer(schema, schema.type === 'array' ? result : result[0])
  if (fitted.ok) return { output: fitted.value, notes }
  const problem = fitted.problems[0]!
  const value = problem.path.reduce<unknown>((inside, key) => (inside as Record<string | number, unknown> | undefined)?.[key], schema.type === 'array' ? result : result[0])
  const message = whatHelps(value, problem.message)
  throw new SqlFailure('refused', 'bad_answer', `The answer does not fit the output of this read${problem.path.length > 0 ? `, at ${pathText(problem.path)}` : ''}: ${message}${notes.length > 0 ? ` ${notes[0]}` : ''}`)
}

/** A number that is right and has too many digits: what the package can say instead. Every other problem keeps its words. */
function whatHelps(value: unknown, message: string): string {
  if (typeof value !== 'string' || numberText(value) === null) return message
  if (message === decimalProblem(value)) return 'This number has more digits than an amount can have, which are at most 18 before the point and 6 behind it. Round it in a query, or leave "format: decimal" out: then it is a text with every digit.'
  return /^-?\d{16,}$/.test(value) && message.includes('a whole number') ? 'This whole number has more digits than JSON can hold. Make the field a text ("type: string"): then it comes with every digit.' : message
}

/** How a value is read for the form that the package wants: a JSON column can also be a text, and a time of a clock is never 24:00. */
function formOf(kind: ColumnKind, wanted: DataSchema): ColumnKind {
  if (typeof kind === 'object') return wanted.type === 'array' ? { list: simpleFormOf(kind.list, wanted.items) } : kind
  return simpleFormOf(kind, wanted)
}
function simpleFormOf(kind: SimpleKind, wanted: DataSchema): SimpleKind {
  if (kind === 'flag' || kind === 'digit') return wanted.type === 'boolean' ? 'flag' : 'integer'
  if (wanted.type !== 'string') return kind
  return kind === 'json' ? 'json_text' : kind === 'time' && wanted.format === 'time' ? 'clock' : kind
}

/**
 * The choice that a text is for the database, when it is written in another way there: many databases take "Open" and "open" for one value, so
 * their own checks let both in, and a rule of the package knows only the one that it names.
 */
function asChoice(value: Json, schema: DataSchema, compared: (text: string) => string): string | undefined {
  if (typeof value !== 'string' || schema.type !== 'string' || schema.enum === undefined || schema.enum.includes(value)) return undefined
  const wanted = compared(value)
  return schema.enum.find((choice) => compared(choice) === wanted)
}

/**
 * Databases keep numbers of invoices as numbers, and whole numbers with a point. The value stays the same; only its form is the wanted one.
 * `amount` is asked for each amount, which can have six digits behind the point.
 */
function asWanted(value: Json, schema: DataSchema, amount: (text: string) => string): Json {
  switch (schema.type) {
    case 'string':
      if (schema.format === 'decimal' && typeof value === 'string') return amount(value)
      return typeof value === 'number' ? String(value) : value
    case 'integer':
      return typeof value === 'string' && /^-?\d{1,16}(\.0+)?$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : value
    case 'array':
      return Array.isArray(value) ? value.map((item) => asWanted(item, schema.items, amount)) : value
    case 'object':
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
      return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, item !== null && Object.hasOwn(schema.properties, name) ? asWanted(item, schema.properties[name]!, amount) : item]))
    default:
      return value
  }
}
