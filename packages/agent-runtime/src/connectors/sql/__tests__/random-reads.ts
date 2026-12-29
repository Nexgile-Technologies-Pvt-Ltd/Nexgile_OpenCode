/**
 * Reads with made-up conditions, orders and limits, compared with a plain list that is filtered, sorted and cut here. The fields of the output
 * have the names of other columns now and then: `net: gross` beside `gross: net`, as somebody writes it for whom the names mean something else.
 */
import { expect } from 'bun:test'
import type { JsonObject } from '../../../contracts/index.ts'
import { randomFrom, type Random } from '../../../testing/random.ts'
import type { SqlConnector } from '../index.ts'
import { callOf } from './world.ts'

type Value = string | number | boolean | null
type Row = Record<string, Value>

/** Whole numbers, amounts, texts, yes and no, days and times: few of each, so that many rows are alike, and some that are empty. */
const VALUES: Record<string, Value[]> = {
  n: [0, 1, 2, 10, -3, null],
  net: [0.5, 5, 10, 100, -2.25, null],
  // the names that a connector could give to its own columns
  c0: ['a', 'ab', 'abc', 'b', 'ba', '', null],
  // a sign that means something in a pattern
  c1: ['a_b', 'axb', 'a%b', '100%', '[a]b', 'a\\b', "o'k", null],
  yes: [true, false, null],
  day: ['2026-12-31', '2027-01-01', '2027-02-28', null],
  at: ['2027-01-01T08:00:00Z', '2027-01-01T08:00:01Z', '2027-07-01T08:00:00Z', null],
}
const COLUMNS = ['id', ...Object.keys(VALUES)]
const ROWS = 60

const literal = (value: Value): string => (value === null ? 'null' : typeof value === 'boolean' ? (value ? '1' : '0') : typeof value === 'number' ? String(value) : `'${value.replaceAll("'", "''")}'`)

/** The rows of the table as `insert` takes them. `yes` is 1 or 0: PostgreSQL wants a cast of it. */
export function madeRows(seed: number, yes: (text: string) => string = (text) => text): { rows: Row[]; values: string } {
  const random = randomFrom(seed)
  const rows = Array.from({ length: ROWS }, (_, id): Row => ({ id, ...Object.fromEntries(Object.entries(VALUES).map(([name, some]) => [name, random.pick(some)])) }))
  return { rows, values: rows.map((row) => `(${COLUMNS.map((name) => (name === 'yes' && row.yes !== null ? yes(literal(row.yes!)) : literal(row[name]!))).join(', ')})`).join(', ') }
}

/** Before, the same or after. The texts that are sorted have small letters only, which every database sorts alike. */
const compare = (a: Value, b: Value): number => (a === b ? 0 : a! < b! ? -1 : 1)
const isEmpty = (value: Value): boolean => value === null || value === ''

const HOLDS: Record<string, (own: Value, value: Value) => boolean> = {
  equals: (own, value) => own === value,
  not_equals: (own, value) => own !== value,
  less: (own, value) => own !== null && compare(own, value) < 0,
  at_most: (own, value) => own !== null && compare(own, value) <= 0,
  more: (own, value) => own !== null && compare(own, value) > 0,
  at_least: (own, value) => own !== null && compare(own, value) >= 0,
  begins_with: (own, value) => own !== null && String(own).startsWith(String(value)),
}

interface Condition { column: string; is: string; value?: Value | Value[] }

function conditionOf(random: Random): Condition {
  const column = random.pick(COLUMNS)
  const kind = random.below(10)
  if (kind === 0) return { column, is: 'is_empty' }
  if (kind === 1) return { column, is: 'is_not_empty' }
  const values = column === 'id' ? [0, 7, 30, ROWS] : VALUES[column]!.filter((value) => !isEmpty(value))
  if (kind === 2) return { column, is: 'one_of', value: random.shuffle(values).slice(0, random.below(4)) }
  if (kind === 3 && ['c0', 'c1', 'n'].includes(column)) return { column, is: 'begins_with', value: column === 'n' ? random.pick([1, 10, '-']) : random.pick(['a', 'a_', 'a%', 'ab', '1', '[', 'a\\', 'o\'', 'ab ']) }
  const isSorted = !['c1', 'yes'].includes(column)
  return { column, is: random.pick(isSorted ? ['equals', 'not_equals', 'less', 'at_most', 'more', 'at_least'] : ['equals', 'not_equals']), value: random.pick(values) }
}

