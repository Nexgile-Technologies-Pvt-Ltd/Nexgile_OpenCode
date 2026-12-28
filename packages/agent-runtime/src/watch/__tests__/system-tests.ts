/** Rounds of the watch over a business map that rests on a real MySQL, MariaDB or Oracle, or on a made-up warehouse: the same questions as in `sqlserver.container.ts`. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { openSystemShop, type SystemShop } from '../../connectors/sql/__tests__/systems-world.ts'
import { startDatabase, type TestDatabase, type TestSystem } from '../../testing/databases.ts'
import { DAY, financePackage, MINUTE, sourcesWorld, withEntries, type SourcesWorld } from './sources-world.ts'

export interface Ground {
  shop: SystemShop
  /** What a person writes to take the right to read a table away. Without it, the table is made anew, and nobody may read it. */
  revoke?(table: string): string
  /** What a person writes to give it again, beside the right on the table. */
  giveAgain?: string
  /** Its catalogue shows a table also to an account that may not read it. So the table is not gone, and only nobody can look at it. */
  showsAll?: boolean
  stop(): Promise<unknown>
}

async function onServer(system: TestSystem): Promise<Ground> {
  const server: TestDatabase = await startDatabase(system)
  const shop = await openSystemShop(system, server)
  return { shop, revoke: (table) => `revoke select on ${table} from ${system === 'oracle' ? shop.reader : `'${shop.reader}'@'%'`}`, stop: () => server.stop() }
}

export function watchTests(system: TestSystem | (() => Promise<Ground>)): void {
  let ground: Ground
  let shop: SystemShop
  let w: SourcesWorld
  let table: string
  const run = (text: string) => shop.run(text)
  beforeAll(async () => {
    ;[ground, w] = await Promise.all([typeof system === 'string' ? onServer(system) : system(), sourcesWorld()])
    shop = ground.shop
    shop.connections.erp = shop.connections.warehouse!
    w.deps.lookAtDatabase = (_, connection, questions, signal) => shop.connector.look('sales', connection, questions, signal)
    table = shop.t('finance.invoices')
    await shop.makeSchema('finance')
  }, 240_000)
  beforeEach(async () => {
    await w.reset()
    await makeTable()
    await shop.grant('finance.invoices')
  }, 30_000)
  afterAll(async () => {
    await shop?.close()
    await Promise.all([w?.close(), ground?.stop()])
  }, 60_000)

  const makeTable = async () => {
    await run(`drop table if exists ${table}`)
    const { q, types } = shop
    await run(`create table ${table} (${q('id')} ${types.text}${shop.key}, ${q('total')} ${types.amount} not null, ${q('status')} ${types.text}, ${q('note')} ${types.long})`)
  }
  const rename = (from: string, to: string) => run(`alter table ${table} rename column ${shop.q(from)} to ${shop.q(to)}`)
  /** Another type for an empty column. */
  const retype = (column: string, type: string) => run(shop.retype('finance.invoices', column, type))
  const aDayLater = () => { w.clock.forward(DAY); return w.round() }
  const NOTHING = { looked: 3, failed: 0, stopped: 0, asked: 0, freed: 0, told: 0 }

  test('a new column and a new table stop nothing and tell nobody', async () => {
    expect(await w.round()).toEqual(NOTHING)
    await run(`alter table ${table} add ${typeof system === 'string' ? '' : 'column '}${shop.q('paid_on')} date`)
    await run(`create table ${shop.t('finance.more')} (${shop.q('id')} ${shop.types.int})`)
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
    await w.round()
    await (ground.revoke ? run(ground.revoke(table)) : makeTable())
    expect(await aDayLater()).toMatchObject({ failed: 0, stopped: 0, told: 0 })
    if (ground.showsAll) {
      expect(await w.troubles()).toMatchObject([{ code: 'map.unclear', message: expect.stringContaining('The account of the connection may not read the table "finance.invoices".') }])
      expect(await w.states()).toEqual([])
      return
    }
    w.clock.forward(30 * MINUTE)
    expect(await w.round()).toMatchObject({ looked: 1, stopped: 1, told: 1 })
    if (ground.giveAgain) await run(ground.giveAgain)
    await shop.grant('finance.invoices')
    w.clock.forward(30 * MINUTE)
    expect(await w.round()).toMatchObject({ freed: 1 })
  }, 30_000)

  test('a query that a person wrote stops with its column, and what comes out of it is looked at too', async () => {
    // the servers of one's own are asked in the manner of the standard
    const [q, from] = typeof system === 'string' ? [(name: string) => `"${name}"`, '"finance"."invoices"'] : [shop.q, table]
    const query = `select ${q('status')}, sum(${q('total')}) as ${q('amount')} from ${from} group by ${q('status')}`
    const sums = { connection: 'erp', call: { query, limit: 10 }, source: { kind: 'database', ref: 'erp', place: 'finance.invoices' }, input: { type: 'object', properties: {} }, output: { type: 'object', properties: { status: { type: 'string' }, amount: { type: 'string', format: 'decimal' } } } }
    w.packages = [withEntries(financePackage(), { objects: { invoice: null }, reads: { sums } })]
    expect(await w.round()).toMatchObject({ failed: 0, stopped: 0 })
    await rename('total', 'net')
    expect(await aDayLater()).toMatchObject({ failed: 0, stopped: 1 })
    expect(await w.states()).toMatchObject([{ entry: 'read/sums', state: 'outdated', reason: expect.stringContaining('total') }])
    await rename('net', 'total')
    await retype('status', shop.types.word)
    w.clock.forward(30 * MINUTE)
    expect(await w.round()).toMatchObject({ freed: 1, stopped: 0 })
  }, 30_000)

  test('a database that does not answer is no change', async () => {
    await w.round()
    const right = shop.connections.erp!
    shop.connections.erp = { settings: { ...shop.settings, port: 1 }, password: shop.secret }
    try {
      expect(await aDayLater()).toMatchObject({ failed: 1, stopped: 0 })
      expect(await w.states()).toEqual([])
    } finally {
      shop.connections.erp = right
    }
  }, 30_000)
}
