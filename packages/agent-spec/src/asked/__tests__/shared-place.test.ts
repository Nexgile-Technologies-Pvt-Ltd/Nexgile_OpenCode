/** The last line that is shown has the same number as the first one that is not (#2481). */
import { expect, test } from 'bun:test'
import { checkQuestion, SHARED_PLACE, workOnLines } from '../index.ts'
import { ASKABLE, TODAY } from './world.ts'

const notes = (query: string, rows: Array<Array<string | null>>, next?: Array<string | null>, isCut = next !== undefined): number => {
  const found = checkQuestion(query, ASKABLE, { today: TODAY, limit: 1000, overLines: 50_000 })
  if (!found.ok) throw new Error(`${query}: ${found.problems[0]!.message}`)
  return workOnLines(found.question, rows, isCut, next).notes.filter((note) => note === SHARED_PLACE).length
}
const BY = 'SELECT region, count(*) AS n FROM order GROUP BY region ORDER BY'

test('of several that share the last place it says that others are left out', () => {
  expect(notes(`${BY} n DESC LIMIT 1`, [['DE', '4']], ['FR', '4'])).toBe(1)
  expect(notes(`${BY} n DESC, region LIMIT 2`, [['DE', '9'], ['FR', '4']], ['IT', '4'])).toBe(1)
  expect(notes('SELECT order_no, net_amount FROM order ORDER BY net_amount DESC LIMIT 1', [['1', '9.5']], ['2', '9.5'])).toBe(1)
  expect(notes(`${BY} n DESC LIMIT 1`, [['DE', '4']], ['FR', '3'])).toBe(0)
  // nothing more is there, or nobody knows it
  expect(notes(`${BY} n DESC LIMIT 2`, [['DE', '4'], ['FR', '4']])).toBe(0)
  // empty is no number, and a name and a day are no place
  expect(notes('SELECT region, avg(net_amount) AS a FROM order GROUP BY region ORDER BY a LIMIT 1', [['DE', null]], ['FR', null])).toBe(0)
  expect(notes(`${BY} region LIMIT 1`, [['DE', '4']], ['FR', '4'])).toBe(0)
  expect(notes('SELECT order_no, order_day FROM order ORDER BY order_day DESC LIMIT 1', [['1', '2027-05-01']], ['2', '2027-05-01'])).toBe(0)
})
test('also where the order is by what is worked out of the lines', () => {
  const query = 'SELECT region, turnover, 100 * turnover / sum(turnover) OVER () AS share FROM order GROUP BY region ORDER BY share DESC LIMIT 1'
  expect([notes(query, [['DE', '40'], ['FR', '40'], ['IT', '20']]), notes(query, [['DE', '50'], ['FR', '30'], ['IT', '20']])]).toEqual([1, 0])
})
