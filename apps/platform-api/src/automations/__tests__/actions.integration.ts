/**
 * SAG-04 M3 on PostgreSQL: the actions and the kill switch. Run now (or a trigger) queues a run and its
 * `automations.run` job; the job, claimed as the worker claims it, does the action:
 *
 * - `agent_job` through SAG-01's real `createAgentJob` (its env with this file's config and kill switch; the job is
 *   never dispatched): the job's requester, source, automation and cost limit; the trigger's document when the action
 *   names none; SAG-01's day's cost refusal (skipped `quota_exceeded`, five in a row pause the automation `failing`);
 *   the job's `specs.agent_job.finished` activity ends the run with its status and cost;
 * - `cloud_task` through a recording double of HND-02's `startCloudTask` that stores the cloud run as HND-02 does
 *   (`work_item_runs` with `automation_run_id`): the mode, pull requests, budget and sources; the watchdog ends the run
 *   with the cloud run, or `lost`; a refusal; a cloud run's own events never start its automation again;
 * - `webhook` to a fake receiver reached through `safeFetch` with a fake resolver: the body and secret headers (PLT-09
 *   secrets read by name), refusals before any connection, 4xx, the immediate and the deferred retries
 *   (`automations.webhook_retry` at 5, 30 and 60 minutes);
 *
 * and Pause all and the kill switch (OPS-16's flag and `AUTOMATIONS_DISABLED`) cancelling queued and running runs and
 * stopping their agent jobs and cloud runs within a minute, Resume, a deleted automation's work stopped, a chain of
 * three automations stopped at depth 3, the run job's last attempt, retention, the audit rows and the metrics.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type Db, type JobQueue } from '@nexgile/db'
import { CLOUD_RUN_DAILY_BUDGET_LIMIT_KEY } from '@nexgile/platform-client'
import { createFakeRunnerCalls } from '../../../test/helpers/fake-runner-calls.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../test/helpers/two-orgs.ts'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import type { SpecsAgentConfig } from '../../config.ts'
import { changeFlag } from '../../flags/store.ts'
import { cloudTaskMode, type StartCloudTaskInput } from '../../handoff/start-cloud-task.ts'
import { ApiError } from '../../http/errors.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { recordSpecsEvent, registerSpecsActivityJobs, specsActivityJobKind, type SpecsVerb } from '../../specs/activity.ts'
import { planSuggestions } from '../../specs/agent-jobs/block-diff.ts'
import { registerDocumentJobKinds, writeBlockSuggestions } from '../../specs/agent-jobs/document-kinds.ts'
import { agentJobsEnvOf } from '../../specs/agent-jobs/env.ts'
import { agentJobKind, configureAgentJobs, finishJob, keepJobUsage, type AgentJobsEnv, type CreateAgentJobInput } from '../../specs/agent-jobs/service.ts'
import { agentDayCost } from '../../specs/agent-jobs/limits.ts'
import { readJob } from '../../specs/agent-jobs/store.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { startCollab, type CollabService } from '../../specs/collab/index.ts'
import { archiveProject, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, restoreProject, type SpecsContext } from '../../specs/store.ts'
import { automationActionsOf, type AutomationActionsEnv } from '../actions/env.ts'
import { AUTOMATION_RUNS_SUBSCRIBER, registerAutomationActionJobs, startAutomationRunWatch } from '../actions/index.ts'
import { agentJobInput } from '../actions/run.ts'
import { RETENTION_JOB, RUN_JOB, STOP_JOB, WATCHDOG_JOB, WEBHOOK_RETRY_JOB } from '../actions/queue.ts'
import { sweepAutomationRuns } from '../actions/retention.ts'
import { automationsEnvOf } from '../routes.ts'
import { registerAutomationJobs, startAutomationTriggers } from '../triggers/index.ts'
import { lockRun, readAutomation } from '../store.ts'
import { endRun } from '../service.ts'
import { matchingTriggers } from '../triggers/activity.ts'
import { EVENT_JOB } from '../triggers/queue.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let A = ''
let sctx: SpecsContext
let registry: JobRegistry
let queue: JobQueue
let agentEnv: AgentJobsEnv
let workspaceId = ''
let stopTriggers: () => void = () => undefined
let stopWatch: () => void = () => undefined
/** SPC-02's co-editing service: an agent job's suggestions are written into the live document through it. */
let collab: CollabService | null = null
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
const ACTIVITY_JOB = specsActivityJobKind('automations')
const RUNS_ACTIVITY_JOB = specsActivityJobKind(AUTOMATION_RUNS_SUBSCRIBER)
let keys = 0

/** SAG-01's config as this file sets it (the day's cost limit is lowered by one test). */
const cfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 25, orgConcurrentJobs: 3, personJobsPerHour: 1000, mcpUrl: 'http://localhost:8080/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 180_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 60, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }
/** The operator switch AUTOMATIONS_DISABLED, as the env of every job reads it. */
const operator = { disabled: false }

// ---- the doubles: what SAG-01 got, what HND-02 got, what the webhook receiver got ----

const agentInputs: CreateAgentJobInput[] = []
const cloudInputs: StartCloudTaskInput[] = []
const cloudStops: string[] = []
const cloud = { refuse: null as ApiError | null, store: true }
/** A webhook receiver: each URL's answers in turn (the last one repeats). */
const answers = new Map<string, number[]>()
const received: Array<{ url: string; method: string; body: string; headers: Record<string, string> }> = []
const DNS: Record<string, string[]> = { 'hooks.example.com': ['93.184.216.34'], 'inside.example.com': ['10.0.0.5'], 'other.example.com': ['93.184.216.35'] }

let actions: AutomationActionsEnv

function buildActions(): AutomationActionsEnv {
  const real = automationActionsOf(w.deps)
  return {
    ...real,
    async createAgentJob(tx, input) {
      agentInputs.push(input)
      return real.createAgentJob(tx, input)
    },
    async startCloudTask(input) {
      cloudInputs.push(input)
      if (cloud.refuse) throw cloud.refuse
      const id = Bun.randomUUIDv7()
      if (!cloud.store) return { runId: id }
      // as HND-02's createCloudTaskRun stores it (the thread is the dispatcher's, not this double's)
      const repo = await repositoryOf(input.projectId)
      await w.t.admin`
        insert into work_item_runs (id, org_id, project_id, work_item_id, task_title, task_prompt, enabled_source_slugs, workspace_id, repository_id,
                                    requested_by, source, automation_run_id, budget_usd, mode, open_pull_request, status, created_at, updated_at)
        values (${id}, ${input.orgId}, ${input.projectId}, null, 'Automation task', ${input.prompt ?? 'item'}, ${`{${(input.enabledSourceSlugs ?? []).join(',')}}`}::text[],
                ${workspaceId}, ${repo}, ${input.runAs}, 'automation', ${input.automationRunId ?? null}, ${input.budgetUsd}, ${cloudTaskMode(input.permissionMode)},
                ${input.openPullRequest ?? true}, 'running', now(), now())`
      return { runId: id }
    },
    async stopCloudRun(_orgId, cloudRunId) {
      cloudStops.push(cloudRunId)
      const rows = await w.t.admin`
        update work_item_runs set status = 'stopped', error_code = 'thread_stopped', finished_at = now(), updated_at = now()
        where id = ${cloudRunId} and status in ('queued', 'starting', 'running', 'needs_you') returning id`
      return rows.length > 0
    },
    webhook: {
      resolve: async (host) => DNS[host] ?? ['93.184.216.99'],
      async fetch(url, init) {
        received.push({ url, method: String(init.method), body: String(init.body ?? ''), headers: { ...(init.headers as Record<string, string>) } })
        const list = answers.get(url) ?? [200]
        const status = list.length > 1 ? (list.shift() as number) : (list[0] as number)
        return new Response('the receiver says something long that is never stored', { status })
      },
      sleep: async () => undefined,
    },
  }
}

const envOf = () => ({ ...automationsEnvOf(w.deps), limits: { ...automationsEnvOf(w.deps).limits, disabled: operator.disabled } })

// ---- helpers ----

const org = () => `/api/v1/orgs/${A}`
const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => w.call(who, method, path, body, headers)

