/** What a run begins with, out of a message (FLW-2, #2063). */
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import { describe, expect, test } from 'bun:test'
import type { Json } from '../../contracts/json.ts'
import type { FoundEvent } from '../forms.ts'
import { asField, inputOf, type Mapping, placeOfField } from '../input.ts'

const shape = (properties: Record<string, DataSchema>): ObjectData => ({ type: 'object', properties, required: [] }) as unknown as ObjectData
const TEXT = { type: 'string' } as DataSchema
const event = (body: Json, more: Partial<FoundEvent> = {}): FoundEvent => ({ names: ['order.returned'], id: 'evt-1', at: new Date('2027-01-11T09:12:00Z'), body, ...more })
const message = { headerOf: (name: string) => (name === 'x-region' ? 'eu' : null) }
const read = (mapping: Mapping | undefined, body: Json, properties: Record<string, DataSchema> = { order: TEXT, note: TEXT }) => inputOf(mapping, event(body), message, shape(properties))

describe('the input of a run', () => {
  test('without a mapping is the message', () => expect(read(undefined, { a: [1] })).toEqual({ a: [1] }))

  test('has each value from its place: of the message, of a header, of the event, or a fixed one', () => {
    expect(read({ order: { from: 'body.items[1].id' }, note: { from: 'headers.x-region' } }, { items: [{ id: 'a' }, { id: 'b' }] })).toEqual({ order: 'b', note: 'eu' })
    expect(read({ order: { from: 'id' }, note: { from: 'event' } }, {})).toEqual({ order: 'evt-1', note: 'order.returned' })
    expect(read({ order: { from: 'at' }, note: { value: 'web' } }, {})).toEqual({ order: '2027-01-11T09:12:00.000Z', note: 'web' })
  })

  test('has what stands beside the place when nothing is there, and leaves out what has no word for that', () => {
    const mapping: Mapping = { order: { from: 'body.id' }, note: { from: 'body.note', or: '' } }
    for (const body of [{}, { id: null, note: null }, [], 'x', null] as Json[]) expect(read(mapping, body)).toEqual({ note: '' })
    // an empty text or a zero is there
    expect(read({ order: { from: 'body.id' }, note: { from: 'body.note', or: 'x' } }, { id: 0, note: '' })).toEqual({ order: '0', note: '' })
  })

  test('keeps a null only where the workflow names it', () => {
    const maybe = { ...TEXT, nullable: true } as DataSchema
    expect(read({ order: { from: 'body.id' } }, { id: null }, { order: maybe })).toEqual({ order: null })
    expect(read({ order: { from: 'body.id', or: 'none' } }, { id: null }, { order: maybe })).toEqual({ order: 'none' })
  })

  test('takes nothing that every object of a program has', () => {
    for (const from of ['body.constructor', 'body.__proto__', 'body.toString.name']) expect(read({ order: { from } }, {})).toEqual({})
    const input = read({ __proto__: { from: 'body.id' } } as unknown as Mapping, { id: 'x' })
    expect(Object.keys(input as object)).toEqual([])
  })

  test('leaves out a value that a newer release does not have any more', () => expect(read({ gone: { from: 'body.id' }, order: { from: 'body.id' } }, { id: 'a' })).toEqual({ order: 'a' }))

  test('can have the whole message as a text', () => expect(read({ note: { from: 'body' } }, { id: 'a' })).toEqual({ note: expect.stringContaining('"id"') }))
})

describe('a value as the workflow wants it', () => {
  const as = (value: Json, field: object) => asField(value, field as DataSchema)
  test('is turned where only one reading is possible', () => {
    expect([as(88213, { type: 'string' }), as(true, { type: 'string' }), as('12', { type: 'integer' }), as('true', { type: 'boolean' })]).toEqual(['88213', 'true', 12, true])
    expect(as('2026-12-29T23:30:00+02:00', { type: 'string', format: 'date' })).toBe('2026-12-29')
    // seconds and milliseconds
    for (const time of [1_798_000_000, 1_798_000_000_000]) expect(as(time, { type: 'string', format: 'date-time' })).toBe('2026-12-23T04:26:40.000Z')
    expect(as('a', { type: 'array', items: { type: 'string' } })).toEqual(['a'])
    expect(as({ n: '7', more: 'x' }, { type: 'object', properties: { n: { type: 'integer' } } })).toEqual({ n: 7, more: 'x' })
  })
  test('stays where it would be a guess, so that the check says what is wrong', () => {
    expect([as('12,5', { type: 'integer' }), as('1e3', { type: 'integer' }), as('yes', { type: 'boolean' }), as(1, { type: 'boolean' }), as({ a: 1 }, { type: 'string' }), as('x', { type: 'object', properties: {} }), as('soon', { type: 'string', format: 'date' })]).toEqual(['12,5', '1e3', 'yes', 1, { a: 1 }, 'x', 'soon'])
    // more digits than a number has
    expect(as('90071992547409931', { type: 'integer' })).toBe('90071992547409931')
  })
})

test('the place of a value that does not fit', () => {
  const mapping: Mapping = { customer: { from: 'body.customer' }, web: { value: 'x' } }
  expect(placeOfField(mapping, ['customer', 'address', 0, 'first name'])).toBe('body.customer.address[0]["first name"]')
  expect([placeOfField(mapping, ['web']), placeOfField(mapping, ['other']), placeOfField(mapping, [])]).toEqual([null, null, null])
  expect([placeOfField(undefined, []), placeOfField(undefined, ['a', 1])]).toEqual(['body', 'body.a[1]'])
})
