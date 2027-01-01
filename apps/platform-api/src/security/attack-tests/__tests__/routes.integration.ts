/**
 * The routes of attack tests (SCN-6), end to end against a real database, with a network of the test's own: a target
 * is added, ownership is proven, an owner accepts the agreement with a fresh sign-in, a run starts (and stands still
 * without a runner) and is stopped. It also checks what the gateway and the service refuse: a target that resolves to
 * a cloud's metadata service or an inner address, an address that is not under `.test`, a run before proof or before
 * an agreement, an agreement without a fresh sign-in, a viewer who may not write, and another organisation that sees
 * none of it. Every change leaves an audit row.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ATTACK_TEST_LIMITS, type AttackTest, type AttackTestTarget } from '@nexgile/platform-client'
import { changeFlag } from '../../../flags/store.ts'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { attackTestEnv, type TargetReach } from '../env.ts'
import { unprovenOf } from '../service.ts'

setDefaultTimeout(60_000)

// A Monday at noon UTC: the agreement's window is open at this hour, and the sign-ins the world makes are fresh here.
const NOON = Date.UTC(2027, 0, 4, 12, 0, 0)
const PUBLIC_IP = '93.184.216.34'

let w: OrgsWorld
let app: WorldApp
let A: string
let B: string
let aPeople: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
let bOwner: Person

// The network the test stands in for: which IPs a host resolves to, and the token served at its proof file.
const resolveTo = new Map<string, readonly string[]>()
const served = new Map<string, string>()
const reach: Partial<TargetReach> = {
  resolve: async (host) => resolveTo.get(host) ?? [PUBLIC_IP],
  readText: async (url) => {
    const address = new URL(url).hostname
    const text = served.get(address)
    return text === undefined ? { status: 404, text: '' } : { status: 200, text }
  },
  txt: { resolveTxt: async () => [] },
}

const at = (path: string, org = A) => `/api/v1/orgs/${org}/attack-tests${path}`
const ask = (who: Person | null, method: string, path: string, body?: unknown, org = A) => app.call(who, method, at(path, org), body)
const actions = async (org = A) => (await w.t.admin`select action from audit_events where org_id = ${org} and action like 'attack_test.%' order by id`).map((r: { action: string }) => r.action)

const AGREEMENT = {
  addresses: [] as string[], // filled per target
  window: { days: [0, 1, 2, 3, 4, 5, 6], fromHour: 0, toHour: 23, timeZone: 'UTC' },
  ratePerSecond: ATTACK_TEST_LIMITS.ratePerSecond,
  accounts: ['tester@acme.test'],
  contact: 'the security team, on the usual channel',
}
const START = { checks: ['sign_in', 'injection'] as const, limitUsd: ATTACK_TEST_LIMITS.usd }

/** Adds a target, serves its token, and proves it is owned. Returns the proven target. */
async function provenTarget(address: string, who: Person = aPeople.owner): Promise<AttackTestTarget> {
  const added = await ask(who, 'POST', '/targets', { address, proof: 'file' })
  expect([added.status, added.text.slice(0, 300)]).toEqual([201, added.text.slice(0, 300)])
  served.set(address, added.body.token)
  const verified = await ask(who, 'POST', `/targets/${(await targetIdFor(address, who))}/verify`)
  expect(verified.status).toBe(200)
  return verified.body
}

async function targetIdFor(address: string, who: Person = aPeople.owner): Promise<string> {
  const list = await ask(who, 'GET', '/targets')
  return (list.body as AttackTestTarget[]).find((t) => t.address === address)!.id
}

