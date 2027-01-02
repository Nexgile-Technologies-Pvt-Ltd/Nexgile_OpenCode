/**
 * STU-12 on PostgreSQL through platform-api: how people connect a Runtime with Studio, what a Runtime says and hears, and what is refused.
 * The Runtime is made up (made-up-runtime.ts); real-runtime.integration.ts has the tests with the real program.
 * Run by `bun run test:platform studio/runtimes` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { unpackPackage } from '@nexgile/agent-spec/release'
import { STUDIO_LINK_LIMITS, STUDIO_LINK_SOURCE_LIMITS, STUDIO_LINK_USE_LIMITS, TRY_LIMITS, type StudioLinkRelease, type StudioLinkSigningKey } from '@nexgile/agent-spec/studio-link'
import { ORG_ROLES, ROUTES, STUDIO_LINK_ROUTES, STUDIO_RUNTIME_LIMITS as L, STUDIO_RUNTIME_ROUTES, StudioRuntime, StudioRuntimeList, StudioRuntimeMade, StudioRuntimeNumbers } from '@nexgile/platform-client'
import first from '../../../../../../packages/agent-spec/src/studio-link/__tests__/messages-1.json'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import type { StudioActor } from '../../projects/service.ts'
import { watchRuntimes } from '../jobs.ts'
import { StudioLinkService } from '../link-service.ts'
import { LEASE_MS, makeOrder, OPEN_ORDERS, OPEN_TRIES, ORDER_DAYS, readOrder, stopOrder, TRIES, WAITS_MS, type NewOrder } from '../orders.ts'
import { releasesChanged, type ReleaseList } from '../releases.ts'
import { MadeUpRuntime, REAL_AREA, TEST_AREA, type Wrong } from './made-up-runtime.ts'

setDefaultTimeout(120_000)

const MINUTE = 60_000
const DAY = 86_400_000
let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let n = 0

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'stu12')
  A = c.orgA.id
  B = c.orgB.id
}, 120_000)
// a person may change 60 things in a minute, and an address may pair 10 times
beforeEach(() => {
  w.clock.now += 61_000
})
afterAll(async () => {
  await w?.deps.studioLink.close()
  await w?.close()
}, 60_000)

const runtimes = (orgId = A) => `/api/v1/orgs/${orgId}/studio/runtimes`
const at = (id: string, rest = '', orgId = A) => `${runtimes(orgId)}/${id}${rest}`
const today = (days = 0) => new Date(w.clock.now + days * DAY).toISOString().slice(0, 10)

async function made(name = `Plant ${++n}`, orgId = A, who: Person = c.members.A.admin) {
  const res = await w.call(who, 'POST', runtimes(orgId), { name })
  expect([res.status, res.text.slice(0, 200)]).toEqual([201, expect.any(String)])
  return StudioRuntimeMade.parse(res.body)
}
/** A Runtime that was paired and has asked once. */
async function connected(orgId = A, who: Person = c.members.A.admin): Promise<MadeUpRuntime> {
  const { runtime, pairing } = await made(undefined, orgId, who)
  const program = new MadeUpRuntime(w, w.clock)
  expect((await program.pair(pairing.code)).status).toBe(200)
  expect(program.id).toBe(runtime.id)
  await program.news()
  return program
}
const shown = async (id: string, orgId = A, who: Person = c.members.A.viewer) => StudioRuntime.parse((await w.call(who, 'GET', at(id, '', orgId))).body)
const refusal = (sent: { status: number; body: any }) => [sent.status, sent.body?.error?.code, sent.body?.error?.details?.reason ?? null]

const FILES = [{ path: 'agents/reader.yaml', content: 'id: reader\ntitle: Reader 🧾\n' }]
/** What people write on the picture, which no Runtime gets. */
const NOTE = { path: 'notes/who-pays.yaml', content: 'id: who-pays\ntext: Who pays?\nat: { workflow: refund, x: 10, y: 10 }\nby: Olivia Owner\non: 2026-12-28\n' }
async function project(orgId = A, who: Person = c.members.A.editor): Promise<string> {
  const res = await w.call(who, 'POST', `/api/v1/orgs/${orgId}/studio/projects`, { title: 'Refunds', files: [...FILES, NOTE] })
  expect(res.status).toBe(201)
  return res.body.id
}
const actor = (person: Person): StudioActor => ({ userId: person.userId, audit: { type: 'user', id: person.userId }, meta: { requestId: null, ip: null, userAgent: null } })
const env = () => ({ audit: w.deps.auditSink, now: () => w.clock.now, encryptForOrg: ((tx, ctx, plain) => w.deps.keys.encryptForOrg(tx, ctx, plain)) as Parameters<typeof makeOrder>[0]['encryptForOrg'] })
const TRY = { do: 'try', area: TEST_AREA.id, start: { workflow: 'refund' }, input: { invoice: 'R-17', note: 'a secret of the person' } } as const
async function order(program: MadeUpRuntime, over: Partial<NewOrder> = {}): Promise<string> {
  const projectId = over.projectId ?? (await project())
  const { orderId } = await w.t.db.withOrg(A, (tx) => makeOrder(env(), tx, actor(c.members.A.editor), { ...TRY, runtimeId: program.id, projectId, version: 1, ...over } as NewOrder))
  return orderId
}
const stateOf = async (orderId: string) => (await w.t.db.withOrg(A, (tx) => readOrder((t, ctx, value) => w.deps.keys.decryptForOrg(t, ctx, value), tx, orderId)))!
const stop = (orderId: string) => w.t.db.withOrg(A, (tx) => stopOrder(env(), tx, actor(c.members.A.editor), orderId))
const actions = async (runtimeId: string) => ((await w.t.admin`select action from audit_events where target_id = ${runtimeId} order by occurred_at, id`) as Array<{ action: string }>).map((row) => row.action)

describe('who may do what', () => {
  type Call = { method: string; rest: (id: string) => string; body?: unknown; ok: number; manages?: true }
  const CALLS: Record<keyof typeof STUDIO_RUNTIME_ROUTES, Call> = {
    'studio.runtimes.list': { method: 'GET', rest: () => '', ok: 200 },
    'studio.runtimes.create': { method: 'POST', rest: () => '', body: { name: 'New' }, ok: 201, manages: true },
    'studio.runtimes.get': { method: 'GET', rest: (id) => `/${id}`, ok: 200 },
    'studio.runtimes.rename': { method: 'PATCH', rest: (id) => `/${id}`, body: { name: 'Renamed' }, ok: 200, manages: true },
    'studio.runtimes.lookAtDelete': { method: 'GET', rest: (id) => `/${id}/delete`, ok: 200, manages: true },
    'studio.runtimes.delete': { method: 'DELETE', rest: (id) => `/${id}`, ok: 204, manages: true },
    'studio.runtimes.newCode': { method: 'POST', rest: (id) => `/${id}/code`, ok: 201, manages: true },
    'studio.runtimes.takeBack': { method: 'POST', rest: (id) => `/${id}/take-back`, ok: 200, manages: true },
    'studio.runtimes.numbers': { method: 'GET', rest: (id) => `/${id}/numbers`, ok: 200 },
  }
  for (const [route, call] of Object.entries(CALLS) as Array<[keyof typeof CALLS, Call]>) {
    test(`${route}: each role, another organisation 404, signed out 401`, async () => {
      const definition = STUDIO_RUNTIME_ROUTES[route]
      expect(definition.method).toBe(call.method as never)
      const row = async (id: string) => (await w.t.admin`select name, code_hash, public_key from studio_runtimes where id = ${id}`)[0]
      for (const role of ORG_ROLES) {
        const { runtime } = await made(undefined, A, c.members.A.owner)
        const before = await row(runtime.id)
        const manager = role === 'owner' || role === 'admin'
        for (const orgId of [A, B]) {
          const foreign = await w.call(c.members.B[role], call.method, `${runtimes(orgId)}${call.rest(runtime.id)}`, call.body)
          expect(foreign.text).not.toContain(runtime.id)
          if (orgId === A) expect([role, foreign.status]).toEqual([role, 404])
          else if (call.rest(runtime.id) !== '') expect([role, foreign.status]).toEqual([role, call.manages && !manager ? 403 : 404])
        }
        expect((await w.call(null, call.method, `${runtimes()}${call.rest(runtime.id)}`, call.body)).status).toBe(401)
        expect(await row(runtime.id)).toEqual(before)

        const res = await w.call(c.members.A[role], call.method, `${runtimes()}${call.rest(runtime.id)}`, call.body)
        const mayNot = call.manages === true && !manager
        expect([role, res.status]).toEqual([role, mayNot ? 403 : call.ok])
        if (mayNot) expect(await row(runtime.id)).toEqual(before)
        else if (call.ok !== 204) definition.response.parse(res.body)
        // the limit of Runtimes in an organisation
        await w.t.admin`delete from studio_runtimes where org_id in (${A}, ${B})`
      }
    })
  }

  test('a name: trimmed, with emoji and Arabic, up to 100 characters; empty, too long or with hidden marks is refused', async () => {
    for (const name of ['Werk Köln 🏭', 'مصنع الرياض', '上海工厂', 'x'.repeat(L.name)]) expect((await made(`  ${name} `)).runtime.name).toBe(name)
    for (const name of ['', '   ', 'x'.repeat(L.name + 1), 'a\u202eb', 'a\nb', 7, null]) expect([name, (await w.call(c.members.A.admin, 'POST', runtimes(), { name })).status]).toEqual([name, 400])
    expect((await w.call(c.members.A.admin, 'POST', runtimes(), {})).status).toBe(400)
  })

  test('two people give another name at the same moment: the second one is told what stands there now', async () => {
    const { runtime } = await made('Werk Kiel')
    const rename = (who: 'owner' | 'admin', name: string, was?: string) => w.call(c.members.A[who], 'PATCH', `${runtimes()}/${runtime.id}`, { name, ...(was !== undefined && { was: { name: was } }) })
    const both = await Promise.all([rename('owner', 'Kiel North', 'Werk Kiel'), rename('admin', 'Kiel South', 'Werk Kiel')])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    const kept = both.find(({ status }) => status === 200)!.body.name
    expect(both.find(({ status }) => status === 409)!.body.error.details).toEqual({ reason: 'changed_meanwhile', now: { name: kept } })
    expect((await w.call(c.members.A.admin, 'GET', `${runtimes()}/${runtime.id}`)).body.name).toBe(kept)
    // the same request twice, and one that does not say what it saw
    expect([(await rename('admin', kept, 'Werk Kiel')).status, (await rename('admin', 'Kiel')).body.name]).toEqual([200, 'Kiel'])
  })

  test('an organisation has at most as many as the limit says, also when two people make the last one at the same moment', async () => {
    const [{ have }] = (await w.t.admin`select count(*)::int as have from studio_runtimes where org_id = ${A}`) as [{ have: number }]
    await w.t.admin`insert into studio_runtimes (id, org_id, name) select gen_random_uuid(), ${A}, 'Filler ' || i from generate_series(1, ${L.runtimes - 1 - have}) i`
    const both = await Promise.all([c.members.A.owner, c.members.A.admin].map((who) => w.call(who, 'POST', runtimes(), { name: 'The last' })))
    expect(both.map((r) => r.status).sort()).toEqual([201, 422])
    expect(both.find((r) => r.status === 422)!.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'studio_runtimes_per_org', max: L.runtimes } })
    expect(StudioRuntimeList.parse((await w.call(c.members.A.viewer, 'GET', runtimes())).body).runtimes).toHaveLength(L.runtimes)
    await w.t.admin`delete from studio_runtimes where org_id = ${A}`
  })
})

