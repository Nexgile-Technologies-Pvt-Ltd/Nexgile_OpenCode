import { expect, test } from 'bun:test'
import type { Json } from '@nexgile/agent-runtime/contracts'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { fieldsOf, inOrder } from '../inbox/fields.ts'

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
  expect(fieldsOf(SCHEMA).titles).toEqual({ reason: 'Reason', invoice: 'Invoice', 'lines.at': 'Price', to: 'Receiver', 'to.iban': 'Account' })
  expect(fieldsOf(undefined)).toEqual({ titles: {}, forms: {} })
})

test('two fields with one title beside each other keep the name of the package too', () => {
  const properties = { from: { type: 'string', title: 'Account' }, to: { type: 'string', title: ' account' }, account: { type: 'string' }, other: { type: 'object', properties: { from: { type: 'string', title: 'Account' } } } } as const
  expect(fieldsOf({ type: 'object', properties } as DataSchema).titles).toEqual({ from: 'Account (from)', to: ' account (to)', 'other.from': 'Account' })
})

test('what a text means stands at its place: an amount with its currency, a decimal, a moment, also in a list', () => {
  const properties = {
    total: { type: 'string', format: 'decimal', currency: 'EUR' },
    lines: { type: 'array', items: { type: 'object', properties: { price: { type: 'string', format: 'decimal', currency_field: 'in' }, in: { type: 'string' }, days: { type: 'array', items: { type: 'string', format: 'date-time' } } } } },
    weights: { type: 'array', items: { type: 'string', format: 'decimal' } },
    day: { type: 'string', format: 'date' },
  }
  expect(fieldsOf({ type: 'object', properties } as DataSchema).forms).toEqual({
    total: { format: 'decimal', currency: 'EUR', currencyField: null },
    'lines.price': { format: 'decimal', currency: null, currencyField: 'in' },
    'lines.days': { format: 'date-time', currency: null, currencyField: null },
    weights: { format: 'decimal', currency: null, currencyField: null },
  })
})
