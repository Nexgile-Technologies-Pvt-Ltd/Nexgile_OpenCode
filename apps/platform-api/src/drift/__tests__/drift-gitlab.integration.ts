/**
 * SYNC-6 on PostgreSQL: drift checks on GitLab merge requests, from PLT-06's webhook route to the commit status and
 * the note on PLT-06's fake GitLab (a real repository; the connection made through its route, the token encrypted).
 * A `Merge Request Hook` goes through the signed webhook route and the `gitlab.webhook` job onto the Git event bus,
 * where the drift subscriber queues `drift.pull_request`; that job reads the merge request with the connection's
 * token and writes the `drift_checks` row; `drift.github_write` sets the commit status "Nexgile drift check" on the
 * head commit (on its source branch), and, once an agent compared something, writes the merge request's note.
 *
 * Covers: a merge request naming a work item gets `pending` once (queued and running look the same), then `success`
 * with the verdict's title, the note with the summary (the changed files no document covers too), its agent job checks
 * out `refs/merge-requests/<iid>/head`; a new commit cancels the older head's status (`canceled`) and the note is
 * updated in place; a difference the project does not fail on is `success` "(information only)", one it fails on
 * `failed`; a check that compared nothing (the hourly limit) is `skipped` with no note; a draft, a fork (even with
 * forks on), an update without commits, a reopen of a checked head, a token without the `api` scope, the kill switch
 * and a closed merge request make nothing; a public project gets the counts only; a 401 makes the row stale at once,
 * a 5xx after four attempts, and Retry writes it again; a 429 waits for GitLab's `Retry-After`; the list shows the
 * merge request; no token or signing token in a log line, an answer or a job payload.
 *
 * Run by `bun run test:platform drift-gitlab` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { createDb, createJobQueue, type JobQueue } from '@nexgile/db'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { git } from '../../../../../infra/dev/fake-github/repos.ts'
import { createFakeGitLab, gitlabWebhook, newSigningToken, type FakeGitLab } from '../../../test/fakes/fake-gitlab.ts'
import { createFakeNetwork } from '../../../test/fakes/fake-network.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../test/helpers/fake-runner-calls.ts'
import { shareAiConnection } from '../../../test/helpers/ai-connection.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../audit/sink.ts'
import type { SpecsAgentConfig } from '../../config.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../jobs/registry.ts'
import { createGitTokenDeps, type GitTokenDeps } from '../../modules/git/connections.ts'
import { InMemoryGitEventBus } from '../../modules/git/event-bus.ts'
import { removeRepositories } from '../../modules/git/github/store.ts'
import { GITLAB_WEBHOOK_JOB, registerGitLabWebhookJob } from '../../modules/git/gitlab-webhooks.ts'
import { REPOSITORY_MOUNT_ROOT } from '../../modules/runners/control.ts'
import { createRunnerServices, type RunnerServices } from '../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../specs/activity.ts'
import { agentJobWaitsIdle, registerAgentJobJobs } from '../../specs/agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../../specs/agent-jobs/env.ts'
import { configureAgentJobs, DISPATCH_JOB, type AgentJobsEnv } from '../../specs/agent-jobs/service.ts'
import { startCollab, type CollabService } from '../../specs/collab/index.ts'
import { gitlabHost } from '../../specs/repo-sync/hosts.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { DRIFT_FINISHED_SUBSCRIBER } from '../drift-check-kind.ts'
import { driftEnv, type DriftEnv } from '../env.ts'
import { CHECK_NAME, GITHUB_WRITE_JOB } from '../github-writes.ts'
import { registerDriftJobs, startDrift } from '../index.ts'
import { PULL_REQUEST_JOB } from '../pull-request-job.ts'
import { COMMENT_MARKER } from '../summary.ts'
import { BASKET_DIFFERENCES, BASKET_FILES, differenceFromCheckToMerge } from './differences-on-host.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let gitlab: FakeGitLab
let gitTokens: GitTokenDeps
let queue: JobQueue
let env: DriftEnv
let sctx: SpecsContext
let collab: CollabService
let runners: RunnerServices
let runner: FakeRunnerCalls
let stopDrift: () => void = () => {}
let A = ''
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'ownerB', Person>
const registry = new JobRegistry()
const bus = new InMemoryGitEventBus()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const flag = { on: true }
const secrets: string[] = []
const answers: string[] = []
const seen = { requests: [] as string[], checks: [] as string[] }
const cfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 1000, orgConcurrentJobs: 50, personJobsPerHour: 1000, mcpUrl: 'http://localhost:8080/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 180_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 60, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }
const ENGINE_WS = 'engine-ws-drift-gitlab'
const FINISHED_JOB = specsActivityJobKind(DRIFT_FINISHED_SUBSCRIBER)
/** What the fake runner answers each `specs:runAgentJob` with (null: no answer). */
let script: (req: SpecAgentJobRequest) => Partial<SpecAgentJobResult> | null = () => null
const requests: SpecAgentJobRequest[] = []

// ---- helpers ----

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const scalar = async (q: Promise<unknown>) => Object.values(((await q) as Array<Record<string, unknown>>)[0] ?? {})[0]
const nowS = () => Math.floor(Date.now() / 1000)