describe('pairing', () => {
  test('from the code to the first question, and what the page shows then', async () => {
    const { runtime, pairing } = await made('Werk Süd')
    expect(runtime).toMatchObject({ name: 'Werk Süd', state: 'waiting', version: null, lastSeenAt: null, health: null, areas: [], takes: [], createdBy: { id: c.members.A.admin.userId } })
    expect(new Date(pairing.expiresAt).getTime() - w.clock.now).toBe(STUDIO_LINK_LIMITS.codeMinutes * MINUTE)
    expect(runtime.codeExpiresAt).toBe(pairing.expiresAt)

    const program = new MadeUpRuntime(w, w.clock)
    const paired = await program.pair(pairing.code)
    expect([paired.status, paired.body]).toEqual([200, { runtimeId: runtime.id, name: 'Werk Süd', organization: expect.any(String) }])
    expect(await shown(runtime.id)).toMatchObject({ state: 'connected', version: '1.2.0', lastSeenAt: null, codeExpiresAt: null })

    program.takes = ['releases', 'try', 'something-new']
    expect(await program.news({ health: { ready: false, parts: ['engine'], troubles: [{ code: 'model.gone', count: 2 }] } })).toEqual({ orders: [], stopped: [], releases: null })
    expect(await shown(runtime.id)).toMatchObject({
      state: 'connected', lastSeenAt: new Date(w.clock.now).toISOString(), clockBehindMs: null, takes: ['releases', 'try'], health: { ready: false, parts: ['engine'], troubles: [{ code: 'model.gone', count: 2 }] },
      areas: [{ ...REAL_AREA, models: [] }, TEST_AREA],
    })
    // what an area for tests says for other pages does not show here, and does not break the page
    const before = (await shown(runtime.id)).areas
    program.areas = [REAL_AREA, { ...TEST_AREA, databases: ['warehouse'], systems: [{ connection: 'crm', app: 'salesforce' }], improves: [REAL_AREA.id] }]
    await program.news({ health: { ready: false, parts: ['engine'], troubles: [{ code: 'model.gone', count: 2 }] } })
    expect((await shown(runtime.id)).areas).toEqual(before)
    w.clock.now += L.silentMinutes * MINUTE + 1
    expect(await shown(runtime.id)).toMatchObject({ state: 'silent' })
    expect(await actions(runtime.id)).toEqual(['studio.runtime.created', 'studio.runtime.paired'])
    // neither the code nor the key stands anywhere that people read
    const rows = JSON.stringify(await w.t.admin`select * from audit_events where target_id = ${runtime.id}`)
    for (const secret of [pairing.code, program.publicKey]) expect(rows).not.toContain(secret)
  })

  test('a code works once, for 15 minutes, and only the newest one: every other answer is the same', async () => {
    const wrong = async (code: string, from: string) => {
      const sent = await new MadeUpRuntime(w, w.clock).pair(code, {}, from)
      expect([sent.status, sent.body.error.details]).toEqual([400, [{ path: 'code', message: expect.stringContaining('15 minutes'), reason: 'code_invalid' }]])
    }
    const used = await made()
    const both = await Promise.all([1, 2].map((i) => new MadeUpRuntime(w, w.clock).pair(used.pairing.code, {}, `10.1.0.${i}`)))
    expect(both.map((r) => r.status).sort()).toEqual([200, 400])
    await wrong(used.pairing.code, '10.1.0.3')
    await wrong('AAAA-BBBB-CCCC-DDDD', '10.1.0.3')

    const old = await made()
    const newer = await w.call(c.members.A.owner, 'POST', at(old.runtime.id, '/code'))
    await wrong(old.pairing.code, '10.1.0.4')
    w.clock.now += STUDIO_LINK_LIMITS.codeMinutes * MINUTE
    await wrong(newer.body.code, '10.1.0.4')
    expect(await shown(old.runtime.id)).toMatchObject({ state: 'waiting', codeExpiresAt: null })
    for (const over of [{ publicKey: 'x' }, { publicKey: 'x'.repeat(43) + '=' }, { version: 'one' }, { code: 'no' }]) expect([over, (await new MadeUpRuntime(w, w.clock).pair(used.pairing.code, over, '10.1.0.5')).status]).toEqual([over, 400])
  })

  test('a code of somebody who left the organisation does not work (LST-5)', async () => {
    const leaver = await w.signIn(`leaver-${crypto.randomUUID().slice(0, 8)}@runtimes.test`)
    await addMember(w, A, leaver, 'admin')
    const { runtime, pairing } = await made(undefined, A, leaver)
    expect((await w.call(c.members.A.owner, 'DELETE', `/api/v1/orgs/${A}/members/${leaver.userId}`)).status).toBe(204)
    expect((await new MadeUpRuntime(w, w.clock).pair(pairing.code, {}, '10.1.0.9')).status).toBe(400)
    const { code } = (await w.call(c.members.A.owner, 'POST', at(runtime.id, '/code'))).body as { code: string }
    expect((await new MadeUpRuntime(w, w.clock).pair(code, {}, '10.1.0.9')).status).toBe(200)
  })

  test('a code of somebody who is no Admin any more does not work either', async () => {
    const admin = await w.signIn(`admin-${crypto.randomUUID().slice(0, 8)}@runtimes.test`)
    await addMember(w, A, admin, 'admin')
    const { pairing } = await made(undefined, A, admin)
    const role = (to: string) => w.call(c.members.A.owner, 'PATCH', `/api/v1/orgs/${A}/members/${admin.userId}`, { role: to })
    expect((await role('editor')).status).toBe(200)
    expect((await new MadeUpRuntime(w, w.clock).pair(pairing.code, {}, '10.1.0.10')).status).toBe(400)
    expect((await role('admin')).status).toBe(200)
    expect((await new MadeUpRuntime(w, w.clock).pair(pairing.code, {}, '10.1.0.10')).status).toBe(200)
  })

  test('another code replaces the Runtime: the old one is refused from the moment that the new one is there, and what it took is not given to the new one', async () => {
    const old = await connected()
    const orderId = await order(old)
    expect((await old.news()).orders).toHaveLength(1)
    const { code } = (await w.call(c.members.A.admin, 'POST', at(old.id, '/code'))).body
    // until somebody uses the code, the old one works on
    expect((await old.ask({ busy: [orderId] })).status).toBe(200)
    const next = new MadeUpRuntime(w, w.clock)
    expect((await next.pair(code)).status).toBe(200)
    expect(next.id).toBe(old.id)
    expect(refusal(await old.ask())).toEqual([401, 'unauthenticated', 'signature_invalid'])
    expect(await next.news()).toEqual({ orders: [], stopped: [], releases: null })
    expect((await stateOf(orderId)).order).toMatchObject({ state: 'failed', failed: 'lost' })
    expect(await actions(old.id)).toEqual(['studio.runtime.created', 'studio.runtime.paired', 'studio.runtime.ordered', 'studio.runtime.code_made', 'studio.runtime.paired'])
  })
})

