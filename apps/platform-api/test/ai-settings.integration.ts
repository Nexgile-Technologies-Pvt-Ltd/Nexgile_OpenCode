/**
 * WEB-17's organisation AI settings against PostgreSQL, with PLT-07's fake runner provider (whose runner the test plays
 * through PLT-15's internal routes with a real session token):
 *
 * - connections: owners and admins create, change, rotate and delete; editors and viewers read without key data
 *   (`keyLast4: null`) and get 403 on every write; another organisation gets 404; the key is stored encrypted (PLT-09,
 *   label `org-ai-connection`) and is in no answer, no row as text, no audit row and no log line;
 * - validation: RUN-11's cloud rules (a sign-in or an unshareable preset, the provider type, a private or plain-http
 *   address, the local stack's fake model allowed in test), the workspace scope (an unknown or another organisation's
 *   workspace), a taken slug 409, the 51st connection 402;
 * - concurrent edits: a stale `expectedVersion` answers 409 `version_conflict` with the current version and changes
 *   nothing, also when two writes race;
 * - the last error that a workspace reported; an error that lasts until a person does something is told to the owners and admins, once a week
 *   while it goes on, and again when a repaired one fails anew;
 * - the policy: defaults with version 0, a saved policy, a default connection that must exist and is cleared when its
 *   connection is deleted;
 * - the runner's `GET /internal/v1/runner/ai-settings`: the connections whose scope includes its workspace with their
 *   keys, `org-` slugs, the managed policy keys only, the heartbeat's `aiSettingsVersion` moving with each change,
 *   `ai_connection.delivered` once per instance and version, `no-store`, another organisation's runner seeing none;
 * - Cowork's chat: who answers (nobody, the person's workspace, the platform), the provider asked with the connection's
 *   key at its own address, the tokens counted, an answer that is not whole.
 *
 * Every key written here is a guarded value (test/helpers/secret-guard.ts): the world's close() fails the file when
 * one is in a log line, an answer of the public API, a job payload or an audit row. Run by `bun run test:platform`
 * with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { AI_CONNECTIONS_PER_ORG } from '@nexgile/platform-client'
import type { RunnerHeartbeat } from '@nexgile/platform-client/internal'
import { createAuditSink } from '../src/audit/sink.ts'
import { dbAuthorizer } from '../src/authz/authorize.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { AI_KEY_LABEL, AiSettingsService } from '../src/modules/ai-settings/service.ts'
import { bytes } from '../src/modules/keys/crypto.ts'
import { runnerBusyFrom } from '../src/modules/runners/heartbeat.ts'
import { createRunnerServices, type RunnerServices } from '../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { unpackEncrypted } from '../src/notifications/email-data.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { guardedValue } from './helpers/secret-guard.ts'
import { addMember, createOrg, orgsWorld, twoOrgs, type Answer, type OrgRef, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
let fake: FakeRunnerProvider
let runners: RunnerServices
let app: WorldApp
let cfg: PlatformConfig
let metrics: ReturnType<typeof createHttpMetrics>
let captured: ReturnType<typeof createCapturingLogger>
let n = 0
const A = () => ctx.orgA.id
const B = () => ctx.orgB.id
const extraApps: WorldApp[] = []
/** Keys the runner route handed out: they may be in its answers, never in a log line or a metric. */
const handedOut = new Set<string>()

function newApp(): WorldApp {
  const a = w.app({ config: { runners: cfg.runners }, deps: { runners, metrics, authorizer: dbAuthorizer(w.t.db) } })
  extraApps.push(a)
  return a
}

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'ais')
  const base = testConfig()
  cfg = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }
  captured = createCapturingLogger({ env: 'test', version: 'test' })
  metrics = createHttpMetrics()
  fake = new FakeRunnerProvider({ registers: true })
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
  if (w) {
    const texts = [...captured.lines, ...w.lines, ...extraApps.flatMap((a) => a.lines), metrics.registry.render()]
    const leaks = texts.filter((t) => [...handedOut].some((k) => t.includes(k)))
    await w.close()
    expect(leaks).toEqual([])
  }
})

// Each test starts a minute later, so the per-minute limits of one test do not reach the next.
beforeEach(() => {
  if (w) w.clock.now += 61_000
})

// ---- helpers ----

const connections = (orgId: string, id?: string, key = false) => `/api/v1/orgs/${orgId}/ai-connections${id ? `/${id}` : ''}${key ? '/key' : ''}`
const policyPath = (orgId: string) => `/api/v1/orgs/${orgId}/ai-policy`

/** A new organisation with its own owner, and A's admin, editor and viewer as its members. */
async function newOrg(): Promise<{ org: OrgRef; owner: Person; admin: Person; editor: Person; viewer: Person }> {
  const k = ++n
  const owner = await w.signIn(`ai-owner-${k}-${Date.now().toString(36)}@c.test`)
  const org = await createOrg(w, owner, `AI ${k}`, `ai-${k}-${Date.now().toString(36)}`.slice(0, 40))
  for (const role of ['admin', 'editor', 'viewer'] as const) await addMember(w, org.id, ctx.members.A[role], role)
  return { org, owner, admin: ctx.members.A.admin, editor: ctx.members.A.editor, viewer: ctx.members.A.viewer }
}

const body = (over: Record<string, unknown> = {}) => ({
  slug: `conn-${++n}`,
  name: `Connection ${n}`,
  presetId: 'deepseek',
  providerType: 'pi',
  models: ['deepseek-chat', 'deepseek-reasoner'],
  defaultModel: 'deepseek-chat',
  apiKey: guardedValue(),
  workspaceScope: 'all',
  ...over,
})

async function created(who: Person, orgId: string, over: Record<string, unknown> = {}, via: WorldApp = app): Promise<{ answer: Answer; key: string; id: string }> {
  const b = body(over)
  const answer = await via.call(who, 'POST', connections(orgId), b)
  if (answer.status !== 201) throw new Error(`create answered ${answer.status} ${answer.text}`)
  return { answer, key: b.apiKey as string, id: answer.body.connection.id }
}

