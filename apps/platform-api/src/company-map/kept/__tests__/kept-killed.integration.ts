/**
 * USE-3 (#2467): the platform is killed while it asks a page over two sources by the clock. The platform is the real program (`main()`), it gets SIGKILL after a moment that is another one in each
 * round, and the next one goes on. Afterwards every time was said once and whole, in the app, by email and in a channel; and what changed in the map in the middle of it was said once in each place.
 * The same after the platform's own database was away in the middle.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { SQL } from 'bun'
import type { DataPage } from '@nexgile/platform-client'
import { comesAbout, numbersFrom } from '../../../../test/helpers/kills.ts'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { type AcrossWorld, acrossWorld, euros, INVOICES } from '../../across/__tests__/across-world.ts'
import { LOOK } from './kept-world.ts'

/** `KILLS=30` for the long run. Several beside each other: another `KILLS_FROM` for each. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 6)))
/** `AWAY=30` for the long run. */
const AWAY_SECONDS = Math.min(60, Math.max(1, Number(process.env.AWAY ?? 3)))
/** The region stands in the CRM and the invoices in the ERP. */
const QUESTION = `SELECT turnover FROM customer WHERE region IN ('North', 'South''s') AND during('2026')`
const whole = (times = 1): string => euros(INVOICES.reduce((sum, { cents }) => sum + cents, 0) * times)

let a: AcrossWorld
let page: DataPage
let spare: Promise<PlatformProcess>
const [program, room] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
const started = new Set<PlatformProcess>()
const start = async (): Promise<PlatformProcess> => {
  const one = spawnOnDb(a.x.w.t.url, { PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: HERE.join(',') })
  started.add(one)
  await one.waitForListening(60_000)
  return one
}
const until = async (what: () => Promise<boolean>): Promise<void> => {
  if (await comesAbout(what, 40_000)) return
  const [runs, jobs] = [await a.sql`select state, reason, message, tries, held_until, next_try_at from data_schedule_runs where state <> 'sent'`, await a.sql`select kind, status, attempts, last_error from jobs where kind like 'data.%'`]
  const asked = await a.sql`select state, reason, asked_at, seen_at from data_questions where state not in ('ok') union all select 'across ' || state, reason, asked_at, seen_at from data_questions_across where state not in ('ok')`
  throw new Error(`It did not come about: ${JSON.stringify({ now: new Date(), runs, jobs, asked })}`)
}

beforeAll(async () => {
  a = await acrossWorld()
  // the programs have the time of now
  a.x.w.clock.now = Date.now()
  await a.sql`insert into feature_flags (key, rules, updated_at, updated_by) select key, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test' from unnest(array['cloud.chat_programs', 'cloud.start_outside']) as f(key) on conflict (key) do update set rules = excluded.rules`
  await a.x.w.deps.flags.refresh()
  // each source needs a moment for its rows, so that there is something to cut
  for (const shop of [a.crmShop, a.erpShop]) await shop.admin.query(`create or replace function sales.waits() returns boolean language plpgsql volatile security definer as $$ begin perform pg_sleep(0.0003); return true; end $$`)
  // a program without a sign-in: what is to be said stands there and is not sent
  await a.sql`insert into cowork_chat_programs (id, org_id, kind, outside_id, name, paused_at, created_at, updated_at) values (${program}, ${a.x.A}, 'slack', 'T1', 'Made-up chat', now(), now(), now())`
  await a.sql`insert into cowork_chat_rooms (id, org_id, program_id, outside_id, name, created_at, updated_at) values (${room}, ${a.x.A}, ${program}, 'C1', 'numbers', now(), now())`
  // the text goes away once the program of the chats is done with it, and this test wants to read what was said
  await a.sql.unsafe(`create table said (slot text, text text);
    create function keep_said() returns trigger language plpgsql security definer set search_path = public as $$ begin insert into said values (new.slot, new.content->>'text'); return new; end $$;
    create trigger keep_said after insert on cowork_chat_messages for each row execute function keep_said()`)
  const { question } = await a.ask(QUESTION)
  page = (await a.x.call(a.editor, 'POST', `/api/v1/orgs/${a.x.A}/data-pages`, { id: Bun.randomUUIDv7(), title: 'Turnover', look: LOOK, asked: question.id, checked: null }, 200)).page
  spare = start()
  await spare
}, 180_000)
afterAll(async () => {
  await spare?.catch(() => null)
  for (const one of started) one.kill('SIGKILL')
  await a?.close()
}, 60_000)