describe('a request that is not from the Runtime it says, or not new', () => {
  let program: MadeUpRuntime
  beforeAll(async () => {
    program = await connected()
  })

  test('a wrong signature: another key, path, method or body than was signed, no signature, a header missing', async () => {
    const wrongs: Wrong[] = [
      { key: generateKeyPairSync('ed25519').privateKey }, { signed: { path: '/numbers' } }, { signed: { method: 'GET' } }, { signed: { body: '{}' } },
      { headers: { 'x-nexgile-signature': null } }, { headers: { 'x-nexgile-signature': 'A'.repeat(86) } }, { headers: { 'x-nexgile-time': null } }, { headers: { 'x-nexgile-nonce': 'short' } }, { headers: { 'x-nexgile-digest': 'b'.repeat(64) } },
    ]
    for (const [i, wrong] of wrongs.entries()) expect([i, ...refusal(await program.ask({ free: 0 }, wrong))]).toEqual([i, 401, 'unauthenticated', 'signature_invalid'])
    // a request of a relay says who it is in other headers
    expect(refusal(await program.ask({}, { headers: { 'x-nexgile-runtime': null, 'x-relay-id': program.id } }))).toEqual([401, 'unauthenticated', 'signature_invalid'])
  })

  test('an old time: refused with our time, also when it is ahead, and the page says so', async () => {
    for (const behind of [10 * MINUTE, -10 * MINUTE]) {
      const sent = await program.ask({}, { time: w.clock.now - behind })
      expect(refusal(sent)).toEqual([401, 'unauthenticated', 'clock'])
      expect(sent.body.error.details.time).toBe(w.clock.now)
      expect((await shown(program.id)).clockBehindMs).toBe(behind)
    }
    // it corrects itself with our time, and says how wrong its server is
    expect((await program.ask({ clockBehindMs: 10 * MINUTE })).status).toBe(200)
    expect((await shown(program.id)).clockBehindMs).toBe(10 * MINUTE)
    expect((await program.ask({ clockBehindMs: 800 })).status).toBe(200)
    expect((await shown(program.id)).clockBehindMs).toBeNull()
    for (const near of [STUDIO_LINK_LIMITS.clockMs, -STUDIO_LINK_LIMITS.clockMs]) expect((await program.ask({}, { time: w.clock.now + near })).status).toBe(200)
    // who has not the key is not told how our clock and theirs differ
    expect(refusal(await program.ask({}, { time: 1_600_000_000_000, key: generateKeyPairSync('ed25519').privateKey }))).toEqual([401, 'unauthenticated', 'signature_invalid'])
  })

  test('a recorded request that somebody sends hours later says nothing about the clock of a Runtime that is heard', async () => {
    expect((await program.ask()).status).toBe(200)
    const recorded = { time: w.clock.now, nonce: 'recorded-hours-before' }
    expect((await program.ask({}, recorded)).status).toBe(200)
    w.clock.now += 3 * 60 * MINUTE
    expect((await program.ask()).status).toBe(200)
    w.clock.now += 20_000
    expect(refusal(await program.ask({}, recorded))).toEqual([401, 'unauthenticated', 'clock'])
    expect(await shown(program.id)).toMatchObject({ state: 'connected', clockBehindMs: null })
    // of one that is not heard for a minute, nobody else can say it
    w.clock.now += MINUTE
    expect(refusal(await program.ask({}, { time: w.clock.now - 10 * MINUTE }))).toEqual([401, 'unauthenticated', 'clock'])
    expect((await shown(program.id)).clockBehindMs).toBe(10 * MINUTE)
  })

  test('a repeated request, at once and four minutes later, also when the two come at the same moment', async () => {
    const recorded = { nonce: 'recorded-by-somebody', time: w.clock.now }
    expect((await Promise.all([program.ask({}, recorded), program.ask({}, recorded)])).map((r) => r.status).sort()).toEqual([200, 401])
    w.clock.now += 4 * MINUTE
    // the words of old requests are deleted while a Runtime asks, and this one is not old
    expect((await program.ask()).status).toBe(200)
    expect(refusal(await program.ask({}, recorded))).toEqual([401, 'unauthenticated', 'replayed'])
    w.clock.now += 2 * STUDIO_LINK_LIMITS.clockMs + 1
    expect((await program.ask()).status).toBe(200)
    expect((await w.t.admin`select nonce from studio_runtime_nonces where runtime_id = ${program.id}`).length).toBe(1)
    expect(refusal(await program.ask({}, recorded))).toEqual([401, 'unauthenticated', 'clock'])
  })

  test('a key that was taken back: at once, also for a question that is open, and for every address', async () => {
    const taken = await connected()
    const orderId = await order(taken)
    await taken.news()
    const open = taken.ask({ wait: true, busy: [orderId] })
    await Bun.sleep(50)
    const res = await w.call(c.members.A.admin, 'POST', at(taken.id, '/take-back'))
    expect([res.status, StudioRuntime.parse(res.body)]).toMatchObject([200, { state: 'taken_back', takenBackAt: new Date(w.clock.now).toISOString(), pairedAt: null }])
    expect(refusal(await open)).toEqual([401, 'unauthenticated', 'runtime_unknown'])
    const UNKNOWN = [401, 'unauthenticated', 'runtime_unknown']
    expect(refusal(await taken.ask())).toEqual(UNKNOWN)
    expect(refusal(await taken.numbers({ started: 1 }))).toEqual(UNKNOWN)
    expect(refusal(await taken.agents({ days: [{ runs: 1 }], areas: { finance: [{}] } }))).toEqual(UNKNOWN)
    expect(refusal(await taken.answer(orderId, { result: {} }))).toEqual(UNKNOWN)
    expect(refusal(await taken.package(orderId))).toEqual(UNKNOWN)
    expect(refusal(await taken.send('GET', `/releases/${'a'.repeat(64)}`))).toEqual(UNKNOWN)
    expect((await stateOf(orderId)).order).toMatchObject({ state: 'failed', failed: 'key_taken_back' })
    // a second click changes nothing, and a new code brings it back
    expect((await w.call(c.members.A.admin, 'POST', at(taken.id, '/take-back'))).status).toBe(200)
    expect(await actions(taken.id)).toEqual(['studio.runtime.created', 'studio.runtime.paired', 'studio.runtime.ordered', 'studio.runtime.key_taken_back'])
    const { code } = (await w.call(c.members.A.admin, 'POST', at(taken.id, '/code'))).body
    expect((await taken.pair(code)).status).toBe(200)
    expect((await taken.ask()).status).toBe(200)
  })

  test('a code that nobody used yet does not work after it was taken back', async () => {
    const { runtime, pairing } = await made()
    expect((await w.call(c.members.A.owner, 'POST', at(runtime.id, '/take-back'))).body).toMatchObject({ state: 'taken_back', codeExpiresAt: null })
    expect((await new MadeUpRuntime(w, w.clock).pair(pairing.code, {}, '10.2.0.1')).status).toBe(400)
  })

  test('a Runtime that was removed: its numbers and orders are gone, and it is not known any more', async () => {
    const gone = await connected()
    await order(gone)
    await gone.numbers({ started: 4 })
    const open = gone.ask({ wait: true, free: 0 })
    await Bun.sleep(50)
    expect((await w.call(c.members.A.admin, 'DELETE', at(gone.id))).status).toBe(204)
    expect(refusal(await open)).toEqual([401, 'unauthenticated', 'runtime_unknown'])
    expect(refusal(await gone.ask())).toEqual([401, 'unauthenticated', 'runtime_unknown'])
    for (const table of ['studio_runtime_orders', 'studio_runtime_numbers', 'studio_runtime_nonces']) expect(await w.t.admin.unsafe(`select 1 from ${table} where runtime_id = '${gone.id}'`)).toHaveLength(0)
    expect((await w.call(c.members.A.admin, 'DELETE', at(gone.id))).status).toBe(404)
  })

  test('a body that is not one: 400 that names the field and never what was in it; the row stays as it was', async () => {
    const before = await shown(program.id)
    for (const over of [
      { link: 0 }, { version: 'x' }, { areas: [{ ...TEST_AREA, id: 'Finance Dept' }] }, { areas: [{ ...TEST_AREA, open: -1 }] }, { busy: ['x'] }, { free: STUDIO_LINK_LIMITS.atOnce + 1 }, { releases: 'x' }, { health: null },
      { areas: Array.from({ length: STUDIO_LINK_LIMITS.areas + 1 }, (_, i) => ({ ...TEST_AREA, id: `a-${i}` })) }, { health: { ready: true, parts: ['The engine of Mia'], troubles: [] } },
    ]) {
      const sent = await program.ask(over)
      expect([over, sent.status]).toEqual([over, 400])
      expect(JSON.stringify(sent.body)).not.toMatch(/Finance Dept|Mia/)
    }
    expect((await program.send('POST', '/ask', '{"link":')).status).toBe(400)
    expect(await shown(program.id)).toEqual(before)
  })
})

