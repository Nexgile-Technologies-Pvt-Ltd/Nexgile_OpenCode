/**
 * Conditions and formulas over the rows of a table (DAT-4) on a real server of each system. One table has everything that systems see in different
 * ways: empty texts, capitals, accents, signs of a pattern, days at midnight, times in two zones, numbers that lose digits. What has to come out
 * is worked out here a second time, row by row and without any SQL, so all systems are held against the same answers.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { checkMap, type DatabaseToCheck } from '@nexgile/agent-ontology/checks'
import type { EntryContent, MapEntry } from '@nexgile/agent-ontology/entry'
import type { DatabaseEngine, TableDescription } from '@nexgile/agent-ontology/from-sql'
import { isAsWritten, QUESTION_SQL, RowsWriter, written, writeNumber, type AskedRows, type Asking, type Clocks } from '@nexgile/agent-ontology/questions'
import { clockAt, parseDay, parseExpression, parseMoment, writeDay, type Expr } from '@nexgile/agent-spec/expr'
import { checkNumber, checkRows } from '@nexgile/agent-spec/meanings'
import { ObjectSchema } from '@nexgile/agent-spec/schema'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'

/** A server with a place of its own for this run. */
export interface MeaningsServer {
  /** For `openDatabase`, or what opens a warehouse, which has a connection and no address. */
  url: string | (() => OpenedDatabase)
  /** The schema of the table, as the system keeps its name. */
  schema: string
  run(statement: string): Promise<unknown>
  close(): Promise<void>
}

interface Types { id: string; code: string; text: (length: number) => string; amount: string; count: string; half: string; yes: string; day: string; local: string; instant: string }
const POSTGRES: Types = { id: 'int primary key', code: 'char(4)', text: (n) => `varchar(${n})`, amount: 'numeric(14, 2)', count: 'int', half: 'double precision', yes: 'boolean', day: 'date', local: 'timestamp', instant: 'timestamptz' }
const MYSQL: Types = { ...POSTGRES, amount: 'decimal(14, 2)', half: 'double', yes: 'tinyint(1)', local: 'datetime(3)', instant: 'timestamp(3) null' }
const TYPES: Record<DatabaseEngine, Types> = {
  postgresql: POSTGRES, mysql: MYSQL, mariadb: MYSQL,
  sqlserver: { ...POSTGRES, text: (n) => `nvarchar(${n})`, amount: 'decimal(14, 2)', half: 'float', yes: 'bit', local: 'datetime2(3)', instant: 'datetimeoffset(3)' },
  oracle: { id: 'number(9) primary key', code: 'char(4 char)', text: (n) => `varchar2(${n} char)`, amount: 'number(14, 2)', count: 'number(9)', half: 'binary_double', yes: 'number(1)', day: 'date', local: 'timestamp(3)', instant: 'timestamp(3) with time zone' },
  bigquery: { ...POSTGRES, id: 'int64 not null primary key not enforced', code: 'string(4)', text: (n) => `string(${n})`, amount: 'numeric(14, 2)', count: 'int64', half: 'float64', yes: 'bool', local: 'datetime', instant: 'timestamp' },
  databricks: { ...POSTGRES, id: 'int not null primary key', amount: 'decimal(14, 2)', half: 'double', local: 'timestamp_ntz', instant: 'timestamp' },
  redshift: { ...POSTGRES, id: 'int not null primary key', amount: 'decimal(14, 2)' },
  snowflake: { ...POSTGRES, id: 'number(9) not null primary key', amount: 'number(14, 2)', count: 'number(9)', half: 'float', local: 'timestamp_ntz(9)', instant: 'timestamp_tz(9)' },
}
/** These take "de" for "DE". The others do not. */
const IGNORES_CAPITALS: readonly DatabaseEngine[] = ['sqlserver', 'mysql', 'mariadb']

const IS_WAREHOUSE: ReadonlySet<DatabaseEngine> = new Set(['snowflake', 'databricks', 'bigquery', 'redshift'])

type Value = string | number | boolean | null
type Row = Record<string, Value>
const CLOCKS: Clocks = { from: 'America/New_York', to: 'Europe/Berlin' }
const ASKING: Asking = { today: '2027-03-31', person: { id: 'u-7', email: 'Mia@Acme.test' } }

