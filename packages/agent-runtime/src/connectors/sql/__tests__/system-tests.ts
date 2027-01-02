/**
 * What the connector for databases does on a real MySQL, MariaDB or Oracle, and on a made-up warehouse. The same questions as in
 * `read.integration.ts` and in `sqlserver.container.ts`, written once for every system of the common frame: `mysql.container.ts`,
 * `oracle.container.ts` and `snowflake.integration.ts` run them.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { databaseEvidence, type DatabaseNeed } from '@nexgile/agent-ontology/evidence'
import type { SqlEngine } from '@nexgile/agent-ontology/from-sql'
import type { JsonObject, ToolCall, ToolOutcome } from '../../../contracts/index.ts'
import { startDatabase, type TestDatabase, type TestSystem } from '../../../testing/databases.ts'
import { oldOracle } from '../../../testing/old-oracle.ts'
import { connectorTests } from '../../../testing/index.ts'
import { startProxy } from '../../../testing/proxy.ts'
import { createSqlConnector, SqlSettingsSchema, type DatabaseLook, type SqlSettings } from '../index.ts'
import { secretOf } from '../secret.ts'
import { systemOf } from '../systems.ts'
import { ATTACKS } from './attacks.ts'
import { encryptionTests } from './encrypted.ts'
import { expectFortyReads } from './forty-reads.ts'
import { expectFoundAgain, type TableOfAType } from './found-again.ts'
import { expectReadsLikeAList, madeRows } from './random-reads.ts'
import { openSystemShop, type SystemShop } from './systems-world.ts'
import { expectSameTables, expectToldBefore } from './told-before.ts'
import { AROUND, BY_ID, callOf, rows } from './world.ts'

const text = { type: 'string' }
const RECORD: JsonObject = { type: 'object', properties: { id: text, name: text }, required: ['id', 'name'] }
const amount = { type: 'string', format: 'decimal' }
const NATURAL: Partial<ToolCall> = { outputSchema: null }
export const query = (text: string, more: JsonObject = {}): JsonObject => ({ query: text, limit: 10, ...more })
export const idsOf = (outcome: ToolOutcome): unknown => (outcome.kind === 'done' ? (outcome.output as Array<{ id: unknown }>).map(({ id }) => id) : `${outcome.kind} ${outcome.code}: ${outcome.message}`)
export const codeOf = (outcome: ToolOutcome): string => (outcome.kind === 'done' ? 'done' : `${outcome.kind} ${outcome.code}`)
const mia = 'mia@acme.test'
const ben = 'ben@acme.test'

export interface SystemUnderTest {
  system: SqlEngine
  /** Starts the server, and gives what opens a shop on it. */
  start(): Promise<Started>
  version: RegExp
  /** The digits of the longest number. */
  longest: number
  /** Bytes that only the statement of a read has. */
  marks: string
  /** The texts of the reads in what was sent, for a system that gets them between other things. */
  textsIn?(sent: string): string[]
  /** A query that works for minutes, with the column `id`. */
  slow(name: string): string
  /** How many reads the server works on for this account. */
  working(shop: SystemShop): Promise<number>
  /** Ends every session of the account at the server. */
  kill(shop: SystemShop): Promise<void>
  /** Types with values that a read has to find again in every way to compare. */
  again: Record<string, string[]>
  /** Types with values for every form that a field of an output can have. */
  told: Record<string, string[]>
  /** Types of which the database says too little. */
  unclear: string[]
  /** `v` in a statement, for a column of this type. */
  literal(type: string, value: string): string
  /** Attacks as values of a column that finds more than the one value, by the rules of the database itself. */
  alsoFound(shop: SystemShop, value: string): string[] | Promise<string[]>
  /** Queries with a word that changes something, or an own way around the look at the words. */
  changing(shop: SystemShop): string[]
  /** Rights, one after the other, and what the refusal has to name. `$user`: the account. */
  rights(shop: SystemShop): Array<[name: string, says: string, ...rights: string[]]>
  /** What the refusal of an account that may write tells the administrator to run. */
  howToRead: RegExp
  /** What an account without a right for a table reads in the test of its connection. */
  readsNothing: 'no_access' | null
  /** What a table that is not there is called, and a database. */
  missingIs: 'no_table' | 'no_access'
  noDatabaseIs: 'no_login' | 'no_table'
  /** The code with which the transaction for reading refuses a write. Null: the system has no such transaction. */
  refusesWrite: string | null
  /** The settings of an account that is not there. Absent: another user. */
  nobody?: JsonObject
  /** The settings of a database that is not there. */
  elsewhere?: JsonObject
}

