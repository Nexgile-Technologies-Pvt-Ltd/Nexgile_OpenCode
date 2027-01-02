/**
 * IMP-5 on PostgreSQL: urgent fixes and the specs they owe, through the real routes, the signed webhooks of the fake
 * GitHub and the fake GitLab, the drift checks they get there, the scripted agent and a clock the tests move.
 *
 * - recorded by a person in one request: the bug, its label and assignee, the date in working days, the pull request
 *   read and its check "Urgent, spec owed by …"; bad addresses, a repository of another project, twice, the limit;
 * - recorded by the label on both hosts, once whatever is delivered again; who owes it; a check that ran already; what
 *   records nothing (another label, closed without a merge, withdrawn before, the switch off, the limit);
 * - the draft after the merge from the difference: the prompt, the suggestions, an approved feature, a failure and its
 *   second try, a merge no webhook told;
 * - closing: not while a draft runs or a suggestion is open, with a test case, a test file or the reason, a note without
 *   a draft; withdrawn; opened again;
 * - the dates: the owner on the day, the Admins two working days later, a new date, an owner who left, Mondays;
 * - the export of a quarter, roles, another organisation, the kill switch.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { DEFAULT_URGENT_FIX_SETTINGS, ProjectDocumentSummary, UrgentFix, UrgentFixList, type UrgentFixSettings } from '@nexgile/platform-client'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { addWorkingDays, plainDate, quarterOf } from '@nexgile/spec-model/urgent-fix'
import { startFakeGitHub, type FakeGitHub } from '../../../../../infra/dev/fake-github/server.ts'
import { createFakeGitLab, gitlabWebhook, newSigningToken, type FakeGitLab } from '../../../test/fakes/fake-gitlab.ts'
import { shareAiConnection } from '../../../test/helpers/ai-connection.ts'
import { oneAfterTheOther } from '../../../test/helpers/at-once.ts'
import { azurePullRequestEvent } from '../../../test/fakes/azure-webhook.ts'
import { API_HOST, WEB_HOST } from '../../../test/fakes/fake-bitbucket-cloud.ts'
import { azureDevOpsWorld, type AzureDevOpsWorld } from '../../../test/helpers/azure-devops.ts'
import { bitbucketWorld, type BitbucketWorld } from '../../../test/helpers/bitbucket.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../test/helpers/fake-runner-calls.ts'
import { githubConfigOf } from '../../../test/helpers/github.ts'
import { testFixtures } from '../../../test/helpers/github-world.ts'
import { switchOff } from '../../../test/helpers/switched-off.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../audit/sink.ts'
import type { SpecsAgentConfig, SpecsCollabConfig } from '../../config.ts'
import { DRIFT_FINISHED_SUBSCRIBER } from '../../drift/drift-check-kind.ts'
import { driftEnv, type DriftEnv } from '../../drift/env.ts'
import { CHECK_NAME, GITHUB_WRITE_JOB } from '../../drift/github-writes.ts'
import { registerDriftJobs, startDrift } from '../../drift/index.ts'
import { PULL_REQUEST_JOB as DRIFT_PULL_REQUEST_JOB } from '../../drift/pull-request-job.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../jobs/registry.ts'
import { runWebhookJob, WEBHOOK_JOB } from '../../modules/git/github/webhooks.ts'
import { AZURE_WEBHOOK_JOB, registerAzureWebhookJob } from '../../modules/git/azure-devops/webhooks.ts'
import { BITBUCKET_WEBHOOK_JOB, registerBitbucketWebhookJob } from '../../modules/git/bitbucket/webhooks.ts'
import { GITLAB_WEBHOOK_JOB, registerGitLabWebhookJob } from '../../modules/git/gitlab-webhooks.ts'
import { createRunnerServices, type RunnerServices } from '../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../activity.ts'
import { agentJobWaitsIdle, registerAgentJobJobs } from '../agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { configureAgentJobs, DISPATCH_JOB, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { applyServerChange, startCollab, type CollabService } from '../collab/index.ts'
import { azureHost, bitbucketHost, gitlabHost, repoSyncHost, wholeCommitOf } from '../repo-sync/hosts.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { DRAFT_FINISHED_SUBSCRIBER, DRAFT_JOB, type UrgentFixesEnv } from '../urgent-fixes/draft.ts'
import { registerUrgentFixJobs, startUrgentFixes, urgentFixesEnv } from '../urgent-fixes/index.ts'
import { refreshUrgentFixes } from '../urgent-fixes/pull-request.ts'
import { PULL_REQUEST_JOB } from '../urgent-fixes/queue.ts'
import { exportQuarter } from '../urgent-fixes/export.ts'
import { remindUrgentFixes, type RemindersSent } from '../urgent-fixes/reminders.ts'
import { sameTable } from '../../../test/helpers/spreadsheet-tables.ts'

setDefaultTimeout(60_000)

const ENGINE_WS = 'engine-ws-urgent'
const REPO = 'octo-org/alpha'
const OTHER_REPO = 'octo-org/beta'
/** The fake GitHub's pull requests are this user's. */
const HOST_USER = 5001
const PERMISSIONS = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }

let gh: FakeGitHub
let gitlab: FakeGitLab
let az: AzureDevOpsWorld
let bb: BitbucketWorld
let forwarder: ReturnType<typeof Bun.serve>
let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let off: WorldApp
let withoutAi: WorldApp
let queue: JobQueue
let env: UrgentFixesEnv
let drift: DriftEnv
let sctx: SpecsContext
let collab: CollabService
let runners: RunnerServices
let runner: FakeRunnerCalls
let jobsEnv: AgentJobsEnv
let stops: Array<() => void> = []
let A = ''
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const flags = { urgent: true }
const limit = { orgDailyCostUsd: 1000 }
const P = {} as Record<'owner' | 'admin' | 'editor' | 'mia' | 'viewer' | 'outsider', Person>
const repoId = { alpha: '', beta: '' }
const requests: SpecAgentJobRequest[] = []
/** What the scripted agent answers; null: no runner takes a job, so what was started waits in the queue. */
let script: ((req: SpecAgentJobRequest) => Partial<SpecAgentJobResult>) | null = null

const cfg = (): SpecsAgentConfig => ({ jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: limit.orgDailyCostUsd, orgConcurrentJobs: 50, personJobsPerHour: 1000, mcpUrl: 'http://localhost:8080/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 180_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 60, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' })
const collabConfig = (base: SpecsCollabConfig): SpecsCollabConfig => ({ ...base, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 })

beforeAll(async () => {
  forwarder = Bun.serve({
    port: 0,
    async fetch(req) {
      const headers: Record<string, string> = {}
      for (const h of ['content-type', 'x-github-event', 'x-github-delivery', 'x-hub-signature-256', 'user-agent']) headers[h] = req.headers.get(h) ?? ''
      const res = await w.fetch(`${BASE}/api/v1/webhooks/github`, { method: 'POST', headers, body: await req.text() })
      return new Response(await res.text(), { status: res.status })
    },
  })
  gh = await startFakeGitHub({ port: 0, fixtures: testFixtures(), lazyRepos: true, webhookTarget: `http://127.0.0.1:${forwarder.port}/` })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  c = await twoOrgs(w, 'urgent')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'mia', 'viewer'] as const) {
    P[who] = await w.signIn(`urgent-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)

  const now = new Date()
  const installationId = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installationId}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  for (const [key, name, ext] of [['alpha', REPO, 50_001], ['beta', OTHER_REPO, 50_002]] as const) {
    repoId[key] = Bun.randomUUIDv7()
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${repoId[key]}, ${A}, ${installationId}, 'github', ${String(ext)}, ${name}, 'main', true, ${`https://github.com/${name}`}, ${`https://github.com/${name}.git`}, ${now})`
  }

  gitlab = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
  gitlab.addGroup({ id: 77, fullPath: 'acme' })
  az = await azureDevOpsWorld(w, { auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger: log.logger })
  az.net.route('gitlab.test', { addresses: ['93.184.215.14'], port: gitlab.port })
  bb = await bitbucketWorld(w, { auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger: log.logger })
  // one set of connections for all hosts
  for (const host of [API_HOST, WEB_HOST, new URL(bb.dataCenter.baseUrl).host]) az.net.route(host, { addresses: ['104.192.142.25'], port: bb.server.port })
  const { gitTokens } = az
  const killed = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.urgent_fixes', { enabled: false }]])), logger: w.deps.logger })
  await killed.start()
  off = w.app({ deps: { flags: killed } })
  const aiOff = new FlagService({ env: 'test', source: staticFlagSource(new Map([['cloud.ai', { enabled: false }]])), logger: w.deps.logger })
  await aiOff.start()
  withoutAi = w.app({ deps: { gitTokens, flags: aiOff } })
  const azureOn = new FlagService({ env: 'test', source: staticFlagSource(new Map([['cloud.azure_devops', { enabled: true, percent: 100 }]])), logger: w.deps.logger })
  await azureOn.start()
  app = w.app({ deps: { gitTokens, flags: azureOn } })
  registry.register(WEBHOOK_JOB, { samplePayload: { provider: 'github', deliveryId: 'd' }, maxAttempts: 3, handler: (payload, ctx) => runWebhookJob(w.deps.git, payload, ctx) })
  registerGitLabWebhookJob(registry, () => ({ ...gitTokens, pushesEnabled: () => true }), () => w.deps.git.bus)
  registerAzureWebhookJob(registry, () => ({ ...gitTokens, enabled: () => true }), () => w.deps.git.bus)
  registerBitbucketWebhookJob(registry, () => ({ ...gitTokens, enabled: () => true, wholeCommit: wholeCommitOf({ db: w.t.db, gitTokens }) }), () => w.deps.git.bus)

  await shareAiConnection(app, P.owner, A)
  collab = await startCollab({ db: w.t.db, config: collabConfig(app.config.specsCollab), logger: w.deps.logger, authenticator: app.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry(), flags: w.deps.flags })
  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:runAgentJob', (args) => {
    const req = args[1] as SpecAgentJobRequest
    requests.push(req)
    const sessionId = `urgent-session-${requests.length}`
    const out = script!(req)
    setTimeout(() => runner.push('specs:agentJobFinished', [ENGINE_WS, { jobId: req.jobId, sessionId, ok: true, usage: { model: 'fake-model', inputTokens: 100, outputTokens: 50, costUsd: 0.001 }, ...out }]), 5)
    return { sessionId, ...(req.checkout ? { checkout: { commit: 'a'.repeat(40) } } : {}) }
  })
  runner.onCall('specs:cancelAgentJob', () => ({ stopped: true }))
  runners = createRunnerServices({ config: { ...w.config, runners: { ...w.config.runners, maxWorkspaces: 100, maxRunning: 100, maxRunningRunners: 100 } }, db: w.t.db, logger: w.deps.logger, metrics: w.deps.metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: new FakeRunnerProvider(), inProcess: false })
  jobsEnv = { ...agentJobsEnvOf(w.deps), get config() { return cfg() }, flagEnabled: (key) => key !== 'specs.agent_job_tools' && key !== 'specs.agent_job_guesses', runnerCalls: runner.deps, runners, waitPollMs: 25, flagPollMs: 100 }
  configureAgentJobs(jobsEnv)

  env = {
    ...urgentFixesEnv(w.deps),
    logger: log.logger,
    now: () => w.clock.now,
    flagEnabled: (key) => key !== 'specs.urgent_fixes' || flags.urgent,
    host: { github: { client: w.deps.git.client, tokens: w.deps.git.tokens }, gitlab: gitlabHost({ db: w.t.db, gitTokens }), azure: azureHost({ db: w.t.db, gitTokens }), bitbucket: bitbucketHost({ db: w.t.db, gitTokens }), files: repoSyncHost(w.deps, 'repository_read') },
  }
  drift = { ...driftEnv(w.deps), gitlab: gitlabHost({ db: w.t.db, gitTokens }), azure: azureHost({ db: w.t.db, gitTokens }), bitbucket: bitbucketHost({ db: w.t.db, gitTokens }), logger: log.logger, enabled: () => true, agentDrafting: () => true, urgentFixes: () => flags.urgent, queue }
  registerAgentJobJobs(registry)
  registerDriftJobs(registry, () => drift)
  registerUrgentFixJobs(registry, () => env)
  stops = [startDrift(() => drift, w.deps.git.bus), startUrgentFixes(env, w.deps.git.bus)]
  registerSpecsActivityJobs(registry)
  // the author of the fake GitHub's pull requests linked their account
  await w.t.admin`insert into user_git_identities (user_id, provider, host_user_id, login) values (${P.mia.userId}, 'github', ${HOST_USER}, 'octo-owner')`
}, 120_000)

