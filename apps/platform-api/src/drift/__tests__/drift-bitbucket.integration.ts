/**
 * RPO-4 (#973) on PostgreSQL: drift checks on Bitbucket pull requests, from the job that reads one to the build status "Nexgile
 * drift check" and the comment on the made-up Bitbucket Cloud (a real repository; the connection made through its route with an
 * access token). The events of its webhook start the job (one test goes through the real route); the others queue
 * `drift.pull_request` as the event does.
 *
 * Covers: the build status of the head commit INPROGRESS, then SUCCESSFUL with the verdict's title, one comment with the
 * summary, the agent checks out the source branch at the head; a push gets a status of its own commit, the older one ends
 * STOPPED, and the comment is updated in place (one that a person deleted is written again); a difference the project fails on
 * is FAILED, one it does not is SUCCESSFUL "(information only)"; a check that compared nothing is STOPPED without a comment; a
 * draft, a fork, a declined or merged pull request, a missing permission and the kill switch make nothing; a public repository
 * gets the counts only; a revoked token makes the row stale at once, a Bitbucket that is down after four attempts, and Retry
 * writes it again; Bitbucket's limit is waited for; tests of today's behaviour are found in the changes the host lists (IMP-2);
 * a token that may only read pull requests is enough; the same on a Bitbucket Data Center server, with its own events, build
 * states and comments; no secret in a log line, an answer, an audit row or a job.
 *
 * Run by `bun run test:platform drift-bitbucket` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import type { FakeBitbucketPullRequest } from '../../../test/fakes/fake-bitbucket-cloud.ts'
import type { FakeServerPullRequest } from '../../../test/fakes/fake-bitbucket-server.ts'
import { shareAiConnection } from '../../../test/helpers/ai-connection.ts'
import { bitbucketWorld, type BitbucketWorld, type ConnectedBitbucketRepository, type ConnectedServerRepository } from '../../../test/helpers/bitbucket.ts'
import { writeMarkdown } from '../../../test/helpers/feature-rules.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../test/helpers/fake-runner-calls.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import type { SpecsAgentConfig } from '../../config.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../jobs/registry.ts'
import { BITBUCKET_WEBHOOK_JOB, registerBitbucketWebhookJob } from '../../modules/git/bitbucket/webhooks.ts'
import { InMemoryGitEventBus } from '../../modules/git/event-bus.ts'
import { REPOSITORY_MOUNT_ROOT } from '../../modules/runners/control.ts'
import { createRunnerServices, type RunnerServices } from '../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../specs/activity.ts'
import { agentJobWaitsIdle, registerAgentJobJobs } from '../../specs/agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../../specs/agent-jobs/env.ts'
import { configureAgentJobs, DISPATCH_JOB, type AgentJobsEnv } from '../../specs/agent-jobs/service.ts'
import { startCollab, type CollabService } from '../../specs/collab/index.ts'
import { featureRules } from '../../specs/feature-rules.ts'
import { createProjectDoc } from '../../specs/project-docs.ts'
import { bitbucketHost, wholeCommitOf } from '../../specs/repo-sync/hosts.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { DRIFT_FINISHED_SUBSCRIBER } from '../drift-check-kind.ts'
import { driftEnv, type DriftEnv } from '../env.ts'
import { bitbucketMark } from '../../specs/repo-sync/host-comments.ts'
import { CHECK_NAME, GITHUB_WRITE_JOB } from '../github-writes.ts'
import { registerDriftJobs, startDrift } from '../index.ts'
import { enqueuePullRequestJob, PULL_REQUEST_JOB, type DriftTrigger } from '../pull-request-job.ts'
import { COMMENT_MARKER } from '../summary.ts'
import { BASKET_DIFFERENCES, BASKET_FILES, differenceFromCheckToMerge } from './differences-on-host.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let bb: BitbucketWorld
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
const answers: string[] = []
const seen: string[] = []
const cfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 1000, orgConcurrentJobs: 50, personJobsPerHour: 1000, mcpUrl: 'http://localhost:8080/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 180_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 60, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }
const ENGINE_WS = 'engine-ws-drift-bitbucket'
const FINISHED_JOB = specsActivityJobKind(DRIFT_FINISHED_SUBSCRIBER)
const requests: SpecAgentJobRequest[] = []
let script: (req: SpecAgentJobRequest) => Partial<SpecAgentJobResult> | null = () => null

// ---- helpers ----

const org = () => `/api/v1/orgs/${A}`

/** Claim the jobs of `kind` (made due now) and run them as the worker does; each run's error, or null. */
async function run(kind: string): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const def = registry.get(kind)
  if (!def) throw new Error(`${kind} is not registered`)
  const out: Array<Error | null> = []
  for (const job of await queue.claim('drift-bitbucket-test', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'drift-bitbucket-test')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'drift-bitbucket-test', err, err instanceof RetryJobAt ? { retryAt: err.retryAt } : undefined)
      out.push(err as Error)
    }
  }
  return out
}
const allRun = async (kind: string) => expect((await run(kind)).filter(Boolean).map((e) => e!.message)).toEqual([])

