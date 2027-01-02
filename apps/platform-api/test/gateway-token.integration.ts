/**
 * Token connections of the runner gateway against PostgreSQL (HND-05 step 3): the desktop app's OAuth access token for
 * `/gateway` with `workspaces:connect` instead of the web app's session cookie (src/modules/gateway/token.ts).
 *
 * The world, the test runner and the fake provider are those of gateway.integration.ts (PLT-08), whose tests keep
 * covering cookie connections unchanged. Covered here: a `WsRpcClient` and a raw client connecting with a token and
 * calling a runner channel; tokens of `/mcp` and `/api`, without the scope, expired or unknown refused with 4106; no
 * handshake in time and a 9 KB handshake closed with 4104; a token in the address refused with 400; a person without
 * access; the grant revoked on Connected apps closing the connection with 4106 within 5 s; the token's expiry closing
 * it with 4106; the kill switch `cloud.desktop_workspaces` (403 for an upgrade, 4102 within 30 s for an open token
 * connection, a cookie connection untouched); the audit event, the row's grant, the metrics, and a scan of every log
 * line for the tokens. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createLocalJWKSet, jwtVerify } from 'jose'
import type { OAuthResourcePath, OAuthScope } from '@nexgile/platform-client'
import { RUNNER_ACCESS_TOKEN_TYP } from '@nexgile/platform-client/internal'
import { BUN_WS_MAX_MESSAGE_BYTES, maxAttachmentBytes, PROTOCOL_VERSION } from '@nexgile/shared/protocol'
import { WsRpcClient, type Principal } from '@nexgile/server-core/transport'
import { runAdmin } from '../src/admin/cli.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { dbAuthorizer } from '../src/authz/authorize.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { FlagService } from '../src/flags/flags.ts'
import { dbFlagSource } from '../src/flags/store.ts'
import type { AppDeps } from '../src/http/deps.ts'
import { Lifecycle } from '../src/lifecycle.ts'
import { createGateway, type Gateway, type GatewayOptions } from '../src/modules/gateway/index.ts'
import { countWorkspaceConnections } from '../src/modules/gateway/registry.ts'
import { TOKEN_HANDSHAKE_MAX_BYTES } from '../src/modules/gateway/token.ts'
import { createRunnerServices, type RunnerServices } from '../src/modules/runners/index.ts'
import type { RunnerEndpoint } from '../src/modules/runners/provider.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../src/server.ts'
import { isRefused, RawWs, type RefusedUpgrade } from '../scripts/lib/raw-ws.ts'
import { HOME, OFFICE, onlyFromOffice } from './helpers/address-list.ts'
import { DEFAULT_TEST_LIFETIMES, issueTestGrant } from './helpers/oauth.ts'
import { claimsOf, startTestRunner, type TestRunner } from './helpers/test-runner.ts'
import { addMember, BASE, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(20_000)

const ORIGIN = new URL(BASE).origin
/** A marker argument: it must reach the runner and never a log line. */
const MARKER = `marker-${crypto.randomUUID()}`

interface Served {
  app: WorldApp
  gateway: Gateway
  servers: RunningServers
  url: string
  close(): Promise<void>
}

let w: OrgsWorld
let ctx: TwoOrgContext
let cfg: PlatformConfig
let tr: TestRunner
let fake: FakeRunnerProvider
let runners: RunnerServices
let gw: Served
const endpoints = new Map<string, RunnerEndpoint>()
const served: Served[] = []
/** Every OAuth token this file made: none may be in a log line. */
const issued: string[] = []
let n = 0

const A = () => ctx.orgA.id

async function verifyRunnerToken(token: string): Promise<Principal | null> {
  try {
    const { payload } = await jwtVerify(token, createLocalJWKSet(await w.deps.keys.signing.jwks()), { algorithms: ['EdDSA'], typ: RUNNER_ACCESS_TOKEN_TYP, issuer: BASE })
    if (typeof payload.aud !== 'string' || payload.aud !== `nexgile-runner:${payload.ws}`) return null
    return { sub: String(payload.sub), orgId: String(payload.org), workspaceId: String(payload.ws), role: payload.role as Principal['role'], name: String(payload.name), kind: 'person', tokenId: String(payload.jti) }
  } catch {
    return null
  }
}

