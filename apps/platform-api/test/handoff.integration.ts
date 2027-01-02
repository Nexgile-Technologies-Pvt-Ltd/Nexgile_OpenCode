/**
 * HND-02 M2 on PostgreSQL: Run in cloud from the route to the item's status. The routes run in real apps of the test
 * world; PLT-02's `handoff.*` jobs are claimed from the `jobs` table and run as the worker runs them; the runner is
 * PLT-15's `createFakeRunnerCalls` (it refuses any channel outside the `handoff` entry of `PLATFORM_SERVICES`); and the
 * runner's `work_item_thread.changed` events go to the sink this issue registers, with the organisation and workspace
 * PLT-15 takes from the runner credential.
 *
 * Covers: a run from 202 to running, the thread's input (brief, 12 criteria, folder, budget, acting for the person),
 * In progress and In review with the PR linked, one active run per item (also two people at once), the claim rule and
 * take-over, the claim check `run_active`, a person's status change turning status sync off, a failed thread's one
 * comment, Blocked and back, Stop (who may), workspace and organisation permissions, events of another workspace or an
 * unknown run, duplicates, a wake refused by quota, retries without a second thread, `runner_unavailable` after the
 * retries and from the watchdog, budgets, the person's hour, active runs and the day's budget under ten parallel
 * requests, the kill switch (route, queued run, running thread), idempotent replay, signed-out 401s, masked thread
 * text, the re-read of a quiet run, the audit rows (no thread text) and metrics without ids.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createJobQueue, type JobQueue, type OrgTx } from '@nexgile/db'
import { CLOUD_RUN_LIMITS } from '@nexgile/platform-client'
import { workItemThreadTask, type StartWorkItemThreadRequest } from '@nexgile/shared/threads/work-items'
import { answeredOrWaiting } from './helpers/at-once.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from './helpers/fake-runner-calls.ts'
import { issueTestGrant } from './helpers/oauth.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'
import type { HandoffConfig } from '../src/config.ts'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { RunnerCallError } from '../src/modules/runners/call-runner.ts'
import { RunnerEventSinks } from '../src/modules/runners/event-sinks.ts'
import { forgetRunnerWorkspace } from '../src/specs/agent-jobs/runner-workspace.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../src/specs/store.ts'
import { specsActivityJobKind } from '../src/specs/activity.ts'
import { applyPullRequest } from '../src/specs/github/apply.ts'
import type { FollowedRequest } from '../src/specs/repo-sync/followed-request.ts'
import { registerSpecsJobs } from '../src/specs/jobs.ts'
import { addDependency, createWorkItem, removeDependency, unlinkLeftOut, updateWorkItem, type WorkItemsContext } from '../src/specs/work-items/service.ts'
import { registerHandoffJobs } from '../src/handoff/dispatcher.ts'
import { handoffEnvOf } from '../src/handoff/env.ts'
import { configureHandoff, createCloudRun, DISPATCH_JOB, registerHandoffClaimCheck, RESYNC_EVERY_MS, RESYNC_JOB, ROOM_JOB, WAITING_EVERY_MS, WAITING_JOB, WATCHDOG_JOB, type HandoffEnv } from '../src/handoff/service.ts'
import { NO_PR_GRACE_MS, registerHandoffEventSink, type ThreadChangeInput } from '../src/handoff/sync.ts'
import { WAITING_MAX_MS, watchWaitingRuns } from '../src/handoff/stories.ts'
import { endRunsWithProject } from '../src/handoff/with-project.ts'
import { startCloudTask, type StartCloudTaskInput } from '../src/handoff/start-cloud-task.ts'
import { readRun, type RunRow } from '../src/handoff/store.ts'

setDefaultTimeout(30_000)

const ENGINE_WS = 'engine-ws-hnd'
const RUNNER_PROJECT = 'runner-project-1'
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
let runner: FakeRunnerCalls
let env: HandoffEnv
let queue: JobQueue
let sctx: SpecsContext
let wctx: WorkItemsContext
let removeSink: () => void
let removeClaimCheck: () => void
let removeWatch: () => void
let removeProjectWatch: () => void
let A = ''
let projectId = ''
let projectKey = ''
let specId = ''
let repoId = ''
let otherRepoId = ''
let repoName = ''
const WS = {} as Record<'dana' | 'ravi' | 'shared' | 'deleted', string>
const registry = new JobRegistry()
const apps: WorldApp[] = []
const P = {} as Record<'owner' | 'admin' | 'dana' | 'ravi' | 'viewer' | 'noAccess' | 'outsider', Person>
const flag = { on: true }
const DEFAULTS: HandoffConfig = { defaultBudgetUsd: 5, maxBudgetUsd: 50, personRunsPerHour: 1000, activePerOrg: 1000, orgDailyBudgetUsd: 1_000_000 }
const cfg: HandoffConfig = { ...DEFAULTS }

/** What the fake runner answers `threads:startWorkItemThread` with (default: a new thread, or the run's first again). */
let startScript: (req: StartWorkItemThreadRequest) => unknown = () => null
const starts: StartWorkItemThreadRequest[] = []
const threadsByRun = new Map<string, string>()
/** What `threads:getProject` answers. */
let project: unknown = { threads: [] }

/** Thread text that must never be in a log line, an audit row or a job payload. */
const secretTexts: string[] = []
const kept = (text: string) => (secretTexts.push(text), text)

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'hnd')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  const tag = Date.now().toString(36)
  P.dana = await w.signIn(`hnd-dana-${tag}@a.test`)
  P.ravi = await w.signIn(`hnd-ravi-${tag}@a.test`)
  P.noAccess = await w.signIn(`hnd-noaccess-${tag}@a.test`)
  for (const p of [P.dana, P.ravi, P.noAccess]) await addMember(w, A, p, 'editor')
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxSpecsPerProject: 1000 }, now: () => w.clock.now }
  wctx = { audit: w.deps.auditSink, now: () => w.clock.now }

  // a repository of A's installation (rows as PLT-05's sync writes them) and another one no workspace holds
  const inst = Bun.randomUUIDv7()
  repoId = Bun.randomUUIDv7()
  otherRepoId = Bun.randomUUIDv7()
  repoName = `hnd-${tag}/app`
  const at = new Date(w.clock.now)
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${inst}, ${A}, 'github', ${`hnd-${tag}`}, ${`hnd-${tag}`}, 'organization', 'selected', ${{ metadata: 'read' }}::jsonb, ${P.owner.userId}, ${at}, ${at})`
  for (const [id, name] of [[repoId, repoName], [otherRepoId, `hnd-${tag}/other`]] as const) {
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
      values (${id}, ${A}, ${inst}, 'github', ${`hnd-repo-${id}`}, ${name}, 'main', true, ${`https://github.com/${name}`}, ${`https://github.com/${name}.git`}, ${at}, ${at})`
  }
  projectKey = `H${tag.slice(-4).toUpperCase().replace(/[^A-Z0-9]/g, 'Q')}`
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createProject(tx, sctx, actor, { name: 'Run in cloud', key: projectKey, description: 'HND-02', visibility: 'private' })
      projectId = made.id
      for (const p of [P.dana, P.ravi, P.noAccess]) await putMember(tx, sctx, actor, projectId, p.userId, 'editor')
      await putMember(tx, sctx, actor, projectId, P.viewer.userId, 'viewer')
      await connectRepository(tx, sctx, actor, projectId, { gitRepositoryId: repoId })
      await connectRepository(tx, sctx, actor, projectId, { gitRepositoryId: otherRepoId })
      const spec = await createSpec(tx, sctx, actor, projectId, { name: 'Dark mode', type: 'feature', markdown: { requirements: '# Requirements Document: Dark mode\n' } })
      specId = spec.spec.id
    },
    { userId: P.owner.userId },
  )
  // workspaces: Dana's and Ravi's (each holds the repository), Dana's with Ravi as a viewer, and a deleted one
  WS.dana = await workspace(P.dana, [repoId])
  WS.ravi = await workspace(P.ravi, [repoId])
  WS.shared = await workspace(P.dana, [repoId], [[P.ravi, 'viewer']])
  WS.deleted = await workspace(P.dana, [repoId], [], 'deleted')

  api = w.app()
  apps.push(api)
  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('threads:startWorkItemThread', (args) => {
    const req = args[1] as StartWorkItemThreadRequest
    starts.push(req)
    const scripted = startScript(req)
    if (scripted) return scripted
    // the runner answers the first thread of a run id again (a retry never makes a second one)
    const runId = req.input?.item.runId ?? req.task!.runId
    const threadId = threadsByRun.get(runId) ?? `thread-${threadsByRun.size + 1}`
    threadsByRun.set(runId, threadId)
    return { ok: true, projectId: RUNNER_PROJECT, threadId, branch: `nexgile/thread-runner/${req.input ? req.input.item.key.toLowerCase() : `task-${threadId}`}` }
  })
  runner.onCall('threads:stopThread', () => undefined)
  runner.onCall('threads:getProject', () => project)
  env = { ...handoffEnvOf(w.deps), config: cfg, now: () => w.clock.now, startTimeoutSeconds: 120, flagEnabled: () => flag.on, runnerCalls: runner.deps }
  configureHandoff(env)
  removeSink = registerHandoffEventSink()
  // main.ts registers SPC-10's claim check `run_active`; the test world's apps are built without main.ts
  removeClaimCheck = registerHandoffClaimCheck()
  removeWatch = watchWaitingRuns()
  removeProjectWatch = endRunsWithProject()
  registerHandoffJobs(registry)
  registerSpecsJobs(registry)
  queue = createJobQueue(w.t.db)
}, 120_000)

// each test its own app: the route's 20 runs an hour per person (its in-memory rate limit) would otherwise run out
beforeEach(() => {
  if (w) api = freshApp()
})

afterAll(async () => {
  configureHandoff(null)
  removeSink?.()
  removeClaimCheck?.()
  removeWatch?.()
  removeProjectWatch?.()
  // no thread text in a log line, an audit row or a job payload
  const logs = [...(w?.lines ?? []), ...apps.flatMap((a) => a.lines)].join('\n')
  const audit = ((await w.t.admin`select details::text as t from audit_events where action like 'work_item.cloud_run_%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const payloads = ((await w.t.admin`select payload::text as t from jobs where kind like 'handoff.%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const leaks = secretTexts.filter((s) => logs.includes(s) || audit.includes(s) || payloads.includes(s))
  await w?.close()
  expect(leaks).toEqual([])
}, 60_000)

// ── helpers ─────────────────────────────────────────────────────────────────

let wsCount = 0
/** A workspace of A owned by `owner` with `repos` (rows as the create route and the reconciler write them). */
async function workspace(owner: Person, repos: string[], others: Array<[Person, 'editor' | 'viewer']> = [], state = 'running'): Promise<string> {
  const id = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at, deleted_at)
    values (${id}, ${A}, ${`hnd-ws-${++wsCount}`}, ${owner.userId}, 'interactive', ${state === 'deleted' ? 'deleted' : 'running'}, ${state}, ${now}, 'fake', ${now}, ${state === 'deleted' ? now : null})`
  let pos = 0
  for (const r of repos) await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${A}, ${r}, ${pos++})`
  await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${A}, ${owner.userId}, 'owner', ${owner.userId}, ${now})`
  for (const [p, role] of others) await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${A}, ${p.userId}, ${role}, ${owner.userId}, ${now})`
  return id
}

let items = 0
/** A work item of the project (made by the owner through SPC-10's service); returns its key and id. */
async function newItem(o: { type?: 'bug'; acceptance?: string[]; assignee?: Person; waitsFor?: string; spec?: boolean; parent?: string } = {}): Promise<{ key: string; id: string }> {
  const actor = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createWorkItem(tx, wctx, actor, projectId, {
        title: `Cloud item ${++items}`,
        ...(o.type ? { type: o.type } : {}),
        ...(o.spec ? { specId } : {}),
        description: { purpose: 'Make the settings page darker.', ...(o.acceptance ? { acceptance: o.acceptance } : {}) },
        ...(o.assignee ? { assigneeId: o.assignee.userId } : {}),
        ...(o.parent ? { parent: o.parent } : {}),
      })
      if (o.waitsFor) await addDependency(tx, wctx, actor, made.id, o.waitsFor)
      return { key: `${projectKey}-${made.number}`, id: made.id }
    },
    { userId: P.owner.userId },
  )
}

const runsPath = (key: string, org = A) => `/api/v1/orgs/${org}/work-items/${key}/cloud-runs`
const runPath = (id: string, org = A) => `/api/v1/orgs/${org}/cloud-runs/${id}`

function freshApp(options?: Parameters<OrgsWorld['app']>[0]): WorldApp {
  const a = w.app(options)
  apps.push(a)
  return a
}

async function create(who: Person | null, key: string, body: Record<string, unknown> = {}, headers?: Record<string, string>, app = api): Promise<Answer> {
  return app.call(who, 'POST', runsPath(key), { workspaceId: WS.dana, repositoryId: repoId, ...body }, headers)
}

async function created(who: Person, key: string, body: Record<string, unknown> = {}, app = api): Promise<RunRow> {
  const res = await create(who, key, body, undefined, app)
  if (res.status !== 202) throw new Error(`create answered ${res.status} ${res.text}`)
  return (await runRow(res.body.run.id as string))!
}

const runRow = (id: string) => w.t.db.withOrg(A, (tx) => readRun(tx, id))

/** Claims the due PLT-02 jobs of `kind` and runs them as the worker does; returns each run's error (null when it passed). */
async function runQueued(kind = DISPATCH_JOB, worker = 'test-worker'): Promise<Array<Error | null>> {
  const def = registry.get(kind)
  if (!def) throw new Error(`${kind} is not registered`)
  const out: Array<Error | null> = []
  for (const job of await queue.claim(worker, [kind], 100, 60)) {
    const ctx: JobContext = {
      jobId: job.id,
      kind,
      orgId: job.orgId,
      attempt: job.attempt,
      maxAttempts: job.maxAttempts,
      log: w.deps.logger,
      signal: new AbortController().signal,
      db: w.t.db,
      queue,
      now: () => new Date(w.clock.now),
    }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, worker)
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, worker, err)
      out.push(err as Error)
    }
  }
  return out
}

/** Makes the run's jobs of `kind` due now (PLT-02's backoff or `runAt` put them later). */
const due = (kind: string, runId: string) => w.t.admin`update jobs set run_at = now() - interval '1 second' where kind = ${kind} and payload->>'runId' = ${runId} and status in ('queued', 'failed')`

/** Creates a run and dispatches it: the thread runs. */
async function running(who: Person, key: string, body: Record<string, unknown> = {}): Promise<RunRow> {
  const run = await created(who, key, body)
  await due(DISPATCH_JOB, run.id)
  await runQueued()
  const row = (await runRow(run.id))!
  expect(row.status).toBe('running')
  return row
}

let seq = 0
/** A `work_item_thread.changed` event through the registered sinks, as PLT-15 hands it over (org and workspace of the runner's credential). */
async function event(run: Pick<RunRow, 'id' | 'workspaceId' | 'threadId'>, change: Partial<ThreadChangeInput> & Pick<ThreadChangeInput, 'state'>, workspaceId = run.workspaceId): Promise<void> {
  const data: ThreadChangeInput = { runId: run.id, threadId: run.threadId ?? 'thread-x', spentUsd: 0.1, at: new Date(w.clock.now + ++seq * 1000).toISOString(), ...change }
  const sinks = new RunnerEventSinks().for('work_item_thread.changed')
  expect(sinks.length).toBeGreaterThan(0)
  await w.t.db.withOrg(A, async (tx) => {
    for (const sink of sinks) await sink({ id: Bun.randomUUIDv7(), type: 'work_item_thread.changed', at: data.at, threadId: data.threadId, data: data as unknown as Record<string, unknown> }, { orgId: A, workspaceId, runnerInstanceId: 'runner-instance-1', tx })
  })
}

const item = async (key: string, who: Person = P.owner) => {
  const res = await api.call(who, 'GET', `/api/v1/orgs/${A}/work-items/${key}`)
  expect(res.status, res.text).toBe(200)
  return res.body as { id: string; status: string; assigneeId: string | null; blockedReason: string | null; version: number; links: Array<{ id: string; kind: string; ref: Record<string, unknown>; origin: string }> }
}
const comments = async (key: string) => {
  const res = await api.call(P.owner, 'GET', `/api/v1/orgs/${A}/work-items/${key}/comments?limit=50`)
  expect(res.status, res.text).toBe(200)
  return res.body.items as Array<{ body: string; source: string; authorUserId: string | null }>
}
const auditOf = async (runId: string) =>
  (await w.t.admin`select action, actor_type as "actorType", details from audit_events where details->>'runId' = ${runId} order by occurred_at, id`) as Array<{ action: string; actorType: string; details: Record<string, unknown> }>
const callsOf = (channel: string) => runner.calls.filter((x) => x.kind === 'call' && x.channel === channel)
const startsOf = (runId: string) => starts.filter((s) => (s.input?.item.runId ?? s.task?.runId) === runId)
const pr = (n: number, state: 'open' | 'draft' | 'merged' | 'closed' = 'open') => ({ url: `https://github.com/${repoName}/pull/${n}`, number: n, state })

/** Pull request `number` of the branch `headRef`, which names `key`, as the Git host's own news of it is applied (specs/github/pr-sync.ts). */
const fromHost = (tx: OrgTx, number: number, key: string, headRef: string) => {
  const at = new Date(w.clock.now)
  const request: FollowedRequest = { number, title: `${key}: the toggle`, body: '', url: `https://github.com/${repoName}/pull/${number}`, state: 'open', headRef, author: 'a-runner', updatedAt: at.toISOString(), mergedAt: null, checks: 'none', review: 'none' }
  return applyPullRequest(tx, wctx, { id: repoId, provider: 'github', fullName: repoName, installationId: Bun.randomUUIDv7() }, number, request, { rules: true, at })
}

