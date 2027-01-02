/** One table with everything that systems see in different ways, and what conditions and formulas over it come to (DAT-4), worked out here without any database. */
import type { Asking, Clocks } from '@nexgile/agent-ontology/questions'
import { clockAt, parseDay, parseExpression, parseMoment, writeDay, type Expr } from '@nexgile/agent-spec/expr'
import { ObjectSchema } from '@nexgile/agent-spec/schema'

export type Value = string | number | boolean | null
export type Row = Record<string, Value>
export const CLOCKS: Clocks = { from: 'America/New_York', to: 'Europe/Berlin' }
export const ASKING: Asking = { today: '2027-03-31', person: { id: 'u-7', email: 'Mia@Acme.test' } }

/** Name of the field, its column when that is another one, its shape, and its type in the table. */
export const FIELDS = {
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
export const columnOf = (engine: string, name: string): string => { const { column = name } = FIELDS[name as keyof typeof FIELDS] as { column?: string }; return engine === 'oracle' ? column.replaceAll('"', '') : column }
/** Oracle has no name with a quote in it. */
export const objectOf = (engine: string) => ObjectSchema.parse({
  id: 'order', title: 'Orders', description: 'All orders.', key: ['id'], state: 'draft', source: { kind: 'database', ref: 'made-up' }, owner: 'role:finance', valid: { from: '2026-01-01', until: null },
  fields: Object.fromEntries(Object.entries(FIELDS).map(([name, shape]) => [name, { nullable: true, ...shape, ...('column' in shape && { column: columnOf(engine, name) }), agents_may: RIGHTS(name) }])),
})

const CITIES = ['München', 'MÜNCHEN', 'Munchen', '100% wool', '50_50', "O'Brien; --", '[x]', 'a|b', '北京', '😀 shop', '', '  ', null, 'x\\y']
const MOMENTS = [
  // the night in which a day of Berlin begins, in summer and in winter, and the hours in which a clock changes
  '2027-03-30T21:59:59.000Z', '2027-03-30T22:00:00.000Z', '2027-01-01T22:59:59.999Z', '2027-01-01T23:00:00.000Z', '2027-03-28T00:59:59.000Z', '2027-03-28T01:00:00.000Z', '2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z',
  '2026-12-31T12:00:00.000Z', '2015-07-01T03:00:00.000Z', '1999-12-31T23:30:00.000Z', null,
  // what has no end yet stands there with a year that never comes, and its minutes are more than a small whole number holds
  '9000-01-15T12:00:00.000Z',
]
const pick = <T>(all: readonly T[], at: number): T => all[at % all.length]!
/** 84 rows: enough that each value of one column meets several of each other one. */
export const ROWS: Row[] = Array.from({ length: 84 }, (_, index): Row => {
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
/** A `timestamp` of MySQL and MariaDB ends in the year 2038: there the year that never comes is the last moment that one can hold. */
export const rowsOn = (engine: string): Row[] => (engine === 'mysql' || engine === 'mariadb' ? ROWS.map((row) => (String(row.sent) < '2038' || row.sent === null ? row : { ...row, sent: '2038-01-19T03:14:07.000Z' })) : ROWS)

// --- What has to come out, without a database -----------------------------------------------------------------------------

export interface World { ignoresCapitals: boolean; clocks: Clocks }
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
      if (expr.name === 'minutes_between') {
        const [from, to] = expr.args.map((arg) => (arg.kind === 'reference' && arg.reference.root === 'row' ? row[arg.reference.path[0] as keyof typeof FIELDS] : null)) as [Value, Value]
        return { is: 'number', value: from === null || to === null ? null : Math.floor(Date.parse(String(to)) / 60_000) - Math.floor(Date.parse(String(from)) / 60_000) }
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
export function holds(expr: Expr, row: Row, world: World): boolean {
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
export const different = (text: string, there: number[] | string, here: number[]) => ({ text, ...(typeof there === 'string' ? { there } : { onlyThere: JSON.stringify(there.filter((id) => !here.includes(id))), onlyHere: JSON.stringify(here.filter((id) => !there.includes(id))) }) })

export const CONDITIONS = [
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
  // "without an end", and no database knows the day behind it
  ...['day', 'booked', 'placed', 'sent'].flatMap((name) => [`${name} == 9999-12-31`, `${name} <= 9999-12-31`, `${name} > 9999-12-31`, `${name} != 9999-12-31`, `not ${name} < 9999-12-31`]),
  'days_between(day, today()) <= 30', 'days_between(placed, sent) > 0', 'days_between(day, booked) == 0', 'days_between(today(), day) < 0', 'not days_between(placed, sent) > 0', 'days_between(2027-01-01, sent) >= 1', 'minutes_between(placed, sent) > 0', 'minutes_between(sent, placed) / 60 >= 24', 'minutes_between(placed, sent) == 60', 'minutes_between(placed, placed) == 0', 'not minutes_between(placed, sent) < -1440',
  '(region == "DE" and state != "cancelled") or net > 10000', 'not (region == "DE" and state == "open")', 'not (region == "DE" or paid)', '(region == "DE" or region == "AT") and not (paid and qty > 1)',
]

/** What a formula comes to, with a number for each function. Only as exact as JavaScript counts, so what is compared are eleven digits. */
export function worksOut(expr: Expr, rows: readonly Row[], world: World): number | null {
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
      if (expr.name === 'percentile') return atPlace(numbers.toSorted((a, b) => a - b), Number(expr.share!.at))
      const sum = numbers.reduce((all, one) => all + one, 0)
      return expr.name === 'sum' ? sum : numbers.length === 0 ? null : expr.name === 'average' ? sum / numbers.length : expr.name === 'min' ? Math.min(...numbers) : Math.max(...numbers)
    }
    default: throw new Error('A formula has functions and numbers.')
  }
}
/** Between two values as far from the one to the other as the share lies between them. */
function atPlace(sorted: readonly number[], share: number): number | null {
  const place = (sorted.length - 1) * share
  const [low, high] = [sorted[Math.floor(place)], sorted[Math.ceil(place)]]
  return low === undefined || high === undefined ? null : low + (high - low) * (place - Math.floor(place))
}
export const FORMULAS: [formula: string, where?: string][] = [
  ['median(net)'], ['median(net, region == "DE")'], ['median(net)', 'state != "cancelled"'], ['percentile(net, 0.9)'], ['percentile(qty, 0.25)'], ['median(weight)'], ['median(net / 3)'], ['median(days_between(day, sent))'],
  ['percentile(days_between(day, sent), 0.9, state != "cancelled")'], ['median(net, region == "XX")'], ['median(net)', 'is_missing(net)'], ['percentile(net, 0.9) - median(net)'], ['median(net, paid) - median(net, not paid)'],
  ['100 * median(net) / average(net)'], ['-(median(qty)) + sum(net) / count() - min(net)'], ['median(net) / median(qty)'], ['median(net) * count(paid) / count_different(qty)'],
  ['sum(net)'], ['sum(net)', 'state != "cancelled"'], ['sum(net)', 'net > 100000000'], ['sum(net * qty)'], ['sum(net - net * 0.19)'], ['sum(qty * qty)'], ['sum(weight)'], ['sum(net, region == "DE") / sum(net)'],
  ['average(net)'], ['average(net)', 'is_missing(net)'], ['average(qty)'], ['average(weight, paid)'], ['average(net / 3)'], ['min(net)'], ['max(net)'], ['min(net)', 'region == "XX"'], ['max(days_between(day, booked))'], ['average(days_between(placed, sent))'], ['average(minutes_between(placed, sent)) / 60'], ['max(minutes_between(placed, sent))'], ['sum(minutes_between(sent, placed), paid)'], ['min(minutes_between(placed, sent))', 'sent >= 2026-10-25 and placed >= 2026-10-25'],
  ['count()'], ['count(paid)'], ['count(not paid)'], ['count(not is_missing(net))'], ['100 * count(sent <= day) / count()'], ['count() / count(region == "XX")'], ['1 - 2 * count(paid) / count()'], ['-(sum(net))'], ['sum(net) / 7 / 11'],
  ['count_different(id)'], ['count_different(day)'], ['count_different(placed)'], ['count_different(state, not is_missing(day))'], ['count_different(paid)'], ['count_different(net)'], ['sum(net, city == "München" and other_city != "x") - sum(net, city == "50_50")', 'not is_missing(city)'],
]

/** Conditions put together by chance, the same ones in each run. */
export function madeUp(count: number): string[] {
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

export const parsed = (text: string): Expr => { const found = parseExpression(text, { inRows: true }); if (!found.ok) throw new Error(`${text}: ${found.problem.message}`); return found.expr }