async function serve(instanceId: string, options: GatewayOptions = {}, deps: Partial<AppDeps> = {}, config: Partial<PlatformConfig> = {}): Promise<Served> {
  const app = w.app({
    config: { port: 0, internalPort: 0, runners: cfg.runners, gateway: cfg.gateway, ...config },
    deps: { runners, metrics: createHttpMetrics(), authorizer: dbAuthorizer(w.t.db), lifecycle: new Lifecycle(), ...deps },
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
    values (${inst}, ${orgId}, 'github', ${String(27_000_000 + k)}, ${`gwt-${k}`}, 'organization', 'selected', ${now}, ${now})`
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${inst}, 'github', ${String(28_000_000 + k)}, ${`gwt-${k}/repo`}, 'main', true,
      ${`http://127.0.0.1:4110/gwt-${k}/repo`}, ${`http://127.0.0.1:4110/gwt-${k}/repo.git`}, ${now})`
  return [id]
}

async function settle(id: string, orgId: string): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const r = await runners.reconciler!.reconcileOne(orgId, id)
    if (r === 'settled' || r === 'gone') return
    w.clock.now += 1000
  }
}

/** A running workspace of organisation A, owned by its owner, with `access` added. */
async function runningWorkspace(access: Array<[Person, 'editor' | 'viewer']> = []): Promise<string> {
  const owner = ctx.members.A.owner
  const create = async () => gw.app.call(owner, 'POST', `/api/v1/orgs/${A()}/workspaces`, { name: `gwt-${++n}`, repositoryIds: await repositories(A()) })
  let res = await create()
  if (res.status === 429) {
    w.clock.now += (Number(res.body.error.details.retryAfterSeconds) + 1) * 1000
    res = await create()
  }
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  const id = res.body.workspace.id as string
  await settle(id, A())
  for (const [person, role] of access) {
    const put = await gw.app.call(owner, 'PUT', `/api/v1/orgs/${A()}/workspaces/${id}/access/${person.userId}`, { role })
    if (put.status >= 300) throw new Error(`access answered ${put.status} ${put.text}`)
  }
  return id
}

/** An access token of the desktop app's grant for `who` (default: `/gateway` with `workspaces:connect`). */
async function tokenFor(who: Person, opts: { resource?: OAuthResourcePath; scopes?: OAuthScope[]; ttlSeconds?: number; now?: number } = {}): Promise<{ token: string; grantId: string }> {
  const resource = opts.resource ?? '/gateway'
  const g = await issueTestGrant({
    db: w.t.db,
    userId: who.userId,
    scopes: opts.scopes ?? ['workspaces:connect'],
    resources: [resource],
    resource,
    now: new Date(opts.now ?? w.clock.now),
    lifetimes: { ...DEFAULT_TEST_LIFETIMES, accessTokenTtlSeconds: opts.ttlSeconds ?? DEFAULT_TEST_LIFETIMES.accessTokenTtlSeconds },
  })
  issued.push(g.accessToken, g.refreshToken)
  return { token: g.accessToken, grantId: g.grantId }
}

const rpcPath = (orgId: string, wsId: string) => `/api/v1/orgs/${orgId}/workspaces/${wsId}/rpc`

/** A token upgrade: no Origin, no cookie, `?auth=token` unless `query` says otherwise. */
function tokenUpgrade(s: Served, orgId: string, wsId: string, query = '?auth=token', headers: Record<string, string> = {}): Promise<RawWs | RefusedUpgrade> {
  return RawWs.open(`${s.url}${rpcPath(orgId, wsId)}${query}`, { headers })
}

async function openedToken(s: Served, orgId: string, wsId: string): Promise<RawWs> {
  const r = await tokenUpgrade(s, orgId, wsId)
  if (isRefused(r)) throw new Error(`the upgrade was refused: ${r.status} ${r.body}`)
  return r
}

const handshake = (token: string, extra: Record<string, unknown> = {}) => ({
  id: `h-${++n}`,
  type: 'handshake',
  protocolVersion: PROTOCOL_VERSION,
  token,
  clientCapabilities: ['client:openExternal', 'client:browser:invoke'],
  ...extra,
})

async function connectWithToken(s: Served, token: string, orgId: string, wsId: string): Promise<{ ws: RawWs; ack: any }> {
  const ws = await openedToken(s, orgId, wsId)
  ws.sendJson(handshake(token))
  const ack = await ws.next(8_000)
  if (ack.type !== 'handshake_ack') throw new Error(`expected handshake_ack, got ${JSON.stringify(ack).slice(0, 300)}`)
  return { ws, ack }
}

