/**
 * The runner control channel against PostgreSQL (PLT-15 M1 to M3): `register`, `workspace`, `refresh`, `heartbeat`,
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
 * M3: `callRunner` and `subscribeRunner` against the test runner of step 6 (FakeRunnerProvider's `endpoint`): the
 * answer, the platform-call token checked against the platform's JWKS, a refusal before any connection, a stopped
 * workspace started first (audited), the timeout, a start that fails, `wake: false`; heartbeat watches; and GitHub
 * wakes through the real webhook route and `github.webhook` job (once per 5 minutes, triggers, detached repositories).
 *
 * The reconciler and the idle check are driven by the test with the world's fake clock. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createLocalJWKSet, jwtVerify } from 'jose'
import { PLATFORM_CALL_TOKEN_TYP, PlatformCallClaims, type RunnerHeartbeat, RunnerHeartbeatResponse, RunnerPeopleResponse } from '@nexgile/platform-client/internal'
import { startFakeGitHub, type FakeGitHub } from '../../../infra/dev/fake-github/server.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { changeFlag } from '../src/flags/store.ts'
import { dbAuthorizer } from '../src/authz/authorize.ts'
import { OWN_ROLES_FLAG } from '../src/authz/own-roles.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { CAPACITY_JOB } from '../src/modules/runners/capacity.ts'
import { cleanupRunnerControl, CONTROL_CLEANUP_JOB } from '../src/modules/runners/control-cleanup.ts'
import { registerRunnerEventSink } from '../src/modules/runners/event-sinks.ts'
import { registerRunnerJobs } from '../src/modules/runners/jobs.ts'
import { BOOTSTRAP_TTL_MS, REFRESH_OVERLAP_MS, SESSION_TTL_MS } from '../src/modules/runners/credentials.ts'
import { DISABLED_FEATURES_TIMEOUT_MS, HEARTBEAT_STALE_MS, registerDisabledFeaturesSource, runnerBusyFrom } from '../src/modules/runners/heartbeat.ts'
import { runnerControlHandlers } from '../src/modules/runners/control-handlers.ts'
import { createRunnerServices, type RunnerServices } from '../src/modules/runners/index.ts'
import { ownBranchesIn } from '../src/modules/runners/watches.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { MemoryRateLimitStore } from '../src/http/middleware/rate-limit.ts'
import { startWorker, type WorkerHandle } from '../src/jobs/worker.ts'
import { Lifecycle } from '../src/lifecycle.ts'
import { runWebhookJob, WEBHOOK_JOB } from '../src/modules/git/github/webhooks.ts'
import { RunnerCallError } from '../src/modules/runners/call-runner.ts'
import { registerRunnerGitHubWakes } from '../src/modules/runners/watches.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { githubConfigOf } from './helpers/github.ts'
import { sign, testFixtures } from './helpers/github-world.ts'
import { claimsOf, never, startTestRunner, type TestRunner } from './helpers/test-runner.ts'
import { guardedValue } from './helpers/secret-guard.ts'
import { BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

/** The runner sees loopback services through a gateway host, as the Docker provider's `reachableFromRunner` does. */
class GatewayFake extends FakeRunnerProvider {
  override reachableFromRunner(url: string): string {
    return url.replace('//127.0.0.1:', '//runner-gateway.test:')
  }
}

const TOKEN_TEXT = /nr[bs]_[A-Za-z0-9_-]{43}/
/** A signed JWT (a platform-call token, a GitHub App JWT): none belongs in a log line, an audit row or a payload. */
const JWT_TEXT = /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}/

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
  cfg = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }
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
  // The token scan: no runner token or JWT (platform-call tokens included), and no Git token, protector key or secret
  // value this file was handed, in any log line, audit row, activity row, runner event or job payload of this file.
  if (w) {
    const texts = [...captured.lines, ...app.lines, ...extraLines()]
    const audit = (await w.t.admin`select details::text as t, coalesce(user_agent, '') as ua from audit_events`) as Array<{ t: string; ua: string }>
    const activity = (await w.t.admin`select summary::text as t from activity_events`) as Array<{ t: string }>
    const jobs = (await w.t.admin`select payload::text as t from jobs`) as Array<{ t: string }>
    const events = (await w.t.admin`select payload::text as t from runner_events`) as Array<{ t: string }>
    for (const r of [...audit.map((r) => r.t + r.ua), ...activity.map((r) => r.t), ...jobs.map((r) => r.t), ...events.map((r) => r.t)]) texts.push(r)
    const leaks = texts.filter((t) => TOKEN_TEXT.test(t) || JWT_TEXT.test(t))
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

async function repositories(orgId: string, count = 2, fullNames?: string[]): Promise<{ ids: string[]; names: string[]; externalIds: string[]; installationExternalId: string }> {
  const inst = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  const k = ++n
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${String(15_000_000 + k)}, ${`rc-${k}`}, 'organization', 'selected', ${now}, ${now})`
  const ids: string[] = []
  const names: string[] = []
  const externalIds: string[] = []
  for (let i = 0; i < (fullNames?.length ?? count); i++) {
    const id = Bun.randomUUIDv7()
    const fullName = fullNames?.[i] ?? `rc-${k}/repo-${i}`
    const externalId = String(16_000_000 + k * 100 + i)
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${id}, ${orgId}, ${inst}, 'github', ${externalId}, ${fullName}, ${i === 0 ? 'main' : null}, true,
        ${`http://127.0.0.1:4110/${fullName}`}, ${`http://127.0.0.1:4110/${fullName}.git`}, ${now})`
    ids.push(id)
    names.push(fullName)
    externalIds.push(externalId)
  }
  return { ids, names, externalIds, installationExternalId: String(15_000_000 + k) }
}