/** Claim the jobs of `kind` (made due now) and run them as the worker does; each run's error, or null. */
async function run(kind: string): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const def = registry.get(kind)
  if (!def) throw new Error(`${kind} is not registered`)
  const out: Array<Error | null> = []
  for (const job of await queue.claim('drift-gitlab-test', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'drift-gitlab-test')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'drift-gitlab-test', err, err instanceof RetryJobAt ? { retryAt: err.retryAt } : undefined)
      out.push(err as Error)
    }
  }
  return out
}

/** The webhook jobs, the pull request jobs they queued, then the writes; every job must work. */
async function deliver(): Promise<void> {
  expect((await run(GITLAB_WEBHOOK_JOB)).filter(Boolean)).toEqual([])
  expect((await run(PULL_REQUEST_JOB)).filter(Boolean)).toEqual([])
  expect((await run(GITHUB_WRITE_JOB)).filter(Boolean)).toEqual([])
}

/** After `deliver()`: the agent jobs dispatched and answered, the `finished` subscriber, then the writes (the status, then the note). */
async function agentRuns(): Promise<void> {
  expect((await run(DISPATCH_JOB)).filter(Boolean).map((e) => e!.message)).toEqual([])
  await agentJobWaitsIdle()
  expect((await run(FINISHED_JOB)).filter(Boolean)).toEqual([])
  for (let i = 0; i < 3; i++) expect((await run(GITHUB_WRITE_JOB)).filter(Boolean)).toEqual([])
}

const fenced = (v: unknown) => `I read the changed files.\n\n\`\`\`json\n${JSON.stringify(v, null, 2)}\n\`\`\`\n`
/** The agent's answer to the next checks: a verdict per key. */
function answer(verdicts: Record<string, string>, differences: unknown[] = []): void {
  const items = Object.entries(verdicts).map(([key, verdict]) => ({ key, verdict, evidence: `src/lock.ts:1 shows ${key}` }))
  script = () => ({ reply: fenced({ items, specUpdates: [], unexpected: [], differences }) })
}
function agentResult(jobId: string, out: Partial<SpecAgentJobResult>, sessionId: string): SpecAgentJobResult {
  return { jobId, sessionId, ok: true, usage: { model: 'deepseek-chat', inputTokens: 900, outputTokens: 300, costUsd: 0.01 }, ...out }
}

interface Gl {
  /** GitLab's project id. */
  gitlabProject: number
  /** `acme/drift-<n>` */
  path: string
  installationId: string
  repositoryId: string
  projectId: string
  key: string
  token: string
  signing: Uint8Array
  public: boolean
  dir: string
}

