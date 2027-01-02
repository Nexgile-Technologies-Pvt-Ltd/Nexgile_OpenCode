/** ACR-3 (#2458): one question over two real databases: the answer, its record, and everything that holds for a question to one of them. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DATA_ACROSS_LIMITS, type DataConnection } from '@nexgile/platform-client'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { WAYS, WHOLE_ROWS } from '../../../data-connections/statement/__tests__/ways.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { acrossView, type AcrossRow } from '../asked.ts'
import type { AskedAcross } from '../ask.ts'
import { accountNo, type AcrossWorld, acrossWorld, BY_REGION, COMPLAINTS, CUSTOMERS, debtorNo, ENTRIES, euros, INVOICES, ONE_SOURCE, openTurnover, regionOf, TURNOVER_OF_OPEN } from './across-world.ts'

let a: AcrossWorld
beforeAll(async () => { a = await acrossWorld() }, 120_000)
afterAll(async () => { await a?.close() }, 60_000)
beforeEach(async () => { await a.reset() })

const DAY = 86_400_000
const dayOf = (now: number): string => new Date(now).toISOString().slice(0, 10)
const OPEN = COMPLAINTS.filter(({ state }) => state === 'open')
const ofRegion = (region: string): string => euros(INVOICES.filter(({ customer }) => regionOf(customer) === region).reduce((sum, { cents }) => sum + cents, 0))
const both = (): string[][] => [['North', ofRegion('North')], ["South's", ofRegion("South's")]]
/** A number of an account, of a debtor, or what somebody earns with them. */
const A_KEY = /C-0\d|\b0000\d{6}\b/
const ended = ({ question, answer }: AskedAcross) => ({ state: question.state, reason: question.reason, answer: answer?.rows ?? null })
/** The parts that the answer is made of, and not those that only count what found no partner. */
const forIt = ({ question }: AskedAcross) => question.parts.filter(({ isExtra }) => !isExtra)
const looksAt = (row: AcrossRow, who: Person, manages: boolean, ...open: DataConnection[]) => acrossView(row, { userId: who.userId, manages, open: new Set(open.map(({ id }) => id)) })

