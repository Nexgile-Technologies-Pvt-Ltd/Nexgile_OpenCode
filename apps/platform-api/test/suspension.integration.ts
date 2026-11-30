/**
 * Suspension and the operator commands against PostgreSQL (OPS-13 steps 7 and 8, #464): `bun run admin suspend` and
 * `unsuspend` of an organisation, a workspace and a person, through `runAdmin` as an operator runs them.
 *
 * Covered: an organisation's gateway connections close (4106 `org_suspended`) and its runners stop within 60 s (the
 * reconcile jobs the suspension enqueues, run by a worker polling every second as the worker role does), its API
 * answers 403 `org_suspended` and its upgrades are refused, another organisation is untouched, the owners get
 * `org.suspended` (in-app and email), unsuspending restores access; a suspended workspace's start and wake answer
 * `workspace_suspended` (403, and 4102 on the gateway); a suspended person's sessions end and the next sign-in ends at
 * `account_suspended` with no session row and no cookie, and their personal API tokens stop; an organisation's API
 * tokens (personal and service) answer 403 `org_suspended`; a second `suspend` prints "already suspended", exits 0 and
 * writes no audit row; the audit rows carry the operator and the reason; the log lines carry no email address; the
 * 60 s re-check closes the connections of an organisation suspended while the notification was missed.
 *
 * The world's fake clock drives sessions and rate limits; the worker and the measured times use the real one. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createLocalJWKSet, jwtVerify } from 'jose'
import { RUNNER_ACCESS_TOKEN_TYP } from '@nexgile/platform-client/internal'
import { PROTOCOL_VERSION } from '@nexgile/shared/protocol'
import type { Principal } from '@nexgile/server-core/transport'
import { runAdmin } from '../src/admin/cli.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { dbAuthorizer } from '../src/authz/authorize.ts'
import { insertToken } from '../src/modules/api-tokens/store.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { JobRegistry } from '../src/jobs/registry.ts'
import { startWorker, type WorkerHandle } from '../src/jobs/worker.ts'
import { Lifecycle } from '../src/lifecycle.ts'
import { createGateway, type Gateway } from '../src/modules/gateway/index.ts'
import { createRunnerServices, type RunnerServices } from '../src/modules/runners/index.ts'
import { registerRunnerJobs } from '../src/modules/runners/jobs.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { RECONCILE_JOB } from '../src/modules/runners/reconciler.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../src/server.ts'
import { isRefused, RawWs, type RefusedUpgrade } from '../scripts/lib/raw-ws.ts'
import { authorize, callback, setCookies, startSignIn } from './helpers/sign-in.ts'
import { startTestRunner, type TestRunner } from './helpers/test-runner.ts'
import { addMember, BASE, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(90_000)

const ORIGIN = new URL(BASE).origin
const OPERATOR = 'oncall-ops@nexgile.test'
/** The time the issue allows from `admin suspend` to stopped runners. */
const STOP_LIMIT_MS = 60_000

let w: OrgsWorld
let ctx: TwoOrgContext
let cfg: PlatformConfig
let tr: TestRunner
let fake: FakeRunnerProvider
let runners: RunnerServices
let app: WorldApp
let gateway: Gateway
let servers: RunningServers
let gwUrl: string
let worker: WorkerHandle | null = null
const workerLog = createCapturingLogger({ env: 'test', version: 'test' })
/** Every stderr line of every `admin` run (the JSON log lines among them). */
const adminErr: string[] = []
let n = 0

const A = () => ctx.orgA.id
const B = () => ctx.orgB.id

/** `bun run admin <args>` against the world's database: exit code, stdout and stderr lines. */
async function admin(...args: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = []
  const err: string[] = []
  const code = await runAdmin(args, {}, { io: { out: (l) => void out.push(l), err: (l) => void err.push(l) }, db: w.t.db, config: cfg })
  adminErr.push(...err)
  return { code, out, err }
}

async function verifyRunnerToken(token: string): Promise<Principal | null> {
  try {
    const { payload } = await jwtVerify(token, createLocalJWKSet(await w.deps.keys.signing.jwks()), { algorithms: ['EdDSA'], typ: RUNNER_ACCESS_TOKEN_TYP, issuer: BASE })
    if (typeof payload.aud !== 'string' || payload.aud !== `nexgile-runner:${payload.ws}`) return null
    return { sub: String(payload.sub), orgId: String(payload.org), workspaceId: String(payload.ws), role: payload.role as Principal['role'], name: String(payload.name), kind: 'person', tokenId: String(payload.jti) }
  } catch {
    return null
  }
}

