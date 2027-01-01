/**
 * ACC-5 (#636) on PostgreSQL: Nexgile's own model for the Specs agent (docs/adr/0018-hosted-default-model.md,
 * docs/cloud/organisation-ai.md "Nexgile's model"), offered to an organisation when platform-api has the platform's key
 * and the rollout flag `specs.hosted_model` is on for it.
 *
 * - Settings > AI's routes: every member reads, only owners change (admin, editor, viewer 403; another organisation
 *   404; signed out 401); 404 while it is not offered; a malformed body 400; `ai_hosted_model.updated` once per real
 *   change, never for a repeat; the answer never holds the key.
 * - Readiness (ACC-2): not offered (no key, the flag off, the flag taken back): as before; in use with no default
 *   connection; turned off by an owner (`hostedModel: 'turned_off'`); the organisation's default connection wins, and
 *   deleting it brings Nexgile's model back; an allowed-models policy that leaves out its models makes it not in use,
 *   one that lets one through narrows the models.
 * - PLT-15's runner answer: the connection `org-platform-default` with the platform's key for a Specs agent workspace
 *   only (never an interactive one), with the models the policy allows, the fake model's address in tests; the
 *   delivery audit row says `hosted_model` and holds no key; the heartbeat of an agent workspace raises the AI settings
 *   version when the flag, the owners' switch or the models change (and only then), and `hosted_delivered` holds a
 *   fingerprint, never the key; the reserved slug `platform-default` 400.
 * - Agent jobs on it: Draft with no shared connection queues, the runner request names `org-platform-default`, the job
 *   succeeds with its suggestions and the `specs.agent_jobs` usage row; the hosted daily cap (2 USD here) refuses the
 *   third concurrent job with `specs.agent.daily_cost` where a shared connection's 25 USD would not; the plan's monthly
 *   AI cost (`ai.cost_estimate_microusd.monthly`, counted from the runner's `platform` usage events) refuses a job.
 * - Ask the agent on it: the turn's request names `org-platform-default` and no model of a shared connection; its
 *   daily cap is the hosted one.
 *
 * The platform's key is a guarded value: the world's close() fails the file when it is in a log line, an answer of
 * the public API, a job payload or an audit row. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { SentAgentChatMessage } from '@nexgile/platform-client'
import type { RunnerHeartbeat } from '@nexgile/platform-client/internal'
import type { SpecAgentChatEvent, SpecAgentChatRequest } from '@nexgile/shared/specs/agent-chat-runner'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { createAuditSink } from '../src/audit/sink.ts'
import { testConfig, type HostedModelConfig, type PlatformConfig, type SpecsAgentConfig } from '../src/config.ts'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { hostedFingerprint } from '../src/modules/ai-settings/hosted-model.ts'
import { runnerBusyFrom } from '../src/modules/runners/heartbeat.ts'
import { createRunnerServices, type RunnerServices } from '../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { usageRunnerEventSink } from '../src/modules/usage/sinks.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { WebSocketRouteRegistry } from '../src/server.ts'
import { agentChatEnvOf, configureAgentChat } from '../src/specs/agent-chat/env.ts'
import type { AgentChatEnv } from '../src/specs/agent-chat/service.ts'
import { agentChatTurns, agentChatTurnsIdle, type AgentChatTurnsDeps } from '../src/specs/agent-chat/turns.ts'
import { agentJobWaitsIdle, registerAgentJobJobs } from '../src/specs/agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../src/specs/agent-jobs/env.ts'
import { cancelAgentJobWith, configureAgentJobs, DISPATCH_JOB, type AgentJobsEnv } from '../src/specs/agent-jobs/service.ts'
import { readJob } from '../src/specs/agent-jobs/store.ts'
import { startCollab, type CollabService } from '../src/specs/collab/index.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../src/specs/store.ts'
import { setDefaultAiConnection, shareAiConnection } from './helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from './helpers/fake-runner-calls.ts'
import { guardedValue } from './helpers/secret-guard.ts'
import { addMember, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

const FIXTURES = join(import.meta.dir, '../../../packages/spec-model/src/__tests__/fixtures')
const DRAFT_REPLY = readFileSync(join(FIXTURES, 'requirements-draft-reply.txt'), 'utf8')
const ONE_LINE = '# Requirements Document: Session timeout\n'
const ENGINE_WS = 'engine-ws-acc5'
const HOSTED_SLUG = 'org-platform-default'
const FLAG = 'specs.hosted_model'

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let api: WorldApp
/** The same world without the platform's key: nothing is offered. */
let keyless: WorldApp
let flags: FlagService
const source = staticFlagSource()
const hostedKey = guardedValue()
const hosted: HostedModelConfig = { apiKey: hostedKey, models: ['claude-opus-5-5', 'claude-haiku-5-5'], dailyCostUsd: 2.5, fakeUrl: 'http://fake-llm.test:4120/v1' }
let cfg: PlatformConfig
let metrics: ReturnType<typeof createHttpMetrics>
let fake: FakeRunnerProvider
/** PLT-07's services with a provider whose runners register (the delivery tests play the runner). */
let registering: RunnerServices
/** PLT-07's services of the dispatcher (the project's agent workspace). */
let agentRunners: RunnerServices
let runner: FakeRunnerCalls
let collab: CollabService
let jobsEnv: AgentJobsEnv
let chatEnv: AgentChatEnv
let queue: JobQueue
let sctx: SpecsContext
let n = 0
const apps: WorldApp[] = []
const registry = new JobRegistry()
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const agentCfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 25, orgConcurrentJobs: 10, personJobsPerHour: 1000, mcpUrl: 'http://localhost:8080/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 60_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 1000, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }

/** What the fake runner answers each `specs:runAgentJob` with (null: no answer, the job keeps running). */
let jobScript: (req: SpecAgentJobRequest) => Partial<SpecAgentJobResult> | null = () => null
const jobRequests: SpecAgentJobRequest[] = []
const chatRequests: SpecAgentChatRequest[] = []

async function allow(orgIds: string[] | null): Promise<void> {
  if (orgIds === null) source.rows.delete(FLAG)
  else source.rows.set(FLAG, { enabled: true, allowOrgs: orgIds })
  await flags.refresh()
}

