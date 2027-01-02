/** PRV-6 (#2481): "n/a", 9999-12-31, 1900-01-01 and 0 stars, which count for what they look like. What a source answers with is made up here; `with-map.integration.ts` asks a real one. */
import { describe, expect, test } from 'bun:test'
import { object } from '../../meanings/across/__tests__/company.ts'
import type { MapForNumbers } from '../../meanings/index.ts'
import { type Askable, askableOf, checkQuestion, FILL_EMPTY, mayStandForNothing } from '../index.ts'
import { read } from './world.ts'

type Field = Parameters<typeof object>[3][string]
const field = (title: string, more: object = {}) => ({ type: 'string', title, agents_may: ['show', 'group', 'join'], ...more }) as Field
const number = (title: string) => ({ type: 'integer', title, agents_may: ['show', 'add_up', 'group'] }) as Field
const world = ({ phone = field('Phone'), numbers = {} }: { phone?: Field; numbers?: MapForNumbers['numbers'] } = {}): Askable => {
  const objects = {
    customer: {
      ...object('customer', 'erp', ['no'], {
        no: field('Number'), phone, born_on: field('Born on', { format: 'date' }), left_on: field('Left on', { format: 'date' }), seen_at: field('Seen at', { format: 'date-time' }), stars: number('Stars'), age: number('Age'),
        price: field('Price', { format: 'decimal', agents_may: ['show', 'add_up', 'group'] }),
      }),
      title: 'Customers',
    },
  }
  return askableOf({ objects, links: {}, numbers, things: {}, matches: {}, examples: {} } as never, Object.keys(objects), () => true, ['sales'])
}
const all = world()
function found(query: string, askable = all) {
  const checked = checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
  if (!checked.ok) throw new Error(`${query}: ${checked.problems.map(({ message }) => message).join(' ')}`)
  return mayStandForNothing(query, checked.question, askable)
}
/** What the source says: how many rows have a value, and of numbers the smallest and the largest other one. */
type There = Record<string, number> & { smallest?: number; largest?: number }
const literalIn = (one: ReturnType<typeof found>[number], at: number): string => {
  const { from } = one.asks.columns[at]!
  const of = 'formula' in from && from.formula.kind === 'call' && from.formula.name === 'count' ? from.formula.args[0]! : null
  return of?.kind === 'compare' && of.right.kind === 'literal' ? String(of.right.value) : ''
}
const said = (query: string, there: There = {}, askable = all): Array<string | null> => found(query, askable).map((one) =>
  one.note(one.among !== null ? Object.entries(there).filter(([value]) => one.among!.texts.includes(value)).map(([value, many]) => [value, String(many)])
    : [one.asks.columns.map(({ title }, at) => (title === 'smallest' || title === 'largest' ? (there[title] === undefined ? null : String(there[title])) : String(there[literalIn(one, at)] ?? 0)))]))
const note = (column: string, values: string, so: string): string => `"${column}" of "Customers" ${FILL_EMPTY}, ${values}, and ${so}.`
const [THERE, MISSING, DIFFERENT, VALUE] = ['these rows count here as filled in', 'these rows do not count here as empty', 'each of them counts here as a value of its own', 'they count here like any other value']