/** RPO-3.3: a repository of Azure DevOps as `repositories` holds it (`<repository id>@<installation>`), with a name of spaces and umlauts. */
async function azureRepository(orgId: string): Promise<{ ids: string[]; names: string[] }> {
  const [inst, id, now, k] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(w.clock.now), ++n]
  const fullName = `rc-az-${k}/Rückgaben & Zahlung/Web Shop`
  const url = `https://dev.azure.com/rc-az-${k}/R%C3%BCckgaben%20%26%20Zahlung/_git/Web%20Shop`
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${orgId}, 'azure_devops', ${inst}, ${`rc-az-${k}`}, 'organization', 'selected', ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${inst}, 'azure_devops', ${`${crypto.randomUUID()}@${inst}`}, ${fullName}, 'main', true, ${url}, ${url}, ${now})`
  return { ids: [id], names: [fullName] }
}

/** RUN-19: a PLT-06 GitLab connection's project as `repositories` holds it (`<project id>@<installation>`), under a subgroup. */
async function gitlabProject(orgId: string): Promise<{ ids: string[]; names: string[] }> {
  const inst = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  const k = ++n
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${orgId}, 'gitlab', ${inst}, ${`rc-gl-${k}`}, 'group', 'selected', ${now}, ${now})`
  const id = Bun.randomUUIDv7()
  const fullName = `rc-gl-${k}/platform/api`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${inst}, 'gitlab', ${`${101 + k}@${inst}`}, ${fullName}, 'main', true,
      ${`https://gitlab.test/${fullName}`}, ${`https://gitlab.test/${fullName}.git`}, ${now})`
  return { ids: [id], names: [fullName] }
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

/** CIX-5: what the runner found in a repository's files. */
const contentReport = (repositoryId: string, over: Record<string, unknown> = {}) => ({ repositoryId, commit: 'c'.repeat(40), generated: [], binary: [], tooLarge: [], cut: false, ...over })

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
    ['POST', 'code-index', contentReport(Bun.randomUUIDv7())],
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

describe("a repository's own code (CIX-5)", () => {
  /** A project of the organisation with the repository and its folder choices. */
  async function project(repositoryId: string, choices: Array<{ folder: string; choice: string }>): Promise<string> {
    const id = Bun.randomUUIDv7()
    const orgId = A()
    const now = new Date(w.clock.now)
    const key = `R${(++n).toString(36).toUpperCase().padStart(3, '0')}`
    await w.t.admin.begin(async (tx) => {
      await tx`insert into spec_projects (id, org_id, key, name, visibility, created_at, updated_at) values (${id}, ${orgId}, ${key}, 'Rules', 'organisation', ${now}, ${now})`
      await tx`insert into spec_project_members (org_id, project_id, user_id, role) values (${orgId}, ${id}, ${ctx.members.A.owner.userId}, 'owner')`
    })
    await w.t.admin`
      insert into spec_project_repositories (id, org_id, project_id, git_repository_id, specs_root, steering_root, code_folders, created_at, updated_at)
      values (${Bun.randomUUIDv7()}, ${orgId}, ${id}, ${repositoryId}, '.nexgile/specs', '.nexgile/steering', ${choices as unknown as Record<string, unknown>}::jsonb, ${now}, ${now})`
    return id
  }
  const foldersOf = async (r: Registered) => {
    w.clock.now += 61_000
    const { repositories, repositoriesVersion } = (await rc('GET', 'workspace', r.session)).body
    return { version: repositoriesVersion as string, folders: repositories.map((x: { codeFolders?: unknown }) => x.codeFolders) as unknown[] }
  }

  test("a workspace gets the choices its repository's projects agree on, and a new version when one changes", async () => {
    const r = await running()
    const before = await foldersOf(r)
    expect(before.folders).toEqual([undefined, undefined])
    // a project with the repository and no choice changes nothing, not even the version
    const p1 = await project(r.repos.ids[0]!, [])
    expect(await foldersOf(r)).toEqual(before)

    const vendor = { folder: 'src/vendor', choice: 'count' }
    const legacy = { folder: 'legacy', choice: 'leave_out' }
    await w.t.admin`update spec_project_repositories set code_folders = ${[vendor, legacy]}::jsonb where project_id = ${p1}`
    const one = await foldersOf(r)
    expect(one.folders).toEqual([[vendor, legacy], undefined])
    expect(one.version).not.toBe(before.version)
    expect((await rc('POST', 'heartbeat', r.session, heartbeatBody())).body.repositoriesVersion).toBe(one.version)

    // a second project with the repository: only what both chose, whoever opens the workspace
    const p2 = await project(r.repos.ids[0]!, [vendor, { folder: 'legacy', choice: 'count' }])
    expect((await foldersOf(r)).folders).toEqual([[vendor], undefined])
    await w.t.admin`update spec_project_repositories set code_folders = '[]' where project_id = ${p2}`
    expect(await foldersOf(r)).toEqual(before)
    // an archived project has no say
    await w.t.admin`update spec_projects set archived_at = now() where id = ${p2}`
    expect(await foldersOf(r)).toEqual(one)
  })

  test("a project's own agent workspace follows its project only", async () => {
    const r = await running()
    const mine = await project(r.repos.ids[0]!, [{ folder: 'gen', choice: 'count' }])
    await project(r.repos.ids[0]!, [{ folder: 'other', choice: 'leave_out' }])
    expect((await foldersOf(r)).folders).toEqual([undefined, undefined])
    await w.t.admin`update workspaces set kind = 'specs_agent', spec_project_id = ${mine} where id = ${r.id}`
    expect((await foldersOf(r)).folders).toEqual([[{ folder: 'gen', choice: 'count' }], undefined])
  })

  test("a report is kept beside the workspace's repository, the newest only; no path reaches a log line or the audit", async () => {
    const r = await running()
    const [first, second] = r.repos.ids as [string, string]
    const kept = async (id: string) =>
      ((await w.t.admin`select index_content as content, index_content_commit as commit, index_content_at as at from workspace_repositories where workspace_id = ${r.id} and repository_id = ${id}`) as Array<{ content: unknown; commit: string | null; at: Date | null }>)[0]!
    expect(await kept(first)).toEqual({ content: null, commit: null, at: null })

    const res = await rc('POST', 'code-index', r.session, contentReport(first, { generated: ['src/secret-client.ts', 'api/generated-日本語/'], binary: ['data/a.txt'] }))
    expect([res.status, res.body]).toEqual([200, { kept: true }])
    expect(await kept(first)).toEqual({ content: { generated: ['src/secret-client.ts', 'api/generated-日本語/'], binary: ['data/a.txt'], tooLarge: [], unknownType: [], pointers: [], damaged: [], members: [], namesOnly: [] }, commit: 'c'.repeat(40), at: new Date(w.clock.now) })
    expect((await kept(second)).content).toBeNull()

    w.clock.now += 1000
    expect((await rc('POST', 'code-index', r.session, contentReport(first, { commit: 'd'.repeat(40), tooLarge: ['big.json'], unknownType: ['tools/secret-sum.vm'], pointers: ['media/secret-film.mp4'], damaged: ['rules/secret-table.dmn'], members: ['BANK.COBOL/SECRETP'], namesOnly: ['BANK.ASM/'], cut: true }))).status).toBe(200)
    expect(await kept(first)).toEqual({ content: { generated: [], binary: [], tooLarge: ['big.json'], unknownType: ['tools/secret-sum.vm'], pointers: ['media/secret-film.mp4'], damaged: ['rules/secret-table.dmn'], members: ['BANK.COBOL/SECRETP'], namesOnly: ['BANK.ASM/'] }, commit: 'd'.repeat(40), at: new Date(w.clock.now) })

    const lines = app.logs().filter((e) => e.event === 'code_index.reported')
    expect(lines.at(-1)).toMatchObject({ workspace_id: r.id, repository_id: first, generated: 0, binary: 0, too_large: 1, unknown_type: 1, pointers: 1, damaged: 1, members: 1, names_only: 1, cut: true })
    expect(app.lines.join('\n')).not.toMatch(/secret-client|secret-sum|secret-film|secret-table|SECRETP|big\.json|data\/a\.txt/)
    expect(await auditRows('code_index.reported')).toEqual([])
  })

  test("a report about a repository that is not the workspace's is 404 and changes nothing; one that breaks a rule is 400", async () => {
    const r = await running()
    const other = await running(A())
    const foreign = await running(B())
    for (const id of [other.repos.ids[0]!, foreign.repos.ids[0]!, Bun.randomUUIDv7()]) {
      const res = await rc('POST', 'code-index', r.session, contentReport(id, { generated: ['x.ts'] }))
      expect([res.status, res.body.error?.code]).toEqual([404, 'not_found'])
    }
    const rows = (await w.t.admin`select index_content as content from workspace_repositories where workspace_id in (${other.id}, ${foreign.id})`) as Array<{ content: unknown }>
    expect(rows.every((x) => x.content === null)).toBe(true)

    const own = r.repos.ids[0]!
    const bad: Array<Record<string, unknown>> = [
      { commit: 'main' },
      { generated: ['x'.repeat(1001)] },
      { generated: [''] },
      { damaged: ['x'.repeat(1001)] },
      { generated: Array.from({ length: 5001 }, (_, i) => `f${i}`) },
      { workspaceId: other.id },
      { cut: 'no' },
    ]
    for (const over of bad) expect((await rc('POST', 'code-index', r.session, contentReport(own, over))).status).toBe(400)
    // the longest path and the most rows a report may have are taken
    expect((await rc('POST', 'code-index', r.session, contentReport(own, { generated: ['x'.repeat(1000), ...Array.from({ length: 4999 }, (_, i) => `f${i}`)] }))).status).toBe(200)
  })
})

describe('heartbeats', () => {
  test("a heartbeat stores the latest state per instance and answers desiredState, versions (WEB-17's aiSettingsVersion, 0 before the organisation's first AI change) and the protector key id", async () => {
    const r = await running()
    const res = await rc('POST', 'heartbeat', r.session, heartbeatBody({ busyReasons: [], activeClients: 0, credentialKeyId: 'pk_test', uptimeSeconds: 99 }))
    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      desiredState: 'running',
      secretsVersion: expect.stringMatching(/^sv_[A-Za-z0-9_-]{22}$/),
      repositoriesVersion: r.answer.workspace.repositoriesVersion,
      protectorKeyId: expect.any(String),
      aiSettingsVersion: 0,
      left: [],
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

  test('a runner names for whom it did something, and hears who of them does not work there any more (LST-3)', async () => {
    const { owner, editor } = ctx.members.A
    const r = await running()
    const access = `/api/v1/orgs/${A()}/workspaces/${r.id}/access/${editor.userId}`
    const other = ctx.members.B.owner.userId
    /** Who of these left, as the next heartbeat says it, and the answer right before a merge. */
    const left = async (...doneFor: string[]) => {
      w.clock.now += 61_000
      const [beat, now] = [await rc('POST', 'heartbeat', r.session, heartbeatBody({ doneFor })), await rc('POST', 'people', r.session, { doneFor })]
      expect([beat.status, now.status, now.body]).toEqual([200, 200, { left: beat.body.left }])
      return (beat.body.left as string[]).sort()
    }
    const sorted = (...ids: string[]) => ids.sort()
    // whoever has no place in the workspace, and somebody of another organisation, of whom nothing else is said
    expect(await left(owner.userId, editor.userId, other)).toEqual(sorted(editor.userId, other))
    await app.call(owner, 'PUT', access, { role: 'editor' })
    expect(await left(editor.userId, owner.userId)).toEqual([])
    await app.call(owner, 'PUT', access, { role: 'viewer' })
    expect(await left(editor.userId)).toEqual([editor.userId])
    // a chat that is shared with them to write is work there too, and one to read is not
    const chat = Bun.randomUUIDv7()
    await w.t.admin`insert into shared_chats (id, org_id, workspace_id, chat_id, title, hides, created_by, created_at, changed_at)
      values (${chat}, ${A()}, ${r.id}, 'chat-1', 'A chat', '{"files":false,"until":null,"steps":[],"shown":[]}'::jsonb, ${owner.userId}, now(), now())`
    await w.t.admin`insert into shared_chat_people (id, org_id, shared_chat_id, user_id, can, given_by, given_at) values (gen_random_uuid(), ${A()}, ${chat}, ${editor.userId}, 'read', ${owner.userId}, now())`
    expect(await left(editor.userId)).toEqual([editor.userId])
    await w.t.admin`update shared_chat_people set can = 'write' where shared_chat_id = ${chat}`
    expect(await left(editor.userId)).toEqual([])
    await w.t.admin`delete from shared_chats where id = ${chat}`
    await app.call(owner, 'PUT', access, { role: 'editor' })
    expect(await left(editor.userId)).toEqual([])
    await app.call(owner, 'DELETE', access)
    expect(await left(editor.userId, editor.userId)).toEqual([editor.userId])
    // nobody is named to a runner that asks about nobody
    expect((await rc('GET', 'people', r.session)).body).toEqual({ left: [] })
    for (const doneFor of [['mia'], Array.from({ length: 101 }, () => crypto.randomUUID()), undefined]) {
      const res = await rc('POST', 'people', r.session, { doneFor })
      expect([res.status, res.body.error?.code]).toEqual([400, 'validation_failed'])
    }
  })

  test('Docker (MCH-5): with the switch on, the register answer and every heartbeat say what the organisation set, and nothing without it', async () => {
    const before = await running()
    expect(before.answer.containers).toBeUndefined()
    const flag = async (rules: { enabled: boolean; allowOrgs?: string[] }) => {
      await changeFlag(w.t.db, 'cloud.containers', () => rules, { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'MCH-5 test' })
      await app.deps.flags.reread()
    }
    try {
      await flag({ enabled: true, allowOrgs: [A()] })
      expect((await rc('POST', 'heartbeat', before.session, heartbeatBody())).body.containers).toEqual({ isOn: true, memoryMb: 2048, diskGb: 8 })
      const set = await app.call(ctx.members.A.admin, 'PUT', `/api/v1/orgs/${A()}/settings/containers`, { isOn: true, memoryMb: 4096, diskGb: 20, version: 0 })
      expect(set.status).toBe(200)
      const r = await running()
      expect(r.answer.containers).toEqual({ isOn: true, memoryMb: 4096, diskGb: 20 })
      await app.call(ctx.members.A.admin, 'PUT', `/api/v1/orgs/${A()}/settings/containers`, { isOn: false, memoryMb: 4096, diskGb: 20, version: 1 })
      expect((await rc('POST', 'heartbeat', r.session, heartbeatBody())).body.containers).toEqual({ isOn: false, memoryMb: 4096, diskGb: 20 })
      const other = await running(B())
      expect(other.answer.containers).toBeUndefined()
      expect((await rc('POST', 'heartbeat', other.session, heartbeatBody())).body.containers).toBeUndefined()
      await flag({ enabled: false })
      expect((await rc('POST', 'heartbeat', r.session, heartbeatBody())).body.containers).toBeUndefined()
    } finally {
      await flag({ enabled: false })
    }
  })

  test('phones (MCH-8): with the switch on, the register answer and every heartbeat say whether the licence is accepted, and nothing without it', async () => {
    const phones = async (r: { session: string }) => (await rc('POST', 'heartbeat', r.session, heartbeatBody())).body.phones
    const flag = async (rules: { enabled: boolean; allowOrgs?: string[] }) => {
      await changeFlag(w.t.db, 'cloud.phone_emulator', () => rules, { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'MCH-8 test' })
      await app.deps.flags.refresh()
    }
    const accept = (isAccepted: boolean) => app.call(ctx.members.A.admin, 'PUT', `/api/v1/orgs/${A()}/settings/phones`, { isAccepted, licence: '2019-01-16' })
    const before = await running()
    expect([before.answer.phones, await phones(before)]).toEqual([undefined, undefined])
    try {
      await flag({ enabled: true, allowOrgs: [A()] })
      expect(await phones(before)).toEqual({ licenceAccepted: false })
      expect((await accept(true)).status).toBe(200)
      const [ours, theirs] = [await running(), await running(B())]
      expect([ours.answer.phones, await phones(ours)]).toEqual([{ licenceAccepted: true }, { licenceAccepted: true }])
      expect([theirs.answer.phones, await phones(theirs)]).toEqual([undefined, undefined])
      await accept(false)
      expect(await phones(ours)).toEqual({ licenceAccepted: false })
    } finally {
      await flag({ enabled: false })
    }
    expect(await phones(before)).toBeUndefined()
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

  test('`unlessAtWork` stops no workspace in which an agent works, and every other one; without it each one stops', async () => {
    const stop = (id: string, body?: unknown) => app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${A()}/workspaces/${id}/stop`, body)
    const beat = (r: { session: string }, busyReasons: string[]) => rc('POST', 'heartbeat', r.session, heartbeatBody({ busy: busyReasons.length > 0, state: 'busy', busyReasons }))
    const works = await running()
    for (const reason of ['session_processing', 'thread_working', 'coordinator_turn', 'spec_tasks', 'workflow_run']) {
      await beat(works, ['person_active', reason])
      const refused = await stop(works.id, { unlessAtWork: true })
      expect([reason, refused.status, refused.body.error.details]).toEqual([reason, 409, { reason: 'workspace_at_work' }])
      w.clock.now += 1_000
    }
    expect((await row(works.id)).desired_state).toBe('running')
    expect((await stop(works.id, { unlessAtWork: 'yes' })).status).toBe(400)
    // Who says nothing about the work means what they press
    expect((await stop(works.id)).status).toBe(200)
    expect((await row(works.id)).desired_state).toBe('stopped')

    // Nobody is asked because somebody reads there, or because of the last word of a runner that is gone
    const rests = await running()
    await beat(rests, ['person_active', 'terminal', 'dev_server'])
    expect((await stop(rests.id, { unlessAtWork: true })).status).toBe(200)
    const gone = await running()
    await beat(gone, ['session_processing'])
    w.clock.now += HEARTBEAT_STALE_MS
    expect((await stop(gone.id, { unlessAtWork: true })).status).toBe(200)
    for (const { id } of [rests, gone]) expect((await row(id)).desired_state).toBe('stopped')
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

  test('a heartbeat with more in it than this release knows is taken, and another workspace or organisation that it names is not read', async () => {
    const [r, other] = [await running(), await running()]
    const res = await rc('POST', 'heartbeat', r.session, { ...heartbeatBody({ state: 'busy', busy: true }), workspaceId: other.id, runnerInstanceId: other.instanceId, orgId: B(), ofALaterRelease: [1] })
    expect(res.status).toBe(200)
    const kept = async (instance: string) => [...(await w.t.admin`select workspace_id, org_id from runner_heartbeats where runner_instance_id = ${instance}`)]
    expect(await kept(r.instanceId)).toEqual([{ workspace_id: r.id, org_id: A() }])
    expect(await kept(other.instanceId)).toEqual([])
  })

  test('a heartbeat that is not a RunnerHeartbeat is 400 validation_failed', async () => {
    const r = await running()
    for (const body of [
      { ...heartbeatBody(), busy: 'yes' },
      { ...heartbeatBody(), version: 'x'.repeat(65) },
      { ...heartbeatBody(), activeClients: -1 },
      { ...heartbeatBody(), busyReasons: Array.from({ length: 21 }, () => 'x') },
      { ...heartbeatBody(), state: 'sleeping' },
      { state: 'ready' },
    ]) {
      const res = await rc('POST', 'heartbeat', r.session, body)
      expect([res.status, res.body.error?.code]).toEqual([400, 'validation_failed'])
    }
    // Refused bodies count towards the 12 per minute too (the limit runs before validation).
    for (let i = 0; i < 6; i++) expect((await rc('POST', 'heartbeat', r.session, '{"state":')).status).toBe(400)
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
  test('the 13th heartbeat of one instance within a minute answers 429; another instance is not affected', async () => {
    const r = await running()
    const other = await running()
    const limited = newApp()
    const statuses: number[] = []
    for (let i = 0; i < 13; i++) statuses.push((await rc('POST', 'heartbeat', r.session, heartbeatBody(), { via: limited })).status)
    expect(statuses).toEqual([...Array(12).fill(200), 429])
    expect((await rc('POST', 'heartbeat', other.session, heartbeatBody(), { via: limited })).status).toBe(200)
    // Two windows later (the sliding window still counts part of the previous one).
    w.clock.now += 120_000
    expect((await rc('POST', 'heartbeat', r.session, heartbeatBody(), { via: limited })).status).toBe(200)
  })

  test('the limits per runner instance: register 5 per 10 minutes, workspace 60, refresh 10, git-credentials 60, protector-key and secrets 30 per hour, heartbeat 12 and events 120 per minute', () => {
    const defs = runnerControlHandlers(app.deps)
    expect(Object.fromEntries(Object.entries(defs).map(([id, d]) => [id, d.rateLimit]))).toEqual({
      'runner.register': { key: 'runner', limit: 5, windowSeconds: 600 },
      'runner.workspace': { key: 'runner', limit: 60, windowSeconds: 3600 },
      'runner.refresh': { key: 'runner', limit: 10, windowSeconds: 3600 },
      'runner.heartbeat': { key: 'runner', limit: 12, windowSeconds: 60 },
      'runner.gitCredentials': { key: 'runner', limit: 60, windowSeconds: 3600 },
      'runner.people': { key: 'runner', limit: 120, windowSeconds: 60 },
      'runner.peopleOf': { key: 'runner', limit: 120, windowSeconds: 60 },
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
    const bot = await app.deps.git.botIdentity(res.body.credentials[0].token)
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

  test("a project's agent and Studio's assistant get no secret of the organisation: whoever may ask them, a Viewer or a guest too, could have a command print one", async () => {
    const { owner } = ctx.members.A
    const secrets = w.app({ config: { runners: cfg.runners }, deps: { runners, authorizer: dbAuthorizer(w.t.db) } })
    const projectId = Bun.randomUUIDv7()
    await w.t.admin.begin(async (tx) => {
      await tx`insert into spec_projects (id, org_id, key, name, visibility) values (${projectId}, ${A()}, ${`AG${++n}`}, 'Agents', 'organisation')`
      await tx`insert into spec_project_members (org_id, project_id, user_id, role) values (${A()}, ${projectId}, ${owner.userId}, 'owner')`
    })
    const share = async (name: string) => {
      const value = guardedValue()
      handedOut.add(value)
      expect((await secrets.call(owner, 'PUT', `/api/v1/orgs/${A()}/secrets/${name}`, { value, kind: 'env', shareWithWorkspaces: true })).status).toBe(201)
      return value
    }
    const name = `RC_SHARED_${++n}`
    const value = await share(name)
    const [person, project, studio] = [await running(), await running(), await running()]
    const given = async (r: typeof person) => (await rc('GET', 'secrets', r.session)).body as { env: Record<string, string>; version: string }
    for (const r of [person, project, studio]) expect((await given(r)).env[name]).toBe(value)
    await w.t.admin`update workspaces set kind = 'specs_agent', spec_project_id = ${projectId} where id = ${project.id}`
    await w.t.admin`update workspaces set kind = 'studio_agent' where id = ${studio.id}`
    const before = [await given(person), await given(project), await given(studio)]
    expect(before.map((g): string | null => g.env[name] ?? null)).toEqual([value, null, null])
    expect(before.slice(1).map((g) => Object.keys(g.env))).toEqual([[], []])
    // the heartbeat, which tells a running machine to ask again, goes by the same rule: another secret is news for the person's workspace alone
    w.clock.now += 1000
    const another = `RC_SHARED_${++n}`
    await share(another)
    const beats = await Promise.all([person, project, studio].map(async (r) => (await rc('POST', 'heartbeat', r.session, heartbeatBody())).body.secretsVersion as string))
    expect(beats.map((v, i) => v === before[i]!.version)).toEqual([false, true, true])
    for (const shared of [name, another]) expect((await secrets.call(owner, 'DELETE', `/api/v1/orgs/${A()}/secrets/${shared}`)).status).toBe(204)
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

  test("the platform secrets that are set reach the runner apart from the workspace's (platformEnv, for its engine, never for commands); a workspace secret of the same name is the customer's and stays in env", async () => {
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
    // #406 (dev111): the platform's values are not in env, which a runner hands to every agent command
    expect(one.body.env).toEqual({})
    expect(one.body.platformEnv).toEqual({ GOOGLE_OAUTH_CLIENT_ID: clientId, SLACK_OAUTH_CLIENT_SECRET: slackSecret })
    expect(plain.body.platformEnv).toEqual({})
    // The platform secrets are part of the version, and the heartbeat of that service answers the same one.
    expect(one.body.version).not.toBe(plain.body.version)
    expect((await rc('POST', 'heartbeat', r.session, heartbeatBody(), { via: withPlatform })).body.secretsVersion).toBe(one.body.version)
    const owner = w.app({ config: { runners: cfg.runners }, deps: { runners, authorizer: dbAuthorizer(w.t.db) } })
    expect((await owner.call(ctx.members.A.owner, 'PUT', `/api/v1/orgs/${A()}/workspaces/${r.id}/secrets/SLACK_OAUTH_CLIENT_SECRET`, { value: own, kind: 'env' })).status).toBe(201)
    const two = await rc('GET', 'secrets', r.session, undefined, { via: withPlatform })
    expect(two.body.env).toEqual({ SLACK_OAUTH_CLIENT_SECRET: own })
    expect(two.body.platformEnv).toEqual({ GOOGLE_OAUTH_CLIENT_ID: clientId, SLACK_OAUTH_CLIENT_SECRET: slackSecret })
    expect(two.body.version).not.toBe(one.body.version)
    const [row] = (await auditRows('secret.delivered', { orgId: A(), targetId: r.id })).filter((a) => a.details.version === two.body.version)
    expect(row!.details).toMatchObject({ count: 1, names: ['SLACK_OAUTH_CLIENT_SECRET'], platform_names: ['GOOGLE_OAUTH_CLIENT_ID', 'SLACK_OAUTH_CLIENT_SECRET'] })
    const [plainRow] = (await auditRows('secret.delivered', { orgId: A(), targetId: r.id })).filter((a) => a.details.version === plain.body.version)
    expect(plainRow!.details.platform_names).toBeUndefined()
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

  test('thread.wait_over closes the message about that wait on people’s phones, of this workspace and thread only (EVR-1)', async () => {
    const r = await running()
    const other = await running()
    const owner = ctx.members.A.owner.userId
    const said = async (workspaceId: string, threadId: string): Promise<string> => {
      const id = Bun.randomUUIDv7()
      await w.t.admin`
        insert into push_messages (org_id, id, user_id, type, kind, group_key, payload, status, send_after, sent_at)
        values (${A()}, ${id}, ${owner}, 'thread.needs_you', 'waits', ${`wait:${workspaceId}:${threadId}`}, '{}'::jsonb, 'sent', now(), now())`
      return id
    }
    const ids = [await said(r.id, 'thr_1'), await said(r.id, 'thr_2'), await said(other.id, 'thr_1')]
    const over = { ...thread(), type: 'thread.wait_over', data: {} }
    expect((await rc('POST', 'events', r.session, { events: [over] })).body).toEqual({ accepted: 1, rejected: [] })
    const rows = (await w.t.admin`select id::text as id, status, why from push_messages where user_id = ${owner} and status <> 'dropped' order by id`) as Array<{ id: string; status: string; why: string | null }>
    expect(rows.filter((m) => ids.includes(m.id))).toEqual([
      { id: ids[0]!, status: 'closed', why: 'over' },
      { id: ids[1]!, status: 'sent', why: null },
      { id: ids[2]!, status: 'sent', why: null },
    ])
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

  test('a heartbeat names whoever may work in the workspace, with the rights of those who do not have all, as long as the organisation has own roles (CTL-3)', async () => {
    const api = w.app({ config: { runners: cfg.runners }, deps: { runners, authorizer: dbAuthorizer(w.t.db) } })
    const { owner, admin, editor, viewer } = ctx.members.A
    const flag = async (on: boolean) => {
      await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${OWN_ROLES_FLAG}, ${{ enabled: on, percent: 100 }}::jsonb, now(), 'test')
        on conflict (key) do update set rules = excluded.rules, updated_at = now()`
      await api.deps.flags.reread()
    }
    const r = await running()
    const place = async (who: Person, role: 'editor' | 'viewer') => expect((await api.call(owner, 'PUT', `/api/v1/orgs/${A()}/workspaces/${r.id}/access/${who.userId}`, { role })).status).toBeLessThan(300)
    await place(editor, 'editor')
    await place(admin, 'viewer')
    const people = async () => {
      w.clock.now += 11_000
      const answer = await rc('POST', 'heartbeat', r.session, heartbeatBody())
      expect(answer.status).toBe(200)
      const beat = RunnerHeartbeatResponse.parse(answer.body).people
      // the same list, asked for by itself: right before a merge (LST-3)
      expect((await now()).people).toEqual(beat)
      return beat
    }
    const now = async () => {
      const answer = await rc('GET', 'people', r.session)
      expect([answer.status, answer.headers.get('cache-control')]).toEqual([200, 'no-store'])
      return RunnerPeopleResponse.parse(answer.body)
    }
    const byId = (list: ReadonlyArray<{ id: string }>) => [...list].sort((a, b) => (a.id < b.id ? -1 : 1))
    expect(await people()).toBeUndefined()
    await flag(true)
    try {
      // the viewers of the workspace or the organisation do nothing here: they are not on the list
      expect(await people()).toEqual(byId([{ id: owner.userId, isOwner: true }, { id: editor.userId }] as never))
      const made = await api.call(owner, 'POST', `/api/v1/orgs/${A()}/roles`, { name: 'Support', rights: ['cowork.threads.start', 'cowork.sources.use'] })
      expect(made.status).toBe(201)
      expect((await api.call(owner, 'POST', `/api/v1/orgs/${A()}/roles/${made.body.id}/holders`, { to: [{ kind: 'person', id: viewer.userId }, { kind: 'person', id: editor.userId }] })).status).toBeLessThan(300)
      await place(viewer, 'editor')
      const list = (await people())!
      expect(list.map((one) => ({ ...one, rights: one.rights && [...one.rights].sort() }))).toEqual(byId([
        { id: owner.userId, isOwner: true, rights: undefined }, { id: editor.userId, rights: undefined }, { id: viewer.userId, rights: ['cowork.sources.use', 'cowork.threads.start'] },
      ] as never) as never)
      // what changes now is said now, without a heartbeat between
      const support = `/api/v1/orgs/${A()}/roles/${made.body.id}`
      const withMerge = await api.call(owner, 'PATCH', support, { expectedVersion: made.body.version, rights: ['cowork.threads.start', 'cowork.merge'] })
      expect(withMerge.status).toBe(200)
      expect((await now()).people!.find((one) => one.id === viewer.userId)!.rights).toContain('cowork.merge')
      expect((await api.call(owner, 'PATCH', support, { expectedVersion: withMerge.body.version, rights: ['cowork.threads.start'] })).status).toBe(200)
      expect((await now()).people!.find((one) => one.id === viewer.userId)!.rights).toEqual(['cowork.threads.start'])
      // taken away in the workspace: gone with the next answer
      expect((await api.call(owner, 'DELETE', `/api/v1/orgs/${A()}/workspaces/${r.id}/access/${viewer.userId}`)).status).toBeLessThan(300)
      expect((await people())!.map((one) => one.id)).toEqual([owner.userId, editor.userId].sort())
    } finally {
      await flag(false)
      await w.t.admin`delete from org_roles where org_id = ${A()}`
    }
    expect(await people()).toBeUndefined()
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
// ---- M3: platform calls (step 8) and GitHub wakes (step 5) ----

/**
 * The M3 runners: a fake provider whose every runner is the test runner of step 6 (one WsRpcServer that records the
 * tokens), reconciled in this process, so `ensureRunning` and the GitHub wakes start workspaces by themselves.
 */
const m3 = {} as {
  tr: TestRunner
  fake: FakeRunnerProvider
  runners: RunnerServices
  app: WorldApp
  log: ReturnType<typeof createCapturingLogger>
  wakeLimits: MemoryRateLimitStore
  removeWakes: () => void
  worker: WorkerHandle
  workerLog: ReturnType<typeof createCapturingLogger>
}

function m3NewApp(): WorldApp {
  const a = w.app({ config: { runners: m3.runners.config }, deps: { runners: m3.runners, metrics } })
  extraApps.push(a)
  return a
}

/** A new workspace of the M3 runners, running, with its runner registered (for heartbeats). */
async function m3Running(orgId = A(), repos?: Awaited<ReturnType<typeof repositories>>): Promise<Registered> {
  const who = orgId === A() ? ctx.members.A.owner : ctx.members.B.owner
  const given = repos ?? (await repositories(orgId))
  const res = await m3NewApp().call(who, 'POST', `/api/v1/orgs/${orgId}/workspaces`, { name: `rc-m3-${++n}`, repositoryIds: given.ids })
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  const id = res.body.workspace.id as string
  await m3.runners.idle()
  await m3Until(async () => (await row(id)).state === 'running', 'the workspace runs')
  const token = m3.fake.bootstrapTokenOf(id)
  const reg = await rc('POST', 'register', token, REGISTER, { via: m3.app })
  if (reg.status !== 200) throw new Error(`register answered ${reg.status} ${reg.text}`)
  return { id, orgId, token, instanceId: await activeInstance(id), repos: given, session: reg.body.sessionToken, answer: reg.body }
}

async function m3Stop(id: string, orgId = A()): Promise<void> {
  const who = orgId === A() ? ctx.members.A.owner : ctx.members.B.owner
  const res = await m3NewApp().call(who, 'POST', `/api/v1/orgs/${orgId}/workspaces/${id}/stop`)
  if (res.status !== 200 && res.status !== 202) throw new Error(`stop answered ${res.status} ${res.text}`)
  await m3.runners.idle()
  await m3Until(async () => (await row(id)).state === 'stopped', 'the workspace stops')
}

async function m3Until(check: () => Promise<boolean>, what: string, ms = 15_000): Promise<number> {
  const started = Date.now()
  while (Date.now() - started < ms) {
    if (await check()) return Date.now() - started
    await Bun.sleep(25)
  }
  throw new Error(`${what}: not within ${ms} ms`)
}

const callLines = () => m3.app.logs().filter((l) => l.event === 'runner.platform_call')
const asOwner = () => ({ service: 'test', actingFor: { userId: ctx.members.A.owner.userId } })

const failed = async (p: Promise<unknown>): Promise<RunnerCallError> => {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(RunnerCallError)
    return err as RunnerCallError
  }
  throw new Error('expected the call to fail')
}

/** A signed GitHub webhook to the public listener, as GitHub sends it. */
async function webhook(event: string, payload: Record<string, unknown>): Promise<{ status: number; deliveryId: string }> {
  const deliveryId = Bun.randomUUIDv7()
  const body = JSON.stringify(payload)
  const res = await w.fetch(`${BASE}/api/v1/webhooks/github`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-github-delivery': deliveryId, 'x-hub-signature-256': sign(gh.webhookSecret, body), 'user-agent': 'GitHub-Hookshot/test' },
    body,
  })
  await res.body?.cancel()
  return { status: res.status, deliveryId }
}

async function deliveryDone(deliveryId: string): Promise<boolean> {
  const [r] = (await w.t.admin`select status from webhook_deliveries where delivery_id = ${deliveryId}`) as Array<{ status: string }>
  return r?.status === 'done' || r?.status === 'ignored'
}

async function watchRows(workspaceId: string): Promise<Array<{ kind: string; repo: string; number: number | null; event: string | null; xmin: string }>> {
  return (await w.t.admin`select kind, repo, number, event, xmin::text as xmin from runner_watches where workspace_id = ${workspaceId} order by kind, repo, number, event`) as Array<{
    kind: string
    repo: string
    number: number | null
    event: string | null
    xmin: string
  }>
}

describe('platform calls and GitHub wakes (M3)', () => {
  beforeAll(async () => {
    m3.tr = await startTestRunner()
    m3.fake = new FakeRunnerProvider({ endpoint: () => m3.tr.endpoint() })
    m3.log = createCapturingLogger({ env: 'test', version: 'test' })
    const config = { ...cfg, runners: { ...cfg.runners, startTimeoutSeconds: 4 } }
    m3.runners = createRunnerServices({
      config,
      db: w.t.db,
      logger: m3.log.logger,
      metrics,
      auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
      keys: w.deps.keys,
      now: () => w.clock.now,
      provider: m3.fake,
      inProcess: true,
      activity: { openConnections: async () => 0, runnerBusy: async () => null },
    })
    m3.app = m3NewApp()
    // The GitHub wakes as main.ts subscribes them for the worker role, with a limit store on the world's clock, and
    // a worker that runs only the github.webhook job (the other Git jobs would sync this file's installations).
    m3.wakeLimits = new MemoryRateLimitStore({ now: () => w.clock.now, cleanupIntervalMs: 0 })
    m3.removeWakes = registerRunnerGitHubWakes({ bus: w.deps.git.bus, db: w.t.db, runners: m3.runners, rateLimitStore: m3.wakeLimits, logger: m3.log.logger, metrics, now: () => w.clock.now })
    const registry = new JobRegistry()
    registry.register(WEBHOOK_JOB, { samplePayload: { provider: 'github', deliveryId: 'd' }, maxAttempts: 3, handler: (payload, jobCtx) => runWebhookJob(w.deps.git, payload, jobCtx) })
    m3.workerLog = createCapturingLogger({ env: 'test', version: 'test' })
    m3.worker = startWorker({ logger: m3.workerLog.logger, lifecycle: new Lifecycle(), db: w.t.db, jobs: { pollMs: 50, concurrency: 2, lockSeconds: 30 }, registry })
  })
  afterAll(async () => {
    m3.removeWakes?.()
    await m3.worker?.stop()
    m3.app?.deps.runnerCalls.close()
    await m3.runners?.idle()
    await m3.runners?.close()
    m3.fake?.close()
    m3.tr?.close()
    for (const l of [...m3.log.lines, ...m3.workerLog.lines]) captured.lines.push(l)
    // Every platform-call token the test runner was handed joins the file's token scan.
    for (const t of m3.tr?.tokens ?? []) handedOut.add(t)
  })

  test("callRunner test:echo answers the arguments from the workspace's runner, with a platform-call token for the service and the person", async () => {
    const r = await m3Running()
    const before = m3.tr.tokens.length
    const owner = ctx.members.A.owner
    expect(await m3.app.deps.runnerCalls.callRunner({ orgId: A(), workspaceId: r.id }, 'test:echo', ['hello', { n: 42 }], asOwner())).toEqual(['hello', { n: 42 }])
    expect(m3.tr.tokens.length).toBe(before + 1)
    const token = m3.tr.tokens.at(-1)!
    handedOut.add(token)
    // Signed with the platform's key (the JWKS RUN-01 checks), typ nexgile-platform-call+jwt.
    const { payload, protectedHeader } = await jwtVerify(token, createLocalJWKSet(await w.deps.keys.signing.jwks()), {
      algorithms: ['EdDSA'],
      typ: PLATFORM_CALL_TOKEN_TYP,
      issuer: m3.app.config.publicUrl,
      audience: `nexgile-runner:${r.id}`,
      currentDate: new Date(w.clock.now),
    })
    expect(typeof protectedHeader.kid).toBe('string')
    const claims = PlatformCallClaims.parse(payload)
    expect(claims).toMatchObject({ sub: 'platform:test', act: { sub: owner.userId }, org: A(), ws: r.id, rid: r.instanceId, scope: 'platform_call' })
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(60)
    expect(callLines().at(-1)).toMatchObject({ platform_service: 'test', channel: 'test:echo', org_id: A(), workspace_id: r.id, runner_instance_id: r.instanceId, acting_for: owner.userId, outcome: 'ok' })
    expect(metric('runner_platform_calls_total{service="test",channel="test:echo",outcome="ok"}')).not.toEqual([])
    // Running already: no new start row.
    expect(await auditRows('workspace.started', { orgId: A(), targetId: r.id })).toHaveLength(0)
  })

  test('a channel outside the service entry is refused before any connection, and a stopped workspace stays stopped', async () => {
    const r = await m3Running()
    await m3Stop(r.id)
    const before = m3.tr.tokens.length
    const e = await failed(m3.app.deps.runnerCalls.callRunner({ orgId: A(), workspaceId: r.id }, 'sessions:list', [], asOwner()))
    expect([e.reason, e.detail]).toEqual(['refused', 'channel_not_allowed'])
    expect(m3.tr.tokens.length).toBe(before)
    const ws = await row(r.id)
    expect([ws.state, ws.desired_state]).toEqual(['stopped', 'stopped'])
    expect(callLines().at(-1)).toMatchObject({ outcome: 'refused', detail: 'channel_not_allowed', workspace_id: r.id })
  })

  test('a stopped workspace is started first (ensureRunning, reason platform_call, audited with actor platform:test), then answers', async () => {
    const r = await m3Running()
    await m3Stop(r.id)
    const answer = await m3.app.deps.runnerCalls.callRunner({ orgId: A(), workspaceId: r.id }, 'test:echo', ['after a wake'], asOwner())
    expect(answer).toEqual(['after a wake'])
    await m3.runners.idle()
    expect((await row(r.id)).state).toBe('running')
    const started = await auditRows('workspace.started', { orgId: A(), targetId: r.id })
    expect(started).toHaveLength(1)
    expect(started[0]).toMatchObject({ actor_type: 'system', actor_id: 'platform:test', outcome: 'success' })
    expect(started[0]!.details).toEqual({ reason: 'platform_call', from_state: 'stopped' })
    // The token names the new runner instance.
    const instance = await activeInstance(r.id)
    expect(instance).not.toBe(r.instanceId)
    expect(claimsOf(m3.tr.tokens.at(-1)!).rid).toBe(instance)
    handedOut.add(m3.tr.tokens.at(-1)!)
  })

  test('timeoutMs 100 on a handler that never answers rejects with timeout and logs outcome timeout', async () => {
    const r = await m3Running()
    m3.tr.handle('test:echo', never)
    try {
      const started = performance.now()
      const e = await failed(m3.app.deps.runnerCalls.callRunner({ orgId: A(), workspaceId: r.id }, 'test:echo', [], { ...asOwner(), timeoutMs: 100 }))
      expect(e.reason).toBe('timeout')
      expect(performance.now() - started).toBeLessThan(5000)
      expect(callLines().at(-1)).toMatchObject({ outcome: 'timeout', workspace_id: r.id, channel: 'test:echo' })
    } finally {
      m3.tr.handle('test:echo', (...args) => args)
    }
  })

  test('a workspace whose start fails rejects with workspace_unavailable, without a connection', async () => {
    // Failed: PLT-07 refuses to start it for anything but a person's start.
    const r = await m3Running()
    await m3Stop(r.id)
    await w.t.admin`update workspaces set state = 'failed' where id = ${r.id}`
    const before = m3.tr.tokens.length
    const e = await failed(m3.app.deps.runnerCalls.callRunner({ orgId: A(), workspaceId: r.id }, 'test:echo', [], asOwner()))
    expect([e.reason, e.detail]).toEqual(['workspace_unavailable', 'failed'])
    // A start that keeps failing at the provider: workspace_unavailable when PLT-07's start timeout (4 s here) ends.
    const r2 = await m3Running()
    await m3Stop(r2.id)
    m3.fake.failAlways('wake')
    try {
      const e2 = await failed(m3.app.deps.runnerCalls.callRunner({ orgId: A(), workspaceId: r2.id }, 'test:echo', [], asOwner()))
      expect(e2.reason).toBe('workspace_unavailable')
      expect(['timeout', 'failed']).toContain(e2.detail!)
    } finally {
      m3.fake.heal('wake')
    }
    expect(m3.tr.tokens.length).toBe(before)
    expect(callLines().filter((l) => l.outcome === 'workspace_unavailable').map((l) => l.workspace_id)).toEqual(expect.arrayContaining([r.id, r2.id]))
  }, 30_000)

  test('wake: false only looks: a stopped workspace is workspace_unavailable not_running and stays stopped; another organisation is not_found', async () => {
    const r = await m3Running()
    await m3Stop(r.id)
    const before = m3.tr.tokens.length
    const e = await failed(m3.app.deps.runnerCalls.callRunner({ orgId: A(), workspaceId: r.id }, 'test:echo', [], { ...asOwner(), wake: false }))
    expect([e.reason, e.detail]).toEqual(['workspace_unavailable', 'not_running'])
    expect((await row(r.id)).desired_state).toBe('stopped')
    // Organisation B's id with A's workspace: B has no such workspace.
    const other = await failed(m3.app.deps.runnerCalls.callRunner({ orgId: B(), workspaceId: r.id }, 'test:echo', [], asOwner()))
    expect([other.reason, other.detail]).toEqual(['workspace_unavailable', 'not_found'])
    expect((await row(r.id)).desired_state).toBe('stopped')
    expect(m3.tr.tokens.length).toBe(before)
  })

  test("subscribeRunner receives the runner's test:tick pushes until it is aborted", async () => {
    const r = await m3Running()
    const abort = new AbortController()
    const seen: unknown[] = []
    const reading = (async () => {
      for await (const v of m3.app.deps.runnerCalls.subscribeRunner({ orgId: A(), workspaceId: r.id }, 'test:tick', { ...asOwner(), signal: abort.signal })) {
        seen.push(v)
        if (seen.length === 2) abort.abort()
      }
    })()
    await m3Until(async () => callLines().some((l) => l.outcome === 'subscribed' && l.workspace_id === r.id), 'the subscription opens')
    m3.tr.push('test:tick', { tick: 1 })
    m3.tr.push('test:tick', { tick: 2 })
    await reading
    expect(seen).toEqual([{ tick: 1 }, { tick: 2 }])
    handedOut.add(m3.tr.tokens.at(-1)!)
  })

  test('heartbeat watches replace the stored rows only when they change; repositories the workspace lacks and bad entries are dropped', async () => {
    const r = await m3Running()
    const [repo] = r.repos.names
    const hb = (over: Partial<RunnerHeartbeat>) => rc('POST', 'heartbeat', r.session, heartbeatBody(over), { via: m3.app })
    expect(
      (
        await hb({
          watchedPullRequests: [
            { repo: repo!.toUpperCase(), number: 7 },
            { repo: 'someone-else/repo', number: 1 },
            { repo: repo!, number: 0 },
          ],
          githubTriggers: [
            { repo: repo!, event: 'push' },
            { repo: repo!, event: 'Not An Event' },
          ],
        })
      ).status,
    ).toBe(200)
    const first = await watchRows(r.id)
    expect(first.map(({ xmin: _x, ...rest }) => rest)).toEqual([
      { kind: 'github_trigger', repo: repo!, number: null, event: 'push' },
      { kind: 'pull_request', repo: repo!, number: 7, event: null },
    ])
    expect(m3.app.logs().find((l) => l.event === 'runner_watch_dropped' && l.workspace_id === r.id)).toMatchObject({ dropped: 3 })
    // The same watches again: the rows are not rewritten.
    w.clock.now += 11_000
    await hb({ watchedPullRequests: [{ repo: repo!, number: 7 }], githubTriggers: [{ repo: repo!, event: 'push' }] })
    expect((await watchRows(r.id)).map((x) => x.xmin)).toEqual(first.map((x) => x.xmin))
    // A change replaces them; an empty list removes them.
    w.clock.now += 11_000
    await hb({ watchedPullRequests: [{ repo: repo!, number: 8 }], githubTriggers: [] })
    expect((await watchRows(r.id)).map((x) => [x.kind, x.number])).toEqual([['pull_request', 8]])
    // #2305: branches of threads that their project names otherwise are beside them, and stay when they come again
    w.clock.now += 11_000
    const ownBranches = [{ repo: repo!, branch: 'feature/ABC-1-voucher' }, { repo: repo!, branch: 'push' }]
    await hb({ ownBranches })
    const named = await watchRows(r.id)
    expect(named.map((x) => [x.kind, x.event]).sort()).toEqual([['own_branch', 'feature/ABC-1-voucher'], ['own_branch', 'push']])
    w.clock.now += 11_000
    await hb({ ownBranches })
    expect((await watchRows(r.id)).map((x) => x.xmin)).toEqual(named.map((x) => x.xmin))
    const isOurs = await w.t.db.withOrg(A(), (tx) => ownBranchesIn(tx, { fullName: repo!.toUpperCase() }), { name: 'test.own_branches' })
    expect(['feature/ABC-1-voucher', 'nexgile/thread-1/x', 'feature/abc-1-voucher', 'main', null].map(isOurs)).toEqual([true, true, false, false, false])
    expect((await w.t.db.withOrg(B(), (tx) => ownBranchesIn(tx, { fullName: repo! }), { name: 'test.own_branches' }))('feature/ABC-1-voucher')).toBe(false)
    w.clock.now += 11_000
    await hb({ watchedPullRequests: [], githubTriggers: [] })
    expect(await watchRows(r.id)).toEqual([])
    // Rows are the organisation's: B's request role sees none of A's.
    const seenByB = await w.t.db.withOrg(B(), (tx) => tx.named('test.watches_of_b')`select count(*)::int as n from runner_watches where workspace_id = ${r.id}`, { name: 'test.watches_of_b' })
    expect((seenByB as Array<{ n: number }>)[0]!.n).toBe(0)
  })

  test('watch acme-dev/hello-world#7, stop, a pull_request_review webhook for #7 wakes it (github_event) within 30 s; a second within 5 minutes does not', async () => {
    const repos = await repositories(A(), 1, ['acme-dev/hello-world'])
    const r = await m3Running(A(), repos)
    expect((await rc('POST', 'heartbeat', r.session, heartbeatBody({ watchedPullRequests: [{ repo: 'acme-dev/hello-world', number: 7 }] }), { via: m3.app })).status).toBe(200)
    await m3Stop(r.id)
    const review = (number: number) => ({
      action: 'submitted',
      installation: { id: Number(repos.installationExternalId) },
      repository: { id: Number(repos.externalIds[0]), full_name: 'acme-dev/hello-world', private: true },
      pull_request: { number, state: 'open' },
      review: { id: 1, state: 'approved' },
    })
    const woken = () => metric('runner_github_wakes_total{outcome="woken"}')
    const wokenBefore = woken()

    // Another pull request of the repository wakes nothing.
    const other = await webhook('pull_request_review', review(8))
    expect(other.status).toBe(202)
    await m3Until(() => deliveryDone(other.deliveryId), 'the delivery of #8')
    expect((await row(r.id)).desired_state).toBe('stopped')

    const sent = Date.now()
    const first = await webhook('pull_request_review', review(7))
    expect(first.status).toBe(202)
    await m3Until(async () => (await row(r.id)).desired_state === 'running', 'the wake', 30_000)
    expect(Date.now() - sent).toBeLessThan(30_000)
    await m3.runners.idle()
    await m3Until(async () => (await row(r.id)).state === 'running', 'the workspace runs')
    const started = await auditRows('workspace.started', { orgId: A(), targetId: r.id })
    expect(started).toHaveLength(1)
    expect(started[0]).toMatchObject({ actor_type: 'webhook', actor_id: `github:${first.deliveryId}` })
    expect(started[0]!.details).toEqual({ reason: 'github_event', from_state: 'stopped' })
    expect(woken()).not.toEqual(wokenBefore)
    expect(m3.log.entries().find((l) => l.event === 'runner_github_wake' && l.workspace_id === r.id)).toMatchObject({ github_event: 'pull_request_review', delivery_id: first.deliveryId })

    // Stopped again (the idle stop, say) and another review within 5 minutes: not woken again.
    await m3Stop(r.id)
    w.clock.now += 2 * 60_000
    const second = await webhook('pull_request_review', review(7))
    await m3Until(() => deliveryDone(second.deliveryId), 'the second delivery')
    expect((await row(r.id)).desired_state).toBe('stopped')
    expect(await auditRows('workspace.started', { orgId: A(), targetId: r.id })).toHaveLength(1)
    expect(m3.log.entries().find((l) => l.event === 'runner_github_wake_limited' && l.delivery_id === second.deliveryId)).toMatchObject({ workspace_id: r.id })

    // Once the window has passed, the next event wakes it again.
    w.clock.now += 10 * 60_000
    const third = await webhook('pull_request_review', review(7))
    await m3Until(async () => (await row(r.id)).desired_state === 'running', 'the wake after the window', 30_000)
    expect(await auditRows('workspace.started', { orgId: A(), targetId: r.id })).toHaveLength(2)
    await m3Until(() => deliveryDone(third.deliveryId), 'the third delivery')
    await m3.runners.idle()
  })

  test('LST-6: a workspace that runs is told at its next heartbeat to which of its pull requests something happened, once, when nothing more has happened for 5 seconds', async () => {
    const repos = await repositories(A(), 1)
    const [repo] = repos.names
    const [r, other] = [await m3Running(A(), repos), await m3Running(A(), repos)]
    const beat = async (of: Registered, numbers: number[]) => {
      const res = await rc('POST', 'heartbeat', of.session, heartbeatBody({ watchedPullRequests: numbers.map((number) => ({ repo: repo!.toUpperCase(), number })) }), { via: m3.app })
      expect(res.status).toBe(200)
      return res.body.changedPullRequests as unknown
    }
    expect([await beat(r, [7, 8]), await beat(other, [9])]).toEqual([undefined, undefined])
    const send = async (event: string, payload: object) => {
      const sent = await webhook(event, { installation: { id: Number(repos.installationExternalId) }, repository: { id: Number(repos.externalIds[0]), full_name: repo, private: true }, ...payload })
      await m3Until(() => deliveryDone(sent.deliveryId), `the delivery of ${event}`)
    }
    const review = { action: 'submitted', pull_request: { number: 7, state: 'open' }, review: { id: 1, state: 'commented' } }
    await send('pull_request_review', review)
    w.clock.now += 3_000
    await send('pull_request_review_comment', { ...review, action: 'created' })
    w.clock.now += 3_000
    // comments still come in
    expect(await beat(r, [7, 8])).toBeUndefined()
    w.clock.now += 3_000
    expect(await beat(other, [9])).toBeUndefined()
    expect(await beat(r, [7, 8])).toEqual([{ repo: repo!, number: 7 }])
    expect(await beat(r, [7, 8])).toBeUndefined()
    // a check that only begins is nothing to read; one that is over is
    const check = (action: string) => ({ action, check_run: { id: 5, name: 'test', status: action === 'completed' ? 'completed' : 'queued', pull_requests: [{ number: 8 }, { number: 9 }] } })
    await send('check_run', check('created'))
    w.clock.now += 6_000
    expect(await beat(r, [7, 8])).toBeUndefined()
    await send('check_run', check('completed'))
    w.clock.now += 6_000
    expect([await beat(r, [7, 8]), await beat(other, [9])]).toEqual([[{ repo: repo!, number: 8 }], [{ repo: repo!, number: 9 }]])
    // what happened to one is still told when the list changes before it was: another thread's pull request came, and one went
    w.clock.now += 60_000
    await send('pull_request_review', review)
    w.clock.now += 2_000
    expect(await beat(r, [7, 11])).toBeUndefined()
    w.clock.now += 4_000
    expect(await beat(r, [7, 11, 12])).toEqual([{ repo: repo!, number: 7 }])
    expect((await watchRows(r.id)).map((one) => one.number)).toEqual([7, 11, 12])
    // one that stopped reads everything when it wakes
    await m3Stop(other.id)
    await send('check_run', check('completed'))
    expect([...((await w.t.admin`select changed_at from runner_watches where workspace_id = ${other.id}`) as Array<{ changed_at: Date | null }>)]).toEqual([{ changed_at: null }])
    await m3.runners.idle()
  })

  test("RUN-19: watch a GitLab merge request (a subgroup project), stop, PLT-06's Merge Request Hook for its iid wakes it (gitlab_event); another iid does not", async () => {
    const project = await gitlabProject(A())
    const [repo] = project.names
    const r = await m3Running(A(), { ...project, externalIds: [], installationExternalId: '' })
    expect((await rc('POST', 'heartbeat', r.session, heartbeatBody({ watchedPullRequests: [{ repo: repo!, number: 12 }] }), { via: m3.app })).status).toBe(200)
    expect((await watchRows(r.id)).map(({ xmin: _x, ...rest }) => rest)).toEqual([{ kind: 'pull_request', repo: repo!, number: 12, event: null }])
    await m3Stop(r.id)
    // As PLT-06's gitlab.webhook job publishes a merge request of the connection's project
    const hook = (iid: number) => {
      const deliveryId = Bun.randomUUIDv7()
      return {
        deliveryId,
        publish: () => w.deps.git.bus.publish({
          provider: 'gitlab', orgId: A(), repositoryId: project.ids[0]!, event: 'Merge Request Hook', action: 'update', deliveryId,
          // The global id is not the iid the thread watches
          payload: { object_kind: 'merge_request', project: { id: 101 }, object_attributes: { id: 90_000 + iid, iid, action: 'update' } },
        }),
      }
    }
    const woken = () => metric('runner_github_wakes_total{outcome="woken"}')
    const wokenBefore = woken()

    await hook(13).publish()
    expect((await row(r.id)).desired_state).toBe('stopped')

    const first = hook(12)
    await first.publish()
    await m3Until(async () => (await row(r.id)).desired_state === 'running', 'the wake', 30_000)
    await m3.runners.idle()
    await m3Until(async () => (await row(r.id)).state === 'running', 'the workspace runs')
    const started = await auditRows('workspace.started', { orgId: A(), targetId: r.id })
    expect(started).toHaveLength(1)
    expect(started[0]).toMatchObject({ actor_type: 'webhook', actor_id: `gitlab:${first.deliveryId}` })
    expect(started[0]!.details).toEqual({ reason: 'gitlab_event', from_state: 'stopped' })
    expect(woken()).not.toEqual(wokenBefore)
    expect(m3.log.entries().find((l) => l.event === 'runner_github_wake' && l.workspace_id === r.id)).toMatchObject({ provider: 'gitlab', github_event: 'Merge Request Hook', delivery_id: first.deliveryId })

    // The same 5-minute limit as GitHub's
    await m3Stop(r.id)
    w.clock.now += 2 * 60_000
    const second = hook(12)
    await second.publish()
    expect((await row(r.id)).desired_state).toBe('stopped')
    expect(m3.log.entries().find((l) => l.event === 'runner_github_wake_limited' && l.delivery_id === second.deliveryId)).toMatchObject({ workspace_id: r.id, provider: 'gitlab' })
    w.clock.now += 10 * 60_000
  })

  test("RPO-3.3: watch a pull request of Azure DevOps (a name with spaces and umlauts), stop, its event wakes the workspace (azure_devops_event); another one's and a push do not", async () => {
    const repository = await azureRepository(A())
    const [repo] = repository.names
    const r = await m3Running(A(), { ...repository, externalIds: [], installationExternalId: '' })
    expect((await rc('POST', 'heartbeat', r.session, heartbeatBody({ watchedPullRequests: [{ repo: repo!, number: 12 }] }), { via: m3.app })).status).toBe(200)
    expect((await watchRows(r.id)).map(({ xmin: _x, ...rest }) => rest)).toEqual([{ kind: 'pull_request', repo: repo!.toLowerCase(), number: 12, event: null }])
    await m3Stop(r.id)
    // as the azure_devops.webhook job publishes them
    const event = (number: number, over: Record<string, unknown> = {}) => {
      const deliveryId = `${Bun.randomUUIDv7()}:${crypto.randomUUID()}`
      const payload = { repositoryId: crypto.randomUUID(), defaultBranch: 'main', pullRequest: { number, state: 'active', branch: 'feature/x', headSha: 'a'.repeat(40), mergeCommitSha: null } }
      return { deliveryId, publish: () => w.deps.git.bus.publish({ provider: 'azure_devops', orgId: A(), repositoryId: repository.ids[0]!, event: 'git.pullrequest.updated', action: 'active', deliveryId, payload, ...over }) }
    }
    await event(13).publish()
    await event(12, { event: 'git.push', payload: null, push: { branch: 'main', tag: null, change: 'updated', forced: null, before: 'a'.repeat(40), after: 'b'.repeat(40), files: [], complete: false, defaultBranch: 'main' } }).publish()
    expect((await row(r.id)).desired_state).toBe('stopped')
    const first = event(12)
    await first.publish()
    await m3Until(async () => (await row(r.id)).desired_state === 'running', 'the wake', 30_000)
    await m3.runners.idle()
    await m3Until(async () => (await row(r.id)).state === 'running', 'the workspace runs')
    const started = await auditRows('workspace.started', { orgId: A(), targetId: r.id })
    expect(started).toHaveLength(1)
    expect(started[0]).toMatchObject({ actor_type: 'webhook', actor_id: `azure_devops:${first.deliveryId}`, details: { reason: 'azure_devops_event', from_state: 'stopped' } })
    expect(m3.log.entries().find((l) => l.event === 'runner_github_wake' && l.workspace_id === r.id)).toMatchObject({ provider: 'azure_devops', github_event: 'git.pullrequest.updated' })
    w.clock.now += 10 * 60_000
  })

  test('a trigger watch wakes for its event (and event.action); a repository detached from the workspace wakes nothing', async () => {
    const repos = await repositories(A(), 2)
    const r = await m3Running(A(), repos)
    const [one, two] = repos.names
    const triggers = [
      { repo: one!, event: 'push' },
      { repo: two!, event: 'issues.opened' },
    ]
    expect((await rc('POST', 'heartbeat', r.session, heartbeatBody({ githubTriggers: triggers }), { via: m3.app })).status).toBe(200)
    await m3Stop(r.id)
    const base = (i: number) => ({ installation: { id: Number(repos.installationExternalId) }, repository: { id: Number(repos.externalIds[i]), full_name: repos.names[i], private: true } })

    // issues.closed is not issues.opened.
    const closed = await webhook('issues', { ...base(1), action: 'closed', issue: { number: 3 } })
    await m3Until(() => deliveryDone(closed.deliveryId), 'issues.closed')
    expect((await row(r.id)).desired_state).toBe('stopped')
    const opened = await webhook('issues', { ...base(1), action: 'opened', issue: { number: 3 } })
    await m3Until(async () => (await row(r.id)).desired_state === 'running', 'issues.opened wakes it', 30_000)
    await m3Until(() => deliveryDone(opened.deliveryId), 'issues.opened')
    await m3.runners.idle()
    await m3Until(async () => (await row(r.id)).state === 'running', 'the workspace runs')

    // The first repository is detached: its push watch no longer wakes the (stopped) workspace.
    await m3Stop(r.id)
    w.clock.now += 11 * 60_000
    await w.t.admin`delete from workspace_repositories where workspace_id = ${r.id} and repository_id = ${repos.ids[0]!}`
    const push = await webhook('push', { ...base(0), ref: 'refs/heads/main' })
    await m3Until(() => deliveryDone(push.deliveryId), 'the push')
    expect((await row(r.id)).desired_state).toBe('stopped')
  })
})

describe('the daily clean-up', () => {
  test('runner.control_cleanup is a daily job, registered even without a runner provider (with OPS-13\'s runners.capacity)', async () => {
    const registry = new JobRegistry()
    registerRunnerJobs(registry, { runners: { reconciler: null } as unknown as RunnerServices, keys: w.deps.keys, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) })
    expect(registry.names).toEqual([CONTROL_CLEANUP_JOB, CAPACITY_JOB])
    expect(registry.get(CONTROL_CLEANUP_JOB)).toMatchObject({ schedule: { everySeconds: 86_400 }, maxAttempts: 3 })
    expect(registry.get(CAPACITY_JOB)).toMatchObject({ schedule: { everySeconds: 60 }, maxAttempts: 1 })
    const full = new JobRegistry()
    registerRunnerJobs(full, { runners, keys: w.deps.keys, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) })
    expect(full.has(CONTROL_CLEANUP_JOB)).toBe(true)
  })

  test('it deletes events and delivery records older than 30 days, credentials refused for over a day and the watches of deleted workspaces, in batches; nothing newer', async () => {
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
    // Watches: those of a workspace that is gone go, those of a workspace that exists stay (however old).
    const gone = Bun.randomUUIDv7()
    for (const ws of [gone, gone, r.id]) {
      await w.t.admin`insert into runner_watches (org_id, workspace_id, kind, repo, number) values (${A()}, ${ws}, 'pull_request', ${`rc-cleanup/repo-${++n}`}, 1)`
    }

    // Batches of 2: three rounds for the five old events.
    const counted = await cleanupRunnerControl(w.t.db, new Date(now), 2)
    expect(counted.events).toBeGreaterThanOrEqual(5)
    expect(counted.credentials).toBeGreaterThanOrEqual(2)
    expect(counted.deliveries).toBeGreaterThanOrEqual(1)
    expect(counted.watches).toBeGreaterThanOrEqual(2)
    expect(((await w.t.admin`select count(*)::int as n from runner_watches where workspace_id = ${gone}`) as Array<{ n: number }>)[0]!.n).toBe(0)
    expect(((await w.t.admin`select count(*)::int as n from runner_watches where workspace_id = ${r.id}`) as Array<{ n: number }>)[0]!.n).toBe(1)
    const left = async (table: 'runner_events' | 'runner_credentials', ids: string[]) =>
      ((await w.t.admin`select id from ${w.t.admin(table)} where id in ${w.t.admin(ids)}`) as Array<{ id: string }>).map((x) => x.id).sort()
    expect(await left('runner_events', [...oldEvents, newEvent])).toEqual([newEvent])
    expect(await left('runner_credentials', [...oldCredentials, ...newCredentials])).toEqual([...newCredentials].sort())
    const versions = ((await w.t.admin`select version from runner_deliveries where runner_instance_id = ${r.instanceId}`) as Array<{ version: string }>).map((x) => x.version)
    expect(versions).toContain(newDelivery)
    expect(versions).not.toContain(oldDelivery)
    // The runner's own session is untouched and keeps working (and its heartbeat, watching nothing, removes the watch).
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
    expect(lines.map((l) => [l.events_deleted, l.bootstrap_and_session_rows_deleted, l.deliveries_deleted, l.watches_deleted])).toEqual([
      [1, 0, 0, 0],
      [0, 0, 0, 0],
    ])
  })
})
