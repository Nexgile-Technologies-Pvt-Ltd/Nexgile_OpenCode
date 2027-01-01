/** WIS-5 (#2367): the question of each Monday at 8. It is asked once for each time with the rights of now, goes where it was ordered, and everybody who waits for an answer hears when there is none. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'
import { type DataAnswerLook, type DataConnection, DATA_PAGE_LIMITS, type DataPage, type DataSchedule, type DataScheduleBody } from '@nexgile/platform-client'
import { whileShut } from '../../../test/helpers/shut-organisation.ts'
import { addMember, type Person } from '../../../test/helpers/two-orgs.ts'
import { type JobContext, JobRegistry } from '../../jobs/registry.ts'
import { CLOCK_JOB, LATER_MS } from '../clock.ts'
import type { DataEnv } from '../env.ts'
import { registerDataJobs } from '../jobs.ts'
import { type DataWorld, dataWorld, openShop } from './data-world.ts'

let x: DataWorld
let shop: Awaited<ReturnType<typeof openShop>>
let sales: DataConnection
let colleague: Person
let page: DataPage
const program = Bun.randomUUIDv7()
const [open, secret, shared, left] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
const THURSDAY = Date.parse('2026-12-31T12:00:00Z')
const MONDAY = '2027-01-04T07:00:00.000Z'
const NEXT_MONDAY = '2027-01-11T07:00:00.000Z'
const LOOK: DataAnswerLook = { question: 'How many orders?', unit: 'orders', period: 'December 2026', dataUntil: null, why: null, valueColumn: null, labelColumn: null, seriesColumn: null, row: 'last', checkColumn: null, checkedHow: 'by customer', because: null }
const COUNT = 'select count(*) as n from sales.orders'
const SECOND = 'select sum(n) as n from (select customer_id, count(*) as n from sales.orders group by customer_id) by_customer'

const chats = async (isOn: boolean) => {
  await x.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) select key, ${{ enabled: isOn, percent: 100 }}::jsonb, now(), 'test' from unnest(array['cloud.chat_programs', 'cloud.start_outside']) as f(key) on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await x.w.deps.flags.refresh()
}
beforeAll(async () => {
  [x, shop] = await Promise.all([dataWorld(), openShop()])
  x.w.clock.now = THURSDAY
  sales = await x.connected(shop.body({ name: 'sales' }), { seen: { schemas: ['sales'], tables: [] } })
  colleague = await x.w.signIn('colleague@a.test')
  await addMember(x.w, x.A, colleague, 'editor')
  await chats(true)
  await x.w.t.admin`insert into cowork_chat_programs (id, org_id, kind, outside_id, name, created_at, updated_at) values (${program}, ${x.A}, 'slack', 'T1', 'Made-up chat', now(), now())`
  await x.w.t.admin`
    insert into cowork_chat_rooms (id, org_id, program_id, outside_id, name, is_private, is_there, is_shared, created_at, updated_at)
    values (${open}, ${x.A}, ${program}, 'C1', 'numbers', false, true, false, now(), now()), (${secret}, ${x.A}, ${program}, 'C2', 'board', true, true, false, now(), now()), (${shared}, ${x.A}, ${program}, 'C3', 'with-partner', false, true, true, now(), now()), (${left}, ${x.A}, ${program}, 'C4', 'left', false, false, false, now(), now())`
  await x.w.t.admin`insert into cowork_chat_accounts (id, org_id, program_id, outside_id, name, user_id, linked_at, created_at, updated_at) values (${Bun.randomUUIDv7()}, ${x.A}, ${program}, 'U1', 'Eddie', ${x.P.editor.userId}, now(), now(), now())`
}, 120_000)
afterAll(async () => {
  await x?.close()
  await shop?.close()
}, 60_000)
beforeEach(async () => {
  await to(new Date(THURSDAY).toISOString())
  for (const table of ['data_pages', 'notifications', 'email_outbox', 'cowork_chat_messages', 'jobs']) await x.w.t.admin.unsafe(`delete from ${table}`)
  page = await kept()
})

const at = (id = '', rest = '') => `/api/v1/orgs/${x.A}/data-pages${id && `/${id}`}${rest}`
const status = async (who: Person, method: string, path: string, body?: unknown) => { const { status: code, body: said, text } = await x.api.call(who, method, path, body); return { code, said, text } }
const kept = async (who: Person = x.P.editor, statement = COUNT, check: string | null = SECOND): Promise<DataPage> => {
  const ids = { asked: (await x.ask(sales.id, statement, who)).id, checked: check && (await x.ask(sales.id, check, who)).id }
  return (await x.call(who, 'POST', at(), { id: Bun.randomUUIDv7(), title: 'Orders', look: { ...LOOK, ...(check ? {} : { because: 'one table' }) }, ...ids }, 200)).page
}
const order = async (more: Partial<DataScheduleBody> = {}, who: Person = x.P.editor, of = page): Promise<DataSchedule> => {
  const id = Bun.randomUUIDv7()
  const { page: said } = await x.call(who, 'POST', at(of.id, '/schedules'), { id, when: { days: [1] }, time: '08:00', timeZone: 'Europe/Berlin', goesTo: { to: 'me' }, whenAway: 'later', ...more }, 201)
  return (said as DataPage).mySchedules.find((one) => one.id === id)!
}
const now = async (id: string, who: Person = x.P.editor, of = page): Promise<DataSchedule> => ((await x.call(who, 'GET', at(of.id), undefined, 200)).page as DataPage).mySchedules.find((one) => one.id === id)!
/** Nobody has to sign in again after the days that go by here. */
const to = async (iso: string, moreMs = 0): Promise<void> => {
  x.w.clock.now = Date.parse(iso) + moreMs
  await x.w.t.admin`update user_sessions set idle_expires_at = '2028-01-01', absolute_expires_at = '2028-01-01'`
  await x.halfAMinute()
}
/** What the workers do until nothing is left. Answers how many questions they had. */
async function work(env: DataEnv = x.env): Promise<number> {
  await x.due()
  const jobs = (await x.w.t.admin`update jobs set status = 'done', finished_at = now() where kind = ${CLOCK_JOB} and status = 'queued' returning payload`) as Array<{ payload: { runId: string } }>
  const { askByTheClock } = await import('../clock.ts')
  for (const { payload } of jobs) await askByTheClock(env, x.A, payload.runId, new AbortController().signal)
  return jobs.length
}
interface Told { type: string; who: string; payload: Record<string, unknown> }
const told = async (): Promise<Told[]> => ((await x.w.t.admin`select type, user_id as who, payload from notifications where type like 'data.%' order by created_at, id`) as Told[]).map((row) => ({ ...row }))
const mails = async (): Promise<Array<{ template: string; to: string }>> => ((await x.w.t.admin`select template, to_address::text as "to" from email_outbox where template like 'data.%' order by created_at`) as Array<{ template: string; to: string }>).map((row) => ({ ...row }))
interface Said { place: string; slot: string; text: string; link: string }
const said = async (): Promise<Said[]> => ((await x.w.t.admin`select place, slot, content->>'text' as text, content->'buttons'->0->>'link' as link from cowork_chat_messages order by position`) as Said[]).map((row) => ({ ...row, text: row.text.replaceAll('\\', '') }))
const runs = async (id: string) => (await now(id)).runs.map(({ state, reason }) => (reason ? `${state}: ${reason}` : state))
/** The same service while the warehouse is away, or says something else. */
const away = (error = () => new SqlFailure('not_sent', 'not_reachable', 'The database did not answer.', false)): DataEnv => ({ ...x.env, sessions: new Proxy(x.env.sessions, { get: (target, key) => (key === 'read' || key === 'estimate' ? async () => { throw error() } : Reflect.get(target, key)) }) as DataEnv['sessions'] })