describe('orders', () => {
  test('a try goes to the Runtime with its draft, and its result comes back; both are encrypted here, and the page is told', async () => {
    const program = await connected()
    const waiting = program.news({ wait: true })
    await Bun.sleep(50)
    const asked = performance.now()
    const orderId = await order(program)
    const { orders } = await waiting
    // it is told at once, and not with the next look
    expect(performance.now() - asked).toBeLessThan(1_500)
    expect(orders).toEqual([{ do: 'try', id: orderId, link: 1, area: 'try-out', start: { workflow: 'refund' }, input: { invoice: 'R-17', note: 'a secret of the person' } }])
    expect((await stateOf(orderId)).order).toMatchObject({ state: 'taken', kind: 'try', takenAt: new Date(w.clock.now), createdBy: c.members.A.editor.userId, failed: null })

    const file = await program.package(orderId)
    expect([file.status, file.headers.get('content-type'), file.headers.get('cache-control')]).toEqual([200, 'application/octet-stream', 'no-store'])
    const unpacked = unpackPackage(file.bytes)
    expect(unpacked).toMatchObject({ ok: true })
    if (unpacked.ok) expect([[...unpacked.files].map(([path, bytes]) => [path, new TextDecoder().decode(bytes)]), unpacked.release]).toEqual([[[FILES[0]!.path, FILES[0]!.content]], undefined])

    expect([(await program.answer(orderId, { result: { output: 'booked for Mia' } })).status, await stateOf(orderId)]).toMatchObject([200, { order: { state: 'done', endedAt: new Date(w.clock.now) }, answer: { result: { output: 'booked for Mia' } } }])
    // it is sent again when the answer was lost: the first one holds
    expect((await program.answer(orderId, { result: { output: 'another' } })).status).toBe(200)
    expect((await stateOf(orderId)).answer).toEqual({ result: { output: 'booked for Mia' } })
    expect((await program.package(orderId)).status).toBe(404)
    const [row] = await w.t.admin`select order_encrypted as o, answer_encrypted as a from studio_runtime_orders where id = ${orderId}`
    expect(Buffer.concat([row.o, row.a]).toString('latin1')).not.toMatch(/secret of the person|R-17|booked/)
  })

  test('two programs of one Runtime ask at the same moment: each order is given once', async () => {
    const program = await connected()
    const projectId = await project()
    const orders = await Promise.all(Array.from({ length: 12 }, () => order(program, { projectId })))
    const given = (await Promise.all(Array.from({ length: 6 }, () => program.news({ free: 3 })))).flatMap((news) => news.orders.map((o) => o.id))
    expect(given.sort()).toEqual([...orders].sort())
    expect((await program.news()).orders).toEqual([])
  })

  test('the program that took it stopped: given again after its time, three times at most; one that speaks of it keeps it', async () => {
    const program = await connected()
    const orderId = await order(program)
    expect((await program.news()).orders.map((o) => o.id)).toEqual([orderId])
    for (let i = 0; i < 3; i++) {
      w.clock.now += LEASE_MS - 1_000
      expect(await program.news({ busy: [orderId], free: 3 })).toMatchObject({ orders: [], stopped: [] })
    }
    // the other program of this Runtime does not get it meanwhile
    expect((await program.news()).orders).toEqual([])
    for (let tries = 2; tries <= TRIES; tries++) {
      w.clock.now += LEASE_MS + 1
      expect([tries, (await program.news()).orders.map((o) => o.id)]).toEqual([tries, [orderId]])
    }
    w.clock.now += LEASE_MS + 1
    expect((await program.news()).orders).toEqual([])
    expect((await watchRuntimes(w.t.db, w.clock.now)).ended).toBe(1)
    expect((await stateOf(orderId)).order).toMatchObject({ state: 'failed', failed: 'lost' })
    // the first program comes back with a result that nobody waits for: it changes nothing
    expect((await program.answer(orderId, { result: {} })).status).toBe(200)
    expect((await stateOf(orderId)).order.state).toBe('failed')
  })

  test('orders that wait for a person are named beside those that work: they stay with it, end like the others, and are not given again (FIN-5)', async () => {
    const program = await connected()
    const [works, waits, stopped] = [await order(program), await order(program), await order(program)]
    const first = await program.news()
    expect(first.orders).toHaveLength(3)
    // whoever does not name the list is not told how long it may be
    expect(first).not.toHaveProperty('waiting')
    expect(await program.news({ busy: [works, waits, stopped], waiting: [] })).toMatchObject({ waiting: STUDIO_LINK_LIMITS.waiting, orders: [], stopped: [] })
    await stop(stopped)
    for (let i = 0; i < 3; i++) {
      w.clock.now += LEASE_MS - 1_000
      expect(await program.news({ busy: [works], waiting: [waits, stopped], free: 15 })).toMatchObject({ orders: [], stopped: [stopped] })
    }
    // the other program of this Runtime gets neither of them
    expect((await program.news({ waiting: [] })).orders).toEqual([])
    // one that nobody names any more goes to whoever asks
    w.clock.now += LEASE_MS - 1_000
    await program.news({ busy: [works], waiting: [] })
    w.clock.now += 2_000
    expect((await program.news({ busy: [works], waiting: [] })).orders.map((o) => o.id)).toEqual([waits])
    // what waits wakes an open question like the others do
    const open = program.news({ busy: [works], waiting: [waits], free: 0, wait: true })
    await Bun.sleep(50)
    await stop(waits)
    expect((await open).stopped).toEqual([waits])
    const ids = (count: number) => Array.from({ length: count }, () => crypto.randomUUID())
    expect((await program.ask({ busy: ids(16), waiting: ids(100), free: 0 })).status).toBe(200)
    expect((await program.ask({ busy: ids(16), waiting: ids(101), free: 0 })).status).toBe(400)
  })

  test('a project that is deleted, or a branch of it, lets no Runtime go on with what it asked; how a judge of the library is measured goes on', async () => {
    const program = await connected()
    const [projectId, other] = [await project(), await project()]
    const studio = `/api/v1/orgs/${A}/studio`
    const made = await w.call(c.members.A.editor, 'POST', `${studio}/projects/${projectId}/branches`, { name: 'next', from: projectId })
    expect([made.status, made.body?.error]).toEqual([201, undefined])
    const branch = made.body.id as string
    const [works, waits, ofBranch, stays, judged] = [await order(program, { projectId }), await order(program, { projectId }), await order(program, { projectId: branch }), await order(program, { projectId: other }), await order(program, { projectId })]
    await w.t.admin`insert into studio_judge_measurements (org_id, id, ready, version, project_id, runtime, area, times, answers, created_at) values (${A}, ${judged}, 'tone', 1, ${projectId}, 'Made up', 'finance', 1, 20, now())`
    expect((await program.news({ free: 1 })).orders.map(({ id }) => id)).toEqual([works])
    const states = async () => Object.fromEntries(await Promise.all(Object.entries({ works, waits, ofBranch, stays, judged }).map(async ([name, id]) => [name, ((await w.t.admin`select state from studio_runtime_orders where id = ${id}`)[0] as { state: string }).state])))

    const { version } = (await w.call(c.members.A.editor, 'GET', `${studio}/projects/${branch}`)).body
    expect((await w.call(c.members.A.editor, 'DELETE', `${studio}/projects/${projectId}/branches/${branch}?version=${version}`)).status).toBe(204)
    expect(await states()).toEqual({ works: 'taken', waits: 'waiting', ofBranch: 'stopped', stays: 'waiting', judged: 'waiting' })
    // a Runtime whose question is open hears of it at once
    const open = program.news({ busy: [works], free: 0, wait: true })
    await Bun.sleep(50)
    expect((await w.call(c.members.A.editor, 'DELETE', `${studio}/projects/${projectId}`)).status).toBe(204)
    expect((await open).stopped).toEqual([works])
    expect(await states()).toEqual({ works: 'stopped', waits: 'stopped', ofBranch: 'stopped', stays: 'waiting', judged: 'waiting' })
    // nothing begins again with the project
    expect((await w.call(c.members.A.editor, 'POST', `${studio}/projects/${projectId}/bring-back`)).status).toBe(200)
    expect((await states()).waits).toBe('stopped')
  })

  test('both programs worked on it, because the first one was cut off: the result counts once, and the second hears that it can stop', async () => {
    const program = await connected()
    const orderId = await order(program)
    await program.news()
    w.clock.now += LEASE_MS + 1
    expect((await program.news()).orders).toHaveLength(1)
    expect((await program.answer(orderId, { result: { from: 'the first' } })).status).toBe(200)
    expect((await program.news({ busy: [orderId], free: 3 })).stopped).toEqual([orderId])
    await program.answer(orderId, { result: { from: 'the second' } })
    expect((await stateOf(orderId)).answer).toEqual({ result: { from: 'the first' } })
  })

  test('somebody stops it: before a Runtime took it nobody gets it, and later the Runtime hears so while its question is open', async () => {
    const program = await connected()
    const early = await order(program)
    await stop(early)
    expect((await program.news()).orders).toEqual([])
    const late = await order(program)
    await program.news()
    const open = program.news({ busy: [late], free: 0, wait: true })
    await Bun.sleep(50)
    await stop(late)
    expect(await open).toEqual({ orders: [], stopped: [late], releases: null })
    expect((await program.answer(late, { result: { too: 'late' } })).status).toBe(200)
    expect(await stateOf(late)).toMatchObject({ order: { state: 'stopped' }, answer: null })
    // a second click writes nothing
    await stop(late)
    expect((await actions(program.id)).filter((a) => a === 'studio.runtime.order_stopped')).toHaveLength(2)
  })

  test('the Runtime decides: what its settings do not take is refused before it is written down, and never given', async () => {
    // what the tests before have left waits no more: the round below counts its own
    await w.t.admin`update studio_runtime_orders set state = 'stopped', taken_until = null, ended_at = now() where state in ('waiting', 'taken')`
    const program = await connected()
    const refused = async (over: Partial<NewOrder> = {}) => order(program, over).then(() => 'taken', (err: { code: string; details?: { reason?: string } }) => err.details?.reason ?? err.code)
    expect(await refused({ area: 'finance' })).toBe('area_not_for_tests')
    expect(await refused({ area: 'nowhere' })).toBe('area_unknown')
    program.takes = ['releases', 'tests']
    await program.news()
    expect(await refused()).toBe('order_not_taken')
    expect(await refused({ do: 'tests', tests: null, times: 3 } as never)).toBe('taken')
    // a production Runtime refuses all of it; what was written down before is not given to it
    program.takes = ['releases']
    expect((await program.news()).orders).toEqual([])
    program.takes = []
    expect((await program.news()).orders).toEqual([])
    program.takes = ['try']
    expect((await program.news()).orders).toEqual([])
    // neither is one whose words this Runtime is too old for
    program.takes = ['tests']
    await w.t.admin`update studio_runtime_orders set link = 2 where runtime_id = ${program.id}`
    expect((await program.news()).orders).toEqual([])
    w.clock.now += WAITS_MS + 1
    expect(await refused()).toBe('runtime_silent')
    expect((await watchRuntimes(w.t.db, w.clock.now)).ended).toBe(1)
    expect(await w.t.admin`select failed from studio_runtime_orders where runtime_id = ${program.id}`).toEqual([{ failed: 'not_taken' }] as never)
    await w.call(c.members.A.admin, 'POST', at(program.id, '/take-back'))
    expect(await refused()).toBe('runtime_not_connected')
  })

  test('another Runtime of the same organisation: it hears of no order that is not its own, gets no draft and answers nothing', async () => {
    const [program, other] = [await connected(), await connected()]
    const orderId = await order(program)
    expect((await other.news()).orders).toEqual([])
    expect((await program.news()).orders).toHaveLength(1)
    expect([(await other.package(orderId)).status, (await other.answer(orderId, { failed: 'could_not_run', message: 'x' })).status]).toEqual([404, 404])
    expect((await other.news({ busy: [orderId] })).stopped).toEqual([orderId])
    expect((await stateOf(orderId)).order.state).toBe('taken')
    expect((await program.package(orderId)).status).toBe(200)
  })

  test('an order that is refused leaves nothing: an unknown version or project, one of another organisation, an input that is too large, too many at once', async () => {
    const program = await connected()
    const projectId = await project()
    const theirs = await project(B, c.members.B.editor)
    const codeOf = (over: Partial<NewOrder>) => order(program, { projectId, ...over }).then(() => 'taken', (err: { code: string; details?: { reason?: string } }) => err.details?.reason ?? err.code)
    expect(await codeOf({ version: 2 })).toBe('not_found')
    expect(await codeOf({ projectId: theirs })).toBe('not_found')
    expect(await codeOf({ runtimeId: crypto.randomUUID() })).toBe('not_found')
    expect(await codeOf({ input: 'x'.repeat(STUDIO_LINK_LIMITS.orderBytes) } as never)).toBe('limit_reached')
    expect(await w.t.admin`select 1 from studio_runtime_orders where runtime_id = ${program.id}`).toHaveLength(0)
    // 5 MB of an input go through as they are
    const large = { text: 'ä🧾'.repeat(900_000) }
    const orderId = await order(program, { projectId, input: large } as never)
    expect((await program.news()).orders).toMatchObject([{ id: orderId, input: large }])
    // the one that it has taken is not in the way of them
    for (let i = 0; i < OPEN_ORDERS; i++) await order(program, { projectId })
    expect(await codeOf({})).toBe('too_many_orders')
  })

  test('tries that a Runtime has taken leave room for tests and for other tries, until there are a hundred of them (FIN-5)', async () => {
    const program = await connected()
    const projectId = await project()
    const reasonOf = (over: Partial<NewOrder>) => order(program, { projectId, ...over }).then(() => 'taken', (err: { message: string; details?: { reason?: string } }) => `${err.details?.reason}: ${err.message}`)
    const add = (state: 'taken' | 'waiting', kind: 'try' | 'tests', count: number) => w.t.admin`
      insert into studio_runtime_orders (id, org_id, runtime_id, kind, link, area, project_id, project_version, order_encrypted, state, taken_at, taken_until, created_at, expires_at)
      select gen_random_uuid(), ${A}, ${program.id}, ${kind}, 1, 'try-out', ${projectId}, 1, 'x', ${state}, ${state === 'taken' ? new Date(w.clock.now) : null}, ${state === 'taken' ? new Date(w.clock.now + 90_000) : null}, now(), now() from generate_series(1, ${count})`
    // far more than the 50 orders that did not end, and nobody has to wait for them
    await add('taken', 'try', OPEN_TRIES - 1)
    expect(await reasonOf({})).toBe('taken')
    await add('taken', 'try', 1)
    expect(await reasonOf({})).toBe('too_many_orders: This Runtime has 100 tries that did not end. Stop those that nobody needs any more, such as one that still waits for an answer.')
    // tests do not wait for them. What the Runtime has not taken counts, of every kind, and so do the tests that run
    await add('taken', 'tests', 20)
    await add('waiting', 'try', OPEN_ORDERS - 22)
    expect(await reasonOf({ do: 'tests', tests: ['a-normal-case'], times: 1 } as never)).toBe('taken')
    expect(await reasonOf({ do: 'tests', tests: ['a-normal-case'], times: 1 } as never)).toStartWith('too_many_orders: This Runtime has 50 orders')
  })

  test('after 30 days what somebody typed in and what came of it are gone', async () => {
    const program = await connected()
    const orderId = await order(program)
    await program.news()
    await program.answer(orderId, { failed: 'package_refused', message: 'The agent "reader" has no goal.' })
    expect(await stateOf(orderId)).toMatchObject({ order: { state: 'failed', failed: 'package_refused' }, answer: { failed: 'package_refused', message: 'The agent "reader" has no goal.' } })
    await watchRuntimes(w.t.db, w.clock.now + ORDER_DAYS * DAY - 1)
    expect(await w.t.admin`select 1 from studio_runtime_orders where id = ${orderId}`).toHaveLength(1)
    await watchRuntimes(w.t.db, w.clock.now + ORDER_DAYS * DAY + 1)
    expect(await w.t.admin`select 1 from studio_runtime_orders where id = ${orderId}`).toHaveLength(0)
  })
})