let events = 0
/** The host's event of a pull request, as its subscriber passes it on. */
async function event(r: Pick<Repo, 'gitRepositoryId' | 'public'>, pr: { id: number }, headSha: string, trigger: DriftTrigger = 'webhook'): Promise<void> {
  await enqueuePullRequestJob({ db: w.t.db, queue }, A, { repositoryId: r.gitRepositoryId, prNumber: pr.id, headSha, deliveryId: `event-${++events}`, trigger, repositoryPrivate: !r.public })
}
/** The pull request jobs, then the writes. */
async function deliver(): Promise<void> {
  await allRun(PULL_REQUEST_JOB)
  await allRun(GITHUB_WRITE_JOB)
}
/** The agent jobs dispatched and answered, the `finished` subscriber, then the writes (the status, then the comment). */
async function agentRuns(): Promise<void> {
  await allRun(DISPATCH_JOB)
  await agentJobWaitsIdle()
  await allRun(FINISHED_JOB)
  for (let i = 0; i < 3; i++) await allRun(GITHUB_WRITE_JOB)
}
function answer(verdicts: Record<string, string>, differences: unknown[] = []): void {
  const items = Object.entries(verdicts).map(([key, verdict]) => ({ key, verdict, evidence: `src/lock.ts:1 shows ${key}` }))
  script = () => ({ reply: `I read the changed files.\n\n\`\`\`json\n${JSON.stringify({ items, specUpdates: [], unexpected: [], differences }, null, 2)}\n\`\`\`\n` })
}

interface OfProject {
  projectId: string
  key: string
  public: boolean
}
type Repo = ConnectedBitbucketRepository & OfProject
type ServerRepo = ConnectedServerRepository & OfProject

let n = 0
const made: Array<Repo | ServerRepo> = []
/** A repository with its connection, and a spec project connected to it with one work item. */
const FILES = { 'README.md': '# Drift\n', 'src/lock.ts': 'export const ATTEMPTS = 5\n' }
const world = async (o: { public?: boolean; scopes?: string[] } = {}): Promise<Repo> =>
  projectWith(await bb.connect(app, P.owner, A, { visibility: o.public ? 'public' : 'private', ...(o.scopes ? { scopes: o.scopes } : {}), files: FILES }), o.public === true)
const serverWorld = async (o: { public?: boolean; permission?: 'read' | 'write' } = {}): Promise<ServerRepo> => projectWith(await bb.connectServer(app, P.owner, A, { ...o, files: FILES }), o.public === true)

