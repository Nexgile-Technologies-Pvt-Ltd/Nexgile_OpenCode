/**
 * WIS-5 (#2367): the platform is killed while it asks by the clock. The platform is the real program (`main()`), it gets SIGKILL after a moment that is another one in
 * each round, and the next one goes on. Afterwards every time was said once: no answer is lost, and none came twice, in the app, by email and in a channel.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { DataConnection, DataPage } from '@nexgile/platform-client'
import { spawnOnDb } from '../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../test/helpers/process.ts'
import { type DataWorld, dataWorld, HERE, openShop } from './data-world.ts'

/** `KILLS=30` for the long run: about four minutes. Several beside each other: another `KILLS_FROM` for each. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 6)))
/** Some of a second of work for the database. */
const STATEMENT = 'select count(*) as n from sales.orders a cross join sales.orders b'
const LOOK = { question: 'How many pairs?', unit: 'pairs', period: null, dataUntil: null, why: null, valueColumn: null, labelColumn: null, seriesColumn: null, row: 'last', checkColumn: null, checkedHow: null, because: 'one table' }

let x: DataWorld
let shop: Awaited<ReturnType<typeof openShop>>
let made: DataConnection
let page: DataPage
let spare: Promise<PlatformProcess>
const [program, room] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
const start = async (): Promise<PlatformProcess> => {
  const process = spawnOnDb(x.w.t.url, { PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: HERE.join(',') })
  await process.waitForListening(60_000)
  return process
}
const until = async (what: () => Promise<boolean>, ms = 30_000): Promise<void> => {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await what()) return
  const [runs, jobs] = [await x.w.t.admin`select state, reason, message, tries, held_until, next_try_at from data_schedule_runs where state <> 'sent'`, await x.w.t.admin`select kind, status, attempts, last_error from jobs where kind like 'data.%'`]
  throw new Error(`It did not come about: ${JSON.stringify({ runs, jobs })}`)
}
/** The same numbers in each run (mulberry32). */
function numbers(seed: number): () => number {
  let at = seed
  return () => {
    at = (at + 0x6d2b79f5) | 0
    let t = Math.imul(at ^ (at >>> 15), 1 | at)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

beforeAll(async () => {
  ;[x, shop] = await Promise.all([dataWorld(), openShop()])
  // the programs have the time of now
  x.w.clock.now = Date.now()
  await x.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) select key, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test' from unnest(array['cloud.chat_programs', 'cloud.start_outside']) as f(key) on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await x.w.deps.flags.refresh()
  made = await x.connected(shop.body(), { seen: { schemas: ['sales'], tables: [] }, limits: { seconds: 60, rows: 10, bytes: 1e14, personDayBytes: 1e14, asksWithoutEstimate: true } })
  // a program without a sign-in: what is to be said stands there and is not sent
  await x.w.t.admin`insert into cowork_chat_programs (id, org_id, kind, outside_id, name, paused_at, created_at, updated_at) values (${program}, ${x.A}, 'slack', 'T1', 'Made-up chat', now(), now(), now())`
  await x.w.t.admin`insert into cowork_chat_rooms (id, org_id, program_id, outside_id, name, created_at, updated_at) values (${room}, ${x.A}, ${program}, 'C1', 'numbers', now(), now())`
  const { id: asked } = await x.ask(made.id, STATEMENT)
  page = (await x.call(x.P.editor, 'POST', `/api/v1/orgs/${x.A}/data-pages`, { id: Bun.randomUUIDv7(), title: 'Pairs', look: LOOK, asked, checked: null }, 200)).page
  spare = start()
  await spare
}, 120_000)
afterAll(async () => {
  ;(await spare?.catch(() => null))?.kill('SIGKILL')
  await x?.close()
  await shop?.close()
}, 60_000)

test(`${KILLS} kills while it is asked by the clock: each time is answered once in each place, none is lost`, async () => {
  const next = numbers(Number(process.env.KILLS_FROM ?? 2367))
  const order = async (goesTo: object): Promise<string> => {
    const id = Bun.randomUUIDv7()
    await x.call(x.P.editor, 'POST', `/api/v1/orgs/${x.A}/data-pages/${page.id}/schedules`, { id, when: { days: [1] }, time: '08:00', timeZone: 'UTC', goesTo, whenAway: 'later' }, 201)
    return id
  }
  const orders = [await order({ to: 'me' }), await order({ to: 'channel', roomId: room })]
  const look = () => x.w.t.admin`insert into jobs (id, kind, payload, max_attempts) values (gen_random_uuid(), 'data.due', '{}'::jsonb, 1)`
  /** Their time has come. */
  const comes = async () => {
    await x.w.t.admin`update data_schedules set next_at = date_trunc('milliseconds', clock_timestamp()) where id = any(${`{${orders.join(',')}}`}::uuid[])`
    await look()
  }
  const runs = async () => (await x.w.t.admin`select id, state, reason, tries from data_schedule_runs order by created_at`) as Array<{ id: string; state: string; reason: string | null; tries: number }>
  const isOver = (count: number) => async () => { const all = await runs(); return all.length === count && all.every(({ state }) => state !== 'waiting') }
  // how long it takes when nobody is killed
  await spare
  const begun = performance.now()
  await comes()
  await until(isOver(orders.length))
  const takes = performance.now() - begun
  let cut = 0
  for (let round = 0; round < KILLS; round++) {
    const now = await spare
    spare = start()
    await comes()
    await Bun.sleep(next() * takes * 1.1)
    now.kill('SIGKILL')
    await spare
    if ((await runs()).some(({ state }) => state === 'waiting')) cut += 1
    // minutes later: the worker that held it is gone, and so is whoever had its job
    await x.w.t.admin`update data_schedule_runs set held_until = now() - interval '1 second' where held_until is not null`
    await x.w.t.admin`update data_questions set seen_at = seen_at - interval '5 minutes' where state = 'running'`
    await x.w.t.admin`delete from jobs where kind in ('data.by_clock', 'data.due') and status in ('queued', 'running', 'done')`
    await look()
    await until(isOver((round + 2) * orders.length))
  }
  const all = await runs()
  console.info(`[wis-5] ${KILLS} kills within ${Math.round(takes * 1.1)} ms: ${cut} rounds had to be gone on with, ${all.filter(({ tries }) => tries > 1).length} questions were asked again`)
  expect(all.map(({ state, reason }) => ({ state, reason }))).toEqual(Array.from({ length: (KILLS + 1) * orders.length }, () => ({ state: 'sent', reason: null })))
  const counted = async (query: Promise<unknown>) => ((await query) as Array<{ key: string }>).map(({ key }) => key).sort()
  const ofMe = new Set(await counted(x.w.t.admin`select id::text as key from data_schedule_runs where schedule_id = ${orders[0]!}`))
  const ofRoom = await counted(x.w.t.admin`select id::text as key from data_schedule_runs where schedule_id = ${orders[1]!}`)
  expect(await counted(x.w.t.admin`select split_part(dedupe_key, ':', 2) as key from notifications where type = 'data.answer'`)).toEqual([...ofMe].sort())
  expect(((await x.w.t.admin`select count(*)::int as n from email_outbox where template = 'data.answer'`) as Array<{ n: number }>)[0]!.n).toBe(ofMe.size)
  expect(await counted(x.w.t.admin`select split_part(slot, ':', 2) as key from cowork_chat_messages`)).toEqual(ofRoom)
  // each answer stands once in the audit log
  expect((await x.audits(made.id)).filter(({ action }) => action === 'data.answer_sent')).toHaveLength(all.length)
  expect(cut).toBeGreaterThan(KILLS / 4)
}, 30_000 + KILLS * 20_000)
