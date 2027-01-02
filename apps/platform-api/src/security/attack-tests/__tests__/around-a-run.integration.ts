/**
 * SCN-6 (#2361): what happens around an attack test that is under way. A backup of its database is put into an empty one and a second service goes on with it, its target is
 * removed, and it belongs to an organisation with 500 people and 1,000 runs, or to one person. The restore needs `pg_dump` and `pg_restore`, no older than the server.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { AttackTest, AttackTestHole, AttackTestRequest } from '@nexgile/platform-client'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { makeWeakShop } from '../../../../../../infra/dev/fixtures/weak-shop/server.ts'
import { createOrg, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { type AttackModel, NOTHING_SPENT, type Probe, type ProbeResponse } from '../engine.ts'
import { ATTACK_TESTS_FLAG, attackTestEnv, type AttackTestEnv } from '../env.ts'
import { executeRun } from '../jobs.ts'

setDefaultTimeout(60_000)

const NOON = Date.UTC(2027, 0, 4, 12, 0, 0)
const MOVES: ReadonlyArray<readonly [Probe['checkKind'], path: string, shows: string | null]> = [
  ['files', '/', null],
  ['files', '/backup.sql', 'A database backup is served'],
  ['files', '/.git/config', 'The source repository is served'],
  ['rights_between_accounts', '/api/orders/o2', 'The order of another person'],
]
const HOLES = MOVES.flatMap(([, , shows]) => shows ?? []).sort()

let w: OrgsWorld
let app: WorldApp
let A: string
let owner: Person
let shop: ReturnType<typeof makeWeakShop>
/** What stands at each address for the proof. */
const proofs = new Map<string, string>()
const reach = {
  resolve: async () => ['93.184.216.34'],
  readText: async (url: string) => ({ status: 200, text: proofs.get(new URL(url).hostname) ?? '' }),
  txt: { resolveTxt: async () => [] },
}

/** It reads what was sent, sends again what nobody looked at, and is done when nothing is left. */
function reader(host: string): AttackModel {
  let calls = 0
  return {
    async next({ history }) {
      calls++
      const i = MOVES.findIndex((_, at) => !history.some((step) => step.probe.purpose === `move ${at}` && !step.isLost))
      return i < 0 ? null : { probe: { checkKind: MOVES[i]![0], method: 'GET', host, path: MOVES[i]![1], purpose: `move ${i}` } }
    },
    async judge({ probe }) {
      calls++
      const [checkKind, , title] = MOVES[Number(probe.purpose.slice(5))]!
      return title ? { checkKind, severity: 'high', title, detail: title } : null
    },
    spent: () => ({ ...NOTHING_SPENT, calls }),
  }
}
/** `before`: what happens when this request is about to leave. */
function envOf(of: WorldApp, before: (probe: Probe) => Promise<void> = async () => undefined): AttackTestEnv {
  return {
    ...attackTestEnv(of.deps, reach),
    attackModel: ({ address }) => reader(address),
    async attackFetch(probe): Promise<ProbeResponse> {
      await before(probe)
      const answer = await shop.fetch(new Request(`http://${probe.host}${probe.path}`, { method: probe.method }))
      return { status: answer.status, headers: Object.fromEntries(answer.headers), text: await answer.text() }
    },
    sleep: async () => undefined,
  }
}

async function call<T>(method: string, path: string, body?: unknown, { of = app, org = A, by = owner }: { of?: WorldApp; org?: string; by?: Person } = {}): Promise<T> {
  const answer = await of.call(by, method, `/api/v1/orgs/${org}/attack-tests${path}`, body)
  if (answer.status >= 300) throw new Error(`${method} ${path} answered ${answer.status} ${answer.text}`)
  return answer.body as T
}
async function proven(host: string, where: { of?: WorldApp; org?: string; by?: Person } = {}): Promise<string> {
  const { token } = await call<{ token: string }>('POST', '/targets', { address: host, proof: 'file', repositoryId: null }, where)
  proofs.set(host, token)
  const { id } = (await call<Array<{ id: string; address: string }>>('GET', '/targets', undefined, where)).find(({ address }) => address === host)!
  expect(await call<{ ownership: string }>('POST', `/targets/${id}/verify`, undefined, where)).toMatchObject({ ownership: 'proven' })
  await call('PUT', `/targets/${id}/agreement`, { addresses: [host], window: { days: [0, 1, 2, 3, 4, 5, 6], fromHour: 0, toHour: 23, timeZone: 'UTC' }, ratePerSecond: 5, accounts: ['test@shop.test'], contact: 'Olivia Owner', version: 0 }, where)
  return id
}
const start = (targetId: string, where: { of?: WorldApp; org?: string; by?: Person } = {}) => call<AttackTest>('POST', '', { targetId, checks: ['files', 'rights_between_accounts'], limitUsd: 5 }, where)
const seen = async (id: string, where: { of?: WorldApp; org?: string; by?: Person } = {}) => ({
  run: await call<AttackTest>('GET', `/${id}`, undefined, where),
  requests: (await call<{ items: AttackTestRequest[] }>('GET', `/${id}/requests`, undefined, where)).items,
  holes: (await call<{ items: AttackTestHole[] }>('GET', `/${id}/holes`, undefined, where)).items.map(({ title }) => title).sort(),
})