/** Name of the field, its column when that is another one, its shape, and its type in the table. */
const FIELDS = {
  id: { type: 'integer' },
  region: { type: 'string', column: 'ctry cd' },
  state: { type: 'string' },
  city: { type: 'string', column: 'Größe "x"' },
  other_city: { type: 'string' },
  sales_person: { type: 'string', personal: true },
  person_id: { type: 'string' },
  net: { type: 'string', format: 'decimal' },
  qty: { type: 'integer', column: 'order' },
  weight: { type: 'string', format: 'decimal' },
  paid: { type: 'boolean' },
  day: { type: 'string', format: 'date' },
  /** A day in a column for times. It stays this day by every clock. */
  booked: { type: 'string', format: 'date' },
  placed: { type: 'string', format: 'date-time' },
  sent: { type: 'string', format: 'date-time' },
} as const
const EVERY = ['show', 'group', 'add_up', 'join']
const RIGHTS = (name: string) => (['net', 'qty', 'weight', 'id'].includes(name) ? EVERY : ['show', 'group', 'join'])
const columnOf = (engine: DatabaseEngine, name: string): string => { const { column = name } = FIELDS[name as keyof typeof FIELDS] as { column?: string }; return engine === 'oracle' ? column.replaceAll('"', '') : column }
/** Oracle has no name with a quote in it. */
const objectOf = (engine: DatabaseEngine) => ObjectSchema.parse({
  id: 'order', title: 'Orders', description: 'All orders.', key: ['id'], state: 'draft', source: { kind: 'database', ref: 'made-up' }, owner: 'role:finance', valid: { from: '2026-01-01', until: null },
  fields: Object.fromEntries(Object.entries(FIELDS).map(([name, shape]) => [name, { nullable: true, ...shape, ...('column' in shape && { column: columnOf(engine, name) }), agents_may: RIGHTS(name) }])),
})

const CITIES = ['München', 'MÜNCHEN', 'Munchen', '100% wool', '50_50', "O'Brien; --", '[x]', 'a|b', '北京', '😀 shop', '', '  ', null, 'x\\y']
const MOMENTS = [
  // the night in which a day of Berlin begins, in summer and in winter, and the hours in which a clock changes
  '2027-03-30T21:59:59.000Z', '2027-03-30T22:00:00.000Z', '2027-01-01T22:59:59.999Z', '2027-01-01T23:00:00.000Z', '2027-03-28T00:59:59.000Z', '2027-03-28T01:00:00.000Z', '2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z',
  '2026-12-31T12:00:00.000Z', '2015-07-01T03:00:00.000Z', '1999-12-31T23:30:00.000Z', null,
]
const pick = <T>(all: readonly T[], at: number): T => all[at % all.length]!
/** 84 rows: enough that each value of one column meets several of each other one. */
const ROWS: Row[] = Array.from({ length: 84 }, (_, index): Row => {
  const day = index % 11 === 0 ? null : writeDay(parseDay('2026-12-29')! + (index % 8) * 13)
  return {
    id: index + 1,
    region: pick(['DE', 'AT', 'CH', 'FR', null, 'de', '', 'DEU'], index),
    state: pick(['open', 'shipped', 'cancelled', 'Cancelled', '', null, 'cancelléd'], index),
    city: pick(CITIES, index), other_city: pick(CITIES, index % 3 === 0 ? index : index * 5 + 1),
    sales_person: pick(['mia@acme.test', 'MIA@ACME.TEST', 'eddie@acme.test', null, ''], index),
    person_id: pick(['u-7', 'u-8', null], index),
    net: pick(['100.10', '-5.55', '0.00', null, '99999999.99', '0.01', '12345.67'], index),
    qty: pick([1, 2, 3, null, 0, 1000000], index),
    weight: pick([0.5, 1.25, null, 3, 0.125], index),
    paid: pick([true, false, null], index),
    day, booked: pick([day, '2027-01-01', null, '2027-03-31'], index),
    placed: pick(MOMENTS, index), sent: pick(MOMENTS, index * 7 + 3),
  }
})

// --- What has to come out, without a database -----------------------------------------------------------------------------

