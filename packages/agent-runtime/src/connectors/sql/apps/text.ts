/** The statement of a read, in the SQL of DuckDB and with each value in it: what goes to the system is made out of its text (reading.ts), so the values have to stand there. */
import type { Question, Scalar } from '../driver.ts'
import type { Dialect, Made, Value } from '../plain.ts'
import { checkNames, queryText, tableText, type TableColumn } from '../plain.ts'
import { numberText, type SimpleKind } from '../values.ts'
import type { AppField, AppTable, FieldType } from './app.ts'
import { type Edit, edited, low, quoted, wordsIn } from './tree.ts'

const KINDS: Readonly<Record<FieldType, SimpleKind>> = { text: 'text', whole: 'integer', decimal: 'decimal', double: 'float', yes_no: 'boolean', day: 'date', clock: 'clock', moment: 'moment', local: 'local_moment' }
export const kindOf = ({ type }: Pick<AppField, 'type'>): SimpleKind => KINDS[type]
/** DuckDB reads its statement up to the first sign 0, so a value with one is put together there. */
export const inText = (text: string): string => {
  const parts = text.split('\u0000').map((part) => `'${part.replaceAll("'", "''")}'`)
  return parts.length === 1 ? parts[0]! : `(${parts.join(' || chr(0) || ')})`
}

/** A value has its place in the text by this name until it stands there itself. */
const PLACE = 'nx_value_'
export const duckdbDialect: Dialect = {
  quoted,
  place: (at) => `${PLACE}${at}`,
  given: (_, name) => name,
  typed: ({ kind }, text, place) => (kind === 'date' ? `cast(${place(text)} as date)` : kind === 'moment' ? `cast(${place(text)} as timestamptz)` : kind === 'local_moment' ? `cast(${place(text)} as timestamp)` : kind === 'clock' ? `cast(${place(text)} as time)` : place(kind === 'boolean' ? String(text === '1' || text === 'true' || text === 't') : text, 'plain')),
  number: (text, place) => place(text, 'plain'),
  flag: (value, place) => place(String(value), 'plain'),
  compared: (_, name, sign, text, place) => `${name} ${sign} ${place(text)}`,
  beginsWith: (_, name, text, place) => `starts_with(lower(${name}), lower(${place(text)}))`,
  isEmpty: ({ kind }, name) => (kind === 'text' ? `(${name} is null or ${name} = '')` : `(${name} is null)`),
  sorted: (_, name, isDown) => `${name} ${isDown ? 'desc' : 'asc'} nulls last`,
  limited: (text, rows) => `${text} limit ${rows}`,
  nothing: 'null',
  list: (items: readonly Scalar[], place) => `[${items.map((item) => (typeof item === 'number' ? place(numberText(item) ?? String(item), 'plain') : typeof item === 'boolean' ? place(String(item), 'plain') : place(item))).join(', ')}]`,
}

function filled({ text, values }: Made): string {
  const written = ({ text: value, as }: Value): string => (value === null ? 'null' : as === 'plain' ? value : inText(value))
  const edits = wordsIn(text).flatMap(({ kind, text: word, from, to }): Edit[] => (kind === 'word' && word.startsWith(PLACE) ? [{ from, to, by: written(values[Number(word.slice(PLACE.length)) - 1]!) }] : []))
  return edited(text, edits)
}

/** `tableOf`: for a read with a table and conditions alone. */
export function textOf(question: Question, limit: number, zone: string, tableOf: (path: readonly string[]) => AppTable): string {
  if (question.kind === 'query') return question.values.size === 0 && question.parts.every((part) => typeof part === 'string') ? question.parts.join('') : filled(queryText(duckdbDialect, question))
  const table = tableOf(question.table)
  const described = new Map(table.fields.map((field): [string, TableColumn] => [low(field.name), { name: field.name, kind: kindOf(field), type: field.said, canBeEmpty: true }]))
  const names = [...question.columns.map(([, column]) => column), ...question.where.map(({ column }) => column), ...question.order.map(({ column }) => column)]
  // the names of a package can have other capitals
  return filled(tableText(duckdbDialect, { ...question, table: [table.schema, table.name] }, limit, new Map(names.flatMap((name) => { const column = described.get(low(name)); return column ? [[name, column] as const] : [] })), zone))
}
export { checkNames }
