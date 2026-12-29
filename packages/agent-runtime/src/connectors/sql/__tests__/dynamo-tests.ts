/**
 * What the connector does on a DynamoDB. The questions are those of `system-tests.ts` and `mongodb.container.ts`, and those that only a database with keys
 * brings. `dynamodb.integration.ts` asks a made-up one, and `dynamodb.container.ts` the program of AWS for a developer's machine.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { readsOnly, startDynamo, type DynamoKey, type FakeDynamo } from '../../../../../../infra/dev/fake-warehouses/dynamodb.ts'
import type { JsonObject, ToolCall, ToolOutcome } from '../../../contracts/index.ts'
import { connectorTests } from '../../../testing/index.ts'
import { startProxy } from '../../../testing/proxy.ts'
import { createSqlConnector, SqlSettingsSchema } from '../index.ts'
import { secretOf as readSecret } from '../secret.ts'
import { systemOf } from '../systems.ts'
import { ATTACKS } from './attacks.ts'
import { type DynamoShop, exact, itemOf, openDynamoShop, raw, secretOf, tableBody } from './dynamo-world.ts'
import { encryptionTests } from './encrypted.ts'
import { expectFoundAgain } from './found-again.ts'
import { expectReadsLikeAList, madeRows } from './random-reads.ts'
import { codeOf, idsOf } from './system-tests.ts'
import type { SystemShop } from './systems-world.ts'
import { AROUND, callOf, rows } from './world.ts'

const text = { type: 'string' }
const NATURAL: Partial<ToolCall> = { outputSchema: null }
const [mia, ben] = ['mia@acme.test', 'ben@acme.test']
const NORTH: JsonObject = { column: 'shop', is: 'equals', value: 'north' }

export function dynamoTests(name: string, start: () => Promise<{ behind?: string; stop(): Promise<void> }>): void {
  let server: Awaited<ReturnType<typeof start>>
  const open: FakeDynamo[] = []
  const startFake = async (): Promise<FakeDynamo> => {
    const fake = await startDynamo({ ...(server.behind !== undefined && { behind: server.behind }) })
    open.push(fake)
    return fake
  }
  beforeAll(async () => {
    server = await start()
  }, 120_000)
  afterAll(async () => {
    for (const fake of open) await fake.close()
    await server?.stop()
  }, 30_000)

  describe(`the tests of every connector, with a proxy before ${name}`, () => {
    connectorTests(async () => {
      const shop = await openDynamoShop(await startFake())
      await shop.make('people', { key: 'id S' }, [{ id: 'r-1', name: 'Ada ✓ 你好', internal: 'secret' }])
      const people = shop.t('people')
      const proxy = await startProxy({ host: '127.0.0.1', port: shop.settings.port! }, Buffer.from('"RequestItems"'), true)
      shop.connections.people = { settings: { ...shop.settings, port: proxy.port }, password: shop.secret }
      const read = (id: string) => callOf({ table: people, columns: { id: 'id', name: 'name', internal: 'internal' }, where: [{ column: 'id', is: 'equals', value: '${input.id}' }], limit: 5 }, { id }, { connection: 'people', outputSchema: { type: 'object', properties: { id: text, name: text }, required: ['id', 'name'] } })
      // what the account may do is known, and no line is open yet
      expect((await shop.connector.look('sales', 'people', { needs: [], queries: [] })).ok).toBe(true)
      return {
        connector: shop.connector,
        read,
        write: null,
        knowsKeys: false,
        foreignOperation: { method: 'GET', path: '/people' },
        records: async () => (await shop.all('people')).map(({ id }) => id!.S!),
        calls: () => Promise.resolve(proxy.reads()),
        fault: (kind) => proxy.fault(kind),
        secret: shop.key.secretAccessKey,
        async close() {
          await proxy.close()
          await shop.close()
        },
      }
    })
  })

  describe(name, () => {
    let shop: DynamoShop
    let fake: FakeDynamo
    beforeAll(async () => {
      fake = await startFake()
      shop = await openDynamoShop(fake)
      await shop.make('many', { key: 'p N, at N' }, Array.from({ length: 1_500 }, (_, at) => ({ p: 1, at, long: 'x'.repeat(1_500) })))
    }, 60_000)
    afterEach(() => {
      fake.settle()
      Object.assign(fake.most, { pageBytes: 1_048_576, keys: 100 })
      fake.waits.ms = 0
    })
    afterAll(() => shop?.close(), 30_000)
    const t = (table: string) => shop.t(table)
    const read = (...call: Parameters<typeof callOf>): Promise<ToolOutcome> => shop.connector.read(callOf(...call))
    const BY_ID = (): JsonObject => ({ table: t('orders'), columns: { id: 'id' }, where: [NORTH, { column: 'id', is: 'equals', value: '${input.id}' }], limit: 10 })
    const table = (more: JsonObject): JsonObject => ({ table: t('orders'), columns: { id: 'id' }, order: [{ column: 'id', direction: 'up' }], limit: 10, where: [NORTH], ...more })
    const where = async (column: string, is: string, value?: unknown, input: JsonObject = {}, connection = 'warehouse') => idsOf(await read(table({ where: [NORTH, { column, is, ...(value !== undefined && { value: value as string }) }] }), input, { ...NATURAL, connection }))
    /** The operations that reads need, without the ones that look at the account and the table. */
    const during = async (work: () => Promise<unknown>) => {
      const from = fake.asked.length
      await work()
      return fake.asked.slice(from).filter(({ operation }) => ['Query', 'Scan', 'BatchGetItem'].includes(operation))
    }

    describe('a read', () => {
      test('any conditions, orders, limits and names of fields give what a plain list gives, through a whole table and by keys and indexes', async () => {
        const { rows: made } = madeRows(1)
        // an empty one stands there with nothing in it, or does not stand there at all
        const documents = made.map((row, at) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null || at % 2 === 0)))
        await shop.make('made', { key: 'id N' }, documents)
        const seeds = Array.from({ length: 300 }, (_, seed) => seed)
        await expectReadsLikeAList(shop.connector, t('made'), made, seeds, { whole_table: true })
        // a part of a key is there in every document that the index has
        const there = made.map((row) => Object.fromEntries(Object.entries(row).filter(([name, value]) => value !== null && (name !== 'c0' || value !== ''))))
        await shop.make('made_keys', { key: 'id N', global: { by_c1: { key: 'c1 S, n N' }, by_n: { key: 'n N', only: ['c1'] }, by_day: { key: 'day S, id N', only: [] }, by_c0: { key: 'c0 S', only: [] }, by_net: { key: 'net N, c0 S' } } }, there)
        const asked = await during(() => expectReadsLikeAList(shop.connector, t('made_keys'), made.map((row) => ({ ...row, c0: row.c0 === '' ? null : row.c0! })), [...seeds, ...seeds.map((seed) => seed + 300)].map((seed) => seed + 1_000), { whole_table: true }))
        const ways = new Map<string, number>()
        for (const { operation, body } of asked) { const way = body.IndexName === undefined ? operation : String(body.IndexName); ways.set(way, (ways.get(way) ?? 0) + 1) }
        for (const way of ['Scan', 'BatchGetItem', 'by_c1', 'by_n', 'by_day', 'by_c0', 'by_net']) expect({ way, isUsed: (ways.get(way) ?? 0) >= 3 }).toEqual({ way, isUsed: true })
      }, 120_000)

      test('small pages and a list of keys that comes in parts give the same', async () => {
        const { rows: made } = madeRows(1)
        Object.assign(fake.most, { pageBytes: 400, keys: 3 })
        await expectReadsLikeAList(shop.connector, t('made'), made, Array.from({ length: 60 }, (_, seed) => seed + 5_000), { whole_table: true })
      }, 60_000)

      test('what a read gave is found again in every way to compare, for every sort of value, beside a key and in one', async () => {
        const reader = shop.login('again', readsOnly('shop.again_*'))
        shop.connections.again = reader
        const types = {
          text: ['a', 'Ä', '0049', '49', '4.0', '2027-07-01', '2027-07-01T10:00:00Z', 'true', '{"$gt": ""}', 'x y', '\u{1F9FE}', '\uFFFD'],
          number: ['0', '-7', '2147483647', '9007199254740993', '-9223372036854775808', '0.1', '0.30000000000000004', '12345678901234567890123456789012345678', '-0.000001', '1E+3', '1E-20', '-2.5'], bool: ['true', 'false'],
        }
        const valueOf = (type: string, value: string) => (type === 'number' ? exact(value) : type === 'bool' ? value === 'true' : value)
        const made: string[] = []
        const make = (key: (type: string) => Parameters<typeof tableBody>[1]) => async (TableName: string, { type, values }: { type: string; values: string[] }) => {
          if (made.includes(TableName)) await fake.run('DeleteTable', { TableName })
          await fake.run('CreateTable', tableBody(TableName, key(type)))
          made.push(TableName)
          while (((await fake.run('DescribeTable', { TableName })).Table as { TableStatus: string }).TableStatus !== 'ACTIVE') await Bun.sleep(20)
          for (const [id, value] of values.entries()) await fake.run('PutItem', { TableName, Item: itemOf({ p: 1, id, v: valueOf(type, value) }) })
        }
        const { bool: _, ...sorted } = types
        await expectFoundAgain(shop.connector, ['again'], types, make(() => ({ key: 'id N' })), { whole_table: true })
        const asked = await during(() => expectFoundAgain(shop.connector, ['again'], sorted, make((type) => ({ key: 'id N', global: { by_v: { key: `v ${type === 'number' ? 'N' : 'S'}, id N` } } })), { whole_table: true }))
        expect(asked.filter(({ body }) => body.IndexName === 'by_v').length).toBeGreaterThan(40)
      }, 60_000)

      test('gives the values as the output names them, and what has the name of its region before it', async () => {
        const outcome = await read(table({ table: `eu-central-1.${t('orders')}`, columns: { id: 'id', amount: 'amount', isOpen: 'open', lines: 'lines', country: 'country' } }), {}, { outputSchema: rows({ id: text, amount: { type: 'string', format: 'decimal' }, isOpen: { type: 'boolean' }, lines: { type: 'integer' }, country: text }) })
        expect(outcome).toMatchObject({ kind: 'done', more: false, notes: [], output: [
          { id: 'r-1', amount: '120', isOpen: true, lines: 2, country: 'DE' },
          { id: 'r-2', amount: '80.1', isOpen: false, lines: 1, country: 'AT' },
          { id: 'r-3', amount: '5000.01', isOpen: true, lines: 7, country: 'DE' },
        ] })
      })

      test('a document that has other fields than its neighbour', async () => {
        const outcome = await read(table({ columns: { id: 'id', gift: 'gift', city: 'ship_to.city', lat: 'ship_to.geo.lat', where: 'ship_to', skus: 'positions.sku', first: 'positions.0.sku', all: 'positions' } }), {}, NATURAL)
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
        expect(await read(table({ columns: { id: 'id', x: 'amuont' } }), {}, NATURAL)).toMatchObject({ kind: 'done', notes: [expect.stringContaining('"amuont"')] })
        expect(await read(table({ where: [NORTH, { column: 'contry', is: 'equals', value: 'DE' }] }), {}, NATURAL)).toMatchObject({ kind: 'done', output: [], notes: [expect.stringContaining('has the field "contry"')] })
        expect(await read(table({ where: [NORTH, { column: 'country', is: 'equals', value: 'FR' }] }), {}, NATURAL)).toMatchObject({ kind: 'done', output: [], notes: [] })
      })

      test('a field with a number in one document and a text in another: a value finds each of them, and only like is compared with like', async () => {
        await shop.make('mixed', { key: 'id N' }, [{ id: 1, v: 7 }, { id: 2, v: '7' }, { id: 3, v: exact('7.0') }, { id: 4, v: 'seven' }, { id: 5, v: [7, 8] }, { id: 6, v: { v: 7 } }, { id: 7 }, { id: 8, v: raw({ NS: ['7', '9'] }) }, { id: 9, v: raw({ SS: ['7', 'x'] }) }, { id: 10, v: raw({ B: 'Nw==' }) }])
        const of = async (is: string, value?: string | number) => idsOf(await read({ table: t('mixed'), columns: { id: 'id' }, where: [{ column: 'v', is, ...(value !== undefined && { value }) }], order: [{ column: 'id', direction: 'up' }], limit: 20, whole_table: true }, {}, NATURAL))
        // a list or a set has the value when one of its items is it
        for (const value of [7, '7']) expect(await of('equals', value)).toEqual([1, 2, 3, 5, 8, 9])
        expect(await of('more', 6)).toEqual([1, 2, 3, 4, 5, 8, 9])
        expect(await of('less', 'z')).toEqual([2, 4, 9])
        expect(await of('begins_with', '7')).toEqual([1, 2, 3, 5, 8, 9])
        expect(await of('is_empty')).toEqual([7])
        expect(await of('not_equals', 7)).toEqual([4, 6, 7, 10])
      })

      test('numbers of 38 digits keep every digit, and are compared with every digit', async () => {
        const [large, next, small] = ['12345678901234567890123456789012345678', '12345678901234567890123456789012345679', '0.12345678901234567890123456789012345678']
        await shop.make('wide', { key: 'id N', global: { by_n: { key: 'n N' } } }, [{ id: 1, n: exact(large) }, { id: 2, n: exact(next) }, { id: 3, n: exact(small) }, { id: 4, n: exact('-99999999999999999999999999999999999999') }, { id: 5, n: exact('1E+125') }, { id: 6, n: exact('1E-130') }])
        const of = async (is: string, value: string, order: JsonObject[] = [{ column: 'id', direction: 'up' }]) => idsOf(await read({ table: t('wide'), columns: { id: 'id', n: 'n' }, where: [{ column: 'n', is, value }], order, limit: 10, whole_table: true }, {}, NATURAL))
        for (const [value, id] of [[large, 1], [next, 2], [small, 3], ['-99999999999999999999999999999999999999', 4]] as const) expect(await of('equals', value)).toEqual([id])
        // one digit more than any number there has
        expect(await of('equals', `${large}.5`)).toEqual([])
        expect(await of('more', large)).toEqual([2, 5])
        expect(await of('at_least', '0')).toEqual([1, 2, 3, 5, 6])
        expect(await of('more', '-1e99', [{ column: 'n', direction: 'down' }])).toEqual([5, 2, 1, 3, 6, 4])
        const all = await read({ table: t('wide'), columns: { n: 'n' }, order: [{ column: 'id', direction: 'up' }], limit: 3, whole_table: true }, {}, { outputSchema: rows({ n: { type: 'string', nullable: true } }) })
        expect(all.kind === 'done' && (all.output as { n: string }[]).map(({ n }) => n)).toEqual([large, next, small])
      })

      test('each way to compare', async () => {
        expect(await where('amount', 'equals', '120')).toEqual(['r-1'])
        expect(await where('amount', 'equals', '120.001')).toEqual([])
        expect(await where('amount', 'less', '120.00')).toEqual(['r-2'])
        expect(await where('amount', 'at_most', 120)).toEqual(['r-1', 'r-2'])
        expect(await where('amount', 'more', 120)).toEqual(['r-3'])
        expect(await where('country', 'not_equals', 'DE')).toEqual(['r-2'])
        expect(await where('price', 'not_equals', 1)).toEqual(['r-1', 'r-3'])
        expect(await where('id', 'one_of', '${input.ids}', { ids: ['r-2', 'a"b', '[]', 'null', '', '$where'] })).toEqual(['r-2'])
        expect(await where('id', 'one_of', '${input.ids}', { ids: Array.from({ length: 500 }, (_, index) => `r-${index}`) })).toEqual(['r-1', 'r-2', 'r-3'])
        expect(await where('lines', 'one_of', [1, 7])).toEqual(['r-2', 'r-3'])
        expect(await where('id', 'one_of', [])).toEqual([])
        expect(await where('id', 'begins_with', 'r-')).toEqual(['r-1', 'r-2', 'r-3'])
        for (const value of ['%', 'r.', '[r]', 'r[-]', '\\r', '^', '|', '.*', '(?i)R']) expect({ value, found: await where('id', 'begins_with', value) }).toEqual({ value, found: [] })
        expect(await where('amount', 'begins_with', '50')).toEqual(['r-3'])
        expect(await where('price', 'is_empty')).toEqual(['r-3'])
        expect(await where('price', 'is_not_empty')).toEqual(['r-1', 'r-2'])
        expect(await where('open', 'equals', false)).toEqual(['r-2'])
        expect(await where('open', 'equals', 'true')).toEqual(['r-1', 'r-3'])
        // letters of another width, with another accent, or capital ones are another value
        for (const value of ['R-1', 'r-\uff11', 'r-1 ']) expect(await where('id', 'equals', value)).toEqual([])
      })

      test('order, limit and whether there is more', async () => {
        expect(await read(table({ order: [{ column: 'country', direction: 'down' }, { column: 'amount', direction: 'down' }], limit: 2 }))).toMatchObject({ kind: 'done', more: true, output: [{ id: 'r-3' }, { id: 'r-1' }], notes: [] })
        expect(await read(table({ limit: 3 }))).toMatchObject({ kind: 'done', more: false, output: [{}, {}, {}] })
        expect(await read(table({ limit: 2 }))).toMatchObject({ kind: 'done', more: true, output: [{}, {}] })
        expect(await read({ table: t('orders'), columns: { id: 'id' }, where: [NORTH], limit: 2 })).toMatchObject({ more: true, notes: [expect.stringContaining('names no order')] })
        for (const direction of ['up', 'down']) {
          const outcome = await read({ table: t('many'), columns: { at: 'at' }, where: [{ column: 'p', is: 'equals', value: 1 }], order: [{ column: 'at', direction }], limit: 1_000 }, {}, NATURAL)
          expect(outcome).toMatchObject({ kind: 'done', more: true, notes: [] })
          expect(outcome.kind === 'done' && (outcome.output as { at: number }[]).map(({ at }) => at)).toEqual(Array.from({ length: 1_000 }, (_, at) => (direction === 'up' ? at : 1_499 - at)))
        }
        // the newest three cost no walk through the others
        const asked = await during(() => read({ table: t('many'), columns: { at: 'at' }, where: [{ column: 'p', is: 'equals', value: 1 }], order: [{ column: 'at', direction: 'down' }], limit: 3 }, {}, NATURAL))
        expect(asked.map(({ operation, body }) => [operation, body.Limit, body.ScanIndexForward])).toEqual([['Query', 4, false]])
      }, 60_000)

      test('0 documents, one, several, and a condition without a value', async () => {
        const one: Partial<ToolCall> = { outputSchema: { type: 'object', properties: { id: text }, required: ['id'] } }
        expect(await read(BY_ID(), { id: 'r-9' })).toMatchObject({ kind: 'done', output: [], more: false })
        expect(await read(BY_ID(), { id: 'r-9' }, one)).toMatchObject({ kind: 'done', output: null })
        expect(await read(BY_ID(), { id: 'r-1' }, one)).toMatchObject({ kind: 'done', output: { id: 'r-1' } })
        expect(codeOf(await read(table({}), {}, one))).toBe('refused several_rows')
        for (const input of [{}, { id: null }, { id: '' }] as JsonObject[]) expect(codeOf(await read(BY_ID(), input))).toBe('refused bad_input')
      })

      test('names of every kind are only names', async () => {
        const names = ['CUSTOMER NO', 'kleine Größe', 'select', 'CamelCase', '1st', 'a-b"', "o'k", '0', '\uff04where', 'constructor', '__proto__', 'length', '#f0', ':v0_0', 'size']
        await shop.make('odd-names_1', { key: 'the key S' }, [{ 'the key': 'one', ...Object.fromEntries(names.map((name, at) => [name, at])) }, { 'the key': 'two', ...Object.fromEntries(names.map((name) => [name, 100])) }].map((one) => Object.assign(one, { __proto__: null })))
        for (const [at, name] of names.entries()) {
          if (name === '__proto__') continue
          const found = await read({ table: t('odd-names_1'), columns: { v: name }, where: [{ column: name, is: 'equals', value: at }, { column: 'the key', is: 'one_of', value: ['one', 'two'] }], order: [{ column: name, direction: 'down' }], limit: 5 }, {}, NATURAL)
          expect({ name, found: found.kind === 'done' ? found.output : found }).toEqual({ name, found: [{ v: at }] })
        }
        // the names of a key stand in another place of the question
        await shop.make('odd-keys', { key: [['CUSTOMER NO S'], ['CamelCase N']] }, [1, 2, 3].map((CamelCase) => ({ 'CUSTOMER NO': 'one', CamelCase })))
        const later: JsonObject[] = [{ column: 'CUSTOMER NO', is: 'equals', value: 'one' }, { column: 'CamelCase', is: 'more', value: 1 }]
        expect(idsOf(await read({ table: t('odd-keys'), columns: { id: 'CamelCase' }, where: later, order: [{ column: 'CamelCase', direction: 'up' }], limit: 5 }, {}, NATURAL))).toEqual([2, 3])
      })
    })

    describe('a key says which documents', () => {
      const costs = async (operation: JsonObject) => {
        let outcome: ToolOutcome | undefined
        const asked = await during(async () => { outcome = await read({ columns: { id: 'id' }, limit: 10, table: t('orders'), order: [{ column: 'id', direction: 'up' }], ...operation }, {}, NATURAL) })
        return { found: idsOf(outcome!), notes: outcome!.kind === 'done' ? outcome!.notes : [], by: asked.map(({ operation: name, body }) => `${name}${body.IndexName === undefined ? '' : ` ${String(body.IndexName)}`}${body.KeyConditionExpression === undefined ? '' : `: ${String(body.KeyConditionExpression)}`}`) }
      }
      test('of a table with two parts, both together, or the first one with a range of the second one', async () => {
        const id = (is: string, value: unknown): JsonObject => ({ column: 'id', is, value: value as string })
        expect(await costs({ where: [NORTH, id('equals', 'r-2')] })).toEqual({ found: ['r-2'], notes: [], by: ['BatchGetItem'] })
        expect(await costs({ where: [{ column: 'shop', is: 'one_of', value: ['north', 'south'] }, id('one_of', ['r-1', 'r-9'])] })).toEqual({ found: ['r-1', 'r-1'], notes: [], by: ['BatchGetItem'] })
        expect(await costs({ where: [NORTH] })).toEqual({ found: ['r-1', 'r-2', 'r-3'], notes: [], by: ['Query: #k0 = :v0_0'] })
        expect(await costs({ where: [NORTH, id('more', 'r-1')] })).toEqual({ found: ['r-2', 'r-3'], notes: [], by: ['Query: #k0 = :v0_0 and #k1 > :v1_0'] })
        // the database knows no range that ends before a value, so the last one is taken away here
        expect(await costs({ where: [NORTH, id('at_least', 'r-1'), id('less', 'r-3'), id('at_most', 'r-7')] })).toEqual({ found: ['r-1', 'r-2'], notes: [], by: ['Query: #k0 = :v0_0 and #k1 between :v1_0 and :v1_1'] })
        expect(await costs({ where: [NORTH, id('begins_with', 'r-')] })).toEqual({ found: ['r-1', 'r-2', 'r-3'], notes: [], by: ['Query: #k0 = :v0_0 and begins_with(#k1, :v1_0)'] })
        // nothing can fit, and nobody is asked
        expect(await costs({ where: [NORTH, id('more', 'r-5'), id('less', 'r-1')] })).toEqual({ found: [], notes: [], by: [] })
        expect(await costs({ where: [NORTH, id('one_of', [])] })).toEqual({ found: [], notes: [], by: [] })
      })
      test('of an index, which can be a moment behind, and which has no document without its fields', async () => {
        const by = (more: JsonObject) => costs({ where: [{ column: 'buyer_mail', is: 'equals', value: mia }], ...more })
        const said = 'Read through the index "by_buyer", which can be a moment behind the table'
        // "r-2" was never placed
        expect(await by({})).toEqual({ found: ['r-1', 'r-1'], notes: [`${said} and has no document without "placed_at".`], by: ['Query by_buyer: #k0 = :v0_0'] })
        expect(await by({ where: [{ column: 'buyer_mail', is: 'equals', value: mia }, { column: 'placed_at', is: 'at_least', value: '2027-07' }] })).toEqual({ found: ['r-1'], notes: [`${said}.`], by: ['Query by_buyer: #k0 = :v0_0 and #k1 >= :v1_0'] })
        // a read that may go through the whole table does so before it leaves one out
        expect(await by({ whole_table: true })).toEqual({ found: ['r-1', 'r-1', 'r-2'], notes: ['Read without a key, so a change of the last moment can be missing.'], by: ['Scan'] })
        expect((await by({ whole_table: true, where: [{ column: 'buyer_mail', is: 'equals', value: mia }, { column: 'placed_at', is: 'is_not_empty' }] })).by).toEqual(['Query by_buyer: #k0 = :v0_0'])
        // the index has only the keys, so the others are fetched
        expect(await by({ columns: { id: 'id', code: 'code' }, order: [{ column: 'placed_at', direction: 'down' }] })).toMatchObject({ found: ['r-1', 'r-1'], by: ['Query by_buyer: #k0 = :v0_0', 'BatchGetItem'] })
        expect(await costs({ where: [{ column: 'country', is: 'equals', value: 'DE' }, { column: 'amount', is: 'more', value: 100 }], order: [{ column: 'amount', direction: 'down' }], columns: { id: 'id', code: 'code' } })).toMatchObject({ found: ['r-3', 'r-1'], by: ['Query by_country: #k0 = :v0_0 and #k1 > :v1_0'] })
        // an index within a partition is as fresh as the table
        expect(await costs({ where: [NORTH, { column: 'amount', is: 'at_most', value: 120 }], columns: { id: 'id', code: 'code' } })).toEqual({ found: ['r-1', 'r-2'], notes: [], by: ['Query by_amount: #k0 = :v0_0 and #k1 <= :v1_0'] })
      })
      test('with several fields in each part of an index', async () => {
        await shop.make('races', { key: 'id S', global: { by_place: { key: [['city S', 'year N'], ['round S', 'lane N']] } } }, [['a', 'Bonn', 2027, 'final', 1], ['b', 'Bonn', 2027, 'final', 2], ['c', 'Bonn', 2027, 'half', 1], ['d', 'Bonn', 2026, 'final', 1]].map(([id, city, year, round, lane]) => ({ id, city, year, round, lane })))
        const by = (...conditions: JsonObject[]) => costs({ table: t('races'), where: [{ column: 'city', is: 'equals', value: 'Bonn' }, ...conditions] })
        const year: JsonObject = { column: 'year', is: 'equals', value: 2027 }
        expect(await by(year)).toMatchObject({ found: ['a', 'b', 'c'], by: ['Query by_place: #k0 = :v0_0 and #k1 = :v1_0'] })
        expect(await by(year, { column: 'round', is: 'equals', value: 'final' }, { column: 'lane', is: 'more', value: 1 })).toMatchObject({ found: ['b'], by: ['Query by_place: #k0 = :v0_0 and #k1 = :v1_0 and #k2 = :v2_0 and #k3 > :v3_0'] })
        // without the first field of the second part, the last one is compared here
        expect(await by(year, { column: 'lane', is: 'equals', value: 1 })).toMatchObject({ found: ['a', 'c'], by: ['Query by_place: #k0 = :v0_0 and #k1 = :v1_0'] })
        expect(await by()).toMatchObject({ found: expect.stringMatching(/^refused needs_key: .*"city" and "year", and then "round" and "lane" \(index by_place\)/) })
      })
      test('a read without one is refused with the keys that there are, and one that says so goes through the whole table', async () => {
        const [refusal] = await Promise.all([read({ table: t('orders'), columns: { id: 'id' }, where: [{ column: 'code', is: 'equals', value: 'C' }], limit: 10 }, {}, NATURAL)])
        expect(refusal).toEqual({ kind: 'refused', code: 'needs_key', message: `DynamoDB finds the documents of "${t('orders')}" by a key, and this read names none. Compare with "equals" or "one_of": "shop", and then "id"; "shop", and then "amount" (index by_amount); "buyer_mail", and then "placed_at" (index by_buyer); "country", and then "amount" (index by_country). A read that may go through the whole table says so with "whole_table: true".` })
        // a range alone, or another field, is no key
        for (const condition of [{ column: 'shop', is: 'more', value: 'a' }, { column: 'id', is: 'equals', value: 'r-1' }, { column: 'shop', is: 'is_not_empty' }] as JsonObject[]) expect((await costs({ where: [condition] })).found).toContain('refused needs_key')
        expect(await during(() => costs({ where: [] }))).toEqual([])
        expect(await costs({ where: [{ column: 'code', is: 'equals', value: 'C' }], whole_table: true })).toEqual({ found: ['r-3'], notes: ['Read without a key, so a change of the last moment can be missing.'], by: ['Scan'] })
        // the word does not make a read with a key longer
        expect((await costs({ where: [NORTH], whole_table: true })).by).toEqual(['Query: #k0 = :v0_0'])
      })
      test('a value of another sort than the key finds nothing, and a number is found however it is written', async () => {
        const by = (value: unknown) => costs({ table: t('tickets'), where: [{ column: 'owner', is: 'equals', value: mia }, { column: 'id', is: 'equals', value: value as string }] })
        for (const value of [2, '2', '2.0']) expect((await by(value)).found).toEqual([2])
        for (const value of ['two', 'true', '0x2', '1e5', '1e999', '1E+200']) expect(await by(value)).toEqual({ found: [], notes: [], by: [] })
        // no number there is as large or as small, and each one is before the first
        for (const [value, count] of [['1E+200', 20], ['1E-200', 0], ['-1E+200', 0]] as const) expect([value, (await costs({ table: t('tickets'), where: [{ column: 'owner', is: 'equals', value: mia }, { column: 'id', is: 'less', value }], limit: 50 })).found]).toEqual([value, Array.from({ length: count }, (_, at) => 2 * at + 2)])
        // longer than a key can be
        expect(await costs({ where: [NORTH, { column: 'id', is: 'equals', value: 'x'.repeat(1_025) }] })).toEqual({ found: [], notes: [], by: [] })
        expect(await costs({ where: [NORTH, { column: 'id', is: 'less', value: 'x'.repeat(1_025) }] })).toMatchObject({ found: ['r-1', 'r-2', 'r-3'] })
        expect(await costs({ where: [NORTH, { column: 'id', is: 'one_of', value: ['r-1', 'r-1', 'r-2'] }] })).toEqual({ found: ['r-1', 'r-2'], notes: [], by: ['BatchGetItem'] })
      })
      test('a thousand keys come in ten calls, and with more of them the second part of a key is compared here', async () => {
        const upTo = (count: number) => Array.from({ length: count }, (_, at) => at)
        const by = (parts: number, count: number) => costs({ table: t('many'), columns: { id: 'at' }, where: [{ column: 'p', is: 'one_of', value: upTo(parts) }, { column: 'at', is: 'one_of', value: upTo(count) }], order: [{ column: 'at', direction: 'up' }], limit: 1_000 })
        expect(await by(2, 500)).toEqual({ found: upTo(500), notes: [], by: upTo(10).map(() => 'BatchGetItem') })
        const { found, by: asked } = await by(3, 500)
        expect([found, [...new Set(asked)]]).toEqual([upTo(500), ['Query: #k0 = :v0_0']])
      }, 30_000)
      test('a read goes through no more than the connection allows, and gives no part of an answer', async () => {
        const all = (settings: JsonObject, more: JsonObject = {}) => {
          shop.connections.small = { settings: { ...shop.settings, ...settings }, password: shop.secret }
          return read({ table: t('many'), columns: { at: 'at' }, order: [{ column: 'at', direction: 'up' }], limit: 5, whole_table: true, ...more }, {}, { ...NATURAL, connection: 'small' })
        }
        expect(await all({ most_megabytes: 1 })).toMatchObject({ kind: 'refused', code: 'too_expensive', message: expect.stringContaining('more than 1 MB') })
        expect(codeOf(await all({ most_megabytes: 5 }))).toBe('done')
        // by a key, also when the rest of the conditions let nothing through
        expect(codeOf(await all({ most_megabytes: 1 }, { where: [{ column: 'p', is: 'equals', value: 1 }, { column: 'long', is: 'equals', value: 'y' }] }))).toBe('refused too_expensive')
        expect(codeOf(await all({ most_megabytes: 1 }, { where: [{ column: 'p', is: 'equals', value: 1 }] }))).toBe('done')
        // the first five in any order are here after one small page
        expect(await during(() => all({ most_megabytes: 1 }, { order: [] }))).toMatchObject([{ operation: 'Scan', body: { Limit: 6 } }])
      }, 30_000)
    })

    describe('nothing can change the question or the data', () => {
      test('a value that is an object is refused, and one that is written like one is a text', async () => {
        for (const id of [{ $gt: '' }, { S: 'r-1' }, { N: '1' }, [{ $gt: '' }], ['r-1']] as JsonObject[string][]) expect({ id, code: codeOf(await read(BY_ID(), { id: id! })) }).toEqual({ id, code: 'refused bad_input' })
        const odd = '{"$gt": ""}'
        await shop.put('orders', { shop: 'north', id: odd })
        try {
          expect(await where('id', 'equals', '${input.id}', { id: odd })).toEqual([odd])
          expect(await where('id', 'one_of', '${input.ids}', { ids: [odd, '{"S": "r-1"}'] })).toEqual([odd])
        } finally {
          await shop.remove('orders', { shop: 'north', id: odd })
        }
        expect(codeOf(await read({ ...BY_ID(), where: [NORTH, { column: 'id', is: 'one_of', value: '${input.ids}' }] }, { ids: ['r-1', { $gt: '' }] }))).toBe('refused bad_input')
      })

      test('more than 30 attacks through a value find exactly this value', async () => {
        for (const id of [...ATTACKS, ':v0_0', '#k0', ':v0_0 or #k0 = :v0_0', 'attribute_exists(id)', "' or '1'='1", '.*', '^r']) expect({ id, found: await where('id', 'equals', '${input.id}', { id }) }).toEqual({ id, found: [] })
        for (const id of ATTACKS.filter((id) => id !== '\u202er-1' && Buffer.byteLength(id) <= 1_024)) {
          await shop.put('orders', { shop: 'north', id })
          expect(idsOf(await read(BY_ID(), { id }))).toEqual([id])
          expect(await where('id', 'at_least', '${input.id}', { id })).toContain(id)
          await shop.remove('orders', { shop: 'north', id })
        }
        const texts = fake.asked.map(({ body }) => String(body.KeyConditionExpression ?? '')).filter(Boolean)
        // nothing of a value or of a name ever stands in one
        expect(texts.filter((one) => !/^(?:(?:#k\d (?:=|<|<=|>|>=) :v\d_0|#k\d between :v\d_0 and :v\d_1|begins_with\(#k\d, :v\d_0\))(?: and |$))+$/.test(one))).toEqual([])
        expect(fake.asked.filter(({ body }) => body.FilterExpression !== undefined)).toEqual([])
      }, 30_000)

      test('a name that is an expression, a table elsewhere and a statement get in at no place of an operation', async () => {
        const before = await shop.all('orders')
        for (const name of ['', 'a..b', 'a\0b', '$where', 'a.$x']) {
          const places: JsonObject[] = [table({ columns: { id: name } }), table({ where: [NORTH, { column: name, is: 'equals', value: 'x' }] }), table({ order: [{ column: name, direction: 'up' }] }), table({ person: { column: name } })]
          for (const operation of places) {
            const code = await read(operation, {}, { ...NATURAL, ...(operation.person !== undefined && { forPerson: mia }) }).then(codeOf, (error: Error) => `rejected ${error.name}`)
            expect({ operation, code }).toEqual({ operation, code: expect.stringMatching(/^(refused no_column|rejected \w+)$/) })
          }
        }
        // each of these is a name and no part of an expression, and nobody has a field that is called so
        for (const name of ['id, shop', '#k0', ':v0_0', 'size(id)', 'attribute_exists(id)', 'id = :v']) expect(await read(table({ where: [NORTH, { column: name, is: 'equals', value: 'x' }] }), {}, NATURAL)).toMatchObject({ kind: 'done', output: [] })
        const elsewhere = ['arn:aws:dynamodb:eu-central-1:999999999999:table/orders', 'nothing', 'orders; drop', `${t('orders')}/index/by_buyer`, '../orders', 'x']
        for (const one of elsewhere) expect({ one, code: await read(table({ table: one }), {}, NATURAL).then(codeOf, () => 'rejected') }).toEqual({ one, code: expect.stringMatching(/^(refused no_(table|access)|rejected)$/) })
        expect(fake.asked.filter(({ body }) => /[:/;]/.test(String(body.TableName)))).toEqual([])
        for (const extra of [{ filter: 'x' }, { statement: 'delete from orders' }, { command: { drop: 'orders' } }] as JsonObject[]) expect(await read(table(extra), {}, NATURAL).then(codeOf, () => 'rejected')).toBe('rejected')
        expect(await read({ query: `delete from "${t('orders')}" where id = 'r-1'`, limit: 1 }, {}, NATURAL).then(codeOf, () => 'rejected')).toMatch(/^(refused \w+|rejected)$/)
        expect(await read({ query: 'select 1 as id', limit: 1 }, {}, NATURAL)).toMatchObject({ kind: 'refused', code: 'no_queries', message: expect.stringContaining('DynamoDB') })
        expect(await shop.connector.write(callOf(BY_ID(), { id: 'r-1' }))).toMatchObject({ kind: 'refused', code: 'read_only' })
        expect(await shop.all('orders')).toEqual(before)
      })

      test('an account that can change something is refused, with the right it has and how to make a better one, and nothing is changed by the look', async () => {
        const before = [await shop.all('orders'), await shop.all('countries')]
        const reads = readsOnly(t('*'))
        const everyTable = (action: string): DynamoKey['may'] => [...reads, { actions: [action] }]
        const oneTable = (action: string): DynamoKey['may'] => [...reads, { actions: [action], on: [t('countries')] }]
        /** What the look at every read finds, and what only the test of the connection does. */
        const roles: Record<string, [atRead: string | null, inTest: string | null, DynamoKey['may']]> = {
          admin: ['PutItem on every table', 'PutItem on every table', [{ actions: ['*'] }]],
          writes: ['PutItem on every table', 'PutItem on every table', everyTable('*Item')],
          deletes: ['DeleteTable on every table', 'DeleteTable on every table', everyTable('DeleteTable')],
          one: [`PutItem on ${t('countries')}`, `PutItem on ${t('countries')}`, oneTable('PutItem')],
          updates: [`UpdateItem on ${t('countries')}`, `UpdateItem on ${t('countries')}`, oneTable('UpdateItem')],
          removes: [`DeleteItem on ${t('countries')}`, `DeleteItem on ${t('countries')}`, oneTable('DeleteItem')],
          others: [null, `PutItem on ${t('orders')}`, [...reads, { actions: ['PutItem'], on: [t('orders')] }]],
          batches: [null, 'BatchWriteItem on every table', everyTable('BatchWriteItem')],
          statements: [null, 'PartiQLDelete on every table', everyTable('PartiQLDelete')],
          makes: [null, `CreateTable on ${t('countries')}`, everyTable('CreateTable')],
          reads: [null, null, reads],
          denied: [null, null, [{ actions: ['*'] }, { actions: ['Put*', 'Update*', 'Delete*', 'Batch*', 'PartiQL*', 'Create*'], isDenied: true }, { actions: ['BatchGetItem'] }].filter(({ actions }) => actions[0] !== 'BatchGetItem').map((one) => (one.isDenied ? { ...one, actions: one.actions.map((action) => (action === 'Batch*' ? 'BatchWrite*' : action)) } : one))],
          only: [null, null, readsOnly(t('countries'))],
        }
        for (const [role, [atRead, inTest, may]] of Object.entries(roles)) {
          shop.connections[role] = shop.login(role, may)
          const outcome = await read({ table: t('countries'), columns: { id: 'code' }, where: [{ column: 'code', is: 'one_of', value: ['AT', 'DE'] }], order: [{ column: 'code', direction: 'up' }], limit: 5 }, {}, { ...NATURAL, connection: role })
          const tested = await shop.connector.test({ areaId: 'sales', connection: role })
          if (atRead === null) expect({ role, found: idsOf(outcome) }).toEqual({ role, found: ['AT', 'DE'] })
          else expect({ role, outcome }).toEqual({ role, outcome: { kind: 'refused', code: 'too_many_rights', message: expect.stringMatching(new RegExp(`${RegExp.escape(atRead)}.*"dynamodb:Query"`, 's')) as unknown as string } })
          if (inTest === null) expect({ role, ...tested }).toMatchObject({ role, ok: true })
          else expect({ role, ok: tested.ok, last: tested.steps.at(-1) }).toEqual({ role, ok: false, last: { question: 'no_write', state: 'no', code: 'too_many_rights', message: expect.stringContaining(inTest) as unknown as string } })
        }
        // the one who may read a single table hears nothing of the others
        expect(codeOf(await read(table({}), {}, { connection: 'only' }))).toBe('refused no_access')
        expect([await shop.all('orders'), await shop.all('countries')]).toEqual(before)
        expect(((await fake.run('ListTables', {})).TableNames as string[]).filter((one) => /nexgile/.test(one))).toEqual([])
      }, 60_000)

      test('the rule that the product tells an administrator is enough for a read, for the test and for the map', async () => {
        const { Statement } = JSON.parse(systemOf(shop.settings).accountForReading(shop.settings)) as { Statement: { Effect: string; Action: string | string[]; Resource: string | string[] }[] }
        const may = Statement.map(({ Action, Resource }) => ({ actions: [Action].flat().map((one) => one.replace('dynamodb:', '')), ...(Resource !== '*' && { on: [Resource].flat().map((one) => one.replace(/^arn:aws:dynamodb:eu-central-1:<number of the account>:table\//, '').replace('<name of the table>', t('orders'))) }) }))
        expect(may).toEqual([{ actions: ['ListTables'] }, { actions: ['DescribeTable', 'BatchGetItem', 'Query', 'Scan'], on: [t('orders'), `${t('orders')}/index/*`] }])
        shop.connections.told = shop.login('told', may)
        for (const operation of [table({}), table({ where: [{ column: 'country', is: 'equals', value: 'AT' }] }), table({ where: [], whole_table: true }), BY_ID()]) expect({ operation, code: codeOf(await read(operation, { id: 'r-1' }, { ...NATURAL, connection: 'told' })) }).toEqual({ operation, code: 'done' })
        expect(await shop.connector.test({ areaId: 'sales', connection: 'told' })).toMatchObject({ ok: true })
        // without the right for the indexes, the answer names the one that is missing
        shop.connections.less = shop.login('less', [{ actions: ['ListTables'] }, { ...may[1]!, on: [t('orders')] }])
        expect(await read(table({ where: [{ column: 'country', is: 'equals', value: 'AT' }] }), {}, { ...NATURAL, connection: 'less' })).toMatchObject({ kind: 'refused', code: 'no_access', message: expect.stringMatching(/"dynamodb:Query".*index "by_country"/) })
        const china = SqlSettingsSchema.parse({ system: 'dynamodb', region: 'cn-north-1' })
        expect([systemOf(china).accountForReading(china), systemOf(china).addressOf!(china)]).toEqual([expect.stringContaining('arn:aws-cn:dynamodb:cn-north-1:'), 'https://dynamodb.cn-north-1.amazonaws.com.cn'])
      }, 30_000)

      test('the test of a connection asks one question after the other, and leaves nothing behind', async () => {
        expect(await shop.connector.test({ areaId: 'sales', connection: 'warehouse' })).toMatchObject({
          ok: true, version: 'DynamoDB',
          steps: [{ question: 'reached', state: 'yes' }, { question: 'certificate', state: 'not_tested' }, { question: 'sign_in', state: 'yes' }, { question: 'can_read', state: 'yes' }, { question: 'no_write', state: 'yes', message: expect.stringContaining('refused to make a table') }],
        })
        const of = async (settings: JsonObject, password = shop.secret) => {
          shop.connections.tested = { settings: { ...shop.settings, ...settings }, password }
          const { ok, steps } = await shop.connector.test({ areaId: 'sales', connection: 'tested' })
          expect(JSON.stringify(steps)).not.toContain(shop.key.secretAccessKey)
          return { ok, steps: steps.map(({ state }) => state).join(' '), code: steps.find(({ state }) => state === 'no')?.code }
        }
        expect(await of({ port: 1 })).toEqual({ ok: false, steps: 'no not_tested not_tested not_tested not_tested', code: 'not_reachable' })
        expect(await of({ host: 'nothing.invalid' })).toEqual({ ok: false, steps: 'no not_tested not_tested not_tested not_tested', code: 'not_reachable' })
        expect(await of({}, secretOf({ ...shop.key, secretAccessKey: 'another' }))).toEqual({ ok: false, steps: 'yes not_tested no not_tested not_tested', code: 'no_login' })
        expect(await of({}, shop.login('nothing', []).password)).toMatchObject({ ok: false, code: 'no_access' })
        expect(((await fake.run('ListTables', {})).TableNames as string[]).filter((one) => /nexgile/.test(one))).toEqual([])
      }, 30_000)

      test('the test finds that a write is possible, and takes away what it made', async () => {
        const everything = shop.login('everything', [{ actions: ['*'] }])
        const settings = SqlSettingsSchema.parse(everything.settings)
        const signal = AbortSignal.timeout(20_000)
        const session = await systemOf(settings).open(settings, readSecret(settings, everything.password), signal, { ...AROUND, kept: new Map() })
        try {
          for (const _ of [1, 2]) expect(await session.tryToWrite('nexgile_write_test_0001', signal)).toBe(true)
          expect(((await fake.run('ListTables', {})).TableNames as string[]).filter((one) => /nexgile/.test(one))).toEqual([])
        } finally {
          session.destroy()
        }
      })
    })

    describe('values', () => {
      test('files, signs of every language, long texts and an answer that is too large', async () => {
        const long = 'ä你🧾x'.repeat(25_000)
        await shop.make('texts', { key: 'id N' }, [{ id: 0, v: '退款 استرداد 🧾 é "\\/\n' }, { id: 1, v: '' }, { id: 2, v: long }, { id: 3, v: null, photo: raw({ B: Buffer.from('file').toString('base64') }) }])
        const all = await read({ table: t('texts'), columns: { v: 'v', photo: 'photo' }, order: [{ column: 'id', direction: 'up' }], limit: 10, whole_table: true }, {}, NATURAL)
        expect(all).toMatchObject({ kind: 'done', notes: [expect.stringContaining('without a key'), expect.stringContaining('"photo"')] })
        expect(all.kind === 'done' && (all.output as { v: unknown }[]).map(({ v }) => v)).toEqual(['退款 استرداد 🧾 é "\\/\n', '', long, null])
        // a document has at most 400 KB
        await shop.make('large', { key: 'id N' }, [])
        for (let id = 0; id < 30; id++) await shop.put('large', { id, v: 'x'.repeat(390_000) })
        const some = (limit: number) => read({ table: t('large'), columns: { v: 'v' }, order: [{ column: 'id', direction: 'up' }], where: [{ column: 'id', is: 'one_of', value: Array.from({ length: 30 }, (_, at) => at) }], limit }, {}, NATURAL)
        expect(codeOf(await some(5))).toBe('done')
        expect(codeOf(await some(30))).toBe('refused too_large')
        expect(codeOf(await read(BY_ID(), { id: 'r-1' }))).toBe('done')
      }, 60_000)

      test('a time is the text that somebody wrote, and a range of it holds the day', async () => {
        shop.connections.berlin = { settings: { ...shop.settings, time_zone: 'Europe/Berlin' }, password: shop.secret }
        const of = async (is: string, value: string) => idsOf(await read(table({ where: [NORTH, { column: 'placed_at', is, value }] }), {}, { ...NATURAL, connection: 'berlin' }))
        expect(await of('equals', '2027-07-01T10:00:00Z')).toEqual(['r-1'])
        expect(await of('begins_with', '2027-07-01')).toEqual(['r-1'])
        expect(await of('at_least', '2027-07-01')).toEqual(['r-1', 'r-3'])
        expect(await of('less', '2027-07-02')).toEqual(['r-1'])
      })
    })

    describe('time', () => {
      test('a slow read ends after 5 seconds, a shorter time of the call and a cancel end it too', async () => {
        expect(codeOf(await read(BY_ID(), { id: 'r-1' }))).toBe('done')
        fake.waits.ms = 8_000
        let begin = Date.now()
        expect(codeOf(await read(BY_ID(), { id: 'r-1' }, { timeoutMs: 60_000 }))).toMatch(/^not_(known|sent) timeout$/)
        expect(Date.now() - begin).toBeWithin(4_500, 7_500)
        begin = Date.now()
        expect(codeOf(await read(BY_ID(), { id: 'r-1' }, { timeoutMs: 700 }))).toMatch(/^not_(known|sent) timeout$/)
        expect(Date.now() - begin).toBeLessThan(2_500)
        const controller = new AbortController()
        const outcome = shop.connector.read(callOf(BY_ID(), { id: 'r-1' }), controller.signal)
        await Bun.sleep(200)
        controller.abort()
        expect(codeOf(await outcome)).toMatch(/^not_(known|sent) canceled$/)
        fake.waits.ms = 0
        expect(codeOf(await read(BY_ID(), { id: 'r-1' }))).toBe('done')
      }, 40_000)

      test('a database that has no more reads for this second, or a bad moment, is asked again', async () => {
        for (const fault of ['too_many', 'unavailable', 'broken'] as const) for (const path of ['DescribeTable', 'BatchGetItem']) {
          fake.order({ fault, times: 2, path })
          expect({ fault, path, code: codeOf(await read(BY_ID(), { id: 'r-1' })) }).toEqual({ fault, path, code: 'done' })
        }
        fake.order({ fault: 'too_many', times: 1_000, path: 'Query' })
        const begin = Date.now()
        expect(await read(table({}), {}, { timeoutMs: 2_000 })).toMatchObject({ kind: expect.stringMatching(/^not_(sent|known)$/), code: expect.stringMatching(/^(busy|timeout|too_many_calls)$/) })
        expect(Date.now() - begin).toBeLessThan(3_500)
      }, 40_000)
    })

    describe('in the name of a person', () => {
      const tickets = (): JsonObject => ({ table: t('tickets'), columns: { id: 'id', owner: 'owner' }, limit: 100 })
      const ownersOf = (outcome: ToolOutcome) => (outcome.kind === 'done' ? [...new Set((outcome.output as { owner: string }[]).map(({ owner }) => owner))] : codeOf(outcome))
      test('a field of the person, and nothing else, says which documents are theirs', async () => {
        const of = async (more: JsonObject, forPerson: string | null) => ownersOf(await read({ ...tickets(), ...more }, {}, { ...NATURAL, forPerson }))
        // the field is the key, so the read needs nothing else
        expect(await of({ person: { column: 'owner' } }, mia)).toEqual([mia])
        expect(await of({ person: { column: 'owner' } }, ben)).toEqual([ben])
        expect(await of({ whole_table: true }, mia)).toBe('refused no_person_rule')
        expect(await of({ person: { column: 'owner' } }, null)).toBe('refused no_person')
        expect(await of({ person: 'row_rules' }, mia)).toBe('refused no_row_rules')
        for (const person of ['\uff4dia@acme.test', 'mia@acme.test\u200b', 'mía@acme.test', '{"$ne": null}']) expect(await of({ person: { column: 'owner' } }, person)).toEqual([])
        // beside a key of somebody else, both hold
        expect(await of({ person: { column: 'owner' }, where: [{ column: 'owner', is: 'equals', value: ben }] }, mia)).toEqual([])
      })
    })

    describe('a database that is not as it was', () => {
      test('a table that is gone, another region, another address', async () => {
        await shop.make('gone', { key: 'id N' }, [{ id: 1 }])
        const gone = (): JsonObject => ({ table: t('gone'), columns: { id: 'id' }, where: [{ column: 'id', is: 'equals', value: 1 }], limit: 1 })
        expect(codeOf(await read(gone(), {}, NATURAL))).toBe('done')
        await fake.run('DeleteTable', { TableName: t('gone') })
        expect(await read(gone(), {}, NATURAL)).toMatchObject({ kind: 'refused', code: 'no_table' })
        const attempt = async (settings: JsonObject, password = shop.secret) => {
          shop.connections.other = { settings: { ...shop.settings, ...settings }, password }
          const outcome = await read(BY_ID(), { id: 'r-1' }, { connection: 'other' })
          expect(JSON.stringify(outcome)).not.toContain(shop.key.secretAccessKey)
          return codeOf(outcome)
        }
        expect(await attempt({ region: 'eu-west-1' })).toBe('refused no_login')
        expect(await attempt({}, secretOf({ ...shop.key, accessKeyId: 'AKIANOBODY' }))).toBe('refused no_login')
        expect(await attempt({}, secretOf({ ...shop.key, secretAccessKey: 'another' }))).toBe('refused no_login')
        expect(await attempt({}, 'not-json')).toBe('not_sent bad_connection')
        expect(await attempt({ port: 1 })).toBe('not_sent not_reachable')
        expect(await attempt({ host: 'nothing.invalid' })).toBe('not_sent not_reachable')
        expect(await attempt({})).toBe('done')
      }, 60_000)

      test('a key that was changed, and a new one that AWS does not know yet', async () => {
        const [before, after] = [shop.login('before', readsOnly(t('*'))), shop.login('after', readsOnly(t('*')))]
        let password = before.password
        const connector = createSqlConnector({ connectionOf: () => Promise.resolve({ settings: shop.settings, password }) })
        const old = { value: after.password, uses: 0, used() { this.uses++ } }
        const both = createSqlConnector({ connectionOf: () => Promise.resolve({ settings: shop.settings, password: secretOf({ ...shop.key, accessKeyId: 'AKIANOTYET' }), old }) })
        const now = async (one = connector) => codeOf(await one.read(callOf(BY_ID(), { id: 'r-1' })))
        try {
          expect(await now()).toBe('done')
          fake.api.keys.splice(fake.api.keys.indexOf(before.key), 1)
          expect(await now()).toBe('refused no_login')
          password = after.password
          expect(await now()).toBe('done')
          expect([await now(both), old.uses]).toEqual(['done', 1])
        } finally {
          connector.close()
          both.close()
        }
      })

      test('the role of the machine, and a role in another account, without a key that somebody keeps', async () => {
        const [gives, own] = [{ ...fake.keyFor(`${t('taken')}`, readsOnly(t('*'))), sessionToken: 'made-up-session' }, fake.keyFor('ourselves', [])]
        fake.api.keys.splice(fake.api.keys.findIndex(({ accessKeyId }) => accessKeyId === gives.accessKeyId), 1)
        const role = 'arn:aws:iam::123456789012:role/reads-orders'
        fake.api.roles.push({ arn: role, externalId: 'x-4711', gives })
        const settings = (external_id: string): JsonObject => ({ ...shop.settings, role, external_id, sts_url: `${fake.url}/sts` })
        shop.connections.taken = { settings: settings('x-4711'), password: secretOf(own) }
        expect(codeOf(await read(BY_ID(), { id: 'r-1' }, { connection: 'taken' }))).toBe('done')
        shop.connections.stranger = { settings: settings('another'), password: secretOf(own) }
        expect(codeOf(await read(BY_ID(), { id: 'r-1' }, { connection: 'stranger' }))).toMatch(/^(not_sent|refused) /)
        const machine = { ...fake.keyFor(t('machine'), readsOnly(t('*'))), sessionToken: 'made-up-session' }
        fake.api.keys.pop()
        fake.api.keys.unshift(machine)
        const names = ['AWS_CONTAINER_CREDENTIALS_FULL_URI', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_PROFILE', 'AWS_ROLE_ARN', 'AWS_WEB_IDENTITY_TOKEN_FILE', 'AWS_SHARED_CREDENTIALS_FILE', 'AWS_CONFIG_FILE'] as const
        const before = names.map((one) => [one, process.env[one]] as const)
        for (const one of names) delete process.env[one]
        Object.assign(process.env, { AWS_CONTAINER_CREDENTIALS_FULL_URI: `${fake.url}/machine`, AWS_SHARED_CREDENTIALS_FILE: '/nowhere', AWS_CONFIG_FILE: '/nowhere' })
        try {
          const { sign_in: _, ...unsaid } = shop.settings
          shop.connections.machine = { settings: unsaid, password: '' }
          expect(codeOf(await read(BY_ID(), { id: 'r-1' }, { connection: 'machine' }))).toBe('done')
          expect(fake.asked.at(-1)).toMatchObject({ role: t('machine'), operation: 'BatchGetItem' })
        } finally {
          for (const [one, value] of before) if (value === undefined) delete process.env[one]; else process.env[one] = value
          fake.api.keys.splice(fake.api.keys.indexOf(machine), 1)
        }
      }, 20_000)
    })

    describe('an encrypted connection', () => {
      encryptionTests('dynamodb', () => ({ host: '127.0.0.1', port: fake.port, certificates: null as never }), () => ({ secret: shop.key.secretAccessKey, reader: shop.key.accessKeyId }) as unknown as SystemShop, async (settings, password = shop.secret) => {
        shop.connections.encrypted = { settings: JSON.parse(JSON.stringify({ ...shop.settings, ...settings })) as JsonObject, password }
        return await read(BY_ID(), { id: 'r-1' }, { connection: 'encrypted' })
      })
    })

    test('everything that was asked in these tests only read, or was refused, or changed nothing', () => {
      const changing = fake.asked.filter(({ operation, role }) => !['ListTables', 'DescribeTable', 'Query', 'Scan', 'BatchGetItem'].includes(operation) && !role.endsWith('-everything'))
      expect(changing.length).toBeGreaterThan(10)
      for (const { operation, body } of changing) {
        const name = String(body.TableName ?? /"([^"]+)"/.exec(String(body.Statement))?.[1] ?? Object.keys((body.RequestItems ?? {}) as object)[0])
        const isHarmless = /^nexgile_/.test(name) || body.ConditionExpression === 'attribute_exists(#k) and attribute_not_exists(#k)' || operation === 'CreateTable'
        expect({ operation, name, isHarmless }).toEqual({ operation, name, isHarmless: true })
      }
    })
  })
}