describe('an answer', () => {
  test('is worked out of both sources, and stands in the record with its parts and without a row or a key', async () => {
    const { question, answer } = await a.ask(TURNOVER_OF_OPEN)
    expect(question.message).toBe(null)
    expect(answer!.rows).toEqual([[openTurnover()]])
    expect(answer!.columns.map(({ title, unit }) => [title, unit])).toEqual([['turnover', 'EUR']])
    expect(answer!.plan).toEqual(['First CRM: Complaint, already added up.', 'Then CRM: Account, only what belongs to Complaint.', 'Then ERP: Invoice, already added up, only what belongs to Account.', 'Beside it ERP: Debtor, keys and counts alone, to see which rows have no partner.', 'At the end the rows of ERP and CRM are put together, and nothing of them is kept.'])
    expect(question.parts.map(({ name, title, rows, keys, questions, state }) => [name, title, rows, keys, questions, state])).toEqual([
      ['CRM', 'Complaint', OPEN.length, null, 1, 'ok'], ['CRM', 'Account', OPEN.length, OPEN.length, 1, 'ok'], ['ERP', 'Invoice', OPEN.length, OPEN.length, 1, 'ok'],
      // the one that only counts who of them has no partner
      ['ERP', 'Debtor', OPEN.length, OPEN.length, 1, 'ok'],
    ])
    expect(question).toMatchObject({ state: 'ok', rows: 1, question: TURNOVER_OF_OPEN, mapVersionAt: expect.any(Date), together: { ms: expect.any(Number), bytes: expect.any(Number), memoryBytes: expect.any(Number) } })
    expect(question.uses.map(({ kind, id }) => `${kind}/${id}`).sort()).toEqual(['link/complaint-account', 'link/invoice-debtor', 'object/account', 'object/complaint', 'object/debtor', 'object/invoice', 'thing/customer'])
    // each question to a source stands in the record as every other one, of this person, and says which one it belongs to
    const all = await a.sent(question.id)
    const sent = await a.sentForIt(question.id)
    expect(sent.map(({ part, name, state, userId, title }) => [part, name, state, userId === a.editor.userId, title])).toEqual(question.parts.slice(0, 3).map(({ id, name }) => [id, name, 'ok', true, 'A question over two sources']))
    expect(all.map(({ part, name, state, userId, title }) => [part, name, state, userId === a.editor.userId, title]).sort()).toEqual(question.parts.map(({ id, name }) => [id, name, 'ok', true, 'A question over two sources']).sort())
    expect(JSON.stringify(all)).not.toMatch(A_KEY)
    expect(sent[2]!.statement).toContain(`-- It was asked for ${OPEN.length} keys of another source.`)
    expect(JSON.stringify(question)).not.toMatch(A_KEY)
    const [audit] = await a.sql`select actor_id as actor, outcome, details from audit_events where action = 'data.asked_across' and target_id = ${question.id}`
    expect({ ...audit }).toEqual({ actor: a.editor.userId, outcome: 'success', details: { state: 'ok', reason: null, connections: ['CRM', 'ERP'], questions: 4, workspace: null, rows: 1 } })
  })
  test('by a field of one source with a sum of the other is right to the cent, also for a name with an apostrophe', async () => {
    const asked = await a.ask(BY_REGION)
    expect(ended(asked)).toEqual({ state: 'ok', reason: null, answer: both() })
    expect((await a.ask(BY_REGION.replace(' group by', " where c.region = 'South''s' group by"))).answer?.rows).toEqual([both()[1]!])
  })
  test('of one source alone goes to it as one question', async () => {
    const asked = await a.ask(ONE_SOURCE)
    expect(ended(asked)).toEqual({ state: 'ok', reason: null, answer: [[String(INVOICES.length)]] })
    expect(asked.question.parts).toMatchObject([{ name: 'ERP', questions: 1, rows: 1, state: 'ok' }])
    expect(asked.question.together).toBe(null)
  })
  test('with no row at all says 0 and not nothing, and does not ask for what nobody has a key for', async () => {
    const asked = await a.ask(TURNOVER_OF_OPEN.replace("'open'", "'lost'").replace('sum(i.amount) as turnover', 'count(*) as n'))
    expect(ended(asked)).toEqual({ state: 'ok', reason: null, answer: [['0']] })
    expect(forIt(asked).map(({ state, rows }) => [state, rows])).toEqual([['ok', 0], ['ok', 0], ['ok', 0]])
    expect((await a.sentForIt(asked.question.id)).map(({ name }) => name)).toEqual(['CRM'])
  })
  test('over a table with nothing in it is 0 or no line, and over one with a single row it is that row', async () => {
    const { admin } = a.erpShop
    const COUNT = TURNOVER_OF_OPEN.replace('sum(i.amount) as turnover', 'count(*) as n')
    await admin.query('create table sales.kept as select * from sales.invoices; delete from sales.invoices')
    try {
      expect(ended(await a.ask(COUNT))).toEqual({ state: 'ok', reason: null, answer: [['0']] })
      // no line stands there for a region without an invoice
      expect(ended(await a.ask(TURNOVER_OF_OPEN))).toEqual({ state: 'ok', reason: null, answer: [['0']] })
      expect(ended(await a.ask(BY_REGION))).toEqual({ state: 'ok', reason: null, answer: [] })
      const { customer } = OPEN[0]!
      await admin.query('insert into sales.invoices select * from sales.kept where customer_no = $1 order by no limit 1', [debtorNo(customer)])
      const first = INVOICES.find((one) => one.customer === customer)!
      expect(ended(await a.ask(COUNT))).toEqual({ state: 'ok', reason: null, answer: [['1']] })
      expect(ended(await a.ask(BY_REGION))).toEqual({ state: 'ok', reason: null, answer: [[regionOf(customer), euros(first.cents)]] })
    } finally {
      await admin.query('delete from sales.invoices; insert into sales.invoices select * from sales.kept; drop table sales.kept')
    }
    expect((await a.ask(BY_REGION)).answer?.rows).toEqual(both())
  })
  test('comes in portions when a source gives few rows at once, and is the same', async () => {
    await a.limits(a.crm, { rows: 90 })
    await a.limits(a.erp, { rows: 70 })
    const few = { env: { linesAtOnce: 90 } }
    const asked = await a.ask(BY_REGION, few)
    expect(ended(asked)).toEqual({ state: 'ok', reason: null, answer: both() })
    const questions = ({ question: { parts } }: typeof asked): number => parts.reduce((sum, one) => sum + one.questions, 0)
    expect(questions(asked)).toBeGreaterThan(8)
    // nobody sees the lines of a part: in fact it gets many more of them at once than an answer may have, so that a source reads its table once
    const atOnce = await a.ask(BY_REGION)
    expect(ended(atOnce)).toEqual(ended(asked))
    expect(questions(atOnce)).toBe(atOnce.question.parts.length)
    expect(Math.max(...(await a.sent(atOnce.question.id)).map(({ rows }) => rows ?? 0))).toBeGreaterThan(90)
    expect(JSON.stringify(await a.sent(asked.question.id))).not.toMatch(A_KEY)
    // and in all of its portions it has at most as many as 60 answers
    await a.limits(a.erp, { rows: 5 })
    const no = await a.ask(BY_REGION)
    expect(ended(no)).toEqual({ state: 'over_limit', reason: 'too_much', answer: null })
    expect(no.question.message).toContain('has more than 300 lines for this question, which is 60 times the rows that this connection gives in one answer')
    await a.limits(a.crm, a.crm.limits)
    await a.limits(a.erp, a.erp.limits)
  }, 30_000)
  test('says which rows were put together, and that there are more lines than it gives', async () => {
    const { answer } = await a.ask('select c.customer_no, sum(i.amount) as turnover from invoice i join customer c on c.customer_no = i.customer_no group by c.customer_no order by turnover desc', { lines: 3 })
    expect([answer!.rows.length, answer!.isCut]).toEqual([3, true])
    expect(answer!.rows[0]).toEqual([debtorNo(CUSTOMERS), euros(INVOICES.filter(({ customer }) => customer === CUSTOMERS).reduce((sum, { cents }) => sum + cents, 0))])
  })
})