/** Sends a handshake with `token` and expects the close `code` and `reason`. */
async function refusedHandshake(s: Served, token: string, wsId: string, code: number, reason: string): Promise<void> {
  const ws = await openedToken(s, A(), wsId)
  ws.sendJson(handshake(token))
  expect(await ws.waitClose(8_000)).toEqual({ code, reason })
}

async function call(ws: RawWs, channel: string, args: unknown[] = []): Promise<any> {
  const id = `r-${++n}`
  ws.sendJson({ id, type: 'request', channel, args })
  return ws.until((m) => m.id === id && (m.type === 'response' || m.type === 'error'))
}

/** A new person, an editor of organisation A (each test that revokes or ends a grant uses its own person). */
async function newEditor(): Promise<Person> {
  const p = await w.signIn(uniqueEmail('gwt'))
  await addMember(w, A(), p, 'editor')
  return p
}

const allLogs = () => served.flatMap((s) => s.app.lines)
const metricLine = (s: Served, prefix: string) => s.app.deps.metrics.registry.render().split('\n').find((l) => l.startsWith(prefix))
const metricValue = (s: Served, prefix: string) => Number(metricLine(s, prefix)?.split(' ').at(-1) ?? 0)

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'gwt')
  const base = testConfig()
  cfg = {
    ...base,
    runners: { ...base.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 },
    gateway: { ...base.gateway, maxConnectionsPerUser: 10, maxConnectionsPerWorkspace: 12, maxConnectionsPerOrg: 14 },
  }
  tr = await startTestRunner({ verify: verifyRunnerToken })
  tr.handle('sessions:get', (...args) => ({ session: 'from-the-runner', args }))
  fake = new FakeRunnerProvider({ endpoint: (spec) => endpoints.get(spec.workspaceId) ?? tr.endpoint() })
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
    activity: { openConnections: (wsId, orgId) => countWorkspaceConnections(w.t.db, orgId, wsId, new Date(w.clock.now)), runnerBusy: async () => false },
  })
  gw = await serve('gwt-a')
})

afterAll(async () => {
  for (const s of served) await s.close().catch(() => undefined)
  tr?.close()
  fake?.close()
  await runners?.close()
  if (!w) return
  // No OAuth token, runner token or argument the test sent is in any log line of the file.
  const lines = allLogs()
  const leaks = lines.filter((l) => l.includes(MARKER) || issued.some((t) => l.includes(t) || l.includes(t.slice(-16))) || (tr && tr.tokens.some((t) => l.includes(t))))
  await w.close()
  expect(leaks).toEqual([])
  expect(lines.length).toBeGreaterThan(10)
})

beforeEach(() => {
  // A minute between tests: the upgrade rate by address starts over.
  if (w) w.clock.now += 61_000
})

