/** Rounds of the watch over a business map that rests on a real SQL Server: `bun run test:sqlserver`. The same questions as in `sources.integration.ts`. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { openSqlServerShop, type SqlServerShop } from '../../connectors/sql/__tests__/sqlserver-world.ts'
import { startSqlServer, type TestSqlServer } from '../../testing/sqlserver.ts'
import { DAY, financePackage, MINUTE, sourcesWorld, withEntries, type SourcesWorld } from './sources-world.ts'

let server: TestSqlServer
let shop: SqlServerShop
let w: SourcesWorld
beforeAll(async () => {
  ;[server, w] = await Promise.all([startSqlServer(), sourcesWorld()])
  shop = await openSqlServerShop(server)
  shop.connections.erp = shop.connections.warehouse!
  w.deps.lookAtDatabase = (_, connection, questions, signal) => shop.connector.look('sales', connection, questions, signal)
  await shop.run('create schema finance')
}, 180_000)
beforeEach(async () => {
  await w.reset()
  await shop.run('drop table if exists finance.invoices')
  await shop.run(`create table finance.invoices (id nvarchar(20) primary key, total decimal(12, 2) not null, status varchar(20) not null, note nvarchar(max)); grant select on finance.invoices to ${shop.reader}`)
})
afterAll(async () => {
  await shop?.close()
  await Promise.all([w?.close(), server?.stop()])
}, 60_000)

const rename = (from: string, to: string) => shop.run(`exec sp_rename 'finance.invoices.${from}', '${to}', 'COLUMN'`)
const aDayLater = () => { w.clock.forward(DAY); return w.round() }
const NOTHING = { looked: 3, failed: 0, stopped: 0, asked: 0, freed: 0, told: 0 }

test('a new column and a new table stop nothing and tell nobody', async () => {
  expect(await w.round()).toEqual(NOTHING)
  await shop.run('alter table finance.invoices add paid_on date; create table finance.more (id int); drop table finance.more')
  expect(await aDayLater()).toEqual(NOTHING)
  expect([await w.states(), await w.findings(), w.mails, w.logged]).toEqual([[], [], [], []])
})

test('a column with a new name stops the entry, its owner reads which one it may be now, and the old name lets it be used again', async () => {
  await w.round()
  await rename('total', 'amount')
  expect(await aDayLater()).toEqual({ ...NOTHING, stopped: 1, told: 1 })
  expect(await w.states()).toMatchObject([{ package: 'refunds', entry: 'object/invoice', state: 'outdated', changedBy: 'watch:database' }])
  expect(w.mails.map(({ to, text }) => [to, text])).toEqual([['cora@acme.test', expect.stringContaining('The column "total" of the table "finance.invoices" is gone. Perhaps it is "amount" now: that is new, and also "decimal". Used by the workflows "Refund a customer", "Close a month", "Answer letters".')]])
  await rename('amount', 'total')
  w.clock.forward(30 * MINUTE)
  expect(await w.round()).toMatchObject({ looked: 1, freed: 1, stopped: 0 })
  expect(await w.states()).toMatchObject([{ entry: 'object/invoice', state: 'approved' }])
})

test('a column of another type stops the entry', async () => {
  await w.round()
  await shop.run('alter table finance.invoices alter column total varchar(20)')
  expect(await aDayLater()).toMatchObject({ failed: 0, stopped: 1, told: 1 })
  expect(w.mails[0]!.text).toContain('"total"')
})

test('a table that the account may not read any more is looked at a second time, after 30 minutes, before the entry stops', async () => {
  await w.round()
  await shop.run(`revoke select on finance.invoices from ${shop.reader}`)
  expect(await aDayLater()).toMatchObject({ failed: 0, stopped: 0, told: 0 })
  w.clock.forward(30 * MINUTE)
  expect(await w.round()).toMatchObject({ looked: 1, stopped: 1, told: 1 })
  await shop.run(`grant select on finance.invoices to ${shop.reader}`)
  w.clock.forward(30 * MINUTE)
  expect(await w.round()).toMatchObject({ freed: 1 })
})

test('a query that a person wrote stops with its column, and what comes out of it is looked at too', async () => {
  const sums = { connection: 'erp', call: { query: 'select status, sum(total) as amount from finance.invoices group by status', limit: 10 }, source: { kind: 'database', ref: 'erp', place: 'finance.invoices' }, input: { type: 'object', properties: {} }, output: { type: 'object', properties: { status: { type: 'string' }, amount: { type: 'string', format: 'decimal' } } } }
  w.packages = [withEntries(financePackage(), { objects: { invoice: null }, reads: { sums } })]
  expect(await w.round()).toMatchObject({ failed: 0, stopped: 0 })
  await rename('total', 'net')
  expect(await aDayLater()).toMatchObject({ failed: 0, stopped: 1 })
  expect(await w.states()).toMatchObject([{ entry: 'read/sums', state: 'outdated', reason: expect.stringContaining('total') }])
  await rename('net', 'total')
  await shop.run('alter table finance.invoices alter column status nvarchar(30)')
  w.clock.forward(30 * MINUTE)
  expect(await w.round()).toMatchObject({ freed: 1, stopped: 0 })
})

test('a query with all columns of a table: only those that the read takes count, whatever capitals their names have', async () => {
  const open = { title: 'Open bills', connection: 'erp', call: { query: 'select * from finance.invoices', limit: 10 }, source: { kind: 'database', ref: 'erp', place: 'finance.invoices' }, input: { type: 'object', properties: {} }, output: { type: 'array', items: { type: 'object', properties: { ID: { type: 'string' }, note: { type: 'string', nullable: true } }, required: ['ID'] } } }
  w.packages = [withEntries(financePackage(), { objects: { invoice: null }, reads: { open } })]
  expect(await w.round()).toMatchObject({ failed: 0, stopped: 0, asked: 0 })
  await rename('total', 'net')
  await shop.run('alter table finance.invoices alter column status int')
  expect(await aDayLater()).toMatchObject({ failed: 0, stopped: 0, asked: 0 })
  await rename('note', 'remark')
  expect(await aDayLater()).toMatchObject({ failed: 0, stopped: 1, told: 1 })
  expect(w.mails[0]!.text).toContain('The column "note" that the query of "Open bills" gives is gone. Perhaps it is "remark" now: that is new, and also "text".')
})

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
})