describe('the same question', () => {
  test('sent twice is asked once, whenever the second one comes, and its rows are given once', async () => {
    const id = Bun.randomUUIDv7()
    const two = await Promise.all([a.ask(TURNOVER_OF_OPEN, { id }), a.ask(TURNOVER_OF_OPEN, { id })])
    expect(two.filter(({ answer }) => answer !== null)).toHaveLength(1)
    const again = await a.ask(TURNOVER_OF_OPEN, { id })
    expect([again.answer, again.question.state]).toEqual([null, 'ok'])
    expect((await a.sent(id)).map(({ part }) => part).sort()).toEqual(['p0', 'p1', 'p2', 'p3'])
    expect((await a.sql`select 1 from audit_events where action = 'data.asked_across' and target_id = ${id}`).length).toBe(1)
  })
  test('of somebody else has no id twice, and what it says of it is nothing', async () => {
    const { question: { id } } = await a.ask(ONE_SOURCE)
    const other = await a.ask(ONE_SOURCE, { id, who: a.owner }).catch((error: unknown) => error)
    expect(other).toMatchObject({ code: 'conflict' })
    expect(String(other)).not.toContain('invoice')
  })
  test('five at once of one person all get their answer, though three may run at a source', async () => {
    const all = await Promise.all(Array.from({ length: 5 }, () => a.ask(TURNOVER_OF_OPEN)))
    expect(all.map(({ answer }) => answer?.rows)).toEqual(all.map(() => [[openTurnover()]]))
  }, 30_000)
})

describe('what is not in the company map', () => {
  test('does not exist: a table of the source, a draft, an entry that is not right any more, and a name with a mistake', async () => {
    await a.write('object/draft-deal', { ...ENTRIES['object/complaint'], title: 'Draft deal' })
    await a.write('object/old-deal', { ...ENTRIES['object/complaint'], title: 'Old deal', valid: { from: '2026-01-01', until: dayOf(a.x.w.clock.now) } })
    await a.approve('object/old-deal')
    expect((await a.ask('select count(*) as n from "old-deal"')).answer?.rows).toEqual([[String(COMPLAINTS.length)]])
    a.x.w.clock.now += 2 * DAY
    for (const name of ['customers', 'sales.orders', 'hr.people', '"draft-deal"', '"old-deal"', 'pg_user', 'invoices']) {
      const asked = await a.ask(`select count(*) as n from ${name}`)
      expect([name, ended(asked)]).toEqual([name, { state: 'refused', reason: 'not_understood', answer: null }])
      expect(await a.sent(asked.question.id)).toEqual([])
    }
    const { question } = await a.ask('select sum(i.amount) from invoice i join customer k on k.customer_no = i.customer_no where k.colour = 1')
    expect(question.message).toContain('colour')
    a.x.w.clock.now -= 2 * DAY
  })
  test('is a source that this person may not ask, and nothing says that it is there', async () => {
    const erp = await a.set(a.erp, { audience: { of: 'people', people: [a.owner.userId] } })
    const no = await a.ask(TURNOVER_OF_OPEN)
    const never = await a.ask('select count(*) as n from no_such_thing')
    expect([ended(no), ended(never)]).toEqual([0, 1].map(() => ({ state: 'refused', reason: 'not_understood', answer: null })))
    expect(no.question.message).not.toContain('ERP')
    // whoever may write in the map hears that something is missing here, and not what
    expect(no.question.message).toContain('Parts of the company map are about sources that you may not ask')
    await a.set(erp, { audience: { of: 'everyone', people: [] } })
    expect((await a.ask(TURNOVER_OF_OPEN)).answer?.rows).toEqual([[openTurnover()]])
  })
  test('is refused without the right to ask, before anything is looked at', async () => {
    expect(await a.ask(ONE_SOURCE, { who: a.viewer }).catch((error: unknown) => error)).toMatchObject({ code: 'forbidden' })
    expect(await a.ask(ONE_SOURCE, { isHere: async () => false }).catch((error: unknown) => error)).toMatchObject({ code: 'forbidden' })
    expect((await a.sql`select 1 from data_questions_across`).length).toBe(0)
  })
})

