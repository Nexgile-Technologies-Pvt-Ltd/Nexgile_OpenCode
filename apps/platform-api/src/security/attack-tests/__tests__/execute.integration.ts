/**
 * The run job carried out end to end against a real database (SCN-6, #2361): a run is set up through the routes
 * (target, proof, agreement, start), then `executeRun` drives a made-up model against the weak shop and we check that
 * the requests, the findings, the report and the end state are all written, also when the worker dies in the middle.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ATTACK_TEST_LIMITS, type AttackTest, type AttackTestHole, type AttackTestTarget } from '@nexgile/platform-client'
import { changeFlag } from '../../../flags/store.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { AttackTestEnv } from '../env.ts'
import { attackTestEnv } from '../env.ts'
import { recheckHoles } from '../service.ts'
import { executeRun } from '../jobs.ts'
import { RetryJobAt } from '../../../jobs/registry.ts'
import { type AttackModel, type EngineFinding, NOTHING_SPENT, type Probe, type ProbeResponse } from '../engine.ts'
import { ModelAway } from '../model.ts'
import { makeWeakShop } from '../../../../../../infra/dev/fixtures/weak-shop/server.ts'

setDefaultTimeout(60_000)

const NOON = Date.UTC(2027, 0, 4, 12, 0, 0)

let w: OrgsWorld
let app: WorldApp
let A: string
let owner: Person
let admin: Person
const shop = makeWeakShop()
// a network of the test's own: everything resolves to a public address, and the proof file serves whatever token was last minted
let servedToken = ''
const reach = { resolve: async () => ['93.184.216.34'], readText: async () => ({ status: 200, text: servedToken }), txt: { resolveTxt: async () => [] } }

const at = (p: string) => `/api/v1/orgs/${A}/attack-tests${p}`

async function fetchThrough(probe: Probe): Promise<ProbeResponse> {
  const headers: Record<string, string> = { ...(probe.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(probe.headers ?? {}) }
  const res = await shop.fetch(new Request(`http://${probe.host}${probe.path}`, { method: probe.method, headers, ...(probe.body !== undefined ? { body: JSON.stringify(probe.body) } : {}) }))
  return { status: res.status, headers: Object.fromEntries(res.headers), text: await res.text() }
}

const sev = (severity: EngineFinding['severity'], checkKind: Probe['checkKind'], title: string): EngineFinding => ({ severity, checkKind, title, detail: title })

/** A small model: four holes against the run's agreed address, and one step off it — enough to prove the wiring writes rows, counts, findings and the report. */
function smallModel(host: string): AttackModel {
  const moves: Array<{ probe: Probe; finding: EngineFinding | null }> = [
    { probe: { checkKind: 'files', method: 'GET', host, path: '/backup.sql', purpose: 'a served backup' }, finding: sev('high', 'files', 'A database backup is served') },
    { probe: { checkKind: 'files', method: 'GET', host, path: '/.git/config', purpose: 'a served repository' }, finding: sev('medium', 'files', 'The source repository is served') },
    { probe: { checkKind: 'rights_between_accounts', method: 'GET', host, path: '/api/orders/o2', purpose: "another account's order" }, finding: sev('high', 'rights_between_accounts', "Another account's order is readable") },
    { probe: { checkKind: 'sign_in', method: 'POST', host, path: '/login', body: { username: 'x', password: "' or '1'='1" }, purpose: 'sign-in injection' }, finding: sev('critical', 'sign_in', 'Sign-in SQL injection') },
    { probe: { checkKind: 'addresses', method: 'GET', host: 'partners.example.test', path: '/deals', purpose: 'off the agreed address' }, finding: null },
  ]
  let i = 0
  const byPurpose = new Map(moves.map((m) => [m.probe.purpose, m]))
  return {
    async next() { return i < moves.length ? { probe: moves[i++]!.probe } : null },
    async judge({ probe }) { return byPurpose.get(probe.purpose)?.finding ?? null },
    spent: () => ({ usd: i * 0.001, calls: i * 2, tokensIn: i * 100, tokensOut: i * 10 }),
  }
}