describe('a token connection', () => {
  test('connects without Origin or cookie: the runner gets a runner token for the person (never the OAuth token), one gateway.token_connected, the row holds the grant', async () => {
    const editor = ctx.members.A.editor
    const wsId = await runningWorkspace([[editor, 'editor']])
    const { token, grantId } = await tokenFor(editor)
    const before = tr.tokens.length
    const { ws, ack } = await connectWithToken(gw, token, A(), wsId)
    expect(ack.registeredChannels).toEqual(expect.arrayContaining(['sessions:get']))
    expect(await call(ws, 'sessions:get', ['s-1', MARKER])).toMatchObject({ type: 'response', result: { session: 'from-the-runner', args: ['s-1', MARKER] } })
    expect(tr.tokens.length).toBe(before + 1)
    expect(tr.tokens).not.toContain(token)
    const conn = gw.gateway.connections().at(-1)!
    expect(claimsOf(tr.tokens.at(-1)!)).toMatchObject({ sub: editor.userId, org: A(), ws: wsId, role: 'editor', cid: conn.id })
    expect(conn.data).toMatchObject({ connectionKind: 'token', userId: editor.userId, sessionId: null, grantId, clientId: 'nexgile-desktop-cloud' })
    expect(metricValue(gw, 'gateway_token_connections_open')).toBe(1)
    ws.close(1000)
    await ws.waitClose()
    await gw.gateway.idle()
    const [r] = await w.t.admin`select session_id, grant_id, close_code from gateway_connections where id = ${conn.id}`
    expect(r).toEqual({ session_id: null, grant_id: grantId, close_code: 1000 })
    const audits = await w.t.admin`select actor_id, details from audit_events where action = 'gateway.token_connected' and target_id = ${wsId}`
    expect(audits.length).toBe(1)
    expect(audits[0]!.actor_id).toBe(editor.userId)
    expect(audits[0]!.details).toEqual({ workspace_id: wsId, grant_id: grantId, client_id: 'nexgile-desktop-cloud' })
    expect(metricLine(gw, 'gateway_upgrades_total{kind="token",outcome="accepted"}')).toBeDefined()
    expect(metricLine(gw, 'gateway_closes_total{kind="token",code="1000"}')).toBeDefined()
    expect(metricValue(gw, 'gateway_token_connections_open')).toBe(0)
  })

  test("WsRpcClient (the desktop's client) calls a runner channel through the gateway with a /gateway token", async () => {
    const owner = ctx.members.A.owner
    const wsId = await runningWorkspace()
    const { token } = await tokenFor(owner)
    const client = new WsRpcClient(`${gw.url}${rpcPath(A(), wsId)}?auth=token`, { token, autoReconnect: false, mode: 'remote', connectTimeout: 8_000 })
    try {
      client.connect()
      expect(await client.invoke('sessions:get', 's-9')).toEqual({ session: 'from-the-runner', args: ['s-9'] })
      expect(client.getConnectionState().status).toBe('connected')
    } finally {
      client.destroy()
    }
  })

  test('three files of the largest size that the box takes arrive one behind the other: the client waits as the gateway says, and nothing closes (#2305)', async () => {
    const owner = ctx.members.A.owner
    const wsId = await runningWorkspace()
    const { token } = await tokenFor(owner)
    tr.handle('file:storeAttachment', (_session, file) => (file as { base64: string }).base64.length)
    const client = new WsRpcClient(`${gw.url}${rpcPath(A(), wsId)}?auth=token`, { token, autoReconnect: false, mode: 'remote', connectTimeout: 8_000 })
    try {
      client.connect()
      await client.invoke('sessions:get', 's-1')
      expect(client.getConnectionState().maxMessageBytes).toBe(BUN_WS_MAX_MESSAGE_BYTES)
      const base64 = 'A'.repeat(Math.ceil((maxAttachmentBytes(BUN_WS_MAX_MESSAGE_BYTES) * 4) / 3))
      const all = ['one.pdf', 'two.pdf', 'three.pdf'].map((name) => client.invoke('file:storeAttachment', 's-1', { name, base64 }))
      expect(await Promise.all(all)).toEqual([base64.length, base64.length, base64.length])
      expect(client.getConnectionState().status).toBe('connected')
    } finally {
      client.destroy()
    }
  }, 30_000)

  test('tokens of /mcp or /api, a /gateway token without workspaces:connect, an expired or unknown token: 4106, and the runner never hears of them', async () => {
    const person = await newEditor()
    const wsId = await runningWorkspace([[person, 'editor']])
    const runnerConnections = tr.connections()
    const failures = (reason: string) => metricValue(gw, `gateway_token_handshake_failures_total{reason="${reason}"}`)
    const before = { wrong: failures('wrong_resource'), scope: failures('missing_scope'), invalid: failures('invalid_token') }
    await refusedHandshake(gw, (await tokenFor(person, { resource: '/mcp', scopes: ['specs:read'] })).token, wsId, 4106, 'wrong_resource')
    await refusedHandshake(gw, (await tokenFor(person, { resource: '/api', scopes: ['specs:read', 'workspaces:connect'] })).token, wsId, 4106, 'wrong_resource')
    await refusedHandshake(gw, (await tokenFor(person, { scopes: ['specs:read'] })).token, wsId, 4106, 'missing_scope')
    await refusedHandshake(gw, (await tokenFor(person, { ttlSeconds: 60, now: w.clock.now - 3_600_000 })).token, wsId, 4106, 'invalid_token')
    await refusedHandshake(gw, 'ngat_this-is-no-token-of-this-server-at-all', wsId, 4106, 'invalid_token')
    await refusedHandshake(gw, '', wsId, 4106, 'invalid_token')
    expect(failures('wrong_resource') - before.wrong).toBe(2)
    expect(failures('missing_scope') - before.scope).toBe(1)
    expect(failures('invalid_token') - before.invalid).toBe(3)
    expect(tr.connections()).toBe(runnerConnections)
  })

  test('no handshake within the handshake time closes 4104 (timeout); a handshake over 8 KB closes 4104', async () => {
    const quick = await serve('gwt-quick', { handshakeTimeoutMs: 300 })
    const wsId = await runningWorkspace()
    const before = metricValue(quick, 'gateway_token_handshake_failures_total{reason="timeout"}')
    const silent = await openedToken(quick, A(), wsId)
    expect(await silent.waitClose(3_000)).toEqual({ code: 4104, reason: 'handshake_timeout' })
    expect(metricValue(quick, 'gateway_token_handshake_failures_total{reason="timeout"}') - before).toBe(1)
    const { token } = await tokenFor(ctx.members.A.owner)
    const big = await openedToken(quick, A(), wsId)
    big.sendJson(handshake(token, { pad: 'x'.repeat(9 * 1024) }))
    expect(JSON.stringify(handshake(token, { pad: 'x'.repeat(9 * 1024) })).length).toBeGreaterThan(TOKEN_HANDSHAKE_MAX_BYTES)
    expect(await big.waitClose(3_000)).toEqual({ code: 4104, reason: 'handshake_too_large' })
  })

  test('a token in the address is 400 before the upgrade, on a token or a cookie upgrade; without ?auth=token and without a cookie it stays 401', async () => {
    const wsId = await runningWorkspace()
    for (const query of ['?auth=token&token=abc', '?auth=token&access_token=abc', '?token=abc', '?access_token=abc']) {
      const r = await tokenUpgrade(gw, A(), wsId, query, { Origin: ORIGIN })
      expect([query, isRefused(r) ? r.status : 101]).toEqual([query, 400])
      if (isRefused(r)) expect(JSON.parse(r.body).error.code).toBe('bad_request')
    }
    const none = await tokenUpgrade(gw, A(), wsId, '', { Origin: ORIGIN })
    expect(isRefused(none) ? none.status : 101).toBe(401)
  })

  test('a person without access to the workspace, or a workspace of another organisation: 4106 after the token', async () => {
    const person = await newEditor()
    const wsId = await runningWorkspace()
    const { token } = await tokenFor(person)
    await refusedHandshake(gw, token, wsId, 4106, 'access_removed')
    const ws = await tokenUpgrade(gw, ctx.orgB.id, wsId)
    if (isRefused(ws)) throw new Error('refused')
    ws.sendJson(handshake(token))
    expect((await ws.waitClose(8_000))?.code).toBe(4106)
  })
})