/** What a merged export leaves for each of its documents (repo-sync/webhook.ts): the text the repository has of it now. */
async function inRepository(connectionId: string, documentIds: readonly string[]): Promise<void> {
  for (const id of documentIds) {
    await w.t.admin`insert into spec_sync_states (org_id, document_id, repository_id, path, base_markdown, base_blob_sha, base_commit_sha)
      select org_id, id, ${connectionId}, ${`.nexgile/exported/${id}.md`}, markdown, ${'a'.repeat(40)}, ${'b'.repeat(40)} from spec_documents where id = ${id}
      on conflict (org_id, document_id, repository_id) do update set base_markdown = excluded.base_markdown`
  }
}

/** Stops every run that is not final (a test that left one going would hold its item). */
async function stopActive(): Promise<void> {
  await w.t.admin`update work_item_runs set status = 'stopped', finished_at = now() where org_id = ${A} and status in ('queued', 'starting', 'running', 'needs_you')`
}

// ── the happy path ──────────────────────────────────────────────────────────

describe('Run in cloud (happy path)', () => {
  let key = ''
  let run: RunRow
  const criteria = Array.from({ length: 12 }, (_, i) => `Criterion ${i + 1} holds`)

  test('202 queued: the item is the person\'s, the dispatch and watchdog jobs are enqueued, the request is audited', async () => {
    ;({ key } = await newItem({ acceptance: criteria, spec: true }))
    const res = await create(P.dana, key)
    expect(res.status, res.text).toBe(202)
    expect(res.body.run).toMatchObject({ itemKey: key, status: 'queued', workspaceId: WS.dana, repositoryId: repoId, repository: repoName, budgetUsd: 5, mode: 'code', source: 'person', requestedBy: P.dana.userId, statusSync: 'on', threadId: null })
    run = (await runRow(res.body.run.id))!
    expect((await item(key)).assigneeId).toBe(P.dana.userId)
    const jobs = (await w.t.admin`select kind, dedupe_key as "dedupeKey", max_attempts as "maxAttempts" from jobs where payload->>'runId' = ${run.id} order by kind`) as Array<Record<string, unknown>>
    expect(jobs).toEqual([
      { kind: DISPATCH_JOB, dedupeKey: `handoff:${run.id}`, maxAttempts: 3 },
      { kind: WATCHDOG_JOB, dedupeKey: `handoff-watchdog:${run.id}`, maxAttempts: 3 },
    ])
    const audit = await auditOf(run.id)
    expect(audit.map((a) => a.action)).toEqual(['work_item.cloud_run_requested'])
    expect(audit[0]).toMatchObject({ actorType: 'user', details: { runId: run.id, item: key, status: 'queued', budgetUsd: 5, mode: 'code', workspaceId: WS.dana } })
  })

  test('the dispatch starts the thread acting for the person, in the checkout of the repository, with the brief and every criterion', async () => {
    await runQueued()
    const req = startsOf(run.id)
    expect(req).toHaveLength(1)
    const call = callsOf('threads:startWorkItemThread').find((x) => (x.args[1] as StartWorkItemThreadRequest).input?.item.runId === run.id)!
    expect(call).toMatchObject({ service: 'handoff', actingFor: { userId: P.dana.userId }, target: { orgId: A, workspaceId: WS.dana } })
    expect(call.args[0]).toBe(ENGINE_WS)
    expect(call.timeoutMs).toBe(30_000)
    const r = req[0]!
    expect(r).toMatchObject({ folder: `/data/workspace/${repoName}`, budgetUsd: 5, mode: 'code', openPullRequest: true })
    expect(r.task).toBeUndefined()
    expect(r.enabledSourceSlugs).toBeUndefined()
    if (!r.input) throw new Error('a work item run starts with the item')
    expect(r.input.item).toMatchObject({ key, runId: run.id })
    expect(r.input.item.url).toEndWith(`/specs/${projectKey}/items/${key}`)
    expect(r.input.title).toMatch(/^Cloud item \d+$/)
    expect(r.input.brief).toContain(`# ${key}: `)
    expect(r.input.acceptance).toEqual(criteria)
    expect(r.input.repository).toBe(repoName)
    expect(r.input.requestedBy.length).toBeGreaterThan(0)
    // the spec is not exported to the branch: its documents go with the task
    expect(r.input.specDocuments?.map((d) => d.kind)).toContain('requirements')
    // what the runner's start method writes from it: the brief as data, the first 10 as Done when, the last 2 in the task
    const task = workItemThreadTask(r.input)
    expect(task).toContain('<work_item_brief>')
    expect(task).toContain('11. Criterion 11 holds')
    expect(task).toContain('12. Criterion 12 holds')
  })

  test('running with its thread, project and branch; the thread is linked on the item; the start is audited once', async () => {
    run = (await runRow(run.id))!
    expect(run).toMatchObject({ status: 'running', threadId: threadsByRun.get(run.id), runnerProjectId: RUNNER_PROJECT })
    expect(run.branch).toContain('nexgile/thread-runner/')
    expect(run.startedAt).not.toBeNull()
    const links = (await item(key)).links
    expect(links).toContainEqual(expect.objectContaining({ kind: 'thread', origin: 'thread', ref: expect.objectContaining({ workspaceId: WS.dana, threadId: run.threadId }) }))
    expect((await auditOf(run.id)).map((a) => a.action)).toEqual(['work_item.cloud_run_requested', 'work_item.cloud_run_started'])
    const resync = (await w.t.admin`select run_at as "runAt" from jobs where kind = ${RESYNC_JOB} and payload->>'runId' = ${run.id}`) as Array<{ runAt: Date }>
    expect(resync).toHaveLength(1)
    expect(resync[0]!.runAt.getTime() - w.clock.now).toBeGreaterThanOrEqual(RESYNC_EVERY_MS - 1000)
  })

  test('Working moves the item to In progress (as the run acting for the person); Finished with an open PR to In review with the PR linked', async () => {
    await event(run, { state: 'working' })
    expect((await item(key)).status).toBe('in_progress')
    const history = (await w.t.admin`select source, actor_user_id::text as actor from work_item_events where item_id = ${run.workItemId} and field = 'status' order by at desc limit 1`) as Array<{ source: string; actor: string }>
    expect(history[0]).toEqual({ source: 'agent', actor: P.dana.userId })
    await event(run, { state: 'finished', pr: pr(7), summary: 'Added the toggle.', spentUsd: 1.2345 })
    const after = await item(key)
    expect(after.status).toBe('in_review')
    expect(after.links).toContainEqual(expect.objectContaining({ kind: 'pull_request', origin: 'thread', ref: expect.objectContaining({ repo: repoName, number: 7 }) }))
    const row = (await runRow(run.id))!
    expect(row).toMatchObject({ status: 'finished', threadState: 'finished', prUrl: pr(7).url, spentUsd: 1.2345 })
    expect(row.finishedAt).not.toBeNull()
    const audit = await auditOf(run.id)
    expect(audit.map((a) => a.action)).toEqual(['work_item.cloud_run_requested', 'work_item.cloud_run_started', 'work_item.cloud_run_finished'])
    expect(audit[2]).toMatchObject({ actorType: 'system', details: { status: 'finished', spentUsd: 1.2345 } })
  })

  test('the same event again changes nothing (duplicate, logged); a later PR merge leaves the run finished', async () => {
    const before = (await comments(key)).length
    await event(run, { state: 'finished', pr: pr(7), summary: 'Added the toggle.', spentUsd: 1.2345 })
    expect((await comments(key)).length).toBe(before)
    expect(w.lines.some((l) => l.includes('handoff.event_ignored') && l.includes('duplicate'))).toBe(true)
    await event(run, { state: 'finished', pr: pr(7, 'merged'), spentUsd: 1.3 })
    expect((await runRow(run.id))!).toMatchObject({ status: 'finished', spentUsd: 1.3 })
    // a run never sets Done: SPC-12 does once a person merged (the item stays In review here)
    expect((await item(key)).status).toBe('in_review')
  })

  test('the list (newest first) and one run, for anyone who sees the project; 404 for another organisation', async () => {
    const list = await api.call(P.viewer, 'GET', `${runsPath(key)}?limit=5`)
    expect(list.status, list.text).toBe(200)
    expect(list.body.runs.map((r: { id: string }) => r.id)).toEqual([run.id])
    const one = await api.call(P.viewer, 'GET', runPath(run.id))
    expect(one.status).toBe(200)
    expect(one.body.run).toMatchObject({ id: run.id, status: 'finished', workspaceName: expect.stringMatching(/^hnd-ws-/), requestedByName: expect.any(String) })
    // the workspace is somebody's own: who sees the item is told when they cannot open it
    expect([list.body.runs[0].mayOpen, one.body.run.mayOpen]).toEqual([false, false])
    expect((await api.call(P.dana, 'GET', runPath(run.id))).body.run.mayOpen).toBe(true)
    expect((await api.call(P.dana, 'GET', runsPath(key))).body.runs.map((r: { mayOpen: boolean }) => r.mayOpen)).toEqual([true])
    expect((await api.call(P.outsider, 'GET', runPath(run.id))).status).toBe(404)
    expect((await api.call(P.outsider, 'GET', runPath(run.id, c.orgB.id))).status).toBe(404)
    expect((await api.call(P.outsider, 'GET', runsPath(key, c.orgB.id))).status).toBe(404)
  })
})

// ── options ─────────────────────────────────────────────────────────────────

// ── DSI-1: the spec's API contracts ─────────────────────────────────────────

describe('Run in cloud of an item with sub-tasks', () => {
  test('the thread gets what each open sub-task asks for, in its brief and in its Done when lines', async () => {
    const parent = await newItem()
    const first = await newItem({ parent: parent.key, acceptance: ['The page is dark'] })
    const second = await newItem({ parent: parent.key })
    const res = await create(P.dana, parent.key)
    expect(res.status, res.text).toBe(202)
    await runQueued()
    const { input } = startsOf(res.body.run.id)[0]!
    await stopActive()
    expect(input!.brief).toContain(`### ${first.key}: `)
    expect(input!.brief).toContain(`"Closes ${first.key}, ${second.key}"`)
    expect(input!.acceptance).toEqual([`${first.key}: The page is dark`, expect.stringMatching(new RegExp(`^${second.key} is done: Cloud item \\d+$`))])
  })

  test("QAL-1: a bug says that it is one, for its title says what is wrong and not what has to be true", async () => {
    const said: unknown[] = []
    for (const type of ['bug', undefined] as const) {
      const res = await create(P.dana, (await newItem({ type })).key)
      expect(res.status, res.text).toBe(202)
      await runQueued()
      const { input } = startsOf(res.body.run.id)[0]!
      await stopActive()
      said.push([input!.isBug, input!.acceptance])
    }
    expect(said).toEqual([[true, []], [undefined, []]])
  })
})

describe('the API contracts of the item\'s spec', () => {
  const contract = (title: string, ref = '#/components/schemas/Order') => `openapi: 3.1.0\ninfo: { title: ${title}, version: "1" }\npaths:\n  /orders:\n    get:\n      responses:\n        "200": { description: Done, content: { application/json: { schema: { $ref: "${ref}" } } } }\ncomponents:\n  schemas:\n    Order: { type: object }\n`
  const add = async (spec: string, name: string, text: string) => {
    const res = await api.call(P.owner, 'POST', `/api/v1/orgs/${A}/specs/${spec}/contracts`, { name, text })
    expect(res.status, res.text).toBe(201)
    return res.body.id as string
  }
  const remove = async (id: string) => expect((await api.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/contracts/${id}`)).status).toBeLessThan(300)
  const runOf = async (over: Record<string, unknown> = {}) => {
    const { key } = await newItem({ acceptance: ['It works'], spec: true, ...over })
    const res = await create(P.dana, key)
    expect(res.status, res.text).toBe(202)
    await runQueued()
    const [request] = startsOf(res.body.run.id)
    await stopActive()
    return request!.input!
  }

  test('go with the run as files, byte for byte, with those they refer to in other specs; not while they are switched off', async () => {
    const other = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, { name: 'Common parts', type: 'feature' }), { userId: P.owner.userId })
    const text = `# kept as it is \r\n${contract('Orders ✓', '../../common-parts/api/common.yaml#/components/schemas/Order')}`
    const ids = [await add(other.spec.id, 'common.yaml', contract('Common')), await add(other.spec.id, 'unrelated.yaml', contract('Unrelated')), await add(specId, 'orders.yaml', text), await add(specId, 'Events.json', '{"asyncapi":"3.0.0","info":{"title":"E","version":"1"},"channels":{},"operations":{}}')]
    try {
      const input = await runOf()
      expect(input.contracts!.map((c) => [c.path, c.reference ?? false])).toEqual([
        ['dark-mode/api/Events.json', false],
        ['dark-mode/api/orders.yaml', false],
        ['common-parts/api/common.yaml', true],
      ])
      expect(input.contracts!.find((c) => c.path.endsWith('orders.yaml'))!.text).toBe(text)
      expect(input.contractsLeftOut).toBeUndefined()
      // the other documents go as before, and the brief names the files
      expect(input.specDocuments!.map((d) => d.kind)).not.toContain('contract')
      expect(input.brief).toContain('- `.nexgile/specs/dark-mode/api/orders.yaml` (API contract)')
      expect(workItemThreadTask(input)).toContain('- `.nexgile/contracts/dark-mode/api/orders.yaml` in your checkout')
      expect((await runOf({ spec: false })).contracts).toBeUndefined()
      // `flag.on` answers every switch; contracts only are off here
      const flagEnabled = env.flagEnabled
      env.flagEnabled = (key) => key !== 'specs.contracts'
      try {
        expect((await runOf()).contracts).toBeUndefined()
      } finally {
        env.flagEnabled = flagEnabled
      }
    } finally {
      for (const id of ids) await remove(id)
    }
    expect((await runOf()).contracts).toBeUndefined()
  })

  test('one that is too large to go with the others is named instead', async () => {
    const large = (n: number) => `${contract(`Large ${n}`)}# ${'x'.repeat(1_900_000)}\n`
    const ids: string[] = []
    for (let n = 1; n <= 5; n++) ids.push(await add(specId, `large-${n}.yaml`, large(n)))
    try {
      const input = await runOf()
      expect(input.contracts!.map((c) => c.path)).toEqual([1, 2, 3, 4].map((n) => `dark-mode/api/large-${n}.yaml`))
      expect(input.contractsLeftOut).toEqual(['large-5.yaml'])
    } finally {
      for (const id of ids) await remove(id)
    }
  })
})

describe("the project's own documents", () => {
  const add = async (kind: string, name: string, title: string, markdown: string) => {
    const id = Bun.randomUUIDv7()
    await w.t.admin`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, design_scope)
      values (${id}, ${A}, ${projectId}, ${kind}, ${name}, ${title}, ${markdown}, encode(sha256(convert_to(${markdown}, 'UTF8')), 'hex'), ${markdown.length}, ${kind === 'system_design' ? 'service' : null})`
    return id
  }
  const runOf = async (spec = true) => {
    const { key } = await newItem({ acceptance: ['It works'], spec })
    const res = await create(P.dana, key)
    expect(res.status, res.text).toBe(202)
    await runQueued()
    const [request] = startsOf(res.body.run.id)
    await stopActive()
    return request!.input!
  }

  test('those the spec names or links and those that hold for all work go with the run; not the others, and once an export brought them to the branch only those changed or written since', async () => {
    const front = (inclusion: string) => `---\ninclusion: ${inclusion}\n---\n\n`
    const service = await add('system_design', 'colour-service', 'Colour service', `${front('manual')}The package is org.colours.`)
    const linked = await add('system_design', 'page-frame', 'Page frame', `${front('manual')}The frame.`)
    const unrelated = await add('system_design', 'billing-service', 'Billing service', `${front('manual')}Bills.`)
    const rules = await add('steering', 'java-rules', 'Java rules', `${front('always')}Java 8 only.`)
    const manual = await add('steering', 'release-rules', 'Release rules', `${front('manual')}Fridays.`)
    const large = await add('steering', 'all-the-rest', 'All the rest', 'x'.repeat(200_000))
    const huge = await Promise.all([1, 2, 3].map((n) => add('steering', `manual-${n}`, `Volume number ${n}`, `${front('always')}${'y'.repeat(60_000)}`)))
    const [requirements] = (await w.t.admin`select id, markdown from spec_documents where spec_id = ${specId} and kind = 'requirements'`) as Array<{ id: string; markdown: string }>
    await w.t.admin`update spec_documents set markdown = ${`${requirements!.markdown}\nThe names are in the system design "Colour service" (Modules).\n`} where id = ${requirements!.id}`
    await w.t.admin`insert into spec_document_links (id, org_id, project_id, document_id, position, kind, href, target_document_id) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${requirements!.id}, 999, 'document', 'x', ${linked})`
    let added: string | null = null
    try {
      const input = await runOf()
      const titles = input.projectDocuments!.map((d) => d.title)
      // the ones the spec names or links first
      expect(titles.slice(0, 2)).toEqual(['Colour service', 'Page frame'])
      expect(titles).toContain('Java rules')
      expect(titles).not.toContain('Billing service')
      expect(titles).not.toContain('Release rules')
      expect(titles).toContain('All the rest')
      // 120,000 characters together: the last volumes are named, not sent
      expect(input.projectDocumentsLeftOut).toEqual(['Volume number 2', 'Volume number 3'])
      const task = workItemThreadTask(input)
      expect(task).toContain('<project_document kind="system design" title="Colour service">')
      expect(task).toContain('The package is org.colours.')
      // an item without a spec gets those that hold for all work
      const without = (await runOf(false)).projectDocuments!.map((d) => d.title)
      expect(without).toContain('Java rules')
      expect(without).not.toContain('Colour service')

      const [connection] = (await w.t.admin`select id from spec_project_repositories where project_id = ${projectId} and git_repository_id = ${repoId}`) as Array<{ id: string }>
      const exported = async (branch: string, withProject: boolean) => {
        const id = Bun.randomUUIDv7()
        await w.t.admin`insert into spec_exports (id, org_id, project_id, repository_id, spec_ids, include_project_documents, base_branch, status, step, finished_at) values (${id}, ${A}, ${projectId}, ${connection!.id}, array[${id}::uuid], ${withProject}, ${branch}, 'merged', 'pull_request', now())`
        return id
      }
      const others = [await exported('main', false), await exported('another-branch', true)]
      expect((await runOf()).projectDocuments!.map((d) => d.title)).toContain('Colour service')
      others.push(await exported('main', true))
      await inRepository(connection!.id, [service, linked, unrelated, rules, manual, large, ...huge])
      const after = await runOf()
      expect(after.projectDocuments).toBeUndefined()
      expect(after.projectDocumentsNewer).toBeUndefined()
      expect(after.projectDocumentsLeftOut).toBeUndefined()
      // #1816: what was changed or written since that export goes with the run (the branch's copy is older), not the rest
      await w.t.admin`update spec_documents set markdown = ${`${front('always')}Java 21 only.`} where id = ${rules}`
      added = await add('steering', 'review-rules', 'Review rules', `${front('always')}Two people look at each change.`)
      const changed = await runOf()
      expect(changed.projectDocuments!.map((d) => [d.title, d.markdown.includes('Java 21') || d.markdown.includes('Two people')])).toEqual([['Java rules', true], ['Review rules', true]])
      expect(changed.projectDocumentsNewer).toBe(true)
      expect(workItemThreadTask(changed)).toContain('the branch does not have them or holds an older copy, which you leave as it is')
      await w.t.admin`delete from spec_exports where id = any(${`{${others.join(',')}}`}::uuid[])`
    } finally {
      await w.t.admin`update spec_documents set markdown = ${requirements!.markdown} where id = ${requirements!.id}`
      await w.t.admin`delete from spec_documents where id = any(${`{${[service, linked, unrelated, rules, manual, large, ...huge, ...(added ? [added] : [])].join(',')}}`}::uuid[])`
    }
  })
})