describe('each Monday at 8', () => {
  test('is ordered with its next time, asked once at that time, and says the number in the app and by email', async () => {
    const one = await order()
    expect(one).toMatchObject({ when: { days: [1] }, time: '08:00', timeZone: 'Europe/Berlin', goesTo: { to: 'me' }, whenAway: 'later', paused: null, nextAt: MONDAY, version: 1, runs: [] })
    await to(MONDAY, -1)
    expect(await work()).toBe(0)
    await to(MONDAY)
    expect(await work()).toBe(1)
    expect(await work()).toBe(0)
    const [message, ...more] = await told()
    expect(more).toEqual([])
    expect(message).toMatchObject({ type: 'data.answer', who: x.P.editor.userId, payload: { pageId: page.id, title: 'Orders', connection: 'sales', value: page.kept!.value, unit: 'orders', check: 'same', second: null, askedAt: MONDAY, timeZone: 'Europe/Berlin' } })
    expect(JSON.stringify(message)).not.toContain('select')
    expect(await mails()).toEqual([{ template: 'data.answer', to: x.P.editor.email }])
    expect(await now(one.id)).toMatchObject({ nextAt: NEXT_MONDAY, runs: [{ dueAt: MONDAY, state: 'sent', reason: null, endedAt: MONDAY, nextTryAt: null }] })
    expect((await x.audits(sales.id)).filter(({ action }) => action === 'data.answer_sent').at(-1)).toMatchObject({ actor: 'system', outcome: 'success', details: { connection: 'sales', page: page.id, schedule: one.id, person: x.P.editor.userId, to: 'me' } })
    // the question stands in the record with the person whose rights it had
    const { items } = await x.call(x.P.editor, 'GET', `${x.at(sales.id)}/questions?limit=2`, undefined, 200)
    expect(items.map(({ title, person }: { title: string; person: { id: string } }) => [title, person.id]).sort()).toEqual([['Orders (second way)', x.P.editor.userId], ['Orders', x.P.editor.userId]])
    await to(NEXT_MONDAY)
    expect(await work()).toBe(1)
    expect(await runs(one.id)).toEqual(['sent', 'sent'])
  })
  test('goes to their own chat with the bot, or to a channel, with a link to the page and not to the app as well', async () => {
    const [chat, room] = [await order({ goesTo: { to: 'chat', programId: program } }), await order({ goesTo: { to: 'channel', roomId: open } })]
    expect([chat.goesTo, room.goesTo]).toEqual([{ to: 'chat', program: { id: program, name: 'Made-up chat' } }, { to: 'channel', room: { id: open, name: 'numbers', program: 'Made-up chat' } }])
    await to(MONDAY)
    expect(await work()).toBe(2)
    const messages = (await said()).sort((a, b) => a.place.length - b.place.length)
    expect(messages.map(({ place }) => place)).toEqual(['C1', expect.stringMatching(/./)])
    for (const { text, link } of messages) {
      expect(text).toStartWith(`**Orders**\n\n**${page.kept!.value!.replace(/\B(?=(\d{3})+$)/g, ',')}** orders`)
      expect(text).toContain('asked 4 Jan 2027, 08:00 (Europe/Berlin)\n\nCounted in two ways, and both say the same.')
      expect(link).toEndWith(`/agents/data/${page.id}`)
    }
    expect(await told()).toEqual([])
    // each message has its job to send it
    expect(((await x.w.t.admin`select count(*)::int as n from jobs where kind like 'cowork_chat.%' or kind like 'cowork.chat%'`) as Array<{ n: number }>)[0]!.n).toBeGreaterThan(0)
  })
  test('has places to go to: no channel of another company, none that the bot left, and a private one only for who looks after it', async () => {
    const places = async (who: Person) => (await x.call(who, 'GET', `/api/v1/orgs/${x.A}/data-places`, undefined, 200)) as { email: boolean; chats: Array<{ id: string }>; rooms: Array<{ id: string }>; canLink: boolean }
    expect(await places(x.P.editor)).toEqual({ email: true, chats: [{ id: program, name: 'Made-up chat' }], rooms: [{ id: open, name: 'numbers', program: 'Made-up chat', isPrivate: false }], canLink: false } as never)
    const admin = await places(x.P.admin)
    expect([admin.rooms.map(({ id }) => id).sort(), admin.chats, admin.canLink]).toEqual([[open, secret].sort(), [], true])
    const body = { when: { days: [1] }, time: '08:00', timeZone: 'UTC', whenAway: 'later' }
    for (const goesTo of [{ to: 'channel', roomId: secret }, { to: 'channel', roomId: shared }, { to: 'channel', roomId: left }, { to: 'channel', roomId: page.id }]) expect(await status(x.P.editor, 'POST', at(page.id, '/schedules'), { id: Bun.randomUUIDv7(), ...body, goesTo })).toMatchObject({ code: 400 })
    // nobody sends into the chat of somebody else: there is no field for that, and theirs has to be linked
    expect(await status(colleague, 'POST', at(page.id, '/schedules'), { id: Bun.randomUUIDv7(), ...body, goesTo: { to: 'chat', programId: program } })).toMatchObject({ code: 400 })
    await chats(false)
    try {
      expect(await places(x.P.editor)).toEqual({ email: true, chats: [], rooms: [], canLink: false })
      expect(await status(x.P.editor, 'POST', at(page.id, '/schedules'), { id: Bun.randomUUIDv7(), ...body, goesTo: { to: 'channel', roomId: open } })).toMatchObject({ code: 400 })
    } finally {
      await chats(true)
    }
  })
  test('refuses times that are none', async () => {
    const body = { when: { days: [1] }, time: '08:00', timeZone: 'UTC', goesTo: { to: 'me' }, whenAway: 'later' }
    for (const bad of [{ when: { days: [] } }, { when: { days: [0] } }, { when: { days: [8] } }, { when: { monthDay: 29 } }, { when: { monthDay: 0 } }, { when: { days: [1], monthDay: 1 } }, { time: '24:00' }, { time: '8:00' }, { timeZone: 'Mars/Base' }, { whenAway: 'never' }, { goesTo: { to: 'email', address: 'a@b.test' } }]) {
      expect(await status(x.P.editor, 'POST', at(page.id, '/schedules'), { id: Bun.randomUUIDv7(), ...body, ...bad })).toMatchObject({ code: 400 })
    }
  })
})

