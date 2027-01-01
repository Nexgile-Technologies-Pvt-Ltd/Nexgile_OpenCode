/**
 * ACR-9 (#2464): a copy of the platform dies while it has places at a source. It is the real program (`main()`), which gets SIGKILL after a moment that is another one in each round, while people
 * ask it and the copy beside it. The source goes on with what it was asked, so those places stay taken until that is over, and it never has more questions than its budget. Nothing is asked
 * twice, and each question has one end and one entry in the audit log. `KILLS=30` for the long run.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { DataConnection } from '@nexgile/platform-client'
import { spawnOnDb } from '../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../test/helpers/process.ts'
import { addMember, type Person } from '../../../test/helpers/two-orgs.ts'
import { csrfTokenFor, randomToken, sha256 } from '../../modules/identity/tokens.ts'
import { ask } from '../ask.ts'
import { MAP_FLAG } from '../env.ts'
import { type DataWorld, dataWorld, HERE, openShop } from './data-world.ts'

const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 4)))
const PLACES = 3
const NAP = 'select n from sales.nap'
const LONG_NAP = 'select n from sales.long_nap'

let x: DataWorld
let shop: Awaited<ReturnType<typeof openShop>>
let made: DataConnection
let spare: Promise<PlatformProcess>
const people: Array<Person & { headers: Record<string, string> }> = []

const start = async (): Promise<PlatformProcess> => {
  const process = spawnOnDb(x.w.t.url, { PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: HERE.join(',') })
  await process.waitForListening(60_000)
  return process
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
const until = async (what: () => Promise<boolean>, ms = 20_000): Promise<number> => {
  const begun = Date.now()
  for (; Date.now() < begun + ms; await Bun.sleep(25)) if (await what()) return Date.now() - begun
  throw new Error('it did not come about')
}
const running = async (): Promise<number> => Number((await shop.admin.query(`select count(*) from pg_stat_activity where state = 'active' and usename = $1`, [shop.reader])).rows[0].count)
const held = async (): Promise<number> => ((await x.w.t.admin`select count(*)::int as n from data_turns where connection_id = ${made.id} and took_at is not null`) as Array<{ n: number }>)[0]!.n
/** Watches the source until `stop` is called, which answers the most that ran there at the same time. */
function watching(): () => Promise<number> {
  let [most, isOver] = [0, false]
  const looks = (async () => { for (; !isOver; await Bun.sleep(5)) most = Math.max(most, await running()) })()
  return async () => { isOver = true; await looks; return most }
}
/** What the browser of this person sends to the program. Null: the program was killed before it answered. */
async function askProgram(to: PlatformProcess, who: (typeof people)[number], id: string, statement: string): Promise<string | null> {
  const { publicPort } = await to.waitForListening()
  try {
    const response = await fetch(`http://127.0.0.1:${publicPort}${x.at(made.id)}/questions`, { method: 'POST', body: JSON.stringify({ id, title: 'Killed', statement }), headers: who.headers })
    const said = (await response.json()) as { question: { state: string } }
    if (response.status !== 200) throw new Error(JSON.stringify(said))
    return said.question.state
  } catch (error) {
    if (to.proc.exitCode === null && to.proc.signalCode === null && !(error instanceof TypeError) && (error as { code?: string }).code === undefined) throw error
    return null
  }
}
const askHere = async (who: Person, id: string, statement: string): Promise<string> =>
  (await ask(x.env, { orgId: x.A, connectionId: made.id, questionId: id, userId: who.userId, manages: false, workspaceId: null, sessionId: null, title: 'Here', statement }, new AbortController().signal)).question.state

beforeAll(async () => {
  ;[x, shop] = await Promise.all([dataWorld(), openShop()])
  // the programs have the time of now
  x.w.clock.now = Date.now()
  await shop.admin.query(`create view sales.nap as select 1 as n from pg_sleep(0.4); create view sales.long_nap as select 1 as n from pg_sleep(4); grant select on sales.nap, sales.long_nap to ${shop.reader}`)
  await x.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${MAP_FLAG}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  await x.w.deps.flags.refresh()
  made = await x.connected(shop.body(), { seen: { schemas: ['sales'], tables: [] }, limits: { seconds: 10, rows: 10, bytes: 1e14, personDayBytes: 1e14, asksWithoutEstimate: true }, budget: { atOnce: PLACES, hourMinutes: null, peopleOnly: null } })
  const [now, later] = [new Date(), new Date(Date.now() + 86_400_000)]
  for (let n = 0; n < 8; n++) {
    const who = await x.w.signIn(`killed-${n}@a.test`)
    await addMember(x.w, x.A, who, 'editor')
    const token = randomToken()
    await x.w.t.admin`
      insert into user_sessions (id, user_id, token_hash, csrf_token_hash, created_at, last_seen_at, idle_expires_at, absolute_expires_at, authenticated_at)
      values (${Bun.randomUUIDv7()}, ${who.userId}, ${Buffer.from(sha256(token))}, ${Buffer.from(sha256(csrfTokenFor(token)))}, ${now}, ${now}, ${later}, ${later}, ${now})`
    people.push({ ...who, headers: { cookie: `nexgile_session=${token}`, 'x-csrf-token': csrfTokenFor(token), 'content-type': 'application/json', origin: 'http://localhost:8080' } })
  }
  spare = start()
  const { publicPort } = await (await spare).waitForListening()
  for (const { userId, headers } of people) {
    const { required } = (await (await fetch(`http://127.0.0.1:${publicPort}/api/v1/legal/required`, { headers })).json()) as { required: Array<{ document: string; version: string }> }
    for (const { document, version } of required) await x.w.t.admin`insert into legal_acceptances (user_id, document, version, accepted_at) values (${userId}, ${document}, ${version}, ${now})`
  }
}, 120_000)
afterAll(async () => {
  ;(await spare?.catch(() => null))?.kill('SIGKILL')
  await x?.close()
  await shop?.close()
}, 60_000)

