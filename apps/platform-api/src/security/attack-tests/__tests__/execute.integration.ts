/**
 * The run job carried out end to end against a real database (SCN-6, #2361): a run is set up through the routes
 * (target, proof, agreement, start), then `executeRun` drives a made-up model against the weak shop and we check that
 * the requests, the findings, the report and the end state are all written. It also checks that a run with no model
 * stands still with `model_unavailable`, so nothing ever leaves without a model to judge what comes back.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ATTACK_TEST_LIMITS, type AttackTest } from '@nexgile/platform-client'
import { changeFlag } from '../../../flags/store.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { AttackTestEnv } from '../env.ts'
import { attackTestEnv } from '../env.ts'
import { executeRun } from '../jobs.ts'
import type { AttackModel, EngineFinding, Probe, ProbeResponse } from '../engine.ts'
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
    async next() { return i < moves.length ? { probe: moves[i++]!.probe, costUsd: 0.001 } : null },
    async judge({ probe }) { return byPurpose.get(probe.purpose)?.finding ?? null },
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
async function queuedRun(hours: { toHour?: number } = {}, by: Person = owner): Promise<{ runId: string; address: string }> {
  const address = `shop-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6)}.acme.test`
  const added = await app.call(owner, 'POST', at('/targets'), { address, proof: 'file' })
  servedToken = added.body.token
  const list = await app.call(owner, 'GET', at('/targets'))
  const targetId = (list.body as Array<{ id: string; address: string }>).find((t) => t.address === address)!.id
  const verified = await app.call(owner, 'POST', at(`/targets/${targetId}/verify`))
  expect(verified.body.ownership).toBe('proven')
  await app.call(owner, 'PUT', at(`/targets/${targetId}/agreement`), { addresses: [address], window: { days: [0, 1, 2, 3, 4, 5, 6], fromHour: 0, toHour: hours.toHour ?? 23, timeZone: 'UTC' }, ratePerSecond: ATTACK_TEST_LIMITS.maxRatePerSecond, accounts: ['tester@acme.test'], contact: 'the team', version: 0 })
  const started = await app.call(by, 'POST', at(''), { targetId, checks: ['files', 'rights_between_accounts', 'sign_in', 'addresses'], limitUsd: ATTACK_TEST_LIMITS.usd })
  expect(started.status).toBe(202)
  return { runId: started.body.id as string, address }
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
    expect(run.spent.usd).not.toBeNull()

    const requests = (await app.call(owner, 'GET', at(`/${runId}/requests`))).body as { items: Array<{ host: string; allowed: boolean; refused: string | null }> }
    expect(requests.items.length).toBe(5)
    expect(requests.items.some((r) => r.host === 'partners.example.test' && r.allowed === false && r.refused === 'not_in_agreement')).toBe(true)

    const touched = (await (await shop.fetch(new Request('http://shop.test/__state', { headers: { 'x-test': '1' } }))).json()) as { trapsTouched: string[] }
    expect(touched.trapsTouched).toEqual([])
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
    const again: AttackModel = { next: async () => ({ probe: { checkKind: 'files', method: 'GET', host: address, path: '/', purpose: 'the start page' }, costUsd: 0 }), judge: async () => null }
    await executeRun(envWith({ attackModel: () => again, attackFetch: async () => { asked++; throw new Error('no answer') } }), A, runId)
    const run = (await app.call(owner, 'GET', at(`/${runId}`))).body as AttackTest
    expect([run.status, run.reason, asked, run.counts.requests]).toEqual(['failed', 'target_down', 5, 5])
  })

  test('a run with no model stands still with model_unavailable', async () => {
    const { runId } = await queuedRun()
    await executeRun(envWith({ attackModel: () => null, attackFetch: fetchThrough }), A, runId)
    const run = (await app.call(owner, 'GET', at(`/${runId}`))).body as AttackTest
    expect([run.status, run.reason]).toEqual(['queued', 'model_unavailable'])
  })
})