async function project(): Promise<{ id: string; key: string; specId: string; requirementsId: string }> {
  const key = `AC${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Actions ${key}`, key, description: 'SAG-04 M3', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      const made = await createSpec(tx, sctx, actor, p.id, { name: `Spec ${key}`, type: 'feature', markdown: { requirements: '# Requirements Document: Automations\n' } })
      const requirements = made.documents.find((d) => d.kind === 'requirements')
      return { id: p.id, key, specId: made.spec.id, requirementsId: requirements!.id }
    },
    { userId: P.owner.userId },
  )
}

/** Another spec of the project (one agent job per document at a time). */
async function spec(projectId: string): Promise<{ specId: string; requirementsId: string }> {
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, { name: `More ${++keys}`, type: 'feature', markdown: { requirements: '# Requirements Document: More\n' } })
      return { specId: made.spec.id, requirementsId: made.documents.find((d) => d.kind === 'requirements')!.id }
    },
    { userId: P.owner.userId },
  )
}

/** A document of the project itself, made as its owner. */
async function projectDocument(projectId: string, kind: 'product' | 'steering', name: string): Promise<string> {
  const made = await call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind, name, title: name })
  if (made.status !== 201) throw new Error(`the ${kind} document answered ${made.status} ${made.text}`)
  const [doc] = (await w.t.admin`select id::text as id from spec_documents where project_id = ${projectId} and kind = ${kind} and name = ${name}`) as Array<{ id: string }>
  return doc!.id
}

const repos = new Map<string, string>()
/** A repository of A connected to the project (HND-02's runs name one). */
async function repositoryOf(projectId: string): Promise<string> {
  const known = repos.get(projectId)
  if (known) return known
  const k = (Date.now() % 1_000_000) * 100 + ++keys
  const inst = Bun.randomUUIDv7()
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${A}, 'github', ${String(51_000_000 + k)}, ${`act-${k}`}, 'organization', 'selected', now(), now())`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${A}, ${inst}, 'github', ${String(52_000_000 + k)}, ${`act-${k}/repo`}, 'main', true, ${`http://127.0.0.1:4110/act-${k}/repo`}, ${`http://127.0.0.1:4110/act-${k}/repo.git`}, now())`
  await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id, created_at) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${id}, now())`
  repos.set(projectId, id)
  return id
}

async function automation(projectId: string, body: Record<string, unknown>, who: Person = P.editor): Promise<Record<string, any>> {
  const a = await call(who, 'POST', `${org()}/spec-projects/${projectId}/automations`, { name: 'Act', trigger: { type: 'work_item_created' }, ...body })
  if (a.status !== 201) throw new Error(`create answered ${a.status} ${a.text}`)
  return a.body.automation
}

async function runNow(id: string, who: Person = P.editor): Promise<Record<string, any>> {
  const r = await call(who, 'POST', `${org()}/automations/${id}/run-now`, {})
  if (r.status !== 202) throw new Error(`run-now answered ${r.status} ${r.text}`)
  return r.body.run
}

function jobContext(kind: string, job: { id: string; orgId: string | null; attempt: number; maxAttempts: number }, at: number, db: Db = w.t.db): JobContext {
  return { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db, queue, now: () => new Date(at) }
}

/** Claims the due jobs of `kind` and runs them as the worker does, at `at` (the world's time); each run's error, or null. */
async function runJobs(kind: string, at = w.clock.now): Promise<Array<Error | null>> {
  const def = registry.get(kind)
  if (!def) throw new Error(`${kind} is not registered`)
  const out: Array<Error | null> = []
  for (const job of await queue.claim('act-worker', [kind], 100, 60)) {
    try {
      await def.handler(job.payload, jobContext(kind, job, at))
      await queue.complete(job.id, 'act-worker')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'act-worker', err)
      out.push(err as Error)
    }
  }
  return out
}

/** The queued jobs of `kind` for a run (payload and due time). */
async function jobsOf(kind: string, runId: string): Promise<Array<{ id: string; orgId: string; payload: Record<string, any>; runAt: Date; attempts: number; maxAttempts: number }>> {
  return (await w.t.admin`
    select id, org_id as "orgId", payload, run_at as "runAt", attempts, max_attempts as "maxAttempts" from jobs
    where kind = ${kind} and status = 'queued' and payload->>'runId' = ${runId} order by run_at, id`) as never
}

/** Runs the first queued job of `kind` for the run at `at` (as the worker would then, attempt as given); marks it done. */
async function runAt(kind: string, runId: string, at: number, attempt = 1): Promise<void> {
  const [job] = await jobsOf(kind, runId)
  if (!job) throw new Error(`no queued ${kind} job for ${runId}`)
  await registry.get(kind)!.handler(job.payload, jobContext(kind, { id: job.id, orgId: job.orgId, attempt, maxAttempts: job.maxAttempts }, at))
  await w.t.admin`update jobs set status = 'done', finished_at = now() where id = ${job.id}`
}

/** The run job of a run, run now. */
const act = (runId: string, at = w.clock.now) => runAt(RUN_JOB, runId, at)

const runRow = async (id: string) =>
  ((await w.t.admin`
    select status, skipped_reason as "skippedReason", error_code as "errorCode", agent_job_id as "agentJobId", thread_ref as "threadRef",
      webhook_status as "webhookStatus", cost_usd::float8 as "costUsd", started_at as "startedAt", finished_at as "finishedAt", chain_depth as "chainDepth"
    from automation_runs where id = ${id}`) as Array<Record<string, any>>)[0]

const automationRow = async (id: string) => ((await w.t.admin`select paused_reason as "pausedReason", failure_streak as "failureStreak" from automations where id = ${id}`) as Array<Record<string, any>>)[0]

const agentJob = async (id: string) =>
  ((await w.t.admin`select status, source, requested_by as "requestedBy", automation_id as "automationId", max_cost_usd::float8 as "maxCostUsd", spec_id as "specId", document_id as "documentId", target, error_code as "errorCode" from agent_jobs where id = ${id}`) as Array<Record<string, any>>)[0]

/** SAG-01 ends a job as its dispatcher would (its activity row and the subscriber job with it). */
async function finishAgentJob(jobId: string, status: 'succeeded' | 'failed', costUsd: number): Promise<void> {
  await w.t.db.withOrg(A, async (tx) => {
    const job = await readJob(tx, jobId, { lock: true })
    await finishJob(agentEnv, tx, job!, { status, ...(status === 'failed' ? { errorCode: 'turn_failed' } : {}), usage: { model: 'deepseek-chat', inputTokens: 100, outputTokens: 50, costUsd } })
  })
}

async function activity<V extends SpecsVerb>(projectId: string, verb: V, objectType: string, objectId: string, data: Record<string, unknown>, sourceRef?: string): Promise<string> {
  const row = await w.t.db.withOrg(A, (tx) =>
    recordSpecsEvent(tx, sctx, {
      projectId,
      verb,
      objectType,
      objectId,
      source: sourceRef ? 'automation' : 'person',
      actorUserId: P.editor.userId,
      ...(sourceRef ? { sourceRef } : {}),
      data: data as never,
    }),
  )
  return row.id
}

/** The activity subscriber's jobs, then the event jobs they enqueued. */
async function deliver(): Promise<void> {
  expect((await runJobs(ACTIVITY_JOB)).filter(Boolean)).toEqual([])
  expect((await runJobs(EVENT_JOB)).filter(Boolean)).toEqual([])
}

const runsOf = async (automationId: string) =>
  (await w.t.admin`select id, status, skipped_reason as "skippedReason", error_code as "errorCode", chain_depth as "chainDepth" from automation_runs where automation_id = ${automationId} order by created_at, id`) as Array<Record<string, any>>

async function setFlag(key: string, on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    key,
    (before) => {
      const { denyOrgs, enabled: _enabled, ...rest } = before ?? { enabled: true }
      const deny = (denyOrgs ?? []).filter((id) => id !== A)
      if (!on) deny.push(A)
      return { ...rest, enabled: true, ...(deny.length > 0 ? { denyOrgs: deny } : {}) }
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `SAG-04 test: ${key} ${on ? 'on' : 'off'}` },
  )
  await w.deps.flags.refresh()
}

async function secret(name: string, value: string): Promise<void> {
  await w.t.db.withOrg(A, (tx) => w.deps.keys.secrets.put(tx, { userId: P.owner.userId, requestId: `act-${++keys}`, ip: '127.0.0.1', userAgent: null }, { scope: 'org' }, name, { value, kind: 'webhook_secret' }))
}

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'act')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000, maxSpecsPerProject: 1000, maxDocumentsPerProject: 5000 }, now: () => w.clock.now }
  registry = new JobRegistry()
  queue = createJobQueue(w.t.db)
  registerDocumentJobKinds()
  agentEnv = { ...agentJobsEnvOf(w.deps), config: cfg, flagEnabled: () => true, runnerCalls: createFakeRunnerCalls().deps }
  configureAgentJobs(agentEnv)
  actions = buildActions()
  workspaceId = Bun.randomUUIDv7()
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider)
    values (${workspaceId}, ${A}, 'Automation tasks', ${P.editor.userId}, 'interactive', 'stopped', 'stopped', 'fake')`
  collab = await startCollab({
    db: w.t.db,
    config: { ...w.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300 },
    logger: w.deps.logger,
    authenticator: w.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  stopTriggers = startAutomationTriggers({ db: w.t.db, logger: log.logger, bus: null })
  stopWatch = startAutomationRunWatch({ db: w.t.db, logger: log.logger, env: envOf })
  registerSpecsActivityJobs(registry)
  registerAutomationJobs(registry, envOf)
  registerAutomationActionJobs(registry, () => ({ ...envOf(), actions }))
}, 120_000)