let n = 0
/** A GitLab project with a real repository, its connection made through PLT-06's route, a spec project connected to it with one item. */
async function newGitLab(o: { scopes?: string[]; public?: boolean } = {}): Promise<Gl> {
  const i = ++n
  const gitlabProject = 9700 + i
  gitlab.addProject({ id: gitlabProject, path: `drift-${i}`, groupId: 77, visibility: o.public ? 'public' : 'private' })
  gitlab.seedRepository(gitlabProject, { 'README.md': '# Drift\n', 'src/lock.ts': 'export const ATTEMPTS = 5\n' })
  const token = `glpat-${randomBytes(15).toString('base64url')}`
  secrets.push(token)
  gitlab.addToken(token, { kind: 'project', targetId: gitlabProject, scopes: o.scopes ?? ['api', 'read_repository', 'write_repository'] })
  const created = await app.call(P.owner, 'POST', `${org()}/git/connections`, { provider: 'gitlab', baseUrl: 'https://gitlab.test', token, label: `GitLab drift ${i}` })
  if (created.status !== 201) throw new Error(`the connection answered ${created.status} ${created.text}`)
  const installationId = created.body.installation.id as string
  const repositoryId = created.body.repositories[0].id as string
  const signing = newSigningToken()
  secrets.push(signing.text)
  const hook = await app.call(P.owner, 'POST', `${org()}/git/connections/${installationId}/webhook`, { signingToken: signing.text })
  if (hook.status !== 200) throw new Error(`the webhook setup answered ${hook.status}`)
  const key = `GLD${i}`
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner, { name: `GitLab drift ${i}`, key, description: 'SYNC-6', visibility: 'organisation' })
      await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
      await connectRepository(tx, sctx, owner, p.id, { gitRepositoryId: repositoryId })
      return p.id
    },
    { userId: P.owner.userId },
  )
  const item = await app.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/work-items`, { title: 'Lock the account after five failed sign-ins' })
  expect(item.status).toBe(201)
  expect(item.body.key).toBe(`${key}-1`)
  return { gitlabProject, path: gitlab.fullPath(gitlabProject), installationId, repositoryId, projectId, key, token, signing: signing.key, public: o.public === true, dir: gitlab.repositoryPath(gitlabProject) }
}

/** A branch with a change and the merge request of it, as a person opens them in GitLab. */
function openMergeRequest(g: Gl, title: string, o: { branch?: string; draft?: boolean; files?: Record<string, string | null>; fork?: boolean } = {}): { iid: number; branch: string; head: string } {
  const branch = o.branch ?? `b-${Bun.randomUUIDv7().slice(-12)}`
  const head = gitlab.commitFiles(g.gitlabProject, branch, o.files ?? { 'src/lock.ts': 'export const ATTEMPTS = 3\n', 'src/other.ts': 'export {}\n' }, `${title}\n`)
  const mr = gitlab.openMergeRequest(g.gitlabProject, { source: branch, title, draft: o.draft ?? false, ...(o.fork ? { sourceProjectId: g.gitlabProject + 5000 } : {}) })
  return { iid: mr.iid, branch, head }
}

/** A `Merge Request Hook` as GitLab sends it, through PLT-06's signed route. */
async function hook(g: Gl, attributes: Record<string, unknown>, more: Record<string, unknown> = {}): Promise<void> {
  const d = gitlabWebhook({
    event: 'Merge Request Hook',
    body: { object_kind: 'merge_request', event_type: 'merge_request', project: { id: g.gitlabProject, path_with_namespace: g.path, visibility_level: g.public ? 20 : 0 }, object_attributes: attributes, ...more },
    signingKey: g.signing,
    timestamp: nowS(),
  })
  const res = await app.fetch(`${BASE}/api/v1/webhooks/gitlab/${g.installationId}`, { method: 'POST', headers: d.headers, body: d.body })
  answers.push(await res.text())
  expect(res.status).toBe(202)
}
const opened = (mr: { iid: number; head: string }, action = 'open', extra: Record<string, unknown> = {}) => ({ iid: mr.iid, id: 90_000 + mr.iid, action, state: 'opened', last_commit: { id: mr.head }, ...extra })

interface Row {
  id: string
  status: string
  staleFrom: string | null
  githubError: string | null
  conclusion: string | null
  reason: string | null
  headSha: string
  repositoryPrivate: boolean
  jobId: string | null
  counts: Record<string, number> | null
}
const rowsOf = (g: Gl, iid: number) =>
  w.t.admin`
    select id, status, stale_from as "staleFrom", github_error as "githubError", conclusion, reason, head_sha as "headSha", repository_private as "repositoryPrivate", job_id as "jobId", counts
    from drift_checks where repository_id = ${g.repositoryId} and pr_number = ${iid} order by created_at, id` as unknown as Promise<Row[]>
const statusesOf = (g: Gl, sha: string) => gitlab.statuses(g.gitlabProject).filter((s) => s.sha === sha && s.name === CHECK_NAME)
const notesOf = (g: Gl, iid: number) => gitlab.notes(g.gitlabProject, iid).filter((x) => x.body.startsWith(COMMENT_MARKER))
const headOf = (g: Gl, branch: string) => git(['rev-parse', `refs/heads/${branch}`], { cwd: g.dir }).stdout.trim()
const skipped = (outcome: string) => log.lines.filter((l) => l.includes('"event":"drift.pull_request_skipped"') && l.includes(`"outcome":"${outcome}"`)).length

// ---- the world ----

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'driftgl')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.ownerB = c.members.B.owner
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)

  gitlab = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
  gitlab.addGroup({ id: 77, fullPath: 'acme' })
  const net = createFakeNetwork()
  net.route('gitlab.test', { addresses: ['93.184.215.14'], port: gitlab.port })
  gitTokens = {
    ...createGitTokenDeps({ db: w.t.db, config: w.config, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger: log.logger, keys: w.deps.keys, registry: new MetricsRegistry(), now: () => w.clock.now }),
    fetchRules: { resolve: net.resolve, fetch: net.fetch },
  }
  app = w.app({ deps: { gitTokens } })
  registerGitLabWebhookJob(registry, () => ({ ...gitTokens, pushesEnabled: () => true }), () => bus)

  env = {
    ...driftEnv(app.deps),
    gitlab: gitlabHost({ db: w.t.db, gitTokens }),
    logger: log.logger,
    enabled: () => flag.on,
    agentDrafting: () => true,
    queue,
    metrics: {
      checks: { inc: (labels) => void seen.checks.push(String(labels?.conclusion)) },
      seconds: { observe: () => {} },
      githubRequests: { inc: (labels) => void seen.requests.push(`${labels?.op}:${labels?.status}`) },
    },
  }
  await shareAiConnection(app, P.owner, A)
  collab = await startCollab({
    db: w.t.db,
    config: { ...app.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300 },
    logger: w.deps.logger,
    authenticator: app.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  // a runner that checks out the merge request's head (GitLab's `refs/merge-requests/<iid>/head`) and answers as `script` says
  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:runAgentJob', (args) => {
    const req = args[1] as SpecAgentJobRequest
    requests.push(req)
    const sessionId = `drift-gitlab-session-${requests.length}`
    const co = req.checkout!
    const path = co.repositoryPath.slice(REPOSITORY_MOUNT_ROOT.length + 1)
    const g = [...made.values()].find((x) => x.path === path)!
    const iid = Number(/^refs\/merge-requests\/(\d+)\/head$/.exec(co.ref)![1])
    const commit = headOf(g, gitlab.mergeRequest(g.gitlabProject, iid).sourceBranch)
    const out = script(req)
    if (out) setTimeout(() => runner.push('specs:agentJobFinished', [ENGINE_WS, agentResult(req.jobId, { checkout: { commit }, ...out }, sessionId)]), 5)
    return { sessionId, checkout: { commit } }
  })
  runner.onCall('specs:cancelAgentJob', () => ({ stopped: true }))
  runners = createRunnerServices({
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
  const jobs: AgentJobsEnv = { ...agentJobsEnvOf(w.deps), config: cfg, flagEnabled: () => true, runnerCalls: runner.deps, runners, waitPollMs: 25, flagPollMs: 100 }
  configureAgentJobs(jobs)
  registerAgentJobJobs(registry)
  registerDriftJobs(registry, () => env)
  stopDrift = startDrift(() => env, bus)
  registerSpecsActivityJobs(registry)
}, 120_000)

const made = new Map<string, Gl>()
async function world(o: { scopes?: string[]; public?: boolean } = {}): Promise<Gl> {
  const g = await newGitLab(o)
  made.set(g.path, g)
  return g
}

afterAll(async () => {
  configureAgentJobs(null)
  await agentJobWaitsIdle()
  stopDrift()
  await collab?.close()
  await runners?.close()
  gitlab?.stop()
  if (!w) return
  // no token or signing token in a log line, an answer, an audit row or a job payload
  const texts = [...log.lines, ...w.lines, ...answers, app.logs().map((e) => JSON.stringify(e)).join('\n'), JSON.stringify(await w.t.admin`select details from audit_events`), JSON.stringify(await w.t.admin`select payload from jobs`)].join('\n')
  expect(secrets.length).toBeGreaterThan(3)
  for (const s of secrets) expect(texts.includes(s)).toBe(false)
  expect(texts).not.toMatch(/glpat-[\w-]{20,}/)
  await w.close()
}, 60_000)

// ---- the acceptance criterion ----

describe('a GitLab merge request naming a work item', () => {
  test('gets "Nexgile drift check" pending once, then success with the verdict, and one note with the summary; the agent checks out refs/merge-requests/<iid>/head', async () => {
    const g = await world()
    // CIX-5: with a copied library, a generated file and a folder the project left out, which are not listed below
    await w.t.admin`update spec_project_repositories set code_folders = '[{"folder":"legacy","choice":"leave_out"}]' where org_id = ${A} and project_id = ${g.projectId}`
    const mr = openMergeRequest(g, `${g.key}-1 Lock the account after three attempts`, {
      files: { 'src/lock.ts': 'export const ATTEMPTS = 3\n', 'src/vendor/own.ts': 'export {}\n', 'vendor/modules.txt': '# x\n', 'vendor/lib/a.go': 'package lib\n', 'src/orders.pb.go': 'package orders\n', 'legacy/old.ts': 'export {}\n' },
    })
    await hook(g, opened(mr))
    await deliver()
    const [row] = await rowsOf(g, mr.iid)
    expect(row).toMatchObject({ status: 'queued', headSha: mr.head, repositoryPrivate: true })
    // pending on the head, on its source branch, linked to the check in Nexgile
    const pending = statusesOf(g, mr.head)
    expect(pending).toMatchObject([{ status: 'pending', ref: mr.branch, description: 'The drift check is queued.', targetUrl: `${BASE}/o/${c.orgA.slug}/specs/${g.key}/settings/drift-checks?check=${row!.id}` }])
    expect(seen.requests).toContain('gitlab_read_merge_request:200')
    expect(seen.requests).toContain('gitlab_status:201')

    answer({ [`${g.key}-1`]: 'matches' })
    const before = requests.length
    await agentRuns()
    const req = requests[before]!
    expect(req.checkout).toEqual({ repositoryPath: `${REPOSITORY_MOUNT_ROOT}/${g.path}`, ref: `refs/merge-requests/${mr.iid}/head`, diffBase: 'main', maxFiles: 300 })
    // the prompt holds the merge request's title, read from GitLab and never stored
    expect(req.prompt).toContain('Lock the account after three attempts')
    const [done] = await rowsOf(g, mr.iid)
    expect(done).toMatchObject({ status: 'completed', conclusion: 'success', reason: null })
    // the changed files no document covers: both (the project has no code link)
    expect(done!.counts).toMatchObject({ items: 1, matches: 1, uncovered: 2 })
    // running wrote nothing more (pending already): one status, now success
    const statuses = statusesOf(g, mr.head)
    expect(statuses).toMatchObject([{ status: 'success', ref: mr.branch, description: '1 of 1 work item matches the spec' }])
    // the note: the marker, the title, the private project's table and the uncovered files
    const notes = notesOf(g, mr.iid)
    expect(notes.length).toBe(1)
    expect(notes[0]!.body).toContain(`### Nexgile drift check: 1 of 1 work item matches the spec`)
    expect(notes[0]!.body).toContain(`${g.key}-1`)
    expect(notes[0]!.body).toContain('**Not covered by any document**')
    expect(notes[0]!.body).toContain('- `src/vendor/own.ts`')
    expect(notes[0]!.authorId).toBe(1000 + g.gitlabProject)
    expect(seen.requests).toContain('gitlab_note_create:201')
    expect(await scalar(w.t.admin`select count(*)::int from audit_events where action = 'specs.drift.check_completed' and target_id = ${row!.id}`)).toBe(1)

    // the list shows the merge request: its GitLab address, no check run
    const listed = await app.call(P.viewer, 'GET', `${org()}/spec-projects/${g.projectId}/drift/checks?limit=10`)
    expect(listed.status).toBe(200)
    expect(listed.body.items[0]).toMatchObject({ id: row!.id, repository: { id: g.repositoryId, fullName: g.path, provider: 'gitlab' }, pullRequest: { number: mr.iid, url: `https://gitlab.test/${g.path}/-/merge_requests/${mr.iid}` }, checkRunUrl: null, conclusion: 'success' })
    // another organisation's person: 404
    expect((await app.call(P.ownerB, 'GET', `${org()}/spec-projects/${g.projectId}/drift/checks?limit=10`)).status).toBe(404)

    // a new commit: the older head's status is cancelled, the new head pending; its verdict differs (neutral): success
    // "(information only)", and the same note is updated in place
    const head2 = gitlab.commitFiles(g.gitlabProject, mr.branch, { 'src/lock.ts': 'export const ATTEMPTS = 4\n' }, 'Four attempts\n')
    await hook(g, opened({ iid: mr.iid, head: head2 }, 'update', { oldrev: mr.head }))
    await deliver()
    const rows = await rowsOf(g, mr.iid)
    expect(rows.map((r) => [r.headSha, r.status])).toEqual([
      [mr.head, 'completed'],
      [head2, 'queued'],
    ])
    expect(statusesOf(g, head2)).toMatchObject([{ status: 'pending' }])
    answer({ [`${g.key}-1`]: 'differs' })
    await agentRuns()
    expect((await rowsOf(g, mr.iid))[1]).toMatchObject({ status: 'completed', conclusion: 'neutral', reason: null })
    expect(statusesOf(g, head2)).toMatchObject([{ status: 'success', description: '0 of 1 work item matches the spec (information only)' }])
    const after = notesOf(g, mr.iid)
    expect(after.length).toBe(1)
    expect(after[0]!.id).toBe(notes[0]!.id)
    expect(after[0]!.body).toContain('0 of 1 work item matches the spec')
    expect(seen.requests).toContain('gitlab_note_update:200')
  })

  test('GitLab takes longer than the database waits for a transaction: the status and the note are written all the same', async () => {
    const g = [...made.values()][0] ?? (await world())
    const { db } = env
    const impatient = await createDb({ url: w.t.url, env: 'test', poolMax: 4, letGoMs: 1_000 })
    const { gitlab: host } = env
    const rules = gitTokens.fetchRules!
    const fetch: typeof rules.fetch = async (input, init) => {
      if (/\/(statuses|notes)\b/.test(input)) await Bun.sleep(1_300)
      return rules.fetch!(input, init)
    }
    try {
      env.db = impatient
      env.gitlab = gitlabHost({ db: w.t.db, gitTokens: { ...gitTokens, fetchRules: { ...rules, fetch } } })
      const mr = openMergeRequest(g, `${g.key}-1 A slow host`)
      answer({ [`${g.key}-1`]: 'matches' })
      await hook(g, opened(mr))
      await deliver()
      await agentRuns()
      expect((await rowsOf(g, mr.iid)).map((r) => [r.status, r.conclusion])).toEqual([['completed', 'success']])
      expect(statusesOf(g, mr.head).at(-1)).toMatchObject({ status: 'success' })
      expect(notesOf(g, mr.iid).length).toBe(1)
    } finally {
      env.db = db
      env.gitlab = host
      await impatient.close()
    }
  })

  test('a newer commit while the older head is still queued: the older status is canceled', async () => {
    const g = await world()
    const mr = openMergeRequest(g, `${g.key}-1 Queued then pushed`)
    await hook(g, opened(mr))
    await deliver()
    const head2 = gitlab.commitFiles(g.gitlabProject, mr.branch, { 'src/lock.ts': 'export const ATTEMPTS = 2\n' }, 'Two\n')
    await hook(g, opened({ iid: mr.iid, head: head2 }, 'update', { oldrev: mr.head }))
    await deliver()
    expect((await rowsOf(g, mr.iid)).map((r) => r.status)).toEqual(['canceled', 'queued'])
    expect(statusesOf(g, mr.head)).toMatchObject([{ status: 'canceled', description: 'A newer commit is checked instead' }])
    expect(statusesOf(g, head2)).toMatchObject([{ status: 'pending' }])
    await w.t.admin`delete from jobs where kind = ${DISPATCH_JOB}`
  })

  test('a difference the project fails on is failed; a check that compared nothing is skipped and gets no note', async () => {
    const g = await world()
    expect((await app.call(P.owner, 'PATCH', `${org()}/spec-projects/${g.projectId}/drift/settings`, { conclusionOnDifference: 'failure' })).status).toBe(200)
    const mr = openMergeRequest(g, `${g.key}-1 Fails on differences`)
    await hook(g, opened(mr))
    await deliver()
    answer({ [`${g.key}-1`]: 'differs' })
    await agentRuns()
    expect((await rowsOf(g, mr.iid))[0]).toMatchObject({ status: 'completed', conclusion: 'failure' })
    expect(statusesOf(g, mr.head)).toMatchObject([{ status: 'failed', description: '0 of 1 work item matches the spec' }])
    expect(notesOf(g, mr.iid).length).toBe(1)

    // the hourly limit: skipped at once, no agent job, no note
    const hourly = env.perRepositoryPerHour
    env.perRepositoryPerHour = 1
    try {
      const limited = openMergeRequest(g, `${g.key}-1 Over the hourly limit`)
      await hook(g, opened(limited))
      await deliver()
      expect((await rowsOf(g, limited.iid))[0]).toMatchObject({ status: 'skipped', conclusion: 'skipped', reason: 'hourly_limit', jobId: null })
      expect(statusesOf(g, limited.head)).toMatchObject([{ status: 'skipped', description: 'Hourly limit for drift checks reached' }])
      expect((await run(GITHUB_WRITE_JOB)).filter(Boolean)).toEqual([])
      expect(notesOf(g, limited.iid)).toEqual([])
    } finally {
      env.perRepositoryPerHour = hourly
    }
  })
})