const order = async (goesTo: object): Promise<string> => {
  const id = Bun.randomUUIDv7()
  await a.x.call(a.editor, 'POST', `/api/v1/orgs/${a.x.A}/data-pages/${page.id}/schedules`, { id, when: { days: [1] }, time: '08:00', timeZone: 'UTC', goesTo, whenAway: 'later' }, 201)
  return id
}
/** The clock looks for what is due. */
const look = () => a.sql`insert into jobs (id, kind, payload, max_attempts) values (gen_random_uuid(), 'data.due', '{}'::jsonb, 1)`
/** Their time has come. */
const come = async (orders: readonly string[]) => {
  await a.sql`update data_schedules set next_at = date_trunc('milliseconds', clock_timestamp()) where id = any(${`{${orders.join(',')}}`}::uuid[])`
  await look()
}
/** Minutes later: the worker that held them is gone, and so is whoever had its job, and the places that it had at the sources are free again. */
const minutesLater = async () => {
  await a.sql`update data_schedule_runs set held_until = now() - interval '1 second' where held_until is not null`
  for (const table of ['data_questions', 'data_questions_across']) await a.sql.unsafe(`update ${table} set seen_at = seen_at - interval '5 minutes' where state = 'running'`)
  await a.sql`update data_turns set seen_at = seen_at - interval '5 minutes', took_at = took_at - interval '5 minutes'`
  await a.x.halfAMinute()
  await a.sql`delete from jobs where kind in ('data.by_clock', 'data.due') and status in ('queued', 'running', 'done')`
  await look()
}