describe('when there is no answer', () => {
  test('of a database that is away, this is said once, and the answer comes when it is there again', async () => {
    const one = await order()
    await to(MONDAY)
    expect(await work(away())).toBe(1)
    expect((await told()).map(({ type, payload }) => [type, payload.why])).toEqual([['data.answer_missing', 'later']])
    expect((await now(one.id)).runs[0]).toMatchObject({ state: 'waiting', reason: 'away', message: 'The database did not answer.', nextTryAt: '2027-01-04T07:05:00.000Z' })
    expect(await work(away())).toBe(0)
    await to(MONDAY, 5 * 60_000)
    expect(await work(away())).toBe(1)
    expect((await now(one.id)).runs[0]!.nextTryAt).toBe('2027-01-04T07:15:00.000Z')
    await to(MONDAY, 15 * 60_000)
    expect(await work()).toBe(1)
    expect((await told()).map(({ type }) => type)).toEqual(['data.answer_missing', 'data.answer'])
    expect(await runs(one.id)).toEqual(['sent'])
  })
  test('whichever of its two ways is asked first, it says what the database said, and not that the other one was not asked', async () => {
    for (const later of [0, 1]) {
      const one = await order()
      await to(MONDAY, later * 7 * 86_400_000)
      const env = away()
      let nth = 0
      const turns = new Proxy(env.turns, { get: (target, key) => (key === 'take' ? async (...wants: Parameters<DataEnv['turns']['take']>) => { if (nth++ === later) await Bun.sleep(700); return target.take(...wants) } : typeof Reflect.get(target, key) === 'function' ? Reflect.get(target, key).bind(target) : Reflect.get(target, key)) })
      expect(await work({ ...env, turns })).toBe(1)
      expect(nth).toBe(2)
      expect((await now(one.id)).runs[0]).toMatchObject({ state: 'waiting', reason: 'away', message: 'The database did not answer.' })
      await x.w.t.admin`delete from data_schedules`
    }
  })
  test('of a database that stays away, it is left out after some hours and never comes into the next time', async () => {
    const one = await order()
    await to(MONDAY)
    let tries = 0
    for (let minutes = 0; minutes <= LATER_MS / 60_000 + 60; minutes += 5) {
      await to(MONDAY, minutes * 60_000)
      tries += await work(away())
    }
    expect(tries).toBeLessThan(20)
    expect(await runs(one.id)).toEqual(['left_out: away'])
    expect((await told()).map(({ payload }) => payload.why)).toEqual(['later', 'left_out'])
    expect((await now(one.id)).nextAt).toBe(NEXT_MONDAY)
  })
  test('and it is left out at once when it was ordered so', async () => {
    const one = await order({ whenAway: 'left_out', goesTo: { to: 'channel', roomId: open } })
    await to(MONDAY)
    await work(away())
    expect(await runs(one.id)).toEqual(['left_out: away'])
    expect((await said()).map(({ text }) => text)).toEqual(['**Orders**\n\nThe database did not answer, so there is no answer this time. The next one comes at its usual time.'])
  })
  test('because the question fails, the person reads why and the channel does not; the next time is asked again', async () => {
    const one = await order({ goesTo: { to: 'channel', roomId: open } })
    await to(MONDAY)
    await work(away(() => new SqlFailure('refused', 'failed', 'There is no table "salaries" here.', false)))
    expect(await runs(one.id)).toEqual(['failed: other'])
    expect((await said())[0]!.text).toBe('**Orders**\n\nThere is no answer this time, because the question could not be asked.\n\nWhoever ordered it was told why.')
    expect((await told())[0]).toMatchObject({ type: 'data.answer_missing', who: x.P.editor.userId, payload: { why: 'failed', message: 'There is no table "salaries" here.' } })
    expect(await now(one.id)).toMatchObject({ paused: null, nextAt: NEXT_MONDAY })
  })
  test('because there are no rows, this is an answer and is said as one', async () => {
    page = await kept(x.P.editor, "select total as n from sales.orders where id = 1", null)
    const one = await order()
    await shop.admin.query('begin; update sales.orders set id = -1 where id = 1; commit')
    try {
      await to(MONDAY)
      await work()
    } finally {
      await shop.admin.query('update sales.orders set id = 1 where id = -1')
    }
    expect(await runs(one.id)).toEqual(['sent: no_rows'])
    expect((await told())[0]).toMatchObject({ type: 'data.answer_missing', payload: { why: 'no_rows' } })
  })
  test('because nobody worked for more than half a day, this time is left out without an old number', async () => {
    const one = await order()
    await to(MONDAY, LATER_MS + 1)
    expect(await work()).toBe(0)
    expect(await runs(one.id)).toEqual(['left_out: late'])
    expect((await now(one.id)).nextAt).toBe(NEXT_MONDAY)
    expect(await told()).toEqual([])
  })
})