interface World { ignoresCapitals: boolean; clocks: Clocks }
const isBlank = (value: Value | undefined): boolean => value === null || value === undefined || (typeof value === 'string' && value.trim() === '')
const dayOfMoment = (moment: string, zone: string): string => writeDay(clockAt(parseMoment(moment)!, zone).day)

/** A value of an expression: a text, a number as a fraction would be too much here, so numbers are compared with room for the last digit. */
function valueOf(expr: Expr, row: Row, world: World): { is: 'text' | 'address' | 'number' | 'day' | 'flag'; value: Value } {
  switch (expr.kind) {
    case 'literal': {
      const value = expr.value
      return expr.type === 'text' ? { is: 'text', value } : expr.type === 'date' ? { is: 'day', value } : expr.type === 'boolean' ? { is: 'flag', value } : { is: 'number', value: Number(value) }
    }
    case 'reference': {
      const { reference } = expr
      if (reference.root === 'person') return reference.field === 'email' ? { is: 'address', value: ASKING.person!.email } : { is: 'text', value: ASKING.person!.id }
      if (reference.root !== 'row') throw new Error('Only columns and the person are here.')
      const name = reference.path[0]! as keyof typeof FIELDS
      const shape = FIELDS[name] as { type: string; format?: string }
      const value = row[name]!
      if (shape.type === 'boolean') return { is: 'flag', value }
      if (shape.format === 'date') return { is: 'day', value }
      if (shape.format === 'date-time') return { is: 'day', value: value === null ? null : dayOfMoment(String(value), world.clocks.to) }
      return shape.type === 'integer' || shape.format === 'decimal' ? { is: 'number', value: value === null ? null : Number(value) } : { is: 'text', value }
    }
    case 'minus': { const { value } = valueOf(expr.of, row, world); return { is: 'number', value: value === null ? null : -Number(value) } }
    case 'math': {
      const [left, right] = [valueOf(expr.left, row, world).value, valueOf(expr.right, row, world).value]
      if (left === null || right === null || (expr.op === '/' && Number(right) === 0)) return { is: 'number', value: null }
      const [a, b] = [Number(left), Number(right)]
      return { is: 'number', value: expr.op === '+' ? a + b : expr.op === '-' ? a - b : expr.op === '*' ? a * b : a / b }
    }
    case 'call': {
      if (expr.name === 'today') return { is: 'day', value: ASKING.today }
      if (expr.name === 'days_between') {
        const [from, to] = expr.args.map((arg) => valueOf(arg, row, world).value) as [Value, Value]
        return { is: 'number', value: from === null || to === null ? null : parseDay(String(to))! - parseDay(String(from))! }
      }
      return { is: 'flag', value: holds(expr, row, world) }
    }
    default: return { is: 'flag', value: holds(expr, row, world) }
  }
}
function compared(op: '==' | '!=' | '<' | '<=' | '>' | '>=', a: ReturnType<typeof valueOf>, b: ReturnType<typeof valueOf>, world: World): boolean {
  if (op === '!=') return !compared('==', a, b, world)
  if (a.is === 'flag') return (a.value === true) === (b.value === true)
  if (a.value === null || b.value === null) return false
  if (a.is === 'number') {
    const [left, right] = [Number(a.value), Number(b.value)]
    const isSame = Math.abs(left - right) < 1e-9 * Math.max(1, Math.abs(left))
    return op === '==' ? isSame : op === '<' ? left < right && !isSame : op === '>' ? left > right && !isSame : op === '<=' ? left < right || isSame : left > right || isSame
  }
  if (a.is === 'day') return op === '==' ? a.value === b.value : op === '<' ? a.value < b.value : op === '>' ? a.value > b.value : op === '<=' ? a.value <= b.value : a.value >= b.value
  if (isBlank(a.value) || isBlank(b.value)) return false
  const isLoose = world.ignoresCapitals || a.is === 'address' || b.is === 'address'
  const letters = (value: Value) => (isLoose ? String(value).toUpperCase() : String(value))
  return letters(a.value) === letters(b.value)
}
function holds(expr: Expr, row: Row, world: World): boolean {
  switch (expr.kind) {
    case 'not': return !holds(expr.of, row, world)
    case 'logic': return expr.op === 'and' ? holds(expr.left, row, world) && holds(expr.right, row, world) : holds(expr.left, row, world) || holds(expr.right, row, world)
    case 'compare': return compared(expr.op, valueOf(expr.left, row, world), valueOf(expr.right, row, world), world)
    case 'call': {
      const [first, ...others] = expr.args.map((arg) => valueOf(arg, row, world))
      if (expr.name === 'is_missing') return isBlank(first!.value)
      if (expr.name === 'one_of') return others.some((other) => compared('==', first!, other, world))
      const letters = (value: Value) => (world.ignoresCapitals ? String(value).toUpperCase() : String(value))
      if (first!.value === null || isBlank(others[0]!.value)) return false
      return expr.name === 'contains' ? letters(first!.value).includes(letters(others[0]!.value)) : letters(first!.value).startsWith(letters(others[0]!.value))
    }
    default: return valueOf(expr, row, world).value === true
  }
}

