/** Rounds of the watch over a business map that rests on a real MySQL, MariaDB or Oracle: the same questions as in `sqlserver.container.ts`. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { openSystemShop, type SystemShop } from '../../connectors/sql/__tests__/systems-world.ts'
import { startDatabase, type TestDatabase, type TestSystem } from '../../testing/databases.ts'
import { DAY, financePackage, MINUTE, sourcesWorld, withEntries, type SourcesWorld } from './sources-world.ts'

export function watchTests(system: TestSystem): void {
  const isOracle = system === 'oracle'
  let server: TestDatabase
  let shop: SystemShop
  let w: SourcesWorld
  let table: string
  const run = (text: string) => shop.run(text)
  beforeAll(async () => {
    ;[server, w] = await Promise.all([startDatabase(system), sourcesWorld()])
    shop = await openSystemShop(system, server)
    shop.connections.erp = shop.connections.warehouse!
    w.deps.lookAtDatabase = (_, connection, questions, signal) => shop.connector.look('sales', connection, questions, signal)
    table = shop.t('finance.invoices')
    await shop.makeSchema('finance')
  }, 240_000)
  beforeEach(async () => {
    await w.reset()
    await run(`drop table if exists ${table}`)
    const { q, types } = shop
    await run(`create table ${table} (${q('id')} ${types.text} primary key, ${q('total')} ${types.amount} not null, ${q('status')} ${types.text}, ${q('note')} ${types.long})`)
    await shop.grant('finance.invoices')
  }, 30_000)
  afterAll(async () => {
    await shop?.close()
    await Promise.all([w?.close(), server?.stop()])
  }, 60_000)

  const rename = (from: string, to: string) => run(`alter table ${table} rename column ${shop.q(from)} to ${shop.q(to)}`)
  /** Another type for an empty column. */
  const retype = (column: string, type: string) => run(`alter table ${table} modify ${shop.q(column)} ${type}`)
  const aDayLater = () => { w.clock.forward(DAY); return w.round() }
  const NOTHING = { looked: 3, failed: 0, stopped: 0, asked: 0, freed: 0, told: 0 }

  test('a new column and a new table stop nothing and tell nobody', async () => {
    expect(await w.round()).toEqual(NOTHING)
    await run(`alter table ${table} add ${shop.q('paid_on')} date`)
    await run(`create table ${shop.t('finance.more')} (id int)`)
    await run(`drop table ${shop.t('finance.more')}`)
    expect(await aDayLater()).toEqual(NOTHING)
    expect([await w.states(), await w.findings(), w.mails, w.logged]).toEqual([[], [], [], []])
  }, 30_000)

  test('a column with a new name stops the entry, its owner reads which one it may be now, and the old name lets it be used again', async () => {
    await w.round()
    await rename('total', 'amount')
    expect(await aDayLater()).toEqual({ ...NOTHING, stopped: 1, told: 1 })
    expect(await w.states()).toMatchObject([{ package: 'refunds', entry: 'object/invoice', state: 'outdated', changedBy: 'watch:database' }])
    expect(w.mails.map(({ to, text }) => [to, text])).toEqual([['cora@acme.test', expect.stringContaining('The column "total" of the table "finance.invoices" is gone. Perhaps it is "amount" now')]])
    await rename('amount', 'total')
    w.clock.forward(30 * MINUTE)
    expect(await w.round()).toMatchObject({ looked: 1, freed: 1, stopped: 0 })
    expect(await w.states()).toMatchObject([{ entry: 'object/invoice', state: 'approved' }])
  }, 30_000)

  test('a column of another type stops the entry', async () => {
    await w.round()
    await retype('total', shop.types.text)
    expect(await aDayLater()).toMatchObject({ failed: 0, stopped: 1, told: 1 })
    expect(w.mails[0]!.text).toContain('"total"')
  }, 30_000)

  test('a table that the account may not read any more is looked at a second time, after 30 minutes, before the entry stops', async () => {
    const to = isOracle ? shop.reader : `'${shop.reader}'@'%'`
    await w.round()
    await run(`revoke select on ${table} from ${to}`)
    expect(await aDayLater()).toMatchObject({ failed: 0, stopped: 0, told: 0 })
    w.clock.forward(30 * MINUTE)
    expect(await w.round()).toMatchObject({ looked: 1, stopped: 1, told: 1 })
    await run(`grant select on ${table} to ${to}`)
    w.clock.forward(30 * MINUTE)
    expect(await w.round()).toMatchObject({ freed: 1 })
  }, 30_000)

  test('a query that a person wrote stops with its column, and what comes out of it is looked at too', async () => {
    const query = 'select "status", sum("total") as "amount" from "finance"."invoices" group by "status"'
    const sums = { connection: 'erp', call: { query, limit: 10 }, source: { kind: 'database', ref: 'erp', place: 'finance.invoices' }, input: { type: 'object', properties: {} }, output: { type: 'object', properties: { status: { type: 'string' }, amount: { type: 'string', format: 'decimal' } } } }
    w.packages = [withEntries(financePackage(), { objects: { invoice: null }, reads: { sums } })]
    expect(await w.round()).toMatchObject({ failed: 0, stopped: 0 })
    await rename('total', 'net')
    expect(await aDayLater()).toMatchObject({ failed: 0, stopped: 1 })
    expect(await w.states()).toMatchObject([{ entry: 'read/sums', state: 'outdated', reason: expect.stringContaining('total') }])
    await rename('net', 'total')
    await retype('status', shop.types.long === 'clob' ? 'varchar2(200 char)' : 'varchar(200)')
    w.clock.forward(30 * MINUTE)
    expect(await w.round()).toMatchObject({ freed: 1, stopped: 0 })
  }, 30_000)

  test('a database that does not answer is no change', async () => {
    await w.round()
    const right = shop.connections.erp!
    shop.connections.erp = { settings: { ...shop.settings, port: 1 }, password: 'x' }
    try {
      expect(await aDayLater()).toMatchObject({ failed: 1, stopped: 0 })
      expect(await w.states()).toEqual([])
    } finally {
      shop.connections.erp = right
    }
  }, 30_000)
}
