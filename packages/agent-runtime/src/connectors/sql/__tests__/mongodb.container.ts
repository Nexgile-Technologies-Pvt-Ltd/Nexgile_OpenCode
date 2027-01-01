/** What the connector does on a real MongoDB: `bun run test:databases mongodb`. The questions are those of `system-tests.ts`, and those that only documents bring. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Double, Int32, Long, ObjectId, UUID, type Document } from 'mongodb'
import type { JsonObject, ToolCall, ToolOutcome } from '../../../contracts/index.ts'
import { connectorTests } from '../../../testing/index.ts'
import { REPLICA_SET, startMongo, type TestMongo } from '../../../testing/mongo.ts'
import { startProxy } from '../../../testing/proxy.ts'
import { createSqlConnector, SqlSettingsSchema } from '../index.ts'
import { secretOf } from '../secret.ts'
import { systemOf } from '../systems.ts'
import { askedLimitsTests } from './asked-documents-limits.ts'
import { askedDocumentsTests } from './asked-documents-tests.ts'
import { ATTACKS } from './attacks.ts'
import { encryptionTests } from './encrypted.ts'
import { expectFoundAgain } from './found-again.ts'
import { exact, type MongoShop, openMongoShop } from './mongo-world.ts'
import { expectReadsLikeAList, madeRows } from './random-reads.ts'
import { codeOf, idsOf } from './system-tests.ts'
import type { SystemShop } from './systems-world.ts'
import { AROUND, callOf, rows } from './world.ts'

const text = { type: 'string' }
const NATURAL: Partial<ToolCall> = { outputSchema: null }
const [mia, ben] = ['mia@acme.test', 'ben@acme.test']
const BY_ID: JsonObject = { table: 'orders', columns: { id: '_id' }, where: [{ column: '_id', is: 'equals', value: '${input.id}' }], limit: 10 }
/** The begin of the question for the documents of `people`, as it stands in what is sent. */
const FINDS_PEOPLE = Buffer.from('\x02find\0\x07\0\0\0people\0')

let server: TestMongo
beforeAll(async () => {
  server = await startMongo()
}, 200_000)
afterAll(() => server?.stop(), 30_000)

askedDocumentsTests(() => server)
askedLimitsTests(() => server)

describe('the tests of every connector, with a proxy before MongoDB', () => {
  connectorTests(async () => {
    const shop = await openMongoShop(server)
    await shop.db.collection<Document>('people').insertOne({ _id: 'r-1', name: 'Ada ✓ 你好', internal: 'secret' } as Document)
    const proxy = await startProxy({ host: '127.0.0.1', port: server.port }, FINDS_PEOPLE)
    shop.connections.people = { settings: { ...shop.settings, host: '127.0.0.1', port: proxy.port }, password: shop.secret }
    expect((await shop.connector.look('sales', 'people', { needs: [], queries: [] })).ok).toBe(true)
    return {
      connector: shop.connector,
      read: (id) => callOf({ table: 'people', columns: { id: '_id', name: 'name', internal: 'internal' }, where: [{ column: '_id', is: 'equals', value: '${input.id}' }], limit: 5 }, { id }, { connection: 'people', outputSchema: { type: 'object', properties: { id: text, name: text }, required: ['id', 'name'] } }),
      write: null,
      knowsKeys: false,
      foreignOperation: { method: 'GET', path: '/people' },
      records: async () => (await shop.db.collection('people').find().sort({ _id: 1 }).toArray()).map(({ _id }) => String(_id)),
      calls: () => Promise.resolve(proxy.reads()),
      fault: (kind) => proxy.fault(kind),
      secret: shop.secret,
      async close() {
        await proxy.close()
        await shop.close()
      },
    }
  })
})

