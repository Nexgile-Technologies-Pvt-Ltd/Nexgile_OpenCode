/** The one in the middle and nine of ten, for each group (#2215): the sources say how often each value is there, and a program finds the place among them. */
import { describe, expect, test } from 'bun:test'
import { parseExact } from '../../expr/index.ts'
import { type Askable, checkQuestion, inGroups, shapeOf, TooManyLines, workOnLines } from '../index.ts'
import { valueAt } from '../share-of-values.ts'
import { ASKABLE, read, TODAY } from './world.ts'

const check = (query: string, askable: Askable = ASKABLE, limit = 1000) => checkQuestion(query, askable, { today: TODAY, limit, overLines: 50_000 })
const asked = (query: string, askable?: Askable, limit?: number) => {
  const found = check(query, askable, limit)
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  return found
}
const no = (query: string): string => { const found = check(query); return found.ok ? 'asked' : found.problems.map(({ message }) => message).join(' ') }
type Lines = Array<Array<string | null>>
const rows = (query: string, lines: Lines, limit?: number): Lines => workOnLines(asked(query, ASKABLE, limit).toAsk, lines, false).rows
/** What the source is asked for, as somebody reads it. */
const sent = (query: string): { keys: string[]; columns: string[] } => {
  const { keys, columns } = asked(query).toAsk
  const shown = keys.map((key) => (key.kind === 'number' ? read(key.expr) : 'field' in key ? key.field : key.kind))
  return { keys: shown, columns: columns.map(({ from }) => ('key' in from ? shown[from.key]! : read(from.formula))) }
}
const DAYS = 'days_between(order_day, shipped_day)'
const IN_MIDDLE = `SELECT region, median(${DAYS}) AS middle FROM order GROUP BY region`

describe('a share of all values', () => {
  const at = (share: string, values: Array<[string, number]>, isOne = false): string | null => { const found = valueAt(values.map(([value, many]) => ({ value: parseExact(value)!, many: BigInt(many) })), { at: share, isOne }); return found && String(Number(found.num) / Number(found.den)) }
  test('lies between two of them as far as the share does, and is one of them when somebody wants one', () => {
    const TEN = Array.from({ length: 10 }, (_, one): [string, number] => [String(one + 1), 1])
    expect(['0.1', '0.5', '0.9', '0.25', '0.999'].map((share) => at(share, TEN))).toEqual(['1.9', '5.5', '9.1', '3.25', '9.991'])
    expect(['0.1', '0.11', '0.5', '0.9', '0.91', '0.05'].map((share) => at(share, TEN, true))).toEqual(['1', '2', '5', '9', '10', '1'])
  })
  test('goes by how often each is there, in whatever order they come', () => {
    expect([at('0.5', [['100', 1], ['4', 3], ['-2.5', 2]]), at('0.5', [['100', 3], ['4', 3]]), at('0.5', [['7', 1]]), at('0.9', [['1', 9], ['50', 1]]), at('0.9', [['1', 9], ['50', 1]], true)]).toEqual(['4', '52', '7', '5.9', '1'])
    expect([at('0.5', []), at('0.5', [['3', 0]]), at('0.5', [['3', 0], ['8', 1]])]).toEqual([null, null, '8'])
  })
})

