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
        fee: field('Fee', { format: 'decimal', currency: 'EUR', kept_in: 'hundredths', agents_may: ['show', 'add_up', 'group'] }),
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
  test('"missing or empty" is one condition, and what it names itself is not looked for', () => {
    const there = { 'n/a': 14, '-': 3 }
    const some = (values: string, so: string) => [note('Phone', values, so)]
    for (const [where, values, so] of [
      ["phone IS NULL OR phone = ''", '"n/a" 14 and "-" 3', MISSING], ["phone = 'n/a' OR phone IS NULL", '"-" 3', MISSING], ["(phone IS NULL OR phone IN ('', 'n/a'))", '"-" 3', MISSING],
      ["NOT (phone IS NULL OR phone = 'n/a')", '"-" 3', THERE], ["phone IS NOT NULL AND phone <> ''", '"n/a" 14 and "-" 3', THERE],
    ] as const) expect([where, said(`SELECT count(*) FROM customer WHERE ${where}`, there)]).toEqual([where, some(values, so)])
    expect(read(found("SELECT count(*) FROM customer WHERE (phone IS NULL OR phone = 'n/a') AND age > 30").find(({ among }) => among)!.asks.where)).toBe('(t0.age > 30)')
    // one of two columns is missing: that says nothing of a single one
    expect(found('SELECT count(*) FROM customer WHERE phone IS NULL OR left_on IS NULL')).toEqual([])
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
  test('the days of a contract times its price a day, where one until 9999 is worth more than all the others together', () => {
    const query = 'SELECT sum(price * (left_on - born_on)) AS worth FROM customer'
    const [born, left, price] = found(query)
    expect([born, left, price].map((one) => one!.note([one!.asks.columns.map(({ title }, at) => (title === 'smallest' ? '3' : title === 'largest' ? '420' : one !== born && at === 13 ? '40' : '0'))])))
      .toEqual([null, note('Left on', '"9999-12-31" 40', VALUE), null])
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
  test('where the source keeps cents, somebody has typed 9999999 into cents', () => {
    expect(said('SELECT avg(fee) AS fee FROM customer', { '99999.99': 3, '-0.01': 2, '99999': 1, smallest: 12, largest: 400 })).toEqual([note('Fee', '"99999.99" 3 and "-0.01" 2', VALUE)])
    expect(said('SELECT avg(price) AS price FROM customer', { '99999.99': 3, '-0.01': 2, '99999': 1, smallest: 12, largest: 400 })).toEqual([note('Price', '"99999" 1', VALUE)])
    // whoever names it in euros or as it stands there knows of it
    for (const named of ['-0.01', '-1']) expect(said(`SELECT count(*) FROM customer WHERE fee IS NULL OR fee = ${named}`, { '-0.01': 2, smallest: 12, largest: 400 })).toEqual([null])
  })
  test('it counts as filled in, as not missing and as one more', () => {
    const there = { 0: 31, smallest: 1, largest: 5 }
    expect(said('SELECT count(*) FROM customer WHERE stars IS NOT NULL', there)).toEqual([note('Stars', '"0" 31', THERE)])
    expect(said('SELECT count(*) FROM customer WHERE stars IS NULL', there)).toEqual([note('Stars', '"0" 31', MISSING)])
    expect(said('SELECT count(DISTINCT stars) FROM customer', there)).toEqual([note('Stars', '"0" 31', DIFFERENT)])
    // its average is one number, however it is asked for
    for (const query of ['SELECT avg(stars) AS a FROM customer WHERE stars IS NOT NULL', 'SELECT sum(stars) / count(stars) AS a FROM customer']) expect([query, said(query, there)]).toEqual([query, [note('Stars', '"0" 31', VALUE)]])
  })
  test('the key of a row is never empty', () => expect(found('SELECT count(DISTINCT no) AS n FROM customer WHERE no IS NOT NULL')).toEqual([]))
  test('a plain sum asks for nothing, and neither does a number between two others', () => {
    for (const query of ['SELECT sum(price) AS p FROM customer', 'SELECT count(*) FROM customer WHERE age >= 30 AND age < 40', 'SELECT count(*) FROM customer WHERE age = 30']) expect([query, found(query)]).toEqual([query, []])
  })
})

describe('what the company has written down', () => {
  const number = (more: object) => world({ numbers: { reached: { id: 'reached', object: 'customer', unit: 'customers', title: 'Reached', formula: 'count()', where: 'not is_missing(phone)', ...more } } as never })
  const ask = (more: object, there: There) => said('SELECT reached FROM customer', there, number(more))
  test('a number that somebody has approved counts them too, until its text names the value', () => {
    expect(ask({}, { '-': 2, 'n/a': 1 })).toEqual([note('Phone', '"-" 2 and "n/a" 1', THERE)])
    expect(ask({ description: 'Customers with a phone number. "n/a" counts as well.' }, { '-': 2, 'n/a': 1 })).toEqual([note('Phone', '"-" 2', THERE)])
    const stars = { title: 'Average stars', formula: 'average(stars)', where: undefined, unit: 'stars' }
    expect(ask(stars, { 0: 31, smallest: 1, largest: 5 })).toEqual([note('Stars', '"0" 31', VALUE)])
    expect(ask({ ...stars, description: 'Whoever gave 0 stars was angry.' }, { 0: 31, smallest: 1, largest: 5 })).toEqual([null])
    expect(ask({ ...stars, description: 'Out of 10 or 2026-01-01.' }, { 0: 31, smallest: 1, largest: 5 })).toEqual([note('Stars', '"0" 31', VALUE)])
  })
  test('a value that the map explains is one, but for "0: not rated"', () => {
    const askable = (description: string) => world({ phone: field('Phone', { description }) })
    const there = { none: 5, '-': 4, 'n/a': 1 }
    expect(said('SELECT count(phone) FROM customer', there, askable('none: the customer wants no calls.'))).toEqual([note('Phone', '"-" 4 and "n/a" 1', THERE)])
    expect(said('SELECT count(phone) FROM customer', there, askable('"-": not known. none: the customer wants calls by day.'))).toEqual([note('Phone', '"-" 4 and "n/a" 1', THERE)])
  })
})
