/** WIS-4 (#2366): a question to a database: what it may touch, its limits, its record, and what happens when something breaks in the middle. Against a real PostgreSQL. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { DATA_LIMITS, type DataConnection, type DataHidden } from '@nexgile/platform-client'
import { createDb } from '@nexgile/db'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { ask } from '../ask.ts'
import { CHECK_JOB } from '../check.ts'
import { MAP_FLAG } from '../env.ts'
import { MayWrite } from '../sessions.ts'
import { connectionById, endForgotten, secretOfConnection } from '../store.ts'
import { WAYS, WHOLE_ROWS } from '../statement/__tests__/ways.ts'
import { type DataWorld, dataWorld, openShop, PASSWORD } from './data-world.ts'

/** `AWAY_SECONDS=30` for the long run. */
const AWAY_SECONDS = Number(process.env.AWAY_SECONDS ?? 4)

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

/** Statements that the server has in work now for the account of the connections, without what its catalogue is asked before a question. */
const running = async () => Number((await shop.admin.query(`select count(*) from pg_stat_activity where state = 'active' and query !~ 'pg_(class|namespace|attribute|constraint|policy)' and usename = $1`, [shop.reader])).rows[0].count)
async function until(what: () => Promise<boolean> | boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await what())) {
    if (Date.now() > end) throw new Error('it did not happen in time')
    await Bun.sleep(25)
  }
}
/** The company map, with which a source has a budget of everybody together (turns.integration.ts). */
const map = async (isOn: boolean) => {
  await x.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${MAP_FLAG}, ${{ enabled: isOn, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  await x.w.deps.flags.refresh()
}
/** Since a source that is away was tried. */
const stateOf = async (id: string) => ((await x.w.t.admin`select state, reason, row_count as rows from data_questions where id = ${id}`) as Array<{ state: string; reason: string | null; rows: number | null }>).map((row) => ({ ...row }))[0]

/** A question of the editor, with a part of the world as a test wants it. */
const askWith = (env: Partial<typeof x.env>, connectionId: string, statement: string, more: { waitsForPlaceMs?: number } = {}) => ask({ ...x.env, ...env }, {
  orgId: x.A, connectionId, questionId: Bun.randomUUIDv7(), userId: x.P.editor.userId, manages: false, workspaceId: null, sessionId: null, title: 'With', statement, ...more,
}, new AbortController().signal)

describe('an answer', () => {
  test('has the rows as the database writes them, and stands in the record without them', async () => {
    const asked = await x.ask(sales.id, `select id, total, paid_at, "order", tags from orders where id in (1, 3) order by id`, x.P.editor, { title: 'Two orders' })
    expect(asked.answer).toEqual({ columns: [{ name: 'id', kind: 'integer' }, { name: 'total', kind: 'decimal' }, { name: 'paid_at', kind: 'moment' }, { name: 'order', kind: 'text' }, { name: 'tags', kind: 'list of text' }], rows: [['1', '1.50', expect.stringContaining('2026-12-01') as unknown as string, 'o1', '{a,b}'], ['3', '4.50', expect.stringContaining('2026-12-01') as unknown as string, null, '{a,b}']], isCut: false, notes: [] })
    const { question } = await x.call(x.P.editor, 'GET', `${x.at(sales.id)}/questions/${asked.id}`)
    expect(question).toMatchObject({ title: 'Two orders', state: 'ok', reason: null, rows: 2, tables: ['sales.orders'], person: { id: x.P.editor.userId }, workspace: null, sessionId: null, connection: { id: sales.id, name: 'sales' } })
    expect(question.statedBytes).toBeGreaterThan(0)
    const kept = await x.w.t.admin`select (select string_agg((to_jsonb(q) - 'asked_at' - 'seen_at')::text, ' ') from data_questions q where id = ${asked.id}) as row, (select string_agg(details::text, ' ') from audit_events where details->>'question' = ${asked.id}) as audit`
    expect(JSON.stringify(kept)).not.toContain('4.50')
    expect((await x.audits(sales.id)).at(-1)!.details).toEqual({ connection: 'sales', question: asked.id, state: 'ok', reason: null, workspace: null, rows: 2, bytes: question.statedBytes })
  })

  test('leaves a session open for the next one, which ends with a pause, another check and a deletion', async () => {
    const open = async () => Number((await shop.admin.query(`select count(*) from pg_stat_activity where usename = $1 and pid <> pg_backend_pid()`, [shop.reader])).rows[0].count)
    const made = await x.connected(shop.body({ name: 'open' }), { seen: { schemas: ['sales'], tables: [] } })
    const isOpenAfterAQuestion = async () => {
      expect((await x.ask(made.id, 'select 1 as one')).state).toBe('ok')
      expect(await open()).toBe(1)
    }
    x.env.sessions.close()
    await until(async () => (await open()) === 0)
    await isOpenAfterAQuestion()
    await x.change(made.id, { isPaused: true })
    await until(async () => (await open()) === 0)
    await x.change(made.id, { isPaused: false })
    await x.work()
    await isOpenAfterAQuestion()
    const [{ pid }] = (await shop.admin.query('select pid from pg_stat_activity where usename = $1', [shop.reader])).rows
    await x.call(x.P.admin, 'POST', `${x.at(made.id)}/check`, undefined, 202)
    await x.work()
    await until(async () => (await shop.admin.query('select 1 from pg_stat_activity where pid = $1', [pid])).rows.length === 0)
    x.env.sessions.close()
    await until(async () => (await open()) === 0)
    await isOpenAfterAQuestion()
    await x.call(x.P.owner, 'DELETE', x.at(made.id), undefined, 200)
    await until(async () => (await open()) === 0)
  }, 60_000)

  test('of a copy says how far it is behind', async () => {
    const said = async (behindSeconds: number | 'unknown' | null) => {
      const read: typeof x.env.sessions.read = async (...asked) => ({ ...(await x.env.sessions.read(...asked)), behindSeconds })
      return (await askWith({ sessions: Object.create(x.env.sessions, { read: { value: read } }) as typeof x.env.sessions }, sales.id, 'select 1 as one')).answer!.notes
    }
    expect(await Promise.all([said(null), said(0)])).toEqual([[], []])
    expect(await said(12)).toEqual(['This database is a copy, which is up to 12 seconds behind.'])
    // whole days, and never said to be newer than it is
    expect(await said(200_000)).toEqual(['This database is a copy, which is up to 3 days behind.'])
    expect(await said('unknown')).toEqual(['This database is a copy, which can be a little behind.'])
  })

  test('comes after all when something else needed the table for a moment, as in a copy that has to write a change', async () => {
    // what the server says then, for a made-up reason: a real copy ends with it each question that is in the way
    await shop.admin.query(`
      create schema busy; create table busy.until (at timestamptz, works_for float); insert into busy.until values (now(), 0);
      create function busy.is_free() returns boolean language plpgsql volatile security definer as $$ declare one busy.until; begin select * into one from busy.until;
        if clock_timestamp() >= one.at then return true; end if; perform pg_sleep(one.works_for); raise exception 'canceling statement due to conflict with recovery' using errcode = '40001'; end $$;
      create table busy.orders as select n as id from generate_series(1, 3) n; alter table busy.orders enable row level security; create policy free on busy.orders using (busy.is_free());
      grant usage on schema busy to ${shop.reader}; grant select on busy.orders to ${shop.reader}; analyze busy.orders`)
    const busy = await x.connected(shop.body({ name: 'busy' }), { seen: { schemas: ['busy'], tables: [] } })
    const asked = async (seconds: number, worksFor = 0) => {
      await shop.admin.query(`update busy.until set at = now() + $1 * interval '1 second', works_for = $2`, [seconds, worksFor])
      const begun = performance.now()
      const { state, reason, message, answer, id } = await x.ask(busy.id, 'select count(*) from orders')
      return { state, reason, message, rows: answer?.rows, ms: performance.now() - begun, id }
    }
    const once = await asked(0.3)
    expect(once).toMatchObject({ state: 'ok', reason: null, rows: [['3']] })
    expect(await stateOf(once.id)).toEqual({ state: 'ok', reason: null, rows: 1 })
    // three times, and then it says what helps
    const never = await asked(600)
    expect(never).toMatchObject({ state: 'failed', reason: 'database', message: expect.stringMatching(/^Something else needed the same table, .* Ask it again in a moment\..*"max_standby_streaming_delay"\.$/) })
    expect(never.ms).toBeGreaterThan(2_500)
    // all tries together have the time that the connection gives to one question
    await x.change(busy.id, { limits: { ...busy.limits, seconds: DATA_LIMITS.secondsMin } })
    const long = await asked(600, 2.6)
    expect(long).toMatchObject({ state: 'failed' })
    expect(long.ms).toBeLessThan(9_000)
    // the source is there, so nobody is told that it is away
    expect((await x.call(x.P.admin, 'GET', x.at(busy.id))).connection.state).toBe('ready')
  }, 60_000)

  test('ends at the limit of rows, and says that there are more', async () => {
    await x.change(sales.id, { limits: { ...sales.limits, rows: 7 } })
    expect((await x.ask(sales.id, 'select id from orders order by id')).answer).toMatchObject({ isCut: true, rows: { length: 7 } })
    expect((await x.ask(sales.id, 'select id from orders where id <= 7')).answer).toMatchObject({ isCut: false, rows: { length: 7 } })
    expect((await x.ask(sales.id, 'select id from orders where id < 0')).answer).toMatchObject({ isCut: false, rows: [], columns: [{ name: 'id' }] })
    // 200,000 rows, with the most that an administrator can allow
    await x.change(sales.id, { limits: { ...sales.limits, rows: DATA_LIMITS.rowsMax } })
    const many = await x.ask(sales.id, 'select a.id, b.id as other from orders a cross join (select id from orders where id <= 40) b')
    expect([many.answer!.isCut, many.answer!.rows.length <= DATA_LIMITS.rowsMax, many.answer!.rows.length > 1_000]).toEqual([true, true, true])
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
    expect([(await x.get(sales.id)).trustedViews.length, (await x.get(sales.id, x.P.editor)).trustedViews.length]).toEqual([1, 0])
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

  test('stay hidden in a table that got one since the last look into the database', async () => {
    await shop.admin.query('alter table sales.big add column email text default $$new@acme.test$$')
    try {
      const all = await x.ask(sales.id, 'select * from big limit 1')
      expect([all.state, JSON.stringify(all.answer), all.answer?.columns.map(({ name }) => name)]).toEqual(['ok', expect.not.stringContaining('new@') as unknown as string, ['n', 'filler']])
      expect((await x.ask(sales.id, 'select email from big limit 1')).state).not.toBe('ok')
      expect(JSON.stringify(await x.ask(sales.id, 'select b from big b limit 1'))).not.toContain('new@')
    } finally {
      await shop.admin.query('alter table sales.big drop column email')
    }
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
      expect((await x.audits(sales.id)).at(-1)).toMatchObject({ action: 'data.asked', outcome: reason === 'no_column' ? 'failure' : 'denied', details: { question: asked.id, reason: asked.reason } })
    }
    expect((await shop.admin.query('select count(*)::int as n from sales.orders')).rows[0].n).toBe(5000)
  }, 30_000)

  test('that the database cannot do says why, without the password when the database says it', async () => {
    const word = `word-${Bun.randomUUIDv7().slice(-12)}`
    await shop.withPassword(word, async () => {
      const made = await x.connected(shop.body({ name: 'says', secret: { password: word } }), { seen: { schemas: ['sales'], tables: [] } })
      const { state, message } = await x.ask(made.id, `select "${word}" from orders`)
      expect([state, message?.includes('column')], message ?? '').toEqual(['failed', true])
      expect(message).not.toContain(word)
      await x.call(x.P.owner, 'DELETE', x.at(made.id), undefined, 200)
    })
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

  test('of a day, when two are written down at the same moment: the second one waits for the first, and does not fit any more', async () => {
    const made = await x.connected(shop.body(), { seen: { schemas: ['sales'], tables: [] } })
    const one = (await x.call(x.P.editor, 'POST', `${x.at(made.id)}/estimates`, { statement: 'select n from big' }, 200)).estimate.statedBytes as number
    await x.change(made.id, { limits: { ...sales.limits, personDayBytes: Math.floor(one * 1.5) } })
    const slowly: typeof x.env.db = {
      ...x.env.db,
      withOrg: (orgId, run, options) => x.env.db.withOrg(orgId, async (tx) => {
        const found = await run(tx)
        if (options?.name === 'data.reserve') await Bun.sleep(400)
        return found
      }, options),
    }
    const both = await Promise.all([1, 2].map(() => askWith({ db: slowly }, made.id, 'select n from big')))
    expect(both.map(({ question }) => question.state).sort()).toEqual(['ok', 'over_limit'])
  }, 30_000)

  test('when the database does not say how much it would read: not asked, or only when somebody allowed it, and never on a day that is full', async () => {
    const silent = Object.create(x.env.sessions, { estimate: { value: async () => null } }) as typeof x.env.sessions
    const made = await x.connected(shop.body(), { seen: { schemas: ['sales'], tables: [] } })
    const state = async () => (({ state, reason }) => [state, reason])((await askWith({ sessions: silent }, made.id, 'select n from big')).question)
    expect(await state()).toEqual(['over_limit', 'no_estimate'])
    await x.change(made.id, { limits: { ...sales.limits, personDayBytes: 5_000_000, asksWithoutEstimate: true } })
    expect(await state()).toEqual(['ok', null])
    await x.w.t.admin`update data_questions set read_bytes = 5000000 where connection_id = ${made.id} and state = 'ok'`
    expect(await state()).toEqual(['over_limit', 'day'])
  }, 30_000)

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

  test('of three at once: many short ones of one person do not wait half a second for each other', async () => {
    const made = await x.connected(shop.body(), { seen: { schemas: ['sales'], tables: [] }, limits: sales.limits })
    await askWith({}, made.id, 'select 0 as n')
    const from = performance.now()
    const all = await Promise.all(Array.from({ length: 30 }, (_, n) => askWith({}, made.id, `select ${n} as n`, { waitsForPlaceMs: 30_000 })))
    expect(all.map(({ question, answer }) => [question.state, answer?.rows[0]?.[0]])).toEqual(all.map((_, n) => ['ok', String(n)]))
    // three at a time are ten rounds: with 400 ms between two of them it took 3.5 s, however short they are
    expect(performance.now() - from).toBeLessThan(2_500)
  }, 40_000)

  test('of three at once: whoever waits gets the place of one whose program was killed half a minute after it was last heard of', async () => {
    const made = await x.connected(shop.body(), { seen: { schemas: ['sales'], tables: [] }, limits: sales.limits })
    for (const one of [1, 2, 3]) await x.ask(made.id, `select ${one} as one`)
    const before = x.w.clock.now
    await x.w.t.admin`update data_questions set state = 'running', seen_at = ${new Date(before - 20_000)} where connection_id = ${made.id}`
    try {
      const waits = askWith({}, made.id, 'select 2 as two', { waitsForPlaceMs: 20_000 })
      expect(await Promise.race([waits, Bun.sleep(1_000)])).toBeUndefined()
      x.w.clock.now += 11_000
      const from = performance.now()
      expect((await waits).question).toMatchObject({ state: 'ok', reason: null })
      expect(performance.now() - from).toBeLessThan(10_000)
    } finally {
      x.w.clock.now = before
    }
  }, 30_000)
})

describe('in the middle of a question', () => {
  /** Some seconds of work. */
  const SLOW = 'select count(*) as n from orders a cross join orders b cross join (select id from orders limit 8) c'
  let made: DataConnection
  beforeAll(async () => {
    made = await x.connected(shop.body({ name: 'middle' }), { seen: { schemas: ['sales'], tables: [] }, limits: { ...sales.limits, bytes: 1e14, personDayBytes: 1e14 } })
  }, 30_000)
  const SECOND = SLOW.replace('limit 8', 'limit 2')
  const MINUTES = SLOW.replace('limit 8', 'limit 1000')
  const asking = (questionId: string, signal = new AbortController().signal, statement = SLOW, env: Partial<typeof x.env> = {}) =>
    ask({ ...x.env, ...env }, { orgId: x.A, connectionId: made.id, questionId, userId: x.P.editor.userId, manages: false, workspaceId: null, sessionId: null, title: 'Slow', statement }, signal)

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
    // nor one of the same person at another database
    expect((await x.api.call(x.P.editor, 'POST', `${x.at(sales.id)}/questions`, { id, title: 'x', statement: 'select 1 as one' })).status).toBe(409)
  }, 30_000)

  test('a right that is taken, another choice, another place, and a pause: no rows, also at a copy of the platform that nobody told', async () => {
    const { env: other } = x.makeApp()
    const again = async () => (await x.call(x.P.admin, 'POST', `${x.at(made.id)}/check`, undefined, 202), await x.work())
    const changes: Array<[string, () => Promise<unknown>, () => Promise<unknown>]> = [
      ['hidden', () => x.change(made.id, { hidden: [{ schema: null, table: 'orders', column: 'total', shown: 'nothing' }] }), () => x.change(made.id, { hidden: [] })],
      ['seen', () => x.change(made.id, { seen: { schemas: ['sales', 'hr'], tables: [] } }), () => x.change(made.id, { seen: { schemas: ['sales'], tables: [] } })],
      ['views', () => x.change(made.id, { trustedViews: [{ schema: 'sales', name: 'totals', mark: 'x'.repeat(43) }] }), () => x.change(made.id, { trustedViews: [] })],
      ['place', () => x.change(made.id, { place: { way: 'password', settings: shop.settings(), relaySystemId: null, secret: { password: PASSWORD } } }), () => x.work()],
      // … and checked again meanwhile
      ['checked place', async () => (await x.change(made.id, { place: { way: 'password', settings: shop.settings(), relaySystemId: null, secret: { password: PASSWORD } } }), await x.work()), async () => undefined],
      ['proof', () => x.w.t.admin`update data_connections set proven_at = null where id = ${made.id}`, again],
      ['people', () => x.change(made.id, { audience: { of: 'people', people: [x.P.owner.userId] } }), () => x.change(made.id, { audience: { of: 'everyone', people: [] } })],
      ['paused', () => x.change(made.id, { isPaused: true }), async () => (await x.change(made.id, { isPaused: false }), await x.work())],
      ['role', () => x.w.t.admin`update memberships set role = 'viewer' where org_id = ${x.A} and user_id = ${x.P.editor.userId}`, () => x.w.t.admin`update memberships set role = 'editor' where org_id = ${x.A} and user_id = ${x.P.editor.userId}`],
    ]
    for (const [name, change, back] of changes) {
      // one that would take minutes ends with the next look, and one that is over before a look comes gives nothing either
      for (const [statement, seenEveryMs] of [[MINUTES, 250], [SECOND, 60_000]] as const) {
        const id = Bun.randomUUIDv7()
        const answer = asking(id, undefined, statement, { ...other, seenEveryMs })
        await until(async () => (await stateOf(id))?.state === 'running' && (await running()) === 1)
        await change()
        await until(async () => (await running()) === 0, 5_000)
        const { question, answer: rows } = await answer
        await back()
        expect([name, rows, question.state === 'stopped'], question.message ?? '').toEqual([name, null, true])
        expect([name, question.message]).toEqual([name, 'The connection or your right to ask it was changed while the question ran, so its rows are not given.'])
      }
    }
    // a new description is no reason to lose an answer
    const id = Bun.randomUUIDv7()
    const answer = asking(id)
    await until(async () => (await stateOf(id))?.state === 'running')
    await x.change(made.id, { about: 'Another word' })
    expect((await answer).question.state).toBe('ok')
    expect((await x.ask(made.id, 'select 1 as one')).state).toBe('ok')
  }, 120_000)

  test('a new password is looked at before anybody asks with it, and only the last check that was ordered counts', async () => {
    const [{ checkId: before }] = (await (async () => {
      await x.call(x.P.admin, 'POST', `${x.at(made.id)}/check`, undefined, 202)
      return x.w.t.admin`select check_id as "checkId" from data_connections where id = ${made.id}`
    })()) as [{ checkId: string }]
    const { placeVersion } = (await x.w.t.db.withOrg(x.A, (tx) => connectionById(tx, made.id)))!
    await x.change(made.id, { place: { way: 'password', settings: shop.settings(), relaySystemId: null, secret: { password: PASSWORD } } })
    // a question that was on its way to the place of before does not take the new password there
    const secrets = await x.w.t.db.withOrg(x.A, async (tx) => [await secretOfConnection(tx, made.id, placeVersion), await secretOfConnection(tx, made.id, placeVersion + 1)])
    expect(secrets.map((secret) => secret !== null)).toEqual([false, true])
    const asked = () => x.ask(made.id, 'select 1 as one')
    expect(await asked()).toMatchObject({ state: 'refused', message: expect.stringContaining('is being checked') as unknown as string })
    await x.runJob(CHECK_JOB, x.A, { connectionId: made.id, checkId: before })
    expect([(await x.get(made.id)).isChecking, (await asked()).state]).toEqual([true, 'refused'])
    await x.work()
    expect([(await x.get(made.id)).isChecking, (await asked()).state]).toEqual([false, 'ok'])
  }, 120_000)

  test('a connection that is paused is not asked at all', async () => {
    await x.change(made.id, { isPaused: true })
    expect(await x.ask(made.id, 'select 1 as one')).toMatchObject({ state: 'refused', reason: 'not_ready', message: 'This connection is paused.' })
    await x.change(made.id, { isPaused: false })
    await x.work()
    expect((await x.ask(made.id, 'select 1 as one')).state).toBe('ok')
  }, 30_000)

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

  describe('the database of the platform', () => {
    let line: ReturnType<typeof startTcpProxy>
    let db: Awaited<ReturnType<typeof createDb>>
    beforeAll(async () => {
      const url = new URL(x.w.t.url)
      line = startTcpProxy({ host: url.hostname, port: Number(url.port) })
      url.port = String(line.port)
      db = await createDb({ url: url.toString(), env: 'test', poolMax: 4, acquireTimeoutMs: 1_000, statementTimeoutMs: 5_000 })
    }, 30_000)
    afterAll(async () => {
      await db?.close()
      line?.stop()
    })
    /** Over this line, with a second of work. */
    const over = (questionId: string) => asking(questionId, undefined, SECOND, { db, seenEveryMs: 60_000 })
    const told = async (id: string) => (await x.audits(made.id)).filter(({ details }: { details: { question?: string } }) => details.question === id).map(({ outcome }: { outcome: string }) => outcome)

    /** The source works on it: it stands in the record before that, while it waits for its turn and while the source says how much it would read. */
    const isAtWork = async (id: string) => (await x.w.t.admin`select 1 from data_questions where id = ${id} and state = 'running' and stated_bytes is not null`).length === 1 && (await running()) === 1

    test('is away while the source says how much a question would read: it is asked when it is back, once', async () => {
      const id = Bun.randomUUIDv7()
      const sessions = Object.create(x.env.sessions) as typeof x.env.sessions
      const tried = { estimates: 0, reads: 0 }
      sessions.estimate = async (...of: Parameters<typeof x.env.sessions.estimate>) => {
        tried.estimates++
        const bytes = await x.env.sessions.estimate(...of)
        line.down()
        setTimeout(() => line.up(), 1_500)
        return bytes
      }
      sessions.read = (...of: Parameters<typeof x.env.sessions.read>) => { tried.reads++; return x.env.sessions.read(...of) }
      const { question, answer: rows } = await asking(id, undefined, 'select 1 as one', { db, sessions, seenEveryMs: 60_000 })
      expect([question.state, rows?.rows.length, tried]).toEqual(['ok', 1, { estimates: 1, reads: 1 }])
      expect([await stateOf(id), await told(id)]).toMatchObject([{ state: 'ok' }, ['success']])
    }, 60_000)

    test(`is away for ${AWAY_SECONDS} seconds: what the warehouse has read is given when it is back, and stands in the record once`, async () => {
      const id = Bun.randomUUIDv7()
      const answer = over(id)
      await until(() => isAtWork(id))
      line.down()
      await until(async () => (await running()) === 0)
      await Bun.sleep(AWAY_SECONDS * 1000)
      expect(await stateOf(id)).toMatchObject({ state: 'running' })
      line.up()
      const { question, answer: rows } = await answer
      expect([question.state, rows?.rows.length]).toEqual(['ok', 1])
      expect([await stateOf(id), await told(id)]).toMatchObject([{ state: 'ok' }, ['success']])
    }, 90_000)

    test('writes the end, and the line breaks before that is heard: the rows are given all the same, and it ends once', async () => {
      const id = Bun.randomUUIDv7()
      const answer = over(id)
      await until(() => isAtWork(id))
      line.loseCommit('answer')
      const { question, answer: rows } = await answer
      expect([question.state, rows?.rows.length]).toEqual(['ok', 1])
      expect(await told(id)).toEqual(['success'])
    }, 60_000)
  })

  test('an answer that comes after its question was given up changes nothing, and one that somebody waits for is not given up', async () => {
    const id = Bun.randomUUIDv7()
    const answer = asking(id, undefined, SECOND, { seenEveryMs: 60_000 })
    await until(async () => (await stateOf(id))?.state === 'running' && (await running()) === 1)
    const giveUp = (before: number) => x.w.t.db.withOrg(x.A, (tx) => endForgotten(tx, id, new Date(before), 'Lost.'))
    expect(await giveUp(x.w.clock.now - 90_000)).toBe(false)
    expect(await giveUp(x.w.clock.now + 1)).toBe(true)
    expect(await answer).toMatchObject({ answer: null, question: { state: 'stopped', message: 'Lost.', rows: null } })
    expect(await stateOf(id)).toMatchObject({ state: 'stopped', reason: 'connection_lost', rows: null })
  }, 30_000)

  test('the record is kept for 180 days', async () => {
    const [old, young] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    for (const [id, days] of [[old, 180.1], [young, 179.9]] as const) await x.w.t.admin`
      insert into data_questions (org_id, id, connection_id, connection_name, user_id, title, statement, state, asked_at, seen_at)
      select ${x.A}, ${id}, ${made.id}, 'middle', ${x.P.editor.userId}, 'Old', 'select 1', 'ok', t.at, t.at from (select ${new Date(x.w.clock.now - days * 86_400_000)}::timestamptz as at) t`
    await x.due()
    expect([(await stateOf(old))?.state ?? 'gone', (await stateOf(young))?.state]).toEqual(['gone', 'ok'])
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

  test.each([[true, 'one question tries it every half a minute'], [false, 'every question tries it']] as const)('a line to the database that breaks says so, and the next question goes over a new one (with the company map %p: %s)', async (isOn) => {
    await map(isOn)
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
    if (isOn) await x.halfAMinute()
    // it is away for a moment, which says nothing about the account
    await x.call(x.P.admin, 'POST', `${x.at(over.id)}/check`, undefined, 202)
    await x.work()
    expect((await x.get(over.id)).state).toBe('failing')
    // so it is asked again as soon as it is there, and not only after the next check
    proxy.up()
    if (isOn) {
      expect(await x.ask(over.id, 'select 1 as one')).toMatchObject({ state: 'failed', reason: 'not_reachable', message: expect.stringContaining('so it was not asked again') as unknown as string })
      await x.halfAMinute()
    }
    expect((await x.ask(over.id, 'select 1 as one')).state).toBe('ok')
    proxy.stop()
    // nobody looks for it any more in the tests behind this one
    await x.call(x.P.admin, 'DELETE', x.at(over.id), undefined, 200)
    await map(true)
  }, 60_000)

  /** So often nothing is asked of a source that only refuses: counted by the clock of the test. */
  const checksWithin = async (id: string, minutes: number): Promise<number> => {
    const checks = new Set([(await x.get(id)).proof!.at])
    for (let minute = 1; minute <= minutes; minute++) {
      x.w.clock.now += 60_000
      await x.due()
      await x.work()
      const { state, proof } = await x.get(id)
      checks.add(proof!.at)
      if (state !== 'failing') break
    }
    return checks.size - 1
  }

  test('PRV-4: a door before the database that takes each connection and cuts it, as a load balancer does while the database starts again, says nothing about the account', async () => {
    const proxy = startTcpProxy({ host: '127.0.0.1', port: shop.settings().port })
    const behind = await x.connected(shop.body({ settings: { ...shop.settings(), port: proxy.port } }), { seen: { schemas: ['sales'], tables: [] } })
    proxy.stop()
    const door = createServer((socket) => socket.destroy()).listen(proxy.port, '127.0.0.1')
    await once(door, 'listening')
    try {
      // one that the door cut while it signed in: for whoever asks it is one that did not answer
      const asked = await x.ask(behind.id, 'select 1 as one')
      expect([asked.state, ['not_reachable', 'connection_lost'].includes(asked.reason!)]).toEqual(['failed', true])
      await x.call(x.P.admin, 'POST', `${x.at(behind.id)}/check`, undefined, 202)
      await x.halfAMinute()
      await x.work()
      const { state, proof } = await x.get(behind.id)
      expect([state, proof!.steps.find((step) => step.state === 'no')?.name]).toEqual(['failing', 'sign_in'])
      expect(proof!.steps.find((step) => step.state === 'no')!.code).not.toBe('no_login')
    } finally {
      await new Promise((done) => door.close(done))
      proxy.up()
    }
    // with the next try, without a check and without anybody who presses something
    await x.halfAMinute()
    expect((await x.ask(behind.id, 'select 1 as one')).state).toBe('ok')
    // and the next question has it looked at anew, so that the page says it too
    x.w.clock.now += 5_000
    expect((await x.ask(behind.id, 'select 1 as one')).state).toBe('ok')
    await x.work()
    expect((await x.get(behind.id)).state).toBe('ready')
    proxy.stop()
    await x.call(x.P.admin, 'DELETE', x.at(behind.id), undefined, 200)
  }, 30_000)

  test('PRV-4: an account that the database refuses is tried again by itself, and so seldom that nobody locks it', async () => {
    await map(true)
    const refused = await x.connected(shop.body(), { seen: { schemas: ['sales'], tables: [] } })
    const may = async (signIn: 'login' | 'nologin') => void (await shop.admin.query(`alter role ${shop.reader} ${signIn}`))
    const before = (await x.audits(refused.id)).length
    await may('nologin')
    try {
      x.env.sessions.forget(x.A, refused.id)
      x.w.clock.now += 5_000
      expect(await x.ask(refused.id, 'select 1 as one')).toMatchObject({ state: 'failed', reason: 'sign_in' })
      await x.halfAMinute()
      await x.work()
      const nobodyAsks = { state: 'refused', reason: 'not_ready', message: expect.stringContaining('is refused there') as unknown as string }
      expect(await x.ask(refused.id, 'select 1 as one')).toMatchObject(nobodyAsks)
      // after 1, 4 and 16 minutes, and then once an hour. However many ask meanwhile, none of them signs in
      expect(await checksWithin(refused.id, 30)).toBe(3)
      for (let times = 0; times < 5; times++) expect(await x.ask(refused.id, 'select 1 as one')).toMatchObject(nobodyAsks)
      expect(await x.work()).toBe(0)
      expect(await checksWithin(refused.id, 120)).toBe(2)
      // it said so once, and not with every try
      expect((await x.audits(refused.id)).slice(before).filter(({ action }) => action === 'data.connection_checked')).toHaveLength(1)
    } finally {
      await may('login')
    }
    expect(await checksWithin(refused.id, 61)).toBe(1)
    expect((await x.ask(refused.id, 'select 1 as one')).state).toBe('ok')
  }, 60_000)

  test('PRV-4: a table that the account may not read any more is looked for again by itself, ever more seldom, and is there again with what was chosen', async () => {
    const less = await x.connected(shop.body(), { seen: { schemas: ['sales'], tables: [] } })
    const asked = async () => { const { state, reason } = await x.ask(less.id, 'select count(*) as n from big'); return [state, reason] }
    /** After so many minutes it was looked at the database again. */
    const looked = async (minutes: number): Promise<number[]> => {
      const at: number[] = []
      for (let minute = 1, last = (await x.get(less.id)).proof!.at; minute <= minutes; minute++) {
        x.w.clock.now += 60_000
        await x.due()
        await x.work()
        const now = (await x.get(less.id)).proof!.at
        if (now !== last) at.push(minute)
        last = now
      }
      return at
    }
    expect(await asked()).toEqual(['ok', null])
    // nothing is missing: once a day is enough
    expect(await looked(20)).toEqual([])
    await shop.admin.query(`revoke select on sales.big from ${shop.reader}`)
    try {
      const gone = asked()
      await until(async () => (await x.work()) > 0)
      expect((await gone)[0]).toBe('failed')
      expect(await asked()).toEqual(['refused', 'no_table'])
      expect(await looked(30)).toEqual([1, 5, 21])
    } finally {
      await shop.admin.query(`grant select on sales.big to ${shop.reader}`)
    }
    // the next one is an hour later, and whoever gave the right back does not have to wait for it
    await x.call(x.P.admin, 'POST', `${x.at(less.id)}/check`, undefined, 202)
    await x.work()
    expect(await asked()).toEqual(['ok', null])
  }, 60_000)

  test('a place that was changed at one copy of the platform is the new one at the other copy too, which nobody told', async () => {
    const proxy = startTcpProxy({ host: '127.0.0.1', port: shop.settings().port })
    const moves = await x.connected(shop.body({ settings: { ...shop.settings(), port: proxy.port } }), { seen: { schemas: ['sales'], tables: [] } })
    const { app } = x.makeApp()
    const there = async () => (await app.call(x.P.editor, 'POST', `${x.at(moves.id)}/questions`, { title: 'There', statement: 'select 1 as one' })).body.question.state
    expect(await there()).toBe('ok')
    await x.change(moves.id, { place: { way: 'password', settings: shop.settings(), relaySystemId: null, secret: { password: PASSWORD } } })
    await x.work()
    proxy.stop()
    // what is in it is read anew, and chosen again
    await x.change(moves.id, { seen: { schemas: ['sales'], tables: [] } })
    expect(await there()).toBe('ok')
  }, 30_000)

  test('an account that can change something since a minute: nobody asks with it any more', async () => {
    const role = shop.reader
    x.env.sessions.forget(x.A, made.id)
    await shop.admin.query(`grant insert on sales.big to ${role}`)
    try {
      const asked = await x.ask(made.id, 'select 1 as one')
      expect(asked).toMatchObject({ state: 'failed', reason: 'not_ready', message: expect.stringContaining('can change something') as unknown as string })
      // from now on nobody even tries, until a check says something else
      expect(await x.ask(made.id, 'select 1 as one')).toMatchObject({ state: 'refused', reason: 'not_ready', message: expect.stringContaining('is being checked') as unknown as string })
      await x.work()
      expect(await x.get(made.id)).toMatchObject({ state: 'failing', proof: { onlyReads: false } })
      expect((await x.audits(made.id)).at(-1)).toMatchObject({ action: 'data.connection_checked', outcome: 'failure', details: { only_reads: false } })
      expect(await x.ask(made.id, 'select 1 as one')).toMatchObject({ state: 'refused', reason: 'not_ready', message: expect.stringContaining('Nobody has shown yet') as unknown as string })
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
