/**
 * WEB-16's hosted source sign-in and source list against PostgreSQL, with PLT-07's fake runner provider (whose runner
 * the test plays through PLT-15's internal routes with a real session token) and PLT-15's `createFakeRunnerCalls` for
 * the runner's RPC side:
 *
 * - the runner's record (`POST /internal/v1/runner/source-sign-ins`): stored by the hash of the state only; 401 without
 *   a credential, 400 for a raw state, an unknown field and an `expiresAt` in the past or more than 10 minutes ahead,
 *   403 for a person not on the workspace, 409 for a state recorded already, 429 past 20 pending a workspace;
 * - the hosted callback (`GET /api/v1/oauth/source-callback`): `ok` (the code reaches that runner once, as the person,
 *   with the audit row), the same link again `expired`, another person of the organisation `wrong_account` (the code
 *   never used), a viewer `forbidden`, no session `signed_out`, the provider's refusal `denied`, a failed workspace
 *   `workspace_unavailable`, a runner that does not answer `error`; `no-store` and `no-referrer` on every answer; 30 a
 *   minute a person;
 * - isolation: B's owner opening A's link gets `wrong_account` without A's slug or workspace, and A's log gets no row;
 * - the source list (`GET /api/v1/orgs/:orgId/workspaces/:workspaceId/sources`): the runner's list for the owner, an
 *   editor and a viewer, 403 for a member who was not added, 404 for another organisation, `workspace_stopped`
 *   without starting it, 503 for an answer with a URL in it or a runner that does not answer;
 * - `source_sign_ins.sweep`.
 *
 * No code, state or provider description reaches a log line, a metric or an audit row. Run by `bun run test:platform`
 * with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { SOURCE_SIGN_INS_PENDING_PER_WORKSPACE } from '@nexgile/platform-client/internal'
import { createAuditSink } from '../src/audit/sink.ts'
import { dbAuthorizer } from '../src/authz/authorize.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { JobRegistry } from '../src/jobs/registry.ts'
import { RunnerCallError } from '../src/modules/runners/call-runner.ts'
import { runnerBusyFrom } from '../src/modules/runners/heartbeat.ts'
import { createRunnerServices, type RunnerServices } from '../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { registerSourceSignInJobs, SIGN_IN_SWEEP_JOB } from '../src/modules/source-sign-ins/jobs.ts'
import { sweepSignIns } from '../src/modules/source-sign-ins/store.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from './helpers/fake-runner-calls.ts'
import { orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

const b64 = (s: string) => createHash('sha256').update(s).digest('base64url')
/** Values no log line, metric or audit row may carry. */
const CODE = 'provider-code-never-in-logs'
const DESCRIPTION = 'provider-description-never-in-logs'
const STATE_PREFIX = 'engine-state-never-in-logs'

let w: OrgsWorld
let ctx: TwoOrgContext
let fake: FakeRunnerProvider
let runners: RunnerServices
let runner: FakeRunnerCalls
let app: WorldApp
let cfg: PlatformConfig
let metrics: ReturnType<typeof createHttpMetrics>
let captured: ReturnType<typeof createCapturingLogger>
let n = 0
const A = () => ctx.orgA.id
const B = () => ctx.orgB.id
const extraApps: WorldApp[] = []
const states: string[] = []
const newState = () => {
  const s = `${STATE_PREFIX}-${++n}-${crypto.randomUUID()}`
  states.push(s)
  return s
}

function newApp(over: Parameters<OrgsWorld['app']>[0] = {}): WorldApp {
  const a = w.app({ ...over, config: { runners: cfg.runners, ...over.config }, deps: { runners, metrics, authorizer: dbAuthorizer(w.t.db), runnerCalls: { ...runner.deps, openConnections: () => 0, close: () => {} }, ...over.deps } })
  extraApps.push(a)
  return a
}

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'ssi')
  const base = testConfig()
  cfg = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }
  captured = createCapturingLogger({ env: 'test', version: 'test' })
  metrics = createHttpMetrics()
  fake = new FakeRunnerProvider({ registers: true })
  runner = createFakeRunnerCalls()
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
    const audit = (await w.t.admin`select details::text as t from audit_events`) as Array<{ t: string }>
    for (const r of audit) texts.push(r.t)
    const leaks = texts.filter((t) => t.includes(CODE) || t.includes(DESCRIPTION) || t.includes(STATE_PREFIX))
    await w.close()
    expect(leaks).toEqual([])
  }
})

