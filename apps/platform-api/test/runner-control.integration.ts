/**
 * The runner control channel against PostgreSQL (PLT-15 M1 and M2): `register`, `workspace`, `refresh`, `heartbeat`,
 * `git-credentials`, `protector-key`, `secrets` and `events` on the internal listener with the fake provider and the
 * fake GitHub, driven like RUN-01's runner would (the fake's `bootstrapTokenOf` hands the test the token a real
 * runner reads from its file).
 *
 * Covered: the readiness check `registered`; every refusal (token_invalid, token_used, token_expired, token_revoked,
 * instance_stopped) with its 401 body, log line, metric and (on register) audit row; the refresh overlap; a token of
 * instance I1 after the workspace runs as I2; heartbeats (stored row, busy keeping the workspace past its idle time,
 * runnerBusy null after 90 s, nextWakeAt, the disk warning, disabledFeatures); the rate limits and body limit; the
 * public listener's 404; isolation between workspaces and organisations; and no token in logs, audit or jobs.
 * M2: Git credentials narrowed to the workspace's repositories (checked against what the token reaches on the fake
 * GitHub) and 403 for any other; the protector key and its rotation; secrets with the platform secrets under them,
 * their version matching the heartbeat's and `secret.delivered` once per version; events (idempotency, rejections,
 * the userId rule, sinks, PLT-10's audit and activity rows, the limits); and the daily clean-up, last because it
 * deletes this file's expired credentials. No value handed out reaches a log line, an audit, activity or job row.
 *
 * The reconciler and the idle check are driven by the test with the world's fake clock. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { RunnerHeartbeat } from '@nexgile/platform-client/internal'
import { startFakeGitHub, type FakeGitHub } from '../../../infra/dev/fake-github/server.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { dbAuthorizer } from '../src/authz/authorize.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { cleanupRunnerControl, CONTROL_CLEANUP_JOB } from '../src/modules/runners/control-cleanup.ts'
import { registerRunnerEventSink } from '../src/modules/runners/event-sinks.ts'
import { registerRunnerJobs } from '../src/modules/runners/jobs.ts'
import { BOOTSTRAP_TTL_MS, REFRESH_OVERLAP_MS, SESSION_TTL_MS } from '../src/modules/runners/credentials.ts'
import { DISABLED_FEATURES_TIMEOUT_MS, HEARTBEAT_STALE_MS, registerDisabledFeaturesSource, runnerBusyFrom } from '../src/modules/runners/heartbeat.ts'
import { runnerControlHandlers } from '../src/modules/runners/control-handlers.ts'
import { createRunnerServices, type RunnerServices } from '../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { githubConfigOf } from './helpers/github.ts'
import { testFixtures } from './helpers/github-world.ts'
import { guardedValue } from './helpers/secret-guard.ts'
import { orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

/** The runner sees loopback services through a gateway host, as the Docker provider's `reachableFromRunner` does. */
class GatewayFake extends FakeRunnerProvider {
  override reachableFromRunner(url: string): string {
    return url.replace('//127.0.0.1:', '//runner-gateway.test:')
  }
}

const TOKEN_TEXT = /nr[bs]_[A-Za-z0-9_-]{43}/

let w: OrgsWorld
let gh: FakeGitHub
let ctx: TwoOrgContext
let fake: GatewayFake
let runners: RunnerServices
let app: WorldApp
let cfg: PlatformConfig
let captured: ReturnType<typeof createCapturingLogger>
let metrics: ReturnType<typeof createHttpMetrics>
let n = 0
const A = () => ctx.orgA.id
const B = () => ctx.orgB.id

function newApp(): WorldApp {
  return w.app({ config: { runners: cfg.runners }, deps: { runners, metrics } })
}

beforeAll(async () => {
  gh = await startFakeGitHub({ port: 0, fixtures: testFixtures(), lazyRepos: true })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  ctx = await twoOrgs(w, 'rc')
  const base = testConfig()
  cfg = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxWorkspaces: 1000 } }
  captured = createCapturingLogger({ env: 'test', version: 'test' })
  metrics = createHttpMetrics()
  fake = new GatewayFake({ registers: true })
  runners = createRunnerServices({
    config: cfg,
    db: w.t.db,
    logger: captured.logger,
    metrics,
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    keys: w.deps.keys,
    now: () => w.clock.now,
    provider: fake,
    inProcess: false,
    activity: { openConnections: async () => 0, runnerBusy: runnerBusyFrom(w.t.db, () => w.clock.now) },
  })
  app = newApp()
})
afterAll(async () => {
  fake?.close()
  await gh?.stop()
  // The token scan: no runner token, and no Git token, protector key or secret value this file was handed, in any log
  // line, audit row, activity row, runner event or job payload of this file.
  if (w) {
    const texts = [...captured.lines, ...app.lines, ...extraLines()]
    const audit = (await w.t.admin`select details::text as t, coalesce(user_agent, '') as ua from audit_events`) as Array<{ t: string; ua: string }>
    const activity = (await w.t.admin`select summary::text as t from activity_events`) as Array<{ t: string }>
    const jobs = (await w.t.admin`select payload::text as t from jobs`) as Array<{ t: string }>
    const events = (await w.t.admin`select payload::text as t from runner_events`) as Array<{ t: string }>
    for (const r of [...audit.map((r) => r.t + r.ua), ...activity.map((r) => r.t), ...jobs.map((r) => r.t), ...events.map((r) => r.t)]) texts.push(r)
    const leaks = texts.filter((t) => TOKEN_TEXT.test(t))
    const handed = [...handedOut].filter((v) => texts.some((t) => t.includes(v)))
    await w.close()
    expect(leaks).toEqual([])
    expect(handed).toEqual([])
    expect(handedOut.size).toBeGreaterThan(5)
  }
})
beforeEach(() => {
  if (!w) return
  w.clock.now += 61_000
})

// ---- helpers ----

async function repositories(orgId: string, count = 2): Promise<{ ids: string[]; names: string[] }> {
  const inst = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  const k = ++n
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${String(15_000_000 + k)}, ${`rc-${k}`}, 'organization', 'selected', ${now}, ${now})`
  const ids: string[] = []
  const names: string[] = []
  for (let i = 0; i < count; i++) {
    const id = Bun.randomUUIDv7()
    const fullName = `rc-${k}/repo-${i}`
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${id}, ${orgId}, ${inst}, 'github', ${String(16_000_000 + k * 100 + i)}, ${fullName}, ${i === 0 ? 'main' : null}, true,
        ${`http://127.0.0.1:4110/${fullName}`}, ${`http://127.0.0.1:4110/${fullName}.git`}, ${now})`
    ids.push(id)
    names.push(fullName)
  }
  return { ids, names }
}

async function row(id: string): Promise<Record<string, any>> {
  const [r] = (await w.t.admin`select * from workspaces where id = ${id}`) as Array<Record<string, any>>
  return r!
}

async function activeInstance(id: string): Promise<string> {
  const [r] = (await w.t.admin`select id from runner_instances where workspace_id = ${id} and stopped_at is null`) as Array<{ id: string }>
  return r!.id
}

async function auditRows(action: string, where: { orgId?: string | null; requestId?: string; targetId?: string } = {}): Promise<Array<Record<string, any>>> {
  const all = (await w.t.admin`select * from audit_events where action = ${action} order by occurred_at, id`) as Array<Record<string, any>>
  return all.filter(
    (r) =>
      (where.orgId === undefined || r.org_id === where.orgId) &&
      (where.requestId === undefined || r.request_id === where.requestId) &&
      (where.targetId === undefined || r.target_id === where.targetId),
  )
}

async function settle(id: string, orgId = A()): Promise<string> {
  let result = ''
  for (let i = 0; i < 20; i++) {
    result = await runners.reconciler!.reconcileOne(orgId, id)
    if (result === 'settled' || result === 'gone') return result
    w.clock.now += 1000
  }
  return result
}

/** A call on the internal listener with a runner token. */
async function rc(method: 'GET' | 'POST', route: string, token: string | null, body?: unknown, options: { headers?: Record<string, string>; listener?: 'public' | 'internal'; via?: WorldApp } = {}): Promise<Answer> {
  const headers: Record<string, string> = { ...options.headers }
  if (token !== null) headers.authorization = `Bearer ${token}`
  if (body !== undefined) headers['content-type'] = 'application/json'
  const res = await (options.via ?? app).request(`/internal/v1/runner/${route}`, {
    listener: options.listener ?? 'internal',
    method,
    headers,
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  })
  const text = await res.text()
  let parsed: any = {}
  try {
    parsed = text ? JSON.parse(text) : {}
  } catch {
    parsed = {}
  }
  return { status: res.status, body: parsed, text, headers: res.headers }
}

const REGISTER = { runnerVersion: '1.4.0-test', protocolVersion: 1 }

function heartbeatBody(over: Partial<RunnerHeartbeat> = {}): RunnerHeartbeat {
  return {
    state: 'ready',
    busy: false,
    busyReasons: [],
    idleSince: new Date(w.clock.now - 60_000).toISOString(),
    activeClients: 0,
    busySessions: 0,
    lastActivityAt: null,
    uptimeSeconds: 120,
    nextWakeAt: null,
    watchedPullRequests: [],
    githubTriggers: [],
    diskFull: false,
    credentialKeyId: null,
    version: '1.4.0-test',
    ...over,
  }
}