afterAll(async () => {
  for (const stop of stops) stop()
  configureAgentJobs(null)
  await agentJobWaitsIdle()
  await collab?.close()
  await runners?.close()
  forwarder?.stop(true)
  gitlab?.stop()
  await az?.stop()
  await bb?.stop()
  await gh?.stop()
  if (!w) return
  // what people wrote is never in a log line, an audit event or an activity row
  const kept = ((await w.t.admin`select details::text as t from audit_events where action like 'specs.urgent_fix.%' union all select data::text from spec_activity where verb like 'specs.urgent_fix.%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const logs = [...log.lines, ...w.lines, ...(app?.lines ?? [])].join('\n')
  await w.close()
  expect(kept.length).toBeGreaterThan(0)
  for (const secret of ['Orders were lost at night', 'nobody could test it', '500 euros']) {
    expect(kept).not.toContain(secret)
    expect(logs).not.toContain(secret)
  }
}, 60_000)

beforeEach(() => {
  flags.urgent = true
  limit.orgDailyCostUsd = 1000
  script = null
  w.clock.now += 60_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const person = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const scalarOf = async (q: Promise<unknown>) => Object.values(((await q) as Array<Record<string, unknown>>)[0] ?? {})[0]
const today = () => new Date(w.clock.now).toISOString().slice(0, 10)
let n = 0

interface Project {
  id: string
  key: string
}

async function aProject(o: { repositories?: string[]; settings?: Partial<UrgentFixSettings> } = {}): Promise<Project> {
  const key = `UF${(++n).toString(36).toUpperCase().padStart(3, '0')}`
  const id = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, person(P.owner), { name: 'Shop', key, description: 'IMP-5', visibility: 'private' })
      for (const [who, role] of [['admin', 'admin'], ['editor', 'editor'], ['mia', 'editor'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, person(P.owner), project.id, P[who].userId, role)
      for (const gitRepositoryId of o.repositories ?? []) await connectRepository(tx, sctx, person(P.owner), project.id, { gitRepositoryId })
      return project.id
    },
    { userId: P.owner.userId },
  )
  if (o.settings) await settings(id, o.settings)
  return { id, key }
}
/** A project with the label `urgent-fix` on its own: other projects of the repository use another label. */
async function aLabelledProject(o: { settings?: Partial<UrgentFixSettings> } = {}): Promise<Project & { label: string }> {
  const label = `urgent-${++n}`
  return { ...(await aProject({ repositories: [repoId.alpha], settings: { label, ...o.settings } })), label }
}
async function settings(projectId: string, set: Partial<UrgentFixSettings>): Promise<void> {
  const res = await app.call(P.owner, 'PUT', `${org()}/spec-projects/${projectId}/urgent-fixes/settings`, { ...DEFAULT_URGENT_FIX_SETTINGS, ...set })
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
}

const record = (projectId: string, body: Record<string, unknown>, who: Person = P.editor): Promise<Answer> => app.call(who, 'POST', `${org()}/spec-projects/${projectId}/urgent-fixes`, body)
async function recorded(projectId: string, body: Record<string, unknown>, who: Person = P.editor): Promise<UrgentFix> {
  const res = await record(projectId, body, who)
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  return UrgentFix.parse(res.body)
}
async function get(id: string, who: Person = P.editor, via = app): Promise<UrgentFix> {
  const res = await via.call(who, 'GET', `${org()}/urgent-fixes/${id}`)
  expect(res.status).toBe(200)
  return UrgentFix.parse(res.body)
}
async function list(projectId: string, query = '', who: Person = P.viewer): Promise<UrgentFixList> {
  const res = await app.call(who, 'GET', `${org()}/spec-projects/${projectId}/urgent-fixes${query}`)
  expect(res.status).toBe(200)
  return UrgentFixList.parse(res.body)
}
const post = (id: string, what: 'close' | 'draft' | 'reopen', body: Record<string, unknown>, who: Person = P.editor): Promise<Answer> => app.call(who, 'POST', `${org()}/urgent-fixes/${id}/${what}`, body)
const change = (id: string, body: Record<string, unknown>, who: Person = P.editor): Promise<Answer> => app.call(who, 'PATCH', `${org()}/urgent-fixes/${id}`, body)

/** Claims the jobs of `kind` (made due now) and runs them as the worker does; how many ran. None may fail. */
async function run(kind: string): Promise<number> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const def = registry.get(kind)
  if (!def) throw new Error(`${kind} is not registered`)
  const jobs = await queue.claim('urgent-test', [kind], 100, 60)
  for (const job of jobs) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'urgent-test')
    } catch (err) {
      await queue.fail(job.id, 'urgent-test', err, err instanceof RetryJobAt ? { retryAt: err.retryAt } : undefined)
      throw err
    }
  }
  return jobs.length
}
/** Everything the hosts' deliveries and the changes queued, in the order a worker would find it, until nothing is left. */
async function settle(): Promise<void> {
  const kinds = [WEBHOOK_JOB, GITLAB_WEBHOOK_JOB, AZURE_WEBHOOK_JOB, BITBUCKET_WEBHOOK_JOB, DRIFT_PULL_REQUEST_JOB, PULL_REQUEST_JOB, GITHUB_WRITE_JOB, DRAFT_JOB, ...(script ? [DISPATCH_JOB] : [])]
  for (let round = 0; round < 10; round++) {
    let ran = 0
    for (const kind of kinds) ran += await run(kind)
    await agentJobWaitsIdle()
    ran += (await run(specsActivityJobKind(DRAFT_FINISHED_SUBSCRIBER))) + (await run(specsActivityJobKind(DRIFT_FINISHED_SUBSCRIBER)))
    if (ran === 0) return
  }
  throw new Error('the jobs never settled')
}

async function dev(path: string, body: Record<string, unknown> = {}): Promise<number> {
  const res = await fetch(`${gh.apiUrl}/_dev/pulls/${REPO}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const out = (await res.json()) as { number: number }
  expect(res.status).toBeLessThan(300)
  return out.number
}
/** A pull request on the fake GitHub, with a commit on it. */
async function open(title: string, o: { labels?: string[]; files?: Record<string, string | null>; body?: string; draft?: boolean } = {}): Promise<number> {
  const number = await dev('', { title, head: `b-${Bun.randomUUIDv7().slice(-12)}`, body: o.body ?? '', ...(o.draft ? { draft: true } : {}) })
  await dev(`/${number}/push`, { files: o.files ?? { 'src/pay/limit.ts': `export const LIMIT_EUR = 500 // ${number}\n`, 'src/pay/limit.test.ts': `// ${number}\n` } })
  if (o.labels) await dev(`/${number}/labels`, { labels: o.labels })
  return number
}
const url = (number: number, repo = REPO) => `https://github.com/${repo}/pull/${number}`
const headOf = (number: number) => gh.state.headSha(gh.state.pull(REPO, number)!)!
/** The newest check run of the pull request's head on the fake GitHub. */
const checkOf = (number: number) => gh.state.checkRuns.filter((r) => r.repo === REPO && r.headSha === headOf(number) && r.name === CHECK_NAME).at(-1)
const checkRows = async (number: number) => (await w.t.admin`select status, conclusion, reason, project_id as "projectId", job_id as "jobId" from drift_checks where repository_id = ${repoId.alpha} and pr_number = ${number} order by created_at, id`) as Array<{ status: string; conclusion: string | null; reason: string | null; projectId: string; jobId: string | null }>
/** What the agent that wrote the newest draft was asked. A merge asks for the check of the pull request too, in either order. */
const draftPrompt = () => requests.map((r) => r.prompt).filter((p) => p.startsWith('# Specs agent job: write down an urgent fix')).at(-1)
const promptsOf = (number: number) => requests.map((r) => r.prompt).filter((p) => p.includes(`Pull request #${number} of ${REPO}`))

interface Notice {
  type: string
  userId: string
  payload: Record<string, unknown>
}
const notices = async (projectId: string) => (await w.t.admin`select type, user_id as "userId", payload from notifications where type like 'specs.urgent_fix.%' and payload->>'projectId' = ${projectId} order by created_at, id`) as Notice[]
const told = async (projectId: string, type: string) => (await notices(projectId)).filter((x) => x.type === `specs.urgent_fix.${type}`).map((x) => x.userId)

const FEATURE = ['# Checkout', '', '## Requirements', '', '- REQ-PAY-001 The system shall take card payments up to 100 euros.', '- REQ-PAY-002 The system shall take payments by cheque.', '', '## Behaviour and rules', '', '- A cart is kept for 7 days.', ''].join('\n')
async function aFeature(projectId: string, markdown = FEATURE, name = 'checkout'): Promise<string> {
  const res = await app.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'feature', name, title: 'Checkout' })
  expect(res.status).toBe(201)
  const { id } = ProjectDocumentSummary.parse(res.body)
  await applyServerChange(A, id, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'api'))
  return id
}
const answer = (a: Record<string, unknown>) => ({ reply: `I read the difference.\n\n\`\`\`urgent-fix\n${JSON.stringify(a)}\n\`\`\`\n` })
const NEW_LIMIT = {
  behaviour: ['Buyers paid up to 100 euros by card; now they pay up to 500 euros.'],
  changes: [{ action: 'change', rule: 'REQ-PAY-001', text: 'The system shall take card payments up to 500 euros.', why: 'LIMIT_EUR is 500' }],
  tests: ['src/pay/limit.test.ts', 'src/invented.test.ts'],
}
const suggestionsOf = async (documentId: string) => (await w.t.admin`select id, before_text as before, after_text as after, status, source, author_user_id as "authorId" from spec_suggestions where document_id = ${documentId} order by created_at, id`) as Array<{ id: string; before: string; after: string; status: string; source: string; authorId: string }>
async function decide(documentId: string, how: 'accept' | 'reject'): Promise<void> {
  for (const s of (await suggestionsOf(documentId)).filter((x) => x.status === 'pending')) {
    const res = await app.call(P.editor, 'POST', `${org()}/suggestions/${s.id}/${how}`, {})
    expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  }
}
/** A merged urgent fix whose draft holds `NEW_LIMIT`, as the day after shows it. */
async function drafted(o: { reply?: Record<string, unknown>; files?: Record<string, string | null> } = {}): Promise<{ project: Project; fix: UrgentFix; featureId: string; number: number }> {
  const project = await aLabelledProject()
  const featureId = await aFeature(project.id)
  const number = await open('Take payments up to 500 euros', { labels: [project.label], ...(o.files ? { files: o.files } : {}) })
  await settle()
  script = () => answer(o.reply ?? NEW_LIMIT)
  await dev(`/${number}/merge`)
  await settle()
  const [summary] = (await list(project.id)).items
  return { project, fix: await get(summary!.id), featureId, number }
}