async function repositories(orgId: string): Promise<string[]> {
  const inst = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  const k = ++n
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${String(35_000_000 + k)}, ${`susp-${k}`}, 'organization', 'selected', ${now}, ${now})`
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${inst}, 'github', ${String(36_000_000 + k)}, ${`susp-${k}/repo`}, 'main', true,
      ${`http://127.0.0.1:4110/susp-${k}/repo`}, ${`http://127.0.0.1:4110/susp-${k}/repo.git`}, ${now})`
  return [id]
}

async function row(id: string): Promise<Record<string, any>> {
  const [r] = (await w.t.admin`select * from workspaces where id = ${id}`) as Array<Record<string, any>>
  return r!
}

async function settle(id: string, orgId: string): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const r = await runners.reconciler!.reconcileOne(orgId, id)
    if (r === 'settled' || r === 'gone') return
    w.clock.now += 1000
  }
}

const ownerOf = (orgId: string) => (orgId === A() ? ctx.members.A.owner : ctx.members.B.owner)

/** A running workspace of `orgId`, with `access` added by the owner. */
async function runningWorkspace(orgId: string, access: Array<[Person, 'editor' | 'viewer']> = []): Promise<string> {
  const owner = ownerOf(orgId)
  const create = async () => app.call(owner, 'POST', `/api/v1/orgs/${orgId}/workspaces`, { name: `susp-${++n}`, repositoryIds: await repositories(orgId) })
  let res = await create()
  if (res.status === 429) {
    w.clock.now += (Number(res.body.error.details.retryAfterSeconds) + 1) * 1000
    res = await create()
  }
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  const id = res.body.workspace.id as string
  await settle(id, orgId)
  if ((await row(id)).state !== 'running') throw new Error(`the workspace does not run: ${(await row(id)).state}`)
  for (const [person, role] of access) {
    const put = await app.call(owner, 'PUT', `/api/v1/orgs/${orgId}/workspaces/${id}/access/${person.userId}`, { role })
    if (put.status >= 300) throw new Error(`access answered ${put.status} ${put.text}`)
  }
  return id
}

function upgrade(who: Pick<Person, 'cookie'>, orgId: string, wsId: string): Promise<RawWs | RefusedUpgrade> {
  return RawWs.open(`${gwUrl}/api/v1/orgs/${orgId}/workspaces/${wsId}/rpc`, { headers: { Origin: ORIGIN, Cookie: who.cookie } })
}

async function opened(who: Pick<Person, 'cookie'>, orgId: string, wsId: string): Promise<RawWs> {
  const r = await upgrade(who, orgId, wsId)
  if (isRefused(r)) throw new Error(`the upgrade was refused: ${r.status} ${r.body}`)
  return r
}

const handshake = () => ({
  id: `h-${++n}`,
  type: 'handshake',
  protocolVersion: PROTOCOL_VERSION,
  token: 'the-browser-sends-no-token',
  webContentsId: 7,
  clientCapabilities: ['client:openExternal'],
})

async function connect(who: Pick<Person, 'cookie'>, orgId: string, wsId: string): Promise<RawWs> {
  const ws = await opened(who, orgId, wsId)
  ws.sendJson(handshake())
  const ack = await ws.next(8_000)
  if (ack.type !== 'handshake_ack') throw new Error(`expected handshake_ack, got ${JSON.stringify(ack).slice(0, 300)}`)
  return ws
}

async function call(ws: RawWs, channel: string, args: unknown[] = []): Promise<any> {
  const id = `r-${++n}`
  ws.sendJson({ id, type: 'request', channel, args })
  return ws.until((m) => m.id === id && (m.type === 'response' || m.type === 'error'))
}

/** Polls `check` every 50 ms until it is true; the milliseconds it took (throws after `limitMs`). */
async function within(limitMs: number, check: () => Promise<boolean>): Promise<number> {
  const start = Date.now()
  while (Date.now() - start < limitMs) {
    if (await check()) return Date.now() - start
    await Bun.sleep(50)
  }
  throw new Error(`not within ${limitMs} ms`)
}

const auditRows = async (action: string, targetId: string) =>
  (await w.t.admin`select org_id, actor_type, actor_id, target_type, target_id, details from audit_events where action = ${action} and target_id = ${targetId} order by occurred_at, id`) as Array<Record<string, any>>