// ---- what makes nothing ----

describe('DFT-2: what the code and the documents say differently', () => {
  test('is written down by the check, named in the note, decided there too, and counts from the merge on', async () => {
    // the first test's project: each has a workspace, and an organisation's are limited
    const g = [...made.values()][0] ?? (await world())
    const byIid = new Map<number, ReturnType<typeof openMergeRequest>>()
    await differenceFromCheckToMerge({
      w, app, orgId: A, registry, bus, sctx, people: P, projectId: g.projectId, gitRepositoryId: g.repositoryId, run,
      async check() {
        const mr = openMergeRequest(g, `${g.key}-1 Smaller basket table`, { files: BASKET_FILES })
        byIid.set(mr.iid, mr)
        await hook(g, opened(mr))
        await deliver()
        answer({ [`${g.key}-1`]: 'matches' }, BASKET_DIFFERENCES)
        await agentRuns()
        return mr.iid
      },
      comment: (iid) => {
        expect(notesOf(g, iid)).toHaveLength(1)
        return notesOf(g, iid)[0]!.body
      },
      status: (iid) => statusesOf(g, byIid.get(iid)!.head).at(-1)!.description ?? '',
      async merge(iid) {
        const mr = gitlab.mergeRequest(g.gitlabProject, iid)
        Object.assign(mr, { state: 'merged', updatedAt: new Date().toISOString() })
        await hook(g, opened(byIid.get(iid)!, 'merge', { state: 'merged' }))
        expect((await run(GITLAB_WEBHOOK_JOB)).filter(Boolean)).toEqual([])
      },
    })
  })
})

