/** What a person writes into the form of a start, and what the Runtime gets of it. */
import { checkData, type ObjectData } from '@nexgile/agent-spec/schema'
import { describe, expect, test } from 'bun:test'
import { fieldOf, inputOf, listOf, ownOf, placeFor, placesOf, rowsOf, type Draft } from '../input.ts'

const TEXT = { type: 'string' } as const
const CUSTOMER: ObjectData = { type: 'object', title: 'Customer', properties: { id: TEXT, mail: { type: 'string', format: 'email' } }, required: ['id'] }
const form = (properties: ObjectData['properties'], ...required: string[]): ObjectData => ({ type: 'object', properties, required })
const given = (schema: ObjectData, draft?: Draft) => inputOf(schema, draft).input

describe('the input', () => {
  test('has each value as its kind, and leaves out what is empty', () => {
    const all = form({
      order: TEXT, pieces: { type: 'integer' }, amount: { type: 'string', format: 'decimal' }, day: { type: 'string', format: 'date' }, express: { type: 'boolean' },
      size: { type: 'integer', enum: [38, 39] }, reasons: { type: 'array', items: { type: 'string', enum: ['broken', 'late', 'wrong'] } }, note: TEXT,
    }, 'order')
    expect(given(all, { order: ' A-17', pieces: ' 2 ', amount: '12,50', day: '2026-12-25', express: 'no', size: '39', reasons: ['late', 'broken'], note: '  ' })).toEqual({
      order: ' A-17', pieces: 2, amount: '12.50', day: '2026-12-25', express: false, size: 39, reasons: ['broken', 'late'],
    })
    expect(given(all)).toEqual({})
    // what is no number goes as it was written, and the Runtime says so
    expect(given(all, { pieces: 'two' })).toEqual({ pieces: 'two' })
  })

  test('names every place of a number that could be read in two ways', () => {
    const money = { type: 'string', format: 'decimal' } as const
    const schema = form({ amount: money, parts: { type: 'array', items: form({ price: money }) } })
    expect(inputOf(schema, { amount: '1.250', parts: [{ price: '2.50' }, { price: '3,000' }] }).unclear).toEqual(['amount', 'parts.1.price'])
    expect(inputOf(schema, { amount: '1250' }).unclear).toEqual([])
  })

  test('has a group that is needed also when nothing in it is written, and leaves out one that is not', () => {
    const schema = form({ buyer: CUSTOMER, sender: CUSTOMER }, 'buyer')
    expect(given(schema)).toEqual({ buyer: {} })
    // so the Runtime names the field, and not the group
    expect(checkData(schema, given(schema)).map(({ path }) => path.join('.'))).toEqual(['buyer.id'])
    expect(given(schema, { sender: { mail: 'ada@acme.test' } })).toEqual({ buyer: {}, sender: { mail: 'ada@acme.test' } })
    // written, and taken away again
    expect(given(schema, { buyer: { id: 'c-1' }, sender: { id: '' } })).toEqual({ buyer: { id: 'c-1' } })
  })

  test('has the rows of a list in their order, and an empty row keeps its number', () => {
    const schema = form({ letters: { type: 'array', items: form({ text: TEXT }, 'text') }, tags: { type: 'array', items: TEXT } }, 'letters')
    expect(given(schema, { letters: [{ text: 'a' }, undefined, { text: 'c' }], tags: ['x', '', 'z'] })).toEqual({ letters: [{ text: 'a' }, {}, { text: 'c' }], tags: ['x', null, 'z'] })
    expect(checkData(schema, given(schema, { letters: [{ text: 'a' }, undefined] })).map(({ path }) => path.join('.'))).toEqual(['letters.1.text'])
    // nobody has touched them: the needed one shows a row, the other none
    expect(given(schema)).toEqual({ letters: [{}] })
    // every row was taken out
    expect(given(schema, { letters: [], tags: [] })).toEqual({ letters: [] })
  })

  test('says null where a value may be null, has to be there and is empty', () => {
    const schema = form({ note: { ...TEXT, nullable: true }, more: { ...TEXT, nullable: true }, customer: { ...CUSTOMER, nullable: true }, parts: { type: 'array', items: TEXT, nullable: true } }, 'note', 'customer', 'parts')
    expect(given(schema, { parts: [] })).toEqual({ note: null, customer: null, parts: null })
    expect(checkData(schema, given(schema, { parts: [] }))).toEqual([])
    expect([fieldOf('note', schema.properties.note!, true).isRequired, fieldOf('id', TEXT, true).isRequired]).toEqual([false, true])
  })

  test('a list to choose from that has to be there is an empty one when nothing is chosen', () => {
    const schema = form({ reasons: { type: 'array', items: { type: 'string', enum: ['a', 'b'] } } }, 'reasons')
    expect(given(schema)).toEqual({ reasons: [] })
  })

  test('takes names that every object knows only when somebody wrote there', () => {
    const schema = form({ valueOf: TEXT, toString: TEXT }, 'toString')
    expect(given(schema)).toEqual({})
    expect(given(schema, { toString: 'x' })).toEqual({ toString: 'x' })
    expect(ownOf({}, 'constructor')).toBeUndefined()
  })
})