beforeAll(async () => {
  w = await orgsWorld()
  w.clock.now = NOON
  app = w.app({ deps: { attackTestReach: reach } })
  const ctx = await twoOrgs(w, 'attack')
  A = ctx.orgA.id
  B = ctx.orgB.id
  aPeople = ctx.members.A
  bOwner = ctx.members.B.owner
  await changeFlag(w.t.db, 'cloud.attack_tests', () => ({ enabled: true, allowOrgs: [A, B] }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCN-6 integration test' })
  await app.deps.flags.refresh()
})
afterAll(() => w?.close())
beforeEach(() => {
  w.clock.now = NOON
  resolveTo.clear()
  served.clear()
})

describe('the whole flow', () => {
  test('add, prove, accept with a fresh sign-in, run (stands still without a runner), stop — and the audit', async () => {
    const address = `shop-${Date.now().toString(36)}.acme.test`
    const target = await provenTarget(address)
    expect([target.ownership, target.refusal]).toEqual(['proven', null])
    const id = target.id

    // A run before an agreement is refused.
    const early = await ask(aPeople.owner, 'POST', '', { targetId: id, ...START })
    expect([early.status, early.body.error?.code]).toEqual([412, 'precondition_failed'])

    // Accept the agreement (a fresh sign-in is in force here).
    const accepted = await ask(aPeople.owner, 'PUT', `/targets/${id}/agreement`, { ...AGREEMENT, addresses: [address], version: 0 })
    expect([accepted.status, accepted.body.acceptedBy]).toEqual([200, aPeople.owner.userId])

    // Now a run starts: it is queued, waiting for a runner to pick it up. No jobs run in this test, so it stays
    // queued and nothing leaves (no request has been made).
    const started = await ask(aPeople.owner, 'POST', '', { targetId: id, ...START })
    expect([started.status, started.body.status]).toEqual([202, 'queued'])
    const run: AttackTest = started.body
    expect(run.counts.requests).toBe(0)

    const got = await ask(aPeople.owner, 'GET', `/${run.id}`)
    expect(got.body.id).toBe(run.id)

    const stopped = await ask(aPeople.owner, 'POST', `/${run.id}/stop`)
    expect([stopped.status, stopped.body.status, stopped.body.stoppedBy]).toEqual([200, 'stopped', aPeople.owner.userId])

    expect(await actions()).toEqual(['attack_test.target_added', 'attack_test.verified', 'attack_test.agreed', 'attack_test.started', 'attack_test.stopped'])
  })
})

describe('what is refused', () => {
  test('a target that resolves to a cloud metadata service is not proven', async () => {
    const address = `meta-${Date.now().toString(36)}.acme.test`
    const added = await ask(aPeople.owner, 'POST', '/targets', { address, proof: 'file' })
    served.set(address, added.body.token)
    resolveTo.set(address, ['169.254.169.254'])
    const verified = await ask(aPeople.owner, 'POST', `/targets/${added.body ? await targetIdFor(address) : ''}/verify`)
    expect([verified.body.ownership, verified.body.refusal]).toEqual(['unproven', 'cloud_metadata'])
  })

  test('a target that resolves to an inner address is not proven', async () => {
    const address = `inner-${Date.now().toString(36)}.acme.test`
    const added = await ask(aPeople.owner, 'POST', '/targets', { address, proof: 'file' })
    served.set(address, added.body.token)
    resolveTo.set(address, ['127.0.0.1'])
    const verified = await ask(aPeople.owner, 'POST', `/targets/${await targetIdFor(address)}/verify`)
    expect([verified.body.ownership, verified.body.refusal]).toEqual(['unproven', 'internal_address'])
  })

  test('an address that is not under .test is refused, and nothing of it is kept', async () => {
    const bad = await ask(aPeople.owner, 'POST', '/targets', { address: 'shop.acme.example.com', proof: 'file' })
    expect([bad.status, bad.body.error.code, bad.body.error.details]).toEqual([400, 'validation_failed', { reason: 'ending', field: 'address' }])
    expect(((await ask(aPeople.owner, 'GET', '/targets')).body as AttackTestTarget[]).map((one) => one.address)).not.toContain('shop.acme.example.com')
  })

  test('where the installation allows a domain, a name below it is proven, agreed to and run against like any other, until the domain is taken out', async () => {
    const domains = app.deps.config.attackTestDomains
    const env = attackTestEnv(app.deps)
    expect(domains).toEqual([])
    const opened = w.app({ config: { attackTestDomains: ['staging.example.org'] }, deps: { attackTestReach: reach } })
    await opened.deps.flags.refresh()
    const call = (method: string, path: string, body?: unknown) => opened.call(aPeople.owner, method, at(path), body)
    const address = `shop-${Date.now().toString(36)}.staging.example.org`
    // the one without the setting still says no, and so does this one to what is beside the domain
    expect((await ask(aPeople.owner, 'POST', '/targets', { address, proof: 'file' })).status).toBe(400)
    const beside = await call('POST', '/targets', { address: 'shop.example.org', proof: 'file' })
    // what is allowed may be the domain of another organisation: the answer does not say it
    expect([beside.status, beside.text.includes('staging')]).toEqual([400, false])
    const added = await call('POST', '/targets', { address, proof: 'file' })
    expect([added.status, added.body.proofAt]).toEqual([201, `https://${address}/.well-known/nexgile-attack-test.txt`])
    const id = ((await call('GET', '/targets')).body as AttackTestTarget[]).find((one) => one.address === address)!.id
    // no proof, no agreement: nothing starts
    expect((await call('POST', '', { targetId: id, ...START })).status).toBe(412)
    expect((await call('POST', `/targets/${id}/verify`)).body).toMatchObject({ ownership: 'lost', refusal: 'not_owned' })
    served.set(address, added.body.token)
    expect((await call('POST', `/targets/${id}/verify`)).body).toMatchObject({ ownership: 'proven', refusal: null })
    const agreed = (accounts: string[]) => call('PUT', `/targets/${id}/agreement`, { ...AGREEMENT, addresses: [address], accounts, version: 0 })
    const real = await agreed(['anna@example.org'])
    expect([real.status, real.body.error.details]).toEqual([400, { reason: 'ending', field: 'accounts' }])
    expect((await agreed(['anna@staging.example.org'])).status).toBe(200)
    const started = await call('POST', '', { targetId: id, ...START })
    expect([started.status, started.body.status]).toEqual([202, 'queued'])
    await call('POST', `/${started.body.id}/stop`)
    // taken out of the setting: the proof does not hold any more, whatever stands at the address
    expect(await unprovenOf(env, A, [address])).toEqual({ address, refusal: 'not_test_tld' })
    const again = await ask(aPeople.owner, 'POST', '', { targetId: id, ...START })
    expect([again.status, again.body.error.code]).toEqual([412, 'precondition_failed'])
  })

  test('a run needs proof: an unproven target cannot be run against', async () => {
    const address = `unproven-${Date.now().toString(36)}.acme.test`
    const added = await ask(aPeople.owner, 'POST', '/targets', { address, proof: 'file' })
    const id = await targetIdFor(address)
    await ask(aPeople.owner, 'PUT', `/targets/${id}/agreement`, { ...AGREEMENT, addresses: [address], version: 0 })
    const started = await ask(aPeople.owner, 'POST', '', { targetId: id, ...START })
    expect([started.status, started.body.error?.code]).toEqual([412, 'precondition_failed'])
    void added
  })

  test('each wrong body is refused with the field that is wrong, and nothing of it is kept', async () => {
    const wrong = async (method: string, path: string, body: unknown) => {
      const { status, body: said } = await ask(aPeople.owner, method, path, body)
      return [status, said.error?.details?.map?.((d: { path: string }) => d.path)[0] ?? said.error?.code]
    }
    for (const address of ['', ' ', 'https://x.test/a', 'x.test:8443', 'a b.test', 'x.test/../y', '169.254.169.254', `${'a'.repeat(64)}.test`]) expect([address, ...(await wrong('POST', '/targets', { address, proof: 'file' }))]).toEqual([address, 400, 'body.address'])
    expect(await wrong('POST', '/targets', { address: 'x.acme.test', proof: 'mail' })).toEqual([400, 'body.proof'])
    expect(await wrong('POST', '/targets', { address: 'x.acme.test', proof: 'dns', repositoryId: 'acme/shop' })).toEqual([400, 'body.repositoryId'])

    const target = await provenTarget('bodies.acme.test')
    expect(await wrong('POST', '/targets', { address: 'BODIES.acme.test', proof: 'dns' })).toEqual([409, 'conflict'])
    const agree = (over: object) => wrong('PUT', `/targets/${target.id}/agreement`, { ...AGREEMENT, addresses: [target.address], version: 0, ...over })
    expect(await agree({ contact: ' ' })).toEqual([400, 'body.contact'])
    for (const account of ['somebody', 'a b@shop.test', 'x@10.0.0.1', 'x@shop.test/']) expect([account, ...(await agree({ accounts: [account] }))]).toEqual([account, 400, 'body.accounts.0'])
    expect(await agree({ accounts: ['tester@acme.test', 'somebody@example.com'] })).toEqual([400, 'validation_failed'])
    expect(await agree({ addresses: ['https://x.test'] })).toEqual([400, 'body.addresses.0'])
    expect(await agree({ ratePerSecond: 21 })).toEqual([400, 'body.ratePerSecond'])
    expect(await agree({ window: { ...AGREEMENT.window, timeZone: 'Nowhere/Land' } })).toEqual([400, 'body.window.timeZone'])
    expect(await agree({ window: { ...AGREEMENT.window, fromHour: 5, toHour: 5 } })).toEqual([400, 'body.window.toHour'])
    expect((await ask(aPeople.owner, 'GET', `/targets/${target.id}/agreement`)).body).toBeNull()

    await ask(aPeople.owner, 'PUT', `/targets/${target.id}/agreement`, { ...AGREEMENT, addresses: [target.address], version: 0 })
    expect(await wrong('POST', '', { targetId: target.id, checks: Array(9).fill('files'), limitUsd: 5 })).toEqual([400, 'body.checks'])
    const run = await ask(aPeople.owner, 'POST', '', { targetId: target.id, checks: ['files', 'files', 'limits'], limitUsd: 5 })
    expect([run.status, run.body.checks]).toEqual([202, ['files', 'limits']])
    for (const cursor of ['abc', '-1', '99999999999999']) expect((await ask(aPeople.owner, 'GET', `/${run.body.id}/requests?cursor=${Buffer.from(cursor).toString('base64url')}`)).status).toBe(400)
  })

  test('one address, one run at a time, also through the agreement of another target and for two starts at the same moment', async () => {
    const [one, two] = [await provenTarget('pace-one.acme.test'), await provenTarget('pace-two.acme.test')]
    for (const target of [one, two]) await ask(aPeople.owner, 'PUT', `/targets/${target.id}/agreement`, { ...AGREEMENT, addresses: [one.address, two.address], version: 0 })
    const both = await Promise.all([one, two, one].map((target) => ask(aPeople.owner, 'POST', '', { targetId: target.id, ...START })))
    expect(both.map(({ status }) => status).sort()).toEqual([202, 409, 409])
    const open = both.find(({ status }) => status === 202)!.body.id
    expect(both.filter(({ status }) => status === 409).map(({ body }) => body.error.details)).toEqual([{ reason: 'run_open', runId: open }, { reason: 'run_open', runId: open }])
    await ask(aPeople.owner, 'POST', `/${open}/stop`)
    expect((await ask(aPeople.owner, 'POST', '', { targetId: two.id, ...START })).status).toBe(202)
  })

  test('Stop now on a run at work: it is stopping, and pressed once more it is over', async () => {
    const target = await provenTarget('stopping.acme.test')
    await ask(aPeople.owner, 'PUT', `/targets/${target.id}/agreement`, { ...AGREEMENT, addresses: [target.address], version: 0 })
    const { id } = (await ask(aPeople.owner, 'POST', '', { targetId: target.id, ...START })).body
    await w.t.admin`update attack_tests set status = 'running', reason = null, started_at = now() where id = ${id}`
    const first = await ask(aPeople.editor, 'POST', `/${id}/stop`)
    expect([first.status, first.body.status, first.body.reason, first.body.stoppedBy]).toEqual([200, 'stopping', null, aPeople.editor.userId])
    const second = await ask(aPeople.owner, 'POST', `/${id}/stop`)
    expect([second.body.status, second.body.reason, second.body.stoppedBy, second.body.endedAt !== null]).toEqual(['stopped', 'person_stopped', aPeople.editor.userId, true])
  })

  test('who chooses the repository of a target, and who sees its name and the holes', async () => {
    const target = await provenTarget('placed.acme.test')
    const [installation, repositoryId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${installation}, ${A}, 'github', '700900', 'made-up', 'organization', 'selected', ${{ metadata: 'read' }}::jsonb, ${aPeople.admin.userId}, now(), now())`
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
      values (${repositoryId}, ${A}, ${installation}, 'github', '800900', 'acme/placed', 'main', true, 'https://github.com/acme/placed', 'https://github.com/acme/placed.git', now(), now())`
    const path = `/targets/${target.id}/repository`
    for (const who of [aPeople.editor, aPeople.viewer]) expect((await ask(who, 'PUT', path, { repositoryId })).status).toBe(403)
    expect((await ask(bOwner, 'PUT', path, { repositoryId })).status).toBe(404)
    expect((await ask(bOwner, 'PUT', path, { repositoryId }, B)).status).toBe(404)
    expect((await ask(aPeople.admin, 'PUT', path, {})).status).toBe(400)
    expect((await ask(aPeople.admin, 'PUT', path, { repositoryId })).body.repository).toEqual({ id: repositoryId, fullName: 'acme/placed' })
    expect((await ask(aPeople.viewer, 'GET', `/targets/${target.id}`)).body).toMatchObject({ repository: { fullName: 'acme/placed' }, isRepositoryHidden: false })

    await w.t.admin`update repositories set removed_at = now() where id = ${repositoryId}`
    expect((await ask(aPeople.viewer, 'GET', `/targets/${target.id}`)).body).toMatchObject({ repository: null, isRepositoryHidden: true })
    expect((await ask(aPeople.admin, 'POST', '/targets', { address: 'placed-too.acme.test', proof: 'dns', repositoryId })).status).toBe(404)
    expect((await ask(aPeople.admin, 'PUT', path, { repositoryId: null })).body).toMatchObject({ repository: null, isRepositoryHidden: false })
  })

  test('accepting an agreement needs a fresh sign-in', async () => {
    const address = `fresh-${Date.now().toString(36)}.acme.test`
    const target = await provenTarget(address)
    // Let the sign-in go stale (older than the fresh-auth window), the window stays open.
    w.clock.now = NOON + (ATTACK_TEST_LIMITS.acceptAuthAgeSeconds + 60) * 1000
    const stale = await ask(aPeople.owner, 'PUT', `/targets/${target.id}/agreement`, { ...AGREEMENT, addresses: [address], version: 0 })
    expect([stale.status, stale.body.error?.code]).toEqual([401, 'reauth_required'])
    // A fresh sign-in, and it is accepted.
    const fresh = await w.signIn(aPeople.owner.email, { prompt: 'login' })
    const ok = await ask(fresh, 'PUT', `/targets/${target.id}/agreement`, { ...AGREEMENT, addresses: [address], version: 0 })
    expect(ok.status).toBe(200)
  })

  test('a viewer may not add a target', async () => {
    const denied = await ask(aPeople.viewer, 'POST', '/targets', { address: `viewer-${Date.now().toString(36)}.acme.test`, proof: 'file' })
    expect(denied.status).toBe(403)
  })
})

describe('who may do what', () => {
  test('an owner alone agrees, owners and admins prove and start, editors stop; each refusal is in the audit log', async () => {
    const address = `roles-${Date.now().toString(36)}.acme.test`
    const { id } = await provenTarget(address, aPeople.admin)
    const agree = { ...AGREEMENT, addresses: [address], version: 0 }
    const denied = async () => Number((await w.t.admin`select count(*) as n from audit_events where org_id = ${A} and action = 'authz.denied'`)[0]!.n)
    const before = await denied()
    for (const who of [aPeople.admin, aPeople.editor, aPeople.viewer]) expect((await ask(who, 'PUT', `/targets/${id}/agreement`, agree)).status).toBe(403)
    expect((await ask(aPeople.owner, 'PUT', `/targets/${id}/agreement`, agree)).status).toBe(200)
    for (const who of [aPeople.editor, aPeople.viewer]) {
      expect((await ask(who, 'POST', '/targets', { address: `x-${address}`, proof: 'file' })).status).toBe(403)
      expect((await ask(who, 'POST', `/targets/${id}/verify`)).status).toBe(403)
      expect((await ask(who, 'DELETE', `/targets/${id}`)).status).toBe(403)
      expect((await ask(who, 'POST', '', { targetId: id, ...START })).status).toBe(403)
      expect((await ask(who, 'GET', `/targets/${id}`)).status).toBe(200)
    }
    expect((await denied()) - before).toBe(11)
    const run = await ask(aPeople.admin, 'POST', '', { targetId: id, ...START })
    expect(run.status).toBe(202)
    expect((await ask(aPeople.viewer, 'POST', `/${run.body.id}/stop`)).status).toBe(403)
    expect((await ask(aPeople.editor, 'POST', `/${run.body.id}/stop`)).body.status).toBe('stopped')
  })

  test.each(['personal', 'service'] as const)('a %s token reads and stops, and lets nothing begin', async (kind) => {
    const options = kind === 'service' ? { service: 'admin' as const } : {}
    const address = `${kind}-${Date.now().toString(36)}.acme.test`
    const { id } = await provenTarget(address)
    expect((await ask(aPeople.owner, 'PUT', `/targets/${id}/agreement`, { ...AGREEMENT, addresses: [address], version: 0 })).status).toBe(200)
    const token = await mintToken(w, A, aPeople.owner, ['security:read', 'security:write'], options)
    const by = (method: string, path: string, body?: unknown) => callWith(app, token, method, at(path), body)
    expect((await by('GET', `/targets/${id}`)).status).toBe(200)
    for (const [method, path, body] of [['POST', '', { targetId: id, ...START }], ['POST', '/targets', { address: `y-${address}`, proof: 'file' }], ['POST', `/targets/${id}/verify`, undefined], ['PUT', `/targets/${id}/agreement`, { ...AGREEMENT, addresses: [address], version: 1 }]] as const)
      expect([method, path, [401, 403].includes((await by(method, path, body)).status)]).toEqual([method, path, true])
    // one that lacks the scope is told which one
    const asks = async (scopes: string[], method: string, path: string) => {
      const { status, headers } = await callWith(app, await mintToken(w, A, aPeople.owner, scopes, options), method, at(path))
      return [status, headers.get('www-authenticate')]
    }
    const needs = (scope: string) => [403, `Bearer error="insufficient_scope", scope="${scope}"`]
    for (const path of ['', '/targets', `/targets/${id}`]) expect(await asks(['org:read'], 'GET', path)).toEqual(needs('security:read'))
    expect(await asks(['security:read'], 'POST', '/0198f3a0-0000-7000-8000-000000000001/stop')).toEqual(needs('security:write'))
  })
})

describe('every address needs its own proof', () => {
  test('an agreement names no address that is not proven, and a run does not start when one proof is gone', async () => {
    const stamp = Date.now().toString(36)
    const [main, second] = [`main-${stamp}.acme.test`, `second-${stamp}.acme.test`]
    const { id } = await provenTarget(main)
    const agree = (addresses: string[], version = 0) => ask(aPeople.owner, 'PUT', `/targets/${id}/agreement`, { ...AGREEMENT, addresses, version })
    for (const other of ['www.example.com', 'somebody-else.test', second]) {
      const refused = await agree([main, other])
      expect([other, refused.status, refused.body.error?.code, refused.text.includes(other)]).toEqual([other, 400, 'validation_failed', true])
    }
    await provenTarget(second)
    expect((await agree([main, second])).status).toBe(200)
    served.delete(second)
    const gone = await ask(aPeople.owner, 'POST', '', { targetId: id, ...START })
    expect([gone.status, gone.text.includes(second)]).toEqual([412, true])
    expect((await ask(aPeople.owner, 'GET', `/targets/${await targetIdFor(second)}`)).body.ownership).toBe('lost')
  })
})

describe('another organisation sees none of it', () => {
  test("B's owner cannot read, verify, agree on or run A's target", async () => {
    const address = `iso-${Date.now().toString(36)}.acme.test`
    const target = await provenTarget(address)
    for (const [method, path, body] of [
      ['GET', `/targets/${target.id}`, undefined],
      ['POST', `/targets/${target.id}/verify`, undefined],
      ['PUT', `/targets/${target.id}/agreement`, { ...AGREEMENT, addresses: [address], version: 0 }],
      ['POST', '', { targetId: target.id, ...START }],
    ] as const) {
      const answer = await app.call(bOwner, method, at(path, A), body)
      expect([path, answer.status]).toEqual([path, 404])
    }
    // And A's target is not in B's own list.
    const bList = await ask(bOwner, 'GET', '/targets', undefined, B)
    expect((bList.body as AttackTestTarget[]).some((t) => t.id === target.id)).toBe(false)
  })
})
