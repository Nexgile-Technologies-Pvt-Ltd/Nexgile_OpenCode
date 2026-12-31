/** Lists inside of documents as tables of their own (KNW-6), and what is noticed in the documents that were looked at. A real server is asked the same in `asked-reads.mongodb`. */
import { describe, expect, test } from 'bun:test'
import { BSON, Decimal128, Double, Int32, Long, type Document } from 'mongodb'
import { AS_KEPT, docFrom } from '../documents/bson.ts'
import { fieldsIn } from '../documents/fields.ts'
import { fieldsOfList, listsOfDocuments, rowsOfList } from '../documents/lists.ts'
import { cellOf } from '../documents/value.ts'

/** As they come over the line. */
const doc = (one: Document) => docFrom(BSON.deserialize(BSON.serialize(one), AS_KEPT))
const docs = (...all: Document[]) => all.map(doc)
const rows = (document: Document, list: string, columns: string[]) => [...rowsOfList(doc(document), list)].map((row) => columns.map((column) => cellOf(row(column)).text))
const seenIn = (values: unknown[]) => fieldsIn(docs(...values.map((v) => (v === undefined ? {} : { v })))).find(({ name }) => name === 'v')!

describe('a list inside of documents', () => {
  const ORDER = { _id: 1, customer: { no: 'C-1' }, lines: [{ sku: 'A', qty: 2, serials: ['x', 'y'] }, null, { sku: 'B', from: { depot: 'W' } }], tags: ['new', 'large'] }

  test('gives a row for each item that holds something, with what stands above it', () => {
    expect(rows(ORDER, 'lines[]', ['_id', 'customer.no', 'lines[].sku', 'lines[].qty', 'lines[].from.depot'])).toEqual([['1', 'C-1', 'A', '2', null], ['1', 'C-1', 'B', null, 'W']])
    expect(rows(ORDER, 'tags[]', ['tags[]', '_id'])).toEqual([['new', '1'], ['large', '1']])
    // a list in a list, an empty one, none, and one value where the others have a list
    expect(rows(ORDER, 'lines[].serials[]', ['lines[].sku', 'lines[].serials[]'])).toEqual([['A', 'x'], ['A', 'y']])
    for (const lines of [[], null, undefined]) expect(rows({ _id: 1, lines }, 'lines[]', ['_id'])).toEqual([])
    expect(rows({ _id: 1, lines: { sku: 'C' } }, 'lines[]', ['lines[].sku'])).toEqual([['C']])
  })

  test('is offered when its items are documents, and also in the items of another one', () => {
    expect(listsOfDocuments(docs(ORDER))).toEqual(['lines[]'])
    expect(listsOfDocuments(docs({ a: { parts: [{ of: [{ x: 1 }] }] } }, { b: [[{ x: 1 }]], c: [], 'd.e': [{ x: 1 }], $f: [{ x: 1 }] }))).toEqual(['a.parts[]', 'a.parts[].of[]'])
    // four in each other are more than anybody asks for
    expect(listsOfDocuments(docs({ a: [{ b: [{ c: [{ d: [{ x: 1 }] }] }] }] }))).toEqual(['a[]', 'a[].b[]', 'a[].b[].c[]'])
  })

  test('has the fields above it and those of its items, and leaves the other lists out', () => {
    const { columns, rows: count } = fieldsOfList(docs(ORDER, { _id: 2, lines: [{ sku: 'A', qty: 1 }] }), 'lines[]', new Map())
    expect([columns.map(({ name, kind }) => [name, kind]), count]).toEqual([[['_id', 'integer'], ['customer.no', 'text'], ['lines[].sku', 'text'], ['lines[].qty', 'integer'], ['lines[].from.depot', 'text']], 3])
    expect(columns.find(({ name }) => name === 'lines[].qty')!.seen).toEqual({ documents: 3, missing: 1, others: [] })
    expect(fieldsOfList(docs(ORDER), 'tags[]', new Map()).columns.map(({ name }) => name)).toEqual(['_id', 'customer.no', 'tags[]'])
  })
})

describe('what is noticed in the documents', () => {
  test('nothing, when each of them has the field with a value of one kind', () => {
    expect(seenIn([1, 2, new Int32(3)]).seen).toBeUndefined()
    // whole or not, 32 bits or 128: a number is a number
    expect(seenIn([new Int32(1), new Double(2.5), Decimal128.fromString('3.10'), Long.fromNumber(4)]).seen).toBeUndefined()
  })

  test('a field that is missing or empty in some, and one with values of another kind', () => {
    expect(seenIn(['a', undefined, null, '', ' ', 'b']).seen).toEqual({ documents: 6, missing: 4, others: [] })
    expect(seenIn([...Array.from({ length: 11 }, () => 12.5), '7.90']).seen).toEqual({ documents: 12, missing: 0, others: [{ kind: 'text', count: 1 }], mostly: 'decimal' })
    expect(seenIn(['a', 'b', 'c', 7]).seen).toEqual({ documents: 4, missing: 0, others: [{ kind: 'decimal', count: 1 }] })
  })

  test('what nearly all values are, or can be read as', () => {
    const many = <T>(value: T, count = 20): T[] => Array.from({ length: count }, () => value)
    expect(seenIn([...many(7), '8']).seen!.mostly).toBe('integer')
    expect(seenIn([...many(7), '8.5']).seen!.mostly).toBe('decimal')
    expect(seenIn([...many(new Date(0)), '2026-01-01', '2026-01-01T10:00:00Z']).seen!.mostly).toBe('moment')
    expect(seenIn(many('2026-01-01')).seen!.mostly).toBe('date')
    expect(seenIn(many('2026-01-01T10:00:00Z')).seen!.mostly).toBe('moment')
    // a postcode, an article: digits alone make no number of a text
    expect(seenIn(many('4711')).seen).toBeUndefined()
    // one odd document among many does not make a document of a text
    expect(seenIn([...many('x'), { a: 1 }])).toMatchObject({ kind: 'json', seen: { mostly: 'text' } })
    // and half and half stays what it is
    expect(seenIn([...many(7, 10), ...many('x', 10)]).seen!.mostly).toBeUndefined()
  })
})