test(`${KILLS} kills while a page over two sources is asked by the clock: each time is answered once in each place, with the whole number`, async () => {
  const next = numbersFrom(Number(process.env.KILLS_FROM ?? 2467))
  const orders = [await order({ to: 'me' }), await order({ to: 'channel', roomId: room })]
  const comes = () => come(orders)
  const runs = async () => (await a.sql`select id, state, reason, tries from data_schedule_runs order by created_at`) as unknown as Array<{ id: string; state: string; reason: string | null; tries: number }>
  const isOver = (count: number) => async () => { const all = await runs(); return all.length === count && all.every(({ state }) => state !== 'waiting') }
  // how long it takes when nobody is killed
  await spare
  const begun = performance.now()
  await comes()
  await until(isOver(orders.length))
  const takes = performance.now() - begun
  const changesAfter = Math.floor(KILLS / 2)
  let cut = 0
  for (let round = 0; round < KILLS; round++) {
    if (round === changesAfter) {
      a.x.w.clock.now = Date.now()
      await a.change('number/turnover', { formula: 'sum(amount) * 2' })
    }
    const now = await spare
    spare = start()
    await comes()
    await Bun.sleep(next() * takes * 1.1)
    now.kill('SIGKILL')
    await spare
    if ((await runs()).some(({ state }) => state === 'waiting')) cut += 1
    await minutesLater()
    await until(isOver((round + 2) * orders.length))
  }
  const all = await runs()
  console.info(`[use-3] ${KILLS} kills within ${Math.round(takes * 1.1)} ms: ${cut} rounds had to be gone on with, ${all.filter(({ tries }) => tries > 1).length} questions were asked again`)
  expect(all.map(({ state, reason }) => ({ state, reason }))).toEqual(Array.from({ length: (KILLS + 1) * orders.length }, () => ({ state: 'sent', reason: null })))
  const rows = async <T>(query: PromiseLike<unknown>): Promise<T[]> => [...((await query) as T[])]
  const ofOrder = async (id: string) => (await rows<{ key: string }>(a.sql`select id::text as key from data_schedule_runs where schedule_id = ${id} order by due_at`)).map(({ key }) => key)
  const [mine, ofRoom] = [await ofOrder(orders[0]!), await ofOrder(orders[1]!)]

  // once for each time, and whole: the number of before the change, and then the one of after it
  const told = await rows<{ key: string; payload: { card?: { value: string }; changes?: unknown[] } }>(a.sql`select split_part(dedupe_key, ':', 2) as key, payload from notifications where type = 'data.answer'`)
  expect(told.map(({ key }) => key).toSorted()).toEqual(mine.toSorted())
  const inOrder = mine.map((key) => JSON.stringify(told.find((one) => one.key === key)!.payload))
  const isRight = (text: string, round: number, all: number) => text.includes(`"${whole(round > changesAfter ? 2 : 1)}"`) && all === KILLS + 1
  expect(inOrder.map((text, round) => isRight(text, round, inOrder.length))).toEqual(mine.map(() => true))
  expect((await rows<{ n: number }>(a.sql`select count(*)::int as n from email_outbox where template = 'data.answer'`))[0]!.n).toBe(mine.length)
  const said = await rows<{ key: string; text: string }>(a.sql`select split_part(slot, ':', 2) as key, text from said`)
  expect(said.map(({ key }) => key).toSorted()).toEqual(ofRoom.toSorted())

  // what changed is said with the first number that it is in, and not again
  expect(told.filter(({ payload }) => (payload.changes ?? []).length > 0).map(({ key }) => key)).toEqual([mine[changesAfter + 1]!])
  expect(said.filter(({ text }) => /changed in/.test(text)).map(({ key }) => key)).toEqual([ofRoom[changesAfter + 1]!])

  // each answer stands once in the audit log, and no question is left that nobody works on
  expect((await rows<{ n: number }>(a.sql`select count(*)::int as n from audit_events where action = 'data.answer_sent'`))[0]!.n).toBe(all.length)
  expect(cut).toBeGreaterThan(KILLS / 4)
}, 60_000 + KILLS * 30_000)

test(`the database of the platform is away for ${AWAY_SECONDS} seconds while the page is asked: it is answered once, and the program goes on`, async () => {
  await spare
  const id = await order({ to: 'me' })
  const mine = async () => [...((await a.sql`select id, state, held_by as holder from data_schedule_runs where schedule_id = ${id}`) as unknown as Array<{ id: string; state: string; holder: string | null }>)]
  // in another database, because this one lets nobody in
  const outside = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
  const name = new URL(a.x.w.t.url).pathname.slice(1)
  try {
    await come([id])
    await until(async () => (await mine()).some(({ holder }) => holder !== null))
    await outside.unsafe(`alter database "${name}" with allow_connections false`)
    await outside`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${name}`
    await Bun.sleep(AWAY_SECONDS * 1_000)
  } finally {
    await outside.unsafe(`alter database "${name}" with allow_connections true`)
    await outside.end()
  }
  // the connections of this test were cut too
  expect(await comesAbout(() => mine().then(() => true, () => false), 30_000)).toBe(true)
  if ((await mine())[0]!.state === 'waiting') await minutesLater()
  await until(async () => (await mine())[0]!.state !== 'waiting')
  expect((await spare).proc.exitCode).toBeNull()
  const [run, ...more] = await mine()
  expect([run!.state, more]).toEqual(['sent', []])
  const [{ n }] = (await a.sql`select count(*)::int as n from notifications where type = 'data.answer' and dedupe_key like ${`data:${run!.id}:%`}`) as unknown as [{ n: number }]
  expect(n).toBe(1)
}, 120_000 + AWAY_SECONDS * 1_000)
