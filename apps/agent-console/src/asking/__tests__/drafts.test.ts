/** The words of a table and the repairs of a draft (KNW-6): one card for a collection with its lists, and a file that Studio takes. */
import { describe, expect, test } from 'bun:test'
import { openedAt, questionsPath } from '../address.ts'
import { collectionsOf, fileNameOf, fileOf, keyOf, repaired } from '../drafts.ts'
import { described, isListIn, kindOf, linesOf, together } from '../fields.ts'
import { CUSTOMER, DRAFTED, ORDER, ORDER_LINE } from './made-up.ts'

const place = (...places: string[]) => together(places.map((one) => ({ place: one }))).map((group) => group.map((one) => one.place))

describe('a collection and its lists', () => {
  test('stand together, also a list in a list, and one whose collection nobody has described stands alone', () => {
    expect(place('shop.returns.lines[].parts[]', 'shop.orders', 'shop.returns', 'shop.returns.lines[]', 'shop.bills.years[]')).toEqual([['shop.bills.years[]'], ['shop.orders'], ['shop.returns', 'shop.returns.lines[]', 'shop.returns.lines[].parts[]']])
    expect(place()).toEqual([])
  })
  test('a collection with a point in its name keeps its own lists, and names that only begin alike are no lists', () => {
    expect(place('shop.orders', 'shop.orders.old', 'shop.orders.old.lines[]', 'shop.orders.lines[]')).toEqual([['shop.orders', 'shop.orders.lines[]'], ['shop.orders.old', 'shop.orders.old.lines[]']])
    expect(place('shop.orders', 'shop.orders2.lines[]')).toEqual([['shop.orders'], ['shop.orders2.lines[]']])
    expect([isListIn('shop.orders', 'shop.orders.lines[]'), isListIn('shop.orders', 'shop.orders.old'), isListIn('shop.orders', 'shop.orders')]).toEqual([true, false, false])
  })

  test('each field stands on the card once: those of the documents first, then each list with what is in it', () => {
    const lines = linesOf([ORDER, ORDER_LINE].map(described))
    expect(lines.map(({ column, kind, isList, table }) => [column, kind, isList, table])).toEqual([
      ['no', 'text', false, 'order'], ['customer.name', 'text', false, 'order'], ['shippedAt', 'moment', false, 'order'], ['total', 'amount', false, 'order'],
      ['lines[]', 'list', true, 'order_line'], ['lines[].sku', 'text', false, 'order_line'], ['lines[].qty', 'whole', false, 'order_line'],
    ])
    expect(lines[1]!.notes).toEqual([{ is: 'personal' }, { is: 'never' }])
    expect(lines[3]).toMatchObject({ title: 'Net amount', currency: 'EUR', notes: [] })
    expect(lines[4]).toMatchObject({ title: 'Order lines', description: 'The products of an order, one row for each of them.' })
  })
  test('a field that only the list has around it stands before the list, and a list of plain values has one line of its own', () => {
    const tags = { id: 'tag', place: 'shop.orders.tags[]', title: 'Tags', description: null, fields: [{ column: 'no', title: null, description: null, currency: null, kind: 'text', notes: [] }, { column: 'tags[]', title: 'Tag', description: null, currency: null, kind: 'text', notes: [] }] }
    const order = { ...tags, id: 'order', place: 'shop.orders', fields: [] }
    expect(linesOf([order, tags]).map(({ column, isList }) => [column, isList])).toEqual([['no', false], ['tags[]', true], ['tags[]', false]])
    expect(linesOf([tags]).map(({ column, isList }) => [column, isList])).toEqual([['no', false], ['tags[]', false]])
    expect(linesOf([described(CUSTOMER)])).toHaveLength(1)
    expect(linesOf([])).toEqual([])
  })

  test('a kind is called as people call it', () => {
    const kinds = [{ type: 'string' }, { type: 'string', format: 'decimal' }, { type: 'string', format: 'date' }, { type: 'string', format: 'date-time' }, { type: 'integer' }, { type: 'number' }, { type: 'boolean' }, { type: 'array' }, { type: 'object' }, {}]
    expect(kinds.map(kindOf)).toEqual(['text', 'amount', 'day', 'moment', 'whole', 'number', 'yesNo', 'list', 'other', 'other'])
  })
})

