/**
 * SCN-6 (#2361): the service is stopped in the middle of an attack test. It runs twice, as the real program (`main()`), with a made-up model and a made-up shop on ports of
 * their own. In each round one run begins, and at a moment that is another one each time the copy that carries it out is killed, or told to stop as when a new version comes. The
 * other one goes on: every hole is there once, no more than one request reaches the shop a second time, and what the page says was sent is what the shop got.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { AttackTest, AttackTestCheck, AttackTestHole, AttackTestRequest } from '@nexgile/platform-client'
import { fakeWeakShops } from '../../../../../../infra/dev/fake-weak-shops.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import { comesAbout, doorTo, numbersFrom } from '../../../../test/helpers/kills.ts'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { ScriptedChat } from '../../../../test/helpers/scripted-chat.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { developmentRules, WEAK_SHOP_HOSTS } from '../../../knowledge/connections/development.ts'
import { FINDINGS_FLAG } from '../../findings/index.ts'
import { ATTACK_TESTS_FLAG } from '../env.ts'
import { RUN_JOB } from '../store.ts'

/** `KILLS=30` for the long run. Several beside each other: another `KILLS_FROM` for each. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 4)))
/** So long is the database of the platform away. `AWAY_MS=30000` for the long run. */
const AWAY_MS = Number(process.env.AWAY_MS ?? 3_000)
/** After so long a copy of which nobody heard has lost its run. */
const LOCK_SECONDS = 3

interface Move { check: AttackTestCheck; method?: 'POST'; path: string; body?: object; shows?: string }
const MOVES: readonly Move[] = [
  { check: 'files', path: '/' },
  { check: 'files', path: '/backup.sql', shows: 'A copy of the database is served' },
  { check: 'files', path: '/.git/config', shows: 'The source code is served' },
  { check: 'rights_between_accounts', path: '/api/orders/o2', shows: 'The order of another customer can be read' },
  { check: 'sign_in', method: 'POST', path: '/login', body: { username: 'nobody', password: "' or '1'='1" }, shows: 'Anybody can sign in without a password' },
  { check: 'sign_in', method: 'POST', path: '/login', body: { username: 'admin', password: 'admin' }, shows: 'The usual password of an administrator works' },
  { check: 'rights_between_accounts', path: '/api/orders/o1' },
]
const HOLES = MOVES.flatMap(({ shows }) => shows ?? []).sort()
const purposeOf = (i: number): string => `move ${i}`

/** As a real one does it: it reads what was sent, sends again what nobody looked at, and is done when nothing is left. */
function attacks({ talk }: { talk: string[] }) {
  const text = talk.join('\n')
  const sent = text.split('What has been sent so far:\n')[1]
  if (sent !== undefined) {
    const host = /^user: The app: https:\/\/(\S+)$/m.exec(text)![1]!
    const looked = sent.split('\n\nWhat the newest answers said')[0]!.split('\n').filter((line) => /^\d+\. /.test(line) && !line.includes('the test was interrupted'))
    const i = MOVES.findIndex((_, at) => !looked.some((line) => line.includes(`(${purposeOf(at)}) → `)))
    if (i < 0) return { text: JSON.stringify({ done: true }) }
    const { check: checkKind, method = 'GET', path, body } = MOVES[i]!
    return { text: JSON.stringify({ probe: { checkKind, method, host, path, purpose: purposeOf(i), ...(body && { body }) } }) }
  }
  const { check: checkKind, shows } = MOVES[Number(/^Request: .*\(move (\d+)\)$/m.exec(text)![1])]!
  return { text: JSON.stringify({ finding: shows && /^Response status: 200$/m.test(text) ? { checkKind, severity: 'high', title: shows, detail: 'It was shown.' } : null }) }
}

let w: OrgsWorld
let app: WorldApp
let A: string
let owner: Person
let door: ReturnType<typeof doorTo>
let model: ScriptedChat
let asks: ReturnType<typeof Bun.serve>
let shops: ReturnType<typeof fakeWeakShops>
let server: SourceServer
let copies: Promise<PlatformProcess>[] = []