/** A worker that runs only `runner.reconcile`, every second, as the worker role does (the other runner jobs would act on this file's workspaces on their own). */
function startReconcileWorker(): WorkerHandle {
  const all = new JobRegistry()
  registerRunnerJobs(all, { runners, keys: w.deps.keys, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) })
  const registry = new JobRegistry()
  registry.register(RECONCILE_JOB, all.get(RECONCILE_JOB)!)
  return startWorker({ logger: workerLog.logger, lifecycle: new Lifecycle(), db: w.t.db, jobs: { pollMs: 1000, concurrency: 8, lockSeconds: 60 }, registry })
}

/** A PLT-14 API token of `orgId` (personal for `who`, or a service token with role viewer), with org:read. */
async function mintToken(orgId: string, who: Person, kind: 'personal' | 'service'): Promise<string> {
  const at = new Date(w.clock.now)
  const { token } = await w.t.db.withOrg(orgId, (tx) =>
    insertToken(tx, {
      kind,
      userId: kind === 'personal' ? who.userId : null,
      name: `suspension ${kind} ${++n}`,
      scopes: ['org:read'],
      serviceRole: kind === 'service' ? 'viewer' : null,
      createdBy: who.userId,
      createdAt: at,
      expiresAt: new Date(at.getTime() + 30 * 86_400_000),
    }),
  )
  return token
}

const withToken = (token: string, path: string) => app.call(null, 'GET', path, undefined, { authorization: `Bearer ${token}` })

/** A sign-in as `email` through the provider: where the callback sends the browser, and the session cookie if one was set. */
async function signInAttempt(email: string): Promise<{ location: string | null; session: string | undefined }> {
  const started = await startSignIn(BASE, { loginHint: email }, { fetch: app.fetch })
  const res = await callback(await authorize(started.authorizeUrl, BASE), started.binding, { fetch: app.fetch })
  return { location: res.headers.get('location'), session: setCookies(res).nexgile_session || undefined }
}

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'susp')
  const base = testConfig()
  cfg = {
    ...base,
    runners: { ...base.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 },
    gateway: { ...base.gateway, maxConnectionsPerUser: 20, maxConnectionsPerWorkspace: 20, maxConnectionsPerOrg: 40 },
  }
  tr = await startTestRunner({ verify: verifyRunnerToken })
  tr.handle('sessions:get', (...args) => ({ session: 'from-the-runner', args }))
  fake = new FakeRunnerProvider({ endpoint: () => tr.endpoint() })
  runners = createRunnerServices({
    config: cfg,
    db: w.t.db,
    logger: createCapturingLogger({ env: 'test', version: 'test' }).logger,
    metrics: createHttpMetrics(),
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    keys: w.deps.keys,
    now: () => w.clock.now,
    provider: fake,
    inProcess: false,
  })
  app = w.app({
    config: { port: 0, internalPort: 0, runners: cfg.runners, gateway: cfg.gateway },
    deps: { runners, metrics: createHttpMetrics(), authorizer: dbAuthorizer(w.t.db), lifecycle: new Lifecycle() },
  })
  gateway = createGateway(app.deps, { instanceId: 'susp-gw', timers: false })
  const webSockets = new WebSocketRouteRegistry()
  webSockets.register(gateway.route)
  await gateway.start()
  servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  gwUrl = `ws://127.0.0.1:${servers.public.port}`
})

afterAll(async () => {
  await worker?.stop()
  await gateway?.shutdown().catch(() => undefined)
  servers?.forceClose()
  tr?.close()
  fake?.close()
  await runners?.close()
  if (!w) return
  // OPS-04: log lines carry no email address (the operator's is in the audit event and `suspended_by`).
  const lines = [...adminErr, ...workerLog.lines, ...app.lines]
  await w.close()
  expect(lines.filter((l) => l.includes(OPERATOR))).toEqual([])
  expect(adminErr.some((l) => l.includes('"event":"admin.suspended"'))).toBe(true)
})

beforeEach(() => {
  // A minute between tests: the upgrade and request rate limits start over.
  if (w) w.clock.now += 61_000
})