/** A workspace row of `orgId` (no runner), for scopes. */
async function aWorkspace(orgId: string, owner: Person, state = 'stopped'): Promise<string> {
  const id = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${id}, ${orgId}, ${`ai-ws-${++n}`}, ${owner.userId}, 'interactive', ${state === 'deleted' ? 'deleted' : 'stopped'}, ${state}, ${now}, 'fake', ${now})`
  return id
}

async function auditOf(orgId: string, action: string): Promise<Array<Record<string, any>>> {
  return (await w.t.admin`select actor_type, actor_id, target_type, target_id, outcome, details from audit_events where org_id = ${orgId} and action = ${action} order by occurred_at, seq`) as Array<Record<string, any>>
}

const conflictOf = (res: Answer) => [res.status, res.body.error?.code, res.body.error?.details?.reason, res.body.error?.details?.currentVersion]
const issuesOf = (res: Answer) => [res.status, res.body.error?.code, (res.body.error?.details ?? []).map((d: { path: string; message: string }) => `${d.path} ${d.message}`)]

async function repositories(orgId: string): Promise<string[]> {
  const inst = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  const k = ++n
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${String(45_000_000 + k)}, ${`ais-${k}`}, 'organization', 'selected', ${now}, ${now})`
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${inst}, 'github', ${String(46_000_000 + k)}, ${`ais-${k}/repo`}, 'main', true,
      ${`http://127.0.0.1:4110/ais-${k}/repo`}, ${`http://127.0.0.1:4110/ais-${k}/repo.git`}, ${now})`
  return [id]
}

async function rc(method: 'GET' | 'POST', route: string, token: string | null, payload?: unknown): Promise<Answer> {
  const headers: Record<string, string> = {}
  if (token !== null) headers.authorization = `Bearer ${token}`
  if (payload !== undefined) headers['content-type'] = 'application/json'
  const res = await app.request(`/internal/v1/runner/${route}`, { listener: 'internal', method, headers, ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}) })
  const text = await res.text()
  let parsed: any = {}
  try {
    parsed = text ? JSON.parse(text) : {}
  } catch {
    parsed = {}
  }
  return { status: res.status, body: parsed, text, headers: res.headers }
}

interface Running {
  id: string
  orgId: string
  session: string
  instanceId: string
}

/** A workspace of `orgId` owned by `owner`, its runner registered (a session token), `running`. */
async function runningWorkspace(orgId: string, owner: Person): Promise<Running> {
  const res = await newApp().call(owner, 'POST', `/api/v1/orgs/${orgId}/workspaces`, { name: `ais-${++n}`, repositoryIds: await repositories(orgId) })
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  const id = res.body.workspace.id as string
  for (let i = 0; i < 10; i++) {
    await runners.reconciler!.reconcileOne(orgId, id)
    if (fake.activeRunnerOf(id)?.phase === 'running') break
    w.clock.now += 1000
  }
  await runners.reconciler!.reconcileOne(orgId, id)
  const reg = await rc('POST', 'register', fake.bootstrapTokenOf(id), { runnerVersion: '1.4.0-test', protocolVersion: 1 })
  if (reg.status !== 200) throw new Error(`register answered ${reg.status} ${reg.text}`)
  for (let i = 0; i < 20; i++) {
    const r = await runners.reconciler!.reconcileOne(orgId, id)
    if (r === 'settled' || r === 'gone') break
    w.clock.now += 1000
  }
  const [inst] = (await w.t.admin`select id from runner_instances where workspace_id = ${id} order by created_at desc limit 1`) as Array<{ id: string }>
  return { id, orgId, session: reg.body.sessionToken as string, instanceId: inst!.id }
}

const heartbeat = (): RunnerHeartbeat => ({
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
})

const deliveries = (result: 'ok' | 'error') => {
  const line = metrics.registry.render().split('\n').find((l) => l.startsWith(`org_ai_settings_deliveries_total{result="${result}"}`))
  return line ? Number(line.split(' ').at(-1)) : 0
}

// ---- connections ----

describe('connections', () => {
  test('an owner creates one: 201, no-store, the last four characters of the key and nothing more of it, an audit row without it', async () => {
    const o = await newOrg()
    const { answer, key, id } = await created(o.owner, o.org.id, { slug: 'deepseek', name: 'DeepSeek' })
    expect(answer.headers.get('cache-control')).toBe('no-store')
    expect(answer.body.connection).toEqual({
      id,
      slug: 'deepseek',
      name: 'DeepSeek',
      providerType: 'pi',
      presetId: 'deepseek',
      baseUrl: null,
      models: ['deepseek-chat', 'deepseek-reasoner'],
      defaultModel: 'deepseek-chat',
      modelDetails: {},
      keyLast4: key.slice(-4),
      lastError: null,
      workspaceScope: 'all',
      workspaceIds: [],
      version: 1,
      createdAt: new Date(w.clock.now).toISOString(),
      updatedAt: new Date(w.clock.now).toISOString(),
    })
    expect(answer.text).not.toContain(key.slice(0, 12))
    const rows = await auditOf(o.org.id, 'ai_connection.created')
    expect(rows.map((r) => [r.actor_type, r.actor_id, r.target_type, r.target_id, r.outcome, r.details])).toEqual([
      ['user', o.owner.userId, 'org_ai_connection', id, 'success', { slug: 'deepseek', preset_id: 'deepseek', provider_type: 'pi', workspace_scope: 'all', workspaces: 0, models: 2 }],
    ])
  })

  test('the key is stored encrypted with the organisation key: no byte of it in the row, only the service decrypts it', async () => {
    const o = await newOrg()
    const { key, id } = await created(o.owner, o.org.id)
    const [row] = (await w.t.admin`select key_ciphertext, key_last4, row_to_json(c)::text as json from org_ai_connections c where id = ${id}`) as Array<{ key_ciphertext: Uint8Array; key_last4: string; json: string }>
    expect(row!.key_last4).toBe(key.slice(-4))
    expect(Buffer.from(row!.key_ciphertext).includes(Buffer.from(key))).toBe(false)
    expect(Buffer.from(row!.key_ciphertext).includes(Buffer.from(key.slice(0, 8)))).toBe(false)
    expect(row!.json).not.toContain(key.slice(0, 12))
    const plain = await w.t.db.withOrg(o.org.id, (tx) => w.deps.keys.decryptForOrg(tx, { label: AI_KEY_LABEL, id }, unpackEncrypted(bytes(row!.key_ciphertext))))
    expect(new TextDecoder().decode(plain)).toBe(key)
    // The value is bound to the row: under another connection's id it does not decrypt.
    await expect(w.t.db.withOrg(o.org.id, (tx) => w.deps.keys.decryptForOrg(tx, { label: AI_KEY_LABEL, id: Bun.randomUUIDv7() }, unpackEncrypted(bytes(row!.key_ciphertext))))).rejects.toThrow()
    // No table but org_ai_connections holds anything of it.
    for (const table of ['org_ai_connection_workspaces', 'org_ai_policies', 'org_ai_settings', 'audit_events']) {
      const dump = (await w.t.admin`select coalesce(string_agg(row_to_json(t)::text, ''), '') as d from ${w.t.admin(table)} t`) as Array<{ d: string }>
      expect([table, dump[0]!.d.includes(key.slice(0, 12))]).toEqual([table, false])
    }
  })

  test('every role lists; owners and admins see keyLast4, editors and viewers null; only owners and admins write', async () => {
    const o = await newOrg()
    const { key, id } = await created(o.owner, o.org.id, { name: 'Shared' })
    const byAdmin = await created(o.admin, o.org.id, { name: 'By admin' })
    for (const [who, sees] of [[o.owner, true], [o.admin, true], [o.editor, false], [o.viewer, false]] as const) {
      const res = await app.call(who, 'GET', connections(o.org.id))
      expect([res.status, res.headers.get('cache-control'), res.body.limit]).toEqual([200, 'no-store', AI_CONNECTIONS_PER_ORG])
      expect(res.body.items.map((c: { name: string; keyLast4: string | null }) => [c.name, c.keyLast4])).toEqual([
        ['By admin', sees ? byAdmin.key.slice(-4) : null],
        ['Shared', sees ? key.slice(-4) : null],
      ])
    }
    for (const who of [o.editor, o.viewer]) {
      const writes = [
        await app.call(who, 'POST', connections(o.org.id), body()),
        await app.call(who, 'PATCH', connections(o.org.id, id), { expectedVersion: 1, name: 'Nope' }),
        await app.call(who, 'PUT', connections(o.org.id, id, true), { apiKey: guardedValue() }),
        await app.call(who, 'DELETE', connections(o.org.id, id)),
        await app.call(who, 'PUT', policyPath(o.org.id), { expectedVersion: 0, allowedModels: null, allowedMcpServers: null, defaultPermissionMode: null, allowWorkspaceConnections: false, defaultConnectionSlug: null }),
      ]
      expect(writes.map((r) => [r.status, r.body.error?.code])).toEqual(Array.from({ length: 5 }, () => [403, 'forbidden']))
      expect((await app.call(who, 'GET', policyPath(o.org.id))).status).toBe(200)
    }
    const after = await app.call(o.owner, 'GET', connections(o.org.id))
    expect(after.body.items.map((c: { name: string; version: number }) => [c.name, c.version])).toEqual([['By admin', 1], ['Shared', 1]])
  })

  test("another organisation's people get 404 for its connections and policy and never see them", async () => {
    const o = await newOrg()
    const { id, answer } = await created(o.owner, o.org.id)
    const outsider = ctx.members.B.owner
    expect((await app.call(outsider, 'GET', connections(o.org.id))).status).toBe(404)
    expect((await app.call(outsider, 'GET', policyPath(o.org.id))).status).toBe(404)
    // Through their own organisation's path, A's connection id is not found.
    expect((await app.call(outsider, 'PATCH', connections(B(), id), { expectedVersion: 1, name: 'Mine now' })).status).toBe(404)
    expect((await app.call(outsider, 'PUT', connections(B(), id, true), { apiKey: guardedValue() })).status).toBe(404)
    expect((await app.call(outsider, 'DELETE', connections(B(), id))).status).toBe(404)
    expect((await app.call(outsider, 'GET', connections(B()))).body.items.map((c: { id: string }) => c.id)).not.toContain(id)
    const [row] = (await w.t.admin`select name, version from org_ai_connections where id = ${id}`) as Array<{ name: string; version: number }>
    expect([row!.name, row!.version]).toEqual([answer.body.connection.name, 1])
  })

  test("refusals: RUN-11's cloud rules, the scope's workspaces, a taken slug", async () => {
    const o = await newOrg()
    const post = (over: Record<string, unknown>) => app.call(o.owner, 'POST', connections(o.org.id), body(over))
    expect(issuesOf(await post({ presetId: 'claude-max', providerType: 'anthropic' }))).toEqual([400, 'validation_failed', ['body.presetId web.settings.ai.notShareable']])
    expect(issuesOf(await post({ presetId: 'vertex' }))).toEqual([400, 'validation_failed', ['body.presetId web.settings.ai.notShareable']])
    expect(issuesOf(await post({ presetId: 'qwen-code' }))).toEqual([400, 'validation_failed', ['body.presetId cloud.ai.localCredentialFile']])
    expect(issuesOf(await post({ providerType: 'anthropic' }))).toEqual([400, 'validation_failed', ['body.providerType web.settings.ai.providerTypeMismatch']])
    expect(issuesOf(await post({ presetId: 'custom', providerType: 'pi_compat', baseUrl: 'https://10.1.2.3/v1' }))).toEqual([400, 'validation_failed', ['body.baseUrl cloud.ai.url.privateAddress']])
    expect(issuesOf(await post({ presetId: 'custom', providerType: 'pi_compat', baseUrl: 'http://llm.example.com/v1' }))).toEqual([400, 'validation_failed', ['body.baseUrl cloud.ai.url.notHttps']])
    expect(issuesOf(await post({ presetId: 'custom', providerType: 'pi_compat', baseUrl: 'https://169.254.169.254/' }))).toEqual([400, 'validation_failed', ['body.baseUrl cloud.ai.url.privateAddress']])
    expect(issuesOf(await post({ presetId: 'custom', providerType: 'pi_compat' }))).toEqual([400, 'validation_failed', ['body.baseUrl web.settings.ai.baseUrlRequired']])
    expect(issuesOf(await post({ defaultModel: 'other-model' }))).toEqual([400, 'validation_failed', ['body.defaultModel web.settings.ai.defaultModelNotListed']])
    // The local stack's fake model passes in test (and development) only.
    expect((await post({ presetId: 'custom', providerType: 'pi_compat', baseUrl: 'http://127.0.0.1:4120/v1', models: ['fake-model'], defaultModel: 'fake-model' })).status).toBe(201)
    // The scope
    const mine = await aWorkspace(o.org.id, o.owner)
    const gone = await aWorkspace(o.org.id, o.owner, 'deleted')
    const theirs = await aWorkspace(B(), ctx.members.B.owner)
    expect(issuesOf(await post({ workspaceScope: 'selected' }))).toEqual([400, 'validation_failed', ['body.workspaceIds web.settings.ai.chooseWorkspaces']])
    expect(issuesOf(await post({ workspaceScope: 'selected', workspaceIds: [theirs] }))).toEqual([400, 'validation_failed', ['body.workspaceIds web.settings.ai.workspaceUnknown']])
    expect(issuesOf(await post({ workspaceScope: 'selected', workspaceIds: [mine, gone] }))).toEqual([400, 'validation_failed', ['body.workspaceIds web.settings.ai.workspaceUnknown']])
    expect((await post({ workspaceScope: 'all', workspaceIds: [mine] })).status).toBe(400)
    const selected = await post({ workspaceScope: 'selected', workspaceIds: [mine, mine] })
    expect([selected.status, selected.body.connection.workspaceIds]).toEqual([201, [mine]])
    // A taken slug; the schema's own refusals
    const taken = await post({ slug: selected.body.connection.slug })
    expect([taken.status, taken.body.error?.details?.reason]).toEqual([409, 'slug_taken'])
    for (const over of [{ slug: 'Has-Caps' }, { slug: 'org' + '_x' }, { apiKey: 'short' }, { apiKey: 'with space key' }, { providerType: 'openai' }, { extra: true }]) {
      expect([JSON.stringify(over), (await post(over)).status]).toEqual([JSON.stringify(over), 400])
    }
    expect((await app.call(o.owner, 'GET', connections(o.org.id))).body.items).toHaveLength(2)
    expect(await auditOf(o.org.id, 'ai_connection.created')).toHaveLength(2)
  })

  test(`the ${AI_CONNECTIONS_PER_ORG + 1}st connection answers 402 quota_exceeded; deleting one makes room`, async () => {
    const o = await newOrg()
    const service = new AiSettingsService({ keys: w.deps.keys, audit: w.deps.auditSink, now: () => w.clock.now, env: 'test' })
    const actor = { userId: o.owner.userId, requestId: 'quota', ip: '127.0.0.1', userAgent: null }
    for (let i = 0; i < AI_CONNECTIONS_PER_ORG; i++) {
      await w.t.db.withOrg(o.org.id, (tx) => service.create(tx, actor, body({ slug: `q-${i}` }) as never), { userId: o.owner.userId })
    }
    const over = await app.call(o.owner, 'POST', connections(o.org.id), body())
    expect([over.status, over.body.error?.code, over.body.error?.details]).toEqual([402, 'quota_exceeded', { limit: 'ai_connections_per_org', max: AI_CONNECTIONS_PER_ORG }])
    const list = await app.call(o.owner, 'GET', connections(o.org.id))
    expect(list.body.items).toHaveLength(AI_CONNECTIONS_PER_ORG)
    expect((await app.call(o.owner, 'DELETE', connections(o.org.id, list.body.items[0].id))).status).toBe(204)
    expect((await app.call(o.owner, 'POST', connections(o.org.id), body())).status).toBe(201)
  })

  test('PATCH changes what it names, raises the version and records the changed fields; the same values change nothing', async () => {
    const o = await newOrg()
    const ws1 = await aWorkspace(o.org.id, o.owner)
    const ws2 = await aWorkspace(o.org.id, o.owner)
    const { id, key } = await created(o.owner, o.org.id, { slug: 'team', name: 'Team' })
    const res = await app.call(o.admin, 'PATCH', connections(o.org.id, id), { expectedVersion: 1, name: 'Team AI', workspaceScope: 'selected', workspaceIds: [ws2, ws1] })
    expect([res.status, res.headers.get('cache-control')]).toEqual([200, 'no-store'])
    expect(res.body.connection).toMatchObject({ slug: 'team', name: 'Team AI', workspaceScope: 'selected', version: 2, keyLast4: key.slice(-4) })
    expect([...res.body.connection.workspaceIds].sort()).toEqual([ws1, ws2].sort())
    // The same values again: nothing written, no audit row, the version stays.
    const same = await app.call(o.admin, 'PATCH', connections(o.org.id, id), { expectedVersion: 2, name: 'Team AI', workspaceIds: [ws1, ws2] })
    expect([same.status, same.body.connection.version]).toEqual([200, 2])
    // Leaving out the list keeps it; null clears an optional field.
    const models = await app.call(o.owner, 'PATCH', connections(o.org.id, id), { expectedVersion: 2, defaultModel: null, models: ['deepseek-chat'] })
    expect([models.body.connection.version, models.body.connection.defaultModel, models.body.connection.models, models.body.connection.workspaceIds.length]).toEqual([3, null, ['deepseek-chat'], 2])
    // Back to the whole organisation drops the list.
    const all = await app.call(o.owner, 'PATCH', connections(o.org.id, id), { expectedVersion: 3, workspaceScope: 'all' })
    expect([all.body.connection.workspaceScope, all.body.connection.workspaceIds, all.body.connection.version]).toEqual(['all', [], 4])
    expect(((await w.t.admin`select count(*)::int as n from org_ai_connection_workspaces where connection_id = ${id}`) as Array<{ n: number }>)[0]!.n).toBe(0)
    // A change that breaks a rule is refused whole.
    const bad = await app.call(o.owner, 'PATCH', connections(o.org.id, id), { expectedVersion: 4, name: 'Renamed', baseUrl: 'http://10.0.0.1/v1' })
    expect(issuesOf(bad)).toEqual([400, 'validation_failed', ['body.baseUrl cloud.ai.url.privateAddress']])
    // The slug and the key are not PATCH fields.
    expect((await app.call(o.owner, 'PATCH', connections(o.org.id, id), { expectedVersion: 4, slug: 'other' })).status).toBe(400)
    expect((await app.call(o.owner, 'PATCH', connections(o.org.id, id), { expectedVersion: 4, apiKey: guardedValue() })).status).toBe(400)
    const rows = await auditOf(o.org.id, 'ai_connection.updated')
    expect(rows.map((r) => [r.actor_id, r.details.changed, r.details.workspace_scope, r.details.workspaces])).toEqual([
      [o.admin.userId, ['name', 'workspace_scope', 'workspaces'], 'selected', 2],
      [o.owner.userId, ['models', 'default_model'], 'selected', 2],
      [o.owner.userId, ['workspace_scope', 'workspaces'], 'all', 0],
    ])
    const [row] = (await w.t.admin`select name, version from org_ai_connections where id = ${id}`) as Array<{ name: string; version: number }>
    expect([row!.name, row!.version]).toEqual(['Team AI', 4])
  })

  test("what the models of the organisation's own server can do and cost: stored, changed, dropped with the model, delivered; a provider's own models have only prices (#1174, CTL-1)", async () => {
    const o = await newOrg()
    const ws = await runningWorkspace(o.org.id, o.owner)
    const large = { contextWindow: 1_000_000, maxOutputTokens: 64_000, readsImages: true, inputPrice: 0.3, cachedInputPrice: 0.006, outputPrice: 1.2 }
    const { answer, id, key } = await created(o.owner, o.org.id, {
      slug: 'gateway', presetId: 'custom', providerType: 'pi_compat', baseUrl: 'https://llm.example.com/v1', models: ['large', 'small'], defaultModel: 'large',
      modelDetails: { large, small: {}, 'not-listed': { inputPrice: 1 } },
    })
    handedOut.add(key)
    expect(answer.body.connection.modelDetails).toEqual({ large })
    // Every role reads it: it is no secret
    expect((await app.call(o.viewer, 'GET', connections(o.org.id))).body.items[0].modelDetails).toEqual({ large })
    const delivered = async () => (await rc('GET', 'ai-settings', ws.session)).body.connections[0]
    expect(await delivered()).toMatchObject({ slug: 'org-gateway', models: ['large', 'small'], modelDetails: { large } })

    // The same details in another order change nothing
    const same = await app.call(o.owner, 'PATCH', connections(o.org.id, id), { expectedVersion: 1, modelDetails: { large: Object.fromEntries(Object.entries(large).reverse()) } })
    expect([same.status, same.body.connection.version]).toEqual([200, 1])
    const priced = await app.call(o.admin, 'PATCH', connections(o.org.id, id), { expectedVersion: 1, modelDetails: { large, small: { inputPrice: 0.1, outputPrice: 0.4 } } })
    expect([priced.body.connection.version, priced.body.connection.modelDetails.small]).toEqual([2, { inputPrice: 0.1, outputPrice: 0.4 }])
    // A model taken off the list takes its details with it; what the body does not name stays
    const shorter = await app.call(o.owner, 'PATCH', connections(o.org.id, id), { expectedVersion: 2, models: ['small'], defaultModel: 'small' })
    expect(shorter.body.connection.modelDetails).toEqual({ small: { inputPrice: 0.1, outputPrice: 0.4 } })
    expect((await delivered()).modelDetails).toEqual({ small: { inputPrice: 0.1, outputPrice: 0.4 } })
    expect((await auditOf(o.org.id, 'ai_connection.updated')).map((r) => r.details.changed)).toEqual([['model_details'], ['models', 'default_model', 'model_details']])
    const nonsense = await app.call(o.owner, 'PATCH', connections(o.org.id, id), { expectedVersion: 3, modelDetails: { small: { inputPrice: -1 } } })
    expect(nonsense.status).toBe(400)

    // CTL-1: of a provider's own models only the prices of the organisation's contract are kept
    const own = await created(o.owner, o.org.id, { slug: 'provider', modelDetails: { 'deepseek-chat': { inputPrice: 5, contextWindow: 64_000, readsImages: true } } })
    handedOut.add(own.key)
    expect(own.answer.body.connection.modelDetails).toEqual({ 'deepseek-chat': { inputPrice: 5 } })
  })

  test('a stale expectedVersion answers 409 version_conflict with the current version and changes nothing, also when two writes race', async () => {
    const o = await newOrg()
    const { id } = await created(o.owner, o.org.id, { name: 'Race' })
    expect((await app.call(o.owner, 'PATCH', connections(o.org.id, id), { expectedVersion: 1, name: 'First' })).status).toBe(200)
    const stale = await app.call(o.admin, 'PATCH', connections(o.org.id, id), { expectedVersion: 1, name: 'Second' })
    expect(conflictOf(stale)).toEqual([409, 'conflict', 'version_conflict', 2])
    const [a, b] = await Promise.all([
      app.call(o.owner, 'PATCH', connections(o.org.id, id), { expectedVersion: 2, name: 'Owner wins?' }),
      app.call(o.admin, 'PATCH', connections(o.org.id, id), { expectedVersion: 2, name: 'Admin wins?' }),
    ])
    expect([a.status, b.status].sort()).toEqual([200, 409])
    const loser = a.status === 409 ? a : b
    const winner = a.status === 200 ? a : b
    expect(conflictOf(loser)).toEqual([409, 'conflict', 'version_conflict', 3])
    const [row] = (await w.t.admin`select name, version from org_ai_connections where id = ${id}`) as Array<{ name: string; version: number }>
    expect([row!.name, row!.version]).toEqual([winner.body.connection.name, 3])
    expect(await auditOf(o.org.id, 'ai_connection.updated')).toHaveLength(2)
  })

  test('rotating the key: a new last four, a new version, an audit row without either key', async () => {
    const o = await newOrg()
    const { id, key } = await created(o.owner, o.org.id)
    const next = guardedValue()
    const res = await app.call(o.admin, 'PUT', connections(o.org.id, id, true), { apiKey: next })
    expect([res.status, res.headers.get('cache-control'), res.body.connection.keyLast4, res.body.connection.version]).toEqual([200, 'no-store', next.slice(-4), 2])
    expect(res.text).not.toContain(next.slice(0, 12))
    const [row] = (await w.t.admin`select key_ciphertext from org_ai_connections where id = ${id}`) as Array<{ key_ciphertext: Uint8Array }>
    const plain = await w.t.db.withOrg(o.org.id, (tx) => w.deps.keys.decryptForOrg(tx, { label: AI_KEY_LABEL, id }, unpackEncrypted(bytes(row!.key_ciphertext))))
    expect(new TextDecoder().decode(plain)).toBe(next)
    expect(new TextDecoder().decode(plain)).not.toBe(key)
    expect((await auditOf(o.org.id, 'ai_connection.key_rotated')).map((r) => [r.actor_id, r.target_id, r.details])).toEqual([[o.admin.userId, id, { slug: res.body.connection.slug }]])
    expect((await app.call(o.owner, 'PUT', connections(o.org.id, id, true), { apiKey: 'has space in it' })).status).toBe(400)
    expect((await app.call(o.owner, 'PUT', connections(o.org.id, Bun.randomUUIDv7(), true), { apiKey: guardedValue() })).status).toBe(404)
  })

  test('deleting: 204, gone from the list, an audit row, a second delete 404', async () => {
    const o = await newOrg()
    const ws = await aWorkspace(o.org.id, o.owner)
    const { id } = await created(o.owner, o.org.id, { slug: 'bye', workspaceScope: 'selected', workspaceIds: [ws] })
    const res = await app.call(o.owner, 'DELETE', connections(o.org.id, id))
    expect(res.status).toBe(204)
    expect((await app.call(o.owner, 'GET', connections(o.org.id))).body.items).toEqual([])
    expect(((await w.t.admin`select count(*)::int as n from org_ai_connection_workspaces where connection_id = ${id}`) as Array<{ n: number }>)[0]!.n).toBe(0)
    expect((await auditOf(o.org.id, 'ai_connection.deleted')).map((r) => [r.actor_id, r.target_id, r.details])).toEqual([[o.owner.userId, id, { slug: 'bye' }]])
    expect((await app.call(o.owner, 'DELETE', connections(o.org.id, id))).status).toBe(404)
  })

  test("a workspace that is deleted leaves the scopes it was in (the rows go with it)", async () => {
    const o = await newOrg()
    const ws = await aWorkspace(o.org.id, o.owner)
    const { id } = await created(o.owner, o.org.id, { workspaceScope: 'selected', workspaceIds: [ws] })
    await w.t.admin`delete from workspaces where id = ${ws}`
    const list = await app.call(o.owner, 'GET', connections(o.org.id))
    expect(list.body.items.map((c: { id: string; workspaceIds: string[] }) => [c.id, c.workspaceIds])).toEqual([[id, []]])
  })
})

// ---- the last error a workspace reported ----

describe('the last error a workspace reported', () => {
  /** The organisation's AI settings version now (what a runner has applied after its next fetch). */
  const versionOf = async (orgId: string) => Number((((await w.t.admin`select version from org_ai_settings where org_id = ${orgId}`) as Array<{ version: number }>)[0]?.version ?? 0))
  const warning = (slug: string, errorCode: string, settingsVersion: number, at = new Date(w.clock.now).toISOString()) => ({
    id: crypto.randomUUID(),
    type: 'runner.warning',
    at,
    data: { code: 'org_ai_connection_error', connectionSlug: `org-${slug}`, errorCode, settingsVersion },
  })
  async function report(r: Running, ...events: Array<ReturnType<typeof warning>>): Promise<void> {
    const res = await rc('POST', 'events', r.session, { events })
    expect([res.status, res.body]).toEqual([200, { accepted: events.length, rejected: [] }])
  }
  async function lastErrorOf(who: Person, orgId: string, id: string): Promise<unknown> {
    const list = await app.call(who, 'GET', connections(orgId))
    expect(list.status).toBe(200)
    return list.body.items.find((c: { id: string }) => c.id === id)?.lastError
  }

  test("a runner's report about a shared connection: owners and admins see its code, time and workspace; editors and viewers null; no text kept", async () => {
    const o = await newOrg()
    const r = await runningWorkspace(o.org.id, o.owner)
    const { id, answer } = await created(o.owner, o.org.id, { slug: 'shared-openai', name: 'Shared OpenAI' })
    expect(answer.body.connection.lastError).toBeNull()
    const at = new Date(w.clock.now - 5_000).toISOString()
    await report(r, warning('shared-openai', 'invalid_api_key', await versionOf(o.org.id), at))
    const name = (((await w.t.admin`select name from workspaces where id = ${r.id}`) as Array<{ name: string }>)[0]!).name
    for (const who of [o.owner, o.admin]) expect(await lastErrorOf(who, o.org.id, id)).toEqual({ code: 'invalid_api_key', at, workspaceId: r.id, workspaceName: name })
    for (const who of [o.editor, o.viewer]) expect(await lastErrorOf(who, o.org.id, id)).toBeNull()
    // the event is kept as PLT-15 keeps every event (30 days), with codes only
    const [row] = (await w.t.admin`select payload from runner_events where workspace_id = ${r.id} and type = 'runner.warning'`) as Array<{ payload: { data: Record<string, unknown> } }>
    expect(Object.keys(row!.payload)).toEqual(['data'])
    expect(row!.payload.data).toEqual({ code: 'org_ai_connection_error', connectionSlug: 'org-shared-openai', errorCode: 'invalid_api_key', settingsVersion: await versionOf(o.org.id) })
    // a later error replaces it; an earlier one arriving late does not
    const later = new Date(w.clock.now - 1_000).toISOString()
    await report(r, warning('shared-openai', 'rate_limited', await versionOf(o.org.id), later), warning('shared-openai', 'billing_error', await versionOf(o.org.id), new Date(w.clock.now - 60_000).toISOString()))
    expect(await lastErrorOf(o.owner, o.org.id, id)).toMatchObject({ code: 'rate_limited', at: later })
    // a runner clock ahead of the platform: kept at the platform's now
    await report(r, warning('shared-openai', 'network_error', await versionOf(o.org.id), new Date(w.clock.now + 3_600_000).toISOString()))
    expect(await lastErrorOf(o.owner, o.org.id, id)).toMatchObject({ code: 'network_error', at: new Date(w.clock.now).toISOString() })
  })

  test("only a workspace in the connection's scope can report it; an unknown slug, another organisation's runner and other warnings change nothing", async () => {
    const o = await newOrg()
    const r1 = await runningWorkspace(o.org.id, o.owner)
    const r2 = await runningWorkspace(o.org.id, o.owner)
    const { id } = await created(o.owner, o.org.id, { slug: 'only-w1', workspaceScope: 'selected', workspaceIds: [r1.id] })
    const v = await versionOf(o.org.id)
    await report(r2, warning('only-w1', 'invalid_api_key', v))
    await report(r1, warning('no-such-connection', 'invalid_api_key', v))
    await report(r1, { id: crypto.randomUUID(), type: 'runner.warning', at: new Date(w.clock.now).toISOString(), data: { code: 'disk_low' } } as never)
    // B's runner names A's slug: B has no such connection, A's is untouched
    const rb = await runningWorkspace(B(), ctx.members.B.owner)
    await report(rb, warning('only-w1', 'invalid_api_key', 99))
    expect(await lastErrorOf(o.owner, o.org.id, id)).toBeNull()
    await report(r1, warning('only-w1', 'service_unavailable', v))
    expect(await lastErrorOf(o.owner, o.org.id, id)).toMatchObject({ code: 'service_unavailable', workspaceId: r1.id })
  })

  test('a new key clears it, and a report from a runner still on the settings before does not count', async () => {
    const o = await newOrg()
    const r = await runningWorkspace(o.org.id, o.owner)
    const { id } = await created(o.owner, o.org.id, { slug: 'rotating' })
    const before = await versionOf(o.org.id)
    // a runner on the version before the connection existed cannot report about it
    await report(r, warning('rotating', 'invalid_api_key', before - 1))
    expect(await lastErrorOf(o.owner, o.org.id, id)).toBeNull()
    await report(r, warning('rotating', 'invalid_api_key', before))
    expect(await lastErrorOf(o.owner, o.org.id, id)).toMatchObject({ code: 'invalid_api_key' })

    const newKey = guardedValue()
    handedOut.add(newKey)
    const rotated = await app.call(o.owner, 'PUT', connections(o.org.id, id, true), { apiKey: newKey })
    expect([rotated.status, rotated.body.connection.lastError]).toEqual([200, null])
    const after = await versionOf(o.org.id)
    expect(after).toBe(before + 1)
    w.clock.now += 1_000
    await report(r, warning('rotating', 'invalid_api_key', before))
    expect(await lastErrorOf(o.owner, o.org.id, id)).toBeNull()
    await report(r, warning('rotating', 'invalid_api_key', after))
    expect(await lastErrorOf(o.owner, o.org.id, id)).toMatchObject({ code: 'invalid_api_key' })
  })

  test('a rename keeps it; new models or a new address clear it; deleting the workspace keeps the error without its name', async () => {
    const o = await newOrg()
    const r = await runningWorkspace(o.org.id, o.owner)
    const { id } = await created(o.owner, o.org.id, { slug: 'editing', presetId: 'custom', providerType: 'pi_compat', baseUrl: 'https://llm.example.com/v1', models: ['llm-1'], defaultModel: undefined })
    await report(r, warning('editing', 'invalid_model', await versionOf(o.org.id)))
    const renamed = await app.call(o.owner, 'PATCH', connections(o.org.id, id), { expectedVersion: 1, name: 'Renamed' })
    expect([renamed.status, renamed.body.connection.lastError?.code]).toEqual([200, 'invalid_model'])
    const remodelled = await app.call(o.owner, 'PATCH', connections(o.org.id, id), { expectedVersion: 2, models: ['llm-2'] })
    expect([remodelled.status, remodelled.body.connection.lastError]).toEqual([200, null])
    w.clock.now += 1_000
    await report(r, warning('editing', 'network_error', await versionOf(o.org.id)))
    const moved = await app.call(o.owner, 'PATCH', connections(o.org.id, id), { expectedVersion: 3, baseUrl: 'https://llm2.example.com/v1' })
    expect([moved.status, moved.body.connection.lastError]).toEqual([200, null])

    w.clock.now += 1_000
    await report(r, warning('editing', 'network_error', await versionOf(o.org.id)))
    await w.t.admin`update workspaces set state = 'deleted', desired_state = 'deleted' where id = ${r.id}`
    expect(await lastErrorOf(o.owner, o.org.id, id)).toMatchObject({ code: 'network_error', workspaceId: r.id, workspaceName: null })
    await w.t.admin`delete from workspaces where id = ${r.id}`
    expect(await lastErrorOf(o.owner, o.org.id, id)).toMatchObject({ code: 'network_error', workspaceId: null, workspaceName: null })
  })

  describe('who is told that it stopped', () => {
    const DAY = 86_400_000
    /** The notices of the organisation, oldest first: who got one, and with what. */
    const told = async (orgId: string) =>
      (await w.t.admin`select user_id, payload from notifications where org_id = ${orgId} and type = 'ai.connection_failing' order by created_at, user_id`) as Array<{ user_id: string; payload: Record<string, unknown> }>
    const stops = async (orgId: string, who: Person) => (await told(orgId)).filter((n) => n.user_id === who.userId).map((n) => n.payload.stop)
    const emails = async (orgId: string) =>
      ((await w.t.admin`select to_address from email_outbox where org_id = ${orgId} and template = 'ai.connection_failing' order by to_address`) as Array<{ to_address: string }>).map((e) => e.to_address)

    test('the owner and the admin, in the app and by email; no editor, viewer or other organisation; nothing but the name and the reason', async () => {
      const o = await newOrg()
      const r = await runningWorkspace(o.org.id, o.owner)
      const { id } = await created(o.owner, o.org.id, { slug: 'told', name: 'Our Claude' })
      await report(r, warning('told', 'invalid_api_key', await versionOf(o.org.id)))
      const notices = await told(o.org.id)
      expect(new Set(notices.map((n) => n.user_id))).toEqual(new Set([o.owner.userId, o.admin.userId]))
      for (const { payload } of notices) expect(payload).toEqual({ connectionId: id, name: 'Our Claude', stop: 'key' })
      expect(await emails(o.org.id)).toEqual([o.owner.email, o.admin.email].map((e) => e.toLowerCase()).sort())
      expect(await told(B())).toEqual([])
    })

    test('only what lasts until a person does something: no rate limit, no outage, no network', async () => {
      const o = await newOrg()
      const r = await runningWorkspace(o.org.id, o.owner)
      await created(o.owner, o.org.id, { slug: 'passing' })
      const v = await versionOf(o.org.id)
      for (const code of ['rate_limited', 'service_error', 'service_unavailable', 'provider_error', 'network_error', 'proxy_error']) {
        w.clock.now += 1_000
        await report(r, warning('passing', code, v))
      }
      expect(await told(o.org.id)).toEqual([])
      for (const [code, stop] of [['billing_error', 'billing'], ['invalid_model', 'model'], ['data_policy_error', 'policy'], ['token_expired', 'key']] as const) {
        w.clock.now += 1_000
        await report(r, warning('passing', code, v))
        expect((await stops(o.org.id, o.owner)).at(-1)).toBe(stop)
      }
      expect(await stops(o.org.id, o.owner)).toEqual(['billing', 'model', 'policy', 'key'])
    })

    test('once a week while it goes on, from any workspace and in any batch; a limit in between that passes changes nothing', async () => {
      const o = await newOrg()
      const [r1, r2] = [await runningWorkspace(o.org.id, o.owner), await runningWorkspace(o.org.id, o.owner)]
      await created(o.owner, o.org.id, { slug: 'goes-on' })
      const v = await versionOf(o.org.id)
      // the session of a runner ends within a day, so the days are in the past
      const day = (n: number) => new Date(w.clock.now - (15 - n) * DAY).toISOString()
      // two workspaces at once
      await Promise.all([report(r1, warning('goes-on', 'invalid_api_key', v, day(0))), report(r2, warning('goes-on', 'invalid_api_key', v, day(0)))])
      expect(await stops(o.org.id, o.owner)).toEqual(['key'])
      // every day, twice in a batch, with another word for the same, and with a limit in between
      const seen: number[] = []
      for (let n = 1; n <= 15; n++) {
        await report(r1, warning('goes-on', 'rate_limited', v, day(n)), warning('goes-on', n % 2 ? 'invalid_api_key' : 'invalid_credentials', v, day(n)), warning('goes-on', 'invalid_api_key', v, day(n)))
        seen.push((await stops(o.org.id, o.owner)).length)
      }
      expect(seen).toEqual([1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 3, 3])
      expect(await stops(o.org.id, o.admin)).toEqual(['key', 'key', 'key'])
    })

    test('two reasons that take turns: each once a day at most', async () => {
      const o = await newOrg()
      const r = await runningWorkspace(o.org.id, o.owner)
      await created(o.owner, o.org.id, { slug: 'turns' })
      const v = await versionOf(o.org.id)
      for (let n = 0; n < 3; n++) {
        for (const code of ['billing_error', 'invalid_model']) {
          w.clock.now += 1_000
          await report(r, warning('turns', code, v))
        }
      }
      expect((await stops(o.org.id, o.owner)).sort()).toEqual(['billing', 'model'])
    })

    test('a new key that is refused too is told on the same day; a late report of the key before is not', async () => {
      const o = await newOrg()
      const r = await runningWorkspace(o.org.id, o.owner)
      const { id } = await created(o.owner, o.org.id, { slug: 'anew' })
      const before = await versionOf(o.org.id)
      await report(r, warning('anew', 'invalid_api_key', before))
      const newKey = guardedValue()
      handedOut.add(newKey)
      expect((await app.call(o.owner, 'PUT', connections(o.org.id, id, true), { apiKey: newKey })).status).toBe(200)
      w.clock.now += 1_000
      await report(r, warning('anew', 'invalid_api_key', before))
      expect(await stops(o.org.id, o.owner)).toEqual(['key'])
      await report(r, warning('anew', 'invalid_api_key', await versionOf(o.org.id)))
      expect(await stops(o.org.id, o.owner)).toEqual(['key', 'key'])
      expect(await stops(o.org.id, o.editor)).toEqual([])
    })
  })
})

// ---- the policy ----

describe('the policy', () => {
  const unmanaged = { allowedModels: null, allowedMcpServers: null, defaultPermissionMode: null, allowBypassPermissions: true, allowWorkspaceConnections: true, allowLookBack: true, defaultConnectionSlug: null }

  test('before it is saved: nothing managed, workspace connections allowed, version 0', async () => {
    const o = await newOrg()
    for (const who of [o.owner, o.viewer]) {
      const res = await app.call(who, 'GET', policyPath(o.org.id))
      expect([res.status, res.headers.get('cache-control'), res.body.policy]).toEqual([200, 'no-store', { ...unmanaged, version: 0, updatedAt: null }])
    }
  })

  test('PUT saves it whole (admins and owners), repeats in a list once, records what changed; the same policy again changes nothing', async () => {
    const o = await newOrg()
    // the first one is the default by itself (first-default.integration.ts), which is version 1
    await created(o.owner, o.org.id, { slug: 'first' })
    await created(o.owner, o.org.id, { slug: 'main' })
    const put = { expectedVersion: 0, allowedModels: ['deepseek-*', 'deepseek-*', 'gpt-4.1'], allowedMcpServers: ['github', 'url:https://mcp.example.com/*'], defaultPermissionMode: 'ask', allowBypassPermissions: false, allowWorkspaceConnections: false, allowLookBack: false, defaultConnectionSlug: 'main' }
    const res = await app.call(o.admin, 'PUT', policyPath(o.org.id), put)
    expect([res.status, res.headers.get('cache-control')]).toEqual([200, 'no-store'])
    expect(res.body.policy).toEqual({ ...put, expectedVersion: undefined, allowedModels: ['deepseek-*', 'gpt-4.1'], version: 2, updatedAt: new Date(w.clock.now).toISOString() })
    const again = await app.call(o.owner, 'PUT', policyPath(o.org.id), { ...put, expectedVersion: 2 })
    expect(again.body.policy.version).toBe(2)
    const back = await app.call(o.owner, 'PUT', policyPath(o.org.id), { ...unmanaged, expectedVersion: 2 })
    expect(back.body.policy).toMatchObject({ ...unmanaged, version: 3 })
    const rows = await auditOf(o.org.id, 'ai_policy.updated')
    expect(rows.map((r) => [r.actor_id, r.target_type, r.target_id, r.details])).toEqual([
      [o.owner.userId, 'organization', o.org.id, { changed: ['default_connection_slug'], default_connection_slug: 'first' }],
      [o.admin.userId, 'organization', o.org.id, {
        changed: ['allowed_models', 'allowed_mcp_servers', 'default_permission_mode', 'allow_bypass_permissions', 'allow_workspace_connections', 'allow_look_back', 'default_connection_slug'],
        allowed_models: ['deepseek-*', 'gpt-4.1'],
        allowed_mcp_servers: ['github', 'url:https://mcp.example.com/*'],
        default_permission_mode: 'ask',
        allow_bypass_permissions: false,
        allow_workspace_connections: false,
        allow_look_back: false,
        default_connection_slug: 'main',
      }],
      [o.owner.userId, 'organization', o.org.id, {
        changed: ['allowed_models', 'allowed_mcp_servers', 'default_permission_mode', 'allow_bypass_permissions', 'allow_workspace_connections', 'allow_look_back', 'default_connection_slug'],
        allowed_models: null,
        allowed_mcp_servers: null,
        default_permission_mode: null,
        allow_bypass_permissions: true,
        allow_workspace_connections: true,
        allow_look_back: true,
        default_connection_slug: null,
      }],
    ])
  })

  test('an empty list manages to none; a stale version is 409; an unknown default connection is 400; editors get 403', async () => {
    const o = await newOrg()
    const none = await app.call(o.owner, 'PUT', policyPath(o.org.id), { ...unmanaged, expectedVersion: 0, allowedModels: [], allowedMcpServers: [] })
    expect([none.body.policy.allowedModels, none.body.policy.allowedMcpServers, none.body.policy.version]).toEqual([[], [], 1])
    expect(conflictOf(await app.call(o.admin, 'PUT', policyPath(o.org.id), { ...unmanaged, expectedVersion: 0 }))).toEqual([409, 'conflict', 'version_conflict', 1])
    expect(issuesOf(await app.call(o.owner, 'PUT', policyPath(o.org.id), { ...unmanaged, expectedVersion: 1, defaultConnectionSlug: 'nothing-here' }))).toEqual([
      400,
      'validation_failed',
      ['body.defaultConnectionSlug web.settings.ai.defaultConnectionUnknown'],
    ])
    expect((await app.call(o.owner, 'PUT', policyPath(o.org.id), { ...unmanaged, expectedVersion: 1, defaultPermissionMode: 'yolo' })).status).toBe(400)
    expect((await app.call(o.owner, 'PUT', policyPath(o.org.id), { ...unmanaged, expectedVersion: 1, allowedModels: Array.from({ length: 101 }, (_, i) => `m${i}`) })).status).toBe(400)
    expect((await app.call(o.editor, 'PUT', policyPath(o.org.id), { ...unmanaged, expectedVersion: 1 })).status).toBe(403)
    expect((await app.call(o.owner, 'GET', policyPath(o.org.id))).body.policy.version).toBe(1)
  })

  test('the look back at chats (WIS-6): a form that does not know of it leaves it as it is, and a workspace hears of it only when it is off', async () => {
    const o = await newOrg()
    const r = await runningWorkspace(o.org.id, o.owner)
    const { allowLookBack: _, ...old } = unmanaged
    expect((await rc('GET', 'ai-settings', r.session)).body.policy).not.toHaveProperty('allowLookBack')
    await app.call(o.admin, 'PUT', policyPath(o.org.id), { ...unmanaged, expectedVersion: 0, allowLookBack: false })
    expect((await app.call(o.owner, 'PUT', policyPath(o.org.id), { ...old, expectedVersion: 1, defaultPermissionMode: 'ask' })).body.policy).toMatchObject({ allowLookBack: false, version: 2 })
    expect((await rc('GET', 'ai-settings', r.session)).body.policy).toMatchObject({ allowLookBack: false })
    await app.call(o.owner, 'PUT', policyPath(o.org.id), { ...unmanaged, expectedVersion: 2 })
    expect((await rc('GET', 'ai-settings', r.session)).body.policy).not.toHaveProperty('allowLookBack')
  })

  test('Bypass permissions forbidden: never the default beside it, a client that does not know the switch keeps it, and a runner hears it', async () => {
    const o = await newOrg()
    const r = await runningWorkspace(o.org.id, o.owner)
    const contradiction = ['body.defaultPermissionMode web.settings.ai.permissionModeForbidden']
    const { allowBypassPermissions: _, ...older } = unmanaged
    expect(issuesOf(await app.call(o.owner, 'PUT', policyPath(o.org.id), { ...unmanaged, expectedVersion: 0, allowBypassPermissions: false, defaultPermissionMode: 'allow-all' }))).toEqual([400, 'validation_failed', contradiction])
    expect((await app.call(o.owner, 'PUT', policyPath(o.org.id), { ...unmanaged, expectedVersion: 0, defaultPermissionMode: 'allow-all' })).body.policy).toMatchObject({ defaultPermissionMode: 'allow-all', allowBypassPermissions: true, version: 1 })
    expect((await rc('GET', 'ai-settings', r.session)).body.policy).toEqual({ defaultPermissionMode: 'allow-all', allowWorkspaceConnections: true })
    const before = (await rc('POST', 'heartbeat', r.session, heartbeat())).body.aiSettingsVersion

    expect((await app.call(o.admin, 'PUT', policyPath(o.org.id), { ...unmanaged, expectedVersion: 1, allowBypassPermissions: false, defaultPermissionMode: 'guarded' })).body.policy).toMatchObject({ allowBypassPermissions: false, version: 2 })
    // The runner hears of it at its next heartbeat
    expect((await rc('POST', 'heartbeat', r.session, heartbeat())).body.aiSettingsVersion).toBe(before + 1)
    expect((await rc('GET', 'ai-settings', r.session)).body.policy).toEqual({ defaultPermissionMode: 'guarded', allowBypassPermissions: false, allowWorkspaceConnections: true })
    // A client of before the switch existed: it stays off, and the level is refused as the default for it too
    expect((await app.call(o.owner, 'PUT', policyPath(o.org.id), { ...older, expectedVersion: 2, allowedModels: ['gpt-4.1*'] })).body.policy).toMatchObject({ allowBypassPermissions: false, allowedModels: ['gpt-4.1*'], version: 3 })
    expect(issuesOf(await app.call(o.owner, 'PUT', policyPath(o.org.id), { ...older, expectedVersion: 3, defaultPermissionMode: 'allow-all' }))).toEqual([400, 'validation_failed', contradiction])
  })

  test('deleting the default connection clears the default and raises the policy version', async () => {
    const o = await newOrg()
    const { id } = await created(o.owner, o.org.id, { slug: 'default-one' })
    await created(o.owner, o.org.id, { slug: 'other-one' })
    expect((await app.call(o.owner, 'PUT', policyPath(o.org.id), { ...unmanaged, expectedVersion: 0, defaultConnectionSlug: 'default-one' })).status).toBe(200)
    expect((await app.call(o.owner, 'DELETE', connections(o.org.id, id))).status).toBe(204)
    expect((await app.call(o.owner, 'GET', policyPath(o.org.id))).body.policy).toMatchObject({ defaultConnectionSlug: null, version: 3 })
  })
})

// ---- the runner's answer ----

describe("the runner's ai-settings", () => {
  test('the connections of its workspace with their keys, org- slugs, the managed policy, the heartbeat version; delivered once per version', async () => {
    const owner = ctx.members.A.owner
    const w1 = await runningWorkspace(A(), owner)
    const w2 = await runningWorkspace(A(), owner)

    // Nothing yet: version 0, no connection, nothing managed; no key handed out, so no audit row.
    const empty = await rc('GET', 'ai-settings', w1.session)
    expect([empty.status, empty.headers.get('cache-control'), empty.body]).toEqual([200, 'no-store', { version: 0, connections: [], policy: { allowWorkspaceConnections: true } }])
    expect((await rc('POST', 'heartbeat', w1.session, heartbeat())).body.aiSettingsVersion).toBe(0)
    expect(await auditOf(A(), 'ai_connection.delivered')).toEqual([])

    const everyone = await created(owner, A(), { slug: 'everyone', name: 'Everyone' })
    const only1 = await created(owner, A(), { slug: 'only-one', name: 'Only W1', presetId: 'custom', providerType: 'pi_compat', baseUrl: 'https://llm.example.com/v1', models: ['llm-1'], defaultModel: undefined, workspaceScope: 'selected', workspaceIds: [w1.id] })
    handedOut.add(everyone.key)
    handedOut.add(only1.key)
    const put = await app.call(owner, 'PUT', policyPath(A()), { expectedVersion: 0, allowedModels: ['deepseek-*'], allowedMcpServers: null, defaultPermissionMode: 'safe', allowWorkspaceConnections: false, defaultConnectionSlug: 'only-one' })
    expect(put.status).toBe(200)

    const okBefore = deliveries('ok')
    const one = await rc('GET', 'ai-settings', w1.session)
    expect([one.status, one.headers.get('cache-control')]).toEqual([200, 'no-store'])
    expect(one.body).toEqual({
      version: 3,
      connections: [
        { slug: 'org-everyone', name: 'Everyone', providerType: 'pi', presetId: 'deepseek', models: ['deepseek-chat', 'deepseek-reasoner'], defaultModel: 'deepseek-chat', apiKey: everyone.key },
        { slug: 'org-only-one', name: 'Only W1', providerType: 'pi_compat', presetId: 'custom', baseUrl: 'https://llm.example.com/v1', models: ['llm-1'], apiKey: only1.key },
      ],
      policy: { allowedModels: ['deepseek-*'], defaultPermissionMode: 'safe', allowWorkspaceConnections: false, defaultConnectionSlug: 'org-only-one' },
    })
    expect(deliveries('ok')).toBe(okBefore + 1)
    expect((await rc('POST', 'heartbeat', w1.session, heartbeat())).body.aiSettingsVersion).toBe(3)
    // W2 is not in the second connection's scope, so the default it names is not W2's either.
    const two = await rc('GET', 'ai-settings', w2.session)
    expect(two.body.connections.map((c: { slug: string }) => c.slug)).toEqual(['org-everyone'])
    expect(two.body.policy).toEqual({ allowedModels: ['deepseek-*'], defaultPermissionMode: 'safe', allowWorkspaceConnections: false })
    expect(two.text).not.toContain(only1.key)

    // Two more calls at this version: still one row for W1's runner; W2's runner has its own.
    await rc('GET', 'ai-settings', w1.session)
    await Promise.all([rc('GET', 'ai-settings', w1.session), rc('GET', 'ai-settings', w1.session)])
    const delivered = await auditOf(A(), 'ai_connection.delivered')
    expect(delivered.map((r) => [r.actor_type, r.actor_id, r.target_type, r.target_id, r.details])).toEqual([
      ['runner', w1.instanceId, 'workspace', w1.id, { runner_instance_id: w1.instanceId, version: 3, connection_ids: [everyone.id, only1.id], count: 2 }],
      ['runner', w2.instanceId, 'workspace', w2.id, { runner_instance_id: w2.instanceId, version: 3, connection_ids: [everyone.id], count: 1 }],
    ])

    // A rotated key: a new version (also in the heartbeat answer), the new key, one more row.
    w.clock.now += 1000
    const rotated = guardedValue()
    handedOut.add(rotated)
    expect((await app.call(owner, 'PUT', connections(A(), everyone.id, true), { apiKey: rotated })).status).toBe(200)
    expect((await rc('POST', 'heartbeat', w2.session, heartbeat())).body.aiSettingsVersion).toBe(4)
    const after = await rc('GET', 'ai-settings', w2.session)
    expect([after.body.version, after.body.connections[0].apiKey]).toEqual([4, rotated])
    expect(await auditOf(A(), 'ai_connection.delivered')).toHaveLength(3)

    // Taking W1 out of the scope takes the connection and the default away from it.
    expect((await app.call(owner, 'PATCH', connections(A(), only1.id), { expectedVersion: 1, workspaceIds: [w2.id] })).status).toBe(200)
    const moved = await rc('GET', 'ai-settings', w1.session)
    expect([moved.body.version, moved.body.connections.map((c: { slug: string }) => c.slug), moved.body.policy.defaultConnectionSlug]).toEqual([5, ['org-everyone'], undefined])
    expect((await rc('GET', 'ai-settings', w2.session)).body.policy.defaultConnectionSlug).toBe('org-only-one')

    // No key in an audit row of the organisation, nor in the delivery log line.
    const audit = (await w.t.admin`select details::text as t from audit_events where org_id = ${A()}`) as Array<{ t: string }>
    for (const key of [everyone.key, only1.key, rotated]) expect(audit.some((r) => r.t.includes(key))).toBe(false)
    const logs = extraApps
      .flatMap((a) => a.lines)
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((l) => l.event === 'org_ai_settings_delivered' && l.workspace_id === w1.id)
    expect(logs.map((l) => [l.org_id, l.runner_instance_id, l.settings_version, l.connections])).toEqual([
      [A(), w1.instanceId, 0, 0],
      [A(), w1.instanceId, 3, 2],
      [A(), w1.instanceId, 3, 2],
      [A(), w1.instanceId, 3, 2],
      [A(), w1.instanceId, 3, 2],
      [A(), w1.instanceId, 5, 1],
    ])
  })

  test(`an answer with ${AI_CONNECTIONS_PER_ORG} connections takes under 50 ms at the 95th percentile (40 fetches)`, async () => {
    const o = await newOrg()
    const service = new AiSettingsService({ keys: w.deps.keys, audit: w.deps.auditSink, now: () => w.clock.now, env: 'test' })
    const actor = { userId: o.owner.userId, requestId: 'p95', ip: '127.0.0.1', userAgent: null }
    for (let i = 0; i < AI_CONNECTIONS_PER_ORG; i++) {
      const b = body({ slug: `p-${i}` })
      handedOut.add(b.apiKey as string)
      await w.t.db.withOrg(o.org.id, (tx) => service.create(tx, actor, b as never), { userId: o.owner.userId })
    }
    const ws = await runningWorkspace(o.org.id, o.owner)
    // The first fetch writes the delivery audit row; the timed ones are the runner's refetches
    const first = await rc('GET', 'ai-settings', ws.session)
    expect([first.status, first.body.connections.length]).toEqual([200, AI_CONNECTIONS_PER_ORG])
    const times: number[] = []
    for (let i = 0; i < 40; i++) {
      const started = performance.now()
      const res = await rc('GET', 'ai-settings', ws.session)
      times.push(performance.now() - started)
      expect(res.status).toBe(200)
    }
    times.sort((a, b) => a - b)
    const at = (q: number) => times[Math.ceil(q * times.length) - 1]!
    console.log(`[web-17] runner ai-settings with ${AI_CONNECTIONS_PER_ORG} connections: p50 ${at(0.5).toFixed(1)} ms, p95 ${at(0.95).toFixed(1)} ms, max ${times.at(-1)!.toFixed(1)} ms over ${times.length} fetches`)
    expect(at(0.95)).toBeLessThan(50)
  })

  test("another organisation's runner gets its own settings, never these; no credential or a user's session is 401", async () => {
    const owner = ctx.members.A.owner
    const a = await runningWorkspace(A(), owner)
    const b = await runningWorkspace(B(), ctx.members.B.owner)
    const mine = await created(owner, A(), { slug: `iso-${++n}` })
    handedOut.add(mine.key)
    const theirs = await rc('GET', 'ai-settings', b.session)
    expect([theirs.status, theirs.body.version, theirs.body.connections]).toEqual([200, 0, []])
    expect(theirs.text).not.toContain(mine.key)
    expect((await rc('GET', 'ai-settings', a.session)).body.connections.map((c: { slug: string }) => c.slug)).toContain(`org-${mine.answer.body.connection.slug}`)
    expect((await rc('GET', 'ai-settings', null)).status).toBe(401)
    expect((await rc('GET', 'ai-settings', 'not-a-token')).status).toBe(401)
    // The internal route is not on the public listener.
    expect((await app.call(owner, 'GET', '/internal/v1/runner/ai-settings')).status).toBe(404)
  })
})

describe("Cowork's chat", () => {
  const models = (who: Person, orgId: string) => app.call(who, 'GET', `/api/v1/orgs/${orgId}/ai/cowork/models`)
  /** Runs with the provider's answer made up, so that nothing leaves the test. The keys and hosts it was asked with come back too. */
  async function withProvider<T>(answer: () => Response | Promise<Response>, run: () => Promise<T>): Promise<{ out: T; asked: { host: string; key: string }[] }> {
    const asked: { host: string; key: string }[] = []
    const before = globalThis.fetch
    globalThis.fetch = Object.assign(async (input: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
      asked.push({ host: new URL(input instanceof Request ? input.url : input).host, key: headers.get('authorization')?.replace('Bearer ', '') ?? '' })
      return answer()
    }, { preconnect: before.preconnect }) as typeof fetch
    try {
      return { out: await run(), asked }
    } finally {
      globalThis.fetch = before
    }
  }
  async function say(who: Person, orgId: string, answer: () => Response, message: Record<string, unknown> = { message: 'hello', turns: [] }) {
    const { out: res, asked } = await withProvider(answer, () => app.call(who, 'POST', `/api/v1/orgs/${orgId}/ai/cowork`, message))
    return { status: res.status, events: res.text.split('\n').filter(Boolean).map((line) => JSON.parse(line)), asked }
  }
  const chunk = (choice: object, usage?: object) => `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'deepseek-chat', choices: [{ index: 0, ...choice }], ...(usage && { usage }) })}\n\n`
  const spoken = (finish = 'stop') => () => new Response(
    chunk({ delta: { role: 'assistant', content: 'Good ' } }) + chunk({ delta: { content: 'day' } }) + chunk({ delta: {}, finish_reason: finish }, { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 }) + 'data: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } },
  )
  /** What the organisation's usage counts for the chat. It is written after the answer, so the last amount is waited for. */
  async function counted(orgId: string, rows: number) {
    for (let i = 0; i < 50; i++) {
      const found = await w.t.admin`select meter, quantity::int as quantity, dimensions->>'model' as model from usage_events where org_id = ${orgId} and source = 'cowork' order by meter` as { meter: string; quantity: number; model: string }[]
      if (found.length >= rows) return found.map((r) => [r.meter, r.quantity, r.model])
      await Bun.sleep(20)
    }
    return []
  }

  test('says who answers: nobody, a workspace for an address only a workspace reaches, or the platform by itself', async () => {
    const o = await newOrg()
    expect((await models(o.editor, o.org.id)).body).toEqual({ models: [], defaultModel: null, answers: 'nowhere' })
    expect((await say(o.editor, o.org.id, spoken())).events).toEqual([{ error: 'no_model' }])

    // A connection for one workspace of somebody else is not one for this person
    const ws = await aWorkspace(o.org.id, o.owner)
    await created(o.admin, o.org.id, { workspaceScope: 'selected', workspaceIds: [ws] })
    expect((await models(o.editor, o.org.id)).body.answers).toBe('nowhere')
    expect((await models(o.owner, o.org.id)).body.answers).toBe('nowhere')
    // … but it is one for whoever has it as their private workspace
    await w.t.admin`insert into workspace_events (id, org_id, workspace_id, from_state, to_state, reason, actor_type, actor_id, at) values (${Bun.randomUUIDv7()}, ${o.org.id}, ${ws}, null, 'stopped', 'cowork_personal', 'user', ${o.owner.userId}, ${new Date(w.clock.now)})`
    await w.t.admin`insert into workspace_access (org_id, workspace_id, user_id, role, added_by) values (${o.org.id}, ${ws}, ${o.owner.userId}, 'owner', ${o.owner.userId}) on conflict do nothing`
    expect((await models(o.owner, o.org.id)).body.answers).toBe('workspace')
    expect((await models(o.editor, o.org.id)).body.answers).toBe('nowhere')

    // The organisation's own address: a workspace asks it, the platform never does
    await created(o.admin, o.org.id, { presetId: 'custom', providerType: 'pi_compat', baseUrl: 'https://models.acme.test/v1', models: ['own-1'], defaultModel: 'own-1' })
    expect((await models(o.editor, o.org.id)).body).toEqual({ models: [], defaultModel: null, answers: 'workspace' })
    const refused = await say(o.editor, o.org.id, spoken())
    expect([refused.status, refused.events, refused.asked]).toEqual([200, [{ error: 'workspace' }], []])

    // A provider the platform knows answers here, whichever it is
    await created(o.admin, o.org.id, { presetId: 'anthropic', providerType: 'anthropic', models: ['claude-sonnet-4-6'], defaultModel: 'claude-sonnet-4-6' })
    expect((await models(o.editor, o.org.id)).body).toEqual({ models: ['claude-sonnet-4-6'], defaultModel: 'claude-sonnet-4-6', answers: 'here' })
    expect((await models(o.viewer, o.org.id)).status).toBe(403)
  })

  test("an answer goes to the provider's own address with the connection's key, counts its tokens, and says when it is not whole", async () => {
    const o = await newOrg()
    const connection = await created(o.admin, o.org.id)
    const said = await say(o.editor, o.org.id, spoken())
    expect([said.status, said.events]).toEqual([200, [{ model: 'deepseek-chat' }, { text: 'Good ' }, { text: 'day' }, { done: true, scope: null }]])
    expect(said.asked).toEqual([{ host: 'api.deepseek.com', key: connection.key }])
    expect(await counted(o.org.id, 2)).toEqual([['ai.tokens.input', 12, 'deepseek-chat'], ['ai.tokens.output', 3, 'deepseek-chat']])

    const cut = await say(o.editor, o.org.id, spoken('length'))
    expect(cut.events.at(-1)).toEqual({ done: true, scope: null, cut: true })
    expect((await say(o.editor, o.org.id, () => Response.json({ error: { message: 'Authentication Fails' } }, { status: 401 }))).events).toEqual([{ model: 'deepseek-chat' }, { error: 'credentials' }])
    // A model that the connection does not list is not asked for
    const other = await say(o.editor, o.org.id, spoken(), { message: 'hello', turns: [], modelId: 'gpt-9' })
    expect([other.events, other.asked]).toEqual([[{ error: 'no_model' }], []])
  })

  describe('the check of a key (QAL-1)', () => {
    const check = async (who: Person, orgId: string, connectionId: string, answer: () => Response | Promise<Response> = spoken()) => {
      const { out, asked } = await withProvider(answer, () => app.call(who, 'POST', `/api/v1/orgs/${orgId}/ai-connections/${connectionId}/check`))
      return { status: out.status, body: out.body, text: out.text, headers: out.headers, asked }
    }
    const refuses = (status: number, message: string) => () => Response.json({ error: { message } }, { status })

    test('asks the provider one question with the key, says that it works, and counts what it cost', async () => {
      const o = await newOrg()
      const made = await created(o.admin, o.org.id)
      const said = await check(o.admin, o.org.id, made.id)
      expect([said.status, said.body]).toEqual([200, { result: 'works', model: 'deepseek-chat' }])
      expect(said.headers.get('cache-control')).toBe('no-store')
      expect(said.asked).toEqual([{ host: 'api.deepseek.com', key: made.key }])
      expect(await counted(o.org.id, 2)).toEqual([['ai.tokens.input', 12, 'deepseek-chat'], ['ai.tokens.output', 3, 'deepseek-chat']])
    })

    test('says what is wrong: the key, the credit, the limit, the model, or that nobody answered; never the words of the provider', async () => {
      const o = await newOrg()
      const made = await created(o.admin, o.org.id)
      const cases: [() => Response | Promise<Response>, string][] = [
        [refuses(401, `Authentication Fails, your api key: ${made.key} is invalid`), 'credentials'],
        [refuses(403, 'Forbidden'), 'credentials'],
        [refuses(402, 'Insufficient Balance'), 'balance'],
        [refuses(429, 'Rate limit reached'), 'limited'],
        [refuses(404, 'The model deepseek-chat does not exist'), 'model'],
        [refuses(500, 'Internal error'), 'no_answer'],
        [() => Promise.reject(new TypeError('connect ECONNREFUSED')), 'no_answer'],
      ]
      for (const [answer, result] of cases) {
        const said = await check(o.owner, o.org.id, made.id, answer)
        expect([said.status, said.body]).toEqual([200, { result, model: 'deepseek-chat' }])
        expect(said.text).not.toContain(made.key)
      }
    }, 60_000)

    test('nobody is asked where only a workspace reaches the address, and none of the models that the organisation does not allow', async () => {
      const o = await newOrg()
      const own = await created(o.admin, o.org.id, { presetId: 'custom', providerType: 'pi_compat', baseUrl: 'https://models.acme.test/v1', models: ['own-1'], defaultModel: 'own-1' })
      const there = await check(o.admin, o.org.id, own.id)
      expect([there.status, there.body, there.asked]).toEqual([200, { result: 'not_tried', model: null }, []])

      const made = await created(o.admin, o.org.id)
      const { policy } = (await app.call(o.owner, 'GET', `/api/v1/orgs/${o.org.id}/ai-policy`)).body
      const put = await app.call(o.owner, 'PUT', `/api/v1/orgs/${o.org.id}/ai-policy`, {
        expectedVersion: policy.version, allowedModels: ['claude-*'], allowedMcpServers: null, defaultPermissionMode: null, allowWorkspaceConnections: true, defaultConnectionSlug: policy.defaultConnectionSlug,
      })
      expect(put.status).toBe(200)
      const barred = await check(o.admin, o.org.id, made.id)
      expect([barred.body, barred.asked]).toEqual([{ result: 'not_tried', model: null }, []])
    })

    test('a connection for chosen workspaces is checked too; an editor, a viewer, another organisation and a deleted one are refused before anybody is asked', async () => {
      const o = await newOrg()
      const ws = await aWorkspace(o.org.id, o.owner)
      const made = await created(o.admin, o.org.id, { workspaceScope: 'selected', workspaceIds: [ws] })
      expect((await check(o.admin, o.org.id, made.id)).body.result).toBe('works')
      for (const who of [o.editor, o.viewer]) {
        const refused = await check(who, o.org.id, made.id)
        expect([refused.status, refused.asked]).toEqual([403, []])
      }
      const other = await newOrg()
      for (const orgId of [o.org.id, other.org.id]) {
        const refused = await check(other.owner, orgId, made.id)
        expect([refused.status, refused.asked]).toEqual([404, []])
      }
      expect((await app.call(o.owner, 'DELETE', `/api/v1/orgs/${o.org.id}/ai-connections/${made.id}`)).status).toBe(204)
      expect((await check(o.admin, o.org.id, made.id)).status).toBe(404)
    })

    test('it changes nothing: the version, the last error and the audit stay; the eleventh in a minute is refused', async () => {
      const o = await newOrg()
      const made = await created(o.admin, o.org.id)
      const before = (await app.call(o.admin, 'GET', `/api/v1/orgs/${o.org.id}/ai-connections`)).body.items
      const audits = async () => ((await w.t.admin`select count(*)::int as n from audit_events where org_id = ${o.org.id}`) as { n: number }[])[0]!.n
      const audited = await audits()
      for (let i = 0; i < 10; i++) expect((await check(o.owner, o.org.id, made.id, refuses(401, 'no'))).status).toBe(200)
      const last = await check(o.owner, o.org.id, made.id)
      expect([last.status, last.asked]).toEqual([429, []])
      expect((await app.call(o.admin, 'GET', `/api/v1/orgs/${o.org.id}/ai-connections`)).body.items).toEqual(before)
      expect(await audits()).toBe(audited)
    })
  })
})
