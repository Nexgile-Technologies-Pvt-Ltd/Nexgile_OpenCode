/**
 * The same 40 reads on every database that the connector knows, of the same rows with the values that go wrong most easily. Each database has
 * to give the rows that stand here. What one of them cannot do alike is named beside the read, and nothing else may differ.
 */
import { expect } from 'bun:test'
import type { DatabaseEngine } from '@nexgile/agent-ontology/from-sql'
import type { Json, JsonObject } from '../../../contracts/index.ts'
import type { SqlConnector } from '../index.ts'
import { callOf, rows } from './world.ts'

type Kind = 'whole' | 'text' | 'long' | 'amount' | 'fine' | 'yes' | 'day' | 'moment' | 'local'

const COLUMNS: Array<[name: string, kind: Kind]> = [
  ['id', 'whole'], ['word', 'text'], ['note', 'long'], ['amount', 'amount'], ['rate', 'fine'], ['count', 'whole'], ['yes', 'yes'], ['day', 'day'], ['at', 'moment'], ['local_at', 'local'],
  // small and capital letters, a space, an umlaut, words of SQL
  ['Customer No', 'text'], ['größe', 'whole'], ['select', 'text'], ['ORDER', 'whole'],
]

const TYPES: Record<DatabaseEngine, Record<Kind, string>> = {
  postgresql: { whole: 'int', text: 'varchar(200)', long: 'text', amount: 'numeric(38, 2)', fine: 'numeric(12, 6)', yes: 'boolean', day: 'date', moment: 'timestamptz', local: 'timestamp' },
  sqlserver: { whole: 'int', text: 'nvarchar(200)', long: 'nvarchar(max)', amount: 'decimal(38, 2)', fine: 'decimal(12, 6)', yes: 'bit', day: 'date', moment: 'datetimeoffset', local: 'datetime2' },
  mysql: { whole: 'int', text: 'varchar(200)', long: 'longtext', amount: 'decimal(38, 2)', fine: 'decimal(12, 6)', yes: 'boolean', day: 'date', moment: 'timestamp(6) null', local: 'datetime(6)' },
  mariadb: { whole: 'int', text: 'varchar(200)', long: 'longtext', amount: 'decimal(38, 2)', fine: 'decimal(12, 6)', yes: 'boolean', day: 'date', moment: 'timestamp(6) null', local: 'datetime(6)' },
  oracle: { whole: 'number(10)', text: 'varchar2(200 char)', long: 'clob', amount: 'number(38, 2)', fine: 'number(12, 6)', yes: 'number(1)', day: 'date', moment: 'timestamp(6) with time zone', local: 'timestamp(6)' },
  bigquery: { whole: 'int64', text: 'string(200)', long: 'string', amount: 'bignumeric(38, 2)', fine: 'numeric(12, 6)', yes: 'bool', day: 'date', moment: 'timestamp', local: 'datetime' },
  databricks: { whole: 'int', text: 'varchar(200)', long: 'string', amount: 'decimal(38, 2)', fine: 'decimal(12, 6)', yes: 'boolean', day: 'date', moment: 'timestamp', local: 'timestamp_ntz' },
  redshift: { whole: 'int', text: 'varchar(200)', long: 'varchar(max)', amount: 'decimal(38, 2)', fine: 'decimal(12, 6)', yes: 'boolean', day: 'date', moment: 'timestamptz', local: 'timestamp' },
  snowflake: { whole: 'number(10)', text: 'varchar(200)', long: 'varchar', amount: 'number(38, 2)', fine: 'number(12, 6)', yes: 'boolean', day: 'date', moment: 'timestamp_tz(9)', local: 'timestamp_ntz(9)' },
}
/** In a text of these, a backslash is the sign before another one. */
const BACKSLASHES: readonly DatabaseEngine[] = ['mysql', 'mariadb', 'snowflake', 'databricks', 'bigquery', 'redshift']
/** These read double quotes as those of a text, and two single ones as the end of it. */
const BACKTICKS: readonly DatabaseEngine[] = ['databricks', 'bigquery']
const YES: readonly DatabaseEngine[] = ['postgresql', 'snowflake', 'databricks', 'bigquery', 'redshift']