/** The rows that only one of the two has, so that a mistake is found quickly. */
const different = (text: string, there: number[] | string, here: number[]) => ({ text, ...(typeof there === 'string' ? { there } : { onlyThere: JSON.stringify(there.filter((id) => !here.includes(id))), onlyHere: JSON.stringify(here.filter((id) => !there.includes(id))) }) })

const CONDITIONS = [
  'region == "DE"', 'region != "DE"', 'not region == "DE"', 'one_of(region, "DE", "AT")', 'not one_of(region, "DE", "AT")',
  'state != "cancelled"', 'state == "cancelled"', 'state == "cancelléd"', 'is_missing(state)', 'not is_missing(state)',
  'city == "München"', 'city == "Munchen"', `city == "O'Brien; --"`, 'city == "100% wool"', 'city == "北京"', 'city == "😀 shop"', 'city != "München"', 'city == other_city', 'city != other_city',
  'contains(city, "%")', 'contains(city, "_")', 'contains(city, "[")', 'contains(city, "|")', `contains(city, "'")`, 'contains(city, "ünch")', 'not contains(city, "ünch")', 'starts_with(city, "M")', 'starts_with(city, "50_")', 'starts_with(city, "😀")', 'contains(city, "\\\\")', 'contains(city, other_city)',
  'sales_person == ${person.email}', 'sales_person != ${person.email}', 'person_id == ${person.id}', 'is_missing(sales_person)',
  'net > 0', 'net >= 0.01', 'net == -5.55', 'net != 0', '-net > 0', 'net * qty > 1000', 'net / qty > 50', 'not net / qty > 50', 'net + 1 < 2', 'qty == 0', 'qty - 1 >= 1', 'weight == 0.125', 'weight < 1.25', 'is_missing(net)', 'net == qty', 'qty * qty > 100000000000',
  'paid', 'not paid', 'paid == true', 'paid == false', 'paid != true', 'is_missing(paid)', 'paid == is_missing(net)',
  'day == 2026-12-29', 'day >= 2027-01-11', 'day < 2027-01-11', 'day > today()', 'day <= today()', 'day != 2026-12-29', 'not day > 2027-01-11', 'day == booked', 'day <= booked', 'booked == 2027-01-01', 'booked < 2027-03-31', 'today() > 2027-01-01', 'not today() > 2027-01-01',
  'placed == 2027-03-31', 'placed == 2027-01-01', 'placed == 2027-01-02', 'placed >= 2027-03-28', 'placed > 2027-01-01', 'placed <= 2027-01-01', 'placed < 2027-01-02', 'placed != 2027-01-01', 'placed == sent', 'placed < sent', 'is_missing(placed)',
  'sent == 2027-03-31', 'sent == 2027-03-30', 'sent >= 2027-01-02', 'sent < 2016-01-01', 'sent == day', 'sent >= day',
  'days_between(day, today()) <= 30', 'days_between(placed, sent) > 0', 'days_between(day, booked) == 0', 'days_between(today(), day) < 0', 'not days_between(placed, sent) > 0', 'days_between(2027-01-01, sent) >= 1',
  '(region == "DE" and state != "cancelled") or net > 10000', 'not (region == "DE" and state == "open")', 'not (region == "DE" or paid)', '(region == "DE" or region == "AT") and not (paid and qty > 1)',
]