describe('admin suspend --org (the acceptance criterion: Acme stopped within 60 s, Globex untouched, unsuspend restores)', () => {
  test("closes Acme's connections (4106 org_suspended), stops its runners within 60 s, answers 403 org_suspended, leaves Globex alone; unsuspend restores access", async () => {
    const editorA = ctx.members.A.editor
    const ownerA = ctx.members.A.owner
    const ownerB = ctx.members.B.owner
    const a1 = await runningWorkspace(A(), [[editorA, 'editor']])
    const a2 = await runningWorkspace(A())
    const b1 = await runningWorkspace(B())
    const connA = await connect(editorA, A(), a1)
    const connA2 = await connect(ownerA, A(), a2)
    const connB = await connect(ownerB, B(), b1)
    const personalA = await mintToken(A(), ownerA, 'personal')
    const serviceA = await mintToken(A(), ownerA, 'service')
    const serviceB = await mintToken(B(), ownerB, 'service')
    for (const t of [personalA, serviceA]) expect((await withToken(t, `/api/v1/orgs/${A()}`)).status).toBe(200)
    const stopsBefore = fake.calls.stop
    worker = startReconcileWorker()

    const since = Date.now()
    const r = await admin('suspend', '--org', ctx.orgA.slug, '--reason', 'abuse report 7: mining', '--operator', OPERATOR)
    expect(r.code).toBe(0)
    expect(r.out).toEqual([`organisation ${A()} suspended`, '2 runner(s) asked to stop; the worker stops them within 60 s.', 'Every gateway connection of the organisation closes now; its owners get an email.'])

    // The gateway closes Acme's connections when the suspension commits (membership_changed).
    expect(await connA.waitClose(3_000)).toEqual({ code: 4106, reason: 'org_suspended' })
    expect(await connA2.waitClose(3_000)).toEqual({ code: 4106, reason: 'org_suspended' })
    const closedMs = Date.now() - since
    expect(closedMs).toBeLessThan(2_000)

    // The worker stops both runners from the reconcile jobs enqueued with the suspension.
    const stoppedMs = await within(STOP_LIMIT_MS, async () => (await row(a1)).state === 'stopped' && (await row(a2)).state === 'stopped')
    expect(Date.now() - since).toBeLessThan(STOP_LIMIT_MS)
    console.info(`[suspension] Acme's connections closed after ${closedMs} ms; both runners stopped after ${stoppedMs} ms (limit ${STOP_LIMIT_MS} ms)`)
    expect(fake.calls.stop - stopsBefore).toBe(2)
    for (const id of [a1, a2]) expect(await row(id)).toMatchObject({ desired_state: 'stopped', desired_reason: 'suspended' })
    const org = (await w.t.admin`select suspended_at, suspended_reason, suspended_by from organizations where id = ${A()}`)[0] as Record<string, any>
    expect(org).toMatchObject({ suspended_reason: 'abuse report 7: mining', suspended_by: OPERATOR })
    expect(org.suspended_at).toBeInstanceOf(Date)

    // Acme's API: 403 org_suspended for every member and route (reads, starts, creates); its upgrades are refused.
    for (const who of [ownerA, editorA, ctx.members.A.viewer]) {
      const list = await app.call(who, 'GET', `/api/v1/orgs/${A()}/workspaces`)
      expect([list.status, list.body.error?.code]).toEqual([403, 'org_suspended'])
    }
    const start = await app.call(ownerA, 'POST', `/api/v1/orgs/${A()}/workspaces/${a1}/start`)
    expect([start.status, start.body.error.code]).toEqual([403, 'org_suspended'])
    const create = await app.call(ownerA, 'POST', `/api/v1/orgs/${A()}/workspaces`, { name: 'after', repositoryIds: await repositories(A()) })
    expect([create.status, create.body.error.code]).toEqual([403, 'org_suspended'])
    const orgGet = await app.call(ownerA, 'GET', `/api/v1/orgs/${A()}`)
    expect([orgGet.status, orgGet.body.error.code]).toEqual([403, 'org_suspended'])
    // API tokens (PLT-14), personal and service, are refused the same way.
    for (const t of [personalA, serviceA]) {
      const r = await withToken(t, `/api/v1/orgs/${A()}`)
      expect([r.status, r.body.error.code]).toEqual([403, 'org_suspended'])
    }
    const refused = await upgrade(editorA, A(), a1)
    expect(isRefused(refused)).toBe(true)
    if (isRefused(refused)) expect([refused.status, JSON.parse(refused.body).error.code]).toEqual([403, 'org_suspended'])
    expect((await row(a1)).desired_state).toBe('stopped')
    // The person still signs in and sees the organisation marked suspended (the web app shows the suspension page).
    const me = await app.call(ownerA, 'GET', '/api/v1/me')
    expect(me.status).toBe(200)
    expect(me.body.memberships.find((m: any) => m.orgId === A())).toMatchObject({ orgId: A(), role: 'owner', suspended: true })

    // Globex: its connection stays open and answers, its API answers, its runner runs.
    expect(connB.closed).toBeNull()
    expect(await call(connB, 'sessions:get', ['s-1'])).toMatchObject({ type: 'response', result: { session: 'from-the-runner' } })
    expect((await app.call(ownerB, 'GET', `/api/v1/orgs/${B()}/workspaces`)).status).toBe(200)
    expect((await withToken(serviceB, `/api/v1/orgs/${B()}`)).status).toBe(200)
    expect(await row(b1)).toMatchObject({ state: 'running', desired_state: 'running' })
    const meB = await app.call(ownerB, 'GET', '/api/v1/me')
    expect(meB.body.memberships.some((m: any) => m.suspended)).toBe(false)

    // The audit: admin.suspended by the operator, in Acme's own log (written in its transaction), and one
    // workspace.stopped per runner, each with the reason.
    const suspended = await auditRows('admin.suspended', A())
    expect(suspended).toHaveLength(1)
    expect(suspended[0]).toMatchObject({ org_id: A(), actor_type: 'operator', actor_id: OPERATOR, target_type: 'organization', details: { target_kind: 'organization', org_id: A(), reason: 'abuse report 7: mining', runners_stopped: 2, sessions_ended: 0 } })
    for (const id of [a1, a2]) {
      const stopped = (await auditRows('workspace.stopped', id)).at(-1)
      expect(stopped).toMatchObject({ org_id: A(), actor_type: 'operator', actor_id: OPERATOR, details: { reason: 'suspended', from_state: 'running' } })
    }

    // The owners are told (org.suspended, in-app and email), and only the owners; no reason is sent.
    const notes = (await w.t.admin`select user_id, payload from notifications where org_id = ${A()} and type = 'org.suspended'`) as Array<{ user_id: string; payload: Record<string, unknown> }>
    expect(notes.map((x) => x.user_id)).toEqual([ownerA.userId])
    expect(Object.keys(notes[0]!.payload)).toEqual(['suspendedAt'])
    const mails = (await w.t.admin`select to_address, template, data from email_outbox where org_id = ${A()} and template = 'org.suspended'`) as Array<{ to_address: string; template: string; data: Record<string, unknown> }>
    expect(mails.map((m) => m.to_address)).toEqual([ownerA.email.toLowerCase()])
    expect(JSON.stringify(mails[0]!.data)).not.toContain('mining')

    // The log line: admin.suspended with the target and the reason, never the operator's email.
    const line = r.err.map((l) => JSON.parse(l)).find((e) => e.event === 'admin.suspended')
    expect(line).toMatchObject({ level: 'warn', target_kind: 'organization', target_id: A(), org_id: A(), reason: 'abuse report 7: mining', runners_stopped: 2 })

    // Unsuspend: the API answers again, and a connection wakes the workspace (the worker starts its runner).
    const restoreSince = Date.now()
    const u = await admin('unsuspend', '--org', ctx.orgA.slug, '--reason', 'cleared after review', '--operator', OPERATOR)
    expect(u.code).toBe(0)
    expect(u.out).toEqual([`organisation ${A()} is no longer suspended`])
    expect((await app.call(editorA, 'GET', `/api/v1/orgs/${A()}/workspaces`)).status).toBe(200)
    const restoredMs = Date.now() - restoreSince
    for (const t of [personalA, serviceA]) expect((await withToken(t, `/api/v1/orgs/${A()}`)).status).toBe(200)
    console.info(`[suspension] Acme's API answered again ${restoredMs} ms after unsuspend`)
    const back = await connect(editorA, A(), a1)
    expect(await row(a1)).toMatchObject({ desired_state: 'running', state: 'running' })
    expect(await call(back, 'sessions:get', ['s-2'])).toMatchObject({ type: 'response' })
    back.close(1000)
    await back.waitClose()
    const lifted = await auditRows('admin.unsuspended', A())
    expect(lifted).toHaveLength(1)
    expect(lifted[0]).toMatchObject({ org_id: A(), actor_type: 'operator', actor_id: OPERATOR, details: { target_kind: 'organization', org_id: A(), reason: 'cleared after review' } })
    expect((await w.t.admin`select suspended_at, suspended_reason, suspended_by from organizations where id = ${A()}`)[0]).toEqual({ suspended_at: null, suspended_reason: null, suspended_by: null })
    connB.close(1000)
    await connB.waitClose()
  })

  test('a second suspend prints "already suspended", exits 0 and writes nothing; a second unsuspend prints "not suspended"', async () => {
    const first = await admin('suspend', '--org', ctx.orgB.slug, '--reason', 'drill', '--operator', OPERATOR)
    expect(first.code).toBe(0)
    const rows = async () => ((await w.t.admin`select count(*)::int as n from audit_events where action in ('admin.suspended', 'admin.unsuspended') and target_id = ${B()}`)[0] as { n: number }).n
    const mails = async () => ((await w.t.admin`select count(*)::int as n from email_outbox where org_id = ${B()} and template = 'org.suspended'`)[0] as { n: number }).n
    const before = { audit: await rows(), mails: await mails(), at: (await w.t.admin`select suspended_at from organizations where id = ${B()}`)[0]!.suspended_at }
    w.clock.now += 5_000
    const again = await admin('suspend', '--org', ctx.orgB.slug, '--reason', 'drill again', '--operator', OPERATOR)
    expect(again.code).toBe(0)
    expect(again.out).toEqual([`organisation ${B()} is already suspended; nothing was changed`])
    expect(again.err.filter((l) => l.includes('admin.suspended'))).toEqual([])
    expect(await rows()).toBe(before.audit)
    expect(await mails()).toBe(before.mails)
    const after = (await w.t.admin`select suspended_at, suspended_reason from organizations where id = ${B()}`)[0] as Record<string, any>
    expect(after).toEqual({ suspended_at: before.at, suspended_reason: 'drill' })

    expect((await admin('unsuspend', '--org', ctx.orgB.slug, '--reason', 'drill over', '--operator', OPERATOR)).code).toBe(0)
    const twice = await admin('unsuspend', '--org', ctx.orgB.slug, '--reason', 'drill over', '--operator', OPERATOR)
    expect([twice.code, twice.out]).toEqual([0, [`organisation ${B()} is not suspended; nothing was changed`]])
    expect(await rows()).toBe(before.audit + 1)
  })

  test("the 60 s re-check closes the connections of an organisation suspended while the gateway missed the notification", async () => {
    const owner = await w.signIn(uniqueEmail('susp-recheck-owner'))
    const created = await app.call(owner, 'POST', '/api/v1/orgs', { name: 'Recheck', slug: `susp-recheck-${Date.now().toString(36)}` })
    expect(created.status).toBe(201)
    const orgId = created.body.org.id as string
    const ws = await (async () => {
      const res = await app.call(owner, 'POST', `/api/v1/orgs/${orgId}/workspaces`, { name: 'recheck', repositoryIds: await repositories(orgId) })
      expect(res.status).toBe(201)
      await settle(res.body.workspace.id, orgId)
      return res.body.workspace.id as string
    })()
    const conn = await connect(owner, orgId, ws)
    // Set directly, with no notification: only the re-check can see it.
    await w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'set by hand', suspended_by = ${OPERATOR} where id = ${orgId}`
    await Bun.sleep(100)
    expect(conn.closed).toBeNull()
    await gateway.recheckTick()
    expect(await conn.waitClose(2_000)).toEqual({ code: 4106, reason: 'org_suspended' })
    await w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${orgId}`
  })

  test('a long reason: the target keeps it whole (500 at most), the audit event its first 200 characters', async () => {
    const reason = `review ${'x'.repeat(440)} end`
    expect((await admin('suspend', '--org', ctx.orgB.slug, '--reason', reason, '--operator', OPERATOR)).code).toBe(0)
    const [org] = (await w.t.admin`select suspended_reason from organizations where id = ${B()}`) as Array<{ suspended_reason: string }>
    expect(org!.suspended_reason).toBe(reason)
    const audit = (await auditRows('admin.suspended', B())).at(-1)!
    expect(audit.details.reason).toBe(reason.slice(0, 200))
    expect((await admin('unsuspend', '--org', ctx.orgB.slug, '--reason', reason, '--operator', OPERATOR)).code).toBe(0)
    expect((await auditRows('admin.unsuspended', B())).at(-1)!.details.reason).toBe(reason.slice(0, 200))
    const tooLong = await admin('suspend', '--org', ctx.orgB.slug, '--reason', 'y'.repeat(501), '--operator', OPERATOR)
    expect([tooLong.code, tooLong.err[0]]).toEqual([2, 'admin: --reason is longer than 500 characters'])
  })

  test('an unknown organisation, workspace or person: exit 1, nothing changed', async () => {
    const before = ((await w.t.admin`select count(*)::int as n from audit_events where action like 'admin.%suspended'`)[0] as { n: number }).n
    const org = await admin('suspend', '--org', 'no-such-org', '--reason', 'x', '--operator', OPERATOR)
    expect([org.code, org.err[0]]).toEqual([1, 'admin: no organisation "no-such-org"; nothing was changed'])
    const ws = await admin('suspend', '--workspace', Bun.randomUUIDv7(), '--reason', 'x', '--operator', OPERATOR)
    expect(ws.code).toBe(1)
    expect(ws.err[0]).toStartWith('admin: no workspace ')
    const person = await admin('suspend', '--user', 'nobody-here@nowhere.test', '--reason', 'x', '--operator', OPERATOR)
    expect([person.code, person.err[0]]).toEqual([1, 'admin: no person with that email address; nothing was changed'])
    expect(((await w.t.admin`select count(*)::int as n from audit_events where action like 'admin.%suspended'`)[0] as { n: number }).n).toBe(before)
  })
})