afterAll(async () => {
  stopTriggers()
  stopWatch()
  await collab?.close()
  configureAgentJobs(null)
  // no webhook URL path, body, header value or prompt in a log line or an audit row of automations
  const logs = log.lines.join('\n')
  const audit = ((await w.t.admin`select details::text as t from audit_events where action like 'automations.%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  for (const leak of ['s3cr3t-token', '/hooks/secret-path', 'Summarise the open items']) expect([leak, logs.includes(leak) || audit.includes(leak)]).toEqual([leak, false])
  await w?.close()
})

// ---- agent jobs ----

describe('agent_job', () => {
  test('Run now: SAG-01 gets the job as the run-as person, from the automation, at its cost limit; the job ending ends the run with its cost', async () => {
    const p = await project()
    const a = await automation(p.id, { action: { type: 'agent_job', kind: 'refine', target: 'requirements', specId: p.specId, instruction: 'Tighten the wording' }, restrictions: { maxCostUsdPerRun: 0.5 } })
    const queued = await runNow(a.id)
    expect(queued.status).toBe('queued')
    expect((await jobsOf(RUN_JOB, queued.id)).length).toBe(1)
    await act(queued.id)
    const run = await runRow(queued.id)
    expect([run.status, run.startedAt !== null, run.agentJobId !== null]).toEqual(['running', true, true])
    expect(await agentJob(run.agentJobId)).toMatchObject({ status: 'queued', source: 'automation', requestedBy: P.editor.userId, automationId: a.id, maxCostUsd: 0.5, specId: p.specId, documentId: p.requirementsId, target: 'requirements' })
    expect(agentInputs.at(-1)).toMatchObject({ instruction: 'Tighten the wording', source: 'automation' })
    // the run job ran twice (at least once delivery): one job
    await w.t.admin`update jobs set status = 'queued', finished_at = null where kind = ${RUN_JOB} and payload->>'runId' = ${queued.id}`
    await act(queued.id)
    expect(((await w.t.admin`select count(*)::int as n from agent_jobs where automation_id = ${a.id}`) as Array<{ n: number }>)[0]!.n).toBe(1)

    await finishAgentJob(run.agentJobId, 'succeeded', 0.0123)
    expect((await runJobs(RUNS_ACTIVITY_JOB)).filter(Boolean)).toEqual([])
    expect(await runRow(queued.id)).toMatchObject({ status: 'succeeded', costUsd: 0.0123, errorCode: null })
    const finished = (await auditRows(w.t.admin, A, 'automations.run_finished')).find((r) => r.target_id === queued.id)
    expect(finished?.details).toEqual({ automationId: a.id, runId: queued.id, status: 'succeeded', skippedReason: null, errorCode: null, costUsd: 0.0123 })
    expect(log.lines.some((l) => l.includes('"event":"automations.run_started"') && l.includes(queued.id))).toBe(true)
  })

  test('its suggestions are the automation\'s, for the run-as person: "Automation <name>" by them, with the job kept for the Agent tab', async () => {
    const p = await project()
    const a = await automation(p.id, { name: 'Tighten requirements', action: { type: 'agent_job', kind: 'refine', target: 'requirements', specId: p.specId } })
    const queued = await runNow(a.id)
    await act(queued.id)
    const jobId = (await runRow(queued.id)).agentJobId as string
    const job = await w.t.db.withOrg(A, (tx) => readJob(tx, jobId))
    const base = '# Requirements Document: Automations\n'
    const plan = planSuggestions({ base, reply: `${base}\nSessions end after 15 idle minutes.\n`, kind: 'requirements' })
    expect(plan.suggestions.length).toBe(1)
    const written = await writeBlockSuggestions(agentEnv, job!, { usage: { model: 'deepseek-chat', inputTokens: 1, outputTokens: 1, costUsd: 0.001 } }, p.requirementsId, plan)
    expect(written.outcome).toEqual({ suggestionCount: 1, skippedCount: 0 })
    const rows = (await w.t.admin`select source, source_ref, author_user_id::text as author from spec_suggestions where document_id = ${p.requirementsId}`) as Array<Record<string, any>>
    expect(rows).toEqual([{ source: 'automation', source_ref: { automationId: a.id, automationName: 'Tighten requirements', agentRunId: jobId, model: 'deepseek-chat' }, author: P.editor.userId }])
  })

  test("without a spec in the action, the trigger's document is refined; a failed job fails the run with its code; nothing to refine fails with SAG-01's code", async () => {
    const p = await project()
    await deliver() // the project's own spec came before the automation
    const a = await automation(p.id, { trigger: { type: 'document_created', kinds: ['requirements'] }, action: { type: 'agent_job', kind: 'refine' } })
    const more = await spec(p.id)
    await deliver()
    const [run] = await runsOf(a.id)
    expect(run?.status).toBe('queued')
    await act(run!.id)
    const started = await runRow(run!.id)
    expect(await agentJob(started.agentJobId)).toMatchObject({ specId: more.specId, documentId: more.requirementsId, target: 'requirements' })
    await finishAgentJob(started.agentJobId, 'failed', 0.002)
    await runJobs(RUNS_ACTIVITY_JOB)
    expect(await runRow(run!.id)).toMatchObject({ status: 'failed', errorCode: 'turn_failed', costUsd: 0.002 })
    expect((await automationRow(a.id)).failureStreak).toBe(1)

    // Run now has no document: SAG-01 refuses the input with its own code
    const manual = await runNow(a.id)
    await act(manual.id)
    expect(await runRow(manual.id)).toMatchObject({ status: 'failed', errorCode: 'invalid_target', agentJobId: null, startedAt: null })
  })

  test('what fired it is the work of each kind of job: a check of a whole spec, another document of the spec, a new spec of any kind, a steering document', async () => {
    const p = await project()
    /** Runs a Test of the automation on the record; what SAG-01 was asked for. */
    const input = async (id: string, recordId: string) => {
      const made = await call(P.editor, 'POST', `${org()}/automations/${id}/test`, { recordId })
      expect([made.status, made.text.slice(0, 200)]).toEqual([202, expect.any(String)])
      await act(made.body.run.id)
      const run = await runRow(made.body.run.id)
      expect([run.status, run.errorCode]).toEqual(['running', null])
      await finishAgentJob(run.agentJobId, 'succeeded', 0)
      await runJobs(RUNS_ACTIVITY_JOB)
      const { kind, target, specId, documentId, instruction } = agentInputs.at(-1)!
      return { kind, target, specId, documentId, instruction }
    }
    const edited = { type: 'document_edited', quietMinutes: 10 }
    const none = { target: undefined, documentId: undefined, instruction: undefined }

    // Analyze requirements takes the spec alone: it was sent the document and an instruction, and refused each run
    const analyze = await automation(p.id, { trigger: edited, action: { type: 'agent_job', kind: 'analyze_requirements', instruction: 'Look at the limits' } })
    expect(await input(analyze.id, p.requirementsId)).toEqual({ ...none, kind: 'analyze_requirements', specId: p.specId })
    // a work item's spec, with no document named
    const itemId = Bun.randomUUIDv7()
    await w.t.admin`insert into work_items (id, org_id, project_id, spec_id, number, title, created_at, updated_at) values (${itemId}, ${A}, ${p.id}, ${p.specId}, 901, 'Lock after five', now(), now())`
    const onItem = await automation(p.id, { trigger: { type: 'work_item_created' }, action: { type: 'agent_job', kind: 'analyze_requirements' } })
    expect(await input(onItem.id, itemId)).toEqual({ ...none, kind: 'analyze_requirements', specId: p.specId })

    // the requirements were edited, the steering document "tech" is the project's: neither is the document that fired it
    const tech = await projectDocument(p.id, 'steering', 'tech')
    const steering = await automation(p.id, { trigger: edited, action: { type: 'agent_job', kind: 'refine', target: 'steering-tech', instruction: 'Keep it short' } })
    expect(await input(steering.id, p.requirementsId)).toEqual({ kind: 'refine', target: 'steering-tech', specId: undefined, documentId: tech, instruction: 'Keep it short' })
    // the edited steering document itself, when the action names none
    const own = await automation(p.id, { trigger: { ...edited, kinds: ['steering'] }, action: { type: 'agent_job', kind: 'refine' } })
    expect(await input(own.id, tech)).toEqual({ ...none, kind: 'refine', target: 'steering-tech', specId: undefined, documentId: tech })

    // a Refine of the design when the requirements were edited: the document that fired it is not sent as the design
    const run = { triggerSummary: { type: 'document_edited', objectType: 'spec_document', objectId: p.requirementsId, documentId: p.requirementsId } }
    const wanted = { projectId: p.id, id: Bun.randomUUIDv7(), trigger: edited, triggers: [edited], action: { type: 'agent_job', kind: 'refine', target: 'design' } }
    const asked = await w.t.db.withOrg(A, (tx) => agentJobInput(tx, wanted as never, run as never, { runAsUserId: P.editor.userId, maxCostUsd: 1 } as never))
    expect([asked.target, asked.specId, asked.documentId]).toEqual(['design', p.specId, undefined])
    // a new spec with no kind chosen: its first document
    const born = { triggerSummary: { type: 'document_created', objectType: 'spec', objectId: p.specId } }
    const first = await w.t.db.withOrg(A, (tx) => agentJobInput(tx, { ...wanted, trigger: { type: 'document_created' }, triggers: [{ type: 'document_created' }], action: { type: 'agent_job', kind: 'refine' } } as never, born as never, { runAsUserId: P.editor.userId, maxCostUsd: 1 } as never))
    expect([first.target, first.specId, first.documentId]).toEqual(['requirements', p.specId, undefined])
  })

  test('a job that no trigger gives a spec, or a Refine that nothing gives a document, is not saved; a document it cannot work on starts no run', async () => {
    const p = await project()
    const refused = async (trigger: Record<string, unknown>, action: Record<string, unknown>) => {
      const r = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/automations`, { name: 'No work', trigger, action: { type: 'agent_job', ...action } })
      return [r.status, r.body.error?.details?.[0]?.path]
    }
    const nightly = { type: 'schedule', cron: '0 1 * * *', timezone: 'UTC' }
    for (const kind of ['refine', 'analyze_requirements', 'check_against_code']) expect(await refused(nightly, { kind })).toEqual([400, 'body.action.specId'])
    expect(await refused({ type: 'feedback_created' }, { kind: 'refine', target: 'design' })).toEqual([400, 'body.action.specId'])
    expect(await refused({ type: 'document_edited', kinds: ['product'] }, { kind: 'refine' })).toEqual([400, 'body.action.specId'])
    expect(await refused({ type: 'document_edited', kinds: ['steering'] }, { kind: 'analyze_requirements' })).toEqual([400, 'body.action.specId'])
    expect(await refused({ type: 'work_item_created' }, { kind: 'refine' })).toEqual([400, 'body.action.target'])
    expect(await refused({ type: 'document_edited' }, { kind: 'refine', specId: p.specId })).toEqual([400, 'body.action.target'])

    await projectDocument(p.id, 'steering', 'tech')
    const product = await projectDocument(p.id, 'product', 'overview')
    // "every kind of document" is each kind the editor lists: a skill is none, and a product document is none of a job's
    const [skill] = (await w.t.admin`select id::text as id from spec_documents where project_id = ${p.id} and kind = 'skill' limit 1`) as Array<{ id: string }>
    const job = await automation(p.id, { trigger: { type: 'document_edited' }, action: { type: 'agent_job', kind: 'refine' } })
    const prompt = await automation(p.id, { trigger: { type: 'document_edited' }, action: { type: 'agent_prompt', instructions: 'Say what changed.' } })
    const offered = async (id: string) => new Set(((await call(P.editor, 'GET', `${org()}/automations/${id}/test-records`)).body.items as Array<{ kind: string }>).map((r) => r.kind))
    expect([(await offered(job.id)).has('product'), (await offered(job.id)).has('steering')]).toEqual([false, true])
    expect([(await offered(prompt.id)).has('product'), (await offered(prompt.id)).has('skill')]).toEqual([true, false])
    const matches = (id: string, documentId: string) =>
      w.t.db.withOrg(A, async (tx) => (await matchingTriggers(tx, (await readAutomation(tx, id))!, ['document_edited'], { verb: 'specs.document.changed', objectType: 'spec_document', objectId: documentId, data: {} })).length)
    expect([await matches(job.id, p.requirementsId), await matches(job.id, product), await matches(prompt.id, product), await matches(prompt.id, skill!.id)]).toEqual([1, 0, 1, 0])
  })

  test("SAG-01's day's cost limit: skipped quota_exceeded with the limit key, nothing kept of the job; five in a row pause it failing", async () => {
    const p = await project()
    const a = await automation(p.id, { action: { type: 'agent_job', kind: 'refine', target: 'requirements', specId: p.specId } })
    const before = cfg.orgDailyCostUsd
    cfg.orgDailyCostUsd = 0.5
    try {
      for (let i = 0; i < 5; i++) {
        const run = await runNow(a.id)
        await act(run.id)
        expect(await runRow(run.id)).toMatchObject({ status: 'skipped', skippedReason: 'quota_exceeded', errorCode: 'specs.agent.daily_cost', agentJobId: null })
      }
    } finally {
      cfg.orgDailyCostUsd = before
    }
    expect(await automationRow(a.id)).toEqual({ pausedReason: 'failing', failureStreak: 5 })
    expect(((await w.t.admin`select count(*)::int as n from agent_jobs where automation_id = ${a.id}`) as Array<{ n: number }>)[0]!.n).toBe(0)
    const sixth = await runNow(a.id).catch(() => null)
    expect(sixth === null || sixth.status === 'skipped').toBe(true)
  })

  test('while other work of the agent holds the rest of the day, runs wait their turn, which is no failure of theirs; after half an hour one says why it did not start', async () => {
    const p = await project()
    const jobOf = () => automation(p.id, { action: { type: 'agent_job', kind: 'refine', target: 'requirements', specId: p.specId } })
    const first = await runNow((await jobOf()).id, P.owner)
    const [before, clock] = [cfg.orgDailyCostUsd, w.clock.now]
    try {
      await act(first.id)
      const holder = (await runRow(first.id)).agentJobId as string
      const { spentUsd, heldUsd } = await w.t.db.withOrg(A, (tx) => agentDayCost(tx, A, w.clock.now))
      expect(heldUsd).toBeGreaterThan(0)
      // no cent is left beside what the first run's job may cost
      cfg.orgDailyCostUsd = spentUsd
      const other = await project()
      const third = await project()
      const waiting = await automation(other.id, { action: { type: 'agent_job', kind: 'refine', target: 'requirements', specId: other.specId } })
      const unlucky = await automation(third.id, { action: { type: 'agent_job', kind: 'refine', target: 'requirements', specId: third.specId } })
      const [run, late] = [await runNow(waiting.id, P.owner), await runNow(unlucky.id, P.owner)]
      for (let i = 0; i < 3; i++) {
        await act(run.id)
        expect(await runRow(run.id)).toMatchObject({ status: 'queued', skippedReason: null, errorCode: null, agentJobId: null })
        const next = await jobsOf(RUN_JOB, run.id)
        expect(next.map((job) => job.runAt.getTime())).toEqual([w.clock.now + 60_000])
        w.clock.now += 60_000
      }
      expect(await automationRow(waiting.id)).toEqual({ pausedReason: null, failureStreak: 0 })
      // the other work ends and cost less than it might have: the run starts by itself
      await finishAgentJob(holder, 'succeeded', 0)
      await act(run.id)
      expect(await runRow(run.id)).toMatchObject({ status: 'running', errorCode: null, agentJobId: expect.any(String) })
      // now that run holds it, and does so for half an hour
      await w.t.admin`update automation_runs set created_at = ${new Date(w.clock.now - 29 * 60_000)} where id = ${late.id}`
      await act(late.id)
      expect(await runRow(late.id)).toMatchObject({ status: 'queued' })
      w.clock.now += 60_000
      await act(late.id)
      expect(await runRow(late.id)).toMatchObject({ status: 'skipped', skippedReason: 'quota_exceeded', errorCode: 'specs.agent.daily_cost.held', agentJobId: null })
      expect(await jobsOf(RUN_JOB, late.id)).toEqual([])
      expect(await automationRow(unlucky.id)).toEqual({ pausedReason: null, failureStreak: 1 })
      await finishAgentJob((await runRow(run.id)).agentJobId, 'succeeded', 0)
    } finally {
      cfg.orgDailyCostUsd = before
      w.clock.now = clock
    }
  })

  test("the run job's last attempt: the run ends failed run_error; an earlier one is retried", async () => {
    const p = await project()
    const a = await automation(p.id, { action: { type: 'agent_job', kind: 'refine', target: 'requirements', specId: p.specId } })
    const run = await runNow(a.id)
    const realCreate = actions.createAgentJob
    actions.createAgentJob = async () => {
      throw new Error('the runner registry is down (test)')
    }
    try {
      const [job] = await jobsOf(RUN_JOB, run.id)
      const handler = registry.get(RUN_JOB)!.handler
      await expect(handler(job!.payload, jobContext(RUN_JOB, { id: job!.id, orgId: A, attempt: 1, maxAttempts: 5 }, w.clock.now))).rejects.toThrow('down (test)')
      expect((await runRow(run.id)).status).toBe('queued')
      await expect(handler(job!.payload, jobContext(RUN_JOB, { id: job!.id, orgId: A, attempt: 5, maxAttempts: 5 }, w.clock.now))).rejects.toThrow('down (test)')
      expect(await runRow(run.id)).toMatchObject({ status: 'failed', errorCode: 'run_error' })
    } finally {
      actions.createAgentJob = realCreate
    }
  })
})

