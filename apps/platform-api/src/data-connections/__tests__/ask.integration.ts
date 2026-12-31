/** WIS-4 (#2366): a question to a database: what it may touch, its limits, its record, and what happens when something breaks in the middle. Against a real PostgreSQL. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { DataConnection, DataHidden } from '@nexgile/platform-client'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { ask } from '../ask.ts'
import { MayWrite } from '../sessions.ts'
import { WAYS, WHOLE_ROWS } from '../statement/__tests__/ways.ts'
import { type DataWorld, dataWorld, openShop, PASSWORD } from './data-world.ts'

let x: DataWorld
let shop: Awaited<ReturnType<typeof openShop>>
let sales: DataConnection
const HIDDEN: DataHidden[] = [{ schema: null, table: null, column: 'email', shown: 'nothing' }, { schema: 'sales', table: 'customers', column: 'phone', shown: 'last_four' }]
beforeAll(async () => {
  [x, shop] = await Promise.all([dataWorld(), openShop()])
  sales = await x.connected(shop.body({ name: 'sales' }), { seen: { schemas: ['sales'], tables: [] }, hidden: HIDDEN })
}, 120_000)
afterAll(async () => {
  await x?.close()
  await shop?.close()
}, 60_000)

/** Statements that the server has in work now for the account of the connections. */
const running = async () => Number((await shop.admin.query(`select count(*) from pg_stat_activity where state = 'active' and usename = $1`, [shop.reader])).rows[0].count)
async function until(what: () => Promise<boolean> | boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await what())) {
    if (Date.now() > end) throw new Error('it did not happen in time')
    await Bun.sleep(25)
  }
}
const stateOf = async (id: string) => ((await x.w.t.admin`select state, reason, row_count as rows from data_questions where id = ${id}`) as Array<{ state: string; reason: string | null; rows: number | null }>).map((row) => ({ ...row }))[0]

describe('an answer', () => {
  test('has the rows as the database writes them, and stands in the record without them', async () => {
    const asked = await x.ask(sales.id, `select id, total, paid_at, "order", tags from orders where id in (1, 3) order by id`, x.P.editor, { title: 'Two orders' })
    expect(asked.answer).toEqual({ columns: [{ name: 'id', kind: 'integer' }, { name: 'total', kind: 'decimal' }, { name: 'paid_at', kind: 'moment' }, { name: 'order', kind: 'text' }, { name: 'tags', kind: 'list of text' }], rows: [['1', '1.50', expect.stringContaining('2026-12-01') as unknown as string, 'o1', '{a,b}'], ['3', '4.50', expect.stringContaining('2026-12-01') as unknown as string, null, '{a,b}']], isCut: false, notes: [] })
    const { question } = await x.call(x.P.editor, 'GET', `${x.at(sales.id)}/questions/${asked.id}`)
    expect(question).toMatchObject({ title: 'Two orders', state: 'ok', reason: null, rows: 2, tables: ['sales.orders'], person: { id: x.P.editor.userId }, workspace: null, sessionId: null, connection: { id: sales.id, name: 'sales' } })
    expect(question.statedBytes).toBeGreaterThan(0)
    const kept = await x.w.t.admin`select (select string_agg(q::text, ' ') from data_questions q where id = ${asked.id}) as row, (select string_agg(details::text, ' ') from audit_events where details->>'question' = ${asked.id}) as audit`
    expect(JSON.stringify(kept)).not.toContain('4.50')
    expect((await x.audits(sales.id)).at(-1)!.details).toEqual({ connection: 'sales', question: asked.id, state: 'ok', reason: null, workspace: null, rows: 2, bytes: question.statedBytes })
  })

  test('ends at the limit of rows, and says that there are more', async () => {
    await x.change(sales.id, { limits: { ...sales.limits, rows: 7 } })
    expect((await x.ask(sales.id, 'select id from orders order by id')).answer).toMatchObject({ isCut: true, rows: { length: 7 } })
    expect((await x.ask(sales.id, 'select id from orders where id <= 7')).answer).toMatchObject({ isCut: false, rows: { length: 7 } })
    expect((await x.ask(sales.id, 'select id from orders where id < 0')).answer).toMatchObject({ isCut: false, rows: [], columns: [{ name: 'id' }] })
    await x.change(sales.id, { limits: sales.limits })
  })

  test('has 900 columns, long text and signs of every kind as they are', async () => {
    const wide = `select ${Array.from({ length: 900 }, (_, n) => `${n} as c${n}`).join(', ')}`
    expect((await x.ask(sales.id, wide)).answer?.columns).toHaveLength(900)
    const text = `🦊 "quoted" 'single' \\ back <b>`
    expect((await x.ask(sales.id, `select '${text.replaceAll("'", "''")}' as said, null as nothing, repeat('ä', 100000) as long, concat('a', chr(8232), chr(7), 'b') as unseen`)).answer?.rows).toEqual([[text, null, 'ä'.repeat(100_000), 'a\u2028\u0007b']])
  }, 30_000)
})

