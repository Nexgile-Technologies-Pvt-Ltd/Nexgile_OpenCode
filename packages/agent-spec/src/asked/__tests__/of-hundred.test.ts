import { describe, expect, test } from 'bun:test'
import { type Askable, checkQuestion } from '../index.ts'
import { isOfHundred } from '../of-hundred.ts'
import { ASKABLE, TODAY } from './world.ts'

/** What is said against a query, when it may also ask for what comes out of its lines. */
const said = (query: string, askable: Askable = ASKABLE): string[] => {
  const found = checkQuestion(query, askable, { today: TODAY, limit: 1000, overLines: 50_000 })
  return found.ok ? [] : found.problems.map(({ message }) => message)
}
const of = (formula: string, askable?: Askable): string[] => said(`SELECT ${formula} AS x FROM order`, askable)
const PERCENT = 'orders_on_time is a share in percent already, 80 for 80 %.'
const STANDS = `${PERCENT} Take it as it stands, and not 100 times as much.`
const ONCE_MORE = `${PERCENT} It is not divided by how many there are once more. Take orders_on_time as it stands.`

describe('a number of the company that is in percent already (#2481)', () => {
  test('is not multiplied by 100 once more', () => {
    for (const formula of ['100 * orders_on_time', 'orders_on_time * 100.0', 'round(100 * orders_on_time, 1)', '100 * -orders_on_time', "100 * orders_on_time FILTER (WHERE region = 'DE')", '100 * orders_on_time()', "100 * measure('orders_on_time')", '100 * "Delivery on time"', '2 + 100 * orders_on_time', '100 * (100 - orders_on_time)'])
      expect([formula, of(formula)]).toEqual([formula, [STANDS]])
  })
  test('is not divided by how many there are: 80.11 % was 3.70 %', () => {
    for (const formula of ['100 * orders_on_time / count(*)', '100.0 * orders_on_time / nullif(count(*), 0)', 'orders_on_time / count(*)', 'orders_on_time / turnover', 'orders_on_time / count(DISTINCT customer) * 100']) expect([formula, of(formula)]).toEqual([formula, [ONCE_MORE]])
  })
  test('has its rest to 100, and not to 1', () => {
    for (const formula of ['1 - orders_on_time', '100 * (1 - orders_on_time)', '1.0 - orders_on_time', 'round(1 - orders_on_time, 2)', 'count(*) * (1 - orders_on_time)']) expect([formula, of(formula)]).toEqual([formula, [`${PERCENT} The rest of the whole is 100 - orders_on_time, and not 1 - orders_on_time.`]])
  })
  test('gives how many that are only when it is divided by 100', () => {
    expect(of('count(*) * orders_on_time')).toEqual([`${PERCENT} So many out of each 100: write count(*) * orders_on_time / 100.`])
    expect(of('orders_on_time * turnover')).toEqual([`${PERCENT} So many out of each 100: write turnover * orders_on_time / 100.`])
  })
  test('also where it chooses lines, puts them in order, or has another name behind AS', () => {
    for (const query of ['SELECT region, orders_on_time FROM order GROUP BY region HAVING 100 * orders_on_time < 90', 'SELECT region, orders_on_time AS p FROM order GROUP BY region HAVING count(*) > 5 AND 100 * p < 90', 'SELECT region, orders_on_time FROM order GROUP BY region ORDER BY 100 * orders_on_time'])
      expect([query, said(query)]).toEqual([query, [STANDS]])
    for (const query of ['SELECT region, orders_on_time FROM order GROUP BY region QUALIFY 100 * orders_on_time > 50', 'SELECT region, orders_on_time FROM order GROUP BY region QUALIFY rank() OVER (ORDER BY 100 * orders_on_time DESC) = 1', 'SELECT region, p FROM (SELECT region, orders_on_time AS p FROM order GROUP BY region) t WHERE 100 * p > 50'])
      expect([query, said(query)]).toEqual([query, [STANDS]])
    expect(said('SELECT region, orders_on_time FROM order GROUP BY region QUALIFY rank() OVER (ORDER BY orders_on_time DESC) = 1')).toEqual([])
  })
  test('also in what is worked out of the lines', () => {
    expect(said('SELECT region, 100 * orders_on_time / sum(count(*)) OVER () AS s FROM order GROUP BY region')).toEqual([ONCE_MORE])
    expect(said('SELECT 100 * avg(p) FROM (SELECT region, orders_on_time AS p FROM order GROUP BY region) x')).toEqual([STANDS])
    expect(said('SELECT 1 - min(p) FROM (SELECT region, orders_on_time AS p FROM order GROUP BY region) x')).toEqual([`${PERCENT} The rest of the whole is 100 - orders_on_time, and not 1 - orders_on_time.`])
  })
})

test('what is right with a share in percent stays', () => {
  for (const formula of [
    'orders_on_time', '100 - orders_on_time', 'orders_on_time / 100', '1 - orders_on_time / 100', 'count(*) * orders_on_time / 100', '0.01 * orders_on_time * count(*)', 'round(orders_on_time, 1)', 'orders_on_time + 1',
    // how much more, in percentage points, and how much more of itself
    "orders_on_time FILTER (WHERE region = 'DE') - orders_on_time", "100 * (orders_on_time FILTER (WHERE region = 'DE') - orders_on_time) / orders_on_time", "100 * orders_on_time FILTER (WHERE region = 'DE') / orders_on_time",
    // how much of a goal that stands in a column, and what is no share of the company
    '100 * orders_on_time / max(net_amount)', "100 * count(*) FILTER (WHERE state = 'open') / count(*)", '100 * turnover / count(*)', "1 - count(*) FILTER (WHERE state = 'open') / count(*)",
  ]) expect([formula, of(formula)]).toEqual([formula, []])
  // an average that goes by how many each one has
  for (const query of ['SELECT region, count(*) * orders_on_time / sum(count(*)) OVER () AS s FROM order GROUP BY region', 'SELECT region, 100 * orders_on_time / avg(orders_on_time) OVER () AS s FROM order GROUP BY region', 'SELECT avg(p) FROM (SELECT region, orders_on_time AS p FROM order GROUP BY region) x'])
    expect([query, said(query)]).toEqual([query, []])
})

test('which number is in percent: one whose unit says so, and whose formula does not say that it is a part of one', () => {
  const is = (unit: string | null, formula = '100 * count(late) / count()'): boolean => isOfHundred({ unit, written: { formula, where: null } })
  for (const unit of ['%', ' % ', '％', 'percent', 'per cent', 'Prozent', 'pour cent', 'por ciento', 'por cento', 'pct.']) expect([unit, is(unit)]).toEqual([unit, true])
  for (const unit of [null, 'EUR', 'orders', 'percentiles', 'l/100 km']) expect([unit, is(unit)]).toEqual([unit, false])
  expect([is('%', 'count(late) / count()'), is('%', 'count(late) / count() * 100'), is('%', 'count(late) / 1100'), is('%', 'average(share)')]).toEqual([false, true, false, true])
  // and then 100 times as much is right
  const ofOne: Askable = { ...ASKABLE, numbers: ASKABLE.numbers.map((one) => (one.name === 'orders_on_time' ? { ...one, written: { ...one.written, formula: 'count(late) / count()' } } : one)) }
  expect(of('100 * orders_on_time', ofOne)).toEqual([])
})