describe('what the source is asked for', () => {
  test('is how often each value is there in each group, and the person reads their own question', () => {
    expect(sent(IN_MIDDLE)).toEqual({ keys: ['t0.region', 'days_between(t0.order_day, t0.shipped_day)'], columns: ['t0.region', 'days_between(t0.order_day, t0.shipped_day)', 'count()', 'max(days_between(t0.order_day, t0.shipped_day))'] })
    const { question, toAsk } = asked(`${IN_MIDDLE} ORDER BY middle DESC LIMIT 3`)
    expect([question.columns.map(({ title, kind }) => [title, kind]), question.keys.length, question.limit]).toEqual([[['Region', 'text'], ['middle', 'number']], 1, 3])
    expect([toAsk.limit, toAsk.order, toAsk.over!.isOfAll]).toEqual([50_000, [], true])
  })
  test('has each value once, however often the query has it, and its conditions count beside it', () => {
    const query = `SELECT region, median(net_amount) AS m, percentile_cont(0.9) WITHIN GROUP (ORDER BY net_amount) AS nine, median(net_amount) FILTER (WHERE state = 'open') AS o, count(*) AS n, sum(net_amount) AS s FROM order GROUP BY region HAVING median(net_amount) > 5 ORDER BY nine DESC`
    expect(sent(query).columns).toEqual(['t0.region', 't0.net_amount', 'count()', 'count((t0.state == "open"))', 'sum(t0.net_amount)', 'max(t0.net_amount)'])
    // and the source hears around which places it has to tell of them
    expect(asked(query).toAsk.near).toEqual({ key: 1, places: [{ many: 2, share: { at: '0.5', isOne: false } }, { many: 2, share: { at: '0.9', isOne: false } }, { many: 3, share: { at: '0.5', isOne: false } }] })
  })
  test('is every value where more than a place is found among them', () => {
    for (const query of [
      'SELECT median(net_amount), median(days_between(order_day, shipped_day)) FROM order', 'SELECT median(net_amount), count(DISTINCT customer) FROM order', 'SELECT median(net_amount), count(DISTINCT net_amount) FROM order',
      'SELECT median(net_amount / 3), avg(net_amount / 3) FROM order', 'SELECT percentile_cont(0.1234567) WITHIN GROUP (ORDER BY net_amount) FROM order',
    ]) expect([query, asked(query).toAsk.near]).toEqual([query, undefined])
    expect(asked('SELECT median(net_amount / 3), avg(net_amount) FROM order').toAsk.near).toEqual({ key: 0, places: [{ many: 1, share: { at: '0.5', isOne: false } }] })
  })
  test('stays as it is without one', () => {
    for (const query of ['SELECT region, avg(net_amount) FROM order GROUP BY region', 'SELECT median(turnover) FROM (SELECT region, turnover FROM order GROUP BY region)']) { const { question, toAsk } = asked(query); expect(toAsk).toBe(question) }
  })
})