describe("the desktop's /api token (HND-05 step 7)", () => {
  test('with workspaces:connect it lists the workspaces (myAccess tells which it may open); without it, 403 naming the scope that it can have', async () => {
    const person = await newEditor()
    const wsId = await runningWorkspace([[person, 'editor']])
    const withScope = await tokenFor(person, { resource: '/api', scopes: ['specs:read', 'workspaces:connect'] })
    const list = await w.call(null, 'GET', `/api/v1/orgs/${A()}/workspaces?kind=interactive&limit=100`, undefined, { authorization: `Bearer ${withScope.token}` })
    expect(list.status).toBe(200)
    expect(list.body.items.find((x: any) => x.id === wsId)).toMatchObject({ id: wsId, myAccess: 'editor' })
    const other = await newEditor()
    const without = await tokenFor(other, { resource: '/api', scopes: ['specs:read'] })
    const refused = await w.call(null, 'GET', `/api/v1/orgs/${A()}/workspaces`, undefined, { authorization: `Bearer ${without.token}` })
    expect([refused.status, refused.body.error.code]).toEqual([403, 'forbidden'])
    // `workspaces:read` reaches the route too, but only a token of the organisation can have it, so a program is not told to ask for it
    expect(refused.body.error.details.requiredScopes).toEqual(['workspaces:connect'])
  })
})

