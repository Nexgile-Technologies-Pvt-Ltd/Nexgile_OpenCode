import { expect, test } from 'bun:test'
import { withIds } from '../index.ts'

const IDS = new Map([['object/order', 'order-2'], ['thing/customer', 'customer-3'], ['number/open-orders', 'open-orders-2']])

test('whatever names a new entry follows it to its free id, and nothing else changes', () => {
  expect(withIds({ kind: 'link', content: { title: 'order', from: { object: 'order', fields: ['order'] }, to: { thing: 'customer' } } }, IDS)).toEqual({ title: 'order', from: { object: 'order-2', fields: ['order'] }, to: { thing: 'customer-3' } })
  expect(withIds({ kind: 'thing', content: { in: { erp: { object: 'order', key: 'no' }, crm: { object: 'account', key: 'no' } } } }, IDS)).toEqual({ in: { erp: { object: 'order-2', key: 'no' }, crm: { object: 'account', key: 'no' } } })
  expect(withIds({ kind: 'word', content: { stands_for: { number: 'open-orders' } } }, IDS)).toEqual({ stands_for: { number: 'open-orders-2' } })
  expect(withIds({ kind: 'read', content: { object: 'order', call: { question: ['order', 'account'] } } }, IDS)).toEqual({ object: 'order-2', call: { question: ['order-2', 'account'] } })
  expect(withIds({ kind: 'example', content: { query: "SELECT open_orders, name FROM order WHERE kind = 'order'" } }, IDS)).toEqual({ query: "SELECT open_orders_2, name FROM order_2 WHERE kind = 'order'" })
  const none = { object: 'account' }
  expect(withIds({ kind: 'number', content: none }, IDS)).toBe(none)
  expect(withIds({ kind: 'number', content: none }, new Map())).toBe(none)
})