describe("the spec's documents and an export of the spec (#1816)", () => {
  const runOf = async () => {
    const { key } = await newItem({ acceptance: ['It works'], spec: true })
    const res = await create(P.dana, key)
    expect(res.status, res.text).toBe(202)
    await runQueued()
    const [request] = startsOf(res.body.run.id)
    await stopActive()
    return request!.input!
  }

  test('they go with the run while the branch has no export of the spec, not once it has them as they are now, and again, as the newer ones, when one was changed or added since', async () => {
    const [connection] = (await w.t.admin`select id from spec_project_repositories where project_id = ${projectId} and git_repository_id = ${repoId}`) as Array<{ id: string }>
    const documents = (await w.t.admin`select id, kind, markdown from spec_documents where spec_id = ${specId} and kind <> 'contract' and deleted_at is null and markdown ~ '[^[:space:]]'`) as Array<{ id: string; kind: string; markdown: string }>
    const requirements = documents.find((d) => d.kind === 'requirements')!
    const exported = async (branch: string) => {
      const id = Bun.randomUUIDv7()
      await w.t.admin`insert into spec_exports (id, org_id, project_id, repository_id, spec_ids, include_project_documents, base_branch, status, step, finished_at) values (${id}, ${A}, ${projectId}, ${connection!.id}, array[${specId}::uuid], false, ${branch}, 'merged', 'pull_request', now())`
      return id
    }
    const exports: string[] = []
    let design: string | null = null
    try {
      const before = await runOf()
      expect(before.specDocuments!.map((d) => d.kind)).toContain('requirements')
      expect(before.specDocumentsNewer).toBeUndefined()
      expect(workItemThreadTask(before)).toContain('(the spec is not in the branch yet)')

      // an export to another branch says nothing about this one
      exports.push(await exported('another-branch'))
      await inRepository(connection!.id, documents.map((d) => d.id))
      expect((await runOf()).specDocuments).toBeDefined()

      // merged to the run's branch, each document as it is now: the thread reads them in its checkout
      exports.push(await exported('main'))
      const same = await runOf()
      expect(same.specDocuments).toBeUndefined()
      expect(same.specDocumentsNewer).toBeUndefined()

      // the requirements were changed in Specs after the export: the branch's file is the old text
      await w.t.admin`update spec_documents set markdown = ${`${requirements.markdown}\n\nA data set has an end date.\n`} where id = ${requirements.id}`
      const changed = await runOf()
      expect(changed.specDocuments!.find((d) => d.kind === 'requirements')!.markdown).toContain('A data set has an end date.')
      expect(changed.specDocumentsNewer).toBe(true)
      const task = workItemThreadTask(changed)
      expect(task).toContain('The branch holds an older copy of them: where the two differ, these count')
      expect(task).not.toContain('not in the branch yet')

      // the branch got that text (a second export was merged): nothing goes again
      await inRepository(connection!.id, [requirements.id])
      expect((await runOf()).specDocuments).toBeUndefined()

      // a document written after the export (the design, which the branch has not at all)
      const has = documents.some((d) => d.kind === 'design')
      if (!has) {
        design = Bun.randomUUIDv7()
        const text = '# Design\n\nThe end date is a date without a time.\n'
        await w.t.admin`insert into spec_documents (id, org_id, project_id, spec_id, kind, title, markdown, markdown_sha256, size_bytes)
          values (${design}, ${A}, ${projectId}, ${specId}, 'design', 'Design', ${text}, encode(sha256(convert_to(${text}, 'UTF8')), 'hex'), ${text.length})`
      } else {
        const d = documents.find((x) => x.kind === 'design')!
        await w.t.admin`update spec_documents set markdown = ${`${d.markdown}\n\nThe end date is a date without a time.\n`} where id = ${d.id}`
      }
      const written = await runOf()
      expect(written.specDocuments!.find((d) => d.kind === 'design')!.markdown).toContain('The end date is a date without a time.')
      expect(written.specDocumentsNewer).toBe(true)
    } finally {
      if (design) await w.t.admin`delete from spec_documents where id = ${design}`
      for (const d of documents) await w.t.admin`update spec_documents set markdown = ${d.markdown} where id = ${d.id}`
      await w.t.admin`delete from spec_sync_states where repository_id = ${connection!.id} and document_id = any(${`{${documents.map((d) => d.id).join(',')}}`}::uuid[])`
      if (exports.length) await w.t.admin`delete from spec_exports where id = any(${`{${exports.join(',')}}`}::uuid[])`
    }
  })
})

describe('options', () => {
  test("the person's workspaces (owner or editor) with the project's repositories, the default one, the budgets, open waits and the active run", async () => {
    const first = await newItem()
    const { key } = await newItem({ waitsFor: first.id })
    const res = await api.call(P.dana, 'GET', `/api/v1/orgs/${A}/work-items/${key}/cloud-run-options`)
    expect(res.status, res.text).toBe(200)
    const ids = res.body.workspaces.map((x: { id: string }) => x.id)
    expect(ids).toContain(WS.dana)
    expect(ids).toContain(WS.shared)
    expect(ids).not.toContain(WS.ravi)
    expect(ids).not.toContain(WS.deleted)
    expect(res.body.workspaces.find((x: { id: string }) => x.id === WS.dana)).toMatchObject({ state: 'running', repositories: [repoId] })
    // Dana ran in her own workspace last
    expect(res.body.defaultWorkspaceId).toBe(WS.dana)
    expect(res.body.repositories.map((r: { id: string }) => r.id).sort()).toEqual([repoId, otherRepoId].sort())
    expect(res.body).toMatchObject({ defaultBudgetUsd: 5, maxBudgetUsd: 50, openPullRequestDefault: true, activeRunId: null })
    expect(res.body.waitsForOpen).toEqual([{ key: first.key, title: expect.stringMatching(/^Cloud item \d+$/), status: 'backlog' }])
    // Ravi is a viewer of the shared workspace: not offered to him
    const ravi = await api.call(P.ravi, 'GET', `/api/v1/orgs/${A}/work-items/${key}/cloud-run-options`)
    expect(ravi.body.workspaces.map((x: { id: string }) => x.id)).toEqual([WS.ravi])
  })

  test('the repository where the work of the spec went so far: its last run with a pull request, else its last run, of repositories the project still has', async () => {
    const usual = async (key: string) => (await api.call(P.dana, 'GET', `/api/v1/orgs/${A}/work-items/${key}/cloud-run-options`)).body.defaultRepositoryId
    const [spec] = await w.t.admin<{ id: string }[]>`
      insert into specs (id, org_id, project_id, slug, title, type, workflow, created_by) select ${Bun.randomUUIDv7()}, org_id, project_id, 'usual-repository', 'Usual repository', type, workflow, created_by from specs where id = ${specId} returning id`
    const items = [await newItem(), await newItem(), await newItem()]
    await w.t.admin`update work_items set spec_id = ${spec!.id} where id = any(${w.t.admin.array(items.map((i) => i.id), 'UUID')})`
    const ran = (item: { id: string }, repository: string, minutesAgo: number, prUrl: string | null) => {
      const at = new Date(w.clock.now - minutesAgo * 60_000)
      return w.t.admin`
        insert into work_item_runs (id, org_id, project_id, work_item_id, workspace_id, repository_id, requested_by, source, budget_usd, mode, status, pr_url, created_at, updated_at, finished_at)
        values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${item.id}, ${WS.dana}, ${repository}, ${P.dana.userId}, 'person', 5, 'code', 'finished', ${prUrl}, ${at}, ${at}, ${at})`
    }
    // nothing with a pull request ran in the project: no repository
    await w.t.admin`delete from work_item_runs where project_id = ${projectId} and pr_url is not null and status in ('finished', 'stopped', 'failed')`
    const other = await newItem()
    expect(await usual(items[1]!.key)).toBeNull()
    await ran(other, repoId, 90, null)
    expect(await usual(items[1]!.key)).toBeNull()
    // the first item of a spec: where the project's last pull request is
    await ran(other, repoId, 80, 'https://github.com/acme/api/pull/9')
    expect(await usual(items[1]!.key)).toBe(repoId)
    // but a spec that was written for a repository starts there
    await w.t.admin`update specs set repository_id = (select id from spec_project_repositories where project_id = ${projectId} and git_repository_id = ${otherRepoId}) where id = ${spec!.id}`
    expect(await usual(items[1]!.key)).toBe(otherRepoId)
    // and goes on where its runs are
    await ran(items[0]!, repoId, 70, null)
    expect(await usual(items[1]!.key)).toBe(repoId)
    await w.t.admin`update specs set repository_id = null where id = ${spec!.id}`
    await ran(items[0]!, otherRepoId, 60, 'https://github.com/acme/other/pull/1')
    expect(await usual(items[1]!.key)).toBe(otherRepoId)
    expect(await usual((await newItem()).key)).toBe(otherRepoId)
    // the spec's own runs are before a newer pull request of the project
    await ran(other, repoId, 20, 'https://github.com/acme/api/pull/10')
    expect(await usual(items[1]!.key)).toBe(otherRepoId)
    // a later run in the wrong repository, stopped without a pull request, changes nothing, for this item neither
    await ran(items[1]!, repoId, 10, null)
    expect(await usual(items[1]!.key)).toBe(otherRepoId)
    expect(await usual(items[2]!.key)).toBe(otherRepoId)
    // the item's own pull request is before those of the spec's other items
    await ran(items[2]!, repoId, 5, 'https://github.com/acme/api/pull/2')
    expect(await usual(items[2]!.key)).toBe(repoId)
    // a repository that the project no longer has is not proposed
    await w.t.admin`delete from work_item_runs where work_item_id = ${items[2]!.id}`
    await w.t.admin`update repositories set removed_at = now() where id = ${otherRepoId}`
    try {
      expect(await usual(items[2]!.key)).toBe(repoId)
    } finally {
      await w.t.admin`update repositories set removed_at = null where id = ${otherRepoId}`
    }
  })
})

// ── refusals of the create route ────────────────────────────────────────────