describe('merge requests that get no check', () => {
  test('a draft makes nothing until it is marked ready; an update without commits and a reopen of a checked head add nothing', async () => {
    const g = await world()
    const mr = openMergeRequest(g, `Draft: ${g.key}-1 Not yet`, { draft: true })
    await hook(g, opened(mr))
    await deliver()
    expect(await rowsOf(g, mr.iid)).toEqual([])
    expect(skipped('draft')).toBeGreaterThan(0)
    // marked ready (GitLab's `changes.draft`)
    const m = gitlab.mergeRequest(g.gitlabProject, mr.iid)
    m.draft = false
    m.title = `${g.key}-1 Not yet`
    await hook(g, opened(mr, 'update'), { changes: { draft: { previous: true, current: false } } })
    await deliver()
    expect((await rowsOf(g, mr.iid)).map((r) => r.status)).toEqual(['queued'])
    // a label or title change (no `oldrev`, no draft change) enqueues nothing
    const jobsBefore = await scalar(w.t.admin`select count(*)::int from jobs where kind = ${PULL_REQUEST_JOB}`)
    await hook(g, opened(mr, 'update'), { changes: { labels: { previous: [], current: [{ id: 1, title: 'x' }] } } })
    expect((await run(GITLAB_WEBHOOK_JOB)).filter(Boolean)).toEqual([])
    expect(await scalar(w.t.admin`select count(*)::int from jobs where kind = ${PULL_REQUEST_JOB}`)).toBe(jobsBefore)
    // closed and reopened at the same head: the check exists already
    await hook(g, opened(mr, 'reopen'))
    await deliver()
    expect((await rowsOf(g, mr.iid)).length).toBe(1)
    expect(statusesOf(g, mr.head).length).toBe(1)
    await w.t.admin`delete from jobs where kind = ${DISPATCH_JOB}`
  })

  test('a fork, a token without the api scope, the kill switch and a closed merge request make nothing', async () => {
    const g = await world()
    // forks on: a GitLab fork's merge request is still not checked
    expect((await app.call(P.owner, 'PATCH', `${org()}/spec-projects/${g.projectId}/drift/settings`, { forkPullRequests: true })).status).toBe(200)
    const fork = openMergeRequest(g, `${g.key}-1 From a fork`, { fork: true })
    await hook(g, opened(fork))
    await deliver()
    expect(await rowsOf(g, fork.iid)).toEqual([])
    expect(statusesOf(g, fork.head)).toEqual([])
    expect(skipped('fork')).toBeGreaterThan(0)

    // the kill switch
    flag.on = false
    try {
      const off = openMergeRequest(g, `${g.key}-1 Switched off`)
      await hook(g, opened(off))
      await deliver()
      expect(await rowsOf(g, off.iid)).toEqual([])
      expect(statusesOf(g, off.head)).toEqual([])
    } finally {
      flag.on = true
    }

    // closed before its job ran
    const closed = openMergeRequest(g, `${g.key}-1 Closed meanwhile`)
    await hook(g, opened(closed))
    gitlab.mergeRequest(g.gitlabProject, closed.iid).state = 'closed'
    await deliver()
    expect(await rowsOf(g, closed.iid)).toEqual([])
    expect(skipped('closed')).toBeGreaterThan(0)

    // a read-only token: nothing could be written, so nothing is checked
    const ro = await world({ scopes: ['read_api', 'read_repository'] })
    const mr = openMergeRequest(ro, `${ro.key}-1 Read only`)
    await hook(ro, opened(mr))
    await deliver()
    expect(await rowsOf(ro, mr.iid)).toEqual([])
    expect(statusesOf(ro, mr.head)).toEqual([])
    expect(skipped('read_only')).toBeGreaterThan(0)
  })

  test('a public project is recorded public: its status and note hold the counts and the link only', async () => {
    const g = await world({ public: true })
    const mr = openMergeRequest(g, `${g.key}-1 Public`)
    await hook(g, opened(mr))
    await deliver()
    expect((await rowsOf(g, mr.iid))[0]).toMatchObject({ repositoryPrivate: false })
    answer({ [`${g.key}-1`]: 'partial' })
    await agentRuns()
    const notes = notesOf(g, mr.iid)
    expect(notes.length).toBe(1)
    expect(notes[0]!.body).toContain('0 of 1 work item matches the spec')
    expect(notes[0]!.body).toContain('[Details in Nexgile]')
    // no evidence, no path, no item key
    expect(notes[0]!.body).not.toContain('src/lock.ts')
    expect(notes[0]!.body).not.toContain('src/other.ts')
    expect(notes[0]!.body).not.toContain(`${g.key}-1`)
    expect(statusesOf(g, mr.head)).toMatchObject([{ status: 'success', description: '0 of 1 work item matches the spec (information only)' }])
  })
})