beforeEach(() => {
  if (!w) return
  // A new minute: every rate limit window of the previous test is over
  w.clock.now += 61_000
  runner.calls.length = 0
  runner.onCall('oauth:completeHosted', (args) => ({ ok: true, sourceSlug: (args[0] as { flowId: string }).flowId.replace(/^flow-/, '') || 'fake-docs' }))
})

// ---- helpers ----

async function repositories(orgId: string): Promise<string[]> {
  const inst = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  const k = ++n
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${String(35_000_000 + k)}, ${`ssi-${k}`}, 'organization', 'selected', ${now}, ${now})`
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${inst}, 'github', ${String(36_000_000 + k)}, ${`ssi-${k}/repo`}, 'main', true,
      ${`http://127.0.0.1:4110/ssi-${k}/repo`}, ${`http://127.0.0.1:4110/ssi-${k}/repo.git`}, ${now})`
  return [id]
}

async function settle(id: string, orgId: string): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const r = await runners.reconciler!.reconcileOne(orgId, id)
    if (r === 'settled' || r === 'gone') return
    w.clock.now += 1000
  }
}

async function rc(method: 'GET' | 'POST', route: string, token: string | null, body?: unknown): Promise<Answer> {
  const headers: Record<string, string> = {}
  if (token !== null) headers.authorization = `Bearer ${token}`
  if (body !== undefined) headers['content-type'] = 'application/json'
  const res = await app.request(`/internal/v1/runner/${route}`, { listener: 'internal', method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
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
}

/** A workspace of `orgId` owned by `owner`, its runner registered (a session token), `running`. */
async function runningWorkspace(orgId = A(), owner: Person = orgId === A() ? ctx.members.A.owner : ctx.members.B.owner): Promise<Running> {
  const res = await newApp().call(owner, 'POST', `/api/v1/orgs/${orgId}/workspaces`, { name: `ssi-${++n}`, repositoryIds: await repositories(orgId) })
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
  await settle(id, orgId)
  const [row] = (await w.t.admin`select state from workspaces where id = ${id}`) as Array<{ state: string }>
  expect(row?.state).toBe('running')
  return { id, orgId, session: reg.body.sessionToken as string }
}

async function grant(ws: Pick<Running, 'id' | 'orgId'>, person: Person, role: 'editor' | 'viewer'): Promise<void> {
  await w.t.admin`
    insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at)
    values (${ws.id}, ${ws.orgId}, ${person.userId}, ${role}, ${null}, ${new Date(w.clock.now)})
    on conflict (workspace_id, user_id) do update set role = excluded.role`
}

const expiresIn = (seconds: number) => new Date(w.clock.now + seconds * 1000).toISOString()

/** The runner's record of a sign-in `who` started for `slug`, with a new state; answers the state. */
async function recorded(ws: Running, who: Person, slug = 'fake-docs'): Promise<{ state: string; flowId: string }> {
  const state = newState()
  const flowId = `flow-${slug}`
  const res = await rc('POST', 'source-sign-ins', ws.session, { stateHash: b64(state), flowId, sourceSlug: slug, userId: who.userId, expiresAt: expiresIn(300) })
  expect([res.status, res.body]).toEqual([201, { recorded: true }])
  return { state, flowId }
}

const callback = (who: Person | null, query: Record<string, string>, via: WorldApp = app) => via.call(who, 'GET', `/api/v1/oauth/source-callback?${new URLSearchParams(query)}`)

/** The `/oauth/done` query of a callback's answer. */
function doneOf(res: Answer): Record<string, string> {
  expect(res.status).toBe(303)
  const location = res.headers.get('location') ?? ''
  expect(location.startsWith('/oauth/done?')).toBe(true)
  expect(res.headers.get('cache-control')).toBe('no-store')
  expect(res.headers.get('referrer-policy')).toBe('no-referrer')
  return Object.fromEntries(new URL(location, 'http://x').searchParams)
}

async function auditRows(action: string, targetId: string): Promise<Array<Record<string, any>>> {
  return (await w.t.admin`select org_id, actor_type, actor_id, target_type, target_id, outcome, details from audit_events where action = ${action} and target_id = ${targetId} order by occurred_at, seq`) as Array<Record<string, any>>
}

async function signInRow(state: string): Promise<Record<string, any> | undefined> {
  const [r] = (await w.t.admin`select org_id, workspace_id, user_id, flow_id, source_slug, created_at, expires_at, consumed_at from source_sign_ins where state_hash = ${createHash('sha256').update(state).digest()}`) as Array<Record<string, any>>
  return r
}

const counter = (result: string) => {
  const line = metrics.registry.render().split('\n').find((l) => l.startsWith(`source_sign_ins_total{result="${result}"}`))
  return line ? Number(line.split(' ').at(-1)) : 0
}

// ---- the runner's record ----

describe("the runner's record", () => {
  test('stores the hash of the state, the flow, the source and the person, for at most 10 minutes', async () => {
    const ws = await runningWorkspace()
    const state = newState()
    const res = await rc('POST', 'source-sign-ins', ws.session, { stateHash: b64(state), flowId: 'flow-1', sourceSlug: 'fake-docs', userId: ctx.members.A.owner.userId, expiresAt: expiresIn(600) })
    expect([res.status, res.body]).toEqual([201, { recorded: true }])
    const row = await signInRow(state)
    expect(row).toMatchObject({ org_id: A(), workspace_id: ws.id, user_id: ctx.members.A.owner.userId, flow_id: 'flow-1', source_slug: 'fake-docs', consumed_at: null })
    expect(new Date(row!.expires_at).getTime()).toBe(w.clock.now + 600_000)
    // 20 s past 10 minutes (the runner's clock ahead of ours) is taken, and cut to 10 minutes
    const late = newState()
    expect((await rc('POST', 'source-sign-ins', ws.session, { stateHash: b64(late), flowId: 'flow-2', sourceSlug: 'fake-docs', userId: ctx.members.A.owner.userId, expiresAt: expiresIn(620) })).status).toBe(201)
    expect(new Date((await signInRow(late))!.expires_at).getTime()).toBe(w.clock.now + 600_000)
    // The raw state is nowhere in the table
    const raw = (await w.t.admin`select count(*)::int as n from source_sign_ins where encode(state_hash, 'escape') like ${`%${STATE_PREFIX}%`}`) as Array<{ n: number }>
    expect(raw[0]!.n).toBe(0)
  })

  test('refusals: no credential, a raw state, an unknown field, a bad expiry, a person not on the workspace, a state recorded already', async () => {
    const ws = await runningWorkspace()
    const body = (over: Record<string, unknown> = {}) => ({ stateHash: b64(newState()), flowId: 'flow-r', sourceSlug: 'fake-docs', userId: ctx.members.A.owner.userId, expiresAt: expiresIn(300), ...over })
    expect((await rc('POST', 'source-sign-ins', null, body())).status).toBe(401)
    const raw = await rc('POST', 'source-sign-ins', ws.session, body({ stateHash: 'a-raw-state' }))
    expect([raw.status, raw.body.error?.code]).toEqual([400, 'validation_failed'])
    const extra = await rc('POST', 'source-sign-ins', ws.session, { ...body(), state: 'x' })
    expect([extra.status, extra.body.error?.details?.[0]?.path]).toEqual([400, 'body.state'])
    for (const expiresAt of [expiresIn(-1), expiresIn(0), expiresIn(631)]) {
      const r = await rc('POST', 'source-sign-ins', ws.session, body({ expiresAt }))
      expect([expiresAt, r.status, r.body.error?.details?.[0]?.path]).toEqual([expiresAt, 400, 'body.expiresAt'])
    }
    // An organisation member who was not added to the workspace, and someone of another organisation
    for (const who of [ctx.members.A.editor, ctx.members.B.owner]) {
      const r = await rc('POST', 'source-sign-ins', ws.session, body({ userId: who.userId }))
      expect([r.status, r.body.error?.code]).toEqual([403, 'forbidden'])
    }
    const once = body()
    expect((await rc('POST', 'source-sign-ins', ws.session, once)).status).toBe(201)
    const again = await rc('POST', 'source-sign-ins', ws.session, { ...once, flowId: 'flow-other' })
    expect([again.status, again.body.error?.details?.reason]).toEqual([409, 'sign_in_exists'])
    expect((await signInRow(states.at(-1)!))?.flow_id).toBe('flow-r')
  })

  test('at most 20 pending a workspace: the 21st is 429; used and expired ones do not count', async () => {
    const ws = await runningWorkspace()
    const record = (expiresAt = expiresIn(300)) => rc('POST', 'source-sign-ins', ws.session, { stateHash: b64(newState()), flowId: 'flow-p', sourceSlug: 'fake-docs', userId: ctx.members.A.owner.userId, expiresAt })
    for (let i = 0; i < SOURCE_SIGN_INS_PENDING_PER_WORKSPACE; i++) expect((await record()).status).toBe(201)
    const over = await record()
    expect([over.status, over.body.error?.details?.reason, over.headers.get('retry-after')]).toEqual([429, 'too_many_pending', '60'])
    // Another workspace has its own 20
    const other = await runningWorkspace()
    expect((await rc('POST', 'source-sign-ins', other.session, { stateHash: b64(newState()), flowId: 'flow-p', sourceSlug: 'fake-docs', userId: ctx.members.A.owner.userId, expiresAt: expiresIn(300) })).status).toBe(201)
    // One used and one past its time free two places
    await w.t.admin`update source_sign_ins set consumed_at = ${new Date(w.clock.now)} where state_hash = (select state_hash from source_sign_ins where workspace_id = ${ws.id} and consumed_at is null limit 1)`
    await w.t.admin`update source_sign_ins set expires_at = ${new Date(w.clock.now - 1)} where state_hash = (select state_hash from source_sign_ins where workspace_id = ${ws.id} and consumed_at is null and expires_at > ${new Date(w.clock.now)} limit 1)`
    expect((await record()).status).toBe(201)
    expect((await record()).status).toBe(201)
    expect((await record()).status).toBe(429)
  })
})

// ---- the hosted callback ----

describe('the hosted callback', () => {
  test('ok: the code reaches the runner that recorded it, once, as the person; the audit row; the same link again is expired', async () => {
    const ws = await runningWorkspace()
    await grant(ws, ctx.members.A.editor, 'editor')
    const { state, flowId } = await recorded(ws, ctx.members.A.editor, 'fake-docs')
    const okBefore = counter('ok')
    const done = doneOf(await callback(ctx.members.A.editor, { code: CODE, state, scope: 'openid', session_state: 'x' }))
    expect(done).toEqual({ result: 'ok', source: 'fake-docs' })
    expect(counter('ok')).toBe(okBefore + 1)
    expect(runner.calls).toHaveLength(1)
    expect(runner.calls[0]).toMatchObject({
      target: { orgId: A(), workspaceId: ws.id },
      service: 'source-oauth',
      channel: 'oauth:completeHosted',
      args: [{ flowId, state, code: CODE }],
      actingFor: { userId: ctx.members.A.editor.userId },
      wake: false,
      timeoutMs: 30_000,
    })
    expect((await signInRow(state))?.consumed_at).not.toBeNull()
    const rows = await auditRows('source.signed_in', ws.id)
    expect(rows).toEqual([
      { org_id: A(), actor_type: 'user', actor_id: ctx.members.A.editor.userId, target_type: 'workspace', target_id: ws.id, outcome: 'success', details: { source_slug: 'fake-docs', result: 'ok' } },
    ])
    // Replayed: expired, and the runner is not called again
    expect(doneOf(await callback(ctx.members.A.editor, { code: CODE, state }))).toEqual({ result: 'expired' })
    expect(runner.calls).toHaveLength(1)
  })

  test('wrong_account: another person of the organisation never gets the code used, and the link is spent', async () => {
    const ws = await runningWorkspace()
    await grant(ws, ctx.members.A.editor, 'editor')
    await grant(ws, ctx.members.A.admin, 'editor')
    const { state } = await recorded(ws, ctx.members.A.editor)
    expect(doneOf(await callback(ctx.members.A.admin, { code: CODE, state }))).toEqual({ result: 'wrong_account' })
    expect(runner.calls).toEqual([])
    const denied = await auditRows('authz.denied', ws.id)
    expect(denied.map((r) => [r.org_id, r.actor_id, r.outcome, r.details])).toEqual([[A(), ctx.members.A.admin.userId, 'denied', { action: 'workspace.connect', reason: 'not_sign_in_starter' }]])
    expect(await auditRows('source.signed_in', ws.id)).toEqual([])
    // The person who started it now gets expired: start again
    expect(doneOf(await callback(ctx.members.A.editor, { code: CODE, state }))).toEqual({ result: 'expired' })
    expect(runner.calls).toEqual([])
  })

  test('forbidden: a viewer, and an editor removed from the workspace since the start', async () => {
    const ws = await runningWorkspace()
    await grant(ws, ctx.members.A.viewer, 'viewer')
    const viewer = await recorded(ws, ctx.members.A.viewer)
    expect(doneOf(await callback(ctx.members.A.viewer, { code: CODE, state: viewer.state }))).toEqual({ result: 'forbidden' })
    await grant(ws, ctx.members.A.editor, 'editor')
    const editor = await recorded(ws, ctx.members.A.editor)
    await w.t.admin`delete from workspace_access where workspace_id = ${ws.id} and user_id = ${ctx.members.A.editor.userId}`
    expect(doneOf(await callback(ctx.members.A.editor, { code: CODE, state: editor.state }))).toEqual({ result: 'forbidden' })
    expect(runner.calls).toEqual([])
    const denied = await auditRows('authz.denied', ws.id)
    expect(denied.map((r) => [r.actor_id, r.details.reason])).toEqual([
      [ctx.members.A.viewer.userId, 'workspace_viewer'],
      [ctx.members.A.editor.userId, 'resource'],
    ])
  })

  test('signed_out: no session, or one that is refused (cleared); nothing is looked up, so the link still works for its person', async () => {
    const ws = await runningWorkspace()
    const { state } = await recorded(ws, ctx.members.A.owner)
    const signedOutBefore = counter('signed_out')
    expect(doneOf(await callback(null, { code: CODE, state }))).toEqual({ result: 'signed_out' })
    // A session cookie the service refuses (here malformed; revoked and expired ones go the same way) is cleared.
    const [name] = ctx.members.A.owner.cookie.split('=')
    const refused = await app.call(null, 'GET', `/api/v1/oauth/source-callback?${new URLSearchParams({ code: CODE, state })}`, undefined, { cookie: `${name}=not-a-session` })
    expect(doneOf(refused)).toEqual({ result: 'signed_out' })
    expect(refused.headers.get('set-cookie')).toContain(`${name}=;`)
    expect(counter('signed_out') - signedOutBefore).toBe(2)
    expect((await signInRow(state))?.consumed_at).toBeNull()
    expect(doneOf(await callback(ctx.members.A.owner, { code: CODE, state }))).toEqual({ result: 'ok', source: 'fake-docs' })
  })

  test("denied: the provider's error goes to the runner instead of a code; its description goes nowhere", async () => {
    const ws = await runningWorkspace()
    const { state, flowId } = await recorded(ws, ctx.members.A.owner, 'fake-mail')
    runner.onCall('oauth:completeHosted', () => ({ ok: false, reason: 'denied', sourceSlug: 'fake-mail', providerError: 'access_denied' }))
    expect(doneOf(await callback(ctx.members.A.owner, { error: 'access_denied', error_description: DESCRIPTION, state }))).toEqual({ result: 'denied', source: 'fake-mail' })
    expect(runner.calls[0]!.args).toEqual([{ flowId, state, error: 'access_denied' }])
    const rows = await auditRows('source.signed_in', ws.id)
    expect(rows.map((r) => [r.outcome, r.details])).toEqual([['failure', { source_slug: 'fake-mail', result: 'denied', provider_error: 'access_denied' }]])
  })

  test('error and workspace_unavailable: a runner that does not answer, a failed exchange, a failed workspace', async () => {
    const ws = await runningWorkspace()
    runner.onCall('oauth:completeHosted', () => {
      throw new RunnerCallError('timeout', 'no answer')
    })
    expect(doneOf(await callback(ctx.members.A.owner, { code: CODE, state: (await recorded(ws, ctx.members.A.owner)).state }))).toEqual({ result: 'error', source: 'fake-docs' })
    runner.onCall('oauth:completeHosted', () => ({ ok: false, reason: 'token_exchange_failed', sourceSlug: 'fake-docs', providerError: 'invalid_grant' }))
    expect(doneOf(await callback(ctx.members.A.owner, { code: CODE, state: (await recorded(ws, ctx.members.A.owner)).state }))).toEqual({ result: 'error', source: 'fake-docs' })
    // A workspace that failed is not started by a platform call: the person is told it is unavailable
    const { state } = await recorded(ws, ctx.members.A.owner)
    await w.t.admin`update workspaces set state = 'failed' where id = ${ws.id}`
    expect(doneOf(await callback(ctx.members.A.owner, { code: CODE, state }))).toEqual({ result: 'workspace_unavailable', source: 'fake-docs' })
    expect(runner.calls).toHaveLength(2)
    const results = (await auditRows('source.signed_in', ws.id)).map((r) => [r.outcome, r.details.result, r.details.provider_error ?? null])
    expect(results).toEqual([
      ['failure', 'error', null],
      ['failure', 'error', 'invalid_grant'],
      ['failure', 'workspace_unavailable', null],
    ])
  })

  test("isolation: B's owner opening A's link gets wrong_account, without A's slug or workspace, and A's log gets no row", async () => {
    const ws = await runningWorkspace()
    const { state } = await recorded(ws, ctx.members.A.owner, 'a-private-source')
    const res = await callback(ctx.members.B.owner, { code: CODE, state })
    expect(doneOf(res)).toEqual({ result: 'wrong_account' })
    expect(`${res.text} ${res.headers.get('location')}`).not.toMatch(new RegExp(`${ws.id}|a-private-source|${A()}`))
    expect(runner.calls).toEqual([])
    const inA = (await w.t.admin`select count(*)::int as n from audit_events where org_id = ${A()} and actor_id = ${ctx.members.B.owner.userId}`) as Array<{ n: number }>
    expect(inA[0]!.n).toBe(0)
    const platform = (await w.t.admin`select target_type, target_id, details from audit_events where org_id is null and action = 'authz.denied' and actor_id = ${ctx.members.B.owner.userId} and details->>'reason' = 'not_sign_in_starter'`) as Array<Record<string, any>>
    expect(platform.map((r) => [r.target_type, r.target_id])).toEqual([['organization', A()]])
  })

  test('30 callbacks a minute a person: the 31st is 429', async () => {
    const person = ctx.members.B.editor
    for (let i = 0; i < 30; i++) expect(doneOf(await callback(person, { code: CODE, state: newState() })).result).toBe('expired')
    const over = await callback(person, { code: CODE, state: newState() })
    expect([over.status, over.body.error?.code]).toEqual([429, 'rate_limited'])
  })
})

// ---- the source list ----

describe('the source list', () => {
  const SOURCES = [
    { slug: 'fake-docs', name: 'Docs', type: 'mcp', enabled: true, connectionStatus: 'connected' },
    { slug: 'notes', name: 'Notes', type: 'local', enabled: false },
  ]
  const list = (who: Person, ws: Pick<Running, 'id' | 'orgId'>, orgId = ws.orgId) => app.call(who, 'GET', `/api/v1/orgs/${orgId}/workspaces/${ws.id}/sources`)

  test("the runner's list for the owner, an editor and a viewer (as the person, never waking the workspace)", async () => {
    const ws = await runningWorkspace()
    await grant(ws, ctx.members.A.editor, 'editor')
    await grant(ws, ctx.members.A.viewer, 'viewer')
    runner.onCall('cloud-workspace:list-sources', () => ({ sources: SOURCES }))
    for (const who of [ctx.members.A.owner, ctx.members.A.editor, ctx.members.A.viewer]) {
      const res = await list(who, ws)
      expect([res.status, res.body]).toEqual([200, { sources: SOURCES }])
    }
    expect(runner.calls.map((c) => [c.service, c.channel, c.args, c.actingFor, c.wake, c.timeoutMs])).toEqual(
      [ctx.members.A.owner, ctx.members.A.editor, ctx.members.A.viewer].map((p) => ['source-oauth', 'cloud-workspace:list-sources', [], { userId: p.userId }, false, 10_000]),
    )
  })

  test('403 for a member who was not added, 404 for another organisation and for mixed ids', async () => {
    const ws = await runningWorkspace()
    runner.onCall('cloud-workspace:list-sources', () => ({ sources: SOURCES }))
    expect((await list(ctx.members.A.admin, ws)).status).toBe(403)
    expect((await list(ctx.members.B.owner, ws)).status).toBe(404)
    expect((await list(ctx.members.B.owner, ws, B())).status).toBe(404)
    expect(runner.calls).toEqual([])
  })

  test('a stopped workspace answers workspace_stopped and stays stopped', async () => {
    const ws = await runningWorkspace()
    await w.t.admin`update workspaces set state = 'stopped', desired_state = 'stopped' where id = ${ws.id}`
    const res = await list(ctx.members.A.owner, ws)
    expect([res.status, res.body]).toEqual([200, { sources: null, reason: 'workspace_stopped' }])
    expect(runner.calls).toEqual([])
    const [row] = (await w.t.admin`select state, desired_state from workspaces where id = ${ws.id}`) as Array<{ state: string; desired_state: string }>
    expect(row).toEqual({ state: 'stopped', desired_state: 'stopped' })
  })

  test('503 for an answer that carries a URL, header or credential, and for a runner that does not answer', async () => {
    const ws = await runningWorkspace()
    runner.onCall('cloud-workspace:list-sources', () => ({ sources: [{ ...SOURCES[0], url: 'https://mcp.example.com/mcp?token=abc' }] }))
    const leaky = await list(ctx.members.A.owner, ws)
    expect([leaky.status, leaky.body.error?.code, leaky.body.error?.details?.reason]).toEqual([503, 'unavailable', 'runner_answer_invalid'])
    expect(leaky.text).not.toContain('mcp.example.com')
    runner.onCall('cloud-workspace:list-sources', () => {
      throw new RunnerCallError('timeout', 'no answer')
    })
    const slow = await list(ctx.members.A.owner, ws)
    expect([slow.status, slow.body.error?.details?.reason]).toEqual([503, 'runner_timeout'])
  })
})

// ---- the sweep ----

test('source_sign_ins.sweep deletes rows a day after they expired, used or not, and keeps the rest', async () => {
  const ws = await runningWorkspace()
  const fresh = await recorded(ws, ctx.members.A.owner)
  const old = await recorded(ws, ctx.members.A.owner)
  const oldUsed = await recorded(ws, ctx.members.A.owner)
  const recent = await recorded(ws, ctx.members.A.owner)
  const dayAgo = new Date(w.clock.now - 86_400_000 - 1000)
  await w.t.admin`update source_sign_ins set expires_at = ${dayAgo} where state_hash in (${createHash('sha256').update(old.state).digest()}, ${createHash('sha256').update(oldUsed.state).digest()})`
  await w.t.admin`update source_sign_ins set consumed_at = ${dayAgo} where state_hash = ${createHash('sha256').update(oldUsed.state).digest()}`
  await w.t.admin`update source_sign_ins set expires_at = ${new Date(w.clock.now - 3_600_000)} where state_hash = ${createHash('sha256').update(recent.state).digest()}`
  const registry = new JobRegistry()
  registerSourceSignInJobs(registry)
  expect(registry.has(SIGN_IN_SWEEP_JOB)).toBe(true)
  const deleted = await w.t.db.system('source_sign_ins.sweep', (tx) => sweepSignIns(tx, new Date(w.clock.now)))
  expect(deleted).toBeGreaterThanOrEqual(2)
  expect(await signInRow(old.state)).toBeUndefined()
  expect(await signInRow(oldUsed.state)).toBeUndefined()
  expect(await signInRow(recent.state)).toBeDefined()
  expect(await signInRow(fresh.state)).toBeDefined()
  // Twice is fine
  await w.t.db.system('source_sign_ins.sweep', (tx) => sweepSignIns(tx, new Date(w.clock.now)))
  expect(await signInRow(fresh.state)).toBeDefined()
})