describe('refusals', () => {
  test('one active run per item: 409 run_active (with the run), and the options name it', async () => {
    const { key } = await newItem()
    const run = await created(P.dana, key)
    const again = await create(P.dana, key)
    expect([again.status, again.body.error.code]).toEqual([409, 'run_active'])
    expect(again.body.error.details).toMatchObject({ runId: run.id, requestedBy: P.dana.userId, status: 'queued' })
    const options = await api.call(P.dana, 'GET', `/api/v1/orgs/${A}/work-items/${key}/cloud-run-options`)
    expect(options.body.activeRunId).toBe(run.id)
    await stopActive()
  })

  test('Dana and Ravi at the same moment on one item: one run, the other 409 run_active', async () => {
    const { key } = await newItem()
    const [a, b] = await Promise.all([create(P.dana, key), create(P.ravi, key, { workspaceId: WS.ravi })])
    expect([a.status, b.status].sort()).toEqual([202, 409])
    expect([a, b].find((r) => r.status === 409)!.body.error.code).toBe('run_active')
    expect(await w.t.admin`select id from work_item_runs where work_item_id = ${(await item(key)).id}`).toHaveLength(1)
    await stopActive()
  })

  test("an item assigned to someone else: 409 assigned_to_other with the name; take over reassigns it, tells Dana and is audited", async () => {
    const { key, id } = await newItem({ assignee: P.dana })
    const refused = await create(P.ravi, key, { workspaceId: WS.ravi })
    expect([refused.status, refused.body.error.code]).toEqual([409, 'assigned_to_other'])
    expect(refused.body.error.details).toMatchObject({ assigneeId: P.dana.userId, assigneeName: expect.any(String) })
    const res = await create(P.ravi, key, { workspaceId: WS.ravi, takeOver: true })
    expect(res.status, res.text).toBe(202)
    expect((await item(key)).assigneeId).toBe(P.ravi.userId)
    const notes = (await w.t.admin`select type from notifications where org_id = ${A} and user_id = ${P.dana.userId} and type = 'specs.work_item.unassigned' and payload->>'itemKey' = ${key}`) as unknown[]
    expect(notes).toHaveLength(1)
    const audit = await auditOf(res.body.run.id)
    expect(audit.map((a) => a.action)).toEqual(['work_item.cloud_run_requested', 'work_item.cloud_run_taken_over'])
    expect(audit[1]!.details).toEqual({ runId: res.body.run.id, item: key, previousAssigneeId: P.dana.userId })
    expect(id).toBeTruthy()
    await stopActive()
  })

  test("SPC-10's claim check: while Dana's run is active, Ravi's move to In progress answers 409 run_active; Dana's own goes through", async () => {
    const { key } = await newItem()
    await created(P.dana, key)
    let it = await item(key)
    const ravi = await api.call(P.ravi, 'PATCH', `/api/v1/orgs/${A}/work-items/${key}`, { version: it.version, status: 'in_progress', takeOver: true })
    expect([ravi.status, ravi.body.error?.code]).toEqual([409, 'run_active'])
    it = await item(key)
    const dana = await api.call(P.dana, 'PATCH', `/api/v1/orgs/${A}/work-items/${key}`, { version: it.version, status: 'in_progress' })
    expect(dana.status, dana.text).toBe(200)
    await stopActive()
  })

  test('a done or canceled item: 409 item_closed', async () => {
    const { key } = await newItem()
    const it = await item(key)
    expect((await api.call(P.owner, 'PATCH', `/api/v1/orgs/${A}/work-items/${key}`, { version: it.version, status: 'done' })).status).toBe(200)
    const res = await create(P.dana, key)
    expect([res.status, res.body.error.code, res.body.error.details.status]).toEqual([409, 'item_closed', 'done'])
  })

  test('items it waits for are not done: 409 waits_for_open with the keys; force starts anyway and the task says so', async () => {
    const first = await newItem()
    const { key } = await newItem({ waitsFor: first.id })
    const res = await create(P.dana, key)
    expect([res.status, res.body.error.code]).toEqual([409, 'waits_for_open'])
    expect(res.body.error.details.keys).toEqual([first.key])
    const forced = await create(P.dana, key, { force: true })
    expect(forced.status, forced.text).toBe(202)
    await runQueued()
    const req = startsOf(forced.body.run.id)[0]!
    if (!req.input) throw new Error('a work item run starts with the item')
    expect(req.input.forcedWaits).toEqual([first.key])
    expect(workItemThreadTask(req.input)).toContain(`although items ${key} waits for are not done yet: ${first.key}`)
    await stopActive()
  })

  test('a request to another project that is not done (SGN-5) counts like an item it waits for, in the dialog and at the start', async () => {
    const { key, id } = await newItem()
    const at = new Date(w.clock.now)
    const request = (number: number, state: string) => w.t.admin`
      insert into project_requests (id, org_id, project_id, number, item_id, to_project_name, title, need, needed_by, state, accepted_for, refusal_reason, sent_at, updated_at)
      values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${number}, ${id}, 'Customers', ${`Request ${number}`}, 'An address.', '2027-05-12', ${state}, ${state === 'accepted' || state === 'done' ? '2027-05-12' : null}, ${state === 'refused' ? 'No.' : null}, ${at}, ${at})`
    for (const [i, state] of ['sent', 'accepted', 'refused', 'done', 'withdrawn'].entries()) await request(901 + i, state)
    const options = await api.call(P.dana, 'GET', `/api/v1/orgs/${A}/work-items/${key}/cloud-run-options`)
    expect(options.body.waitsForOpen).toEqual([
      { key: `${projectKey}-R901`, title: 'Request 901', status: 'sent' },
      { key: `${projectKey}-R902`, title: 'Request 902', status: 'accepted' },
    ])
    const res = await create(P.dana, key)
    expect([res.status, res.body.error.code, res.body.error.details.keys]).toEqual([409, 'waits_for_open', [`${projectKey}-R901`, `${projectKey}-R902`]])
    const forced = await create(P.dana, key, { force: true })
    expect(forced.status, forced.text).toBe(202)
    await runQueued()
    expect(startsOf(forced.body.run.id)[0]!.input!.forcedWaits).toEqual([`${projectKey}-R901`, `${projectKey}-R902`])
    await stopActive()
    await w.t.admin`delete from project_requests where project_id = ${projectId}`
  })

  test('budget 0, below a cent, or above the maximum: 422 budget_invalid; a budget of its own and Read only go to the runner', async () => {
    const { key } = await newItem()
    for (const budgetUsd of [0, -1, 0.001, 50.01]) {
      const res = await create(P.dana, key, { budgetUsd })
      expect([budgetUsd, res.status, res.body.error.code]).toEqual([budgetUsd, 422, 'budget_invalid'])
      expect(res.body.error.details).toEqual({ max: 50 })
    }
    const ok = await create(P.dana, key, { budgetUsd: 12.5, mode: 'chat', openPullRequest: false, baseBranch: 'release/1.2' })
    expect(ok.status, ok.text).toBe(202)
    await runQueued()
    expect(startsOf(ok.body.run.id)[0]).toMatchObject({ budgetUsd: 12.5, mode: 'chat', openPullRequest: false, input: { baseBranch: 'release/1.2' } })
    await stopActive()
  })

  test('an archived repository: nothing can be pushed there, so it is named and not offered, a run in it is refused, and one that waited ends with the reason', async () => {
    const archive = (id: string, archived: boolean) => w.t.admin`update repositories set archived = ${archived} where id = ${id}`
    const options = async (key: string) => (await api.call(P.dana, 'GET', `/api/v1/orgs/${A}/work-items/${key}/cloud-run-options`)).body
    const { key } = await newItem()
    const waiting = await created(P.dana, key)
    expect(await options(key)).not.toHaveProperty('archivedRepositories')
    await archive(repoId, true)
    try {
      expect(await options(key)).toMatchObject({ repositories: [{ id: otherRepoId }], archivedRepositories: [repoName], workspaces: [], defaultWorkspaceId: null })
      const stories = await api.call(P.dana, 'GET', `/api/v1/orgs/${A}/specs/${specId}/cloud-run-options`)
      expect(stories.body).toMatchObject({ repositories: [{ id: otherRepoId }], archivedRepositories: [repoName] })
      // the run that was asked for before: it ends when its turn comes, and the item says why
      await due(DISPATCH_JOB, waiting.id)
      await runQueued()
      expect(await runRow(waiting.id)).toMatchObject({ status: 'failed', errorCode: 'repository_archived' })
      expect((await comments(key)).map((x) => x.body).join('\n')).toContain('the repository is archived on its Git host')
      const { key: next } = await newItem()
      const res = await create(P.dana, next)
      expect([res.status, res.body.error.code, res.body.error.details.reason]).toEqual([409, 'conflict', 'repository_archived'])
      // an automation: with nothing else to work in it says the same, and with another repository that the person lacks a workspace
      const task = { orgId: A, projectId, prompt: 'Update the packages.', budgetUsd: 2, runAs: P.dana.userId }
      expect(await startCloudTask(task).catch((e: { code: string }) => e.code)).toBe('run_as_no_access')
      await archive(otherRepoId, true)
      expect((await options(next)).archivedRepositories).toHaveLength(2)
      expect(await startCloudTask(task).catch((e: { code: string; details: { reason: string } }) => [e.code, e.details.reason])).toEqual(['conflict', 'repository_archived'])
    } finally {
      await archive(repoId, false)
      await archive(otherRepoId, false)
    }
    // taken out of the archive: as before
    expect((await create(P.dana, key)).status).toBe(202)
  })

  test('workspace permissions: no access 403, a viewer 403, a deleted or unknown one 404, a repository it does not hold 400; another organisation 404', async () => {
    const { key } = await newItem()
    let res = await create(P.noAccess, key, { workspaceId: WS.dana })
    expect([res.status, res.body.error.code]).toEqual([403, 'forbidden'])
    res = await create(P.ravi, key, { workspaceId: WS.shared })
    expect([res.status, res.body.error.code]).toEqual([403, 'forbidden'])
    res = await create(P.dana, key, { workspaceId: WS.deleted })
    expect(res.status).toBe(404)
    res = await create(P.dana, key, { workspaceId: Bun.randomUUIDv7() })
    expect(res.status).toBe(404)
    res = await create(P.dana, key, { repositoryId: otherRepoId })
    expect([res.status, res.body.error.code]).toEqual([400, 'validation_failed'])
    expect(res.body.error.details).toEqual([expect.objectContaining({ path: 'body.repositoryId' })])
    // a project viewer may not write the item
    res = await create(P.viewer, key)
    expect(res.status).toBe(403)
    res = await api.call(P.outsider, 'POST', runsPath(key, c.orgB.id), { workspaceId: WS.dana, repositoryId: repoId })
    expect(res.status).toBe(404)
    res = await api.call(P.outsider, 'POST', runsPath(key), { workspaceId: WS.dana, repositoryId: repoId })
    expect(res.status).toBe(404)
    expect(await w.t.admin`select id from work_item_runs where work_item_id = ${(await item(key)).id}`).toHaveLength(0)
  })

  test("the person's hour: 429 with Retry-After", async () => {
    const one = await newItem()
    const two = await newItem()
    try {
      const before = Number((((await w.t.admin`select count(distinct coalesce(request_id, id))::int as n from work_item_runs where requested_by = ${P.ravi.userId} and created_at > now() - interval '2 hours'`) as Array<{ n: number }>)[0]!.n))
      cfg.personRunsPerHour = before + 1
      expect((await create(P.ravi, one.key, { workspaceId: WS.ravi })).status).toBe(202)
      const limited = await create(P.ravi, two.key, { workspaceId: WS.ravi })
      expect([limited.status, limited.body.error.code]).toEqual([429, 'rate_limited'])
      expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0)
    } finally {
      Object.assign(cfg, DEFAULTS)
      await stopActive()
    }
    expect(w.deps.metrics.registry.render()).toMatch(/handoff_budget_refusals_total\{limit="person_rate"\} [1-9]/)
  })

  const jobsOf = async (runId: string) => ((await w.t.admin`select kind from jobs where payload->>'runId' = ${runId} order by kind`) as Array<{ kind: string }>).map((j) => j.kind)
  const room = async () => runQueued(ROOM_JOB)

  test("over the organisation's runs at once a run waits for its turn, takes no place, and starts when another one ends or asks a person", async () => {
    await stopActive()
    cfg.activePerOrg = 1
    try {
      const first = await created(P.dana, (await newItem()).key)
      expect(first.heldBy).toBeNull()
      const [second, third, fourth] = [await created(P.dana, (await newItem()).key), await created(P.dana, (await newItem()).key), await created(P.ravi, (await newItem()).key, { workspaceId: WS.ravi })]
      for (const run of [second, third, fourth]) {
        expect(run).toMatchObject({ status: 'queued', heldBy: 'active_runs' })
        expect(await jobsOf(run!.id)).toEqual([WAITING_JOB])
      }
      // nothing starts while there is no room, also when it is looked at
      await due(WAITING_JOB, second!.id)
      expect(await runQueued(WAITING_JOB)).toEqual([null])
      expect((await runRow(second!.id))!.heldBy).toBe('active_runs')
      expect(await jobsOf(second!.id)).toEqual([WAITING_JOB, WAITING_JOB])

      // the first one asks a person: that takes no place, and the one that waited longest starts
      await due(DISPATCH_JOB, first.id)
      await runQueued(DISPATCH_JOB)
      await event((await runRow(first.id))!, { state: 'working' })
      expect(await room()).toEqual([])
      await event((await runRow(first.id))!, { state: 'needs_you', summary: 'Which carrier?' })
      expect(await room()).toEqual([null])
      expect((await runRow(second!.id))!).toMatchObject({ status: 'queued', heldBy: null, releasedAt: expect.any(Date) })
      expect((await jobsOf(second!.id)).filter((kind) => kind !== WAITING_JOB)).toEqual([DISPATCH_JOB, WATCHDOG_JOB])
      expect((await runRow(third!.id))!.heldBy).toBe('active_runs')

      // stopped while it waits: it held no place, so nothing else starts for it
      expect((await api.call(P.dana, 'POST', `${runPath(third!.id)}/stop`, {})).status).toBe(200)
      expect(await room()).toEqual([])
      expect((await runRow(third!.id))!).toMatchObject({ status: 'stopped', startedAt: null })

      // the second one ends: the last that waits starts
      expect((await api.call(P.dana, 'POST', `${runPath(second!.id)}/stop`, {})).status).toBe(200)
      expect(await room()).toEqual([null])
      expect((await runRow(fourth!.id))!).toMatchObject({ status: 'queued', heldBy: null })
    } finally {
      Object.assign(cfg, DEFAULTS)
      await stopActive()
    }
  })

  test("an administrator's own limits hold for the next run; raised, the runs that waited start, and one that waits with more than a whole day has now gets that day", async () => {
    await stopActive()
    const path = `/api/v1/orgs/${A}/agent-limits`
    const none = { specsDayUsd: null, recoveryDayUsd: null, requestUsd: null, runsDayUsd: null, runUsd: null, runsAtOnce: null, jobsAtOnce: null, answersPerPerson: null }
    const set = async (own: Record<string, number>) => {
      const { version } = (await api.call(P.owner, 'GET', path)).body.agentLimits
      const res = await api.call(P.owner, 'PUT', path, { expectedVersion: version, own: { ...none, ...own } })
      expect(res.status).toBe(200)
      return res.body.agentLimits
    }
    const options = async (key: string) => (await api.call(P.dana, 'GET', `/api/v1/orgs/${A}/work-items/${key}/cloud-run-options`)).body
    try {
      expect((await set({ runsAtOnce: 1, runUsd: 8 })).today.runsAtOnce).toBe(0)
      const { key } = await newItem()
      expect(await options(key)).toMatchObject({ defaultBudgetUsd: 5, maxBudgetUsd: 8 })
      const over = await create(P.dana, key, { budgetUsd: 9 })
      expect([over.status, over.body.error.details]).toEqual([422, { max: 8 }])
      const first = await created(P.dana, key, { budgetUsd: 8 })
      const [second, third] = [await created(P.dana, (await newItem()).key, { budgetUsd: 8 }), await created(P.dana, (await newItem()).key)]
      expect([first.heldBy, second.heldBy, third.heldBy]).toEqual([null, 'active_runs', 'active_runs'])
      expect((await api.call(P.owner, 'GET', path)).body.agentLimits.today).toMatchObject({ runsAtOnce: 1, runsHeld: 2 })

      // raised: both start at once, without anybody doing anything
      await room()
      await set({ runsAtOnce: 3, runUsd: 8 })
      expect(await room()).toEqual([null])
      expect([(await runRow(second.id))!.heldBy, (await runRow(third.id))!.heldBy]).toEqual([null, null])
      expect((await jobsOf(second.id)).filter((kind) => kind !== WAITING_JOB)).toEqual([DISPATCH_JOB, WATCHDOG_JOB])

      // a day of 4 USD after a run with 8 began to wait: it would never have room
      await set({ runsAtOnce: 3 })
      const waiting = await created(P.dana, (await newItem()).key, { budgetUsd: 8 })
      expect(waiting).toMatchObject({ heldBy: 'active_runs', budgetUsd: 8 })
      await stopActive()
      await w.t.admin`update work_item_runs set status = 'queued', finished_at = null, held_by = 'active_runs', error_code = null where id = ${waiting.id}`
      const spentToday = (await api.call(P.owner, 'GET', path)).body.agentLimits.today.runsDayUsd as number
      await set({ runsDayUsd: Math.round((spentToday + 4) * 100) / 100, runUsd: 4 })
      await room()
      expect((await runRow(waiting.id))!).toMatchObject({ heldBy: null, budgetUsd: 4 })
    } finally {
      await w.t.admin`delete from org_agent_limits where org_id = ${A}`
      await stopActive()
    }
  })

  test('a held run whose item is finished meanwhile ends, and a limit on what waits keeps the queue bounded', async () => {
    await stopActive()
    cfg.activePerOrg = 1
    try {
      const running = await created(P.dana, (await newItem()).key)
      const { key } = await newItem()
      const held = await created(P.dana, key)
      const it = await item(key)
      expect((await api.call(P.owner, 'PATCH', `/api/v1/orgs/${A}/work-items/${key}`, { version: it.version, status: 'canceled' })).status).toBe(200)
      expect((await api.call(P.dana, 'POST', `${runPath(running.id)}/stop`, {})).status).toBe(200)
      expect(await room()).toEqual([null])
      expect((await runRow(held.id))!).toMatchObject({ status: 'stopped', errorCode: 'nothing_left' })

      cfg.activePerOrg = 0
      const waiting = CLOUD_RUN_LIMITS.waitingPerOrg as number
      ;(CLOUD_RUN_LIMITS as { waitingPerOrg: number }).waitingPerOrg = 1
      try {
        await created(P.dana, (await newItem()).key)
        const refused = await create(P.dana, (await newItem()).key)
        expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([402, 'quota_exceeded', { limitKey: 'handoff.cloud_run.waiting_runs', limit: 1, used: 1 }])
      } finally {
        ;(CLOUD_RUN_LIMITS as { waitingPerOrg: number }).waitingPerOrg = waiting
      }
    } finally {
      Object.assign(cfg, DEFAULTS)
      await stopActive()
    }
  })

  test("the day's budget of 10 USD with runs of 5: of ten parallel requests two start and eight wait; one that fits passes one that does not, and the next day the others start", async () => {
    await stopActive()
    const before = w.clock.now
    const spentToday = Number((((await w.t.admin`select coalesce(sum(spent_usd), 0)::float8 as s from work_item_runs where org_id = ${A} and finished_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'`) as Array<{ s: number }>)[0]!.s))
    cfg.orgDailyBudgetUsd = Math.round((spentToday + 10) * 10_000) / 10_000
    try {
      const keys = await Promise.all(Array.from({ length: 10 }, () => newItem()))
      const people = [P.dana, P.ravi]
      const runs = await Promise.all(
        keys.map((k, i) =>
          w.t.db.withOrg(A, (tx) => createCloudRun(env, tx, { key: k.key, workspaceId: i % 2 ? WS.ravi : WS.dana, repositoryId: repoId, budgetUsd: 5, requestedBy: people[i % 2]!.userId, source: 'person' }), { userId: people[i % 2]!.userId }),
        ),
      )
      expect(runs.filter((r) => r.heldBy === null)).toHaveLength(2)
      expect(runs.filter((r) => r.heldBy === 'daily_budget')).toHaveLength(8)
      const started = runs.filter((r) => r.heldBy === null)
      const oldest = ((await w.t.admin`select id from work_item_runs where org_id = ${A} and status = 'queued' and held_by is not null order by created_at, id`) as Array<{ id: string }>).map((r) => r.id)
      // the route's answer
      const small = await created(P.dana, (await newItem()).key, { budgetUsd: 2 })
      expect(small.heldBy).toBe('daily_budget')

      // 3 USD are spent by one that ends: 2 are left of the day, too few for those of 5 and enough for the one of 2
      await w.t.admin`update work_item_runs set spent_usd = 3, started_at = now(), status = 'running' where id = ${started[0]!.id}`
      expect((await api.call(P.owner, 'POST', `${runPath(started[0]!.id)}/stop`, {})).status).toBe(200)
      expect(await room()).toEqual([null])
      expect((await runRow(small.id))!.heldBy).toBeNull()
      expect((await runRow(oldest[0]!))!.heldBy).toBe('daily_budget')

      // the next day: nothing is spent yet, and 2 are still reserved, so one or two of 5 have room, the oldest first. Nobody
      // has to do anything: each is looked at every ten minutes
      w.clock.now += 86_400_000
      await w.t.admin`update work_item_runs set status = 'stopped', finished_at = now(), spent_usd = 0 where id = ${started[1]!.id}`
      for (const id of [oldest[0]!, oldest[1]!]) {
        await due(WAITING_JOB, id)
        await runQueued(WAITING_JOB)
      }
      const [next, after] = [(await runRow(oldest[0]!))!, (await runRow(oldest[1]!))!]
      expect([next.heldBy, after.heldBy]).toEqual(spentToday >= 2 ? [null, null] : [null, 'daily_budget'])
      // a budget that is more than the whole day would never have room
      cfg.orgDailyBudgetUsd = 4
      const over = await create(P.dana, (await newItem()).key, { budgetUsd: 5 })
      expect([over.status, over.body.error.code, over.body.error.details]).toEqual([422, 'budget_invalid', { max: 4 }])
      expect((await created(P.dana, (await newItem()).key)).budgetUsd).toBe(4)
      expect((await api.call(P.dana, 'GET', `/api/v1/orgs/${A}/work-items/${(await newItem()).key}/cloud-run-options`)).body).toMatchObject({ defaultBudgetUsd: 4, maxBudgetUsd: 4 })
    } finally {
      w.clock.now = before
      Object.assign(cfg, DEFAULTS)
      await stopActive()
    }
  })
})

// ── the item follows the thread ─────────────────────────────────────────────