async function projectWith<T extends ConnectedBitbucketRepository | ConnectedServerRepository>(connected: T, open: boolean): Promise<T & OfProject> {
  const key = `BBD${++n}`
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner, { name: `Bitbucket drift ${n}`, key, description: 'RPO-4', visibility: 'organisation' })
      await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
      await connectRepository(tx, sctx, owner, p.id, { gitRepositoryId: connected.gitRepositoryId })
      return p.id
    },
    { userId: P.owner.userId },
  )
  const item = await app.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/work-items`, { title: 'Lock the account after five failed sign-ins' })
  expect([item.status, item.body.key]).toEqual([201, `${key}-1`])
  const r = { ...connected, projectId, key, public: open }
  made.push(r)
  return r
}

let branches = 0
function open(r: Repo, title: string, o: { files?: Record<string, string>; draft?: boolean; fork?: boolean } = {}): { pr: FakeBitbucketPullRequest; head: string } {
  const source = `feature/lock-${++branches}`
  const head = r.repository.write(source, o.files ?? { 'src/lock.ts': 'export const ATTEMPTS = 3\n', 'src/other.ts': 'export {}\n' }, { from: 'main', message: title })
  return { pr: r.repository.pullRequest({ source, title, draft: o.draft ?? false, ...(o.fork ? { fork: 'somebody/web-shop' } : {}) }), head }
}
const push = (r: Repo, pr: FakeBitbucketPullRequest, text: string) => r.repository.write(pr.source, { 'src/lock.ts': text })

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
const rowsOf = (r: Pick<Repo, 'gitRepositoryId'>, pr: { id: number }) =>
  w.t.admin`
    select id, status, stale_from as "staleFrom", github_error as "githubError", conclusion, reason, head_sha as "headSha", repository_private as "repositoryPrivate", job_id as "jobId", counts
    from drift_checks where repository_id = ${r.gitRepositoryId} and pr_number = ${pr.id} order by created_at, id` as unknown as Promise<Row[]>
/** The drift check's status of a commit: its state, its text and how often it was written; null for none. */
const statusOf = (r: Repo, head: string) => {
  const all = r.repository.statuses(head)
  expect(all.length).toBeLessThan(2)
  return all[0] ? [all[0].state, all[0].description, all[0].updates] : null
}
const MARK = bitbucketMark(COMMENT_MARKER)
const commentsOf = (pr: FakeBitbucketPullRequest) => pr.comments.filter((x) => !x.deleted && x.body.startsWith(MARK))
const QUEUED = ['INPROGRESS', 'The drift check is queued.', 1]
const skipped = (outcome: string) => log.lines.filter((l) => l.includes('"event":"drift.pull_request_skipped"') && l.includes(`"outcome":"${outcome}"`)).length

// ---- the world ----

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'driftbb')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.ownerB = c.members.B.owner
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  bb = await bitbucketWorld(w, { auditSink: w.deps.auditSink, logger: log.logger })
  app = w.app({ deps: { gitTokens: bb.gitTokens } })
  env = {
    ...driftEnv(app.deps),
    bitbucket: bitbucketHost({ db: w.t.db, gitTokens: bb.gitTokens }),
    logger: log.logger,
    enabled: () => flag.on,
    agentDrafting: () => true,
    queue,
    metrics: { checks: { inc: () => {} }, seconds: { observe: () => {} }, githubRequests: { inc: (labels) => void seen.push(`${labels?.op}:${labels?.status}`) } },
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
  // a runner that checks out the pull request's source branch and answers as `script` says
  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:runAgentJob', (args) => {
    const req = args[1] as SpecAgentJobRequest
    requests.push(req)
    const sessionId = `drift-bitbucket-session-${requests.length}`
    const r = made.find((x) => req.checkout!.repositoryPath === `${REPOSITORY_MOUNT_ROOT}/${x.fullName}`)!
    const commit = r.repository.git.head(/^refs\/heads\/(.+)$/.exec(req.checkout!.ref)![1]!)!
    const out = script(req)
    const result: SpecAgentJobResult = { jobId: req.jobId, sessionId, ok: true, usage: { model: 'deepseek-chat', inputTokens: 900, outputTokens: 300, costUsd: 0.01 }, checkout: { commit }, ...out }
    if (out) setTimeout(() => runner.push('specs:agentJobFinished', [ENGINE_WS, result]), 5)
    return { sessionId, checkout: { commit } }
  })
  runner.onCall('specs:cancelAgentJob', () => ({ stopped: true }))
  runners = createRunnerServices({ config: w.config, db: w.t.db, logger: w.deps.logger, metrics: w.deps.metrics, auditSink: w.deps.auditSink, keys: w.deps.keys, now: () => w.clock.now, provider: new FakeRunnerProvider(), inProcess: false })
  const jobs: AgentJobsEnv = { ...agentJobsEnvOf(w.deps), config: cfg, flagEnabled: () => true, runnerCalls: runner.deps, runners, waitPollMs: 25, flagPollMs: 100 }
  configureAgentJobs(jobs)
  registerAgentJobJobs(registry)
  registerDriftJobs(registry, () => env)
  registerBitbucketWebhookJob(registry, () => ({ ...bb.gitTokens, enabled: () => bb.enabled.on, wholeCommit: wholeCommitOf({ db: w.t.db, gitTokens: bb.gitTokens }) }), () => bus)
  // the subscribers of the hosts' events and of finished agent jobs
  stopDrift = startDrift(() => env, bus)
  registerSpecsActivityJobs(registry)
}, 120_000)

afterAll(async () => {
  configureAgentJobs(null)
  await agentJobWaitsIdle()
  stopDrift()
  await collab?.close()
  await runners?.close()
  await bb?.stop()
  if (!w) return
  const texts = [...log.lines, ...w.lines, ...answers, app.logs().map((e) => JSON.stringify(e)).join('\n'), JSON.stringify(await w.t.admin`select details from audit_events`), JSON.stringify(await w.t.admin`select payload from jobs`)].join('\n')
  expect(bb.secrets.length).toBeGreaterThan(0)
  for (const s of bb.secrets) expect(texts.includes(s)).toBe(false)
  await w.close()
}, 60_000)

beforeEach(() => {
  bb.server.clearFaults()
  // clear of the hourly limit of new connections and of a wait that an earlier test ordered
  w.clock.now += 3_601_000
})

// ---- the acceptance criterion ----

describe('a Bitbucket pull request naming a work item', () => {
  test('gets the build status INPROGRESS, then SUCCESSFUL with the verdict, and one comment; a push updates the same comment; the agent checks out the source branch', async () => {
    const r = await world()
    const { pr, head } = open(r, `${r.key}-1 Lock the account after three attempts`)
    await event(r, pr, head)
    await deliver()
    const [row] = await rowsOf(r, pr)
    expect(row).toMatchObject({ status: 'queued', headSha: head, repositoryPrivate: true })
    expect(statusOf(r, head)).toEqual(QUEUED)
    expect(r.repository.statuses(head)[0]).toMatchObject({ key: 'nexgile-drift-check', name: CHECK_NAME, refname: pr.source, url: `${BASE}/o/${c.orgA.slug}/specs/${r.key}/settings/drift-checks?check=${row!.id}` })
    expect(seen).toContain('bitbucket_read_pull_request:200')
    expect(seen).toContain('bitbucket_status:201')

    answer({ [`${r.key}-1`]: 'matches' })
    const before = requests.length
    await agentRuns()
    const req = requests[before]!
    expect(req.checkout).toEqual({ repositoryPath: `${REPOSITORY_MOUNT_ROOT}/${r.fullName}`, ref: `refs/heads/${pr.source}`, diffBase: 'main', maxFiles: 300 })
    expect(req.prompt).toContain('Lock the account after three attempts')
    const [done] = await rowsOf(r, pr)
    expect(done).toMatchObject({ status: 'completed', conclusion: 'success', reason: null })
    expect(done!.counts).toMatchObject({ items: 1, matches: 1, uncovered: 2 })
    // the same status, written over
    expect(statusOf(r, head)!.slice(0, 2)).toEqual(['SUCCESSFUL', '1 of 1 work item matches the spec'])
    const [comment, ...others] = commentsOf(pr)
    expect(others).toEqual([])
    // what marks it as Nexgile's own is a reference that nobody sees, not an HTML comment, which Bitbucket would show
    expect(comment!.body).toStartWith(`${MARK}\n\n### Nexgile drift check: 1 of 1 work item matches the spec`)
    expect(comment!.body).not.toContain('<!--')
    expect(comment!.body).toContain(`${r.key}-1`)
    expect(comment!.body).toContain('- `src/other.ts`')
    expect(seen).toContain('bitbucket_comment_create:201')

    const listed = await app.call(P.viewer, 'GET', `${org()}/spec-projects/${r.projectId}/drift/checks?limit=10`)
    answers.push(listed.text)
    expect(listed.body.items[0]).toMatchObject({ id: row!.id, repository: { fullName: r.fullName, provider: 'bitbucket' }, pullRequest: { number: pr.id, url: `${r.url}/pull-requests/${pr.id}` }, checkRunUrl: null, conclusion: 'success' })
    expect((await app.call(P.ownerB, 'GET', `${org()}/spec-projects/${r.projectId}/drift/checks?limit=10`)).status).toBe(404)

    // a push: a status of its own commit, and the same comment with the new result
    const head2 = push(r, pr, 'export const ATTEMPTS = 4\n')
    await event(r, pr, head2)
    await deliver()
    answer({ [`${r.key}-1`]: 'differs' })
    await agentRuns()
    expect((await rowsOf(r, pr)).map((x) => [x.headSha, x.status, x.conclusion])).toEqual([[head, 'completed', 'success'], [head2, 'completed', 'neutral']])
    expect([statusOf(r, head)!.slice(0, 2), statusOf(r, head2)!.slice(0, 2)]).toEqual([['SUCCESSFUL', '1 of 1 work item matches the spec'], ['SUCCESSFUL', '0 of 1 work item matches the spec (information only)']])
    expect(commentsOf(pr)).toMatchObject([{ id: comment!.id, body: expect.stringContaining('0 of 1 work item matches the spec') }])
    expect(seen).toContain('bitbucket_comment_update:200')

    // a person deleted the comment, and another one quotes it: the next result writes a new one
    pr.comments.find((x) => x.id === comment!.id)!.deleted = true
    r.repository.comment(pr.id, `> ${comment!.body}`)
    const head3 = push(r, pr, 'export const ATTEMPTS = 5\n')
    await event(r, pr, head3)
    await deliver()
    answer({ [`${r.key}-1`]: 'matches' })
    await agentRuns()
    expect(commentsOf(pr)).toHaveLength(1)
    expect(commentsOf(pr)[0]!.id).not.toBe(comment!.id)
  })

  test("a comment that begins as Nexgile's but is a person's is left alone: the result gets a comment of its own", async () => {
    // the first test's project: each has a workspace, and an organisation's are limited
    const r = made[0] as Repo
    const { pr, head } = open(r, `${r.key}-1 Somebody copied it`)
    const copied = r.repository.comment(pr.id, `${MARK}\n\nI copied this.`)
    await event(r, pr, head)
    await deliver()
    answer({ [`${r.key}-1`]: 'matches' })
    await agentRuns()
    expect(copied.body).toBe(`${MARK}\n\nI copied this.`)
    expect(commentsOf(pr)).toHaveLength(2)
  })

  test('a newer commit while the older head is still queued: the older one ends STOPPED, the newer one has a status of its own', async () => {
    const r = await world()
    const { pr, head } = open(r, `${r.key}-1 Queued then pushed`)
    await event(r, pr, head)
    await deliver()
    const head2 = push(r, pr, 'export const ATTEMPTS = 2\n')
    await event(r, pr, head2)
    await deliver()
    await allRun(GITHUB_WRITE_JOB)
    expect((await rowsOf(r, pr)).map((x) => x.status)).toEqual(['canceled', 'queued'])
    expect([statusOf(r, head)![0], statusOf(r, head2)]).toEqual(['STOPPED', QUEUED])
    await w.t.admin`delete from jobs where kind = ${DISPATCH_JOB}`
  })

  test('a difference the project fails on is FAILED; a check that compared nothing is STOPPED and gets no comment', async () => {
    const r = await world()
    expect((await app.call(P.owner, 'PATCH', `${org()}/spec-projects/${r.projectId}/drift/settings`, { conclusionOnDifference: 'failure' })).status).toBe(200)
    const { pr, head } = open(r, `${r.key}-1 Fails on differences`)
    await event(r, pr, head)
    await deliver()
    answer({ [`${r.key}-1`]: 'differs' })
    await agentRuns()
    expect((await rowsOf(r, pr))[0]).toMatchObject({ status: 'completed', conclusion: 'failure' })
    expect(statusOf(r, head)!.slice(0, 2)).toEqual(['FAILED', '0 of 1 work item matches the spec'])
    expect(commentsOf(pr)).toHaveLength(1)

    const hourly = env.perRepositoryPerHour
    env.perRepositoryPerHour = 1
    try {
      const over = open(r, `${r.key}-1 Over the hourly limit`)
      await event(r, over.pr, over.head)
      await deliver()
      expect((await rowsOf(r, over.pr))[0]).toMatchObject({ status: 'skipped', reason: 'hourly_limit', jobId: null })
      expect(statusOf(r, over.head)!.slice(0, 2)).toEqual(['STOPPED', 'Hourly limit for drift checks reached'])
      await allRun(GITHUB_WRITE_JOB)
      expect(commentsOf(over.pr)).toEqual([])
    } finally {
      env.perRepositoryPerHour = hourly
    }
  })

  test('a public repository: its status and comment hold the counts and the link only; a token that may read pull requests and write nothing is enough for both', async () => {
    const r = await world({ public: true, scopes: ['pullrequest'] })
    const { pr, head } = open(r, `${r.key}-1 Public`)
    await event(r, pr, head)
    await deliver()
    expect((await rowsOf(r, pr))[0]).toMatchObject({ repositoryPrivate: false })
    answer({ [`${r.key}-1`]: 'partial' })
    await agentRuns()
    const [comment] = commentsOf(pr)
    expect(comment!.body).toContain('0 of 1 work item matches the spec')
    expect(comment!.body).toContain('[Details in Nexgile]')
    for (const word of ['src/lock.ts', 'src/other.ts', `${r.key}-1`]) expect(comment!.body).not.toContain(word)
    expect(statusOf(r, head)!.slice(0, 2)).toEqual(['SUCCESSFUL', '0 of 1 work item matches the spec (information only)'])
  })
})

