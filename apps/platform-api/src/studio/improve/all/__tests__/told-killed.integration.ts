/**
 * EVA-8: the real platform-api is killed (`kill -9`) again and again (`KILLS=50`) while it tells people and chats of findings, with the next one already at work beside it. Each person
 * gets the message of the day once, and each message to a chat arrives: one that was on its way goes again, with the same id and the same words. Then the database is away (`AWAY_SECONDS=30`). Needs TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { StudioChatAdded } from '@nexgile/platform-client'
import { spawnOnDb, within } from '../../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../../test/helpers/process.ts'
import { findingsWorld, type FindingsWorld, HOUR_MS, twoAgents } from '../../__tests__/findings-world.ts'
import { FINDINGS_TELL_JOB } from '../digest.ts'

const KILLS = Number(process.env.KILLS ?? 10)
/** In each round of the first half so many people are due, and in each of the second half so many messages to chats. */
const [PEOPLE, SENDS] = [20, 16]
const HALF = Math.ceil(KILLS / 2)
const AWAY_SECONDS = Number(process.env.AWAY_SECONDS ?? 5)
const CHATS = 20
let w: FindingsWorld
let spare: Promise<PlatformProcess>
const got: Array<{ id: string; body: string }> = []
const chat = Bun.serve({
  hostname: '127.0.0.1', port: 0,
  async fetch(request) {
    got.push({ id: request.headers.get('webhook-id')!, body: await request.text() })
    await Bun.sleep(5)
    return new Response(null, { status: 204 })
  },
})
const db = () => w.j.m.w.t.admin
async function start(): Promise<PlatformProcess> {
  const { t } = w.j.m.w
  const process = spawnOnDb(t.url, { NODE_ENV: 'test', PLATFORM_ROLE: 'worker', NEXGILE_TEST_CHATS: `http://127.0.0.1:${chat.port}/` })
  await process.waitForListening()
  return process
}
/** Members who want to hear of all agents once a day, in this hour, and wait for nothing yet. */
const people = (name: string, howMany: number) => db()`
  with people as (insert into users (id, primary_email, email_verified, display_name) select gen_random_uuid(), ${name}::text || '-' || i || '@many.test', true, 'Person ' || i from generate_series(1, ${howMany}) i returning id),
    members as (insert into memberships (org_id, user_id, role) select ${w.org}, id, 'viewer' from people),
    ways as (insert into notification_preferences (user_id, org_id, type, channel, enabled) select id, ${w.org}, 'studio.findings.digest', 'in_app', true from people)
  insert into studio_finding_choices (org_id, user_id, every, at_hour, time_zone, of_all, sent_on, told_until)
    select ${w.org}, id, 'day', ${new Date().getUTCHours()}, 'UTC', true, 'infinity', now() - interval '1 day' from people`
/** What these people got. */
const heard = async (name: string) => (await db()`
  select (select count(*)::int from notifications n where n.user_id = u.id and n.type = 'studio.findings.digest') as notices,
    (select count(*)::int from email_outbox e where e.user_id = u.id and e.template = 'studio.findings.digest') as emails from users u where u.primary_email like ${`${name}-%`}`) as Array<{ notices: number; emails: number }>
/** The same numbers in each run of the test (mulberry32). */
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
  w = await findingsWorld('toldkilled')
  for (const key of ['studio.enabled', 'studio.gaps.qua']) {
    await db()`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  }
  // the programs have the time of now, and what they tell of happened an hour ago
  w.j.m.w.clock.now = Date.now() - HOUR_MS
  await w.runtime.news()
  w.project = await w.j.project(twoAgents())
  for (let at = 0; at < CHATS; at++) {
    StudioChatAdded.parse(await w.j.ok(w.A.owner, 'POST', '/findings/chats', { kind: 'webhook', address: `https://chat-${at}.example.test/`, name: `Chat ${at}`, tells: ['critical'] }, 201))
  }
  while (((await db()`select count(*)::int as n from studio_finding_sends`)[0] as { n: number }).n < HALF * SENDS) {
    await w.look([w.group(`A tool that it may not use, ${crypto.randomUUID()}`, [2], {}, { kind: 'tool', worst: 'critical' })])
    w.j.m.w.clock.now += 1_000
  }
  await db()`update studio_finding_sends set next_at = 'infinity'`
  await people('told', HALF * PEOPLE)
  spare = start()
  await spare
}, 180_000)
afterAll(async () => {
  ;(await spare?.catch(() => null))?.kill('SIGKILL')
  chat.stop(true)
  await w?.close()
})

