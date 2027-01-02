import { describe, expect, test } from 'bun:test'
import { said } from './world.ts'

describe('a column that is called after another number of the company', () => {
  test('is sent back, with both names', () => {
    expect(said("SELECT region, pieces_sold AS turnover FROM order_line JOIN order ON order_line.order_no = order.order_no GROUP BY region")).toEqual([
      'two_meanings: "turnover" is the name of another number of the company, and this column shows pieces_sold. Write turnover when that is meant: where it cannot be counted in this way, nobody has it so. Else give the column the name of what it shows.',
    ])
  })
  test('also by a title, by another word for it, in a formula and behind FILTER', () => {
    for (const as of ['"New customers"', 'new_customers', '"Delivery on time"', '"orders  on-time"']) for (const shown of ['turnover', '-turnover', '100 * turnover / 3', "turnover FILTER (WHERE region = 'DE')", 'turnover()', 'measure(turnover)', "measure('turnover')", 'round(turnover, 2)'])
      expect([as, shown, said(`SELECT ${shown} AS ${as} FROM order`).map((one) => one.slice(0, 12))]).toEqual([as, shown, ['two_meanings']])
  })
  test('stays when it shows this number too, or something of it, or when nobody else has the name', () => {
    for (const column of ['turnover AS turnover', 'turnover AS sales', 'turnover AS "Revenue"', 'turnover AS value', 'turnover AS turnover_2026', 'turnover / 1000 AS turnover', 'turnover AS "Orders in EUR"', 'average_order AS "average"', 'turnover'])
      expect([column, said(`SELECT ${column} FROM order`)]).toEqual([column, []])
  })
  test('stays when no number of the company is in it: then somebody counts by themselves, and hears of it elsewhere', () => {
    expect(said('SELECT sum(net_amount) AS turnover FROM order')).toEqual([])
    expect(said('SELECT count(*) AS turnover FROM order')).toEqual([])
  })
})

describe('a FILTER that takes one of the lines', () => {
  const MESSAGE = "not_allowed: Each line has one region already, so FILTER (WHERE region = 'DE') gives everything in one line and nothing in the others. For a line each, leave FILTER out. For each of them out of the whole, take region out of SELECT and of GROUP BY: then they stand in one line, each in a column of its own."
  test('is sent back: 100 per cent for one, and nothing for the others', () => {
    expect(said("SELECT region, 100 * turnover FILTER (WHERE region = 'DE') / turnover AS de FROM order GROUP BY region")).toEqual([MESSAGE])
    for (const query of [
      "SELECT region, turnover FILTER (WHERE region = 'DE') AS de, turnover FILTER (WHERE region = 'FR') AS fr FROM order GROUP BY region", "SELECT region, sum(net_amount) FILTER (WHERE region = 'DE') FROM order GROUP BY 1",
      "SELECT region AS where_it_is, count(*) FILTER (WHERE state = 'open' AND region = 'DE') FROM order GROUP BY where_it_is", "SELECT o.region, turnover FILTER (WHERE 'DE' = region) FROM order o GROUP BY o.region",
      "SELECT o.region, o.state, turnover FILTER (WHERE o.region = 'DE') FROM order o GROUP BY o.state, o.region",
      // it groups by it all the same
      "SELECT region, 100 * turnover FILTER (WHERE region = 'DE') / turnover AS de FROM order",
    ]) expect([query, said(query).map((one) => one.slice(0, 40))]).toEqual([query, [expect.stringMatching(/^not_allowed: Each line has one (o\.)?region /)]])
  })
  test('stays where the lines are of something else', () => {
    for (const query of [
      "SELECT 100 * turnover FILTER (WHERE region = 'DE') / turnover AS de, 100 * turnover FILTER (WHERE region = 'FR') / turnover AS fr FROM order", "SELECT state, 100 * turnover FILTER (WHERE region = 'DE') / turnover AS de FROM order GROUP BY state",
      "SELECT region, turnover FILTER (WHERE region <> 'DE') FROM order GROUP BY region", "SELECT region, turnover FILTER (WHERE during('2027-05')) AS may, turnover FILTER (WHERE during('2027-04')) AS april FROM order GROUP BY region",
      "SELECT date_trunc('month', order_day), turnover FILTER (WHERE region = 'DE') FROM order GROUP BY 1",
    ]) expect([query, said(query)]).toEqual([query, []])
  })
  test('of a column of the same name in another table is none of it', () => {
    expect(said("SELECT c.segment, sum(o.net_amount) FILTER (WHERE o.region = 'DE') FROM order o JOIN customer c ON c.customer_no = o.customer GROUP BY c.segment")).toEqual([])
  })
})

test('a FILTER that takes every row is sent back: a share worked out with it is 100 in every line', () => {
  for (const query of ['SELECT region, 100 * turnover FILTER (WHERE TRUE) / turnover AS share FROM order GROUP BY region', 'SELECT count(*) FILTER (WHERE TRUE AND TRUE) FROM order', 'SELECT sum(net_amount) FILTER (WHERE true) FROM order'])
    expect([query, said(query).map((one) => one.slice(0, 54))]).toEqual([query, ['not_allowed: FILTER (WHERE TRUE) takes every row, so i']])
  for (const query of ["SELECT count(*) FILTER (WHERE TRUE AND region = 'DE') FROM order", 'SELECT count(*) FROM order WHERE TRUE']) expect([query, said(query)]).toEqual([query, []])
})