describe('DFT-2: what the code and the documents say differently', () => {
  test('is written down by the check, named in the comment, decided there too, and counts from the merge on', async () => {
    // the first test's project: each has a workspace, and an organisation's are limited
    const r = made[0] as Repo
    const byId = new Map<number, { pr: FakeBitbucketPullRequest; head: string }>()
    await differenceFromCheckToMerge({
      w, app, orgId: A, registry, bus, sctx, people: P, projectId: r.projectId, gitRepositoryId: r.gitRepositoryId, run,
      async check() {
        const { pr, head } = open(r, `${r.key}-1 Smaller basket table`, { files: BASKET_FILES })
        byId.set(pr.id, { pr, head })
        await event(r, pr, head)
        await deliver()
        answer({ [`${r.key}-1`]: 'matches' }, BASKET_DIFFERENCES)
        await agentRuns()
        return pr.id
      },
      comment: (id) => {
        expect(commentsOf(byId.get(id)!.pr)).toHaveLength(1)
        return commentsOf(byId.get(id)!.pr)[0]!.body
      },
      status: (id) => String(statusOf(r, byId.get(id)!.head)![1]),
      async merge(id) {
        expect(r.repository.merge(id)).toBe(true)
        await bus.publish({ provider: 'bitbucket', orgId: A, repositoryId: r.gitRepositoryId, event: 'pullrequest:fulfilled', action: null, deliveryId: `merged-${id}`, payload: { pullRequest: { number: id, state: 'merged', branch: byId.get(id)!.pr.source, headSha: null, mergeCommitSha: null } } } as never)
      },
    })
  })
})