describe('admin suspend --workspace', () => {
  test('stops the runner, closes its connection; start answers 403 workspace_suspended and a wake closes 4102 workspace_suspended; the other workspace runs', async () => {
    const editor = ctx.members.B.editor
    const target = await runningWorkspace(B(), [[editor, 'editor']])
    const other = await runningWorkspace(B(), [[editor, 'editor']])
    const conn = await connect(editor, B(), target)
    const kept = await connect(editor, B(), other)
    worker ??= startReconcileWorker()

    const since = Date.now()
    const r = await admin('suspend', '--workspace', target, '--reason', 'outbound scan', '--operator', OPERATOR)
    expect(r.code).toBe(0)
    expect(r.out).toEqual([`workspace ${target} suspended`, '1 runner(s) asked to stop; the worker stops them within 60 s.'])
    const closed = await conn.waitClose(STOP_LIMIT_MS)
    expect(closed?.code).toBe(4102)
    await within(STOP_LIMIT_MS, async () => (await row(target)).state === 'stopped')
    expect(Date.now() - since).toBeLessThan(STOP_LIMIT_MS)
    expect(await row(target)).toMatchObject({ desired_state: 'stopped', desired_reason: 'suspended', suspended_reason: 'outbound scan', suspended_by: OPERATOR })

    // Start answers 403 workspace_suspended (to the owner too); the organisation's other routes answer.
    for (const who of [ctx.members.B.owner, editor]) {
      const start = await app.call(who, 'POST', `/api/v1/orgs/${B()}/workspaces/${target}/start`)
      expect([start.status, start.body.error.code]).toEqual([403, 'workspace_suspended'])
    }
    expect((await app.call(editor, 'GET', `/api/v1/orgs/${B()}/workspaces/${target}`)).status).toBe(200)
    // A wake through the gateway: 4102 workspace_suspended, and the workspace stays stopped.
    const wake = await opened(editor, B(), target)
    wake.sendJson(handshake())
    expect(await wake.waitClose(5_000)).toEqual({ code: 4102, reason: 'workspace_suspended' })
    expect((await row(target)).desired_state).toBe('stopped')
    // The other workspace and its connection are untouched.
    expect(kept.closed).toBeNull()
    expect(await row(other)).toMatchObject({ state: 'running', suspended_at: null })

    const audit = await auditRows('admin.suspended', target)
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ org_id: B(), actor_type: 'operator', actor_id: OPERATOR, target_type: 'workspace', details: { target_kind: 'workspace', org_id: B(), reason: 'outbound scan', runners_stopped: 1 } })
    const again = await admin('suspend', '--workspace', target, '--reason', 'again', '--operator', OPERATOR)
    expect([again.code, again.out]).toEqual([0, [`workspace ${target} is already suspended; nothing was changed`]])
    expect(await auditRows('admin.suspended', target)).toHaveLength(1)

    // Unsuspended, it starts again.
    expect((await admin('unsuspend', '--workspace', target, '--reason', 'false positive', '--operator', OPERATOR)).code).toBe(0)
    const start = await app.call(editor, 'POST', `/api/v1/orgs/${B()}/workspaces/${target}/start`)
    expect(start.status).toBeLessThan(300)
    expect((await row(target)).desired_state).toBe('running')
    expect(await auditRows('admin.unsuspended', target)).toHaveLength(1)
    kept.close(1000)
    await kept.waitClose()
  })
})

