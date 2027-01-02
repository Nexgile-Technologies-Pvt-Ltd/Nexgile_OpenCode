/** Changes of a source that meet something else of the map (CMP-8): a version that is brought back, an entry that leaves, a source that only a Runtime can read, two sources, and a decision that takes two people. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { CompanyMapChangesAnswered, CompanyMapSourceChange, CompanyMapSourceChanges } from '@nexgile/platform-client'
import type { StudioLinkSourceTable } from '@nexgile/agent-spec/studio-link'
import { from } from '../../__tests__/company-world.ts'
import { sourcesEnv } from '../../sources/env.ts'
import { storeSources, storeSourceTables } from '../../sources/from-runtime.ts'
import { type Columns, CUSTOMER, CUSTOMERS, INVOICE, INVOICES, type MadeUpTable, renamed, type WatchWorld, watchWorld } from './watch-world.ts'

let w: WatchWorld
let n = 0
const DAY = 86_400_000
beforeAll(async () => { w = await watchWorld('corners') }, 120_000)
afterAll(async () => { await w?.w.close() }, 60_000)
beforeEach(async () => { n += 1; await w.clear() })

const table = (name: string, columns: Columns): MadeUpTable => ({ name, columns })
const changes = async (source: string, who = w.admin): Promise<CompanyMapSourceChanges | undefined> => ((await w.w.call(who, 'GET', w.url('/source-changes'))).body as { items: CompanyMapSourceChanges[] }).items.find((one) => one.source === source)
async function press(source: string, answer: (change: CompanyMapSourceChange) => object, who = w.admin): Promise<CompanyMapChangesAnswered> {
  const { mark, changes: all } = (await changes(source, who))!
  const { status, body, text } = await w.w.call(who, 'POST', w.url(`/source-changes/${source}`), { mark, answers: all.map((change) => ({ id: change.id, ...answer(change) })) })
  expect([status, text.slice(0, 500)]).toEqual([200, expect.any(String)])
  return body as CompanyMapChangesAnswered
}
const same = () => ({ is: 'same', fit: 0 })
const GROSS = renamed(INVOICES, { amount: 'gross' })
/** A field without a column is called as its column. */
const columnOf = async (key: string, field: string) => ((await w.entry(key)).content as { fields: Record<string, { column?: string }> }).fields[field]!.column ?? field
/** Whether an answer can come out of it: it counts, and so does everything that it names. */
const answers = async (...keys: string[]) => Promise.all(keys.map(async (key) => { const { state, names } = await w.entry(key); return state === 'approved' && names.every(({ counts }) => counts) }))

/** Invoices of the ERP with their sum, watched for a day. */
async function erpWorld(): Promise<{ erp: string; invoice: string; turnover: string }> {
  const erp = await w.source(`ERP ${n}`)
  const [invoice, turnover] = [`object/invoice-${n}`, `number/turnover-${n}`]
  await w.addApproved(invoice, INVOICE(erp))
  await w.addApproved(turnover, { object: `invoice-${n}`, formula: 'sum(amount)', day: 'day' })
  await w.tells(erp, [table('invoices', INVOICES)])
  await w.look()
  w.pass(DAY)
  return { erp, invoice, turnover }
}