// ---- cloud tasks ----

/** DeepSeek (`deepseek-chat`) for the C8 check below; read from the environment, never printed. */
const DEEPSEEK_KEY = process.env.DEEPSEEK_API_KEY ?? ''

describe.skipIf(!DEEPSEEK_KEY)('agent_job with DeepSeek (C8)', () => {
  test("a refine automation: the real model answers SAG-01's prompt; the change is the automation's suggestion and the run succeeds", async () => {
    const p = await project()
    const requirements = ['# Requirements Document: Automations', '', '## Requirement 1', '', '**User Story:** As a person, I want my session to end when idle, so that nobody else uses it.', '', '#### Acceptance Criteria', '', '1. WHEN a session is idle THEN the system SHALL end it', ''].join('\n')
    await w.t.admin`update spec_documents set markdown = ${requirements} where id = ${p.requirementsId}`
    const a = await automation(p.id, { name: 'Nightly tightening', action: { type: 'agent_job', kind: 'refine', target: 'requirements', specId: p.specId, instruction: 'Say after how many idle minutes (15) the session ends.' } })
    const queued = await runNow(a.id)
    await act(queued.id)
    const jobId = (await runRow(queued.id)).agentJobId as string
    const job = (await w.t.db.withOrg(A, (tx) => readJob(tx, jobId)))!
    const kind = agentJobKind('refine')!
    const plan = await w.t.db.withOrg(A, (tx) => kind.buildRequest(tx, job, { repositoryAvailable: false, modelWords: true }))
    expect(plan.prompt).toContain('# Specs agent job')

    const started = Date.now()
    const res = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${DEEPSEEK_KEY}` },
      body: JSON.stringify({ model: 'deepseek-chat', messages: [{ role: 'user', content: plan.prompt }], temperature: 0 }),
      signal: AbortSignal.timeout(120_000),
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { choices: Array<{ message: { content: string } }>; usage?: { prompt_tokens: number; completion_tokens: number } }
    const reply = body.choices[0]!.message.content
    const outcome = await kind.onResult(agentEnv, job, { jobId, sessionId: 'deepseek', ok: true, reply, usage: { model: 'deepseek-chat', inputTokens: body.usage?.prompt_tokens ?? 0, outputTokens: body.usage?.completion_tokens ?? 0, costUsd: 0.001 } }, plan.context)
    expect(outcome).not.toHaveProperty('error')
    const count = (outcome as { suggestionCount: number }).suggestionCount
    expect(count).toBeGreaterThan(0)
    const rows = (await w.t.admin`select source, source_ref, author_user_id::text as author, after_text from spec_suggestions where document_id = ${p.requirementsId}`) as Array<Record<string, any>>
    expect(rows.length).toBe(count)
    for (const r of rows) expect(r).toMatchObject({ source: 'automation', source_ref: { automationId: a.id, automationName: 'Nightly tightening', agentRunId: jobId, model: 'deepseek-chat' }, author: P.editor.userId })
    expect(rows.some((r) => /15/.test(String(r.after_text)))).toBe(true)

    await finishAgentJob(jobId, 'succeeded', 0.001)
    expect((await runJobs(RUNS_ACTIVITY_JOB)).filter(Boolean)).toEqual([])
    expect(await runRow(queued.id)).toMatchObject({ status: 'succeeded' })
    console.log(`[sag-04] C8 DeepSeek: ${count} suggestion(s) from the automation's refine job in ${Date.now() - started} ms`)
  })
})

