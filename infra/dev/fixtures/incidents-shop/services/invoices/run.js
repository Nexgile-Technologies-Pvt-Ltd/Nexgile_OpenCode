/** The nightly run: one invoice for each order of the day. */
import { parse, sum } from '../../packages/money/index.js'
import { letter } from './letter.js'

export function run(orders, log = console) {
  const written = []
  for (const order of orders) {
    // the amounts come from the books, as they are printed there: 1.234,50
    const total = sum(order.lines.map((line) => parse(line.amount)))
    written.push(letter(order, total))
  }
  log.info(`${written.length} invoices written`)
  return written
}
