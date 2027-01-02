/** What people say to the changes of a source (CMP-8): "it is the same", "it is right as it is", "use it again". With the approval that an entry had, in one version, once, and only by who may. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { CompanyMapAnswerChanges, CompanyMapChangesAnswered, CompanyMapSourceChange, CompanyMapSourceChanges, CompanyMapSourceChangesList } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { keyOf } from '../../__tests__/company-world.ts'
import { placesIn } from '../../versions/__tests__/versions-world.ts'
import { reportUse, type UsingPart } from '../../versions/uses.ts'
import { CUSTOMER, CUSTOMERS, INVOICE, INVOICES, type MadeUpTable, renamed, type WatchWorld, watchWorld, without } from './watch-world.ts'

let w: WatchWorld
let erp: string
let count = 0
const DAY = 86_400_000
const NOW = { invoices: INVOICES, customers: CUSTOMERS }
const tables = (changed: Partial<typeof NOW> & Record<string, Record<string, string>> = {}): MadeUpTable[] => Object.entries({ ...NOW, ...changed }).filter(([, columns]) => Object.keys(columns).length > 0).map(([name, columns]) => ({ name, columns }))
let [invoice, customer, turnover, link] = ['', '', '', '']

beforeAll(async () => { w = await watchWorld('answers') }, 120_000)
afterAll(async () => { await w?.w.close() }, 60_000)
beforeEach(async () => {
  count += 1
  await w.clear()
  erp = await w.source(`ERP ${count}`)
  ;[invoice, customer, turnover, link] = [`object/invoice-${count}`, `object/customer-${count}`, `number/turnover-${count}`, `link/buyer-${count}`]
  await w.addApproved(invoice, INVOICE(erp))
  await w.addApproved(customer, CUSTOMER(erp))
  await w.addApproved(turnover, { object: `invoice-${count}`, formula: 'sum(amount)', day: 'day' })
  await w.addApproved(link, { from: { object: `invoice-${count}`, fields: ['customer'] }, to: { object: `customer-${count}`, fields: ['number'] }, many: 'from' })
  await w.tells(erp, tables())
  await w.look()
  w.pass(DAY)
}, 60_000)

const changes = async (who: Person = w.admin, query = ''): Promise<CompanyMapSourceChangesList> => {
  const answer = await w.w.call(who, 'GET', w.url(`/source-changes${query}`))
  expect([answer.status, answer.text.slice(0, 400)]).toEqual([200, expect.any(String)])
  return answer.body as CompanyMapSourceChangesList
}
const now = async (who?: Person): Promise<CompanyMapSourceChanges> => (await changes(who)).items.find(({ source }) => source === erp)!
const say = (body: unknown, who: Person = w.admin, headers?: Record<string, string>) => w.w.call(who, 'POST', w.url(`/source-changes/${erp}`), body, headers)
const answered = async (answers: CompanyMapAnswerChanges['answers'], who?: Person): Promise<CompanyMapChangesAnswered> => {
  const answer = await say({ mark: (await now(who)).mark, answers }, who)
  expect([answer.status, answer.text.slice(0, 600)]).toEqual([200, expect.any(String)])
  return answer.body as CompanyMapChangesAnswered
}
const same = ({ id }: CompanyMapSourceChange, fit = 0) => ({ id, is: 'same' as const, fit })
const states = async () => Object.values(await w.states(invoice, turnover, customer, link))
const approvals = async (...keys: string[]) => Promise.all(keys.map(async (key) => (await w.entry(key)).approved))

describe('it is the same', () => {
  test('a column with another name: one press, one version; the number keeps its approval, and the object has that of whoever pressed', async () => {
    const before = await approvals(turnover)
    await w.tells(erp, tables({ invoices: renamed(INVOICES, { amount: 'total' }) }))
    await w.look()
    const version = await w.version()
    const list = await now()
    expect(list).toMatchObject({ source: erp, name: `ERP ${count}`, total: 1, newTables: { total: 0 }, isBeingRead: false })
    expect(list.changes).toEqual([{
      id: expect.any(String), code: 'gone', table: { schema: 'public', name: 'invoices' }, column: 'amount', was: 'numeric(12,2)', is: null, isLikely: true, isForbidden: false, isLeft: false, partners: null, state: 'stopped', until: null, answers: ['same'], isForAgent: false,
      fits: [{ table: { schema: 'public', name: 'invoices' }, column: 'total', isAtSamePlace: true, isSameType: true, because: null }],
      hits: {
        total: 2, others: 1, byHand: 0, entries: [{ kind: 'object', id: `invoice-${count}`, title: 'Invoice' }, { kind: 'number', id: `turnover-${count}`, title: expect.any(String) }],
        kinds: expect.arrayContaining([{ kind: 'object', count: 1 }, { kind: 'link', count: 1 }, { kind: 'number', count: 1 }]), uses: [],
      },
    }])
    const answer = await answered([same(list.changes[0]!)], w.owner)
    expect(answer).toMatchObject({ source: null, right: 2, waiting: 0, open: 0 })
    expect([await states(), await w.version()]).toEqual([['approved', 'approved', 'approved', 'approved'], version + 1])
    const object = await w.entry(invoice)
    expect((object.content as { fields: Record<string, { column?: string }> }).fields.amount!.column).toBe('total')
    expect(object.approved).toMatchObject({ by: { id: w.owner.userId } })
    expect(await approvals(turnover)).toEqual(before)
    // the next looks are quiet
    w.pass(DAY)
    await w.tells(erp, tables({ invoices: renamed(INVOICES, { amount: 'total' }) }))
    expect((await w.look()).stopped).toBe(0)
    expect((await changes()).items).toEqual([])
    const rows = await w.sql`select action, actor_id, details from audit_events where org_id = ${w.A} and action in ('company_map.changes_answered', 'company_map.entry_again') and (details->>'source' = ${erp} or details->>'entry' in (${invoice}, ${turnover})) order by action`
    expect(rows.map((row: Record<string, unknown>) => [row.action, row.actor_id])).toEqual([['company_map.changes_answered', w.owner.userId], ['company_map.entry_again', w.owner.userId], ['company_map.entry_again', w.owner.userId]])
  })
  test('what uses the entries is counted as far as somebody sees it: of a place that is not for them they hear nothing', async () => {
    const place = placesIn(w.m)
    const use = (part: UsingPart, id: string, ...entries: string[]) => w.m.inA((tx) => reportUse(tx, { part, id, entries: entries.map(keyOf), version: null, at: w.m.w.clock.now }))
    await use('program', await place('program', `Nightly report ${count}`), turnover)
    await use('term', await place('term', `Turnover ${count}`), turnover, invoice)
    await use('term', await place('term', `Secret ${count}`, { private: true, by: w.editor }), turnover)
    // one that the change does not hit
    await use('term', await place('term', `Customer ${count}`), customer)
    await w.tells(erp, tables({ invoices: renamed(INVOICES, { amount: 'total' }) }))
    await w.look()
    const usesFor = async (who: Person) => (await now(who)).changes[0]!.hits.uses
    expect(await usesFor(w.editor)).toEqual([{ part: 'term', count: 2 }])
    expect(await usesFor(w.viewer)).toEqual([{ part: 'term', count: 1 }])
    expect((await usesFor(w.owner)).find(({ part }) => part === 'program')).toEqual({ part: 'program', count: 1 })
  })
  test('a lookup with a statement of its own: the press puts back the object and not the lookup, and a person writes the new name into it', async () => {
    const read = `read/open-${count}`
    const lookup = (column: string) => ({
      title: 'Open', object: `invoice-${count}`, connection: erp, call: { query: `select sum(${column}) as total from invoices where booked < :until`, limit: 10 }, input: { type: 'object', properties: { until: { type: 'string', format: 'date' } } },
      output: { type: 'array', items: { type: 'object', properties: { total: { type: 'string', format: 'decimal', currency: 'EUR' } } } },
    })
    await w.addApproved(read, lookup('amount'))
    await w.look()
    expect(await w.states(read)).toEqual({ [read]: 'approved' })
    w.pass(DAY)
    await w.tells(erp, tables({ invoices: renamed(INVOICES, { amount: 'sum_net' }) }))
    expect(await w.look()).toEqual({ looked: 1, stopped: 3 })
    const why = 'The column "amount" of the table "public.invoices" is gone.'
    expect(await w.states(read, invoice)).toEqual({ [read]: why, [invoice]: why })
    const [change] = (await now()).changes
    expect([change!.hits.total, change!.hits.byHand, change!.answers]).toEqual([3, 1, ['same']])
    const left = await answered([same(change!)])
    expect([left.right, left.open, left.source!.changes.map(({ hits, answers, fits }) => [hits.total, hits.byHand, answers, fits[0]!.column])]).toEqual([2, 1, [[1, 1, [], 'sum_net']]])
    expect(await w.states(read, invoice, turnover)).toEqual({ [read]: why, [invoice]: 'approved', [turnover]: 'approved' })
    const stopped = await w.entry(read)
    await w.decide(read, { decision: 'change', revision: stopped.revision, content: { ...stopped.content, call: lookup('sum_net').call }, note: '' }, w.editor)
    await w.approve(read)
    w.pass(DAY)
    await w.tells(erp, tables({ invoices: renamed(INVOICES, { amount: 'sum_net' }) }))
    expect((await w.look()).stopped).toBe(0)
    expect([(await changes()).items, await w.states(read)]).toEqual([[], { [read]: 'approved' }])
  })
  test('a whole table with another name, said before the second look: nothing ever stops', async () => {
    await w.tells(erp, tables({ invoices: {}, bills: INVOICES }))
    await w.look()
    const list = await now()
    expect(list.changes).toMatchObject([{ column: null, state: 'waiting', isLikely: true, until: expect.any(String), answers: ['same'], hits: { total: 3 } }])
    expect(await answered([same(list.changes[0]!)])).toMatchObject({ right: 3, open: 0, source: null })
    expect((await w.entry(invoice)).content).toMatchObject({ table: 'public.bills' })
    w.pass(31 * 60_000)
    await w.tells(erp, tables({ invoices: {}, bills: INVOICES }))
    expect((await w.look()).stopped).toBe(0)
    expect(await states()).toEqual(['approved', 'approved', 'approved', 'approved'])
  })
  test('a table with another name that changed in other ways too: who confirms its name says nothing about those, and each is asked by itself', async () => {
    const bills = renamed({ ...INVOICES, paid: 'timestamp with time zone' }, { amount: 'total' })
    await w.tells(erp, tables({ invoices: {}, bills }))
    await w.look()
    w.pass(31 * 60_000)
    await w.tells(erp, tables({ invoices: {}, bills }))
    await w.look()
    const list = await now()
    expect(list.changes).toMatchObject([{ code: 'gone', column: null, state: 'stopped', fits: [{ table: { name: 'bills' }, isAtSamePlace: false }], answers: ['same'] }])
    expect(await answered([same(list.changes[0]!)])).toMatchObject({ right: 1, open: 2, source: { total: 2 } })
    expect((await states()).map((state) => state === 'approved')).toEqual([false, false, true, true])
    // the amount is found at its place, and a day that begins at another hour moves no row in silence
    const left = await now()
    expect(left.changes.map(({ code, table, column, was, is, answers, isLikely }) => [code, table.name, column, was, is, answers, isLikely])).toEqual([
      ['gone', 'bills', 'amount', 'numeric(12,2)', null, ['same'], true], ['type', 'bills', 'paid', INVOICES.paid!, 'timestamp with time zone', ['right'], false],
    ])
    expect(await answered([same(left.changes[0]!), { id: left.changes[1]!.id, is: 'right' }])).toMatchObject({ open: 0, source: null })
    expect((await w.entry(invoice)).content).toMatchObject({ table: 'public.bills', fields: { amount: { column: 'total' } } })
    expect(await states()).toEqual(['approved', 'approved', 'approved', 'approved'])
    w.pass(DAY)
    await w.tells(erp, tables({ invoices: {}, bills }))
    expect([(await w.look()).stopped, (await changes()).items]).toEqual([0, []])
  })
  test('a column whose new name is confirmed while the entry waits for another answer: it is still held against what it was', async () => {
    await w.tells(erp, tables({ invoices: without(renamed(INVOICES, { paid: 'paid_on' }), 'amount') }))
    await w.look()
    const [, paid] = (await now()).changes
    expect(paid).toMatchObject({ column: 'paid', fits: [{ column: 'paid_on' }] })
    expect(await answered([same(paid!)])).toMatchObject({ right: 0, open: 1 })
    w.pass(DAY)
    await w.tells(erp, tables({ invoices: renamed({ ...INVOICES, paid: 'timestamp with time zone' }, { paid: 'paid_on' }) }))
    await w.look()
    const { changes: left } = await now()
    expect(left.filter(({ state }) => state === 'stopped').map(({ code, column, was, is }) => [code, column, was, is])).toEqual([['type', 'paid_on', INVOICES.paid!, 'timestamp with time zone']])
    expect((await states()).filter((state) => state === 'approved')).toHaveLength(2)
  })
  test('two columns fit: a person says which, and no other name is taken', async () => {
    await w.tells(erp, tables({ invoices: { id: 'bigint', customer: 'varchar(20)', net: 'numeric(12,2)', gross: 'numeric(12,2)', booked: 'date', paid: INVOICES.paid! } }))
    await w.look()
    const [change] = (await now()).changes
    expect([change!.fits.map(({ column }) => column), change!.isLikely]).toEqual([['net', 'gross'], false])
    const other = await say({ mark: (await now()).mark, answers: [same(change!, 2)] })
    expect([other.status, other.body.error?.code]).toEqual([400, 'validation_failed'])
    await answered([same(change!, 1)])
    expect((await w.entry(invoice)).content).toMatchObject({ fields: { amount: { column: 'gross' } } })
  })
  test('one of two changes is answered: what needs both goes on waiting, and the answer is not lost', async () => {
    await w.tells(erp, tables({ invoices: renamed(INVOICES, { amount: 'total', customer: 'buyer' }) }))
    await w.look()
    const two = await now()
    expect(two.changes.map(({ column, hits }) => [column, hits.total])).toEqual([['amount', 2], ['customer', 2]])
    // the number needs the amount alone, but it is counted from the object, which still waits
    const first = await answered([same(two.changes[0]!)])
    expect([first.right, first.open, first.source!.changes.map(({ column }) => column)]).toEqual([1, 1, ['customer']])
    w.pass(DAY)
    await w.tells(erp, tables({ invoices: renamed(INVOICES, { amount: 'total', customer: 'buyer' }) }))
    await w.look()
    const left = await now()
    expect(left.changes.map(({ column }) => column)).toEqual(['customer'])
    expect(await answered([same(left.changes[0]!)])).toMatchObject({ right: 2, open: 0, source: null })
    expect((await w.entry(invoice)).content).toMatchObject({ fields: { amount: { column: 'total' }, customer: { column: 'buyer' } } })
    expect(await states()).toEqual(['approved', 'approved', 'approved', 'approved'])
  })
  test('what somebody writes beside it stays a draft, with the new name too', async () => {
    const entry = await w.entry(invoice)
    await w.decide(invoice, { decision: 'change', revision: entry.revision, content: { ...(entry.content as object), title: 'Bill' } as never, note: '' }, w.editor)
    await w.tells(erp, tables({ invoices: renamed(INVOICES, { amount: 'total' }) }))
    await w.look()
    await answered([same((await now()).changes[0]!)])
    const after = await w.entry(invoice)
    expect([after.state, after.content]).toMatchObject(['draft', { title: 'Bill', fields: { amount: { column: 'total' } } }])
    expect((await w.entry(invoice, w.viewer)).content).toMatchObject({ title: 'Invoice', fields: { amount: { column: 'total' } } })
    expect(after.approved!.changes).toHaveLength(1)
  })
})

describe('an entry that somebody writes by hand with a name that the last list cannot know', () => {
  const told = async () => (await w.sql`select 1 from notifications where type = 'company_map.source_changed' and payload->>'source' = ${erp}`).length
  const nameAmount = async (column: string): Promise<void> => {
    const before = await told()
    const { revision, content } = await w.entry(invoice)
    const { fields } = content as unknown as ReturnType<typeof INVOICE>
    await w.decide(invoice, { decision: 'change', revision, note: '', content: { ...content, fields: { ...fields, amount: { ...fields.amount, column } } } as never }, w.editor)
    await w.approve(invoice)
    w.pass(6 * 60_000)
    expect((await w.look()).stopped).toBe(0)
    // it and the number over it go on, nobody hears of anything, and the source is read at once
    expect([await states(), await w.checks()]).toEqual([['approved', 'approved', 'approved', 'approved'], 1])
    expect((await now()).changes).toMatchObject([{ code: 'gone', column, state: 'waiting', hits: { total: 2 } }])
    expect(await told()).toBe(before)
    w.pass(5_000)
  }
  test('the column came today: the source has it, and nothing was ever wrong', async () => {
    await nameAmount('net')
    await w.tells(erp, tables({ invoices: renamed(INVOICES, { amount: 'net' }) }))
    await w.look()
    expect([await states(), (await changes()).items]).toEqual([['approved', 'approved', 'approved', 'approved'], []])
  })
  test('what else had changed before they approved it is answered with the approval, also while the source is read again', async () => {
    const other = { ...INVOICES, paid: 'made_up' }
    await w.tells(erp, tables({ invoices: other }))
    await w.look()
    expect((await now()).changes).toMatchObject([{ column: 'paid', state: 'asked' }])
    w.pass(60_000)
    await nameAmount('net')
    for (const _ of [1, 2]) {
      await w.tells(erp, tables({ invoices: renamed(other, { amount: 'net' }) }))
      await w.look()
      expect([await states(), (await changes()).items]).toEqual([['approved', 'approved', 'approved', 'approved'], []])
      w.pass(DAY)
    }
    // another type again is another question
    await w.tells(erp, tables({ invoices: renamed(INVOICES, { amount: 'net' }) }))
    await w.look()
    expect((await now()).changes).toMatchObject([{ column: 'paid', was: 'made_up', state: 'asked' }])
  })
  test('it is a slip of the pen: the source does not have it, and the entry gives no answer', async () => {
    await nameAmount('nett')
    await w.tells(erp, tables())
    expect((await w.look()).stopped).toBe(2)
    expect((await now()).changes).toMatchObject([{ code: 'gone', column: 'nett', state: 'stopped', hits: { total: 2 } }])
  })
  test('a name that was there and went is known: nobody reads the source again for it', async () => {
    await w.tells(erp, tables({ invoices: renamed(INVOICES, { amount: 'net' }) }))
    await w.look()
    expect(await answered([same((await now()).changes[0]!)])).toMatchObject({ right: 2, source: null })
    const { revision, content } = await w.entry(invoice)
    const { fields } = content as unknown as ReturnType<typeof INVOICE>
    await w.decide(invoice, { decision: 'change', revision, note: '', content: { ...content, fields: { ...fields, amount: { ...fields.amount, column: 'amount' } } } as never }, w.editor)
    await w.approve(invoice)
    w.pass(6 * 60_000)
    expect([(await w.look()).stopped, await w.checks()]).toEqual([2, 0])
  })
})

describe('the source is as it was', () => {
  test('one press, and each entry has the approval that it had', async () => {
    const before = await approvals(invoice, turnover)
    await w.tells(erp, tables({ invoices: without(INVOICES, 'amount') }))
    await w.look()
    expect((await now()).changes).toMatchObject([{ state: 'stopped', fits: [], answers: [] }])
    w.pass(DAY)
    await w.tells(erp, tables())
    await w.look()
    // a program does not do it by itself
    expect((await states()).filter((state) => state === 'approved')).toHaveLength(2)
    const list = await now()
    expect(list.changes).toMatchObject([{ state: 'back', isLeft: false, column: 'amount', answers: ['again'], hits: { total: 2 } }])
    const version = await w.version()
    expect(await answered([{ id: list.changes[0]!.id, is: 'again' }])).toMatchObject({ right: 2, open: 0, source: null })
    expect([await states(), await approvals(invoice, turnover), await w.version()]).toEqual([['approved', 'approved', 'approved', 'approved'], before, version + 1])
  })
  test('nobody says so when somebody wrote the new names into the object by hand: what rests on it has all that it needs, and the old table is still gone', async () => {
    const bills = renamed(INVOICES, { amount: 'total' })
    await w.tells(erp, tables({ invoices: without(INVOICES, 'amount') }))
    await w.look()
    w.pass(DAY)
    await w.tells(erp, tables({ invoices: {}, bills }))
    await w.look()
    w.pass(31 * 60_000)
    await w.tells(erp, tables({ invoices: {}, bills }))
    await w.look()
    const byHand = async (content: object): Promise<void> => {
      await w.decide(invoice, { decision: 'change', revision: (await w.entry(invoice)).revision, note: '', content: { ...(await w.entry(invoice)).content, ...content } as never }, w.editor)
      await w.approve(invoice)
      w.pass(6 * 60_000)
      await w.look()
    }
    const { table, source, fields } = INVOICE(erp, 'bills')
    await byHand({ table, source, fields: { ...fields, amount: { ...fields.amount, column: 'total' } } })
    const { changes: list } = await now()
    expect(list.map((one) => [one.code, one.table.name, one.column, one.state, one.isLeft, one.answers])).toEqual([['gone', 'invoices', null, 'back', true, ['again']]])
    // the old table comes back beside the new one: now it is as it was
    w.pass(DAY)
    await w.tells(erp, tables({ bills }))
    await w.look()
    const { changes: later } = await now()
    expect(later.map((one) => [one.table.name, one.state, one.isLeft])).toEqual([['invoices', 'back', false]])
    expect(await answered([{ id: later[0]!.id, is: 'again' }])).toMatchObject({ right: 2, open: 0, source: { total: 0, newTables: { tables: [{ name: 'invoices' }] } } })
    expect(await states()).toEqual(['approved', 'approved', 'approved', 'approved'])
  })
  test('it changes again between the page and the press: nothing counts, and the page is told', async () => {
    await w.tells(erp, tables({ invoices: without(INVOICES, 'amount') }))
    await w.look()
    w.pass(DAY)
    await w.tells(erp, tables())
    await w.look()
    const { mark, changes: [change] } = await now()
    w.pass(1_000)
    await w.tells(erp, tables({ invoices: without(INVOICES, 'amount') }))
    const answer = await say({ mark, answers: [{ id: change!.id, is: 'again' }] })
    expect([answer.status, answer.body.right, answer.body.open]).toEqual([200, 0, 2])
    expect((await states()).filter((state) => state === 'approved')).toHaveLength(2)
  })
})

describe('it is right as it is', () => {
  test('another time zone: the approval stays, and the next look is quiet', async () => {
    const before = await approvals(invoice)
    await w.tells(erp, tables({ invoices: { ...INVOICES, paid: 'timestamp with time zone' } }))
    await w.look()
    const list = await now()
    expect(list.changes).toMatchObject([{ code: 'type', column: 'paid', was: INVOICES.paid!, is: 'timestamp with time zone', answers: ['right'], hits: { total: 1, others: 2 } }])
    expect(await answered([{ id: list.changes[0]!.id, is: 'right' }])).toMatchObject({ right: 1, open: 0 })
    expect(await approvals(invoice)).toEqual(before)
    w.pass(DAY)
    await w.tells(erp, tables({ invoices: { ...INVOICES, paid: 'timestamp with time zone' } }))
    expect((await w.look()).stopped).toBe(0)
    w.pass(DAY)
    await w.tells(erp, tables())
    expect((await w.look()).stopped).toBe(1)
  })
  test('a type of the company itself, which is asked about: the entry never stops', async () => {
    await w.tells(erp, tables({ customers: { ...CUSTOMERS, country: 'country_code' } }))
    await w.look()
    const list = await now()
    expect(list.changes).toMatchObject([{ state: 'asked', column: 'country', until: expect.any(String), answers: ['right'] }])
    const version = await w.version()
    expect(await answered([{ id: list.changes[0]!.id, is: 'right' }])).toMatchObject({ right: 1, version: null })
    expect(await w.version()).toBe(version)
    w.pass(8 * DAY)
    await w.tells(erp, tables({ customers: { ...CUSTOMERS, country: 'country_code' } }))
    expect((await w.look()).stopped).toBe(0)
  })
})

describe('a person stops an entry while the page still asks about it', () => {
  const stop = async () => {
    w.pass(60_000)
    const answer = await w.send(invoice, { decision: 'stop', revision: (await w.entry(invoice)).revision, note: 'We do not want it any more' } as never, w.owner)
    expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
    w.pass(1_000)
  }
  const hits = async () => (await changes()).items.flatMap(({ changes: some }) => some.map(({ column, state, hits: { entries } }) => [column, state, ...entries.map(({ id }) => id)]))

  test.each([['at once', 0], ['after the next look', 1], ['after seven days', 7]])('the page asks about the others only, and no word about them lets it count again: %s', async (_, days) => {
    const other = { ...INVOICES, amount: 'made_up' }
    await w.tells(erp, tables({ invoices: other }))
    await w.look()
    expect(await hits()).toEqual([['amount', 'asked', `invoice-${count}`, `turnover-${count}`]])
    await stop()
    for (let day = 0; day < days; day += 1) { w.pass(DAY); await w.tells(erp, tables({ invoices: other })); await w.look(); await hits() }
    expect(await hits()).toEqual([['amount', days === 7 ? 'stopped' : 'asked', `turnover-${count}`]])
    expect(await answered([{ id: (await now()).changes[0]!.id, is: 'right' }])).toMatchObject({ right: 1, open: 0 })
    expect(await w.states(invoice, turnover)).toEqual({ [invoice]: 'We do not want it any more', [turnover]: 'approved' })
    w.pass(DAY)
    await w.tells(erp, tables({ invoices: other }))
    await w.look()
    expect([await hits(), await w.states(invoice)]).toEqual([[], { [invoice]: 'We do not want it any more' }])
  })
  test('the source is again as it was: nobody is asked whether to use it again, and an approval lets it count', async () => {
    await w.tells(erp, tables({ invoices: { ...INVOICES, amount: 'made_up' } }))
    await w.look()
    await stop()
    w.pass(DAY)
    await w.tells(erp, tables())
    await w.look()
    expect([await hits(), await w.states(invoice)]).toEqual([[], { [invoice]: 'We do not want it any more' }])
    await w.approve(invoice)
    w.pass(DAY)
    await w.tells(erp, tables())
    await w.look()
    expect([await hits(), await w.states(invoice)]).toEqual([[], { [invoice]: 'approved' }])
  })
})

describe('who and how', () => {
  const change = async () => {
    await w.tells(erp, tables({ invoices: renamed(INVOICES, { amount: 'total' }) }))
    await w.look()
    return now()
  }
  test('an editor and a viewer see it and decide nothing, a page of before is told, and a wrong body names its field', async () => {
    const { mark, changes: [one] } = await change()
    const body = { mark, answers: [same(one!)] }
    for (const who of [w.editor, w.viewer]) {
      expect((await now(who)).changes).toMatchObject([{ answers: [], hits: { total: 2 } }])
      expect((await say(body, who)).status).toBe(403)
    }
    expect([(await changes(w.editor)).may, (await changes(w.viewer)).may, (await changes()).may]).toEqual([{ answer: false, look: true }, { answer: false, look: false }, { answer: true, look: true }])
    const old = await say({ ...body, mark: 'another' })
    expect([old.status, old.body.error.details.reason]).toEqual([409, 'changed'])
    for (const wrong of [{}, { mark }, { mark, answers: [] }, { mark, answers: [{ id: one!.id, is: 'same' }] }, { mark, answers: [{ id: one!.id, is: 'maybe' }] }, { ...body, more: 1 }, { mark, answers: [same(one!), same(one!)] }, { mark: 7, answers: body.answers }]) expect((await say(wrong)).status).toBe(400)
    // it cannot be right as it is when a column is gone
    expect((await say({ mark, answers: [{ id: one!.id, is: 'right' }] })).status).toBe(409)
    expect((await states()).filter((state) => state === 'approved')).toHaveLength(2)
  })
  test('pressed twice at the same moment, by two people: it happens once', async () => {
    const { mark, changes: [one] } = await change()
    const version = await w.version()
    const found = await Promise.all([say({ mark, answers: [same(one!)] }), say({ mark, answers: [same(one!)] }, w.owner), say({ mark, answers: [same(one!)] })])

    expect(found.filter(({ status }) => status === 200)).toHaveLength(1)
    expect(found.filter(({ status }) => status === 409)).toHaveLength(2)
    expect(await w.version()).toBe(version + 1)
  })
  test('the source is not for somebody: no change, no name, no count, and an address that is not there', async () => {
    await w.openFor(erp, [])
    await change()
    for (const who of [w.editor, w.viewer]) {
      expect((await changes(who)).items).toEqual([])
      expect((await changes(who, `?source=${erp}`)).items).toEqual([])
    }
    const look = (who: Person, key = erp) => w.w.call(who, 'POST', w.url(`/source-changes/${key}/look`), {})
    const [hidden, missing] = [await look(w.editor), await look(w.editor, 'no-such-source')]
    expect([hidden.status, hidden.body.error.message]).toEqual([404, missing.body.error.message])
    const other = w.c.members.B.owner
    for (const call of [w.w.call(other, 'GET', w.url('/source-changes')), w.w.call(other, 'POST', w.url(`/source-changes/${erp}`), { mark: 'x', answers: [{ id: 'x', is: 'right' }] }), look(other)]) expect((await call).status).toBe(404)
  })
  test('look again: who writes has it read, once, and the list says so', async () => {
    await change()
    const look = (who: Person) => w.w.call(who, 'POST', w.url(`/source-changes/${erp}/look`), {})
    expect((await look(w.viewer)).status).toBe(403)
    expect([(await look(w.editor)).body, (await look(w.editor)).body, await w.checks()]).toEqual([{ isOrdered: true }, { isOrdered: false }, 1])
    expect((await now()).isBeingRead).toBe(true)
  })
  test('a new table is told until something in the map rests on it, and to nobody who may not hear of it', async () => {
    await w.tells(erp, [...tables(), { name: 'returns', columns: { id: 'bigint' } }, { name: 'wages', columns: { id: 'bigint' } }])
    await w.look()
    expect((await now()).newTables).toEqual({ total: 2, tables: [{ schema: 'public', name: 'returns' }, { schema: 'public', name: 'wages' }] })
    await w.sql`update data_tables set state = 'not_chosen' where org_id = ${w.A} and name = 'wages'`
    expect((await now(w.editor)).newTables.tables.map(({ name }) => name)).toEqual(['returns'])
    await w.add(`object/returns-${count}`, { ...CUSTOMER(erp, 'returns'), fields: { number: { type: 'integer', title: 'Number', column: 'id' } } })
    expect((await now()).newTables.tables.map(({ name }) => name)).toEqual(['wages'])
    w.pass(31 * DAY)
    w.pass(-31 * DAY)
  })
  test('a name that Cowork keeps to itself is not offered to who may not hear of it, and stands in no reason', async () => {
    await w.tells(erp, tables({ invoices: {}, bills: INVOICES }))
    await w.sql`update data_tables set state = 'not_chosen' where org_id = ${w.A} and name = 'bills'`
    await w.look()
    w.pass(31 * 60_000)
    await w.tells(erp, tables({ invoices: {}, bills: INVOICES }))
    await w.sql`update data_tables set state = 'not_chosen' where org_id = ${w.A} and name = 'bills'`
    await w.look()
    expect((await now()).changes[0]).toMatchObject({ isLikely: true, fits: [{ table: { name: 'bills' } }] })
    const seen = await changes(w.editor)
    expect(seen.items[0]!.changes[0]).toMatchObject({ isLikely: false, fits: [] })
    expect(JSON.stringify([seen, await w.entry(invoice, w.editor), await w.entry(turnover, w.viewer)])).not.toContain('bills')
  })
})
