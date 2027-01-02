/**
 * The runner gateway against PostgreSQL (PLT-08): platform-api's public listener with the gateway route, workspaces
 * of the fake provider whose runner is the test runner of test/helpers/test-runner.ts (a real `WsRpcServer` that
 * checks every runner token against the platform's JWKS as RUN-01 does and records the channels it receives), and a
 * raw WebSocket client (scripts/lib/raw-ws.ts) that sends what a browser would, and what it would not.
 *
 * Covered: every acceptance criterion of #412 except the Docker timings (the manual check and test/load/gateway.ts):
 * the upgrade checks and their answers, the handshake rewrite and the runner token, the relay and channel policy, the
 * limits (messages, bytes, size, outbound queue, connections across two instances), reconnect replay, live
 * revocation and the 60 s re-check, the heartbeat, idle stop, shutdown with 4108 (through startPlatform), the
 * clean-up job, the audit and activity rows, and a scan of every log line for tokens, cookies and a marker argument.
 *
 * The clock of sessions, rows and rate limits is the world's fake clock; message limits use the real one. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createLocalJWKSet, jwtVerify } from 'jose'
import { useOwnRolesSwitch } from '@nexgile/db'
import { GATEWAY_CLOSE_CODES } from '@nexgile/platform-client'
import { RUNNER_ACCESS_TOKEN_TYP } from '@nexgile/platform-client/internal'
import { PROTOCOL_VERSION } from '@nexgile/shared/protocol'
import type { Principal } from '@nexgile/server-core/transport'
import { runAdmin } from '../src/admin/cli.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { dbAuthorizer } from '../src/authz/authorize.ts'
import { OWN_ROLES_FLAG } from '../src/authz/own-roles.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { FlagService } from '../src/flags/flags.ts'
import { dbFlagSource } from '../src/flags/store.ts'
import type { AppDeps } from '../src/http/deps.ts'
import { Lifecycle } from '../src/lifecycle.ts'
import { startPlatform } from '../src/main.ts'
import { createGateway, type Gateway, type GatewayOptions } from '../src/modules/gateway/index.ts'
import { cleanupGatewayConnections, countWorkspaceConnections, STALE_AFTER_MS, TOUCH_INTERVAL_MS } from '../src/modules/gateway/registry.ts'
import { registerWorkspaceActivitySource } from '../src/modules/runners/idle.ts'
import { databaseTime, RunnerClock } from '../src/modules/keys/runner-clock.ts'
import { createRunnerServices, type RunnerServices } from '../src/modules/runners/index.ts'
import type { RunnerEndpoint } from '../src/modules/runners/provider.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../src/server.ts'
import { runProbe, type ProbeOptions } from '../scripts/gateway-probe.ts'
import { isRefused, RawWs, type RefusedUpgrade } from '../scripts/lib/raw-ws.ts'
import { startRunnerProcess } from './helpers/runner-process.ts'
import { claimsOf, startTestRunner, type TestRunner } from './helpers/test-runner.ts'
import { addMember, BASE, createOrg, orgsWorld, twoOrgs, uniqueEmail, type OrgRef, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(20_000)

const ORIGIN = new URL(BASE).origin
const MiB = 1024 * 1024
/** The message size limit of this file's gateways (GATEWAY_MAX_MESSAGE_BYTES), small so the size test is quick. */
const MAX_MESSAGE = 256 * 1024
/** A marker argument: it must reach the runner and never a log line. */
const MARKER = `marker-${crypto.randomUUID()}`
const JWT_TEXT = /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}/

interface Served {
  app: WorldApp
  gateway: Gateway
  servers: RunningServers
  url: string
  log: ReturnType<typeof createCapturingLogger>
  metrics: ReturnType<typeof createHttpMetrics>
  close(): Promise<void>
}

let w: OrgsWorld
let ctx: TwoOrgContext
let cfg: PlatformConfig
let tr: TestRunner
let fake: FakeRunnerProvider
let runners: RunnerServices
let gwA: Served
let gwB: Served
let removeActivity: () => void
const endpoints = new Map<string, RunnerEndpoint>()
const served: Served[] = []
const extraRunners: TestRunner[] = []
const cookies = new Set<string>()
let n = 0

const A = () => ctx.orgA.id
const B = () => ctx.orgB.id

async function verifyRunnerToken(token: string): Promise<Principal | null> {
  try {
    const { payload } = await jwtVerify(token, createLocalJWKSet(await w.deps.keys.signing.jwks()), { algorithms: ['EdDSA'], typ: RUNNER_ACCESS_TOKEN_TYP, issuer: BASE })
    if (typeof payload.aud !== 'string' || payload.aud !== `nexgile-runner:${payload.ws}`) return null
    return { sub: String(payload.sub), orgId: String(payload.org), workspaceId: String(payload.ws), role: payload.role as Principal['role'], name: String(payload.name), kind: 'person', tokenId: String(payload.jti) }
  } catch {
    return null
  }
}

async function runnerFor(opts: { hang?: boolean } = {}): Promise<TestRunner> {
  const r = await startTestRunner({ verify: verifyRunnerToken, ...opts })
  r.handle('sessions:get', (...args) => ({ session: 'from-the-runner', args }))
  r.handle('sessions:sendMessage', (...args) => ({ sent: args }))
  return r
}

async function serve(instanceId: string, options: GatewayOptions = {}, config: Partial<PlatformConfig> = {}, deps: Partial<AppDeps> = {}): Promise<Served> {
  const log = createCapturingLogger({ env: 'test', version: 'test' })
  const metrics = createHttpMetrics()
  const app = w.app({
    config: { port: 0, internalPort: 0, runners: cfg.runners, gateway: cfg.gateway, ...config },
    deps: { runners, metrics, authorizer: dbAuthorizer(w.t.db), lifecycle: new Lifecycle(), ...deps },
  })
  const gateway = createGateway(app.deps, { instanceId, timers: false, ...options })
  const webSockets = new WebSocketRouteRegistry()
  webSockets.register(gateway.route)
  await gateway.start()
  const servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  const s: Served = {
    app,
    gateway,
    servers,
    log,
    metrics,
    url: `ws://127.0.0.1:${servers.public.port}`,
    async close() {
      await gateway.shutdown()
      servers.forceClose()
    },
  }
  served.push(s)
  return s
}

async function repositories(orgId: string): Promise<string[]> {
  const inst = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  const k = ++n
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${String(25_000_000 + k)}, ${`gw-${k}`}, 'organization', 'selected', ${now}, ${now})`
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${inst}, 'github', ${String(26_000_000 + k)}, ${`gw-${k}/repo`}, 'main', true,
      ${`http://127.0.0.1:4110/gw-${k}/repo`}, ${`http://127.0.0.1:4110/gw-${k}/repo.git`}, ${now})`
  return [id]
}

async function settle(id: string, orgId: string): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const r = await runners.reconciler!.reconcileOne(orgId, id)
    if (r === 'settled' || r === 'gone') return
    w.clock.now += 1000
  }
}

async function row(id: string): Promise<Record<string, any>> {
  const [r] = (await w.t.admin`select * from workspaces where id = ${id}`) as Array<Record<string, any>>
  return r!
}

/** A running workspace of `orgId`, owned by the organisation's owner, with `access` added by the owner. */
async function runningWorkspace(orgId = A(), access: Array<[Person, 'editor' | 'viewer']> = [], endpoint?: RunnerEndpoint, by?: Person): Promise<string> {
  const owner = by ?? (orgId === A() ? ctx.members.A.owner : ctx.members.B.owner)
  const create = async () => gwA.app.call(owner, 'POST', `/api/v1/orgs/${orgId}/workspaces`, { name: `gw-${++n}`, repositoryIds: await repositories(orgId) })
  let res = await create()
  if (res.status === 429) {
    // ten creates an hour per person (PLT-07): this file makes more, so the fake clock moves past the window
    w.clock.now += (Number(res.body.error.details.retryAfterSeconds) + 1) * 1000
    res = await create()
  }
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  const id = res.body.workspace.id as string
  if (endpoint) endpoints.set(id, endpoint)
  await settle(id, orgId)
  if ((await row(id)).state !== 'running') throw new Error(`the workspace does not run: ${(await row(id)).state}`)
  for (const [person, role] of access) {
    const put = await gwA.app.call(owner, 'PUT', `/api/v1/orgs/${orgId}/workspaces/${id}/access/${person.userId}`, { role })
    if (put.status >= 300) throw new Error(`access answered ${put.status} ${put.text}`)
  }
  return id
}

async function stopWorkspace(id: string, orgId = A()): Promise<void> {
  const owner = orgId === A() ? ctx.members.A.owner : ctx.members.B.owner
  const res = await gwA.app.call(owner, 'POST', `/api/v1/orgs/${orgId}/workspaces/${id}/stop`)
  if (res.status >= 300) throw new Error(`stop answered ${res.status} ${res.text}`)
  await settle(id, orgId)
}

const rpcPath = (orgId: string, wsId: string) => `/api/v1/orgs/${orgId}/workspaces/${wsId}/rpc`

/** An upgrade as `who` (null: no cookie) from the allowed Origin, unless `headers` say otherwise. */
function upgrade(s: Served, who: Pick<Person, 'cookie'> | null, orgId: string, wsId: string, headers: Record<string, string | null> = {}): Promise<RawWs | RefusedUpgrade> {
  if (who) cookies.add(who.cookie)
  const h: Record<string, string> = {}
  const all: Record<string, string | null> = { Origin: ORIGIN, ...(who ? { Cookie: who.cookie } : {}), ...headers }
  for (const [k, v] of Object.entries(all)) if (v !== null) h[k] = v
  return RawWs.open(`${s.url}${rpcPath(orgId, wsId)}`, { headers: h })
}

async function refusedWith(s: Served, who: Pick<Person, 'cookie'> | null, orgId: string, wsId: string, headers: Record<string, string | null> = {}): Promise<RefusedUpgrade> {
  const r = await upgrade(s, who, orgId, wsId, headers)
  if (!isRefused(r)) {
    r.destroy()
    throw new Error('the upgrade was accepted')
  }
  return r
}

async function opened(s: Served, who: Pick<Person, 'cookie'>, orgId: string, wsId: string): Promise<RawWs> {
  const r = await upgrade(s, who, orgId, wsId)
  if (isRefused(r)) throw new Error(`the upgrade was refused: ${r.status} ${r.body}`)
  return r
}

const handshake = (extra: Record<string, unknown> = {}) => ({
  id: `h-${++n}`,
  type: 'handshake',
  protocolVersion: PROTOCOL_VERSION,
  token: 'the-browser-sends-no-token',
  webContentsId: 7,
  clientCapabilities: ['client:openExternal', 'client:openPath', 'client:browser:invoke', 'client:confirmDialog'],
  ...extra,
})

/** Upgrade, handshake, and the filtered `handshake_ack`. */
async function connect(s: Served, who: Pick<Person, 'cookie'>, orgId: string, wsId: string, extra: Record<string, unknown> = {}): Promise<{ ws: RawWs; ack: any }> {
  const ws = await opened(s, who, orgId, wsId)
  ws.sendJson(handshake(extra))
  const ack = await ws.next(8_000)
  if (ack.type !== 'handshake_ack') throw new Error(`expected handshake_ack, got ${JSON.stringify(ack).slice(0, 300)}`)
  return { ws, ack }
}

async function call(ws: RawWs, channel: string, args: unknown[] = []): Promise<any> {
  const id = `r-${++n}`
  ws.sendJson({ id, type: 'request', channel, args })
  return ws.until((m) => m.id === id && (m.type === 'response' || m.type === 'error'))
}

async function closedWith(ws: RawWs, code: number, timeoutMs = 5_000): Promise<number> {
  const started = Date.now()
  const c = await ws.waitClose(timeoutMs)
  expect(c?.code).toBe(code)
  return Date.now() - started
}