describe('numbers', () => {
  const read = async (id: string, days = 30) => StudioRuntimeNumbers.parse((await w.call(c.members.A.viewer, 'GET', at(id, `/numbers?days=${days}`))).body)

  test('a day is told again and again: the newest numbers hold, and nothing is counted twice', async () => {
    const program = await connected()
    expect((await program.numbers({ started: 5, done: 2, costUsd: '0.120001' })).status).toBe(200)
    // the same request arrives a second time, then the day goes on
    await program.numbers({ started: 5, done: 2, costUsd: '0.120001' })
    await program.numbers({ started: 9, done: 6, failed: 1, costUsd: '0.5' }, { package: 'mails', started: 1, overdue: 1 }, { day: today(-1), started: 3, done: 3, canceled: 0, costUsd: '1.25' })
    expect(await read(program.id)).toEqual({
      from: today(-29), to: expect.any(String),
      days: [{ day: today(), started: 10, done: 6, failed: 1, canceled: 0, overdue: 1, costUsd: '0.5' }, { day: today(-1), started: 3, done: 3, failed: 0, canceled: 0, overdue: 0, costUsd: '1.25' }],
      packages: [{ area: 'finance', package: 'refunds', started: 12, done: 9, failed: 1, canceled: 0, overdue: 0, costUsd: '1.75' }, { area: 'finance', package: 'mails', started: 1, done: 0, failed: 0, canceled: 0, overdue: 1, costUsd: '0' }],
      more: false,
    })
    expect((await read(program.id, 1)).days.map((d) => d.day)).toEqual([today()])
    expect((await w.call(c.members.A.viewer, 'GET', at(program.id, '/numbers?days=0'))).status).toBe(400)
  })

  test('two lines of one day in one request, a day of a wrong clock, and what is no number', async () => {
    const program = await connected()
    expect((await program.numbers({ started: 1 }, { started: 2 }, { day: '2199-01-01', started: 7 }, { day: '2001-01-01', started: 7 })).status).toBe(200)
    expect((await read(program.id, L.numberDays)).days).toMatchObject([{ started: 2 }])
    // not only left out of the page: a day of the year 2199 would never be deleted
    expect(await w.t.admin`select 1 from studio_runtime_numbers where runtime_id = ${program.id}`).toHaveLength(1)
    for (const line of [{ started: -1 }, { started: 1.5 }, { costUsd: '-1' }, { costUsd: '1e3' }, { costUsd: 0.5 as never }, { day: '2026-02-30' }, { area: 'Finance' }, { package: 'Mia Chen' }]) expect([line, (await program.numbers(line)).status]).toEqual([line, 400])
    expect((await program.send('POST', '/numbers', '{"days":[]}')).status).toBe(400)
  })

  test('a day has room for so many lines: more are left out, and those that are there are written on', async () => {
    const [program, other] = [await connected(), await connected()]
    const most = STUDIO_LINK_LIMITS.linesOfDay
    const lines = (from: number, n: number, over = {}) => Array.from({ length: n }, (_, i) => ({ package: `p${from + i}`, started: 1, ...over }))
    const rows = async (of = program) => Number((await w.t.admin`select count(*) as n from studio_runtime_numbers where runtime_id = ${of.id} and day = ${today()}::date`)[0].n)
    const said = async (...days: Parameters<typeof program.numbers>) => {
      const sent = await program.numbers(...days)
      return [sent.status, sent.body]
    }
    expect(await said(...lines(0, most - 1))).toEqual([200, {}])
    // one more has room, the next two have not, and the line of the day before has its own
    expect(await said(...lines(most - 1, 3), { package: 'late', day: today(-1), started: 5 })).toEqual([200, { leftOut: 2 }])
    expect(await rows()).toBe(most)
    expect((await read(program.id, 2)).days).toMatchObject([{ day: today(), started: most }, { day: today(-1), started: 5 }])
    // the full day goes on: every line that is there is told anew, beside one that has no room
    expect(await said(...lines(1, most - 1, { started: 3 }), { package: 'q', started: 9 })).toEqual([200, { leftOut: 1 }])
    expect((await read(program.id, 1)).days).toMatchObject([{ started: 3 * (most - 1) + 1 }])
    // the day before has room of its own, also beside lines that are there
    expect(await said({ package: 'q', started: 9 }, { package: 'later', day: today(-1), started: 2 })).toEqual([200, { leftOut: 1 }])
    expect((await read(program.id, 2)).days[1]).toMatchObject({ day: today(-1), started: 7 })
    // nobody else has less room for it
    expect((await other.numbers({ started: 1 })).body).toEqual({})
    // and two requests at the same moment find it once
    const both = await Promise.all([other.numbers(...lines(0, 600)), other.numbers(...lines(600, 600))])
    expect(both.map(({ status }) => status)).toEqual([200, 200])
    expect(both.reduce((n, { body }) => n + (body.leftOut ?? 0), 0)).toBe(201)
    expect(await rows(other)).toBe(most)
  })

  test('days that no page shows any more are deleted', async () => {
    const program = await connected()
    await program.numbers({ day: today(-L.numberDays), started: 1 }, { started: 2 })
    await watchRuntimes(w.t.db, w.clock.now)
    expect((await w.t.admin`select started from studio_runtime_numbers where runtime_id = ${program.id} order by started`).map((r: { started: number }) => r.started)).toEqual([1, 2])
    await watchRuntimes(w.t.db, w.clock.now + DAY)
    expect((await w.t.admin`select started from studio_runtime_numbers where runtime_id = ${program.id}`).map((r: { started: number }) => r.started)).toEqual([2])
  })
})