const plainTexts = (sent: string): string[] => [...sent.matchAll(/select [^;\0-\x1f]*?order_no[^;\0-\x1f]*/g)].map(([all]) => all.replace(/[^\x20-\x7e][\s\S]*$/, ''))
/** Of the warehouses that are asked in JSON. */
export const textsInJson = (sent: string): string[] => [...sent.matchAll(/"(?:statement|query)":("(?:[^"\\]|\\.)*")/g)].map(([, text]) => JSON.parse(text!) as string)

export interface Started {
  /** Where it is, for a door before it that has certificates. */
  server: Pick<TestDatabase, 'host' | 'port' | 'certificates'>
  openShop(): Promise<SystemShop>
  stop(): Promise<void>
}
/** A server of its own for the tests of a system that runs on a machine. */
export const startSystem = (system: TestSystem, { alphabet }: { /** Of Oracle: one that is not kept in Unicode. */ alphabet?: string } = {}) => async (): Promise<Started> => {
  const server = await startDatabase(system)
  const old = alphabet === undefined ? null : await oldOracle(server, alphabet)
  return { server, openShop: () => openSystemShop(system, old ?? server), stop: async () => { await old?.stop(); await server.stop() } }
}

export function systemTests({ system, start, howToRead, readsNothing, missingIs, noDatabaseIs, refusesWrite, nobody = { user: 'nobody_here' }, elsewhere = { database: 'nothing_here' }, version, longest, marks, textsIn = plainTexts, slow, working, kill, again, told, unclear, literal, alsoFound, changing, rights }: SystemUnderTest, more: (shop: () => SystemShop, read: (...call: Parameters<typeof callOf>) => Promise<ToolOutcome>) => void): void {
  let started: Started
  beforeAll(async () => {
    started = await start()
  }, 240_000)
  afterAll(() => started?.stop(), 30_000)

  const isOverHttp = systemOf({ system } as SqlSettings).addressOf !== undefined

  describe(`the tests of every connector, with a proxy before ${system}`, () => {
    connectorTests(async () => {
      const shop = await started.openShop()
      const { q, t, types } = shop
      await shop.run(`create table ${t('shop.people')} (${q('id')} ${types.text}${shop.key}, ${q('name')} ${types.text}, ${q('internal')} ${types.text})`)
      await shop.run(shop.insertMany('shop.people', ['id', 'name', 'internal'], ["'r-1', 'Ada ✓ 你好', 'secret'"]))
      await shop.grant('shop.people')
      const proxy = await startProxy({ host: shop.settings.host, port: shop.settings.port! }, Buffer.from(marks), isOverHttp)
      shop.connections.people = { settings: { ...shop.settings, host: '127.0.0.1', port: proxy.port }, password: shop.secret }
      // a new connection can take longer than a test about a slow read waits
      expect((await shop.connector.look('sales', 'people', { needs: [], queries: [] })).ok).toBe(true)
      return {
        connector: shop.connector,
        read: (id) => callOf({ table: 'shop.people', columns: { id: 'id', name: 'name', internal: 'internal' }, where: [{ column: 'id', is: 'equals', value: '${input.id}' }], limit: 5 }, { id }, { connection: 'people', outputSchema: RECORD }),
        write: null,
        knowsKeys: false,
        foreignOperation: { method: 'GET', path: '/people' },
        records: async () => (await shop.run(`select ${q('id')} from ${t('shop.people')} order by 1`)).map((row) => String(row.id)),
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

  describe(system, () => {
    let shop: SystemShop
    beforeAll(async () => {
      shop = await started.openShop()
    }, 60_000)
    afterAll(() => shop?.close(), 30_000)
    const read = (...call: Parameters<typeof callOf>): Promise<ToolOutcome> => shop.connector.read(callOf(...call))
    const table = (more: JsonObject): JsonObject => ({ table: 'shop.orders', columns: { id: 'order_no' }, order: [{ column: 'order_no', direction: 'up' }], limit: 10, ...more })
    const where = async (column: string, is: string, value?: unknown, input: JsonObject = {}, connection = 'warehouse') => idsOf(await read(table({ where: [{ column, is, ...(value !== undefined && { value: value as string }) }] }), input, { connection }))
    const orders = () => shop.t('shop.orders')
    const c = (name: string) => shop.q(name)
    /** A table with the columns `id`, from 0 on, and `v`. */
    const makeTable = async (name: string, { type, values }: TableOfAType): Promise<void> => {
      await shop.run(`create table ${shop.t(name)} (${c('id')} ${shop.types.int}${shop.key}, ${c('v')} ${type})`)
      await shop.grant(name)
      for (const [id, value] of values.entries()) await shop.run(`insert into ${shop.t(name)} (${c('id')}, ${c('v')}) select ${id}, ${literal(type, value)}${shop.dual}`)
    }

    test('any conditions, orders, limits and names of fields give what a plain list gives', async () => {
      const { rows: made } = madeRows(1)
      const { types } = shop
      const COLUMNS = { id: types.int, n: types.int, net: types.net, c0: types.word, c1: types.wide, yes: types.yes, day: types.day, at: types.moment }
      await shop.run(`create table ${shop.t('shop.made')} (${Object.entries(COLUMNS).map(([name, type]) => `${c(name)} ${type}`).join(', ')})`)
      const written = (name: string, value: unknown): string => (value === null ? 'null' : typeof value === 'boolean' ? shop.yes(value) : typeof value === 'number' ? String(value) : shop.value(name === 'day' ? 'day' : name === 'at' ? 'moment' : 'text', String(value)))
      await shop.run(shop.insertMany('shop.made', Object.keys(COLUMNS), made.map((row) => Object.keys(COLUMNS).map((name) => written(name, row[name])).join(', '))))
      await shop.grant('shop.made')
      // for Oracle a text without a letter is no value at all
      const kept = shop.is.emptyNothing ? made.map((row) => ({ ...row, c0: row.c0 === '' ? null : row.c0! })) : made
      await expectReadsLikeAList(shop.connector, 'shop.made', kept, Array.from({ length: 300 }, (_, seed) => seed))
    }, 60_000)

    test('the same 40 reads as on every other database give the same rows', async () => {
      await expectFortyReads(system, shop.connector, (statement) => shop.run(statement), shop.grant)
    }, 30_000)

    describe('what the watch over the business map learns', () => {
      const need = (...tables: DatabaseNeed['tables']): DatabaseNeed => ({ kind: 'database', ref: 'warehouse', tables, query: null })
      const ORDERS = need({ table: 'shop.orders', columns: [{ name: 'order_no' }, { name: 'amount' }, { name: 'shipped_at' }, { name: 'placed_at' }, { name: 'photo' }], key: ['order_no'] })
      const look = async (needs: DatabaseNeed[], queries: Record<string, JsonObject> = {}, connection = 'warehouse'): Promise<Extract<DatabaseLook, { ok: true }>> => {
        const seen = await shop.connector.look('sales', connection, { needs, queries: Object.entries(queries).map(([name, operation]) => ({ name, operation })) })
        if (!seen.ok) throw new Error(`${seen.code}: ${seen.message}`)
        return seen
      }

      test('which tables there are, and only those described that somebody needs', async () => {
        const { now } = await look([ORDERS, need({ table: 'countries', columns: [] }), need({ table: 'shop.nothing', columns: [] })])
        expect(now.engine).toBe(system)
        expect(now.tables.map(({ name }) => name)).toContain('tickets')
        expect([...now.described.keys()].toSorted()).toEqual(['shop.countries', 'shop.orders'])
        expect(databaseEvidence(ORDERS, now, 'object/order')).toMatchObject({ ok: true, evidence: { missing: [], wrong: [], facts: {
          'shop.orders.order_no': { sort: 'text' }, 'shop.orders.amount': { sort: 'decimal' }, 'shop.orders.shipped_at': { sort: 'date-time' }, 'shop.orders.placed_at': { sort: 'date-time' }, 'shop.orders.photo': { sort: 'binary' }, 'shop.orders (order_no)': { says: { unique: 'yes' } },
        } } })
        expect((await look([])).now.tables).toEqual([])
      })

      test('a column that is gone, one of another sort, and a table that the account may not read', async () => {
        await shop.run(`create table ${shop.t('shop.bills')} (${c('id')} ${shop.types.int}${shop.key}, ${c('total')} ${shop.types.net}, ${c('day')} ${shop.types.day})`)
        const BILLS = need({ table: 'shop.bills', columns: [{ name: 'id' }, { name: 'total' }, { name: 'day' }], key: ['id'] })
        const seen = async () => databaseEvidence(BILLS, (await look([BILLS])).now, 'object/bill')
        const hidden = await seen()
        await shop.grant('shop.bills')
        const before = await seen()
        await shop.run(`alter table ${shop.t('shop.bills')} rename column ${c('total')} to ${c('sum')}`)
        await shop.run(shop.retype('shop.bills', 'day', shop.types.text))
        const after = await seen()
        await shop.run(`drop table ${shop.t('shop.bills')}`)
        const whole = { ok: true, evidence: { missing: [{ place: 'shop.bills', isWhole: true }], facts: {} } }
        // some systems say to such an account that the table is there
        if (hidden.ok) expect(hidden).toMatchObject(whole)
        else expect(hidden.why).toBe('The account of the connection may not read the table "shop.bills".')
        expect({ before, after, gone: await seen() }).toMatchObject({
          before: { ok: true, evidence: { missing: [], wrong: [], facts: { 'shop.bills.total': { sort: 'decimal' }, 'shop.bills.day': { sort: shop.is.dayWithTime ? 'date-time' : 'date' } } } },
          after: { ok: true, evidence: { missing: [{ place: 'shop.bills.total', isWhole: false }], wrong: [], facts: { 'shop.bills': { names: { sum: 'decimal' } }, 'shop.bills.day': { sort: 'text' } } } },
          gone: whole,
        })
      })

      test('the columns of a query that a person wrote, which never runs, and what is gone in one', async () => {
        const { queries } = await look([ORDERS], {
          sums: query(`select ${c('country')} as country, sum(${c('amount')}) as total, max(${c('shipped_at')}) as last from ${orders()} where ${c('country')} = :country group by ${c('country')}`),
          person: query(`select ${c('order_no')} as no from ${orders()} where ${c('buyer_mail')} = :for_person`, { person: 'in_query' }),
          column: query(`select ${c('totals')} from ${shop.t('shop.tickets')}`), table: query(`select ${c('x')} from ${shop.t('shop.nothing')}`), right: query(`select 'a' as one${shop.dual}`),
        })
        const named = shop.bare
        expect(queries.get('sums')).toEqual({ kind: 'columns', columns: [{ name: named('country'), kind: 'text', type: 'text' }, { name: named('total'), kind: 'decimal', type: 'decimal' }, { name: named('last'), kind: 'moment', type: 'date-time without a zone' }] })
        expect(queries.get('person')).toEqual({ kind: 'columns', columns: [{ name: named('no'), kind: 'text', type: 'text' }] })
        expect(queries.get('column')).toEqual({ kind: 'gone', message: expect.stringContaining('totals'), isTable: false })
        expect(queries.get('table')).toMatchObject({ kind: missingIs === 'no_table' ? 'gone' : 'not_read' })
        expect(queries.get('right')).toEqual({ kind: 'columns', columns: [{ name: named('one'), kind: 'text', type: 'text' }] })
      })

      test('a look that fails says why, without a secret', async () => {
        shop.connections.nobody = { settings: { ...shop.settings, ...nobody }, password: shop.wrongSecret }
        const seen = [await shop.connector.look('sales', 'nobody', { needs: [ORDERS], queries: [] }), await shop.connector.look('sales', 'warehouse', { needs: [ORDERS], queries: [] }, AbortSignal.abort())]
        expect(seen).toMatchObject([{ ok: false, code: 'no_login' }, { ok: false, code: 'canceled' }])
        expect(JSON.stringify(seen)).not.toContain(shop.wrongSecret)
        expect((await look([ORDERS])).now.described.size).toBe(1)
      })
    })

    test('what it has for a list that is kept: its tables with their keys and where these lead, and no row (CMP-3)', async () => {
      const { q, t } = shop
      const run = (statement: string) => shop.run(statement)
      await run(`create table ${t('shop.key_parents')} (${q('a')} int, ${q('b')} int not null, ${q('c')} int not null, primary key (${q('c')}, ${q('b')}))`)
      await run(`create table ${t('shop.key_children')} (${q('pb')} int, ${q('id')} int not null, ${q('pc')} int, primary key (${q('id')}), foreign key (${q('pc')}, ${q('pb')}) references ${t('shop.key_parents')} (${q('c')}, ${q('b')}))`)
      for (const table of ['key_parents', 'key_children']) await shop.grant(`shop.${table}`)
      const signal = AbortSignal.timeout(60_000)
      const contents = await shop.connector.contents('sales', 'warehouse', signal)
      const of = (name: string) => contents.tables.find((table) => table.schema === 'shop' && table.name === name)
      expect([contents.hasKeys, contents.isCut, of('hidden')]).toEqual([true, false, undefined])
      expect(of('key_parents')).toMatchObject({ kind: 'table', primaryKey: ['c', 'b'], references: [], columns: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] })
      expect(of('key_children')).toMatchObject({ primaryKey: ['id'], references: [{ columns: ['pc', 'pb'], to: { schema: 'shop', name: 'key_parents' }, toColumns: ['c', 'b'] }] })
      expect(of('ticket_view')).toMatchObject({ kind: 'view', primaryKey: [], references: [] })
      expect(JSON.stringify(contents)).not.toContain('acme.test')
      // a warehouse in the cloud is not woken up for it
      const isLeftAsleep = ['snowflake', 'databricks', 'bigquery', 'redshift'].includes(system)
      expect(await shop.connector.answers('sales', 'warehouse', signal)).toEqual(isLeftAsleep ? null : { ok: true })
      shop.connections.nobody = { settings: { ...shop.settings, ...(nobody ?? { user: 'nobody' }) } as JsonObject, password: shop.secret }
      const refused = await shop.connector.answers('sales', 'nobody', signal)
      if (isLeftAsleep) expect(refused).toBeNull()
      else expect(refused).toMatchObject({ ok: false, code: expect.stringMatching(/^(no_login|no_access)$/) })
    }, 90_000)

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
        // the server alone could cut the third digit and find it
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
        for (const value of ['%', 'r_', '[r]', 'r[-]', '\\r', '^', '|']) expect({ value, found: await where('order_no', 'begins_with', value) }).toEqual({ value, found: [] })
        expect(await where('lines', 'begins_with', 7)).toEqual(['r-3'])
        expect(await where('amount', 'begins_with', '80.')).toEqual(['r-2'])
        expect(await where('price', 'is_empty')).toEqual(['r-3'])
        expect(await where('price', 'is_not_empty')).toEqual(['r-1', 'r-2'])
        expect(await where('note', 'is_empty')).toEqual(['r-1', 'r-2', 'r-3'])
        expect(await where('open', 'equals', false)).toEqual(['r-2'])
        expect(await where('open', 'equals', 'true')).toEqual(['r-1', 'r-3'])
      })

      test('letters of another width or with another accent are another value', async () => {
        await shop.run(shop.insertMany('shop.orders', ['order_no', 'code', 'buyer_mail'], ["'x-é', 'é', 'signs'"]))
        try {
          expect(await where('order_no', 'equals', 'r-\uff11')).toEqual([])
          expect(await where('order_no', 'begins_with', '\uff52-')).toEqual([])
          expect(await where('code', 'equals', '\uff21')).toEqual([])
          expect(await where('order_no', 'one_of', ['r-\uff11', 'r-2'])).toEqual(['r-2'])
          expect(await where('order_no', 'equals', 'x-e')).toEqual([])
          expect(await where('order_no', 'begins_with', 'x-e')).toEqual([])
          expect(await where('code', 'equals', 'é')).toEqual(['x-é'])
          expect(await where('order_no', 'begins_with', 'x-é')).toEqual(['x-é'])
          // whether capital letters matter is left to the database: they do for Oracle, and not for a usual MySQL
          expect(await where('order_no', 'equals', 'R-1')).toEqual(shop.is.strictAboutCapitals ? [] : ['r-1'])
          expect(await where('order_no', 'equals', 'X-É')).toEqual(shop.is.strictAboutCapitals ? [] : ['x-é'])
        } finally {
          await shop.run(`delete from ${orders()} where ${c('buyer_mail')} = 'signs'`)
        }
      })

      test('a value that does not fit its column is refused, and never cut or guessed', async () => {
        for (const [column, value] of [['lines', 'r-1'], ['amount', '1,5'], ['amount', '1e3'], ['due', '31.03.2027'], ['due', '2027-02-30'], ...(shop.is.dayWithTime ? [] : [['due', '2027-03-31T10:00:00Z']]), ['shipped_at', 'yesterday'], ['open', 'yes'], ['photo', 'a']]) {
          expect({ column, value, said: await where(column!, 'equals', value) }).toEqual({ column, value, said: expect.stringMatching(/^refused bad_input: /) })
        }
        // more digits than any number of the column has
        for (const value of [`${'9'.repeat(longest)}9`, `120.${'0'.repeat(longest)}1`]) expect(await where('amount', 'equals', value)).toStartWith('refused bad_input: ')
        expect(await where('amount', 'equals', '9'.repeat(longest))).toEqual([])
        // no whole number, and more than the column can hold: no row has it
        expect(await where('lines', 'equals', '7.5')).toEqual([])
        expect(await where('lines', 'equals', '99999999999')).toEqual([])
        expect(await where('lines', 'less', '99999999999')).toEqual(['r-1', 'r-2', 'r-3'])
      })

      test('order, limit and whether there is more', async () => {
        const down = table({ order: [{ column: 'country', direction: 'down' }, { column: 'amount', direction: 'down' }], limit: 2 })
        expect(await read(down)).toMatchObject({ kind: 'done', more: true, output: [{ id: 'r-3' }, { id: 'r-1' }], notes: [] })
        // exactly as many rows as the limit, and one more
        expect(await read(table({ limit: 3 }))).toMatchObject({ kind: 'done', more: false, output: [{}, {}, {}] })
        expect(await read(table({ limit: 2 }))).toMatchObject({ kind: 'done', more: true, output: [{}, {}] })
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

      test('names in capitals, with a space, an umlaut, a word of SQL, points and quotes are only names', async () => {
        const { odd } = shop
        await shop.run(`update ${orders()} set ${c(odd)} = 'here' where ${c('order_no')} = 'r-1'`)
        expect(await read(table({ columns: { id: odd }, where: [{ column: odd, is: 'equals', value: 'here' }] }))).toMatchObject({ kind: 'done', output: [{ id: 'here' }] })
        const names = ['CUSTOMER NO', 'kleine Größe', 'select', 'Straße', 'c0', 'CamelCase', '1st', 'a-b']
        await shop.run(`create table ${shop.t('shop.Größen & Maße')} (${names.map((name) => `${c(name)} ${shop.types.int}`).join(', ')})`)
        await shop.run(shop.insertMany('shop.Größen & Maße', names, [names.map((_, index) => index).join(', '), names.map(() => 100).join(', ')]))
        await shop.grant('shop.Größen & Maße')
        const fields = Object.fromEntries(names.map((name, index) => [`f${index}`, name]))
        expect(await read({ table: 'shop."Größen & Maße"', columns: fields, where: names.map((column, index) => ({ column, is: 'equals', value: index })), order: names.map((column) => ({ column, direction: 'down' })), limit: 5 }, {}, NATURAL)).toMatchObject({ kind: 'done', output: [Object.fromEntries(names.map((_, index) => [`f${index}`, index]))] })
        for (const name of ['order_no] from shop.orders --', 'order_no; drop table shop.orders', "order_no' or 1=1", '*', '@@version', '1', 'order_no` from shop.orders -- ']) expect({ name, code: codeOf(await read({ table: 'shop.tickets', columns: { id: name }, limit: 1 })) }).toEqual({ name, code: 'refused no_column' })
        for (const name of ['shop.orders where 1=1', 'shop.orders; select 1', '"shop.orders"', 'nothing.shop.orders']) expect({ name, code: codeOf(await read(table({ table: name }))) }).toEqual({ name, code: expect.stringMatching(/^refused no_(table|access)$/) as unknown as string })
      })
    })

    describe('a query that a person wrote', () => {
      test('takes its parameters by name, with their types', async () => {
        const ids = (outcome: ToolOutcome) => (outcome.kind === 'done' ? (outcome.output as JsonObject[]).map((row) => row.id ?? row.ID) : idsOf(outcome))
        expect(await read(query(`select ${c('order_no')} as id, ':id' as said from ${orders()} where (${c('order_no')} = :id or ${c('buyer_mail')} = :mail) and :id <> 'x' -- :nothing\n order by 1 desc;`), { id: 'r-3', mail: mia }, { outputSchema: rows({ id: text, said: text }) })).toMatchObject({ kind: 'done', output: [{ id: 'r-3', said: ':id' }, { id: 'r-2', said: ':id' }, { id: 'r-1', said: ':id' }] })
        const many = `select ${c('order_no')} as id from ${orders()} where ${c('order_no')} in (${shop.itemsOf(':ids')}) order by 1`
        expect(ids(await read(query(many), { ids: ['r-1', 'r-2'] }))).toEqual(['r-1', 'r-2'])
        // a list of 200,000 letters
        expect(ids(await read(query(many), { ids: ['r-3', ...Array.from({ length: 400 }, (_, index) => `${index}`.repeat(200))] }))).toEqual(['r-3'])
        expect(ids(await read(query(`select ${c('order_no')} as id from ${orders()} where ${c('amount')} > :least and ${c('open')} = :open and ${c('lines')} = :lines order by 1`), { least: 100.5, open: true, lines: 7 }))).toEqual(['r-3'])
        expect(ids(await read(query(`select ${c('order_no')} as id from ${orders()} where :country is null or ${c('country')} = :country order by 1`), {}))).toEqual(['r-1', 'r-2', 'r-3'])
        expect(ids(await read(query(`select ${c('order_no')} as id from ${orders()} where ${c('order_no')} = :id`), {}))).toEqual([])
        const long = 'x'.repeat(9_000)
        expect(await read(query(`select length(:long) as n${shop.dual}`), { long }, { outputSchema: rows({ n: { type: 'integer' } }) })).toMatchObject({ kind: 'done', output: [{ n: 9_000 }] })
      })

      test('the limit holds for it too, and its order stays', async () => {
        expect(await read(query(`select ${c('order_no')} as id from ${orders()} order by ${c('amount')} desc`, { limit: 2 }))).toMatchObject({ kind: 'done', more: true, output: [{ id: 'r-3' }, { id: 'r-1' }] })
        expect(await read(query(`select a.${c('id')} as id from ${shop.t('shop.tickets')} a cross join ${shop.t('shop.tickets')} b cross join ${shop.t('shop.tickets')} c cross join ${shop.t('shop.tickets')} d`, { limit: 1000 }), {}, NATURAL)).toMatchObject({ kind: 'done', more: true })
        expect(codeOf(await read(BY_ID, { id: 'r-1' }))).toBe('done')
      })

      test('mistakes in it are said without a value', async () => {
        expect(await read(query(`select ${c('nothing')} from ${shop.t('shop.tickets')}`))).toMatchObject({ kind: 'refused', code: 'no_column', message: expect.stringContaining('nothing') })
        expect(await read(query(`select a frm ${orders()} b c`))).toMatchObject({ kind: 'refused', code: 'bad_query' })
        expect(await read(query(`select ${c('id')} as a, ${c('owner')} as a from ${shop.t('shop.tickets')}`))).toMatchObject({ kind: 'refused', code: 'bad_query' })
        const wrong = await read(query(`select ${c('order_no')} as id from ${orders()} where ${c('lines')} = :lines`), { lines: 'secret-4711' })
        expect(wrong).toMatchObject({ kind: 'refused', code: 'bad_input' })
        expect(JSON.stringify(wrong)).not.toContain('4711')
      })
    })

    describe('values', () => {
      test('what a read gave is found again in every way to compare', async () => {
        shop.connections.berlin = { settings: { ...shop.settings, time_zone: 'Europe/Berlin' }, password: shop.secret }
        await expectFoundAgain(shop.connector, ['warehouse', 'berlin'], again, makeTable)
      }, 120_000)

      test('what a read can never make of a column is told at the first look, for every form of a field', async () => {
        await expectToldBefore(shop.connector, told, unclear, makeTable, (name) => `select ${c('v')} from ${shop.t(name)}`)
      }, 120_000)

      test('a time in a question is the same moment as the time in the answer', async () => {
        shop.connections.berlin = { settings: { ...shop.settings, time_zone: 'Europe/Berlin' }, password: shop.secret }
        await shop.run(`update ${orders()} set ${c('shipped_at')} = ${shop.value('local', '2027-07-01T12:00:00')}, ${c('placed_at')} = ${shop.value('moment', '2027-07-01T10:00:00Z')}, ${c('due')} = ${shop.value('day', '2027-07-01')} where ${c('order_no')} = 'r-1'`)
        try {
          for (const column of ['shipped_at', 'placed_at']) {
            const answer = await read(table({ columns: { at: column }, where: [{ column, is: 'is_not_empty' }] }), {}, { ...NATURAL, connection: 'berlin' })
            const at = answer.kind === 'done' ? (answer.output as [{ at: string }])[0].at : codeOf(answer)
            expect({ column, at }).toEqual({ column, at: '2027-07-01T10:00:00Z' })
            expect({ column, found: await where(column, 'equals', at, {}, 'berlin') }).toEqual({ column, found: ['r-1'] })
            expect({ column, found: await where(column, 'less', '2027-07-01T10:00:01Z', {}, 'berlin') }).toEqual({ column, found: ['r-1'] })
            expect({ column, found: await where(column, 'less', '2027-07-01T10:00:00Z', {}, 'berlin') }).toEqual({ column, found: [] })
            // a time that is finer than the column is none of its times, and lies behind the one that would be cut out of it
            expect({ column, found: await where(column, 'equals', '2027-07-01T10:00:00.0000001Z', {}, 'berlin') }).toEqual({ column, found: [] })
            expect({ column, found: await where(column, 'less', '2027-07-01T10:00:00.0000001Z', {}, 'berlin') }).toEqual({ column, found: ['r-1'] })
            expect({ column, found: await where(column, 'at_least', '2027-07-01T10:00:00.0000001Z', {}, 'berlin') }).toEqual({ column, found: [] })
            // a day begins at midnight in Berlin
            expect({ column, found: await where(column, 'at_least', '2027-07-01', {}, 'berlin') }).toEqual({ column, found: ['r-1'] })
          }
          expect(await where('due', 'equals', '2027-07-01', {}, 'berlin')).toEqual(['r-1'])
          expect(await where('due', 'begins_with', '2027-07', {}, 'berlin')).toEqual(['r-1'])
          // a day that is kept with midnight stays this day
          expect(await read(table({ columns: { id: 'order_no', due: 'due' }, limit: 1 }), {}, { connection: 'berlin', outputSchema: rows({ id: text, due: { type: 'string', format: 'date' } }) })).toMatchObject({ kind: 'done', output: [{ id: 'r-1', due: '2027-07-01' }] })
        } finally {
          await shop.run(`update ${orders()} set ${c('shipped_at')} = null, ${c('placed_at')} = null, ${c('due')} = null`)
        }
      })

      test('files, signs of every language, a text of 100,000 letters and one without a letter', async () => {
        // ten bytes
        const signs = 'ä你🧾x'
        const [long, sought] = [signs.repeat(Math.min(25_000, Math.floor((shop.longestText ?? 250_000) / 10))), signs.repeat(2_000)]
        await shop.run(`create table ${shop.t('shop.texts')} (${c('id')} ${shop.types.int}${shop.key}, ${c('v')} ${shop.types.long}, ${c('photo')} ${shop.types.photo})`)
        await shop.grant('shop.texts')
        const values = ['退款 استرداد 🧾 é "\\/\n', '', long, null, sought]
        for (const [id, value] of values.entries()) await shop.insert('shop.texts', { id, v: value }, 'photo')
        const all = await read({ table: 'shop.texts', columns: { id: 'id', v: 'v', photo: 'photo' }, order: [{ column: 'id', direction: 'up' }], limit: 10 }, {}, NATURAL)
        expect(all).toMatchObject({ kind: 'done', notes: [expect.stringContaining('"photo" holds files')] })
        expect(all.kind === 'done' && (all.output as { v: unknown; photo: unknown }[]).map(({ v, photo }) => [v, photo])).toEqual(values.map((value) => [shop.is.emptyNothing && value === '' ? null : value, null]))
        const found = async (is: string, value?: string) => idsOf(await read({ table: 'shop.texts', columns: { id: 'id' }, where: [{ column: 'v', is, ...(value !== undefined && { value: '${input.v}' }) }], order: [{ column: 'id', direction: 'up' }], limit: 10 }, { v: value ?? null }, NATURAL))
        expect({ whole: await found('equals', sought), almost: await found('equals', sought.slice(0, -1)), begins: await found('begins_with', sought.slice(0, 50)), empty: await found('is_empty'), not: await found('is_not_empty') }).toEqual({ whole: [4], almost: [], begins: [2, 4], empty: [1, 3], not: [0, 2, 4] })
        // a value of 100,000 letters stays one, and is refused before the database hears of it, as for every database
        expect(await found('equals', long)).toBe('refused bad_input: The value for "v" has more than 10,000 characters.')
        // of a short column no value is so long, and it stays a value
        expect(await where('order_no', 'equals', '${input.id}', { id: 'r-1'.repeat(3_333) })).toEqual([])
        expect(await where('order_no', 'one_of', '${input.ids}', { ids: ['r-1', 'r-1'.repeat(3_333)] })).toEqual(['r-1'])
        expect(await where('order_no', 'begins_with', '${input.id}', { id: 'r-1'.repeat(3_333) })).toEqual([])
      })

      test('an answer that is too large is refused, and the next read works', async () => {
        await shop.run(`create table ${shop.t('shop.large')} (${c('id')} ${shop.types.int}, ${c('v')} ${shop.types.long})`)
        await shop.grant('shop.large')
        // 3 MB in one text, or in as many as it takes, and then twice of it
        const { longestText } = shop
        for (let left = 3_000_000; left > 0; left -= longestText ?? left) await shop.insert('shop.large', { id: 1, v: 'x'.repeat(longestText ?? left) })
        const twice = `insert into ${shop.t('shop.large')} (${c('id')}, ${c('v')}) select 2, ${longestText === undefined ? `concat(${c('v')}, ${c('v')})` : c('v')} from ${shop.t('shop.large')} where ${c('id')} = 1`
        for (let times = longestText === undefined ? 1 : 2; times > 0; times--) await shop.run(twice)
        const one = (id: number) => read({ table: 'shop.large', columns: { id: 'id', v: 'v' }, where: [{ column: 'id', is: 'equals', value: id }], limit: 200 }, {}, NATURAL)
        expect(codeOf(await one(1))).toBe('done')
        expect(codeOf(await one(2))).toBe('refused too_large')
        expect(codeOf(await read(query(`select a.${c('v')} as a, b.${c('v')} as b from ${shop.t('shop.large')} a, ${shop.t('shop.large')} b`, { limit: 1000 }), {}, NATURAL))).toBe('refused too_large')
        expect(codeOf(await read(BY_ID, { id: 'r-1' }))).toBe('done')
      }, 30_000)
    })

    describe('nothing can change the query or the data', () => {
      test('more than 30 attacks through a value: the server gets the same text each time, and finds exactly this value', async () => {
        const proxy = await startProxy({ host: shop.settings.host, port: shop.settings.port! }, Buffer.from(marks), isOverHttp)
        shop.connections.watched = { settings: { ...shop.settings, host: '127.0.0.1', port: proxy.port, at_once: 1 }, password: shop.secret }
        try {
          const inQuery = query(`select ${c('order_no')} as id from ${orders()} where ${c('order_no')} = :id`)
          expect(ATTACKS.length).toBeGreaterThan(30)
          const count = async () => (await shop.run(`select count(*) as n from ${orders()}`))[0]
          const before = await count()
          for (const operation of [BY_ID, inQuery]) {
            expect(codeOf(await read(operation, { id: 'r-1' }, { connection: 'watched' }))).toBe('done')
            for (const id of ATTACKS) expect({ id, found: idsOf(await read(operation, { id }, { connection: 'watched' })) }).toEqual({ id, found: operation === inQuery ? await alsoFound(shop, id) : [] })
          }
          // no value stands in the text of a statement: each text that names the table is one of two
          const statements = new Set(textsIn(proxy.taken().toString('latin1')).filter((all) => all.includes('order_no') && all.includes('where')))
          expect([...statements].filter((statement) => /union|sleep|drop|1=1|salary/i.test(statement))).toEqual([])
          expect(statements.size).toBeGreaterThan(0)
          expect(await count()).toEqual(before)
          // a record that is really called like this is found, and nothing beside it
          for (const id of ATTACKS.filter((id) => id.length <= 100 && id !== '\u202er-1')) {
            await shop.insert('shop.orders', { order_no: id, buyer_mail: 'attack' })
            expect(idsOf(await read(BY_ID, { id }))).toEqual([id])
            await shop.run(`delete from ${orders()} where ${c('buyer_mail')} = 'attack'`)
          }
        } finally {
          await shop.run(`delete from ${orders()} where ${c('buyer_mail')} = 'attack'`)
          await proxy.close()
        }
      }, 60_000)

      test('a query with a word that changes something is refused, and so is a second statement', async () => {
        // what does not begin like a query is no read for the package either
        for (const text of changing(shop)) expect({ text, code: await read(query(text), {}, NATURAL).then(codeOf, (error: Error) => error.name) }).toEqual({ text, code: expect.stringMatching(/^(refused (read_only|bad_query|no_access|no_column)|TypeError)$/) as unknown as string })
        // our own look at the words says no, before the account or the transaction can
        const said = await read(query(`select 1 as id${shop.dual} for update`), {}, NATURAL)
        expect({ code: codeOf(said), message: said.kind === 'refused' && said.message }).toMatchObject({ code: 'refused read_only', message: expect.stringContaining('The query has the word "update"') })
        await expect(read(query(`select 1 as id${shop.dual}; select 2 as id${shop.dual}`))).rejects.toThrow()
        expect(await read(query(`select ${c('delete')} as id from (select 'update' as ${c('delete')}${shop.dual}) a -- insert`))).toMatchObject({ kind: 'done', output: [{ id: 'update' }] })
        expect(Number(Object.values((await shop.run(`select count(*) as n from ${shop.t('shop.log')}`))[0]!)[0])).toBe(0)
      })

      test('an account that can change something is refused, with the right it has and how to make a better one', async () => {
        for (const [name, says, ...given] of rights(shop)) {
          const { who, connect } = await shop.login(name)
          await shop.grant('shop.countries', 'select', who)
          for (const right of given) await shop.run(right.replaceAll('$user', who))
          shop.connections[name] = connect
          const outcome = await read(query(`select count(*) as id from ${shop.t('shop.countries')}`), {}, { ...NATURAL, connection: name })
          if (says === 'done') expect({ name, code: codeOf(outcome) }).toEqual({ name, code: 'done' })
          else {
            expect({ name, code: codeOf(outcome) }).toEqual({ name, code: 'refused too_many_rights' })
            expect({ name, message: outcome.kind === 'refused' && outcome.message }).toEqual({ name, message: expect.stringContaining(says) as unknown as string })
            expect({ name, message: outcome.kind === 'refused' && outcome.message }).toEqual({ name, message: expect.stringMatching(howToRead) as unknown as string })
            const tested = await shop.connector.test({ areaId: 'sales', connection: name })
            expect({ name, ok: tested.ok, last: tested.steps.at(-1) }).toMatchObject({ name, ok: false, last: { question: 'no_write', state: 'no', code: 'too_many_rights' } })
          }
        }
        shop.connections.root = shop.administrator
        expect(codeOf(await read(BY_ID, { id: 'r-1' }, { connection: 'root' }))).toBe('refused too_many_rights')
        expect(await shop.connector.inspect('sales', 'warehouse')).toMatchObject({ ok: true, report: { version: expect.stringMatching(version), refusal: null, canChange: null, warnings: [expect.stringContaining('not encrypted')] } })
      }, 60_000)

      test('the test of a connection asks one question after the other, and leaves nothing behind', async () => {
        expect(await shop.connector.test({ areaId: 'sales', connection: 'warehouse' })).toMatchObject({
          ok: true, version: expect.stringMatching(version),
          steps: [{ question: 'reached', state: 'yes' }, { question: 'certificate', state: 'not_tested' }, { question: 'sign_in', state: 'yes' }, { question: 'can_read', state: 'yes' }, { question: 'no_write', state: 'yes', message: 'It can only read. The server refused to make a table.' }],
        })
        const of = async (settings: JsonObject, password = shop.secret) => {
          shop.connections.tested = { settings: { ...shop.settings, ...settings }, password }
          const { ok, steps } = await shop.connector.test({ areaId: 'sales', connection: 'tested' })
          expect(JSON.stringify(steps)).not.toContain(password)
          return { ok, steps: steps.map(({ state }) => state).join(' '), code: steps.find(({ state }) => state === 'no')?.code }
        }
        expect(await of({ port: 1 })).toEqual({ ok: false, steps: 'no not_tested not_tested not_tested not_tested', code: 'not_reachable' })
        expect(await of({}, shop.wrongSecret)).toEqual({ ok: false, steps: 'yes not_tested no not_tested not_tested', code: 'no_login' })
        const { connect } = await shop.login('reads_nothing')
        if (readsNothing !== null) expect(await of(connect.settings, connect.password)).toEqual({ ok: false, steps: 'yes not_tested yes no not_tested', code: readsNothing })
        expect(await shop.tablesLike('nexgile_write')).toBe(0)
      }, 30_000)

      test('without the look at the words and at the rights, the transaction refuses a write, and the test of a connection finds that one is possible', async () => {
        await shop.run(`create table ${shop.t('shop.kept')} (${c('id')} ${shop.types.int}${shop.key})`)
        const settings = SqlSettingsSchema.parse(shop.administrator.settings)
        const signal = AbortSignal.timeout(20_000)
        const session = await systemOf(settings).open(settings, secretOf(settings, shop.administrator.password), signal, { ...AROUND, kept: new Map() })
        try {
          if (refusesWrite !== null) {
            const refused = await session.catalog(`insert into ${shop.t('shop.kept')} values (1)`, [], signal).then(() => null, (error: unknown) => (error as { code: unknown }).code)
            expect(String(refused)).toBe(refusesWrite)
            expect(await shop.run(`select ${c('id')} from ${shop.t('shop.kept')}`)).toEqual([])
          }
          const name = 'nexgile_write_test_0001'
          expect(await session.tryToWrite(name, signal)).toBe(true)
          // it is gone again: else a second one of this name could not be made
          expect(await session.tryToWrite(name, signal)).toBe(true)
        } finally {
          session.destroy()
        }
      }, 30_000)

      test('a write is refused without a word to the database', async () => {
        expect(await shop.connector.write(callOf(BY_ID, { id: 'r-1' }))).toMatchObject({ kind: 'refused', code: 'read_only' })
      })
    })

    describe('time', () => {
      const until = async (isDone: (count: number) => boolean) => {
        // sooner than a server notices by itself that a connection is gone
        for (const end = Date.now() + 2_500; !isDone(await working(shop)); ) {
          if (Date.now() > end) throw new Error(`the server works on ${await working(shop)} reads`)
          await Bun.sleep(20)
        }
      }

      test('a slow query ends after 5 seconds, in the database too', async () => {
        const begin = Date.now()
        const outcome = read(query(slow('slow-1')), {}, { ...NATURAL, timeoutMs: 60_000 })
        await until((count) => count === 1)
        expect(codeOf(await outcome)).toBe('not_known timeout')
        expect(Date.now() - begin).toBeWithin(4_900, 7_500)
        await until((count) => count === 0)
      }, 20_000)

      test('a shorter time of the call, and a cancel, end it in the database too', async () => {
        expect(codeOf(await read(query(slow('slow-2')), {}, { ...NATURAL, timeoutMs: 700 }))).toBe('not_known timeout')
        await until((count) => count === 0)
        const controller = new AbortController()
        const outcome = shop.connector.read(callOf(query(slow('slow-3')), {}, NATURAL), controller.signal)
        await until((count) => count === 1)
        controller.abort()
        expect(codeOf(await outcome)).toBe('not_known canceled')
        await until((count) => count === 0)
        expect(codeOf(await read(BY_ID, { id: 'r-1' }))).toBe('done')
      }, 20_000)

      test('with every connection busy, a read waits, and says so when its time is over', async () => {
        const connector = createSqlConnector({ connectionOf: () => Promise.resolve({ settings: { ...shop.settings, at_once: 1 }, password: shop.secret }) })
        try {
          const busy = connector.read(callOf(query(slow('slow-4')), {}, { ...NATURAL, timeoutMs: 1_500 }))
          await until((count) => count === 1)
          expect(codeOf(await connector.read(callOf(BY_ID, { id: 'r-1' }, { timeoutMs: 600 })))).toMatch(/^not_sent (timeout|busy|too_many_calls)$/)
          expect(codeOf(await busy)).toBe('not_known timeout')
          expect(codeOf(await connector.read(callOf(BY_ID, { id: 'r-1' })))).toBe('done')
        } finally {
          connector.close()
        }
      }, 20_000)
    })

    describe('in the name of a person', () => {
      const notes: JsonObject = { table: 'shop.open_notes', columns: { id: 'id', owner: 'owner' }, limit: 10 }
      const NOTES = { outputSchema: rows({ id: { type: 'integer' }, owner: text }) }
      const ownersOf = (outcome: ToolOutcome) => (outcome.kind === 'done' ? [...new Set((outcome.output as Array<{ owner: string }>).map(({ owner }) => owner))] : codeOf(outcome))

      test('a column of the person, and a query that names them', async () => {
        const of = async (more: JsonObject, forPerson: string | null) => ownersOf(await read({ ...notes, ...more }, {}, { ...NOTES, forPerson }))
        expect(await of({}, mia)).toBe('refused no_person_rule')
        expect(await of({ person: { column: 'owner' } }, mia)).toEqual([mia])
        expect(await of({ person: { column: 'owner' } }, null)).toBe('refused no_person')
        for (const person of ['\uff4dia@acme.test', 'mia@acme.test\u200b', 'm\u0131a@acme.test', 'mía@acme.test']) expect(await of({ person: { column: 'owner' } }, person)).toEqual([])
        const inQuery = `select ${c('id')} as id, ${c('owner')} as owner from ${shop.t('shop.open_notes')} where ${c('owner')} = :for_person`
        expect(ownersOf(await read({ query: inQuery, person: 'in_query', limit: 10 }, {}, { ...NOTES, forPerson: ben }))).toEqual([ben])
        expect(await of({}, null)).toEqual([mia, ben])
      })

      test('the Runtime knows the person by an id of its own, and the database by the address', async () => {
        const people: Record<string, string | null> = { '01a2': mia, '01a3': ben, '01a4': null }
        const connector = createSqlConnector({ connectionOf: () => Promise.resolve({ settings: shop.settings, password: shop.secret }), addressOf: (_area, person) => Promise.resolve(people[person] ?? null) })
        try {
          const seen = await Promise.all(Object.keys(people).map(async (forPerson) => ownersOf(await connector.read(callOf({ ...notes, person: { column: 'owner' } }, {}, { ...NOTES, forPerson })))))
          expect(seen).toEqual([[mia], [ben], 'refused no_address'])
        } finally {
          connector.close()
        }
      })
    })

    describe('a database that is not as it was', () => {
      test('a table that was renamed, and one that the account may not read', async () => {
        await shop.run(`create table ${shop.t('shop.old_name')} (${c('id')} ${shop.types.int})`)
        await shop.grant('shop.old_name')
        const old: JsonObject = { table: 'shop.old_name', columns: { id: 'id' }, limit: 1 }
        expect(codeOf(await read(old, {}, NATURAL))).toBe('done')
        await shop.run(shop.rename('shop.old_name', 'new_name'))
        // MySQL does not say to an account without a right for the table whether it is there
        expect(await read(old)).toMatchObject({ kind: 'refused', code: expect.stringMatching(/^no_(table|access)$/) })
        expect(codeOf(await read({ ...old, table: 'shop.hidden' }))).toMatch(/^refused no_(access|table)$/)
        expect(codeOf(await read(BY_ID, { id: 'r-1' }))).toBe('done')
      })

      test('the account, the address and the settings', async () => {
        const attempt = async (settings: JsonObject, password = shop.secret) => {
          shop.connections.other = { settings: { ...shop.settings, ...settings }, password }
          const outcome = await read(BY_ID, { id: 'r-1' }, { connection: 'other' })
          expect(JSON.stringify(outcome)).not.toContain(password)
          return codeOf(outcome)
        }
        expect(await attempt(elsewhere)).toBe(`refused ${noDatabaseIs}`)
        expect(await attempt(nobody)).toBe('refused no_login')
        expect(await attempt({}, shop.wrongSecret)).toBe('refused no_login')
        expect(await attempt({ port: 1 })).toBe('not_sent not_reachable')
        expect(await attempt({ host: 'nothing.invalid' }, shop.secretAt?.('https://nothing.invalid'))).toBe('not_sent not_reachable')
        expect(await attempt({ system: system === 'mysql' ? 'mariadb' : 'mysql' })).toMatch(/^(refused|not_sent) /)
        expect(await attempt({})).toBe('done')
      }, 30_000)

      test('a password that was changed while connections were open: the next read of the new one works, and the old one signs in no more', async () => {
        const { who, connect, change } = await shop.login('changing')
        await shop.grant('shop.countries', 'select', who)
        let { password } = connect
        const connector = createSqlConnector({ connectionOf: () => Promise.resolve({ ...connect, password }) })
        const now = async () => codeOf(await connector.read(callOf({ table: 'shop.countries', columns: { id: 'code' }, limit: 5 })))
        try {
          expect(await now()).toBe('done')
          password = await change()
          expect(await now()).toBe('done')
          password = connect.password
          expect(await now()).toBe('refused no_login')
        } finally {
          connector.close()
        }
      })

      test('a new password that the server does not know yet: the one before goes on beside it, and both are never shown', async () => {
        const { user, who, connect } = await shop.login('two')
        await shop.grant('shop.countries', 'select', who)
        const right = connect.password
        const connection = { ...connect, password: shop.wrongSecret, old: { value: right, uses: 0, used() { this.uses++ } } }
        const connector = createSqlConnector({ connectionOf: () => Promise.resolve({ ...connection }) })
        const now = async () => codeOf(await connector.read(callOf({ table: 'shop.countries', columns: { id: 'code' }, limit: 5 })))
        try {
          expect([await now(), connection.old.uses]).toEqual(['done', 1])
          // MySQL lets both hold, until the administrator takes the old one away
          if (system === 'mysql') {
            await shop.run(`alter user '${user}'@'%' identified by 'Another1' retain current password`)
            connection.old = { ...connection.old, uses: 0 }
            for (const [password, old] of [['Another1', 'wrong'], ['wrong', right]] as const) {
              Object.assign(connection, { password, old: { ...connection.old, value: old } })
              expect([password, await now()]).toEqual([password, 'done'])
            }
            await shop.run(`alter user '${user}'@'%' discard old password`)
            Object.assign(connection, { password: 'wrong 2', old: { ...connection.old, value: right } })
            expect(await now()).toBe('refused no_login')
          }
        } finally {
          connector.close()
        }
      })

      test('a connection that the server closed is not used again', async () => {
        expect(codeOf(await read(BY_ID, { id: 'r-1' }))).toBe('done')
        await kill(shop)
        expect(codeOf(await read(BY_ID, { id: 'r-1' }))).toBe('done')
      })
    })

    describe('an encrypted connection', () => {
      encryptionTests(system, () => started.server, () => shop, async (settings, password = shop.secretAt?.(`https://${String(settings.host)}:${String(settings.port)}`) ?? shop.secret) => {
        shop.connections.encrypted = { settings: JSON.parse(JSON.stringify({ ...shop.settings, ...settings })) as JsonObject, password }
        return await read(BY_ID, { id: 'r-1' }, { connection: 'encrypted' })
      })
    })

    more(() => shop, read)
  })
}

export { expectSameTables }

/** The address of the connection as a draft of the business map takes it. */
export const addressOf = ({ system, settings: { host, port, database, user }, secret }: SystemShop): string => `${system}://${user}:${secret}@${host}:${port}/${database}?encrypt=false`
