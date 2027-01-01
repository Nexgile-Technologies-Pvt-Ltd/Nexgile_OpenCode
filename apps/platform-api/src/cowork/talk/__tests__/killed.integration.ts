/**
 * EVR-4 (#2398): the platform is killed while somebody who talks with the agent said yes to a task. The platform is the real program (`main()`) on a database that
 * keeps what it wrote. It gets SIGKILL after a moment that is another one in each round; the page then sends the same yes again, as its button **Try again** does.
 * Afterwards every task is there, each one once, with one entry in the audit log, and the talk went on with its minutes. What a runner that is killed does with a message is in
 * `apps/web/e2e/talk-runner.e2e.ts`.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { TalkCall, TalkDone } from '@nexgile/platform-client'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { threadsWorld, type ThreadsWorld } from '../../../../test/helpers/threads-world.ts'
import { csrfTokenFor, randomToken, sha256 } from '../../../modules/identity/tokens.ts'

/** `KILLS=30` for the long run. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 8)))
const token = randomToken()
const HEADERS = { cookie: `nexgile_session=${token}`, 'x-csrf-token': csrfTokenFor(token), 'content-type': 'application/json', origin: 'http://localhost:8080' }

let T: ThreadsWorld
let spare: Promise<PlatformProcess>
const start = async (): Promise<PlatformProcess> => {
  // More tasks than one person may start in an hour
  const process = spawnOnDb(T.w.t.url, { HND_CLOUD_RUNS_PER_PERSON_PER_HOUR: '500' })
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
/** Null: the program was killed before it answered. */
async function post(to: PlatformProcess, path: string, body: object): Promise<unknown> {
  const { publicPort } = await to.waitForListening()
  const isKilled = () => to.proc.exitCode !== null || to.proc.signalCode !== null
  let response: Response
  let said: unknown
  try {
    response = await fetch(`http://127.0.0.1:${publicPort}/api/v1/orgs/${T.A}/talk/calls${path}`, { method: 'POST', body: JSON.stringify(body), headers: HEADERS })
    said = await response.json()
  } catch {
    return null
  }
  if (response.status !== 200 && !isKilled()) throw new Error(JSON.stringify(said))
  return response.status === 200 ? said : null
}

beforeAll(async () => {
  T = await threadsWorld('talk-killed')
  // the programs have the time of now
  T.w.clock.now = Date.now()
  const { dana } = T.P
  for (const key of ['cloud.voice_talk', 'cloud.handoff', 'cloud.start_outside', 'cloud.workspace.create']) {
    await T.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
  }
  const [now, later] = [new Date(), new Date(Date.now() + 86_400_000)]
  await T.w.t.admin`
    insert into user_sessions (id, user_id, token_hash, csrf_token_hash, created_at, last_seen_at, idle_expires_at, absolute_expires_at, authenticated_at)
    values (${Bun.randomUUIDv7()}, ${dana.userId}, ${Buffer.from(sha256(token))}, ${Buffer.from(sha256(csrfTokenFor(token)))}, ${now}, ${now}, ${later}, ${later}, ${now})`
  spare = start()
  const { publicPort } = await (await spare).waitForListening()
  const { required } = (await (await fetch(`http://127.0.0.1:${publicPort}/api/v1/legal/required`, { headers: HEADERS })).json()) as { required: Array<{ document: string; version: number }> }
  for (const { document, version } of required) await T.w.t.admin`insert into legal_acceptances (user_id, document, version, accepted_at) values (${dana.userId}, ${document}, ${version}, now()) on conflict do nothing`
}, 120_000)
afterAll(async () => {
  ;(await spare?.catch(() => null))?.kill('SIGKILL')
  await T?.close()
}, 60_000)

test(`${KILLS} kills in the middle of a yes: each task is begun once, stands once in the audit log, and the talk goes on`, async () => {
  const next = numbers(2398)
  const talk = crypto.randomUUID()
  TalkCall.parse(await post(await spare, '', { id: talk }))
  const task = (n: number) => ({ id: crypto.randomUUID(), yes: 'voice', deed: { do: 'start', repositoryId: T.repos.app.id, task: `Write the tests for part ${n}` } })
  const begun = performance.now()
  const whole = TalkDone.parse(await post(await spare, `/${talk}/deeds`, task(0)))
  const takes = Math.max(40, performance.now() - begun)
  const ids = [whole.thread!.id]
  let cut = 0
  for (let round = 1; round <= KILLS; round++) {
    const now = await spare
    spare = start()
    const yes = task(round)
    const answer = post(now, `/${talk}/deeds`, yes)
    await Bun.sleep(next() * takes * 1.2)
    now.kill('SIGKILL')
    const first = await answer
    if (!first) cut += 1
    // The page has the same yes still, and sends it again until there is an answer
    const again = TalkDone.parse(await post(await spare, `/${talk}/deeds`, yes))
    expect(again.result).toBe('taken')
    if (first) expect(TalkDone.parse(first).thread!.id).toBe(again.thread!.id)
    ids.push(again.thread!.id)
    expect(TalkCall.parse(await post(await spare, `/${talk}/beat`, { isOver: false })).state).toBe('on')
  }
  console.info(`[evr-4] ${KILLS} kills within ${Math.round(takes * 1.2)} ms: ${cut} answers were cut`)
  expect(cut).toBeGreaterThan(0)
  expect(new Set(ids).size).toBe(KILLS + 1)
  const threads = (await T.w.t.admin`select id, title from cowork_threads where org_id = ${T.A} and door = 'voice'`) as Array<{ id: string; title: string }>
  expect(threads.map(({ id }) => id).sort()).toEqual([...ids].sort())
  const told = (await T.w.t.admin`select target_id as id from audit_events where action = 'cowork_thread.requested' and org_id = ${T.A} and details->>'door' = 'voice'`) as Array<{ id: string }>
  expect(told.map(({ id }) => id).sort()).toEqual([...ids].sort())
  const [day] = (await T.w.t.admin`select sum(seconds)::int as seconds from talk_days where user_id = ${T.P.dana.userId}`) as Array<{ seconds: number }>
  // A second that was begun counts
  expect(day!.seconds).toBeLessThanOrEqual((performance.now() - begun) / 1000 + KILLS + 2)
}, 600_000)

test('two copies of the platform beside each other get the same yes at the same moment: one task, one entry in the audit log', async () => {
  const [one, other] = [await spare, await start()]
  try {
    const talk = crypto.randomUUID()
    TalkCall.parse(await post(one, '', { id: talk }))
    for (let round = 0; round < 5; round++) {
      const yes = { id: crypto.randomUUID(), yes: 'tap', deed: { do: 'start', repositoryId: T.repos.app.id, task: `Look at invoice ${round}` } }
      const both = (await Promise.all([post(one, `/${talk}/deeds`, yes), post(other, `/${talk}/deeds`, yes)])).map((said) => TalkDone.parse(said))
      expect(both.map(({ result }) => result)).toEqual(['taken', 'taken'])
      expect(both[0]!.thread!.id).toBe(both[1]!.thread!.id)
      const [told] = (await T.w.t.admin`select count(*)::int as n from audit_events where action = 'cowork_thread.requested' and target_id = ${both[0]!.thread!.id}`) as Array<{ n: number }>
      expect(told!.n).toBe(1)
    }
  } finally {
    other.kill('SIGKILL')
  }
}, 120_000)