describe("tests of today's behaviour (IMP-2)", () => {
  test("a pull request of such an item: the tests that name a rule are found in Bitbucket's changes, and a product file that moved is warned of at both places", async () => {
    // the first test's project: each has a workspace, and an organisation's are limited
    const r = made[0] as Repo
    const key = `${r.key}-1`
    const spec = await app.call(P.editor, 'POST', `${org()}/spec-projects/${r.projectId}/specs`, { name: 'lock-sooner', type: 'feature', features: [], flow: 'quick' })
    expect(spec.status).toBe(201)
    const rule = await w.t.db.withOrg(
      A,
      async (tx) => {
        const owner = { userId: P.owner.userId, source: 'person' as const }
        const feature = await createProjectDoc(tx, sctx, owner, r.projectId, { kind: 'feature', name: 'lock', title: 'Lock' })
        await writeMarkdown(tx, feature.id, '# Lock\n\n## Requirements\n\n- REQ-LCK-001 An account is locked after 5 failed sign-ins.\n')
        const { list } = await featureRules(tx, feature.id, new Date(w.clock.now), { certainty: true })
        return list.items[0]!.id
      },
      { userId: P.owner.userId },
    )
    await w.t.admin`
      insert into spec_rule_holds (id, org_id, project_id, spec_id, rule_id, item_id, created_by, created_at)
      select ${Bun.randomUUIDv7()}, ${A}, ${r.projectId}, ${spec.body.id}, ${rule}, id, ${P.owner.userId}, now() from work_items where project_id = ${r.projectId} and number = 1`
    const tests = { 'test/lock.test.ts': "test('REQ-LCK-001: open after 4, locked after 5 and 6', () => {})\n" }
    const { pr, head } = open(r, `${key} Tests of the lock`, { files: tests })
    await event(r, pr, head)
    await deliver()
    answer({ [key]: 'matches' })
    await agentRuns()
    expect((await rowsOf(r, pr))[0]).toMatchObject({ conclusion: 'success', counts: { heldChanges: 0 } })
    expect(commentsOf(pr)[0]!.body).toContain("**Tests of today's behaviour**\n- No file of the product is changed: only tests, and what tests read\n")
    expect([...(await w.t.admin`select tests from spec_rule_holds where project_id = ${r.projectId}`)]).toEqual([{ tests: ['test/lock.test.ts'] }])

    const head2 = r.repository.write(pr.source, { 'src/lock.ts': null, 'src/account/lock.ts': 'export const ATTEMPTS = 5\n' })
    await event(r, pr, head2)
    await deliver()
    answer({ [key]: 'matches' })
    await agentRuns()
    expect((await rowsOf(r, pr)).at(-1)).toMatchObject({ headSha: head2, conclusion: 'neutral', counts: { heldChanges: 2 } })
    expect(commentsOf(pr)[0]!.body).toContain('it changes files of the product: `src/account/lock.ts`, `src/lock.ts`')
  })
})