describe('hidden columns', () => {
  const inMap = (statement: string): string => statement.replaceAll('sales.', '').replaceAll(/\bcustomers\b/gi, 'account').replaceAll(/\borders\b/g, 'complaint').replaceAll('customer_id', 'account_no').replaceAll(/\bc\.id\b/g, 'c.account_no').replaceAll(/\bselect id\b/g, 'select account_no').replaceAll('city', 'region')
  test('come out in no way, as a question to one source and beside the other one', async () => {
    const crm = await a.set(a.crm, { hidden: [{ schema: null, table: 'accounts', column: 'email', shown: 'nothing' }] })
    let read = 0
    for (const [name, statement] of Object.entries({ ...WAYS, ...WHOLE_ROWS })) {
      for (const question of [statement, inMap(statement), `select x.turnover from (${BY_REGION.replace(' order by c.region', '')}) x join (${inMap(statement)}) y on true`]) {
        const { question: { state, message, id }, answer } = await a.ask(question)
        expect([name, state, answer]).toEqual([name, 'refused', null])
        expect([name, message]).not.toEqual([name, expect.stringContaining('hidden-')])
        if ((await a.sent(id)).length > 0) read++
      }
    }
    // some of them are questions that the map understands, so it was the source that refused them
    expect(read).toBeGreaterThan(5)
    const named = await a.ask("select count(*) as n from invoice i join customer c on c.customer_no = i.customer_no where c.email like 'hidden-1%'")
    expect(named.question).toMatchObject({ state: 'refused', reason: 'part', message: expect.stringMatching(/"CRM" gave no answer.*email/s) })
    // and the other one was not asked
    expect((await a.sent(named.question.id)).filter(({ name }) => name === 'ERP')).toEqual([])
    await a.set(crm, { hidden: [] })
  }, 90_000)

  test('of which a part is shown stand in a list as they are, and nothing is counted or brought together by them', async () => {
    // two customers with the same four digits at the end
    const other = debtorNo(1).replace(/^0/, '9')
    await a.erpShop.admin.query(`insert into sales.debtors values ('${other}', 1000)`)
    const TWICE = 'select sum(i.amount) as s from invoice i join debtor d on d.customer_no = i.customer_no'
    const right = (await a.ask(TWICE)).answer!.rows
    const erp = await a.set(a.erp, { hidden: [{ schema: null, table: null, column: 'customer_no', shown: 'last_four' }] })
    const crm = await a.set(a.crm, { hidden: [{ schema: null, table: 'accounts', column: 'region', shown: 'whether' }, { schema: null, table: 'accounts', column: 'email', shown: 'behind_at' }] })
    const REGION = '"region" of "Account" is shown in "CRM"'
    const NUMBER = (of: string) => `"customer_no" of "${of}"`
    for (const [question, ...said] of [
      [TWICE, NUMBER('Invoice'), NUMBER('Debtor'), 'is shown in "ERP"'], [BY_REGION, NUMBER('Invoice'), 'in "ERP"'], ['select count(distinct customer_no) as n from invoice', NUMBER('Invoice')],
      [`select amount from invoice where customer_no = '${debtorNo(1)}'`, NUMBER('Invoice')], ['select customer_no, count(*) as n from invoice group by customer_no', NUMBER('Invoice')],
      ['select customer_no from invoice order by customer_no limit 3', NUMBER('Invoice')], ["select count(*) as n from account where region = 'North'", REGION], ['select count(region) as n from account', REGION], ['select distinct region from account', REGION],
      ["select count(*) as n from complaint k join account c on c.account_no = k.account_no where c.email like '%acme.test%'", '"Address" of "Account"'],
    ] as Array<[string, ...string[]]>) {
      const { question: { state, reason, message, id }, answer } = await a.ask(question)
      expect([question, state, reason, answer, (await a.sent(id)).length]).toEqual([question, 'refused', 'not_possible', null, 0])
      expect(message).toStartWith('Only a part of ')
      for (const part of said) expect(message).toContain(part)
    }
    const listed = async (question: string) => { const { answer } = await a.ask(question); return [answer?.rows[0], answer?.notes] }
    expect(await listed('select no, customer_no from invoice order by no limit 2')).toEqual([['1', `...${debtorNo(INVOICES[0]!.customer).slice(-4)}`], ['ERP: Shown only in part in invoices: "customer_no".']])
    expect(await listed('select account_no, email, region from account order by account_no limit 2')).toEqual([[accountNo(1), '...@acme.test', 'yes'], ['CRM: Shown only in part in accounts: "email", "region".']])
    await a.set(erp, { hidden: [] })
    await a.set(crm, { hidden: [] })
    expect((await a.ask(TWICE)).answer!.rows).toEqual(right)
    await a.erpShop.admin.query(`delete from sales.debtors where customer_no = '${other}'`)
  }, 90_000)
})

