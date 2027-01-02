/** Who has the fewest: those with none at all, and a count of the line itself (#2481). */
import { expect, test } from 'bun:test'
import { type Askable, checkQuestion, WITHOUT_NONE } from '../index.ts'
import { ASKABLE, TODAY } from './world.ts'

const ACROSS: Askable = { ...ASKABLE, isAcross: true }
/** As somebody asks how many lines there are: then a line can stand for each customer. */
const check = (query: string, isCounted = false) => checkQuestion(query, ACROSS, { today: TODAY, limit: 1000, overLines: 50_000, isCounted })
const says = (query: string): boolean => {
  const found = check(query)
  if (!found.ok) throw new Error(`${query}: ${found.problems[0]!.message}`)
  return found.question.notes.includes(WITHOUT_NONE)
}
const ORDERS = 'FROM order o JOIN customer c ON o.customer = c.customer_no'

test('whoever has none at all has no line, and the answer says so where the least is asked for', () => {
  for (const query of [
    `SELECT c.name, count(*) AS n ${ORDERS} GROUP BY c.name HAVING count(*) < 3`, `SELECT c.name ${ORDERS} GROUP BY c.name HAVING count(*) <= 2`, `SELECT c.name ${ORDERS} GROUP BY c.name HAVING 3 > count(*)`,
    `SELECT c.name, turnover ${ORDERS} GROUP BY c.name HAVING turnover < 1000`, `SELECT c.name, turnover ${ORDERS} GROUP BY c.name ORDER BY turnover LIMIT 5`, 'SELECT region, turnover FROM order GROUP BY region ORDER BY 2 LIMIT 1',
    `SELECT c.name ${ORDERS} GROUP BY c.name HAVING count(*) < 3 AND sum(net_amount) > 5`,
    'SELECT order_day, count(*) AS n FROM order GROUP BY order_day ORDER BY n LIMIT 1', 'SELECT weekday(order_day) AS day, turnover FROM order GROUP BY 1 ORDER BY turnover LIMIT 1',
  ]) expect([query, says(query)]).toEqual([query, true])
  for (const query of [
    `SELECT c.name, count(*) AS n ${ORDERS} GROUP BY c.name HAVING count(*) > 3`, `SELECT c.name, turnover ${ORDERS} GROUP BY c.name ORDER BY turnover DESC LIMIT 5`, `SELECT c.name, turnover ${ORDERS} GROUP BY c.name ORDER BY turnover`,
    // an average of nothing is none, and no smallest one
    `SELECT c.name, avg(net_amount) AS a ${ORDERS} GROUP BY c.name ORDER BY a LIMIT 5`, `SELECT c.name, min(net_amount) AS a ${ORDERS} GROUP BY c.name HAVING min(net_amount) < 5`,
    // they have a line with 0
    'SELECT c.name, count(o.order_no) AS n FROM customer c LEFT JOIN order o ON o.customer = c.customer_no GROUP BY c.name HAVING count(o.order_no) < 3',
    // a month without an order is rare, and is named where no LIMIT takes it away
    "SELECT date_trunc('month', order_day) AS month, turnover FROM order GROUP BY 1 ORDER BY turnover LIMIT 1", 'SELECT order_no, net_amount FROM order ORDER BY net_amount LIMIT 1',
  ]) expect([query, says(query)]).toEqual([query, false])
})
test('the rows of EXISTS are not counted by count(*), and the way to count them is named', () => {
  const where = 'FROM customer c WHERE EXISTS (SELECT 1 FROM order o WHERE o.customer = c.customer_no)'
  for (const query of [`SELECT c.customer_no ${where} GROUP BY c.customer_no HAVING count(*) < 3`, `SELECT c.customer_no, count(*) AS orders ${where} GROUP BY c.customer_no`, `SELECT c.customer_no, c.name ${where} GROUP BY c.customer_no, c.name ORDER BY count(*) DESC LIMIT 5`]) {
    const found = check(query, true)
    expect([query, found.ok ? null : found.problems.map(({ message }) => message.slice(0, 190))]).toEqual([query, ['Each line is one row of "customer", so count(*) is 1 in each of them, and EXISTS only says that there is something in "order". To count the rows of "order": FROM customer JOIN order ON …, wi']])
  }
  // how many customers of each segment have an order, and a number twice where there should be one
  for (const query of [`SELECT c.segment, count(*) AS customers ${where} GROUP BY c.segment`, `SELECT c.customer_no ${where} GROUP BY c.customer_no`, 'SELECT customer_no FROM customer GROUP BY customer_no HAVING count(*) > 1', `SELECT count(*) ${where}`]) expect([query, check(query, true).ok]).toEqual([query, true])
})