describe('agents', () => {
  const NOON = () => new Date(w.clock.now).toISOString()
  const rows = (of: MadeUpRuntime) => w.t.admin`
    select area, package, agent, known_since as "knownSince", last_used_at as "lastUsedAt", asked_at as "askedAt", answers, took_ms as "tookMs", since, problem from studio_runtime_agents
    where runtime_id = ${of.id} order by area, package, agent` as Promise<Array<Record<string, unknown>>>
  const names = async (of: MadeUpRuntime) => (await rows(of)).map(({ area, agent }) => `${String(area)} ${String(agent)}`)
  const days = (of: MadeUpRuntime) => w.t.admin`
    select to_char(day, 'YYYY-MM-DD') as day, area, package, agent, runs, failed, trim_scale(cost_usd)::text as "costUsd" from studio_runtime_agent_numbers where runtime_id = ${of.id} order by day, area, package, agent` as Promise<Array<Record<string, unknown>>>

  test('what each agent did on a day: the newest numbers hold, and nothing is counted twice', async () => {
    const program = await connected()
    const line = { day: today(), area: 'finance', package: 'refunds', agent: 'reader' }
    expect([(await program.agents({ days: [{ runs: 5, failed: 1, costUsd: '0.120001' }] })).status, await days(program)]).toEqual([200, [{ ...line, runs: 5, failed: 1, costUsd: '0.120001' }]])
    // twice in one request, a day of the year 2199, and one of long ago
    await program.agents({ days: [{ runs: 6 }, { runs: 7, costUsd: '0.5' }, { agent: 'writer', runs: 2 }, { day: '2199-01-01', runs: 7 }, { day: '2001-01-01', runs: 7 }] })
    expect(await days(program)).toEqual([{ ...line, runs: 7, failed: 0, costUsd: '0.5' }, { ...line, agent: 'writer', runs: 2, failed: 0, costUsd: '0' }])
    await watchRuntimes(w.t.db, w.clock.now + (L.numberDays + 1) * DAY)
    expect(await days(program)).toEqual([])
  })

  test('what judges said of the runs of an agent: kept back, or of a program of before, is not known, and that is not none', async () => {
    const program = await connected()
    const marks = async () => (await w.t.admin`select agent, judged, score_sum::float8 as sum from studio_runtime_agent_numbers where runtime_id = ${program.id} order by agent`).map(({ agent, judged, sum }: Record<string, unknown>) => [agent, judged, sum])
    await program.agents({ days: [{ quality: { judged: 4, sum: '15.5' } }, { agent: 'writer', quality: { judged: 0, sum: '0' } }, { agent: 'zed' }] })
    expect(await marks()).toEqual([['reader', 4, 15.5], ['writer', 0, 0], ['zed', null, null]])
    // the settings keep the marks back from now on, and what was told before goes
    await program.agents({ days: [{ quality: null }] })
    expect(await marks()).toEqual([['reader', null, null], ['writer', 0, 0], ['zed', null, null]])
    for (const quality of [{ judged: -1, sum: '1' }, { judged: 1, sum: '-1' }, { judged: 1 }, { judged: 1.5, sum: '3' }]) expect((await program.agents({ days: [{ quality: quality as never }] })).status).toBe(400)
  })

  test('the list of an area takes the place of the one before, and an agent keeps since when it is known', async () => {
    const program = await connected()
    const first = NOON()
    const asked = { at: first, answers: false, since: first, tookMs: 120 }
    await program.agents({ areas: { finance: [{ lastUsedAt: first }, { agent: 'writer', asked, problem: 'no_connection' }], sales: [{}] } })
    const at = new Date(first)
    const none = { lastUsedAt: null, askedAt: null, answers: null, tookMs: null, since: null, problem: null }
    expect(await rows(program)).toEqual([
      { area: 'finance', package: 'refunds', agent: 'reader', knownSince: at, ...none, lastUsedAt: at },
      { area: 'finance', package: 'refunds', agent: 'writer', knownSince: at, ...none, askedAt: at, answers: false, tookMs: 120, since: at, problem: 'no_connection' },
      { area: 'sales', package: 'refunds', agent: 'reader', knownSince: at, ...none },
    ])
    w.clock.now += 60_000
    // the reader is gone, the writer answers again, another one is new; nothing was said of the other area
    const again = { at: NOON(), answers: true, since: NOON(), tookMs: 80 }
    expect((await program.agents({ areas: { finance: [{ agent: 'writer', asked: again }, { agent: 'zed' }] } })).body).toEqual({})
    const now = new Date(w.clock.now)
    expect(await rows(program)).toEqual([
      { area: 'finance', package: 'refunds', agent: 'writer', knownSince: at, ...none, askedAt: now, answers: true, tookMs: 80, since: now },
      { area: 'finance', package: 'refunds', agent: 'zed', knownSince: now, ...none },
      { area: 'sales', package: 'refunds', agent: 'reader', knownSince: at, ...none },
    ])
    // an area without agents, and an empty message
    expect([(await program.agents({ areas: { finance: [] } })).status, await names(program)]).toEqual([200, ['sales reader']])
    expect([(await program.agents({})).status, await names(program)]).toEqual([200, ['sales reader']])
  })

  test('how people reach an agent beside the Console: as it was told last, without a word that Studio does not know, and nothing of a Runtime that does not say it', async () => {
    const program = await connected()
    const doors = async () => (await w.t.admin`select agent, to_jsonb(doors) as doors from studio_runtime_agents where runtime_id = ${program.id} order by agent`).map(({ agent, doors }: { agent: string; doors: unknown }) => [agent, doors])
    await program.agents({ areas: { finance: [{ agent: 'a', doors: ['channel', 'public', 'by_post'] }, { agent: 'b', doors: [] }, { agent: 'c' }] } })
    expect(await doors()).toEqual([['a', ['channel', 'public']], ['b', []], ['c', null]])
    await program.agents({ areas: { finance: [{ agent: 'a', doors: [] }, { agent: 'b', doors: ['channel'] }, { agent: 'c' }] } })
    expect(await doors()).toEqual([['a', []], ['b', ['channel']], ['c', null]])
    expect((await program.agents({ areas: { finance: [{ agent: 'a', doors: ['A door!'] }] } })).status).toBe(400)
  })

  test('a clock that is ahead puts nothing into the future, and an agent that stands there twice counts once', async () => {
    const program = await connected()
    const [ahead, now] = [new Date(w.clock.now + DAY).toISOString(), new Date(w.clock.now)]
    const sent = await program.agents({ areas: { finance: [{ lastUsedAt: null }, { lastUsedAt: ahead, asked: { at: ahead, answers: true, since: '2026-01-04T09:00:00+02:00', tookMs: 0 } }] } })
    expect([sent.status, sent.body]).toEqual([200, {}])
    expect((await rows(program)).map(({ lastUsedAt, askedAt, since }) => [lastUsedAt, askedAt, since])).toEqual([[now, now, new Date('2026-01-04T07:00:00Z')]])
  })

  test('what is no message of agents is refused, and nothing of it is kept', async () => {
    const program = await connected()
    const asked = { at: NOON(), answers: true, since: NOON(), tookMs: 1 }
    for (const agent of [{ agent: 'Mia Chen' }, { package: '../x' }, { lastUsedAt: 'yesterday' }, { problem: 'The key sk-1 is wrong' }, { problem: 'x'.repeat(61) }, { asked: { ...asked, tookMs: -1 } }, { asked: { ...asked, tookMs: 2 ** 31 } }, { asked: { ...asked, answers: 'yes' as never } }, { asked: { at: asked.at } as never }]) {
      expect([agent, (await program.agents({ areas: { finance: [{ agent: 'good' }, agent] } })).status]).toEqual([agent, 400])
    }
    for (const day of [{ runs: -1 }, { runs: 1.5 }, { costUsd: '-1' }, { day: '2026-02-30' }, { agent: '' }]) expect([day, (await program.agents({ days: [day] })).status]).toEqual([day, 400])
    expect((await program.agents({ areas: { 'Finance Dept': [] } })).status).toBe(400)
    for (const body of ['', '[]', '{}', '{"days":[]}', 'null', '{"days":[],"areas":{}}']) expect([body, (await program.send('POST', '/agents', body)).status]).toEqual([body, 400])
    const tooMany = Array.from({ length: STUDIO_LINK_LIMITS.agents + 1 }, (_, n) => ({ agent: `a${n}` }))
    expect((await program.agents({ areas: { finance: tooMany } })).status).toBe(400)
    expect([await rows(program), await days(program)]).toEqual([[], []])
    // what a later Runtime says beside it is left out, and no text of it is kept
    expect((await program.agents({ areas: { finance: [{ note: 'Mia Chen' } as never] } })).status).toBe(200)
    expect(JSON.stringify(await rows(program))).not.toContain('Mia')
  })

  test('there is room for so many agents: more are left out, those that are there are written on, and nobody else has less room', async () => {
    const [program, other] = [await connected(), await connected()]
    const most = STUDIO_LINK_LIMITS.agentLinesOfDay
    const list = (from: number, count: number) => Array.from({ length: count }, (_, n) => ({ agent: `a${from + n}` }))
    const perArea = STUDIO_LINK_LIMITS.agents
    for (const [area, count] of [['one', perArea], ['two', perArea], ['three', most - 2 * perArea - 1]] as const) expect((await program.agents({ areas: { [area]: list(0, count) } })).body).toEqual({})
    expect((await program.agents({ areas: { four: list(0, 3) } })).body).toEqual({ leftOut: 2 })
    expect((await rows(program)).length).toBe(most)
    // an area that is told anew has its room back
    expect((await program.agents({ areas: { one: list(5, 10), four: list(0, 3) } })).body).toEqual({})
    expect((await rows(program)).length).toBe(2 * perArea + (most - 2 * perArea - 1) - perArea + 10 + 3)
    const day = (from: number, count: number) => list(from, count).map((line) => ({ ...line, runs: 1 }))
    for (let from = 0; from < most; from += 1_000) expect((await program.agents({ days: day(from, 1_000) })).body).toEqual({})
    expect((await program.agents({ days: [...day(most, 2), { agent: 'a0', runs: 9 }, { agent: 'late', day: today(-1), runs: 5 }] })).body).toEqual({ leftOut: 2 })
    expect((await days(program)).length).toBe(most + 1)
    expect((await days(program)).filter((line) => line.agent === 'a0')).toMatchObject([{ runs: 9 }])
    expect((await other.agents({ days: [{ runs: 1 }], areas: { finance: [{}] } })).body).toEqual({})
  }, 60_000)

  test('two requests at the same moment, an area that is gone from the settings, and a Runtime that is removed', async () => {
    const program = await connected()
    const both = await Promise.all(Array.from({ length: 4 }, () => program.agents({ days: [{ runs: 3 }], areas: { finance: [{}, { agent: 'writer' }], old: [{}] } })))
    expect(both.map(({ status }) => status)).toEqual([200, 200, 200, 200])
    expect([await names(program), (await days(program)).length]).toEqual([['finance reader', 'finance writer', 'old reader'], 1])
    await w.t.admin`update studio_runtime_agents set told_at = told_at - interval '31 days' where runtime_id = ${program.id} and area = 'old'`
    await program.agents({ areas: { finance: [{}] } })
    expect(await names(program)).toEqual(['finance reader'])
    expect((await w.call(c.members.A.admin, 'DELETE', at(program.id))).status).toBe(204)
    expect([await rows(program), await days(program)]).toEqual([[], []])
    expect((await program.agents({ areas: { finance: [{}] } })).status).toBe(401)
  })
})