function freshApp(o: { hostedModel?: HostedModelConfig | null; runners?: RunnerServices } = {}): WorldApp {
  const a = w.app({
    config: { hostedModel: o.hostedModel === undefined ? hosted : o.hostedModel, runners: cfg.runners, specsAgent: agentCfg },
    deps: { flags, metrics, ...(o.runners ? { runners: o.runners } : {}) },
  })
  apps.push(a)
  return a
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'hm')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  const base = testConfig()
  cfg = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }
  metrics = createHttpMetrics()
  flags = new FlagService({ env: 'test', source, logger: w.deps.logger, refreshMs: 3_600_000 })
  await allow([A])
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS }, now: () => w.clock.now }

  fake = new FakeRunnerProvider({ registers: true })
  registering = createRunnerServices({
    config: cfg,
    db: w.t.db,
    logger: w.deps.logger,
    metrics,
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    keys: w.deps.keys,
    now: () => w.clock.now,
    provider: fake,
    inProcess: false,
    activity: { openConnections: async () => 0, runnerBusy: runnerBusyFrom(w.t.db, () => w.clock.now) },
  })
  api = freshApp({ runners: registering })
  keyless = freshApp({ hostedModel: null })

  // The dispatcher's machinery, as jobs.integration.ts builds it
  collab = await startCollab({
    db: w.t.db,
    config: { ...api.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300 },
    logger: w.deps.logger,
    authenticator: api.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:runAgentJob', (args) => {
    const req = args[1] as SpecAgentJobRequest
    jobRequests.push(req)
    const sessionId = `session-${jobRequests.length}`
    const out = jobScript(req)
    if (out) {
      const result: SpecAgentJobResult = { jobId: req.jobId, sessionId, ok: true, usage: { model: 'claude-opus-5-5', inputTokens: 1200, outputTokens: 800, costUsd: 0.0123 }, ...out }
      setTimeout(() => runner.push('specs:agentJobFinished', [ENGINE_WS, result]), 5)
    }
    return { sessionId, ...(req.mcp ? { toolsReachable: true } : {}) }
  })
  runner.onCall('specs:cancelAgentJob', () => ({ stopped: true }))
  runner.onCall('specs:agentChatSend', (args) => {
    const req = args[1] as SpecAgentChatRequest
    chatRequests.push(req)
    let seq = 0
    const push = (event: Omit<SpecAgentChatEvent, 'chatId' | 'messageId' | 'seq'>) => void runner.push('specs:agentChatEvent', [ENGINE_WS, { chatId: req.chatId, messageId: req.messageId, seq: ++seq, ...event }])
    setTimeout(() => push({ kind: 'done', text: 'The answer.', usage: { inputTokens: 100, outputTokens: 20, costUsd: 0.002, model: 'claude-opus-5-5', toolCalls: 0 }, toolsUnreachable: !req.mcp } as never), 5)
    return { sessionId: `chat-session-${chatRequests.length}`, continued: false, toolsReachable: Boolean(req.mcp) }
  })
  agentRunners = createRunnerServices({
    config: w.config,
    db: w.t.db,
    logger: w.deps.logger,
    metrics: w.deps.metrics,
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    keys: w.deps.keys,
    now: () => w.clock.now,
    provider: new FakeRunnerProvider(),
    inProcess: false,
  })
  jobsEnv = {
    ...agentJobsEnvOf(api.deps),
    config: agentCfg,
    flagEnabled: () => true,
    runnerCalls: runner.deps,
    runners: agentRunners,
    waitPollMs: 25,
    flagPollMs: 100,
  }
  configureAgentJobs(jobsEnv)
  registerAgentJobJobs(registry)
  queue = createJobQueue(w.t.db)

  const turnDeps: AgentChatTurnsDeps = {
    runnerCalls: runner.deps,
    runners: {
      async createAgentWorkspace(input) {
        return { id: await agentWorkspace(input.specProjectId) } as Awaited<ReturnType<AgentChatTurnsDeps['runners']['createAgentWorkspace']>>
      },
      async setAgentWorkspaceRepositories() {
        return { added: [], removed: [] }
      },
    },
    toolFlag: () => false,
    mcpUrl: 'http://runner-reachable.test:4100/mcp',
    flushMs: 50,
    statusPollMs: 200,
    flagPollMs: 200,
    graceMs: 30_000,
  }
  const turns = agentChatTurns(turnDeps)
  chatEnv = { ...agentChatEnvOf(api.deps), config: agentCfg, now: () => Date.now(), flagEnabled: () => true, startTurn: (t) => turns.start(chatEnv, t), stopTurn: (t) => turns.stop(chatEnv, t) }
  configureAgentChat(chatEnv)
}, 120_000)

afterAll(async () => {
  await agentChatTurnsIdle()
  configureAgentChat(null)
  configureAgentJobs(null)
  await agentJobWaitsIdle()
  await collab?.close()
  await agentRunners?.close()
  await registering?.close()
  fake?.close()
  await flags?.stop()
  if (w) {
    // The platform's key is in no log line, metric, audit row, job payload or usage row (the world adds answers).
    const logs = [...w.lines, ...apps.flatMap((a) => a.lines), metrics.registry.render()].join('\n')
    const rows = ((await w.t.admin`
      select details::text as t from audit_events
      union all select payload::text from jobs
      union all select dimensions::text from usage_events
      union all select coalesce(hosted_delivered, '') from org_ai_settings`) as Array<{ t: string }>).map((r) => r.t).join('\n')
    await w.close()
    expect(logs.includes(hostedKey)).toBe(false)
    expect(rows.includes(hostedKey)).toBe(false)
  }
}, 60_000)

// Each test starts a minute later, so the per-minute limits of one test do not reach the next.
beforeEach(() => {
  if (w) w.clock.now += 61_000
})

// ---- helpers ----

const hostedPath = (orgId = A) => `/api/v1/orgs/${orgId}/ai-hosted-model`
const readinessPath = (projectId: string, orgId = A) => `/api/v1/orgs/${orgId}/spec-projects/${projectId}/agent-readiness`

async function auditOf(orgId: string, action: string): Promise<Array<Record<string, any>>> {
  return (await w.t.admin`select actor_type, actor_id, target_type, target_id, outcome, details from audit_events where org_id = ${orgId} and action = ${action} order by occurred_at, seq`) as Array<Record<string, any>>
}