describe('in the middle of a question', () => {
  const role = (to: string) => a.sql`update memberships set role = ${to} where org_id = ${a.x.A} and user_id = ${a.editor.userId}`
  const whole = { state: 'stopped', answer: null } as const
  test('a right that ends, another choice, or another word of the map: no rows, though every source has answered', async () => {
    const changes: Array<[string, 'rights' | 'map_changed', () => Promise<unknown>, () => Promise<unknown>]> = [
      ['role', 'rights', () => role('viewer'), () => role('editor')],
      ['people', 'rights', () => a.set(a.crm, { audience: { of: 'people', people: [a.owner.userId] } }), () => a.set(a.crm, { audience: { of: 'everyone', people: [] } })],
      ['hidden', 'map_changed', () => a.set(a.crm, { hidden: [{ schema: null, table: 'accounts', column: 'account_no', shown: 'nothing' }] }), () => a.set(a.crm, { hidden: [] })],
      ['paused', 'map_changed', () => a.set(a.crm, { isPaused: true }), async () => { await a.set(a.crm, { isPaused: false }); await a.x.work() }],
      ['entry', 'map_changed', () => a.change('object/complaint', { description: `Another word, ${Bun.randomUUIDv7()}.` }), async () => undefined],
    ]
    for (const [name, reason, change, back] of changes) {
      // with the next look, and when the answer comes before one
      for (const seenEveryMs of [100, 60_000]) {
        const id = Bun.randomUUIDv7()
        const release = await a.hold(a.erpShop)
        const answer = a.ask(TURNOVER_OF_OPEN, { id, env: { seenEveryMs } })
        await a.runsIn(id, 'ERP')
        await change()
        if (seenEveryMs === 100) await Bun.sleep(300)
        await release()
        const asked = await answer
        await back()
        expect([name, seenEveryMs, ended(asked)]).toEqual([name, seenEveryMs, { ...whole, reason }])
        expect((await a.record(id))!.rows).toBe(null)
      }
    }
    expect((await a.ask(TURNOVER_OF_OPEN)).answer?.rows).toEqual([[openTurnover()]])
  }, 90_000)
  test('an entry of the map that is over at midnight: no rows after it', async () => {
    await a.change('link/complaint-account', { valid: { from: '2026-01-01', until: dayOf(a.x.w.clock.now) } })
    const id = Bun.randomUUIDv7()
    const release = await a.hold(a.erpShop)
    const answer = a.ask(TURNOVER_OF_OPEN, { id, env: { seenEveryMs: 60_000 } })
    await a.runsIn(id, 'ERP')
    a.x.w.clock.now += 2 * DAY
    await release()
    const asked = await answer
    a.x.w.clock.now -= 2 * DAY
    await a.change('link/complaint-account', { valid: { from: '2026-01-01', until: null } })
    expect(ended(asked)).toEqual({ ...whole, reason: 'map_changed' })
  }, 30_000)
  test('the right to the second source ends before it is asked: it is not asked any more', async () => {
    const id = Bun.randomUUIDv7()
    const release = await a.hold(a.crmShop)
    const answer = a.ask(TURNOVER_OF_OPEN, { id, env: { seenEveryMs: 60_000 } })
    await a.runsIn(id, 'CRM')
    await a.set(a.erp, { audience: { of: 'people', people: [a.owner.userId] } })
    await release()
    const asked = await answer
    await a.set(a.erp, { audience: { of: 'everyone', people: [] } })
    expect(ended(asked)).toEqual({ ...whole, reason: 'rights' })
    expect(asked.question.message).not.toContain('ERP')
    expect((await a.sentForIt(id)).map(({ name }) => name)).not.toContain('ERP')
  }, 30_000)
  test('a description of a source is no reason to lose an answer', async () => {
    const id = Bun.randomUUIDv7()
    const release = await a.hold(a.erpShop)
    const answer = a.ask(TURNOVER_OF_OPEN, { id })
    await a.runsIn(id, 'ERP')
    await a.set(a.erp, { about: 'Another word' })
    await release()
    expect((await answer).answer?.rows).toEqual([[openTurnover()]])
  }, 30_000)
  test('whoever asks goes away: both sources stop, and the record says it', async () => {
    const id = Bun.randomUUIDv7()
    const release = await a.hold(a.erpShop)
    const gone = new AbortController()
    const answer = a.ask(TURNOVER_OF_OPEN, { id, signal: gone.signal })
    await a.runsIn(id, 'ERP')
    gone.abort()
    const asked = await answer
    expect(ended(asked)).toEqual({ ...whole, reason: 'stopped' })
    expect(forIt(asked).map(({ state }) => state)).toEqual(['ok', 'ok', 'stopped'])
    const until = Date.now() + 5_000
    for (;;) {
      const { rows } = await a.erpShop.admin.query(`select count(*)::int as n from pg_stat_activity where usename = '${a.erpShop.reader}' and state = 'active'`)
      if (rows[0].n === 0) break
      expect(Date.now()).toBeLessThan(until)
      await Bun.sleep(50)
    }
    await release()
    expect((await a.sentForIt(id)).at(-1)).toMatchObject({ name: 'ERP', state: 'stopped' })
    expect((await a.sent(id)).map(({ state }) => state)).not.toContain('running')
  }, 30_000)
})