describe('cloud_task', () => {
  test("safe by default: mode chat, no pull request, no sources; the watchdog ends the run with the cloud run's status and cost", async () => {
    const p = await project()
    const a = await automation(p.id, { action: { type: 'cloud_task', prompt: 'Summarise the open items' } })
    const run = await runNow(a.id)
    await act(run.id)
    const input = cloudInputs.at(-1)!
    expect(input).toMatchObject({ orgId: A, projectId: p.id, prompt: 'Summarise the open items', permissionMode: 'safe', openPullRequest: false, budgetUsd: 1, runAs: P.editor.userId, automationRunId: run.id, enabledSourceSlugs: [] })
    expect(cloudTaskMode(input.permissionMode)).toBe('chat')
    const started = await runRow(run.id)
    expect(started.status).toBe('running')
    const cloudRunId = started.threadRef.cloudRunId as string
    expect(((await w.t.admin`select enabled_source_slugs as s, mode, open_pull_request as pr from work_item_runs where id = ${cloudRunId}`) as Array<Record<string, any>>)[0]).toEqual({ s: [], mode: 'chat', pr: false })

    // the watchdog every 30 seconds: still running, then finished
    const [tick] = await jobsOf(WATCHDOG_JOB, run.id)
    expect(tick!.runAt.getTime() - started.startedAt.getTime()).toBe(30_000)
    await runAt(WATCHDOG_JOB, run.id, w.clock.now + 30_000)
    expect((await runRow(run.id)).status).toBe('running')
    await w.t.admin`update work_item_runs set status = 'finished', spent_usd = 0.42, finished_at = now() where id = ${cloudRunId}`
    await runAt(WATCHDOG_JOB, run.id, w.clock.now + 60_000)
    expect(await runRow(run.id)).toMatchObject({ status: 'succeeded', costUsd: 0.42 })
    expect(await jobsOf(WATCHDOG_JOB, run.id)).toEqual([])
  })

  test("an Admin's restrictions: allow-all, pull requests and exactly ['linear'] as the session's sources", async () => {
    const p = await project()
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, P.admin.userId, 'admin'), { userId: P.owner.userId })
    const a = await automation(
      p.id,
      { action: { type: 'cloud_task', prompt: 'Implement the item' }, restrictions: { cloudTaskPermissionMode: 'allow-all', mayOpenPullRequests: true, allowedSourceSlugs: ['linear'] } },
      P.admin,
    )
    const run = await runNow(a.id, P.admin)
    await act(run.id)
    expect(cloudInputs.at(-1)).toMatchObject({ permissionMode: 'allow-all', openPullRequest: true, enabledSourceSlugs: ['linear'], runAs: P.admin.userId })
    const cloudRunId = (await runRow(run.id)).threadRef.cloudRunId as string
    expect(((await w.t.admin`select enabled_source_slugs as s, mode from work_item_runs where id = ${cloudRunId}`) as Array<Record<string, any>>)[0]).toEqual({ s: ['linear'], mode: 'code' })
  })

  test('a person without a cloud workspace for the project: the run is skipped no_workspace; the automation is not paused and nobody is told that they lost access', async () => {
    const p = await project()
    const a = await automation(p.id, { action: { type: 'cloud_task', prompt: 'Count the services' } })
    cloud.refuse = new ApiError('run_as_no_access', undefined)
    try {
      const run = await runNow(a.id)
      await act(run.id)
      expect(await runRow(run.id)).toMatchObject({ status: 'skipped', skippedReason: 'no_workspace', errorCode: null })
    } finally {
      cloud.refuse = null
    }
    expect(((await w.t.admin`select paused_reason as "pausedReason", failure_streak as "failureStreak" from automations where id = ${a.id}`) as Array<Record<string, unknown>>)[0]).toEqual({ pausedReason: null, failureStreak: 1 })
    // the next one works once they have a workspace
    const next = await runNow(a.id)
    await act(next.id)
    expect((await runRow(next.id)).status).toBe('running')
  })

  test("HND-02's day's budget refusal skips the run quota_exceeded; a cloud run that never appears ends lost after 5 minutes", async () => {
    const p = await project()
    const a = await automation(p.id, { action: { type: 'cloud_task', prompt: 'Nightly' } })
    cloud.refuse = new ApiError('quota_exceeded', undefined, { details: { limitKey: CLOUD_RUN_DAILY_BUDGET_LIMIT_KEY } })
    try {
      const run = await runNow(a.id)
      await act(run.id)
      expect(await runRow(run.id)).toMatchObject({ status: 'skipped', skippedReason: 'quota_exceeded', errorCode: CLOUD_RUN_DAILY_BUDGET_LIMIT_KEY })
    } finally {
      cloud.refuse = null
    }
    cloud.store = false
    try {
      const run = await runNow(a.id)
      await act(run.id)
      await runAt(WATCHDOG_JOB, run.id, w.clock.now + 30_000)
      expect((await runRow(run.id)).status).toBe('running')
      await runAt(WATCHDOG_JOB, run.id, w.clock.now + 6 * 60_000)
      expect(await runRow(run.id)).toMatchObject({ status: 'failed', errorCode: 'lost' })
    } finally {
      cloud.store = true
    }
  })
})

