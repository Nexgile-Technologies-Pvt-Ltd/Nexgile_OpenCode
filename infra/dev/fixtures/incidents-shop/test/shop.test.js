import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeOrders } from '../services/checkout/orders.js'
import { makePool } from '../services/checkout/pool.js'
import { run } from '../services/invoices/run.js'
import { search } from '../services/search/server.js'

const answers = async (sql) => (sql.includes('from orders') ? [{ id: 1, customer_id: 7, state: 'taken' }] : sql.includes('order_lines') ? [{ part: 'P-1', pieces: 2, price: 300 }] : [])

test('an order comes with its lines', async () => {
  const orders = makeOrders(makePool(async () => ({ query: answers })))
  assert.deepEqual((await orders.load(1)).lines, [{ part: 'P-1', pieces: 2, price: 300 }])
})
test('an invoice adds up its lines', () => {
  const [invoice] = run([{ id: 1, lines: [{ amount: '12,50' }, { amount: '7,50' }] }], { info() {} })
  assert.match(invoice, /Total: 20,00 EUR/)
})
test('a search finds every word', () => {
  assert.equal(search([{ title: 'Lamp Ariel' }, { title: 'Glass for the lamp Ariel' }], 'lamp glass').length, 1)
})