describe('a text that is none', () => {
  test('counts as filled in, as not missing, and as one more', () => {
    const there = { 'n/a': 14, '-': 3 }
    for (const query of ['SELECT count(*) FROM customer WHERE phone IS NOT NULL', "SELECT count(*) FROM customer WHERE phone <> ''", 'SELECT count(phone) FROM customer', 'SELECT 100.0 * count(phone) / count(*) AS share FROM customer', 'SELECT count(*) FILTER (WHERE phone IS NOT NULL) AS with_phone FROM customer'])
      expect([query, said(query, there)]).toEqual([query, [note('Phone', '"n/a" 14 and "-" 3', THERE)]])
    expect(said('SELECT count(*) FROM customer WHERE phone IS NULL', there)).toEqual([note('Phone', '"n/a" 14 and "-" 3', MISSING)])
    expect(said('SELECT count(DISTINCT phone) FROM customer', there)).toEqual([note('Phone', '"n/a" 14 and "-" 3', DIFFERENT)])
  })
  test('the most frequent ones are named, and nothing is said when none stands there or the source does not answer', () => {
    const query = 'SELECT count(phone) FROM customer'
    expect(said(query, { '-': 1, 'n/a': 2, Unknown: 9, unbekannt: 4, '不明': 3 })).toEqual([note('Phone', '"Unknown" 9, "unbekannt" 4 and "不明" 3', THERE)])
    expect(said(query)).toEqual([null])
    expect(found(query).map((one) => one.note([]))).toEqual([null])
  })
  test('only the rows of the question are looked at, and only for these values', () => {
    const [one] = found("SELECT count(*) FROM customer WHERE phone IS NULL AND born_on >= '1990-01-01' AND born_on < '2000-01-01'")
    expect([read(one!.asks.where), one!.asks.keys, one!.among!.column]).toEqual(['((t0.born_on >= 1990-01-01) and (t0.born_on < 2000-01-01))', [{ kind: 'field', field: 't0.phone' }], 't0.phone'])
    expect([one!.among!.texts.includes('N/A'), one!.among!.texts.includes(''), one!.among!.texts.includes('X'), new Set(one!.among!.texts).size === one!.among!.texts.length]).toEqual([true, false, false, true])
    const [only] = found("SELECT count(*) FILTER (WHERE phone IS NOT NULL AND age > 30) AS n FROM customer WHERE left_on IS NULL").filter(({ among }) => among !== null)
    expect(read(only!.asks.where)).toBe('((is_missing(t0.left_on) and not is_missing(t0.phone)) and (t0.age > 30))')
    const [day] = found('SELECT count(left_on) FROM customer').map(({ asks }) => asks)
    expect(read(day!.where)).toBe('(not is_missing(t0.left_on) and one_of(t0.left_on, 0001-01-01, 1753-01-01, 1800-01-01, 1899-12-30, 1899-12-31, 1900-01-01, 1901-01-01, 1970-01-01, 2099-12-31, 2199-12-31, 2999-12-31, 3000-01-01, 9999-01-01, 9999-12-31))')
  })
  test('one that the map explains is a value', () => {
    const askable = world({ phone: field('Phone', { description: 'none: the customer wants no calls. "-" means that it was taken out.' }) })
    expect(said('SELECT count(phone) FROM customer', { none: 5, '-': 4, 'n/a': 1 }, askable)).toEqual([note('Phone', '"n/a" 1', THERE)])
  })
  test('a list by a text, or one value of it, asks for nothing', () => {
    for (const query of ['SELECT phone, count(*) FROM customer GROUP BY phone', "SELECT count(*) FROM customer WHERE phone = 'n/a'", "SELECT count(*) FROM customer WHERE phone <> 'n/a'", 'SELECT count(*) FROM customer', 'SELECT no, phone FROM customer LIMIT 5']) expect([query, found(query)]).toEqual([query, []])
  })
})