// ---- webhooks ----

describe('webhook', () => {
  const hook = (path: string, over: Record<string, unknown> = {}) => ({
    type: 'webhook',
    url: `https://hooks.example.com${path}`,
    headers: { Authorization: { secretRef: 'HOOK_TOKEN' }, 'X-Team': 'specs' },
    bodyTemplate: '{"spec":"{{event.projectId}}","run":"{{event.runId}}","trigger":"{{event.trigger}}"}',
    ...over,
  })

  async function webhookAutomation(path: string, over: Record<string, unknown> = {}, hosts = ['hooks.example.com']): Promise<{ p: { id: string }; a: Record<string, any> }> {
    const p = await project()
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, P.admin.userId, 'admin'), { userId: P.owner.userId })
    const a = await automation(p.id, { action: hook(path, over), restrictions: { webhookAllowedHosts: hosts } }, P.admin)
    return { p, a }
  }

  beforeAll(async () => {
    await secret('HOOK_TOKEN', 'Bearer s3cr3t-token')
  })

  test('Run now: one POST with the body and the secret header; the run succeeds with the status code only', async () => {
    const { p, a } = await webhookAutomation('/hooks/secret-path')
    const run = await runNow(a.id, P.admin)
    const before = received.length
    await act(run.id)
    const sent = received.slice(before)
    expect(sent.length).toBe(1)
    expect([sent[0]!.url, sent[0]!.method, JSON.parse(sent[0]!.body)]).toEqual(['https://hooks.example.com/hooks/secret-path', 'POST', { spec: p.id, run: run.id, trigger: 'manual' }])
    expect(sent[0]!.headers).toMatchObject({ Authorization: 'Bearer s3cr3t-token', 'X-Team': 'specs', 'Content-Type': 'application/json', 'X-Nexgile-Automation': a.id, 'X-Nexgile-Run': run.id })
    expect(await runRow(run.id)).toMatchObject({ status: 'succeeded', webhookStatus: 200, errorCode: null })
    expect(((await w.t.admin`select last_used_at is not null as used from secrets where org_id = ${A} and name = 'HOOK_TOKEN'`) as Array<{ used: boolean }>)[0]!.used).toBe(true)
  })

  test('refused before any connection: an address outside the allow-list, a private address, http:// (the manual check step 4); a missing secret sends nothing', async () => {
    for (const [url, hosts] of [
      ['https://127.0.0.1/hook', ['hooks.example.com']],
      ['https://inside.example.com/hook', ['inside.example.com']],
      ['https://other.example.com/hook', ['hooks.example.com']],
    ] as const) {
      const { p, a } = await webhookAutomation('/x')
      // saving refuses a host that is not in the list and an address inside a private network. An automation that was saved before these checks has
      // them, and what the runs may reach is what their person agreed to, which can be less
      await w.t.admin`update automations set action = jsonb_set(action, '{url}', to_jsonb(${url}::text)), accepted_restrictions = jsonb_set(accepted_restrictions, '{webhookAllowedHosts}', ${[...hosts] as never}::jsonb) where id = ${a.id}`
      if (url.includes('127.0.0.1')) {
        const saved = await call(P.admin, 'POST', `${org()}/spec-projects/${p.id}/automations`, { name: 'Act', trigger: { type: 'work_item_created' }, action: hook('/x', { url }), restrictions: { webhookAllowedHosts: ['127.0.0.1'] } })
        expect([saved.status, saved.body.error?.details]).toEqual([400, [{ path: 'body.action.url', message: 'is an address inside a network that webhooks are never sent to' }]])
      }
      const run = await runNow(a.id, P.admin)
      const before = received.length
      await act(run.id)
      expect([url, received.length - before]).toEqual([url, 0])
      expect([url, await runRow(run.id)]).toMatchObject([url, { status: 'failed', errorCode: 'webhook_refused', webhookStatus: null }])
    }
    expect(log.lines.some((l) => l.includes('"event":"automations.webhook_refused"') && l.includes('"host":"inside.example.com"') && l.includes('"reason":"address_blocked"'))).toBe(true)
    const { a } = await webhookAutomation('/x', { headers: { 'X-Key': { secretRef: 'NO_SUCH_SECRET' } } })
    const run = await runNow(a.id, P.admin)
    const before = received.length
    await act(run.id)
    expect([received.length - before, (await runRow(run.id)).errorCode]).toEqual([0, 'webhook_secret_missing'])
  })

  test('a 4xx fails the run webhook_rejected without a retry', async () => {
    const { a } = await webhookAutomation('/gone')
    answers.set('https://hooks.example.com/gone', [410])
    const run = await runNow(a.id, P.admin)
    const before = received.length
    await act(run.id)
    expect(received.length - before).toBe(1)
    expect(await runRow(run.id)).toMatchObject({ status: 'failed', errorCode: 'webhook_rejected', webhookStatus: 410 })
    expect(await jobsOf(WEBHOOK_RETRY_JOB, run.id)).toEqual([])
  })

  test('5xx: 2 immediate retries, then deferred ones 5, 30 and 60 minutes after each failed send; then webhook_unreachable', async () => {
    const { a } = await webhookAutomation('/down')
    answers.set('https://hooks.example.com/down', [503])
    const run = await runNow(a.id, P.admin)
    const before = received.length
    const t0 = w.clock.now
    await act(run.id, t0)
    expect(received.length - before).toBe(3)
    expect(await runRow(run.id)).toMatchObject({ status: 'running', webhookStatus: 503 })
    let at = t0
    for (const [attempt, wait] of [
      [1, 5],
      [2, 30],
      [3, 60],
    ] as const) {
      const [retry] = await jobsOf(WEBHOOK_RETRY_JOB, run.id)
      expect([retry!.payload.attempt, retry!.runAt.getTime() - at]).toEqual([attempt, wait * 60_000])
      at = retry!.runAt.getTime()
      await runAt(WEBHOOK_RETRY_JOB, run.id, at)
    }
    expect(received.length - before).toBe(6)
    expect(await runRow(run.id)).toMatchObject({ status: 'failed', errorCode: 'webhook_unreachable', webhookStatus: 503 })
    // the watchdog that looked at the waiting run stops with it
    await runDue(WATCHDOG_JOB, run.id, at + 60_000)
    expect(await jobsOf(WATCHDOG_JOB, run.id)).toEqual([])
  })

  test('a deferred retry that is answered 2xx succeeds', async () => {
    const { a } = await webhookAutomation('/flaky')
    answers.set('https://hooks.example.com/flaky', [502, 502, 502, 204])
    const run = await runNow(a.id, P.admin)
    await act(run.id)
    const [retry] = await jobsOf(WEBHOOK_RETRY_JOB, run.id)
    await runAt(WEBHOOK_RETRY_JOB, run.id, retry!.runAt.getTime())
    expect(await runRow(run.id)).toMatchObject({ status: 'succeeded', webhookStatus: 204 })
  })
})

