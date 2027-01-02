/** What the connector for databases does on a real SQL Server: `bun run test:sqlserver`. The same questions as in `read.integration.ts`. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { databaseEvidence, type DatabaseNeed } from '@nexgile/agent-ontology/evidence'
import { shapeOf } from '@nexgile/agent-ontology/from-sql'
import type { JsonObject, ToolCall, ToolOutcome } from '../../../contracts/index.ts'
import { openDatabase } from '../catalogue.ts'
import { connectorTests } from '../../../testing/index.ts'
import { startProxy } from '../../../testing/proxy.ts'
import { startSqlServer, type TestSqlServer } from '../../../testing/sqlserver.ts'
import { randomFrom } from '../../../testing/random.ts'
import { createSqlConnector, type DatabaseLook, SqlSettingsSchema } from '../index.ts'
import { comparedBy } from '../sqlserver.ts'
import { acrossByChance, besidePostgres, numbersByChance } from './across-by-chance.ts'
import { type AskedShop, askedReadTests } from './asked-read-tests.ts'
import { ATTACKS } from './attacks.ts'
import { contentsFor, contentsTests, describedFor } from './contents-tests.ts'
import { expectFortyReads } from './forty-reads.ts'
import { expectFoundAgain, type TableOfAType } from './found-again.ts'
import { tryMadeChecks } from './made-checks.ts'
import { expectReadsLikeAList, madeRows } from './random-reads.ts'
import { reachTests } from './reach-tests.ts'
import { sourceChangesTests } from './source-changes-tests.ts'
import { estimateOf, expectOwnLine, withSession } from './own-line-tests.ts'
import { openSqlServerShop, type SqlServerShop } from './sqlserver-world.ts'
import { expectSameTables, expectToldBefore, TEXTS } from './told-before.ts'
import { BY_ID, callOf, rows } from './world.ts'

const text = { type: 'string' }
const RECORD: JsonObject = { type: 'object', properties: { id: text, name: text }, required: ['id', 'name'] }
const amount = { type: 'string', format: 'decimal' }
const NATURAL: Partial<ToolCall> = { outputSchema: null }
const query = (text: string, more: JsonObject = {}): JsonObject => ({ query: text, limit: 10, ...more })
const idsOf = (outcome: ToolOutcome): unknown => (outcome.kind === 'done' ? (outcome.output as Array<{ id: unknown }>).map(({ id }) => id) : `${outcome.kind} ${outcome.code}: ${outcome.message}`)
const codeOf = (outcome: ToolOutcome): string => (outcome.kind === 'done' ? 'done' : `${outcome.kind} ${outcome.code}`)

let server: TestSqlServer
beforeAll(async () => {
  server = await startSqlServer()
}, 150_000)
afterAll(() => server?.stop(), 30_000)

const openAsked = async (): Promise<AskedShop> => {
  const shop = await openSqlServerShop(server)
  const q = (name: string) => `[${name}]`
  const t = (table: string) => table.split('.').map(q).join('.')
  return {
    system: 'sqlserver', connector: shop.connector, connections: shop.connections, q, t, run: (statement) => shop.run(statement), grant: (table) => shop.run(`grant select on ${t(table)} to ${shop.reader}`),
    rename: (table, name) => `exec sp_rename '${table}', '${name}'`, close: () => shop.close(),
  }
}
askedReadTests('sqlserver', openAsked)
reachTests('sqlserver', openAsked)
acrossByChance('sqlserver and a PostgreSQL', besidePostgres(openAsked))
acrossByChance('sqlserver and a PostgreSQL, with strange values', besidePostgres(openAsked), { odd: 'plain' })
acrossByChance('sqlserver and a PostgreSQL, with amounts of 14 digits', besidePostgres(openAsked), { odd: 'large' })
acrossByChance('sqlserver and a PostgreSQL, with strange days', besidePostgres(openAsked), { odd: 'days' })
acrossByChance('sqlserver and a PostgreSQL, with wide numbers', besidePostgres(openAsked), { odd: 'wide' })
acrossByChance('sqlserver and a PostgreSQL, with cents and thousands', besidePostgres(openAsked), { isKept: true })
acrossByChance('sqlserver and a PostgreSQL, with an exchange rate in each row', besidePostgres(openAsked), { isRated: true })
acrossByChance('sqlserver and a PostgreSQL, with customers whom only a match knows', besidePostgres(openAsked), { matched: 'erp' })
acrossByChance('sqlserver and a PostgreSQL, with customers who have an old and a new number', besidePostgres(openAsked), { kind: 'moved' })
numbersByChance('sqlserver and a PostgreSQL', besidePostgres(openAsked), { ignoresCase: true })
numbersByChance('sqlserver and a PostgreSQL, with cents and thousands', besidePostgres(openAsked), { ignoresCase: true, isKept: true })

contentsTests('sqlserver', async () => {
  const shop = await openSqlServerShop(server)
  const q = (name: string) => `[${name}]`
  const t = (table: string) => table.split('.').map(q).join('.')
  return { connect: { settings: shop.settings, password: shop.secret }, run: (statement) => shop.run(statement), t, q, grant: (table) => shop.run(`grant select on ${t(table)} to ${shop.reader}`), text: '^varchar\\(100\\)$', database: null, saysViews: false, close: () => shop.close() }
})

sourceChangesTests('SQL Server', async () => {
  const shop = await openSqlServerShop(server)
  const q = (name: string) => `[${name}]`
  const t = (table: string) => table.split('.').map(q).join('.')
  const connect = { settings: shop.settings, password: shop.secret }
  return {
    engine: 'sqlserver', q, t, run: (statement) => shop.run(statement), grant: (table) => shop.run(`grant select on ${t(table)} to ${shop.reader}`), makeSchema: (name) => shop.run(`create schema ${q(name)}`),
    types: { text: 'nvarchar(100)', short: 'char(5)', amount: 'decimal(38, 2)', net: 'decimal(10, 2)', word: 'varchar(10)', wide: 'nvarchar(10)', int: 'int', big: 'bigint', yes: 'bit', day: 'date', local: 'datetime2', moment: 'datetimeoffset', float: 'float', long: 'nvarchar(max)', photo: 'varbinary(max)' },
    retype: (table, column, type) => `alter table ${t(table)} alter column ${q(column)} ${type}`,
    rename: (table, name) => `exec sp_rename '${table}', '${name}'`,
    renameColumn: (table, from, to) => `exec sp_rename N'${table}.${from}', N'${to}', 'COLUMN'`,
    addColumn: (table, column, type) => `alter table ${t(table)} add ${q(column)} ${type}`,
    look: async () => ({ engine: 'sqlserver', tables: (await contentsFor('sqlserver', connect)).tables }),
    describe: (tables) => describedFor('sqlserver', connect, tables),
    close: () => shop.close(),
  }
})

describe('the tests of every connector, with a proxy before the server', () => {
  connectorTests(async () => {
    const shop = await openSqlServerShop(server)
    await shop.run(`create table shop.people (id nvarchar(50) primary key, name nvarchar(50), internal varchar(20)); insert into shop.people values ('r-1', N'Ada ✓ 你好', 'secret'); grant select on shop.people to ${shop.reader}`)
    // the server gets its text in UTF-16
    const proxy = await startProxy({ host: shop.settings.host, port: shop.settings.port! }, Buffer.from('for json path', 'utf16le'))
    shop.connections.people = { settings: { ...shop.settings, host: '127.0.0.1', port: proxy.port }, password: shop.secret }
    return {
      connector: shop.connector,
      read: (id) => callOf({ table: 'shop.people', columns: { id: 'id', name: 'name', internal: 'internal' }, where: [{ column: 'id', is: 'equals', value: '${input.id}' }], limit: 5 }, { id }, { connection: 'people', outputSchema: RECORD }),
      write: null,
      knowsKeys: false,
      foreignOperation: { method: 'GET', path: '/people' },
      records: async () => (await shop.run('select id from shop.people order by id')).map(({ id }) => String(id)),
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

describe('SQL Server', () => {
  let shop: SqlServerShop
  beforeAll(async () => {
    shop = await openSqlServerShop(server)
    // types that somebody made of others
    for (const type of ['own_flag from smallint', 'own_time from datetime', 'own_zoned from datetimeoffset', 'own_text from nvarchar(20)', 'own_amount from decimal(10,2)']) await shop.run(`create type dbo.${type}`)
  }, 20_000)
  afterAll(() => shop?.close(), 20_000)
  /** A table with the columns `id`, from 0 on, and `v`. */
  const makeTable = async (name: string, { type, values }: TableOfAType): Promise<void> => {
    await shop.run(`create table ${name} (id int primary key, v ${type}); grant select on ${name} to ${shop.reader}`)
    for (const [id, value] of values.entries()) await shop.run(`insert into ${name} select ${id}, ${type.startsWith('dbo.') ? '@p1' : `cast(@p1 as ${type})`}`, [value])
  }

  const read = (...call: Parameters<typeof callOf>): Promise<ToolOutcome> => shop.connector.read(callOf(...call))
  const table = (more: JsonObject): JsonObject => ({ table: 'shop.orders', columns: { id: 'order_no' }, order: [{ column: 'order_no', direction: 'up' }], limit: 10, ...more })
  const where = async (column: string, is: string, value?: unknown, input: JsonObject = {}, connection = 'warehouse') => idsOf(await read(table({ where: [{ column, is, ...(value !== undefined && { value: value as string }) }] }), input, { connection }))

  test('any conditions, orders, limits and names of fields give what a plain list gives', async () => {
    const { rows: made, values } = madeRows(1)
    await shop.run(`create table shop.made (id int, n int, net decimal(10, 2), c0 varchar(10), c1 nvarchar(10), yes bit, day date, at datetimeoffset); insert into shop.made values ${values}; grant select on shop.made to ${shop.reader}`)
    await expectReadsLikeAList(shop.connector, 'shop.made', made, Array.from({ length: 300 }, (_, seed) => seed))
  }, 60_000)

  test('the same 40 reads as on every other database give the same rows', async () => {
    await expectFortyReads('sqlserver', shop.connector, shop.run, (name) => shop.run(`grant select on ${name} to ${shop.reader}`))
  }, 30_000)

  test('a table that a read finds is there for the look, by whatever name, and one that it does not find is not', async () => {
    const own = await openSqlServerShop(server)
    try {
      await own.run('create user stranger without login')
      for (const schema of ['sales', 'archive', 'hidden authorization stranger']) await own.run(`create schema ${schema}`)
      await own.run(`
        create table sales.deals (id int, name nvarchar(20)); create table archive.deals (id int); create table archive.lone (id int); create table dbo.plain (id int); create table archive.plain (id int); create table sales.[Größen.x] (id int); create table hidden.wages (id int);
        create table sales.offers (id int primary key, a datetime2 generated always as row start, b datetime2 generated always as row end, period for system_time (a, b)) with (system_versioning = on (history_table = sales.offers_before));
        create synonym sales.other_name for archive.deals; create synonym dbo.own_name for sales.deals; create synonym sales.far for master.dbo.spt_values; create synonym sales.leads_nowhere for archive.nothing; create synonym sales.closed for hidden.wages;
        grant select on schema::sales to ${own.reader}; grant select on schema::archive to ${own.reader}; grant select on schema::dbo to ${own.reader}; alter user ${own.reader} with default_schema = sales`)
      const [there, gone] = [{ column: 'id', is: 'there' }, { column: 'id', is: 'gone' }] as const
      const database = own.settings.database
      await expectSameTables(own.connector, {
        'sales.deals': there, 'SALES.Deals': there, plain: there, '"Größen.x"': there, [`${database}.sales.deals`]: there, 'sales.offers': there,
        // in two schemas, and the account looks into this one first
        deals: there,
        // no draft is made of the table with the old rows, or of another name for a table
        'sales.offers_before': there, 'sales.other_name': there, other_name: there, own_name: there, 'sales.far': { column: 'number', is: 'there' },
        'tempdb.sys.objects': { column: 'name', is: 'not known' }, 'INFORMATION_SCHEMA.TABLES': { column: 'TABLE_NAME', is: 'not known' },
        lone: gone, 'sales.nothing': gone, '[sales].[deals]': gone,
        // the name is there, and the table behind it is not
        'sales.leads_nowhere': { column: 'id', is: 'not known', read: 'no_table' }, 'sales.closed': { column: 'id', is: 'not known', read: 'no_access' },
      })
      const broken: DatabaseNeed = { kind: 'database', ref: 'warehouse', tables: [{ table: 'sales.leads_nowhere', isRead: true, columns: [] }], query: null }
      const looked = await own.connector.look('sales', 'warehouse', { needs: [broken], queries: [] })
      expect(looked.ok && databaseEvidence(broken, looked.now, 'It')).toEqual({ ok: false, why: 'Nobody can say what "sales.leads_nowhere" is like. The database cannot read it: something that it uses is not there (5313).' })
      const seen = await own.connector.look('sales', 'warehouse', { needs: [{ kind: 'database', ref: 'warehouse', tables: [{ table: 'own_name', isRead: true, columns: [] }], query: null }], queries: [] })
      expect(seen.ok && seen.now.described.get('dbo.own_name')).toMatchObject({ kind: 'view', columns: [{ name: 'id', kind: 'integer', type: 'int', nullable: true }, { name: 'name', kind: 'text', type: 'nvarchar(20)', maxLength: 20 }], primaryKey: null })
    } finally {
      await own.close()
    }
  }, 30_000)

  describe('what the watch over the business map learns', () => {
    const need = (...tables: DatabaseNeed['tables']): DatabaseNeed => ({ kind: 'database', ref: 'warehouse', tables, query: null })
    const ORDERS = need({ table: 'shop.orders', columns: [{ name: 'order_no' }, { name: 'amount' }, { name: 'shipped_at' }, { name: 'placed_at' }, { name: 'open' }], key: ['order_no'] })
    const look = async (needs: DatabaseNeed[], queries: Record<string, JsonObject> = {}, connection = 'warehouse'): Promise<Extract<DatabaseLook, { ok: true }>> => {
      const seen = await shop.connector.look('sales', connection, { needs, queries: Object.entries(queries).map(([name, operation]) => ({ name, operation })) })
      if (!seen.ok) throw new Error(`${seen.code}: ${seen.message}`)
      return seen
    }

    test('which tables there are, and only those described that somebody needs', async () => {
      const { now } = await look([ORDERS, need({ table: 'countries', columns: [] }), need({ table: 'shop.nothing', columns: [] })])
      expect(now.engine).toBe('sqlserver')
      expect(now.tables.map(({ name }) => name)).toContain('tickets')
      expect([...now.described.keys()].toSorted()).toEqual(['shop.countries', 'shop.orders'])
      expect(databaseEvidence(ORDERS, now, 'object/order')).toMatchObject({ ok: true, evidence: { missing: [], wrong: [], facts: {
        'shop.orders.order_no': { sort: 'text' },
        'shop.orders.amount': { sort: 'decimal' },
        'shop.orders.shipped_at': { sort: 'date-time' },
        'shop.orders.placed_at': { sort: 'date-time' },
        'shop.orders.open': { sort: 'true or false' },
        'shop.orders (order_no)': { says: { unique: 'yes' } },
      } } })
      expect((await look([])).now.tables).toEqual([])
    })

    test('a column that is gone, one of another sort, and a table that the account may not read', async () => {
      await shop.run('create table shop.bills (id int primary key, total decimal(12, 2), day date)')
      const BILLS = need({ table: 'shop.bills', columns: [{ name: 'id' }, { name: 'total' }, { name: 'day' }], key: ['id'] })
      const seen = async () => databaseEvidence(BILLS, (await look([BILLS])).now, 'object/bill')
      const hidden = await seen()
      await shop.run(`grant select on shop.bills to ${shop.reader}`)
      const before = await seen()
      await shop.run("exec sp_rename 'shop.bills.total', 'sum', 'COLUMN'; alter table shop.bills alter column day varchar(20)")
      const after = await seen()
      await shop.run('drop table shop.bills')
      const whole = { ok: true, evidence: { missing: [{ place: 'shop.bills', isWhole: true }], facts: {} } }
      expect({ hidden, before, after, gone: await seen() }).toMatchObject({
        hidden: whole,
        before: { ok: true, evidence: { missing: [], wrong: [], facts: { 'shop.bills.total': { sort: 'decimal' }, 'shop.bills.day': { sort: 'date' } } } },
        after: { ok: true, evidence: { missing: [{ place: 'shop.bills.total', isWhole: false }], wrong: [], facts: { 'shop.bills': { names: { sum: 'decimal' } }, 'shop.bills.day': { sort: 'text' } } } },
        gone: whole,
      })
    })

    test('the columns of a query that a person wrote, which never runs', async () => {
      const { queries } = await look([], {
        sums: query('select country, sum(amount) as total, count(*) as orders, max(shipped_at) as last from shop.orders where country = :country group by country'),
        person: query('select order_no from shop.orders where buyer_mail = :person', { person: 'row_rules' }),
        kinds: query('select weight, [open], due, placed_at, photo, lines from shop.orders'),
      })
      expect(queries.get('sums')).toEqual({ kind: 'columns', columns: [{ name: 'country', kind: 'text', type: 'text' }, { name: 'total', kind: 'decimal', type: 'decimal' }, { name: 'orders', kind: 'integer', type: 'integer' }, { name: 'last', kind: 'moment', type: 'date-time without a zone' }] })
      expect(queries.get('person')).toEqual({ kind: 'columns', columns: [{ name: 'order_no', kind: 'text', type: 'text' }] })
      expect(queries.get('kinds')).toEqual({ kind: 'columns', columns: [{ name: 'weight', kind: 'decimal', type: 'measured number' }, { name: 'open', kind: 'boolean', type: 'boolean' }, { name: 'due', kind: 'date', type: 'date' }, { name: 'placed_at', kind: 'moment', type: 'date-time' }, { name: 'photo', kind: 'binary', type: 'binary' }, { name: 'lines', kind: 'integer', type: 'integer' }] })
    })

    test('what is gone in such a query, and the queries after it all the same', async () => {
      const { queries } = await look([ORDERS], { column: query('select total from shop.orders'), table: query('select x from shop.nothing'), secret: query('select salary from shop.orders'), right: query('select 1 as one') })
      expect(queries.get('column')).toEqual({ kind: 'gone', message: expect.stringContaining('total'), isTable: false })
      expect(queries.get('table')).toEqual({ kind: 'gone', message: expect.stringContaining('shop.nothing'), isTable: true })
      // the account may not read it: that is no word about the query
      expect(queries.get('secret')).toEqual({ kind: 'not_read', message: 'The account of the connection may not read this table or one of its columns.' })
      expect(queries.get('right')).toEqual({ kind: 'columns', columns: [{ name: 'one', kind: 'integer', type: 'integer' }] })
    })

    test('a look that fails says why, without a secret', async () => {
      shop.connections.nobody = { settings: { ...shop.settings, user: 'nobody_here' }, password: 'not-the-password' }
      const seen = [await shop.connector.look('sales', 'nobody', { needs: [ORDERS], queries: [] }), await shop.connector.look('sales', 'warehouse', { needs: [ORDERS], queries: [] }, AbortSignal.abort())]
      expect(seen).toMatchObject([{ ok: false, code: 'no_login' }, { ok: false, code: 'canceled' }])
      expect(JSON.stringify(seen)).not.toContain('not-the-password')
      expect((await look([ORDERS])).now.described.size).toBe(1)
    })
  })

  describe('a table with its columns', () => {
    test('gives its rows as the output names them', async () => {
      const outcome = await read(table({ columns: { id: 'order_no', amount: 'amount', isOpen: 'open', lines: 'lines', country: 'country' } }), {}, { outputSchema: rows({ id: text, amount, isOpen: { type: 'boolean' }, lines: { type: 'integer' }, country: { type: 'string', enum: ['DE', 'AT'] } }) })
      expect(outcome).toMatchObject({
        kind: 'done', more: false, notes: [], version: null,
        output: [
          { id: 'r-1', amount: '120.00', isOpen: true, lines: 2, country: 'DE' },
          { id: 'r-2', amount: '80.10', isOpen: false, lines: 1, country: 'AT' },
          { id: 'r-3', amount: '5000.01', isOpen: true, lines: 7, country: 'DE' },
        ],
      })
    })

    test('each way to compare', async () => {
      expect(await where('amount', 'equals', '120')).toEqual(['r-1'])
      // the server alone would cut the third digit and find it
      expect(await where('amount', 'equals', '120.001')).toEqual([])
      expect(await where('amount', 'less', '120.00')).toEqual(['r-2'])
      expect(await where('amount', 'at_most', '120.00')).toEqual(['r-1', 'r-2'])
      expect(await where('amount', 'more', 120)).toEqual(['r-3'])
      expect(await where('amount', 'at_least', '120.00')).toEqual(['r-1', 'r-3'])
      expect(await where('price', 'equals', '99.5')).toEqual(['r-1'])
      expect(await where('country', 'not_equals', 'DE')).toEqual(['r-2'])
      expect(await where('price', 'not_equals', 1)).toEqual(['r-1', 'r-3'])
      expect(await where('order_no', 'one_of', ['r-1', 'r-3', 'r-9'])).toEqual(['r-1', 'r-3'])
      expect(await where('order_no', 'one_of', '${input.ids}', { ids: ['r-2', 'a"b', 'a\\b', 'a,b', '[]', 'null', ''] })).toEqual(['r-2'])
      expect(await where('order_no', 'one_of', '${input.ids}', { ids: Array.from({ length: 500 }, (_, index) => `r-${index}`) })).toEqual(['r-1', 'r-2', 'r-3'])
      expect(await where('lines', 'one_of', [1, 7])).toEqual(['r-2', 'r-3'])
      expect(await where('order_no', 'one_of', [])).toEqual([])
      expect(await where('order_no', 'begins_with', 'r-')).toEqual(['r-1', 'r-2', 'r-3'])
      for (const value of ['%', 'r_', '[r]', 'r[-]', '\\r', '^']) expect({ value, found: await where('order_no', 'begins_with', value) }).toEqual({ value, found: [] })
      expect(await where('lines', 'begins_with', 7)).toEqual(['r-3'])
      expect(await where('price', 'is_empty')).toEqual(['r-3'])
      expect(await where('price', 'is_not_empty')).toEqual(['r-1', 'r-2'])
      expect(await where('note', 'is_empty')).toEqual(['r-1', 'r-2', 'r-3'])
      expect(await where('open', 'equals', false)).toEqual(['r-2'])
      expect(await where('open', 'equals', 'true')).toEqual(['r-1', 'r-3'])
    })

    test('letters of another width or with another accent are another value, and capital letters are what the database says', async () => {
      await shop.run("insert into shop.orders (order_no, code, buyer_mail) values (N'x-é', 'é', 'signs')")
      try {
        expect(await where('order_no', 'equals', 'r-\uff11')).toEqual([])
        expect(await where('order_no', 'begins_with', '\uff52-')).toEqual([])
        expect(await where('code', 'equals', '\uff21')).toEqual([])
        expect(await where('order_no', 'one_of', ['r-\uff11', 'r-2'])).toEqual(['r-2'])
        expect(await where('order_no', 'equals', 'x-e')).toEqual([])
        expect(await where('order_no', 'equals', 'R-1')).toEqual(['r-1'])
        expect(await where('order_no', 'equals', 'X-É')).toEqual(['x-é'])
        expect(await where('code', 'equals', 'é')).toEqual(['x-é'])
      } finally {
        await shop.run("delete from shop.orders where buyer_mail = 'signs'")
      }
    })

    test('a column in the signs of another language, and the index of an old column', async () => {
      await shop.run(`create table shop.names (code varchar(20) collate SQL_Latin1_General_CP1_CI_AS primary key, name varchar(20) collate Cyrillic_General_CI_AS); insert into shop.names values ('A-1', N'Жук'), ('A-2', N'Bob'), ('?', '?'); grant select on shop.names to ${shop.reader}`)
      const names = async (column: string, is: string, value: string) => idsOf(await read({ table: 'shop.names', columns: { id: 'code' }, where: [{ column, is, value }], limit: 5 }))
      expect(await names('name', 'equals', 'Жук')).toEqual(['A-1'])
      expect(await names('name', 'begins_with', 'Ж')).toEqual(['A-1'])
      expect(await names('name', 'equals', '你')).toEqual([])
      expect(await names('code', 'equals', '你')).toEqual([])
      expect(await names('code', 'begins_with', 'A-')).toEqual(['A-1', 'A-2'])
    })

    test('a value that does not fit its column is refused, and never cut or guessed', async () => {
      for (const [column, value] of [['lines', 'r-1'], ['amount', '1,5'], ['amount', '1e3'], ['amount', '9'.repeat(39)], ['due', '31.03.2027'], ['due', '2027-02-30'], ['due', '2027-03-31T10:00:00Z'], ['shipped_at', 'yesterday'], ['open', 'yes'], ['guid', '7c9e6679-7425-40de-944b-e07fc1f90ae7-and-more'], ['photo', 'a'], ['at_time', '25:00']]) {
        expect({ column, value, said: await where(column!, 'equals', value) }).toEqual({ column, value, said: expect.stringMatching(/^refused bad_input: /) })
      }
    })

    test('order, limit and whether there is more', async () => {
      const down = table({ order: [{ column: 'country', direction: 'down' }, { column: 'amount', direction: 'down' }], limit: 2 })
      expect(await read(down)).toMatchObject({ kind: 'done', more: true, output: [{ id: 'r-3' }, { id: 'r-1' }], notes: [] })
      expect(await read(table({ limit: 3 }))).toMatchObject({ kind: 'done', more: false })
      for (const direction of ['up', 'down']) expect((idsOf(await read(table({ order: [{ column: 'price', direction }] }))) as string[]).at(-1)).toBe('r-3')
      expect(await read({ table: 'shop.orders', columns: { id: 'order_no' }, limit: 2 })).toMatchObject({ more: true, notes: [expect.stringContaining('names no order')] })
    })

    test('0 rows, one row, several rows, and a condition without a value', async () => {
      const one: Partial<ToolCall> = { outputSchema: { type: 'object', properties: { id: text }, required: ['id'] } }
      expect(await read(BY_ID, { id: 'r-9' })).toMatchObject({ kind: 'done', output: [], more: false })
      expect(await read(BY_ID, { id: 'r-9' }, one)).toMatchObject({ kind: 'done', output: null })
      expect(await read(BY_ID, { id: 'r-1' }, one)).toMatchObject({ kind: 'done', output: { id: 'r-1' } })
      expect(codeOf(await read(table({}), {}, one))).toBe('refused several_rows')
      for (const input of [{}, { id: null }, { id: '' }, { id: { $ne: null } }, { id: ['r-1'] }] as JsonObject[]) expect(codeOf(await read(BY_ID, input))).toBe('refused bad_input')
    })

    test('names with brackets, points and quotes are only names', async () => {
      await shop.run("update shop.orders set [Odd ]]name[.x] = 'here' where order_no = 'r-1'")
      expect(await read(table({ columns: { 'id': 'Odd ]name[.x' }, where: [{ column: 'Odd ]name[.x', is: 'equals', value: 'here' }] }))).toMatchObject({ kind: 'done', output: [{ id: 'here' }] })
      for (const name of ['order_no] from shop.orders --', 'order_no; drop table shop.orders', "order_no' or 1=1", '*', '@@version', '1']) expect({ name, code: codeOf(await read(table({ columns: { id: name } }))) }).toEqual({ name, code: 'refused no_column' })
      for (const name of ['shop.orders where 1=1', 'shop.orders; select 1', '"shop.orders"', 'orders', 'nothing.shop.orders']) expect({ name, code: codeOf(await read(table({ table: name }))) }).toEqual({ name, code: 'refused no_table' })
      expect(idsOf(await read(table({ table: `${shop.settings.database}.shop.orders` })))).toEqual(['r-1', 'r-2', 'r-3'])
    })
  })

  describe('a query that a person wrote', () => {
    test('takes its parameters by name, with their types', async () => {
      expect(await read(query("select order_no as id, ':id' as said from shop.orders where (order_no = :id or buyer_mail = :mail) and :id <> '' -- :nothing\n order by 1 desc;"), { id: 'r-3', mail: 'mia@acme.test' }, NATURAL)).toMatchObject({ kind: 'done', output: [{ id: 'r-3', said: ':id' }, { id: 'r-2', said: ':id' }, { id: 'r-1', said: ':id' }] })
      expect(idsOf(await read(query('select order_no as id from shop.orders where order_no in (select value from openjson(:ids)) order by 1'), { ids: ['r-1', 'r-2'] }))).toEqual(['r-1', 'r-2'])
      expect(idsOf(await read(query('select top (:n) order_no as id from shop.orders where amount > :least and [open] = :open order by amount desc'), { n: 1, least: 100.5, open: true }))).toEqual(['r-3'])
      expect(idsOf(await read(query('select order_no as id from shop.orders where :country is null or country = :country order by 1'), {}))).toEqual(['r-1', 'r-2', 'r-3'])
      expect(idsOf(await read(query('select order_no as id from shop.orders where order_no = :id'), {}))).toEqual([])
      const long = 'x'.repeat(9_000)
      expect(await read(query('select len(:long) as n'), { long }, NATURAL)).toMatchObject({ kind: 'done', output: [{ n: 9_000 }] })
    })

    test('the limit holds for it too, and its order stays', async () => {
      expect(await read(query('select order_no as id from shop.orders order by amount desc', { limit: 2 }))).toMatchObject({ kind: 'done', more: true, output: [{ id: 'r-3' }, { id: 'r-1' }] })
      expect(await read(query('with a as (select a.object_id as n from sys.all_objects a cross join sys.all_objects b) select concat(n, \'\') as id from a', { limit: 1000 }))).toMatchObject({ kind: 'done', more: true })
      expect(idsOf(await read(query('select order_no as id from shop.orders order by order_no offset 1 rows fetch next 1 rows only')))).toEqual(['r-2'])
      expect(idsOf(await read(query('select order_no as id from shop.orders order by order_no option (recompile)')))).toEqual(['r-1', 'r-2', 'r-3'])
    })

    test('mistakes in it are said without a value', async () => {
      expect(await read(query('select nothing from shop.orders'))).toMatchObject({ kind: 'refused', code: 'no_column', message: expect.stringContaining("'nothing'") })
      expect(await read(query('select a frm shop.orders b c'))).toMatchObject({ kind: 'refused', code: 'bad_query', message: expect.stringContaining('Incorrect syntax') })
      expect(await read(query('select count(*) from shop.tickets'))).toMatchObject({ kind: 'refused', code: 'bad_query', message: expect.stringContaining('no name') })
      expect(await read(query('select 1 as a, 2 as a'))).toMatchObject({ kind: 'refused', code: 'bad_query', message: expect.stringContaining('"a"') })
      expect(await read(query('select 1 as [a.b]'))).toMatchObject({ kind: 'refused', code: 'bad_query', message: expect.stringContaining('"a.b"') })
      const wrong = await read(query('select order_no as id from shop.orders where lines = :lines'), { lines: 'secret-4711' })
      expect(wrong).toMatchObject({ kind: 'refused', code: 'bad_input' })
      expect(JSON.stringify(wrong)).not.toContain('4711')
      expect(await read(query('select 1 / (lines - lines) as id from shop.orders'))).toMatchObject({ kind: 'refused', code: 'failed', message: expect.stringContaining('8134') })
    })
  })

  describe('values', () => {
    const only = async (list: string, schema: JsonObject | null = null, connection = 'warehouse'): Promise<unknown> => {
      const outcome = await read(query(`select ${list}`), {}, { outputSchema: schema === null ? null : rows(schema), connection })
      return outcome.kind === 'done' ? { ...(outcome.output as JsonObject[])[0], ...(outcome.notes.length > 0 && { notes: outcome.notes }) } : `${codeOf(outcome)}: ${outcome.message}`
    }

    test('exact numbers are texts with every digit', async () => {
      expect(await only("cast('123456789012345678901234567890.12' as decimal(38, 2)) as a, cast(922337203685477.5807 as money) as b, cast(9223372036854775807 as bigint) as c, cast(5 as bigint) as d, cast(0.1 as decimal(9, 2)) + 0.2 as e, cast(-0.000001 as decimal(9, 6)) as f")).toEqual({
        a: '123456789012345678901234567890.12', b: '922337203685477.5807', c: '9223372036854775807', d: 5, e: '0.30', f: '-0.000001',
      })
      expect(await only('cast(0.1 as float) as a, cast(1e20 as float) as b, cast(1e-7 as float) as c, cast(3 as real) as d')).toEqual({ a: '0.1', b: '100000000000000000000', c: '0.0000001', d: '3' })
      // JSON of SQL Server rounds the largest one up, over what a number can be
      expect(await only('cast(1.7976931348623157e308 as float) as a, cast(-1.7976931348623157e308 as float) as b')).toEqual({ a: '1.7976931348623157e+308', b: '-1.7976931348623157e+308' })
      expect(await only('cast(5 as int) as a, cast(5 as decimal(9, 2)) as b, 4711 as c', { a: amount, b: { type: 'integer' }, c: text })).toEqual({ a: '5', b: 5, c: '4711' })
    })

    test('each type, drafted into the map and then read with the shape of the draft', async () => {
      const opened = openDatabase({ url: server.urlOf(shop.settings.database!, { user: shop.reader, password: shop.secret }), name: 'types' })!
      const shapes: Record<string, unknown> = {}
      const said: Record<string, unknown> = {}
      const types: Record<string, string[]> = {
        bigint: ['-5'], 'decimal(10,2)': ['1.5'], 'decimal(12,0)': ['7'], 'decimal(12,8)': ['1.23456789', '1.5'], money: ['1234.5', '-3'], float: ['0.1', '3.3333333333333335'], real: ['1.1', '3.3333333'], bit: ['1'], 'char(5)': ['ab'], 'nvarchar(max)': ['x'], xml: ['<a/>'],
        date: ['2027-03-31'], time: ['14:00', '14:00:00.1234567'], datetimeoffset: ['2027-03-31T14:00:00+02:00'], uniqueidentifier: ['7c9e6679-7425-40de-944b-e07fc1f90ae7'],
      }
      try {
        for (const [index, [type, values]] of Object.entries(types).entries()) {
          await shop.run(`create table shop.types_${index} (id int primary key, v ${type}); insert into shop.types_${index} values ${values.map((value, at) => `(${at}, '${value}')`).join(', ')}; grant select on shop.types_${index} to ${shop.reader}`)
          const { tables: [described] } = await opened.reader.describe([{ schema: 'shop', name: `types_${index}` }])
          const shape = shapeOf(described!.columns.find(({ name }) => name === 'v')!) as unknown as JsonObject
          const outcome = await read({ table: `shop.types_${index}`, columns: { v: 'v' }, order: [{ column: 'id', direction: 'up' }], limit: 10 }, {}, { outputSchema: rows({ v: shape }) })
          shapes[type] = shape.format ?? shape.type
          said[type] = outcome.kind === 'done' ? [...(outcome.output as { v: unknown }[]).map(({ v }) => v), ...outcome.notes] : outcome.message
        }
      } finally {
        await opened.close()
      }
      expect(said).toEqual({
        bigint: [-5], 'decimal(10,2)': ['1.50'], 'decimal(12,0)': [7], 'decimal(12,8)': ['1.23456789', '1.500000'], money: ['1234.5000', '-3.0000'], float: ['0.1', '3.333333', expect.stringContaining('rounded to six')], real: ['1.1', '3.333333', expect.stringContaining('rounded to six')], bit: [true], 'char(5)': ['ab'], 'nvarchar(max)': ['x'], xml: ['<a/>'],
        date: ['2027-03-31'], time: ['14:00:00', '14:00:00.1234567'], datetimeoffset: ['2027-03-31T12:00:00Z'], uniqueidentifier: ['7C9E6679-7425-40DE-944B-E07FC1F90AE7'],
      })
      expect(shapes).toEqual({
        bigint: 'integer', 'decimal(10,2)': 'decimal', 'decimal(12,0)': 'integer', 'decimal(12,8)': 'string', money: 'decimal', float: 'decimal', real: 'decimal', bit: 'boolean', 'char(5)': 'string', 'nvarchar(max)': 'string', xml: 'string', date: 'date', time: 'time', datetimeoffset: 'date-time', uniqueidentifier: 'string',
      })
    }, 30_000)

    test('the values of a check, drafted into the map, are given as the draft writes them', async () => {
      const opened = openDatabase({ url: server.urlOf(shop.settings.database!, { user: shop.reader, password: shop.secret }), name: 'checks' })!
      try {
        await shop.run(`create table shop.states (id int primary key,
            state varchar(9) check (state in ('open', 'paid')), short char(6) check (short in ('new', 'old')), exact varchar(9) collate Latin1_General_BIN2 check (exact in ('open', 'paid')),
            word nvarchar(9) check (word in (N'größe', N'x ')), old varchar(9), lowered varchar(9) check (lower(lowered) = 'open'), other varchar(9) check (not (other in ('x', 'y'))))
          insert into shop.states values (1, 'open', 'new', 'open', N'größe', 'open', 'open', 'a'), (2, 'OPEN', 'NEW', 'paid ', N'Größe', 'gone', 'Open', 'b'), (3, 'Paid  ', 'Old', 'open', N'GRÖßE', null, null, null), (4, null, null, null, N'X', null, null, null)`)
        await shop.run(`alter table shop.states with nocheck add constraint old_states check (old in ('open', 'paid')); grant select, view definition on shop.states to ${shop.reader}`)
        const { tables: [states] } = await opened.reader.describe([{ schema: 'shop', name: 'states' }])
        const shapes = Object.fromEntries(states!.columns.map((column) => [column.name, shapeOf(column) as unknown as JsonObject]))
        // rows that were there before a check can hold anything, and so can those of a check that compares something else
        expect(Object.fromEntries(Object.entries(shapes).map(([name, shape]) => [name, shape.enum ?? null]))).toEqual({ id: null, state: ['open', 'paid'], short: ['new', 'old'], exact: ['open', 'paid'], word: ['größe', 'x'], old: null, lowered: null, other: null })
        const all = { table: 'shop.states', columns: Object.fromEntries(Object.keys(shapes).map((name) => [name, name])), order: [{ column: 'id', direction: 'up' }], limit: 10 }
        const outcome = await read(all, {}, { outputSchema: rows(shapes) })
        expect(outcome).toMatchObject({ kind: 'done', output: [
          { id: 1, state: 'open', short: 'new', exact: 'open', word: 'größe', old: 'open', lowered: 'open', other: 'a' },
          { id: 2, state: 'open', short: 'new', exact: 'paid', word: 'größe', old: 'gone', lowered: 'Open', other: 'b' },
          { id: 3, state: 'paid', short: 'old', exact: 'open', word: 'größe', old: null, lowered: null, other: null },
          { id: 4, state: null, short: null, exact: null, word: 'x', old: null, lowered: null, other: null },
        ] })
        expect(outcome.kind === 'done' && outcome.notes).toEqual([
          'In 2 rows "state" is written in another way than in the choices of the output. For the database it is the same value, and it is given as the choice.',
          'In 2 rows "short" is written in another way than in the choices of the output. For the database it is the same value, and it is given as the choice.',
          'In one row "exact" is written in another way than in the choices of the output. For the database it is the same value, and it is given as the choice.',
          'In 3 rows "word" is written in another way than in the choices of the output. For the database it is the same value, and it is given as the choice.',
        ])
        // the same in a query that a person wrote, and for a column that takes capital letters for others it is another value
        expect(await only("cast('OPEN' as varchar(9)) as a", { a: { type: 'string', enum: ['open'] } })).toMatchObject({ a: 'open' })
        expect(await only("cast('OPEN' as varchar(9)) collate Latin1_General_CS_AS as a", { a: { type: 'string', enum: ['open'] } })).toContain('bad_answer')
        // a choice that is written like that in the database wins
        expect(await only("'OPEN' as a, 'Open' as b", { a: { type: 'string', enum: ['open', 'OPEN'] }, b: { type: 'string', enum: ['open', 'OPEN'] } })).toMatchObject({ a: 'OPEN', b: 'open' })
      } finally {
        await opened.close()
      }
    }, 30_000)

    test('the choices of a draft hold for every row that a check lets in', async () => {
      await shop.run(`grant select, view definition on schema::shop to ${shop.reader}`)
      const opened = openDatabase({ url: server.urlOf(shop.settings.database!, { user: shop.reader, password: shop.secret }), name: 'made' })!
      const numberOf = (error: unknown): number => Number((error as { number?: number }).number)
      try {
        await tryMadeChecks({
          textTypes: ['nvarchar(5)', 'varchar(5)', 'char(5)', 'nchar(5)', 'varchar(5) collate Latin1_General_CS_AS', 'varchar(5) collate Latin1_General_CI_AI', 'nvarchar(5) collate Latin1_General_BIN2', 'varchar(5) collate Turkish_CI_AS'],
          numberTypes: ['int', 'smallint', 'bigint', 'decimal(5,0)', 'decimal(5,1)', 'money'],
          name: (column) => `[${column.replaceAll(']', ']]')}]`,
          madeOfText: (column) => [`lower(${column})`, `upper(${column})`, `trim(${column})`, `cast(${column} as char(1))`, `cast(${column} as nvarchar(9))`, `${column} + ''`, `isnull(${column}, 'a')`, `${column} collate Latin1_General_BIN2`],
          madeOfNumber: (column) => [`abs(${column})`, `-${column}`, `cast(${column} as decimal(9, 1))`, `cast(cast(${column} as varchar(9)) as int)`, `${column} + 1`, `${column} % 2`, `cast(${column} as bigint)`],
          createTable: (table, column) => shop.run(`create table ${table} (id int identity primary key, ${column})`),
          insert: (table, column, value) => shop.run(`insert into ${table} (${column}) values (@p1)`, [value]),
          isNoCheck: () => false,
          // the check, a text that is no number, and one that is too long
          isNoValue: (error) => [547, 245, 8114, 8115, 8152, 2628].includes(numberOf(error)),
        }, opened.reader, shop.connector)
      } finally {
        await opened.close()
        await shop.run(`revoke select, view definition on schema::shop from ${shop.reader}`)
      }
    }, 60_000)

    test('what is one value for a collation here is one for the server too', async () => {
      const LETTERS = ['a', 'A', 'b', 'B', 'e', 'E', 'é', 'É', 'ß', 'ss', 'SS', 'ü', 'Ü', 'i', 'I', 'ı', 'İ', 'ø', 'Ø', 'æ', 'Æ', 'ç', 'c', 'ñ', 'n', 'σ', 'ς', 'Σ', 'ж', 'Ж', 'й', 'и', '1', '2', '-', '_', "'", ' ', ' ', '你', 'か']
      const { below, pick } = randomFrom(11)
      const word = () => Array.from({ length: 1 + below(3) }, () => pick(LETTERS))
      const pairs = Array.from({ length: 2_000 }, (): [string, string] => {
        const a = word()
        const b = below(4) === 0 ? word() : [...a.map((one) => [one, one.toUpperCase(), one.toLowerCase(), one.normalize('NFD')[0]!][below(4)]!), ...(below(4) === 0 ? [' '] : [])]
        return [a.join(''), b.join('')]
      })
      for (const collation of ['SQL_Latin1_General_CP1_CI_AS', 'Latin1_General_100_CI_AS_SC_UTF8', 'Latin1_General_CI_AI', 'French_CS_AI', 'Turkish_CI_AS', 'Cyrillic_General_CI_AS', 'Latin1_General_CS_AS', 'Latin1_General_BIN2']) {
        // SQL Server has texts in UTF-8 since 2019
        if (collation.endsWith('_UTF8') && !(await shop.run('select 1 as one from sys.fn_helpcollations() where name = @p1', [collation])).length) continue
        const form = comparedBy(collation)
        const [row] = await shop.run(`select (select b as b, case when a = b collate ${collation} then 1 else 0 end as same from openjson(@p1) with (n int '$.n', a nvarchar(20) '$.a', b nvarchar(20) '$.b') order by n for json path) as said`, [JSON.stringify(pairs.map(([a, b], n) => ({ n, a, b })))])
        const said = (JSON.parse(String(row!.said)) as { same: number }[]).map(({ same }) => same === 1)
        expect(said).toHaveLength(pairs.length)
        const wrong = pairs.filter(([a, b], n) => form(a) === form(b) && !said[n])
        const missed = pairs.filter(([a, b], n) => form(a) !== form(b) && said[n] && !/[ıİ]/.test(a + b))
        expect({ collation, wrong, missed }).toEqual({ collation, wrong: [], missed: [] })
        expect(said.filter((same) => same).length).toBeGreaterThan(400)
      }
    }, 30_000)

    test('times have a zone, and days have none', async () => {
      expect(await only("cast('2027-03-28T03:30:00.1234567+02:00' as datetimeoffset) as a, cast('0001-01-01' as date) as b, cast('1899-12-31' as date) as c, cast('14:30' as time) as d, cast('9999-12-31' as date) as e, cast(null as date) as f")).toEqual({ a: '2027-03-28T01:30:00.1234567Z', b: '0001-01-01', c: '1899-12-31', d: '14:30:00', e: '9999-12-31', f: null })
      expect(await only("cast('1753-01-01T12:00:00' as datetime) as a")).toEqual({ a: '1753-01-01T12:00:00Z', notes: [expect.stringContaining('taken as UTC')] })
      shop.connections.berlin = { settings: { ...shop.settings, time_zone: 'Europe/Berlin' }, password: shop.secret }
      expect(await only("cast('2027-07-01T12:00:00' as datetime) as a, cast('2027-01-01T12:00:00.5' as datetime2) as b, cast('2027-01-01T12:00:00' as smalldatetime) as c", null, 'berlin')).toEqual({ a: '2027-07-01T10:00:00Z', b: '2027-01-01T11:00:00.5Z', c: '2027-01-01T11:00:00Z' })
      expect(await only("cast('2027-10-31T02:30:00' as datetime) as a", null, 'berlin')).toEqual({ a: '2027-10-31T00:30:00Z', notes: [expect.stringContaining('the clock changes')] })
      // a day that an old table keeps with midnight stays this day
      expect(await only("cast('2027-07-01' as datetime) as a", { a: { type: 'string', format: 'date' } }, 'berlin')).toEqual({ a: '2027-07-01' })
    })

    test('a time in a question is the same moment as the time in the answer', async () => {
      await shop.run("update shop.orders set shipped_at = '2027-07-01T12:00:00', old_at = '2027-07-01T12:00:00', placed_at = '2027-07-01T12:00:00+02:00', due = '2027-07-01', at_time = '14:30' where order_no = 'r-1'")
      for (const column of ['shipped_at', 'old_at', 'placed_at']) {
        const answer = await read(table({ columns: { at: column }, where: [{ column, is: 'is_not_empty' }] }), {}, { ...NATURAL, connection: 'berlin' })
        const at = answer.kind === 'done' ? (answer.output as [{ at: string }])[0].at : codeOf(answer)
        expect({ column, at }).toEqual({ column, at: '2027-07-01T10:00:00Z' })
        expect({ column, found: await where(column, 'equals', at, {}, 'berlin') }).toEqual({ column, found: ['r-1'] })
        expect({ column, found: await where(column, 'less', '2027-07-01T10:00:01Z', {}, 'berlin') }).toEqual({ column, found: ['r-1'] })
        expect({ column, found: await where(column, 'less', '2027-07-01T10:00:00Z', {}, 'berlin') }).toEqual({ column, found: [] })
        // a day begins at midnight in Berlin
        expect({ column, found: await where(column, 'at_least', '2027-07-01', {}, 'berlin') }).toEqual({ column, found: ['r-1'] })
      }
      expect(await where('due', 'equals', '2027-07-01', {}, 'berlin')).toEqual(['r-1'])
      expect(await where('at_time', 'equals', '14:30')).toEqual(['r-1'])
    })

    test('what a read gave is found again in every way to compare', async () => {
      shop.connections.berlin = { settings: { ...shop.settings, time_zone: 'Europe/Berlin' }, password: shop.secret }
      const types = {
        // it counts in steps of a 300th of a second, and shows them as .000, .003 and .007
        datetime: ['2027-07-01T12:00:00', '2027-07-01T12:00:00.003', '2027-07-01T12:00:00.007', '2027-07-01T12:00:00.010', '2027-07-01T11:59:59.997', '2027-12-31T23:59:59.997', '1753-01-01T00:00:00', '9999-12-30T23:59:59.997'],
        smalldatetime: ['2027-07-01T12:01:00', '2027-07-01T12:02:00'], datetime2: ['2027-07-01T12:00:00.1234567', '2027-07-01T12:00:00.1234568'], 'datetime2(3)': ['2027-07-01T12:00:00.123', '2027-07-01T12:00:00.12'],
        datetimeoffset: ['2027-07-01T12:00:00.1234567+05:30', '2027-07-01T06:30:00.1234568+00:00'], date: ['2027-07-01', '0001-01-01', '9999-12-31'], time: ['14:00:00.1234567', '00:00'], 'time(0)': ['14:00:01'],
        float: ['0.1', '1e20', '1e-7', '-3.5', '0.30000000000000004'], real: ['0.1', '1.1', '16777216'], money: ['1234.5678', '-0.01'], 'decimal(38,10)': ['1234567890123456789012345678.0123456789'], bigint: ['9007199254740993', '-1'], bit: ['1', '0'],
        uniqueidentifier: ['7c9e6679-7425-40de-944b-e07fc1f90ae7'], 'nvarchar(50)': ['Größe ', 'a%b_[c]', "it's", '你好 🧾', 'ẞ', 'ﬁn'], 'varchar(50)': ['Größe', 'x\ty', 'OPEN'], 'char(9)': ['ab', ' ab'], ntext: ['Text'], 'nvarchar(max)': ['long'],
        xml: ['<a b="1">x</a>'], sql_variant: ['x', 'y'],
        'dbo.own_time': ['2027-07-01T12:00:00.003', '2027-07-01T12:00:00.007'], 'dbo.own_zoned': ['2027-07-01T12:00:00.1234567+05:30'], 'dbo.own_text': ['Größe', 'ok'], 'dbo.own_amount': ['1234.50'], 'dbo.own_flag': ['7'],
      }
      await expectFoundAgain(shop.connector, ['warehouse', 'berlin'], types, makeTable)
    }, 60_000)

    test('what a read can never make of a column is told at the first look, for every form of a field', async () => {
      const [day, moment] = ['2027-01-01', '2027-01-01T10:00:00']
      const types = {
        tinyint: ['1', '7'], bigint: ['0'], 'decimal(10,2)': ['1.5', '1'], 'numeric(12,0)': ['1'], float: ['1.5', '1'], smallmoney: ['1.5'], bit: ['1', '0'], 'varchar(40)': TEXTS, 'nvarchar(max)': TEXTS, 'char(40)': TEXTS, date: [day], 'time(0)': ['14:00'],
        datetime: [day, moment], smalldatetime: [day, moment], datetime2: [day, moment], datetimeoffset: [day, moment], uniqueidentifier: ['7c9e6679-7425-40de-944b-e07fc1f90ae7'], 'varbinary(10)': ['x'], xml: ['<a/>'], sql_variant: ['x'],
        'dbo.own_flag': ['1', '7'], 'dbo.own_time': [day, moment], 'dbo.own_zoned': [day, moment], 'dbo.own_text': TEXTS.filter((one) => one.length <= 20), 'dbo.own_amount': ['1.5', '1'],
      }
      await expectToldBefore(shop.connector, types, ['smallmoney', 'uniqueidentifier', 'varbinary(10)', 'xml', 'sql_variant', 'dbo.own_text'], makeTable)
    }, 60_000)

    test('a time beside the old type "datetime" is compared as it is shown, also one between its steps', async () => {
      const MS = [0, 3, 7, 10, 993, 997]
      const shown = (ms: number): string => `2027-07-01T12:00:00.${String(ms).padStart(3, '0')}`
      await shop.run(`create table shop.steps (id int primary key, v datetime); insert into shop.steps values ${MS.map((ms) => `(${ms}, '${shown(ms)}')`).join(', ')}, (-1, null); grant select on shop.steps to ${shop.reader}`)
      for (const time of [...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 992, 993, 994, 996, 997, 998, 999].map((ms) => ({ ms, text: shown(ms) })), { ms: 3.1, text: `${shown(3)}1` }, { ms: 2.9999, text: `${shown(2)}9999` }, { ms: 0, text: '2027-07-01T12:00:00' }, { ms: 7, text: `${shown(7)}0000` }]) {
        const ids = async (is: string) => (await read({ table: 'shop.steps', columns: { id: 'id' }, where: [{ column: 'v', is, value: is === 'one_of' ? [`${time.text}Z`] : `${time.text}Z` }], order: [{ column: 'id', direction: 'up' }], limit: 10 }, {}, NATURAL).then(idsOf))
        expect({ time: time.text, less: await ids('less'), at_most: await ids('at_most'), equals: await ids('equals'), one_of: await ids('one_of'), not_equals: await ids('not_equals'), at_least: await ids('at_least'), more: await ids('more') }).toEqual({
          time: time.text, less: MS.filter((ms) => ms < time.ms), at_most: MS.filter((ms) => ms <= time.ms), equals: MS.filter((ms) => ms === time.ms), one_of: MS.filter((ms) => ms === time.ms), not_equals: [-1, ...MS.filter((ms) => ms !== time.ms)], at_least: MS.filter((ms) => ms >= time.ms), more: MS.filter((ms) => ms > time.ms),
        })
      }
      const count = async (is: string, value: string) => ((await read({ table: 'shop.steps', columns: { id: 'id' }, where: [{ column: 'v', is, value }], limit: 10 }, {}, NATURAL).then(idsOf)) as unknown[]).length
      // the ends of the calendar, and the beginning of a time
      expect([await count('at_least', '0001-01-01'), await count('less', '0001-01-01'), await count('at_most', '9999-12-31T23:59:59.9999999Z'), await count('more', '9999-12-31'), await count('begins_with', '2027-07-01 12'), await count('begins_with', '2027-08')]).toEqual([6, 0, 6, 0, 6, 0])
      // what the guide says about a query of your own
      const own = async (type: string) => idsOf(await read(query(`select id from shop.steps where v = cast(cast(:at as datetimeoffset) at time zone 'W. Europe Standard Time' as ${type})`), { at: '2027-07-01T10:00:00.003Z' }, NATURAL))
      expect({ datetime: await own('datetime'), datetime2: await own('datetime2') }).toEqual({ datetime: [3], datetime2: [] })
    }, 30_000)

    test('files, padded texts, XML, ids and signs of every language', async () => {
      await shop.run("update shop.orders set photo = 0x0102, extra = '<a b=\"1\">x</a>', guid = '7c9e6679-7425-40de-944b-e07fc1f90ae7', note = N'退款 استرداد 🧾 é \"\\/' + char(10) where order_no = 'r-1'")
      expect(await read(table({ columns: { photo: 'photo', extra: 'extra', guid: 'guid', note: 'note', country: 'country' }, where: [{ column: 'order_no', is: 'equals', value: 'r-1' }] }), {}, NATURAL)).toMatchObject({
        output: [{ photo: null, extra: '<a b="1">x</a>', guid: '7C9E6679-7425-40DE-944B-E07FC1F90AE7', note: '退款 استرداد 🧾 é "\\/\n', country: 'DE' }],
        notes: [expect.stringContaining('"photo" holds files')],
      })
      expect(await where('guid', 'equals', '7c9e6679-7425-40de-944b-e07fc1f90ae7')).toEqual(['r-1'])
      expect(await where('extra', 'begins_with', '<a')).toEqual(['r-1'])
    })

    test('an answer that is too large is refused, and the next read works', async () => {
      expect(codeOf(await read(query("select replicate(cast('x' as varchar(max)), 100000) as a from sys.all_objects", { limit: 1000 }), {}, NATURAL))).toBe('refused too_large')
      expect(codeOf(await read(BY_ID, { id: 'r-1' }))).toBe('done')
    })
  })

  describe('nothing can change the query or the data', () => {
    test('more than 30 attacks through a value: the server gets the same text each time, and finds exactly this value', async () => {
      const [begin, marks] = [Buffer.from('set rowcount', 'utf16le'), Buffer.from('for json path', 'utf16le')]
      const proxy = await startProxy({ host: shop.settings.host, port: shop.settings.port! }, marks)
      shop.connections.watched = { settings: { ...shop.settings, host: '127.0.0.1', port: proxy.port }, password: shop.secret }
      try {
        /** From "set rowcount" to the mark: each text that the server runs, without the values behind it. */
        const statements = () => {
          const sent = proxy.taken()
          const texts: string[] = []
          for (let at = sent.indexOf(begin); at >= 0; at = sent.indexOf(begin, at + 1)) texts.push(sent.toString('utf16le', at, sent.indexOf(marks, at)))
          return texts
        }
        const inQuery = query('select order_no as id from shop.orders where order_no = :id')
        expect(ATTACKS.length).toBeGreaterThan(30)
        const count = async () => (await shop.run('select count(*) as n from shop.orders'))[0]
        const before = await count()
        for (const operation of [BY_ID, inQuery]) {
          for (const id of ATTACKS) {
            // in a query of a person the comparison is the server's own, and it does not see a sign that has no width
            const found = operation === inQuery && id === '\u202er-1' ? ['r-1'] : []
            expect({ id, found: idsOf(await read(operation, { id }, { connection: 'watched' })) }).toEqual({ id, found })
          }
          const sent = statements()
          expect({ reads: sent.length, texts: new Set(sent).size }).toEqual({ reads: ATTACKS.length, texts: 1 })
        }
        expect(await count()).toEqual(before)
        // a record that is really called like this is found, and nothing beside it. For the key of this table some of them are the same, so one after the other
        for (const id of ATTACKS.filter((id) => id.length <= 100 && id !== '\u202er-1')) {
          await shop.run('insert into shop.orders (order_no, buyer_mail) values (@p1, @p2)', [id, 'attack'])
          expect(idsOf(await read(BY_ID, { id }))).toEqual([id])
          await shop.run("delete from shop.orders where buyer_mail = 'attack'")
        }
      } finally {
        await shop.run("delete from shop.orders where buyer_mail = 'attack'")
        await proxy.close()
      }
    }, 30_000)

    test('a query with a word that changes something is refused, also without a ";" before it', async () => {
      for (const text of ["select 1 as id insert into shop.log (text) values ('x')", 'select 1 as id delete from shop.log', 'select id into shop.copy from shop.log', 'select 1 as id exec shop.write_log select 2 as id', 'select 1 as id commit select 2 as id', "select 1 as id waitfor delay '00:00:09'", "select * from openrowset(bulk 'C:\\a.txt', single_clob) a"]) {
        expect({ text, code: codeOf(await read(query(text), {}, NATURAL)) }).toEqual({ text, code: 'refused read_only' })
      }
      // two lists of rows are no change, and still not one read
      expect(codeOf(await read(query('select 1 as id select 2 as id'), {}, NATURAL))).toBe('refused bad_query')
      expect(idsOf(await read(query("select [delete] as id from (select 'update' as [delete]) a -- insert"), {}))).toEqual(['update'])
      expect(await shop.run('select count(*) as n from shop.log')).toEqual([{ n: 0 }])
    })

    test('an account that can change something is refused, and the server refuses a write of the right one', async () => {
      const refusalOf = async (name: string, ...rights: string[]) => {
        const { user } = await shop.login(name)
        for (const right of rights) await shop.run(right.replace('$user', user))
        shop.connections[name] = { settings: { ...shop.settings, user }, password: shop.secret }
        const outcome = await read(query('select 1 as id'), {}, { ...NATURAL, connection: name })
        return outcome.kind === 'done' ? 'done' : `${outcome.code}: ${outcome.message}`
      }
      expect(await refusalOf('plain', 'grant select on shop.log to $user')).toBe('done')
      expect(await refusalOf('one_table', 'grant insert on shop.log to $user')).toContain('INSERT on shop.log')
      expect(await refusalOf('one_schema', 'grant update on schema::shop to $user')).toContain('UPDATE on the schema shop')
      expect(await refusalOf('whole', 'grant delete to $user')).toContain('DELETE in the whole database')
      expect(await refusalOf('writer', 'alter role db_datawriter add member $user')).toStartWith('too_many_rights')
      expect(await refusalOf('owner', 'alter role db_owner add member $user')).toContain('administrator')
      expect(await refusalOf('by_role', 'create role changers_$user; grant alter on shop.log to changers_$user; alter role changers_$user add member $user'.replaceAll('changers_$user', 'changers'))).toContain('ALTER on shop.log')
      const root = new URL(server.urlOf('master'))
      shop.connections.root = { settings: { ...shop.settings, user: decodeURIComponent(root.username) }, password: decodeURIComponent(root.password) }
      expect(codeOf(await read(BY_ID, { id: 'r-1' }, { connection: 'root' }))).toBe('refused too_many_rights')
      expect(await shop.connector.inspect('sales', 'warehouse')).toMatchObject({ ok: true, report: { version: expect.stringMatching(/^SQL Server 1[3-9]\./), refusal: null, warnings: [expect.stringContaining('not encrypted')] } })
    }, 20_000)

    test('a write is refused without a word to the database', async () => {
      expect(await shop.connector.write(callOf(BY_ID, { id: 'r-1' }))).toMatchObject({ kind: 'refused', code: 'read_only' })
    })
  })

  describe('time', () => {
    // a query that works for minutes; the account may not wait
    const slow = (name: string) => query(`with t as (select x from (values (1), (2), (3), (4), (5), (6), (7), (8), (9), (10)) v(x)) select '${name}' as id, count_big(*) as n from ${Array.from({ length: 12 }, (_, index) => `t t${index}`).join(', ')}`)
    const working = async () => Number((await shop.run('select count(*) as n from sys.dm_exec_requests r join sys.dm_exec_sessions s on s.session_id = r.session_id where s.login_name = @p1', [shop.reader]))[0]!.n)
    const until = async (isDone: (count: number) => boolean) => {
      // sooner than a server notices by itself that a connection is gone
      for (const end = Date.now() + 1_500; !isDone(await working()); ) {
        if (Date.now() > end) throw new Error(`the server works on ${await working()} reads`)
        await Bun.sleep(20)
      }
    }

    test('a slow query ends after 5 seconds, in the database too', async () => {
      const begin = Date.now()
      const outcome = read(slow('slow-1'), {}, { ...NATURAL, timeoutMs: 60_000 })
      await until((count) => count === 1)
      expect(codeOf(await outcome)).toBe('not_known timeout')
      expect(Date.now() - begin).toBeWithin(4_900, 7_000)
      await until((count) => count === 0)
    }, 15_000)

    test('a shorter time of the call, and a cancel, end it in the database too', async () => {
      expect(codeOf(await read(slow('slow-2'), {}, { ...NATURAL, timeoutMs: 400 }))).toBe('not_known timeout')
      await until((count) => count === 0)
      const controller = new AbortController()
      const outcome = shop.connector.read(callOf(slow('slow-3'), {}, NATURAL), controller.signal)
      await until((count) => count === 1)
      controller.abort()
      expect(codeOf(await outcome)).toBe('not_known canceled')
      await until((count) => count === 0)
      expect(codeOf(await read(BY_ID, { id: 'r-1' }))).toBe('done')
    })
  })

  describe('in the name of a person', () => {
    const tickets: JsonObject = { table: 'shop.tickets', columns: { id: 'id', owner: 'owner' }, person: 'row_rules', order: [{ column: 'id', direction: 'up' }], limit: 100 }
    const TICKETS = { outputSchema: rows({ id: { type: 'integer' }, owner: text }) }
    const ownersOf = (outcome: ToolOutcome) => (outcome.kind === 'done' ? [...new Set((outcome.output as Array<{ owner: string }>).map(({ owner }) => owner))] : codeOf(outcome))
    const mia = 'mia@acme.test'
    const ben = 'ben@acme.test'

    test('two persons get different rows for the same read, by the rules of the database', async () => {
      const both = (operation: JsonObject) => Promise.all([mia, ben].map(async (forPerson) => ownersOf(await read({ limit: 100, person: 'row_rules', ...operation }, {}, { ...TICKETS, forPerson }))))
      const each = [[mia], [ben]]
      const none = ['refused no_row_rules', 'refused no_row_rules']
      expect(await both(tickets)).toEqual(each)
      expect(await both({ ...tickets, table: 'shop.ticket_view' })).toEqual(each)
      expect(await both({ query: 'select id, owner from shop.tickets' })).toEqual(each)
      expect(await both({ query: "with t as (select * from [shop].tickets) select t.id, t.owner from t join shop.countries c on c.code = 'DE'" })).toEqual(each)
      expect(await both({ query: 'select v.id, v.owner from shop.countries c, shop.ticket_view v' })).toEqual(each)
      expect(await both({ ...tickets, table: 'shop.open_notes' })).toEqual(none)
      expect(await both({ ...tickets, table: 'shop.no_rule_view' })).toEqual(none)
      expect(await both({ query: "select id, owner from shop.open_notes -- from shop.tickets\n where owner <> ' from shop.tickets '" })).toEqual(none)
      await shop.run('alter security policy rules.tickets with (state = off)')
      try {
        expect(await both(tickets)).toEqual(none)
      } finally {
        await shop.run('alter security policy rules.tickets with (state = on)')
      }
    })

    test('100 reads of two persons at the same time on five connections: nobody sees a row of the other', async () => {
      const people = Array.from({ length: 100 }, (_, index) => (index % 2 === 0 ? mia : ben))
      const outcomes = await Promise.all(people.map((person) => read(tickets, {}, { ...TICKETS, forPerson: person })))
      expect(outcomes.map(ownersOf)).toEqual(people.map((person) => [person]))
    }, 20_000)

    test('the person is gone when the connection is used again', async () => {
      const connector = createSqlConnector({ connectionOf: () => Promise.resolve({ settings: { ...shop.settings, at_once: 1 }, password: shop.secret }) })
      try {
        const now = async () => {
          const outcome = await connector.read(callOf(query("select @@spid as pid, cast(session_context(N'app.person') as nvarchar(100)) as person, (select count(*) from shop.tickets) as tickets"), {}, NATURAL))
          return outcome.kind === 'done' ? (outcome.output as [JsonObject])[0] : outcome
        }
        const before = (await now()) as { pid: number }
        expect(before).toEqual({ pid: before.pid, person: null, tickets: 0 } as never)
        expect(ownersOf(await connector.read(callOf(tickets, {}, { ...TICKETS, forPerson: mia })))).toEqual([mia])
        expect(await now()).toEqual(before as never)
        expect(codeOf(await connector.read(callOf({ ...tickets, columns: { id: 'nothing' } }, {}, { ...TICKETS, forPerson: mia })))).toBe('refused no_column')
        expect(await now()).toEqual(before as never)
      } finally {
        connector.close()
      }
    })

    test('a column of the person, and a query that names them', async () => {
      const notes: JsonObject = { table: 'shop.open_notes', columns: { id: 'id', owner: 'owner' }, limit: 10 }
      const of = async (more: JsonObject, forPerson: string | null) => ownersOf(await read({ ...notes, ...more }, {}, { ...TICKETS, forPerson }))
      expect(await of({}, mia)).toBe('refused no_person_rule')
      expect(await of({ person: { column: 'owner' } }, mia)).toEqual([mia])
      expect(await of({ person: { column: 'owner' } }, '\uff4dia@acme.test')).toEqual([])
      expect(await of({ person: { column: 'owner' } }, null)).toBe('refused no_person')
      // where the server compares in its own way, a person who only looks like another one gets nothing
      for (const person of ['\uff4dia@acme.test', 'mia@acme.test\u200b', 'm\u0131a@acme.test']) {
        expect(await of({ person: 'row_rules', table: 'shop.tickets' }, person)).toBe('refused no_person')
        expect(ownersOf(await read({ query: 'select id, owner from shop.open_notes where owner = :for_person', person: 'in_query', limit: 10 }, {}, { ...TICKETS, forPerson: person }))).toBe('refused no_person')
        expect(await of({ person: { column: 'owner' } }, person)).toEqual([])
      }
      expect(ownersOf(await read({ query: 'select id, owner from shop.open_notes where owner = :for_person', person: 'in_query', limit: 10 }, {}, { ...TICKETS, forPerson: ben }))).toEqual([ben])
      expect(await of({}, null)).toEqual([mia, ben])
    })

    test('the Runtime knows the person by an id of its own, and the database by the address', async () => {
      const people: Record<string, string | null> = { '01a2': mia, '01a3': ben, '01a4': null }
      const connector = createSqlConnector({ connectionOf: () => Promise.resolve({ settings: shop.settings, password: shop.secret }), addressOf: (_area, person) => Promise.resolve(people[person] ?? null) })
      const notes = { columns: { id: 'id', owner: 'owner' }, limit: 100 }
      try {
        for (const operation of [{ ...notes, table: 'shop.open_notes', person: { column: 'owner' } }, tickets, { query: 'select id, owner from shop.open_notes where owner = :for_person', person: 'in_query', limit: 10 }]) {
          const seen = await Promise.all(Object.keys(people).map(async (forPerson) => ownersOf(await connector.read(callOf(operation, {}, { ...TICKETS, forPerson })))))
          expect(seen).toEqual([[mia], [ben], 'refused no_address'])
        }
      } finally {
        connector.close()
      }
    })
  })

  test('a line that somebody else opens is used, and what they say when there is none is said', async () => {
    const settings = SqlSettingsSchema.parse(shop.settings)
    await expectOwnLine(settings, { password: shop.secret }, { host: settings.host!, port: settings.port! })
  }, 20_000)

  test('how much a query would read is said before it runs, with the right to see plans and without it', async () => {
    await shop.run("create table shop.big (n int primary key, filler char(1000)); insert into shop.big select top (20000) row_number() over (order by (select null)), 'x' from sys.all_columns a cross join sys.all_columns b")
    await shop.run('create view shop.big_view as select n from shop.big')
    await shop.run('create view shop.big_view_of_it as select v.n, c.code from shop.big_view v left join shop.countries c on 1 = 0')
    await shop.run('create function shop.twice(@n int) returns int as begin return @n * 2 end')
    await shop.run('create view shop.big_view_twice as select shop.twice(n) as n from shop.big')
    const { user } = await shop.login('planner')
    await shop.run(`grant showplan to ${user}`)
    const { user: definer } = await shop.login('definer')
    await shop.run(`grant view definition on schema::shop to ${definer}`)
    for (const name of [shop.reader, user, definer]) await shop.run(`grant select on shop.big_view_of_it to ${name}; grant select on shop.big_view_twice to ${name}`)
    for (const name of [shop.reader, user, definer]) await shop.run(`grant select on shop.big to ${name}; grant select on shop.big_view to ${name}; grant select on shop.countries to ${name}`)
    const [size] = await shop.run("select cast(sum(used_page_count) * 8192 as float) as bytes from sys.dm_db_partition_stats where object_id = object_id('shop.big')")
    const whole = Number(size!.bytes)
    expect(whole).toBeGreaterThan(20_000_000)
    const big = [['shop', 'big']]
    const settings = SqlSettingsSchema.parse(shop.settings)
    for (const [name, seesPlans, seesText] of [[shop.reader, false, false], [user, true, false], [definer, false, true]] as const) {
      await withSession({ ...settings, user: name } as typeof settings, { password: shop.secret }, {}, async (session) => {
        const bytes = await estimateOf(session, 'select count(*) as n from shop.big', big)
        expect(Math.abs(Number(bytes) - whole)).toBeLessThan(whole / 50)
        // this one fails as soon as it runs
        expect(await estimateOf(session, 'select sum(1 / (n - n)) as n from shop.big', big)).toBe(bytes)
        const one = Number(await estimateOf(session, 'select filler from shop.big where n = 7', big))
        if (seesPlans) expect(one).toBeLessThan(100_000)
        else expect(one).toBe(bytes as number)
        // what stands behind a view is in the plan, and in its text
        const ofView = await estimateOf(session, 'select count(*) as n from shop.big_view', [['shop', 'big_view']])
        if (seesPlans || seesText) expect(ofView).toBe(bytes)
        else expect(ofView).toBeNull()
        if (!seesPlans) {
          const ofBoth = await estimateOf(session, 'select count(*) as n from shop.big_view_of_it', [['shop', 'big_view_of_it']])
          if (seesText) expect(ofBoth).toBeGreaterThan(bytes as number)
          else expect(ofBoth).toBeNull()
          // nobody knows what a function reads
          expect(await estimateOf(session, 'select count(*) as n from shop.big_view_twice', [['shop', 'big_view_twice']])).toBeNull()
        }
        expect(await estimateOf(session, 'select 1 as one')).toBe(0)
        expect(await estimateOf(session, 'select nn from shop.big', big)).toBe('refused no_column')
        expect(await estimateOf(session, 'select 1 as one from shop.bigger', [['shop', 'bigger']])).toBe('refused no_table')
        // and then it reads as before, and no plan comes in place of rows
        expect((await session.read({ question: { kind: 'query', parts: ['select code from shop.countries'], values: new Map(), isRead: true }, person: null, limit: 5, timeoutMs: 5_000 }, AbortSignal.any([]))).rows).toEqual([['DE']])
      })
    }
  }, 30_000)

  describe('a database that is not as it was', () => {
    test('a table that was renamed, and a column that the account may not read', async () => {
      await shop.run(`create table shop.old_name (id int); grant select on shop.old_name to ${shop.reader}`)
      const old: JsonObject = { table: 'shop.old_name', columns: { id: 'id' }, limit: 1 }
      expect(codeOf(await read(old, {}, NATURAL))).toBe('done')
      await shop.run("exec sp_rename 'shop.old_name', 'new_name'")
      expect(await read(old)).toMatchObject({ kind: 'refused', code: 'no_table', message: expect.stringContaining('old_name') })
      expect(codeOf(await read({ ...BY_ID, columns: { id: 'salary' } }, { id: 'r-1' }))).toBe('refused no_access')
      expect(codeOf(await read({ ...BY_ID, where: [{ column: 'salary', is: 'more', value: 1 }] }))).toBe('refused no_access')
    })

    test('the account, the address and the settings', async () => {
      const attempt = async (settings: JsonObject, password = shop.secret) => {
        shop.connections.other = { settings: { ...shop.settings, ...settings }, password }
        const outcome = await read(BY_ID, { id: 'r-1' }, { connection: 'other' })
        expect(JSON.stringify(outcome)).not.toContain(password)
        return codeOf(outcome)
      }
      expect(await attempt({ database: 'nothing_here' })).toBe('refused no_login')
      expect(await attempt({ user: 'nobody_here' })).toBe('refused no_login')
      expect(await attempt({}, 'another-secret')).toBe('refused no_login')
      expect(await attempt({ port: 1 })).toBe('not_sent not_reachable')
      expect(await attempt({ host: 'nothing.invalid' })).toBe('not_sent not_reachable')
      // the certificate that a new server makes for itself is of no authority
      expect(await attempt({ tls: 'verify' })).toBe('not_sent not_trusted')
      expect(await attempt({})).toBe('done')
    }, 20_000)

    test('a connection that the server closed is not used again', async () => {
      expect(codeOf(await read(BY_ID, { id: 'r-1' }))).toBe('done')
      for (const { id } of await shop.run('select session_id as id from sys.dm_exec_sessions where login_name = @p1', [shop.reader])) await shop.run(`kill ${id}`)
      expect(codeOf(await read(BY_ID, { id: 'r-1' }))).toBe('done')
    })

    test('a table that another program holds does not hold the agent for ever', async () => {
      const holding = shop.run("begin transaction; update shop.countries set name = 'x'; waitfor delay '00:00:01.5'; rollback transaction")
      // on a busy machine the other program begins later than one would think
      const held = "select count(*) as n from sys.dm_tran_locks where request_mode = 'X' and resource_database_id = db_id()"
      while (Number((await server.script(shop.settings.database, held))[0]!.n) === 0) await Bun.sleep(20)
      expect(codeOf(await read({ table: 'shop.countries', columns: { id: 'code' }, limit: 5 }, {}, { timeoutMs: 500 }))).toBe('not_known timeout')
      await holding
      expect(idsOf(await read({ table: 'shop.countries', columns: { id: 'code' }, limit: 5 }))).toEqual(['DE'])
    })
  })
})