describe('the rights are those of the moment', () => {
  test('whoever may not ask any more is told so without a number and without the title in the channel, and nothing is asked again', async () => {
    page = await kept(colleague)
    const one = await order({ goesTo: { to: 'channel', roomId: open } }, colleague)
    await x.w.t.admin`update memberships set role = 'viewer' where org_id = ${x.A} and user_id = ${colleague.userId}`
    try {
      await to(MONDAY)
      const before = (await x.w.t.admin`select count(*)::int as n from data_questions`)[0]!.n
      expect(await work()).toBe(1)
      expect((await x.w.t.admin`select count(*)::int as n from data_questions`)[0]!.n).toBe(before)
      expect((await told()).map(({ who, payload }) => [who, payload.why, JSON.stringify(payload).includes('Orders')])).toEqual([[colleague.userId, 'no_right', false]])
      expect((await said()).map(({ text }) => text)).toEqual(['A question that was asked here by the clock is not asked any more, because whoever ordered it cannot ask its database now.'])
      await to(NEXT_MONDAY)
      expect(await work()).toBe(0)
    } finally {
      await x.w.t.admin`update memberships set role = 'editor' where org_id = ${x.A} and user_id = ${colleague.userId}`
    }
    // with the right again it goes on when they say so
    const stopped = await now(one.id, colleague)
    expect(stopped).toMatchObject({ paused: 'no_right', nextAt: null, runs: [{ state: 'failed', reason: 'no_right' }] })
    const { page: on } = await x.call(colleague, 'PATCH', at(page.id, `/schedules/${one.id}`), { expectedVersion: stopped.version, isPaused: false }, 200)
    expect(on.mySchedules[0]).toMatchObject({ paused: null, nextAt: '2027-01-18T07:00:00.000Z' })
  })
  test('for somebody whose last day is over no database is asked', async () => {
    page = await kept(colleague)
    const one = await order({}, colleague)
    await x.w.t.admin`update memberships set ends_at = now() - interval '1 minute' where org_id = ${x.A} and user_id = ${colleague.userId}`
    try {
      await to(MONDAY)
      const before = (await x.w.t.admin`select count(*)::int as n from data_questions`)[0]!.n
      await work()
      expect((await x.w.t.admin`select count(*)::int as n from data_questions`)[0]!.n).toBe(before)
      expect((await told()).map(({ payload }) => [payload.why, payload.title, payload.message])).toEqual([['no_right', '', null]])
    } finally {
      await x.w.t.admin`update memberships set ends_at = null where org_id = ${x.A} and user_id = ${colleague.userId}`
    }
    expect(await now(one.id, colleague)).toMatchObject({ paused: 'no_right', runs: [{ state: 'failed', reason: 'no_right' }] })
  })
  test('a database that is closed for them, a table that is hidden, and somebody who left the organisation get no number', async () => {
    page = await kept(colleague)
    await order({}, colleague)
    const closed = await x.change(sales.id, { audience: { of: 'people', people: [x.P.owner.userId] } })
    expect(closed.audience).toBe('people')
    await to(MONDAY)
    await work()
    expect((await told()).map(({ payload }) => payload.why)).toEqual(['no_right'])
    await x.change(sales.id, { audience: { of: 'everyone', people: [] } })
    page = await kept(colleague)
    await order({}, colleague)
    await x.change(sales.id, { seen: { schemas: ['hr'], tables: [] } })
    try {
      await to(NEXT_MONDAY)
      await work()
      const last = (await told()).at(-1)!
      expect([last.type, JSON.stringify(last.payload).includes(page.kept!.value!)]).toEqual(['data.answer_missing', false])
    } finally {
      await x.change(sales.id, { seen: { schemas: ['sales'], tables: [] } })
    }
    const guest = await x.w.signIn('leaves@a.test')
    await addMember(x.w, x.A, guest, 'editor')
    page = await kept()
    const one = await order({}, guest)
    await x.w.t.admin`delete from memberships where org_id = ${x.A} and user_id = ${guest.userId}`
    await to('2027-01-18T07:00:00.000Z')
    const [row] = await x.w.t.admin`select count(*)::int as n from data_schedules where id = ${one.id}`
    await work()
    expect((await told()).filter(({ who }) => who === guest.userId)).toEqual([])
    expect((await said())).toEqual([])
    expect(row!.n).toBeLessThanOrEqual(1)
  })
  test('a channel that the bot left, one that another company joined, and an account that is not linked any more are no place: the person hears it in the app', async () => {
    const [room, chat] = [await order({ goesTo: { to: 'channel', roomId: open } }), await order({ goesTo: { to: 'chat', programId: program } })]
    await x.w.t.admin`update cowork_chat_rooms set is_shared = true where id = ${open}`
    await x.w.t.admin`update cowork_chat_accounts set user_id = null where org_id = ${x.A}`
    try {
      await to(MONDAY)
      await work()
      expect(await said()).toEqual([])
      expect((await told()).map(({ who, payload }) => [who, payload.why])).toEqual([[x.P.editor.userId, 'no_place'], [x.P.editor.userId, 'no_place']])
      expect([(await now(room.id)).paused, (await now(chat.id)).paused]).toEqual(['no_place', 'no_place'])
      // it goes on with another place only
      const { version } = await now(room.id)
      expect(await status(x.P.editor, 'PATCH', at(page.id, `/schedules/${room.id}`), { expectedVersion: version, isPaused: false })).toMatchObject({ code: 400 })
      expect((await x.call(x.P.editor, 'PATCH', at(page.id, `/schedules/${room.id}`), { expectedVersion: version, isPaused: false, goesTo: { to: 'me' } }, 200)).page.mySchedules.find(({ id }: { id: string }) => id === room.id)).toMatchObject({ paused: null, goesTo: { to: 'me' }, nextAt: NEXT_MONDAY })
    } finally {
      await x.w.t.admin`update cowork_chat_rooms set is_shared = false where id = ${open}`
      await x.w.t.admin`update cowork_chat_accounts set user_id = ${x.P.editor.userId} where org_id = ${x.A}`
    }
  })
  test('with the switch off nothing is asked, and with it on again the old time is not caught up after half a day', async () => {
    const one = await order()
    await x.flag(false)
    try {
      await to(MONDAY)
      expect(await work()).toBe(0)
      expect(await status(x.P.editor, 'POST', at(page.id, `/schedules/${one.id}/runs`))).toMatchObject({ code: 403 })
    } finally {
      await x.flag(true)
    }
    await to('2027-01-06T07:00:00.000Z')
    await work()
    expect(await runs(one.id)).toEqual(['left_out: late'])
    expect(await told()).toEqual([])
  })
  test('of an organisation that is suspended, deleted or without its own key nothing is asked and nothing is sent, also not what was ordered a moment before; then it goes on', async () => {
    const one = await order()
    await to(MONDAY)
    const asked = async () => (await x.w.t.admin`select count(*)::int as n from data_questions`)[0]!.n as number
    const before = await asked()
    await whileShut(x.w.t.admin, x.A, async () => {
      expect(await work()).toBe(0)
    })
    const registry = new JobRegistry()
    registerDataJobs(registry, () => x.env)
    await x.due()
    const [job] = (await x.w.t.admin`update jobs set status = 'done', finished_at = now() where kind = ${CLOCK_JOB} and status = 'queued' returning id, payload`) as Array<{ id: string; payload: Record<string, unknown> }>
    const run = () => registry.get(CLOCK_JOB)!.handler(job!.payload, { jobId: job!.id, kind: CLOCK_JOB, orgId: x.A, attempt: 1, maxAttempts: 3, log: x.w.deps.logger, signal: new AbortController().signal, db: x.w.t.db, now: () => new Date(x.w.clock.now) } as JobContext)
    await whileShut(x.w.t.admin, x.A, run)
    expect([await asked(), await told(), await mails()]).toEqual([before, [], []])
    expect(await runs(one.id)).toEqual(['waiting'])
    await run()
    expect([await asked(), (await told()).map(({ type }) => type), await runs(one.id)]).toEqual([before + 2, ['data.answer'], ['sent']])
  })
})

