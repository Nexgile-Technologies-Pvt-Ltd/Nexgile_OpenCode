/** A draft out of documents (KNW-6): lists as objects of their own, and what a person should know about fields that some documents do not have. */
import { expect, test } from 'bun:test'
import { tablesOf } from '../../checks/places.ts'
import type { SqlConnection } from '../connection.ts'
import { documentsReader, type DocumentService } from '../documents.ts'
import { draftFromDatabase, placeDrafts, type ColumnDescription, type TableDescription } from '../index.ts'

const column = (name: string, kind: ColumnDescription['kind'], more: Partial<ColumnDescription> = {}): ColumnDescription => ({ name, kind, type: kind, nullable: true, ...more })
const table = (name: string, columns: ColumnDescription[], more: Partial<TableDescription> = {}): TableDescription =>
  ({ schema: 'shop', name, kind: 'table', columns, primaryKey: ['_id'], uniqueKeys: [], foreignKeys: [], rows: { count: 1_204, how: 'statistics' }, readable: true, indexes: [['_id']], ...more })

const ORDERS = table('orders', [
  column('_id', 'uuid'), column('customer.no', 'text'), column('shippedAt', 'moment', { seen: { documents: 1_000, missing: 204, others: [] } }),
  column('total', 'text', { seen: { documents: 1_000, missing: 0, others: [{ kind: 'text', count: 12 }], mostly: 'decimal' } }), column('lines', 'json'),
], { lists: ['lines[]'], unnamed: ['customer.v1.2', '$set'] })
const LINES = table('orders.lines[]', [
  column('_id', 'uuid'), column('customer.no', 'text'), column('no', 'text'), column('lines[].sku', 'text'), column('lines[].no', 'integer'), column('lines[].quantity', 'integer', { seen: { documents: 2_500, missing: 3, others: [] } }),
], { primaryKey: null, foreignKeys: [{ name: 'document', columns: ['_id'], to: { schema: 'shop', name: 'orders' }, toColumns: ['_id'] }], list: { of: 'orders', path: 'lines[]', keys: [['_id']], documents: 1_204 } })
const CUSTOMERS = table('customers', [column('_id', 'text'), column('name', 'text')])

function shop() {
  const asked: Array<[path: string, body: Record<string, unknown>]> = []
  const all = [ORDERS, LINES, CUSTOMERS]
  const answers: { [path: string]: (body: never) => unknown } = {
    '/tables': () => ({ tables: [ORDERS, CUSTOMERS].map(({ schema, name, kind }) => ({ schema, name, kind })) }),
    '/table': ({ table: wanted }: DocumentService['/table']['sent']) => all.find(({ name }) => name === wanted.name) ?? null,
    '/find': ({ names }: DocumentService['/find']['sent']) => ({ found: names.map((parts) => all.find(({ name }) => name === parts.slice(parts[0] === 'shop' ? 1 : 0).join('.')) ?? null) }),
    // two lines of each order, and a number of the line that begins again in each of them
    '/rows': ({ columns }: DocumentService['/rows']['sent']) => ({ rows: Array.from({ length: 20 }, (_, at) => columns.map((name) => (name === '_id' ? `o-${Math.floor(at / 2)}` : name === 'customer.no' ? `C-${at % 4}` : name === 'lines[].no' ? String((at % 2) + 1) : 'x'))), all: true }),
    '/found': ({ keys }: DocumentService['/found']['sent']) => ({ counts: keys.map(() => 1) }),
  }
  const service = { place: () => ({ database: 'shop', schema: 'shop' }), ask: ({ path, body }: { path: string; body: never }) => { asked.push([path, body]); return Promise.resolve(answers[path]!(body)) } }
  return { asked, reader: documentsReader({ service } as unknown as SqlConnection, 'orders-db', 'mongodb') }
}

test('a list inside of documents is offered as a table of its own, and a draft looks at 1,000 documents', async () => {
  const { asked, reader } = shop()
  expect((await reader.list()).map(({ name, rows }) => [name, rows.count])).toEqual([['customers', 1_204], ['orders', 1_204], ['orders.lines[]', 1_204]])
  asked.length = 0
  await reader.describe([{ schema: 'shop', name: 'orders' }])
  expect(asked).toEqual([['/table', { table: { schema: 'shop', name: 'orders' }, documents: 1_000 }]])
})