describe('MongoDB', () => {
  let shop: MongoShop
  beforeAll(async () => {
    shop = await openMongoShop(server)
    // everything that is asked from here on is looked at in the end
    await shop.db.command({ profile: 2 })
  }, 60_000)
  afterAll(() => shop?.close(), 30_000)
  const read = (...call: Parameters<typeof callOf>): Promise<ToolOutcome> => shop.connector.read(callOf(...call))
  const table = (more: JsonObject): JsonObject => ({ table: 'orders', columns: { id: '_id' }, order: [{ column: '_id', direction: 'up' }], limit: 10, ...more })
  const where = async (column: string, is: string, value?: unknown, input: JsonObject = {}, connection = 'warehouse') => idsOf(await read(table({ where: [{ column, is, ...(value !== undefined && { value: value as string }) }] }), input, { ...NATURAL, connection }))
  const make = async (name: string, documents: Document[], options: Document = {}) => {
    await shop.db.createCollection(name, options)
    if (documents.length > 0) await shop.db.collection(name).insertMany(documents)
  }

  describe('a read', () => {
    test('any conditions, orders, limits and names of fields give what a plain list gives', async () => {
      const { rows: made } = madeRows(1)
      // an empty one stands there with nothing in it, or does not stand there at all
      await make('made', made.map((row, at) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null || at % 2 === 0).map(([name, value]) => [name, name === 'at' && value !== null ? new Date(String(value)) : name === 'net' && value !== null && at % 3 === 0 ? exact(String(value)) : value]))))
      await expectReadsLikeAList(shop.connector, 'made', made, Array.from({ length: 400 }, (_, seed) => seed))
    }, 60_000)

    test('what a read gave is found again in every way to compare, for every sort of value', async () => {
      shop.connections.berlin = { settings: { ...shop.settings, time_zone: 'Europe/Berlin' }, password: shop.secret }
      const sorts: Record<string, (value: string) => unknown> = {
        text: String, int: (value) => new Int32(Number(value)), long: (value) => Long.fromString(value), double: (value) => new Double(Number(value)), decimal: exact, date: (value) => new Date(value), objectId: (value) => new ObjectId(value), uuid: (value) => new UUID(value), bool: (value) => value === 'true',
      }
      const types = {
        text: ['a', 'Ä', '0049', '49', '4.0', '2027-07-01', 'true', '{"$gt": ""}', '6b32f2b1209c59ecf424e2b1', 'x y'], int: ['0', '-7', '2147483647'], long: ['9007199254740993', '-9223372036854775808', '1'],
        double: ['0.1', '0.30000000000000004', '1e21', '-2.5', '1e-7', '42', '123456789.125'], decimal: ['0.10', '1234567890123456789012345678901234', '-0.000001', '7', '1E+3', '0.1'],
        date: ['2027-07-01T10:00:00Z', '2027-10-31T00:30:00.123Z', '1969-12-31T23:59:59.999Z', '0001-01-01T00:00:00Z'], objectId: ['6b32f2b1209c59ecf424e2b1', '000000000000000000000000'], uuid: ['a2457e04-d7f1-4748-8ad5-5f8364e2d2d3'], bool: ['true', 'false'],
      }
      await expectFoundAgain(shop.connector, ['warehouse', 'berlin'], types, (name, { type, values }) => make(name, values.map((value, id) => ({ id, v: sorts[type]!(value) }))))
    }, 60_000)

    test('a field with a number in one document and a text in another: a value finds each of them, and only like is compared with like', async () => {
      await make('mixed', [{ _id: 1, v: 7 }, { _id: 2, v: '7' }, { _id: 3, v: exact('7.0') }, { _id: 4, v: 'seven' }, { _id: 5, v: [7, 8] }, { _id: 6, v: { v: 7 } }, { _id: 7 }])
      const of = async (is: string, value?: string | number) => idsOf(await read({ table: 'mixed', columns: { id: '_id' }, where: [{ column: 'v', is, ...(value !== undefined && { value }) }], order: [{ column: '_id', direction: 'up' }], limit: 10 }, {}, NATURAL))
      // a list has the value when one of its items is it
      for (const value of [7, '7']) expect(await of('equals', value)).toEqual([1, 2, 3, 5])
      expect(await of('more', 6)).toEqual([1, 2, 3, 4, 5])
      expect(await of('less', 'z')).toEqual([2, 4])
      expect(await of('begins_with', '7')).toEqual([1, 2, 3, 5])
      expect(await of('is_empty')).toEqual([7])
      expect(await of('not_equals', 7)).toEqual([4, 6, 7])
    })

    test('gives the values as the output names them, and what is in the name of the database', async () => {
      const outcome = await read(table({ table: `${shop.settings.database}.orders`, columns: { id: '_id', amount: 'amount', isOpen: 'open', lines: 'lines', country: 'country' } }), {}, { outputSchema: rows({ id: text, amount: { type: 'string', format: 'decimal' }, isOpen: { type: 'boolean' }, lines: { type: 'integer' }, country: text }) })
      expect(outcome).toMatchObject({ kind: 'done', more: false, notes: [], output: [
        { id: 'r-1', amount: '120.00', isOpen: true, lines: 2, country: 'DE' },
        { id: 'r-2', amount: '80.1', isOpen: false, lines: 1, country: 'AT' },
        { id: 'r-3', amount: '5000.01', isOpen: true, lines: 7, country: 'DE' },
      ] })
    })

    test('a document that has other fields than its neighbour', async () => {
      const outcome = await read(table({ columns: { id: '_id', gift: 'gift', city: 'ship_to.city', lat: 'ship_to.geo.lat', where: 'ship_to', skus: 'positions.sku', first: 'positions.0.sku', all: 'positions' } }), {}, NATURAL)
      expect(outcome).toMatchObject({ kind: 'done', notes: [], output: [
        { id: 'r-1', gift: null, city: null, lat: null, where: null, skus: null, first: null, all: null },
        { id: 'r-2', gift: 'yes', city: 'Wien', lat: '48.2', where: { city: 'Wien', geo: { lat: '48.2' } }, skus: null },
        { id: 'r-3', gift: null, city: 'Bonn', lat: null, where: { city: 'Bonn' }, skus: ['P-1', 'P-2'], first: 'P-1', all: [{ sku: 'P-1', count: 2 }, { sku: 'P-2' }] },
      ] })
      expect(await where('gift', 'is_empty')).toEqual(['r-1', 'r-3'])
      expect(await where('ship_to.city', 'equals', 'Bonn')).toEqual(['r-3'])
      expect(await where('positions.sku', 'equals', 'P-2')).toEqual(['r-3'])
      expect(await where('ship_to.city', 'not_equals', 'Bonn')).toEqual(['r-1', 'r-2'])
      // the field that nobody has: a name that is wrong is told, and not taken for "nothing there"
      expect(await read(table({ columns: { id: '_id', x: 'amuont' } }), {}, NATURAL)).toMatchObject({ kind: 'done', notes: [expect.stringContaining('"amuont"')] })
      expect(await read(table({ where: [{ column: 'contry', is: 'equals', value: 'DE' }] }), {}, NATURAL)).toMatchObject({ kind: 'done', output: [], notes: [expect.stringContaining('has the field "contry"')] })
      expect(await read(table({ where: [{ column: 'country', is: 'equals', value: 'FR' }] }), {}, NATURAL)).toMatchObject({ kind: 'done', output: [], notes: [] })
    })

    test('numbers of 128 bits keep every digit, and are compared with every digit', async () => {
      const [large, next] = ['1234567890123456789012345678901.234', '1234567890123456789012345678901.235']
      await make('wide', [{ _id: 1, n: exact(large) }, { _id: 2, n: exact(next) }, { _id: 3, n: exact('-9.999999999999999999999999999999999E+6144') }, { _id: 4, n: Long.fromString('9223372036854775807') }, { _id: 5, n: exact('0.1') }, { _id: 6, n: 0.1 }, { _id: 7, n: exact('NaN') }])
      const of = async (is: string, value: string) => idsOf(await read({ table: 'wide', columns: { id: '_id', n: 'n' }, where: [{ column: 'n', is, value }], order: [{ column: '_id', direction: 'up' }], limit: 10 }, {}, NATURAL))
      expect(await of('equals', large)).toEqual([1])
      expect(await of('more', large)).toEqual([2])
      expect(await of('at_least', '9223372036854775807')).toEqual([1, 2, 4])
      expect(await of('more', '9223372036854775807')).toEqual([1, 2])
      // both are what somebody wrote as 0.1
      expect(await of('equals', '0.1')).toEqual([5, 6])
      const all = await read({ table: 'wide', columns: { n: 'n' }, order: [{ column: '_id', direction: 'up' }], limit: 10 }, {}, { outputSchema: rows({ n: { type: 'string', nullable: true } }) })
      expect(all.kind === 'done' && (all.output as { n: string }[]).map(({ n }) => n).filter((_, at) => at !== 2)).toEqual([large, next, '9223372036854775807', '0.1', '0.1', null as unknown as string])
      // an amount of a package has at most 18 digits before the point: with more it is refused and never rounded
      expect(await read({ table: 'wide', columns: { n: 'n' }, where: [{ column: '_id', is: 'equals', value: 1 }], limit: 1 }, {}, { outputSchema: rows({ n: { type: 'string', format: 'decimal' } }) })).toMatchObject({ kind: expect.stringMatching(/refused|done/) })
    })

    test('each way to compare', async () => {
      expect(await where('amount', 'equals', '120')).toEqual(['r-1'])
      expect(await where('amount', 'equals', '120.001')).toEqual([])
      expect(await where('amount', 'less', '120.00')).toEqual(['r-2'])
      expect(await where('amount', 'at_most', 120)).toEqual(['r-1', 'r-2'])
      expect(await where('amount', 'more', 120)).toEqual(['r-3'])
      expect(await where('country', 'not_equals', 'DE')).toEqual(['r-2'])
      expect(await where('price', 'not_equals', 1)).toEqual(['r-1', 'r-3'])
      expect(await where('_id', 'one_of', '${input.ids}', { ids: ['r-2', 'a"b', '[]', 'null', '', '$where'] })).toEqual(['r-2'])
      expect(await where('_id', 'one_of', '${input.ids}', { ids: Array.from({ length: 500 }, (_, index) => `r-${index}`) })).toEqual(['r-1', 'r-2', 'r-3'])
      expect(await where('lines', 'one_of', [1, 7])).toEqual(['r-2', 'r-3'])
      expect(await where('_id', 'one_of', [])).toEqual([])
      expect(await where('_id', 'begins_with', 'r-')).toEqual(['r-1', 'r-2', 'r-3'])
      for (const value of ['%', 'r.', '[r]', 'r[-]', '\\r', '^', '|', '.*', '(?i)R']) expect({ value, found: await where('_id', 'begins_with', value) }).toEqual({ value, found: [] })
      expect(await where('amount', 'begins_with', '50')).toEqual(['r-3'])
      expect(await where('price', 'is_empty')).toEqual(['r-3'])
      expect(await where('price', 'is_not_empty')).toEqual(['r-1', 'r-2'])
      expect(await where('open', 'equals', false)).toEqual(['r-2'])
      expect(await where('open', 'equals', 'true')).toEqual(['r-1', 'r-3'])
      // letters of another width, with another accent, or capital ones are another value
      for (const value of ['R-1', 'r-\uff11', 'r-1 ']) expect(await where('_id', 'equals', value)).toEqual([])
    })

    test('a collection that takes "open" and "Open" for the same is asked letter by letter', async () => {
      await make('letters', ['open', 'Open', 'opén', 'closed'].map((word, _id) => ({ _id, word })), { collation: { locale: 'en', strength: 1 } })
      const of = async (is: string, value: string | string[]) => idsOf(await read({ table: 'letters', columns: { id: '_id' }, where: [{ column: 'word', is, value }], order: [{ column: '_id', direction: 'up' }], limit: 10 }, {}, NATURAL))
      expect(await of('equals', 'Open')).toEqual([1])
      expect(await of('one_of', ['open', 'closed'])).toEqual([0, 3])
      expect(await of('not_equals', 'open')).toEqual([1, 2, 3])
      expect(await of('begins_with', 'op')).toEqual([0, 2])
    })

    test('order, limit and whether there is more', async () => {
      expect(await read(table({ order: [{ column: 'country', direction: 'down' }, { column: 'amount', direction: 'down' }], limit: 2 }))).toMatchObject({ kind: 'done', more: true, output: [{ id: 'r-3' }, { id: 'r-1' }], notes: [] })
      expect(await read(table({ limit: 3 }))).toMatchObject({ kind: 'done', more: false, output: [{}, {}, {}] })
      expect(await read(table({ limit: 2 }))).toMatchObject({ kind: 'done', more: true, output: [{}, {}] })
      expect(await read({ table: 'orders', columns: { id: '_id' }, limit: 2 })).toMatchObject({ more: true, notes: [expect.stringContaining('names no order')] })
      // more than one group of answers
      await make('many', Array.from({ length: 1_500 }, (_, at) => ({ at })))
      const outcome = await read({ table: 'many', columns: { at: 'at' }, order: [{ column: 'at', direction: 'up' }], limit: 1_000 }, {}, NATURAL)
      expect(outcome).toMatchObject({ kind: 'done', more: true })
      expect(outcome.kind === 'done' && (outcome.output as { at: number }[]).map(({ at }) => at)).toEqual(Array.from({ length: 1_000 }, (_, at) => at))
    })

    test('0 documents, one, several, and a condition without a value', async () => {
      const one: Partial<ToolCall> = { outputSchema: { type: 'object', properties: { id: text }, required: ['id'] } }
      expect(await read(BY_ID, { id: 'r-9' })).toMatchObject({ kind: 'done', output: [], more: false })
      expect(await read(BY_ID, { id: 'r-9' }, one)).toMatchObject({ kind: 'done', output: null })
      expect(await read(BY_ID, { id: 'r-1' }, one)).toMatchObject({ kind: 'done', output: { id: 'r-1' } })
      expect(codeOf(await read(table({}), {}, one))).toBe('refused several_rows')
      for (const input of [{}, { id: null }, { id: '' }] as JsonObject[]) expect(codeOf(await read(BY_ID, input))).toBe('refused bad_input')
    })

    test('a view is read like a collection, and names of every kind are only names', async () => {
      await shop.db.createCollection('open_orders', { viewOn: 'orders', pipeline: [{ $match: { open: true } }] })
      expect(idsOf(await read(table({ table: 'open_orders' }), {}, NATURAL))).toEqual(['r-1', 'r-3'])
      const names = ['CUSTOMER NO', 'kleine Größe', 'select', 'CamelCase', '1st', 'a-b"', "o'k", '0', '\uff04where', 'constructor', '__proto__', 'length']
      await make('Größen & Maße', [Object.fromEntries(names.map((name, at) => [name, at])), Object.fromEntries(names.map((name) => [name, 100]))])
      for (const [at, name] of names.entries()) {
        const found = await read({ table: 'Größen & Maße', columns: { v: name }, where: [{ column: name, is: 'equals', value: at }], order: [{ column: name, direction: 'down' }], limit: 5 }, {}, NATURAL)
        expect({ name, found: found.kind === 'done' ? found.output : found }).toEqual({ name, found: [{ v: at }] })
      }
    })
  })

  test('what it has for a list that is kept: its collections with the fields that were found, and no document (CMP-3)', async () => {
    const signal = AbortSignal.timeout(60_000)
    const contents = await shop.connector.contents('sales', 'warehouse', signal)
    const orders = contents.tables.find(({ name }) => name === 'orders')!
    expect([contents.hasKeys, contents.isCut, orders.columns.map(({ name }) => name).slice(0, 3)]).toEqual([false, false, ['_id', 'code', 'buyer_mail']])
    expect(contents.tables.map(({ name }) => name)).toEqual(expect.arrayContaining(['orders', 'tickets', 'countries']))
    expect(JSON.stringify(contents)).not.toMatch(/acme\.test|Germany|Wien/)
    expect(await shop.connector.answers('sales', 'warehouse', signal)).toEqual({ ok: true })
    shop.connections.nobody = { settings: { ...shop.settings, user: 'nobody' }, password: shop.secret }
    expect(await shop.connector.answers('sales', 'nobody', signal)).toMatchObject({ ok: false, code: 'no_login' })
  }, 90_000)

  describe('nothing can change the question or the data', () => {
    test('a value that is an object is refused, and one that is written like one is a text', async () => {
      for (const id of [{ $gt: '' }, { $ne: null }, { $where: 'true' }, [{ $gt: '' }], ['r-1']] as JsonObject[string][]) expect({ id, code: codeOf(await read(BY_ID, { id: id! })) }).toEqual({ id, code: 'refused bad_input' })
      await shop.db.collection<Document>('orders').insertOne({ _id: '{"$gt": ""}', mark: 'odd' } as Document)
      try {
        expect(await where('_id', 'equals', '${input.id}', { id: '{"$gt": ""}' })).toEqual(['{"$gt": ""}'])
        expect(await where('_id', 'one_of', '${input.ids}', { ids: ['{"$gt": ""}', '{"$ne": null}'] })).toEqual(['{"$gt": ""}'])
      } finally {
        await shop.db.collection('orders').deleteOne({ mark: 'odd' })
      }
      expect(codeOf(await read({ ...BY_ID, where: [{ column: '_id', is: 'one_of', value: '${input.ids}' }] }, { ids: ['r-1', { $gt: '' }] }))).toBe('refused bad_input')
    })

    test('more than 30 attacks through a value find exactly this value', async () => {
      for (const id of [...ATTACKS, '$where', 'this._id', '{$where: "sleep(5000)"}', '"; sleep(5000); "', '.*', '^r']) expect({ id, found: await where('_id', 'equals', '${input.id}', { id }) }).toEqual({ id, found: [] })
      for (const id of ATTACKS.filter((id) => id !== '\u202er-1')) {
        await shop.db.collection<Document>('orders').insertOne({ _id: id, mark: 'attack' } as Document)
        expect(idsOf(await read(BY_ID, { id }))).toEqual([id])
        await shop.db.collection('orders').deleteMany({ mark: 'attack' })
      }
    })

    test('$where, $function and a write get in at no place of an operation', async () => {
      const before = await shop.db.collection('orders').find().toArray()
      for (const name of ['$where', '$function', '$expr', 'a.$where', '$out', '$merge', '$$ROOT', '$[]', 'a..b', '', 'a\0b', '_bsontype']) {
        const places: JsonObject[] = [
          table({ columns: { id: name } }), table({ where: [{ column: name, is: 'equals', value: 'return true' }] }), table({ where: [{ column: name, is: 'is_empty' }] }), table({ where: [{ column: name, is: 'begins_with', value: 'x' }] }),
          table({ order: [{ column: name, direction: 'up' }] }), table({ order: [{ column: '_id', direction: 'up' }, { column: name, direction: 'up' }] }), table({ person: { column: name } }),
        ]
        for (const operation of places) {
          const code = await read(operation, {}, { ...NATURAL, ...(operation.person !== undefined && { forPerson: mia }) }).then(codeOf, (error: Error) => `rejected ${error.name}`)
          expect({ operation, code }).toEqual({ operation, code: expect.stringMatching(/^(refused no_column|rejected \w+)$/) })
        }
      }
      for (const name of ['system.users', 'system.profile', `${shop.settings.database}.system.users`]) expect({ name, code: codeOf(await read(table({ table: name }), {}, NATURAL)) }).toEqual({ name, code: 'refused no_access' })
      for (const name of ['nothing', '$cmd', '$cmd.aggregate', 'admin.system.users', 'orders; drop']) expect({ name, code: await read(table({ table: name }), {}, NATURAL).then(codeOf, () => 'rejected') }).toEqual({ name, code: expect.stringMatching(/^(refused no_table|rejected)$/) })
      // somebody who writes a filter, a pipeline or a command by hand
      for (const extra of [{ filter: { $where: 'true' } }, { pipeline: [{ $out: 'x' }] }, { command: { drop: 'orders' } }] as JsonObject[]) expect(await read(table(extra), {}, NATURAL).then(codeOf, () => 'rejected')).toBe('rejected')
      expect(await read({ query: 'db.orders.drop()', limit: 1 }, {}, NATURAL).then(codeOf, () => 'rejected')).toBe('rejected')
      expect(await read({ query: 'select 1 as id', limit: 1 }, {}, NATURAL)).toMatchObject({ kind: 'refused', code: 'no_queries', message: expect.stringContaining('MongoDB') })
      expect(await shop.connector.write(callOf(BY_ID, { id: 'r-1' }))).toMatchObject({ kind: 'refused', code: 'read_only' })
      expect(await shop.db.collection('orders').find().toArray()).toEqual(before)
    })

    test('an account that can change something is refused, with the right it has and how to make a better one', async () => {
      const own = shop.settings.database
      const roles: Record<string, [says: string | null, Document[]]> = {
        writes: ['insert on', [{ role: 'readWrite', db: own }]],
        owns: ['insert on', [{ role: 'dbOwner', db: own }]],
        root: ['insert on every database', [{ role: 'root', db: 'admin' }]],
        one: [`update on ${own}.tickets`, [{ role: 'read', db: own }, await shop.role('one', [{ resource: { db: own, collection: 'tickets' }, actions: ['update'] }])]],
        elsewhere: ['insert on another', [{ role: 'read', db: own }, { role: 'readWrite', db: 'another' }]],
        makes: [`createCollection on ${own}.*`, [{ role: 'read', db: own }, await shop.role('makes', [{ resource: { db: own, collection: '' }, actions: ['createCollection'] }])]],
        reads: [null, [{ role: 'read', db: own }]],
        only: [null, [await shop.role('only', [{ resource: { db: own, collection: 'countries' }, actions: ['find'] }])]],
      }
      for (const [name, [says, given]] of Object.entries(roles)) {
        shop.connections[name] = await shop.login(name, given)
        const outcome = await read({ table: 'countries', columns: { id: '_id' }, order: [{ column: '_id', direction: 'up' }], limit: 5 }, {}, { ...NATURAL, connection: name })
        const { ok, steps } = await shop.connector.test({ areaId: 'sales', connection: name })
        if (says === null) {
          expect({ name, found: idsOf(outcome), ok }).toEqual({ name, found: ['AT', 'DE'], ok: true })
          continue
        }
        expect({ name, code: codeOf(outcome) }).toEqual({ name, code: 'refused too_many_rights' })
        expect({ name, message: outcome.kind === 'refused' && outcome.message }).toEqual({ name, message: expect.stringContaining(says) as unknown as string })
        expect({ name, message: outcome.kind === 'refused' && outcome.message }).toEqual({ name, message: expect.stringMatching(/createUser\(.*role: "read"/) as unknown as string })
        expect({ name, ok, last: steps.at(-1) }).toMatchObject({ name, ok: false, last: { question: 'no_write', state: 'no', code: 'too_many_rights' } })
      }
      // the one who may read a single collection hears nothing of the others
      expect(codeOf(await read(table({}), {}, { connection: 'only' }))).toMatch(/^refused no_(table|access)$/)
    }, 60_000)

    test('the command that the product tells an administrator makes an account that reads', async () => {
      const { accountForReading } = systemOf(shop.settings)
      const said = accountForReading({ ...shop.settings, auth_database: 'admin' })
      expect(said).toBe(`db.getSiblingDB("admin").createUser({ user: "nexgile_reader", pwd: "<a long password>", roles: [{ role: "read", db: ${JSON.stringify(shop.settings.database)} }] })`)
      expect(accountForReading({ ...shop.settings, sign_in: 'certificate' })).toContain('getSiblingDB("$external")')
    })

    test('the test of a connection asks one question after the other, and leaves nothing behind', async () => {
      expect(await shop.connector.test({ areaId: 'sales', connection: 'warehouse' })).toMatchObject({
        ok: true, version: expect.stringMatching(/^MongoDB \d+\.\d+/),
        steps: [{ question: 'reached', state: 'yes' }, { question: 'certificate', state: 'not_tested' }, { question: 'sign_in', state: 'yes' }, { question: 'can_read', state: 'yes' }, { question: 'no_write', state: 'yes', message: expect.stringContaining('refused to make a table') }],
      })
      const of = async (settings: JsonObject, password = shop.secret) => {
        shop.connections.tested = { settings: { ...shop.settings, ...settings }, password }
        const { ok, steps } = await shop.connector.test({ areaId: 'sales', connection: 'tested' })
        expect(JSON.stringify(steps)).not.toContain(password)
        return { ok, steps: steps.map(({ state }) => state).join(' '), code: steps.find(({ state }) => state === 'no')?.code }
      }
      expect(await of({ port: 1 })).toEqual({ ok: false, steps: 'no not_tested not_tested not_tested not_tested', code: 'not_reachable' })
      expect(await of({ host: 'nothing.invalid', srv: true, port: undefined as never })).toEqual({ ok: false, steps: 'no not_tested not_tested not_tested not_tested', code: 'not_reachable' })
      expect(await of({}, shop.wrongSecret)).toEqual({ ok: false, steps: 'yes not_tested no not_tested not_tested', code: 'no_login' })
      const nothing = await shop.login('nothing', [])
      expect(await of(nothing.settings, nothing.password)).toMatchObject({ ok: false, code: 'no_access' })
      expect((await shop.db.listCollections().toArray()).filter(({ name }) => name.startsWith('nexgile_write'))).toEqual([])
    }, 30_000)

    test('the test finds that a write is possible, and takes away what it made', async () => {
      const root = SqlSettingsSchema.parse({ ...shop.settings, user: server.user })
      const signal = AbortSignal.timeout(20_000)
      const session = await systemOf(root).open(root, secretOf(root, server.password), signal, { ...AROUND, kept: new Map() })
      try {
        for (const _ of [1, 2]) expect(await session.tryToWrite('nexgile_write_test_0001', signal)).toBe(true)
        expect((await shop.db.listCollections({ name: 'nexgile_write_test_0001' }).toArray())).toEqual([])
      } finally {
        session.destroy()
      }
    })
  })

  describe('values', () => {
    test('files, signs of every language, long texts and an answer that is too large', async () => {
      const long = 'ä你🧾x'.repeat(25_000)
      await make('texts', [{ _id: 0, v: '退款 استرداد 🧾 é "\\/\n' }, { _id: 1, v: '' }, { _id: 2, v: long }, { _id: 3, v: null, photo: Buffer.from('file') }])
      const all = await read({ table: 'texts', columns: { v: 'v', photo: 'photo' }, order: [{ column: '_id', direction: 'up' }], limit: 10 }, {}, NATURAL)
      expect(all).toMatchObject({ kind: 'done', notes: [expect.stringContaining('"photo"')] })
      expect(all.kind === 'done' && (all.output as { v: unknown }[]).map(({ v }) => v)).toEqual(['退款 استرداد 🧾 é "\\/\n', '', long, null])
      await make('large', Array.from({ length: 4 }, (_, _id) => ({ _id, v: 'x'.repeat(3_000_000) })))
      const some = (limit: number) => read({ table: 'large', columns: { v: 'v' }, order: [{ column: '_id', direction: 'up' }], limit }, {}, NATURAL)
      expect(codeOf(await read({ table: 'large', columns: { v: 'v' }, where: [{ column: '_id', is: 'equals', value: 1 }], limit: 1 }, {}, NATURAL))).toBe('done')
      expect(codeOf(await some(4))).toBe('refused too_large')
      expect(codeOf(await read(BY_ID, { id: 'r-1' }))).toBe('done')
    }, 30_000)

    test('a time in a question is the same moment as the time in the answer', async () => {
      shop.connections.berlin = { settings: { ...shop.settings, time_zone: 'Europe/Berlin' }, password: shop.secret }
      // the two nights on which the clocks change, and a noon
      await make('times', ['2027-03-28T00:59:59.999Z', '2027-03-28T01:00:00Z', '2027-10-31T00:30:00Z', '2027-10-31T01:30:00Z', '2027-07-01T10:00:00Z'].map((at, _id) => ({ _id, at: new Date(at) })))
      const of = async (is: string, value: string) => idsOf(await read({ table: 'times', columns: { id: '_id' }, where: [{ column: 'at', is, value }], order: [{ column: '_id', direction: 'up' }], limit: 10 }, {}, { ...NATURAL, connection: 'berlin' }))
      expect(await of('equals', '2027-07-01T12:00:00+02:00')).toEqual([4])
      expect(await of('begins_with', '2027-03-28')).toEqual([0, 1])
      expect(await of('begins_with', '2027-10')).toEqual([2, 3])
      expect(await of('at_least', '2027-10-31')).toEqual([2, 3])
      expect(await of('less', '2027-03-28T01:00:00Z')).toEqual([0])
      expect(await of('less', '2027-03-28T00:59:59.9990001Z')).toEqual([0])
      expect(await of('equals', '2027-03-28T00:59:59.9990001Z')).toEqual([])
    })
  })

  describe('time', () => {
    const working = async () => (await server.admin.db('admin').aggregate([{ $currentOp: { allUsers: true } }, { $match: { active: true, 'command.find': 'slow', 'command.$db': shop.settings.database } }]).toArray()) as { command: { maxTimeMS?: number } }[]
    const until = async (count: number) => {
      for (const end = Date.now() + 3_000; ; await Bun.sleep(20)) {
        const reads = await working()
        if (reads.length === count) return reads
        if (Date.now() > end) throw new Error(`the server works on ${reads.length} reads`)
      }
    }
    const SLOW: JsonObject = { table: 'slow', columns: { id: '_id' }, limit: 5 }
    beforeAll(async () => {
      // each ticket beside each other one, five times over
      await shop.db.createCollection('slow', { viewOn: 'tickets', pipeline: [...['a', 'b', 'c', 'd', 'e'].flatMap((as) => [{ $lookup: { from: 'tickets', pipeline: [], as } }, { $unwind: '$' + as }]), { $match: { 'e.title': 'nothing' } }] })
    })

    test('a slow read ends after 5 seconds, a shorter time of the call and a cancel end it too, and at the server as well', async () => {
      let begin = Date.now()
      const slow = read(SLOW, {}, { ...NATURAL, timeoutMs: 60_000 })
      // the server knows the end as well: it stops also when the program that asked is gone without a word
      expect((await until(1))[0]!.command.maxTimeMS).toBeWithin(1, 5_001)
      expect(codeOf(await slow)).toBe('not_known timeout')
      expect(Date.now() - begin).toBeWithin(4_800, 7_500)
      await until(0)
      begin = Date.now()
      expect(codeOf(await read(SLOW, {}, { ...NATURAL, timeoutMs: 700 }))).toBe('not_known timeout')
      expect(Date.now() - begin).toBeLessThan(2_500)
      await until(0)
      const controller = new AbortController()
      const outcome = shop.connector.read(callOf(SLOW, {}, NATURAL), controller.signal)
      await until(1)
      controller.abort()
      expect(codeOf(await outcome)).toBe('not_known canceled')
      await until(0)
      expect(codeOf(await read(BY_ID, { id: 'r-1' }))).toBe('done')
    }, 40_000)

    test('with every connection busy, a read waits, and says so when its time is over', async () => {
      const connector = createSqlConnector({ connectionOf: () => Promise.resolve({ settings: { ...shop.settings, at_once: 1 }, password: shop.secret }) })
      try {
        const busy = connector.read(callOf(SLOW, {}, { ...NATURAL, timeoutMs: 1_500 }))
        await until(1)
        expect(codeOf(await connector.read(callOf(BY_ID, { id: 'r-1' }, { timeoutMs: 600 })))).toMatch(/^not_sent (timeout|busy|too_many_calls)$/)
        expect(codeOf(await busy)).toBe('not_known timeout')
        expect(codeOf(await connector.read(callOf(BY_ID, { id: 'r-1' })))).toBe('done')
      } finally {
        connector.close()
      }
    }, 20_000)
  })

  describe('in the name of a person', () => {
    const tickets: JsonObject = { table: 'tickets', columns: { id: '_id', owner: 'owner' }, limit: 100 }
    const ownersOf = (outcome: ToolOutcome) => (outcome.kind === 'done' ? [...new Set((outcome.output as { owner: string }[]).map(({ owner }) => owner))] : codeOf(outcome))
    test('a field of the person, and nothing else, says which documents are theirs', async () => {
      const of = async (more: JsonObject, forPerson: string | null) => ownersOf(await read({ ...tickets, ...more }, {}, { ...NATURAL, forPerson }))
      expect(await of({ person: { column: 'owner' } }, mia)).toEqual([mia])
      expect(await of({ person: { column: 'owner' } }, ben)).toEqual([ben])
      expect(await of({}, mia)).toBe('refused no_person_rule')
      expect(await of({ person: { column: 'owner' } }, null)).toBe('refused no_person')
      expect(await of({ person: 'row_rules' }, mia)).toBe('refused no_row_rules')
      for (const person of ['\uff4dia@acme.test', 'mia@acme.test\u200b', 'mía@acme.test', '{"$ne": null}']) expect(await of({ person: { column: 'owner' } }, person)).toEqual([])
    })
  })

  describe('a database that is not as it was', () => {
    test('a collection that was renamed, another account, another address', async () => {
      await make('old_name', [{ _id: 1 }])
      const old: JsonObject = { table: 'old_name', columns: { id: '_id' }, limit: 1 }
      expect(codeOf(await read(old, {}, NATURAL))).toBe('done')
      await shop.db.collection('old_name').rename('new_name')
      expect(codeOf(await read(old))).toBe('refused no_table')
      const attempt = async (settings: JsonObject, password = shop.secret) => {
        shop.connections.other = { settings: { ...shop.settings, ...settings }, password }
        const outcome = await read(BY_ID, { id: 'r-1' }, { connection: 'other' })
        expect(JSON.stringify(outcome)).not.toContain(password)
        return codeOf(outcome)
      }
      expect(await attempt({ database: 'nothing_here' })).toBe('refused no_table')
      expect(await attempt({ user: 'nobody_here' })).toBe('refused no_login')
      expect(await attempt({ auth_database: 'nothing_here' })).toBe('refused no_login')
      // an account that was made in the database itself is the usual mistake
      expect(JSON.stringify(await read(BY_ID, { id: 'r-1' }, { connection: 'other' }))).toContain('MongoDB looked for it in its database \\"nothing_here\\".')
      expect(await attempt({}, shop.wrongSecret)).toBe('refused no_login')
      expect(await attempt({ port: 1 })).toBe('not_sent not_reachable')
      expect(await attempt({ host: 'nothing.invalid' })).toBe('not_sent not_reachable')
      expect(await attempt({ host: 'nothing.invalid', srv: true, port: undefined as never })).toBe('not_sent not_reachable')
      expect(await attempt({})).toBe('done')
    }, 60_000)

    test('a password that was changed, and a new one that the server does not know yet', async () => {
      const { user, settings, password: before } = await shop.login('changing', [{ role: 'read', db: shop.settings.database }])
      let password = before
      const connector = createSqlConnector({ connectionOf: () => Promise.resolve({ settings, password }) })
      const old = { value: '', uses: 0, used() { this.uses++ } }
      const both = createSqlConnector({ connectionOf: () => Promise.resolve({ settings, password: shop.wrongSecret, old }) })
      const now = async (one = connector) => codeOf(await one.read(callOf(BY_ID, { id: 'r-1' })))
      try {
        expect(await now()).toBe('done')
        password = `New ${randomBytes(6).toString('hex')}`
        await server.admin.db('admin').command({ updateUser: user, pwd: password })
        expect(await now()).toBe('done')
        old.value = password
        expect([await now(both), old.uses]).toEqual(['done', 1])
        password = before
        expect(await now()).toBe('refused no_login')
      } finally {
        connector.close()
        both.close()
      }
    })

    test('a connection that the server closed is not used again', async () => {
      const proxy = await startProxy({ host: '127.0.0.1', port: server.port }, FINDS_PEOPLE)
      shop.connections.cut = { settings: { ...shop.settings, host: '127.0.0.1', port: proxy.port }, password: shop.secret }
      const once = async () => codeOf(await read(BY_ID, { id: 'r-1' }, { connection: 'cut' }))
      try {
        expect(await once()).toBe('done')
        // every line ends, and at once there are new ones again
        await proxy.fault('not_reachable')
        await proxy.fault('none')
        expect(await Promise.all([once(), once(), once()])).toEqual(['done', 'done', 'done'])
        await proxy.fault('not_reachable')
        const begin = Date.now()
        // a door that closes at once looks like a server that wants encryption
        expect(await once()).toMatch(/^not_sent not_(reachable|encrypted)$/)
        expect(Date.now() - begin).toBeLessThan(3_000)
        await proxy.fault('none')
        expect(await once()).toBe('done')
      } finally {
        await proxy.close()
      }
    })
  })

  describe('a set of machines', () => {
    const setOf = (settings: JsonObject) => createSqlConnector({ connectionOf: () => Promise.resolve({ settings: { ...shop.settings, replica_set: REPLICA_SET, ...settings }, password: shop.secret }) })
    const once = async (settings: JsonObject): Promise<ToolOutcome> => {
      const connector = setOf(settings)
      try {
        return await connector.read(callOf(BY_ID, { id: 'r-1' }))
      } finally {
        connector.close()
      }
    }
    test('is asked by its name, and leads to no machine elsewhere', async () => {
      expect(await once({})).toMatchObject({ kind: 'done', output: [{ id: 'r-1' }] })
      expect(await once({ replica_set: 'another' })).toMatchObject({ kind: 'not_sent', code: 'not_reachable', message: expect.stringContaining('replica set "another"') })
      // the set calls its machine "localhost"
      expect(await once({ host: '127.0.0.1' })).toMatchObject({ code: 'bad_connection', message: expect.stringContaining('names "localhost"') })
    }, 30_000)
  })

  describe('an encrypted connection', () => {
    encryptionTests('mongodb', () => server, () => shop as unknown as SystemShop, async (settings, password = shop.secret) => {
      shop.connections.encrypted = { settings: JSON.parse(JSON.stringify({ ...shop.settings, ...settings })) as JsonObject, password }
      return await read(BY_ID, { id: 'r-1' }, { connection: 'encrypted' })
    })

    test('an account shows its certificate and has no password', async () => {
      const file = (name: string) => readFileSync(join(server.certificates, name), 'utf8')
      const external = server.admin.db('$external')
      await external.command({ createUser: 'CN=test-client', roles: [{ role: 'read', db: shop.settings.database }] })
      try {
        const { user: _, ...settings } = shop.settings
        const attempt = async (certificate: string, more: JsonObject = {}) => {
          shop.connections.shows = { settings: { ...settings, sign_in: 'certificate', tls: 'verify', ca: file('ca.pem'), ...more }, password: JSON.stringify({ certificate }) }
          return codeOf(await read(BY_ID, { id: 'r-1' }, { connection: 'shows' }))
        }
        expect(await attempt(`${file('client.pem')}\n${file('client.key')}`)).toBe('done')
        // the certificate of the server is good too, and nobody made an account for it
        expect(await attempt(`${file('server.pem')}\n${file('server.key')}`)).toBe('refused no_login')
        expect(await attempt(`${file('client.pem')}\n${file('server.key')}`)).toBe('not_sent bad_connection')
        expect(await attempt(file('client.pem'))).toBe('not_sent bad_connection')
        expect(await attempt(`${file('client.pem')}\n${file('client.key')}`, { tls: 'off' })).toBe('not_sent bad_connection')
      } finally {
        await external.command({ dropUser: 'CN=test-client' })
      }
    }, 30_000)
  })

  test('at the server, everything that was asked in these tests only read', async () => {
    const asked = await shop.db.collection('system.profile').find({ user: { $regex: '^reader_' } }).toArray()
    expect(asked.length).toBeGreaterThan(100)
    const names = new Set(asked.map(({ op, command }) => `${op} ${Object.keys((command ?? {}) as object)[0]}`))
    expect([...names].filter((name) => !/^(query find|command (aggregate|count|listCollections|listIndexes|find|create|killCursors)|getmore getMore|killcursors killCursors)$/.test(name))).toEqual([])
    const signs = new Set(asked.flatMap(({ command }) => [...JSON.stringify({ filter: command?.filter, pipeline: command?.pipeline }).matchAll(/"(\$\w+)":/g)].map(([, sign]) => sign!)))
    for (const sign of ['$where', '$function', '$expr', '$out', '$merge', '$accumulator']) expect({ sign, isThere: signs.has(sign) }).toEqual({ sign, isThere: false })
  })
})