describe('a schedule', () => {
  test('is of one person: somebody else sees how many there are and none of them, and changes none', async () => {
    const one = await order()
    const seen = (await x.call(x.P.admin, 'GET', at(page.id), undefined, 200)).page as DataPage
    expect([seen.mySchedules, seen.othersSchedules]).toEqual([[], 1])
    expect(((await x.call(colleague, 'GET', at(page.id), undefined, 200)).page as DataPage).othersSchedules).toBe(0)
    for (const who of [x.P.admin, colleague]) for (const [method, rest, body] of [['PATCH', '', { expectedVersion: 1, time: '09:00' }], ['DELETE', '', undefined], ['POST', '/runs', undefined]] as const) expect(await status(who, method, at(page.id, `/schedules/${one.id}${rest}`), body)).toMatchObject({ code: 404 })
    const other = await kept()
    expect(await status(x.P.editor, 'DELETE', at(other.id, `/schedules/${one.id}`))).toMatchObject({ code: 404 })
  })
  test('is changed, stopped, goes on and is deleted; two tabs do not overwrite each other', async () => {
    const one = await order()
    const change = (body: object) => status(x.P.editor, 'PATCH', at(page.id, `/schedules/${one.id}`), body)
    expect((await change({ expectedVersion: 1, when: { monthDay: 1 }, time: '06:30', timeZone: 'Asia/Kolkata' })).said.page.mySchedules[0]).toMatchObject({ when: { monthDay: 1 }, time: '06:30', nextAt: '2027-01-01T01:00:00.000Z', version: 2 })
    expect(await change({ expectedVersion: 1, time: '09:00' })).toMatchObject({ code: 409, said: { error: { details: { reason: 'version_conflict', currentVersion: 2 } } } })
    // nothing new is no new version
    expect((await change({ expectedVersion: 2, time: '06:30' })).said.page.mySchedules[0].version).toBe(2)
    expect((await change({ expectedVersion: 2, isPaused: true })).said.page.mySchedules[0]).toMatchObject({ paused: 'person', nextAt: null, version: 3 })
    await to('2027-01-01T01:00:00.000Z')
    expect(await work()).toBe(0)
    expect((await change({ expectedVersion: 3, isPaused: false })).said.page.mySchedules[0]).toMatchObject({ paused: null, nextAt: '2027-02-01T01:00:00.000Z' })
    expect((await x.audits(sales.id)).filter(({ action, details }) => action === 'data.schedule_changed' && details.schedule === one.id).map(({ details }) => details.fields)).toEqual([['time'], ['paused'], ['paused']])
    expect((await status(x.P.editor, 'DELETE', at(page.id, `/schedules/${one.id}`))).said.page.mySchedules).toEqual([])
    await to('2027-02-01T01:00:00.000Z')
    expect(await work()).toBe(0)
  })
  test('that is stopped or deleted while its question runs says nothing', async () => {
    for (const how of ['PATCH', 'DELETE'] as const) {
      await to(how === 'PATCH' ? '2026-12-31T12:00:00.000Z' : MONDAY, 1)
      const one = await order()
      await to(one.nextAt!)
      await work({ ...x.env, sessions: new Proxy(x.env.sessions, { get: (target, key) => (key !== 'read' ? Reflect.get(target, key) : async (...args: unknown[]) => {
        await x.call(x.P.editor, how, at(page.id, `/schedules/${one.id}`), how === 'PATCH' ? { expectedVersion: 1, isPaused: true } : undefined).catch(() => null)
        return (Reflect.get(target, key) as (...all: unknown[]) => unknown).apply(target, args)
      }) }) as DataEnv['sessions'] })
      expect(await told()).toEqual([])
    }
  })
  test('has limits, for a page and for a person', async () => {
    for (let n = 0; n < DATA_PAGE_LIMITS.schedules; n++) await order()
    const add = (of = page) => status(x.P.editor, 'POST', at(of.id, '/schedules'), { id: Bun.randomUUIDv7(), when: { days: [1] }, time: '08:00', timeZone: 'UTC', goesTo: { to: 'me' }, whenAway: 'later' })
    expect(await add()).toMatchObject({ code: 422, said: { error: { details: { limit: 'data_schedules', max: DATA_PAGE_LIMITS.schedules } } } })
    await x.w.t.admin`
      with p as (insert into data_pages (org_id, id, connection_id, title, statement, look, opens_with, kept, kept_rules, kept_at, created_at, updated_at) select org_id, gen_random_uuid(), connection_id, title, statement, look, opens_with, kept, kept_rules, now(), now(), now() from data_pages cross join generate_series(1, 20) where id = ${page.id} returning id)
      insert into data_schedules (org_id, id, page_id, person_id, days, minute, time_zone, goes_to, when_away, next_at, created_at, updated_at) select ${x.A}, gen_random_uuid(), p.id, ${x.P.editor.userId}, '{1}', 480, 'UTC', 'me', 'later', '2027-01-04', now(), now() from p cross join generate_series(1, 5) limit ${DATA_PAGE_LIMITS.schedulesOfPerson - DATA_PAGE_LIMITS.schedules}`
    const other = await kept()
    expect(await add(other)).toMatchObject({ code: 422, said: { error: { details: { limit: 'data_schedules_of_person' } } } })
  })
  test('goes away with its page, and the page tells how many of others go with it', async () => {
    await order({}, x.P.admin)
    const seen = (await x.call(x.P.editor, 'GET', at(page.id), undefined, 200)).page as DataPage
    expect(seen.othersSchedules).toBe(1)
    await x.call(x.P.editor, 'DELETE', at(page.id), undefined, 200)
    expect((await x.w.t.admin`select count(*)::int as n from data_schedules`)[0]!.n).toBe(0)
    expect((await x.audits(sales.id)).filter(({ action }) => action === 'data.page_deleted').at(-1)!.details).toMatchObject({ schedules: 1 })
  })
})