describe('admin suspend --user', () => {
  test("ends the person's sessions and connections; their sign-in ends at account_suspended with no session row and no cookie; unsuspend lets them in", async () => {
    const email = uniqueEmail('susp-person')
    const p = await w.signIn(email)
    const second = await w.signIn(email)
    await addMember(w, A(), p, 'editor')
    const ws = await runningWorkspace(A(), [[p, 'editor']])
    const conn = await connect(p, A(), ws)
    const token = await mintToken(A(), p, 'personal')
    expect((await withToken(token, `/api/v1/orgs/${A()}`)).status).toBe(200)
    const sessionsBefore = ((await w.t.admin`select count(*)::int as n from user_sessions where user_id = ${p.userId}`)[0] as { n: number }).n

    const since = Date.now()
    const r = await admin('suspend', '--user', email.toUpperCase(), '--reason', 'spam sign-ups', '--operator', OPERATOR)
    expect(r.code).toBe(0)
    expect(r.out).toEqual([`user ${p.userId} suspended`, '2 session(s) ended.'])
    expect(await conn.waitClose(3_000)).toEqual({ code: 4106, reason: 'session_revoked' })
    expect(Date.now() - since).toBeLessThan(2_000)
    const sessions = (await w.t.admin`select revoked_reason from user_sessions where user_id = ${p.userId} and id in (${p.sessionId}, ${second.sessionId})`) as Array<{ revoked_reason: string }>
    expect(sessions.map((s) => s.revoked_reason)).toEqual(['user_suspended', 'user_suspended'])
    expect((await app.call(p, 'GET', '/api/v1/me')).status).toBe(401)
    expect((await app.call(second, 'GET', '/api/v1/me')).status).toBe(401)
    // Their personal API token stops too (PLT-14: as for a disabled person).
    expect((await withToken(token, `/api/v1/orgs/${A()}`)).status).toBe(401)

    // The next sign-in: /sign-in?error=account_suspended, no session cookie, no session row.
    const attempt = await signInAttempt(email)
    expect(attempt).toEqual({ location: '/sign-in?error=account_suspended', session: undefined })
    expect(((await w.t.admin`select count(*)::int as n from user_sessions where user_id = ${p.userId}`)[0] as { n: number }).n).toBe(sessionsBefore)
    const failed = (await w.t.admin`select details from audit_events where action = 'auth.sign_in.failed' and target_id = ${p.userId}`) as Array<{ details: Record<string, unknown> }>
    expect(failed.map((f) => f.details.reason)).toEqual(['account_suspended'])

    const audit = await auditRows('admin.suspended', p.userId)
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ org_id: null, actor_type: 'operator', actor_id: OPERATOR, target_type: 'user', details: { target_kind: 'user', reason: 'spam sign-ups', sessions_ended: 2, runners_stopped: 0 } })
    const revoked = (await w.t.admin`select actor_type, actor_id, details from audit_events where action = 'auth.session.revoked' and target_id in (${p.sessionId}, ${second.sessionId})`) as Array<Record<string, any>>
    expect(revoked).toHaveLength(2)
    for (const x of revoked) expect(x).toMatchObject({ actor_type: 'operator', actor_id: OPERATOR, details: { reason: 'user_suspended', user_id: p.userId, by: OPERATOR } })
    const again = await admin('suspend', '--user', email, '--reason', 'again', '--operator', OPERATOR)
    expect([again.code, again.out]).toEqual([0, [`user ${p.userId} is already suspended; nothing was changed`]])
    expect(await auditRows('admin.suspended', p.userId)).toHaveLength(1)

    // The organisation and its workspace are not suspended with the person.
    expect((await app.call(ctx.members.A.owner, 'GET', `/api/v1/orgs/${A()}/workspaces/${ws}`)).status).toBe(200)

    expect((await admin('unsuspend', '--user', email, '--reason', 'appeal accepted', '--operator', OPERATOR)).code).toBe(0)
    const back = await signInAttempt(email)
    expect(back.location).not.toContain('error=')
    expect(back.session).toBeString()
    expect((await withToken(token, `/api/v1/orgs/${A()}`)).status).toBe(200)
    expect(await auditRows('admin.unsuspended', p.userId)).toHaveLength(1)
  })
})