describe('hidden columns', () => {
  test('come out in no way', async () => {
    const seen: string[] = []
    for (const [name, statement] of Object.entries({ ...WAYS, ...WHOLE_ROWS })) {
      const { state, answer, message } = await x.ask(sales.id, statement, x.P.owner)
      const text = JSON.stringify([answer, message])
      if (/hidden-\d|acme\.test|\+49 30/.test(text)) seen.push(`${name}: ${text.slice(0, 200)}`)
      // refused, or answered without it. One gives five names to the four columns that are left, which the database says
      expect([name, ['ok', 'refused'].includes(state) || name.endsWith('get other names by their place') || name.endsWith('gets other names by their place')], message ?? '').toEqual([name, true])
    }
    expect(seen).toEqual([])
  }, 60_000)

  test('are named in the answer, and one that is shown in part gives only that part, also to a guess', async () => {
    const { answer } = await x.ask(sales.id, 'select * from customers order by id limit 1')
    expect(answer!.columns.map(({ name }) => name)).toEqual(['id', 'name', 'phone', 'city'])
    expect(answer!.rows).toEqual([['1', 'Customer 1', expect.stringMatching(/0001$/) as unknown as string, 'Köln']])
    expect(answer!.notes.join(' ')).toContain('email')
    expect((await x.ask(sales.id, `select count(*) as n from customers where phone like '+49%'`)).answer?.rows).toEqual([['0']])
    expect((await x.ask(sales.id, `select count(*) as n from customers where phone like '%0001'`)).answer?.rows).toEqual([['1']])
    expect(await x.ask(sales.id, 'select email from customers')).toMatchObject({ state: 'refused', reason: 'hidden_column', tables: [] })
  })

  test('hide a view made of them until somebody has looked at it, and again when it is made anew', async () => {
    const ask = () => x.ask(sales.id, 'select contact from contact_list order by id limit 1')
    expect(await ask()).toMatchObject({ state: 'refused', reason: 'look_at_view', message: expect.stringContaining('contact_list') as unknown as string })
    const { table } = await x.call(x.P.admin, 'GET', `${x.at(sales.id)}/table?schema=sales&name=contact_list`)
    await x.change(sales.id, { trustedViews: [{ schema: 'sales', name: 'contact_list', mark: table.view.mark }] })
    expect((await ask()).answer?.rows).toEqual([['hidden-1@acme.test']])
    await shop.admin.query(`create or replace view sales.contact_list as select id, lower(email) as contact, city from sales.customers`)
    await x.call(x.P.admin, 'POST', `${x.at(sales.id)}/check`, undefined, 202)
    await x.work()
    expect((await x.get(sales.id)).trustedViews).toEqual([])
    expect(await ask()).toMatchObject({ state: 'refused', reason: 'look_at_view' })
    // a mark that somebody makes up is no look at it
    await x.change(sales.id, { trustedViews: [{ schema: 'sales', name: 'contact_list', mark: 'x'.repeat(43) }] })
    expect(await ask()).toMatchObject({ state: 'refused', reason: 'look_at_view' })
  }, 30_000)

  test('stay hidden when a column gets another name: the table is closed until somebody says which it is', async () => {
    await shop.admin.query('create table sales.staff (id int, email text, room text); insert into sales.staff values (1, \'hidden-9@acme.test\', \'7\'); grant select on sales.staff to public')
    const made = await x.connected(shop.body(), { seen: { schemas: [], tables: [{ schema: 'sales', name: 'staff' }] }, hidden: [{ schema: 'sales', table: 'staff', column: 'email', shown: 'nothing' }] })
    expect((await x.ask(made.id, 'select * from staff')).answer?.rows).toEqual([['1', '7']])
    await shop.admin.query('alter table sales.staff rename column email to contact')
    // before the next check: the question names each column, so the new one does not come along
    const before = await x.ask(made.id, 'select * from staff')
    expect(JSON.stringify(before)).not.toContain('hidden-9')
    expect(await x.ask(made.id, 'select contact from staff')).toMatchObject({ reason: 'no_column', answer: null })
    await x.call(x.P.admin, 'POST', `${x.at(made.id)}/check`, undefined, 202)
    await x.work()
    expect(await x.ask(made.id, 'select room from staff')).toMatchObject({ state: 'refused', reason: 'lost_rule', message: expect.stringContaining('sales.staff') as unknown as string })
    expect((await x.get(made.id)).catalogue).toMatchObject({ toLookAt: 1 })
    await x.change(made.id, { hidden: [{ schema: 'sales', table: 'staff', column: 'contact', shown: 'nothing' }] })
    expect((await x.ask(made.id, 'select * from staff')).answer?.rows).toEqual([['1', '7']])
  }, 30_000)
})