/** Two minutes later the questions of a dead copy have their end. Until then they count for whoever asked them, who has three at once. */
async function lostOnesEnd(): Promise<void> {
  x.w.clock.now = Date.now()
  await x.w.t.admin`update data_questions set seen_at = seen_at - interval '5 minutes' where state = 'running'`
  await x.due()
}

test('a copy that dies with all three places: nobody new comes while the source goes on with them, and everybody who waits is answered afterwards', async () => {
  const program = await spare
  spare = start()
  const lost = people.slice(0, 3).map((who) => ({ who, id: Bun.randomUUIDv7() }))
  const answers = lost.map(({ who, id }) => askProgram(program, who, id, LONG_NAP))
  await until(async () => (await running()) === 3)
  const watch = watching()
  const begun = Date.now()
  const waits = people.slice(3, 8).map((who) => askHere(who, Bun.randomUUIDv7(), NAP))
  program.kill('SIGKILL')
  expect(await Promise.all(answers)).toEqual([null, null, null])
  await Bun.sleep(1_500)
  expect([await running(), await held()]).toEqual([3, 3])
  expect(await Promise.all(waits)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok'])
  const waited = Date.now() - begun
  console.log(`three places of a dead copy: free again after ${waited} ms`)
  // as long as the source can go on with them, which is half a minute at least, and not for ever
  expect(waited).toBeGreaterThan(20_000)
  expect(waited).toBeLessThan(45_000)
  expect(await watch()).toBe(3)
}, 90_000)

test(`${KILLS} kills at a random moment: never more than ${PLACES} at once, nothing twice, nothing lost`, async () => {
  const next = numbers(2464)
  const ids: string[] = []
  const most: number[] = []
  const ended = { program: 0, here: 0 }
  for (let round = 0; round < KILLS; round++) {
    const program = await spare
    spare = start()
    const watch = watching()
    const oneMore = (): string => { const id = Bun.randomUUIDv7(); ids.push(id); return id }
    const there = people.slice(0, 5).map((who) => ({ who, id: oneMore() })).map(({ who, id }) => ({ who, id, state: askProgram(program, who, id, NAP) }))
    const here = people.slice(3, 8).map((who) => askHere(who, oneMore(), NAP))
    await Bun.sleep(next() * 3_000)
    program.kill('SIGKILL')
    // whoever got no answer sends the same question to the copy that is left: it is not asked a second time
    for (const { who, id, state } of there) {
      const first = await state
      if (first === 'ok') ended.program++
      expect([null, 'ok']).toContain(first)
      const again = await askHere(who, id, NAP)
      expect(first === 'ok' ? ['ok'] : ['ok', 'running']).toContain(again)
    }
    for (const state of await Promise.all(here)) expect(state).toBe('ok')
    ended.here += here.length
    most.push(await watch())
    // what the dead copy had at the source is over by now: half a minute goes by at once
    await until(async () => (await running()) === 0)
    await x.w.t.admin`update data_turns set seen_at = seen_at - interval '40 seconds' where connection_id = ${made.id}`
    await lostOnesEnd()
  }
  console.log(`${KILLS} kills: ${ended.program} answers of the program before it died, ${ended.here} of the copy beside it, at most ${Math.max(...most)} of ${PLACES} at the same time`)
  expect(Math.max(...most)).toBeLessThanOrEqual(PLACES)
  const rows = (await x.w.t.admin`
    select q.state, q.reason, count(a.id)::int as told from data_questions q left join audit_events a on a.details->>'question' = q.id::text and a.action = 'data.asked'
    where q.id = any(${`{${ids.join(',')}}`}::uuid[]) group by q.id, q.state, q.reason`) as Array<{ state: string; reason: string | null; told: number }>
  expect(rows.filter(({ told }) => told !== 1)).toEqual([])
  expect(new Set(rows.map(({ state, reason }) => `${state} ${reason ?? ''}`.trim()))).toEqual(new Set(rows.some(({ state }) => state === 'stopped') ? ['ok', 'stopped connection_lost'] : ['ok']))
  // one that the program never heard of stands nowhere, and was asked by the copy beside it instead
  expect(rows).toHaveLength(ids.length)
}, 60_000 + KILLS * 40_000)
