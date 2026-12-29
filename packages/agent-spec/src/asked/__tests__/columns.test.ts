import { expect, test } from 'bun:test'
import { columnsFor } from '../index.ts'
import { FIGURES } from './world.ts'

const BEST = "SELECT c.name, turnover FROM order o JOIN customer c ON o.customer = c.customer_no WHERE during('this year') GROUP BY c.name"

test('a test needs the key, what the question and its number name, what links the tables, and what says who sees a row', () => {
  const asked = { query: BEST, numbers: ['turnover'], tables: ['order', 'customer'] }
  // the day, the amount and the state come from the number, and the sales person and the region from the rows of each role
  expect(columnsFor(FIGURES, 'order', asked)).toEqual(['order_no', 'order_day', 'customer', 'sales_person', 'region', 'net_amount', 'state'])
  expect(columnsFor(FIGURES, 'customer', asked)).toContain('customer_no')
  expect(columnsFor(FIGURES, 'customer', asked)).toContain('name')
  expect(columnsFor(FIGURES, 'customer', asked)).not.toContain('segment')
})

test('without ON the link of the map is what joins', () => {
  const asked = { query: 'select count(*) from complaint k join order o', numbers: [], tables: ['complaint', 'order'] }
  expect(columnsFor(FIGURES, 'complaint', asked)).toEqual(expect.arrayContaining(['about', 'about_no']))
  expect(columnsFor(FIGURES, 'order', { ...asked, tables: ['order'] })).toEqual(columnsFor(FIGURES, 'order', asked))
})

test('there is none of what the map does not have', () => {
  for (const id of ['nothing', 'constructor']) expect(columnsFor(FIGURES, id, { query: BEST, numbers: ['toString'], tables: [] })).toEqual([])
})