describe('status sync', () => {
  test('a person sets Blocked by hand during the run: when the thread finishes, the item stays Blocked and status sync is off; the PR is still linked', async () => {
    const { key } = await newItem()
    const run = await running(P.dana, key)
    await event(run, { state: 'working' })
    expect((await item(key)).status).toBe('in_progress')
    w.clock.now += 2000
    const it = await item(key)
    const set = await api.call(P.owner, 'PATCH', `/api/v1/orgs/${A}/work-items/${key}`, { version: it.version, status: 'blocked', blockedReason: 'Waiting on design' })
    expect(set.status, set.text).toBe(200)
    await event(run, { state: 'finished', pr: pr(21) })
    const after = await item(key)
    expect(after.status).toBe('blocked')
    expect(after.links.some((l) => l.kind === 'pull_request' && l.ref.number === 21)).toBe(true)
    expect((await runRow(run.id))!).toMatchObject({ statusSync: 'off', status: 'finished' })
    const res = await api.call(P.owner, 'GET', runPath(run.id))
    expect(res.body.run.statusSync).toBe('off')
  })

  test('a failed thread leaves the status and adds one comment with the reason; the run shows failed', async () => {
    const { key } = await newItem()
    const run = await running(P.dana, key)
    await event(run, { state: 'working' })
    const summary = kept(`The build broke in step ${Bun.randomUUIDv7()}`)
    await event(run, { state: 'failed', summary })
    await event(run, { state: 'failed', summary })
    expect((await item(key)).status).toBe('in_progress')
    const notes = (await comments(key)).filter((x) => x.body.startsWith('The cloud run failed'))
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ source: 'agent', authorUserId: P.dana.userId })
    expect(notes[0]!.body).toContain(summary)
    expect((await runRow(run.id))!).toMatchObject({ status: 'failed', errorCode: 'thread_failed', errorMessage: summary })
    expect((await auditOf(run.id)).filter((a) => a.action === 'work_item.cloud_run_finished')).toHaveLength(1)
  })

  test("a thread that ends Blocked sets Blocked with its summary as the reason; working again, the item returns to In progress", async () => {
    const { key } = await newItem()
    const run = await running(P.dana, key)
    await event(run, { state: 'working' })
    await event(run, { state: 'blocked', summary: 'Which colour should the toggle be?' })
    let it = await item(key)
    expect([it.status, it.blockedReason]).toEqual(['blocked', 'Which colour should the toggle be?'])
    expect((await runRow(run.id))!.status).toBe('needs_you')
    await event(run, { state: 'working' })
    it = await item(key)
    expect([it.status, it.blockedReason]).toEqual(['in_progress', null])
    expect((await runRow(run.id))!.status).toBe('running')
    await stopActive()
  })

  test('a thread stopped at its budget: the run is stopped with "Stopped at its budget"', async () => {
    const { key } = await newItem()
    const run = await running(P.dana, key, { budgetUsd: 1 })
    await event(run, { state: 'working' })
    await event(run, { state: 'stopped', stopReason: 'cost_limit', spentUsd: 1.0001 })
    expect((await runRow(run.id))!).toMatchObject({ status: 'stopped', errorCode: 'budget_reached', errorMessage: 'Stopped at its budget.', spentUsd: 1.0001 })
    expect((await comments(key)).some((x) => x.body === 'The cloud run stopped: Stopped at its budget.')).toBe(true)
  })

  test('a person approves more in the thread: the run shows the raised budget, the day reserves it, and a report from before does not take it back', async () => {
    await stopActive()
    const { key } = await newItem()
    const run = await running(P.dana, key, { budgetUsd: 1 })
    await event(run, { state: 'working', spentUsd: 0.5 })
    expect((await runRow(run.id))!.budgetUsd).toBe(1)
    await event(run, { state: 'needs_you', spentUsd: 1.02 })
    expect((await runRow(run.id))!).toMatchObject({ status: 'needs_you', budgetUsd: 1, spentUsd: 1.02 })
    await event(run, { state: 'working', spentUsd: 1.02, budgetUsd: 2 })
    expect((await runRow(run.id))!).toMatchObject({ status: 'running', budgetUsd: 2, spentUsd: 1.02 })
    const reserved = Number((((await w.t.admin`select coalesce(sum(budget_usd), 0)::float8 as s from work_item_runs where org_id = ${A} and status in ('queued', 'starting', 'running', 'needs_you')`) as Array<{ s: number }>)[0]!.s))
    expect(reserved).toBe(2)
    // the same state again with the next approval (the change between was not sent)
    await event(run, { state: 'working', spentUsd: 2.1, budgetUsd: 3 })
    expect((await runRow(run.id))!).toMatchObject({ budgetUsd: 3, spentUsd: 2.1 })
    // a lower one, and a runner that names none, leave it
    await event(run, { state: 'needs_you', spentUsd: 2.2, budgetUsd: 2 })
    await event(run, { state: 'finished', spentUsd: 2.3 })
    expect((await runRow(run.id))!).toMatchObject({ status: 'finished', budgetUsd: 3, spentUsd: 2.3 })
  })

  test('a budget past what a run can hold is kept at the most it can', async () => {
    const { key } = await newItem()
    const run = await running(P.dana, key, { budgetUsd: 1 })
    await event(run, { state: 'working', budgetUsd: 1e12 })
    expect((await runRow(run.id))!).toMatchObject({ status: 'running', budgetUsd: 99_999_999 })
    await stopActive()
  })

  test('a thread that its workspace cut off and that goes on makes the run active again, up to its pull request; not one a person or the budget stopped', async () => {
    const { key } = await newItem()
    const run = await running(P.dana, key)
    await event(run, { state: 'working' })
    await event(run, { state: 'stopped', stopReason: 'app_closed' })
    expect((await runRow(run.id))!).toMatchObject({ status: 'stopped', errorCode: 'thread_stopped', errorMessage: 'The workspace stopped while it worked.' })

    // back after the checks of a quiet run ended with it: they start again
    w.clock.now += RESYNC_EVERY_MS + 1000
    await event(run, { state: 'working' })
    const again = (await runRow(run.id))!
    expect([again.status, again.errorCode, again.errorMessage, again.finishedAt]).toEqual(['running', null, null, null])
    const checks = (await w.t.admin`select run_at as "runAt" from jobs where kind = ${RESYNC_JOB} and payload->>'runId' = ${run.id} and status = 'queued'`) as Array<{ runAt: Date }>
    expect(checks.some((j) => j.runAt.getTime() - w.clock.now >= RESYNC_EVERY_MS - 1000)).toBe(true)
    await event(run, { state: 'finished', pr: pr(77) })
    expect((await runRow(run.id))!).toMatchObject({ status: 'finished', errorCode: null, prUrl: pr(77).url })
    expect((await item(key)).status).toBe('in_review')

    for (const stopReason of ['person', 'cost_limit', 'coordinator']) {
      const other = await running(P.dana, (await newItem()).key)
      await event(other, { state: 'working' })
      await event(other, { state: 'stopped', stopReason })
      await event(other, { state: 'working' })
      expect((await runRow(other.id))!.status).toBe('stopped')
    }
  })

  test('a thread that goes on beside a newer run of its item changes nothing about the two', async () => {
    const { key } = await newItem()
    const first = await running(P.dana, key)
    await event(first, { state: 'working' })
    await event(first, { state: 'stopped', stopReason: 'app_closed' })
    const second = await running(P.dana, key)
    await event(first, { state: 'working' })
    expect([(await runRow(first.id))!.status, (await runRow(second.id))!.status]).toEqual(['stopped', 'running'])
    await stopActive()
  })

  test('thread text with a secret shape (built at run time) is masked and cut to 2,000 characters in the reason, the comment and the run', async () => {
    const { key } = await newItem()
    const run = await running(P.dana, key)
    const fakeKey = ['AKIA', 'Z', 'Q7', 'X'.repeat(13)].join('')
    expect(fakeKey).toHaveLength(20)
    const summary = `Blocked: the deploy used ${fakeKey} and then ${'x'.repeat(2500)}`
    secretTexts.push(fakeKey)
    await event(run, { state: 'working' })
    await event(run, { state: 'blocked', summary })
    const it = await item(key)
    expect(it.status).toBe('blocked')
    expect(it.blockedReason).not.toContain(fakeKey)
    expect(it.blockedReason!.length).toBeLessThanOrEqual(2000)
    await event(run, { state: 'failed', summary })
    const note = (await comments(key)).find((x) => x.body.startsWith('The cloud run failed'))!
    expect(note.body).not.toContain(fakeKey)
    expect(note.body.length).toBeLessThanOrEqual(2000)
    const row = (await runRow(run.id))!
    expect(row.errorMessage).not.toContain(fakeKey)
    expect(row.errorMessage!.length).toBeLessThanOrEqual(2000)
  })

  test('an event whose run belongs to another workspace than the runner\'s token is ignored and logged; an unknown run too', async () => {
    const { key } = await newItem()
    const run = await running(P.dana, key)
    await event(run, { state: 'blocked', summary: 'from elsewhere' }, WS.ravi)
    expect((await runRow(run.id))!.threadState).toBeNull()
    expect((await item(key)).status).not.toBe('blocked')
    expect(w.lines.some((l) => l.includes('handoff.event_ignored') && l.includes('wrong_workspace') && l.includes(run.id))).toBe(true)
    const ghost = Bun.randomUUIDv7()
    await event({ id: ghost, workspaceId: WS.dana, threadId: 't' }, { state: 'working' })
    expect(w.lines.some((l) => l.includes('handoff.event_ignored') && l.includes('unknown_run'))).toBe(true)
    expect(w.deps.metrics.registry.render()).toMatch(/handoff_sync_events_total\{result="wrong_workspace"\} [1-9]/)
    await stopActive()
  })

  test('a quiet run is read again from the runner (threads:getProject, without waking it) and the change applied', async () => {
    const { key } = await newItem()
    const run = await running(P.dana, key)
    project = {
      threads: [
        {
          id: run.threadId,
          workItem: { id: run.workItemId, key, url: 'https://x.test', runId: run.id },
          running: false,
          sessionId: 's1',
          lastReport: { at: new Date(w.clock.now).toISOString(), report: { outcome: 'finished', summary: 'Done, no PR' } },
          budget: { spentUsd: 0.75 },
        },
      ],
    }
    w.clock.now += RESYNC_EVERY_MS + 1000
    await due(RESYNC_JOB, run.id)
    const out = await runQueued(RESYNC_JOB)
    expect(out.every((e) => e === null)).toBe(true)
    const call = callsOf('threads:getProject').at(-1)!
    expect(call).toMatchObject({ wake: false, args: [ENGINE_WS, RUNNER_PROJECT] })
    expect((await runRow(run.id))!).toMatchObject({ status: 'finished', threadState: 'finished', spentUsd: 0.75 })
    // the comment waits for the pull request's report, which does not come
    expect((await comments(key)).some((x) => x.body.startsWith('The cloud run finished without a pull request'))).toBe(false)
    w.clock.now += NO_PR_GRACE_MS + 1000
    await due(RESYNC_JOB, run.id)
    await runQueued(RESYNC_JOB)
    expect((await comments(key)).filter((x) => x.body === 'The cloud run finished without a pull request: Done, no PR')).toHaveLength(1)
    project = { threads: [] }
  })

  test('a workspace deleted while its run is active: the next re-read ends the run failed / workspace_gone, with one comment and no runner call', async () => {
    const { key } = await newItem()
    const ws = await workspace(P.dana, [repoId])
    const run = await running(P.dana, key, { workspaceId: ws })
    await w.t.admin`update workspaces set state = 'deleted', desired_state = 'deleted', deleted_at = ${new Date(w.clock.now)} where id = ${ws}`
    const before = callsOf('threads:getProject').length
    w.clock.now += RESYNC_EVERY_MS + 1000
    await due(RESYNC_JOB, run.id)
    const out = await runQueued(RESYNC_JOB)
    expect(out.every((e) => e === null)).toBe(true)
    expect(callsOf('threads:getProject')).toHaveLength(before)
    expect((await runRow(run.id))!).toMatchObject({ status: 'failed', errorCode: 'workspace_gone' })
    expect((await comments(key)).filter((x) => x.body.startsWith('The cloud run failed'))).toHaveLength(1)
    // nothing more is read for it, and the item may run again
    w.clock.now += RESYNC_EVERY_MS + 1000
    await due(RESYNC_JOB, run.id)
    await runQueued(RESYNC_JOB)
    expect(callsOf('threads:getProject')).toHaveLength(before)
    expect((await create(P.dana, key)).status).toBe(202)
    await stopActive()
  })

  test('the runner reports Finished, then its pull request 2 seconds later: In review with the PR linked by its GitHub address, and no "without a pull request" comment', async () => {
    const { key } = await newItem()
    const run = await running(P.dana, key)
    await event(run, { state: 'working' })
    await event(run, { state: 'finished', summary: 'Added the toggle.' })
    expect((await runRow(run.id))!).toMatchObject({ status: 'finished', prUrl: null, errorMessage: 'Added the toggle.' })
    expect((await item(key)).status).toBe('in_progress')
    const checks = (await w.t.admin`select run_at as "runAt" from jobs where kind = ${RESYNC_JOB} and payload->>'runId' = ${run.id} and payload->>'noPr' = 'true'`) as Array<{ runAt: Date }>
    expect(checks).toHaveLength(1)
    expect(checks[0]!.runAt.getTime() - w.clock.now).toBeGreaterThanOrEqual(NO_PR_GRACE_MS - 1000)
    w.clock.now += 2000
    // a GitHub-compatible host's address of the run's repository (the local stack's fake GitHub)
    await event(run, { state: 'finished', summary: 'Added the toggle.', pr: { url: `https://host.docker.internal:4112/${repoName.toUpperCase()}/pull/31`, number: 31, state: 'open' } })
    const it = await item(key)
    expect(it.status).toBe('in_review')
    expect(it.links).toContainEqual(expect.objectContaining({ kind: 'pull_request', origin: 'thread', ref: expect.objectContaining({ repo: repoName, number: 31, url: `https://github.com/${repoName}/pull/31` }) }))
    expect((await runRow(run.id))!).toMatchObject({ status: 'finished', prUrl: `https://github.com/${repoName}/pull/31`, errorMessage: null })
    w.clock.now += NO_PR_GRACE_MS
    await due(RESYNC_JOB, run.id)
    expect((await runQueued(RESYNC_JOB)).every((e) => e === null)).toBe(true)
    expect((await comments(key)).some((x) => x.body.startsWith('The cloud run finished without a pull request'))).toBe(false)
    expect(w.lines.some((l) => l.includes('handoff.no_pr_checked') && l.includes(run.id) && l.includes('"commented":false'))).toBe(true)
    expect((await auditOf(run.id)).filter((a) => a.action === 'work_item.cloud_run_finished')).toHaveLength(1)
  })

  test('the runner reports the pull request in the moment in which the Git host does: neither waits for the other for good, and the run has it', async () => {
    const { key } = await newItem()
    const run = await running(P.dana, key)
    await event(run, { state: 'working' })
    await event(run, { state: 'finished', summary: 'Added the toggle.' })
    w.clock.now += 2000
    let report: Promise<unknown> = Promise.resolve()
    const applied = await w.t.db.withOrg(A, (tx) => {
      // once the host's news has linked the item and before it moves it, the runner's report comes and waits for the item
      const paused: OrgTx = { ...tx, named: ((name: string) => {
        const query = tx.named(name)
        if (name !== 'specs.pr_sync.item_for_rules') return query
        return async (strings: TemplateStringsArray, ...values: unknown[]) => {
          report = event(run, { state: 'finished', summary: 'Added the toggle.', pr: pr(41) })
          expect(await answeredOrWaiting(w, report)).toBe('waiting')
          return query(strings, ...(values as never[]))
        }
      }) as OrgTx['named'] }
      return fromHost(paused, 41, key, run.branch!)
    })
    await report
    expect(applied.linked).toEqual([key])
    const it = await item(key)
    expect(it.status).toBe('in_review')
    expect(it.links.filter((l) => l.kind === 'pull_request').map((l) => [l.ref.number, l.origin])).toEqual([[41, 'mention']])
    expect((await runRow(run.id))!).toMatchObject({ status: 'finished', prUrl: pr(41).url, errorMessage: null })
  })

  test('a pull request that only the Git host reports, for the workspace went away before it did: the run has it once the wait is over, and nobody is told that there is none', async () => {
    const { key } = await newItem()
    const run = await running(P.dana, key)
    await event(run, { state: 'working' })
    await event(run, { state: 'finished', summary: 'Added the toggle.' })
    await w.t.db.withOrg(A, (tx) => fromHost(tx, 42, key, run.branch!))
    w.clock.now += NO_PR_GRACE_MS + 1000
    await due(RESYNC_JOB, run.id)
    expect((await runQueued(RESYNC_JOB)).every((e) => e === null)).toBe(true)
    expect((await runRow(run.id))!).toMatchObject({ status: 'finished', prUrl: pr(42).url, errorMessage: null })
    expect((await comments(key)).some((x) => x.body.startsWith('The cloud run finished without a pull request'))).toBe(false)
    expect((await item(key)).status).toBe('in_review')
  })

  test("a pull request that names the item and is not the run's: of another branch, or of the branch and older than the run. The run still says that it has none", async () => {
    const { key } = await newItem()
    const earlier = await running(P.dana, key)
    await event(earlier, { state: 'working' })
    await event(earlier, { state: 'stopped', stopReason: 'person' })
    await w.t.db.withOrg(A, (tx) => fromHost(tx, 43, key, earlier.branch!))
    w.clock.now += 60_000
    const run = await running(P.dana, key)
    await event(run, { state: 'working', branch: earlier.branch! })
    await event(run, { state: 'finished', branch: earlier.branch!, summary: 'Nothing to change: the toggle exists.' })
    await w.t.db.withOrg(A, (tx) => fromHost(tx, 44, key, 'somebody/else'))
    w.clock.now += NO_PR_GRACE_MS + 1000
    await due(RESYNC_JOB, run.id)
    expect((await runQueued(RESYNC_JOB)).every((e) => e === null)).toBe(true)
    expect((await runRow(run.id))!).toMatchObject({ status: 'finished', prUrl: null })
    expect((await comments(key)).filter((x) => x.body.startsWith('The cloud run finished without a pull request'))).toHaveLength(1)
  })

  test('a thread that finishes without a pull request: one comment with its summary once the wait is over, as the run acting for the person; the status stays', async () => {
    const { key } = await newItem()
    const run = await running(P.dana, key)
    await event(run, { state: 'working' })
    await event(run, { state: 'finished', summary: 'Nothing to change: the toggle exists.' })
    expect((await comments(key)).some((x) => x.body.startsWith('The cloud run finished without a pull request'))).toBe(false)
    w.clock.now += NO_PR_GRACE_MS + 1000
    await due(RESYNC_JOB, run.id)
    expect((await runQueued(RESYNC_JOB)).every((e) => e === null)).toBe(true)
    const notes = (await comments(key)).filter((x) => x.body.startsWith('The cloud run finished without a pull request'))
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ body: 'The cloud run finished without a pull request: Nothing to change: the toggle exists.', source: 'agent', authorUserId: P.dana.userId })
    expect((await item(key)).status).toBe('in_progress')
    expect(w.lines.some((l) => l.includes('handoff.no_pr_checked') && l.includes(run.id) && l.includes('"commented":true'))).toBe(true)
    // the log lines name the item by its key (a field the logger does not mask)
    expect(w.lines.some((l) => l.includes('handoff.run_finished') && l.includes(run.id) && l.includes(`"item":"${key}"`))).toBe(true)
  })

  test('a run that only reads: the item keeps its status, and has the answer as a comment as soon as the run finished', async () => {
    const { key } = await newItem()
    const before = (await item(key)).status
    const run = await running(P.dana, key, { mode: 'chat' })
    await event(run, { state: 'working' })
    expect((await item(key)).status).toBe(before)
    await event(run, { state: 'blocked', summary: 'The repository is empty.' })
    expect((await item(key)).status).toBe(before)
    await event(run, { state: 'working' })
    await event(run, { state: 'finished', summary: '- `app.ts:3` has the toggle.\n- **Open:** its name.' })
    const said = async () => (await comments(key)).map((x) => x.body)
    expect(await said()).toContain('The cloud run read the code and changed nothing.\n\n- `app.ts:3` has the toggle.\n- **Open:** its name.')
    expect(await said()).toContain('The cloud run is blocked: The repository is empty.')
    expect((await runRow(run.id))!).toMatchObject({ status: 'finished', errorMessage: '- `app.ts:3` has the toggle.\n- **Open:** its name.' })
    // no pull request is waited for, so nothing says later that there is none
    expect(await w.t.admin`select id from jobs where kind = ${RESYNC_JOB} and payload->>'runId' = ${run.id} and payload->>'noPr' = 'true'`).toHaveLength(0)
    expect((await said()).some((x) => x.includes('without a pull request'))).toBe(false)
    expect((await item(key)).status).toBe(before)
  })
})