// ---- the merge request or the repository changes while the check waits ----

describe('a merge request closed or deleted, or its repository removed, while the check waits', () => {
  // one connection for the three (connections made are limited to 10 an hour for an organisation); the removal last
  let shared: Gl | null = null
  const sharedWorld = async () => (shared ??= await world())
  const jobOf = async (id: string) => ((await w.t.admin`select status, error_code as "code", error_detail as "detail" from agent_jobs where id = ${id}`) as unknown as Array<{ status: string; code: string | null; detail: string | null }>)[0]!

  test('closed before its job starts: no runner; the status ends skipped "could not run" and no note', async () => {
    const g = await sharedWorld()
    const mr = openMergeRequest(g, `${g.key}-1 Closed early`)
    await hook(g, opened(mr))
    await deliver()
    expect(statusesOf(g, mr.head)).toMatchObject([{ status: 'pending' }])
    gitlab.mergeRequest(g.gitlabProject, mr.iid).state = 'closed'
    answer({ [`${g.key}-1`]: 'matches' })
    await agentRuns()
    const [row] = await rowsOf(g, mr.iid)
    expect([row!.status, row!.conclusion, row!.reason]).toEqual(['completed', 'neutral', 'could_not_run:target_gone'])
    expect(await jobOf(row!.jobId!)).toMatchObject({ status: 'failed', code: 'target_gone', detail: 'pull_request_closed' })
    expect(requests.some((r) => r.jobId === row!.jobId)).toBe(false)
    expect(statusesOf(g, mr.head)).toMatchObject([{ status: 'skipped', description: 'The drift check could not run' }])
    expect(notesOf(g, mr.iid)).toEqual([])
  })

  test('deleted (GitLab answers 404) before its job starts: no runner; the status ends skipped', async () => {
    const g = await sharedWorld()
    const mr = openMergeRequest(g, `${g.key}-1 Deleted early`)
    await hook(g, opened(mr))
    await deliver()
    gitlab.failNext(1, 404, { path: new RegExp(`/merge_requests/${mr.iid}$`) })
    answer({ [`${g.key}-1`]: 'matches' })
    await agentRuns()
    const [row] = await rowsOf(g, mr.iid)
    expect([row!.status, row!.reason]).toEqual(['completed', 'could_not_run:target_gone'])
    expect(await jobOf(row!.jobId!)).toMatchObject({ status: 'failed', code: 'target_gone', detail: 'pull_request_gone' })
    expect(requests.some((r) => r.jobId === row!.jobId)).toBe(false)
    expect(statusesOf(g, mr.head)).toMatchObject([{ status: 'skipped' }])
  })

  test('its repository gone from the connection (the token lost the project) before its job starts: no runner, nothing more written to GitLab; the row says GitLab was not updated', async () => {
    const g = await sharedWorld()
    const mr = openMergeRequest(g, `${g.key}-1 Repository removed`)
    await hook(g, opened(mr))
    await deliver()
    expect(statusesOf(g, mr.head)).toMatchObject([{ status: 'pending' }])
    // as the connection's sync marks a project the token no longer reaches (GitLab connections list their projects themselves)
    const [{ externalId }] = (await w.t.admin`select external_id as "externalId" from repositories where id = ${g.repositoryId}`) as unknown as [{ externalId: string }]
    expect(await w.t.db.withOrg(A, (tx) => removeRepositories(tx, g.installationId, [externalId], new Date()), { userId: P.owner.userId })).toEqual([g.repositoryId])
    answer({ [`${g.key}-1`]: 'matches' })
    await agentRuns()
    const [row] = await rowsOf(g, mr.iid)
    expect(row!.reason).toBe('could_not_run:no_repository')
    expect(await jobOf(row!.jobId!)).toMatchObject({ status: 'failed', code: 'no_repository' })
    expect(requests.some((r) => r.jobId === row!.jobId)).toBe(false)
    // the removed repository is not written to again: the pending status stays, the row is stale
    expect(statusesOf(g, mr.head)).toMatchObject([{ status: 'pending' }])
    expect(notesOf(g, mr.iid)).toEqual([])
    expect([row!.status, row!.githubError]).toEqual(['stale', 'github_access_lost'])
  })
})