/** What a formula comes to, with a number for each function. Only as exact as JavaScript counts, so what is compared are eleven digits. */
function worksOut(expr: Expr, rows: readonly Row[], world: World): number | null {
  switch (expr.kind) {
    case 'literal': return Number(expr.value)
    case 'minus': { const of = worksOut(expr.of, rows, world); return of === null ? null : -of }
    case 'math': {
      const [a, b] = [worksOut(expr.left, rows, world), worksOut(expr.right, rows, world)]
      return a === null || b === null || (expr.op === '/' && b === 0) ? null : expr.op === '+' ? a + b : expr.op === '-' ? a - b : expr.op === '*' ? a * b : a / b
    }
    case 'call': {
      const [value, condition] = expr.name === 'count' ? [undefined, expr.args[0]] : expr.args
      const some = condition ? rows.filter((row) => holds(condition, row, world)) : rows
      if (expr.name === 'count') return some.length
      const values = some.map((row) => valueOf(value!, row, world)).filter((one) => (one.is === 'text' ? !isBlank(one.value) : one.value !== null))
      if (expr.name === 'count_different') return new Set(values.map(({ is, value: one }) => (is === 'text' && world.ignoresCapitals ? String(one).toUpperCase() : one))).size
      const numbers = values.map((one) => Number(one.value))
      const sum = numbers.reduce((all, one) => all + one, 0)
      return expr.name === 'sum' ? sum : numbers.length === 0 ? null : expr.name === 'average' ? sum / numbers.length : expr.name === 'min' ? Math.min(...numbers) : Math.max(...numbers)
    }
    default: throw new Error('A formula has functions and numbers.')
  }
}
const FORMULAS: [formula: string, where?: string][] = [
  ['sum(net)'], ['sum(net)', 'state != "cancelled"'], ['sum(net)', 'net > 100000000'], ['sum(net * qty)'], ['sum(net - net * 0.19)'], ['sum(qty * qty)'], ['sum(weight)'], ['sum(net, region == "DE") / sum(net)'],
  ['average(net)'], ['average(net)', 'is_missing(net)'], ['average(qty)'], ['average(weight, paid)'], ['average(net / 3)'], ['min(net)'], ['max(net)'], ['min(net)', 'region == "XX"'], ['max(days_between(day, booked))'], ['average(days_between(placed, sent))'],
  ['count()'], ['count(paid)'], ['count(not paid)'], ['count(not is_missing(net))'], ['100 * count(sent <= day) / count()'], ['count() / count(region == "XX")'], ['1 - 2 * count(paid) / count()'], ['-(sum(net))'], ['sum(net) / 7 / 11'],
  ['count_different(id)'], ['count_different(day)'], ['count_different(placed)'], ['count_different(state, not is_missing(day))'], ['count_different(paid)'], ['count_different(net)'], ['sum(net, city == "München" and other_city != "x") - sum(net, city == "50_50")', 'not is_missing(city)'],
]

/** Conditions put together by chance, the same ones in each run. */
function madeUp(count: number): string[] {
  let seed = 20_271
  const next = (below: number): number => { seed = (seed * 48_271) % 2_147_483_647; return seed % below }
  const of = <T>(all: readonly T[]): T => all[next(all.length)]!
  const [equal, order] = [['==', '!='], ['==', '!=', '<', '<=', '>', '>=']]
  const number = (depth = 0): string => (depth > 1 || next(3) > 0 ? of(['net', 'qty', 'weight', '0', '1.5', '100.1']) : `(${number(depth + 1)} ${of(['+', '-', '*', '/'])} ${number(depth + 1)})`)
  const column = () => of(['net', 'qty', 'weight'])
  const day = () => of(['day', 'booked', 'placed', 'sent', '2027-01-01', '2027-03-31', 'today()'])
  const atom = (): string => of([
    () => `region ${of(equal)} ${of(['"DE"', '"de"', '"FR"'])}`, () => `state ${of(equal)} ${of(['"open"', '"cancelled"', '"Cancelled"'])}`, () => `city ${of(equal)} ${of(['other_city', '"München"', '"munchen"'])}`,
    () => `${of(['contains', 'starts_with'])}(${of(['city', 'state', 'region'])}, ${of(['"n"', '"C"', '"ü"', '"D"', 'state'])})`, () => `is_missing(${of(Object.keys(FIELDS))})`, () => 'paid', () => `paid ${of(equal)} ${of(['true', 'false'])}`,
    () => `${column()} ${of(order)} ${number()}`, () => `${number()} ${of(order)} ${column()}`, () => `${of(['day', 'booked', 'placed', 'sent'])} ${of(order)} ${day()}`, () => `${day()} ${of(order)} ${of(['day', 'placed'])}`, () => `days_between(${day()}, ${day()}) ${of(order)} ${of(['0', '30', '-10', 'qty'])}`,
    () => `sales_person ${of(equal)} \${person.email}`, () => `one_of(${of(['region', 'state'])}, "DE", "open", "CH")`,
  ])()
  const condition = (depth: number): string => (depth === 0 || next(4) === 0 ? atom() : next(4) === 0 ? `not (${condition(depth - 1)})` : `(${condition(depth - 1)} ${of(['and', 'or'])} ${condition(depth - 1)})`)
  return Array.from({ length: count }, () => condition(3))
}