// ── stop ────────────────────────────────────────────────────────────────────

describe('stop', () => {
  test('the person who asked stops the run: stopped at once, the runner is told to stop the thread, audited once', async () => {
    const { key } = await newItem()
    const run = await running(P.dana, key)
    const started = Date.now()
    const res = await api.call(P.dana, 'POST', `${runPath(run.id)}/stop`)
    expect(res.status, res.text).toBe(200)
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(res.body.run).toMatchObject({ status: 'stopped', errorCode: 'stopped_by_person' })
    const stop = callsOf('threads:stopThread').at(-1)!
    expect(stop).toMatchObject({ service: 'handoff', wake: false, args: [ENGINE_WS, RUNNER_PROJECT, run.threadId], actingFor: { userId: P.dana.userId } })
    expect((await auditOf(run.id)).map((a) => a.action)).toEqual(['work_item.cloud_run_requested', 'work_item.cloud_run_started', 'work_item.cloud_run_finished', 'work_item.cloud_run_stopped'])
    // again: answered as it is, nothing more
    const again = await api.call(P.dana, 'POST', `${runPath(run.id)}/stop`)
    expect([again.status, again.body.run.status]).toEqual([200, 'stopped'])
    // the thread's own `stopped` event follows: one comment, the run stays stopped
    await event(run, { state: 'stopped', stopReason: 'person' })
    expect((await comments(key)).filter((x) => x.body.startsWith('The cloud run stopped'))).toHaveLength(1)
  })

  test('another editor may not stop it (403), a project Admin may; a viewer sees it but may not; another organisation 404', async () => {
    const { key } = await newItem()
    const run = await created(P.dana, key)
    expect((await api.call(P.ravi, 'POST', `${runPath(run.id)}/stop`)).status).toBe(403)
    expect((await api.call(P.viewer, 'POST', `${runPath(run.id)}/stop`)).status).toBe(403)
    expect((await api.call(P.outsider, 'POST', `${runPath(run.id)}/stop`)).status).toBe(404)
    expect((await api.call(P.outsider, 'POST', `${runPath(run.id, c.orgB.id)}/stop`)).status).toBe(404)
    const res = await api.call(P.admin, 'POST', `${runPath(run.id)}/stop`)
    expect([res.status, res.body.run.status]).toEqual([200, 'stopped'])
    // a run stopped before it had a thread: the dispatch does nothing
    const before = starts.length
    await runQueued()
    expect(starts.length).toBe(before)
  })

  test("the workspace's owner may stop a run someone else started in it", async () => {
    const { key } = await newItem()
    // Ravi an editor of Dana's workspace for this run
    const ws = await workspace(P.dana, [repoId], [[P.ravi, 'editor']])
    const run = await created(P.ravi, key, { workspaceId: ws })
    const res = await api.call(P.dana, 'POST', `${runPath(run.id)}/stop`)
    expect([res.status, res.body.run.status]).toEqual([200, 'stopped'])
  })

  test('a project that is archived takes its runs along, also one that waits for its turn: their agents are told to stop; restored, it says why', async () => {
    const project = `/api/v1/orgs/${A}/spec-projects/${projectId}`
    const look = () => runQueued(specsActivityJobKind('handoff.project'))
    const { id: itemId, key } = await newItem()
    const run = await running(P.dana, key)
    const waits = await created(P.dana, (await newItem()).key)
    // as the tables have it: nobody reaches the item while its project is archived
    const shownNow = async () => [await w.t.admin`select status, version from work_items where id = ${itemId}`, await w.t.admin`select body from work_item_comments where item_id = ${itemId} order by created_at`]
    let shown: unknown[] = []
    const told = () => callsOf('threads:stopThread').length
    const before = told()
    // brought back before anybody looked: what runs goes on
    expect((await api.call(P.owner, 'DELETE', project)).status).toBe(202)
    expect((await api.call(P.owner, 'POST', `${project}/restore`)).status).toBe(200)
    expect(await look()).toEqual([null])
    expect([(await runRow(run.id))!.status, (await runRow(waits.id))!.status, told()]).toEqual(['running', 'queued', before])

    expect((await api.call(P.owner, 'DELETE', project)).status).toBe(202)
    try {
      // nobody reaches it there any more
      expect((await api.call(P.dana, 'POST', `${runPath(run.id)}/stop`)).status).toBe(404)
      expect(await look()).toEqual([null])
      for (const id of [run.id, waits.id]) expect(await runRow(id)).toMatchObject({ status: 'stopped', errorCode: 'project_archived' })
      expect(told()).toBe(before + 1)
      expect(callsOf('threads:stopThread').at(-1)!.args).toEqual([ENGINE_WS, RUNNER_PROJECT, run.threadId])
      // the thread's last word, and the dispatch of the one that waited, change nothing
      shown = await shownNow()
      await event(run, { state: 'stopped', stopReason: 'person' })
      expect(await shownNow()).toEqual(shown)
      const starting = starts.length
      await due(DISPATCH_JOB, waits.id)
      await runQueued()
      expect([(await runRow(run.id))!.errorCode, starts.length]).toEqual(['project_archived', starting])
    } finally {
      expect((await api.call(P.owner, 'POST', `${project}/restore`)).status).toBe(200)
    }
    expect((await api.call(P.dana, 'GET', runPath(run.id))).body.run).toMatchObject({ status: 'stopped', errorCode: 'project_archived' })
    // and no person stopped it, whenever the runner says that it stopped
    await event(run, { state: 'stopped', stopReason: 'person' })
    expect(await shownNow()).toEqual(shown)
  })

  test('#2548: the system of the project is switched off: what runs or waits ends as with an archived one, nothing more begins, and the run says why', async () => {
    const projects = `/api/v1/orgs/${A}/spec-projects`
    const look = () => runQueued(specsActivityJobKind('handoff.project'))
    const ok = async (answer: Promise<{ status: number; text: string; body: Record<string, any> }>) => {
      const { status, text, body } = await answer
      expect(status, text).toBeLessThan(300)
      return body
    }
    const { id: shop } = await ok(api.call(P.owner, 'POST', projects, { name: 'New shop', key: 'NEU', visibility: 'organisation' }))
    const plan = `${projects}/${shop}/parity/${(await ok(api.call(P.owner, 'POST', `${projects}/${shop}/parity`, { name: 'Old to new', old: { projectId } }))).id}/closing`
    await ok(api.call(P.owner, 'POST', plan))
    const version = async () => (await ok(api.call(P.owner, 'GET', plan))).list.version as number
    const closes = async () => ok(api.call(P.owner, 'POST', `${plan}/close`, { version: await version(), on: '2026-06-01', reason: 'The new one runs' }))
    const opens = async () => ok(api.call(P.owner, 'POST', `${plan}/reopen`, { version: await version() }))

    const [goesOn, mine] = [await newItem(), await newItem()]
    const run = await running(P.dana, goesOn.key)
    const waits = await created(P.dana, mine.key)
    const told = () => callsOf('threads:stopThread').length
    const before = told()
    // opened again before anybody looked: what runs goes on
    await closes()
    await opens()
    expect((await look()).every((err) => err === null)).toBe(true)
    expect([(await runRow(run.id))!.status, (await runRow(waits.id))!.status, told()]).toEqual(['running', 'queued', before])

    await closes()
    try {
      expect((await look()).every((err) => err === null)).toBe(true)
      for (const id of [run.id, waits.id]) expect(await runRow(id)).toMatchObject({ status: 'stopped', errorCode: 'project_read_only' })
      expect(told()).toBe(before + 1)
      expect(callsOf('threads:stopThread').at(-1)!.args).toEqual([ENGINE_WS, RUNNER_PROJECT, run.threadId])
      const shown = [await item(goesOn.key), await comments(goesOn.key)]
      for (const change of [
        { state: 'stopped', stopReason: 'person' },
        { state: 'needs_you', summary: 'Which table?' },
        { state: 'finished', summary: 'All of it is done.' },
        { state: 'finished', pr: pr(2548) },
      ] as const) {
        await event(run, change)
        expect([await item(goesOn.key), await comments(goesOn.key)], JSON.stringify(change)).toEqual(shown)
      }
      // one whose turn comes before anybody looked
      await w.t.admin`update work_item_runs set status = 'queued', finished_at = null, error_code = null where id = ${waits.id}`
      const starting = starts.length
      await due(DISPATCH_JOB, waits.id)
      await runQueued()
      expect(await runRow(waits.id)).toMatchObject({ status: 'refused', errorCode: 'project_read_only' })
      expect(starts.length).toBe(starting)
      expect((await api.call(P.dana, 'GET', runPath(run.id))).body.run).toMatchObject({ status: 'stopped', errorCode: 'project_read_only' })
    } finally {
      await opens()
    }
    // the runner says it once more, now that the project is open again: no person stopped it
    await event(run, { state: 'stopped', stopReason: 'person' })
    expect((await comments(goesOn.key)).filter((one) => one.body.includes('A person stopped it'))).toEqual([])
    const next = await created(P.dana, mine.key)
    await runQueued()
    expect((await runRow(next.id))!.status).not.toBe('refused')
    await stopActive()
  })
})

// ── the runner's failures ───────────────────────────────────────────────────

describe("the runner's failures", () => {
  test('a wake refused by quota ends the run refused / quota_exceeded with a comment on the item', async () => {
    const { key } = await newItem()
    startScript = () => {
      throw new RunnerCallError('workspace_unavailable', 'The plan allows no more running workspaces', 'quota')
    }
    try {
      const run = await created(P.dana, key)
      await runQueued()
      expect((await runRow(run.id))!).toMatchObject({ status: 'refused', errorCode: 'quota_exceeded' })
      expect((await comments(key)).some((x) => x.body.includes("The cloud run was refused: the organisation's plan does not allow starting the workspace now."))).toBe(true)
    } finally {
      startScript = () => null
    }
  })

  test("the runner's refusal ends the run refused with its code and message", async () => {
    const { key } = await newItem()
    startScript = () => ({ ok: false, code: 'folder_not_trusted', message: 'The folder is not trusted.' })
    try {
      const run = await created(P.dana, key)
      await runQueued()
      expect((await runRow(run.id))!).toMatchObject({ status: 'refused', errorCode: 'folder_not_trusted', errorMessage: 'The folder is not trusted.' })
    } finally {
      startScript = () => null
    }
  })

  test('a runner that does not answer: PLT-02 retries (queued again), never a second thread; after the 3rd attempt the run is failed / runner_unavailable', async () => {
    const { key } = await newItem()
    let fails = 2
    startScript = () => {
      if (fails-- > 0) throw new RunnerCallError('timeout', 'no answer')
      return null
    }
    try {
      const run = await created(P.dana, key)
      expect((await runQueued())[0]).toBeInstanceOf(RunnerCallError)
      expect((await runRow(run.id))!.status).toBe('queued')
      await due(DISPATCH_JOB, run.id)
      expect((await runQueued())[0]).toBeInstanceOf(RunnerCallError)
      await due(DISPATCH_JOB, run.id)
      expect(await runQueued()).toEqual([null])
      expect((await runRow(run.id))!.status).toBe('running')
      // the PLT-02 job claimed again (its worker died): no second start
      await w.t.admin`update jobs set status = 'queued', run_at = now(), locked_by = null, locked_until = null where dedupe_key = ${`handoff:${run.id}`}`
      await runQueued()
      expect(startsOf(run.id)).toHaveLength(3)
      expect(new Set(startsOf(run.id).map((s) => s.input?.item.runId)).size).toBe(1)
      expect(threadsByRun.has(run.id)).toBe(true)
      await stopActive()

      const other = await newItem()
      startScript = () => {
        throw new RunnerCallError('disconnected', 'gone')
      }
      const lost = await created(P.dana, other.key)
      for (let i = 0; i < 3; i++) {
        await due(DISPATCH_JOB, lost.id)
        await runQueued()
      }
      expect((await runRow(lost.id))!).toMatchObject({ status: 'failed', errorCode: 'runner_unavailable' })
      expect((await comments(other.key)).some((x) => x.body.startsWith('The cloud run did not start:'))).toBe(true)
    } finally {
      startScript = () => null
    }
  })

  test('the watchdog: a run still queued or starting after the start timeout and a minute is failed / runner_unavailable; one running is left alone', async () => {
    // the running one first (its dispatch would start the queued one too)
    const other = await newItem()
    const fine = await running(P.dana, other.key)
    const { key } = await newItem()
    const stuck = await created(P.dana, key)
    w.clock.now += 181_000
    await due(WATCHDOG_JOB, stuck.id)
    await due(WATCHDOG_JOB, fine.id)
    expect(await runQueued(WATCHDOG_JOB)).toEqual(expect.arrayContaining([null]))
    expect((await runRow(stuck.id))!).toMatchObject({ status: 'failed', errorCode: 'runner_unavailable' })
    expect((await runRow(fine.id))!.status).toBe('running')
    // its dispatch comes later: no thread is started for a final run
    const before = startsOf(stuck.id).length
    await due(DISPATCH_JOB, stuck.id)
    await runQueued()
    expect(startsOf(stuck.id).length).toBe(before)
    expect(w.deps.metrics.registry.render()).toMatch(/handoff_cloud_runs_total\{outcome="failed",source="person",error_code="runner_unavailable"\} [1-9]/)
    await stopActive()
  })

  test("a 'Workspace not found' runner error forgets the runner's workspace id and fails the start", async () => {
    const { key } = await newItem()
    startScript = () => {
      throw new Error('Workspace not found: engine-ws-hnd')
    }
    try {
      const run = await created(P.dana, key)
      await runQueued()
      expect((await runRow(run.id))!).toMatchObject({ status: 'failed', errorCode: 'start_failed' })
    } finally {
      startScript = () => null
      forgetRunnerWorkspace()
    }
  })
})

// ── the kill switch, idempotency, sign-in ───────────────────────────────────

describe('the kill switch specs.run_in_cloud', () => {
  test('off at the route: 403 feature_disabled', async () => {
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.run_in_cloud', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const off = freshApp({ deps: { flags } })
    const { key } = await newItem()
    const res = await create(P.dana, key, {}, undefined, off)
    expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
    flags.stop?.()
  })

  test('a queued run ends refused / feature_disabled with no runner call; a running thread keeps running and its events still apply', async () => {
    const other = await newItem()
    const going = await running(P.dana, other.key)
    const { key } = await newItem()
    const queued = await created(P.dana, key)
    flag.on = false
    try {
      const third = await newItem()
      await expect(w.t.db.withOrg(A, (tx) => createCloudRun(env, tx, { key: third.key, workspaceId: WS.dana, repositoryId: repoId, requestedBy: P.dana.userId, source: 'automation' }))).rejects.toMatchObject({ code: 'feature_disabled' })
      const before = starts.length
      await runQueued()
      expect(starts.length).toBe(before)
      expect((await runRow(queued.id))!).toMatchObject({ status: 'refused', errorCode: 'feature_disabled' })
      await event(going, { state: 'working' })
      expect((await runRow(going.id))!.status).toBe('running')
      expect((await item(other.key)).status).toBe('in_progress')
    } finally {
      flag.on = true
      await stopActive()
    }
  })
})

describe('Idempotency-Key and sign-in', () => {
  test('the same key and body twice: the first run, Idempotent-Replayed, one row', async () => {
    const app = freshApp()
    const { key, id } = await newItem()
    const idem = `hnd-${Bun.randomUUIDv7()}`
    const first = await create(P.dana, key, {}, { 'Idempotency-Key': idem }, app)
    const second = await create(P.dana, key, {}, { 'Idempotency-Key': idem }, app)
    expect([first.status, second.status]).toEqual([202, 202])
    expect(second.body.run.id).toBe(first.body.run.id)
    expect(second.headers.get('Idempotent-Replayed')).toBe('true')
    expect(await w.t.admin`select id from work_item_runs where work_item_id = ${id}`).toHaveLength(1)
    await stopActive()
  })

  test('signed out, every route answers 401', async () => {
    const { key } = await newItem()
    const run = await created(P.dana, key)
    const res = await Promise.all([
      api.call(null, 'GET', `/api/v1/orgs/${A}/work-items/${key}/cloud-run-options`),
      api.call(null, 'POST', runsPath(key), { workspaceId: WS.dana, repositoryId: repoId }),
      api.call(null, 'GET', runsPath(key)),
      api.call(null, 'GET', runPath(run.id)),
      api.call(null, 'POST', `${runPath(run.id)}/stop`),
    ])
    expect(res.map((r) => r.status)).toEqual([401, 401, 401, 401, 401])
    await stopActive()
  })
})

describe('time to the thread record', () => {
  test('Run in cloud to the thread record with a running runner, 20 runs: p95 under 5 seconds (printed)', async () => {
    const samples: number[] = []
    for (let i = 0; i < 20; i++) {
      const { key } = await newItem()
      const started = performance.now()
      const res = await create(P.dana, key)
      expect(res.status, res.text).toBe(202)
      await due(DISPATCH_JOB, res.body.run.id as string)
      await runQueued()
      const row = (await runRow(res.body.run.id as string))!
      expect([row.status, row.threadId !== null]).toEqual(['running', true])
      samples.push(performance.now() - started)
    }
    const sorted = [...samples].sort((a, b) => a - b)
    const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]!
    console.log(`handoff: Run in cloud to the thread record, 20 runs (202, dispatch, threads:startWorkItemThread, running): p50 ${at(0.5).toFixed(0)} ms, p95 ${at(0.95).toFixed(0)} ms, max ${at(1).toFixed(0)} ms`)
    expect(at(0.95)).toBeLessThan(5000)
    await stopActive()
  })
})