const allLogs = () => served.flatMap((s) => [...s.log.lines, ...s.app.lines])
const events = (s: Served, event: string) => [...s.log.entries(), ...s.app.logs()].filter((e) => e.event === event)

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'gw')
  const base = testConfig()
  cfg = {
    ...base,
    runners: { ...base.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 },
    gateway: { ...base.gateway, maxMessageBytes: MAX_MESSAGE, maxConnectionsPerUser: 10, maxConnectionsPerWorkspace: 12, maxConnectionsPerOrg: 14 },
  }
  tr = await runnerFor()
  fake = new FakeRunnerProvider({ endpoint: (spec) => endpoints.get(spec.workspaceId) ?? tr.endpoint() })
  const log = createCapturingLogger({ env: 'test', version: 'test' })
  runners = createRunnerServices({
    config: cfg,
    db: w.t.db,
    logger: log.logger,
    metrics: createHttpMetrics(),
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    keys: w.deps.keys,
    now: () => w.clock.now,
    provider: fake,
    inProcess: false,
    activity: { openConnections: (wsId, orgId) => countWorkspaceConnections(w.t.db, orgId, wsId, new Date(w.clock.now)), runnerBusy: async () => false },
  })
  removeActivity = registerWorkspaceActivitySource({ openConnections: (wsId, orgId) => countWorkspaceConnections(w.t.db, orgId, wsId, new Date(w.clock.now)) })
  gwA = await serve('gw-a')
  gwB = await serve('gw-b')
})

afterAll(async () => {
  removeActivity?.()
  for (const s of served) await s.close().catch(() => undefined)
  for (const r of extraRunners) r.close()
  tr?.close()
  fake?.close()
  await runners?.close()
  if (!w) return
  // No runner token, session cookie or argument the test sent is in any log line of the file.
  const lines = allLogs()
  const cookieValues = [...cookies].map((c) => c.split('=').slice(1).join('='))
  const leaks = lines.filter((l) => JWT_TEXT.test(l) || l.includes(MARKER) || cookieValues.some((v) => v.length > 10 && l.includes(v)) || (tr && tr.tokens.some((t) => l.includes(t))))
  await w.close()
  expect(leaks).toEqual([])
  expect(lines.length).toBeGreaterThan(50)
})

beforeEach(() => {
  // A minute between tests: the upgrade rate limits (per person and address) start over.
  if (w) w.clock.now += 61_000
})

describe('connecting', () => {
  test("a member connects through the gateway: the handshake completes and sessions:get returns the runner's answer", async () => {
    const editor = ctx.members.A.editor
    const wsId = await runningWorkspace(A(), [[editor, 'editor']])
    const before = tr.tokens.length
    const { ws, ack } = await connect(gwA, editor, A(), wsId, { workspaceId: 'engine-ws', reconnectClientId: undefined })
    expect(typeof ack.clientId).toBe('string')
    // registeredChannels cut to what an editor may call; the runner's own test channel is not in the cloud table
    expect(ack.registeredChannels).toEqual(expect.arrayContaining(['sessions:get', 'sessions:sendMessage']))
    expect(ack.registeredChannels).not.toContain('test:echo')
    expect(ack.maxMessageBytes).toBe(MAX_MESSAGE)
    const answer = await call(ws, 'sessions:get', ['s-1', MARKER])
    expect(answer).toMatchObject({ type: 'response', result: { session: 'from-the-runner', args: ['s-1', MARKER] } })
    expect(tr.received.at(-1)).toBe('sessions:get')

    // The runner token: the person, the workspace, their role, 60 s, verified with the JWKS by the runner.
    expect(tr.tokens.length).toBe(before + 1)
    const token = tr.tokens.at(-1)!
    const claims = claimsOf(token)
    const conn = gwA.gateway.connections().at(-1)!
    expect(claims).toMatchObject({ sub: editor.userId, org: A(), ws: wsId, role: 'editor', cid: conn.id, aud: `nexgile-runner:${wsId}`, scope: 'rpc', iss: BASE })
    expect(claims.rid).toBe(conn.runnerInstanceId)
    expect(Number(claims.exp) - Number(claims.iat)).toBe(60)
    expect(String(claims.name).length).toBeGreaterThan(0)
    expect(tr.principals.at(-1)).toMatchObject({ sub: editor.userId, role: 'editor', workspaceId: wsId })
    ws.close(1000)
    await ws.waitClose()
    await gwA.gateway.idle()
    const [r] = await w.t.admin`select closed_at, close_code, instance_id, session_id from gateway_connections where id = ${conn.id}`
    expect(r.closed_at).not.toBeNull()
    expect(r.close_code).toBe(1000)
    expect(r.instance_id).toBe('gw-a')
    expect(r.session_id).toBe(editor.sessionId)
  })
})

describe('upgrade checks (answered before the upgrade)', () => {
  let wsId: string
  beforeAll(async () => {
    wsId = await runningWorkspace(A(), [[ctx.members.A.editor, 'editor'], [ctx.members.A.viewer, 'viewer']])
  })

  test('Origin: another site, none at all, or a cross-site fetch is 403; the runner sees no connection', async () => {
    const before = tr.connections()
    const owner = ctx.members.A.owner
    const cases: Array<Record<string, string | null>> = [{ Origin: 'https://evil.example' }, { Origin: null }, { Origin: `${ORIGIN}.evil.example` }, { 'Sec-Fetch-Site': 'cross-site' }]
    for (const headers of cases) {
      const r = await refusedWith(gwA, owner, A(), wsId, headers)
      expect([r.status, JSON.parse(r.body).error.code]).toEqual([403, 'forbidden'])
      expect(r.headers['x-request-id']).toBeTruthy()
    }
    // same-site is allowed (an app on a sibling host)
    const ok = await upgrade(gwA, owner, A(), wsId, { 'Sec-Fetch-Site': 'same-site' })
    expect(isRefused(ok)).toBe(false)
    if (!isRefused(ok)) ok.destroy()
    expect(tr.connections()).toBe(before)
    expect(events(gwA, 'gateway_upgrade_refused').some((e) => e.reason === 'origin' && e.status === 403)).toBe(true)
  })

  test('no session is 401; a session cookie that is not valid is 401 and cleared', async () => {
    const none = await refusedWith(gwA, null, A(), wsId)
    expect([none.status, JSON.parse(none.body).error.code]).toEqual([401, 'unauthenticated'])
    const bad = await refusedWith(gwA, { cookie: 'nexgile_session=not-a-session-token' }, A(), wsId)
    expect(bad.status).toBe(401)
    expect(bad.headers['set-cookie']).toContain('nexgile_session=;')
  })

  test("a member of another organisation gets 404, an admin of the organisation without access 403, a viewer not added 403", async () => {
    const before = tr.connections()
    const other = await refusedWith(gwA, ctx.members.B.owner, A(), wsId)
    expect([other.status, JSON.parse(other.body).error.code]).toEqual([404, 'not_found'])
    // B's owner naming B's organisation with A's workspace: B has no such workspace
    expect((await refusedWith(gwA, ctx.members.B.owner, B(), wsId)).status).toBe(404)
    const admin = await refusedWith(gwA, ctx.members.A.admin, A(), wsId)
    expect([admin.status, JSON.parse(admin.body).error.code]).toEqual([403, 'forbidden'])
    // ids that are not UUIDs
    expect((await refusedWith(gwA, ctx.members.A.owner, 'not-an-id', wsId)).status).toBe(404)
    expect((await refusedWith(gwA, ctx.members.A.owner, A(), 'x')).status).toBe(404)
    expect(tr.connections()).toBe(before)
    const denied = await w.t.admin`select details from audit_events where action = 'authz.denied' and org_id = ${A()} and details->>'action' = 'workspace.connect'`
    expect(denied.length).toBeGreaterThan(0)
  })

  test('a failed workspace is 409 workspace_failed; a deleted one 404; the runner is never asked', async () => {
    const failed = await runningWorkspace()
    await w.t.admin`update workspaces set state = 'failed', desired_state = 'stopped' where id = ${failed}`
    const r = await refusedWith(gwA, ctx.members.A.owner, A(), failed)
    expect([r.status, JSON.parse(r.body).error.code, JSON.parse(r.body).error.details.reason]).toEqual([409, 'conflict', 'workspace_failed'])
    const deleted = await runningWorkspace()
    const del = await gwA.app.call(ctx.members.A.owner, 'DELETE', `/api/v1/orgs/${A()}/workspaces/${deleted}`, { confirmName: (await row(deleted)).name })
    expect(del.status).toBeLessThan(300)
    expect((await refusedWith(gwA, ctx.members.A.owner, A(), deleted)).status).toBe(404)
    await settle(deleted, A())
    expect((await refusedWith(gwA, ctx.members.A.owner, A(), deleted)).status).toBe(404)
  })

  test('a plain GET without the upgrade is 400, another method 405', async () => {
    const res = await fetch(`${gwA.url.replace('ws:', 'http:')}${rpcPath(A(), wsId)}`, { headers: { origin: ORIGIN, cookie: ctx.members.A.owner.cookie } })
    expect(res.status).toBe(400)
    const post = await fetch(`${gwA.url.replace('ws:', 'http:')}${rpcPath(A(), wsId)}`, { method: 'POST', headers: { origin: ORIGIN, cookie: ctx.members.A.owner.cookie } })
    expect(post.status).toBe(405)
  })

  test('the 31st upgrade of one person within a minute is 429 with Retry-After (refused upgrades count too)', async () => {
    const viewer = ctx.members.A.viewer
    const missing = Bun.randomUUIDv7()
    for (let i = 0; i < 30; i++) expect((await refusedWith(gwA, viewer, A(), missing)).status).toBe(404)
    const r = await refusedWith(gwA, viewer, A(), wsId)
    expect([r.status, JSON.parse(r.body).error.code]).toEqual([429, 'rate_limited'])
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0)
    expect(r.headers['ratelimit-limit']).toBe('30') // PLATFORM_RATE_LIMIT_FACTOR 1 here; the header shows the scaled limit otherwise
    // The limit is a sliding window: the last minute's count still weighs on the next minute in part (31 upgrades
    // made early in a minute are still over 29 a second into the next one), so the clock moves two minutes
    w.clock.now += 121_000
    const again = await upgrade(gwA, viewer, A(), wsId)
    expect(isRefused(again)).toBe(false)
    if (!isRefused(again)) again.destroy()
  })
})

describe('connection limits across two instances', () => {
  const settleRows = async () => {
    for (const s of served) await s.gateway.idle()
  }
  const closeAll = async (list: RawWs[]) => {
    for (const ws of list) ws.close(1000)
    for (const ws of list) await ws.waitClose()
    await settleRows()
  }

  test('the 11th connection of one person is 429 too_many_connections, whichever instance it reaches', async () => {
    const owner = ctx.members.A.owner
    const ws1 = await runningWorkspace()
    const ws2 = await runningWorkspace()
    const open: RawWs[] = []
    for (let i = 0; i < 10; i++) {
      open.push(await opened(i % 2 ? gwB : gwA, owner, A(), i < 5 ? ws1 : ws2))
      if (i === 4) {
        // the per-person upgrade rate is 30 a minute; the clock moves, and the instances touch their rows as they do
        // every TOUCH_INTERVAL_MS, so the rows stay fresh
        w.clock.now += 61_000
        for (const s of served) await s.gateway.touchTick()
      }
    }
    const r = await refusedWith(gwB, owner, A(), ws1)
    expect([r.status, JSON.parse(r.body).error.details.reason, JSON.parse(r.body).error.details.limit]).toEqual([429, 'too_many_connections', 'user'])
    await closeAll(open)
    const after = await opened(gwB, owner, A(), ws1)
    after.close(1000)
    await closeAll([after])
  })

  test('per workspace (12 here) and per organisation (14 here) are counted across both instances', async () => {
    const people = [ctx.members.A.owner, ctx.members.A.editor]
    const wsId = await runningWorkspace(A(), [[ctx.members.A.editor, 'editor']])
    const open: RawWs[] = []
    for (let i = 0; i < 12; i++) open.push(await opened(i % 2 ? gwB : gwA, people[i % 2]!, A(), wsId))
    const full = await refusedWith(gwA, ctx.members.A.editor, A(), wsId)
    expect([full.status, JSON.parse(full.body).error.details.limit]).toEqual([429, 'workspace'])
    const other = await runningWorkspace(A(), [[ctx.members.A.editor, 'editor']])
    w.clock.now += 61_000
    for (const s of served) await s.gateway.touchTick()
    open.push(await opened(gwB, ctx.members.A.editor, A(), other))
    open.push(await opened(gwA, ctx.members.A.editor, A(), other))
    const org = await refusedWith(gwB, ctx.members.A.editor, A(), other)
    expect([org.status, JSON.parse(org.body).error.details.limit]).toEqual([429, 'org'])
    // organisation B is not affected
    const bws = await runningWorkspace(B())
    const b = await opened(gwA, ctx.members.B.owner, B(), bws)
    await closeAll([...open, b])
  })

  test('rows of an instance that stopped updating them (killed) stop counting 25 s after their last_seen_at (OPS-08 L8: reconnect within 30 s)', async () => {
    const owner = ctx.members.A.owner
    const wsId = await runningWorkspace()
    const now = new Date(w.clock.now)
    for (let i = 0; i < 10; i++) {
      await w.t.admin`
        insert into gateway_connections (id, org_id, workspace_id, user_id, session_id, instance_id, opened_at, last_seen_at)
        values (${Bun.randomUUIDv7()}, ${A()}, ${wsId}, ${owner.userId}, ${owner.sessionId}, 'killed-instance', ${now}, ${now})`
    }
    expect((await refusedWith(gwA, owner, A(), wsId)).status).toBe(429)
    expect(await countWorkspaceConnections(w.t.db, A(), wsId, new Date(w.clock.now))).toBe(10)
    w.clock.now += 24_000
    expect(await countWorkspaceConnections(w.t.db, A(), wsId, new Date(w.clock.now))).toBe(10)
    expect(STALE_AFTER_MS).toBe(25_000)
    expect(TOUCH_INTERVAL_MS * 2).toBeLessThan(STALE_AFTER_MS)
    w.clock.now += 1_001
    expect(await countWorkspaceConnections(w.t.db, A(), wsId, new Date(w.clock.now))).toBe(0)
    const ok = await opened(gwA, owner, A(), wsId)
    // the daily clean-up closes them with 1006 at their last_seen_at
    const result = await cleanupGatewayConnections(w.t.db, new Date(w.clock.now))
    expect(result.closedStale).toBeGreaterThanOrEqual(10)
    const rows = await w.t.admin`select close_code, closed_at, last_seen_at from gateway_connections where instance_id = 'killed-instance'`
    expect(rows.every((r: any) => r.close_code === 1006 && r.closed_at.getTime() === r.last_seen_at.getTime())).toBe(true)
    await closeAll([ok])
  })
})