interface Starting {
  id: string
  orgId: string
  token: string
  instanceId: string
  repos: { ids: string[]; names: string[] }
}

/** A new workspace taken to `starting` with its runner up at the provider: only `registered` is missing. */
async function starting(orgId = A(), who: Person = orgId === A() ? ctx.members.A.owner : ctx.members.B.owner, body: Record<string, unknown> = {}, given?: { ids: string[]; names: string[] }): Promise<Starting> {
  const repos = given ?? (await repositories(orgId))
  // Creates are limited per member: each one goes through an app (and rate-limit store) of its own.
  const res = await newApp().call(who, 'POST', `/api/v1/orgs/${orgId}/workspaces`, { name: `rc-${++n}`, repositoryIds: repos.ids, ...body })
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  const id = res.body.workspace.id as string
  for (let i = 0; i < 10; i++) {
    await runners.reconciler!.reconcileOne(orgId, id)
    if (fake.activeRunnerOf(id)?.phase === 'running') break
    w.clock.now += 1000
  }
  await runners.reconciler!.reconcileOne(orgId, id)
  return { id, orgId, token: fake.bootstrapTokenOf(id), instanceId: await activeInstance(id), repos }
}

interface Registered extends Starting {
  session: string
  answer: any
}

/** A workspace whose runner registered and that is `running`. */
async function running(orgId = A(), who?: Person, body: Record<string, unknown> = {}, repos?: { ids: string[]; names: string[] }): Promise<Registered> {
  const s = await starting(orgId, who, body, repos)
  const reg = await rc('POST', 'register', s.token, REGISTER)
  if (reg.status !== 200) throw new Error(`register answered ${reg.status} ${reg.text}`)
  await settle(s.id, orgId)
  return { ...s, session: reg.body.sessionToken, answer: reg.body }
}

function expectRefused(res: Answer, reason: string): void {
  expect([res.status, res.body.error?.code, res.body.error?.details?.reason]).toEqual([401, 'unauthenticated', reason])
  expect(res.headers.get('www-authenticate')).toBe('Bearer error="invalid_token"')
  expect(res.headers.get('cache-control')).toBe('no-store')
  expect(res.text).not.toMatch(TOKEN_TEXT)
}

const metric = (name: string) =>
  metrics.registry
    .render()
    .split('\n')
    .filter((l) => l.startsWith(name))

const refusedLines = () => app.logs().filter((e) => e.event === 'runner_auth_refused')

/** Every route a session token may call, with a valid body. */
function sessionRoutes(): Array<readonly ['GET' | 'POST', string, unknown]> {
  return [
    ['POST', 'heartbeat', heartbeatBody()],
    ['GET', 'workspace', undefined],
    ['POST', 'refresh', {}],
    ['POST', 'git-credentials', {}],
    ['GET', 'protector-key', undefined],
    ['GET', 'secrets', undefined],
    ['POST', 'events', { events: [thread()] }],
  ]
}

/** Log lines of the apps a test builds for itself (their own limits or configuration), for the token scan. */
const extraApps: WorldApp[] = []
const extraLines = () => extraApps.flatMap((a) => a.lines)

// ---- tests ----

describe('register and the readiness check "registered"', () => {
  test('the workspace waits in starting until its runner registers; register answers the session, workspace, platform and settings', async () => {
    const s = await starting()
    // The provider says running and healthy, but the runner has not registered: still starting.
    for (let i = 0; i < 3; i++) {
      await runners.reconciler!.reconcileOne(A(), s.id)
      w.clock.now += 1000
    }
    expect((await row(s.id)).state).toBe('starting')
    expect(s.token).toMatch(/^nrb_[A-Za-z0-9_-]{43}$/)

    const before = metric('runner_register_total{outcome="ok"}')
    const reg = await rc('POST', 'register', s.token, { ...REGISTER, imageDigest: 'sha256:0f4e7d1c9a' }, { headers: { 'user-agent': 'nexgile-runner/1.4.0' } })
    expect(reg.status).toBe(200)
    expect(reg.headers.get('cache-control')).toBe('no-store')
    const a = reg.body
    expect(a.sessionToken).toMatch(/^nrs_[A-Za-z0-9_-]{43}$/)
    expect(Date.parse(a.expiresAt)).toBe(w.clock.now + SESSION_TTL_MS)
    expect(a.runnerInstanceId).toBe(s.instanceId)
    const ws = await row(s.id)
    expect(a.workspace).toMatchObject({ id: s.id, orgId: A(), name: ws.name, kind: 'interactive' })
    expect(a.workspace.repositories).toEqual(
      s.repos.ids.map((id, i) => ({
        id,
        fullName: s.repos.names[i],
        cloneUrl: `http://runner-gateway.test:4110/${s.repos.names[i]}.git`,
        defaultBranch: 'main',
        mountPath: `/data/workspace/${s.repos.names[i]}`,
      })),
    )
    expect(a.workspace.repositoriesVersion).toMatch(/^rv_[A-Za-z0-9_-]{22}$/)
    expect(a.platform).toEqual({ issuer: app.config.publicUrl, jwksUrl: `${fake.runnerPlatformUrl}/internal/v1/jwks.json`, audience: `nexgile-runner:${s.id}` })
    expect(a.settings).toEqual({ heartbeatSeconds: 30, idleStopMinutes: 30 })

    // The next pass sees the registration: running.
    expect(await settle(s.id)).toBe('settled')
    expect((await row(s.id)).state).toBe('running')

    const audit = await auditRows('runner.registered', { orgId: A(), targetId: s.id })
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ actor_type: 'runner', actor_id: s.instanceId, target_type: 'workspace', outcome: 'success', user_agent: 'nexgile-runner/1.4.0' })
    expect(audit[0]!.details).toEqual({ runner_instance_id: s.instanceId, runner_version: '1.4.0-test', protocol_version: 1, image_digest: 'sha256:0f4e7d1c9a' })
    expect(app.logs().find((e) => e.event === 'runner_registered' && e.runner_instance_id === s.instanceId)).toMatchObject({ workspace_id: s.id, org_id: A() })
    expect(metric('runner_register_total{outcome="ok"}')).not.toEqual(before)

    const creds = (await w.t.admin`select kind, used_at, revoked_at, expires_at, octet_length(token_hash) as len from runner_credentials where runner_instance_id = ${s.instanceId} order by created_at, kind`) as Array<Record<string, any>>
    expect(creds.map((c) => [c.kind, c.used_at !== null, c.revoked_at, Number(c.len)])).toEqual([
      ['bootstrap', true, null, 32],
      ['session', false, null, 32],
    ])
  })

  test('a second register with the same bootstrap token gets 401 token_used and writes runner.register_refused', async () => {
    const r = await running()
    const again = await rc('POST', 'register', r.token, REGISTER)
    expectRefused(again, 'token_used')
    const refused = await auditRows('runner.register_refused', { requestId: again.headers.get('x-request-id')! })
    expect(refused).toHaveLength(1)
    expect(refused[0]).toMatchObject({ org_id: A(), actor_type: 'runner', actor_id: r.instanceId, target_id: r.id, outcome: 'denied' })
    expect(refused[0]!.details).toEqual({ reason: 'token_used', runner_instance_id: r.instanceId })
    expect(refusedLines().at(-1)).toMatchObject({ route: 'runner.register', reason: 'token_used', runner_instance_id: r.instanceId, workspace_id: r.id })
    expect(metric('runner_credentials_refused_total{reason="token_used"}')[0]).toBeDefined()
    expect(metric('runner_register_total{outcome="token_used"}')[0]).toBeDefined()
    // Only one session credential was ever issued.
    expect((await w.t.admin`select count(*)::int as c from runner_credentials where runner_instance_id = ${r.instanceId} and kind = 'session'`)[0].c).toBe(1)
  })

  test('two registers racing with one bootstrap token: one gets the session, the other token_used', async () => {
    const s = await starting()
    const [x, y] = await Promise.all([rc('POST', 'register', s.token, REGISTER), rc('POST', 'register', s.token, REGISTER)])
    expect([x.status, y.status].sort()).toEqual([200, 401])
    expectRefused(x.status === 401 ? x : y, 'token_used')
    expect((await w.t.admin`select count(*)::int as c from runner_credentials where runner_instance_id = ${s.instanceId} and kind = 'session'`)[0].c).toBe(1)
  })

  test('a bootstrap token older than 10 minutes gets 401 token_expired (and the workspace keeps starting)', async () => {
    const s = await starting()
    w.clock.now += BOOTSTRAP_TTL_MS
    const late = await rc('POST', 'register', s.token, REGISTER)
    expectRefused(late, 'token_expired')
    expect((await auditRows('runner.register_refused', { requestId: late.headers.get('x-request-id')! }))[0]?.details).toEqual({ reason: 'token_expired', runner_instance_id: s.instanceId })
    expect((await row(s.id)).state).toBe('starting')
  })

  test('a missing, malformed, unknown or wrong-kind token is token_invalid; on register the audit row has no organisation', async () => {
    const r = await running()
    const unknownBootstrap = `nrb_${'A'.repeat(43)}`
    const cases: Array<[string, string | null, Record<string, string>?]> = [
      ['no header', null],
      ['not a runner token', 'opaque-token-value'],
      ['unknown bootstrap token', unknownBootstrap],
      ['a session token on register', r.session],
      ['Basic scheme', null, { authorization: `Basic ${btoa('runner:x')}` }],
    ]
    for (const [label, token, headers] of cases) {
      const res = await rc('POST', 'register', token, REGISTER, { headers: headers ?? {} })
      expect([label, res.status, res.body.error?.details?.reason]).toEqual([label, 401, 'token_invalid'])
      const audit = await auditRows('runner.register_refused', { requestId: res.headers.get('x-request-id')! })
      expect([label, audit.length, audit[0]?.org_id, audit[0]?.actor_type, audit[0]?.details]).toEqual([label, 1, null, 'anonymous', { reason: 'token_invalid' }])
    }
    // On the other routes: a bootstrap token, or nothing, is token_invalid too (and writes no audit row).
    for (const [method, route, body] of sessionRoutes()) {
      expectRefused(await rc(method, route, r.token, body), 'token_invalid')
      expectRefused(await rc(method, route, null, body), 'token_invalid')
    }
    expect(refusedLines().every((e) => !JSON.stringify(e).match(TOKEN_TEXT))).toBe(true)
  })
})