// ── startCloudTask (SAG-04) ────────────────────────────────────────────────

describe('startCloudTask (SAG-04)', () => {
  const AUTOMATION = '01a2273d-97a2-7000-9e62-918f72541cff'
  let carol: Person
  let carolOld = ''
  let carolNew = ''
  const otherName = () => repoName.replace(/\/app$/, '/other')
  const codeOf = async (input: StartCloudTaskInput): Promise<string> => {
    try {
      await startCloudTask(input)
      return 'started'
    } catch (err) {
      return (err as { code?: string }).code ?? String(err)
    }
  }
  const promptOf = async (runId: string) => ((await w.t.admin`select task_prompt as p from work_item_runs where id = ${runId}`) as Array<{ p: string | null }>)[0]?.p

  beforeAll(async () => {
    carol = await w.signIn(`hnd-carol-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, carol, 'editor')
    // two workspaces, no run in either: the one active last is the most recently used; its first project repository runs
    carolOld = await workspace(carol, [repoId])
    carolNew = await workspace(carol, [otherRepoId, repoId])
    await w.t.admin`update workspaces set last_active_at = ${new Date(w.clock.now - 3_600_000)} where id = ${carolOld}`
    await w.t.admin`update workspaces set last_active_at = ${new Date(w.clock.now - 60_000)} where id = ${carolNew}`
  })

  test('a work item, permissionMode safe, no workspace named: runAs\'s most recently used workspace, mode chat (read only), acting for the automation, its sources on the thread', async () => {
    const { key, id } = await newItem()
    const { runId } = await startCloudTask({ orgId: A, projectId, workItemId: id, permissionMode: 'safe', budgetUsd: 2, runAs: P.dana.userId, automationRunId: AUTOMATION, enabledSourceSlugs: ['github', 'linear', 'github'] })
    const row = (await runRow(runId))!
    // Dana ran in her own workspace before (the shared one is newer but she never ran there)
    expect(row).toMatchObject({ workItemId: id, taskTitle: null, workspaceId: WS.dana, repositoryId: repoId, source: 'automation', automationRunId: AUTOMATION, requestedBy: P.dana.userId, mode: 'chat', budgetUsd: 2, openPullRequest: true, enabledSourceSlugs: ['github', 'linear'], status: 'queued' })
    expect((await item(key)).assigneeId).toBe(P.dana.userId)
    await due(DISPATCH_JOB, runId)
    await runQueued()
    const req = startsOf(runId)[0]!
    expect(req).toMatchObject({ mode: 'chat', budgetUsd: 2, openPullRequest: true, enabledSourceSlugs: ['github', 'linear'] })
    expect(req.input?.item).toMatchObject({ key, runId })
    expect(req.task).toBeUndefined()
    const call = callsOf('threads:startWorkItemThread').find((x) => (x.args[1] as StartWorkItemThreadRequest).input?.item.runId === runId)!
    expect(call).toMatchObject({ service: 'handoff', actingFor: { automation: AUTOMATION } })
    expect((await runRow(runId))!.status).toBe('running')
    const audit = await auditOf(runId)
    expect(audit[0]).toMatchObject({ action: 'work_item.cloud_run_requested', actorType: 'system', details: { item: key, source: 'automation', mode: 'chat', budgetUsd: 2 } })
    await stopActive()
  })

  test('a prompt task: no item, its title the first line, the prompt kept only until the thread has it, no pull request, no source at all; the run follows its thread', async () => {
    const prompt = kept(`# Update the changelog ${Bun.randomUUIDv7().slice(-12)}\n\nList every merged pull request of the week under its heading.\n`)
    const { runId } = await startCloudTask({ orgId: A, projectId, prompt, openPullRequest: false, budgetUsd: 3, runAs: carol.userId, automationRunId: AUTOMATION, enabledSourceSlugs: [] })
    let row = (await runRow(runId))!
    // carol's workspace active last; its first repository connected to the project
    expect(row).toMatchObject({ workItemId: null, itemNumber: null, workspaceId: carolNew, repositoryId: otherRepoId, source: 'automation', mode: 'code', openPullRequest: false, enabledSourceSlugs: [], budgetUsd: 3, status: 'queued' })
    expect(row.taskTitle).toBe(prompt.split('\n')[0]!.replace(/^#\s*/, ''))
    expect(await promptOf(runId)).toBe(prompt.trim())
    // the API answers the run with its title, never its prompt
    const got = await api.call(P.owner, 'GET', runPath(runId))
    expect(got.status, got.text).toBe(200)
    expect(got.body.run).toMatchObject({ workItemId: null, itemKey: null, taskTitle: row.taskTitle, status: 'queued', source: 'automation' })
    expect(got.text).not.toContain('merged pull request of the week')

    await due(DISPATCH_JOB, runId)
    await runQueued()
    const req = startsOf(runId)[0]!
    expect(req.input).toBeUndefined()
    expect(req).toMatchObject({ folder: `/data/workspace/${otherName()}`, budgetUsd: 3, mode: 'code', openPullRequest: false, enabledSourceSlugs: [] })
    expect(req.task).toMatchObject({ runId, prompt: prompt.trim(), repository: otherName() })
    expect(req.task!.requestedBy.length).toBeGreaterThan(0)
    expect(req.task!.baseBranch).toBeUndefined()
    row = (await runRow(runId))!
    expect(row.status).toBe('running')
    expect(await promptOf(runId)).toBeNull()

    // Working, then Finished without a pull request: the run is finished with the summary; there is no item to change
    await event(row, { state: 'working' })
    expect((await runRow(runId))!.status).toBe('running')
    await event(row, { state: 'finished', summary: 'The changelog is updated on the branch.' })
    row = (await runRow(runId))!
    expect(row).toMatchObject({ status: 'finished', errorMessage: 'The changelog is updated on the branch.', prUrl: null })
    expect(await w.t.admin`select id from jobs where kind = ${RESYNC_JOB} and payload->>'runId' = ${runId} and payload->>'noPr' = 'true'`).toHaveLength(0)
    const audit = await auditOf(runId)
    expect(audit.map((a) => a.action)).toEqual(['work_item.cloud_run_requested', 'work_item.cloud_run_started', 'work_item.cloud_run_finished'])
    for (const a of audit) expect(a.details.item).toBeUndefined()
    const targets = (await w.t.admin`select target_type as "type", target_id as "id" from audit_events where details->>'runId' = ${runId}`) as Array<{ type: string | null; id: string | null }>
    expect(targets.every((t) => t.type === null && t.id === null)).toBe(true)
  })

  test('a named workspace of runAs; a project Admin stops the task run (no item: audited without a target), the runner is told', async () => {
    const { runId } = await startCloudTask({ orgId: A, projectId, prompt: 'Read the README and list what is out of date.', permissionMode: 'ask', budgetUsd: 1, runAs: P.dana.userId, workspaceId: WS.shared })
    const row = (await runRow(runId))!
    expect(row).toMatchObject({ workspaceId: WS.shared, repositoryId: repoId, mode: 'code', taskTitle: 'Read the README and list what is out of date.', enabledSourceSlugs: null, automationRunId: null })
    await due(DISPATCH_JOB, runId)
    await runQueued()
    expect(startsOf(runId)[0]!.enabledSourceSlugs).toBeUndefined()
    const before = callsOf('threads:stopThread').length
    const res = await api.call(P.admin, 'POST', `${runPath(runId)}/stop`)
    expect(res.status, res.text).toBe(200)
    expect(res.body.run).toMatchObject({ status: 'stopped', errorCode: 'stopped_by_person', itemKey: null })
    expect(callsOf('threads:stopThread').length).toBe(before + 1)
    const stopped = (await auditOf(runId)).filter((a) => a.action === 'work_item.cloud_run_stopped')
    expect(stopped).toHaveLength(1)
    expect(await promptOf(runId)).toBeNull()
  })

  test('refusals: run_as_no_access without a workspace they may work in (none, a viewer, not on it); 404 for an unknown or deleted workspace or project; the kill switch; input and budget; nothing is written', async () => {
    const { id } = await newItem()
    const base = { orgId: A, projectId, prompt: 'Tidy the contributing guide', budgetUsd: 1 }
    const before = ((await w.t.admin`select count(*)::int as n from work_item_runs where org_id = ${A}`) as Array<{ n: number }>)[0]!.n
    expect(await codeOf({ ...base, runAs: P.noAccess.userId })).toBe('run_as_no_access')
    expect(await codeOf({ ...base, runAs: P.ravi.userId, workspaceId: WS.shared })).toBe('run_as_no_access')
    expect(await codeOf({ ...base, runAs: P.ravi.userId, workspaceId: WS.dana })).toBe('run_as_no_access')
    expect(await codeOf({ ...base, orgId: A, projectId, workItemId: id, prompt: undefined, runAs: P.noAccess.userId })).toBe('run_as_no_access')
    expect(await codeOf({ ...base, runAs: P.dana.userId, workspaceId: WS.deleted })).toBe('not_found')
    expect(await codeOf({ ...base, runAs: P.dana.userId, workspaceId: Bun.randomUUIDv7() })).toBe('not_found')
    expect(await codeOf({ ...base, runAs: P.dana.userId, projectId: Bun.randomUUIDv7() })).toBe('not_found')
    expect(await codeOf({ ...base, runAs: P.dana.userId, workItemId: id })).toBe('validation_failed')
    expect(await codeOf({ orgId: A, projectId, budgetUsd: 1, runAs: P.dana.userId })).toBe('validation_failed')
    expect(await codeOf({ ...base, prompt: '   ', runAs: P.dana.userId })).toBe('validation_failed')
    expect(await codeOf({ ...base, prompt: 'x'.repeat(20_001), runAs: P.dana.userId })).toBe('validation_failed')
    expect(await codeOf({ ...base, runAs: P.dana.userId, enabledSourceSlugs: ['not a slug'] })).toBe('validation_failed')
    expect(await codeOf({ ...base, runAs: P.dana.userId, permissionMode: 'everything' as never })).toBe('validation_failed')
    expect(await codeOf({ ...base, runAs: 'dana' })).toBe('validation_failed')
    expect(await codeOf({ ...base, runAs: P.dana.userId, budgetUsd: 0 })).toBe('budget_invalid')
    expect(await codeOf({ ...base, runAs: P.dana.userId, budgetUsd: 51 })).toBe('budget_invalid')
    flag.on = false
    try {
      expect(await codeOf({ ...base, runAs: P.dana.userId })).toBe('feature_disabled')
    } finally {
      flag.on = true
    }
    const after = ((await w.t.admin`select count(*)::int as n from work_item_runs where org_id = ${A}`) as Array<{ n: number }>)[0]!.n
    expect(after).toBe(before)
  })

  test("an automation's runs count toward the organisation's active runs and day's budget (402 quota_exceeded), without a person's hourly rate", async () => {
    const saved = { ...cfg }
    try {
      cfg.personRunsPerHour = 1
      cfg.activePerOrg = 2
      const first = await codeOf({ orgId: A, projectId, prompt: 'Task one', budgetUsd: 1, runAs: P.dana.userId })
      const second = await codeOf({ orgId: A, projectId, prompt: 'Task two', budgetUsd: 1, runAs: P.dana.userId })
      expect([first, second]).toEqual(['started', 'started'])
      expect(await codeOf({ orgId: A, projectId, prompt: 'Task three', budgetUsd: 1, runAs: P.dana.userId })).toBe('quota_exceeded')
      await stopActive()
      cfg.activePerOrg = 1000
      cfg.orgDailyBudgetUsd = 0.5
      expect(await codeOf({ orgId: A, projectId, prompt: 'Task four', budgetUsd: 1, runAs: P.dana.userId })).toBe('quota_exceeded')
    } finally {
      Object.assign(cfg, saved)
      await stopActive()
    }
  })
})

describe('stories of a spec', () => {
  const REQUIREMENTS = `# Requirements Document: Returns

### Requirement 1: A customer sends something back

#### Acceptance Criteria

1. WHEN a customer opens a delivered order THEN the shop SHALL offer to send it back
2. WHEN 30 days are over THEN the shop SHALL say that it is too late

### Requirement 2: The money goes back

#### Acceptance Criteria

1. WHEN a parcel arrives THEN the shop SHALL pay the customer within 3 days
2. WHEN it is paid THEN the shop SHALL write an email

### Requirement 3: A clerk sees all returns

#### Acceptance Criteria

1. WHEN a clerk opens the list THEN the shop SHALL show the newest return first
`
  const person = () => ({ userId: P.owner.userId, source: 'person' as const })
  const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })
  const status = (id: string, to: 'done' | 'canceled') => inA((tx) => updateWorkItem(tx, wctx, person(), id, { status: to }, { ignoreVersion: true }))
  interface Made { id: string; key: string }

  /** A spec with three stories: two tasks, two tasks of which the second waits for the first story, and one. */
  async function returns(): Promise<{ specId: string; a: Made; b: Made; c: Made; d: Made; e: Made }> {
    return inA(async (tx) => {
      const { spec } = await createSpec(tx, sctx, person(), projectId, { name: `Returns ${++items}`, type: 'feature', markdown: { requirements: REQUIREMENTS } })
      const task = async (title: string, requirementIds: string[], waitsFor?: Made): Promise<Made> => {
        const made = await createWorkItem(tx, wctx, person(), projectId, { title, specId: spec.id, requirementIds, description: { purpose: `${title}, as the design says.` } })
        if (waitsFor) await addDependency(tx, wctx, person(), made.id, waitsFor.key)
        return { id: made.id, key: `${projectKey}-${made.number}` }
      }
      const a = await task('Offer it on the order', ['1.1'])
      const b = await task('Say that it is too late', ['1.2'])
      const c = await task('Pay the customer', ['2.1'])
      const d = await task('Write the email', ['2.2'], a)
      const e = await task('List the returns', ['3.1'])
      return { specId: spec.id, a, b, c, d, e }
    })
  }
  const storiesPath = (id: string) => `/api/v1/orgs/${A}/specs/${id}/cloud-runs`
  const start = (who: Person | null, id: string, stories: string[], body: Record<string, unknown> = {}) => api.call(who, 'POST', storiesPath(id), { stories, workspaceId: WS.dana, repositoryId: repoId, ...body })
  const jobsOf = async (runId: string) => ((await w.t.admin`select kind from jobs where payload->>'runId' = ${runId} order by kind`) as Array<{ kind: string }>).map((j) => j.kind)
  const planRuns = async (id: string) => (await api.call(P.viewer, 'GET', `/api/v1/orgs/${A}/specs/${id}/plan`)).body.runs as Array<Record<string, unknown>>
  const look = async () => runQueued(specsActivityJobKind('handoff.waiting'))

  test('each story is one run with all of its tasks; one that waits for another story starts when that is done', async () => {
    const s = await returns()
    const res = await start(P.dana, s.specId, ['1', '2', '3'], { budgetUsd: 2 })
    expect(res.status, res.text).toBe(202)
    const [one, two, three] = res.body.runs as Array<{ id: string; status: string }>
    expect(one).toMatchObject({ status: 'queued', itemKey: s.a.key, itemKeys: [s.a.key, s.b.key], story: { id: '1', title: 'A customer sends something back' }, waitsFor: [], budgetUsd: 2 })
    expect(two).toMatchObject({ status: 'queued', itemKeys: [s.c.key, s.d.key], story: { id: '2', title: 'The money goes back' }, waitsFor: [s.a.key] })
    expect(three).toMatchObject({ itemKeys: [s.e.key], waitsFor: [] })
    // every task is the person's; the one that waits has no dispatch job yet
    for (const { key } of [s.a, s.b, s.c, s.d, s.e]) expect((await item(key)).assigneeId).toBe(P.dana.userId)
    expect(await jobsOf(one!.id)).toEqual([DISPATCH_JOB, WATCHDOG_JOB])
    expect(await jobsOf(two!.id)).toEqual([WAITING_JOB])
    expect((await auditOf(two!.id))[0]!.details).toMatchObject({ item: s.c.key, items: 2, waitsFor: 1 })
    expect(await planRuns(s.specId)).toEqual([
      { id: one!.id, storyId: '1', itemKeys: [s.a.key, s.b.key], status: 'queued', waitsFor: [], heldBy: null, requestedByName: expect.any(String) },
      { id: two!.id, storyId: '2', itemKeys: [s.c.key, s.d.key], status: 'queued', waitsFor: [s.a.key], heldBy: null, requestedByName: expect.any(String) },
      { id: three!.id, storyId: '3', itemKeys: [s.e.key], status: 'queued', waitsFor: [], heldBy: null, requestedByName: expect.any(String) },
    ])

    await due(DISPATCH_JOB, one!.id)
    await runQueued()
    const [request] = startsOf(one!.id)
    expect(request!.input).toMatchObject({ item: { key: s.a.key }, title: 'A customer sends something back' })
    const { brief, acceptance } = request!.input!
    expect(brief).toStartWith(`# ${s.a.key}: A customer sends something back\n\nStory 1 of the spec Returns`)
    for (const text of [`stands for all of them`, '**1.1** WHEN a customer opens', `### ${s.a.key}: Offer it on the order`, 'Offer it on the order, as the design says.', `### ${s.b.key}: Say that it is too late`, `"Closes ${s.a.key}, ${s.b.key}"`]) expect(brief).toContain(text)
    expect(brief).not.toContain(s.c.key)
    expect(acceptance).toEqual(['1.1 WHEN a customer opens a delivered order THEN the shop SHALL offer to send it back', '1.2 WHEN 30 days are over THEN the shop SHALL say that it is too late'])
    expect(startsOf(two!.id)).toHaveLength(0)

    // the thread moves both tasks; what it asks is said once
    const row = (await runRow(one!.id))!
    await event(row, { state: 'working' })
    expect([(await item(s.a.key)).status, (await item(s.b.key)).status]).toEqual(['in_progress', 'in_progress'])
    await event(row, { state: 'blocked', summary: 'Which carrier?' })
    expect([(await item(s.a.key)).status, (await item(s.b.key)).status]).toEqual(['blocked', 'in_progress'])
    await event(row, { state: 'finished', pr: pr(31), summary: 'The button is there.' })
    for (const { key } of [s.a, s.b]) {
      const now = await item(key)
      expect(now.status).toBe('in_review')
      expect(now.links.filter((l) => l.kind === 'pull_request').map((l) => l.ref.number)).toEqual([31])
      expect(now.links.filter((l) => l.kind === 'thread')).toHaveLength(1)
    }
    // both tasks show the run in their history
    for (const { key } of [s.a, s.b]) expect((await api.call(P.viewer, 'GET', runsPath(key))).body.runs.map((r: { id: string }) => r.id)).toEqual([one!.id])

    // merged: the first task is done, and with it all that story 2 waited for
    await status(s.b.id, 'done')
    expect((await look()).filter(Boolean)).toEqual([])
    expect((await runRow(two!.id))!.waitsFor).toEqual([s.a.key])
    await status(s.a.id, 'done')
    await look()
    expect((await runRow(two!.id))!).toMatchObject({ status: 'queued', waitsFor: [], releasedAt: expect.any(Date) })
    expect(await jobsOf(two!.id)).toEqual([DISPATCH_JOB, WAITING_JOB, WATCHDOG_JOB])
    await due(DISPATCH_JOB, two!.id)
    await runQueued()
    expect((await runRow(two!.id))!.status).toBe('running')
    expect(startsOf(two!.id)[0]!.input!.forcedWaits).toBeUndefined()
    await stopActive()
  })

  test("a task of a story whose link to the run's pull request was taken away no longer follows the run (#1835)", async () => {
    const s = await returns()
    const [one] = (await start(P.dana, s.specId, ['1'])).body.runs as Array<{ id: string }>
    await due(DISPATCH_JOB, one!.id)
    await runQueued()
    const row = (await runRow(one!.id))!
    await event(row, { state: 'working' })
    await event(row, { state: 'finished', pr: pr(41), summary: 'The first task is built.' })
    expect([(await item(s.a.key)).status, (await item(s.b.key)).status]).toEqual(['in_review', 'in_review'])
    // the pull request's description leaves the second task out: the read of the pull request takes its link away,
    // and the task is Ready again
    const [link] = (await item(s.b.key)).links.filter((l) => l.kind === 'pull_request')
    expect(await inA((tx) => unlinkLeftOut(tx, wctx, s.b.id, link!.id, { host: 'github', name: `${repoName}#41` }))).toEqual({ key: s.b.key, from: 'in_review' })
    expect(await inA((tx) => unlinkLeftOut(tx, wctx, s.b.id, link!.id, { host: 'github', name: `${repoName}#41` }))).toBeNull()
    // the thread asks, goes on and finishes again, each time with its pull request: the first task follows it, the
    // second is neither linked nor moved
    await event(row, { state: 'blocked', pr: pr(41), summary: 'Which colour?' })
    await event(row, { state: 'working', pr: pr(41) })
    expect([(await item(s.a.key)).status, (await item(s.b.key)).status]).toEqual(['in_progress', 'ready'])
    await event(row, { state: 'finished', pr: pr(41), summary: 'Changed after the review.' })
    const second = await item(s.b.key)
    expect([(await item(s.a.key)).status, second.status]).toEqual(['in_review', 'ready'])
    expect(second.links.filter((l) => l.kind === 'pull_request')).toEqual([])
    expect(((await w.t.admin`select count(*)::int as n from work_item_links where item_id = ${s.b.id} and kind = 'pull_request'`) as Array<{ n: number }>)[0]!.n).toBe(1)
    // linked again by a person, it follows the run again
    expect((await api.call(P.dana, 'POST', `/api/v1/orgs/${A}/work-items/${s.b.key}/links`, { kind: 'pull_request', url: pr(41).url })).status).toBe(201)
    await event(row, { state: 'blocked', pr: pr(41), summary: 'One more question.' })
    await event(row, { state: 'working', pr: pr(41) })
    expect((await item(s.b.key)).status).toBe('in_progress')
    await stopActive()
  })

  test('a story whose first task was finished while it waited starts with the next one; one with nothing left ends', async () => {
    const s = await returns()
    await inA((tx) => addDependency(tx, wctx, person(), s.e.id, s.a.key))
    const [two, three] = (await start(P.dana, s.specId, ['2', '3'])).body.runs as Array<{ id: string }>
    await status(s.c.id, 'done')
    await status(s.e.id, 'done')
    await look()
    expect((await runRow(three!.id))!).toMatchObject({ status: 'stopped', errorCode: 'nothing_left' })
    expect((await runRow(two!.id))!).toMatchObject({ status: 'queued', waitsFor: [s.a.key] })
    // a dependency that is taken away is no change of an item: the look every ten minutes finds it
    await inA((tx) => removeDependency(tx, wctx, person(), s.d.id, s.a.key))
    await due(WAITING_JOB, two!.id)
    await runQueued(WAITING_JOB)
    expect((await runRow(two!.id))!.waitsFor).toEqual([])
    await due(DISPATCH_JOB, two!.id)
    await runQueued()
    const { input } = startsOf(two!.id)[0]!
    expect(input!.item.key).toBe(s.d.key)
    expect(input!.brief).toContain(`Done already: ${s.c.key}.`)
    expect(input!.acceptance).toEqual(['2.1 WHEN a parcel arrives THEN the shop SHALL pay the customer within 3 days', '2.2 WHEN it is paid THEN the shop SHALL write an email'])
    await stopActive()
  })

  test('two stories that wait for each other: the later one starts, and its task says what may be missing', async () => {
    const s = await returns()
    await inA((tx) => addDependency(tx, wctx, person(), s.b.id, s.c.key))
    const [one, two] = (await start(P.dana, s.specId, ['1', '2'])).body.runs as Array<{ id: string; waitsFor: string[] }>
    expect(one!.waitsFor).toEqual([s.c.key])
    expect(two!.waitsFor).toEqual([])
    await due(DISPATCH_JOB, two!.id)
    await runQueued()
    expect(startsOf(two!.id)[0]!.input!.forcedWaits).toEqual([s.a.key])
    await stopActive()
  })

  test('it is looked at every ten minutes, and ends after 30 days', async () => {
    const s = await returns()
    const [two] = (await start(P.dana, s.specId, ['2'])).body.runs as Array<{ id: string }>
    const before = w.clock.now
    try {
      await due(WAITING_JOB, two!.id)
      expect(await runQueued(WAITING_JOB)).toEqual([null])
      const next = (await w.t.admin`select run_at as "runAt" from jobs where kind = ${WAITING_JOB} and payload->>'runId' = ${two!.id} and status = 'queued'`) as Array<{ runAt: Date }>
      expect(next.map((j) => j.runAt.getTime())).toEqual([w.clock.now + WAITING_EVERY_MS])
      w.clock.now += WAITING_MAX_MS
      await due(WAITING_JOB, two!.id)
      expect(await runQueued(WAITING_JOB)).toEqual([null])
      expect((await runRow(two!.id))!).toMatchObject({ status: 'stopped', errorCode: 'waited_too_long' })
    } finally {
      w.clock.now = before
    }
  })

  test('all of them or none: a task of somebody else, a task with a run, a story without work, one that is not there', async () => {
    const s = await returns()
    await inA((tx) => updateWorkItem(tx, wctx, person(), s.e.id, { assigneeId: P.ravi.userId }, { ignoreVersion: true }))
    const count = async () => (await planRuns(s.specId)).length
    const refused = async (stories: string[], body?: Record<string, unknown>) => {
      const res = await start(P.dana, s.specId, stories, body)
      return [res.status, res.body.error?.code ?? res.body.code]
    }
    expect(await refused(['1', '3'])).toEqual([409, 'assigned_to_other'])
    expect(await refused(['1', '9'])).toEqual([400, 'validation_failed'])
    expect(await refused(['1'], { budgetUsd: 51 })).toEqual([422, 'budget_invalid'])
    expect(await refused(['1'], { workspaceId: WS.ravi })).toEqual([403, 'forbidden'])
    expect(await count()).toBe(0)
    // a task that has a run of its own
    const alone = await created(P.dana, s.b.key)
    expect(await refused(['1'])).toEqual([409, 'run_active'])
    await stopActive()
    // taken over: the person it belonged to is named in the audit log
    const res = await start(P.dana, s.specId, ['1', '3'], { takeOver: true })
    expect(res.status, res.text).toBe(202)
    expect((await auditOf(res.body.runs[1].id)).map((a) => a.action)).toEqual(['work_item.cloud_run_requested', 'work_item.cloud_run_taken_over'])
    // a further task of a story has a run too: nobody else starts one on it, or takes it into work
    expect((await create(P.ravi, s.b.key, { workspaceId: WS.ravi, takeOver: true })).status).toBe(409)
    expect((await api.call(P.ravi, 'PATCH', `/api/v1/orgs/${A}/work-items/${s.b.key}`, { version: (await item(s.b.key)).version, status: 'in_progress' })).status).toBe(409)
    expect(alone.storyId).toBeNull()
    await stopActive()
    for (const { id } of [s.a, s.b]) await status(id, 'done')
    expect(await refused(['1'])).toEqual([409, 'item_closed'])
  })

  test('who may: an editor who may work in the workspace; a viewer sees the options and starts nothing; nobody of another organisation', async () => {
    const s = await returns()
    const options = `/api/v1/orgs/${A}/specs/${s.specId}/cloud-run-options`
    const seen = await api.call(P.dana, 'GET', options)
    expect(seen.status, seen.text).toBe(200)
    expect(seen.body).toMatchObject({ defaultBudgetUsd: 5, maxBudgetUsd: 50, repositories: [{ id: repoId }, { id: otherRepoId }] })
    expect(seen.body.workspaces.map((x: { id: string }) => x.id)).toContain(WS.dana)
    expect((await api.call(P.viewer, 'GET', options)).body.workspaces).toEqual([])
    expect((await start(P.viewer, s.specId, ['1'])).status).toBe(403)
    expect((await api.call(P.outsider, 'GET', options)).status).toBe(404)
    expect((await start(P.outsider, s.specId, ['1'])).status).toBe(404)
    expect((await start(null, s.specId, ['1'])).status).toBe(401)
    expect(await planRuns(s.specId)).toEqual([])
  })

  test("get_work_item tells an agent the item's story, gives the brief of the whole story, and says who works on it in the cloud", async () => {
    const s = await returns()
    const read = async (who: Person, tool: 'get_work_item' | 'list_work_items', args: Record<string, unknown>) => {
      const { accessToken } = await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read', 'specs:write'], resources: ['/mcp'], now: new Date(w.clock.now) })
      const client = new Client({ name: 'A coding agent', version: '1.0.0' })
      await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }))
      try {
        // listed first: from then on the client checks each answer against the tool's schema
        await client.listTools()
        const result = await client.callTool({ name: tool, arguments: args })
        expect(result.isError, JSON.stringify(result.content)).toBeFalsy()
        return result.structuredContent as Record<string, any>
      } finally {
        await client.close()
      }
    }
    const listed = await read(P.dana, 'list_work_items', { project: projectKey, spec: s.specId, assignee: 'anyone' })
    expect(Object.fromEntries((listed.items as Array<{ key: string; story?: unknown }>).map((i) => [i.key, i.story]))).toEqual({
      [s.a.key]: { id: '1', title: 'A customer sends something back' },
      [s.b.key]: { id: '1', title: 'A customer sends something back' },
      [s.c.key]: { id: '2', title: 'The money goes back' },
      [s.d.key]: { id: '2', title: 'The money goes back' },
      [s.e.key]: { id: '3', title: 'A clerk sees all returns' },
    })

    const one = await read(P.dana, 'get_work_item', { item: s.d.key })
    expect(one.story).toEqual({
      id: '2',
      title: 'The money goes back',
      tasks: [{ key: s.c.key, title: 'Pay the customer', status: 'backlog', statusName: 'Backlog', assignee: null }, { key: s.d.key, title: 'Write the email', status: 'backlog', statusName: 'Backlog', assignee: null }],
    })
    expect(one.brief).toStartWith(`# ${s.d.key}: Write the email`)
    expect(one.dependencies.map((d: { key: string }) => d.key)).toEqual([s.a.key])
    const place = one.url.slice(0, one.url.indexOf('/items/'))
    expect(one.startInCloud).toEqual({ item: `${one.url}?runInCloud=1`, story: expect.stringMatching(/\/plan\?build=2$/) })
    expect(one.startInCloud.story).toStartWith(`${place}/s/`)
    expect(one.cloudRun).toBeUndefined()

    // the whole story, asked for with its second task: the brief is the one that a run in the cloud gets
    const whole = await read(P.dana, 'get_work_item', { item: s.d.key, wholeStory: true })
    expect(whole.key).toBe(s.d.key)
    expect(whole.brief).toStartWith(`# ${s.c.key}: The money goes back\n\nStory 2 of the spec Returns`)
    for (const text of ['stands for all of them', `### ${s.c.key}: Pay the customer`, `### ${s.d.key}: Write the email`, `## Waits for\n\n- ${s.a.key}`]) expect(whole.brief).toContain(text)
    expect(whole.acceptance).toEqual(['2.1 WHEN a parcel arrives THEN the shop SHALL pay the customer within 3 days', '2.2 WHEN it is paid THEN the shop SHALL write an email'])
    expect(whole.dependencies.map((d: { key: string }) => d.key)).toEqual([s.a.key])

    // a viewer reads the story and is offered nothing
    const seen = await read(P.viewer, 'get_work_item', { item: s.d.key })
    expect(seen.story.id).toBe('2')
    expect(seen.startInCloud).toBeUndefined()

    const run = (await start(P.dana, s.specId, ['2'])).body.runs[0]
    expect(run.waitsFor).toEqual([s.a.key])
    const running = await read(P.viewer, 'get_work_item', { item: s.d.key })
    expect(running.cloudRun).toEqual({ status: 'queued', requestedBy: expect.any(String), createdAt: expect.any(String), waitsFor: [s.a.key] })
    expect((await read(P.dana, 'get_work_item', { item: s.d.key })).startInCloud).toBeUndefined()
    await stopActive()

    // nothing left of a story: the brief is the item's own
    for (const { id } of [s.c, s.d]) await status(id, 'done')
    const done = await read(P.dana, 'get_work_item', { item: s.d.key, wholeStory: true })
    expect(done.brief).toStartWith(`# ${s.d.key}: Write the email`)
    expect(done.startInCloud).toBeUndefined()
  })

  test('more stories than may run at once: the others wait for their turn, and one request counts once in the hour of the person', async () => {
    await stopActive()
    const s = await returns()
    const t = await returns()
    const saved = { ...cfg }
    try {
      // the hour before now, as the limit counts it: a test above made runs on the next day
      const asked = Number(((await w.t.admin`select count(distinct coalesce(request_id, id))::int as n from work_item_runs where requested_by = ${P.dana.userId} and source = 'person' and created_at > ${new Date(w.clock.now - 3_600_000)} and created_at <= ${new Date(w.clock.now)}`) as Array<{ n: number }>)[0]!.n)
      cfg.activePerOrg = 1
      cfg.personRunsPerHour = asked + 1
      const res = await start(P.dana, s.specId, ['1', '2', '3'])
      expect(res.status, res.text).toBe(202)
      const [one, two, three] = res.body.runs as Array<{ id: string; heldBy: string | null; waitsFor: string[] }>
      // the second waits for the work of the first, which is no matter of room
      expect([one, two, three].map((r) => [r!.waitsFor, r!.heldBy])).toEqual([[[], null], [[s.a.key], null], [[], 'active_runs']])
      expect((await planRuns(s.specId)).map((r) => r.heldBy)).toEqual([null, null, 'active_runs'])
      expect((await start(P.dana, t.specId, ['3'])).status).toBe(429)

      // what the second waits for is done, and there is no room: from now on it waits for its turn
      await status(s.a.id, 'done')
      await look()
      expect((await runRow(two!.id))!).toMatchObject({ waitsFor: [], heldBy: 'active_runs', releasedAt: null })
      // the first ends: the second was handed over before the third
      expect((await api.call(P.dana, 'POST', `${runPath(one!.id)}/stop`, {})).status).toBe(200)
      await runQueued(ROOM_JOB)
      expect([(await runRow(two!.id))!.heldBy, (await runRow(three!.id))!.heldBy]).toEqual([null, 'active_runs'])
    } finally {
      Object.assign(cfg, saved)
      await stopActive()
    }
  })
})