describe('handshake', () => {
  let wsId: string
  beforeAll(async () => {
    wsId = await runningWorkspace()
  })

  test('not JSON, a request first, protocol 2.0, and no message within 5 s each close 4104 and open no runner connection', async () => {
    const owner = ctx.members.A.owner
    const before = { tokens: tr.tokens.length, connections: tr.connections() }
    const cases: Array<(ws: RawWs) => void> = [
      (ws) => ws.send('{not json'),
      (ws) => ws.sendJson({ id: 'r1', type: 'request', channel: 'sessions:get', args: [] }),
      (ws) => ws.sendJson(handshake({ protocolVersion: '2.0' })),
      (ws) => ws.sendBinary(new Uint8Array([0xff, 0xfe, 0x00])),
    ]
    for (const send of cases) {
      const ws = await opened(gwA, owner, A(), wsId)
      send(ws)
      await closedWith(ws, 4104)
    }
    const quiet = await opened(gwA, owner, A(), wsId)
    const ms = await closedWith(quiet, 4104, 8_000)
    expect(ms).toBeGreaterThan(4_500)
    expect(ms).toBeLessThan(6_500)
    expect({ tokens: tr.tokens.length, connections: tr.connections() }).toEqual(before)
    await gwA.gateway.idle()
    // the reserved rows are closed with 4104 and no activity row is written for them
    const rows = await w.t.admin`select close_code from gateway_connections where workspace_id = ${wsId}`
    expect(rows.map((r: any) => r.close_code)).toEqual([4104, 4104, 4104, 4104, 4104])
  }, 20_000)

  test("the handshake the runner gets: the runner token, the engine workspace and reconnect fields passed, webContentsId dropped, the web app's capabilities", async () => {
    const owner = ctx.members.A.owner
    const r = await runnerFor()
    extraRunners.push(r)
    const id = await runningWorkspace(A(), [], r.endpoint())
    const { ws, ack } = await connect(gwA, owner, A(), id, { workspaceId: 'engine-ws-9', extra: 'dropped' })
    expect(gwA.gateway.connections().find((c) => c.data.workspaceId === id)?.data.place.role).toBe('owner')
    // an owner gets every runner channel an editor gets, and none the cloud does not offer
    expect(ack.registeredChannels).toEqual(expect.arrayContaining(['sessions:get', 'sessions:sendMessage']))
    expect(ack.registeredChannels).not.toContain('update:check')
    expect(r.handshakes).toEqual([{ clientId: ack.clientId, webContentsId: null, workspaceId: 'engine-ws-9', capabilities: ['client:openExternal', 'client:openPath', 'client:confirmDialog'] }])
    expect(r.principals[0]).toMatchObject({ sub: owner.userId, role: 'owner', workspaceId: id, orgId: A() })
    ws.close(1000)
    await ws.waitClose()
  })

  test('a stopped workspace: 4101 within 6 s, the wake started (audited, by the person); once running, the next connection succeeds', async () => {
    const editor = ctx.members.A.editor
    const id = await runningWorkspace(A(), [[editor, 'editor']])
    await stopWorkspace(id)
    expect((await row(id)).state).toBe('stopped')
    const ws = await opened(gwA, editor, A(), id)
    ws.sendJson(handshake())
    const ms = await closedWith(ws, 4101, 8_000)
    expect(ms).toBeLessThan(6_000)
    expect(ws.closed?.reason).toBe('workspace_starting')
    expect((await row(id)).desired_state).toBe('running')
    const started = await w.t.admin`select actor_type, actor_id, details from audit_events where action = 'workspace.started' and target_id = ${id} order by occurred_at desc limit 1`
    expect(started[0]).toMatchObject({ actor_type: 'user', actor_id: editor.userId, details: { reason: 'connect', from_state: 'stopped' } })
    await settle(id, A())
    const again = await connect(gwA, editor, A(), id)
    expect(again.ack.type).toBe('handshake_ack')
    again.ws.close(1000)
    await again.ws.waitClose()
  }, 20_000)

  test('a stopped workspace while the environment is at its runner cap (OPS-13): 4102 workspace_capacity, no wake asked, logged; under the cap again, it wakes', async () => {
    const editor = ctx.members.A.editor
    const id = await runningWorkspace(A(), [[editor, 'editor']])
    await stopWorkspace(id)
    const [{ running }] = (await w.t.admin`select running from runner_capacity where id = 1`) as Array<{ running: number }>
    expect(running).toBeGreaterThan(0)
    const startedRows = async (wsId: string) => ((await w.t.admin`select count(*)::int as n from audit_events where action = 'workspace.started' and target_id = ${wsId}`)[0] as { n: number }).n
    const startsBefore = await startedRows(id)
    const cap = cfg.runners.maxRunningRunners
    cfg.runners.maxRunningRunners = running
    try {
      const ws = await opened(gwA, editor, A(), id)
      ws.sendJson(handshake())
      const ms = await closedWith(ws, 4102)
      expect(ms).toBeLessThan(2_000)
      expect(ws.closed?.reason).toBe('workspace_capacity')
      expect((await row(id)).desired_state).toBe('stopped')
      expect(await startedRows(id)).toBe(startsBefore)
      expect(events(gwA, 'gateway_workspace_unavailable').some((e) => e.reason === 'capacity')).toBe(true)
    } finally {
      cfg.runners.maxRunningRunners = cap
    }
    const again = await opened(gwA, editor, A(), id)
    again.sendJson(handshake())
    await closedWith(again, 4101, 8_000)
    expect((await row(id)).desired_state).toBe('running')
    expect(await startedRows(id)).toBe(startsBefore + 1)
    await settle(id, A())
  }, 20_000)

  test('a connection that woke a workspace still stopping is not ended by that stop finishing: it gets the runner once the start is done', async () => {
    const owner = ctx.members.A.owner
    const id = await runningWorkspace()
    const stop = await gwA.app.call(owner, 'POST', `/api/v1/orgs/${A()}/workspaces/${id}/stop`)
    expect(stop.status).toBeLessThan(300)
    // the runner takes its time to stop
    fake.hang('stop')
    await runners.reconciler!.reconcileOne(A(), id)
    expect((await row(id)).state).toBe('stopping')
    const ws = await opened(gwA, owner, A(), id)
    ws.sendJson(handshake())
    // the connection asks for the wake, then the reconciler finishes the stop (workspace_state `stopped`) and starts
    for (let i = 0; i < 50 && (await row(id)).desired_state !== 'running'; i++) await Bun.sleep(20)
    expect((await row(id)).desired_state).toBe('running')
    fake.release('stop')
    await Bun.sleep(50)
    // the stop settles first (`stopped`), then the start the wake asked for
    for (let i = 0; i < 5 && (await row(id)).state !== 'running'; i++) await settle(id, A())
    expect((await row(id)).state).toBe('running')
    const ack = await ws.next(8_000)
    expect(ack.type).toBe('handshake_ack')
    expect(ws.closed).toBeNull()
    ws.close(1000)
    await ws.waitClose()
  })

  test('a runner that accepts TCP but never answers, or never answers the handshake, closes 4103 after about 5 s', async () => {
    const owner = ctx.members.A.owner
    // a TCP listener that never writes
    const silent = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {}, open() {} } })
    const hang = await runnerFor({ hang: true })
    extraRunners.push(hang)
    try {
      for (const rpcUrl of [`ws://127.0.0.1:${silent.port}`, hang.url]) {
        const id = await runningWorkspace(A(), [], { rpcUrl, healthUrl: tr.endpoint().healthUrl })
        const ws = await opened(gwA, owner, A(), id)
        ws.sendJson(handshake())
        const ms = await closedWith(ws, 4103, 9_000)
        expect(ms).toBeGreaterThan(4_500)
        expect(ms).toBeLessThan(7_000)
      }
      const failed = events(gwA, 'gateway_upstream_failed')
      expect(failed.filter((e) => e.reason === 'timeout').length).toBeGreaterThanOrEqual(2)
      expect(failed.at(-1)).toMatchObject({ workspace_id: expect.any(String), runner_instance_id: expect.any(String) })
    } finally {
      silent.stop(true)
    }
  }, 30_000)

  test('a runner that refuses the token (4005) gives 4103, logged with its close code', async () => {
    const owner = ctx.members.A.owner
    const r = await runnerFor()
    extraRunners.push(r)
    const id = await runningWorkspace(A(), [], r.endpoint())
    r.refuse = true
    const ws = await opened(gwA, owner, A(), id)
    ws.sendJson(handshake())
    await closedWith(ws, 4103)
    expect(events(gwA, 'gateway_upstream_failed').some((e) => e.close_code === 4005 || e.reason === 'handshake_refused')).toBe(true)
  })

  // nobody catches what the listener of a socket throws: one such answer ended the service for everybody
  test('a runner whose answer can be read and not be written again ends its own connection, and nothing else', async () => {
    const owner = ctx.members.A.owner
    const deep = 200_000
    const strange = Bun.serve({
      port: 0,
      fetch: (request, self) => (self.upgrade(request) ? undefined : new Response('ok')),
      websocket: { message: (socket) => void socket.send(`{"id":"ack","type":"handshake_ack","clientId":"x","more":${'['.repeat(deep)}${']'.repeat(deep)}}`) },
    })
    try {
      const id = await runningWorkspace(A(), [], { rpcUrl: `ws://127.0.0.1:${strange.port}`, healthUrl: `http://127.0.0.1:${strange.port}/health` })
      const other = await connect(gwA, owner, A(), await runningWorkspace())
      const ws = await opened(gwA, owner, A(), id)
      ws.sendJson(handshake())
      await closedWith(ws, 4103)
      expect(events(gwA, 'gateway_runner_message_failed')).toHaveLength(1)
      other.ws.sendJson({ id: 'after', type: 'request', channel: 'sessions:get', args: [] })
      expect(await other.ws.next(8_000)).toMatchObject({ id: 'after', result: { session: 'from-the-runner' } })
      other.ws.close(1000)
    } finally {
      await strange.stop(true)
    }
  })

  test('while the clock of the program is ten minutes ahead, the first page is refused, and it is in when it connects again (LST-4)', async () => {
    const owner = ctx.members.A.owner
    // as a runner does: a token of the future is refused
    const strict = await startTestRunner({ verify: async (token) => (Number(claimsOf(token).iat) > Date.now() / 1000 + 30 ? null : verifyRunnerToken(token)) })
    extraRunners.push(strict)
    const runnerClock = new RunnerClock(() => Date.now() + 600_000, databaseTime(w.t.db))
    const wrong = await serve('gw-clock', {}, {}, { keys: { ...w.deps.keys, runnerClock, signRunnerToken: (subject) => w.deps.keys.signing.signRunnerToken(BASE, subject, runnerClock.now()) } })
    const id = await runningWorkspace(A(), [], strict.endpoint())
    const first = await opened(wrong, owner, A(), id)
    first.sendJson(handshake())
    await closedWith(first, 4103)
    await runnerClock.look()
    const again = await opened(wrong, owner, A(), id)
    again.sendJson(handshake())
    expect((await again.next(8_000)).type).toBe('handshake_ack')
    again.close(1000)
  })
})

