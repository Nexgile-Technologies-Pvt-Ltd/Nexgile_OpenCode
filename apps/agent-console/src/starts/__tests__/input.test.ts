/** What a person writes into the form of a start, and what the Runtime gets of it. */
import { filesOfReady, READY_IDS } from '@nexgile/agent-spec/app-store'
import { readPackage } from '@nexgile/agent-spec/files'
import { checkData, type DataSchema, type ObjectData } from '@nexgile/agent-spec/schema'
import { groupOf, isValid, randomFrom, valueOf } from '@nexgile/agent-spec/testing'
import { examplesOf } from '@nexgile/agent-spec/trial'
import { describe, expect, test } from 'bun:test'
import { draftOf, exampleOf, fieldOf, filesIn, inputOf, keysBelow, listOf, missingIn, ownOf, placeFor, placesOf, rowsOf, takesFiles, type Draft } from '../input.ts'

const TEXT = { type: 'string' } as const
const CUSTOMER: ObjectData = { type: 'object', title: 'Customer', properties: { id: TEXT, mail: { type: 'string', format: 'email' } }, required: ['id'] }
const form = (properties: ObjectData['properties'], ...required: string[]): ObjectData => ({ type: 'object', properties, required })
const given = (schema: ObjectData, draft?: Draft) => inputOf(schema, draft).input

test('what is missing is found at the places that the Runtime would name', () => {
  const letter = form({ id: TEXT, customer: CUSTOMER, more: { type: 'array', items: TEXT }, note: { type: 'string', nullable: true } }, 'id', 'customer', 'note')
  const schema = form({ day: { type: 'string', format: 'date' }, letters: { type: 'array', items: letter, minItems: 1 } }, 'day', 'letters')
  for (const draft of [undefined, { letters: [{ id: 'l-1' }, {}] }, { day: '2027-03-26', letters: [{ id: 'l-1', customer: { id: 'C-1' }, more: ['one', ''] }] }, { day: '2027-03-26', letters: [{ id: 'l-1', customer: { id: 'C-1' } }] }] as (Draft | undefined)[]) {
    const input = given(schema, draft)
    const missing = Object.entries(schema.properties).flatMap(([name, one]) => missingIn(one, input[name], name))
    expect(missing.toSorted()).toEqual(checkData(schema, input).map(({ path }) => path.join('.')).toSorted())
  }
})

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

  test('has no group that can stay empty and that nobody wrote in, whatever has to be there inside of it', () => {
    const sender: ObjectData = { type: 'object', properties: { id: TEXT, note: { ...TEXT, nullable: true }, letters: { type: 'array', items: TEXT }, reasons: { type: 'array', items: { type: 'string', enum: ['late'] } }, address: CUSTOMER }, required: ['id', 'note', 'letters', 'reasons', 'address'] }
    const schema = form({ order: TEXT, sender }, 'order')
    for (const nothing of [undefined, {}, { id: '', note: ' ', letters: [''], reasons: [], address: { id: '' } }, { letters: [undefined, undefined] }]) expect([nothing, given(schema, { order: 'A-17', sender: nothing })]).toEqual([nothing, { order: 'A-17' }])
    // with one word in it, everything counts that it needs
    expect(given(schema, { order: 'A-17', sender: { address: { mail: 'ada@acme.test' } } })).toEqual({ order: 'A-17', sender: { note: null, letters: [null], reasons: [], address: { mail: 'ada@acme.test' } } })
    // one that has to be there and may be null is null
    expect(given(form({ sender: { ...sender, nullable: true } }, 'sender'))).toEqual({ sender: null })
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

/** What a person writes to say this value. */
function writtenFor(schema: DataSchema, value: unknown): Draft | undefined {
  if (value === null || value === undefined) return undefined
  if (schema.type === 'object') return Object.fromEntries(Object.entries(schema.properties).map(([name, one]) => [name, writtenFor(one, (value as Record<string, unknown>)[name])]))
  if (schema.type === 'array') return (value as unknown[]).map((one) => writtenFor(schema.items, one))
  return typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value)
}
/** Without what a form cannot tell apart: nothing written, null, and a group or a list with nothing written in it. Moments in one way of writing them. */
function said(value: unknown): unknown {
  if (Array.isArray(value)) return value.some((one) => said(one) !== undefined) ? value.map((one) => said(one) ?? null) : undefined
  if (typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value)) return new Date(value).toISOString()
  if (typeof value !== 'object' || value === null) return value ?? undefined
  const fields = Object.entries(value).flatMap(([name, one]) => (said(one) === undefined ? [] : [[name, said(one)] as const]))
  return fields.length === 0 ? undefined : Object.fromEntries(fields)
}
/** A form has no way to say an empty text, and in a list to choose from, each one stands once and is one of them. */
const canBeWritten = (schema: DataSchema, value: unknown): boolean => {
  if (value === null || value === undefined) return true
  if (schema.type === 'object') return Object.entries(value).every(([name, one]) => canBeWritten(schema.properties[name]!, one))
  if (schema.type !== 'array') return value !== ''
  const all = value as unknown[]
  return listOf(schema) ? all.every((one) => canBeWritten(schema.items, one)) : !all.includes(null) && new Set(all).size === all.length
}