describe('a day that is none', () => {
  const there = { '1900-01-01': 12, '9999-12-31': 40 }
  test('in how long something took, the first and the last one, and what has no end', () => {
    expect(said('SELECT avg(left_on - born_on) AS days FROM customer', there)).toEqual([note('Born on', '"9999-12-31" 40 and "1900-01-01" 12', VALUE), note('Left on', '"9999-12-31" 40 and "1900-01-01" 12', VALUE)])
    expect(said('SELECT max(left_on) AS last FROM customer', there)).toEqual([note('Left on', '"9999-12-31" 40 and "1900-01-01" 12', VALUE)])
    expect(said('SELECT count(*) FROM customer WHERE left_on IS NULL', { '9999-12-31': 40 })).toEqual([note('Left on', '"9999-12-31" 40', MISSING)])
    expect(said('SELECT count(seen_at) FROM customer', { '1970-01-01': 2 })).toEqual([note('Seen at', '"1970-01-01" 2', THERE)])
  })
  test('before a day the early ones count too. After a day the last one means "no end", and between two days there is none', () => {
    expect(said("SELECT count(*) FROM customer WHERE born_on < '1960-01-01'", there)).toEqual([note('Born on', '"1900-01-01" 12', VALUE)])
    expect(said("SELECT count(*) FROM customer WHERE '1960-01-01' > born_on", there)).toEqual([note('Born on', '"1900-01-01" 12', VALUE)])
    for (const where of ["left_on > '2026-12-31'", "left_on >= '2026-01-01' AND left_on < '2027-01-01'", "during(left_on, '2026')", "born_on = '1900-01-01'"]) expect([where, found(`SELECT count(*) FROM customer WHERE ${where}`)]).toEqual([where, []])
  })
  test('a list that begins with them', () => {
    expect(said('SELECT no, born_on FROM customer ORDER BY born_on LIMIT 5', there)).toEqual([note('Born on', '"1900-01-01" 12', VALUE)])
    expect(said('SELECT no, left_on FROM customer ORDER BY left_on DESC LIMIT 5', there)).toEqual([note('Left on', '"9999-12-31" 40', VALUE)])
  })
})

describe('a number that is none', () => {
  const average = (there: There, of = 'age') => said(`SELECT avg(${of}) AS a FROM customer`, there)
  test('0 where the scale begins with 1, less than nothing where nothing else is, and one far above all the others', () => {
    expect(average({ 0: 31, smallest: 1, largest: 5 }, 'stars')).toEqual([note('Stars', '"0" 31', VALUE)])
    expect(average({ '-1': 4, 999: 2, smallest: 18, largest: 97 })).toEqual([note('Age', '"-1" 4 and "999" 2', VALUE)])
    expect(said('SELECT count(*) FROM customer WHERE stars <= 2', { 0: 31, smallest: 1, largest: 2 })).toEqual([note('Stars', '"0" 31', VALUE)])
    expect(said('SELECT max(price) AS p FROM customer', { 99999: 1, smallest: 3, largest: 420.5 })).toEqual([note('Price', '"99999" 1', VALUE)])
  })
  test('0 is a number of pieces, a mark from 0 to 10 and a balance, -1 stands among others below 0, and 999 is a price', () => {
    expect(average({ 0: 31, smallest: 1, largest: 400 })).toEqual([null])
    expect(average({ 0: 31, smallest: 1, largest: 10 }, 'stars')).toEqual([null])
    expect(average({ 0: 31, smallest: 1, largest: 1 }, 'stars')).toEqual([null])
    expect(average({ '-1': 4, smallest: -20, largest: 97 })).toEqual([null])
    expect(average({ 999: 4, smallest: 5, largest: 1200 }, 'price')).toEqual([null])
    expect(average({ 999: 4, smallest: 5, largest: 400 }, 'price')).toEqual([null])
    // nothing but such values: there is nothing to hold them against
    expect(average({ 0: 31 }, 'stars')).toEqual([null])
  })
  test('a plain sum asks for nothing, and neither does a number between two others', () => {
    for (const query of ['SELECT sum(price) AS p FROM customer', 'SELECT count(*) FROM customer WHERE age >= 30 AND age < 40', 'SELECT count(*) FROM customer WHERE age = 30']) expect([query, found(query)]).toEqual([query, []])
  })
})

test('what a number of the company goes by was approved by somebody, and is not asked each time', () => {
  const numbers = { reached: { id: 'reached', title: 'Reached', object: 'customer', formula: 'count()', where: 'not is_missing(phone)', unit: 'customers' } } as never
  const askable = world({ numbers })
  expect(found('SELECT reached FROM customer', askable)).toEqual([])
  expect(said('SELECT reached FROM customer WHERE phone IS NOT NULL', { '-': 2 }, askable)).toEqual([note('Phone', '"-" 2', THERE)])
})