describe('asked now', () => {
  test('sends one answer, also when it is pressed twice, and changes nothing of its times', async () => {
    const one = await order()
    const press = () => x.call(x.P.editor, 'POST', at(page.id, `/schedules/${one.id}/runs`), undefined, 202)
    await Promise.all([press(), press(), press()])
    const { askByTheClock } = await import('../clock.ts')
    const jobs = (await x.w.t.admin`select payload from jobs where kind = ${CLOCK_JOB}`) as Array<{ payload: { runId: string } }>
    await Promise.all(jobs.map(({ payload }) => askByTheClock(x.env, x.A, payload.runId, new AbortController().signal)))
    expect((await told()).map(({ type }) => type)).toEqual(['data.answer'])
    expect(await now(one.id)).toMatchObject({ nextAt: MONDAY, runs: [{ state: 'sent' }] })
  })
  test('tries one again that waits for its database, instead of a second one beside it', async () => {
    const one = await order()
    await to(MONDAY)
    await work(away())
    await to(MONDAY, 60_000)
    await x.call(x.P.editor, 'POST', at(page.id, `/schedules/${one.id}/runs`), undefined, 202)
    expect(await work()).toBeGreaterThan(0)
    expect(await runs(one.id)).toEqual(['sent'])
  })
})

test('one time of a schedule stands there once, whoever writes it second', async () => {
  const one = await order()
  const { insertRun } = await import('../pages.ts')
  const run = { scheduleId: one.id, dueAt: new Date(MONDAY), at: new Date(MONDAY) }
  const [first, second] = await x.w.t.db.withOrg(x.A, async (tx) => [await insertRun(tx, run), await insertRun(tx, run)])
  expect([typeof first, second, await runs(one.id)]).toEqual(['string', null, ['waiting']])
})