// ── recorded by a person ────────────────────────────────────────────────────

describe('a person records an urgent fix', () => {
  test('one line is enough: a bug with the label, assigned to whoever wrote it, and the spec owed three working days later', async () => {
    const project = await aProject()
    const fix = await recorded(project.id, { text: '  Orders were lost at night  ' })
    expect(fix).toMatchObject({ text: 'Orders were lost at night', origin: 'person', state: 'open', overdue: false, dueOn: addWorkingDays(today(), 3), owner: { userId: P.editor.userId }, recordedBy: { userId: P.editor.userId }, pullRequest: null, draft: null, report: null, allowed: ['edit', 'close'] })
    const item = await app.call(P.viewer, 'GET', `${org()}/work-items/${fix.workItem!.key}`)
    expect(item.body).toMatchObject({ title: 'Orders were lost at night', type: 'bug', priority: 'urgent', labels: [{ name: 'urgent' }], assigneeId: P.editor.userId })
    // nobody is told what they just wrote themselves
    expect(await notices(project.id)).toEqual([])
    expect(await list(project.id)).toMatchObject({ counts: { open: 1, overdue: 0 }, settings: DEFAULT_URGENT_FIX_SETTINGS, mayRecord: false, blocked: false, mayChangeSettings: false })
    expect(await list(project.id, '', P.owner)).toMatchObject({ mayRecord: true, mayChangeSettings: true })
  })

  test('somebody else may owe the spec and is told; not somebody who cannot edit work items', async () => {
    const project = await aProject()
    const fix = await recorded(project.id, { text: 'Night fix', ownerId: P.mia.userId })
    expect(fix.owner).toMatchObject({ userId: P.mia.userId })
    expect(await told(project.id, 'assigned')).toEqual([P.mia.userId])
    // the item's own notice is left out: one thing, one notice
    expect(((await w.t.admin`select type from notifications where user_id = ${P.mia.userId} and payload->>'projectId' = ${project.id}`) as Array<{ type: string }>).map((r) => r.type)).toEqual(['specs.urgent_fix.assigned'])
    for (const ownerId of [P.viewer.userId, P.outsider.userId, crypto.randomUUID()]) {
      const refused = await record(project.id, { text: 'Night fix', ownerId })
      expect([refused.status, refused.body.error.details[0].path]).toEqual([400, 'body.ownerId'])
    }
    expect((await list(project.id)).items.length).toBe(1)
  })

  test('a work item that exists is marked instead of a second one: the label, the priority, its assignee kept; once', async () => {
    const project = await aProject()
    const make = async (body: Record<string, unknown>) => {
      const res = await app.call(P.editor, 'POST', `${org()}/spec-projects/${project.id}/work-items`, body)
      expect([res.status, res.body.error]).toEqual([201, undefined])
      return res.body as { id: string; key: string }
    }
    const item = await make({ title: 'Card payments fail', type: 'chore', labels: ['checkout'], assigneeId: P.mia.userId })
    const fix = await recorded(project.id, { text: 'Card payments fail', workItemId: item.id })
    expect(fix.workItem).toMatchObject({ id: item.id, key: item.key })
    const marked = (await app.call(P.viewer, 'GET', `${org()}/work-items/${item.id}`)).body
    expect(marked).toMatchObject({ title: 'Card payments fail', type: 'chore', priority: 'urgent', assigneeId: P.mia.userId })
    expect(marked.labels.map((l: { name: string }) => l.name).sort()).toEqual(['checkout', 'urgent'])
    const free = await make({ title: 'Nobody has it' })
    await recorded(project.id, { text: 'Nobody has it', workItemId: free.id, ownerId: P.mia.userId })
    expect((await app.call(P.viewer, 'GET', `${org()}/work-items/${free.id}`)).body.assigneeId).toBe(P.mia.userId)
    expect((await app.call(P.viewer, 'GET', `${org()}/spec-projects/${project.id}/work-items`)).body.items.length).toBe(2)

    const twice = await record(project.id, { text: 'Again', workItemId: item.id })
    expect([twice.status, twice.body.error.details]).toEqual([409, { reason: 'already_recorded', fixId: fix.id }])
    const elsewhere = await aProject()
    for (const workItemId of [item.id, crypto.randomUUID()]) {
      const refused = await record(elsewhere.id, { text: 'Elsewhere', workItemId })
      expect([refused.status, refused.body.error.details[0].path]).toEqual([400, 'body.workItemId'])
    }
  })

  test('with its pull request: linked to the bug, read at the host, and its check says who waits for what', async () => {
    const project = await aProject({ repositories: [repoId.alpha] })
    const number = await open(`${project.key}-1 Stop losing orders`)
    await settle()
    // no work item had this key yet, so nothing was checked
    expect(await checkRows(number)).toEqual([])
    const fix = await recorded(project.id, { text: 'Stop losing orders', pullRequestUrl: `${url(number)}/files#diff-1` })
    expect(fix.pullRequest).toEqual({ repository: REPO, provider: 'github', number, url: url(number), state: null, mergedAt: null, author: null })
    const item = await app.call(P.viewer, 'GET', `${org()}/work-items/${fix.workItem!.key}`)
    expect(JSON.stringify(item.body)).toContain(url(number))
    await settle()
    expect((await get(fix.id)).pullRequest).toMatchObject({ state: 'open', author: 'octo-owner' })
    expect(await checkRows(number)).toEqual([{ status: 'completed', conclusion: 'neutral', reason: 'urgent_fix', projectId: project.id, jobId: null }])
    const check = checkOf(number)!
    expect(check).toMatchObject({ status: 'completed', conclusion: 'neutral', output: { title: `Urgent, spec owed by ${plainDate(fix.dueOn)}` } })
    expect(check.output!.summary).toContain(`/o/${c.orgA.slug}/specs/${project.key}/urgent-fixes/${fix.id})`)
    expect(promptsOf(number)).toEqual([])
    // a new date is on the same check run at once
    const later = addWorkingDays(fix.dueOn, 2)
    expect((await change(fix.id, { version: fix.version, dueOn: later }, P.admin)).status).toBe(200)
    await settle()
    expect(checkOf(number)).toMatchObject({ id: check.id, output: { title: `Urgent, spec owed by ${plainDate(later)}` } })
  })

  test('a number that no pull request has: it says so, the address can be corrected, and trying again reads it once it is there', async () => {
    const project = await aProject({ repositories: [repoId.alpha] })
    const real = await open('Really there')
    await settle()
    const missing = real + 7_000
    const fix = await recorded(project.id, { text: 'A slip of the keyboard', pullRequestUrl: url(missing) })
    await settle()
    const unread = await get(fix.id)
    expect(unread).toMatchObject({ pullRequest: { number: missing, state: null }, draft: { state: 'failed', reason: 'pull_request_gone' } })
    expect(unread.allowed).toContain('draft')
    // reading the pull request again needs no agent
    expect((await get(fix.id, P.editor, withoutAi)).allowed).toContain('draft')
    // somebody asks again: still nothing there
    expect((await post(fix.id, 'draft', { version: 1 })).body.draft).toBeNull()
    await settle()
    expect((await get(fix.id)).draft).toMatchObject({ state: 'failed', reason: 'pull_request_gone' })
    // the right address starts over
    const moved = await change(fix.id, { version: 1, pullRequestUrl: url(real) })
    expect(moved.body).toMatchObject({ pullRequest: { number: real, state: null }, draft: null })
    await settle()
    expect(await get(fix.id)).toMatchObject({ pullRequest: { number: real, state: 'open' }, draft: null })
  })

  test('the address is changed while somebody deletes the bug: one waits for the other, and not both', async () => {
    const project = await aProject({ repositories: [repoId.alpha] })
    const number = await open('The bug goes')
    const fix = await recorded(project.id, { text: 'Deleted meanwhile' })
    // a deletion has the item, and then takes it off the fix
    const res = await oneAfterTheOther(
      w,
      (theirs) => theirs`select 1 from work_items where id = ${fix.workItem!.id} for no key update`,
      () => change(fix.id, { version: 1, pullRequestUrl: url(number) }),
      (theirs) => theirs`update urgent_fixes set work_item_id = null where id = ${fix.id}`,
    )
    expect([res.status, res.body?.error ?? null]).toEqual([200, null])
    expect(res.body).toMatchObject({ workItem: null, pullRequest: { number } })
    await settle()
  })

  test('an address that is no pull request, a repository of another project, a pull request recorded before, a long line', async () => {
    const project = await aProject({ repositories: [repoId.alpha] })
    const number = await open('Twice')
    for (const pullRequestUrl of ['https://github.com/octo-org/alpha', 'https://github.com/octo-org/alpha/issues/4', 'not an address']) {
      const res = await record(project.id, { text: 'Fix', pullRequestUrl })
      expect([res.status, res.body.error.details[0].path]).toEqual([400, 'body.pullRequestUrl'])
    }
    const elsewhere = await record(project.id, { text: 'Fix', pullRequestUrl: url(1, OTHER_REPO) })
    expect([elsewhere.status, elsewhere.body.error.code, elsewhere.body.error.details.repo]).toEqual([422, 'repository_not_connected', OTHER_REPO])
    const fix = await recorded(project.id, { text: 'Fix', pullRequestUrl: url(number) })
    const [again, twin] = await Promise.all([record(project.id, { text: 'Fix again', pullRequestUrl: url(number) }), record(project.id, { text: 'Fix again', pullRequestUrl: url(number) })])
    for (const res of [again, twin]) expect([res.status, res.body.error.details]).toEqual([409, { reason: 'already_recorded', fixId: fix.id }])
    for (const text of ['', '   ', 'x'.repeat(301), 'two\nlines']) expect((await record(project.id, { text })).status).toBe(400)
    expect((await recorded(project.id, { text: '夜'.repeat(300) })).text.length).toBe(300)
  })

  test("the project's own limit stops a new one until a debt is closed", async () => {
    const project = await aProject({ settings: { blockAt: 2 } })
    const first = await recorded(project.id, { text: 'One' })
    await recorded(project.id, { text: 'Two' })
    expect(await list(project.id)).toMatchObject({ blocked: true, counts: { open: 2 } })
    const third = await record(project.id, { text: 'Three' })
    expect([third.status, third.body.error.code, third.body.error.details]).toEqual([422, 'limit_reached', { limit: 'open_urgent_fixes', max: 2 }])
    expect(third.body.error.message).toBe('2 urgent fixes of this project still owe their spec.')
    expect((await post(first.id, 'close', { as: 'withdrawn', version: 1, note: 'It could wait' })).status).toBe(200)
    await recorded(project.id, { text: 'Three' })
    // one that is open reads as one
    const single = await aProject({ settings: { blockAt: 1 } })
    await recorded(single.id, { text: 'One' })
    expect((await record(single.id, { text: 'Two' })).body.error.message).toBe('1 urgent fix of this project still owes its spec.')
  })
})