describe('a statement', () => {
  test('that writes, that does two things, or that touches what is not chosen is refused and stands in the record', async () => {
    for (const [statement, reason] of [
      ['delete from orders', 'writes'], ['select 1 as a; drop table orders', 'several'], ['with x as (delete from orders returning id) select * from x', 'writes'], ['select * from hr.people', 'no_table'], ['select salary from people', 'no_table'],
      ['select rolpassword from pg_authid', 'no_table'], [`select pg_read_file('/etc/passwd')`, 'function'], ['select nothing_there from orders', 'no_column'], ['not SQL at all', 'not_read'], ['copy orders to stdout', 'writes'],
    ] as const) {
      const asked = await x.ask(sales.id, statement)
      expect([statement, asked.state, asked.answer], asked.message ?? '').toEqual([statement, reason === 'no_column' ? 'failed' : 'refused', null])
      expect([statement, asked.reason === reason || asked.reason === 'not_read']).toEqual([statement, true])
      expect(asked.message!.length).toBeGreaterThan(10)
      expect(await stateOf(asked.id)).toMatchObject({ state: asked.state, reason: asked.reason })
    }
    expect((await shop.admin.query('select count(*)::int as n from sales.orders')).rows[0].n).toBe(5000)
  }, 30_000)

  test('that the database cannot do says why, without a value of a hidden column', async () => {
    const divided = await x.ask(sales.id, 'select id / 0 as x from orders')
    expect(divided).toMatchObject({ state: 'failed', reason: 'database', answer: null })
    expect(divided.message!.length).toBeGreaterThan(5)
    const cast = await x.ask(sales.id, 'select cast(phone as integer) as x from customers')
    expect(cast.state).toBe('failed')
    expect(cast.message).not.toMatch(/\+49|5550/)
  })
})