describe('what comes out of it', () => {
  const lines: Lines = [['AT', '1', '4'], ['AT', '2', '1'], ['AT', '60', '2'], ['CH', null, '3'], ['DE', '3', '1'], ['DE', '4', '1'], [null, '9', '1']]
  test('is the middle one of each group, and nothing where there is no value', () => {
    expect(rows(IN_MIDDLE, lines)).toEqual([['AT', '1'], ['CH', null], ['DE', '3.5'], [null, '9']])
    expect(rows(`${IN_MIDDLE} ORDER BY middle DESC LIMIT 2`, lines)).toEqual([[null, '9'], ['DE', '3.5']])
    expect(rows(`${IN_MIDDLE} HAVING median(${DAYS}) > 3`, lines)).toEqual([['DE', '3.5'], [null, '9']])
  })
  test('has the average, the sum, the largest and how many there are beside it, as a database has them', () => {
    const query = `SELECT region, avg(${DAYS}) AS average, median(${DAYS}) AS middle, percentile_disc(0.9) WITHIN GROUP (ORDER BY ${DAYS}) AS nine, max(${DAYS}) AS most, max(order_day) AS last, count(*) AS n, count(shipped_day) AS shipped FROM order GROUP BY region`
    expect(sent(query).columns).toEqual(['t0.region', `sum(${DAYS.replace('(', '(t0.').replace(', ', ', t0.')})`, 'count((not is_missing(t0.order_day) and not is_missing(t0.shipped_day)))', 'days_between(t0.order_day, t0.shipped_day)', 'count()', 'max(days_between(t0.order_day, t0.shipped_day))', 'max(days_between(1900-01-01, t0.order_day))', 'count(not is_missing(t0.shipped_day))'])
    expect(rows(query, [['AT', '4', '4', '1', '4', '1', '46386', '4'], ['AT', '2', '1', '2', '1', '2', '46400', '1'], ['AT', '120', '2', '60', '2', '60', '46387', '2'], ['AT', null, '0', null, '5', null, '46390', '0']])).toEqual([['AT', '18', '1', '60', '60', '2027-01-15', '12', '7']])
  })
  test('has each one once where somebody asks how many different ones there are', () => {
    const query = 'SELECT region, count(DISTINCT customer) AS customers, count(DISTINCT net_amount) AS amounts, median(net_amount) AS m FROM order GROUP BY region'
    expect(sent(query)).toEqual({ keys: ['t0.region', 't0.customer', 't0.net_amount'], columns: ['t0.region', 't0.customer', 'count()', 't0.net_amount'] })
    expect(rows(query, [['AT', 'a', '1', '5'], ['AT', 'a', '1', '7'], ['AT', 'b', '2', '5'], ['AT', null, '1', '5']])).toEqual([['AT', '2', '2', '5']])
  })
  test('is right for an average of what is divided, of which the sums cannot be added up', () => {
    const query = 'SELECT avg(net_amount / 3) AS a, median(net_amount) AS m FROM order'
    expect(sent(query).columns).toEqual(['(t0.net_amount / 3)', 'count()', 't0.net_amount'])
    expect(rows(query, [['1', '2', '3'], ['4', '1', '12'], [null, '5', null]])).toEqual([['2', '3']])
  })
  test('is one line where there is no group, also without any row', () => {
    const query = "SELECT median(net_amount) AS m, count(*) AS n, sum(net_amount) AS s, 100 * count(*) FILTER (WHERE state = 'open') / count(*) AS share FROM order"
    expect(rows(query, [])).toEqual([[null, '0', '0', null]])
    expect(rows(query, [['5', '1', '5', '1'], ['8', '3', '24', '0']])).toEqual([['8', '4', '29', '25']])
    // and none at all in a group
    expect(rows(IN_MIDDLE, [])).toEqual([])
  })
  test('goes on into what is worked out of the lines', () => {
    const lines: Lines = [['AT', '2', '1'], ['AT', '4', '1'], ['DE', '9', '2'], ['FR', '1', '1']]
    expect(rows('SELECT max(m) AS most, count(*) AS n FROM (SELECT region, median(net_amount) AS m FROM order GROUP BY region)', lines)).toEqual([['9', '3']])
    expect(rows('SELECT region, median(net_amount) AS m, rank() OVER (ORDER BY median(net_amount) DESC) AS place FROM order GROUP BY region ORDER BY place', lines)).toEqual([['DE', '9', '1'], ['AT', '3', '2'], ['FR', '1', '3']])
  })
  test('knows that there are more groups than are shown', () => {
    const { toAsk } = asked(IN_MIDDLE, ASKABLE, 2)
    const made = inGroups(toAsk, lines, false)
    expect([made.lines, made.isCut, made.next, made.question.keys.length, made.question.over]).toEqual([[['AT', '1'], ['CH', null]], true, ['DE', '3.5'], 1, undefined])
    expect(workOnLines(toAsk, lines, false).more).toBe(true)
  })
  test('is the same when a source has put together what lies between the places, and no end of such a line is ever taken for the value at a place', () => {
    const query = 'SELECT region, median(net_amount) AS m, percentile_cont(0.9) WITHIN GROUP (ORDER BY net_amount) AS nine, avg(net_amount) AS a, count(*) AS n FROM order GROUP BY region'
    const all = Array.from({ length: 21 }, (_, at): Array<string | null> => ['AT', String(at * at), '1', String(at * at)])
    const sumOf = (from: number, to: number): string => String(all.slice(from, to).reduce((sum, [, value]) => sum + Number(value), 0))
    expect(sent(query).columns).toEqual(['t0.region', 't0.net_amount', 'count()', 'sum(t0.net_amount)', 'count(not is_missing(t0.net_amount))', 'max(t0.net_amount)'])
    const every = all.map(([region, value]) => [region!, value!, '1', value!, '1', value!])
    const few: Lines = [['AT', null, '2', '0', '0', null], ['AT', '0', '10', sumOf(0, 10), '10', '81'], ['AT', '100', '1', '100', '1', '100'], ['AT', '121', '7', sumOf(11, 18), '7', '289'], ['AT', '324', '1', '324', '1', '324'], ['AT', '361', '2', sumOf(19, 21), '2', '400']]
    expect(rows(query, few)).toEqual([['AT', '100', '324', rows(query, every)[0]![3]!, '23']])
    expect(() => rows(query, few.with(2, ['AT', '100', '2', '221', '2', '121']))).toThrow('did not come from the source')
  })
  test('is never worked out of a part of the values', () => {
    expect(() => workOnLines(asked(IN_MIDDLE).toAsk, lines, true)).toThrow(TooManyLines)
    expect(() => workOnLines(asked(IN_MIDDLE).toAsk, lines, true)).toThrow('The median is found among all different values, and there are more than 7 of them, one line for each in each group. Take a shorter time, or fewer groups.')
    expect(() => workOnLines(asked('SELECT median(net_amount), count(DISTINCT customer) FROM order').toAsk, [['a', '1', '5']], true)).toThrow('Ask for the median of each thing in a query of its own')
  })
})

