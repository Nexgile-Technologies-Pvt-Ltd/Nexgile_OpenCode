/** `sum(turnover)`, where turnover is a number of the company: what a small model writes again and again (PRV-7, #2515). */
import { describe, expect, test } from 'bun:test'
import { company, number } from '../../meanings/across/__tests__/company.ts'
import { type Askable, askableOf, checkQuestion } from '../index.ts'
import { ASKABLE } from './world.ts'

const COMPANY = company()
COMPANY.numbers['active-buyers'] = number('active-buyers', { title: 'Active buyers', thing: 'order', formula: 'count_different(buyer_no)', day: 'ordered_on', looks_back: '90 days' })
COMPANY.numbers['new-customers'] = number('new-customers', { title: 'New customers', thing: 'customer', formula: 'count()', day: 'since' })
const ACROSS = askableOf({ ...COMPANY, examples: {} }, Object.keys(COMPANY.objects), () => true, ['sales'], { things: Object.keys(COMPANY.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
/** The same with this formula in the file of the turnover. */
const writtenAs = (formula: string): Askable => ({ ...ACROSS, overThings: { ...ACROSS.overThings!, numbers: ACROSS.overThings!.numbers.map((one) => (one.name === 'turnover' ? { ...one, written: { ...one.written, formula } } : one)) } })
/** What a program works out, without the words of the query. */
const read = (query: string, askable: Askable) => {
  const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 500 })
  if (!found.ok) return found.problems.map(({ message }) => message)
  // where a word stands in the query is no part of what it means
  return JSON.parse(JSON.stringify({ ...found.question, text: '' }, (key, value: unknown) => ((key === 'from' || key === 'to') && typeof value === 'number' ? undefined : value))) as object
}

describe('a sum around a number of the company that adds up already', () => {
  test('is the number itself', () => {
    for (const [askable, twice, once] of [
      [ACROSS, 'SELECT region, sum(turnover) AS t FROM customer GROUP BY region', 'SELECT region, turnover AS t FROM customer GROUP BY region'],
      [ACROSS, "SELECT region, sum(orders) FILTER (WHERE during('2026')) AS t FROM customer GROUP BY region", "SELECT region, orders FILTER (WHERE during('2026')) AS t FROM customer GROUP BY region"],
      [ACROSS, 'SELECT region, sum(turnover) / sum(orders) AS t FROM customer GROUP BY region HAVING sum(orders) > 2 ORDER BY sum(turnover) DESC', 'SELECT region, turnover / orders AS t FROM customer GROUP BY region HAVING orders > 2 ORDER BY turnover DESC'],
      [ASKABLE, 'select region, sum(turnover) as t from order group by region', 'select region, turnover as t from order group by region'],
      [ASKABLE, "select sum(Turnover) filter (where region = 'DE') as t from order", "select turnover filter (where region = 'DE') as t from order"],
      [ACROSS, "SELECT region, sum(orders FILTER (WHERE during('2026'))) AS t FROM customer GROUP BY region", "SELECT region, orders FILTER (WHERE during('2026')) AS t FROM customer GROUP BY region"],
      [ACROSS, 'SELECT region, sum(orders()) AS t FROM customer GROUP BY region', 'SELECT region, orders() AS t FROM customer GROUP BY region'],
    ] as const) {
      const [a, b] = [read(twice, askable), read(once, askable)]
      expect([twice, Array.isArray(a)]).toEqual([twice, false])
      expect(a).toEqual(b)
    }
  })
  test('also one that takes something off, and not one that is worked out of several', () => {
    const isTaken = (formula: string): boolean => !Array.isArray(read('SELECT region, sum(turnover) AS t FROM customer GROUP BY region', writtenAs(formula)))
    for (const formula of ['sum(x.a)', 'count()', 'sum(x.a) - sum(x.b)', '-(sum(x.a) + count())', 'sum(x.a) / 100', '2 * sum(x.a, x.b == "G")', '(sum(x.a) - 2 * sum(x.b)) * 1.19']) expect([formula, isTaken(formula)]).toEqual([formula, true])
    for (const formula of ['average(x.a)', '-average(x.a)', 'sum(x.a) - average(x.b)', 'average(x.b) + sum(x.a)', 'average(x.a) / 2', '2 * average(x.a)', '2 / sum(x.a)', 'sum(x.a) / sum(x.b)', 'sum(x.a) + 5', 'sum(x.a', 'count_different(x.a)']) expect([formula, isTaken(formula)]).toEqual([formula, false])
  })
  test('and not of a share, of an average, of different ones, of another function, or of several', () => {
    for (const query of ['SELECT sum(claims_per_thousand) FROM customer', 'SELECT sum(active_buyers) FROM order', 'SELECT avg(turnover) FROM customer', 'SELECT max(orders) FROM customer', 'SELECT sum(DISTINCT turnover) FROM customer', 'SELECT sum(turnover + orders) FROM customer'])
      expect([query, String(read(query, ACROSS)).includes('goes through the rows of a table')]).toEqual([query, true])
    for (const query of ['SELECT sum(turnover, orders) FROM customer', 'SELECT sum(customer.turnover) FROM customer', 'SELECT sum(year(turnover)) FROM customer', 'SELECT sum(turnover(region)) FROM customer']) expect([query, Array.isArray(read(query, ACROSS))]).toEqual([query, true])
    expect(String(read('select sum(average_order) from order', ASKABLE))).toContain('"average_order" is a number of the company and no column')
  })
  test('a column that has the same name is the column', () => {
    const order = ASKABLE.tables.find(({ id }) => id === 'order')!
    const same: Askable = { ...ASKABLE, tables: ASKABLE.tables.map((one) => (one.id === 'order' ? { ...one, fields: { ...one.fields, turnover: order.fields['net_amount']! } } : one)) }
    const columns = (askable: Askable) => JSON.stringify(read('select sum(turnover) as t from order', askable))
    expect([columns(same).includes('"path":["t0.turnover"]'), columns(ASKABLE).includes('"path":["t0.turnover"]')]).toEqual([true, false])
    expect(columns(same)).toContain('"how":"sum"')
  })
})

describe('what adds up over the lines', () => {
  const COMPANY_OF = (formula: string) => ({ ...COMPANY, numbers: { ...COMPANY.numbers, net: number('net', { thing: 'customer', formula, day: 'order.ordered_on' }) } })
  const share = (formula: string): string => {
    const mine = askableOf({ ...COMPANY_OF(formula), examples: {} }, Object.keys(COMPANY.objects), () => true, ['sales'], { things: Object.keys(COMPANY.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
    const found = checkQuestion('SELECT region, 100 * net / sum(net) OVER () AS share FROM customer GROUP BY region', mine, { today: '2026-12-31', limit: 500, overLines: 1_000 })
    return found.ok ? String(found.question.columns.find(({ title }) => title !== 'region')!.how) : found.problems[0]!.message.slice(0, 45)
  }
  test.each([
    ['sum(order.shipping)', 'sum'],
    ['sum(order.shipping, order.state != "open") - sum(order.shipping, order.state == "open")', 'sum'],
    ['(sum(order.shipping) + sum(order.shipping, order.state == "open")) / 100', 'sum'],
    ['-2 * sum(order.shipping)', 'sum'],
    ['-sum(order.shipping)', 'sum'],
  ])('%s: a share of the whole is worked out', (formula, how) => { expect([formula, share(formula)]).toEqual([formula, how]) })
  test.each(['100 / sum(order.weight)', 'sum(order.shipping) / sum(order.shipping, order.state == "open")', 'sum(order.weight) * sum(order.weight)', 'sum(order.shipping) + average(order.shipping)', 'average(order.shipping) - sum(order.shipping)', '-average(order.shipping)', '2 * average(order.shipping)', 'average(order.shipping) / 2', 'sum(order.weight) + 5'])('%s: it is not', (formula) => {
    expect([formula, share(formula)]).toEqual([formula, 'The lines of "Nets" cannot be added up: a sha'])
  })
})
test('the order of a SELECT around another one goes by its own names first', () => {
  const IN = '(select region, sum(net_amount) as now, count(*) as before from order group by region) as t'
  const said = (query: string) => { const found = checkQuestion(query, ASKABLE, { today: '2026-12-31', limit: 500, overLines: 1_000 }); return found.ok ? JSON.stringify([found.question.order, found.question.over?.each?.order], (key, value: unknown) => (key === 'from' || key === 'to' ? undefined : value)) : found.problems[0]!.message }
  const growth = said('select region, sum(net_amount) as now, count(*) as before, 100 * (sum(net_amount) - count(*)) / count(*) as growth from order group by region order by growth desc')
  expect(growth).toStartWith('[[{')
  expect(said(`select region, now, before, 100 * (now - before) / before as growth from ${IN} order by growth desc`)).toBe(growth)
  // what the one inside calls so is another thing
  expect(said(`select region, now as before, before as now from ${IN} order by now desc`)).toBe(said('select region, count(*) as n, sum(net_amount) as m from order group by region order by n desc'))
  expect(said(`select region, now from ${IN} order by before desc`)).toBe(said('select region, sum(net_amount) as now from order group by region order by count(*) desc'))
  expect(said(`select region, now from ${IN} order by after desc`)).toStartWith('The SELECT inside has no column "after".')
})
describe('the day of a number, with its name beside it', () => {
  test('is the day by which it counts', () => {
    for (const [askable, named, plain] of [
      [ACROSS, "SELECT date_trunc('quarter', turnover) AS q, turnover FROM customer WHERE during('2026') GROUP BY 1", "SELECT date_trunc('quarter') AS q, turnover FROM customer WHERE during('2026') GROUP BY 1"],
      [ACROSS, "SELECT date_trunc('quarter', turnover) AS q, turnover FROM customer GROUP BY date_trunc('quarter', turnover) ORDER BY date_trunc('quarter', turnover)", "SELECT date_trunc('quarter') AS q, turnover FROM customer GROUP BY date_trunc('quarter') ORDER BY date_trunc('quarter')"],
      [ACROSS, 'SELECT month(orders) AS m, orders FROM customer GROUP BY month(orders)', 'SELECT month() AS m, orders FROM customer GROUP BY month()'],
    ] as const) {
      const [a, b] = [read(named, askable), read(plain, askable)]
      expect([named, Array.isArray(a)]).toEqual([named, false])
      expect(a).toEqual(b)
    }
  })
  test('and no other thing is one', () => {
    const said = (query: string): string => String(read(query, ACROSS))
    expect(said("SELECT date_trunc('quarter', turnovers) AS q, turnover FROM customer GROUP BY 1")).toContain('turnovers')
    expect(said("SELECT date_trunc('fortnight', turnover) AS q, turnover FROM customer GROUP BY 1")).not.toContain('[object')
    expect(said('SELECT lower(turnover) AS q, turnover FROM customer GROUP BY 1')).toContain('"lower" goes through the rows')
    expect(said("SELECT lower('quarter', turnover) AS q, turnover FROM customer GROUP BY 1")).toContain('"lower" goes through the rows')
    expect(said('SELECT month(turnover, 2) AS q, turnover FROM customer GROUP BY 1')).toContain('"month"')
    expect(said('SELECT month(customer.turnover) AS q, turnover FROM customer GROUP BY 1')).toStartWith('There is no column "turnover"')
  })
  test('a time behind HAVING hears where it stands', () => {
    expect(String(read("SELECT region, turnover FROM customer GROUP BY region HAVING during('2026')", ACROSS))).toBe('HAVING needs a comparison: HAVING turnover > 1000. A time chooses rows: it stands in WHERE, before GROUP BY.')
    expect(String(read("select region, count(*) from order group by region having during('2026')", ASKABLE))).toBe('HAVING needs a comparison: HAVING count(*) > 10. A time chooses rows: it stands in WHERE, before GROUP BY.')
    expect(String(read('SELECT region, turnover FROM customer GROUP BY region HAVING turnover', ACROSS))).toBe('HAVING needs a comparison: HAVING turnover > 1000.')
  })
})
describe('a name behind AS, further on in the same SELECT', () => {
  test('stands for what it was given to', () => {
    for (const [named, plain] of [
      ['select region, sum(net_amount) as a, count(*) as b, a / b as c from order group by region', 'select region, sum(net_amount) as a, count(*) as b, sum(net_amount) / count(*) as c from order group by region'],
      ['select region, sum(net_amount) as a, a * 2 as b, round(b - 1, 0) as c from order group by region', 'select region, sum(net_amount) as a, sum(net_amount) * 2 as b, round(sum(net_amount) * 2 - 1, 0) as c from order group by region'],
    ] as const) {
      const [a, b] = [read(named, ASKABLE), read(plain, ASKABLE)]
      expect([named, Array.isArray(a)]).toEqual([named, false])
      expect(a).toEqual(b)
    }
  })
  test('and not where a column or a number of the company is called so, before it was given, or in the rows', () => {
    const said = (query: string): unknown => read(query, ASKABLE)
    expect(said('select region as order_no, order_no as own from order')).toEqual(said('select region as order_no, order.order_no as own from order'))
    expect(Array.isArray(said('select a / b as c, sum(net_amount) as a, count(*) as b from order'))).toBe(true)
    expect(Array.isArray(said('select sum(net_amount) as a, sum(a) as b from order'))).toBe(true)
    expect(said('select count(*) as turnover, turnover as t from order')).toEqual(said('select count(*) as turnover, turnover() as t from order'))
  })
})

describe('a count of rows that a number of the company counts too', () => {
  const same = (own: string, number: string): void => expect([own, read(own, ACROSS)]).toEqual([own, read(number, ACROSS)])
  test('is this number, by its name or by the day that is asked for', () => {
    same("SELECT count(*) AS many FROM claim WHERE during(written_at, '2026')", "SELECT claims AS many FROM claim WHERE during(written_at, '2026')")
    same('SELECT count(DISTINCT c.claim_no) AS many FROM claim c', 'SELECT claims AS many FROM claim c')
    same('SELECT reason, count(*) AS many FROM claim GROUP BY reason HAVING count(*) > 2 ORDER BY count(*) DESC', 'SELECT reason, claims AS many FROM claim GROUP BY reason HAVING claims > 2 ORDER BY claims DESC')
    same("SELECT count(*) AS many FROM customer WHERE during(since, '2026')", "SELECT new_customers AS many FROM customer WHERE during(since, '2026')")
  })
  test('and stays what it is where the two could differ, or where the number does not go', () => {
    const isOwn = (query: string): boolean => { const found = checkQuestion(query, ACROSS, { today: '2026-12-31', limit: 500 }); if (!found.ok) throw new Error(`${query}: ${found.problems[0]?.message}`); return found.question.used.numbers.length > 0 }
    for (const query of [
      // how many there are has nothing to do with how many are new, and "claims" counts no reasons
      'SELECT count(*) AS many FROM customer', "SELECT count(DISTINCT reason) AS many FROM claim WHERE during(written_at, '2026')",
      // rows that were joined are no claims any more
      'SELECT count(*) AS many FROM claim c JOIN order o ON o.order_no = c.order_ref',
      'SELECT claim_no, written_at FROM claim',
    ]) expect([query, isOwn(query)]).toEqual([query, false])
  })
})