export function meaningTests(engine: DatabaseEngine, start: () => Promise<MeaningsServer>): void {
  const sql = QUESTION_SQL[engine]
  const types = TYPES[engine]
  const OBJECT = objectOf(engine)
  const world: World = { ignoresCapitals: IGNORES_CAPITALS.includes(engine), clocks: CLOCKS }
  const table = `orders_${randomBytes(3).toString('hex')}`
  let server: MeaningsServer
  let opened: OpenedDatabase
  let described: TableDescription
  let asked: AskedRows

  /** A time by the clock of the database, and one with its zone. */
  const localOf = (moment: string): string => { const { day, time } = clockAt(parseMoment(moment)!, CLOCKS.from); return `${writeDay(day)} ${new Date(Number(time / 1_000_000n)).toISOString().slice(11, 23)}` }
  const cell = (name: string, value: Value): string => {
    if (value === null) return 'null'
    const [text, isOracle] = [String(value), engine === 'oracle']
    const { type, format } = FIELDS[name as keyof typeof FIELDS] as { type: string; format?: string }
    if (type === 'boolean') return engine === 'postgresql' || IS_WAREHOUSE.has(engine) ? text : value === true ? '1' : '0'
    if (type === 'integer' || format === 'decimal') return text
    if (name === 'day') return engine === 'sqlserver' ? `'${text}'` : `date '${text}'`
    if (engine === 'bigquery' && (name === 'booked' || name === 'placed' || name === 'sent')) return name === 'booked' ? `datetime '${text} 00:00:00'` : name === 'placed' ? `datetime '${localOf(text)}'` : `timestamp '${text}'`
    if (engine === 'databricks' && (name === 'booked' || name === 'placed' || name === 'sent')) return `cast('${name === 'booked' ? `${text} 00:00:00` : name === 'placed' ? localOf(text) : text}' as timestamp${name === 'sent' ? '' : '_ntz'})`
    if (name === 'booked') return isOracle ? `timestamp '${text} 00:00:00'` : `'${text} 00:00:00'`
    if (name === 'placed') return isOracle ? `timestamp '${localOf(text)}'` : `'${localOf(text)}'`
    const utc = text.replace('T', ' ').replace('Z', '')
    if (name === 'sent') return engine === 'postgresql' ? `'${utc}+00'` : engine === 'sqlserver' || IS_WAREHOUSE.has(engine) ? `'${utc} +00:00'` : isOracle ? `timestamp '${utc} +00:00'` : `'${utc}'`
    const quoted = engine === 'databricks' || engine === 'bigquery' ? `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'` : `'${text.replaceAll("'", "''")}'`
    return engine === 'sqlserver' ? `N${quoted}` : ['mysql', 'mariadb', 'snowflake', 'redshift'].includes(engine) ? quoted.replaceAll('\\', '\\\\') : quoted
  }

  beforeAll(async () => {
    server = await start()
    const typeOf: Record<keyof typeof FIELDS, string> = {
      id: types.id, region: types.code, state: types.text(20), city: types.text(40), other_city: types.text(40), sales_person: types.text(80), person_id: types.text(20), net: types.amount, qty: types.count, weight: types.half, paid: types.yes, day: types.day, booked: types.local, placed: types.local, sent: types.instant,
    }
    const names = Object.keys(FIELDS) as (keyof typeof FIELDS)[]
    const place = `${sql.quoted(server.schema)}.${sql.quoted(table)}`
    await server.run(`create table ${place} (${names.map((name) => `${sql.quoted(columnOf(engine, name))} ${typeOf[name]}`).join(', ')})`)
    for (const row of ROWS) await server.run(`insert into ${place} (${names.map((name) => sql.quoted(columnOf(engine, name))).join(', ')}) values (${names.map((name) => cell(name, row[name]!)).join(', ')})`)
    opened = typeof server.url === 'string' ? openDatabase({ url: server.url, name: 'made-up' })! : server.url()
    const { tables, notRead } = await opened.reader.describe([{ schema: server.schema, name: table }])
    expect(notRead).toEqual([])
    described = tables[0]!
    asked = { alias: 'f', fields: OBJECT.fields, table: described, clocks: CLOCKS }
  }, 240_000)
  afterAll(async () => {
    await opened?.close()
    await server?.close()
  }, 60_000)

  const parsed = (text: string): Expr => { const found = parseExpression(text, { inRows: true }); if (!found.ok) throw new Error(`${text}: ${found.problem.message}`); return found.expr }
  const idsFor = async (text: string): Promise<number[]> => {
    const writer = new RowsWriter(sql, asked, ASKING)
    const where = writer.condition(parsed(text))
    const rows = await opened.connection.query(`select f.${sql.quoted('id')} as ${sql.quoted('id')} from ${writer.from()} where ${where}`, writer.values)
    return rows.map(({ id }) => Number(id)).sort((a, b) => a - b)
  }
  const idsHere = (text: string): number[] => { const expr = parsed(text); return ROWS.filter((row) => holds(expr, row, world)).map(({ id }) => Number(id)) }

  describe('conditions', () => {
    test('each one takes the rows that it says, and no text of it stands in the query', async () => {
      const wrong: unknown[] = []
      for (const text of CONDITIONS) {
        expect([text, checkRows(text, { fields: { ...OBJECT.fields, sales_person: { ...OBJECT.fields.sales_person!, personal: false } } }, { person: true }).errors]).toEqual([text, []])
        const [there, here] = [await idsFor(text).catch((error: Error) => error.message), idsHere(text)]
        if (JSON.stringify(there) !== JSON.stringify(here)) wrong.push(different(text, there, here))
      }
      expect(wrong).toEqual([])
    }, 60_000)

    test('and so do 400 that are put together by chance', async () => {
      const wrong: unknown[] = []
      for (const text of madeUp(400)) {
        const [there, here] = [await idsFor(text).catch((error: Error) => error.message), idsHere(text)]
        if (JSON.stringify(there) !== JSON.stringify(here)) wrong.push(different(text, there, here))
      }
      expect(wrong.slice(0, 5)).toEqual([])
    }, 60_000)
  })

  const numberFor = async (formula: string, where?: string, more: { known?: { from?: string; to?: string; where?: string; is: string }; day?: string } = {}) => {
    const checked = checkNumber({ formula, ...(where !== undefined && { where }), ...more }, OBJECT)
    expect([formula, checked.problems.filter(({ severity }) => severity === 'error')]).toEqual([formula, []])
    const answer = await opened.rows.number({ write: (own) => writeNumber(own, asked, checked, ASKING, more.known ? { known: true, ...(more.known.from !== undefined && { days: { of: more.day!, from: more.known.from, to: more.known.to! } }) } : {}) })
    if (!answer.ok) throw new Error(answer.why)
    return { value: answer.value, checked }
  }

  describe('formulas', () => {
    test('each one comes to the same number everywhere', async () => {
      const wrong: unknown[] = []
      for (const [formula, where] of FORMULAS) {
        const { value, checked } = await numberFor(formula, where)
        const here = worksOut(checked.formula!, checked.where ? ROWS.filter((row) => holds(checked.where!, row, world)) : ROWS, world)
        const there = value && Number(written(value, 15))
        const isSame = there === null || here === null ? there === here : Math.abs(there - here) <= 1e-9 * Math.max(1, Math.abs(here))
        if (!isSame) wrong.push({ formula, where, there, here })
      }
      expect(wrong).toEqual([])
    }, 60_000)

    test('no cent is lost, and the days of an answer begin at midnight of the company', async () => {
      const sum = (await numberFor('sum(net)')).value!
      const cents = ROWS.reduce((all, { net }) => all + (net === null ? 0n : BigInt(String(net).replace('.', ''))), 0n)
      expect(written(sum, 6)).toBe(`${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`.replace(/\.?0+$/, ''))
      const ofDay = async (day: string) => written((await numberFor('count()', undefined, { day: 'placed', known: { from: day, to: day, is: '0' } })).value!, 0)
      expect([await ofDay('2027-01-01'), await ofDay('2027-01-02'), await ofDay('2027-03-31')]).toEqual(['7', '7', '7'])
    })
  })

  test('the known answer of a number: right, wrong, of a time without a row, and one that nobody can work out', async () => {
    const entry = (kind: 'object' | 'number', content: object): MapEntry => ({ kind, content: { source: { kind: 'database', ref: 'made-up' }, ...content } as EntryContent, state: 'draft', writtenBy: { kind: 'program', name: 'test' }, writtenAt: '2026-12-25T00:00:00Z' })
    const { approved: _approved, ...content } = OBJECT as typeof OBJECT & { approved?: unknown }
    const order = entry('object', { ...content, table: `${server.schema}.${table}`, questions: { connection: 'made-up', rows: [], time_zone: CLOCKS.to } })
    const number = (id: string, more: object) => entry('number', { id, title: id, object: 'order', formula: 'sum(net)', where: 'state != "cancelled"', unit: 'EUR', day: 'placed', ...more })
    const here = worksOut(parsed('sum(net)'), ROWS.filter((row) => holds(parsed('state != "cancelled" and placed >= 2027-01-01 and placed <= 2027-12-31'), row, world)), world)!.toFixed(2)
    const known = (is: string, more: object = {}) => ({ known: { from: '2027-01-01', to: '2027-12-31', is, ...more } })
    const entries = [
      order, number('right', known(here)), number('rounded', known(Number(here).toFixed(0))), number('wrong', known('4812330.10')), number('nothing', { formula: 'average(net)', known: { from: '2001-01-01', to: '2001-12-31', is: '5' } }),
      number('open', {}), number('odd', { formula: 'sum(nett)' }), number('person', { formula: 'count_different(sales_person)', unit: undefined, ...known('1') }),
    ]
    const databases = new Map<string, DatabaseToCheck>([['made-up', { reader: opened.reader, rows: opened.rows, zone: CLOCKS.from }]])
    const look = async (examples: boolean) => Object.fromEntries([...await checkMap({ map: { entries, removed: [] }, databases, today: ASKING.today, examples, only: ({ kind }) => kind === 'number' })].map(([key, { results }]) => [key.slice(7), results.map(({ name, outcome, note }) => `${name}: ${outcome}${note === undefined ? '' : `. ${note}`}`)]))
    const said = await look(true)
    expect(said.right).toEqual(['formula: passed', 'known answer: passed'])
    expect(said.rounded).toEqual(['formula: passed', 'known answer: passed'])
    expect(said.wrong).toEqual(['formula: passed', expect.stringMatching(/^known answer: failed\. The known answer is 4,812,330\.10 EUR, and it comes out at [\d,.]+ EUR\. Either the formula is not the one that gave it, or somebody has changed the data of that time\.$/)])
    expect(said.nothing![1]).toStartWith('known answer: failed. The known answer is 5 EUR, and there is no number')
    expect(said.open).toEqual([expect.stringMatching(/^formula: passed\. Over all rows it is -?[\d,.]+ EUR now\. Nobody has written down a known answer/)])
    expect(said.odd).toEqual(['formula: failed. "formula": This table has no column "nett". Did you mean "net"?'])
    // how many people there are says something about them
    expect(said.person![1]).not.toMatch(/comes out at/)
    const quiet = await look(false)
    expect(quiet.wrong![1]).toContain('it comes out differently, by more than 10%')
    expect(JSON.stringify(quiet)).not.toMatch(/comes out at|Over all rows/)
    expect(isAsWritten({ over: 1n, under: 3n }, '0.33')).toBe(true)
  }, 60_000)
}