// ---- writes that fail ----

describe('GitLab writes that fail', () => {
  test('a 401 makes the row stale at once (github_access_lost); a 5xx after four attempts (github_unavailable); Retry writes it again', async () => {
    const g = await world()
    const lost = openMergeRequest(g, `${g.key}-1 Token refused`)
    gitlab.failNext(1, 401, { path: /\/statuses\// })
    await hook(g, opened(lost))
    expect((await run(GITLAB_WEBHOOK_JOB)).filter(Boolean)).toEqual([])
    expect((await run(PULL_REQUEST_JOB)).filter(Boolean)).toEqual([])
    expect((await run(GITHUB_WRITE_JOB)).filter(Boolean)).toEqual([])
    expect((await rowsOf(g, lost.iid)).map((r) => [r.status, r.staleFrom, r.githubError])).toEqual([['stale', 'queued', 'github_access_lost']])
    expect(log.lines.some((l) => l.includes('"event":"drift.github_write_failed"') && l.includes('"op":"gitlab_status"') && l.includes('"status":"401"'))).toBe(true)

    const down = openMergeRequest(g, `${g.key}-1 GitLab down`)
    gitlab.failNext(4, 503, { path: /\/statuses\// })
    await hook(g, opened(down))
    expect((await run(GITLAB_WEBHOOK_JOB)).filter(Boolean)).toEqual([])
    expect((await run(PULL_REQUEST_JOB)).filter(Boolean)).toEqual([])
    for (let attempt = 1; attempt <= 3; attempt++) expect((await run(GITHUB_WRITE_JOB)).map((e) => e?.name ?? null)).toEqual(['GitLabHostRequestError'])
    expect((await run(GITHUB_WRITE_JOB)).filter(Boolean)).toEqual([])
    const [row] = await rowsOf(g, down.iid)
    expect([row!.status, row!.staleFrom, row!.githubError]).toEqual(['stale', 'queued', 'github_unavailable'])
    expect(statusesOf(g, down.head)).toEqual([])
    const listed = await app.call(P.viewer, 'GET', `${org()}/spec-projects/${g.projectId}/drift/checks?limit=50`)
    expect(listed.body.items.find((i: { id: string }) => i.id === row!.id)).toMatchObject({ status: 'stale', reason: 'github_unavailable', retryable: true, repository: { provider: 'gitlab' } })
    // a viewer may not retry; the owner may, and the status is written
    expect((await app.call(P.viewer, 'POST', `${org()}/drift-checks/${row!.id}/retry`)).status).toBe(403)
    const retried = await app.call(P.owner, 'POST', `${org()}/drift-checks/${row!.id}/retry`)
    expect(retried.status).toBe(202)
    expect((await run(GITHUB_WRITE_JOB)).filter(Boolean)).toEqual([])
    expect(statusesOf(g, down.head)).toMatchObject([{ status: 'pending' }])
    await w.t.admin`delete from jobs where kind = ${DISPATCH_JOB}`
  })

  test("a 429 waits for GitLab's Retry-After", async () => {
    const g = await world()
    const mr = openMergeRequest(g, `${g.key}-1 Rate limited`)
    gitlab.failNext(1, 429, { path: /\/statuses\//, retryAfter: '600' })
    await hook(g, opened(mr))
    expect((await run(GITLAB_WEBHOOK_JOB)).filter(Boolean)).toEqual([])
    expect((await run(PULL_REQUEST_JOB)).filter(Boolean)).toEqual([])
    const started = Date.now() / 1000
    expect((await run(GITHUB_WRITE_JOB)).map((e) => e?.name ?? null)).toEqual(['RetryJobAt'])
    const runAt = (await scalar(w.t.admin`select extract(epoch from run_at)::float8 from jobs where kind = ${GITHUB_WRITE_JOB} and status = 'failed' order by created_at desc limit 1`)) as number
    // the client's clock is the world's (`now`), so the wait is measured from it
    expect(runAt).toBeGreaterThan(started - 60)
    expect((await run(GITHUB_WRITE_JOB)).filter(Boolean)).toEqual([])
    expect(statusesOf(g, mr.head)).toMatchObject([{ status: 'pending' }])
    await w.t.admin`delete from jobs where kind = ${DISPATCH_JOB}`
  })
})