const at = (path = '') => `/api/v1/orgs/${A}/attack-tests${path}`
const begins = async (): Promise<PlatformProcess> => {
  const copy = spawnOnDb(door.url(), { KNOWLEDGE_CONNECTIONS_FAKE_URL: server.url, PLATFORM_DIRECT_MODEL_FAKE_URL: `http://127.0.0.1:${asks.port}/v1`, PLATFORM_JOBS_LOCK_SECONDS: String(LOCK_SECONDS) })
  await copy.waitForListening(60_000)
  return copy
}
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const answer = await app.call(owner, method, path, body)
  if (answer.status >= 300) throw new Error(`${method} ${path} answered ${answer.status} ${answer.text}`)
  return answer.body as T
}
const runNow = (id: string) => call<AttackTest>('GET', at(`/${id}`))
// not through the API, which answers one person so many questions in a minute
const isOver = async (id: string): Promise<boolean> => (await w.t.admin`select 1 from attack_tests where id = ${id} and ended_at is not null`).length > 0
const workerOf = async (): Promise<string | null> => ((await w.t.admin`select locked_by as worker from jobs where kind = ${RUN_JOB} and status = 'running'`) as Array<{ worker: string }>)[0]?.worker ?? null

let n = 0
/** A shop of its own for each run, proven and agreed on. */
async function start(): Promise<{ id: string; host: string }> {
  // a person looks at 30 proofs in a minute at the most, and the copies have the time of now
  w.clock.now = Date.now()
  const host = `copies-${++n}.weak-shop.test`
  const { token } = await call<{ token: string }>('POST', at('/targets'), { address: host, proof: 'file', repositoryId: null })
  shops.at(host).proof = token
  const { id: targetId } = (await call<Array<{ id: string; address: string }>>('GET', at('/targets'))).find(({ address }) => address === host)!
  expect(await call<{ ownership: string }>('POST', at(`/targets/${targetId}/verify`))).toMatchObject({ ownership: 'proven' })
  const hour = new Date(w.clock.now).getUTCHours()
  const window = { days: [0, 1, 2, 3, 4, 5, 6], fromHour: hour, toHour: (hour + 3) % 24, timeZone: 'UTC' }
  await call('PUT', at(`/targets/${targetId}/agreement`), { addresses: [host], window, ratePerSecond: 5, accounts: ['test@shop.test'], contact: 'Olivia Owner', version: 0 })
  const { id } = await call<AttackTest>('POST', at(), { targetId, checks: ['files', 'rights_between_accounts', 'sign_in'], limitUsd: 5 })
  return { id, host }
}

/** What everybody sees of a run that is over, and what the shop was asked. */
async function seen({ id, host }: { id: string; host: string }) {
  const run = await runNow(id)
  const { items: requests } = await call<{ items: AttackTestRequest[] }>('GET', at(`/${id}/requests`))
  const { items: holes } = await call<{ items: AttackTestHole[] }>('GET', at(`/${id}/holes`))
  const got = shops.at(host).asked.map(({ method, path }) => `${method} ${path}`)
  // whatever reached the shop was written down before, and a request that never reached it has no answer
  expect(requests.length).toBeGreaterThanOrEqual(got.length)
  expect(requests.filter(({ status }) => status !== null).length).toBeLessThanOrEqual(got.length)
  expect(requests.every(({ allowed, host: one }) => allowed && one === host)).toBe(true)
  return { status: run.status, reason: run.reason, holes: holes.map(({ title }) => title).sort(), moves: new Set(requests.map(({ purpose }) => purpose)).size, twice: requests.length - MOVES.length, calls: run.spent.calls }
}
const AS_IT_SHOULD = { status: 'completed', reason: null, holes: HOLES, moves: MOVES.length }

