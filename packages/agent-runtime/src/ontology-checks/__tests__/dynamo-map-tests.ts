/** What the business map gets from a DynamoDB: the reader and the drafts, the checks and the watch. A table says its keys and nothing else, so the rest is in the documents that were looked at. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type FakeDynamo, readsOnly, startDynamo } from '../../../../../infra/dev/fake-warehouses/dynamodb.ts'
import { checkMap, ONLY_FIXED_READS } from '@nexgile/agent-ontology/checks'
import { EMPTY_MAP } from '@nexgile/agent-ontology/entry'
import { changesFor, databaseEvidence, type DatabaseNeed } from '@nexgile/agent-ontology/evidence'
import { draftFromDatabase, placeDrafts, shapeOf, type TableDescription } from '@nexgile/agent-ontology/from-sql'
import { type DynamoShop, exact, openDynamoShop } from '../../connectors/sql/__tests__/dynamo-world.ts'
import { openedOver } from '../../connectors/sql/__tests__/warehouses-world.ts'
import { callOf, rows as rowsOf } from '../../connectors/sql/__tests__/world.ts'
import type { JsonObject } from '../../contracts/index.ts'
import type { OpenedDatabase } from '../../sql-reader/index.ts'

const TODAY = '2027-03-31'
const REGION = 'eu-central-1'

export function dynamoMapTests(name: string, start: () => Promise<{ behind?: string; stop(): Promise<void> }>): void {
  describe(name, () => {
    let server: Awaited<ReturnType<typeof start>>
    let fake: FakeDynamo
    let shop: DynamoShop
    let opened: OpenedDatabase
    const names = ['customers', 'orders', 'tickets', 'visits']
    const at = (table: string) => ({ schema: REGION, name: shop.t(table) })
    const all = (table: string, ...columns: string[]) => ({ ...at(table), columns })
    const described = async (...some: string[]): Promise<TableDescription[]> => (await opened.reader.describe(some.map(at))).tables

    beforeAll(async () => {
      server = await start()
      fake = await startDynamo({ ...(server.behind !== undefined && { behind: server.behind }) })
      shop = await openDynamoShop(fake)
      for (const table of ['orders', 'tickets', 'countries']) await fake.run('DeleteTable', { TableName: shop.t(table) })
      await shop.make('customers', { key: 'customer_no S' }, Array.from({ length: 120 }, (_, n) => ({
        customer_no: `C-${1001 + n}`, name: `Customer ${n}`, since: new Date(Date.UTC(2026, n % 12, 1 + (n % 28))).toISOString(), credit_limit: exact(`${n}.50`),
        ...(n % 3 > 0 && { address: { city: n % 2 ? 'Köln' : 'Wien', zip: String(10_000 + n) } }), ...(n === 119 && { note: 'the only one' }),
      })))
      await shop.make('orders', { key: 'customer_no S, order_no S', global: { by_state: { key: 'state S, placed_at S' } } }, Array.from({ length: 300 }, (_, n) => ({
        order_no: `O-${5001 + n}`, customer_no: `C-${1001 + (n % 110)}`, state: ['open', 'shipped', 'closed'][n % 3], total: exact(`${n}.10`), placed_at: new Date(Date.UTC(2027, 2, 1 + (n % 28), 10)).toISOString(), lines: [{ sku: `P-${n % 7}`, count: 1 + (n % 3) }],
      })))
      await shop.make('tickets', { key: 'id N' }, Array.from({ length: 60 }, (_, n) => ({ id: n, customer_no: `C-${1001 + n * 2}`, title: `Ticket ${n}`, open: n % 2 === 0, minutes: n })))
      await shop.make('visits', { key: 'place S, at N' }, [{ place: 'shop', at: 1, with: 'Mia' }, { place: 'phone', at: 2 }])
      await shop.make('secrets', { key: 'id S' }, [{ id: 'x' }])
      const own = shop.login('map', readsOnly(...names.map(shop.t)))
      shop.connections.warehouse = own
      opened = openedOver(own)
    }, 200_000)
    afterAll(async () => {
      await opened?.close()
      await shop?.close()
      await fake?.close()
      await server?.stop()
    }, 60_000)

    test('the reader lists the tables with their documents, and a table that the account may not read without its fields', async () => {
      expect(await opened.reader.account()).toEqual({ name: '', tooMuch: [] })
      const writes = openedOver(shop.login('map-writes', [{ actions: ['*'] }]))
      expect((await writes.reader.account()).tooMuch).toEqual([expect.stringContaining('PutItem on every table')])
      await writes.close()
      expect((await opened.reader.list()).filter(({ name: own }) => own.startsWith(shop.t('')))).toMatchObject([
        { ...at('customers'), kind: 'table', readable: true, rows: { count: 120, how: 'statistics' }, comment: 'Its documents are found by "customer_no".' }, { ...at('orders'), rows: { count: 300 } }, { ...at('secrets'), readable: false, columns: 0 }, { ...at('tickets'), rows: { count: 60 } }, { ...at('visits'), rows: { count: 2 } },
      ])
      expect(await opened.reader.find([[shop.t('tickets')], [REGION, shop.t('tickets')], ['nothing'], [shop.t('secrets')]])).toEqual([{ ...at('tickets'), readable: true }, { ...at('tickets'), readable: true }, { schema: REGION, name: 'nothing', readable: false }, { ...at('secrets'), readable: false }])
    }, 30_000)

    test('describes the fields of a table, those inside of others, its key and what it is found by', async () => {
      const [customers, orders] = await described('customers', 'orders')
      const kinds = (table: TableDescription) => Object.fromEntries(table.columns.map(({ name: own, kind }) => [own, kind]))
      expect(kinds(customers!)).toEqual({ customer_no: 'text', name: 'text', since: 'text', credit_limit: 'decimal', 'address.city': 'text', 'address.zip': 'text', note: 'text' })
      expect(customers).toMatchObject({ primaryKey: ['customer_no'], uniqueKeys: [], foreignKeys: [] })
      expect(orders).toMatchObject({ primaryKey: ['customer_no', 'order_no'], comment: 'Its documents are found by "customer_no" and then "order_no". By the index by_state they are found by "state" and then "placed_at".' })
      const column = (own: string) => orders!.columns.find((one) => one.name === own)
      expect([column('customer_no')!.nullable, column('placed_at')!.nullable, column('total')!.nullable]).toEqual([false, true, true])
      expect((await opened.reader.describe([at('never')])).tables.filter(({ columns }) => columns.length > 0)).toEqual([])
    })

    test('compares values by a key, and finds keys and examples', async () => {
      const { reader } = opened
      expect(await reader.matches({ from: all('orders', 'customer_no'), to: all('customers', 'customer_no') })).toEqual({ values: 110, found: 110, all: true, telling: 110 })
      // a field that is in no key is looked for in the whole of a small table
      expect(await reader.matches({ from: all('customers', 'customer_no'), to: all('tickets', 'customer_no') })).toMatchObject({ values: 120, found: 60 })
      expect(await reader.isKey(all('customers', 'customer_no'))).toEqual({ rows: 120, different: 120, empty: 0, all: true })
      expect(await reader.isKey(all('customers', 'note'))).toMatchObject({ rows: 120, empty: 119 })
      expect(await reader.examples(at('orders'), 'state', 5)).toEqual(['closed', 'open', 'shipped'])
      expect(await reader.examples(at('orders'), 'order_no', 5)).toBeNull()
      expect(await reader.search({ from: { ...at('orders'), column: 'customer_no' }, to: [{ ...at('customers'), column: 'customer_no' }, { ...at('customers'), column: 'name' }] })).toMatchObject({ values: 20, found: [20, 0] })
    })

    test('of a large table it looks at a part, says so, and goes no further', async () => {
      await shop.make('visits-large', { key: 'id N' }, Array.from({ length: 6_000 }, (_, id) => ({ id, blob: 'x'.repeat(2_000), other: `N-${id}` })))
      const wide = openedOver(shop.login('wide', readsOnly('*')))
      try {
        const from = fake.asked.length
        const key = await wide.reader.isKey(all('visits-large', 'id'))
        expect([key!.all, key!.rows > 1_000, key!.different === key!.rows]).toEqual([false, true, true])
        // whether a value is nowhere needs all of them, and that is too much
        expect(await wide.reader.matches({ from: all('visits-large', 'other'), to: all('visits-large', 'other') })).toBeNull()
        const matches = await wide.reader.matches({ from: all('visits-large', 'id'), to: all('visits-large', 'id') })
        expect([matches!.values > 100, matches!.found]).toEqual([true, matches!.values])
        expect(fake.asked.slice(from).filter(({ operation }) => operation === 'Scan').length).toBeLessThan(25)
      } finally {
        await wide.close()
        await fake.run('DeleteTable', { TableName: shop.t('visits-large') })
      }
    }, 60_000)

    test('a draft has the objects and the links, an agent reads each object with its shape, and the checks say how the links hold', async () => {
      const listed = (await opened.reader.list()).filter(({ name: own }) => names.map(shop.t).includes(own))
      const drafts = await draftFromDatabase({ reader: opened.reader, tables: listed })
      expect(drafts.leftOut).toEqual([])
      expect(drafts.links.map(({ from, to }) => `${from.name}.${from.columns.join()} = ${to.name}.${to.columns.join()}`.replaceAll(shop.t(''), '')).toSorted()).toEqual(['orders.customer_no = customers.customer_no', 'tickets.customer_no = customers.customer_no'])
      const { map } = await placeDrafts(EMPTY_MAP, opened.reader, drafts, { kind: 'program', name: 'from-sql' }, `${TODAY}T00:00:00Z`)
      expect(map.entries.filter(({ kind }) => kind === 'object')).toHaveLength(names.length)
      for (const [index, table] of (await described(...names)).entries()) {
        const shapes = table.columns.flatMap((column, n) => { const shape = shapeOf(column); return shape === null ? [] : [[`f${n}`, column.name, shape as unknown as JsonObject] as const] })
        const operation = { table: `${REGION}.${table.name}`, columns: Object.fromEntries(shapes.map(([field, own]) => [field, own])), order: [{ column: table.primaryKey![0]!, direction: 'up' }], limit: 500, whole_table: true } as JsonObject
        const outcome = await shop.connector.read(callOf(operation, {}, { outputSchema: rowsOf(Object.fromEntries(shapes.map(([field, , shape]) => [field, shape]))) }))
        expect({ table: names[index], kind: outcome.kind, rows: outcome.kind === 'done' ? (outcome.output as unknown[]).length : outcome.message }).toEqual({ table: names[index], kind: 'done', rows: [120, 300, 60, 2][index]! })
      }
      const looks = await checkMap({ map, databases: new Map([['made-up', opened]]), today: TODAY })
      expect(looks.size).toBeGreaterThan(names.length)
      expect([...looks].flatMap(([entry, { results }]) => results.filter(({ outcome }) => outcome !== 'passed').map(({ name: own, outcome, note }) => [entry, own, outcome, note]))).toEqual([])
      // it stays with fixed reads, and an object that agents may ask hears why
      // (found by its table: a part of the made-up database's own name, which is another one each time, can stand in its id)
      const customer = map.entries.find(({ kind, content }) => kind === 'object' && content.table === `${REGION}.${shop.t('customers')}`)!
      const entries = map.entries.map((entry) => (entry === customer ? { ...entry, content: { ...entry.content, questions: { connection: 'made-up', rows: [{ role: '*', show: 'all' }] } } } : entry)) as typeof map.entries
      expect(entries).not.toEqual(map.entries)
      const asked = await checkMap({ map: { ...map, entries }, databases: new Map([['made-up', opened]]), today: TODAY })
      expect([...asked].flatMap(([entry, { results }]) => results.filter(({ outcome }) => outcome !== 'passed').map(({ name: own, outcome, note }) => [entry, own, outcome, note]))).toEqual([[`object/${customer.content.id}`, 'query', 'failed', ONLY_FIXED_READS]])
    }, 60_000)

    test('the checks count empty and double values, and documents without a partner', async () => {
      const [customers, orders, tickets] = (await described('customers', 'orders', 'tickets')) as [TableDescription, TableDescription, TableDescription]
      expect(await opened.rows.fill({ table: customers, columns: ['customer_no', 'address.city', 'note'], times: ['since'], today: TODAY })).toMatchObject({ ok: true, value: { rows: 120, all: true, empty: [0, 40, 119] } })
      expect(await opened.rows.twice({ table: orders, columns: ['customer_no'], show: ['order_no'] })).toMatchObject({ ok: true, value: { rows: 300, all: true, empty: 0 } })
      expect(await opened.rows.partners({ from: { table: customers, columns: ['customer_no'] }, to: { table: tickets, columns: ['customer_no'] }, show: ['customer_no'] })).toMatchObject({ ok: true, value: { rows: 120, found: 60, several: 0, all: true } })
      expect(await opened.rows.partners({ from: { table: customers, columns: ['customer_no'] }, to: { table: orders, columns: ['customer_no'] }, show: ['customer_no'] })).toMatchObject({ ok: true, value: { rows: 120, found: 110, several: 110, all: true } })
    })

    test('the watch asks the owner about a field that no document has any more, and stops an entry only when the table is gone', async () => {
      const need: DatabaseNeed = { kind: 'database', ref: 'warehouse', query: null, tables: [{ table: `${REGION}.${shop.t('visits')}`, columns: [{ name: 'place' }, { name: 'with' }], key: ['place', 'at'] }] }
      const look = async () => {
        const seen = await shop.connector.look('sales', 'warehouse', { needs: [need], queries: [] })
        if (!seen.ok) throw new Error(seen.message)
        const found = databaseEvidence(need, seen.now, 'object/visit')
        if (!found.ok) throw new Error(found.why)
        return found.evidence
      }
      const before = await look()
      expect(changesFor(null, before)).toEqual([])
      expect(changesFor(before.facts, await look())).toEqual([])
      const place = need.tables[0]!.table
      await shop.put('visits', { place: 'shop', at: 1, by: 'Mia' })
      expect(changesFor(before.facts, await look())).toMatchObject([{ effect: 'maybe', code: 'gone', place: `${place}.with` }])
      await shop.put('visits', { place: 'shop', at: 1, with: 7 })
      expect(changesFor(before.facts, await look())).toMatchObject([{ effect: 'maybe', code: 'other_sort', place: `${place}.with` }])
      await fake.run('DeleteTable', { TableName: shop.t('visits') })
      expect(changesFor(before.facts, await look())).toMatchObject([{ effect: 'broken', code: 'gone', place, isWhole: true }])
    }, 30_000)
  })
}