/** A new project of `orgId`, with A's editor and viewer as project members when it is A's. */
async function newProject(orgId = A, owner: Person = P.owner): Promise<string> {
  const k = ++n
  const actor = { userId: owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    orgId,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: `Hosted ${k}`, key: `HM${k}`, description: 'ACC-5', visibility: 'private' })
      if (orgId === A) {
        await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
        await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
      }
      return project.id
    },
    { userId: owner.userId },
  )
}

async function newSpec(projectId: string): Promise<{ specId: string; docId: string }> {
  const actor = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createSpec(tx, sctx, actor, projectId, { name: `Hosted spec ${++n}`, type: 'feature', markdown: { requirements: ONE_LINE } })
      return { specId: made.spec.id, docId: made.documents.find((d) => d.kind === 'requirements')!.id }
    },
    { userId: P.owner.userId },
  )
}

/** The project's agent workspace, as PLT-07's createAgentWorkspace makes it (for chats). */
async function agentWorkspace(projectId: string): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, provider)
    values (${id}, ${A}, ${`hm-agent-${id.slice(-6)}`}, ${P.owner.userId}, 'specs_agent', ${projectId}, 'running', 'running', 'fake')`
  await w.t.admin`update spec_projects set agent_workspace_id = ${id} where id = ${projectId}`
  return id
}

const readiness = async (projectId: string, who: Person = P.editor, app: WorldApp = api) => {
  const res = await app.call(who, 'GET', readinessPath(projectId))
  expect(res.status).toBe(200)
  return res.body.readiness ?? res.body
}

async function rc(method: 'GET' | 'POST', route: string, token: string | null, payload?: unknown): Promise<Answer> {
  const headers: Record<string, string> = {}
  if (token !== null) headers.authorization = `Bearer ${token}`
  if (payload !== undefined) headers['content-type'] = 'application/json'
  const res = await api.request(`/internal/v1/runner/${route}`, { listener: 'internal', method, headers, ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}) })
  const text = await res.text()
  let parsed: any = {}
  try {
    parsed = text ? JSON.parse(text) : {}
  } catch {
    parsed = {}
  }
  return { status: res.status, body: parsed, text, headers: res.headers }
}

async function repositories(orgId: string): Promise<string[]> {
  const inst = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  const k = ++n
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${String(47_000_000 + k)}, ${`hm-${k}`}, 'organization', 'selected', ${now}, ${now})`
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${inst}, 'github', ${String(48_000_000 + k)}, ${`hm-${k}/repo`}, 'main', true,
      ${`http://127.0.0.1:4110/hm-${k}/repo`}, ${`http://127.0.0.1:4110/hm-${k}/repo.git`}, ${now})`
  return [id]
}

interface Running {
  id: string
  session: string
  instanceId: string
}

/** A workspace of A with a registered runner; `agent`: made the agent workspace of a new project. */
async function runningWorkspace(agent: boolean): Promise<Running> {
  const res = await api.call(P.owner, 'POST', `/api/v1/orgs/${A}/workspaces`, { name: `hm-${++n}`, repositoryIds: await repositories(A) })
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  const id = res.body.workspace.id as string
  for (let i = 0; i < 10; i++) {
    await registering.reconciler!.reconcileOne(A, id)
    if (fake.activeRunnerOf(id)?.phase === 'running') break
    w.clock.now += 1000
  }
  await registering.reconciler!.reconcileOne(A, id)
  const reg = await rc('POST', 'register', fake.bootstrapTokenOf(id), { runnerVersion: '1.4.0-test', protocolVersion: 1 })
  if (reg.status !== 200) throw new Error(`register answered ${reg.status} ${reg.text}`)
  for (let i = 0; i < 20; i++) {
    const r = await registering.reconciler!.reconcileOne(A, id)
    if (r === 'settled' || r === 'gone') break
    w.clock.now += 1000
  }
  if (agent) {
    const projectId = await newProject()
    await w.t.admin`update workspaces set kind = 'specs_agent', spec_project_id = ${projectId} where id = ${id}`
  }
  const [inst] = (await w.t.admin`select id from runner_instances where workspace_id = ${id} order by created_at desc limit 1`) as Array<{ id: string }>
  return { id, session: reg.body.sessionToken as string, instanceId: inst!.id }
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

const versionAfterHeartbeat = async (r: Running): Promise<number> => {
  // six heartbeats a minute per runner instance
  w.clock.now += 11_000
  const res = await rc('POST', 'heartbeat', r.session, heartbeat())
  expect(res.status).toBe(200)
  return res.body.aiSettingsVersion as number
}

/** Claims the due dispatch jobs and runs them as the worker does, then waits for the answers that come. */
async function dispatchAll(): Promise<Array<Error | null>> {
  const def = registry.get(DISPATCH_JOB)!
  const out: Array<Error | null> = []
  for (const job of await queue.claim('hm-worker', [DISPATCH_JOB], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind: DISPATCH_JOB, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'hm-worker')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'hm-worker', err)
      out.push(err as Error)
    }
  }
  await agentJobWaitsIdle()
  return out
}

async function cancelActive(): Promise<void> {
  const rows = (await w.t.admin`select id, org_id from agent_jobs where status in ('queued', 'dispatched', 'running')`) as Array<{ id: string; org_id: string }>
  for (const r of rows) await w.t.db.withOrg(r.org_id, (tx) => cancelAgentJobWith(jobsEnv, tx, r.id, { userId: P.owner.userId }), { userId: P.owner.userId }).catch(() => undefined)
  await agentJobWaitsIdle()
}

/** Clears A's AI policy and connections, and turns Nexgile's model back on, between groups. */
async function resetA(): Promise<void> {
  await cancelActive()
  await w.t.admin`delete from org_ai_connection_workspaces where org_id = ${A}`
  await w.t.admin`delete from org_ai_connections where org_id = ${A}`
  await w.t.admin`delete from org_ai_policies where org_id = ${A}`
  await w.t.admin`update org_plans set overrides = '{}'::jsonb where org_id = ${A}`
  await allow([A])
}

// ---- Settings > AI ----

describe("Settings > AI: Nexgile's model", () => {
  beforeAll(resetA)

  test('every member reads it; only owners may change it; the answer has the models and the day cap, never the key', async () => {
    const owner = await api.call(P.owner, 'GET', hostedPath())
    expect([owner.status, owner.headers.get('cache-control')]).toEqual([200, 'no-store'])
    expect(owner.body).toEqual({ hostedModel: { offered: true, enabled: true, inUse: true, modelsAllowed: true, canChange: true, provider: 'anthropic', models: ['claude-opus-5-5', 'claude-haiku-5-5'], dailyCostUsd: 2.5 } })
    for (const who of [P.admin, P.editor, P.viewer]) {
      const res = await api.call(who, 'GET', hostedPath())
      expect([res.status, res.body.hostedModel?.canChange, res.body.hostedModel?.inUse]).toEqual([200, false, true])
      expect(res.text).not.toContain(hostedKey)
      expect(res.text).not.toContain('fake-llm.test')
    }
    expect(owner.text).not.toContain(hostedKey)
    expect(owner.text).not.toContain('fake-llm.test')
  })

  test('refusals: admin, editor and viewer 403; another organisation 404 (read and write); signed out 401; a malformed body 400', async () => {
    for (const who of [P.admin, P.editor, P.viewer]) {
      const res = await api.call(who, 'PUT', hostedPath(), { enabled: false })
      expect([res.status, res.body.error?.code]).toEqual([403, 'forbidden'])
    }
    expect((await api.call(P.outsider, 'GET', hostedPath())).status).toBe(404)
    expect((await api.call(P.outsider, 'PUT', hostedPath(), { enabled: false })).status).toBe(404)
    expect((await api.call(null, 'GET', hostedPath())).status).toBe(401)
    expect((await api.call(null, 'PUT', hostedPath(), { enabled: false })).status).toBe(401)
    for (const body of [{}, { enabled: 'false' }, { enabled: null }, { enabled: false, extra: 1 }, []]) {
      const res = await api.call(P.owner, 'PUT', hostedPath(), body)
      expect([res.status, res.body.error?.code]).toEqual([400, 'validation_failed'])
    }
    // nothing changed
    expect((await api.call(P.owner, 'GET', hostedPath())).body.hostedModel.enabled).toBe(true)
    expect(await auditOf(A, 'ai_hosted_model.updated')).toEqual([])
  })

  test('an owner turns it off and on: one audit row per change, none for a repeat; two owners at once leave one row', async () => {
    const off = await api.call(P.owner, 'PUT', hostedPath(), { enabled: false })
    expect([off.status, off.body.hostedModel.enabled, off.body.hostedModel.inUse, off.body.hostedModel.canChange]).toEqual([200, false, false, true])
    const again = await api.call(P.owner, 'PUT', hostedPath(), { enabled: false })
    expect([again.status, again.body.hostedModel.enabled]).toEqual([200, false])
    expect((await auditOf(A, 'ai_hosted_model.updated')).map((r) => [r.actor_type, r.actor_id, r.target_type, r.target_id, r.outcome, r.details])).toEqual([['user', P.owner.userId, 'organization', A, 'success', { enabled: false }]])
    // a double click: two requests at once, one change
    const both = await Promise.all([api.call(P.owner, 'PUT', hostedPath(), { enabled: true }), api.call(P.owner, 'PUT', hostedPath(), { enabled: true })])
    expect(both.map((r) => [r.status, r.body.hostedModel.enabled])).toEqual([
      [200, true],
      [200, true],
    ])
    expect((await auditOf(A, 'ai_hosted_model.updated')).map((r) => r.details)).toEqual([{ enabled: false }, { enabled: true }])
  })

  test('the switch keeps the policy: its version does not move, and a policy form opened before still saves', async () => {
    const before = (await api.call(P.admin, 'GET', `/api/v1/orgs/${A}/ai-policy`)).body.policy
    expect((await api.call(P.owner, 'PUT', hostedPath(), { enabled: false })).status).toBe(200)
    const after = (await api.call(P.admin, 'GET', `/api/v1/orgs/${A}/ai-policy`)).body.policy
    expect(after.version).toBe(before.version)
    const { version, updatedAt: _u, ...rest } = before
    const saved = await api.call(P.admin, 'PUT', `/api/v1/orgs/${A}/ai-policy`, { ...rest, expectedVersion: version, defaultPermissionMode: 'ask' })
    expect(saved.status).toBe(200)
    // and the policy's save did not turn the model back on
    expect((await api.call(P.owner, 'GET', hostedPath())).body.hostedModel.enabled).toBe(false)
    expect((await api.call(P.owner, 'PUT', hostedPath(), { enabled: true })).status).toBe(200)
  })

  test('in an organisation that never saved a policy the switch makes the row: a form that read no policy still saves, and after that save one does not', async () => {
    await resetA()
    const before = (await api.call(P.admin, 'GET', `/api/v1/orgs/${A}/ai-policy`)).body.policy
    expect(before.version).toBe(0)
    // the owner uses the switch on the page that has the policy form too
    expect((await api.call(P.owner, 'PUT', hostedPath(), { enabled: false })).status).toBe(200)
    const { version: _v, updatedAt: _u, ...rest } = before
    const saved = await api.call(P.owner, 'PUT', `/api/v1/orgs/${A}/ai-policy`, { ...rest, expectedVersion: 0, defaultPermissionMode: 'ask' })
    expect([saved.status, saved.body.policy?.defaultPermissionMode]).toEqual([200, 'ask'])
    expect((await api.call(P.owner, 'GET', hostedPath())).body.hostedModel.enabled).toBe(false)
    // another admin's form that read no policy either now meets the one just saved: refused, and nothing changed
    const late = await api.call(P.admin, 'PUT', `/api/v1/orgs/${A}/ai-policy`, { ...rest, expectedVersion: 0, allowedModels: ['claude-*'] })
    expect([late.status, late.body.error?.details]).toEqual([409, { reason: 'version_conflict', currentVersion: saved.body.policy.version }])
    const now = (await api.call(P.admin, 'GET', `/api/v1/orgs/${A}/ai-policy`)).body.policy
    expect([now.allowedModels, now.defaultPermissionMode, now.version]).toEqual([null, 'ask', saved.body.policy.version])
    expect((await api.call(P.owner, 'PUT', hostedPath(), { enabled: true })).status).toBe(200)
  })

  test('not offered: without the key, or with the flag off for the organisation, it answers offered: false and the switch 404', async () => {
    const none = await keyless.call(P.owner, 'GET', hostedPath())
    expect(none.body).toEqual({ hostedModel: { offered: false, enabled: false, inUse: false, modelsAllowed: true, canChange: false, provider: 'anthropic', models: [], dailyCostUsd: 0 } })
    expect([(await keyless.call(P.owner, 'PUT', hostedPath(), { enabled: false })).status]).toEqual([404])
    // B is not allowed by the flag
    const b = await api.call(P.outsider, 'GET', hostedPath(B))
    expect([b.status, b.body.hostedModel.offered, b.body.hostedModel.models]).toEqual([200, false, []])
    expect((await api.call(P.outsider, 'PUT', hostedPath(B), { enabled: false })).status).toBe(404)
    // the flag taken back from A
    await allow(null)
    expect((await api.call(P.owner, 'GET', hostedPath())).body.hostedModel.offered).toBe(false)
    expect((await api.call(P.owner, 'PUT', hostedPath(), { enabled: false })).status).toBe(404)
    await allow([A])
    expect((await api.call(P.owner, 'GET', hostedPath())).body.hostedModel).toMatchObject({ offered: true, enabled: true })
  })

  test('the slug platform-default is reserved for it: 400 on create, whoever asks', async () => {
    const res = await api.call(P.owner, 'POST', `/api/v1/orgs/${A}/ai-connections`, {
      slug: 'platform-default',
      name: 'Mine',
      presetId: 'deepseek',
      providerType: 'pi',
      apiKey: guardedValue(),
      workspaceScope: 'all',
    })
    expect([res.status, res.body.error?.code, (res.body.error?.details ?? []).map((d: { path: string; message: string }) => `${d.path} ${d.message}`)]).toEqual([400, 'validation_failed', ['body.slug web.settings.ai.slugReserved']])
    // a similar slug is fine
    const ok = await api.call(P.owner, 'POST', `/api/v1/orgs/${A}/ai-connections`, { slug: 'platform-default-2', name: 'Fine', presetId: 'deepseek', providerType: 'pi', apiKey: guardedValue(), workspaceScope: 'all' })
    expect(ok.status).toBe(201)
    await w.t.admin`delete from org_ai_connections where org_id = ${A} and slug = 'platform-default-2'`
  })
})

// ---- readiness ----

describe("ACC-2's readiness with Nexgile's model", () => {
  let projectId = ''
  beforeAll(async () => {
    await resetA()
    projectId = await newProject()
  })

  test('in use with no shared connection: ready, hostedModel in_use, for every project member', async () => {
    for (const who of [P.editor, P.viewer, P.owner]) {
      expect(await readiness(projectId, who)).toMatchObject({ ready: true, reason: null, connection: null, hostedModel: 'in_use' })
    }
  })

  test('not offered: exactly as before (no key, the flag off, another organisation)', async () => {
    // no key (the routes read the configured agent jobs environment, as in main.ts)
    const gate = jobsEnv.hostedModel
    jobsEnv.hostedModel = { config: null, flagOn: () => true }
    try {
      expect(await readiness(projectId)).toEqual({ ready: false, reason: 'no_default_connection', canFix: false, connection: null })
    } finally {
      jobsEnv.hostedModel = gate
    }
    await allow([])
    expect(await readiness(projectId)).toEqual({ ready: false, reason: 'no_default_connection', canFix: false, connection: null })
    await allow([A])
    // B is not allowed: its project has no hosted model either
    const bProject = await newProject(B, P.outsider)
    const b = await api.call(P.outsider, 'GET', readinessPath(bProject, B))
    expect((b.body.readiness ?? b.body).hostedModel).toBeUndefined()
  })

  test('turned off by an owner: not ready, with turned_off so the card can say so; on again: ready', async () => {
    expect((await api.call(P.owner, 'PUT', hostedPath(), { enabled: false })).status).toBe(200)
    expect(await readiness(projectId)).toEqual({ ready: false, reason: 'no_default_connection', canFix: false, connection: null, hostedModel: 'turned_off' })
    expect((await readiness(projectId, P.owner)).canFix).toBe(true)
    expect((await api.call(P.owner, 'PUT', hostedPath(), { enabled: true })).status).toBe(200)
    expect((await readiness(projectId)).hostedModel).toBe('in_use')
  })

  test("the organisation's default connection wins; deleting it brings Nexgile's model back", async () => {
    const shared = await shareAiConnection(api, P.admin, A)
    const ready = await readiness(projectId)
    expect(ready).toMatchObject({ ready: true, connection: { name: shared.name } })
    expect(ready.hostedModel).toBeUndefined()
    expect((await api.call(P.owner, 'GET', hostedPath())).body.hostedModel).toMatchObject({ enabled: true, inUse: false, modelsAllowed: true })
    expect((await api.call(P.admin, 'DELETE', `/api/v1/orgs/${A}/ai-connections/${shared.id}`)).status).toBe(204)
    expect((await readiness(projectId)).hostedModel).toBe('in_use')
  })

  test('an allowed-models policy: none of its models, not in use (and not ready); one of them, in use with that one', async () => {
    const policy = async (allowedModels: string[] | null) => {
      const { version, updatedAt: _u, ...rest } = (await api.call(P.admin, 'GET', `/api/v1/orgs/${A}/ai-policy`)).body.policy
      const res = await api.call(P.admin, 'PUT', `/api/v1/orgs/${A}/ai-policy`, { ...rest, expectedVersion: version, allowedModels })
      expect(res.status).toBe(200)
    }
    await policy(['deepseek-*'])
    expect(await readiness(projectId)).toEqual({ ready: false, reason: 'no_default_connection', canFix: false, connection: null })
    expect((await api.call(P.owner, 'GET', hostedPath())).body.hostedModel).toMatchObject({ enabled: true, inUse: false, modelsAllowed: false, models: [] })
    await policy(['CLAUDE-HAIKU-*'])
    expect((await readiness(projectId)).hostedModel).toBe('in_use')
    expect((await api.call(P.owner, 'GET', hostedPath())).body.hostedModel).toMatchObject({ inUse: true, modelsAllowed: true, models: ['claude-haiku-5-5'] })
    await policy(null)
  })
})

// ---- the runner's side ----

describe("PLT-15's runner answer and heartbeat", () => {
  let agentWs: Running
  let interactive: Running
  beforeAll(async () => {
    await resetA()
    agentWs = await runningWorkspace(true)
    interactive = await runningWorkspace(false)
  })

  test("an agent workspace gets org-platform-default with the platform's key; an interactive one never does", async () => {
    const res = await rc('GET', 'ai-settings', agentWs.session)
    expect([res.status, res.headers.get('cache-control')]).toEqual([200, 'no-store'])
    expect(res.body.connections).toEqual([
      { slug: HOSTED_SLUG, name: "Nexgile's model", providerType: 'pi_compat', presetId: 'custom', baseUrl: 'http://fake-llm.test:4120/v1', models: ['claude-opus-5-5', 'claude-haiku-5-5'], defaultModel: 'claude-opus-5-5', apiKey: hostedKey },
    ])
    // never the workspace's default: the job or turn names it
    expect(res.body.policy.defaultConnectionSlug).toBeUndefined()
    const other = await rc('GET', 'ai-settings', interactive.session)
    expect(other.body.connections).toEqual([])
    expect(other.text).not.toContain(hostedKey)
    // the delivery audit row: once, with hosted_model, without the key
    const rows = await auditOf(A, 'ai_connection.delivered')
    expect(rows.map((r) => [r.target_id, r.details.hosted_model, r.details.count])).toEqual([[agentWs.id, true, 0]])
    expect(JSON.stringify(rows)).not.toContain(hostedKey)
  })

  test('the heartbeat of an agent workspace raises the version when its state changes, and only then', async () => {
    const v0 = await versionAfterHeartbeat(agentWs)
    expect(await versionAfterHeartbeat(agentWs)).toBe(v0)
    const [stored] = (await w.t.admin`select hosted_delivered from org_ai_settings where org_id = ${A}`) as Array<{ hosted_delivered: string | null }>
    expect(stored!.hosted_delivered).toBe(hostedFingerprint(hosted, hosted.models))
    expect(stored!.hosted_delivered).toHaveLength(22)

    // the flag taken back: a new version, and the next answer has no hosted connection
    await allow([])
    const v1 = await versionAfterHeartbeat(agentWs)
    expect(v1).toBeGreaterThan(v0)
    expect(await versionAfterHeartbeat(agentWs)).toBe(v1)
    expect((await rc('GET', 'ai-settings', agentWs.session)).body.connections).toEqual([])
    // an interactive workspace's heartbeat changes nothing either way
    await allow([A])
    expect(await versionAfterHeartbeat(interactive)).toBe(v1)
    const v2 = await versionAfterHeartbeat(agentWs)
    expect(v2).toBeGreaterThan(v1)
    expect((await rc('GET', 'ai-settings', agentWs.session)).body.connections.map((x: { slug: string }) => x.slug)).toEqual([HOSTED_SLUG])

    // the owners' switch moves the version itself
    expect((await api.call(P.owner, 'PUT', hostedPath(), { enabled: false })).status).toBe(200)
    const v3 = await versionAfterHeartbeat(agentWs)
    expect(v3).toBeGreaterThan(v2)
    expect((await rc('GET', 'ai-settings', agentWs.session)).body.connections).toEqual([])
    expect((await api.call(P.owner, 'PUT', hostedPath(), { enabled: true })).status).toBe(200)
    const v4 = await versionAfterHeartbeat(agentWs)
    expect(v4).toBeGreaterThan(v3)

    // an allow-list that narrows the models: a new version, and only the allowed model
    const { version, updatedAt: _u, ...rest } = (await api.call(P.admin, 'GET', `/api/v1/orgs/${A}/ai-policy`)).body.policy
    expect((await api.call(P.admin, 'PUT', `/api/v1/orgs/${A}/ai-policy`, { ...rest, expectedVersion: version, allowedModels: ['claude-haiku-5-5'] })).status).toBe(200)
    expect(await versionAfterHeartbeat(agentWs)).toBeGreaterThan(v4)
    const narrowed = await rc('GET', 'ai-settings', agentWs.session)
    expect(narrowed.body.connections[0]).toMatchObject({ slug: HOSTED_SLUG, models: ['claude-haiku-5-5'], defaultModel: 'claude-haiku-5-5' })
    expect(narrowed.body.policy.allowedModels).toEqual(['claude-haiku-5-5'])
  })

  test("a shared connection made the default: the agent workspace gets it and Nexgile's model goes", async () => {
    const shared = await shareAiConnection(api, P.admin, A)
    const res = await rc('GET', 'ai-settings', agentWs.session)
    expect(res.body.connections.map((x: { slug: string }) => x.slug)).toEqual([`org-${shared.slug}`])
    expect(res.body.policy.defaultConnectionSlug).toBe(`org-${shared.slug}`)
    await setDefaultAiConnection(api, P.admin, A, null)
    expect((await rc('GET', 'ai-settings', agentWs.session)).body.connections.map((x: { slug: string }) => x.slug)).toEqual([`org-${shared.slug}`, HOSTED_SLUG])
  })

  test("the runner's platform usage counts toward the plan's monthly AI cost", async () => {
    const sink = usageRunnerEventSink(api.deps.usage.recorder)
    const event = {
      id: Bun.randomUUIDv7(),
      type: 'usage.ai_tokens',
      at: new Date(w.clock.now).toISOString(),
      userId: P.editor.userId,
      data: { model: 'claude-opus-5-5', connectionKind: 'platform', inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0.25 },
    }
    await w.t.db.withOrg(A, (tx) => sink(event as never, { orgId: A, workspaceId: agentWs.id, runnerInstanceId: agentWs.instanceId, tx }))
    const rows = (await w.t.admin`select meter, quantity::int as q, dimensions from usage_events where idempotency_key like ${`runner-event:${event.id}:%`} order by meter`) as Array<{ meter: string; q: number; dimensions: Record<string, string> }>
    expect(rows.map((r) => [r.meter, r.q, r.dimensions.connectionKind])).toEqual([
      ['ai.cost_estimate_microusd', 250_000, 'platform'],
      ['ai.tokens.input', 1000, 'platform'],
      ['ai.tokens.output', 200, 'platform'],
    ])
    const used = await w.t.db.withOrg(A, (tx) => api.deps.usage.quotas.check(tx, 'ai.cost_estimate_microusd.monthly', { adding: 0 }))
    expect(used.used).toBeGreaterThanOrEqual(250_000)
  })
})

// ---- agent jobs ----

describe("Draft on Nexgile's model", () => {
  let projectId = ''
  beforeAll(async () => {
    await resetA()
    projectId = await newProject()
  })

  const jobsPath = () => `/api/v1/orgs/${A}/spec-projects/${projectId}/agent-jobs`

  test('with no shared connection Draft queues, the runner request names org-platform-default, and the job succeeds and is counted', async () => {
    const { specId, docId } = await newSpec(projectId)
    jobScript = () => ({ reply: DRAFT_REPLY })
    const res = await api.call(P.editor, 'POST', jobsPath(), { kind: 'draft', target: 'requirements', specId })
    expect([res.status, res.body.job?.status]).toEqual([202, 'queued'])
    const jobId = res.body.job.id as string
    expect(await dispatchAll()).toEqual([null])
    const req = jobRequests.find((r) => r.jobId === jobId)!
    expect(req.llmConnection).toBe(HOSTED_SLUG)
    expect(JSON.stringify(req)).not.toContain(hostedKey)
    const job = (await w.t.db.withOrg(A, (tx) => readJob(tx, jobId)))!
    expect(job).toMatchObject({ status: 'succeeded', errorCode: null, model: 'claude-opus-5-5', costUsd: 0.0123 })
    expect(job.suggestionCount).toBeGreaterThan(0)
    const suggestions = (await w.t.admin`select count(*)::int as n from spec_suggestions where document_id = ${docId} and source = 'agent'`) as Array<{ n: number }>
    expect(suggestions[0]!.n).toBe(job.suggestionCount)
    const counted = (await w.t.admin`select quantity::int as q from usage_events where org_id = ${A} and idempotency_key = ${`agent-job:${jobId}`}`) as Array<{ q: number }>
    expect(counted).toEqual([{ q: 1 }])
  })

  test('the hosted daily cap: the third job at once is refused at 2.5 USD; with a shared connection the 25 USD limit holds', async () => {
    jobScript = () => null
    const specs = [await newSpec(projectId), await newSpec(projectId), await newSpec(projectId)]
    const first = await api.call(P.editor, 'POST', jobsPath(), { kind: 'draft', target: 'requirements', specId: specs[0]!.specId })
    const second = await api.call(P.editor, 'POST', jobsPath(), { kind: 'draft', target: 'requirements', specId: specs[1]!.specId })
    expect([first.status, second.status]).toEqual([202, 202])
    const third = await api.call(P.editor, 'POST', jobsPath(), { kind: 'draft', target: 'requirements', specId: specs[2]!.specId })
    expect([third.status, third.body.error?.code, third.body.error?.details?.limitKey, third.body.error?.details?.limit]).toEqual([402, 'quota_exceeded', 'specs.agent.daily_cost', 2.5])
    // nobody in the organisation can raise the service's own limit
    expect(third.body.error?.details?.raisable).toBe(false)
    // on the organisation's own connection, its day is the agent's 25 USD, and the runner request names that one (the word of the job stands for it), never Nexgile's
    const shared = await shareAiConnection(api, P.admin, A)
    const onShared = await api.call(P.editor, 'POST', jobsPath(), { kind: 'draft', target: 'requirements', specId: specs[2]!.specId })
    expect(onShared.status).toBe(202)
    for (const j of [first, second]) await w.t.db.withOrg(A, (tx) => cancelAgentJobWith(jobsEnv, tx, j.body.job.id, { userId: P.owner.userId }), { userId: P.owner.userId })
    jobScript = () => ({ reply: DRAFT_REPLY })
    await dispatchAll()
    const onSharedReq = jobRequests.find((r) => r.jobId === onShared.body.job.id)!
    expect(onSharedReq.llmConnection).toStartWith('org-agent-ai')
    expect(jobRequests.some((r) => r.jobId === first.body.job.id || r.jobId === second.body.job.id)).toBe(false)
    expect((await api.call(P.admin, 'DELETE', `/api/v1/orgs/${A}/ai-connections/${shared.id}`)).status).toBe(204)
  })

  test("the plan's monthly AI cost: a job that would pass it is refused with ai.cost_estimate_microusd.monthly", async () => {
    const used = await w.t.db.withOrg(A, (tx) => api.deps.usage.quotas.check(tx, 'ai.cost_estimate_microusd.monthly', { adding: 0 }))
    // room for less than one job's 1 USD cap
    await w.t.admin`
      insert into org_plans (org_id, plan_id, overrides, assigned_by) values (${A}, 'default', ${{ 'ai.cost_estimate_microusd.monthly': used.used + 500_000 }}::jsonb, 'acc-5 test')
      on conflict (org_id) do update set overrides = excluded.overrides`
    const { specId } = await newSpec(projectId)
    const res = await api.call(P.editor, 'POST', jobsPath(), { kind: 'draft', target: 'requirements', specId })
    expect([res.status, res.body.error?.code, res.body.error?.details?.limitKey]).toEqual([402, 'quota_exceeded', 'ai.cost_estimate_microusd.monthly'])
    // with a shared connection the platform's monthly cost does not apply
    const shared = await shareAiConnection(api, P.admin, A)
    const onShared = await api.call(P.editor, 'POST', jobsPath(), { kind: 'draft', target: 'requirements', specId })
    expect(onShared.status).toBe(202)
    await w.t.db.withOrg(A, (tx) => cancelAgentJobWith(jobsEnv, tx, onShared.body.job.id, { userId: P.owner.userId }), { userId: P.owner.userId })
    expect((await api.call(P.admin, 'DELETE', `/api/v1/orgs/${A}/ai-connections/${shared.id}`)).status).toBe(204)
    await w.t.admin`update org_plans set overrides = '{}'::jsonb where org_id = ${A}`
  })

  test('turned off between the request and the dispatch: the job ends refused / no_ai_connection, and the runner is not called', async () => {
    jobScript = () => ({ reply: DRAFT_REPLY })
    const { specId } = await newSpec(projectId)
    const res = await api.call(P.editor, 'POST', jobsPath(), { kind: 'draft', target: 'requirements', specId })
    expect(res.status).toBe(202)
    const jobId = res.body.job.id as string
    expect((await api.call(P.owner, 'PUT', hostedPath(), { enabled: false })).status).toBe(200)
    await dispatchAll()
    const job = (await w.t.db.withOrg(A, (tx) => readJob(tx, jobId)))!
    expect([job.status, job.errorCode]).toEqual(['refused', 'no_ai_connection'])
    expect(jobRequests.some((r) => r.jobId === jobId)).toBe(false)
    expect((await api.call(P.owner, 'PUT', hostedPath(), { enabled: true })).status).toBe(200)
  })

  test('turned off by an owner: Draft answers 409 agent_not_ready and queues nothing', async () => {
    expect((await api.call(P.owner, 'PUT', hostedPath(), { enabled: false })).status).toBe(200)
    const { specId } = await newSpec(projectId)
    const res = await api.call(P.editor, 'POST', jobsPath(), { kind: 'draft', target: 'requirements', specId })
    expect([res.status, res.body.error?.code, res.body.error?.details?.reason]).toEqual([409, 'agent_not_ready', 'no_default_connection'])
    expect((await api.call(P.owner, 'PUT', hostedPath(), { enabled: true })).status).toBe(200)
  })
})

// ---- Ask the agent ----

describe("Ask the agent on Nexgile's model", () => {
  let projectId = ''
  beforeAll(async () => {
    await resetA()
    projectId = await newProject()
    await agentWorkspace(projectId)
  })

  test('the turn names org-platform-default and no model of its own, and finishes', async () => {
    const chat = await api.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/agent-chats`, {})
    expect(chat.status).toBe(201)
    const chatId = chat.body.chat.id as string
    const sent = await api.call(P.editor, 'POST', `/api/v1/orgs/${A}/agent-chats/${chatId}/messages`, { text: 'What is missing in the requirements?' })
    expect(sent.status).toBe(202)
    const { answer: agentMessage } = SentAgentChatMessage.parse(sent.body)
    const start = Date.now()
    while (!chatRequests.some((r) => r.messageId === agentMessage.id) && Date.now() - start < 10_000) await Bun.sleep(20)
    const req = chatRequests.find((r) => r.messageId === agentMessage.id)!
    expect(req.llmConnection).toBe(HOSTED_SLUG)
    expect(req.model).toBeUndefined()
    await agentChatTurnsIdle()
    let status = ''
    while (status !== 'done' && Date.now() - start < 10_000) {
      const [row] = (await w.t.admin`select status from spec_agent_chat_messages where id = ${agentMessage.id}`) as Array<{ status: string }>
      status = row?.status ?? ''
      if (status !== 'done') await Bun.sleep(20)
    }
    expect(status).toBe('done')
  })

  test('the hosted daily cap holds for questions too', async () => {
    // spend up to the cap: a finished job of today that cost 2 USD
    await w.t.admin`
      insert into agent_jobs (id, org_id, project_id, kind, target, source, requested_by, status, max_cost_usd, cost_usd, created_at, finished_at, base_versions)
      values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, 'draft', null, 'person', ${P.editor.userId}, 'succeeded', 1, 2.4, ${new Date(w.clock.now)}, ${new Date(w.clock.now)}, '[]'::jsonb)`
    const chat = await api.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/agent-chats`, {})
    const res = await api.call(P.editor, 'POST', `/api/v1/orgs/${A}/agent-chats/${chat.body.chat.id}/messages`, { text: 'One more question' })
    expect([res.status, res.body.error?.code, res.body.error?.details?.limitKey, res.body.error?.details?.limit]).toEqual([402, 'quota_exceeded', 'specs.agent.daily_cost', 2.5])
  })
  test("AGT-7: a chat on a model of the organisation's own connection runs on it within the organisation's limits; once that model is gone, Nexgile's model answers within its cap", async () => {
    // today's spend is past the hosted cap (the test before); a shared connection that reaches every workspace but is
    // not the default, so the project stays on Nexgile's model
    const own = await api.call(P.owner, 'POST', `/api/v1/orgs/${A}/ai-connections`, { slug: 'own-acc5', name: 'Own', presetId: 'deepseek', providerType: 'pi', apiKey: guardedValue(), workspaceScope: 'all', models: ['deepseek-chat'] })
    expect(own.status).toBe(201)
    expect(await readiness(projectId)).toMatchObject({ ready: true, hostedModel: 'in_use' })
    const chat = await api.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/agent-chats`, { model: { connection: 'own-acc5', model: 'deepseek-chat' } })
    expect(chat.status).toBe(201)
    const chatId = chat.body.chat.id as string
    const sent = await api.call(P.editor, 'POST', `/api/v1/orgs/${A}/agent-chats/${chatId}/messages`, { text: 'Which requirement is the riskiest?' })
    expect(sent.status).toBe(202)
    const { answer } = SentAgentChatMessage.parse(sent.body)
    const start = Date.now()
    while (!chatRequests.some((r) => r.messageId === answer.id) && Date.now() - start < 10_000) await Bun.sleep(20)
    const req = chatRequests.find((r) => r.messageId === answer.id)!
    expect([req.llmConnection, req.model]).toEqual(['org-own-acc5', 'deepseek-chat'])
    await agentChatTurnsIdle()
    // the connection is deleted: the chat's model is no longer offered, so the next turn would be on Nexgile's model,
    // and its cap refuses it
    expect((await api.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/ai-connections/${own.body.connection.id}`)).status).toBe(204)
    const again = await api.call(P.editor, 'POST', `/api/v1/orgs/${A}/agent-chats/${chatId}/messages`, { text: 'And the second riskiest?' })
    expect([again.status, again.body.error?.code, again.body.error?.details?.limitKey, again.body.error?.details?.limit]).toEqual([402, 'quota_exceeded', 'specs.agent.daily_cost', 2.5])
  })
})