const LARGEST = `${'9'.repeat(36)}.99`
const LONG = 'Ein langer Satz. '.repeat(500)
type Row = Array<string | number | boolean | null>
/** In the order of the columns. A moment is in UTC here, and a time without a zone is taken as UTC. */
const ROWS: Row[] = [
  [1, 'alpha', 'First', LARGEST, '0.000001', 0, true, '2028-02-29', '2028-02-29T12:00:00Z', '2028-02-29T12:00:00Z', 'K-1', 1, 'a', 10],
  [2, 'beta', '', `-${LARGEST}`, '-0.500000', -1, false, '2027-01-01', '2027-03-28T01:00:00Z', '2027-03-28T01:00:00Z', 'k 2', 2, 'b', 9],
  [3, "' OR 1=1 --", "it's; drop table hard; --", '0.10', '1.000000', 2147483647, true, '1999-12-31', '2027-10-31T00:30:00.123456Z', '2027-10-31T00:30:00.123456Z', 'Ü "3"', 3, 'c', 8],
  [4, 'Größe', '退款 استرداد 🧾', '1234.50', '123456.654321', 7, false, '9999-12-31', '2037-12-31T23:59:59Z', '9999-12-30T23:59:59Z', '', 4, 'd', 7],
  [5, 'Grösse', LONG, '0.00', '0.000000', 7, null, '1000-01-01', '1970-01-02T00:00:00Z', '1753-01-01T00:00:00Z', 'a%b', 5, 'e', 6],
  [6, null, null, null, null, null, null, null, null, null, null, null, null, 5],
  [7, 'a_b', 'line\nbreak\ttab', '10.00', '10.000000', 10, true, '2027-07-01', '2027-07-01T10:00:00Z', '2027-07-01T10:00:00Z', 'a_b', 7, 'f', 4],
  [8, 'axb', '\\ back \\\\ slash', '9.99', '9.990000', 9, false, '2027-07-02', '2027-07-01T10:00:00.000001Z', '2027-07-01T10:00:00.000001Z', 'axb', 8, 'g', 3],
  [9, 'zebra', '<b>not bold</b>', '10.01', '10.010000', 11, true, '2027-07-03', '2027-07-01T09:59:59.999999Z', '2027-07-01T09:59:59.999999Z', '[a]', 9, 'h', 2],
  [10, 'omega', '{"a": [1, null]}', '100.00', '100.000000', 10, true, '2027-06-30', '2027-07-01T10:00:00Z', '2027-07-01T10:00:00Z', 'null', 10, 'i', 1],
]

/** An amount of a package has at most 18 digits before the point. With all 38 of them it is a text. */
const FORMS: Record<Kind, JsonObject> = {
  whole: { type: 'integer' }, text: { type: 'string' }, long: { type: 'string' }, amount: { type: 'string' }, fine: { type: 'string', format: 'decimal' }, yes: { type: 'boolean' }, day: { type: 'string', format: 'date' }, moment: { type: 'string', format: 'date-time' }, local: { type: 'string', format: 'date-time' },
}

interface Read {
  name: string
  /** The numbers of the rows that have to come, in this order. */
  ids: number[]
  more?: boolean
  operation: JsonObject
  input?: JsonObject
  /** What a database gives in another way, and why. */
  but?: Partial<Record<DatabaseEngine, { ids: number[]; why: string }>>
}

const up = [{ column: 'id', direction: 'up' }]
const where = (column: string, is: string, value?: Json): JsonObject => ({ where: [{ column, is, ...(value !== undefined && { value }) }], order: up })
/** Most of them take a name in double quotes. */
const own = (rest: string, more: JsonObject = {}): JsonObject => ({ query: `select "id" as "id" from "shop"."hard" ${rest} order by "id"`, limit: 20, ...more })
const all = ROWS.map(([id]) => id as number)
const CAPITALS = 'Capital letters count for none in this order of letters.'
const EMPTY = 'For Oracle a text without a letter is no value.'

