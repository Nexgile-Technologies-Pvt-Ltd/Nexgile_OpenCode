/** A source is looked at after each time that its tables were read (CMP-8): what lost something gives no answer, everything else stays as it is, and it happens once. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { countingEntries } from '../../counting.ts'
import { watchEnv } from '../env.ts'
import { WATCH } from '../look.ts'
import { CUSTOMER, CUSTOMERS, INVOICE, INVOICES, renamed, type WatchWorld, watchWorld, without } from './watch-world.ts'

let w: WatchWorld
let erp: string
let count = 0
const MINUTE = 60_000
const DAY = 86_400_000
const INVOICES_NOW = { name: 'invoices', columns: INVOICES }
const CUSTOMERS_NOW = { name: 'customers', columns: CUSTOMERS }

beforeAll(async () => { w = await watchWorld('watch') }, 120_000)
afterAll(async () => { await w?.w.close() }, 60_000)
/** A source of its own for each test, with two tables and five entries that count. */
let invoice: string
let customer: string
let turnover: string
let link: string
let word: string
beforeEach(async () => {
  count += 1
  await w.clear()
  erp = await w.source(`ERP ${count}`)
  ;[invoice, customer, turnover, link, word] = [`object/invoice-${count}`, `object/customer-${count}`, `number/turnover-${count}`, `link/buyer-${count}`, `word/revenue-${count}`]
  await w.addApproved(invoice, INVOICE(erp))
  await w.addApproved(customer, CUSTOMER(erp))
  await w.addApproved(turnover, { object: `invoice-${count}`, formula: 'sum(amount)', day: 'day' })
  await w.addApproved(link, { from: { object: `invoice-${count}`, fields: ['customer'] }, to: { object: `customer-${count}`, fields: ['number'] }, many: 'from' })
  await w.addApproved(word, { stands_for: { number: `turnover-${count}` } })
  await w.tells(erp, [INVOICES_NOW, CUSTOMERS_NOW])
  await w.look()
}, 60_000)
const all = () => w.states(invoice, customer, turnover, link, word)
const counts = async (key: string): Promise<boolean> => {
  const [kind, id] = key.split('/') as ['object', string]
  return (await w.inA((tx) => countingEntries(tx, { userId: w.admin.userId, standing: { role: 'admin' }, isPerson: true } as never, { now: w.w.clock.now, keys: [{ kind, id }] }))).entries.length === 1
}

describe('nothing stops without a reason', () => {
  test('a first look, a new column, another order, more room, a new table, and the same list again: no entry changes, and no version is made', async () => {
    const version = await w.version()
    const before = await all()
    expect(new Set(Object.values(before))).toEqual(new Set(['approved']))
    for (const columns of [INVOICES, { ...INVOICES, note: 'text' }, Object.fromEntries(Object.entries(INVOICES).reverse()), { ...INVOICES, amount: 'numeric(20,4)', customer: 'text' }]) {
      await w.tells(erp, [{ name: 'invoices', columns }, CUSTOMERS_NOW, { name: 'returns', columns: { id: 'bigint' } }])
      await w.look()
      expect([await all(), await w.version()]).toEqual([before, version])
      w.pass(DAY)
    }
    expect((await w.watched()).filter(({ source }) => source === erp).every(({ state }) => state === null)).toBe(true)
  }, 60_000)
  test('a source that nobody could read since is not looked at, however long', async () => {
    const before = await all()
    // the map settles first: its entries were written a moment ago
    w.pass(6 * MINUTE)
    await w.look()
    for (let day = 0; day < 30; day += 1) { w.pass(DAY); expect(await w.look()).toEqual({ looked: 0, stopped: 0 }) }
    w.pass(-30 * DAY)
    expect(await all()).toEqual(before)
  })
  test('with the switch off nothing is looked at', async () => {
    await w.tells(erp, [CUSTOMERS_NOW])
    await w.flag('cloud.company_map', false)
    expect(await w.look()).toEqual({ looked: 0, stopped: 0 })
    w.pass(DAY)
    await w.tells(erp, [INVOICES_NOW, CUSTOMERS_NOW])
    await w.flag('cloud.company_map', true)
    await w.look()
    expect(new Set(Object.values(await all()))).toEqual(new Set(['approved']))
  })
})

