/** The sort of a value and what else is said about it, in the words that an owner reads. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { expect, test } from 'bun:test'
import { saysOf, sortOf } from '../shape.ts'

test.each<[string, DataSchema | undefined]>([
  ['unknown', undefined],
  ['text', { type: 'string' }],
  ['date', { type: 'string', format: 'date' }],
  ['decimal', { type: 'string', format: 'decimal' }],
  ['number', { type: 'string', format: 'decimal', sent_as: 'number' }],
  ['whole number', { type: 'integer' }],
  ['true or false', { type: 'boolean' }],
  ['list of list of text', { type: 'array', items: { type: 'array', items: { type: 'string' } } }],
  ['group', { type: 'object', properties: {} }],
])('%s', (sort, shape) => { expect(sortOf(shape)).toBe(sort) })

test('limits, values and words are there only when the shape has them', () => {
  expect(saysOf({ type: 'string' })).toEqual({})
  expect(saysOf({ type: 'string', minLength: 0 })).toEqual({})
  expect(saysOf({ type: 'array', items: { type: 'string' }, minItems: 0 })).toEqual({})
  expect(saysOf({ type: 'string', minLength: 1, maxLength: 5 })).toEqual({ limits: 'at least 1 characters, at most 5 characters' })
  expect(saysOf({ type: 'integer', minimum: 0, maximum: 9 })).toEqual({ limits: 'not less than 0, not more than 9' })
  expect(saysOf({ type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 3 })).toEqual({ limits: 'at least 1 items, at most 3 items' })
  expect(saysOf({ type: 'integer', enum: [3, 1] })).toEqual({ values: '1, 3' })
  expect(saysOf({ type: 'boolean', nullable: true, title: 'Paid', description: 'In full' })).toEqual({ empty: 'yes', words: 'Paid. In full' })
  expect(saysOf({ type: 'boolean', description: 'In full' })).toEqual({ words: 'In full' })
})
