/** The average of averages: each line counts the same there, and the answer says so (#2481). */
import { expect, test } from 'bun:test'
import { type Askable, checkQuestion, ofSameWeight, workOnLines } from '../index.ts'
import { ASKABLE, TODAY } from './world.ts'

const says = (query: string, lines = [['2027-01', '50'], ['2027-02', '20']], askable: Askable = ASKABLE): boolean => {
  const found = checkQuestion(query, askable, { today: TODAY, limit: 1000, overLines: 50_000 })
  if (!found.ok) throw new Error(`${query}: ${found.problems[0]!.message}`)
  return ofSameWeight(workOnLines(found.question, lines, false).notes)
}
const months = (what: string) => `(SELECT date_trunc('month', order_day) AS month, ${what} AS value FROM order GROUP BY 1) m`

test('the average of shares, of averages and of what one divides by another', () => {
  for (const what of ['orders_on_time', "100.0 * count(*) FILTER (WHERE state = 'open') / count(*)", 'avg(net_amount)', 'turnover / count(*)', 'round(avg(net_amount), 1)', '100 - orders_on_time']) {
    expect([what, says(`SELECT avg(value) AS x FROM ${months(what)}`)]).toEqual([what, true])
    // of one line there is nothing to weigh, and the largest and the middle one are lines
    expect([what, says(`SELECT avg(value) AS x FROM ${months(what)}`, [['2027-01', '50']]), says(`SELECT max(value) AS x FROM ${months(what)}`), says(`SELECT median(value) AS x FROM ${months(what)}`)]).toEqual([what, false, false, false])
  }
  // worked out of two columns of each line
  expect(says(`SELECT avg(100 * late / n) AS x FROM (SELECT date_trunc('month', order_day) AS month, count(*) FILTER (WHERE state = 'open') AS late, count(*) AS n FROM order GROUP BY 1) m`, [['2027-01', '5', '50'], ['2027-02', '2', '4']])).toBe(true)
  // and beside each line
  expect(says("SELECT date_trunc('month', order_day) AS month, orders_on_time, avg(orders_on_time) OVER () AS x FROM order GROUP BY 1")).toBe(true)
})
test('the average of sums and of how many there are is the one that was asked for', () => {
  for (const what of ['turnover', 'count(*)', 'sum(net_amount) / 1000', 'count(DISTINCT customer)', 'turnover - sum(net_amount)', 'max(net_amount)']) expect([what, says(`SELECT avg(value) AS x FROM ${months(what)}`)]).toEqual([what, false])
  expect(says("SELECT date_trunc('month', order_day) AS month, orders_on_time, max(orders_on_time) OVER () AS x FROM order GROUP BY 1")).toBe(false)
})