/** A number with a point is a text in a file. */
const written = (value: Value): Value => (typeof value === 'number' && !Number.isInteger(value) ? String(value) : value)

const holds = (row: Row, { column, is, value }: Condition): boolean => {
  const own = row[column]!
  if (is === 'is_empty' || is === 'is_not_empty') return isEmpty(own) === (is === 'is_empty')
  return is === 'one_of' ? (value as Value[]).includes(own) : HOLDS[is]!(own, value as Value)
}

/** `table` holds `madeRows(seed)`. `beside`: what each read says too, such as `whole_table`. */
export async function expectReadsLikeAList(connector: SqlConnector, table: string, rows: readonly Row[], seeds: readonly number[], beside: JsonObject = {}): Promise<void> {
  const wrong: string[] = []
  const read = async (operation: JsonObject) => {
    const outcome = await connector.read(callOf({ ...operation, ...beside }, {}, { outputSchema: null }))
    return outcome.kind === 'done' ? { output: outcome.output, more: outcome.more } : { output: outcome.message, more: outcome.code }
  }
  // what the connector makes of each value is tried elsewhere
  const all = (await read({ table, columns: Object.fromEntries(COLUMNS.map((name) => [name, name])), order: [{ column: 'id', direction: 'up' }], limit: 1000 })).output as Row[]
  expect(all.map(({ id }) => id)).toEqual(rows.map(({ id }) => id))
  for (const seed of seeds) {
    const random = randomFrom(seed)
    const taken = ['id', ...random.shuffle(COLUMNS.slice(1)).slice(0, 1 + random.below(3))]
    // each field has the name of a column, of its own one or of another
    const names = random.below(2) === 0 ? taken : random.shuffle(COLUMNS)
    const columns = Object.fromEntries(random.shuffle(taken.map((column, at) => [names[at]!, column] as const)))
    const where = Array.from({ length: random.below(4) }, () => conditionOf(random))
    const order = [...random.shuffle(COLUMNS.filter((name) => name !== 'id' && name !== 'c1')).slice(0, random.below(3)), 'id', ...(random.below(8) === 0 ? ['id', 'n', 'net'] : [])].map((column) => ({ column, direction: random.pick(['up', 'down']) }))
    const limit = 1 + random.below(random.pick([3, ROWS + 5]))
    const conditions = where.map(({ value, ...rest }) => ({ ...rest, ...(value !== undefined && { value: Array.isArray(value) ? value.map(written) : written(value) }) }))
    const operation = { table, columns, where: conditions, order, limit } as unknown as JsonObject

    const found = rows.filter((row) => where.every((condition) => holds(row, condition))).sort((a, b) => {
      for (const { column, direction } of order) {
        const [own, other] = [a[column]!, b[column]!]
        // an empty one is the last in both directions
        const sign = own === null || other === null ? Number(own === null) - Number(other === null) : compare(own, other) * (direction === 'up' ? 1 : -1)
        if (sign !== 0) return sign
      }
      return 0
    })
    const right = { more: found.length > limit, rows: found.slice(0, limit).map(({ id }) => Object.fromEntries(Object.entries(columns).map(([field, column]) => [field, all[id as number]![column]]))) }
    const { output, more } = await read(operation)
    const got = { more, rows: output }
    if (!Bun.deepEquals(got, right)) wrong.push(`${seed}: ${JSON.stringify(operation)}\n  is    ${JSON.stringify(got).slice(0, 300)}\n  right ${JSON.stringify(right).slice(0, 300)}`)
  }
  expect(wrong.slice(0, 5)).toEqual([])
}