describe('a source that gives no answer', () => {
  test('is named with its reason, what the others gave is gone, and nobody gets a number, in 60 of 60', async () => {
    const { erpShop, crmShop } = a
    const end = (shop: typeof crmShop) => shop.admin.query(`select pg_terminate_backend(pid) from pg_stat_activity where usename = '${shop.reader}'`)
    /** At which source, what happens to it, and how it is well again. */
    const ways: Array<[string, typeof crmShop, () => Promise<unknown>, () => Promise<unknown>]> = [
      ['ERP', erpShop, () => end(erpShop), async () => undefined],
      ['CRM', crmShop, () => end(crmShop), async () => undefined],
      ['ERP', crmShop, () => erpShop.admin.query(`revoke select on sales.invoices from ${erpShop.reader}`), () => erpShop.admin.query(`grant select on sales.invoices to ${erpShop.reader}`)],
      ['ERP', crmShop, () => erpShop.admin.query('alter table sales.invoices rename to other'), () => erpShop.admin.query('alter table sales.other rename to invoices')],
      ['ERP', crmShop, () => erpShop.admin.query("alter table sales.invoices rename amount to total"), () => erpShop.admin.query('alter table sales.invoices rename total to amount')],
    ]
    for (let n = 0; n < 60; n++) {
      const [name, heldAt, happens, back] = ways[n % ways.length]!
      const id = Bun.randomUUIDv7()
      const release = await a.hold(heldAt)
      const answer = a.ask(n % 2 === 0 ? TURNOVER_OF_OPEN : BY_REGION, { id })
      await a.runsIn(id, heldAt === erpShop ? 'ERP' : 'CRM')
      await happens()
      await release()
      const asked = await answer
      await back()
      expect([n, asked.question.state === 'ok', asked.question.reason, asked.answer, asked.question.rows]).toEqual([n, false, 'part', null, null])
      expect(asked.question.message).toMatch(new RegExp(`^"${name}" gave no answer, so there is none to the whole question\\. .+`))
    }
    expect((await a.ask(TURNOVER_OF_OPEN)).answer?.rows).toEqual([[openTurnover()]])
  }, 110_000)
  test('because its day is used up: no source is asked, though the other one has enough', async () => {
    const { answer } = await a.ask(ONE_SOURCE)
    expect(answer).not.toBe(null)
    await a.sql`update data_questions set read_bytes = ${a.erp.limits.personDayBytes} where connection_id = ${a.erp.id}`
    const no = await a.ask(TURNOVER_OF_OPEN)
    expect(ended(no)).toEqual({ state: 'over_limit', reason: 'part', answer: null })
    expect(no.question.message).toMatch(/^"ERP" gave no answer, so there is none to the whole question\. .*midnight UTC.* Without it can be asked: "Complaint" in "CRM" and "Account" in "CRM"\.$/s)
    expect(no.instead).toEqual({ alone: [{ of: 'Complaint', in: 'CRM' }, { of: 'Account', in: 'CRM' }] })
    // of a question to one source nothing is left
    const alone = await a.ask(ONE_SOURCE)
    expect([alone.question.reason, alone.question.message!.includes('Without it'), alone.instead]).toEqual(['part', false, undefined])
    expect(await a.sent(no.question.id)).toEqual([])
    expect(forIt(no).map(({ name, state, reason }) => [name, state, reason])).toEqual([['CRM', 'waiting', null], ['CRM', 'waiting', null], ['ERP', 'over_limit', 'day']])
  })
  test('because it needs more parts than one question may have: none is asked, and it says how many', async () => {
    const of = (many: number) => `select count(*) as n from customer c where ${Array.from({ length: many }, (_, at) => `exists (select 1 from invoice i${at} where i${at}.customer_no = c.customer_no and i${at}.amount > ${at})`).join(' and ')}`
    const most = DATA_ACROSS_LIMITS.parts
    expect((await a.ask(of(most - 8))).question.state).toBe('ok')
    const no = await a.ask(of(most))
    expect(ended(no)).toEqual({ state: 'over_limit', reason: 'too_much', answer: null })
    expect(no.question.message).toBe(`This question needs ${most + 1} parts, and one question may have ${most}. Ask for less at once.`)
    expect(await a.sent(no.question.id)).toEqual([])
  }, 30_000)
  test('because two parts together are more than the rest of its day: none of them is asked', async () => {
    await a.ask('select count(*) as n from account')
    const rest = async (bytes: number) => a.sql`update data_questions set read_bytes = ${a.crm.limits.personDayBytes - bytes} where connection_id = ${a.crm.id}`
    const [{ stated }] = (await a.sql`select stated_bytes::int as stated from data_questions where connection_id = ${a.crm.id}`) as unknown as [{ stated: number }]
    // what the larger one reads, and nothing for the other one
    await rest(stated)
    const no = await a.ask(TURNOVER_OF_OPEN)
    expect(ended(no)).toEqual({ state: 'over_limit', reason: 'part', answer: null })
    expect(await a.sent(no.question.id)).toEqual([])
  })
})