test('a list shows as many empty rows as it needs, one when it has to be there, and never more than ten by itself', () => {
  const rows = (more: object, isRequired: boolean, draft?: Draft) => rowsOf({ type: 'array', items: TEXT, ...more }, isRequired, draft).length
  expect([rows({}, false), rows({}, true), rows({ minItems: 3 }, true), rows({ minItems: 3 }, false), rows({ minItems: 500 }, true), rows({ maxItems: 0 }, true), rows({}, true, ['a', 'b']), rows({ minItems: 0 }, true)]).toEqual([0, 1, 3, 0, 10, 0, 2, 1])
})

test('a list of texts to choose from is one field, and every other list has rows', () => {
  expect(listOf({ type: 'array', items: { type: 'string', enum: ['a'] } })).toBeNull()
  expect(listOf(TEXT)).toBeNull()
  for (const items of [TEXT, { type: 'integer', enum: [1, 2] }, CUSTOMER] as const) expect(listOf({ type: 'array', items: items as ObjectData })).not.toBeNull()
})

test('a file is a text here: the start of a run takes none', () => {
  expect(fieldOf('photo', { type: 'string', format: 'file' }, true)).toMatchObject({ kind: 'text', isRequired: true })
})

describe('a problem', () => {
  const schema = form({ order: TEXT, customer: CUSTOMER, letters: { type: 'array', items: form({ text: TEXT }, 'text') }, reasons: { type: 'array', items: { type: 'string', enum: ['a'] } } }, 'order')
  const places = placesOf(schema, { letters: [{ text: 'a' }, undefined] })

  test('stands at its field, or at the nearest place around it that the page shows', () => {
    expect([...places.keys()]).toEqual(['order', 'customer', 'customer.id', 'customer.mail', 'letters', 'letters.0', 'letters.0.text', 'letters.1', 'letters.1.text', 'reasons'])
    const at = (field: string) => placeFor(places, { field, code: 'wrong_kind' })
    expect(['order', 'customer.id', 'letters.1.text', 'letters', 'reasons.0', 'letters.7.text', 'customer.id.more'].map(at)).toEqual(['order', 'customer.id', 'letters.1.text', 'letters', 'reasons', 'letters', 'customer.id'])
  })

  test('of the whole input, or of a field that this form does not have, stands at none', () => {
    expect(placeFor(places, { field: 'input' })).toBeNull()
    expect(placeFor(places, { field: 'color', code: 'missing' })).toBeNull()
    expect(placeFor(places, { field: 'customer.color', code: 'unknown_field' })).toBeNull()
    expect(placeFor(places, { field: '' })).toBeNull()
  })

  test('has the limits of its field for the sentence', () => {
    const limited = placesOf(form({ parts: { type: 'array', minItems: 2, maxItems: 4, items: { type: 'integer', minimum: 1 } } }), { parts: ['7'] })
    expect([limited.get('parts'), limited.get('parts.0')]).toMatchObject([{ least: '2', most: '4' }, { kind: 'integer', least: '1', most: null }])
  })
})