test('the draft names the fields of a list as they are there, finds its key and its document, and tells what is missing and of two kinds', async () => {
  const { reader } = shop()
  const drafts = await draftFromDatabase({ reader, tables: await reader.list(), questions: true })
  const { map } = await placeDrafts({ entries: [], removed: [] } as never, reader, drafts, { kind: 'program', name: 'draft-map' }, '2026-12-31T00:00:00Z', { ask: 'orders-db' })
  const entry = (id: string) => map.entries.find(({ content }) => content.id === id)!
  const fields = (id: string) => entry(id).content.fields as Record<string, { type: string; format?: string; column?: string; agents_may?: unknown }>
  const open = (id: string, code: string) => entry(id).open?.find((one) => one.code === code)?.text

  expect(entry('order-line').content).toMatchObject({ title: 'Order line', table: 'shop.orders.lines[]', key: ['_id', 'lines_no'], description: 'One row for each item of "lines" in the documents of "orders".', questions: { connection: 'orders-db' } })
  // the document has a "no" too, so that of the line is called in full
  expect(Object.entries(fields('order-line')).map(([name, { column: own }]) => [name, own ?? name])).toEqual([['_id', '_id'], ['customer_no', 'customer.no'], ['no', 'no'], ['sku', 'lines[].sku'], ['lines_no', 'lines[].no'], ['quantity', 'lines[].quantity']])
  expect(entry('order-line-order').content).toMatchObject({ from: { object: 'order-line', fields: ['_id'] }, to: { object: 'order', fields: ['_id'] }, many: 'from' })
  // as nearly all of them have it, and a question reads the others so too
  expect(fields('order').total).toMatchObject({ type: 'string', format: 'decimal', agents_may: ['show', 'add_up'] })
  expect(open('order', 'seen_in_documents')).toBe('1,000 documents were looked at: "total" is a text in 12, "shippedAt" is missing in 204. A value that cannot be read as the others counts as nothing.')
  expect(open('order-line', 'seen_in_documents')).toBe('2,500 items were looked at: "lines[].quantity" is missing in 3. A value that cannot be read as the others counts as nothing.')
  expect(open('customer', 'seen_in_documents')).toBeUndefined()
  // nobody has to look at the field "lines": what is in it stands in the table of the list
  expect(open('order', 'no_shape')).toBeUndefined()
  // what no question can name is said, and not left out in silence
  expect(open('order', 'no_name')).toBe('Nobody can ask for "customer.v1.2", "$set": a name with a point in it, or with a dollar sign at its beginning, means something else in a query.')
  expect(open('customer', 'no_name')).toBeUndefined()
})

test('an object leads to a list by its name, with the database before it or without, and a field that no document had does not stop a question', async () => {
  const object = (own: string, columns: Record<string, string>) => ({ id: 'x', title: 'X', table: own, key: ['a'], fields: Object.fromEntries(Object.entries(columns).map(([name, at]) => [name, { type: 'string', column: at }])) }) as never
  for (const name of ['orders.lines[]', 'shop.orders.lines[]']) expect((await tablesOf(shop().reader, [object(name, { a: '_id', b: 'lines[].sku' })])).get('x')).toMatchObject({ result: { outcome: 'passed' }, table: { name: 'orders.lines[]' } })
  const rare = (await tablesOf(shop().reader, [object('orders', { a: '_id', b: 'gift' })])).get('x')!
  expect(rare).toMatchObject({ table: null, unseen: { table: { name: 'orders' }, columns: ['gift'] } })
  // a check of the map still says it, and a collection that is gone is never only rare
  expect(rare.result.outcome).toBe('failed')
  expect((await tablesOf(shop().reader, [object('orders.items[]', { a: '_id' })])).get('x')).toMatchObject({ table: null })
  expect((await tablesOf(shop().reader, [object('orders.items[]', { a: '_id' })])).get('x')!.unseen).toBeUndefined()
})
