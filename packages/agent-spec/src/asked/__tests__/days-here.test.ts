/** "Turnover by class of machine in 2026" heard of no day but the one on which a machine was bought, and would have counted the invoices by it (#2481). */
import { expect, test } from 'bun:test'
import { link, number, object, thing } from '../../meanings/across/__tests__/company.ts'
import { askableOf, checkQuestion } from '../index.ts'

type Field = Parameters<typeof object>[3][string]
const key = { type: 'string', agents_may: ['show', 'group', 'join'] } as Field
const day = (...agents_may: string[]) => ({ type: 'string', format: 'date', ...(agents_may.length > 0 && { agents_may }) }) as Field
const open = day('show', 'group')

const named = (query: string): string => {
  const objects = {
    customer: object('customer', 'erp', ['no'], { no: key }),
    bill: object('bill', 'erp', ['no'], { no: key, customer: key, billed_on: open, due_on: open, net: { type: 'integer', agents_may: ['show', 'add_up'] } as Field }),
    line: object('line', 'erp', ['no', 'pos'], { no: key, pos: key, rent: key, net: { type: 'integer', agents_may: ['show', 'add_up'] } as Field }),
    rent: object('rent', 'erp', ['id'], { id: key, machine: key, begins: open, ends: day('group'), signed: day(), note: key }),
    machine: object('machine', 'erp', ['id'], { id: key, class: key, bought_on: open, sold_on: open, checked_on: open }),
  }
  const links = { a: link('a', 'bill', 'customer', 'customer', 'no'), b: link('b', 'line', 'no', 'bill', 'no'), c: link('c', 'line', 'rent', 'rent', 'id'), d: link('d', 'rent', 'machine', 'machine', 'id') }
  const numbers = {
    bought: number('bought', { object: 'machine', day: 'bought_on', formula: 'count()' }), older: number('older', { object: 'machine', day: 'bought_on', formula: 'count()' }), sold: number('sold', { object: 'machine', day: 'sold_on', formula: 'count()' }),
    bills: number('bills', { thing: 'client', day: 'bill.billed_on', formula: 'sum(bill.net)' } as never), clients: number('clients', { thing: 'client', formula: 'count()' } as never),
  }
  const all = askableOf({ objects, links, numbers, things: { client: thing('client', { erp: { object: 'customer', key: 'no' } }) }, matches: {}, examples: {} } as never, Object.keys(objects), () => true, ['sales'], { things: ['client'], connections: ['erp'] } as never)
  const found = checkQuestion(query, all, { today: '2026-12-31', limit: 500 } as never)
  if (found.ok) throw new Error('This was answered.')
  return found.problems[0]!.message
}

test('whoever does not say by which day hears of the days by which the company counts, and of every day of a table without one', () => {
  const from = 'FROM line JOIN bill ON line.no = bill.no JOIN rent r ON line.rent = r.id JOIN machine ON r.machine = machine.id'
  // of a bill the day of a number over several tables, of a rent each one that may be used, and of a machine no day that nobody counts by
  expect(named(`SELECT machine.class, sum(line.net) ${from} WHERE during('2026') GROUP BY machine.class`))
    .toBe("Say which column holds the day: during(bill.billed_on, '2026') or during(r.begins, '2026') or during(r.ends, '2026') or during(machine.bought_on, '2026') or during(machine.sold_on, '2026').")
  expect(named("SELECT count(*) FROM rent WHERE during('2026')")).toBe("Say which column holds the day: during(rent.begins, '2026') or during(rent.ends, '2026').")
  expect(named("SELECT count(*) FROM line WHERE during('2026')")).toBe("Say which column holds the day: during(order_day, '2026').")
})
test('and of six at most', () => {
  const all = named("SELECT count(*) FROM rent a JOIN machine b ON a.machine = b.id JOIN rent c ON c.machine = b.id JOIN rent d ON d.machine = b.id WHERE during('2026')")
  expect(all.match(/during\(/g)).toHaveLength(6)
})