/** Runs, in order, the queued jobs of `kind` for the run due by `until`, each at its own due time. */
async function runDue(kind: string, runId: string, until: number): Promise<number> {
  let n = 0
  for (;;) {
    const [job] = await jobsOf(kind, runId)
    if (!job || job.runAt.getTime() > until) return n
    await runAt(kind, runId, job.runAt.getTime())
    n++
  }
}

// ---- the kill switch ----

describe('Pause all, the kill switch, Resume', () => {
  test('Pause all: queued and running runs are canceled, the agent job canceled and the cloud run stopped within a minute; Resume lets the next run go', async () => {
    const p = await project()
    const more = await spec(p.id)
    const job = await automation(p.id, { action: { type: 'agent_job', kind: 'refine', target: 'requirements', specId: more.specId } })
    const task = await automation(p.id, { action: { type: 'cloud_task', prompt: 'Long task' } })
    const running = await runNow(job.id)
    await act(running.id)
    const cloudRun = await runNow(task.id)
    await act(cloudRun.id)
    const queued = await runNow(job.id)
    const agentJobId = (await runRow(running.id)).agentJobId as string
    const cloudRunId = (await runRow(cloudRun.id)).threadRef.cloudRunId as string
    await w.t.admin`update work_item_runs set spent_usd = 0.4 where id = ${cloudRunId}`

    const t0 = Date.now()
    const paused = await call(P.owner, 'POST', `${org()}/automations/pause`, {})
    expect(paused.status).toBe(200)
    for (const id of [running.id, cloudRun.id, queued.id]) expect(await runRow(id)).toMatchObject({ status: 'canceled', errorCode: 'org_paused' })
    expect((await runJobs(STOP_JOB)).filter(Boolean)).toEqual([])
    expect(Date.now() - t0).toBeLessThan(60_000)
    expect(await agentJob(agentJobId)).toMatchObject({ status: 'canceled', errorCode: 'canceled' })
    expect(cloudStops).toContain(cloudRunId)
    expect(((await w.t.admin`select status, error_code as "errorCode" from work_item_runs where id = ${cloudRunId}`) as Array<Record<string, any>>)[0]).toEqual({ status: 'stopped', errorCode: 'thread_stopped' })
    // QAL: what the work had cost until it was stopped stands at the run
    expect([(await runRow(cloudRun.id)).costUsd, (await runRow(queued.id)).costUsd]).toEqual([0.4, null])
    for (const costUsd of [0.05, 0.09]) await keepJobUsage(agentEnv, { id: agentJobId, orgId: A, kind: 'refine' }, { inputTokens: 10, outputTokens: 1, costUsd })
    expect((await runRow(running.id)).costUsd).toBe(0.05)
    // the queued run's job does nothing; new runs are skipped
    await act(queued.id)
    expect((await runRow(queued.id)).status).toBe('canceled')
    expect((await runNow(job.id)).skippedReason).toBe('org_paused')

    expect((await call(P.owner, 'POST', `${org()}/automations/resume`, {})).status).toBe(200)
    const next = await runNow(job.id)
    await act(next.id)
    expect((await runRow(next.id)).status).toBe('running')
  })

  test('a run that ends and the deletion of its automation, and a run that ends and Pause all, in the same moment: neither waits for the other (#2487)', async () => {
    for (const other of ['DELETE', 'pause'] as const) {
      const p = await project()
      const auto = await automation(p.id, { action: { type: 'cloud_task', prompt: 'Long task' } })
      const run = await runNow(auto.id, P.admin)
      const answer = { status: 0 }
      let theirs: Promise<void> = Promise.resolve()
      await w.t.db.withOrg(A, async (tx) => {
        // the watchdog holds the run; now somebody deletes the automation, or pauses all, and comes as far as they can
        const row = (await lockRun(tx, run.id))!
        theirs = (other === 'DELETE' ? call(P.owner, 'DELETE', `${org()}/automations/${auto.id}`) : call(P.owner, 'POST', `${org()}/automations/pause`, {})).then((r) => void (answer.status = r.status))
        await Bun.sleep(400)
        expect((await endRun(tx, { ...automationsEnvOf(w.deps), log: log.logger }, row, { status: 'succeeded' }))?.run.status).toBe('succeeded')
      })
      await theirs
      expect([other, answer.status]).toEqual([other, 200])
    }
    expect((await call(P.owner, 'POST', `${org()}/automations/resume`, {})).status).toBe(200)
  })

  test('its project is archived: what runs and what waits for its turn is canceled and says why, its work is stopped, the automation is not paused; after a restore the next run goes', async () => {
    const p = await project()
    const job = await automation(p.id, { action: { type: 'agent_job', kind: 'refine', target: 'requirements', specId: p.specId } })
    const running = await runNow(job.id, P.owner)
    await act(running.id)
    const queued = await runNow(job.id, P.owner)
    const agentJobId = (await runRow(running.id)).agentJobId as string
    const actor = { userId: P.owner.userId, source: 'person' as const }
    await w.t.db.withOrg(A, (tx) => archiveProject(tx, sctx, actor, p.id), { userId: P.owner.userId })

    await runAt(WATCHDOG_JOB, running.id, w.clock.now + 30_000)
    expect((await runJobs(STOP_JOB)).filter(Boolean)).toEqual([])
    await act(queued.id)
    for (const id of [running.id, queued.id]) expect(await runRow(id)).toMatchObject({ status: 'canceled', skippedReason: null, errorCode: 'project_archived' })
    expect(await agentJob(agentJobId)).toMatchObject({ status: 'canceled', errorCode: 'canceled' })
    expect(await automationRow(job.id)).toEqual({ pausedReason: null, failureStreak: 0 })
    expect(await w.t.admin`select 1 from notifications where payload->>'automationId' = ${job.id}`).toHaveLength(0)

    await w.t.db.withOrg(A, (tx) => restoreProject(tx, sctx, actor, p.id), { userId: P.owner.userId })
    const next = await runNow(job.id, P.owner)
    await act(next.id)
    expect((await runRow(next.id)).status).toBe('running')
  })

  test("OPS-16's specs.automations off: the watchdog cancels a running run within 30 seconds and its agent job is canceled; a queued run is skipped", async () => {
    const p = await project()
    const a = await automation(p.id, { action: { type: 'agent_job', kind: 'refine', target: 'requirements', specId: p.specId } })
    const running = await runNow(a.id)
    await act(running.id)
    const queued = await runNow(a.id)
    await setFlag('specs.automations', false)
    try {
      await act(queued.id)
      expect(await runRow(queued.id)).toMatchObject({ status: 'skipped', skippedReason: 'feature_disabled' })
      const [tick] = await jobsOf(WATCHDOG_JOB, running.id)
      expect(tick!.runAt.getTime() - w.clock.now).toBeLessThanOrEqual(30_000)
      await runAt(WATCHDOG_JOB, running.id, tick!.runAt.getTime())
      expect(await runRow(running.id)).toMatchObject({ status: 'canceled', errorCode: 'feature_disabled' })
      expect((await runJobs(STOP_JOB)).filter(Boolean)).toEqual([])
      expect((await agentJob((await runRow(running.id)).agentJobId)).status).toBe('canceled')
    } finally {
      await setFlag('specs.automations', true)
    }
  })

  test('AUTOMATIONS_DISABLED does the same without the database', async () => {
    const p = await project()
    const a = await automation(p.id, { action: { type: 'cloud_task', prompt: 'Task' } })
    const running = await runNow(a.id)
    await act(running.id)
    operator.disabled = true
    try {
      const [tick] = await jobsOf(WATCHDOG_JOB, running.id)
      await runAt(WATCHDOG_JOB, running.id, tick!.runAt.getTime())
      expect(await runRow(running.id)).toMatchObject({ status: 'canceled', errorCode: 'feature_disabled' })
      expect((await runJobs(STOP_JOB)).filter(Boolean)).toEqual([])
      expect(cloudStops).toContain((await runRow(running.id)).threadRef.cloudRunId)
    } finally {
      operator.disabled = false
    }
  })

  test("deleting an automation stops its running agent job", async () => {
    const p = await project()
    const a = await automation(p.id, { action: { type: 'agent_job', kind: 'refine', target: 'requirements', specId: p.specId } })
    const run = await runNow(a.id)
    await act(run.id)
    const agentJobId = (await runRow(run.id)).agentJobId as string
    expect((await call(P.editor, 'DELETE', `${org()}/automations/${a.id}`)).status).toBe(200)
    expect((await runJobs(STOP_JOB)).filter(Boolean)).toEqual([])
    expect((await agentJob(agentJobId)).status).toBe('canceled')
  })
})

