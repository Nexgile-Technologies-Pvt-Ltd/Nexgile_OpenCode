/** The values of a step before a run is repeated: what stands in the fields, and what the Runtime gets of what a person wrote. */
import { describe, expect, test } from 'bun:test'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { firstDraft, valuesOf, writable } from '../values.ts'

const FORM = {
  type: 'object',
  properties: {
    invoiceId: { type: 'string' },
    amount: { type: 'string', format: 'decimal', currency: 'EUR' },
    boxes: { type: 'integer' },
    isPaid: { type: 'boolean' },
    at: { type: 'string', format: 'date-time' },
    note: { type: ['string', 'null'] },
    to: { type: 'object', properties: { name: { type: 'string' }, city: { type: 'string' } }, required: ['name'] },
    lines: { type: 'array', maxItems: 5, items: { type: 'object', properties: { item: { type: 'string' }, count: { type: 'integer' } } } },
    tags: { type: 'array', maxItems: 5, items: { type: 'string' } },
    letter: { type: 'string', format: 'file', types: ['application/pdf'], max_bytes: 1000 },
  },
  required: ['invoiceId', 'amount', 'letter'],
} as unknown as ObjectData
const LETTER = { file: 'F-1', name: 'letter.pdf' }
const VALUES = { invoiceId: 'INV-1', amount: '40.00', boxes: 2, isPaid: false, at: '2026-12-24T08:15:27.123Z', note: null, to: { name: 'Ada Example', city: 'Bern' }, lines: [{ item: 'box', count: 1 }, { item: 'lid', count: 3 }], tags: ['late', 'broken'], letter: LETTER, extra: 'stays' }

const form = writable(FORM)
const first = firstDraft(form, VALUES)
const written = (draft: object) => valuesOf(form, VALUES, first, { ...first, ...draft })

test('a file is not written by hand, and nobody is asked for it', () => {
  expect(Object.keys(form.properties)).toEqual(Object.keys(FORM.properties).filter((name) => name !== 'letter'))
  expect(form.required).toEqual(['invoiceId', 'amount'])
  expect(Object.hasOwn(first, 'letter')).toBe(false)
})

test('the fields begin with what the step got', () => {
  expect(first).toMatchObject({ invoiceId: 'INV-1', amount: '40.00', boxes: '2', isPaid: 'no', note: undefined, to: { name: 'Ada Example', city: 'Bern' }, lines: [{ item: 'box', count: '1' }, { item: 'lid', count: '3' }] })
  // in the time of the person, as the field of the browser wants it
  expect(new Date(first.at as string).toISOString()).toBe('2026-12-24T08:15:00.000Z')
})

describe('what the Runtime gets', () => {
  test('nothing when nobody wrote anything, and when somebody wrote the same again', () => {
    expect(written({})).toEqual({ changed: null, unclear: [] })
    expect(written({ amount: '40.00', to: { name: 'Ada Example', city: 'Bern' }, note: '' })).toEqual({ changed: null, unclear: [] })
  })

  test('all values, with the one that was written: a time keeps its seconds, a file stays, and what the form does not know stays too', () => {
    expect(written({ amount: '30.00' })).toEqual({ changed: { ...VALUES, amount: '30.00' }, unclear: [] })
    expect(written({ boxes: '5', isPaid: 'yes' }).changed).toEqual({ ...VALUES, boxes: 5, isPaid: true })
  })

  test('a field inside another one, a line of a list, and a line more', () => {
    expect(written({ to: { name: 'Ada Example', city: 'Basel' } }).changed).toEqual({ ...VALUES, to: { name: 'Ada Example', city: 'Basel' } })
    expect(written({ lines: [{ item: 'box', count: '1' }, { item: 'lid', count: '4' }] }).changed).toMatchObject({ lines: [{ item: 'box', count: 1 }, { item: 'lid', count: 4 }] })
    expect(written({ lines: [{ item: 'box', count: '1' }] }).changed).toMatchObject({ lines: [{ item: 'box', count: 1 }] })
  })

  test('a field that was emptied is not there any more', () => {
    expect(written({ boxes: '' }).changed).not.toHaveProperty('boxes')
  })

  test('an amount that can be read in two ways is told at its field', () => {
    expect(written({ amount: '1.250' }).unclear).toEqual(['amount'])
  })
})