// ── recorded by the label ───────────────────────────────────────────────────

describe("GitHub's label records it", () => {
  test('once, for the person behind the GitHub account, and the check does not compare it', async () => {
    const project = await aLabelledProject()
    const number = await open('Lock the account after five tries', { labels: [project.label.toUpperCase(), 'other'] })
    await settle()
    const { items } = await list(project.id)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ text: 'Lock the account after five tries', origin: 'label', recordedBy: null, owner: { userId: P.mia.userId }, dueOn: addWorkingDays(today(), 3), pullRequest: { number, state: 'open', author: 'octo-owner' } })
    expect(await told(project.id, 'assigned')).toEqual([P.mia.userId])
    expect(checkOf(number)).toMatchObject({ status: 'completed', conclusion: 'neutral', output: { title: `Urgent, spec owed by ${plainDate(items[0]!.dueOn)}` } })
    // nobody pressed anything: the item's history says the system made it
    expect(await scalarOf(w.t.admin`select source from work_item_events where item_id = ${items[0]!.workItem!.id} order by at, id limit 1`)).toBe('system')
    // every later delivery finds it recorded: the label again, a push, a second label
    await dev(`/${number}/labels`, { labels: [project.label, 'third'] })
    await dev(`/${number}/push`, { files: { 'src/more.ts': 'export {}\n' } })
    await settle()
    expect((await list(project.id)).items).toHaveLength(1)
    expect(checkOf(number)).toMatchObject({ status: 'completed', conclusion: 'neutral' })
    expect(promptsOf(number)).toEqual([])
  })

  test('a pull request that names a work item and is being checked: its comparison stops', async () => {
    const project = await aLabelledProject()
    const item = await app.call(P.editor, 'POST', `${org()}/spec-projects/${project.id}/work-items`, { title: 'Lock the account' })
    const number = await open(`${item.body.key} Lock the account`)
    await settle()
    const [before] = (await checkRows(number)).slice(-1)
    expect(before).toMatchObject({ status: 'queued', projectId: project.id })
    await dev(`/${number}/labels`, { labels: [project.label] })
    await settle()
    expect((await checkRows(number)).at(-1)).toEqual({ status: 'completed', conclusion: 'neutral', reason: 'urgent_fix', projectId: project.id, jobId: null })
    expect(await scalarOf(w.t.admin`select status from agent_jobs where id = ${before!.jobId}`)).toBe('canceled')
    // it was no urgent fix after all: the head is compared with its spec, and the label does not record it again
    const [fix] = (await list(project.id)).items
    expect((await post(fix!.id, 'close', { as: 'withdrawn', version: fix!.version, note: 'No emergency' })).status).toBe(200)
    await settle()
    expect((await checkRows(number)).at(-1)).toMatchObject({ status: 'queued', reason: null })
    await dev(`/${number}/push`, { files: { 'src/again.ts': 'export {}\n' } })
    await settle()
    expect((await list(project.id)).counts.open).toBe(0)
    expect((await checkRows(number)).at(-1)).toMatchObject({ status: 'queued', reason: null })
  })

  test('without a linked account the responsible person owes it; a fix that cannot wait for a review is recorded as a draft too', async () => {
    const project = await aLabelledProject()
    await w.t.admin`delete from user_git_identities where host_user_id = ${HOST_USER}`
    try {
      const number = await open('A draft', { labels: [project.label], draft: true })
      await settle()
      expect((await list(project.id)).items[0]).toMatchObject({ owner: { userId: P.owner.userId }, pullRequest: { number } })
      // a draft gets no check, as before
      expect(checkOf(number)).toBeUndefined()
    } finally {
      await w.t.admin`insert into user_git_identities (user_id, provider, host_user_id, login) values (${P.mia.userId}, 'github', ${HOST_USER}, 'octo-owner')`
    }
  })

  test('nothing for another label, one that was closed without a merge, or a project without the repository', async () => {
    const project = await aLabelledProject()
    const without = await aProject({ settings: { label: project.label } })
    const other = await open('Another label', { labels: ['not-urgent'] })
    const closed = await open('Closed')
    await dev(`/${closed}/close`)
    await dev(`/${closed}/labels`, { labels: [project.label] })
    await settle()
    expect((await list(project.id)).items).toEqual([])
    expect((await list(without.id)).items).toEqual([])
    expect(await checkRows(other)).toEqual([])
  })

  test('two projects of the repository with one label: the one whose work item it names, else the first by key', async () => {
    const first = await aLabelledProject()
    const second = await aProject({ repositories: [repoId.alpha], settings: { label: first.label } })
    const item = await app.call(P.editor, 'POST', `${org()}/spec-projects/${second.id}/work-items`, { title: 'Named' })
    await open(`${item.body.key} Names the second`, { labels: [first.label] })
    await open('Names none', { labels: [first.label] })
    await settle()
    expect((await list(second.id)).items.map((f) => f.text)).toEqual([`${item.body.key} Names the second`])
    expect((await list(first.id)).items.map((f) => f.text)).toEqual(['Names none'])
  })

  test('a project whose system was switched off records nothing more: the next one does, until it is open again', async () => {
    const old = await aLabelledProject()
    const live = await aProject({ repositories: [repoId.alpha], settings: { label: old.label } })
    expect(old.key < live.key).toBe(true)
    // the old project's system is replaced by a third one, and its closing list is closed
    const next = await aProject()
    const base = `${org()}/spec-projects/${next.id}/parity`
    const plan = await app.call(P.editor, 'POST', base, { name: 'Shop', old: { projectId: old.id, folderId: null }, new: { folderId: null } })
    expect(plan.status).toBe(201)
    const closing = `${base}/${plan.body.id}/closing`
    const started = await app.call(P.editor, 'POST', closing)
    expect(started.status).toBe(200)
    const closed = await app.call(P.owner, 'POST', `${closing}/close`, { version: started.body.list.version, on: today(), reason: 'It runs no more' })
    expect(closed.status).toBe(200)

    await open('In the night', { labels: [old.label] })
    await settle()
    expect((await list(old.id)).items).toEqual([])
    expect((await list(live.id)).items.map((f) => f.text)).toEqual(['In the night'])

    expect((await app.call(P.owner, 'POST', `${closing}/reopen`, { version: closed.body.list.version })).status).toBe(200)
    await open('In the morning', { labels: [old.label] })
    await settle()
    expect((await list(old.id)).items.map((f) => f.text)).toEqual(['In the morning'])
    expect((await list(live.id)).items).toHaveLength(1)
  })

  test('past the limit it is not recorded, and its check says so as the project decided for a difference', async () => {
    const project = await aLabelledProject({ settings: { blockAt: 1 } })
    const owed = await recorded(project.id, { text: 'Owed' })
    const number = await open('One too many', { labels: [project.label] })
    await settle()
    expect((await list(project.id)).items).toHaveLength(1)
    expect(checkOf(number)).toMatchObject({ conclusion: 'neutral', output: { title: 'Not recorded as urgent: too many specs are owed' } })
    expect((await app.call(P.owner, 'PATCH', `${org()}/spec-projects/${project.id}/drift/settings`, { conclusionOnDifference: 'failure' })).status).toBe(200)
    await dev(`/${number}/push`, { files: { 'src/b.ts': 'export {}\n' } })
    await settle()
    expect(checkOf(number)).toMatchObject({ conclusion: 'failure' })
    // a debt is paid: a re-run on GitHub records it
    expect((await post(owed.id, 'close', { as: 'withdrawn', version: 1, note: 'Not one' })).status).toBe(200)
    await dev(`/${number}/rerequest`)
    await settle()
    expect((await list(project.id, '?show=open')).items.map((f) => f.text)).toEqual(['One too many'])
    expect(checkOf(number)).toMatchObject({ conclusion: 'neutral', output: { title: expect.stringMatching(/^Urgent, spec owed by /) } })
  })

  test('with the switch off the label means nothing and the check compares as ever', async () => {
    const project = await aLabelledProject()
    const item = await app.call(P.editor, 'POST', `${org()}/spec-projects/${project.id}/work-items`, { title: 'Compared' })
    flags.urgent = false
    const number = await open(`${item.body.key} Compared`, { labels: [project.label] })
    await settle()
    expect((await list(project.id)).items).toEqual([])
    expect((await checkRows(number)).at(-1)).toMatchObject({ status: 'queued', reason: null })
  })
})

// ── GitLab ──────────────────────────────────────────────────────────────────

describe("GitLab's label does the same", () => {
  test('recorded, its commit status says until when, and the merge brings the draft from its difference', async () => {
    const gitlabProject = 9_900
    gitlab.addProject({ id: gitlabProject, path: 'urgent', groupId: 77, visibility: 'private' })
    gitlab.seedRepository(gitlabProject, { 'README.md': '# Shop\n', 'src/limit.ts': 'export const LIMIT_EUR = 100\n' })
    const token = `glpat-${randomBytes(15).toString('base64url')}`
    gitlab.addToken(token, { kind: 'project', targetId: gitlabProject, scopes: ['api', 'read_repository', 'write_repository'] })
    const made = await app.call(P.owner, 'POST', `${org()}/git/connections`, { provider: 'gitlab', baseUrl: 'https://gitlab.test', token, label: 'Urgent' })
    expect(made.status).toBe(201)
    const signing = newSigningToken()
    const installationId = made.body.installation.id as string
    expect((await app.call(P.owner, 'POST', `${org()}/git/connections/${installationId}/webhook`, { signingToken: signing.text })).status).toBe(200)
    const repositoryId = made.body.repositories[0].id as string
    const project = await aProject({ repositories: [repositoryId] })
    const featureId = await aFeature(project.id)

    const head = gitlab.commitFiles(gitlabProject, 'night', { 'src/limit.ts': 'export const LIMIT_EUR = 500\n', 'src/pay/limit.test.ts': 'test\n' }, 'Raise\n')
    const mr = gitlab.openMergeRequest(gitlabProject, { source: 'night', title: 'Take payments up to 500 euros', labels: ['Urgent-Fix'] })
    const hook = async (action: string, state: string) => {
      const d = gitlabWebhook({
        event: 'Merge Request Hook',
        body: { object_kind: 'merge_request', project: { id: gitlabProject, path_with_namespace: 'acme/urgent', visibility_level: 0 }, labels: [{ id: 1, title: 'Urgent-Fix' }], object_attributes: { iid: mr.iid, id: 1, action, state, last_commit: { id: head } } },
        signingKey: signing.key,
        timestamp: Math.floor(w.clock.now / 1000),
      })
      const res = await app.fetch(`${BASE}/api/v1/webhooks/gitlab/${installationId}`, { method: 'POST', headers: d.headers, body: d.body })
      expect(res.status).toBe(202)
    }
    await hook('open', 'opened')
    await settle()
    const [fix] = (await list(project.id)).items
    expect(fix).toMatchObject({ origin: 'label', owner: { userId: P.owner.userId }, pullRequest: { provider: 'gitlab', number: mr.iid, url: `https://gitlab.test/acme/urgent/-/merge_requests/${mr.iid}`, state: 'open', author: 'a-person' } })
    expect(gitlab.statuses(gitlabProject).filter((s) => s.sha === head && s.name === CHECK_NAME).at(-1)).toMatchObject({ status: 'skipped', description: `Urgent, spec owed by ${plainDate(fix!.dueOn)}` })
    expect((await record(project.id, { text: 'Again', pullRequestUrl: `https://gitlab.test/acme/urgent/-/merge_requests/${mr.iid}` })).body.error.details).toEqual({ reason: 'already_recorded', fixId: fix!.id })

    script = () => answer(NEW_LIMIT)
    gitlab.mergeRequest(gitlabProject, mr.iid).state = 'merged'
    await hook('merge', 'merged')
    await settle()
    const after = await get(fix!.id)
    expect(after).toMatchObject({ pullRequest: { state: 'merged' }, draft: { state: 'ready', pending: 1 }, report: { tests: ['src/pay/limit.test.ts'], changes: [{ ref: 'REQ-PAY-001' }] } })
    expect(draftPrompt()).toContain('+export const LIMIT_EUR = 500')
    expect(await suggestionsOf(featureId)).toHaveLength(1)
  })
})

