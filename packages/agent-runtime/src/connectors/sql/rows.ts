/** From the rows of a database to the output of a read, as its schema names it. */
import { DataSchemaSchema, fitData, pathText, type DataSchema } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../../contracts/index.ts'
import type { RawAnswer } from './driver.ts'
import { SqlFailure } from './failure.ts'
import { toJson, type ColumnKind, type Lost } from './values.ts'

export interface Shaped {
  output: Json
  notes: string[]
}

const LOST: Record<Lost, (column: string, rows: string) => string> = {
  file: (column) => `The column "${column}" holds files and is left out.`,
  no_number: (column, rows) => `In ${rows} "${column}" is no number (NaN or infinity). It is left out there.`,
  no_day: (column, rows) => `In ${rows} "${column}" is no day between the years 1 and 9999 ("infinity", for example). It is left out there.`,
  unreadable: (column, rows) => `In ${rows} "${column}" could not be read. It is left out there.`,
}

const MIDNIGHT = /^\d{4}-\d\d-\d\d[ T]00:00:00(\.0+)?$/

/** The schema of an output as the package writes it. A schema that is none is a mistake of our code. */
export function outputSchemaOf(schema: JsonObject | null): DataSchema | null {
  if (schema === null) return null
  const result = DataSchemaSchema.safeParse(schema)
  if (!result.success) throw new TypeError(`This is no output schema of a read: ${result.error.issues[0]!.message}`)
  return result.data
}

export function shapeRows({ columns, rows }: RawAnswer, schema: DataSchema | null, zone: { name: string; isGiven: boolean }): Shaped {
  const names = columns.map(({ name }) => name)
  const twice = names.find((name, index) => name === '' || names.indexOf(name) !== index)
  if (twice !== undefined) throw new SqlFailure('refused', 'bad_query', twice === '' ? 'A column of the query has no name. Give it the name of a field of the output with "as".' : `Two columns of the query have the name "${twice}".`)

  const row = schema?.type === 'array' ? schema.items : schema
  const fields = row?.type === 'object' ? row.properties : null
  // PostgreSQL writes a name without quotes in small letters: orderId comes as orderid
  const fieldOf = (name: string): string => {
    if (!fields || Object.hasOwn(fields, name)) return name
    const same = Object.keys(fields).filter((field) => field.toLowerCase() === name.toLowerCase())
    return same.length === 1 ? same[0]! : name
  }
  const wanted = columns.map(({ name, kind }, index) => ({ index, kind, name, field: fieldOf(name) })).filter(({ field }) => !fields || Object.hasOwn(fields, field))
  if (fields) {
    const missing = Object.keys(fields).find((field) => row?.type === 'object' && row.required?.includes(field) && !wanted.some((column) => column.field === field))
    if (missing !== undefined) throw new SqlFailure('refused', 'bad_answer', `No column of this read gives the field "${missing}" of its output.`)
  }

  const lost = new Map<string, { why: Lost; column: string; rows: number }>()
  let unclear = 0
  const read = (text: string | null, kind: ColumnKind, column: string, data: DataSchema | undefined): Json | undefined => {
    if (text === null) return data && data.nullable !== true ? undefined : null
    // a day that the database keeps with a time of day, as SQL Server's old type does
    if (kind === 'local_moment' && data?.type === 'string' && data.format === 'date' && MIDNIGHT.test(text)) return text.slice(0, 10)
    const result = toJson(text, kind, { name: zone.name, onUnclear: () => unclear++ })
    if ('value' in result) return data ? asWanted(result.value, data) : result.value
    const key = `${result.lost} ${column}`
    lost.set(key, { why: result.lost, column, rows: (lost.get(key)?.rows ?? 0) + 1 })
    return data && data.nullable !== true ? undefined : null
  }

  const result: Json[] = rows.map((cells) => {
    // a list of single values, or one single value, comes from the first column
    if (row && row.type !== 'object') return read(cells[0] ?? null, columns[0]!.kind, columns[0]!.name, row) ?? null
    const made: Record<string, Json> = {}
    for (const { index, kind, name, field } of wanted) {
      const value = read(cells[index]!, kind, name, fields?.[field])
      if (value !== undefined) made[field] = value
    }
    return made
  })

  const notes = [...lost.values()].map(({ why, column, rows: count }) => LOST[why](column, count === 1 ? 'one row' : `${count} rows`))
  if (unclear > 0) notes.push(`${unclear === 1 ? 'One time falls' : `${unclear} times fall`} into a night when the clock changes, and the database does not say on which side. The earlier one is taken.`)
  if (!zone.isGiven && wanted.some(({ kind }) => kind === 'local_moment') && rows.length > 0) notes.push('The database keeps times without a zone, and the connection does not say which one is meant. They are taken as UTC.')

  if (schema === null) return { output: result, notes }
  if (schema.type !== 'array' && result.length > 1) throw new SqlFailure('refused', 'several_rows', 'This read gives one row, and the database has several. Name the row with its key, or make the output a list.')
  if (schema.type !== 'array' && result.length === 0) return { output: null, notes }
  const fitted = fitData(schema, schema.type === 'array' ? result : result[0])
  if (fitted.ok) return { output: fitted.value, notes }
  const [problem] = fitted.problems
  throw new SqlFailure('refused', 'bad_answer', `The answer does not fit the output of this read${problem!.path.length > 0 ? `, at ${pathText(problem!.path)}` : ''}: ${problem!.message}${notes.length > 0 ? ` ${notes[0]}` : ''}`)
}

/** Databases keep numbers of invoices as numbers, and whole numbers with a point. The value stays the same; only its form is the wanted one. */
function asWanted(value: Json, schema: DataSchema): Json {
  switch (schema.type) {
    case 'string':
      return typeof value === 'number' ? String(value) : value
    case 'integer':
      return typeof value === 'string' && /^-?\d{1,16}(\.0+)?$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : value
    case 'array':
      return Array.isArray(value) ? value.map((item) => asWanted(item, schema.items)) : value
    case 'object':
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
      return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, item !== null && Object.hasOwn(schema.properties, name) ? asWanted(item, schema.properties[name]!) : item]))
    default:
      return value
  }
}