describe('a draft', () => {
  test('is one card for the collection, with what was noticed at each field and what is open, each only once', () => {
    const [returns, ...others] = collectionsOf(DRAFTED)
    expect(others).toEqual([])
    expect(returns).toMatchObject({ place: 'shop.returns', documents: 1_000, open: ['By which clock does a day begin, for "arrived"?', '"shop.returns.lines[]" declares no key. Is it "_id" and "sku"?'] })
    expect(linesOf(returns!.tables).map(({ column, notes }) => [column, notes])).toEqual([
      ['_id', []], ['no', []], ['customer.mail', [{ is: 'personal' }, { is: 'never' }]], ['total', [{ is: 'other', kind: 'text', count: 12 }]], ['arrived', [{ is: 'missing', count: 204 }]],
      ['lines[]', []], ['lines[].sku', []], ['lines[].count', []],
    ])
  })
  test('of a database with rows has no number of documents', () => {
    expect(collectionsOf({ ...DRAFTED, seen: [] }).map(({ documents }) => documents)).toEqual([null])
  })
  test('with content that is not as expected leaves out what nobody can read, and does not break', () => {
    const entries = [{ kind: 'object', content: { id: 'x', table: 7 } }, { kind: 'object', content: { id: 'y', table: 'shop.y', fields: ['a'] } }, { kind: 'object', content: { id: 'z', table: 'shop.z', fields: { a: null, b: { type: 'string', title: 3 } } } }]
    expect(collectionsOf({ ...DRAFTED, entries, seen: [] }).map(({ place: own, tables: [table] }) => [own, table!.title, table!.fields.map(({ column, title }) => [column, title])])).toEqual([['shop.y', 'y', []], ['shop.z', 'z', [['b', null]]]])
  })

  const [collection, field, list] = [keyOf('shop.returns', null), keyOf('shop.returns', 'total'), keyOf('shop.returns', 'lines[]')]
  const contentOf = (entries: ReturnType<typeof repaired>, at: number) => entries[at]!.content as { title: string; description?: string; fields: Record<string, { title?: string; description?: string }> }

  test('takes the words of a person: a field has them in the collection and in each of its lists, and nothing else changes', () => {
    const entries = repaired(DRAFTED, { [field]: { title: '  Net amount ', description: 'Without tax.' }, [collection]: { title: 'Returns', description: 'What came back.' }, [list]: { title: 'Returned articles' } })
    expect([contentOf(entries, 0).title, contentOf(entries, 0).description]).toEqual(['Returns', 'What came back.'])
    for (const at of [0, 1]) expect(contentOf(entries, at).fields.total).toEqual({ type: 'string', format: 'decimal', nullable: true, agents_may: ['show', 'add_up'], title: 'Net amount', description: 'Without tax.' } as never)
    expect(contentOf(entries, 1)).toMatchObject({ title: 'Returned articles', description: 'One row for each item of "lines" in the documents of "returns".' })
    expect(entries[2]).toEqual(DRAFTED.entries[2]!)
    // what the program gave stays as it was, for somebody who goes back
    expect(contentOf(DRAFTED.entries, 0).title).toBe('Return')
    expect(repaired(DRAFTED, {})).toEqual(DRAFTED.entries)
  })
  test('a table always has a title, and words that somebody has emptied are gone', () => {
    const entries = repaired(repairedAs({ [list]: { title: ' ', description: '' } }), { [field]: { title: '' } })
    expect(contentOf(entries, 1).title).toBe('Return line')
    expect(contentOf(entries, 1)).not.toHaveProperty('description')
    expect(contentOf(entries, 1).fields.total).not.toHaveProperty('title')
  })
  const repairedAs = (repairs: Parameters<typeof repaired>[1]) => ({ ...DRAFTED, entries: repaired(DRAFTED, repairs) })

  test('is saved as a file under the name of its connection, which names the program that found the entries', () => {
    const file = JSON.parse(fileOf(DRAFTED.entries)) as { entries: Array<{ writtenBy: unknown }> }
    expect(file.entries.map(({ writtenBy, ...entry }) => entry)).toEqual(DRAFTED.entries as never)
    expect(file.entries.map(({ writtenBy }) => writtenBy)).toEqual(Array.from({ length: 3 }, () => ({ kind: 'program', name: 'from-sql' })))
    expect(fileNameOf('orders-db')).toBe('map-orders-db.json')
  })
})

test('the address keeps what is open, and takes away what somebody closes', () => {
  const path = questionsPath('finance', 'orders db')
  expect(path).toEndWith('areas/finance/connections/all/orders%20db/questions')
  const now = new URLSearchParams('table=orders.lines%5B%5D&talk=t-1')
  expect(openedAt(path, now, { talk: 't-2' })).toBe(`${path}?table=orders.lines%5B%5D&talk=t-2`)
  expect(openedAt(path, now, { table: null, talk: null })).toBe(path)
  expect(now.get('talk')).toBe('t-1')
})
