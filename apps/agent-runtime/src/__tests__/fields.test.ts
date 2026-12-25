import { expect, test } from 'bun:test'
import type { Json } from '@nexgile/agent-runtime/contracts'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { inOrder, titlesOf } from '../inbox/fields.ts'

const SCHEMA: DataSchema = {
  type: 'object',
  properties: {
    reason: { type: 'string', title: 'Reason' },
    invoice: { type: 'string', title: 'Invoice' },
    lines: { type: 'array', items: { type: 'object', properties: { sku: { type: 'string' }, at: { type: 'string', title: 'Price' } } } },
    to: { type: 'object', title: 'Receiver', properties: { iban: { type: 'string', title: 'Account' } } },
  },
}

test('the fields stand in the order of the package, also inside of others; what it does not name comes last', () => {
  const value = { to: { bic: 'X', iban: 'DE' }, more: 1, lines: [{ at: '3.00', sku: 'A' }], invoice: 'INV-1', reason: 'wrong' }
  expect(JSON.stringify(inOrder(SCHEMA, value))).toBe('{"reason":"wrong","invoice":"INV-1","lines":[{"sku":"A","at":"3.00"}],"to":{"iban":"DE","bic":"X"},"more":1}')
})

test('nothing is lost and nothing is made up when a value has another form, or nobody knows the package', () => {
  const values: Json[] = [null, 'text', 5, [1, 2], { lines: 'none', to: null }, { unknown: 1 }]
  for (const value of values) {
    expect(inOrder(SCHEMA, value)).toEqual(value)
    expect(inOrder(undefined, value)).toEqual(value)
  }
  const odd = JSON.parse('{"__proto__": {"a": 1}, "constructor": 2}')
  expect(JSON.stringify(inOrder(SCHEMA, odd))).toBe('{"__proto__":{"a":1},"constructor":2}')
})

test('the names of the fields by their place, without the numbers of a list', () => {
  expect(titlesOf(SCHEMA)).toEqual({ reason: 'Reason', invoice: 'Invoice', 'lines.at': 'Price', to: 'Receiver', 'to.iban': 'Account' })
  expect(titlesOf(undefined)).toEqual({})
})