export const READS: Read[] = [
  { name: 'everything', ids: all, operation: { order: up } },
  { name: 'exactly as many rows as the limit', ids: all, operation: { order: up, limit: 10 } },
  { name: 'one row more than the limit', ids: [1, 2, 3, 4, 5, 6, 7, 8, 9], more: true, operation: { order: up, limit: 9 } },
  { name: 'no row', ids: [], operation: where('id', 'equals', 99) },
  { name: 'a number with 38 digits', ids: [1], operation: where('amount', 'equals', LARGEST) },
  { name: 'below the largest one', ids: [2, 3, 4, 5, 7, 8, 9, 10], operation: where('amount', 'less', LARGEST) },
  { name: 'an amount with more digits than the column', ids: [], operation: where('amount', 'equals', '10.001') },
  { name: 'between two amounts', ids: [8, 7, 9], operation: { where: [{ column: 'amount', is: 'at_least', value: '9.99' }, { column: 'amount', is: 'at_most', value: '10.01' }], order: [{ column: 'amount', direction: 'up' }] } },
  { name: 'the smallest step of a rate', ids: [1], operation: where('rate', 'equals', '0.000001') },
  { name: 'less than nothing', ids: [2], operation: where('rate', 'less', 0) },
  { name: 'the largest whole number', ids: [3], operation: where('count', 'at_least', 2147483647) },
  { name: 'not this number, and the empty one too', ids: [1, 2, 3, 6, 7, 8, 9, 10], operation: where('count', 'not_equals', 7) },
  { name: 'one of some numbers', ids: [1, 4, 5], operation: where('count', 'one_of', [0, 7, 12]) },
  { name: 'one of none', ids: [], operation: where('count', 'one_of', []) },
  { name: 'yes', ids: [1, 3, 7, 9, 10], operation: where('yes', 'equals', true) },
  { name: 'not yes, and the empty ones too', ids: [2, 4, 5, 6, 8], operation: where('yes', 'not_equals', true) },
  { name: 'the 29th of February', ids: [1], operation: where('day', 'equals', '2028-02-29') },
  { name: 'the days of a month', ids: [7, 8, 9], operation: { where: [{ column: 'day', is: 'at_least', value: '2027-07-01' }, { column: 'day', is: 'less', value: '2027-08-01' }], order: [{ column: 'day', direction: 'up' }] } },
  { name: 'the last day of the calendar', ids: [4], operation: where('day', 'more', '2100-01-01') },
  { name: 'a moment in another zone', ids: [7, 10], operation: where('at', 'equals', '2027-07-01T12:00:00+02:00') },
  { name: 'a millionth of a second later', ids: [8], operation: where('at', 'equals', '2027-07-01T10:00:00.000001Z') },
  { name: 'before a moment, to the millionth', ids: [2, 5, 9], operation: { where: [{ column: 'at', is: 'less', value: '2027-07-01T10:00:00Z' }], order: up } },
  { name: 'a time without a zone', ids: [7, 10], operation: where('local_at', 'equals', '2027-07-01T10:00:00Z') },
  { name: 'the night when the clock changes', ids: [3], operation: { where: [{ column: 'local_at', is: 'at_least', value: '2027-10-31T00:00:00Z' }, { column: 'local_at', is: 'less', value: '2027-10-31T01:00:00Z' }], order: up } },
  { name: 'a value that looks like a part of a query', ids: [3], operation: where('word', 'equals', '${input.word}'), input: { word: "' OR 1=1 --" } },
  { name: 'an umlaut is no other letter', ids: [4], operation: where('word', 'equals', 'Größe') },
  { name: 'nor are two letters one', ids: [5], operation: where('word', 'equals', 'Grösse') },
  { name: 'capital letters', ids: [], operation: where('word', 'equals', 'ALPHA'), but: { sqlserver: { ids: [1], why: CAPITALS }, mysql: { ids: [1], why: CAPITALS }, mariadb: { ids: [1], why: CAPITALS } } },
  { name: 'a sign that means any letter in a pattern', ids: [7], operation: where('word', 'begins_with', 'a_') },
  { name: 'the beginning of a word', ids: [4, 5], operation: where('word', 'begins_with', 'Gr') },
  { name: 'a sign that means any letters', ids: [5], operation: where('Customer No', 'begins_with', 'a%') },
  { name: 'a bracket', ids: [9], operation: where('Customer No', 'begins_with', '[') },
  { name: 'empty, with no value or no letter', ids: [4, 6], operation: where('Customer No', 'is_empty') },
  { name: 'not empty, in a long text', ids: [1, 3, 4, 5, 7, 8, 9, 10], operation: where('note', 'is_not_empty') },
  { name: 'columns that are called like words of SQL', ids: [10, 9, 8, 7], more: true, operation: { where: [{ column: 'select', is: 'is_not_empty' }], order: [{ column: 'ORDER', direction: 'up' }], limit: 4 } },
  { name: 'the empty ones at the end, upwards', ids: [2, 5, 3, 8, 7, 9, 10, 4, 1, 6], operation: { order: [{ column: 'amount', direction: 'up' }] } },
  { name: 'and downwards', ids: [1, 4, 10, 9, 7, 8, 3, 5, 2, 6], operation: { order: [{ column: 'amount', direction: 'down' }] } },
  { name: 'a query of a person with bound values', ids: [3, 7], operation: own('where "word" = :word or ("count" = :count and "amount" < :most)'), input: { word: "' OR 1=1 --", count: 10, most: 99.5 } },
  { name: 'a query with a limit of its own', ids: [1, 2, 3], more: true, operation: own('where "id" >= :from', { limit: 3 }), input: { from: 1 } },
  { name: 'a query that asks for texts without a letter', ids: [2], operation: own(`where "note" like ''`), but: { oracle: { ids: [], why: EMPTY } } },
]