describe('whose rows they are', () => {
  let mia: Person
  const fields = (who: Person, region: string[]) => a.fields(who, { region })
  const sees = (name: string, sees: 'all' | 'own') => ({ schema: 'sales', name, sees, column: sees === 'own' ? 'region' : null, is: sees === 'own' ? 'field' as const : null, field: sees === 'own' ? 'region' : null })
  beforeAll(async () => {
    mia = await a.x.w.signIn('mia@acme.test')
    await addMember(a.x.w, a.x.A, mia, 'editor')
    await fields(mia, ['North'])
  })
  beforeEach(async () => { await a.set(a.crm, { rows: { by: 'column', tables: [sees('accounts', 'own'), sees('complaints', 'all')] } }) })

  test('each person gets theirs out of both sources, and the answer says that there can be others', async () => {
    const { question, answer } = await a.ask(BY_REGION, { who: mia })
    expect([question.message, answer?.rows]).toEqual([null, [both()[0]!]])
    expect(answer!.notes.join(' ')).toContain('CRM: Only the rows that you may see: accounts.')
    // whoever has no region sees none of them
    expect((await a.ask(BY_REGION)).answer?.rows ?? []).toEqual([])
    // somebody else who looks at the record gets no number of it
    const row = (await a.record(question.id))!
    const seen = (who: Person, manages = false, ...open: DataConnection[]) => { const view = looksAt(row, who, manages, ...open); return { view, rows: view.rows, crm: view.parts.find(({ id }) => id === part('CRM'))!, erp: view.parts.find(({ id }) => id === part('ERP'))! } }
    const part = (name: string) => row.parts.find((one) => one.name === name)!.id
    expect(seen(a.editor, false, a.crm, a.erp)).toMatchObject({ rows: null, crm: { rows: null, bytes: null, questions: 0 }, erp: { rows: expect.any(Number) } })
    expect(seen(mia, false, a.crm, a.erp)).toMatchObject({ rows: 1, crm: { rows: CUSTOMERS / 2 }, erp: { rows: expect.any(Number) } })
    expect(seen(a.admin, true)).toMatchObject({ rows: 1, crm: { rows: CUSTOMERS / 2 }, erp: { rows: expect.any(Number) } })
    // and nothing of a source that is not open for them
    const less = seen(mia, false, a.erp)
    expect(less.crm).toMatchObject({ connection: null, title: null, rows: null })
    expect(JSON.stringify(less.view)).not.toMatch(/CRM|Account|complaint/)
  })
  test('other rows than at the beginning, because a field of them was changed: no answer', async () => {
    const id = Bun.randomUUIDv7()
    const release = await a.hold(a.erpShop)
    const answer = a.ask(BY_REGION, { id, who: mia })
    await a.runsIn(id, 'ERP')
    await fields(mia, ["South's"])
    await release()
    expect(ended(await answer)).toEqual({ state: 'stopped', reason: 'map_changed', answer: null })
    expect((await a.ask(BY_REGION, { who: mia })).answer?.rows).toEqual([both()[1]!])
  }, 30_000)
  test('an answer that only this person reads does not look for others in our own database, and one in a workspace does', async () => {
    const seen: string[] = []
    const db = Object.create(a.x.env.db, { withOrg: { value: (orgId: string, work: never, options: { name: string }) => { seen.push(options.name); return a.x.env.db.withOrg(orgId, work, options) } } }) as typeof a.x.env.db
    const looks = async (more: Parameters<typeof a.ask>[1]) => { seen.length = 0; const { answer } = await a.ask(BY_REGION, { who: mia, env: { db }, ...more }); return [answer?.rows, ['data.estimate_readers', 'data.readers'].map((name) => seen.includes(name))] }
    expect(await looks({})).toEqual([[both()[1]!], [false, false]])
    expect(await looks({ workspaceId: await a.x.workspace(mia) })).toEqual([[both()[1]!], [true, true]])
  }, 30_000)
  test('an answer for a channel is not given out of a source in which everybody gets their own rows', async () => {
    const no = await a.ask(BY_REGION, { who: mia, isForOthers: true })
    expect(ended(no)).toMatchObject({ state: 'refused', reason: 'part', answer: null })
    expect((await a.sent(no.question.id)).filter(({ state }) => state === 'ok')).toEqual([])
    // of that source alone, which nobody looks at before it is asked
    const alone = 'select count(*) as n from account'
    expect((await a.ask(alone, { who: mia })).question.state).toBe('ok')
    expect(ended(await a.ask(alone, { who: mia, isForOthers: true }))).toMatchObject({ state: 'refused', reason: 'part', answer: null })
  })
})

