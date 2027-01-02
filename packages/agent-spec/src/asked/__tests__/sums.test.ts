/** `sum(turnover)`, where turnover is a number of the company: what a small model writes again and again (PRV-7, #2515). */
import { describe, expect, test } from 'bun:test'
import { company, number } from '../../meanings/across/__tests__/company.ts'
import { type Askable, askableOf, checkQuestion } from '../index.ts'
import { ASKABLE } from './world.ts'

const COMPANY = company()
COMPANY.numbers['active-buyers'] = number('active-buyers', { title: 'Active buyers', thing: 'order', formula: 'count_different(buyer_no)', day: 'ordered_on', looks_back: '90 days' })
COMPANY.numbers['new-customers'] = number('new-customers', { title: 'New customers', thing: 'customer', formula: 'count()', day: 'since' })
const ACROSS = askableOf({ ...COMPANY, examples: {} }, Object.keys(COMPANY.objects), () => true, ['sales'], { things: Object.keys(COMPANY.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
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
    ] as const) {
      const [a, b] = [read(twice, askable), read(once, askable)]
      expect([twice, Array.isArray(a)]).toEqual([twice, false])
      expect(a).toEqual(b)
    }
  })
  test('and not of a share, of an average, of different ones, of another function, or of several', () => {
    for (const query of ['SELECT sum(claims_per_thousand) FROM customer', 'SELECT sum(active_buyers) FROM order', 'SELECT avg(turnover) FROM customer', 'SELECT max(orders) FROM customer', 'SELECT sum(DISTINCT turnover) FROM customer', 'SELECT sum(turnover + orders) FROM customer'])
      expect([query, String(read(query, ACROSS)).includes('goes through the rows of a table')]).toEqual([query, true])
    expect(String(read('select sum(average_order) from order', ASKABLE))).toContain('"average_order" is a number of the company and no column')
  })
  test('a column that has the same name is the column', () => {
    const order = ASKABLE.tables.find(({ id }) => id === 'order')!
    const same: Askable = { ...ASKABLE, tables: ASKABLE.tables.map((one) => (one.id === 'order' ? { ...one, fields: { ...one.fields, turnover: order.fields['net_amount']! } } : one)) }
    const columns = (askable: Askable) => JSON.stringify(read('select sum(turnover) as t from order', askable))
    expect([columns(same).includes('"path":["t0.turnover"]'), columns(ASKABLE).includes('"path":["t0.turnover"]')]).toEqual([true, false])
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