describe('audit and metrics', () => {
  test('audit rows carry ids, the key, status, codes and amounts only; /metrics has no id-shaped label', async () => {
    const rows = (await w.t.admin`select action, details from audit_events where action like 'work_item.cloud_run_%'`) as Array<{ action: string; details: Record<string, unknown> }>
    expect(rows.length).toBeGreaterThan(10)
    const allowed = new Set(['runId', 'item', 'status', 'source', 'workspaceId', 'repositoryId', 'budgetUsd', 'mode', 'forcedWaits', 'errorCode', 'spentUsd', 'durationMs', 'previousAssigneeId', 'items', 'waitsFor'])
    for (const r of rows) for (const k of Object.keys(r.details)) expect(allowed.has(k)).toBe(true)
    const text = w.deps.metrics.registry.render()
    expect(text).toMatch(/handoff_cloud_runs_total\{outcome="finished",source="person",error_code="none"\} [1-9]/)
    expect(text).toMatch(/handoff_cloud_runs_total\{outcome="refused",source="person",error_code="quota_exceeded"\} [1-9]/)
    expect(text).toContain('handoff_cloud_run_start_seconds_bucket')
    expect(text).toMatch(/handoff_sync_events_total\{result="applied"\} [1-9]/)
    const lines = text.split('\n').filter((l) => l.startsWith('handoff_'))
    expect(lines.some((l) => UUID_RE.test(l) || l.includes('@'))).toBe(false)
  })
})