describe('the end of a token connection', () => {
  test('revoking the grant on Connected apps closes its connections with 4106 within 5 s; the next handshake with its token is refused', async () => {
    const person = await newEditor()
    const wsId = await runningWorkspace([[person, 'editor']])
    const { token, grantId } = await tokenFor(person)
    const { ws } = await connectWithToken(gw, token, A(), wsId)
    const since = Date.now()
    const res = await gw.app.call(person, 'DELETE', `/api/v1/me/oauth-grants/${grantId}`)
    expect(res.status).toBeLessThan(300)
    expect(await ws.waitClose(5_000)).toEqual({ code: 4106, reason: 'grant_revoked' })
    expect(Date.now() - since).toBeLessThan(5_000)
    await refusedHandshake(gw, token, wsId, 4106, 'invalid_token')
  })

  test("the 60 s re-check closes a connection whose grant was revoked while the notification was missed", async () => {
    const person = await newEditor()
    const wsId = await runningWorkspace([[person, 'editor']])
    const { token, grantId } = await tokenFor(person)
    const { ws } = await connectWithToken(gw, token, A(), wsId)
    // The notification is missed (its trigger is off for this update): the re-check alone must find the revoked grant
    await w.t.admin`alter table oauth_grants disable trigger oauth_grants_revoked_notify`
    try {
      await w.t.admin`update oauth_grants set revoked_at = now(), revoked_reason = 'person' where id = ${grantId}`
      await Bun.sleep(300)
      expect(ws.closed).toBeNull()
      await gw.gateway.recheckTick()
      expect(await ws.waitClose(3_000)).toEqual({ code: 4106, reason: 'grant_revoked' })
    } finally {
      await w.t.admin`alter table oauth_grants enable trigger oauth_grants_revoked_notify`
    }
  })

  test("the token's expiry closes the connection with 4106 token_expired", async () => {
    const person = await newEditor()
    const wsId = await runningWorkspace([[person, 'editor']])
    const { token } = await tokenFor(person, { ttlSeconds: 2 })
    const { ws } = await connectWithToken(gw, token, A(), wsId)
    const since = Date.now()
    expect(await ws.waitClose(5_000)).toEqual({ code: 4106, reason: 'token_expired' })
    expect(Date.now() - since).toBeLessThan(3_000)
  })
})

describe('the addresses of an organisation (CTL-4)', () => {
  test('an open connection of a person and one of their app end when a list is turned on that they are not in, a new one is refused, and the one from the office stays', async () => {
    let g!: Served
    const authorizer = dbAuthorizer(w.t.db, { addresses: { refuses: (...asked) => g.app.deps.addressLists.refuses(...asked) } })
    g = await serve('gwt-addresses', {}, { authorizer }, { trustProxyHops: 1 })
    const editor = await newEditor()
    const wsId = await runningWorkspace([[editor, 'editor']])
    const { token } = await tokenFor(editor)
    const from = (ip: string | null): Record<string, string> => (ip === null ? {} : { 'X-Forwarded-For': ip })
    const page = async (ip: string | null) => {
      const r = await RawWs.open(`${g.url}${rpcPath(A(), wsId)}`, { headers: { Origin: ORIGIN, Cookie: editor.cookie, ...from(ip) } })
      if (isRefused(r)) return r
      r.sendJson(handshake('the-browser-sends-no-token'))
      expect((await r.next(8_000)).type).toBe('handshake_ack')
      return r
    }
    const app = async (ip: string | null) => {
      const r = await tokenUpgrade(g, A(), wsId, '?auth=token', from(ip))
      if (isRefused(r)) throw new Error(`refused before anybody said who they are: ${r.status}`)
      r.sendJson(handshake(token))
      return r
    }
    const isOpen = async (r: RawWs) => (await call(r, 'sessions:get', ['still'])).result?.session === 'from-the-runner'
    try {
      await onlyFromOffice(w, A(), 'watch', [g.app])
      const [atHome, atOffice, appAtHome, appAtOffice] = [await page(HOME), await page(OFFICE), await app(HOME), await app(OFFICE)] as [RawWs, RawWs, RawWs, RawWs]
      for (const one of [appAtHome, appAtOffice]) expect((await one.next(8_000)).type).toBe('handshake_ack')
      // "only watch" ends nothing
      for (const one of [atHome, atOffice, appAtHome, appAtOffice]) expect(await isOpen(one)).toBe(true)

      await onlyFromOffice(w, A(), 'on', [g.app])
      expect(await atHome.waitClose(5_000)).toEqual({ code: 4106, reason: 'address_refused' })
      expect(await appAtHome.waitClose(5_000)).toEqual({ code: 4106, reason: 'address_refused' })
      for (const one of [atOffice, appAtOffice]) expect(await isOpen(one)).toBe(true)

      // from elsewhere, and where no proxy wrote an address
      for (const ip of [HOME, null, 'nonsense']) {
        const refused = await page(ip)
        expect(isRefused(refused) ? [refused.status, JSON.parse(refused.body).error.code] : 'open').toEqual([403, 'address_refused'])
        expect(await (await app(ip)).waitClose(8_000)).toEqual({ code: 4106, reason: 'address_refused' })
      }
      // what a caller writes in front of the proxy's own word does not count
      const invented = await RawWs.open(`${g.url}${rpcPath(A(), wsId)}`, { headers: { Origin: ORIGIN, Cookie: editor.cookie, 'X-Forwarded-For': `${OFFICE}, ${HOME}`, 'CF-Connecting-IP': OFFICE } })
      expect(isRefused(invented) && invented.status).toBe(403)

      // the platform turns the part off: everybody comes in again
      await onlyFromOffice(w, A(), null, [g.app])
      const again = await page(HOME)
      expect(isRefused(again)).toBe(false)
      for (const one of [atOffice, appAtOffice, again as RawWs]) one.destroy()
    } finally {
      await onlyFromOffice(w, A(), null, [g.app])
    }
  }, 60_000)
})