test('whatever fits a made-up input can be written into its form, and arrives as it was meant', () => {
  let tried = 0
  for (let seed = 1; seed <= 4_000; seed++) {
    const random = randomFrom(seed)
    const schema = groupOf(random, 3)
    const value = valueOf(schema, random)
    if (!isValid(schema, value) || !canBeWritten(schema, value)) continue
    tried++
    const { input, unclear } = inputOf(schema, writtenFor(schema, value))
    const sorted = (one: unknown) => JSON.stringify(said(one), (_, inner) => (Array.isArray(inner) && inner.every((item) => typeof item === 'string') ? inner.toSorted() : inner))
    expect([seed, unclear, checkData(schema, input as never).map(({ path, message }) => `${path.join('.')}: ${message}`), sorted(input)]).toEqual([seed, [], [], sorted(value)])
  }
  expect(tried).toBeGreaterThan(2_000)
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

describe('files', () => {
  const FILE: ObjectData['properties'][string] = { type: 'string', format: 'file', types: ['application/pdf'], max_bytes: 1000 }
  const schema = form({ invoice: FILE, papers: { type: 'array', maxItems: 3, items: FILE }, sender: form({ letter: FILE, name: TEXT }, 'name'), parts: { type: 'array', items: form({ photo: FILE, name: TEXT }) } }, 'invoice', 'papers')
  const numberOf = (key: string): string | null => (key.startsWith('bad') ? null : `file-${key}`)

  test('a place says how many it takes, and a text is none', () => {
    expect([filesIn(FILE)?.count, filesIn({ type: 'array', items: FILE })?.count, filesIn(schema.properties.papers!)?.count, filesIn(TEXT), filesIn({ type: 'array', items: TEXT }), filesIn(CUSTOMER)]).toEqual([1, Infinity, 3, null, null, null])
    expect(fieldOf('invoice', FILE, true)).toMatchObject({ kind: 'file', types: ['application/pdf'], maxBytes: 1000 })
    expect([takesFiles(schema), takesFiles({ type: 'array', items: form({ one: form({ two: FILE }) }) }), takesFiles(CUSTOMER), takesFiles({ type: 'array', items: TEXT })]).toEqual([true, true, false, false])
  })

  test('go into the input with their numbers, wherever they stand, and each place says which one it was', () => {
    const draft: Draft = { invoice: '1', papers: ['2', 'bad 3', '4'], sender: { letter: '5', name: 'Ada' }, parts: [{ photo: 'bad 6', name: 'lid' }, { photo: '7' }] }
    const { input, files } = inputOf(schema, draft, numberOf)
    expect(input).toEqual({ invoice: 'file-1', papers: ['file-2', 'file-4'], sender: { letter: 'file-5', name: 'Ada' }, parts: [{ name: 'lid' }, { photo: 'file-7' }] })
    expect(Object.fromEntries(files)).toEqual({ invoice: '1', 'papers.0': '2', 'papers.1': '4', 'sender.letter': '5', 'parts.1.photo': '7' })
    expect([...placesOf(schema, draft, true).keys()].filter((place) => place.startsWith('papers'))).toEqual(['papers'])
  })

  test('of a row, a group and everything in them are found, so that they go with it', () => {
    const deep = form({ letter: FILE, parts: { type: 'array', items: form({ photos: { type: 'array', items: FILE }, name: TEXT }) }, name: TEXT })
    expect(keysBelow(deep, { letter: '1', name: 'Ada', parts: [{ photos: ['2', '3'], name: 'lid' }, undefined, { photos: [] }] })).toEqual(['1', '2', '3'])
    expect([keysBelow(deep, undefined), keysBelow(TEXT, 'a'), keysBelow({ type: 'array', items: TEXT }, ['a'])]).toEqual([[], [], []])
  })

  test('that are needed and not there are left out, so that the Runtime says so', () => {
    for (const draft of [undefined, { invoice: '', papers: [] }, { invoice: 'bad', papers: ['bad'] }]) {
      expect(inputOf(schema, draft, numberOf).input).toEqual({})
      expect(checkData(schema, inputOf(schema, draft, numberOf).input).map(({ path }) => path.join('.'))).toEqual(['invoice', 'papers'])
    }
    // one that may be null is null
    expect(inputOf(form({ invoice: { ...FILE, nullable: true } }, 'invoice'), {}, numberOf).input).toEqual({ invoice: null })
  })

  test('are texts in an area that takes none: the number of a file that is there', () => {
    expect(inputOf(schema, { invoice: 'file-9', papers: ['file-1', ''] }).input).toEqual({ invoice: 'file-9', papers: ['file-1', null] })
    expect([...placesOf(schema, { papers: ['a', 'b'] }).keys()].filter((place) => place.startsWith('papers'))).toEqual(['papers', 'papers.0', 'papers.1'])
  })

  test('a program is shown what is needed and every file, with values that fit', () => {
    const all = form({ order: TEXT, note: TEXT, amount: { type: 'string', format: 'decimal' }, day: { type: 'string', format: 'date' }, at: { type: 'string', format: 'date-time' }, mail: { type: 'string', format: 'email' }, pieces: { type: 'integer', minimum: 5 }, isBack: { type: 'boolean' }, size: { type: 'string', enum: ['L', 'XL'] }, tags: { type: 'array', items: TEXT }, buyer: CUSTOMER, paper: FILE, more: { type: 'array', items: FILE } }, 'order', 'amount', 'day', 'at', 'mail', 'pieces', 'isBack', 'size', 'tags', 'buyer')
    const example = exampleOf(all)
    expect(Object.keys(example)).toEqual(['order', 'amount', 'day', 'at', 'mail', 'pieces', 'isBack', 'size', 'tags', 'buyer', 'paper', 'more'])
    expect(checkData(all, example)).toEqual([])
    expect([example.paper, example.more, example.buyer]).toEqual(['file-…', ['file-…'], { id: '…' }])
  })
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

/** The form sends a moment without the zone in which the example names it: 09:00 at +02:00 is 07:00Z. Everything else stays word for word. */
const momentsOf = (schema: ObjectData['properties'][string], value: unknown): unknown => {
  if (schema.type === 'object' && typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, momentsOf(schema.properties[name]!, one)]))
  if (schema.type === 'array' && Array.isArray(value)) return value.map((one) => momentsOf(schema.items, one))
  return schema.type === 'string' && schema.format === 'date-time' && typeof value === 'string' ? new Date(value).toISOString() : value
}

describe('an example that fills the form in', () => {
  test('of every ready project: what goes to the Runtime is the example', async () => {
    let looked = 0
    for (const id of READY_IDS) {
      const opened = readPackage(await filesOfReady(id))
      if (!opened.ok) throw new Error(id)
      const pkg = opened.package.model
      for (const { workflow, input } of examplesOf(pkg).examples) {
        const schema = pkg.workflows[workflow]!.input
        expect({ id, ...inputOf(schema, draftOf(schema, input)) }).toEqual({ id, input: momentsOf(schema, input) as Record<string, unknown>, unclear: [], files: new Map() })
        looked++
      }
    }
    expect(looked).toBeGreaterThan(READY_IDS.length)
  })

  test('each kind of field, and what stands empty stays empty', () => {
    const schema = {
      type: 'object', required: ['on', 'rows', 'none'],
      properties: {
        on: { type: 'boolean' }, off: { type: 'boolean' }, count: { type: 'integer' }, price: { type: 'string', format: 'decimal' }, at: { type: 'string', format: 'date-time' }, day: { type: 'string', format: 'date' },
        none: { type: 'string', nullable: true }, level: { type: 'integer', enum: [1, 2] }, tags: { type: 'array', items: { type: 'string', enum: ['a', 'b', 'c'] } },
        rows: { type: 'array', items: { type: 'object', required: ['sku'], properties: { sku: { type: 'string' }, constructor: { type: 'string' } } } },
      },
    } as unknown as ObjectData
    const input: Record<string, unknown> = { on: true, off: false, count: -3, price: '12.500', at: '2027-01-15T09:30:20.000Z', day: '2027-01-15', none: null, level: 2, tags: ['a', 'c'], rows: [{ sku: 'x' }, { sku: 'y', constructor: 'z' }] }
    const { input: again, unclear } = inputOf(schema, draftOf(schema, input))
    expect(unclear).toEqual([])
    // the same number, written so that nobody takes it for a thousand
    expect(again).toEqual({ ...input, price: '12.5000' })
    expect(inputOf(schema, draftOf(schema, { on: false, rows: [], none: null, more: 'x' })).input).toEqual({ on: false, rows: [], none: null })
    expect(draftOf(schema, null)).toBeUndefined()
  })
})