describe("the events of Bitbucket's webhook", () => {
  test('created starts a check; an update or an approval does not; a push does; a draft waits until it is ready; declined, merged and the same event again start nothing', async () => {
    const r = await world()
    const send = await bb.hook(app, P.owner, A, r.installationId)
    const jobs = async () => Number(((await w.t.admin`select count(*)::int as n from jobs where kind = ${PULL_REQUEST_JOB} and payload->>'repositoryId' = ${r.gitRepositoryId}`) as unknown as Array<{ n: number }>)[0]!.n)
    /** The event through the route, its job, and what that queued. */
    const heard = async (what: string, pr: FakeBitbucketPullRequest, id?: string) => {
      expect(await send(`pullrequest:${what}`, r.repository.event({ pullRequest: pr.id }), id)).toBeLessThan(300)
      await allRun(BITBUCKET_WEBHOOK_JOB)
      await deliver()
    }
    const { pr, head } = open(r, `${r.key}-1 Lock the account sooner`)
    const id = crypto.randomUUID()
    await heard('created', pr, id)
    await heard('created', pr, id)
    expect((await rowsOf(r, pr)).map((x) => [x.headSha, x.status])).toEqual([[head, 'queued']])
    expect(statusOf(r, head)).toEqual(QUEUED)
    // a new title, a reviewer, an approval, a comment
    for (const what of ['updated', 'approved', 'changes_request_created', 'comment_created']) await heard(what, pr)
    expect([await jobs(), statusOf(r, head)]).toEqual([1, QUEUED])
    const head2 = push(r, pr, 'export const ATTEMPTS = 1\n')
    // Bitbucket tells of a push with both
    await heard('push', pr)
    await heard('updated', pr)
    expect((await rowsOf(r, pr)).map((x) => [x.headSha, x.status])).toEqual([[head, 'canceled'], [head2, 'queued']])

    const draft = open(r, `${r.key}-1 Not yet`, { draft: true })
    await heard('created', draft.pr)
    expect(await rowsOf(r, draft.pr)).toEqual([])
    draft.pr.draft = false
    await heard('updated', draft.pr)
    expect((await rowsOf(r, draft.pr)).map((x) => [x.headSha, x.status])).toEqual([[draft.head, 'queued']])

    const before = await jobs()
    const left = open(r, `${r.key}-1 Declined`)
    r.repository.decline(left.pr.id)
    await heard('rejected', left.pr)
    const done = open(r, `${r.key}-1 Merged`, { files: { 'src/events.ts': 'export {}\n' } })
    expect(r.repository.merge(done.pr.id)).toBe(true)
    await heard('fulfilled', done.pr)
    expect([await jobs(), await rowsOf(r, left.pr), await rowsOf(r, done.pr)]).toEqual([before, [], []])
    await w.t.admin`delete from jobs where kind = ${DISPATCH_JOB}`
  })
})