describe('the list of releases', () => {
  let releases: StudioLinkRelease[] = []
  let keys: StudioLinkSigningKey[] = []
  const FILE = new Uint8Array([1, 2, 3])
  /** How often the whole list was read. */
  let reads = 0
  const list: ReleaseList = {
    list: async (tx) => {
      reads++
      return tx.orgId === A ? releases : []
    },
    keys: async (tx) => (tx.orgId === A ? keys : []),
    mark: async (tx) => (tx.orgId === A ? JSON.stringify([releases, keys]) : ''),
    file: async (tx, _runtimeId, digest) => (tx.orgId === A && releases.some((r) => r.digest === digest) ? FILE : null),
  }
  let app: WorldApp
  let link: StudioLinkService
  const release = (version: string, state: StudioLinkRelease['state'] = 'published'): StudioLinkRelease => ({ package: 'refunds', version, digest: version[0]!.repeat(64), file: { digest: 'f'.repeat(64), bytes: 3 }, state })

  beforeAll(() => {
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    link = new StudioLinkService({
      db: w.t.db, auditSink: w.deps.auditSink, places: w.deps.packagePlaces, objects: () => w.deps.objects, logger: log.logger, now: () => w.clock.now, keepers: {}, enabled: () => true, releases: list,
      encryptForOrg: (tx, ctx, plain) => w.deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => w.deps.keys.decryptForOrg(tx, ctx, value),
    })
    app = w.app({ deps: { studioLink: link } })
  })
  afterAll(() => link.close())

  test('a Runtime gets the whole list when it has another one, at once when it changes, and the file of each', async () => {
    const program = (await connected()).at(app)
    expect((await program.news()).releases).toBeNull()
    const open = program.news({ wait: true })
    await Bun.sleep(50)
    releases = [release('1.0.0'), release('2.0.0')]
    await w.t.db.withOrg(A, (tx) => releasesChanged(tx))
    const first = (await open).releases!
    expect(first.releases).toEqual(releases)
    // as long as nothing is new, nobody reads the whole list again
    reads = 0
    for (let n = 0; n < 3; n++) expect((await program.news({ releases: first.digest })).releases).toBeNull()
    expect(reads).toBe(0)
    // a Runtime that has none, for example after its database was set up again, gets it
    expect((await program.news()).releases).toEqual(first)
    const file = await program.send('GET', `/releases/${'2'.repeat(64)}`)
    expect([file.status, file.bytes]).toEqual([200, FILE])
    expect((await program.send('GET', `/releases/${'9'.repeat(64)}`)).status).toBe(404)
    // taken back while the Runtime was away for days: it is in the list that it gets when it is back
    releases = [release('1.0.0', 'taken_back'), release('2.0.0')]
    w.clock.now += 5 * DAY
    expect((await program.news({ releases: first.digest })).releases!.releases[0]!.state).toBe('taken_back')
    // the settings of a Runtime can refuse it
    program.takes = ['try']
    expect((await program.news()).releases).toBeNull()
  })

  test('it says with which keys the organisation signs, also before its first release, and at once when another key signs', async () => {
    const program = (await connected()).at(app)
    releases = []
    keys = [{ name: '2027', publicKey: 'made up', replacedAt: null }]
    const first = (await program.news()).releases!
    expect([first.releases, first.keys]).toEqual([[], keys])
    expect((await program.news({ releases: first.digest })).releases).toBeNull()
    const open = program.news({ releases: first.digest, wait: true })
    await Bun.sleep(50)
    keys = [{ name: '2028', publicKey: 'another one', replacedAt: null }, { name: '2027', publicKey: 'made up', replacedAt: '2027-12-01T08:00:00.000Z' }]
    await w.t.db.withOrg(A, (tx) => releasesChanged(tx))
    const next = (await open).releases!
    expect(next.keys).toEqual(keys)
    expect(next.digest).not.toBe(first.digest)
    keys = []
  })

  test('another organisation gets neither the list nor a file of it', async () => {
    releases = [release('3.0.0')]
    const program = (await connected(B, c.members.B.admin)).at(app)
    expect((await program.news()).releases).toBeNull()
    expect((await program.send('GET', `/releases/${'3'.repeat(64)}`)).status).toBe(404)
  })
})

