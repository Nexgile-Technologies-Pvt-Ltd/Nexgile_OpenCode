/**
 * USE-6 (#2470): the platform is killed while it looks at watched numbers. The platform is the real program (`main()`), it gets SIGKILL after a moment that is another one in each round, and
 * the next one goes on. Afterwards each fall was told once: none is lost and none came twice, in the app, by email, in a channel, and to the task that waits for it.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { NumberWatch } from '@nexgile/platform-client'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { type TriggersWorld, triggersWorld } from '../../../cowork/task-triggers/__tests__/triggers-world.ts'
import { type WatchedWorld, watchedWorld } from './watched-world.ts'

/** `KILLS=30` for the long run: about four minutes. Several beside each other: another `KILLS_FROM` for each. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 6)))

let m: WatchedWorld
let t: TriggersWorld
let one: NumberWatch
let ws: string
let spare: Promise<PlatformProcess>
const [program, room] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
const start = async (): Promise<PlatformProcess> => {
  const process = spawnOnDb(m.x.w.t.url, { PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: HERE.join(',') })
  await process.waitForListening(60_000)
  return process
}
const until = async (what: () => Promise<boolean>, ms = 30_000): Promise<void> => {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await what()) return
  const [looks, jobs] = [await m.sql`select state, message, tries, held_until, next_try_at from company_map_number_looks where state <> 'told'`, await m.sql`select kind, status, attempts, last_error from jobs where kind like 'company_map.number%' or kind like 'cowork.task_numbers'`]
  throw new Error(`It did not come about: ${JSON.stringify({ looks, jobs })}`)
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
  m = await watchedWorld()
  t = await triggersWorld('killed', { on: { w: m.x.w, c: m.x.c, deps: { flags: m.x.w.deps.flags } } })
  // the programs have the time of now
  await m.to(new Date().toISOString())
  for (const key of ['cloud.chat_programs', 'cloud.start_outside']) await m.flag(key, true)
  // a program without a sign-in: what is to be said stands there and is not sent
  await m.sql`insert into cowork_chat_programs (id, org_id, kind, outside_id, name, paused_at, created_at, updated_at) values (${program}, ${m.x.A}, 'slack', 'T1', 'Made-up chat', now(), now(), now())`
  await m.sql`insert into cowork_chat_rooms (id, org_id, program_id, outside_id, name, created_at, updated_at) values (${room}, ${m.x.A}, ${program}, 'C1', 'numbers', now(), now())`
  await m.erpShop.admin.query(`insert into sales.deliveries (done_on, state, pieces) select current_date - n % 20, 'late', 1 from generate_series(1, 2000000) n`)
  one = await m.watch({ days: null, quietDays: 1, people: [m.admin.userId], rooms: [room] }, m.owner)
  ws = await t.tasks()
  await t.add(ws, 't1', { type: 'number_watched', watchId: one.id }, m.owner)
  spare = start()
  await spare
}, 180_000)
afterAll(async () => {
  ;(await spare?.catch(() => null))?.kill('SIGKILL')
  await t?.close()
  await m?.close()
}, 60_000)

test(`${KILLS} kills while it looks: each fall is told once to each of them, none is lost`, async () => {
  const next = numbers(Number(process.env.KILLS_FROM ?? 2470))
  const tick = () => m.sql`insert into jobs (id, kind, payload, max_attempts) values (gen_random_uuid(), 'company_map.number_due', '{}'::jsonb, 1)`
  /** Its time has come, and what was told last is long ago. */
  const comes = async () => {
    await m.sql`update company_map_number_watches set next_at = date_trunc('milliseconds', clock_timestamp()), told_due = told_due - interval '3 days' where id = ${one.id}`
    // ten starts of one watch within an hour are a loop for the task (AUT-3), and here a day goes by between two of them
    await m.sql`update cowork_task_messages set received_at = received_at - interval '1 day' where workspace_id = ${ws}`
    await tick()
  }
  const looks = async () => (await m.sql`select id, state, tries from company_map_number_looks order by created_at`) as unknown as Array<{ id: string; state: string; tries: number }>
  const starts = async () => ((await m.sql`select count(*)::int as n from cowork_task_messages where workspace_id = ${ws}`) as unknown as Array<{ n: number }>)[0]!.n
  const isOver = (count: number) => async () => { const all = await looks(); return all.length === count && all.every(({ state }) => state !== 'waiting') && (await starts()) >= count }
  // how long it takes when nobody is killed. The very first one is slower, and with its time most kills would come when all is over
  await spare
  let takes = 0
  for (const count of [1, 2]) {
    const begun = performance.now()
    await comes()
    await until(isOver(count))
    takes = performance.now() - begun
  }
  let [cut, rounds] = [0, 0]
  // on a machine that is busy many kills come when all is over: it goes on until enough of them came in the middle
  for (let round = 0; round < KILLS || (cut <= KILLS / 4 && round < KILLS * 4); round++) {
    rounds += 1
    const now = await spare
    spare = start()
    await comes()
    await Bun.sleep(next() * takes * 1.1)
    now.kill('SIGKILL')
    // at once: the next program takes up what it finds as soon as it runs
    if (!(await isOver(round + 3)())) cut += 1
    await spare
    // minutes later: the worker that held it is gone, and so is whoever had its job
    await m.sql`update company_map_number_looks set held_until = now() - interval '1 second' where held_until is not null`
    await m.sql`update data_questions set seen_at = seen_at - interval '5 minutes' where state = 'running'`
    await m.sql`delete from jobs where kind in ('company_map.number_due', 'company_map.number_look') and status in ('queued', 'running', 'done')`
    await m.sql`update jobs set status = 'queued', locked_until = null, locked_by = null where kind = 'cowork.task_numbers' and status = 'running'`
    await tick()
    await until(isOver(round + 3))
  }
  const all = await looks()
  console.info(`[use-6] ${rounds} kills within ${Math.round(takes * 1.1)} ms: ${cut} rounds had to be gone on with, ${all.filter(({ tries }) => tries > 1).length} numbers were asked again`)
  expect(all.map(({ state }) => state)).toEqual(Array.from({ length: rounds + 2 }, () => 'told'))
  const ids = all.map(({ id }) => id).sort()
  const keys = async (query: Promise<unknown>) => ((await query) as Array<{ key: string }>).map(({ key }) => key).sort()
  for (const who of [m.owner, m.admin]) expect(await keys(m.sql`select split_part(dedupe_key, ':', 2) as key from notifications where type = 'company_map.number_told' and user_id = ${who.userId}`)).toEqual(ids)
  expect(((await m.sql`select count(*)::int as n from email_outbox where template = 'company_map.number_told'`) as unknown as Array<{ n: number }>)[0]!.n).toBe(2 * ids.length)
  expect(await keys(m.sql`select split_part(slot, ':', 2) as key from cowork_chat_messages`)).toEqual(ids)
  expect(await starts()).toBe(ids.length)
  // each fall stands once in the audit log
  expect((await m.audits()).filter(({ action }) => action === 'company_map.watch_told')).toHaveLength(ids.length)
  expect(cut).toBeGreaterThan(KILLS / 4)
}, 30_000 + KILLS * 60_000)
