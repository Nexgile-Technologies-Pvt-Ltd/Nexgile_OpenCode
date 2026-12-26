import { expect, test } from 'bun:test'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { plainAmounts } from '../amounts.ts'

const decimal: DataSchema = { type: 'string', format: 'decimal' }

test('the same amount has one form', () => {
  for (const [written, short] of [['5', '5'], ['5.0', '5'], ['5.00', '5'], ['5.10', '5.1'], ['0.00', '0'], ['-0.0', '0'], ['-5.50', '-5.5'], ['100', '100'], ['1000.010', '1000.01']]) expect(plainAmounts(decimal, written!)).toBe(short!)
})

test('at every depth, and nothing but amounts changes', () => {
  const schema: DataSchema = { type: 'object', properties: { number: { type: 'string' }, lines: { type: 'array', items: { type: 'object', properties: { amount: { ...decimal, nullable: true }, count: { type: 'integer' } } } } } }
  const value = { number: '5.00', lines: [{ amount: '5.00', count: 10 }, { amount: null, count: 0 }] }
  expect(plainAmounts(schema, value)).toEqual({ number: '5.00', lines: [{ amount: '5', count: 10 }, { amount: null, count: 0 }] })
  expect(value.lines[0]!.amount).toBe('5.00')
})

test('a group and a list that are null stay null', () => {
  const amounts: DataSchema = { type: 'array', nullable: true, items: decimal }
  const schema: DataSchema = { type: 'object', nullable: true, properties: { amounts, total: { type: 'object', nullable: true, properties: { net: decimal } } } }
  expect(plainAmounts(schema, null)).toBeNull()
  expect(plainAmounts(schema, { amounts: null, total: null })).toEqual({ amounts: null, total: null })
  expect(plainAmounts(schema, { amounts: ['1.0'], total: { net: '2.50' } })).toEqual({ amounts: ['1'], total: { net: '2.5' } })
})