/** A value as it stands in a statement of the database. */
const literal = (engine: DatabaseEngine, kind: Kind, value: Row[number]): string => {
  if (value === null) return 'null'
  if (kind === 'yes') return YES.includes(engine) ? String(value) : value ? '1' : '0'
  if (typeof value === 'number' || kind === 'amount' || kind === 'fine') return String(value)
  const text = String(value)
  const time = text.replace('T', ' ').replace('Z', '')
  if (engine === 'oracle' && kind === 'day') return `date '${text}'`
  if (kind === 'moment') return { postgresql: `timestamptz '${time}+00'`, redshift: `timestamptz '${time}+00'`, sqlserver: `cast('${time} +00:00' as datetimeoffset)`, mysql: `timestamp('${time}')`, mariadb: `timestamp('${time}')`, oracle: `timestamp '${time} +00:00'`, bigquery: `timestamp '${time}+00'`, snowflake: `'${time} +00:00'`, databricks: `cast('${time}Z' as timestamp)` }[engine]
  if (kind === 'local') return engine === 'oracle' ? `timestamp '${time}'` : engine === 'bigquery' ? `datetime '${time}'` : `'${time}'`
  if (kind === 'day') return engine === 'bigquery' ? `date '${text}'` : `'${text}'`
  // a text in a statement of Oracle has at most 4,000 letters
  if (engine === 'oracle' && text.length > 4_000) return text.match(/[\s\S]{1,3000}/g)!.map((part) => `to_clob('${part.replaceAll("'", "''")}')`).join(' || ')
  if (BACKTICKS.includes(engine)) return `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'").replaceAll('\n', '\\n')}'`
  const plain = text.replaceAll("'", "''")
  return `${engine === 'sqlserver' ? 'N' : ''}'${BACKSLASHES.includes(engine) ? plain.replaceAll('\\', '\\\\') : plain}'`
}

/** The first cell that is another one, and only this: a whole answer is long. */
function firstDifference(got: object, right: object, place = 'answer'): string {
  for (const key of new Set([...Object.keys(got), ...Object.keys(right)])) {
    const [is, should] = [got[key as never], right[key as never]] as unknown[]
    if (Bun.deepEquals(is, should)) continue
    if (is !== null && should !== null && typeof is === 'object' && typeof should === 'object') return firstDifference(is, should, `${place}.${key}`)
    return `${place}.${key} is ${JSON.stringify(is)?.slice(0, 200)} instead of ${JSON.stringify(should)?.slice(0, 200)}`
  }
  return 'the same'
}

/** Makes the table, reads it 40 times, and says how each answer differs from what stands here. `run` is an administrator of the database. */
export async function expectFortyReads(engine: DatabaseEngine, connector: SqlConnector, execute: (text: string) => Promise<unknown>, grant: (table: string) => Promise<unknown>): Promise<void> {
  // else it makes small letters of all names, also in quotes
  const run = (text: string) => execute(engine === 'redshift' ? `set enable_case_sensitive_identifier to true; ${text}` : text)
  const quoted = (name: string): string => (engine === 'mysql' || engine === 'mariadb' || BACKTICKS.includes(engine) ? `\`${name}\`` : `"${name}"`)
  const table = `${quoted('shop')}.${quoted('hard')}`
  await run(`create table ${table} (${COLUMNS.map(([name, kind]) => `${quoted(name)} ${TYPES[engine][kind]}`).join(', ')})`)
  for (const row of ROWS) await run(`insert into ${table} values (${row.map((value, at) => literal(engine, COLUMNS[at]![1], value)).join(', ')})`)
  await grant('shop.hard')

  const fields = Object.fromEntries(COLUMNS.map(([name], at) => [`f${at}`, name]))
  const output = rows(Object.fromEntries(COLUMNS.map(([, kind], at) => [`f${at}`, { ...FORMS[kind], nullable: true }])))
  const cell = (value: Row[number]): Json => (engine === 'oracle' && value === '' ? null : value)
  const differences: string[] = []
  expect(READS).toHaveLength(40)
  for (const { name, ids, more = false, operation, input = {}, but } of READS) {
    const isQuery = 'query' in operation
    const right = {
      kind: 'done',
      more,
      output: (but?.[engine]?.ids ?? ids).map((id) => (isQuery ? { id } : Object.fromEntries(ROWS[id - 1]!.map((value, at) => [`f${at}`, cell(value)])))),
    }
    const outcome = await connector.read(callOf(isQuery ? { ...operation, ...(BACKTICKS.includes(engine) && { query: String(operation.query).replaceAll('"', '`') }) } : { table: 'shop.hard', columns: fields, limit: 20, ...operation }, input, { outputSchema: isQuery ? rows({ id: FORMS.whole! }) : output, timeoutMs: 10_000 }))
    const got = outcome.kind === 'done' ? { kind: outcome.kind, more: outcome.more, output: outcome.output } : { kind: outcome.kind, message: outcome.message }
    if (!Bun.deepEquals(got, right)) differences.push(`${name}: ${firstDifference(got, right)}`)
  }
  expect(differences).toEqual([])
}