describe('the limits', () => {
  test('of a question: one that would read more is not asked, and the estimate says it before', async () => {
    const made = await x.connected(shop.body(), { seen: { schemas: ['sales'], tables: [] }, limits: { ...sales.limits, bytes: 1_000_000 }, price: { perTerabyte: 5, perHour: 2 } })
    const estimate = async (statement: string) => (await x.call(x.P.editor, 'POST', `${x.at(made.id)}/estimates`, { statement }, 200)).estimate
    const big = await estimate('select * from big')
    expect(big).toMatchObject({ reason: 'bytes', tables: ['sales.big'], message: expect.stringContaining('1 MB') })
    expect(big.statedBytes).toBeGreaterThan(10_000_000)
    expect(big.usd).toBeCloseTo((big.statedBytes / 1e12) * 5, 5)
    expect(await estimate('select id from orders')).toMatchObject({ reason: null, message: null, tables: ['sales.orders'] })
    expect(await estimate('drop table orders')).toMatchObject({ reason: 'writes', statedBytes: null })
    const { items } = await x.call(x.P.editor, 'GET', `${x.at(made.id)}/questions`)
    expect(items).toEqual([])
    const asked = await x.ask(made.id, 'select * from big')
    expect(asked).toMatchObject({ state: 'over_limit', reason: 'bytes', answer: null, statedBytes: big.statedBytes, readBytes: null, ms: null })
    expect(asked.message).toMatch(/would read 1\d(\.\d)? MB, and the limit .* is 1 MB\. It was not asked/)
    const ok = await x.ask(made.id, 'select id from orders')
    expect(ok.usd).toBeGreaterThan(0)
  }, 30_000)

  test('of a day: what a person has read counts, also when ten ask at once, and the next day begins anew', async () => {
    const made = await x.connected(shop.body(), { seen: { schemas: ['sales'], tables: [] } })
    const one = (await x.call(x.P.editor, 'POST', `${x.at(made.id)}/estimates`, { statement: 'select n from big' }, 200)).estimate.statedBytes as number
    await x.change(made.id, { limits: { ...sales.limits, personDayBytes: Math.floor(one * 2.5) } })
    const asked = await Promise.all(Array.from({ length: 10 }, () => x.ask(made.id, 'select n from big')))
    const count = (reason: string | null) => asked.filter((question) => question.reason === reason).length
    expect(count(null)).toBeLessThanOrEqual(2)
    expect(count(null)).toBeGreaterThan(0)
    expect(count(null) + count('day') + count('too_many_at_once')).toBe(10)
    while ((await x.ask(made.id, 'select n from big')).state === 'ok');
    const over = await x.ask(made.id, 'select n from big')
    expect(over).toMatchObject({ state: 'over_limit', reason: 'day', message: expect.stringContaining('midnight UTC') as unknown as string })
    expect((await x.get(made.id, x.P.editor)).myDayBytes).toBe(one * 2)
    expect((await x.call(x.P.editor, 'POST', `${x.at(made.id)}/estimates`, { statement: 'select n from big' }, 200)).estimate.reason).toBe('day')
    // another person has a day of their own
    expect((await x.ask(made.id, 'select n from big', x.P.owner)).state).toBe('ok')
    x.w.clock.now += 86_400_000
    try {
      expect((await x.get(made.id, x.P.editor)).myDayBytes).toBe(0)
      expect((await x.ask(made.id, 'select n from big')).state).toBe('ok')
    } finally {
      x.w.clock.now -= 86_400_000
    }
  }, 60_000)

  test('of time: the database stops the statement', async () => {
    const made = await x.connected(shop.body(), { seen: { schemas: ['sales'], tables: [] }, limits: { ...sales.limits, seconds: 5, bytes: 1e14, personDayBytes: 1e14 } })
    const from = Date.now()
    const asked = await x.ask(made.id, 'select count(*) as n from orders a cross join orders b cross join orders c')
    expect(asked).toMatchObject({ state: 'failed', reason: 'time', answer: null })
    expect(Date.now() - from).toBeLessThan(15_000)
    await until(async () => (await running()) === 0)
  }, 30_000)

  test('of three at once for one person', async () => {
    const made = await x.connected(shop.body(), { seen: { schemas: ['sales'], tables: [] }, limits: { ...sales.limits, seconds: 5, bytes: 1e14, personDayBytes: 1e14 } })
    const slow = 'select count(*) as n from orders a cross join orders b cross join orders c'
    const three = [1, 2, 3].map(() => x.ask(made.id, slow))
    // in the record: at the database an estimate counts too, before its question is taken in
    await until(async () => Number((await x.w.t.admin`select count(*) as n from data_questions where connection_id = ${made.id} and state = 'running'`)[0].n) === 3)
    expect(await x.ask(made.id, 'select 1 as one')).toMatchObject({ state: 'refused', reason: 'too_many_at_once' })
    expect((await x.ask(made.id, 'select 1 as one', x.P.owner)).state).toBe('ok')
    expect((await Promise.all(three)).map(({ reason }) => reason)).toEqual(['time', 'time', 'time'])
    expect((await x.ask(made.id, 'select 1 as one')).state).toBe('ok')
  }, 30_000)
})