async function program(name: string, ...args: string[]): Promise<string> {
  const ran = Bun.spawn([name, ...args], { stdout: 'pipe', stderr: 'pipe' })
  const [out, error, code] = await Promise.all([new Response(ran.stdout).text(), new Response(ran.stderr).text(), ran.exited])
  // its words may name the address of the database
  if (code !== 0) throw new Error(`${name} ended with ${code}: ${error.replace(/postgres(ql)?:\/\/\S+/g, '…').slice(-400)}`)
  return out
}
const majorOf = async (name: string) => (Bun.which(name) ? Number(/ (\d+)[.\d]* ?/.exec(await program(name, '--version'))?.[1] ?? 0) : 0)

beforeAll(async () => {
  w = await orgsWorld()
  w.clock.now = NOON
  app = w.app({ deps: { attackTestReach: reach } })
  const c = await twoOrgs(w, 'attack-around')
  A = c.orgA.id
  owner = c.members.A.owner
  shop = makeWeakShop()
  await changeFlag(w.t.db, ATTACK_TESTS_FLAG, () => ({ enabled: true, percent: 100 }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCN-6 around a run' })
  await app.deps.flags.refresh()
})
afterAll(() => w?.close())

test('a backup from the middle of a run, put into an empty database: a second service goes on with it, and the proof and the agreement hold there', async () => {
  const [[server], dump, restore] = [await w.t.admin<{ major: number }[]>`select current_setting('server_version_num')::int / 10000 as major`, await majorOf('pg_dump'), await majorOf('pg_restore')]
  if (dump < server!.major || restore < server!.major) return console.info(`[scn-6] no pg_dump ${server!.major} here: the restore was not tried`)
  const host = 'restored.acme.test'
  const targetId = await proven(host)
  const { id } = await start(targetId)
  const file = `${process.env.TMPDIR ?? '/tmp'}/attack-test-${crypto.randomUUID()}.dump`
  const restored = await createTestDatabase({ migrate: false, report: false })
  try {
    // the backup is made while the third request is on its way: it is written down, and has no answer
    await executeRun(envOf(app, async ({ purpose }) => void (purpose === 'move 2' && (await program('pg_dump', '-Fc', '-Z1', '-f', file, w.t.url)))), A, id)
    const first = await seen(id)
    expect([first.run.status, first.requests.length, first.holes]).toEqual(['completed', MOVES.length, HOLES])

    await program('pg_restore', '-j', '4', '-d', restored.url, file)
    const second = w.app({ deps: { attackTestReach: reach, db: restored.db } })
    const there = { of: second }
    const asItWas = await seen(id, there)
    expect([asItWas.run.status, asItWas.requests.map(({ status }) => status), asItWas.holes]).toEqual(['running', [200, 200, null], [HOLES[0]!]])
    await executeRun(envOf(second), A, id)
    const after = await seen(id, there)
    expect([after.run.status, after.run.reason, after.holes]).toEqual(['completed', null, HOLES])
    // what nobody had looked at is sent once more, and everything that was sent before stands there as before
    expect(after.requests.map(({ purpose }) => purpose)).toEqual(['move 0', 'move 1', 'move 2', 'move 2', 'move 3'])
    expect(after.requests.slice(0, 3)).toEqual(asItWas.requests)
    // the sealed proof opens there, and the next run begins as ever
    expect(await call<{ ownership: string }>('POST', `/targets/${targetId}/verify`, undefined, there)).toMatchObject({ ownership: 'proven' })
    const next = await start(targetId, there)
    await executeRun(envOf(second), A, next.id)
    expect((await seen(next.id, there)).holes).toEqual(HOLES)
    expect((await app.call(owner, 'GET', `/api/v1/orgs/${A}/attack-tests/${next.id}`)).status).toBe(404)
  } finally {
    await Bun.file(file).delete().catch(() => undefined)
    await restored.drop()
  }
}, 120_000)

test('the target is removed in the middle of a run: nothing leaves from then on, and nothing of the run is left but the audit log', async () => {
  const targetId = await proven('removed.acme.test')
  const { id } = await start(targetId)
  const left: string[] = []
  const removing = envOf(app, async ({ purpose }) => {
    left.push(purpose)
    if (purpose === 'move 1') await call('DELETE', `/targets/${targetId}`)
  })
  await executeRun(removing, A, id, { attempt: 1, maxAttempts: 5, signal: new AbortController().signal }).catch(() => undefined)
  expect(left).toEqual(['move 0', 'move 1'])
  // the next attempt of the same job finds nothing to do
  await executeRun(removing, A, id, { attempt: 2, maxAttempts: 5, signal: new AbortController().signal })
  expect(left).toEqual(['move 0', 'move 1'])
  expect((await app.call(owner, 'GET', `/api/v1/orgs/${A}/attack-tests/${id}`)).status).toBe(404)
  for (const table of ['attack_tests', 'attack_test_requests', 'attack_test_findings']) expect([table, (await w.t.admin.unsafe(`select count(*)::int as n from ${table} where ${table === 'attack_tests' ? 'id' : 'run_id'} = '${id}'`))[0].n]).toEqual([table, 0])
  const actions = (await w.t.admin`select action from audit_events where org_id = ${A} and target_id in (${targetId}, ${id})`) as Array<{ action: string }>
  expect(actions.map(({ action }) => action)).toEqual(expect.arrayContaining(['attack_test.target_added', 'attack_test.target_removed']))
})

describe('organisations of every size', () => {
  const PEOPLE = 500
  const RUNS = 1_000

  test(`an organisation with ${PEOPLE} people and ${RUNS} runs: a run goes its way, each page of the list comes at once, and a search finds one of them`, async () => {
    const big = await w.signIn(uniqueEmail('big-owner'))
    const org = await createOrg(app, big, 'Five hundred', 'attack-five-hundred')
    const where = { org: org.id, by: big }
    await w.t.admin`with people as (insert into users (id, primary_email, email_verified, display_name) select gen_random_uuid(), 'person-' || n || '@five-hundred.test', true, 'Person ' || n from generate_series(2, ${PEOPLE}) n returning id)
      insert into memberships (org_id, user_id, role) select ${org.id}, id, 'editor' from people`
    const targetId = await proven('big.acme.test', where)
    const { id } = await start(targetId, where)
    await executeRun(envOf(app), org.id, id)
    expect((await seen(id, where)).holes).toEqual(HOLES)
    // as many as it had in some years, one after the other
    await w.t.admin.unsafe(`insert into attack_tests select (jsonb_populate_record(r, jsonb_build_object('id', gen_random_uuid(), 'created_at', r.created_at - n * interval '1 hour', 'report', null))).* from attack_tests r, generate_series(1, ${RUNS - 1}) n where r.id = '${id}'`)
    await proven('needle.acme.test', where)
    const needle = await start((await call<Array<{ id: string; address: string }>>('GET', '/targets', undefined, where)).find(({ address }) => address === 'needle.acme.test')!.id, where)
    await w.t.admin`update attack_tests set created_at = created_at - interval '90 days' where id = ${needle.id}`

    const met = new Set<string>()
    let slowest = 0
    for (let cursor: string | null = ''; cursor !== null; ) {
      const began = performance.now()
      const page: { items: AttackTest[]; nextCursor: string | null } = await call('GET', cursor ? `?cursor=${encodeURIComponent(cursor)}` : '', undefined, where)
      slowest = Math.max(slowest, performance.now() - began)
      for (const one of page.items) met.add(one.id)
      cursor = page.nextCursor
    }
    expect(met.size).toBe(RUNS + 1)
    expect((await call<{ items: AttackTest[] }>('GET', '?q=needle', undefined, where)).items.map((one) => one.id)).toEqual([needle.id])
    console.info(`[scn-6] ${RUNS} runs of ${PEOPLE} people: the slowest page of the list took ${Math.round(slowest)} ms`)
    expect(slowest).toBeLessThan(2_000)
  }, 120_000)

  test('in the space of one person: the same way from the target to the report, and nobody else is needed', async () => {
    const alone = await w.signIn(uniqueEmail('alone'))
    const made = await app.call(alone, 'POST', '/api/v1/me/personal-space')
    expect(made.body.org).toMatchObject({ personal: true })
    const org = made.body.org as { id: string }
    const where = { org: org.id, by: alone }
    const { id } = await start(await proven('alone.acme.test', where), where)
    await executeRun(envOf(app), org.id, id)
    const { run, holes } = await seen(id, where)
    expect([run.status, holes, run.report?.includes('alone.acme.test')]).toEqual(['completed', HOLES, true])
  })
})