describe('organisations', () => {
  test('the same Runtime is paired with two: each knows its own half, and nothing of the other', async () => {
    const first = await made('In A')
    const second = await made('In B', B, c.members.B.admin)
    const program = new MadeUpRuntime(w, w.clock)
    await program.pair(first.pairing.code)
    await program.news()
    const orderId = await order(program)
    // the same program with the same key, and the code of the other organisation
    expect((await program.pair(second.pairing.code)).body).toMatchObject({ runtimeId: second.runtime.id, name: 'In B' })
    program.areas = [{ ...TEST_AREA, id: 'only-in-b' }]
    expect(await program.news()).toEqual({ orders: [], stopped: [], releases: null })
    expect((await program.package(orderId)).status).toBe(404)
    expect((await program.answer(orderId, { result: {} })).status).toBe(404)
    await program.numbers({ started: 8 })
    expect((await stateOf(orderId)).order.state).toBe('waiting')
    expect((await shown(first.runtime.id)).areas.map((a) => a.id)).toEqual(['finance', 'try-out'])
    expect((await w.call(c.members.A.viewer, 'GET', at(first.runtime.id, '/numbers'))).body.days).toEqual([])
    // signed with the right key, but in the name of the row of A: it is this program too, which A had paired
    expect((await program.ask({}, { id: first.runtime.id })).status).toBe(200)
    await w.call(c.members.A.admin, 'POST', at(first.runtime.id, '/take-back'))
    expect(refusal(await program.ask({}, { id: first.runtime.id }))).toEqual([401, 'unauthenticated', 'runtime_unknown'])
    expect((await program.ask()).status).toBe(200)
  })

  test('an organisation is deleted or suspended while a Runtime is connected: it is not known any more, also in an open question', async () => {
    const owner = await w.signIn(uniqueEmail('stu12-gone'))
    const org = (await w.call(owner, 'POST', '/api/v1/orgs', { name: 'Gone', slug: `stu12-gone-${Date.now().toString(36)}` })).body.org.id as string
    const { runtime, pairing } = await made('Left behind', org, owner)
    const program = new MadeUpRuntime(w, w.clock)
    await program.pair(pairing.code, {}, '10.3.0.1')
    expect((await program.ask()).status).toBe(200)
    await w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'test', suspended_by = 'test' where id = ${org}`
    expect(refusal(await program.ask())).toEqual([401, 'unauthenticated', 'runtime_unknown'])
    await w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${org}`
    expect((await program.ask()).status).toBe(200)

    const open = program.ask({ wait: true })
    await Bun.sleep(50)
    await w.t.admin`update organizations set deleted_at = now() where id = ${org}`
    // the question that was open ends with the next look, and every one after it is refused
    expect(refusal(await open)).toEqual([401, 'unauthenticated', 'runtime_unknown'])
    expect(refusal(await program.numbers({ started: 1 }))).toEqual([401, 'unauthenticated', 'runtime_unknown'])
    await w.t.admin`delete from organizations where id = ${org}`.catch(() => undefined)
    expect(refusal(await program.ask())).toEqual([401, 'unauthenticated', 'runtime_unknown'])
    expect(runtime.id).toBe(program.id)
  })

  test('the switch studio.enabled is off: a Runtime hears so and is not forgotten, a code is refused and not used up, and the pages answer 403', async () => {
    const program = await connected()
    const { pairing } = await made()
    const switches = staticFlagSource()
    switches.rows.set('studio.enabled', { enabled: false, percent: 0 })
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const flags = new FlagService({ env: 'test', source: switches, logger: log.logger })
    await flags.start()
    const link = new StudioLinkService({
      db: w.t.db, auditSink: w.deps.auditSink, places: w.deps.packagePlaces, objects: () => w.deps.objects, logger: log.logger, now: () => w.clock.now, keepers: {}, enabled: (orgId) => flags.isEnabled('studio.enabled', { orgId }),
      encryptForOrg: (tx, ctx, plain) => w.deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => w.deps.keys.decryptForOrg(tx, ctx, value),
    })
    try {
      const app = w.app({ deps: { flags, studioLink: link } })
      for (const sent of [await program.at(app).ask(), await program.numbers({ started: 1 }), await new MadeUpRuntime(app, w.clock).pair(pairing.code, {}, '10.4.0.1')]) {
        expect([sent.status, sent.body.error]).toEqual([403, expect.objectContaining({ code: 'feature_disabled', details: { flag: 'studio.enabled' } })])
      }
      expect((await app.call(c.members.A.owner, 'GET', runtimes())).status).toBe(403)
      switches.rows.set('studio.enabled', { enabled: true, percent: 100 })
      await flags.refresh()
      expect((await program.ask()).status).toBe(200)
      expect((await new MadeUpRuntime(app, w.clock).pair(pairing.code, {}, '10.4.0.1')).status).toBe(200)
    } finally {
      flags.stop()
      await link.close()
    }
  })
})

test('a Runtime that nobody brought up to date: what the first programs sent is taken as it was, and shown', async () => {
  const { runtime, pairing } = await made('Plant of the first version')
  const program = new MadeUpRuntime(w, w.clock)
  expect((await program.pair(pairing.code, { ...first.pair, code: pairing.code, publicKey: program.publicKey }, '10.3.0.2')).status).toBe(200)
  const asked = await program.send('POST', '/ask', JSON.stringify({ ...first.ask, wait: false }))
  // it had an order that is not known here, and may drop it
  expect([asked.status, asked.body]).toEqual([200, { orders: [], stopped: first.ask.busy, releases: null }])
  expect(await shown(runtime.id)).toMatchObject({ state: 'connected', version: first.ask.version, takes: first.ask.takes, health: first.ask.health, areas: first.ask.areas })
  const [line] = first.numbers.days
  expect((await program.send('POST', '/numbers', JSON.stringify({ days: [{ ...line, day: today() }] }))).status).toBe(200)
  const told = StudioRuntimeNumbers.parse((await w.call(c.members.A.viewer, 'GET', at(runtime.id, '/numbers'))).body)
  expect(told.packages).toEqual([{ area: 'finance', package: 'refunds', started: 12, done: 9, failed: 1, canceled: 0, overdue: 0, costUsd: '1.75' }])
  for (const answer of first.answers) {
    const orderId = await order(program)
    expect((await program.news()).orders.map(({ id }) => id)).toEqual([orderId])
    expect((await program.send('POST', `/orders/${orderId}/answer`, JSON.stringify(answer))).status).toBe(200)
    const state = (await stateOf(orderId)).order.state
    expect(state).toBe('failed' in answer ? 'failed' : 'done')
  }
})

test('a question with nothing new stays open, and ends when the process stops', async () => {
  const log = createCapturingLogger({ env: 'test', version: 'test' })
  const link = new StudioLinkService({
    db: w.t.db, auditSink: w.deps.auditSink, places: w.deps.packagePlaces, objects: () => w.deps.objects, logger: log.logger, now: () => w.clock.now, keepers: {}, enabled: () => true,
    encryptForOrg: (tx, ctx, plain) => w.deps.keys.encryptForOrg(tx, ctx, plain), decryptForOrg: (tx, ctx, value) => w.deps.keys.decryptForOrg(tx, ctx, value),
  })
  const program = (await connected()).at(w.app({ deps: { studioLink: link } }))
  let answered = false
  const open = program.ask({ wait: true }).then((sent) => ((answered = true), sent))
  await Bun.sleep(300)
  expect(answered).toBe(false)
  await link.close()
  expect([(await open).status, (await open).body]).toEqual([200, { orders: [], stopped: [], releases: null }])
})

test('one Runtime that asks without end is told to wait; the others are not', async () => {
  const [busy, quiet] = [await connected(), await connected()]
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let i = 0; i < 100; i++) await busy.ask({ free: 0 })
  }))
  const sent = await busy.ask()
  expect([sent.status, sent.body.error.code, Number(sent.headers.get('retry-after')) > 0]).toEqual([429, 'rate_limited', true])
  expect((await quiet.ask()).status).toBe(200)
})

test('the routes are those of the messages, with their sizes', () => {
  const link = Object.values(STUDIO_LINK_ROUTES)
  expect(link.map((route) => `${route.method} ${route.path}`).sort()).toEqual([
    'GET /api/v1/studio-link/content-rules/:digest', 'GET /api/v1/studio-link/mail-designs/:digest', 'GET /api/v1/studio-link/orders/:orderId/files/:fileId', 'GET /api/v1/studio-link/orders/:orderId/package', 'GET /api/v1/studio-link/releases/:digest', 'POST /api/v1/studio-link/agents', 'POST /api/v1/studio-link/ask', 'POST /api/v1/studio-link/case-sets', 'POST /api/v1/studio-link/cases', 'POST /api/v1/studio-link/now', 'POST /api/v1/studio-link/numbers', 'POST /api/v1/studio-link/orders/:orderId/answer', 'POST /api/v1/studio-link/orders/:orderId/progress', 'POST /api/v1/studio-link/pair', 'POST /api/v1/studio-link/proofs', 'POST /api/v1/studio-link/source-tables', 'POST /api/v1/studio-link/sources', 'POST /api/v1/studio-link/tests', 'POST /api/v1/studio-link/use',
  ])
  expect(STUDIO_LINK_ROUTES['studioLink.ask'].maxBodyBytes).toBe(STUDIO_LINK_LIMITS.askBytes)
  expect(STUDIO_LINK_ROUTES['studioLink.agents'].maxBodyBytes).toBe(STUDIO_LINK_LIMITS.agentsBytes)
  expect(STUDIO_LINK_ROUTES['studioLink.now'].maxBodyBytes).toBe(STUDIO_LINK_LIMITS.nowBytes)
  expect(STUDIO_LINK_ROUTES['studioLink.proofs'].maxBodyBytes).toBe(STUDIO_LINK_LIMITS.proofsBytes)
  expect(STUDIO_LINK_ROUTES['studioLink.use'].maxBodyBytes).toBe(STUDIO_LINK_USE_LIMITS.bytes)
  expect(STUDIO_LINK_ROUTES['studioLink.sources'].maxBodyBytes).toBe(STUDIO_LINK_SOURCE_LIMITS.bytes)
  expect(STUDIO_LINK_ROUTES['studioLink.sourceTables'].maxBodyBytes).toBe(STUDIO_LINK_SOURCE_LIMITS.tablesBytes)
  expect(STUDIO_LINK_ROUTES['studioLink.answer'].maxBodyBytes).toBe(STUDIO_LINK_LIMITS.resultBytes)
  expect(STUDIO_LINK_ROUTES['studioLink.progress'].maxBodyBytes).toBeGreaterThan(TRY_LIMITS.progressBytes)
  // nobody can approve, stop, activate or read anything in a Runtime: this is all there is
  expect(Object.keys(ROUTES).filter((id) => id.startsWith('studioLink.')).sort()).toEqual(['studioLink.agents', 'studioLink.answer', 'studioLink.ask', 'studioLink.caseSets', 'studioLink.cases', 'studioLink.contentRules', 'studioLink.file', 'studioLink.mailDesign', 'studioLink.now', 'studioLink.numbers', 'studioLink.package', 'studioLink.pair', 'studioLink.progress', 'studioLink.proofs', 'studioLink.release', 'studioLink.sourceTables', 'studioLink.sources', 'studioLink.tests', 'studioLink.use'])
})
