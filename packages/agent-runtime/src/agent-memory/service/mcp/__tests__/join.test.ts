/** What a tool is given (REM-2): each value as its schema wants it. */
import { describe, expect, test } from 'bun:test'
import type { Json, JsonObject } from '../../../../contracts/index.ts'
import { filled, type JoinValues, mostIn } from '../join.ts'

const field = (schema: Json): JsonObject => ({ type: 'object', properties: { it: schema } })
const given = (value: string, values: JoinValues, schema: Json): unknown => filled({ it: value }, values, field(schema)).it

describe('a value goes into a field as its schema wants it', () => {
  test.each<[string, string, JoinValues, Json, unknown]>([
    ['an id that is a text goes as a number where only that is taken', '{id}', { id: '17' }, { type: 'integer' }, 17],
    ['also where the field may be empty', '{id}', { id: '17' }, { anyOf: [{ type: 'integer' }, { type: 'null' }] }, 17],
    ['it stays a text where a text is taken too', '{id}', { id: '17' }, { type: ['integer', 'string'] }, '17'],
    ['and when it is no number', '{id}', { id: 'mem-17' }, { type: 'integer' }, 'mem-17'],
    ['an empty one does not become 0', '{id}', { id: ' ' }, { type: 'integer' }, ' '],
    ['an id that is a number goes as a text where only that is taken', '{id}', { id: 17 }, { type: 'string' }, '17'],
    ['it stays a number where a number is taken', '{id}', { id: 17 }, { type: 'number' }, 17],
    ['and where the schema says nothing', '{id}', { id: 17 }, {}, 17],
    ['no more than the tool gives', '{most}', { most: 100 }, { type: 'integer', maximum: 50 }, 50],
    ['also where the limit stands in one of several kinds', '{most}', { most: 100 }, { anyOf: [{ type: 'null' }, { type: 'integer', maximum: 25 }] }, 25],
    ['and in "oneOf"', '{most}', { most: 100 }, { oneOf: [{ type: 'integer', maximum: 25 }, { type: 'null' }] }, 25],
    ['no less than it wants', '{page}', { page: 0 }, { type: 'integer', minimum: 1 }, 1],
  ])('%s', (_, value, values, schema, wanted) => expect(given(value, values, schema)).toBe(wanted as never))

  test('a field without a value is left out, and in a longer text nothing stands for it', () => {
    const give = { next: '{next}', tags: ['{owner}', '{memory}'], name: 'of {owner}/{memory}', deep: { page: '{page}', isAll: true } }
    expect(filled(give, { owner: 'o-1' }, {})).toEqual({ tags: ['o-1'], name: 'of o-1/', deep: { isAll: true } })
  })
  test('for how many entries the tool was asked, after its own limit', () => {
    const give = { how: { limit: '{most}' } }
    const input = filled(give, { most: 100 }, { type: 'object', properties: { how: { type: 'object', properties: { limit: { type: 'integer', maximum: 30 } } } } })
    expect([mostIn(give, input), mostIn({ all: true }, { all: true })]).toEqual([30, Infinity])
  })
})