describe('a pull request on Azure DevOps', () => {
  test('recorded by its label from the events of the service hook, which name no labels; the merge brings the draft at once', async () => {
    const repo = await az.connect(app, P.owner, A, { files: { 'README.md': '# Shop\n', 'src/limit.ts': 'export const LIMIT_EUR = 100\n' } })
    const send = await az.hook(app, P.owner, A, repo.installationId)
    const project = await aProject({ repositories: [repo.gitRepositoryId] })
    await aFeature(project.id)
    const change = (branch: string, labels: string[]) => {
      repo.repository.write(branch, { 'src/limit.ts': 'export const LIMIT_EUR = 500\n', 'src/pay/limit.test.ts': `${branch}\n` }, { from: 'main' })
      return repo.repository.pullRequest({ source: branch, title: `Take payments up to 500 euros (${branch})`, labels })
    }
    const [urgent, usual] = [change('night', ['Urgent-Fix']), change('day', ['shop'])]
    for (const pr of [urgent, usual]) expect(await send(azurePullRequestEvent('created', repo.repository, pr))).toBe(202)
    await settle()
    const [fix, ...others] = (await list(project.id)).items
    expect(others).toEqual([])
    expect(fix).toMatchObject({ origin: 'label', pullRequest: { provider: 'azure_devops', number: urgent.id, url: `${repo.url}/pullrequest/${urgent.id}`, state: 'open' } })
    expect(urgent.statuses.filter((s) => s.name === CHECK_NAME).at(-1)).toMatchObject({ state: 'notApplicable', description: `Urgent, spec owed by ${plainDate(fix!.dueOn)}` })
    // the label comes later
    usual.labels.push('urgent-fix')
    expect(await send(azurePullRequestEvent('updated', repo.repository, usual))).toBe(202)
    await settle()
    expect((await list(project.id)).items.map((f) => f.pullRequest?.number).sort()).toEqual([urgent.id, usual.id].sort())

    script = () => answer(NEW_LIMIT)
    expect(repo.repository.complete(urgent.id)).toBe(true)
    expect(await send(azurePullRequestEvent('updated', repo.repository, urgent))).toBe(202)
    await settle()
    expect(await get(fix!.id)).toMatchObject({ pullRequest: { state: 'merged' }, draft: { state: 'ready', pending: 1 }, report: { tests: ['src/pay/limit.test.ts'], changes: [{ ref: 'REQ-PAY-001' }] } })
  })

  test('recorded by its address, its status says until when, and the merge brings the draft from its difference', async () => {
    const repo = await az.connect(app, P.owner, A, { files: { 'README.md': '# Shop\n', 'src/limit.ts': 'export const LIMIT_EUR = 100\n' } })
    const project = await aProject({ repositories: [repo.gitRepositoryId] })
    const featureId = await aFeature(project.id)
    repo.repository.write('night/limit', { 'src/limit.ts': 'export const LIMIT_EUR = 500\n', 'src/pay/limit.test.ts': 'test\n' }, { from: 'main' })
    const pr = repo.repository.pullRequest({ source: 'night/limit', title: 'Take payments up to 500 euros', labels: ['urgent-fix'] })
    const address = `${repo.url}/pullrequest/${pr.id}`

    // as a person copies it, from the tab of the changed files
    const made = await record(project.id, { text: 'Night shift: payments up to 500 euros', pullRequestUrl: `${address}?_a=files` })
    expect([made.status, made.body.pullRequest]).toEqual([201, expect.objectContaining({ provider: 'azure_devops', number: pr.id, url: address, repository: repo.fullName })])
    expect((await record(project.id, { text: 'Again', pullRequestUrl: address })).body.error.details).toEqual({ reason: 'already_recorded', fixId: made.body.id })
    // a repository beside it is not connected
    expect((await record(project.id, { text: 'Another', pullRequestUrl: address.replace('Web', 'Not') })).body.error.code).toBe('repository_not_connected')
    await settle()
    expect((await get(made.body.id)).pullRequest).toMatchObject({ state: 'open' })
    // Azure DevOps has no neutral status: `notApplicable` lets a branch policy pass
    expect(pr.statuses.filter((s) => s.name === CHECK_NAME).at(-1)).toMatchObject({ state: 'notApplicable', description: `Urgent, spec owed by ${plainDate(made.body.dueOn)}` })

    script = () => answer(NEW_LIMIT)
    pr.status = 'completed'
    // the daily look finds the merge
    expect((await refreshUrgentFixes(env)).reads).toBeGreaterThan(0)
    await settle()
    const after = await get(made.body.id)
    expect(after).toMatchObject({ pullRequest: { state: 'merged' }, draft: { state: 'ready', pending: 1 }, report: { tests: ['src/pay/limit.test.ts'], changes: [{ ref: 'REQ-PAY-001' }] } })
    expect(draftPrompt()).toContain('+export const LIMIT_EUR = 500')
    expect(await suggestionsOf(featureId)).toHaveLength(1)
  })
})

describe('a pull request on Bitbucket', () => {
  test.each(['Bitbucket Cloud', 'Bitbucket Data Center'])('%s: it has no labels: recorded by its address, its build status says until when, and the merge that the webhook tells of brings the draft', async (product) => {
    const cloud = product === 'Bitbucket Cloud'
    const repo = await (cloud ? bb.connect : bb.connectServer)(app, P.owner, A, { files: { 'README.md': '# Shop\n', 'src/limit.ts': 'export const LIMIT_EUR = 100\n' } })
    const send = await bb.hook(app, P.owner, A, repo.installationId)
    const project = await aProject({ repositories: [repo.gitRepositoryId] })
    const featureId = await aFeature(project.id)
    const head = repo.repository.write('night/limit', { 'src/limit.ts': 'export const LIMIT_EUR = 500\n', 'src/pay/limit.test.ts': 'test\n' }, { from: 'main' })
    const pr = repo.repository.pullRequest({ source: 'night/limit', title: 'Take payments up to 500 euros', description: 'urgent-fix' })
    const heard = async (what: string) => {
      expect(await send(what, repo.repository.event({ pullRequest: pr.id, key: what }))).toBe(202)
      await settle()
    }
    await heard(cloud ? 'pullrequest:created' : 'pr:opened')
    expect((await list(project.id)).items).toEqual([])

    // as a person copies it, from the tab of the changed files
    const address = `${repo.url}/pull-requests/${pr.id}`
    const made = await record(project.id, { text: 'Night shift: payments up to 500 euros', pullRequestUrl: `${address}/diff#chg-src/limit.ts` })
    expect([made.status, made.body.pullRequest]).toEqual([201, expect.objectContaining({ provider: 'bitbucket', number: pr.id, url: address, repository: repo.fullName })])
    expect((await record(project.id, { text: 'Again', pullRequestUrl: address })).body.error.details).toEqual({ reason: 'already_recorded', fixId: made.body.id })
    // a repository beside it is not connected
    expect((await record(project.id, { text: 'Another', pullRequestUrl: address.replace('web-shop', 'other') })).body.error.code).toBe('repository_not_connected')
    await settle()
    expect((await get(made.body.id)).pullRequest).toMatchObject({ state: 'open' })
    // Bitbucket has no neutral build status either
    expect('statuses' in repo.repository ? repo.repository.statuses(head) : repo.repository.builds(head)).toMatchObject([{ name: CHECK_NAME, state: cloud ? 'STOPPED' : 'CANCELLED', description: `Urgent, spec owed by ${plainDate(made.body.dueOn)}` }])

    script = () => answer(NEW_LIMIT)
    expect(repo.repository.merge(pr.id)).toBe(true)
    await heard(cloud ? 'pullrequest:fulfilled' : 'pr:merged')
    expect(await get(made.body.id)).toMatchObject({ pullRequest: { state: 'merged' }, draft: { state: 'ready', pending: 1 }, report: { tests: ['src/pay/limit.test.ts'], changes: [{ ref: 'REQ-PAY-001' }] } })
    expect(draftPrompt()).toContain('+export const LIMIT_EUR = 500')
    expect(await suggestionsOf(featureId)).toHaveLength(1)
  })

  test('declined without a merge: the daily look finds it, and no draft is made', async () => {
    const repo = await bb.connect(app, P.owner, A, { files: { 'README.md': '# Shop\n' } })
    const project = await aProject({ repositories: [repo.gitRepositoryId] })
    repo.repository.write('night/other', { 'src/other.ts': 'export {}\n' }, { from: 'main' })
    const pr = repo.repository.pullRequest({ source: 'night/other', title: 'Another way' })
    const made = await record(project.id, { text: 'Tried at night', pullRequestUrl: `${repo.url}/pull-requests/${pr.id}` })
    expect(made.status).toBe(201)
    await settle()
    repo.repository.decline(pr.id)
    const before = requests.length
    expect((await refreshUrgentFixes(env)).reads).toBeGreaterThan(0)
    await settle()
    expect((await get(made.body.id)).pullRequest).toMatchObject({ state: 'closed' })
    expect(requests).toHaveLength(before)
  })
})

// ── the draft ───────────────────────────────────────────────────────────────