describe('in the middle of a question', () => {
  /** Some seconds of work. */
  const SLOW = 'select count(*) as n from orders a cross join orders b cross join (select id from orders limit 8) c'
  let made: DataConnection
  beforeAll(async () => {
    made = await x.connected(shop.body({ name: 'middle' }), { seen: { schemas: ['sales'], tables: [] }, limits: { ...sales.limits, bytes: 1e14, personDayBytes: 1e14 } })
  }, 30_000)
  const asking = (questionId: string, signal = new AbortController().signal, statement = SLOW) =>
    ask(x.env, { orgId: x.A, connectionId: made.id, questionId, userId: x.P.editor.userId, manages: false, workspaceId: null, sessionId: null, title: 'Slow', statement }, signal)

  test('whoever asks can go away: the database stops, and the record says it', async () => {
    const [id, away] = [Bun.randomUUIDv7(), new AbortController()]
    const answer = asking(id, away.signal, SLOW)
    await until(async () => (await stateOf(id))?.state === 'running' && (await running()) === 1)
    expect(await stateOf(id)).toMatchObject({ state: 'running' })
    away.abort()
    expect(await answer).toMatchObject({ answer: null, question: { state: 'stopped', reason: 'stopped' } })
    await until(async () => (await running()) === 0)
    // the place in the line is free, and the connection works
    expect((await x.ask(made.id, 'select 1 as one')).state).toBe('ok')
  }, 30_000)

  test('the same question sent twice is asked once, and one of somebody else has no id twice', async () => {
    const id = Bun.randomUUIDv7()
    const both = await Promise.all([asking(id, undefined, 'select count(*) as n from orders'), asking(id, undefined, 'select count(*) as n from orders')])
    expect(both.filter(({ answer }) => answer !== null)).toHaveLength(1)
    expect((await asking(id)).question).toMatchObject({ state: 'ok', statement: 'select count(*) as n from orders' })
    expect(((await x.w.t.admin`select count(*)::int as n from audit_events where details->>'question' = ${id}`) as Array<{ n: number }>)[0]!.n).toBe(1)
    const res = await x.api.call(x.P.owner, 'POST', `${x.at(made.id)}/questions`, { id, title: 'x', statement: 'select 1 as one' })
    expect(res.status).toBe(409)
  }, 30_000)

  test('a right that is taken, a column that is hidden, and a connection that is paused or deleted: no rows', async () => {
    const changes: Array<[string, () => Promise<unknown>, () => Promise<unknown>]> = [
      ['hidden', () => x.change(made.id, { hidden: [{ schema: null, table: 'orders', column: 'total', shown: 'nothing' }] }), () => x.change(made.id, { hidden: [] })],
      ['people', () => x.change(made.id, { audience: { of: 'people', people: [x.P.owner.userId] } }), () => x.change(made.id, { audience: { of: 'everyone', people: [] } })],
      ['paused', () => x.change(made.id, { isPaused: true }), async () => (await x.change(made.id, { isPaused: false }), await x.work())],
      ['role', () => x.w.t.admin`update memberships set role = 'viewer' where org_id = ${x.A} and user_id = ${x.P.editor.userId}`, () => x.w.t.admin`update memberships set role = 'editor' where org_id = ${x.A} and user_id = ${x.P.editor.userId}`],
    ]
    for (const [name, change, back] of changes) {
      const id = Bun.randomUUIDv7()
      const answer = asking(id, undefined, SLOW)
      await until(async () => (await stateOf(id))?.state === 'running' && (await running()) === 1)
      await change()
      const { question, answer: rows } = await answer
      await back()
      expect([name, rows, question.state === 'stopped'], question.message ?? '').toEqual([name, null, true])
      expect([name, question.message]).toEqual([name, 'The connection or your right to ask it was changed while the question ran, so its rows are not given.'])
      await until(async () => (await running()) === 0, 3_000)
    }
    // a new description is no reason to lose an answer
    const id = Bun.randomUUIDv7()
    const answer = asking(id)
    await until(async () => (await stateOf(id))?.state === 'running')
    await x.change(made.id, { about: 'Another word' })
    expect((await answer).question.state).toBe('ok')
    expect((await x.ask(made.id, 'select 1 as one')).state).toBe('ok')
  }, 120_000)

  test('a connection that is deleted: the rows are not given, and the record keeps the question', async () => {
    const other = await x.connected(shop.body())
    const id = Bun.randomUUIDv7()
    const answer = ask(x.env, { orgId: x.A, connectionId: other.id, questionId: id, userId: x.P.editor.userId, manages: false, workspaceId: null, sessionId: null, title: 'Slow', statement: SLOW }, new AbortController().signal)
    await until(async () => (await stateOf(id))?.state === 'running' && (await running()) === 1)
    await x.call(x.P.admin, 'DELETE', x.at(other.id), undefined, 200)
    expect((await answer).answer).toBeNull()
    expect((await stateOf(id))!.state).not.toBe('running')
  }, 30_000)

  test('a platform that is stopped: the question counts, and is over when nobody looks after it any more', async () => {
    const id = Bun.randomUUIDv7()
    await x.w.t.admin`
      insert into data_questions (org_id, id, connection_id, connection_name, user_id, title, statement, state, stated_bytes, asked_at, seen_at)
      values (${x.A}, ${id}, ${made.id}, 'middle', ${x.P.editor.userId}, 'Lost', 'select 1', 'running', 5000, ${new Date(x.w.clock.now)}, ${new Date(x.w.clock.now)})`
    await x.due()
    expect(await stateOf(id)).toMatchObject({ state: 'running' })
    const told = async () => (await x.audits(made.id)).filter(({ details }: { details: { question?: string } }) => details.question === id)
    expect(await told()).toEqual([])
    const before = (await x.get(made.id, x.P.editor)).myDayBytes
    x.w.clock.now += 91_000
    await x.due()
    expect(await stateOf(id)).toMatchObject({ state: 'stopped', reason: 'connection_lost' })
    expect((await x.get(made.id, x.P.editor)).myDayBytes).toBe(before)
    // it was asked, so it stands in the audit log as every other one, and once
    await x.due()
    expect(await told()).toMatchObject([{ action: 'data.asked', actor: 'user', outcome: 'failure', details: { state: 'stopped', reason: 'connection_lost', bytes: 5000 } }])
  })

  test('questions that were lost with a platform are no reason to refuse the next one', async () => {
    const lost = [1, 2, 3].map(() => Bun.randomUUIDv7())
    const seen = async (ms: number) => { for (const id of lost) await x.w.t.admin`
      insert into data_questions (org_id, id, connection_id, connection_name, user_id, title, statement, state, stated_bytes, asked_at, seen_at)
      values (${x.A}, ${id}, ${made.id}, 'middle', ${x.P.editor.userId}, 'Lost', 'select 1', 'running', 5000, ${new Date(x.w.clock.now)}, ${new Date(x.w.clock.now - ms)})
      on conflict (org_id, id) do update set seen_at = excluded.seen_at` }
    await seen(20_000)
    expect(await x.ask(made.id, 'select 1 as one')).toMatchObject({ state: 'refused', reason: 'too_many_at_once' })
    await seen(31_000)
    expect((await x.ask(made.id, 'select 1 as one')).state).toBe('ok')
    await x.w.t.admin`delete from data_questions where id = any(${`{${lost.join(',')}}`}::uuid[])`
  })

  test('a line to the database that breaks says so, and the next question goes over a new one', async () => {
    const { port } = shop.settings()
    const proxy = startTcpProxy({ host: '127.0.0.1', port })
    const over = await x.connected(shop.body({ settings: { ...shop.settings(), port: proxy.port } }), { seen: { schemas: ['sales'], tables: [] }, limits: { ...sales.limits, bytes: 1e14, personDayBytes: 1e14 } })
    const id = Bun.randomUUIDv7()
    const answer = x.ask(over.id, SLOW, x.P.editor, { id })
    await until(async () => (await stateOf(id))?.state === 'running' && (await running()) === 1)
    proxy.down()
    expect(await answer).toMatchObject({ state: 'failed', reason: 'connection_lost', answer: null })
    proxy.up()
    // the open ones of before are dead: a question that is new does not end with them
    expect((await x.ask(over.id, 'select 1 as one')).state).toBe('ok')
    proxy.stop()
    expect(await x.ask(over.id, 'select 1 as one')).toMatchObject({ state: 'failed', reason: 'not_reachable' })
    // it is away for a moment, which says nothing about the account
    await x.call(x.P.admin, 'POST', `${x.at(over.id)}/check`, undefined, 202)
    await x.work()
    expect((await x.get(over.id)).state).toBe('failing')
  }, 60_000)

  test('an account that can change something since a minute: nobody asks with it any more', async () => {
    const role = shop.reader
    x.env.sessions.forget(x.A, made.id)
    await shop.admin.query(`grant insert on sales.big to ${role}`)
    try {
      const asked = await x.ask(made.id, 'select 1 as one')
      expect(asked).toMatchObject({ state: 'failed', reason: 'not_ready', message: expect.stringContaining('can change something') as unknown as string })
      expect((await x.ask(made.id, 'select 1 as one')).reason).toBe('not_ready')
      await x.work()
      expect(await x.get(made.id)).toMatchObject({ state: 'failing', proof: { onlyReads: false } })
      expect((await x.audits(made.id)).at(-1)).toMatchObject({ action: 'data.connection_checked', outcome: 'failure', details: { only_reads: false } })
    } finally {
      await shop.admin.query(`revoke insert on sales.big from ${role}`)
    }
    await x.call(x.P.admin, 'POST', `${x.at(made.id)}/check`, undefined, 202)
    await x.work()
    expect((await x.ask(made.id, 'select 1 as one')).state).toBe('ok')
    expect(new MayWrite('x').message).toBe('x')
  }, 30_000)
})

test('no password and no statement stands in a log line', () => {
  const logs = JSON.stringify(x.api.logs())
  expect(logs).not.toContain(PASSWORD)
  expect(logs).not.toContain('cross join')
})
