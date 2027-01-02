/** What the business map gets from a real MongoDB: the reader and the drafts, the checks and the watch. No collection lists its fields there, so everything rests on the documents that were looked at. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { checkMap } from '@nexgile/agent-ontology/checks'
import { EMPTY_MAP } from '@nexgile/agent-ontology/entry'
import { changesFor, databaseEvidence, type DatabaseNeed } from '@nexgile/agent-ontology/evidence'
import { draftFromDatabase, placeDrafts, shapeOf, type TableDescription } from '@nexgile/agent-ontology/from-sql'
import { Binary, ObjectId, type Document } from 'mongodb'
import { openMongoShop, exact, type MongoShop } from '../../connectors/sql/__tests__/mongo-world.ts'
import { callOf, rows as rowsOf } from '../../connectors/sql/__tests__/world.ts'
import { openDatabase } from '../../connectors/sql/index.ts'
import type { JsonObject } from '../../contracts/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'
import { startMongo, type TestMongo } from '../../testing/mongo.ts'
import { askedDocumentsTests } from './asked-documents.ts'
import { farDaysOfDocumentsTests } from './far-days-documents.ts'
import { meaningsOfDocuments } from './meanings-documents.ts'
import { noNumbersOfDocumentsTests } from './no-number-documents.ts'
import { keptInDocuments } from './kept-in-documents.ts'
import { inTheMiddleDocuments } from './in-the-middle-documents.ts'
import { insideDocuments } from './inside-documents.ts'
import { workingDaysDocuments } from './working-days-documents.ts'
import { rateDocuments } from './rate-documents.ts'
import { writtenDaysOfDocuments } from './written-days-documents.ts'

const TODAY = '2027-03-31'
let server: TestMongo
let shop: MongoShop
let opened: OpenedDatabase
let schema: string
const names = ['customers', 'orders', 'tickets', 'visits']
const at = (name: string) => ({ schema, name })
const all = (name: string, ...columns: string[]) => ({ ...at(name), columns })

beforeAll(async () => {
  server = await startMongo()
  shop = await openMongoShop(server)
  const { db } = shop
  await db.dropDatabase()
  schema = db.databaseName
  const ids = Array.from({ length: 120 }, () => new ObjectId())
  await db.collection<Document>('customers').insertMany(ids.map((_id, n) => ({
    _id, customer_no: `C-${1001 + n}`, name: `Customer ${n}`, since: new Date(Date.UTC(2026, n % 12, 1 + (n % 28))), credit_limit: exact(`${n}.50`),
    ...(n % 3 > 0 && { address: { city: n % 2 ? 'Köln' : 'Wien', zip: String(10_000 + n) } }), ...(n === 119 && { note: 'the only one' }),
  })))
  await db.collection('customers').createIndex({ customer_no: 1 }, { unique: true })
  await db.createCollection('orders', {
    validator: { $jsonSchema: {
      bsonType: 'object', required: ['customer_no', 'state', 'total'], description: 'Orders of the web shop.',
      properties: { customer_no: { bsonType: 'string', description: 'Who has ordered.' }, state: { enum: ['open', 'shipped', 'closed'] }, total: { bsonType: 'decimal' }, remark: { bsonType: 'string', maxLength: 40 }, ship_to: { bsonType: 'object', properties: { city: { bsonType: 'string' } } } },
    } },
  })
  await db.collection<Document>('orders').insertMany(Array.from({ length: 300 }, (_, n) => ({
    _id: `O-${5001 + n}`, customer_no: `C-${1001 + (n % 110)}`, state: ['open', 'shipped', 'closed'][n % 3], total: exact(`${n}.10`), placed_at: new Date(Date.UTC(2027, 2, 1 + (n % 28), 10)), lines: [{ sku: `P-${n % 7}`, count: 1 + (n % 3) }],
    ...(n > 250 && { parent_order_no: `O-${5001 + n - 200}` }),
  })) as Document[])
  await db.collection('tickets').insertMany(Array.from({ length: 60 }, (_, n) => ({ customer_id: ids[n * 2], title: `Ticket ${n}`, open: n % 2 === 0, minutes: n })))
  // written before the rule, so it breaks it
  await db.collection<Document>('visits').insertMany([{ _id: 1, place: 'elsewhere' }, { _id: 2, place: 'shop', with: 'Mia' }] as Document[])
  await db.command({ collMod: 'visits', validator: { $jsonSchema: { required: ['place', 'with'], properties: { place: { enum: ['shop', 'phone'], description: 'Where it was.' }, with: { bsonType: 'string' } } } } })
  await db.collection('secrets').insertOne({ x: 1 })
  opened = openDatabase({ url: addressOf(shop.reader, shop.secret), name: 'shop' })!
}, 200_000)
afterAll(async () => {
  await opened?.close()
  await shop?.close()
  await server?.stop()
}, 60_000)

const addressOf = (user: string, secret: string, more = '?encrypt=false') => `mongodb://${encodeURIComponent(user)}:${encodeURIComponent(secret)}@${server.host}:${server.port}/${schema}${more}`
const described = async (...some: string[]): Promise<TableDescription[]> => (await opened.reader.describe(some.map(at))).tables

describe('the reader', () => {
  test('is opened by an address, and says who it is', async () => {
    expect(await opened.reader.account()).toEqual({ name: shop.reader, tooMuch: [] })
    const writes = await shop.login('writes', [{ role: 'readWrite', db: schema }])
    const more = openDatabase({ url: addressOf(writes.user, writes.password, '?authSource=admin&encrypt=false'), name: 'shop' })!
    expect((await more.reader.account()).tooMuch).toEqual([expect.stringContaining(`insert on ${schema}.*`)])
    await more.close()
    const wrong = openDatabase({ url: addressOf(shop.reader, shop.secret, '?authSource=nothing&encrypt=false'), name: 'shop' })!
    const failure = await wrong.reader.list().then(() => null, (error: unknown) => error as Error & { code?: string })
    expect(failure).toMatchObject({ code: 'no_login' })
    expect(failure!.message).not.toContain(shop.secret)
    await wrong.close()
    expect(() => openDatabase({ url: `mongodb://a:b@one,two/${schema}`, name: 'shop' })).toThrow()
    expect(() => openDatabase({ url: 'mongodb://a:b@one', name: 'shop' })).toThrow('ends with the name of the database')
    await expect((async () => openDatabase({ url: addressOf(shop.reader, shop.secret, '?tls=false'), name: 'shop' }))()).rejects.toThrow('Nobody knows "tls"')
  })

  test('lists the collections with their documents and the lists inside of them, and to an account for one of them only this one', async () => {
    expect(await opened.reader.list()).toMatchObject([
      { ...at('customers'), kind: 'table', readable: true, rows: { count: 120, how: 'statistics' } }, { ...at('orders'), rows: { count: 300 } }, { ...at('orders.lines[]'), kind: 'table', readable: true, rows: { count: 300, how: 'statistics' } }, { ...at('secrets') }, { ...at('tickets'), rows: { count: 60 } }, { ...at('visits'), rows: { count: 2 } },
    ])
    const one = await shop.login('one', [await shop.role('sees', [{ resource: { db: schema, collection: 'tickets' }, actions: ['find'] }])])
    const its = openDatabase({ url: addressOf(one.user, one.password), name: 'shop' })!
    expect((await its.reader.list()).filter(({ readable }) => readable).map(({ name }) => name)).toEqual(['tickets'])
    expect(await its.reader.find([['tickets'], ['customers'], [schema, 'tickets']])).toEqual([{ ...at('tickets'), readable: true }, null, { ...at('tickets'), readable: true }])
    await its.close()
  })

  test('describes the fields of a collection, those inside of others, its keys and its rule', async () => {
    const [customers, orders] = await described('customers', 'orders')
    const kinds = (table: TableDescription) => Object.fromEntries(table.columns.map(({ name, kind }) => [name, kind]))
    expect(kinds(customers!)).toEqual({ _id: 'uuid', customer_no: 'text', name: 'text', since: 'moment', credit_limit: 'decimal', 'address.city': 'text', 'address.zip': 'text', note: 'text' })
    expect(customers).toMatchObject({ primaryKey: ['_id'], uniqueKeys: [['customer_no']], foreignKeys: [], kind: 'table' })
    expect(orders!.comment).toBe('Orders of the web shop.')
    const column = (name: string) => orders!.columns.find((one) => one.name === name)
    expect(column('state')).toMatchObject({ kind: 'text', choices: ['open', 'shipped', 'closed'], nullable: false })
    expect(column('customer_no')).toMatchObject({ nullable: false, comment: 'Who has ordered.' })
    expect(column('placed_at')).toMatchObject({ kind: 'moment', nullable: true })
    // in no document yet, and the rule knows it
    expect(column('remark')).toMatchObject({ kind: 'text', maxLength: 40, nullable: true })
    expect(column('ship_to.city')).toMatchObject({ kind: 'text' })
    const [lines] = await described('orders.lines[]')
    expect(lines).toMatchObject({ list: { of: 'orders', path: 'lines[]', keys: [['_id']] }, primaryKey: null })
    expect(kinds(lines!)).toMatchObject({ _id: 'text', customer_no: 'text', 'lines[].sku': 'text', 'lines[].count': 'integer' })
    expect(await opened.reader.describe([at('never')])).toEqual({ tables: [], notRead: [{ table: at('never'), why: 'gone', message: expect.stringContaining('never') }] })
  })

  test('a rule that came later than a document promises nothing: its words stay, and neither the choices nor "always filled" do', async () => {
    const [visits] = await described('visits')
    const place = visits!.columns.find(({ name }) => name === 'place')!
    expect(place).toEqual({ name: 'place', kind: 'text', type: 'string', nullable: true, comment: 'Where it was.' })
    // so a read with the shape of the draft gives the old document too
    const outcome = await shop.connector.read(callOf({ table: 'visits', columns: { place: 'place' }, order: [{ column: '_id', direction: 'up' }], limit: 5 }, {}, { outputSchema: rowsOf({ place: shapeOf(place) as unknown as JsonObject }) }))
    expect(outcome).toMatchObject({ kind: 'done', output: [{ place: 'elsewhere' }, { place: 'shop' }] })
  })

  test('compares values, also of ids, and finds keys and examples', async () => {
    const { reader } = opened
    expect(await reader.matches({ from: all('orders', 'customer_no'), to: all('customers', 'customer_no') })).toEqual({ values: 110, found: 110, all: true, telling: 110 })
    expect(await reader.matches({ from: all('tickets', 'customer_id'), to: all('customers', '_id') })).toMatchObject({ values: 60, found: 60 })
    expect(await reader.matches({ from: all('tickets', 'title'), to: all('customers', 'name') })).toMatchObject({ values: 60, found: 0 })
    expect(await reader.matches({ from: all('orders', 'customer_no'), to: all('customers', 'customer_no'), when: { column: 'state', equals: 'open' } })).toMatchObject({ found: expect.any(Number), values: expect.any(Number) })
    expect(await reader.isKey(all('customers', 'customer_no'))).toEqual({ rows: 120, different: 120, empty: 0, all: true })
    expect(await reader.isKey(all('orders', 'parent_order_no'))).toMatchObject({ rows: 300, empty: 251 })
    expect(await reader.examples(at('orders'), 'state', 5)).toEqual(['closed', 'open', 'shipped'])
    expect(await reader.examples(at('orders'), '_id', 5)).toBeNull()
    expect(await reader.search({ from: { ...at('orders'), column: 'customer_no' }, to: [{ ...at('customers'), column: 'customer_no' }, { ...at('customers'), column: 'name' }] })).toMatchObject({ values: 20, found: [20, 0] })
    // no question can be written there
    expect(await reader.matches({ from: all('orders', '$where'), to: all('customers', 'customer_no') })).toBeNull()
  })

  test('of a large collection it looks at the oldest and at the newest documents, and says that it was not all', async () => {
    await shop.db.collection<Document>('large').insertMany(Array.from({ length: 6_000 }, (_, n) => ({ _id: n, ...(n < 3_000 ? { old: 'x' } : { fresh: `N-${n}` }) })) as Document[])
    const [large] = await described('large')
    expect(large!.columns.map(({ name }) => name).toSorted()).toEqual(['_id', 'fresh', 'old'])
    expect(await opened.reader.isKey(all('large', '_id'))).toEqual({ rows: 2_000, different: 2_000, empty: 0, all: false })
    // documents of 4 MB each: a few of them are enough
    await shop.db.collection<Document>('heavy').insertMany(Array.from({ length: 12 }, (_, n) => ({ _id: n, blob: 'x'.repeat(4_000_000), n })) as Document[])
    const begin = Date.now()
    const [heavy] = await described('heavy')
    expect(heavy!.columns.map(({ name }) => name)).toEqual(['_id', 'blob', 'n'])
    expect(Date.now() - begin).toBeLessThan(4_000)
    await shop.db.collection('large').drop()
    await shop.db.collection('heavy').drop()
  }, 30_000)

  test('counts each document once, whether the newest ones are among the first ones or not, and also those whose id is a file', async () => {
    const mixed = (n: number) => ({ total: n % 50 === 3 ? '3.50' : exact('3.50'), ...(n % 7 > 0 && { rare: 1 }), lines: [{ sku: 'a' }] })
    const put = (name: string, many: number, idOf: (n: number) => unknown) => shop.db.collection<Document>(name).insertMany(Array.from({ length: many }, (_, n) => ({ _id: idOf(n), ...mixed(n) })) as Document[])
    await put('few', 700, (n) => n)
    await put('files', 700, (n) => new Binary(new Uint8Array([n & 255, n >> 8, 1])))
    // the order in which they came says nothing about the order of these ids
    await put('shuffled', 1_100, (n) => (n * 7_919) % 1_100)
    const { tables: [few, files, list, shuffled] } = await opened.reader.describe([at('few'), at('files'), at('few.lines[]'), at('shuffled')])
    const seen = (table: TableDescription | undefined, name: string) => table!.columns.find((column) => column.name === name)!.seen
    for (const table of [few, files]) expect([table!.looked, seen(table, 'total'), seen(table, 'rare')]).toEqual([700, { documents: 700, missing: 0, others: [{ kind: 'text', count: 14 }], mostly: 'decimal' }, { documents: 700, missing: 100, others: [] }])
    expect([list!.looked, list!.rows.count]).toEqual([700, 700])
    expect(shuffled!.looked).toBeGreaterThan(600)
    expect(shuffled!.looked).toBeLessThan(1_000)
    for (const name of ['few', 'files', 'shuffled']) await shop.db.collection(name).drop()
  })
})

describe('drafts, checks and the watch', () => {
  test('a draft has the objects and the links, an agent reads each object with its shape, and the checks say how the links hold', async () => {
    const listed = (await opened.reader.list()).filter(({ name }) => names.includes(name))
    const drafts = await draftFromDatabase({ reader: opened.reader, tables: listed })
    expect(drafts.leftOut).toEqual([])
    expect(drafts.links.map(({ from, to }) => `${from.name}.${from.columns.join()} = ${to.name}.${to.columns.join()}`).toSorted()).toEqual(['orders.customer_no = customers.customer_no', 'orders.parent_order_no = orders._id', 'tickets.customer_id = customers._id'])
    const { map } = await placeDrafts(EMPTY_MAP, opened.reader, drafts, { kind: 'program', name: 'from-sql' }, `${TODAY}T00:00:00Z`)
    expect(map.entries.filter(({ kind }) => kind === 'object')).toHaveLength(names.length)
    for (const table of await described(...names)) {
      const shapes = table.columns.flatMap((column, n) => { const shape = shapeOf(column); return shape === null ? [] : [[`f${n}`, column.name, shape as unknown as JsonObject] as const] })
      const operation = { table: `${schema}.${table.name}`, columns: Object.fromEntries(shapes.map(([field, name]) => [field, name])), order: [{ column: '_id', direction: 'up' }], limit: 500 } as JsonObject
      const outcome = await shop.connector.read(callOf(operation, {}, { outputSchema: rowsOf(Object.fromEntries(shapes.map(([field, , shape]) => [field, shape]))) }))
      expect({ table: table.name, kind: outcome.kind, rows: outcome.kind === 'done' ? (outcome.output as unknown[]).length : outcome.message }).toEqual({ table: table.name, kind: 'done', rows: { customers: 120, orders: 300, tickets: 60, visits: 2 }[table.name]! })
    }
    const looks = await checkMap({ map, databases: new Map([['shop', opened]]), today: TODAY })
    expect(looks.size).toBeGreaterThan(names.length)
    expect([...looks].flatMap(([entry, { results }]) => results.filter(({ outcome }) => outcome !== 'passed').map(({ name, outcome, note }) => [entry, name, outcome, note]))).toEqual([])
  }, 60_000)

  test('the checks count empty and double values, and documents without a partner', async () => {
    const [customers, orders, tickets] = (await described('customers', 'orders', 'tickets')) as [TableDescription, TableDescription, TableDescription]
    expect(await opened.rows.fill({ table: customers, columns: ['customer_no', 'address.city', 'note'], times: ['since'], today: TODAY })).toMatchObject({ ok: true, value: { rows: 120, all: true, empty: [0, 40, 119] } })
    expect(await opened.rows.twice({ table: orders, columns: ['customer_no'], show: ['_id'] })).toMatchObject({ ok: true, value: { rows: 300, all: true, empty: 0 } })
    expect(await opened.rows.partners({ from: { table: customers, columns: ['_id'] }, to: { table: tickets, columns: ['customer_id'] }, show: ['customer_no'] })).toMatchObject({ ok: true, value: { rows: 120, found: 60, several: 0, all: true, without: [['C-1002'], ['C-1004'], ['C-1006'], ['C-1008'], ['C-1010']] } })
    expect(await opened.rows.twice({ table: { ...orders, name: 'never' }, columns: ['_id'], show: [] })).toEqual({ ok: false, why: 'gone' })
  })

  test('the watch asks the owner about a field that no document has any more, and stops an entry only when the collection is gone', async () => {
    const need: DatabaseNeed = { kind: 'database', ref: 'warehouse', query: null, tables: [{ table: `${schema}.tickets`, columns: [{ name: 'title' }, { name: 'minutes' }], key: ['_id'] }, { table: `${schema}.customers`, columns: [{ name: 'address' }, { name: 'address.city' }] }, { table: `${schema}.orders`, columns: [{ name: 'lines' }, { name: 'lines.sku' }], isRead: true }, { table: `${schema}.customers.address.zip`, columns: [], isPlace: true }] }
    const look = async () => {
      const seen = await shop.connector.look('sales', 'warehouse', { needs: [need], queries: [] })
      if (!seen.ok) throw new Error(seen.message)
      const found = databaseEvidence(need, seen.now, 'object/ticket')
      if (!found.ok) throw new Error(found.why)
      return found.evidence
    }
    const before = await look()
    expect(changesFor(null, before)).toEqual([])
    expect(changesFor(before.facts, await look())).toEqual([])
    await shop.db.collection('tickets').updateMany({}, { $rename: { title: 'subject' } })
    expect(changesFor(before.facts, await look())).toMatchObject([{ effect: 'maybe', code: 'gone', place: `${schema}.tickets.title`, text: expect.stringMatching(/The field "title" .* is in none of the documents that were looked at\. Perhaps it is "subject" now/) }])
    await shop.db.collection('tickets').updateMany({}, [{ $set: { title: '$subject', minutes: { $toString: '$minutes' } } }])
    expect(changesFor(before.facts, await look())).toMatchObject([{ effect: 'maybe', code: 'other_sort', place: `${schema}.tickets.minutes` }])
    await shop.db.collection('tickets').rename('cases')
    expect(changesFor(before.facts, await look())).toMatchObject([{ effect: 'broken', code: 'gone', place: `${schema}.tickets`, isWhole: true }])
  }, 30_000)
})

const place = async () => { const { admin, stop } = await startMongo(); return { client: admin, stop } }
askedDocumentsTests(process.env.TEST_MONGODB_IMAGE ?? 'mongodb', place)
farDaysOfDocumentsTests(process.env.TEST_MONGODB_IMAGE ?? 'mongodb', place)
noNumbersOfDocumentsTests(process.env.TEST_MONGODB_IMAGE ?? 'mongodb', place)
meaningsOfDocuments()
writtenDaysOfDocuments(async () => { const { admin, stop } = await startMongo(); return { client: admin, stop } })
keptInDocuments(async () => { const { admin, stop } = await startMongo(); return { client: admin, stop } })
rateDocuments(async () => { const { admin, stop } = await startMongo(); return { client: admin, stop } })
insideDocuments(async () => { const { admin, stop } = await startMongo(); return { client: admin, stop } })
workingDaysDocuments(async () => { const { admin, stop } = await startMongo(); return { client: admin, stop } })
inTheMiddleDocuments(async () => { const { admin, stop } = await startMongo(); return { client: admin, stop } })