describe('with the rest of the map', () => {
  test('somebody brings the version before the new name back: it rests on what is gone, so it stops again at the next look, and one press is enough again', async () => {
    const { erp, invoice, turnover } = await erpWorld()
    const before = (await w.m.list()).version!.at
    w.pass(60_000)
    await w.tells(erp, [table('invoices', GROSS)])
    await w.look()
    expect(await press(erp, same)).toMatchObject({ source: null, right: 2 })
    expect(await columnOf(invoice, 'amount')).toBe('gross')

    w.pass(60_000)
    const back = await w.w.call(w.owner, 'POST', w.url('/versions/back'), { to: before, seen: (await w.m.list()).version!.at, note: 'Too early' })
    expect([back.status, back.text.slice(0, 300)]).toEqual([200, expect.any(String)])
    expect([await columnOf(invoice, 'amount'), (await w.entry(invoice)).state]).toEqual(['amount', 'approved'])
    // nobody has to read the source again for it: what it has is known
    w.pass(10 * 60_000)
    await w.look()
    const why = 'The column "amount" of the table "public.invoices" is gone.'
    expect(await w.states(invoice, turnover)).toEqual({ [invoice]: why, [turnover]: why })
    expect((await changes(erp))!.changes).toMatchObject([{ code: 'gone', column: 'amount', isLikely: true, fits: [{ column: 'gross' }] }])
    expect(await press(erp, same)).toMatchObject({ source: null, right: 2 })
    expect([await columnOf(invoice, 'amount'), (await w.entry(invoice)).state]).toEqual(['gross', 'approved'])
  })

  test('an entry that somebody wants out counts until it is out: it stops, it comes back, and the wish is still there', async () => {
    const { erp, turnover } = await erpWorld()
    await w.decide(turnover, { decision: 'want_out', revision: (await w.entry(turnover)).revision, note: 'Nobody needs it' }, w.editor)
    await w.tells(erp, [table('invoices', GROSS)])
    await w.look()
    expect(await w.entry(turnover)).toMatchObject({ state: 'outdated', leave: { note: 'Nobody needs it' } })
    expect((await changes(erp))!.changes).toMatchObject([{ hits: { total: 2 } }])
    await press(erp, same)
    expect(await w.entry(turnover)).toMatchObject({ state: 'approved', leave: { note: 'Nobody needs it' } })
    await w.decide(turnover, { decision: 'take_out', revision: (await w.entry(turnover)).revision, note: '' })
    await w.tells(erp, [table('invoices', INVOICES)])
    await w.look()
    expect((await changes(erp))!.changes).toMatchObject([{ column: 'gross', hits: { total: 1, entries: [{ id: `invoice-${n}` }] } }])
  })

  test('a link between two sources that both have changed gives no answer until both are answered, and each page says only its own', async () => {
    const [erp, crm] = [await w.source(`ERP ${n}`), await w.source(`CRM ${n}`)]
    const [invoice, customer, buyer] = [`object/invoice-${n}`, `object/customer-${n}`, `link/buyer-${n}`]
    await w.addApproved(invoice, INVOICE(erp))
    await w.addApproved(customer, CUSTOMER(crm))
    await w.addApproved(buyer, { from: { object: `invoice-${n}`, fields: ['customer'] }, to: { object: `customer-${n}`, fields: ['number'] }, many: 'from' })
    await w.tells(erp, [table('invoices', INVOICES)])
    await w.tells(crm, [table('customers', CUSTOMERS)])
    await w.look()
    w.pass(DAY)
    await w.tells(erp, [table('invoices', renamed(INVOICES, { customer: 'buyer' }))])
    await w.tells(crm, [table('customers', renamed(CUSTOMERS, { number: 'customer_no' }))])
    await w.look()
    expect((await changes(erp))!.changes.map(({ column, hits }) => [column, hits.total, hits.others])).toEqual([['customer', 1, 1]])
    expect((await changes(crm))!.changes.map(({ column, hits }) => [column, hits.total, hits.others])).toEqual([['number', 1, 1]])
    expect(await answers(invoice, customer, buyer)).toEqual([false, false, false])

    expect(await press(erp, same)).toMatchObject({ source: null, right: 1, open: 0 })
    expect(await answers(invoice, customer, buyer)).toEqual([true, false, false])
    expect(await press(crm, same)).toMatchObject({ source: null, right: 1, open: 0 })
    expect(await answers(invoice, customer, buyer)).toEqual([true, true, true])
    w.pass(DAY)
    await w.look()
    expect([await changes(erp), await changes(crm)]).toEqual([undefined, undefined])
  })
})

describe('a decision that takes two people', () => {
  test('the new name of an action that cannot be taken back counts when the second one has approved it, and not before', async () => {
    const erp = await w.source(`ERP ${n}`)
    const [invoice, read, action] = [`object/invoice-${n}`, `read/get-invoice-${n}`, `action/book-refund-${n}`]
    await w.addApproved(invoice, INVOICE(erp))
    await w.addApproved(read, { object: `invoice-${n}`, connection: erp, source: from(erp, 'public.invoices') })
    await w.add(action, { connection: erp, object: `invoice-${n}`, source: from(erp, 'public.refunds'), check: { read: `get-invoice-${n}`, expect: "${output.amount} != ''" } })
    for (const who of [w.admin, w.owner]) await w.approve(action, who)
    const refunds: Columns = { id: 'bigint', invoice: 'bigint', sum: 'numeric(12,2)' }
    await w.tells(erp, [table('invoices', INVOICES), table('refunds', refunds)])
    await w.look()
    expect((await w.entry(action)).state).toBe('approved')
    w.pass(DAY)
    for (let look = 0; look < 2; look++) { await w.tells(erp, [table('invoices', INVOICES), table('credit_notes', refunds)]); await w.look(); w.pass(DAY / 2) }
    expect((await w.entry(action)).state).toBe('outdated')
    expect((await changes(erp))!.changes).toMatchObject([{ code: 'gone', table: { name: 'refunds' }, column: null, fits: [{ table: { name: 'credit_notes' } }] }])

    expect(await press(erp, same)).toMatchObject({ right: 0, waiting: 1, open: 0 })
    const waits = await w.entry(action)
    expect([waits.state, waits.approvals.needed, waits.approvals.given.map(({ person }) => person?.id)]).toEqual(['outdated', 2, []])
    expect(waits.origins).toMatchObject([{ place: 'public.credit_notes' }])
    await w.approve(action)
    expect((await w.entry(action)).state).not.toBe('approved')
    await w.approve(action, w.owner)
    expect(await w.entry(action)).toMatchObject({ state: 'approved', counts: true })
    await w.look()
    expect(await changes(erp)).toBeUndefined()
  })
})