describe('the kill switch cloud.desktop_workspaces (OPS-16)', () => {
  async function admin(...args: string[]): Promise<void> {
    const err: string[] = []
    const code = await runAdmin([...args, '--reason', 'gateway token integration test', '--operator', 'ops@nexgile.test'], {}, { io: { out: () => {}, err: (l) => void err.push(l) }, db: w.t.db, config: w.config })
    if (code !== 0) throw new Error(`admin ${args.join(' ')} exited ${code}: ${err.join(' | ')}`)
  }

  test('off: a token upgrade answers 403 feature_disabled, an open token connection closes 4102 within 30 s, a cookie connection stays open; back on, the token connects again', async () => {
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const flags = new FlagService({ env: 'test', source: dbFlagSource(w.t.db), logger: log.logger })
    await flags.start()
    const g = await serve('gwt-flags', { timers: true }, { flags })
    try {
      const editor = ctx.members.A.editor
      const wsId = await runningWorkspace([[editor, 'editor']])
      const { token } = await tokenFor(editor)
      const { ws: tokenWs } = await connectWithToken(g, token, A(), wsId)
      {
        const r = await RawWs.open(`${g.url}${rpcPath(A(), wsId)}`, { headers: { Origin: ORIGIN, Cookie: editor.cookie } })
        if (isRefused(r)) throw new Error(`cookie upgrade refused: ${r.status}`)
        r.sendJson({ ...handshake('the-browser-sends-no-token') })
        expect((await r.next(8_000)).type).toBe('handshake_ack')
        const killedAt = Date.now()
        await admin('flags', 'kill', 'cloud.desktop_workspaces')
        expect(await tokenWs.waitClose(30_000)).toEqual({ code: 4102, reason: 'feature_disabled' })
        const ms = Date.now() - killedAt
        console.log(`[hnd-05] admin flags kill cloud.desktop_workspaces -> token connection closed 4102 after ${ms} ms`)
        expect(ms).toBeLessThanOrEqual(30_000)
        const refused = await tokenUpgrade(g, A(), wsId)
        expect(isRefused(refused) ? [refused.status, JSON.parse(refused.body).error.code] : [101]).toEqual([403, 'feature_disabled'])
        expect(r.closed).toBeNull()
        expect((await call(r, 'sessions:get', ['cookie-still-works'])).result.session).toBe('from-the-runner')
        r.close(1000)
        await r.waitClose()
      }
      await admin('flags', 'set', 'cloud.desktop_workspaces', '--enabled', 'true')
      await flags.refresh()
      const again = await connectWithToken(g, token, A(), wsId)
      again.ws.close(1000)
      await again.ws.waitClose()
    } finally {
      await admin('flags', 'set', 'cloud.desktop_workspaces', '--enabled', 'true').catch(() => undefined)
      await flags.stop()
    }
  }, 60_000)
})