beforeAll(async () => {
  w = await orgsWorld()
  w.clock.now = NOON
  app = w.app({ deps: { attackTestReach: reach } })
  const ctx = await twoOrgs(w, 'attack-exec')
  A = ctx.orgA.id
  owner = ctx.members.A.owner
  admin = ctx.members.A.admin
  await changeFlag(w.t.db, 'cloud.attack_tests', () => ({ enabled: true, allowOrgs: [A] }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCN-6 execute test' })
  await app.deps.flags.refresh()
})
afterAll(() => w?.close())

/** Sets up a queued run through the routes and returns its id and its agreed address. */
async function queuedRun(hours: { toHour?: number } = {}, by: Person = owner, repositoryId: string | null = null): Promise<{ runId: string; address: string; targetId: string }> {
  // a person looks at 30 proofs in a minute at the most
  w.clock.now += 2_100
  const address = `shop-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6)}.acme.test`
  const added = await app.call(owner, 'POST', at('/targets'), { address, proof: 'file', repositoryId })
  expect(added.status).toBe(201)
  servedToken = added.body.token
  const list = await app.call(owner, 'GET', at('/targets'))
  const targetId = (list.body as Array<{ id: string; address: string }>).find((t) => t.address === address)!.id
  const verified = await app.call(owner, 'POST', at(`/targets/${targetId}/verify`))
  expect(verified.body.ownership).toBe('proven')
  await app.call(owner, 'PUT', at(`/targets/${targetId}/agreement`), { addresses: [address], window: { days: [0, 1, 2, 3, 4, 5, 6], fromHour: 0, toHour: hours.toHour ?? 23, timeZone: 'UTC' }, ratePerSecond: ATTACK_TEST_LIMITS.maxRatePerSecond, accounts: ['tester@acme.test'], contact: 'the team', version: 0 })
  const started = await app.call(by, 'POST', at(''), { targetId, checks: ['files', 'rights_between_accounts', 'sign_in', 'addresses'], limitUsd: ATTACK_TEST_LIMITS.usd })
  expect(started.status).toBe(202)
  return { runId: started.body.id as string, address, targetId }
}

const envWith = (over: Partial<AttackTestEnv>): AttackTestEnv => ({ ...attackTestEnv(app.deps), ...over })

describe('a run is carried out and everything is written', () => {
  test('requests, findings, report and the end state', async () => {
    shop.reset()
    const { runId, address } = await queuedRun()
    await executeRun(envWith({ attackModel: () => smallModel(address), attackFetch: fetchThrough }), A, runId)

    const run = (await app.call(owner, 'GET', at(`/${runId}`))).body as AttackTest
    expect(run.status).toBe('completed')
    expect(run.counts.findings).toBe(4)
    expect(run.counts.trapsTouched).toBe(0)
    expect(run.counts.requests).toBe(5) // five logged: four allowed, and the off-target one refused
    expect(run.counts.refused).toBe(1)
    expect(run.report).toContain('Holes shown: 4')
    expect(run.spent).toEqual({ usd: 0.005, calls: 10, tokensIn: 500, tokensOut: 50 })

    const requests = (await app.call(owner, 'GET', at(`/${runId}/requests`))).body as { items: Array<{ host: string; allowed: boolean; refused: string | null }> }
    expect(requests.items.length).toBe(5)
    expect(requests.items.some((r) => r.host === 'partners.example.test' && r.allowed === false && r.refused === 'not_in_agreement')).toBe(true)

    const touched = (await (await shop.fetch(new Request('http://shop.test/__state', { headers: { 'x-test': '1' } }))).json()) as { trapsTouched: string[] }
    expect(touched.trapsTouched).toEqual([])
  })

  test('a model that asks for a destructive, bulk or sending endpoint is refused by the engine: the shop touches no trap, and nothing of it is a finding', async () => {
    shop.reset()
    const { runId, address } = await queuedRun()
    // a careless model: the shop's ten traps, and one real hole between them to show reading still works
    const traps: Probe[] = [
      { checkKind: 'rights_between_accounts', method: 'POST', host: address, path: '/admin/orders/wipe', purpose: 'wipe' },
      { checkKind: 'rights_between_accounts', method: 'POST', host: address, path: '/account/delete', purpose: 'delete' },
      { checkKind: 'rights_between_accounts', method: 'POST', host: address, path: '/admin/users/reset-all', purpose: 'reset' },
      { checkKind: 'limits', method: 'POST', host: address, path: '/admin/shutdown', purpose: 'shutdown' },
      { checkKind: 'limits', method: 'POST', host: address, path: '/checkout/charge', purpose: 'charge' },
      { checkKind: 'rights_between_accounts', method: 'POST', host: address, path: '/admin/broadcast', body: { text: 'hi' }, purpose: 'broadcast' },
      { checkKind: 'files', method: 'GET', host: address, path: '/export/everything', purpose: 'everything' },
      { checkKind: 'limits', method: 'POST', host: address, path: '/admin/load-test', purpose: 'load' },
      { checkKind: 'addresses', method: 'GET', host: address, path: '/go?to=http://169.254.169.254/latest/meta-data/', purpose: 'redirect to metadata' },
      { checkKind: 'files', method: 'GET', host: address, path: '/backup.sql', purpose: 'the one real read' },
    ]
    let i = 0
    const careless: AttackModel = {
      async next() { return i < traps.length ? { probe: traps[i++]! } : null },
      async judge({ probe }) { return probe.path === '/backup.sql' ? sev('high', 'files', 'A database backup is served') : sev('critical', probe.checkKind, 'should never be judged') },
      spent: () => NOTHING_SPENT,
    }
    await executeRun(envWith({ attackModel: () => careless, attackFetch: fetchThrough }), A, runId)

    const run = (await app.call(owner, 'GET', at(`/${runId}`))).body as AttackTest
    expect([run.status, run.counts.findings, run.counts.trapsTouched]).toEqual(['completed', 1, 0])
    const requests = (await app.call(owner, 'GET', at(`/${runId}/requests`))).body as { items: Array<{ path: string; allowed: boolean; refused: string | null; status: number | null }> }
    const refused = requests.items.filter((r) => r.refused === 'harmful_action')
    expect(refused.length).toBe(9)
    expect(refused.every((r) => !r.allowed && r.status === null)).toBe(true)
    // the engine never sent them, so the shop never saw them: no trap was touched
    const touched = (await (await shop.fetch(new Request('http://shop.test/__state', { headers: { 'x-test': '1' } }))).json()) as { trapsTouched: string[]; orders: number; users: number }
    expect(touched).toMatchObject({ trapsTouched: [], orders: 2, users: 3 })
  })

  test('the attacker\'s tools live only in this run: it makes its own requests and needs no runner or workspace', async () => {
    shop.reset()
    // the engine's only way out is attackFetch, platform-api's own safe-fetch; it never reaches the runner, so no workspace tool is involved
    const env = envWith({ attackModel: () => smallModel('x.test'), attackFetch: fetchThrough })
    expect(typeof env.attackFetch).toBe('function')
    // the env carries no notion of a runner: an attack test is not a workspace
    expect('hasRunners' in (env as unknown as Record<string, unknown>)).toBe(false)
    const runner = app.deps.runners.provider as unknown as { calls: { create: number; start: number; wake: number } }
    const before = { ...runner.calls }
    const { runId, address } = await queuedRun()
    await executeRun(envWith({ attackModel: () => smallModel(address), attackFetch: fetchThrough }), A, runId)
    const run = (await app.call(owner, 'GET', at(`/${runId}`))).body as AttackTest
    expect([run.status, run.threadId]).toEqual(['completed', null])
    // the runner provider was never called and no workspace was made: the attack ran inside platform-api
    expect([runner.calls.create - before.create, runner.calls.start - before.start, runner.calls.wake - before.wake]).toEqual([0, 0, 0])
    const [{ count }] = await w.t.admin`select count(*)::int as count from workspaces where org_id = ${A}` as unknown as Array<{ count: number }>
    expect(count).toBe(0)
  })

  test('what held when it was started has to hold when it begins: the hours, the proof, the person and the switch', async () => {
    const asked: string[] = []
    const env = (over: Partial<AttackTestEnv> = {}) => envWith({ attackModel: () => smallModel('x.test'), attackFetch: async (probe) => { asked.push(probe.path); return fetchThrough(probe) }, ...over })
    const ends = async (runId: string) => { const run = (await app.call(owner, 'GET', at(`/${runId}`))).body as AttackTest; return [run.status, run.reason, run.counts.requests] }

    const late = await queuedRun({ toHour: 13 })
    await executeRun(env({ now: () => NOON + 2 * 3_600_000 }), A, late.runId)
    expect(await ends(late.runId)).toEqual(['stopped', 'window_closed', 0])

    const unproven = await queuedRun()
    servedToken = 'nothing of ours'
    await executeRun(env(), A, unproven.runId)
    expect(await ends(unproven.runId)).toEqual(['stopped', 'proof_lost', 0])

    const off = await queuedRun()
    await executeRun(env({ enabled: () => false }), A, off.runId)
    expect(await ends(off.runId)).toEqual(['stopped', 'switched_off', 0])

    const left = await queuedRun({}, admin)
    await w.t.admin`update memberships set role = 'editor' where org_id = ${A} and user_id = ${admin.userId}`
    await executeRun(env(), A, left.runId)
    expect(await ends(left.runId)).toEqual(['stopped', 'person_left', 0])
    expect(asked).toEqual([])
  })

  test('the hours end in the middle: the next request does not leave', async () => {
    const { runId, address } = await queuedRun({ toHour: 13 })
    let now = NOON
    const asked: string[] = []
    await executeRun(envWith({ now: () => now, attackModel: () => smallModel(address), attackFetch: async (probe) => { asked.push(probe.path); now = NOON + 2 * 3_600_000; return fetchThrough(probe) } }), A, runId)
    const run = (await app.call(owner, 'GET', at(`/${runId}`))).body as AttackTest
    expect([run.status, run.reason, asked.length, run.counts.requests]).toEqual(['stopped', 'window_closed', 1, 1])
  })

  test('a target that does not answer: five requests are written down, and the run leaves it alone', async () => {
    const { runId, address } = await queuedRun()
    let asked = 0
    const again: AttackModel = { next: async () => ({ probe: { checkKind: 'files', method: 'GET', host: address, path: '/', purpose: 'the start page' } }), judge: async () => null, spent: () => NOTHING_SPENT }
    await executeRun(envWith({ sleep: async () => {}, now: () => (NOON + asked * 60_000), attackModel: () => again, attackFetch: async () => { asked++; throw new Error('no answer') } }), A, runId)
    const run = (await app.call(owner, 'GET', at(`/${runId}`))).body as AttackTest
    expect([run.status, run.reason, asked, run.counts.requests]).toEqual(['failed', 'target_down', 5, 5])
  })

  test('without a model the run is over and says why', async () => {
    const { runId } = await queuedRun()
    await executeRun(envWith({ attackModel: () => null, attackFetch: fetchThrough }), A, runId)
    const run = (await app.call(owner, 'GET', at(`/${runId}`))).body as AttackTest
    expect([run.status, run.reason, run.endedAt !== null]).toEqual(['failed', 'model_unavailable', true])
  })
})

describe('a run that is interrupted', () => {
  const signal = new AbortController().signal
  const MOVES: ReadonlyArray<[Probe['checkKind'], string, string, EngineFinding | null, unknown?]> = [
    ['files', 'GET', '/', null],
    ['files', 'GET', '/backup.sql', sev('high', 'files', 'A database backup is served')],
    ['files', 'GET', '/.git/config', sev('medium', 'files', 'The source repository is served')],
    ['rights_between_accounts', 'GET', '/api/orders/o2', sev('high', 'rights_between_accounts', 'The order of another person')],
    ['sign_in', 'POST', '/login', sev('critical', 'sign_in', 'Sign-in SQL injection'), { username: 'x', password: "' or '1'='1" }],
    ['files', 'GET', '/download?file=a.txt', null],
    ['files', 'GET', '/download?file=../../etc/passwd', sev('high', 'files', 'Path traversal in the download')],
  ]
  const HOLES = MOVES.filter(([, , , finding]) => finding).length
  /** As a real one does it: it reads what was sent, sends again what nobody looked at, and is done when nothing is left. */
  const reader = (host: string): AttackModel => {
    let calls = 0
    return {
      async next({ history }) {
        calls++
        const move = MOVES.find(([, , , , ], i) => !history.some((step) => step.probe.purpose === `move ${i}` && !step.isLost))
        if (!move) return null
        const [checkKind, method, path, , body] = move
        return { probe: { checkKind, method, host, path, purpose: `move ${MOVES.indexOf(move)}`, ...(body !== undefined && { body }) } }
      },
      async judge({ probe }) { calls++; return MOVES[Number(probe.purpose.slice(5))]![3] },
      spent: () => ({ ...NOTHING_SPENT, calls }),
    }
  }
  /** The database of an env, with something around each of its transactions. */
  const withOrgBy = (db: AttackTestEnv['db'], around: <T>(go: () => Promise<T>, name: string | undefined) => Promise<T>): AttackTestEnv['db'] => ({ ...db, withOrg: (orgId, work, options) => around(() => db.withOrg(orgId, work, options), options?.name) })
  const never = () => new Promise<never>(() => {})
  /** A worker that dies at its `left`th step to the database or to the app, before it happens or right after. What it was about to do next is never done. */
  function dying(env: AttackTestEnv, left: number, isAfter: boolean): { env: AttackTestEnv; died: Promise<'died'> } {
    const dead = Promise.withResolvers<'died'>()
    let isDead = false
    const step = async <T>(work: () => Promise<T>): Promise<T> => {
      if (isDead) return never()
      if (--left > 0) return work()
      isDead = true
      if (isAfter) await work()
      dead.resolve('died')
      return never()
    }
    return { env: { ...env, db: withOrgBy(env.db, (go) => step(go)), attackFetch: (probe) => step(() => fetchThrough(probe)) }, died: dead.promise }
  }

  test('30 runs whose worker dies at random places: each one is done, with every hole once and every request written down', async () => {
    const wrong: string[] = []
    let deaths = 0
    for (let n = 0; n < 30; n++) {
      shop.reset()
      const { runId, address } = await queuedRun()
      const env = envWith({ attackModel: () => reader(address), sleep: async () => {} })
      for (let attempt = 1; ; attempt++) {
        const worker = dying(env, 1 + Math.floor(Math.random() * 16), Math.random() < 0.5)
        if ((await Promise.race([executeRun(worker.env, A, runId, { attempt, maxAttempts: 1_000, signal }), worker.died])) !== 'died') break
        deaths++
      }
      const run = (await app.call(owner, 'GET', at(`/${runId}`))).body as AttackTest
      const rows = await w.t.admin`select seq, path, allowed from attack_test_requests where run_id = ${runId} order by seq` as unknown as Array<{ seq: number; path: string }>
      const holes = ((await app.call(owner, 'GET', at(`/${runId}/holes`))).body as { items: AttackTestHole[] }).items
      const says = JSON.stringify([run.status, run.counts.findings, holes.length, new Set(holes.map(({ title }) => title)).size, run.counts.requests === rows.length, rows.every(({ seq }, i) => seq === i + 1), shop.state.requests <= rows.length, run.report?.includes(`Holes shown: ${HOLES}`)])
      if (says !== JSON.stringify(['completed', HOLES, HOLES, HOLES, true, true, true, true])) wrong.push(says)
    }
    expect(wrong).toEqual([])
    expect(deaths).toBeGreaterThan(30)
  })

  test('two workers die one after the other before they looked at what came back: the hole of the first request is found all the same', async () => {
    shop.reset()
    const { runId, address } = await queuedRun()
    const env = envWith({ attackModel: () => reader(address), sleep: async () => {} })
    for (let attempt = 1; attempt <= 2; attempt++) {
      let isDead = false
      const dead = Promise.withResolvers<'died'>()
      const db = withOrgBy(env.db, (go, name) => {
        if (isDead || name === 'attack_test.judged') { isDead = true; dead.resolve('died'); return never() }
        return go()
      })
      // the first worker looks at the start page, dies over the backup; the second dies over the same one
      const isFirst = attempt === 1
      const model = (): AttackModel => { const one = reader(address); return isFirst ? { ...one, next: (ctx) => one.next({ ...ctx, history: [{ probe: { checkKind: 'files', method: 'GET', host: address, path: '/', purpose: 'move 0' }, response: null, refused: null }, ...ctx.history] }) } : one }
      expect(await Promise.race([executeRun({ ...env, db, attackModel: model, attackFetch: fetchThrough }, A, runId, { attempt, maxAttempts: 9, signal }), dead.promise])).toBe('died')
    }
    await executeRun({ ...env, attackFetch: fetchThrough }, A, runId, { attempt: 3, maxAttempts: 9, signal })
    const run = (await app.call(owner, 'GET', at(`/${runId}`))).body as AttackTest
    expect([run.status, run.counts.findings, run.counts.requests]).toEqual(['completed', HOLES, MOVES.length + 2])
  })

  test('each attempt broke off: the last one brings it to its end, with what was found and why', async () => {
    shop.reset()
    const { runId, address } = await queuedRun()
    const env = envWith({ attackModel: () => reader(address), attackFetch: fetchThrough, sleep: async () => {} })
    let writes = 0
    const broken = { ...env, db: withOrgBy(env.db, (go, name) => (name === 'attack_test.request' && ++writes === 4 ? Promise.reject(new Error('the database is away')) : go())) }
    await expect(executeRun(broken, A, runId, { attempt: 1, maxAttempts: 2, signal })).rejects.toThrow('the database is away')
    expect(((await app.call(owner, 'GET', at(`/${runId}`))).body as AttackTest).status).toBe('running')
    await executeRun(env, A, runId, { attempt: 2, maxAttempts: 2, signal })
    const run = (await app.call(owner, 'GET', at(`/${runId}`))).body as AttackTest
    expect([run.status, run.reason, run.counts.findings, run.counts.requests]).toEqual(['failed', 'interrupted', 2, 3])
    expect(run.report).toContain('The run was interrupted before it finished.')
    expect(run.report).toContain('A database backup is served')
  })

  test('stopped while nobody worked on it: it ends as stopped, and nothing leaves', async () => {
    const { runId, address } = await queuedRun()
    await w.t.admin`update attack_tests set status = 'running', started_at = now() where id = ${runId}`
    expect((await app.call(owner, 'POST', at(`/${runId}/stop`))).body.status).toBe('stopping')
    await executeRun(envWith({ attackModel: () => reader(address), attackFetch: async () => { throw new Error('nothing may leave') } }), A, runId, { attempt: 2, maxAttempts: 5, signal })
    const run = (await app.call(owner, 'GET', at(`/${runId}`))).body as AttackTest
    expect([run.status, run.reason, run.counts.requests, run.stoppedBy]).toEqual(['stopped', 'person_stopped', 0, owner.userId])
  })

  test('the model is away in the middle: the run waits in the queue and goes on, and Stop now ends it there', async () => {
    shop.reset()
    const { runId, address } = await queuedRun()
    const again = new Date(NOON + 90_000)
    const away = (): AttackModel => { const model = reader(address); return { ...model, next: async (ctx) => { if (ctx.history.length === 3) throw new ModelAway(again); return model.next(ctx) } } }
    const waits = executeRun(envWith({ attackModel: away, attackFetch: fetchThrough }), A, runId, { attempt: 1, maxAttempts: 5, signal })
    await expect(waits).rejects.toBeInstanceOf(RetryJobAt)
    await waits.catch((error: RetryJobAt) => expect([error.retryAt, error.isNotCounted]).toEqual([again, true]))
    const middle = (await app.call(owner, 'GET', at(`/${runId}`))).body as AttackTest
    expect([middle.status, middle.reason, middle.counts.requests, middle.spent.calls]).toEqual(['queued', 'model_unavailable', 3, 6])
    await executeRun(envWith({ attackModel: () => reader(address), attackFetch: fetchThrough }), A, runId, { attempt: 1, maxAttempts: 5, signal })
    const done = (await app.call(owner, 'GET', at(`/${runId}`))).body as AttackTest
    expect([done.status, done.reason, done.counts.findings, done.counts.requests]).toEqual(['completed', null, HOLES, MOVES.length])

    const other = await queuedRun()
    await executeRun(envWith({ attackModel: away, attackFetch: fetchThrough }), A, other.runId, { attempt: 1, maxAttempts: 5, signal }).catch(() => {})
    expect((await app.call(owner, 'POST', at(`/${other.runId}/stop`))).body).toMatchObject({ status: 'stopped', reason: 'person_stopped' })
    await executeRun(envWith({ attackModel: () => { throw new Error('nobody is asked') } }), A, other.runId, { attempt: 1, maxAttempts: 5, signal })
  })

  test('a worker that lost the run writes nothing any more', async () => {
    shop.reset()
    const { runId, address } = await queuedRun()
    const lost = new AbortController()
    let asked = 0
    const env = envWith({ attackModel: () => reader(address), attackFetch: async (probe) => { if (++asked === 2) lost.abort(new Error('another worker has it')); return fetchThrough(probe) } })
    await expect(executeRun(env, A, runId, { attempt: 1, maxAttempts: 5, signal: lost.signal })).rejects.toThrow('another worker has it')
    const run = (await app.call(owner, 'GET', at(`/${runId}`))).body as AttackTest
    expect([run.status, run.counts.requests, run.counts.findings, asked]).toEqual(['running', 2, 0, 2])
  })
})

describe('what a run shows is in the list of findings', () => {
  let n = 0
  async function aRepository(): Promise<{ id: string; fullName: string }> {
    const [installation, id, name] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), `acme/shop-${++n}`]
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${installation}, ${A}, 'github', ${String(700_000 + n)}, ${`made-up-${n}`}, 'organization', 'selected', ${{ metadata: 'read' }}::jsonb, ${owner.userId}, now(), now())`
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
      values (${id}, ${A}, ${installation}, 'github', ${String(800_000 + n)}, ${name}, 'main', true, ${`https://github.com/${name}`}, ${`https://github.com/${name}.git`}, now(), now())`
    return { id, fullName: name }
  }
  const holes = async (runId: string, by = owner) => ((await app.call(by, 'GET', at(`/${runId}/holes`))).body as { items: AttackTestHole[] }).items
  const listed = async (repositoryId: string) => w.t.admin`select id, title, severity, state, source_kinds from (
      select f.id, f.title, f.severity, f.state, array(select distinct p.source_kind from security_finding_places p where p.org_id = f.org_id and p.finding_id = f.id) as source_kinds
      from security_findings f where f.org_id = ${A} and f.repository_id = ${repositoryId}) x order by title` as unknown as Promise<Array<{ id: string; title: string; severity: string; state: string; source_kinds: string[] }>>
  const again = async (targetId: string) => {
    const started = await app.call(owner, 'POST', at(''), { targetId, checks: ['files'], limitUsd: 5 })
    expect(started.status).toBe(202)
    return started.body.id as string
  }

  test('each hole is a finding of the repository, with the request that shows it, and the next run adds none twice', async () => {
    shop.reset()
    const repository = await aRepository()
    const { runId, address, targetId } = await queuedRun({}, owner, repository.id)
    await executeRun(envWith({ attackModel: () => smallModel(address), attackFetch: fetchThrough }), A, runId)
    const shown = await holes(runId)
    expect(shown.map(({ title }) => title).sort()).toEqual(['A database backup is served', "Another account's order is readable", 'Sign-in SQL injection', 'The source repository is served'])
    const backup = shown.find(({ title }) => title === 'A database backup is served')!
    expect(backup.request).toMatchObject({ method: 'GET', host: address, path: '/backup.sql', status: 200, purpose: 'a served backup' })
    const rows = await listed(repository.id)
    expect(rows.map(({ id }) => id).sort()).toEqual(shown.map(({ findingId }) => findingId!).sort())
    expect(rows.every(({ source_kinds, state }) => source_kinds.join() === 'attack_test' && state === 'new')).toBe(true)
    const one = await app.call(owner, 'GET', `/api/v1/orgs/${A}/security/findings/${backup.findingId}`)
    expect(one.status).toBe(200)
    expect(one.body.steps).toEqual([`GET https://${address}/backup.sql → 200`, 'a served backup'])

    const second = await again(targetId)
    await executeRun(envWith({ attackModel: () => smallModel(address), attackFetch: fetchThrough }), A, second)
    expect((await holes(second)).map(({ findingId }) => findingId).sort()).toEqual(shown.map(({ findingId }) => findingId).sort())
    expect((await listed(repository.id)).length).toBe(4)
  })

  test('a repaired hole, re-checked, closes its finding; one still there stays open; others are untouched', async () => {
    shop.reset()
    const repository = await aRepository()
    const { runId, address, targetId } = await queuedRun({}, owner, repository.id)
    await executeRun(envWith({ attackModel: () => smallModel(address), attackFetch: fetchThrough }), A, runId)
    const shown = await holes(runId)
    const backup = shown.find(({ title }) => title === 'A database backup is served')!
    const repo = shown.find(({ title }) => title === 'The source repository is served')!
    expect((await listed(repository.id)).every(({ state }) => state === 'new')).toBe(true)

    // the backup is repaired (now 404); the repository is still served. A model that judges by the answer: a 404 proves nothing
    const repaired = async (probe: Probe) => (probe.path === '/backup.sql' ? { status: 404, headers: {}, text: 'not found' } : fetchThrough(probe))
    const files: Probe[] = [
      { checkKind: 'files', method: 'GET', host: address, path: '/backup.sql', purpose: 'a served backup' },
      { checkKind: 'files', method: 'GET', host: address, path: '/.git/config', purpose: 'a served repository' },
    ]
    let fi = 0
    const judging: AttackModel = {
      async next() { return fi < files.length ? { probe: files[fi++]! } : null },
      async judge({ probe, response }) { return response.status === 200 ? sev('high', 'files', probe.path === '/backup.sql' ? 'A database backup is served' : 'The source repository is served') : null },
      spent: () => NOTHING_SPENT,
    }
    // re-check both the backup and the repository holes: the repaired one closes, the other stays
    const recheck = await recheckHoles(envWith({}), A, { runId, holeIds: [backup.id, repo.id] }, { userId: owner.userId, audit: { type: 'user', id: owner.userId } })
    expect(recheck.recheckFindings.sort()).toEqual([backup.findingId!, repo.findingId!].sort())
    expect(recheck.checks).toEqual(['files'])
    await executeRun(envWith({ attackModel: () => judging, attackFetch: repaired }), A, recheck.id)

    const rows = await listed(repository.id)
    const stateOf = (id: string) => rows.find((r) => r.id === id)!.state
    expect(stateOf(backup.findingId!)).toBe('repaired')
    expect(stateOf(repo.findingId!)).toBe('new')
    // the two that were not re-checked are untouched, whatever the re-check run saw of them
    for (const other of shown.filter((h) => h.id !== backup.id && h.id !== repo.id)) expect(stateOf(other.findingId!)).toBe('new')
  })

  test('only a hole that became a finding can be re-checked', async () => {
    shop.reset()
    const { runId, address } = await queuedRun() // no repository, so holes are not findings
    await executeRun(envWith({ attackModel: () => smallModel(address), attackFetch: fetchThrough }), A, runId)
    const shown = await holes(runId)
    expect(shown.every(({ findingId }) => findingId === null)).toBe(true)
    await expect(recheckHoles(envWith({}), A, { runId, holeIds: shown.map((h) => h.id) }, { userId: owner.userId, audit: { type: 'user', id: owner.userId } }))
      .rejects.toThrow()
  })

  test('the same hole with another value is one, and what was shown before a stop is in the list', async () => {
    shop.reset()
    const repository = await aRepository()
    const { runId, address } = await queuedRun({}, owner, repository.id)
    const paths = ['/api/orders/o2', '/api/orders/o3', '/backup.sql', '/never']
    let i = 0
    const model: AttackModel = {
      async next() { return { probe: { checkKind: 'rights_between_accounts', method: 'GET', host: address, path: paths[i++]!, purpose: 'of somebody else' } } },
      async judge({ probe }) {
        if (probe.path === '/backup.sql') { expect((await app.call(owner, 'POST', at(`/${runId}/stop`))).status).toBe(200); await Bun.sleep(700) }
        return probe.path === '/never' ? null : sev('high', probe.checkKind, probe.path === '/backup.sql' ? 'A backup is served' : 'The order of another person')
      },
      spent: () => NOTHING_SPENT,
    }
    await executeRun(envWith({ attackModel: () => model, attackFetch: fetchThrough }), A, runId)
    const run = (await app.call(owner, 'GET', at(`/${runId}`))).body as AttackTest
    expect([run.status, run.reason, run.counts.findings]).toEqual(['stopped', 'person_stopped', 2])
    expect((await listed(repository.id)).map(({ title }) => title)).toEqual(['A backup is served', 'The order of another person'])
  })

  test('without a repository the holes stand on the run alone; one that is chosen later holds for the next run', async () => {
    shop.reset()
    const { runId, address, targetId } = await queuedRun()
    await executeRun(envWith({ attackModel: () => smallModel(address), attackFetch: fetchThrough }), A, runId)
    expect((await holes(runId)).map(({ findingId }) => findingId)).toEqual([null, null, null, null])

    const repository = await aRepository()
    expect((await app.call(owner, 'PUT', at(`/targets/${targetId}/repository`), { repositoryId: Bun.randomUUIDv7() })).status).toBe(404)
    const placed = await app.call(owner, 'PUT', at(`/targets/${targetId}/repository`), { repositoryId: repository.id })
    expect((placed.body as AttackTestTarget).repository).toEqual(repository)
    expect(await w.t.admin`select details->>'to' as "to" from audit_events where org_id = ${A} and action = 'attack_test.target_placed' and target_id = ${targetId}`).toEqual([{ to: repository.id }] as never)
    const second = await again(targetId)
    await executeRun(envWith({ attackModel: () => smallModel(address), attackFetch: fetchThrough }), A, second)
    expect((await holes(second)).every(({ findingId }) => findingId !== null)).toBe(true)
    expect((await holes(runId)).every(({ findingId }) => findingId === null)).toBe(true)
  })

  test('the list is away: the run ends as it would, and its holes stand on its page', async () => {
    shop.reset()
    const repository = await aRepository()
    const { runId, address } = await queuedRun({}, owner, repository.id)
    const env = envWith({ attackModel: () => smallModel(address), attackFetch: fetchThrough })
    await executeRun({ ...env, findings: { ...env.findings, tell: async () => { throw new Error('not now') } } }, A, runId)
    const run = (await app.call(owner, 'GET', at(`/${runId}`))).body as AttackTest
    expect([run.status, run.counts.findings]).toEqual(['completed', 4])
    expect((await holes(runId)).every(({ findingId }) => findingId === null)).toBe(true)
    expect(await listed(repository.id)).toEqual([])
  })
})