describe('a source that only a Runtime can read', () => {
  test('the Runtime is asked for its tables when somebody presses "Look again", and with its next message the map knows', async () => {
    const runtimeId = Bun.randomUUIDv7()
    const at = () => new Date(w.w.clock.now)
    await w.sql`insert into studio_runtimes (id, org_id, name, public_key, paired_at, version, last_seen_at) values (${runtimeId}, ${w.A}, 'House in Cologne', ${'A'.repeat(43)}, ${at()}, '1.0.0', ${at()})`
    const env = sourcesEnv(w.w.deps)
    let secret: string | null = null
    const source = { name: `erp-${n}`, system: 'sqlserver' as const, state: 'ready' as const, marks: { exact: [], short: [], isOnlyHere: true } }
    const news = async () => {
      const told = await w.inA((tx) => storeSources(env, tx, runtimeId, { secret, areas: [{ id: 'finance', sources: [source] }] }))
      secret = told.secret?.id ?? secret
      return told.wants ?? []
    }
    let digest = 0
    const tells = async (columns: Columns) => {
      const all: StudioLinkSourceTable[] = [{ schema: 'dbo', name: 'invoices', kind: 'table', about: null, rows: null, columns: Object.entries(columns).map(([name, type]) => ({ name, type, about: null })), primaryKey: null, references: null }]
      await w.inA((tx) => storeSourceTables(env, tx, runtimeId, { area: 'finance', connection: source.name, digest: `d${digest += 1}`, from: 0, of: 1, isCut: false, tables: all }))
    }
    await news()
    expect(await news()).toEqual([{ area: 'finance', connection: source.name }])
    const COLUMNS: Columns = { ...INVOICES, paid: 'datetime2' }
    await tells(COLUMNS)
    expect((await w.w.call(w.admin, 'POST', w.url('/sources/take-in'), { ways: [{ kind: 'runtime', runtimeId, area: 'finance', connection: source.name }] })).status).toBe(200)
    const invoice = `object/invoice-${n}`
    await w.addApproved(invoice, { ...INVOICE(source.name), table: 'dbo.invoices', source: from(source.name, 'dbo.invoices') }, w.owner)
    await w.look()
    w.pass(60_000)
    expect([await news(), await changes(source.name)]).toEqual([[], undefined])

    const look = async () => (await w.w.call(w.owner, 'POST', w.url(`/source-changes/${source.name}/look`), {})).body
    expect(await look()).toEqual({ isOrdered: true })
    expect((await w.w.call(w.admin, 'GET', w.url(`/source-changes?source=${source.name}`))).body).toMatchObject({ items: [{ source: source.name, isBeingRead: true, changes: [] }] })
    // it is told with its next message, and again until the tables are there
    expect([await news(), await news()]).toEqual([[{ area: 'finance', connection: source.name }], [{ area: 'finance', connection: source.name }]])
    await tells(renamed(COLUMNS, { amount: 'gross' }))
    expect(await news()).toEqual([])
    await w.look()
    expect(await w.states(invoice)).toEqual({ [invoice]: 'The column "amount" of the table "dbo.invoices" is gone.' })
    expect(await press(source.name, same)).toMatchObject({ source: null, right: 1 })
    expect(await columnOf(invoice, 'amount')).toBe('gross')

    // a Runtime that is away says nothing, and that is no change
    w.pass(3 * DAY)
    await w.look()
    expect(await w.states(invoice)).toEqual({ [invoice]: 'approved' })
  })
})