describe('refresh, stop and wake', () => {
  test('refresh gives a new session token; the old one works for 60 s more and then answers 401 token_revoked', async () => {
    const r = await running()
    const ref = await rc('POST', 'refresh', r.session, {})
    expect(ref.status).toBe(200)
    expect(ref.headers.get('cache-control')).toBe('no-store')
    expect(ref.body.sessionToken).toMatch(/^nrs_[A-Za-z0-9_-]{43}$/)
    expect(ref.body.sessionToken).not.toBe(r.session)
    expect(Date.parse(ref.body.expiresAt)).toBe(w.clock.now + SESSION_TTL_MS)
    const audit = await auditRows('runner.token_refreshed', { requestId: ref.headers.get('x-request-id')! })
    expect(audit[0]).toMatchObject({ org_id: A(), actor_type: 'runner', actor_id: r.instanceId, target_id: r.id, outcome: 'success' })
    expect(audit[0]!.details).toEqual({ runner_instance_id: r.instanceId })

    const t0 = w.clock.now
    w.clock.now = t0 + REFRESH_OVERLAP_MS - 1000
    expect((await rc('POST', 'heartbeat', r.session, heartbeatBody())).status).toBe(200)
    expect((await rc('GET', 'workspace', ref.body.sessionToken)).status).toBe(200)
    w.clock.now = t0 + REFRESH_OVERLAP_MS
    expectRefused(await rc('POST', 'heartbeat', r.session, heartbeatBody()), 'token_revoked')
    expectRefused(await rc('POST', 'refresh', r.session, {}), 'token_revoked')
    expect((await rc('POST', 'heartbeat', ref.body.sessionToken, heartbeatBody())).status).toBe(200)
  })

  test('a lost refresh answer: the old token may refresh again within its 60 s, and the first new token keeps working', async () => {
    const r = await running()
    const first = await rc('POST', 'refresh', r.session, {})
    const second = await rc('POST', 'refresh', r.session, {})
    expect([first.status, second.status]).toEqual([200, 200])
    expect(first.body.sessionToken).not.toBe(second.body.sessionToken)
    // A second refresh never extends the old token past its first 60 s.
    w.clock.now += REFRESH_OVERLAP_MS
    expectRefused(await rc('GET', 'workspace', r.session), 'token_revoked')
    expect((await rc('GET', 'workspace', first.body.sessionToken)).status).toBe(200)
    expect((await rc('GET', 'workspace', second.body.sessionToken)).status).toBe(200)
  })

  test('a session token expires after 24 hours', async () => {
    const r = await running()
    w.clock.now += SESSION_TTL_MS - 1000
    expect((await rc('GET', 'workspace', r.session)).status).toBe(200)
    w.clock.now += 1000
    expectRefused(await rc('GET', 'workspace', r.session), 'token_expired')
  })

  test('a stop revokes every token of the instance: 401 instance_stopped on every route, and no credential is left active', async () => {
    const r = await running()
    const ref = await rc('POST', 'refresh', r.session, {})
    expect((await app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${A()}/workspaces/${r.id}/stop`)).status).toBe(200)
    // Before the reconciler stops it, the runner hears desiredState stopped (and may drain).
    expect((await rc('POST', 'heartbeat', ref.body.sessionToken, heartbeatBody())).body.desiredState).toBe('stopped')
    expect(await settle(r.id)).toBe('settled')
    expect((await row(r.id)).state).toBe('stopped')
    for (const token of [r.session, ref.body.sessionToken]) {
      for (const [method, route, body] of sessionRoutes()) expectRefused(await rc(method, route, token, body), 'instance_stopped')
    }
    expectRefused(await rc('POST', 'register', r.token, REGISTER), 'instance_stopped')
    const active = (await w.t.admin`select count(*)::int as c from runner_credentials where runner_instance_id = ${r.instanceId} and (revoked_at is null or revoked_at > ${new Date(w.clock.now)})`)[0].c
    expect(active).toBe(0)
  })

  test("instance I1's session token after the workspace was woken as I2 answers 401 on every route; I2's works", async () => {
    const r = await running()
    expect((await app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${A()}/workspaces/${r.id}/stop`)).status).toBe(200)
    await settle(r.id)
    expect((await app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${A()}/workspaces/${r.id}/start`)).status).toBe(200)
    for (let i = 0; i < 6; i++) {
      await runners.reconciler!.reconcileOne(A(), r.id)
      w.clock.now += 1000
    }
    const i2 = await activeInstance(r.id)
    expect(i2).not.toBe(r.instanceId)
    const token2 = fake.bootstrapTokenOf(r.id)
    expect(token2).not.toBe(r.token)
    // I1's spent bootstrap token cannot register I2.
    expectRefused(await rc('POST', 'register', r.token, REGISTER), 'instance_stopped')
    const reg2 = await rc('POST', 'register', token2, REGISTER)
    expect([reg2.status, reg2.body.runnerInstanceId]).toEqual([200, i2])
    await settle(r.id)
    expect((await row(r.id)).state).toBe('running')
    for (const [method, route, body] of sessionRoutes()) expectRefused(await rc(method, route, r.session, body), 'instance_stopped')
    expect((await rc('POST', 'heartbeat', reg2.body.sessionToken, heartbeatBody())).status).toBe(200)
  })
})

describe('workspace', () => {
  test('answers the workspace as its runner sees it; repositoriesVersion follows the repository list', async () => {
    const r = await running()
    const res = await rc('GET', 'workspace', r.session)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.body).toEqual(r.answer.workspace)
    const hb1 = await rc('POST', 'heartbeat', r.session, heartbeatBody())
    expect(hb1.body.repositoriesVersion).toBe(r.answer.workspace.repositoriesVersion)

    // A repository removed from the installation leaves the list, and both versions change.
    await w.t.admin`update repositories set removed_at = now() where id = ${r.repos.ids[1]!}`
    const after = await rc('GET', 'workspace', r.session)
    expect(after.body.repositories.map((x: { id: string }) => x.id)).toEqual([r.repos.ids[0]])
    expect(after.body.repositoriesVersion).not.toBe(r.answer.workspace.repositoriesVersion)
    const hb2 = await rc('POST', 'heartbeat', r.session, heartbeatBody())
    expect(hb2.body.repositoriesVersion).toBe(after.body.repositoriesVersion)
    // A renamed repository changes it too.
    await w.t.admin`update repositories set full_name = ${`${r.repos.names[0]}-renamed`} where id = ${r.repos.ids[0]!}`
    expect((await rc('GET', 'workspace', r.session)).body.repositoriesVersion).not.toBe(after.body.repositoriesVersion)
  })

  test('an unsafe repository name never reaches the runner as a mount path', async () => {
    const r = await running()
    await w.t.admin`update repositories set full_name = ${'evil/../../etc'} where id = ${r.repos.ids[0]!}`
    const res = await rc('GET', 'workspace', r.session)
    expect(res.body.repositories.map((x: { id: string }) => x.id)).toEqual([r.repos.ids[1]])
    expect(res.text).not.toContain('..')
  })
})

describe('heartbeats', () => {
  test('a heartbeat stores the latest state per instance and answers desiredState, versions and the protector key id', async () => {
    const r = await running()
    const res = await rc('POST', 'heartbeat', r.session, heartbeatBody({ busyReasons: [], activeClients: 0, credentialKeyId: 'pk_test', uptimeSeconds: 99 }))
    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      desiredState: 'running',
      secretsVersion: expect.stringMatching(/^sv_[A-Za-z0-9_-]{22}$/),
      repositoriesVersion: r.answer.workspace.repositoriesVersion,
      protectorKeyId: expect.any(String),
    })
    expect('disabledFeatures' in res.body).toBe(false)
    const [hb] = (await w.t.admin`select * from runner_heartbeats where runner_instance_id = ${r.instanceId}`) as Array<Record<string, any>>
    expect(hb).toMatchObject({ org_id: A(), workspace_id: r.id, state: 'ready', busy: false, active_clients: 0, busy_sessions: 0, disk_full: false, credential_key_id: 'pk_test', version: '1.4.0-test' })
    expect(new Date(hb!.at).getTime()).toBe(w.clock.now)
    expect(Number(hb!.uptime_seconds)).toBe(99)
    const [inst] = (await w.t.admin`select last_heartbeat_at from runner_instances where id = ${r.instanceId}`) as Array<{ last_heartbeat_at: Date }>
    expect(new Date(inst!.last_heartbeat_at).getTime()).toBe(w.clock.now)

    // A second one replaces the row.
    w.clock.now += 30_000
    await rc('POST', 'heartbeat', r.session, heartbeatBody({ state: 'busy', busy: true, busyReasons: ['turn', 'task'], busySessions: 2 }))
    const rows = (await w.t.admin`select busy, busy_reasons, busy_sessions, at from runner_heartbeats where runner_instance_id = ${r.instanceId}`) as Array<Record<string, any>>
    expect(rows).toHaveLength(1)
    expect([rows[0]!.busy, rows[0]!.busy_reasons, rows[0]!.busy_sessions]).toEqual([true, ['turn', 'task'], 2])

    // The protector key id answered is the workspace's current one, and a secret change moves secretsVersion.
    const keyId = res.body.protectorKeyId
    expect((await rc('POST', 'heartbeat', r.session, heartbeatBody())).body.protectorKeyId).toBe(keyId)
  })

  test('secretsVersion changes when a secret of the workspace changes', async () => {
    const r = await running()
    const v1 = (await rc('POST', 'heartbeat', r.session, heartbeatBody())).body.secretsVersion
    // The service's own resolver (PLT-07's workspace): the workspace's owner manages its secrets.
    const owner = w.app({ config: { runners: cfg.runners }, deps: { runners, authorizer: dbAuthorizer(w.t.db) } })
    const path = `/api/v1/orgs/${A()}/workspaces/${r.id}/secrets/RC_VALUE_${++n}`
    expect((await owner.call(ctx.members.A.owner, 'PUT', path, { value: guardedValue(), kind: 'env' })).status).toBe(201)
    const v2 = (await rc('POST', 'heartbeat', r.session, heartbeatBody())).body.secretsVersion
    expect(v2).not.toBe(v1)
    expect((await rc('POST', 'heartbeat', r.session, heartbeatBody())).body.secretsVersion).toBe(v2)
    w.clock.now += 1000
    expect((await owner.call(ctx.members.A.owner, 'PUT', path, { value: guardedValue(), kind: 'env' })).status).toBe(200)
    const v3 = (await rc('POST', 'heartbeat', r.session, heartbeatBody())).body.secretsVersion
    expect(v3).not.toBe(v2)
    expect((await owner.call(ctx.members.A.owner, 'DELETE', path)).status).toBe(204)
    expect((await rc('POST', 'heartbeat', r.session, heartbeatBody())).body.secretsVersion).toBe(v1)
  })

  test('busy heartbeats keep the workspace running past its idle time; once idle, the idle check stops it', async () => {
    const r = await running(A(), undefined, { idleStopMinutes: 5 })
    const start = w.clock.now
    // Ten minutes of busy heartbeats every 30 s, with the idle check every minute.
    for (let t = 0; t <= 10 * 60_000; t += 30_000) {
      w.clock.now = start + t
      expect((await rc('POST', 'heartbeat', r.session, heartbeatBody({ state: 'busy', busy: true, busyReasons: ['turn'] }))).status).toBe(200)
      if (t % 60_000 === 0) await runners.reconciler!.idleCheck()
    }
    expect((await row(r.id)).state).toBe('running')
    expect(new Date((await row(r.id)).last_active_at).getTime()).toBe(w.clock.now)
    // A connected client counts as in use too.
    w.clock.now += 30_000
    await rc('POST', 'heartbeat', r.session, heartbeatBody({ activeClients: 1 }))
    const lastActive = w.clock.now
    // Then idle heartbeats: stopped once five minutes passed since the last use.
    for (let t = 30_000; t <= 6 * 60_000; t += 30_000) {
      w.clock.now = lastActive + t
      await rc('POST', 'heartbeat', r.session, heartbeatBody())
      const result = await runners.reconciler!.idleCheck()
      if (t < 5 * 60_000) expect([t, (await row(r.id)).desired_state]).toEqual([t, 'running'])
      else expect(result.stopped).toContain(r.id)
      if ((await row(r.id)).desired_state === 'stopped') break
    }
    expect([(await row(r.id)).desired_state, (await row(r.id)).desired_reason]).toEqual(['stopped', 'idle'])
  })

  test('runnerBusy follows the last heartbeat and is null 90 s after it; the heartbeat age gauge shows the oldest', async () => {
    const r = await running()
    const busy = runnerBusyFrom(w.t.db, () => w.clock.now)
    expect(await busy(r.id, A())).toBeNull()
    await rc('POST', 'heartbeat', r.session, heartbeatBody({ busy: true, state: 'busy', busyReasons: ['turn'] }))
    expect(await busy(r.id, A())).toBe(true)
    w.clock.now += 30_000
    await rc('POST', 'heartbeat', r.session, heartbeatBody({ activeClients: 2 }))
    expect(await busy(r.id, A())).toBe(true)
    w.clock.now += 30_000
    await rc('POST', 'heartbeat', r.session, heartbeatBody())
    expect(await busy(r.id, A())).toBe(false)
    w.clock.now += HEARTBEAT_STALE_MS
    expect(await busy(r.id, A())).toBe(false)
    w.clock.now += 1
    expect(await busy(r.id, A())).toBeNull()
    // Another organisation's id never finds this workspace's heartbeat.
    expect(await busy(r.id, B())).toBeNull()

    await runners.reconciler!.idleCheck()
    const age = Number(metric('runner_heartbeat_age_seconds')[0]?.split(' ')[1])
    expect(age).toBeGreaterThanOrEqual(Math.floor((HEARTBEAT_STALE_MS + 1) / 1000))
  })

  test('no heartbeat and a runner that is gone at the provider: PLT-07 restarts it as a crash', async () => {
    const r = await running()
    await rc('POST', 'heartbeat', r.session, heartbeatBody())
    w.clock.now += HEARTBEAT_STALE_MS + 1000
    expect(await runnerBusyFrom(w.t.db, () => w.clock.now)(r.id, A())).toBeNull()
    fake.kill((await row(r.id)).provider_ref)
    await runners.reconciler!.reconcileOne(A(), r.id)
    const evs = (await w.t.admin`select reason from workspace_events where workspace_id = ${r.id} order by at, id`) as Array<{ reason: string }>
    expect(evs.map((e) => e.reason)).toContain('crash_restart')
    expectRefused(await rc('POST', 'heartbeat', r.session, heartbeatBody()), 'instance_stopped')
  })

  test('nextWakeAt sets workspaces.next_wake_at; a past time or null clears it', async () => {
    const r = await running()
    const wake = new Date(w.clock.now + 3 * 3_600_000).toISOString()
    await rc('POST', 'heartbeat', r.session, heartbeatBody({ nextWakeAt: wake }))
    expect(new Date((await row(r.id)).next_wake_at).toISOString()).toBe(wake)
    const [hb] = (await w.t.admin`select next_wake_at from runner_heartbeats where runner_instance_id = ${r.instanceId}`) as Array<{ next_wake_at: Date }>
    expect(new Date(hb!.next_wake_at).toISOString()).toBe(wake)
    await rc('POST', 'heartbeat', r.session, heartbeatBody({ nextWakeAt: new Date(w.clock.now - 1000).toISOString() }))
    expect((await row(r.id)).next_wake_at).toBeNull()
    await rc('POST', 'heartbeat', r.session, heartbeatBody({ nextWakeAt: wake }))
    await rc('POST', 'heartbeat', r.session, heartbeatBody({ nextWakeAt: null }))
    expect((await row(r.id)).next_wake_at).toBeNull()
  })

  test('diskFull writes one runner.warning activity per instance and logs runner_disk_full once', async () => {
    const r = await running()
    for (let i = 0; i < 3; i++) {
      expect((await rc('POST', 'heartbeat', r.session, heartbeatBody({ diskFull: true }))).status).toBe(200)
      w.clock.now += 30_000
    }
    await rc('POST', 'heartbeat', r.session, heartbeatBody({ diskFull: false }))
    await rc('POST', 'heartbeat', r.session, heartbeatBody({ diskFull: true }))
    const rows = (await w.t.admin`select * from activity_events where org_id = ${A()} and verb = 'runner.warning' and workspace_id = ${r.id}`) as Array<Record<string, any>>
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ actor_type: 'runner', actor_id: r.instanceId, object_type: 'workspace', object_id: r.id, visibility: 'resource' })
    expect(rows[0]!.summary).toEqual({ warning: 'disk_full', runnerInstanceId: r.instanceId })
    expect(app.logs().filter((e) => e.event === 'runner_disk_full' && e.runner_instance_id === r.instanceId)).toHaveLength(1)
  })

  test('disabledFeatures: absent with no source; per organisation with one; the last list when the source fails or is slow', async () => {
    const a = await running(A())
    const b = await running(B())
    expect('disabledFeatures' in (await rc('POST', 'heartbeat', a.session, heartbeatBody())).body).toBe(false)

    let mode: 'ok' | 'throw' | 'slow' = 'ok'
    const remove = registerDisabledFeaturesSource(async (orgId) => {
      if (mode === 'throw') throw new Error('flag store down at postgres://u:hunter2@flags.internal/db')
      if (mode === 'slow') await Bun.sleep(DISABLED_FEATURES_TIMEOUT_MS + 300)
      return orgId === A() ? ['cloud.tasks.start', 'cloud.tasks.start', ''] : []
    })
    try {
      expect((await rc('POST', 'heartbeat', a.session, heartbeatBody())).body.disabledFeatures).toEqual(['cloud.tasks.start'])
      expect((await rc('POST', 'heartbeat', b.session, heartbeatBody())).body.disabledFeatures).toEqual([])
      mode = 'throw'
      expect((await rc('POST', 'heartbeat', a.session, heartbeatBody())).body.disabledFeatures).toEqual(['cloud.tasks.start'])
      const failed = app.logs().filter((e) => e.event === 'disabled_features_source_failed')
      expect(failed.at(-1)).toMatchObject({ org_id: A(), workspace_id: a.id, had_last_list: true })
      expect(JSON.stringify(failed.at(-1))).not.toContain('hunter2')
      mode = 'slow'
      const started = performance.now()
      const slow = await rc('POST', 'heartbeat', a.session, heartbeatBody())
      expect(performance.now() - started).toBeLessThan(DISABLED_FEATURES_TIMEOUT_MS + 250)
      expect(slow.body.disabledFeatures).toEqual(['cloud.tasks.start'])
    } finally {
      remove()
    }
    expect('disabledFeatures' in (await rc('POST', 'heartbeat', a.session, heartbeatBody())).body).toBe(false)
  })

  test('a heartbeat that is not a RunnerHeartbeat is 400 validation_failed, including extra workspace or organisation fields', async () => {
    const r = await running()
    for (const body of [
      { ...heartbeatBody(), workspaceId: crypto.randomUUID() },
      { ...heartbeatBody(), orgId: B() },
      { ...heartbeatBody(), activeClients: -1 },
      { ...heartbeatBody(), busyReasons: Array.from({ length: 21 }, () => 'x') },
      { ...heartbeatBody(), state: 'sleeping' },
      { state: 'ready' },
    ]) {
      const res = await rc('POST', 'heartbeat', r.session, body)
      expect([res.status, res.body.error?.code]).toEqual([400, 'validation_failed'])
    }
    // Refused bodies count towards the 6 per minute too (the limit runs before validation).
    expect((await rc('POST', 'heartbeat', r.session, '{"state":')).status).toBe(429)
    // Two windows later (the sliding window still counts part of the previous one).
    w.clock.now += 120_000
    const notJson = await rc('POST', 'heartbeat', r.session, '{"state":')
    expect([notJson.status, notJson.body.error?.code]).toEqual([400, 'bad_request'])
    // Nothing was stored from the refused bodies.
    expect((await w.t.admin`select count(*)::int as c from runner_heartbeats where runner_instance_id = ${r.instanceId}`)[0].c).toBe(0)
  })
})

describe('limits and listeners', () => {
  test('the 7th heartbeat of one instance within a minute answers 429; another instance is not affected', async () => {
    const r = await running()
    const other = await running()
    const limited = newApp()
    const statuses: number[] = []
    for (let i = 0; i < 7; i++) statuses.push((await rc('POST', 'heartbeat', r.session, heartbeatBody(), { via: limited })).status)
    expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 429])
    expect((await rc('POST', 'heartbeat', other.session, heartbeatBody(), { via: limited })).status).toBe(200)
    // Two windows later (the sliding window still counts part of the previous one).
    w.clock.now += 120_000
    expect((await rc('POST', 'heartbeat', r.session, heartbeatBody(), { via: limited })).status).toBe(200)
  })

  test('the limits per runner instance: register 5 per 10 minutes, workspace 60, refresh 10, git-credentials 60, protector-key and secrets 30 per hour, heartbeat 6 and events 120 per minute', () => {
    const defs = runnerControlHandlers(app.deps)
    expect(Object.fromEntries(Object.entries(defs).map(([id, d]) => [id, d.rateLimit]))).toEqual({
      'runner.register': { key: 'runner', limit: 5, windowSeconds: 600 },
      'runner.workspace': { key: 'runner', limit: 60, windowSeconds: 3600 },
      'runner.refresh': { key: 'runner', limit: 10, windowSeconds: 3600 },
      'runner.heartbeat': { key: 'runner', limit: 6, windowSeconds: 60 },
      'runner.gitCredentials': { key: 'runner', limit: 60, windowSeconds: 3600 },
      'runner.protectorKey': { key: 'runner', limit: 30, windowSeconds: 3600 },
      'runner.secrets': { key: 'runner', limit: 30, windowSeconds: 3600 },
      'runner.events': { key: 'runner', limit: 120, windowSeconds: 60 },
    })
  })

  test('the 11th refresh of one instance within an hour answers 429', async () => {
    const r = await running()
    const limited = newApp()
    let token = r.session
    const statuses: number[] = []
    for (let i = 0; i < 11; i++) {
      const res = await rc('POST', 'refresh', token, {}, { via: limited })
      statuses.push(res.status)
      if (res.status === 200) token = res.body.sessionToken
    }
    expect(statuses).toEqual([...Array(10).fill(200), 429])
  })

  test('a body over 1 MiB answers 413', async () => {
    const r = await running()
    const big = JSON.stringify({ ...heartbeatBody(), version: 'x'.repeat(1024 * 1024 + 10) })
    const res = await rc('POST', 'heartbeat', r.session, big)
    expect(res.status).toBe(413)
  })

  test('the public listener answers 404 for every /internal/ path', async () => {
    const r = await running()
    for (const [method, route, body] of [['POST', 'register', REGISTER] as const, ...sessionRoutes()]) {
      expect([route, (await rc(method, route, r.session, body, { listener: 'public' })).status]).toEqual([route, 404])
    }
    expect((await app.request('/internal/v1/jwks.json', { listener: 'public' })).status).toBe(404)
    expect((await app.request('/internal/v1/jwks.json', { listener: 'internal' })).status).toBe(200)
  })
})

describe('isolation', () => {
  test("a runner only ever sees and changes its own workspace, in its own organisation", async () => {
    const x = await running(A())
    const y = await running(A())
    const z = await running(B())
    expect((await rc('GET', 'workspace', x.session)).body.id).toBe(x.id)
    expect((await rc('GET', 'workspace', z.session)).body).toMatchObject({ id: z.id, orgId: B() })
    // Query strings, headers and paths never pick another workspace.
    const viaQuery = await app.request(`/internal/v1/runner/workspace?workspaceId=${y.id}&orgId=${B()}`, { listener: 'internal', headers: { authorization: `Bearer ${x.session}`, 'x-workspace-id': y.id } })
    expect([viaQuery.status, ((await viaQuery.json()) as { id: string }).id]).toEqual([200, x.id])
    expect((await app.request(`/internal/v1/runner/workspace/${y.id}`, { listener: 'internal', headers: { authorization: `Bearer ${x.session}` } })).status).toBe(404)

    const beforeY = await row(y.id)
    const beforeZ = await row(z.id)
    await rc('POST', 'heartbeat', x.session, heartbeatBody({ busy: true, state: 'busy', busyReasons: ['turn'], nextWakeAt: new Date(w.clock.now + 3_600_000).toISOString() }))
    expect([(await row(y.id)).last_active_at, (await row(y.id)).next_wake_at]).toEqual([beforeY.last_active_at, beforeY.next_wake_at])
    expect([(await row(z.id)).last_active_at, (await row(z.id)).next_wake_at]).toEqual([beforeZ.last_active_at, beforeZ.next_wake_at])
    expect((await w.t.admin`select workspace_id from runner_heartbeats where runner_instance_id = ${x.instanceId}`)[0].workspace_id).toBe(x.id)

    // A register answer names only its own workspace's repositories.
    expect(x.answer.workspace.repositories.map((r: { id: string }) => r.id)).toEqual(x.repos.ids)
    expect(JSON.stringify(z.answer)).not.toContain(A())
    expect(JSON.stringify(x.answer)).not.toContain(y.id)

    // B's runner credentials are invisible to A's organisation context (RLS) and vice versa.
    const seen = (await w.t.db.withOrg(A(), (tx) => tx.sql`select runner_instance_id from runner_credentials`, { name: 'test.rls' })) as Array<{ runner_instance_id: string }>
    expect(seen.some((s) => s.runner_instance_id === z.instanceId)).toBe(false)
    expect(seen.some((s) => s.runner_instance_id === x.instanceId)).toBe(true)
    const hbSeen = (await w.t.db.withOrg(B(), (tx) => tx.sql`select runner_instance_id from runner_heartbeats`, { name: 'test.rls' })) as Array<{ runner_instance_id: string }>
    expect(hbSeen.some((s) => s.runner_instance_id === x.instanceId)).toBe(false)
  })

  test('a runner token is never accepted by a user route, and a user session never by a runner route', async () => {
    const r = await running()
    const user = await app.request(`/api/v1/orgs/${A()}/workspaces/${r.id}`, { headers: { authorization: `Bearer ${r.session}` } })
    expect(user.status).toBe(401)
    const cookie = await rc('GET', 'workspace', null, undefined, { headers: { cookie: ctx.members.A.owner.cookie } })
    expectRefused(cookie, 'token_invalid')
  })
})

// ---- M2: deliveries and events ----

/** The fake GitHub's runner grant (the test App's permissions), stored on the installations the tests attach. */
const GRANTED = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }
const attached = new Map<string, { ids: string[]; names: string[] }>()

/** The fake GitHub's installation 42 (`octo-org`, A) or 43 (`octo-hidden`, B), attached once per organisation. */
async function githubRepos(orgId: string): Promise<{ ids: string[]; names: string[] }> {
  const known = attached.get(orgId)
  if (known) return known
  const [external, account, repos] =
    orgId === A()
      ? (['42', 'octo-org', [['octo-org/alpha', 50_001], ['octo-org/beta', 50_002], ['octo-org/gamma', 50_003]]] as const)
      : (['43', 'octo-hidden', [['octo-hidden/secret', 50_101]]] as const)
  const inst = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${external}, ${account}, 'Organization', 'selected', ${GRANTED}::jsonb, ${now}, ${now})`
  const out = { ids: [] as string[], names: [] as string[] }
  for (const [fullName, externalId] of repos) {
    const id = Bun.randomUUIDv7()
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${id}, ${orgId}, ${inst}, 'github', ${String(externalId)}, ${fullName}, 'main', true, ${`${gh.webUrl}/${fullName}`}, ${`${gh.webUrl}/${fullName}.git`}, ${now})`
    out.ids.push(id)
    out.names.push(fullName)
  }
  attached.set(orgId, out)
  return out
}

/** The repositories a token reaches on the fake GitHub (`GET /installation/repositories` with it). */
async function reachableWith(token: string): Promise<string[]> {
  const res = await fetch(`${gh.apiUrl}/installation/repositories?per_page=100`, { headers: { authorization: `token ${token}`, accept: 'application/vnd.github+json' } })
  expect(res.status).toBe(200)
  return ((await res.json()) as { repositories: Array<{ full_name: string }> }).repositories.map((r) => r.full_name).sort()
}

/** Every value this file was handed (Git tokens, protector keys, secret values): none may reach a log, audit or job row. */
const handedOut = new Set<string>()

const thread = (extra: Record<string, unknown> = {}) => ({ id: Bun.randomUUIDv7(), type: 'thread.finished', at: new Date(w.clock.now).toISOString(), threadId: 'thr_1', title: 'Fix the build', data: { messages: 3, toolCalls: 1, durationMs: 4200 }, ...extra })
const anEvent = (type: string, data: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ id: Bun.randomUUIDv7(), type, at: new Date(w.clock.now).toISOString(), data, ...extra })
const USAGE = { model: 'deepseek-chat', connectionKind: 'byok', inputTokens: 1200, outputTokens: 340, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0.0123 }

describe('git-credentials', () => {
  test('its own repositories: one token for exactly those, the host and API as the runner reaches GitHub, the bot identity; audited', async () => {
    const g = await githubRepos(A())
    const r = await running(A(), undefined, {}, { ids: g.ids.slice(0, 2), names: g.names.slice(0, 2) })
    const port = new URL(gh.webUrl).port
    // register's cloneUrl and git-credentials' host name the same host.
    expect(r.answer.workspace.repositories.map((x: { cloneUrl: string }) => x.cloneUrl)).toEqual(g.names.slice(0, 2).map((name) => `http://runner-gateway.test:${port}/${name}.git`))
    const res = await rc('POST', 'git-credentials', r.session, {})
    expect([res.status, res.headers.get('cache-control')]).toEqual([200, 'no-store'])
    const bot = await app.deps.git.botIdentity()
    expect(res.body.credentials).toEqual([
      {
        provider: 'github',
        host: `runner-gateway.test:${port}`,
        apiUrl: gh.apiUrl.replace('//127.0.0.1:', '//runner-gateway.test:'),
        username: 'x-access-token',
        token: expect.any(String),
        expiresAt: expect.any(String),
        repositories: ['octo-org/alpha', 'octo-org/beta'],
        botLogin: bot.login,
        commitIdentity: { name: bot.commitName, email: bot.commitEmail },
      },
    ])
    const token = res.body.credentials[0].token as string
    handedOut.add(token)
    expect(await reachableWith(token)).toEqual(['octo-org/alpha', 'octo-org/beta'])
    const [audit] = (await auditRows('git.token.issued', { orgId: A() })).filter((a) => a.details.runner_instance_id === r.instanceId)
    expect(audit).toMatchObject({ actor_type: 'runner', actor_id: r.instanceId, outcome: 'success', details: { purpose: 'runner', permission_set: 'runner', repositories: 2, runner_instance_id: r.instanceId } })
    expect(JSON.stringify(audit)).not.toContain(token)
  })

  test('a subset of its own repositories gets a token for those only; an empty list gets none', async () => {
    const g = await githubRepos(A())
    const r = await running(A(), undefined, {}, g)
    const res = await rc('POST', 'git-credentials', r.session, { repositoryIds: [g.ids[2]!.toUpperCase()] })
    expect(res.status).toBe(200)
    expect(res.body.credentials.map((c: { repositories: string[] }) => c.repositories)).toEqual([['octo-org/gamma']])
    handedOut.add(res.body.credentials[0].token)
    expect(await reachableWith(res.body.credentials[0].token)).toEqual(['octo-org/gamma'])
    expect((await rc('POST', 'git-credentials', r.session, { repositoryIds: [] })).body).toEqual({ credentials: [] })
  })

  test("a repository of another workspace or organisation is 403 and GitHub is not called", async () => {
    const g = await githubRepos(A())
    const hidden = await githubRepos(B())
    const x = await running(A(), undefined, {}, { ids: [g.ids[0]!], names: [g.names[0]!] })
    const y = await running(A(), undefined, {}, { ids: [g.ids[1]!], names: [g.names[1]!] })
    const z = await running(B(), undefined, {}, hidden)
    const before = gh.requests.length
    for (const ids of [[y.repos.ids[0]!], [x.repos.ids[0]!, y.repos.ids[0]!], [z.repos.ids[0]!], ['not-an-id']]) {
      const res = await rc('POST', 'git-credentials', x.session, { repositoryIds: ids })
      expect([res.status, res.body.error?.code, res.body.error?.details?.reason]).toEqual([403, 'forbidden', 'repository_not_in_workspace'])
    }
    expect(gh.requests.length).toBe(before)
    expect(app.logs().filter((e) => e.event === 'runner_git_credentials_refused' && e.runner_instance_id === x.instanceId)).toHaveLength(4)
    // B's runner gets B's installation only.
    const own = await rc('POST', 'git-credentials', z.session, {})
    expect(own.body.credentials.map((c: { repositories: string[] }) => c.repositories)).toEqual([['octo-hidden/secret']])
    handedOut.add(own.body.credentials[0].token)
  })

  test('a workspace whose repositories were all removed from the App gets no credential, and GitHub is not called', async () => {
    const r = await running()
    await w.t.admin`update repositories set removed_at = ${new Date(w.clock.now)} where id in ${w.t.admin(r.repos.ids)}`
    const before = gh.requests.length
    expect((await rc('POST', 'git-credentials', r.session, {})).body).toEqual({ credentials: [] })
    // Asking for a removed one by id is asking for a repository the workspace no longer has.
    expect((await rc('POST', 'git-credentials', r.session, { repositoryIds: [r.repos.ids[0]!] })).status).toBe(403)
    expect(gh.requests.length).toBe(before)
  })

  test('without the GitHub App the answer is 503 github_app_not_configured', async () => {
    const r = await running()
    const g = await githubRepos(A())
    await w.t.admin`insert into workspace_repositories (org_id, workspace_id, repository_id, position) values (${A()}, ${r.id}, ${g.ids[0]!}, 9)`
    const noApp = w.app({ config: { runners: cfg.runners, github: { ...githubConfigOf(gh), app: null } }, deps: { runners, metrics } })
    extraApps.push(noApp)
    const res = await rc('POST', 'git-credentials', r.session, {}, { via: noApp })
    expect([res.status, res.body.error?.code, res.body.error?.details?.reason]).toEqual([503, 'unavailable', 'github_app_not_configured'])
  })
})

describe('protector-key and secrets', () => {
  test('protector-key answers the current key and the retired ones, with ids the heartbeat names; audited without a key', async () => {
    const r = await running()
    const first = await rc('GET', 'protector-key', r.session)
    expect([first.status, first.headers.get('cache-control')]).toEqual([200, 'no-store'])
    expect(first.body).toEqual({ keyId: expect.stringMatching(/^wk_v1_[0-9a-f]{8}$/), key: expect.stringMatching(/^[A-Za-z0-9+/]{43}=$/), previous: [] })
    handedOut.add(first.body.key)
    expect((await rc('POST', 'heartbeat', r.session, heartbeatBody())).body.protectorKeyId).toBe(first.body.keyId)
    await w.deps.keys.workspaceKeys.rotateWorkspaceKey(A(), r.id)
    const second = await rc('GET', 'protector-key', r.session)
    expect(second.body.keyId).toMatch(/^wk_v2_/)
    expect(second.body.previous).toEqual([{ keyId: first.body.keyId, key: first.body.key }])
    handedOut.add(second.body.key)
    expect((await rc('POST', 'heartbeat', r.session, heartbeatBody())).body.protectorKeyId).toBe(second.body.keyId)
    const rows = (await auditRows('runner.protector_key_delivered', { orgId: A(), targetId: r.id })) as Array<Record<string, any>>
    expect(rows.map((a) => [a.actor_type, a.actor_id, a.details.current_id, a.details.previous_ids])).toEqual([
      ['runner', r.instanceId, first.body.keyId, []],
      ['runner', r.instanceId, second.body.keyId, [first.body.keyId]],
    ])
  })

  test("secrets answers the workspace's secrets and version; a change moves both; secret.delivered once per instance and version", async () => {
    const r = await running()
    const owner = w.app({ config: { runners: cfg.runners }, deps: { runners, authorizer: dbAuthorizer(w.t.db) } })
    const name = `RC_SECRET_${++n}`
    const value = guardedValue()
    handedOut.add(value)
    expect((await owner.call(ctx.members.A.owner, 'PUT', `/api/v1/orgs/${A()}/workspaces/${r.id}/secrets/${name}`, { value, kind: 'env' })).status).toBe(201)
    const one = await rc('GET', 'secrets', r.session)
    expect([one.status, one.headers.get('cache-control')]).toEqual([200, 'no-store'])
    expect(one.body.env[name]).toBe(value)
    expect(one.body.version).toBe((await rc('POST', 'heartbeat', r.session, heartbeatBody())).body.secretsVersion)
    // Three calls with no change: one secret.delivered row.
    await rc('GET', 'secrets', r.session)
    await rc('GET', 'secrets', r.session)
    const delivered = () => auditRows('secret.delivered', { orgId: A(), targetId: r.id })
    expect((await delivered()).map((a) => [a.actor_id, a.details.version, a.details.names])).toEqual([[r.instanceId, one.body.version, [name]]])
    // A change: a new value, a new version (also in the heartbeat answer) and one more row.
    w.clock.now += 1000
    const value2 = guardedValue()
    handedOut.add(value2)
    expect((await owner.call(ctx.members.A.owner, 'PUT', `/api/v1/orgs/${A()}/workspaces/${r.id}/secrets/${name}`, { value: value2, kind: 'env' })).status).toBe(200)
    // Two calls at once with the new version: still one row for it.
    const [two, twoAgain] = await Promise.all([rc('GET', 'secrets', r.session), rc('GET', 'secrets', r.session)])
    expect(twoAgain.body.version).toBe(two.body.version)
    expect(two.body.env[name]).toBe(value2)
    expect(two.body.version).not.toBe(one.body.version)
    expect((await rc('POST', 'heartbeat', r.session, heartbeatBody())).body.secretsVersion).toBe(two.body.version)
    expect(await delivered()).toHaveLength(2)
    for (const a of await delivered()) expect(JSON.stringify(a)).not.toContain(value.slice(8))
  })

  test('a workspace without a protector key answers 503 protector_key_missing and logs it; nothing is audited', async () => {
    const r = await running()
    await w.t.admin`delete from workspace_keys where workspace_id = ${r.id}`
    const res = await rc('GET', 'protector-key', r.session)
    expect([res.status, res.body.error?.code, res.body.error?.details?.reason]).toEqual([503, 'unavailable', 'protector_key_missing'])
    expect(app.logs().filter((e) => e.event === 'runner_protector_key_missing' && e.runner_instance_id === r.instanceId)).toHaveLength(1)
    expect(await auditRows('runner.protector_key_delivered', { orgId: A(), targetId: r.id })).toEqual([])
  })

  test('the platform secrets that are set reach the runner under the names the engine reads; a workspace secret of the same name wins', async () => {
    const r = await running()
    const clientId = guardedValue()
    const slackSecret = guardedValue()
    const own = guardedValue()
    for (const v of [clientId, slackSecret, own]) handedOut.add(v)
    const base = testConfig()
    const withPlatform = w.app({
      config: { runners: cfg.runners, platformSecrets: { ...base.platformSecrets, GOOGLE_OAUTH_CLIENT_ID: clientId, SLACK_OAUTH_CLIENT_SECRET: slackSecret } },
      deps: { runners, metrics },
    })
    extraApps.push(withPlatform)
    const plain = await rc('GET', 'secrets', r.session)
    const one = await rc('GET', 'secrets', r.session, undefined, { via: withPlatform })
    expect(one.body.env).toEqual({ GOOGLE_OAUTH_CLIENT_ID: clientId, SLACK_OAUTH_CLIENT_SECRET: slackSecret })
    // The platform secrets are part of the version, and the heartbeat of that service answers the same one.
    expect(one.body.version).not.toBe(plain.body.version)
    expect((await rc('POST', 'heartbeat', r.session, heartbeatBody(), { via: withPlatform })).body.secretsVersion).toBe(one.body.version)
    const owner = w.app({ config: { runners: cfg.runners }, deps: { runners, authorizer: dbAuthorizer(w.t.db) } })
    expect((await owner.call(ctx.members.A.owner, 'PUT', `/api/v1/orgs/${A()}/workspaces/${r.id}/secrets/SLACK_OAUTH_CLIENT_SECRET`, { value: own, kind: 'env' })).status).toBe(201)
    const two = await rc('GET', 'secrets', r.session, undefined, { via: withPlatform })
    expect(two.body.env).toEqual({ GOOGLE_OAUTH_CLIENT_ID: clientId, SLACK_OAUTH_CLIENT_SECRET: own })
    expect(two.body.version).not.toBe(one.body.version)
    const [row] = (await auditRows('secret.delivered', { orgId: A(), targetId: r.id })).filter((a) => a.details.version === two.body.version)
    expect(row!.details).toMatchObject({ count: 2, names: ['GOOGLE_OAUTH_CLIENT_ID', 'SLACK_OAUTH_CLIENT_SECRET'] })
  })

  test("another workspace's secrets never reach this runner", async () => {
    const x = await running()
    const y = await running()
    const owner = w.app({ config: { runners: cfg.runners }, deps: { runners, authorizer: dbAuthorizer(w.t.db) } })
    const value = guardedValue()
    handedOut.add(value)
    expect((await owner.call(ctx.members.A.owner, 'PUT', `/api/v1/orgs/${A()}/workspaces/${y.id}/secrets/RC_ONLY_Y_${++n}`, { value, kind: 'env' })).status).toBe(201)
    expect(JSON.stringify((await rc('GET', 'secrets', x.session)).body)).not.toContain(value)
    expect(JSON.stringify((await rc('GET', 'secrets', y.session)).body)).toContain(value)
  })
})

describe('events', () => {
  test('the same event id twice stores one event; a thread.finished reaches a registered sink once and becomes activity', async () => {
    const r = await running()
    const seen: string[] = []
    const remove = registerRunnerEventSink(['thread.finished'], async (e, c) => void seen.push(`${e.id}:${c.workspaceId}:${c.runnerInstanceId}`))
    try {
      const e = thread({ userId: ctx.members.A.owner.userId })
      expect((await rc('POST', 'events', r.session, { events: [e] })).body).toEqual({ accepted: 1, rejected: [] })
      expect((await rc('POST', 'events', r.session, { events: [e, e] })).body).toEqual({ accepted: 2, rejected: [] })
      expect(seen).toEqual([`${e.id}:${r.id}:${r.instanceId}`])
      const stored = (await w.t.admin`select * from runner_events where id = ${e.id}`) as Array<Record<string, any>>
      expect(stored).toHaveLength(1)
      expect(stored[0]).toMatchObject({ org_id: A(), workspace_id: r.id, runner_instance_id: r.instanceId, type: 'thread.finished', user_id: ctx.members.A.owner.userId })
      expect(stored[0]!.payload).toEqual({ threadId: 'thr_1', title: 'Fix the build', data: { messages: 3, toolCalls: 1, durationMs: 4200 } })
      const activity = (await w.t.admin`select verb, actor_type, actor_id, summary from activity_events where workspace_id = ${r.id} and verb = 'thread.finished'`) as Array<Record<string, any>>
      expect(activity).toEqual([{ verb: 'thread.finished', actor_type: 'runner', actor_id: ctx.members.A.owner.userId, summary: { threadId: 'thr_1', title: 'Fix the build', messages: 3, toolCalls: 1, durationMs: 4200 } }])
    } finally {
      remove()
    }
  })

  test('a batch with one unknown type: the others are accepted, the bad one listed; one extra orgId field is invalid_data', async () => {
    const r = await running()
    const unknown = anEvent('thread.renamed', {})
    const extra = thread({ orgId: B() })
    const big = anEvent('runner.warning', { code: 'disk_low', note: 'x'.repeat(9 * 1024) })
    const res = await rc('POST', 'events', r.session, { events: [thread(), unknown, extra, big, thread()] })
    expect(res.body).toEqual({ accepted: 2, rejected: [{ id: unknown.id, reason: 'unknown_type' }, { id: extra.id, reason: 'invalid_data' }, { id: big.id, reason: 'too_large' }] })
    expect((await w.t.admin`select count(*)::int as c from runner_events where workspace_id = ${r.id}`)[0].c).toBe(2)
    expect(metric('runner_events_rejected_total').some((l) => l.includes('type="unknown"') && l.includes('reason="unknown_type"'))).toBe(true)
    expect(metric('runner_events_total').some((l) => l.includes('type="thread.finished"'))).toBe(true)
  })

  test('101 events answer 400 validation_failed; a body over 1 MiB answers 413; the 121st call within a minute 429', async () => {
    const r = await running()
    const res = await rc('POST', 'events', r.session, { events: Array.from({ length: 101 }, () => thread()) })
    expect([res.status, res.body.error?.code]).toEqual([400, 'validation_failed'])
    expect((await rc('POST', 'events', r.session, JSON.stringify({ events: [thread({ title: 'x'.repeat(1024 * 1024) })] }))).status).toBe(413)
    const limited = newApp()
    const statuses: number[] = []
    for (let i = 0; i < 121; i++) statuses.push((await rc('POST', 'events', r.session, { events: [thread()] }, { via: limited })).status)
    expect(statuses.slice(0, 120).every((s) => s === 200)).toBe(true)
    expect(statuses[120]).toBe(429)
  })

  test("usage.ai_tokens keeps costUsd and a workspace editor's userId; an organisation member without access is dropped; a negative count is invalid_data", async () => {
    const r = await running()
    const owner = w.app({ config: { runners: cfg.runners }, deps: { runners, authorizer: dbAuthorizer(w.t.db) } })
    const editor = ctx.members.A.editor
    expect((await owner.call(ctx.members.A.owner, 'PUT', `/api/v1/orgs/${A()}/workspaces/${r.id}/access/${editor.userId}`, { role: 'editor' })).status).toBeLessThan(300)
    const kept = anEvent('usage.ai_tokens', USAGE, { userId: editor.userId })
    const dropped = anEvent('usage.ai_tokens', USAGE, { userId: ctx.members.A.viewer.userId })
    const negative = anEvent('usage.ai_tokens', { ...USAGE, inputTokens: -5 })
    const res = await rc('POST', 'events', r.session, { events: [kept, dropped, negative] })
    expect(res.body).toEqual({ accepted: 2, rejected: [{ id: negative.id, reason: 'invalid_data' }] })
    const rows = (await w.t.admin`select id, user_id, payload from runner_events where workspace_id = ${r.id} order by received_at, id`) as Array<Record<string, any>>
    const byId = new Map(rows.map((x) => [x.id, x]))
    expect([byId.get(kept.id)?.user_id, byId.get(kept.id)?.payload.data.costUsd]).toEqual([editor.userId, 0.0123])
    expect(byId.get(dropped.id)?.user_id).toBeNull()
    expect(app.logs().filter((e) => e.event === 'runner_event_user_dropped' && e.runner_event_id === dropped.id)).toHaveLength(1)
  })

  test('a sink for thread.finished that throws rejects that event (invalid_data, runner_event_rejected); the others are stored', async () => {
    const r = await running()
    const remove = registerRunnerEventSink(['thread.finished'], async (e) => {
      if (e.title === 'boom') throw new Error('the notifier is down')
    })
    try {
      const boom = thread({ title: 'boom' })
      const ok = anEvent('task.finished', { taskId: 'task_9', outcome: 'succeeded', durationMs: 12 })
      const res = await rc('POST', 'events', r.session, { events: [thread(), boom, ok] })
      expect(res.body).toEqual({ accepted: 2, rejected: [{ id: boom.id, reason: 'invalid_data' }] })
      expect((await w.t.admin`select count(*)::int as c from runner_events where id = ${boom.id}`)[0].c).toBe(0)
      // The rolled-back event wrote no activity either.
      expect((await w.t.admin`select count(*)::int as c from activity_events where workspace_id = ${r.id} and summary->>'title' = 'boom'`)[0].c).toBe(0)
      expect(app.logs().find((e) => e.event === 'runner_event_rejected' && e.sink_failed === true && e.runner_instance_id === r.instanceId)).toMatchObject({ type: 'thread.finished', reason: 'invalid_data' })
    } finally {
      remove()
    }
  })

  test('repository.trusted becomes an audit row through PLT-10’s sink, with actor runner and the person', async () => {
    const r = await running()
    const e = anEvent('repository.trusted', { repository: r.repos.names[0]!, commitSha: 'c'.repeat(40) }, { userId: ctx.members.A.owner.userId })
    expect((await rc('POST', 'events', r.session, { events: [e] })).body.accepted).toBe(1)
    const [audit] = (await auditRows('repository.trusted', { orgId: A(), targetId: r.id })) as Array<Record<string, any>>
    expect(audit).toMatchObject({ actor_type: 'runner', actor_id: ctx.members.A.owner.userId, details: { runner_event_id: e.id, runner_instance_id: r.instanceId, repository: r.repos.names[0], commit: 'c'.repeat(40) } })
  })

  test('isolation: events land in the credential’s workspace; the same id in another workspace is another event', async () => {
    const x = await running(A())
    const z = await running(B())
    const e = thread()
    await rc('POST', 'events', x.session, { events: [e] })
    await rc('POST', 'events', z.session, { events: [e] })
    const rows = (await w.t.admin`select org_id, workspace_id from runner_events where id = ${e.id} order by org_id`) as Array<Record<string, any>>
    expect(rows.map((x2) => `${x2.org_id}/${x2.workspace_id}`).sort()).toEqual([`${A()}/${x.id}`, `${B()}/${z.id}`].sort())
    const seenByA = (await w.t.db.withOrg(A(), (tx) => tx.sql`select workspace_id from runner_events where id = ${e.id}`, { name: 'test.rls' })) as Array<{ workspace_id: string }>
    expect(seenByA.map((s) => s.workspace_id)).toEqual([x.id])
  })
})

// Last: it deletes the credentials of this file that expired more than a day ago.
describe('the daily clean-up', () => {
  test('runner.control_cleanup is a daily job, registered even without a runner provider', async () => {
    const registry = new JobRegistry()
    registerRunnerJobs(registry, { runners: { reconciler: null } as unknown as RunnerServices, keys: w.deps.keys, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) })
    expect(registry.names).toEqual([CONTROL_CLEANUP_JOB])
    expect(registry.get(CONTROL_CLEANUP_JOB)).toMatchObject({ schedule: { everySeconds: 86_400 }, maxAttempts: 3 })
    const full = new JobRegistry()
    registerRunnerJobs(full, { runners, keys: w.deps.keys, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) })
    expect(full.has(CONTROL_CLEANUP_JOB)).toBe(true)
  })

  test('it deletes events and delivery records older than 30 days and credentials refused for over a day, in batches; nothing newer', async () => {
    const r = await running()
    const now = w.clock.now
    const day = 86_400_000
    const at = (ms: number) => new Date(now - ms)
    const event = async (receivedAt: Date) => {
      const id = Bun.randomUUIDv7()
      await w.t.admin`
        insert into runner_events (id, org_id, workspace_id, runner_instance_id, type, at, received_at, payload)
        values (${id}, ${A()}, ${r.id}, ${r.instanceId}, 'thread.finished', ${receivedAt}, ${receivedAt}, ${{ data: {} }}::jsonb)`
      return id
    }
    const credential = async (expiresAt: Date, revokedAt: Date | null) => {
      const id = Bun.randomUUIDv7()
      await w.t.admin`
        insert into runner_credentials (id, org_id, workspace_id, runner_instance_id, kind, token_hash, expires_at, revoked_at, created_at)
        values (${id}, ${A()}, ${r.id}, ${r.instanceId}, 'session', ${crypto.getRandomValues(new Uint8Array(32))}, ${expiresAt}, ${revokedAt}, ${at(3 * day)})`
      return id
    }
    const delivery = async (version: string, deliveredAt: Date) => {
      await w.t.admin`insert into runner_deliveries (org_id, runner_instance_id, kind, version, delivered_at) values (${A()}, ${r.instanceId}, 'secrets', ${version}, ${deliveredAt})`
      return version
    }
    const oldEvents = await Promise.all(Array.from({ length: 5 }, () => event(at(31 * day))))
    const newEvent = await event(at(29 * day))
    const oldCredentials = [await credential(at(2 * day), null), await credential(new Date(now + day), at(2 * day))]
    const newCredentials = [await credential(at(day / 2), null), await credential(new Date(now + day), at(day / 2))]
    const oldDelivery = await delivery(`sv_old_${++n}`, at(31 * day))
    const newDelivery = await delivery(`sv_new_${++n}`, at(29 * day))

    // Batches of 2: three rounds for the five old events.
    const counted = await cleanupRunnerControl(w.t.db, new Date(now), 2)
    expect(counted.events).toBeGreaterThanOrEqual(5)
    expect(counted.credentials).toBeGreaterThanOrEqual(2)
    expect(counted.deliveries).toBeGreaterThanOrEqual(1)
    const left = async (table: 'runner_events' | 'runner_credentials', ids: string[]) =>
      ((await w.t.admin`select id from ${w.t.admin(table)} where id in ${w.t.admin(ids)}`) as Array<{ id: string }>).map((x) => x.id).sort()
    expect(await left('runner_events', [...oldEvents, newEvent])).toEqual([newEvent])
    expect(await left('runner_credentials', [...oldCredentials, ...newCredentials])).toEqual([...newCredentials].sort())
    const versions = ((await w.t.admin`select version from runner_deliveries where runner_instance_id = ${r.instanceId}`) as Array<{ version: string }>).map((x) => x.version)
    expect(versions).toContain(newDelivery)
    expect(versions).not.toContain(oldDelivery)
    // The runner's own session is untouched and keeps working.
    expect((await rc('POST', 'heartbeat', r.session, heartbeatBody())).status).toBe(200)

    // The job: the same work, with its counts in one log line; a second run finds nothing to do.
    await event(at(40 * day))
    const job = createCapturingLogger({ env: 'test', version: 'test' })
    const registry = new JobRegistry()
    registerRunnerJobs(registry, { runners, keys: w.deps.keys, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) })
    const jobCtx = { db: w.t.db, now: () => new Date(now), log: job.logger } as unknown as JobContext
    await registry.get(CONTROL_CLEANUP_JOB)!.handler({}, jobCtx)
    await registry.get(CONTROL_CLEANUP_JOB)!.handler({}, jobCtx)
    const lines = job.lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.event === 'runner_control_cleanup')
    expect(lines.map((l) => [l.events_deleted, l.bootstrap_and_session_rows_deleted, l.deliveries_deleted])).toEqual([
      [1, 0, 0],
      [0, 0, 0],
    ])
  })
})