/** What the gateway wrote down as not allowed in a workspace, in the order of the actions. */
async function notAllowed(workspaceId: string): Promise<Array<{ actor_id: string; outcome: string; details: { action: string; reason: string } }>> {
  await gwA.gateway.idle()
  const rows: Array<Record<string, unknown>> = await w.t.admin`select actor_id, outcome, details from audit_events where action = 'authz.denied' and target_type = 'workspace' and target_id = ${workspaceId} order by details->>'action'`
  return rows.map((row) => ({ actor_id: row.actor_id as string, outcome: row.outcome as string, details: row.details as { action: string; reason: string } }))
}

describe('relay', () => {
  let wsId: string
  beforeAll(async () => {
    wsId = await runningWorkspace(A(), [[ctx.members.A.editor, 'editor'], [ctx.members.A.viewer, 'viewer']])
  })

  test('refused calls: NOT_OFFERED_IN_CLOUD, CHANNEL_NOT_FOUND, a viewer FORBIDDEN_ROLE on sessions:sendMessage; the runner never sees them', async () => {
    const { ws, ack } = await connect(gwA, ctx.members.A.viewer, A(), wsId)
    expect(ack.registeredChannels).toContain('sessions:get')
    expect(ack.registeredChannels).not.toContain('sessions:sendMessage')
    const seen = tr.received.length
    for (const [channel, code] of [
      ['update:check', 'NOT_OFFERED_IN_CLOUD'],
      ['window:openWorkspace', 'NOT_OFFERED_IN_CLOUD'],
      ['made:up', 'CHANNEL_NOT_FOUND'],
      ['sessions:sendMessage', 'FORBIDDEN_ROLE'],
    ] as const) {
      const answer = await call(ws, channel, [MARKER])
      expect(answer).toMatchObject({ type: 'response', channel, error: { code } })
    }
    expect(tr.received.length).toBe(seen)
    // allowed calls still go through on the same connection
    expect((await call(ws, 'sessions:get', ['x'])).result.session).toBe('from-the-runner')
    expect(tr.received.slice(seen)).toEqual(['sessions:get'])
    // What nobody may call is no matter of the person; what they may not do is in the audit log
    expect(await notAllowed(wsId)).toEqual([{ actor_id: ctx.members.A.viewer.userId, outcome: 'denied', details: { action: 'workspace.connect', reason: 'workspace_viewer' } }])
    const metric = gwA.metrics.registry.render().split('\n').filter((l) => l.startsWith('gateway_refused_channels_total{'))
    expect(metric.join('\n')).toContain('code="FORBIDDEN_ROLE"')
    // the 20th refusal within a minute closes 4104
    // four refusals so far: 16 more make the 20th
    for (let i = 0; i < 16; i++) ws.sendJson({ id: `x${i}`, type: 'request', channel: 'update:check', args: [] })
    await closedWith(ws, 4104)
    expect(ws.closed?.reason).toBe('too_many_refusals')
  })

  test('the runner asking for client:browser:invoke gets CAPABILITY_UNAVAILABLE from the gateway; client:openExternal and client:openPath reach the browser and its answer gets back', async () => {
    const r = await runnerFor()
    extraRunners.push(r)
    const id = await runningWorkspace(A(), [], r.endpoint())
    const { ws, ack } = await connect(gwA, ctx.members.A.owner, A(), id)
    const clientId = ack.clientId as string
    await expect(r.invoke(clientId, 'client:browser:invoke', { action: 'open' })).rejects.toMatchObject({ code: 'CAPABILITY_UNAVAILABLE' })
    for (const channel of ['client:openExternal', 'client:openPath']) {
      const pending = r.invoke(clientId, channel, 'https://example.test/')
      const req = await ws.until((m) => m.type === 'request' && m.channel === channel)
      expect(req.args).toEqual(['https://example.test/'])
      ws.sendJson({ id: req.id, type: 'response', channel, result: { opened: channel } })
      expect(await pending).toEqual({ opened: channel })
    }
    // a capability the tab did not advertise (client:showItemInFolder) is answered by the gateway too
    await expect(r.invoke(clientId, 'client:showItemInFolder', '/x')).rejects.toMatchObject({ code: 'CAPABILITY_UNAVAILABLE' })
    ws.close(1000)
    await ws.waitClose()
  })

  test('a browser response with an id the runner never asked for closes 4104', async () => {
    const { ws } = await connect(gwA, ctx.members.A.owner, A(), wsId)
    ws.sendJson({ id: 'forged-id', type: 'response', channel: 'client:openExternal', result: true })
    await closedWith(ws, 4104)
    expect(ws.closed?.reason).toBe('unknown_response_id')
  })

  test('300 messages in one second close 4105 after a final RATE_LIMITED error with retryAfterSeconds', async () => {
    const { ws } = await connect(gwA, ctx.members.A.owner, A(), wsId)
    const seen = tr.received.length
    for (let i = 0; i < 300; i++) ws.sendJson({ id: `burst-${i}`, type: 'request', channel: 'sessions:get', args: [] })
    await closedWith(ws, 4105)
    const final = ws.messages.map((m) => JSON.parse(m)).find((m) => m.type === 'error')
    // read the number first: Bun 1.3.10's toMatchObject writes an asymmetric matcher into the object it checks
    const retryAfter = final?.error?.data?.retryAfterSeconds
    expect(typeof retryAfter).toBe('number')
    expect(retryAfter).toBeGreaterThanOrEqual(1)
    expect(final).toMatchObject({ type: 'error', error: { code: 'RATE_LIMITED' } })
    // the handshake and at most 200 messages (the burst) were let through
    expect(tr.received.length - seen).toBeLessThanOrEqual(200)
    expect(tr.received.length - seen).toBeGreaterThan(150)
  })

  test('a message of GATEWAY_MAX_MESSAGE_BYTES plus one byte ends the connection without reaching the runner', async () => {
    const { ws } = await connect(gwA, ctx.members.A.owner, A(), wsId)
    const seen = tr.received.length
    const envelope = JSON.stringify({ id: 'big', type: 'request', channel: 'sessions:get', args: [''] })
    const padding = MAX_MESSAGE + 1 - Buffer.byteLength(envelope)
    const big = JSON.stringify({ id: 'big', type: 'request', channel: 'sessions:get', args: ['x'.repeat(padding)] })
    expect(Buffer.byteLength(big)).toBe(MAX_MESSAGE + 1)
    ws.send(big)
    const c = await ws.waitClose()
    // RFC 6455's "message too big" (Bun 1.4; Bun 1.3.10 dropped the connection, 1006); the web app reconnects on either
    expect(c?.code).toBe(1009)
    await Bun.sleep(100)
    expect(tr.received.length).toBe(seen)
    // exactly the limit passes
    const { ws: ok } = await connect(gwA, ctx.members.A.owner, A(), wsId)
    const fits = JSON.stringify({ id: 'fit', type: 'request', channel: 'sessions:get', args: ['x'.repeat(padding - 1)] })
    expect(Buffer.byteLength(fits)).toBe(MAX_MESSAGE)
    ok.send(fits)
    expect(await ok.until((m) => m.id === 'fit')).toMatchObject({ type: 'response' })
    ok.close(1000)
    await ok.waitClose()
  })

  test("a browser that stops reading while the runner streams 50 MiB of events is closed 4107; the process's memory stays within 64 MiB of where it started", async () => {
    // the runner in a process of its own: its replay buffer keeps what it pushes, and only the gateway is measured here
    const r = await startRunnerProcess()
    try {
      const id = await runningWorkspace(A(), [], r.endpoint)
      const { ws } = await connect(gwA, ctx.members.A.owner, A(), id)
      Bun.gc(true)
      const baseline = process.memoryUsage().rss
      let peak = baseline
      // What the gateway holds, so a full collection before each sample: each relayed 256 KiB event leaves copies (the
      // text, its parsed envelope) that JSC frees at its own pace. Counted, they made the peak 56 to 77 MiB on CI's
      // runners and here whether the runner streams 25, 50 or 100 MiB, so it measured the collector, not the gateway;
      // held, it is the outbound queue (GATEWAY_MAX_OUTBOUND_QUEUE_BYTES, 16 MiB) and a little more, about 20 MiB.
      const sampler = setInterval(() => {
        Bun.gc(true)
        peak = Math.max(peak, process.memoryUsage().rss)
      }, 10)
      ws.pause()
      r.send(`stream 200 ${256 * 1024}`)
      const conn = () => gwA.gateway.connections().find((c) => c.data.workspaceId === id)
      for (let i = 0; i < 500 && conn(); i++) await Bun.sleep(20)
      expect(conn()).toBeUndefined()
      await r.done()
      await Bun.sleep(200)
      clearInterval(sampler)
      peak = Math.max(peak, process.memoryUsage().rss)
      ws.resume()
      const c = await ws.waitClose(10_000)
      expect(c?.code).toBe(4107)
      expect(c?.reason).toBe('browser_too_slow')
      console.info(`slow reader: rss baseline ${(baseline / MiB).toFixed(1)} MiB, peak ${(peak / MiB).toFixed(1)} MiB (+${((peak - baseline) / MiB).toFixed(1)} MiB)`)
      expect(peak - baseline).toBeLessThan(64 * MiB)
    } finally {
      await r.stop()
    }
  }, 60_000)

  test('a reconnect within 60 s with reconnectClientId and lastSeq replays the missed events in order', async () => {
    const r = await runnerFor()
    extraRunners.push(r)
    const id = await runningWorkspace(A(), [], r.endpoint())
    const first = await connect(gwA, ctx.members.A.owner, A(), id, { workspaceId: 'engine-1' })
    for (let i = 1; i <= 3; i++) r.push('sessions:unreadSummaryChanged', { i })
    const got: number[] = []
    let lastSeq = 0
    while (got.length < 3) {
      const m = await first.ws.until((x) => x.type === 'event')
      got.push(m.args[0].i)
      lastSeq = m.seq
    }
    first.ws.close(1000)
    await first.ws.waitClose()
    await Bun.sleep(100)
    for (let i = 4; i <= 6; i++) r.push('sessions:unreadSummaryChanged', { i })
    // through the other instance: the gateway keeps no state of its own
    const second = await connect(gwB, ctx.members.A.owner, A(), id, { workspaceId: 'engine-1', reconnectClientId: first.ack.clientId, lastSeq })
    expect(second.ack.reconnected).toBe(true)
    expect(second.ack.stale).not.toBe(true)
    const replayed: Array<{ i: number; seq: number }> = []
    while (replayed.length < 3) {
      const m = await second.ws.until((x) => x.type === 'event')
      replayed.push({ i: m.args[0].i, seq: m.seq })
    }
    expect(replayed.map((e) => e.i)).toEqual([4, 5, 6])
    expect(replayed.map((e) => e.seq)).toEqual([lastSeq + 1, lastSeq + 2, lastSeq + 3])
    second.ws.close(1000)
    await second.ws.waitClose()
  })

  test("the runner going away while the workspace runs closes 4103; a workspace being stopped closes 4102", async () => {
    const r = await runnerFor()
    const id = await runningWorkspace(A(), [], r.endpoint())
    const { ws } = await connect(gwA, ctx.members.A.owner, A(), id)
    r.close()
    await closedWith(ws, 4103)
    const id2 = await runningWorkspace()
    const second = await connect(gwB, ctx.members.A.owner, A(), id2)
    const stop = await gwA.app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${A()}/workspaces/${id2}/stop`)
    expect(stop.status).toBeLessThan(300)
    // the reconciler's state change (workspace_state) reaches the other instance
    await settle(id2, A())
    const ms = await closedWith(second.ws, 4102)
    expect(ms).toBeLessThan(2_000)
  })
})

describe('OPS-04: traces and task starts', () => {
  const metricLines = (s: Served, prefix: string) => s.metrics.registry.render().split('\n').filter((l) => l.startsWith(prefix))
  const metricValue = (s: Served, prefix: string) => Number(metricLines(s, prefix)[0]?.split(' ').at(-1) ?? 0)
  const startCount = (s: Served, runnerWas: string) => metricValue(s, `gateway_task_start_seconds_count{runner_was="${runnerWas}"}`)
  const startSum = (s: Served, runnerWas: string) => metricValue(s, `gateway_task_start_seconds_sum{runner_was="${runnerWas}"}`)
  const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736'
  const BROWSER_SPAN = '00f067aa0ba902b7'

  async function openWith(path: string, who: Person, headers: Record<string, string> = {}): Promise<RawWs> {
    cookies.add(who.cookie)
    const ws = await RawWs.open(`${gwA.url}${path}`, { headers: { Origin: ORIGIN, Cookie: who.cookie, ...headers } })
    if (isRefused(ws)) throw new Error(`the upgrade was refused: ${ws.status} ${ws.body}`)
    ws.sendJson(handshake())
    expect((await ws.next(8_000)).type).toBe('handshake_ack')
    return ws
  }

  test("the web app's traceparent query parameter, or the header, is continued: the runner's requests carry the browser's trace with the gateway connection's span as parent; a malformed one starts a trace", async () => {
    const r = await runnerFor()
    extraRunners.push(r)
    const owner = ctx.members.A.owner
    const id = await runningWorkspace(A(), [], r.endpoint())
    const parent = `00-${TRACE_ID}-${BROWSER_SPAN}-01`
    for (const [path, headers] of [
      [`${rpcPath(A(), id)}?traceparent=${parent}`, {}],
      [rpcPath(A(), id), { traceparent: parent }],
    ] as const) {
      const ws = await openWith(path, owner, headers)
      expect((await call(ws, 'sessions:get', ['t'])).result.session).toBe('from-the-runner')
      const conn = gwA.gateway.connections().at(-1)!
      expect(conn.span.traceId).toBe(TRACE_ID)
      expect(conn.span.parentSpanId).toBe(BROWSER_SPAN)
      expect(r.traceparents.at(-1)).toBe(`00-${TRACE_ID}-${conn.span.spanId}-01`)
      ws.close(1000)
      await ws.waitClose()
    }
    const ws = await openWith(`${rpcPath(A(), id)}?traceparent=00-${'0'.repeat(32)}-${BROWSER_SPAN}-01`, owner)
    await call(ws, 'sessions:get', ['t'])
    const conn = gwA.gateway.connections().at(-1)!
    expect(conn.span.traceId).not.toBe('0'.repeat(32))
    expect(conn.span.parentSpanId).toBeUndefined()
    expect(r.traceparents.at(-1)).toBe(`00-${conn.span.traceId}-${conn.span.spanId}-01`)
    ws.close(1000)
    await ws.waitClose()
  })

  test('the connect SLI: a handshake the runner answers counts gateway_connects_total{result="opened"}, one it refuses (4103) result="failed"; a stopped workspace (4101) counts neither', async () => {
    const r = await runnerFor()
    extraRunners.push(r)
    const id = await runningWorkspace(A(), [], r.endpoint())
    const count = (result: string) => metricValue(gwA, `gateway_connects_total{result="${result}"}`)
    const before = { opened: count('opened'), failed: count('failed') }
    const { ws } = await connect(gwA, ctx.members.A.owner, A(), id)
    expect(count('opened')).toBe(before.opened + 1)
    ws.close(1000)
    await ws.waitClose()
    r.refuse = true
    const refused = await opened(gwA, ctx.members.A.owner, A(), id)
    refused.sendJson(handshake())
    await closedWith(refused, 4103)
    await gwA.gateway.idle()
    r.refuse = false
    expect(count('failed')).toBe(before.failed + 1)
    await stopWorkspace(id)
    const stopped = await opened(gwA, ctx.members.A.owner, A(), id)
    stopped.sendJson(handshake())
    await closedWith(stopped, 4101, 8_000)
    await gwA.gateway.idle()
    expect([count('opened'), count('failed')]).toEqual([before.opened + 1, before.failed + 1])
  }, 20_000)

  test('task start: sessions:sendMessage to the first session:event of that session is gateway_task_start_seconds{runner_was="running"}; the oldest waiting start is gateway_task_start_pending_oldest_seconds; a refused send counts nothing', async () => {
    const r = await runnerFor()
    extraRunners.push(r)
    r.handle('sessions:sendMessage', (sessionId) => (sessionId === 's-refused' ? Promise.reject(new Error('Session not found')) : { accepted: true, messageId: 'm-1' }))
    const id = await runningWorkspace(A(), [], r.endpoint())
    const { ws } = await connect(gwA, ctx.members.A.owner, A(), id)
    const conn = gwA.gateway.connections().at(-1)!
    const before = startCount(gwA, 'running')
    expect((await call(ws, 'sessions:sendMessage', ['s-ops04', MARKER])).result).toMatchObject({ accepted: true })
    // another session's event does not end it
    r.push('session:event', { type: 'text_delta', sessionId: 's-other', delta: 'x' })
    await ws.until((m) => m.type === 'event' && m.args?.[0]?.sessionId === 's-other')
    expect(conn.oldestTaskStartMs).not.toBeNull()
    expect(metricValue(gwA, 'gateway_task_start_pending_oldest_seconds ')).toBeGreaterThan(0)
    expect(startCount(gwA, 'running')).toBe(before)
    r.push('session:event', { type: 'text_delta', sessionId: 's-ops04', delta: 'hi' })
    await ws.until((m) => m.type === 'event' && m.args?.[0]?.sessionId === 's-ops04')
    expect(startCount(gwA, 'running')).toBe(before + 1)
    expect(conn.oldestTaskStartMs).toBeNull()
    // the session's later events are not counted again
    r.push('session:event', { type: 'complete', sessionId: 's-ops04' })
    await ws.until((m) => m.type === 'event' && m.args?.[0]?.type === 'complete')
    expect(startCount(gwA, 'running')).toBe(before + 1)
    // a send the runner refused started nothing: nothing waits for it
    const refused = await call(ws, 'sessions:sendMessage', ['s-refused', 'x'])
    expect(refused.error ?? refused.type === 'error').toBeTruthy()
    expect(conn.oldestTaskStartMs).toBeNull()
    expect(startCount(gwA, 'running')).toBe(before + 1)
    ws.close(1000)
    await ws.waitClose()
  })

  test('task start with the runner stopped: the connection woke it and the send came right after the ack, so the start counts from the upgrade as runner_was="stopped"', async () => {
    const r = await runnerFor()
    extraRunners.push(r)
    const id = await runningWorkspace(A(), [], r.endpoint())
    await stopWorkspace(id)
    const before = { count: startCount(gwA, 'stopped'), sum: startSum(gwA, 'stopped') }
    const ws = await opened(gwA, ctx.members.A.owner, A(), id)
    ws.sendJson(handshake())
    for (let i = 0; i < 50 && (await row(id)).desired_state !== 'running'; i++) await Bun.sleep(20)
    expect((await row(id)).desired_state).toBe('running')
    // the wake the person waits through
    await Bun.sleep(400)
    await settle(id, A())
    expect((await ws.next(8_000)).type).toBe('handshake_ack')
    await call(ws, 'sessions:sendMessage', ['s-woken', 'hello'])
    r.push('session:event', { type: 'text_delta', sessionId: 's-woken', delta: 'hi' })
    await ws.until((m) => m.type === 'event' && m.args?.[0]?.sessionId === 's-woken')
    expect(startCount(gwA, 'stopped')).toBe(before.count + 1)
    expect(startSum(gwA, 'stopped') - before.sum).toBeGreaterThanOrEqual(0.4)
    // the next send on the same connection is an ordinary start
    const running = startCount(gwA, 'running')
    await call(ws, 'sessions:sendMessage', ['s-next', 'again'])
    r.push('session:event', { type: 'text_delta', sessionId: 's-next', delta: 'hi' })
    await ws.until((m) => m.type === 'event' && m.args?.[0]?.sessionId === 's-next')
    expect(startCount(gwA, 'running')).toBe(running + 1)
    expect(startCount(gwA, 'stopped')).toBe(before.count + 1)
    ws.close(1000)
    await ws.waitClose()
  }, 20_000)
  test("task start in the project chat: threads:sendMessage to the first session:event of the project's coordinator session, learned from the next threads:getProject answer when it had none; another session's event does not end it; after Restart the wait moves to the new session; a refused send counts nothing", async () => {
    const r = await runnerFor()
    extraRunners.push(r)
    let coordinator: string | undefined
    r.handle('threads:getProject', (_workspaceId, project) => ({ projectId: 'p-ops04', projectSlug: 'golden', chat: [], threads: [], folderTrusted: true, folder: null, asked: project, ...(coordinator ? { coordinatorSessionId: coordinator } : {}) }))
    r.handle('threads:sendMessage', (_workspaceId, project) => (project === 'refused' ? Promise.reject(new Error('Project not found')) : { id: 'entry-1' }))
    const id = await runningWorkspace(A(), [], r.endpoint())
    const { ws } = await connect(gwA, ctx.members.A.owner, A(), id)
    const conn = gwA.gateway.connections().at(-1)!
    const event = async (sessionId: string) => {
      r.push('session:event', { type: 'text_delta', sessionId, delta: 'x' })
      await ws.until((m) => m.type === 'event' && m.args?.[0]?.sessionId === sessionId)
    }
    const before = { count: startCount(gwA, 'running'), sum: startSum(gwA, 'running') }

    // The project's first message: its coordinator has no session yet, so the page's read names none
    expect((await call(ws, 'threads:getProject', ['engine-ws', 'golden'])).result.coordinatorSessionId).toBeUndefined()
    expect((await call(ws, 'threads:sendMessage', ['engine-ws', 'golden', MARKER])).result).toEqual({ id: 'entry-1' })
    await event('s-thread-busy')
    await Bun.sleep(300)
    coordinator = 'coord-1'
    await event('coord-1')
    await Bun.sleep(500)
    expect(startCount(gwA, 'running')).toBe(before.count)
    // the page reads the project again (threads:changed) and learns the session, by the id the browser did not use
    expect((await call(ws, 'threads:getProject', ['engine-ws', 'p-ops04'])).result.coordinatorSessionId).toBe('coord-1')
    expect(startCount(gwA, 'running')).toBe(before.count + 1)
    const first = startSum(gwA, 'running') - before.sum
    expect(first).toBeGreaterThanOrEqual(0.3)
    expect(first).toBeLessThan(0.75)

    // Known now: the next message waits for that session alone
    await call(ws, 'threads:sendMessage', ['engine-ws', 'golden', 'and again'])
    expect(conn.oldestTaskStartMs).not.toBeNull()
    await event('s-thread-busy')
    expect(startCount(gwA, 'running')).toBe(before.count + 1)
    await event('coord-1')
    expect(startCount(gwA, 'running')).toBe(before.count + 2)
    expect(conn.oldestTaskStartMs).toBeNull()

    // Restart while a message waits: the read names no session, then the new one, whose first event ends it
    await call(ws, 'threads:sendMessage', ['engine-ws', 'p-ops04', 'once more'])
    coordinator = undefined
    await call(ws, 'threads:getProject', ['engine-ws', 'golden'])
    expect(conn.oldestTaskStartMs).toBeNull()
    await event('coord-1')
    coordinator = 'coord-2'
    await call(ws, 'threads:getProject', ['engine-ws', 'golden'])
    expect(conn.oldestTaskStartMs).not.toBeNull()
    expect(startCount(gwA, 'running')).toBe(before.count + 2)
    await event('coord-2')
    expect(startCount(gwA, 'running')).toBe(before.count + 3)

    // A message the runner refused started nothing
    const refused = await call(ws, 'threads:sendMessage', ['engine-ws', 'refused', 'x'])
    expect(refused.type === 'error' || refused.error !== undefined).toBe(true)
    await call(ws, 'threads:getProject', ['engine-ws', 'refused'])
    await event('coord-2')
    expect(startCount(gwA, 'running')).toBe(before.count + 3)
    expect(conn.oldestTaskStartMs).toBeNull()
    ws.close(1000)
    await ws.waitClose()
  }, 20_000)

  test("the connection's log lines carry its trace (the web app's, continued), its span and the upgrade's request id", async () => {
    const r = await runnerFor()
    extraRunners.push(r)
    const id = await runningWorkspace(A(), [], r.endpoint())
    const ws = await openWith(`${rpcPath(A(), id)}?traceparent=00-${TRACE_ID}-${BROWSER_SPAN}-01`, ctx.members.A.owner)
    await call(ws, 'sessions:get', ['t'])
    const conn = gwA.gateway.connections().at(-1)!
    ws.close(1000)
    await ws.waitClose()
    await gwA.gateway.idle()
    const upgrade = events(gwA, 'websocket_upgraded').at(-1)!
    for (const name of ['gateway_connection_opened', 'gateway_connection_closed']) {
      const line = events(gwA, name).filter((e) => e.connection_id === conn.id).at(-1)
      expect(line).toMatchObject({ trace_id: TRACE_ID, span_id: conn.span.spanId, request_id: upgrade.request_id, connection_id: conn.id })
    }
  })
})

describe('the probe script (scripts/gateway-probe.ts)', () => {
  let s: Served
  let dir: string
  beforeAll(async () => {
    // the probe sends `Origin: <base>`, so this instance allows its own address
    const reserve = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') })
    const port = reserve.port!
    reserve.stop(true)
    s = await serve('gw-probe', {}, { port, allowedOrigins: [ORIGIN, `http://127.0.0.1:${port}`] })
    dir = mkdtempSync(join(tmpdir(), 'gw-probe-'))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const jarOf = (p: Person) => {
    const [name, ...rest] = p.cookie.split('=')
    const file = join(dir, `${p.userId}.jar`)
    writeFileSync(file, `# Netscape HTTP Cookie File\n#HttpOnly_127.0.0.1\tFALSE\t/\tFALSE\t0\t${name}\t${rest.join('=')}\n`)
    cookies.add(p.cookie)
    return file
  }
  const probe = async (p: Person, orgId: string, wsId: string, extra: Partial<ProbeOptions> = {}) => {
    const lines: string[] = []
    const code = await runProbe({ base: s.url.replace('ws://', 'http://'), org: orgId, workspace: wsId, cookieJar: jarOf(p), channel: null, count: 1, rate: 1_000, timeoutMs: 10_000, ...extra }, (l) => lines.push(l))
    return { code, lines }
  }

  test('a running workspace: the ack channel count, each call ok and the percentiles (exit 0)', async () => {
    const editor = ctx.members.A.editor
    const id = await runningWorkspace(A(), [[editor, 'editor']])
    const { code, lines } = await probe(editor, A(), id, { count: 3 })
    expect(code).toBe(0)
    expect(lines[0]).toMatch(/^handshake_ack: \d+ channels, protocol 1\.\d+, maxMessageBytes 262144, connected in [\d.]+ ms$/)
    expect(lines[1]).toBe('calling sessions:get 3 times')
    expect(lines.slice(2, 5).every((l) => /^ {2}#\d ok [\d.]+ ms$/.test(l))).toBe(true)
    expect(lines[5]).toMatch(/^latency: p50 [\d.]+ ms, p95 [\d.]+ ms, max [\d.]+ ms over 3 calls$/)
    // an error answer still counts as a round trip (the test runner has no server:getStatus); over 20 calls the
    // statuses are tallied
    const many = await probe(editor, A(), id, { count: 25, channel: 'server:getStatus' })
    expect(many.code).toBe(0)
    expect(many.lines.some((l) => /^ {2}error [A-Z_]+: 25$/.test(l))).toBe(true)
  })

  test('a stopped workspace prints 4101 workspace_starting (exit 2); a viewer not added gets HTTP 403 before the upgrade (exit 1)', async () => {
    const id = await runningWorkspace(A())
    await stopWorkspace(id)
    const stopped = await probe(ctx.members.A.owner, A(), id)
    expect(stopped).toEqual({ code: 2, lines: ['closed: 4101 workspace_starting'] })
    const refused = await probe(ctx.members.A.viewer, A(), id)
    expect(refused.code).toBe(1)
    expect(refused.lines[0]).toMatch(/^upgrade refused: HTTP 403 forbidden/)
  })

  test('the command line: usage errors exit 64, a jar without a session cookie exits 1; nothing printed holds the cookie', async () => {
    const script = join(import.meta.dir, '..', 'scripts', 'gateway-probe.ts')
    // spawned, not spawnSync: the gateway answering the probe runs in this process
    const cli = async (...args: string[]) => {
      const proc = Bun.spawn(['bun', script, ...args], { stdout: 'pipe', stderr: 'pipe' })
      const [stdout, stderr, exitCode] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
      return { stdout, stderr, exitCode }
    }
    const http = s.url.replace('ws://', 'http://')
    const usage = await cli('--base', 'http://127.0.0.1:1')
    expect(usage.exitCode).toBe(64)
    expect(usage.stderr).toContain('--org is required')
    const empty = join(dir, 'empty.jar')
    writeFileSync(empty, '# Netscape HTTP Cookie File\n')
    const none = await cli('--base', http, '--org', A(), '--workspace', A(), '--cookie-jar', empty)
    expect(none.exitCode).toBe(1)
    expect(none.stdout).toContain('no session cookie')
    const owner = ctx.members.A.owner
    const id = await runningWorkspace(A())
    const run = await cli('--base', http, '--org', A(), '--workspace', id, '--cookie-jar', jarOf(owner))
    const text = run.stdout + run.stderr
    expect(run.exitCode).toBe(0)
    expect(text).toContain('#1 ok')
    expect(text).not.toContain(owner.token)
  })
})

/** An organisation of its own (so other tests' open rows do not count toward its connection limit), and its owner. */
async function ownOrg(tag: string): Promise<{ org: OrgRef; owner: Person; member(role?: 'admin' | 'editor' | 'viewer'): Promise<Person> }> {
  const owner = await w.signIn(uniqueEmail(`gw-${tag}-owner`))
  const org = await createOrg(w, owner, `Gateway ${tag}`, `gw-${tag}-${(++n).toString(36)}-${Date.now().toString(36)}`.slice(0, 40))
  return {
    org,
    owner,
    async member(role = 'editor') {
      const p = await w.signIn(uniqueEmail(`gw-${tag}`))
      await addMember(w, org.id, p, role)
      return p
    },
  }
}

/** Waits for the close and says how long it took from `since`. */
async function closedWithin(ws: RawWs, code: number, reason: string, since: number, limitMs = 2_000): Promise<void> {
  const c = await ws.waitClose(limitMs + 1_000)
  expect(c).toEqual({ code, reason })
  expect(Date.now() - since).toBeLessThan(limitMs)
}

describe('revocation (4106 within 2 s, from a change made through the other instance)', () => {
  let o: Awaited<ReturnType<typeof ownOrg>>
  beforeAll(async () => {
    o = await ownOrg('rev')
  })

  test("an editor made a viewer on the workspace is closed role_changed; the next connection's runner token says viewer", async () => {
    const p = await o.member('editor')
    const id = await runningWorkspace(o.org.id, [[p, 'editor']], undefined, o.owner)
    const { ws } = await connect(gwA, p, o.org.id, id)
    const since = Date.now()
    const put = await gwB.app.call(o.owner, 'PUT', `/api/v1/orgs/${o.org.id}/workspaces/${id}/access/${p.userId}`, { role: 'viewer' })
    expect(put.status).toBeLessThan(300)
    await closedWithin(ws, 4106, 'role_changed', since)
    const again = await connect(gwA, p, o.org.id, id)
    expect(claimsOf(tr.tokens.at(-1)!).role).toBe('viewer')
    expect(again.ack.registeredChannels).toContain('sessions:get')
    expect(again.ack.registeredChannels).not.toContain('sessions:sendMessage')
    const refused = await call(again.ws, 'sessions:sendMessage', ['s-1', 'hello'])
    expect(refused).toMatchObject({ type: 'response', error: { code: 'FORBIDDEN_ROLE' } })
    again.ws.close(1000)
    await again.ws.waitClose()
  })

  test('an organisation editor made an organisation viewer is closed role_changed (the effective role went down)', async () => {
    const p = await o.member('editor')
    const id = await runningWorkspace(o.org.id, [[p, 'editor']], undefined, o.owner)
    const { ws } = await connect(gwA, p, o.org.id, id)
    const since = Date.now()
    const patch = await gwB.app.call(o.owner, 'PATCH', `/api/v1/orgs/${o.org.id}/members/${p.userId}`, { role: 'viewer' })
    expect(patch.status).toBeLessThan(300)
    await closedWithin(ws, 4106, 'role_changed', since)
  })

  test('access taken away is closed access_removed; the next upgrade is refused', async () => {
    const p = await o.member('editor')
    const id = await runningWorkspace(o.org.id, [[p, 'editor']], undefined, o.owner)
    const { ws } = await connect(gwA, p, o.org.id, id)
    const since = Date.now()
    const del = await gwB.app.call(o.owner, 'DELETE', `/api/v1/orgs/${o.org.id}/workspaces/${id}/access/${p.userId}`)
    expect(del.status).toBeLessThan(300)
    await closedWithin(ws, 4106, 'access_removed', since)
    const r = await refusedWith(gwA, p, o.org.id, id)
    expect([403, 404]).toContain(r.status)
  })

  test('a member removed from the organisation is closed access_removed', async () => {
    const p = await o.member('editor')
    const id = await runningWorkspace(o.org.id, [[p, 'editor']], undefined, o.owner)
    const { ws } = await connect(gwA, p, o.org.id, id)
    const since = Date.now()
    const del = await gwB.app.call(o.owner, 'DELETE', `/api/v1/orgs/${o.org.id}/members/${p.userId}`)
    expect(del.status).toBeLessThan(300)
    await closedWithin(ws, 4106, 'access_removed', since)
    expect((await refusedWith(gwA, p, o.org.id, id)).status).toBe(404)
  })

  test('the session revoked from another of the person\'s sessions is closed session_revoked; its cookie no longer upgrades', async () => {
    const p = await o.member('editor')
    const other = { ...(await w.signIn(p.email)), email: p.email }
    const id = await runningWorkspace(o.org.id, [[p, 'editor']], undefined, o.owner)
    const { ws } = await connect(gwA, p, o.org.id, id)
    const kept = await connect(gwA, other, o.org.id, id)
    const since = Date.now()
    const del = await gwB.app.call(other, 'DELETE', `/api/v1/me/sessions/${p.sessionId}`)
    expect(del.status).toBeLessThan(300)
    await closedWithin(ws, 4106, 'session_revoked', since)
    // the person's other session keeps its connection
    expect(kept.ws.closed).toBeNull()
    expect(await call(kept.ws, 'sessions:get', ['s-2'])).toMatchObject({ type: 'response' })
    expect((await refusedWith(gwA, p, o.org.id, id)).status).toBe(401)
    kept.ws.close(1000)
    await kept.ws.waitClose()
  })

  test('signing out closes the connections of that session with session_revoked', async () => {
    const p = await o.member('editor')
    const id = await runningWorkspace(o.org.id, [[p, 'editor']], undefined, o.owner)
    const first = await connect(gwA, p, o.org.id, id)
    const second = await connect(gwB, p, o.org.id, id)
    const since = Date.now()
    const out = await gwA.app.call(p, 'POST', '/api/v1/auth/sign-out')
    expect(out.status).toBeLessThan(400)
    await closedWithin(first.ws, 4106, 'session_revoked', since)
    await closedWithin(second.ws, 4106, 'session_revoked', since)
  })

  test("a session past its absolute expiry, or a disabled person, is closed by the next re-check (no notification)", async () => {
    const p = await o.member('editor')
    const q = await o.member('editor')
    const id = await runningWorkspace(o.org.id, [[p, 'editor'], [q, 'editor']], undefined, o.owner)
    const a = await connect(gwA, p, o.org.id, id)
    const b = await connect(gwA, q, o.org.id, id)
    await w.t.admin`update user_sessions set absolute_expires_at = ${new Date(w.clock.now - 1000)} where id = ${p.sessionId}`
    await w.t.admin`update users set disabled_at = ${new Date(w.clock.now)} where id = ${q.userId}`
    await Bun.sleep(100)
    expect(a.ws.closed).toBeNull()
    await gwA.gateway.recheckTick()
    expect(await a.ws.waitClose(2_000)).toEqual({ code: 4106, reason: 'session_expired' })
    expect(await b.ws.waitClose(2_000)).toEqual({ code: 4106, reason: 'session_user_disabled' })
  })

  test('deleting the organisation closes its connections with org_deleted', async () => {
    const d = await ownOrg('del')
    const p = await d.member('editor')
    const id = await runningWorkspace(d.org.id, [[p, 'editor']], undefined, d.owner)
    const { ws } = await connect(gwA, p, d.org.id, id)
    const fresh = await w.signIn(d.owner.email, { prompt: 'login' })
    const since = Date.now()
    const del = await gwB.app.call(fresh, 'DELETE', `/api/v1/orgs/${d.org.id}`, { confirmSlug: d.org.slug })
    expect(del.status).toBeLessThan(300)
    await closedWithin(ws, 4106, 'org_deleted', since)
  })
})

describe('own roles of the organisation (CTL-3): each call has its right, and a changed role holds at once', () => {
  let o: Awaited<ReturnType<typeof ownOrg>>
  const flag = async (on: boolean) => {
    await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${OWN_ROLES_FLAG}, ${{ enabled: on, percent: 100 }}::jsonb, now(), 'test')
      on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    for (const s of [gwA, gwB]) await s.app.deps.flags.reread()
  }
  beforeAll(async () => {
    o = await ownOrg('own')
    // a process has one application, and the last one that was made says whether own roles count: here that is one of a test before
    useOwnRolesSwitch((orgId) => gwA.app.deps.flags.isEnabled(OWN_ROLES_FLAG, { orgId }))
    await flag(true)
  })
  afterAll(() => flag(false))

  const roles = (rest = '') => `/api/v1/orgs/${o.org.id}/roles${rest}`
  /** Somebody whose only role in the organisation has these rights, with a place as an editor in a workspace of the owner. */
  async function withRights(rights: string[]) {
    const p = await o.member('viewer')
    const made = await gwB.app.call(o.owner, 'POST', roles(), { name: `Role ${++n}`, rights })
    expect(made.status).toBe(201)
    const role = made.body as { id: string; version: number }
    expect((await gwB.app.call(o.owner, 'POST', roles(`/${role.id}/holders`), { to: [{ kind: 'person', id: p.userId }] })).status).toBeLessThan(300)
    // a viewer of the organisation without a right for Cowork could only look on there
    const id = await runningWorkspace(o.org.id, [[p, 'editor']], undefined, o.owner)
    const change = async (next: string[]) => {
      const answer = await gwB.app.call(o.owner, 'PATCH', roles(`/${role.id}`), { expectedVersion: role.version, rights: next })
      expect(answer.status).toBe(200)
      role.version = answer.body.version
    }
    return { p, id, role, change }
  }
  const header = (token: string) => JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString()) as Record<string, unknown>

  test('calls with the right reach the runner, others are refused before it, also by what they ask for; the token names the rights', async () => {
    const { p, id } = await withRights(['cowork.threads.start', 'cowork.comment'])
    const { ws, ack } = await connect(gwA, p, o.org.id, id)
    expect(ack.member).toMatchObject({ rights: expect.arrayContaining(['cowork.comment', 'cowork.threads.start']) })
    expect(ack.registeredChannels).toContain('sessions:sendMessage')
    expect(ack.registeredChannels).toContain('sessions:get')
    expect(claimsOf(tr.tokens.at(-1)!)).toMatchObject({ role: 'editor' })
    expect(header(tr.tokens.at(-1)!).nexgile_rights).toEqual(expect.arrayContaining(['cowork.comment', 'cowork.threads.start']))
    const seen = tr.received.length
    expect((await call(ws, 'sessions:sendMessage', ['s-1', 'hello'])).result.sent).toEqual(['s-1', 'hello'])
    for (const [channel, args] of [
      ['sessions:respondToPermission', ['s-1', 'r-1', true, false]],
      ['threads:prAction', ['w', 'p', 't', 'merge_it']],
      ['steering:save', ['w', {}]],
    ] as const) expect([channel, (await call(ws, channel, [...args])).error?.code]).toEqual([channel, 'FORBIDDEN_ROLE'])
    expect(tr.received.slice(seen)).toEqual(['sessions:sendMessage'])
    // The audit log tells each of them once, however often the page tries
    for (let i = 0; i < 3; i++) await call(ws, 'threads:prAction', ['w', 'p', 't', 'merge_it'])
    expect(await notAllowed(id)).toEqual(['cowork.approve', 'cowork.files.change', 'cowork.merge'].map((action) => ({ actor_id: p.userId, outcome: 'denied', details: { action, reason: 'role' } })))
    ws.close(1000)
    await ws.waitClose()
    const again = await connect(gwA, p, o.org.id, id)
    await call(again.ws, 'threads:prAction', ['w', 'p', 't', 'merge_it'])
    expect((await notAllowed(id)).filter(({ details }) => details.action === 'cowork.merge')).toHaveLength(2)
    again.ws.close(1000)
    await again.ws.waitClose()
  })

  test('a right taken from the role ends the connection within two seconds; one that has nothing to do with the workspace does not', async () => {
    const { p, id, change } = await withRights(['cowork.threads.start', 'cowork.approve'])
    const { ws } = await connect(gwA, p, o.org.id, id)
    await change(['cowork.threads.start', 'cowork.approve', 'usage.read'])
    await gwA.gateway.recheckTick()
    expect((await call(ws, 'sessions:get', ['x'])).result.session).toBe('from-the-runner')
    const since = Date.now()
    await change(['cowork.approve'])
    await closedWithin(ws, 4106, 'role_changed', since)
    const again = await connect(gwA, p, o.org.id, id)
    expect(again.ack.registeredChannels).not.toContain('sessions:sendMessage')
    expect((await call(again.ws, 'sessions:sendMessage', ['s-1', 'hello'])).error.code).toBe('FORBIDDEN_ROLE')
    again.ws.close(1000)
    await again.ws.waitClose()
  })

  test('the role deleted, or no Cowork right left: they may look on; the switch off: own roles count for nothing', async () => {
    const { p, id, role, change } = await withRights(['cowork.threads.start'])
    const first = await connect(gwA, p, o.org.id, id)
    let since = Date.now()
    await change(['usage.read'])
    await closedWithin(first.ws, 4106, 'role_changed', since)
    await change(['cowork.threads.start'])
    const second = await connect(gwA, p, o.org.id, id)
    expect(second.ack.registeredChannels).toContain('sessions:sendMessage')
    since = Date.now()
    expect((await gwB.app.call(o.owner, 'DELETE', roles(`/${role.id}?expectedVersion=${role.version}&instead=nothing`))).status).toBeLessThan(300)
    await closedWithin(second.ws, 4106, 'role_changed', since)
    const third = await connect(gwA, p, o.org.id, id)
    expect(claimsOf(tr.tokens.at(-1)!).role).toBe('viewer')
    expect(header(tr.tokens.at(-1)!)).not.toHaveProperty('nexgile_rights')
    third.ws.close(1000)
    await third.ws.waitClose()

    const other = await withRights(['cowork.threads.start'])
    const open = await connect(gwA, other.p, o.org.id, other.id)
    await flag(false)
    try {
      await gwA.gateway.recheckTick()
      expect(await open.ws.waitClose(3_000)).toEqual({ code: 4106, reason: 'role_changed' })
    } finally {
      await flag(true)
    }
  })
})

describe('lifecycle', () => {
  let o: Awaited<ReturnType<typeof ownOrg>>
  beforeAll(async () => {
    o = await ownOrg('life')
  })

  test('an open connection keeps the workspace from the idle stop (rows touched every 10 s); once closed, the idle stop applies', async () => {
    const id = await runningWorkspace(o.org.id, [], undefined, o.owner)
    const { ws } = await connect(gwA, o.owner, o.org.id, id)
    const conn = gwA.gateway.connections().find((c) => c.data.workspaceId === id)!
    const minutes = Number((await row(id)).idle_stop_minutes)
    expect(minutes).toBeGreaterThan(0)
    w.clock.now += (minutes + 1) * 60_000
    // the touch moves last_seen_at to now, so the row counts as open on every instance
    await gwA.gateway.touchTick()
    const [touched] = await w.t.admin`select last_seen_at from gateway_connections where id = ${conn.id}`
    expect(new Date(touched.last_seen_at).getTime()).toBe(w.clock.now)
    const first = await runners.reconciler!.idleCheck()
    expect(first.stopped).not.toContain(id)
    expect((await row(id)).desired_state).toBe('running')
    ws.close(1000)
    await ws.waitClose()
    await gwA.gateway.idle()
    w.clock.now += (minutes + 1) * 60_000
    const second = await runners.reconciler!.idleCheck()
    expect(second.stopped).toContain(id)
  }, 30_000)

  test('a browser that stops answering pings is ended after two missed heartbeats (1006); one that answers stays', async () => {
    const id = await runningWorkspace(o.org.id, [], undefined, o.owner)
    const silent = await connect(gwA, o.owner, o.org.id, id)
    const answering = await connect(gwA, o.owner, o.org.id, id)
    silent.ws.autoPong = false
    const conn = gwA.gateway.connections().find((c) => c.data.workspaceId === id && c.state === 'open')!
    for (let i = 0; i < 3; i++) {
      gwA.gateway.heartbeatTick()
      await Bun.sleep(100)
    }
    expect((await silent.ws.waitClose(2_000))?.code).toBe(1006)
    expect(silent.ws.pings).toBe(2)
    expect(answering.ws.closed).toBeNull()
    expect(answering.ws.pings).toBe(3)
    await gwA.gateway.idle()
    const rows = await w.t.admin`select close_code from gateway_connections where workspace_id = ${id} and closed_at is not null`
    expect(rows.map((r: { close_code: number }) => r.close_code)).toEqual([1006])
    expect(conn).toBeDefined()
    answering.ws.close(1000)
    await answering.ws.waitClose()
  })

  test('a connection is audited workspace.connected once the runner accepts it, and its end is a workspace.disconnected activity row', async () => {
    const id = await runningWorkspace(o.org.id, [], undefined, o.owner)
    const { ws } = await connect(gwB, o.owner, o.org.id, id)
    const conn = gwB.gateway.connections().find((c) => c.data.workspaceId === id)!
    ws.close(1000)
    await ws.waitClose()
    await gwB.gateway.idle()
    const audits = await w.t.admin`select actor_id, details from audit_events where action = 'workspace.connected' and target_id = ${id}`
    expect(audits).toHaveLength(1)
    expect(audits[0].actor_id).toBe(o.owner.userId)
    expect(audits[0].details).toEqual({ connection_id: conn.id, runner_instance_id: conn.runnerInstanceId, role: 'owner' })
    const activity = await w.t.admin`select actor_id, summary from activity_events where verb = 'workspace.disconnected' and workspace_id = ${id}`
    expect(activity).toHaveLength(1)
    expect(activity[0].actor_id).toBe(o.owner.userId)
    expect(activity[0].summary).toMatchObject({ connectionId: conn.id, closeCode: 1000, reason: 'browser_closed' })
  })

  test('the daily clean-up deletes rows closed more than 30 days ago and closes rows no instance touched for 25 s with 1006', async () => {
    const id = await runningWorkspace(o.org.id, [], undefined, o.owner)
    const at = w.clock.now
    const old = `gw-old-${++n}`
    const recent = `gw-recent-${n}`
    const stale = `gw-stale-${n}`
    const insert = (cid: string, opened: number, seen: number, closed: number | null) => w.t.admin`
      insert into gateway_connections (id, org_id, workspace_id, user_id, session_id, instance_id, opened_at, last_seen_at, closed_at, close_code)
      values (${cid}, ${o.org.id}, ${id}, ${o.owner.userId}, ${o.owner.sessionId}, 'gw-gone', ${new Date(opened)}, ${new Date(seen)}, ${closed === null ? null : new Date(closed)}, ${closed === null ? null : 1000})`
    await insert(old, at - 32 * 86_400_000, at - 31 * 86_400_000, at - 31 * 86_400_000)
    await insert(recent, at - 2 * 86_400_000, at - 86_400_000, at - 86_400_000)
    await insert(stale, at - 600_000, at - 120_000, null)
    expect(await countWorkspaceConnections(w.t.db, o.org.id, id, new Date(at))).toBe(0)
    const result = await cleanupGatewayConnections(w.t.db, new Date(at))
    expect(result.deleted).toBeGreaterThanOrEqual(1)
    expect(result.closedStale).toBeGreaterThanOrEqual(1)
    const rows = (await w.t.admin`select id, closed_at, close_code from gateway_connections where id in (${old}, ${recent}, ${stale}) order by id`) as Array<{ id: string; closed_at: Date | null; close_code: number | null }>
    expect(rows.map((r) => r.id).sort()).toEqual([recent, stale].sort())
    const s = rows.find((r) => r.id === stale)!
    expect(s.close_code).toBe(1006)
    expect(s.closed_at).not.toBeNull()
  })

  test('SIGTERM to a started platform closes browser connections with 4108 and marks their rows closed', async () => {
    const base = testConfig()
    const platform = await startPlatform(
      {
        ...cfg,
        roles: new Set(['api']),
        port: 0,
        internalPort: 0,
        publicUrl: BASE,
        publicOrigin: ORIGIN,
        allowedOrigins: [ORIGIN],
        identity: { ...base.identity, issuer: w.oidc.issuer, clientId: w.oidc.clientId, clientSecret: 'unused-here' },
        shutdownGraceMs: 2_000,
      },
      createCapturingLogger({ env: 'test', version: 'test' }).logger,
      {
        // legal: the world's allow-all gate, since its people signed in on its app and accepted nothing (OPS-14's gate on
        // the upgrade is acceptance.integration.ts's case)
        deps: { db: w.t.db, now: () => w.clock.now, runners, keys: w.deps.keys, lifecycle: new Lifecycle(), authorizer: dbAuthorizer(w.t.db), legal: w.deps.legal },
        keyStartup: false,
        gateway: { instanceId: 'gw-main', timers: false },
      },
    )
    expect(platform.gateway).not.toBeNull()
    const s = { url: `ws://127.0.0.1:${platform.servers.public!.port}` } as Served
    const id = await runningWorkspace(o.org.id, [], undefined, o.owner)
    const { ws } = await connect(s, o.owner, o.org.id, id)
    expect(await call(ws, 'sessions:get', ['s-9'])).toMatchObject({ type: 'response' })
    const conn = platform.gateway!.connections()[0]!
    const code = await platform.shutdown('SIGTERM')
    expect(code).toBe(0)
    expect(await ws.waitClose(3_000)).toEqual({ code: 4108, reason: 'gateway_restarting' })
    const [r] = await w.t.admin`select closed_at, close_code, instance_id from gateway_connections where id = ${conn.id}`
    expect(r.closed_at).not.toBeNull()
    expect(r.close_code).toBe(4108)
    expect(r.instance_id).toBe('gw-main')
  }, 30_000)
})

describe('feature flags (OPS-16)', () => {
  /** `bun run admin <args>` against the world's database; the exit code. */
  async function admin(...args: string[]): Promise<number> {
    const err: string[] = []
    const code = await runAdmin([...args, '--reason', 'gateway integration test', '--operator', 'ops@nexgile.test'], {}, { io: { out: () => {}, err: (l) => void err.push(l) }, db: w.t.db, config: w.config })
    if (code !== 0) throw new Error(`admin ${args.join(' ')} exited ${code}: ${err.join(' | ')}`)
    return code
  }

  /** Sends `sessions:sendMessage` every 100 ms until the answer matches `done`; the milliseconds it took. */
  async function sendUntil(ws: RawWs, done: (answer: any) => boolean, since: number, limitMs = 30_000): Promise<{ ms: number; answer: any }> {
    while (Date.now() - since < limitMs) {
      const answer = await call(ws, 'sessions:sendMessage', ['s-1', 'quick'])
      if (done(answer)) return { ms: Date.now() - since, answer }
      await Bun.sleep(100)
    }
    throw new Error(`no matching answer within ${limitMs} ms`)
  }

  test('cloud.tasks.start killed with `admin flags kill` while a turn runs: the turn finishes, the next message is refused FEATURE_DISABLED within 30 s and never reaches the runner; denied for one organisation only, the other sends; back on, sending works again within 30 s', async () => {
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const flags = new FlagService({ env: 'test', source: dbFlagSource(w.t.db), logger: log.logger })
    await flags.start()
    const gw = await serve('gw-flags', {}, {}, { flags })
    let release: () => void = () => {}
    tr.handle('sessions:sendMessage', (...args) => (args[1] === 'long' ? new Promise((r) => (release = () => r({ sent: args }))) : { sent: args }))
    try {
      const editorA = ctx.members.A.editor
      const wsA = await runningWorkspace(A(), [[editorA, 'editor']])
      const wsB = await runningWorkspace(B())
      const { ws } = await connect(gw, editorA, A(), wsA)
      const { ws: wsOfB } = await connect(gw, ctx.members.B.owner, B(), wsB)
      expect((await call(ws, 'sessions:sendMessage', ['s-1', 'before'])).result).toEqual({ sent: ['s-1', 'before'] })

      // A turn that is running at the runner when the switch goes off
      ws.sendJson({ id: 'turn-1', type: 'request', channel: 'sessions:sendMessage', args: ['s-1', 'long'] })
      const until = Date.now() + 5_000
      while (tr.received.at(-1) !== 'sessions:sendMessage' && Date.now() < until) await Bun.sleep(20)
      const killedAt = Date.now()
      await admin('flags', 'kill', 'cloud.tasks.start')
      const seen = tr.received.length
      const refused = await sendUntil(ws, (a) => a.error?.code === 'FEATURE_DISABLED', killedAt)
      console.log(`[ops-16] admin flags kill cloud.tasks.start -> next message refused after ${refused.ms} ms`)
      expect(refused.ms).toBeLessThanOrEqual(30_000)
      expect(refused.answer).toMatchObject({ type: 'response', channel: 'sessions:sendMessage', error: { code: 'FEATURE_DISABLED', message: 'This feature is turned off for now.', data: { flag: 'cloud.tasks.start' } } })
      // every answer after the change came from the gateway: the runner saw none of them
      expect(tr.received.length).toBeLessThanOrEqual(seen + Math.ceil(refused.ms / 100) + 1)
      const afterRefusal = tr.received.length
      expect((await call(ws, 'sessions:sendMessage', ['s-1', 'refused'])).error.code).toBe('FEATURE_DISABLED')
      expect(tr.received.length).toBe(afterRefusal)
      // The running turn finishes and its answer arrives
      release()
      expect(await ws.until((m) => m.id === 'turn-1' && m.type === 'response')).toMatchObject({ result: { sent: ['s-1', 'long'] } })
      // Other channels still work, and these refusals never close the connection
      expect((await call(ws, 'sessions:get', ['x'])).result.session).toBe('from-the-runner')
      for (let i = 0; i < 25; i++) expect((await call(ws, 'sessions:sendMessage', ['s-1', `r${i}`])).error.code).toBe('FEATURE_DISABLED')
      expect(ws.closed).toBeFalsy()
      expect(gw.metrics.registry.render()).toContain('gateway_refused_channels_total{code="FEATURE_DISABLED"}')
      expect(events(gw, 'feature_disabled').length).toBeGreaterThan(0)

      // On again, but denied for A only: B sends, A is still refused
      const deniedAt = Date.now()
      await admin('flags', 'set', 'cloud.tasks.start', '--enabled', 'true', '--deny-org', ctx.orgA.slug)
      const bSends = await (async () => {
        while (Date.now() - deniedAt < 30_000) {
          const a = await call(wsOfB, 'sessions:sendMessage', ['s-2', 'quick'])
          if (a.result) return a
          await Bun.sleep(100)
        }
        throw new Error('B never sent')
      })()
      expect(bSends.result).toEqual({ sent: ['s-2', 'quick'] })
      expect((await call(ws, 'sessions:sendMessage', ['s-1', 'still'])).error.code).toBe('FEATURE_DISABLED')

      // The rule removed: A sends again within 30 s
      const onAt = Date.now()
      await admin('flags', 'set', 'cloud.tasks.start', '--remove-deny-org', ctx.orgA.slug)
      const back = await sendUntil(ws, (a) => a.result !== undefined, onAt)
      console.log(`[ops-16] the deny rule removed -> sending works again after ${back.ms} ms`)
      expect(back.answer.result).toEqual({ sent: ['s-1', 'quick'] })
      ws.destroy()
      wsOfB.destroy()
    } finally {
      release()
      tr.handle('sessions:sendMessage', (...args) => ({ sent: args }))
      await flags.stop()
    }
  }, 120_000)

  test('cloud.terminal denied for one organisation (RUN-07 terminals): its opening, typing, resizing and restarting are refused FEATURE_DISABLED within 30 s and never reach the runner, listing and reading output still work; the other organisation opens; the rule removed, it opens again', async () => {
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const flags = new FlagService({ env: 'test', source: dbFlagSource(w.t.db), logger: log.logger })
    await flags.start()
    const gw = await serve('gw-flags-terminal', {}, {}, { flags })
    for (const channel of ['terminal:open', 'terminal:write', 'terminal:resize', 'terminal:restart', 'terminal:list', 'terminal:getOutput']) tr.handle(channel, (...args) => ({ terminal: channel, args }))
    try {
      const editorA = ctx.members.A.editor
      const { ws } = await connect(gw, editorA, A(), await runningWorkspace(A(), [[editorA, 'editor']]))
      const { ws: wsOfB } = await connect(gw, ctx.members.B.owner, B(), await runningWorkspace(B()))
      expect((await call(ws, 'terminal:open', ['s-1'])).result).toEqual({ terminal: 'terminal:open', args: ['s-1'] })

      const deniedAt = Date.now()
      await admin('flags', 'set', 'cloud.terminal', '--deny-org', ctx.orgA.slug)
      let refused: any
      while (Date.now() - deniedAt < 30_000) {
        refused = await call(ws, 'terminal:open', ['s-1'])
        if (refused.error) break
        await Bun.sleep(100)
      }
      const ms = Date.now() - deniedAt
      console.log(`[ops-16] cloud.terminal denied for A -> terminal:open refused after ${ms} ms`)
      expect(ms).toBeLessThanOrEqual(30_000)
      expect(refused).toMatchObject({ type: 'response', channel: 'terminal:open', error: { code: 'FEATURE_DISABLED', data: { flag: 'cloud.terminal' } } })
      const seen = tr.received.length
      for (const channel of ['terminal:write', 'terminal:resize', 'terminal:restart']) {
        expect((await call(ws, channel, ['s-1', 't-1'])).error).toMatchObject({ code: 'FEATURE_DISABLED', data: { flag: 'cloud.terminal' } })
      }
      expect(tr.received.length).toBe(seen)
      // What keeps working: listing terminals and reading their output (the runbook's "what keeps working")
      expect((await call(ws, 'terminal:list', ['s-1'])).result).toEqual({ terminal: 'terminal:list', args: ['s-1'] })
      expect((await call(ws, 'terminal:getOutput', ['s-1', 't-1'])).result).toEqual({ terminal: 'terminal:getOutput', args: ['s-1', 't-1'] })
      // The other organisation is untouched
      expect((await call(wsOfB, 'terminal:open', ['s-2'])).result).toEqual({ terminal: 'terminal:open', args: ['s-2'] })
      expect(ws.closed).toBeFalsy()

      const onAt = Date.now()
      await admin('flags', 'set', 'cloud.terminal', '--remove-deny-org', ctx.orgA.slug)
      let back: any
      while (Date.now() - onAt < 30_000) {
        back = await call(ws, 'terminal:open', ['s-1'])
        if (back.result) break
        await Bun.sleep(100)
      }
      console.log(`[ops-16] the cloud.terminal rule removed -> terminal:open works again after ${Date.now() - onAt} ms`)
      expect(back.result).toEqual({ terminal: 'terminal:open', args: ['s-1'] })
      ws.destroy()
      wsOfB.destroy()
    } finally {
      await flags.stop()
    }
  }, 120_000)
})