describe('the record', () => {
  test('of a question whose program was stopped says so, with its parts, and one that somebody waits for is left alone', async () => {
    const { question: { id } } = await a.ask(TURNOVER_OF_OPEN)
    const other = await a.ask(ONE_SOURCE)
    const ago = (ms: number) => new Date(a.x.w.clock.now - ms)
    await a.sql`update data_questions_across set state = 'running', row_count = null, seen_at = ${ago(10 * 60_000)}, parts = replace(parts::text, '"state":"ok"', '"state":"running"')::json where id = ${id}`
    await a.sql`update data_questions set state = 'running', seen_at = ${ago(10 * 60_000)} where across_id = ${id} and part = 'p0'`
    await a.sql`update data_questions_across set state = 'running', seen_at = ${ago(1_000)} where id = ${other.question.id}`
    await a.x.due()
    const row = (await a.record(id))!
    expect(row).toMatchObject({ state: 'stopped', reason: 'lost', message: expect.stringContaining('Ask it once more') })
    expect(looksAt(row, a.editor, false, a.crm, a.erp).parts.map(({ state }) => state)).toEqual(['stopped', 'stopped', 'stopped', 'stopped'])
    expect((await a.sent(id)).map(({ state }) => state).sort()).toEqual(['ok', 'ok', 'ok', 'stopped'])
    expect((await a.record(other.question.id))!.state).toBe('running')
    expect((await a.sql`select outcome from audit_events where action = 'data.asked_across' and target_id = ${id} order by occurred_at, id`).map(({ outcome }: { outcome: string }) => outcome)).toEqual(['success', 'failure'])
    // whoever asks with its id once more hears that it was lost, and nothing is asked again
    expect(await a.ask(TURNOVER_OF_OPEN, { id })).toMatchObject({ answer: null, question: { state: 'stopped', reason: 'lost' } })
  })
  test('is kept for 180 days, and the questions of its parts go with it', async () => {
    const { question: { id } } = await a.ask(TURNOVER_OF_OPEN)
    const { question: { id: young } } = await a.ask(TURNOVER_OF_OPEN)
    await a.sql`update data_questions_across set asked_at = ${new Date(a.x.w.clock.now - 181 * DAY)} where id = ${id}`
    await a.x.due()
    expect([await a.record(id), (await a.sent(id)).length, (await a.record(young))?.state, (await a.sent(young)).length]).toEqual([null, 0, 'ok', 4])
  })
  test('of a person who is gone stays without them, and of a source that is gone without the source', async () => {
    const { question: { id } } = await a.ask(TURNOVER_OF_OPEN)
    await a.sql`update data_questions_across set user_id = null where id = ${id}`
    expect((await a.record(id))!.person).toEqual({ id: null, name: null })
    expect(looksAt((await a.record(id))!, a.editor, false, a.crm)).toMatchObject({ message: null, parts: [{ connection: { name: 'CRM' } }, { connection: { name: 'CRM' } }, { connection: null, title: null }, { connection: null, title: null }] })
  })
})

test('no question, no key and no value stands in a log line or in the audit log', async () => {
  const { logger: log, lines } = createCapturingLogger({ env: 'test', version: 'test' })
  await a.ask(TURNOVER_OF_OPEN, { env: { log } })
  await a.ask('select count(*) as n from invoice where amount = 4711.99', { env: { log } })
  await a.ask('select count(*) as n from invoice where colour = 4711.99', { env: { log } })
  const logs = JSON.stringify([...lines, ...a.x.api.logs()])
  expect(logs).toContain('data.asked_across')
  const audits = JSON.stringify(await a.sql`select * from audit_events where action like 'data.%'`)
  for (const text of [logs, audits]) {
    expect(text).not.toMatch(A_KEY)
    for (const word of ['account_no', 'sum(i.amount)', '4711.99', openTurnover(), debtorNo(13), accountNo(13)]) expect(text).not.toContain(word)
  }
})