/** How many people and messages are not done yet, of those that are due. */
const left = async (): Promise<number> => ((await db()`
  select (select count(*) from studio_finding_choices where sent_on is null)::int + (select count(*) from studio_finding_sends where next_at < 'infinity')::int as n`)[0] as { n: number }).n
const due = () => db()`insert into jobs (id, kind, payload, max_attempts) values (gen_random_uuid(), ${FINDINGS_TELL_JOB}, '{}'::jsonb, 1)`

/** Everything that is due is done. One job sends at most 200 messages, so it begins again, as it does every few minutes. */
async function isDone(): Promise<void> {
  for (let again = 0; again < 6 && (await left()) > 0; again++) {
    await due()
    await within(15_000, async () => (await left()) === 0, 200)
  }
  expect(await left()).toBe(0)
}

test(`${KILLS} kills: everybody hears once a day, and no message to a chat is lost`, async () => {
  const next = numbers(2193)
  let cut = 0
  for (let round = 0; round < KILLS; round++) {
    const now = await spare
    spare = start()
    if (round < HALF) await db()`update studio_finding_choices set sent_on = null where user_id in (select user_id from studio_finding_choices where sent_on = 'infinity' order by user_id limit ${PEOPLE})`
    else {
      if (round === HALF) await isDone()
      await db()`update studio_finding_sends set next_at = now() where id in (select id from studio_finding_sends where next_at = 'infinity' order by id limit ${SENDS})`
    }
    const all = await left()
    await due()
    // it has begun, and has not ended
    await within(5_000, async () => (await left()) < all, 1)
    await Bun.sleep(next() * (round < HALF ? 120 : 30))
    now.kill('SIGKILL')
    await now.exited
    if ((await left()) > 0) cut++
  }
  console.info(`[findings] ${cut} of ${KILLS} kills came in the middle`)
  expect(cut).toBeGreaterThan(KILLS * 0.4)

  // what was on its way when a program was killed is due again after two minutes
  await db()`update studio_finding_sends set next_at = now() where next_at is not null`
  await isDone()

  const told = await heard('told')
  expect(told).toHaveLength(HALF * PEOPLE)
  expect(told.filter(({ notices, emails }) => notices !== 1 || emails !== 1)).toEqual([])

  const sends = (await db()`select id, sent_at is not null as "isSent", problem from studio_finding_sends`) as Array<{ id: string; isSent: boolean; problem: string | null }>
  expect(sends.length).toBeGreaterThanOrEqual(HALF * SENDS)
  expect(sends.filter(({ isSent, problem }) => !isSent || problem !== null)).toEqual([])
  const byId = Map.groupBy(got, ({ id }) => id)
  expect([...byId.keys()].sort()).toEqual(sends.map(({ id }) => id).sort())
  for (const [id, those] of byId) expect([id, new Set(those.map(({ body }) => body)).size]).toEqual([id, 1])
  console.info(`[findings] messages to chats that went out twice with one id: ${got.length - byId.size} of ${byId.size}`)
}, 900_000)

test(`the database is away for ${AWAY_SECONDS} seconds in the middle: everybody hears once, and the program goes on by itself`, async () => {
  await people('away', 60)
  // a pool of its own, in another database, because this one lets nobody in
  const outside = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
  const name = new URL(w.j.m.w.t.url).pathname.slice(1)
  try {
    await db()`update studio_finding_choices set sent_on = null where sent_on = 'infinity'`
    const all = await left()
    await due()
    await within(5_000, async () => (await left()) < all, 1)
    await outside.unsafe(`alter database "${name}" with allow_connections false`)
    await outside`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${name}`
    await Bun.sleep(AWAY_SECONDS * 1000)
  } finally {
    await outside.unsafe(`alter database "${name}" with allow_connections true`)
    await outside.end()
  }
  // the connections of this test were cut too
  await within(30_000, () => left().then(() => true, () => false), 200)
  expect(await left()).toBeGreaterThan(0)
  await isDone()
  expect((await spare).proc.exitCode).toBeNull()
  const told = await heard('away')
  expect(told).toHaveLength(60)
  expect(told.filter(({ notices, emails }) => notices !== 1 || emails !== 1)).toEqual([])
}, 180_000)