describe('something is gone', () => {
  test('a column with another name: what rests on it gives no answer from then on, and each says why. The rest stays', async () => {
    const version = await w.version()
    await w.tells(erp, [{ name: 'invoices', columns: renamed(INVOICES, { amount: 'total' }) }, CUSTOMERS_NOW])
    expect(await w.look()).toEqual({ looked: 1, stopped: 2 })
    const why = 'The column "amount" of the table "public.invoices" is gone.'
    expect(await all()).toEqual({ [invoice]: why, [turnover]: why, [customer]: 'approved', [link]: 'approved', [word]: 'approved' })
    expect([await counts(invoice), await counts(turnover), await counts(customer)]).toEqual([false, false, true])
    // one version for both, by no person, and both in the audit log without a word of the source
    expect(await w.version()).toBe(version + 1)
    const rows = await w.sql`select actor_type, actor_id, details from audit_events where org_id = ${w.A} and action = 'company_map.entry_outdated' and details->>'entry' in (${invoice}, ${turnover})`
    expect(rows.map((row: Record<string, unknown>) => [row.actor_type, row.actor_id, (row.details as { from: string }).from])).toEqual([['system', null, WATCH], ['system', null, WATCH]])
    // and once: the next days say nothing new
    w.pass(DAY)
    await w.tells(erp, [{ name: 'invoices', columns: renamed(INVOICES, { amount: 'total' }) }, CUSTOMERS_NOW])
    expect((await w.look()).stopped).toBe(0)
    expect(await w.version()).toBe(version + 1)
  })
  test('a column that a link needs stops the link and the object, and no number', async () => {
    await w.tells(erp, [{ name: 'invoices', columns: without(INVOICES, 'customer') }, CUSTOMERS_NOW])
    await w.look()
    const why = 'The column "customer" of the table "public.invoices" is gone.'
    expect(await all()).toEqual({ [invoice]: why, [link]: why, [turnover]: 'approved', [customer]: 'approved', [word]: 'approved' })
  })
  test('a whole table: it is read again half an hour later, and only then it stops', async () => {
    await w.tells(erp, [CUSTOMERS_NOW])
    expect(await w.look()).toEqual({ looked: 1, stopped: 0 })
    expect((await w.watched()).filter(({ source, state }) => source === erp && state !== null).map(({ key, state }) => [key, state])).toEqual([[link, 'waiting'], [turnover, 'waiting'], [invoice, 'waiting']])
    expect(await w.checks()).toBe(0)
    w.pass(31 * MINUTE)
    // nobody has read it since: a check is ordered, once, and nothing is decided
    expect(await w.look()).toEqual({ looked: 0, stopped: 0 })
    expect([await w.checks(), await w.look(), await w.checks()]).toEqual([1, { looked: 0, stopped: 0 }, 1])
    await w.sql`delete from jobs where kind = 'data.check'`
    await w.tells(erp, [CUSTOMERS_NOW])
    expect(await w.look()).toEqual({ looked: 1, stopped: 3 })
    const why = 'The table "public.invoices" is gone, or the account of the connection may not see it any more.'
    expect(await all()).toEqual({ [invoice]: why, [turnover]: why, [link]: why, [customer]: 'approved', [word]: 'approved' })
  })
  test('a whole table that was away for a moment', async () => {
    await w.tells(erp, [CUSTOMERS_NOW])
    await w.look()
    w.pass(31 * MINUTE)
    await w.tells(erp, [INVOICES_NOW, CUSTOMERS_NOW])
    expect((await w.look()).stopped).toBe(0)
    expect(new Set(Object.values(await all()))).toEqual(new Set(['approved']))
  })
  test('as many tables as are kept: one that is missing in such a list is not gone', async () => {
    await w.tells(erp, [CUSTOMERS_NOW], { isCut: true })
    await w.look()
    w.pass(DAY)
    await w.tells(erp, [CUSTOMERS_NOW], { isCut: true })
    expect((await w.look()).stopped).toBe(0)
  })
  test('an amount that is a text now', async () => {
    await w.tells(erp, [{ name: 'invoices', columns: { ...INVOICES, amount: 'varchar(20)' } }, CUSTOMERS_NOW])
    await w.look()
    const states = await all()
    expect([states[customer], states[link]]).toEqual(['approved', 'approved'])
    expect(states[turnover]).toContain('"amount"')
    expect(states[invoice]).toContain('"amount"')
  })
  test('an entry that nobody has watched before, whose table is not there: it stops too', async () => {
    await w.addApproved(`object/late-${count}`, CUSTOMER(erp, `late_${count}`))
    w.pass(6 * MINUTE)
    await w.look()
    w.pass(31 * MINUTE)
    await w.tells(erp, [INVOICES_NOW, CUSTOMERS_NOW])
    expect((await w.look()).stopped).toBe(1)
  })
})

describe('the work is done once', () => {
  test('two copies of the service look at the same moment', async () => {
    const version = await w.version()
    const other = watchEnv(w.w.app({ deps: { flags: w.w.deps.flags }, handlers: {} }).deps)
    await w.tells(erp, [{ name: 'invoices', columns: renamed(INVOICES, { amount: 'total' }) }, CUSTOMERS_NOW])
    const found = await Promise.all([w.look(), w.look(other), w.look(), w.look(other)])
    expect(found.reduce((sum, { stopped }) => sum + stopped, 0)).toBe(2)
    expect(await w.version()).toBe(version + 1)
    expect((await w.sql`select count(*)::int as n from company_map_decisions where org_id = ${w.A} and decision = 'outdated' and entry_id in (${invoice.split('/')[1]!}, ${turnover.split('/')[1]!})`)[0]).toEqual({ n: 2 })
  })
  test('100 tables change at once: one version', async () => {
    const version = await w.version()
    await w.tells(erp, [{ name: 'invoices', columns: renamed(INVOICES, { amount: 'total', customer: 'buyer', booked: 'posted_on' }) }, { name: 'customers', columns: renamed(CUSTOMERS, { number: 'no', name: 'called' }) }])
    expect((await w.look()).stopped).toBe(4)
    expect(await w.version()).toBe(version + 1)
    expect((await all())[word]).toBe('approved')
  })
  test('an entry that is taken out is forgotten, and with the last one the tables as they were', async () => {
    const mine = async () => (await w.watched()).filter(({ source }) => source === erp).map(({ key }) => key)
    expect(await mine()).toEqual([link, turnover, customer, invoice].sort())
    for (const key of [word, link, turnover, invoice, customer]) await w.decide(key, { decision: 'take_out', revision: (await w.entry(key)).revision, note: '' })
    w.pass(6 * MINUTE)
    await w.look()
    expect(await mine()).toEqual([])
  })
})