describe('on a Bitbucket Data Center server', () => {
  // the runners of the repositories above are done with: an organisation has three at once
  beforeAll(async () => {
    await w.t.admin`update workspaces set state = 'stopped', desired_state = 'stopped' where org_id = ${A}`
  })

  const branch = (r: ServerRepo, title: string, more: { draft?: boolean; fork?: string } = {}) => {
    const source = `feature/lock-${++branches}`
    const head = r.repository.write(source, { 'src/lock.ts': 'export const ATTEMPTS = 3\n', 'src/other.ts': 'export {}\n' }, { from: 'main', message: title })
    return { pr: r.repository.pullRequest({ source, title, ...more }), head }
  }
  const buildOf = (r: ServerRepo, head: string) => {
    const all = r.repository.builds(head)
    expect(all.length).toBeLessThan(2)
    return all[0] ? [all[0].state, all[0].description] : null
  }
  const ours = (pr: FakeServerPullRequest) => pr.comments.filter((x) => x.text.startsWith(MARK))

  test('an event starts the check: the build is in progress, then successful with the verdict, with one comment that a push updates; the token of a project that only reads is enough', async () => {
    const r = await serverWorld({ permission: 'read' })
    const send = await bb.hook(app, P.owner, A, r.installationId)
    const heard = async (key: string, pr: FakeServerPullRequest) => {
      expect(await send(key, r.repository.event({ pullRequest: pr.id, key }))).toBeLessThan(300)
      await allRun(BITBUCKET_WEBHOOK_JOB)
      await deliver()
    }
    const { pr, head } = branch(r, `${r.key}-1 Lock the account after three attempts`)
    await heard('pr:opened', pr)
    const [row] = await rowsOf(r, pr)
    expect(row).toMatchObject({ status: 'queued', headSha: head, repositoryPrivate: true })
    expect(r.repository.builds(head)).toEqual([{ key: 'nexgile-drift-check', state: 'INPROGRESS', name: CHECK_NAME, description: 'The drift check is queued.', ref: `refs/heads/${pr.source}`, url: `${BASE}/o/${c.orgA.slug}/specs/${r.key}/settings/drift-checks?check=${row!.id}`, updates: 1 }])
    answer({ [`${r.key}-1`]: 'matches' })
    const before = requests.length
    await agentRuns()
    expect(requests[before]!.checkout).toEqual({ repositoryPath: `${REPOSITORY_MOUNT_ROOT}/${r.fullName}`, ref: `refs/heads/${pr.source}`, diffBase: 'main', maxFiles: 300 })
    expect(buildOf(r, head)).toEqual(['SUCCESSFUL', '1 of 1 work item matches the spec'])
    const [comment, ...others] = ours(pr)
    expect(others).toEqual([])
    expect(comment!.text).toStartWith(`${MARK}\n\n### Nexgile drift check: 1 of 1 work item matches the spec`)
    expect(comment!.text).toContain('- `src/other.ts`')
    const listed = await app.call(P.viewer, 'GET', `${org()}/spec-projects/${r.projectId}/drift/checks?limit=10`)
    answers.push(listed.text)
    expect(listed.body.items[0]).toMatchObject({ pullRequest: { number: pr.id, url: `${r.url}/pull-requests/${pr.id}` }, conclusion: 'success' })

    // an approval and a new title start nothing; new commits do, and the comment is written over
    for (const key of ['pr:modified', 'pr:reviewer:approved', 'pr:comment:added']) await heard(key, pr)
    expect(await rowsOf(r, pr)).toHaveLength(1)
    const head2 = r.repository.write(pr.source, { 'src/lock.ts': 'export const ATTEMPTS = 4\n' })
    await heard('pr:from_ref_updated', pr)
    answer({ [`${r.key}-1`]: 'differs' })
    await agentRuns()
    expect((await rowsOf(r, pr)).map((x) => [x.headSha, x.status, x.conclusion])).toEqual([[head, 'completed', 'success'], [head2, 'completed', 'neutral']])
    expect(buildOf(r, head2)).toEqual(['SUCCESSFUL', '0 of 1 work item matches the spec (information only)'])
    expect(ours(pr)).toMatchObject([{ id: comment!.id, version: 1, text: expect.stringContaining('0 of 1 work item matches the spec') }])
  })

  test('an older commit ends CANCELLED; a draft waits until it is ready; a fork, a declined, a merged and a deleted pull request start nothing', async () => {
    const r = await serverWorld()
    const { pr, head } = branch(r, `${r.key}-1 Lock the account sooner`)
    await event(r, pr, head)
    await deliver()
    const head2 = r.repository.write(pr.source, { 'src/lock.ts': 'export const ATTEMPTS = 2\n' })
    await event(r, pr, head2)
    await deliver()
    expect((await rowsOf(r, pr)).map((x) => [x.headSha, x.status])).toEqual([[head, 'canceled'], [head2, 'queued']])
    expect([buildOf(r, head)![0], buildOf(r, head2)![0]]).toEqual(['CANCELLED', 'INPROGRESS'])

    const draft = branch(r, `${r.key}-1 Not yet`, { draft: true })
    await event(r, draft.pr, draft.head)
    await deliver()
    expect([await rowsOf(r, draft.pr), buildOf(r, draft.head)]).toEqual([[], null])
    draft.pr.draft = false
    await event(r, draft.pr, draft.head)
    await deliver()
    expect((await rowsOf(r, draft.pr)).map((x) => x.status)).toEqual(['queued'])

    const fork = branch(r, `${r.key}-1 Of a fork`, { fork: '~ADA/web-shop' })
    const declined = branch(r, `${r.key}-1 Declined`)
    r.repository.decline(declined.pr.id)
    for (const one of [fork, declined]) {
      await event(r, one.pr, one.head)
      await deliver()
      expect([await rowsOf(r, one.pr), buildOf(r, one.head)]).toEqual([[], null])
    }
    const send = await bb.hook(app, P.owner, A, r.installationId)
    const gone = branch(r, `${r.key}-1 Deleted`)
    expect(await send('pr:deleted', r.repository.event({ pullRequest: gone.pr.id, key: 'pr:deleted' }))).toBeLessThan(300)
    await allRun(BITBUCKET_WEBHOOK_JOB)
    await deliver()
    expect(await rowsOf(r, gone.pr)).toEqual([])
    await w.t.admin`delete from jobs where kind = ${DISPATCH_JOB}`
  })

  test('a comment that somebody else changed at the same time is tried again; the server asks to wait: it is waited for, and the status is written once it answers', async () => {
    const r = await serverWorld()
    const { pr, head } = branch(r, `${r.key}-1 Lock the account sooner`)
    await event(r, pr, head)
    bb.server.fail({ method: 'POST', path: `/commits/${head}/builds` }, { kind: 'status', status: 429, retryAfter: 30 })
    await allRun(PULL_REQUEST_JOB)
    expect((await run(GITHUB_WRITE_JOB)).map((e) => e instanceof RetryJobAt)).toEqual([true])
    expect(buildOf(r, head)).toBeNull()
    w.clock.now += 31_000
    await allRun(GITHUB_WRITE_JOB)
    expect(buildOf(r, head)![0]).toBe('INPROGRESS')
    answer({ [`${r.key}-1`]: 'matches' })
    await agentRuns()
    expect(ours(pr)).toHaveLength(1)
    bb.server.fail({ method: 'PUT', path: '/comments/' }, { kind: 'status', status: 409, body: { errors: [{ message: 'out of date', exceptionName: 'com.atlassian.bitbucket.comment.CommentOutOfDateException' }] } })
    const head2 = r.repository.write(pr.source, { 'src/lock.ts': 'export const ATTEMPTS = 9\n' })
    await event(r, pr, head2)
    await deliver()
    answer({ [`${r.key}-1`]: 'differs' })
    await agentRuns()
    expect(ours(pr)).toMatchObject([{ version: 1, text: expect.stringContaining('0 of 1 work item matches the spec') }])
  })
})