test('four workers beside each other ask and say everything once', async () => {
  const [a, b] = [await order(), await order({ goesTo: { to: 'channel', roomId: open } })]
  await to(MONDAY)
  await Promise.all([x.due(), x.due(), x.due(), x.due()])
  const { askByTheClock } = await import('../clock.ts')
  const jobs = (await x.w.t.admin`select payload from jobs where kind = ${CLOCK_JOB}`) as Array<{ payload: { runId: string } }>
  expect(new Set(jobs.map(({ payload }) => payload.runId)).size).toBe(2)
  await Promise.all(jobs.flatMap(({ payload }) => Array.from({ length: 4 }, () => askByTheClock(x.env, x.A, payload.runId, new AbortController().signal))))
  expect([(await told()).length, (await said()).length, await runs(a.id), await runs(b.id)]).toEqual([1, 1, ['sent'], ['sent']])
  expect((await x.audits(sales.id)).filter(({ action, details }) => action === 'data.answer_sent' && [a.id, b.id].includes(details.schedule as string))).toHaveLength(2)
})

// ACR-5 (#2460)
describe('a page about rows of which each person sees their own', () => {
  const [north, south] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const join = (group: string) => x.w.t.admin`insert into org_group_members (org_id, group_id, user_id) values (${x.A}, ${group}, ${x.P.editor.userId})`
  const leave = (group: string) => x.w.t.admin`delete from org_group_members where group_id = ${group} and user_id = ${x.P.editor.userId}`
  let deals: DataConnection
  const rows = (sees: 'own' | 'all') => ({ rows: { by: 'column' as const, tables: [{ schema: 'sales', name: 'deals', sees, column: sees === 'own' ? 'team' : null, is: sees === 'own' ? ('groups' as const) : null, field: null }] } })
  const keep = async (statement = 'select count(*) as n from sales.deals'): Promise<DataPage> => (await x.call(x.P.editor, 'POST', at(), { id: Bun.randomUUIDv7(), title: 'Deals', look: { ...LOOK, because: 'one table' }, asked: (await x.ask(deals.id, statement)).id, checked: null }, 200)).page

  beforeAll(async () => {
    await shop.admin.query(`create table sales.deals (id int primary key, team text); insert into sales.deals select n, case when n <= 10 then 'North' else 'South' end from generate_series(1, 30) n; grant select on sales.deals to ${shop.reader}; analyze sales.deals`)
    for (const [id, name] of [[north, 'North'], [south, 'South']] as const) await x.w.t.admin`insert into org_groups (id, org_id, name, created_by) values (${id}, ${x.A}, ${name}, ${x.P.admin.userId})`
    await x.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.company_map', ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await x.w.deps.flags.refresh()
    deals = await x.connected(shop.body({ name: 'deals' }), { seen: { schemas: ['sales'], tables: [] }, ...rows('own') })
  })
  beforeEach(async () => {
    await leave(north)
    await leave(south)
    await join(north)
  })

  test('is sent to the person and their chat, and is never ordered for a channel', async () => {
    const own = await keep()
    expect(own.kept!.value).toBe('10')
    const refused = { code: 400, text: expect.stringContaining('cannot be a channel. Each person sees only their own rows of') }
    expect(await status(x.P.editor, 'POST', at(own.id, '/schedules'), { id: Bun.randomUUIDv7(), when: { days: [1] }, time: '08:00', timeZone: 'Europe/Berlin', goesTo: { to: 'channel', roomId: open }, whenAway: 'later' })).toMatchObject(refused)
    const [mine, chat] = [await order({}, x.P.editor, own), await order({ goesTo: { to: 'chat', programId: program } }, x.P.editor, own)]
    expect(await status(x.P.editor, 'PATCH', at(own.id, `/schedules/${mine.id}`), { expectedVersion: 1, goesTo: { to: 'channel', roomId: open } })).toMatchObject(refused)
    await to(MONDAY)
    await work()
    expect([(await now(mine.id, x.P.editor, own)).runs[0]!.state, (await now(chat.id, x.P.editor, own)).runs[0]!.state]).toEqual(['sent', 'sent'])
    expect((await told()).map(({ payload }) => payload.value)).toEqual(['10'])
    expect((await said()).map(({ text }) => text)).toEqual([expect.stringContaining('**10** orders')])
  })
  test('whose person changes their group while it is due gets the rows of the group that they have then, and never a 0', async () => {
    const own = await keep()
    await order({}, x.P.editor, own)
    await to(MONDAY)
    await x.due()
    await leave(north)
    await join(south)
    await work()
    expect((await told()).map(({ payload }) => payload.value)).toEqual(['20'])
    await to(NEXT_MONDAY)
    await x.due()
    await leave(south)
    await work()
    expect((await told()).slice(1)).toMatchObject([{ type: 'data.answer_missing', payload: { why: 'failed', message: expect.stringContaining('group') } }])
  })
  test('that went to a channel says nothing there any more from the moment on which each person sees their own', async () => {
    await x.change(deals.id, rows('all'))
    const everybody = await keep()
    const one = await order({ goesTo: { to: 'channel', roomId: open } }, x.P.editor, everybody)
    await to(MONDAY)
    await work()
    expect((await said()).map(({ text }) => text)).toEqual([expect.stringContaining('**30** orders')])
    await to(NEXT_MONDAY)
    await x.due()
    await x.change(deals.id, rows('own'))
    await work()
    const [, now_] = await said()
    expect(now_!.text).toContain('Whoever ordered it was told why')
    expect(now_!.text).not.toMatch(/\d\d/)
    expect((await told()).at(-1)).toMatchObject({ type: 'data.answer_missing', who: x.P.editor.userId, payload: { message: expect.stringContaining('such as a channel') } })
    expect((await now(one.id, x.P.editor, everybody)).runs.map(({ state }) => state)).toEqual(expect.arrayContaining(['failed', 'sent']))
  })
})