test('the ways in which databases write it are one', () => {
  const same = (written: string) => JSON.stringify(asked(`SELECT ${written} AS x FROM order`).toAsk.over!.groups!.columns.map(({ from }) => from))
  for (const written of ['percentile_cont(0.5) WITHIN GROUP (ORDER BY net_amount)', 'PERCENTILE_CONT(0.5) within group (order by net_amount desc)', 'quantile(net_amount, 0.5)', 'approx_percentile(net_amount, 0.50)']) expect([written, same(written)]).toEqual([written, same('median(net_amount)')])
  for (const [written, at] of [['percentile_cont(0.1) WITHIN GROUP (ORDER BY net_amount DESC)', 'percentile_cont(0.9) WITHIN GROUP (ORDER BY net_amount)'], ['percentile(net_amount, 0.9)', 'percentile_cont(0.9) WITHIN GROUP (ORDER BY net_amount)']] as const) expect([written, same(written)]).toEqual([written, same(at)])
})

test('an approved example about the one in the middle is no example for nine of ten, and one of another time is', () => {
  const shape = (how: string, when: string) => shapeOf(asked(`SELECT region, ${how} AS x FROM order WHERE during(order_day, '${when}') GROUP BY region`).question)
  const NINE = 'percentile_cont(0.9) WITHIN GROUP (ORDER BY net_amount)'
  expect(shape('median(net_amount)', 'last year')).toBe(shape('median(net_amount)', 'last month'))
  expect(shape(NINE, 'last year')).not.toBe(shape('median(net_amount)', 'last year'))
  expect(shape(NINE, 'last year')).not.toBe(shape(NINE.replace('cont', 'disc'), 'last year'))
})

test('what has no middle says so', () => {
  for (const [query, words] of [
    ['SELECT median(region) FROM order', '"region" is no number, so "median" makes nothing of it.'],
    ['SELECT median(order_day) FROM order', '"order_day" is no number'],
    ['SELECT median(DISTINCT net_amount) FROM order', 'median(DISTINCT …) is not possible'],
    ['SELECT median(3) FROM order', '"median" needs a column.'],
    ['SELECT percentile_cont(0.9) FROM order', 'Write percentile_cont(0.9) WITHIN GROUP (ORDER BY days)'],
    ['SELECT percentile_cont(95) WITHIN GROUP (ORDER BY net_amount) FROM order', '95 of a hundred is 0.95.'],
    ['SELECT percentile_cont(1) WITHIN GROUP (ORDER BY net_amount) FROM order', 'The share lies between 0 and 1.'],
    ['SELECT region FROM order WHERE median(net_amount) > 3 GROUP BY region', '"median" goes through many rows'],
    ['SELECT sum(m) FROM (SELECT region, median(net_amount) AS m FROM order GROUP BY region)', 'cannot be added up'],
    ['SELECT count(DISTINCT order_day) AS d, median(net_amount) FROM order', 'How many different ones there are of "Order day" does not stand beside a median. Ask for it in a query of its own.'],
    ['SELECT median(amount) FROM invoice', 'names in each row, and two currencies are never added up'],
  ] as const) expect([query, no(query)]).toEqual([query, expect.stringContaining(words)])
  // where nothing is worked out of the lines there is none
  expect(checkQuestion('SELECT median(net_amount) FROM order', ASKABLE, { today: TODAY, limit: 10 })).toMatchObject({ ok: false, problems: [{ code: 'unknown_function' }] })
})