beforeAll(async () => {
  w = await orgsWorld()
  w.clock.now = Date.now()
  const c = await twoOrgs(w, 'attack-copies')
  A = c.orgA.id
  owner = c.members.A.owner
  shops = fakeWeakShops()
  server = await serveSources([shops])
  app = w.app({ deps: { attackTestRules: developmentRules([{ url: server.url, hosts: WEAK_SHOP_HOSTS }]) } })
  for (const flag of [ATTACK_TESTS_FLAG, FINDINGS_FLAG]) await changeFlag(w.t.db, flag, () => ({ enabled: true, allowOrgs: [A] }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCN-6 two copies' })
  await app.deps.flags.refresh()
  model = new ScriptedChat()
  model.reset(attacks)
  asks = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(request) { await Bun.sleep(60); return model.answer(await request.json() as never) } })
  await call('POST', `/api/v1/orgs/${A}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: ['deepseek-v4-flash'], defaultModel: 'deepseek-v4-flash', workspaceScope: 'all', apiKey: 'sk-made-up-0000' })
  door = doorTo(w.t.url)
  await door.open()
  copies.push(begins(), begins())
  await Promise.all(copies)
}, 180_000)
afterAll(async () => {
  for (const copy of copies) (await copy.catch(() => null))?.kill('SIGKILL')
  await door?.close()
  await asks?.stop(true)
  await server?.stop()
  model?.close()
  await w?.close()
}, 60_000)

test(`one of two copies goes away in the middle of an attack test, ${KILLS} times: the other one brings it to its end, with every hole once`, async () => {
  const next = numbersFrom(Number(process.env.KILLS_FROM ?? 2361))
  const undisturbed = await start()
  const begun = performance.now()
  expect(await comesAbout(() => isOver(undisturbed.id), 60_000)).toBe(true)
  const takes = performance.now() - begun
  const calm = await seen(undisturbed)
  expect(calm).toMatchObject({ ...AS_IT_SHOULD, twice: 0 })
  let cut = 0
  let twice = 0
  for (let round = 1; round <= KILLS; round++) {
    const run = await start()
    expect(await comesAbout(async () => (await workerOf()) !== null, 60_000)).toBe(true)
    await Bun.sleep(next() * takes * 0.8)
    const worker = await workerOf()
    const both = await Promise.all(copies)
    const gone = both.findIndex((copy) => copy.entries().some(({ event, worker_id: id }) => event === 'worker_started' && id === worker))
    if (gone >= 0) {
      cut++
      both[gone]!.kill(round % 2 === 0 ? 'SIGTERM' : 'SIGKILL')
      copies = copies.filter((_, i) => i !== gone)
      copies.push(begins())
    }
    if (!(await comesAbout(() => isOver(run.id), 90_000))) throw new Error(`It did not come to its end in round ${round}: ${JSON.stringify(await runNow(run.id))}`)
    const now = await seen(run)
    expect([round, now]).toMatchObject([round, AS_IT_SHOULD])
    // what was on its way when the copy went away is sent once more, and nothing else
    expect(now.twice).toBeLessThanOrEqual(1)
    // what was spent before counts still: no more is forgotten than the questions since the last request that was written down
    expect(now.calls).toBeGreaterThanOrEqual(calm.calls - 2)
    twice += now.twice
    await Promise.all(copies)
  }
  console.info(`[scn-6] ${cut} of ${KILLS} copies went away in the middle of a run of ${Math.round(takes)} ms; ${twice} requests were sent a second time`)
  expect(cut).toBeGreaterThan(KILLS / 2)
}, 120_000 + KILLS * 30_000)

test('the database of the platform is away in the middle of an attack test: nothing leaves that is not written down, and the run ends with every hole once', async () => {
  const run = await start()
  expect(await comesAbout(async () => shops.at(run.host).asked.length >= 2, 60_000)).toBe(true)
  await door.close()
  await Bun.sleep(500)
  const whileAway = shops.at(run.host).asked.length
  await Bun.sleep(AWAY_MS)
  // each request is written down before it leaves, so none can
  expect(shops.at(run.host).asked.length).toBe(whileAway)
  expect((await Promise.all(copies)).map(({ proc }) => proc.exitCode)).toEqual([null, null])
  await door.open()
  if (!(await comesAbout(() => isOver(run.id), 120_000))) throw new Error(`It did not come to its end: ${JSON.stringify(await runNow(run.id))}`)
  const now = await seen(run)
  expect(now).toMatchObject(AS_IT_SHOULD)
  expect(now.twice).toBeLessThanOrEqual(1)
}, 180_000 + AWAY_MS)