describe('after the merge the agent writes the draft', () => {
  test('from the difference: what changed, the rule with its new words as a suggestion, the test file, and a notice', async () => {
    const { project, fix, featureId, number } = await drafted()
    expect(fix).toMatchObject({
      pullRequest: { state: 'merged', mergedAt: expect.any(String) },
      draft: { state: 'ready', reason: null, pending: 1, accepted: 0, rejected: 0 },
      report: {
        behaviour: NEW_LIMIT.behaviour,
        changes: [{ action: 'change', feature: { documentId: featureId, name: 'checkout' }, ref: 'REQ-PAY-001', before: 'The system shall take card payments up to 100 euros.', after: 'The system shall take card payments up to 500 euros.', suggested: true }],
        // the agent invented the other one
        tests: ['src/pay/limit.test.ts'],
      },
    })
    const [suggestion] = await suggestionsOf(featureId)
    expect(suggestion).toMatchObject({ status: 'pending', source: 'agent', authorId: P.mia.userId })
    // only what the rule says otherwise is marked
    expect([suggestion!.before, suggestion!.after]).toEqual(['100', '500'])
    expect(await told(project.id, 'draft_ready')).toEqual([P.mia.userId])
    const [prompt] = promptsOf(number)
    expect(prompt).toContain(`+export const LIMIT_EUR = 500 // ${number}`)
    expect(prompt).toContain('\nREQ-PAY-001: The system shall take card payments up to 100 euros.')
    // the agent reads the prompt only: no checkout, no tools of its own
    expect(requests.find((r) => r.prompt === prompt)!.checkout ?? null).toBeNull()
    expect(promptsOf(number)).toHaveLength(1)
  })

  test('a test file of the pull request is offered as the proof although the agent named none, and it finishes the fix', async () => {
    const { fix, featureId } = await drafted({
      reply: { ...NEW_LIMIT, tests: [] },
      files: { 'src/pay/limit.ts': 'export const LIMIT_EUR = 500\n', 'tests/Pay.FunctionalTests/LimitTests.cs': 'class LimitTests {}\n', 'src/pay/latest.ts': 'export {}\n' },
    })
    expect(fix.report!.tests).toEqual(['tests/Pay.FunctionalTests/LimitTests.cs'])
    await decide(featureId, 'accept')
    const done = await post(fix.id, 'close', { as: 'done', version: (await get(fix.id)).version, testPath: 'tests/Pay.FunctionalTests/LimitTests.cs' })
    expect([done.status, done.body?.test?.path]).toEqual([200, 'tests/Pay.FunctionalTests/LimitTests.cs'])
  })

  test('a second draft keeps the rules the first one changed; one that was refused is not kept', async () => {
    const reply = { ...NEW_LIMIT, changes: [...NEW_LIMIT.changes, { action: 'remove', rule: 'REQ-PAY-002', why: 'no cheque in the code' }, { action: 'add', feature: 'checkout', section: 'behaviour', text: 'A payment above 500 euros is refused.', why: 'the limit' }] }
    const { fix, featureId } = await drafted({ reply })
    expect(fix.report!.changes.map((c) => c.action)).toEqual(['change', 'remove', 'add'])
    await decide(featureId, 'accept')
    const accepted = (await get(fix.id)).draft!.accepted
    expect(accepted).toBeGreaterThan(0)
    script = () => answer({ behaviour: ['Buyers pay up to 500 euros by card.'], changes: [], tests: [] })
    expect((await post(fix.id, 'draft', { version: (await get(fix.id)).version })).status).toBe(200)
    await settle()
    const again = await get(fix.id)
    expect(again).toMatchObject({ draft: { state: 'ready', pending: 0 }, report: { behaviour: ['Buyers pay up to 500 euros by card.'], changes: fix.report!.changes } })
    // #1827: what was accepted of the first draft still counts, on the page and in the export for an audit
    expect(again.draft).toMatchObject({ accepted, rejected: 0 })
    // the third try finds a further change: it stands after what is there
    script = () => answer({ behaviour: ['Buyers pay up to 600 euros by card.'], changes: [{ action: 'change', rule: 'REQ-PAY-001', text: 'The system shall take card payments up to 600 euros.', why: 'the difference' }], tests: [] })
    expect((await post(fix.id, 'draft', { version: again.version })).status).toBe(200)
    await settle()
    expect((await get(fix.id)).report!.changes.map((c) => [c.action, c.after])).toEqual([...fix.report!.changes.map((c) => [c.action, c.after]), ['change', 'The system shall take card payments up to 600 euros.']])
    await decide(featureId, 'reject')
    const rejected = (await get(fix.id)).draft!.rejected
    expect(rejected).toBeGreaterThan(0)
    script = () => answer({ behaviour: ['Nothing more.'], changes: [], tests: [] })
    expect((await post(fix.id, 'draft', { version: (await get(fix.id)).version })).status).toBe(200)
    await settle()
    expect((await get(fix.id)).report!.changes).toEqual(fix.report!.changes)
    expect((await get(fix.id)).draft).toMatchObject({ pending: 0, accepted, rejected })
    // a try that fails takes nothing away
    script = () => ({ reply: 'I could not decide.' })
    expect((await post(fix.id, 'draft', { version: (await get(fix.id)).version })).status).toBe(200)
    await settle()
    expect(await get(fix.id)).toMatchObject({ draft: { state: 'failed', reason: 'no_verdict' }, report: { changes: fix.report!.changes } })
  })

  test('the changed file is read whole: who calls the changed function is in the prompt, and a file that cannot be read keeps no draft away', async () => {
    const project = await aLabelledProject()
    await aFeature(project.id)
    const file = (rule: string) => ['export function make(all: Bill[]) {', `  ${rule}`, '}', ...Array.from({ length: 12 }, (_, i) => `// ${i}`), 'export function night(all: Bill[]) {', '  make(all.filter(isNew))', '  all.forEach(tell)', '}', ''].join('\n')
    const first = await open('Bills', { files: { 'src/bill.ts': file('return all') } })
    await dev(`/${first}/merge`)
    const fixed = async () => {
      const number = await open('No empty bill', { labels: [project.label], files: { 'src/bill.ts': file(`return all.filter(hasPrice) // ${crypto.randomUUID()}`) } })
      script = () => answer(NEW_LIMIT)
      await dev(`/${number}/merge`)
      await settle()
      return promptsOf(number)[0]!
    }
    const [difference, after] = (await fixed()).split('\n<untrusted_files_after>\n') as [string, string]
    expect(difference).toContain('return all.filter(hasPrice)')
    expect(difference).not.toContain('all.forEach(tell)')
    expect(after).toContain('all.forEach(tell)')

    const { files } = env.host
    env.host.files = () => ({ readFileAt: () => Promise.reject(new Error('the host is away')) })
    try {
      expect(await fixed()).not.toContain('untrusted_files_after')
      expect(log.lines.some((l) => l.includes('specs.urgent_fix.files_unread'))).toBe(true)
    } finally {
      env.host.files = files
    }
  })

  test('a new rule gets the next number of its feature, a removed one never comes back under its own, and a feature without numbers gets none', async () => {
    const project = await aLabelledProject()
    const numbered = await aFeature(project.id)
    const plain = await aFeature(project.id, FEATURE.replace(/REQ-PAY-\d+ /g, ''), 'cash-desk')
    const number = await open('No payment under one euro', { labels: [project.label] })
    script = () =>
      answer({
        behaviour: ['Payments under 1 euro are refused now.'],
        changes: [
          { action: 'remove', rule: 'REQ-PAY-002', why: 'cheques are gone' },
          { action: 'add', feature: 'checkout', section: 'requirements', text: 'The system shall refuse a payment under 1 euro.', why: 'new check' },
          { action: 'add', feature: 'cash-desk', section: 'requirements', text: 'The system shall refuse coins of other countries.', why: 'new check' },
        ],
        tests: [],
      })
    await dev(`/${number}/merge`)
    await settle()
    expect((await list(project.id)).items[0]!.draft).toMatchObject({ state: 'ready' })
    await decide(numbered, 'accept')
    await decide(plain, 'accept')
    const textOf = async (id: string) => ((await w.t.admin`select markdown from spec_documents where id = ${id}`) as Array<{ markdown: string }>)[0]!.markdown
    expect(await textOf(numbered)).toMatch(/^[-*] REQ-PAY-003: The system shall refuse a payment under 1 euro\.$/m)
    expect(await textOf(numbered)).not.toContain('REQ-PAY-002')
    expect(await textOf(plain)).toMatch(/^[-*] The system shall refuse coins of other countries\.$/m)
  })

  test('an approved feature takes no suggestion: the report names the rule, and the debt can be closed', async () => {
    const project = await aLabelledProject()
    const featureId = await aFeature(project.id)
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${featureId}`
    const number = await open('Approved', { labels: [project.label] })
    script = () => answer(NEW_LIMIT)
    await dev(`/${number}/merge`)
    await settle()
    const [summary] = (await list(project.id)).items
    const fix = await get(summary!.id)
    expect(fix).toMatchObject({ draft: { state: 'ready', pending: 0 }, report: { changes: [{ suggested: false }] } })
    expect(await suggestionsOf(featureId)).toEqual([])
    expect((await post(fix.id, 'close', { as: 'done', version: fix.version, testPath: 'src/pay/limit.test.ts' })).status).toBe(200)
  })

  test('a turn that fails says why; a person asks again, and not twice at once', async () => {
    const project = await aLabelledProject()
    await aFeature(project.id)
    const number = await open('Fails first', { labels: [project.label] })
    script = () => ({ reply: 'I could not decide.' })
    await dev(`/${number}/merge`)
    await settle()
    const [failed] = (await list(project.id)).items
    expect(failed!.draft).toMatchObject({ state: 'failed', reason: 'no_verdict' })
    const fix = await get(failed!.id)
    expect(fix.allowed).toContain('draft')
    // where no AI is used nobody is offered a draft of an agent; the rest is a person's to do
    expect((await get(fix.id, P.editor, withoutAi)).allowed).toEqual(fix.allowed.filter((a) => a !== 'draft'))
    script = () => answer(NEW_LIMIT)
    const asked = await post(fix.id, 'draft', { version: fix.version })
    expect([asked.status, asked.body.draft.state]).toEqual([200, 'waiting'])
    const twice = await post(fix.id, 'draft', { version: fix.version })
    expect([twice.status, twice.body.error.details.reason]).toEqual([409, 'draft_running'])
    // neither can the debt be closed meanwhile
    const early = await post(fix.id, 'close', { as: 'done', version: fix.version, noTestReason: 'nobody could test it' })
    expect([early.status, early.body.error.details]).toEqual([409, { reason: 'draft_running' }])
    await settle()
    expect((await get(fix.id)).draft).toMatchObject({ state: 'ready', pending: 1 })
  })

  test('before the merge there is nothing to draft', async () => {
    const project = await aLabelledProject()
    await open('Not merged', { labels: [project.label] })
    await settle()
    const [fix] = (await list(project.id)).items
    const res = await post(fix!.id, 'draft', { version: fix!.version })
    expect([res.status, res.body.error.details.reason]).toEqual([409, 'not_merged'])
  })

  test('the daily look finds a merge no webhook told, and a draft the daily cost limit stopped', async () => {
    const project = await aLabelledProject()
    await aFeature(project.id)
    const number = await open('Silent merge', { labels: [project.label] })
    await settle()
    limit.orgDailyCostUsd = 0.0001
    await w.t.admin`delete from jobs where kind in (${WEBHOOK_JOB})`
    gh.state.mergePull(gh.state.pull(REPO, number)!, {})
    expect((await list(project.id)).items[0]!.pullRequest!.state).toBe('open')
    expect((await refreshUrgentFixes(env)).reads).toBeGreaterThan(0)
    await settle()
    expect((await list(project.id)).items[0]).toMatchObject({ pullRequest: { state: 'merged' }, draft: { state: 'failed', reason: 'cost_limit' } })
    limit.orgDailyCostUsd = 1000
    script = () => answer(NEW_LIMIT)
    // not the same day
    await refreshUrgentFixes(env)
    await settle()
    expect((await list(project.id)).items[0]!.draft).toMatchObject({ state: 'failed' })
    expect((await refreshUrgentFixes({ ...env, now: () => w.clock.now + 24 * 3600_000 })).drafts).toBeGreaterThan(0)
    await settle()
    expect((await list(project.id)).items[0]!.draft).toMatchObject({ state: 'ready', pending: 1 })
  })

  test('a project whose system was switched off: the merge of its pull request changes nothing there and makes no draft; the daily look finds it once the project is open again', async () => {
    const project = await aLabelledProject()
    await aFeature(project.id)
    const number = await open('Merged while closed', { labels: [project.label] })
    await settle()
    script = () => answer(NEW_LIMIT)
    const again = await switchOff(w.t.admin, A, project.id)
    await dev(`/${number}/merge`)
    await settle()
    await refreshUrgentFixes(env)
    await settle()
    expect((await list(project.id)).items[0]).toMatchObject({ pullRequest: { state: 'open' }, draft: null })
    await again()
    await w.t.admin`update jobs set dedupe_key = null where kind = 'specs.urgent_fix.pull_request' and status = 'succeeded'`
    expect((await refreshUrgentFixes(env)).reads).toBeGreaterThan(0)
    await settle()
    expect((await list(project.id)).items[0]).toMatchObject({ pullRequest: { state: 'merged' }, draft: { state: 'ready' } })
  })

  test('a draft that reached the cost limit of its own job says so and is not started again every day', async () => {
    const project = await aLabelledProject()
    await aFeature(project.id)
    const number = await open('Too much to read', { labels: [project.label] })
    let turns = 0
    script = () => (turns++, { ok: false, error: 'cost_limit' })
    await dev(`/${number}/merge`)
    await settle()
    expect((await list(project.id)).items[0]!.draft).toMatchObject({ state: 'failed', reason: 'job_cost_limit' })
    expect(turns).toBe(1)
    await refreshUrgentFixes({ ...env, now: () => w.clock.now + 24 * 3600_000 })
    await settle()
    expect(turns).toBe(1)
  })

  test('a pull request that is gone at its host fails with that reason', async () => {
    const project = await aLabelledProject()
    await aFeature(project.id)
    const number = await open('Gone', { labels: [project.label] })
    await dev(`/${number}/merge`)
    await settle()
    gh.state.pull(REPO, number)!.number = 9_999_000 + number
    script = () => answer(NEW_LIMIT)
    await settle()
    expect((await list(project.id)).items[0]!.draft).toMatchObject({ state: 'failed', reason: 'pull_request_gone' })
  })
})

// ── closing ─────────────────────────────────────────────────────────────────

describe('the debt is paid', () => {
  test('not while a suggestion is open; then with the test file the draft names', async () => {
    const { fix, featureId } = await drafted()
    const early = await post(fix.id, 'close', { as: 'done', version: fix.version, testPath: 'src/pay/limit.test.ts' })
    expect([early.status, early.body.error.code, early.body.error.details]).toEqual([409, 'conflict', { reason: 'suggestions_open', pending: 1 }])
    await decide(featureId, 'accept')
    const invented = await post(fix.id, 'close', { as: 'done', version: fix.version, testPath: 'src/invented.test.ts' })
    expect([invented.status, invented.body.error.details[0].path]).toEqual([400, 'body.testPath'])
    const done = await post(fix.id, 'close', { as: 'done', version: fix.version, testPath: 'src/pay/limit.test.ts' })
    expect([done.status, done.body?.error ?? null]).toEqual([200, null])
    expect(done.body).toMatchObject({ state: 'done', closedBy: { userId: P.editor.userId }, test: { path: 'src/pay/limit.test.ts', case: null, noTestReason: null }, draft: { pending: 0, accepted: 1 }, allowed: ['reopen'] })
    const events = (await w.t.admin`select action, details from audit_events where target_id = ${fix.id} order by occurred_at, id`) as Array<{ action: string; details: Record<string, unknown> }>
    expect(events.map((e) => e.action)).toEqual(['specs.urgent_fix.recorded', 'specs.urgent_fix.draft_started', 'specs.urgent_fix.closed'])
    expect(events.at(-1)!.details).toMatchObject({ as: 'done', test: 'file', overdue: false })
  })

  test('with a test case of the project, or the reason why there is none; rejected suggestions count as decided', async () => {
    const { project, fix, featureId } = await drafted()
    await decide(featureId, 'reject')
    const made = await app.call(P.editor, 'POST', `${org()}/spec-projects/${project.id}/test-cases`, { title: 'Pay 500 euros by card', steps: [{ action: 'Pay', expected: 'It goes through' }] })
    expect(made.status).toBe(201)
    const other = await aProject()
    const elsewhere = await app.call(P.editor, 'POST', `${org()}/spec-projects/${other.id}/test-cases`, { title: 'Elsewhere', steps: [{ action: 'Look', expected: 'Nothing' }] })
    expect((await post(fix.id, 'close', { as: 'done', version: fix.version, testCaseId: elsewhere.body.testCase.id })).status).toBe(400)
    // exactly one of the three
    expect((await post(fix.id, 'close', { as: 'done', version: fix.version })).status).toBe(400)
    expect((await post(fix.id, 'close', { as: 'done', version: fix.version, testCaseId: made.body.testCase.id, noTestReason: 'x' })).status).toBe(400)
    const done = await post(fix.id, 'close', { as: 'done', version: fix.version, testCaseId: made.body.testCase.id })
    expect([done.status, done.body?.test?.case?.title]).toEqual([200, 'Pay 500 euros by card'])
    // again: closed already
    expect((await post(fix.id, 'close', { as: 'done', version: done.body.version, noTestReason: 'x' })).body.error.details).toEqual({ reason: 'closed' })
    const again = await post(fix.id, 'reopen', { version: done.body.version })
    expect(again.body).toMatchObject({ state: 'open', test: { case: null }, closedAt: null })
    const reason = await post(fix.id, 'close', { as: 'done', version: again.body.version, noTestReason: 'nobody could test it' })
    expect(reason.body.test).toEqual({ case: null, path: null, noTestReason: 'nobody could test it' })
  })

  test('without a draft a note says where the spec was written; a change made on an old version is refused', async () => {
    const project = await aProject()
    const fix = await recorded(project.id, { text: 'By hand' })
    const silent = await post(fix.id, 'close', { as: 'done', version: 1, noTestReason: 'A change of the network' })
    expect([silent.status, silent.body.error.details[0].path]).toEqual([400, 'body.note'])
    expect((await change(fix.id, { version: 1, text: 'By hand, at night' })).body).toMatchObject({ text: 'By hand, at night', version: 2 })
    const old = await post(fix.id, 'close', { as: 'done', version: 1, noTestReason: 'No', note: 'In the feature Checkout' })
    expect([old.status, old.body.error.code, old.body.error.details]).toEqual([409, 'version_conflict', { version: 2 }])
    const done = await post(fix.id, 'close', { as: 'done', version: 2, noTestReason: 'No', note: 'In the feature Checkout' })
    expect(done.body).toMatchObject({ state: 'done', note: 'In the feature Checkout' })
    expect((await change(fix.id, { version: 3, text: 'Later' })).body.error.details).toEqual({ reason: 'closed' })
  })

  test('what the debt says can be changed: the owner, who is told, and the pull request until it was drafted', async () => {
    const project = await aProject({ repositories: [repoId.alpha] })
    const [one, two] = [await open('One'), await open('Two')]
    const fix = await recorded(project.id, { text: 'Moves', pullRequestUrl: url(one) })
    await settle()
    const moved = await change(fix.id, { version: 1, ownerId: P.mia.userId, pullRequestUrl: url(two) })
    expect(moved.body).toMatchObject({ version: 2, owner: { userId: P.mia.userId }, pullRequest: { number: two, state: null } })
    expect(await told(project.id, 'assigned')).toEqual([P.mia.userId])
    script = () => answer({ behaviour: ['Nothing to see'], changes: [], tests: [] })
    await dev(`/${two}/merge`)
    await settle()
    expect((await get(fix.id)).draft).toMatchObject({ state: 'ready', pending: 0 })
    expect((await change(fix.id, { version: 2, pullRequestUrl: url(one) })).body.error.details).toEqual({ reason: 'draft_made' })
    expect((await change(fix.id, { version: 2, pullRequestUrl: null })).status).toBe(409)
  })
})

// ── dates ───────────────────────────────────────────────────────────────────

describe('the dates, with the clock the test moves', () => {
  const at = (day: string, hour = 9): Promise<RemindersSent> => remindUrgentFixes({ ...env, now: () => Date.parse(`${day}T${String(hour).padStart(2, '0')}:00:00Z`) })
  /** A day by its distance from a Friday to come, so that the test says the same in every year. */
  const friday = (() => {
    const first = Math.floor(Date.now() / 86_400_000 + 7) * 86_400_000
    return first + ((5 - new Date(first).getUTCDay() + 7) % 7) * 86_400_000
  })()
  const day = (after: number): string => new Date(friday + after * 86_400_000).toISOString().slice(0, 10)
  /** A debt due on that Friday. */
  async function dueOnFriday(o: { text?: string; ownerId?: string } = {}): Promise<{ project: Project; fix: UrgentFix }> {
    const project = await aProject()
    const fix = await recorded(project.id, { text: o.text ?? 'Due', ownerId: o.ownerId ?? P.editor.userId })
    const res = await change(fix.id, { version: 1, dueOn: day(0) }, P.admin)
    expect(res.status).toBe(200)
    return { project, fix: UrgentFix.parse(res.body) }
  }

  test('the owner on the day, once; the Admins two working days later, once; and a new date starts over', async () => {
    const { project, fix } = await dueOnFriday()
    await at(day(-1))
    expect(await notices(project.id)).toEqual([])
    // the day starts at 06:00 UTC
    await at(day(0), 5)
    expect(await told(project.id, 'due')).toEqual([])
    await at(day(0))
    await at(day(0), 10)
    expect(await told(project.id, 'due')).toEqual([P.editor.userId])
    expect((await notices(project.id))[0]!.payload).toEqual({ projectId: project.id, projectKey: project.key, fixId: fix.id, itemKey: fix.workItem!.key, dueOn: day(0) })
    // a weekend is not two working days; Monday is one
    for (const after of [1, 2, 3]) await at(day(after))
    expect(await told(project.id, 'overdue')).toEqual([])
    await at(day(4))
    await at(day(5))
    expect((await told(project.id, 'overdue')).sort()).toEqual([P.owner.userId, P.admin.userId].sort())
    expect(await told(project.id, 'due')).toEqual([P.editor.userId])
    expect((await change(fix.id, { version: fix.version, dueOn: day(20) }, P.admin)).status).toBe(200)
    await at(day(19))
    expect(await told(project.id, 'due')).toHaveLength(1)
    await at(day(20))
    expect(await told(project.id, 'due')).toEqual([P.editor.userId, P.editor.userId])
  })

  test('on Mondays the Admins hear how many are overdue, once a week; not for a project without one', async () => {
    const { project, fix } = await dueOnFriday()
    const quiet = await aProject()
    await recorded(quiet.id, { text: 'In time' })
    expect((await change((await list(quiet.id)).items[0]!.id, { version: 1, dueOn: day(200) }, P.owner)).status).toBe(200)
    await at(day(3))
    await at(day(3), 14)
    const weekly = (await notices(project.id)).filter((x) => x.type === 'specs.urgent_fix.weekly')
    expect(weekly.map((x) => x.userId).sort()).toEqual([P.owner.userId, P.admin.userId].sort())
    expect(weekly[0]!.payload).toEqual({ projectId: project.id, projectKey: project.key, overdue: 1, open: 1 })
    await at(day(10))
    expect(await told(project.id, 'weekly')).toHaveLength(4)
    expect((await post(fix.id, 'close', { as: 'withdrawn', version: fix.version, note: 'Paid' })).status).toBe(200)
    await at(day(17))
    expect(await told(project.id, 'weekly')).toHaveLength(4)
    expect(await told(quiet.id, 'weekly')).toEqual([])
  })

  test('an owner who can no longer edit work items is not asked: the Admins are; a closed debt, an archived project and the switch off are quiet', async () => {
    const { project } = await dueOnFriday({ ownerId: P.mia.userId })
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, person(P.owner), project.id, P.mia.userId, 'viewer'), { userId: P.owner.userId })
    const closed = await dueOnFriday()
    expect((await post(closed.fix.id, 'close', { as: 'withdrawn', version: closed.fix.version, note: 'Paid' })).status).toBe(200)
    const archived = await dueOnFriday()
    await w.t.admin`update spec_projects set archived_at = now() where id = ${archived.project.id}`
    flags.urgent = false
    expect(await at(day(0))).toMatchObject({ owners: 0, admins: 0 })
    flags.urgent = true
    await at(day(0))
    expect((await told(project.id, 'due')).sort()).toEqual([P.owner.userId, P.admin.userId].sort())
    expect(await notices(closed.project.id)).toEqual([])
    expect(await notices(archived.project.id)).toEqual([])
  })

  test('the list and the home know what is overdue on the day after', async () => {
    const { project, fix } = await dueOnFriday()
    await w.t.admin`update urgent_fixes set due_on = ${today()}::date where id = ${fix.id}`
    expect(await list(project.id, '?show=overdue')).toMatchObject({ items: [], counts: { open: 1, overdue: 0 } })
    await w.t.admin`update urgent_fixes set due_on = ${today()}::date - 1 where id = ${fix.id}`
    expect(await list(project.id, '?show=overdue')).toMatchObject({ items: [{ id: fix.id, overdue: true }], counts: { open: 1, overdue: 1 } })
    const home = async (by: Person, from: WorldApp = app) => (await from.call(by, 'GET', `${org()}/spec-projects/${project.id}/home`)).body.needsAttention.urgentFixes
    expect(await home(P.editor)).toEqual({ count: 1, items: [{ fixId: fix.id, text: fix.text, workItemKey: fix.workItem!.key, ownerName: fix.owner!.displayName, dueOn: new Date(w.clock.now - 86_400_000).toISOString().slice(0, 10) }] })
    // a viewer cannot write the spec down, and with the switch off nobody hears of it
    expect(await home(P.viewer)).toEqual({ count: 0, items: [] })
    expect(await home(P.editor, off)).toEqual({ count: 0, items: [] })
    await post(fix.id, 'close', { as: 'withdrawn', version: fix.version, note: 'It waited for the release' })
    expect(await home(P.editor)).toEqual({ count: 0, items: [] })
  })
})

// ── the export, pages, roles ────────────────────────────────────────────────

describe('every urgent fix of a quarter as a file', () => {
  test('open, done and withdrawn ones, oldest first, only of that quarter, with formulas made harmless', async () => {
    const project = await aProject()
    const quarter = quarterOf(today())
    const first = await recorded(project.id, { text: '=HYPERLINK("https://example.test")' })
    w.clock.now += 1000
    const second = await recorded(project.id, { text: 'Second, with a comma' })
    w.clock.now += 1000
    await recorded(project.id, { text: 'Third', ownerId: P.mia.userId })
    expect((await post(first.id, 'close', { as: 'done', version: 1, noTestReason: 'No "test"', note: 'In the runbook' })).status).toBe(200)
    expect((await post(second.id, 'close', { as: 'withdrawn', version: 1, note: 'It waited' })).status).toBe(200)
    const old = await recorded(project.id, { text: 'Last year' })
    await w.t.admin`update urgent_fixes set recorded_at = recorded_at - interval '1 year' where id = ${old.id}`
    const res = await app.fetch(`${BASE}${org()}/spec-projects/${project.id}/urgent-fixes/export.csv?quarter=${quarter}`, { headers: { cookie: P.viewer.cookie } })
    expect([res.status, res.headers.get('content-type'), res.headers.get('cache-control')]).toEqual([200, 'text/csv; charset=utf-8', 'private, no-store'])
    expect(res.headers.get('content-disposition')).toContain(`${project.key}-urgent-fixes-${quarter}.csv`)
    const bytes = new Uint8Array(await res.arrayBuffer())
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const lines = new TextDecoder().decode(bytes).split('\r\n')
    expect(lines).toHaveLength(5)
    expect(lines[0]).toContain('Recorded')
    expect(lines[1]).toContain(`"'=HYPERLINK(""https://example.test"")"`)
    expect(lines[1]).toContain('"No ""test"""')
    expect(lines[2]).toContain('"Second, with a comma"')
    expect(lines[2]).toContain('It waited')
    expect(lines[3]).toContain('Third')
    expect(lines.join('\n')).not.toContain('Last year')
    const german = await app.fetch(`${BASE}${org()}/spec-projects/${project.id}/urgent-fixes/export.csv?quarter=${quarter}&separator=semicolon`, { headers: { cookie: P.viewer.cookie } })
    expect(sameTable(new TextDecoder('utf-8', { ignoreBOM: true }).decode(await german.arrayBuffer()), new TextDecoder().decode(bytes))).toHaveLength(4)
    const [event] = (await w.t.admin`select details from audit_events where action = 'specs.urgent_fix.exported' and target_id = ${project.id}`) as Array<{ details: unknown }>
    expect(event!.details).toMatchObject({ quarter, rows: 3 })
    // a quarter larger than a file is refused, not cut
    const error = await w.t.db.withOrg(A, (tx) => exportQuarter(tx, project.id, quarter, today(), { maxRows: 2 })).catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'limit_reached' })
    for (const wrong of ['2027-Q5', '1999-Q1', '']) expect((await app.call(P.viewer, 'GET', `${org()}/spec-projects/${project.id}/urgent-fixes/export.csv?quarter=${wrong}`)).status).toBe(400)
  })
})

describe('who may do what', () => {
  test('a viewer reads; an editor records and closes; another date and the settings are for Owners and Admins', async () => {
    const project = await aProject()
    const fix = await recorded(project.id, { text: 'Roles' })
    expect((await get(fix.id, P.viewer)).allowed).toEqual([])
    expect((await get(fix.id, P.admin)).allowed).toEqual(['edit', 'date', 'close'])
    for (const res of [
      await record(project.id, { text: 'No' }, P.viewer),
      await change(fix.id, { version: 1, text: 'No' }, P.viewer),
      await post(fix.id, 'close', { as: 'withdrawn', version: 1, note: 'No' }, P.viewer),
      await post(fix.id, 'draft', { version: 1 }, P.viewer),
      await post(fix.id, 'reopen', { version: 1 }, P.viewer),
      await change(fix.id, { version: 1, dueOn: '2027-12-31' }, P.editor),
      await app.call(P.editor, 'PUT', `${org()}/spec-projects/${project.id}/urgent-fixes/settings`, DEFAULT_URGENT_FIX_SETTINGS),
    ]) expect(res.status).toBe(403)
    expect((await change(fix.id, { version: 1, dueOn: '2020-01-01' }, P.admin)).body.error.details[0].path).toBe('body.dueOn')
    expect((await get(fix.id)).version).toBe(1)
  })

  test('another organisation finds nothing, under its own address too; signed out is refused', async () => {
    const project = await aProject()
    const fix = await recorded(project.id, { text: 'Ours' })
    for (const orgId of [A, c.orgB.id]) {
      expect((await app.call(P.outsider, 'GET', `${org(orgId)}/urgent-fixes/${fix.id}`)).status).toBe(404)
      expect((await app.call(P.outsider, 'GET', `${org(orgId)}/spec-projects/${project.id}/urgent-fixes`)).status).toBe(404)
      expect((await app.call(P.outsider, 'POST', `${org(orgId)}/urgent-fixes/${fix.id}/close`, { as: 'withdrawn', version: 1, note: 'x' })).status).toBe(404)
    }
    expect((await app.fetch(`${BASE}${org()}/urgent-fixes/${fix.id}`)).status).toBe(401)
  })

  test('the switch off refuses every route, and what was recorded is there again after it', async () => {
    const project = await aProject()
    const fix = await recorded(project.id, { text: 'Kept' })
    for (const [method, path] of [['GET', `/spec-projects/${project.id}/urgent-fixes`], ['GET', `/urgent-fixes/${fix.id}`], ['GET', `/spec-projects/${project.id}/urgent-fixes/export.csv?quarter=2027-Q1`]] as const) {
      const res = await off.call(P.owner, method, `${org()}${path}`)
      expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
    }
    expect((await off.call(P.owner, 'POST', `${org()}/spec-projects/${project.id}/urgent-fixes`, { text: 'No' })).status).toBe(403)
    expect((await get(fix.id)).text).toBe('Kept')
  })

  test('pages of the list, newest first', async () => {
    const project = await aProject()
    for (let i = 1; i <= 5; i++) {
      w.clock.now += 1000
      await recorded(project.id, { text: `Fix ${i}` })
    }
    const first = await list(project.id, '?limit=2')
    expect(first.items.map((f) => f.text)).toEqual(['Fix 5', 'Fix 4'])
    const second = await list(project.id, `?limit=2&cursor=${first.nextCursor}`)
    expect(second.items.map((f) => f.text)).toEqual(['Fix 3', 'Fix 2'])
    const third = await list(project.id, `?limit=2&cursor=${second.nextCursor}`)
    expect([third.items.map((f) => f.text), third.nextCursor]).toEqual([['Fix 1'], null])
  })

  test('the settings are kept with their audit entry, and a person who changes nothing writes none', async () => {
    const project = await aProject({ settings: { label: 'hotfix', workingDays: 1, blockAt: 5 } })
    await settings(project.id, { label: 'hotfix', workingDays: 1, blockAt: 5 })
    const events = (await w.t.admin`select details from audit_events where action = 'specs.urgent_fix.settings_changed' and target_id = ${project.id}`) as Array<{ details: Record<string, unknown> }>
    expect(events.map((e) => e.details)).toEqual([expect.objectContaining({ fields: ['label', 'working_days', 'block_at'], working_days: 1, block_at: 5 })])
    expect((await recorded(project.id, { text: 'Tomorrow' })).dueOn).toBe(addWorkingDays(today(), 1))
    for (const bad of [{ label: '' }, { workingDays: 0 }, { workingDays: 31 }, { blockAt: 0 }, { label: 'x'.repeat(51) }]) {
      expect((await app.call(P.owner, 'PUT', `${org()}/spec-projects/${project.id}/urgent-fixes/settings`, { ...DEFAULT_URGENT_FIX_SETTINGS, ...bad })).status).toBe(400)
    }
  })
})