// ---- the loop guard through real runs ----

describe('loop guard', () => {
  test("a chain of three automations through their agent jobs' work stops at depth 3", async () => {
    const p = await project()
    const s2 = await spec(p.id)
    const s3 = await spec(p.id)
    const first = await automation(p.id, { trigger: { type: 'work_item_created' }, action: { type: 'agent_job', kind: 'refine', target: 'requirements', specId: p.specId } })
    const second = await automation(p.id, { trigger: { type: 'knowledge_file_added' }, action: { type: 'agent_job', kind: 'refine', target: 'requirements', specId: s2.specId } })
    const third = await automation(p.id, { trigger: { type: 'feedback_created' }, action: { type: 'agent_job', kind: 'refine', target: 'requirements', specId: s3.specId } })

    // a person makes a work item: the first runs at depth 0
    await activity(p.id, 'specs.work_item.created', 'work_item', Bun.randomUUIDv7(), { item: `${p.key}-1`, fields: ['title'] })
    await deliver()
    const [r1] = await runsOf(first.id)
    await act(r1!.id)
    // its agent job's work (SAG-01 records `automation:<id>` and no depth): the second at depth 1
    await activity(p.id, 'specs.knowledge.file_added', 'knowledge_file', Bun.randomUUIDv7(), { project_id: p.id, version: 1, kind: 'note', size_bytes: 1, content_type: 'text/markdown' }, `automation:${first.id}`)
    await deliver()
    const [r2] = await runsOf(second.id)
    expect(r2).toMatchObject({ status: 'queued', chainDepth: 1 })
    await act(r2!.id)
    const fb = Bun.randomUUIDv7()
    await activity(p.id, 'specs.feedback.created', 'feedback_item', fb, { itemId: fb, projectId: p.id, source: 'web_form' }, `automation:${second.id}`)
    await deliver()
    const [r3] = await runsOf(third.id)
    expect(r3).toMatchObject({ status: 'queued', chainDepth: 2 })
    await act(r3!.id)
    // the third's work would start the first again, at depth 3
    await activity(p.id, 'specs.work_item.created', 'work_item', Bun.randomUUIDv7(), { item: `${p.key}-2`, fields: ['title'] }, `automation:${third.id}`)
    await deliver()
    expect((await runsOf(first.id)).map((r) => [r.status, r.skippedReason, r.chainDepth])).toEqual([
      ['running', null, 0],
      ['skipped', 'loop_guard', 3],
    ])
  })

  test("a cloud run's own events are its automation's: they never start it again", async () => {
    const p = await project()
    const a = await automation(p.id, { trigger: { type: 'work_item_status', to: ['in_review'] }, action: { type: 'cloud_task', prompt: 'Review' } })
    const run = await runNow(a.id)
    await act(run.id)
    const cloudRunId = (await runRow(run.id)).threadRef.cloudRunId as string
    // HND-02 moves the item as the thread works (`cloud-run:<id>`)
    await activity(p.id, 'specs.work_item.updated', 'work_item', Bun.randomUUIDv7(), { item: `${p.key}-1`, fields: ['status'], statusFrom: 'in_progress', statusTo: 'in_review' }, `cloud-run:${cloudRunId}`)
    await deliver()
    expect((await runsOf(a.id)).map((r) => [r.status, r.skippedReason, r.chainDepth])).toEqual([
      ['running', null, 0],
      ['skipped', 'loop_guard', 1],
    ])
  })
})

// ---- retention, metrics ----

describe('retention and metrics', () => {
  test('runs older than 90 days are deleted (never one still going); the daily job is registered', async () => {
    const p = await project()
    const a = await automation(p.id, { action: { type: 'cloud_task', prompt: 'Old' } })
    const old = await runNow(a.id)
    const going = await runNow(a.id)
    const recent = await runNow(a.id)
    await act(old.id)
    await w.t.admin`update work_item_runs set status = 'finished', finished_at = now() where automation_run_id = ${old.id}`
    await runAt(WATCHDOG_JOB, old.id, w.clock.now + 30_000)
    await w.t.admin`update automation_runs set created_at = now() - interval '91 days' where id in (${old.id}, ${going.id})`
    const deleted = await sweepAutomationRuns(w.t.db, Date.now())
    expect(deleted).toBeGreaterThanOrEqual(1)
    expect([await runRow(old.id), (await runRow(going.id))?.status, (await runRow(recent.id))?.status]).toEqual([undefined, 'queued', 'queued'])
    expect(registry.get(RETENTION_JOB)?.schedule).toEqual({ everySeconds: 86_400 })
  })

  test('the metrics have the runs, skips, webhook sends and schedule lag, with no UUID-shaped label value', () => {
    const text = w.deps.metrics.registry.render()
    const ours = text.split('\n').filter((l) => /^automation_/.test(l))
    expect(ours.some((l) => l.startsWith('automation_runs_total{trigger="manual"') || l.startsWith('automation_runs_total{trigger="work_item_created",action="agent_job",status="succeeded"}'))).toBe(true)
    expect(ours.some((l) => l.startsWith('automation_skips_total{reason="quota_exceeded"}'))).toBe(true)
    expect(ours.some((l) => l.startsWith('automation_webhook_requests_total{result="5xx"}'))).toBe(true)
    expect(ours.some((l) => l.startsWith('automation_webhook_requests_total{result="refused"}'))).toBe(true)
    expect(text).toContain('# TYPE automation_scheduler_lag_seconds histogram')
    expect(ours.filter((l) => /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(l))).toEqual([])
  })
})