describe('pull requests that get no check', () => {
  test('a draft until it is ready, a fork although forks are on, one that was declined or merged, the kill switches, and a token that may not read pull requests', async () => {
    const r = await world()
    expect((await app.call(P.owner, 'PATCH', `${org()}/spec-projects/${r.projectId}/drift/settings`, { forkPullRequests: true })).status).toBe(200)
    const before = ['draft', 'fork', 'closed'].map((why) => skipped(why))
    const nothing = async (x: { pr: FakeBitbucketPullRequest; head: string }, on: Repo = r) => {
      await event(on, x.pr, x.head)
      await deliver()
      expect([await rowsOf(on, x.pr), statusOf(on, x.head), commentsOf(x.pr)]).toEqual([[], null, []])
    }
    const draft = open(r, `${r.key}-1 Not yet`, { draft: true })
    await nothing(draft)
    draft.pr.draft = false
    await event(r, draft.pr, draft.head)
    await deliver()
    expect(statusOf(r, draft.head)).toEqual(QUEUED)
    // the same head again: the check is there
    await event(r, draft.pr, draft.head)
    await deliver()
    expect([(await rowsOf(r, draft.pr)).length, statusOf(r, draft.head)]).toEqual([1, QUEUED])
    await w.t.admin`delete from jobs where kind = ${DISPATCH_JOB}`

    await nothing(open(r, `${r.key}-1 From a fork`, { fork: true }))
    const declined = open(r, `${r.key}-1 Declined`)
    r.repository.decline(declined.pr.id)
    await nothing(declined)
    const merged = open(r, `${r.key}-1 Merged`, { files: { 'src/done.ts': 'export {}\n' } })
    expect(r.repository.merge(merged.pr.id)).toBe(true)
    await nothing(merged)
    expect(['draft', 'fork', 'closed'].map((why, i) => skipped(why) - before[i]!)).toEqual([1, 1, 2])

    flag.on = false
    await nothing(open(r, `${r.key}-1 Drift checks off`))
    flag.on = true
    // Bitbucket switched off: it is not asked
    bb.enabled.on = false
    bb.asked()
    await nothing(open(r, `${r.key}-1 Bitbucket off`))
    expect(bb.asked()).toEqual([])
    bb.enabled.on = true

    const small = await world({ scopes: ['repository'] })
    await nothing(open(small, `${small.key}-1 Read only`), small)
    expect(skipped('read_only')).toBe(1)
  })
})

describe('while the check waits, and writes that fail', () => {
  test('declined before the job starts: no runner; the status ends STOPPED and no comment', async () => {
    const r = await world()
    const { pr, head } = open(r, `${r.key}-1 Closed early`)
    await event(r, pr, head)
    await deliver()
    r.repository.decline(pr.id)
    answer({ [`${r.key}-1`]: 'matches' })
    await agentRuns()
    const [row] = await rowsOf(r, pr)
    expect([row!.status, row!.reason]).toEqual(['completed', 'could_not_run:target_gone'])
    expect(requests.some((x) => x.jobId === row!.jobId)).toBe(false)
    expect(statusOf(r, head)!.slice(0, 2)).toEqual(['STOPPED', 'The drift check could not run'])
    expect(commentsOf(pr)).toEqual([])
  })

  test("a revoked token makes the row stale at once; down, after four attempts; Retry writes it; Bitbucket's limit is waited for", async () => {
    const r = await world()
    const statuses = { method: 'POST', path: '/statuses/build' }
    const down = open(r, `${r.key}-1 Down`)
    await event(r, down.pr, down.head)
    await allRun(PULL_REQUEST_JOB)
    const undo = bb.server.fail({ ...statuses, times: Number.POSITIVE_INFINITY }, { kind: 'status', status: 500 })
    for (let attempt = 1; attempt <= 3; attempt++) expect((await run(GITHUB_WRITE_JOB)).filter(Boolean)).toHaveLength(1)
    await allRun(GITHUB_WRITE_JOB)
    const [row] = await rowsOf(r, down.pr)
    expect([row!.status, row!.githubError]).toEqual(['stale', 'github_unavailable'])
    undo()
    expect(statusOf(r, down.head)).toBeNull()
    expect((await app.call(P.viewer, 'POST', `${org()}/drift-checks/${row!.id}/retry`)).status).toBe(403)
    expect((await app.call(P.owner, 'POST', `${org()}/drift-checks/${row!.id}/retry`)).status).toBe(202)
    await allRun(GITHUB_WRITE_JOB)
    expect(statusOf(r, down.head)).toEqual(QUEUED)

    // Bitbucket does not say for how long
    const waited = open(r, `${r.key}-1 Limited`)
    await event(r, waited.pr, waited.head)
    await allRun(PULL_REQUEST_JOB)
    bb.server.fail(statuses, { kind: 'status', status: 429 })
    expect((await run(GITHUB_WRITE_JOB)).map((e) => e?.name)).toEqual(['RetryJobAt'])
    expect(statusOf(r, waited.head)).toBeNull()
    w.clock.now += 3_601_000
    await allRun(GITHUB_WRITE_JOB)
    expect(statusOf(r, waited.head)).toEqual(QUEUED)

    const lost = open(r, `${r.key}-1 Refused`)
    await event(r, lost.pr, lost.head)
    await allRun(PULL_REQUEST_JOB)
    bb.fake.revoke(r.token)
    await allRun(GITHUB_WRITE_JOB)
    expect((await rowsOf(r, lost.pr)).map((x) => [x.status, x.staleFrom, x.githubError])).toEqual([['stale', 'queued', 'github_access_lost']])
    expect(log.lines.some((l) => l.includes('"event":"drift.github_write_failed"') && l.includes('"op":"bitbucket_status"'))).toBe(true)
    await w.t.admin`delete from jobs where kind = ${DISPATCH_JOB}`
  })
})
