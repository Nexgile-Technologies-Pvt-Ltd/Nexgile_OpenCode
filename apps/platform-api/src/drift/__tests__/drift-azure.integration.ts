/**
 * RPO-3.2 on PostgreSQL: drift checks on Azure DevOps pull requests, from the job that reads one to the status "Nexgile drift
 * check" and the comment on the made-up Azure DevOps (a real repository; the connection made through its route with a service
 * principal). The project and the repository have a space, an ampersand and an umlaut in their names. The events of its service
 * hooks start the job (RPO-3.3: one test goes through the real route); the others queue `drift.pull_request` as the event does.
 *
 * Covers: `pending` once, then `succeeded` with the verdict's title, one comment with the summary, the agent checks out the
 * source branch at the head; a push gets a status of its own and the comment is updated in place (a comment that a person deleted
 * is written again); the late result of an older head does not cover the newer one's; a difference the project fails on is
 * `failed`, one it does not is `succeeded` "(information only)"; a check that compared nothing is `notApplicable` without a
 * comment; a draft, a fork, a closed pull request, a missing permission and the kill switch make nothing; a public project gets
 * the counts only; a refused sign-in makes the row stale at once, an Azure DevOps that is down after four attempts, and Retry
 * writes it again; a wait is waited for; tests of today's behaviour are found in the changes the host lists (IMP-2); no secret
 * in a log line, an answer, an audit row or a job.
 *
 * Run by `bun run test:platform drift-azure` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { azurePullRequestEvent } from '../../../test/fakes/azure-webhook.ts'
import type { FakePullRequest } from '../../../test/fakes/fake-azure-git.ts'
import { shareAiConnection } from '../../../test/helpers/ai-connection.ts'
import { azureDevOpsWorld, type AzureDevOpsWorld, type ConnectedAzureRepository } from '../../../test/helpers/azure-devops.ts'
import { writeMarkdown } from '../../../test/helpers/feature-rules.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../test/helpers/fake-runner-calls.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import type { SpecsAgentConfig } from '../../config.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../jobs/registry.ts'
import { AZURE_WEBHOOK_JOB, registerAzureWebhookJob } from '../../modules/git/azure-devops/webhooks.ts'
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
import { azureHost } from '../../specs/repo-sync/hosts.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { DRIFT_FINISHED_SUBSCRIBER } from '../drift-check-kind.ts'
import { driftEnv, type DriftEnv } from '../env.ts'
import { CHECK_NAME, GITHUB_WRITE_JOB } from '../github-writes.ts'
import { registerDriftJobs, startDrift } from '../index.ts'
import { enqueuePullRequestJob, PULL_REQUEST_JOB, type DriftTrigger } from '../pull-request-job.ts'
import { COMMENT_MARKER } from '../summary.ts'
import { BASKET_DIFFERENCES, BASKET_FILES, differenceFromCheckToMerge } from './differences-on-host.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let az: AzureDevOpsWorld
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
const ENGINE_WS = 'engine-ws-drift-azure'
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
  for (const job of await queue.claim('drift-azure-test', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'drift-azure-test')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'drift-azure-test', err, err instanceof RetryJobAt ? { retryAt: err.retryAt } : undefined)
      out.push(err as Error)
    }
  }
  return out
}
const allRun = async (kind: string) => expect((await run(kind)).filter(Boolean).map((e) => e!.message)).toEqual([])

let events = 0
/** The host's event of a pull request, as its subscriber passes it on. */
async function event(r: Repo, pr: { id: number }, headSha: string, trigger: DriftTrigger = 'webhook'): Promise<void> {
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

interface Repo extends ConnectedAzureRepository {
  projectId: string
  key: string
  public: boolean
}

let n = 0
const made: Repo[] = []
/** A repository with its connection, and a spec project connected to it with one work item. */
async function world(o: { public?: boolean; role?: 'reader' | 'contributor' } = {}): Promise<Repo> {
  const connected = await az.connect(app, P.owner, A, { visibility: o.public ? 'public' : 'private', ...(o.role ? { role: o.role } : {}), files: { 'README.md': '# Drift\n', 'src/lock.ts': 'export const ATTEMPTS = 5\n' } })
  const key = `AZD${++n}`
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, owner, { name: `Azure drift ${n}`, key, description: 'RPO-3.2', visibility: 'organisation' })
      await putMember(tx, sctx, owner, p.id, P.editor.userId, 'editor')
      await connectRepository(tx, sctx, owner, p.id, { gitRepositoryId: connected.gitRepositoryId })
      return p.id
    },
    { userId: P.owner.userId },
  )
  const item = await app.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/work-items`, { title: 'Lock the account after five failed sign-ins' })
  expect([item.status, item.body.key]).toEqual([201, `${key}-1`])
  const r = { ...connected, projectId, key, public: o.public === true }
  made.push(r)
  return r
}

let branches = 0
function open(r: Repo, title: string, o: { files?: Record<string, string>; draft?: boolean; fork?: boolean } = {}): { pr: FakePullRequest; head: string } {
  const source = `feature/lock-${++branches}`
  const head = r.repository.write(source, o.files ?? { 'src/lock.ts': 'export const ATTEMPTS = 3\n', 'src/other.ts': 'export {}\n' }, { from: 'main' })
  return { pr: r.repository.pullRequest({ source, title, draft: o.draft ?? false, fork: o.fork ?? false }), head }
}
const push = (r: Repo, pr: FakePullRequest, text: string) => r.repository.write(pr.source, { 'src/lock.ts': text })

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
const rowsOf = (r: Repo, pr: { id: number }) =>
  w.t.admin`
    select id, status, stale_from as "staleFrom", github_error as "githubError", conclusion, reason, head_sha as "headSha", repository_private as "repositoryPrivate", job_id as "jobId", counts
    from drift_checks where repository_id = ${r.gitRepositoryId} and pr_number = ${pr.id} order by created_at, id` as unknown as Promise<Row[]>
/** Every status that was posted, in order: its iteration, state and text. */
const statusesOf = (pr: FakePullRequest) => pr.statuses.filter((s) => s.genre === 'nexgile' && s.name === CHECK_NAME).map((s) => [s.iteration, s.state, s.description])
const commentsOf = (pr: FakePullRequest) => pr.threads.flatMap((t) => (t.deleted ? [] : t.comments.filter((x) => x.content.startsWith(COMMENT_MARKER)).map((x) => ({ thread: t.id, ...x }))))
const skipped = (outcome: string) => log.lines.filter((l) => l.includes('"event":"drift.pull_request_skipped"') && l.includes(`"outcome":"${outcome}"`)).length

// ---- the world ----

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'driftaz')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.ownerB = c.members.B.owner
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  az = await azureDevOpsWorld(w, { auditSink: w.deps.auditSink, logger: log.logger })
  app = w.app({ deps: { gitTokens: az.gitTokens } })
  env = {
    ...driftEnv(app.deps),
    azure: azureHost({ db: w.t.db, gitTokens: az.gitTokens }),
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
    const sessionId = `drift-azure-session-${requests.length}`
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
  registerAzureWebhookJob(registry, () => ({ ...az.gitTokens, enabled: () => az.enabled.on }), () => bus)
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
  await az?.stop()
  if (!w) return
  const texts = [...log.lines, ...w.lines, ...answers, app.logs().map((e) => JSON.stringify(e)).join('\n'), JSON.stringify(await w.t.admin`select details from audit_events`), JSON.stringify(await w.t.admin`select payload from jobs`)].join('\n')
  expect(az.secrets.length).toBeGreaterThan(0)
  for (const s of az.secrets) expect(texts.includes(s)).toBe(false)
  await w.close()
}, 60_000)

beforeEach(() => {
  az.server.clearFaults()
  // clear of the hourly limit of new connections and of a wait that an earlier test ordered
  w.clock.now += 3_601_000
})

// ---- the acceptance criterion ----

describe('an Azure DevOps pull request naming a work item', () => {
  test('gets the status pending once, then succeeded with the verdict, and one comment; a push updates the same comment; the agent checks out the source branch', async () => {
    const r = await world()
    const { pr, head } = open(r, `${r.key}-1 Lock the account after three attempts`)
    await event(r, pr, head)
    await deliver()
    const [row] = await rowsOf(r, pr)
    expect(row).toMatchObject({ status: 'queued', headSha: head, repositoryPrivate: true })
    expect(statusesOf(pr)).toEqual([[1, 'pending', 'The drift check is queued.']])
    expect(pr.statuses[0]!.targetUrl).toBe(`${BASE}/o/${c.orgA.slug}/specs/${r.key}/settings/drift-checks?check=${row!.id}`)
    expect(seen).toContain('azure_devops_read_pull_request:200')
    expect(seen).toContain('azure_devops_status:200')

    answer({ [`${r.key}-1`]: 'matches' })
    const before = requests.length
    await agentRuns()
    const req = requests[before]!
    expect(req.checkout).toEqual({ repositoryPath: `${REPOSITORY_MOUNT_ROOT}/${r.fullName}`, ref: `refs/heads/${pr.source}`, diffBase: 'main', maxFiles: 300 })
    expect(req.prompt).toContain('Lock the account after three attempts')
    const [done] = await rowsOf(r, pr)
    expect(done).toMatchObject({ status: 'completed', conclusion: 'success', reason: null })
    expect(done!.counts).toMatchObject({ items: 1, matches: 1, uncovered: 2 })
    // running wrote nothing more: it was pending already
    expect(statusesOf(pr)).toEqual([[1, 'pending', 'The drift check is queued.'], [1, 'succeeded', '1 of 1 work item matches the spec']])
    const [comment, ...others] = commentsOf(pr)
    expect(others).toEqual([])
    expect(comment!.content).toContain('### Nexgile drift check: 1 of 1 work item matches the spec')
    expect(comment!.content).toContain(`${r.key}-1`)
    expect(comment!.content).toContain('- `src/other.ts`')
    expect(seen).toContain('azure_devops_comment_create:201')

    const listed = await app.call(P.viewer, 'GET', `${org()}/spec-projects/${r.projectId}/drift/checks?limit=10`)
    answers.push(listed.text)
    expect(listed.body.items[0]).toMatchObject({ id: row!.id, repository: { fullName: r.fullName, provider: 'azure_devops' }, pullRequest: { number: pr.id, url: `${r.url}/pullrequest/${pr.id}` }, checkRunUrl: null, conclusion: 'success' })
    expect((await app.call(P.ownerB, 'GET', `${org()}/spec-projects/${r.projectId}/drift/checks?limit=10`)).status).toBe(404)

    // a push: a status of its own, and the same comment with the new result
    const head2 = push(r, pr, 'export const ATTEMPTS = 4\n')
    await event(r, pr, head2)
    await deliver()
    answer({ [`${r.key}-1`]: 'differs' })
    await agentRuns()
    expect((await rowsOf(r, pr)).map((x) => [x.headSha, x.status, x.conclusion])).toEqual([[head, 'completed', 'success'], [head2, 'completed', 'neutral']])
    expect(statusesOf(pr).slice(2)).toEqual([[2, 'pending', 'The drift check is queued.'], [2, 'succeeded', '0 of 1 work item matches the spec (information only)']])
    expect(commentsOf(pr)).toMatchObject([{ thread: comment!.thread, id: comment!.id, content: expect.stringContaining('0 of 1 work item matches the spec') }])
    expect(seen).toContain('azure_devops_comment_update:200')

    // a person deleted the comment: the next result writes a new one
    pr.threads.find((t) => t.id === comment!.thread)!.deleted = true
    const head3 = push(r, pr, 'export const ATTEMPTS = 5\n')
    await event(r, pr, head3)
    await deliver()
    answer({ [`${r.key}-1`]: 'matches' })
    await agentRuns()
    expect(commentsOf(pr)).toHaveLength(1)
    expect(commentsOf(pr)[0]!.thread).not.toBe(comment!.thread)
  })

  test('a newer commit while the older head is still queued: only the newer one is shown, also when the older result comes late', async () => {
    const r = await world()
    const { pr, head } = open(r, `${r.key}-1 Queued then pushed`)
    await event(r, pr, head)
    await deliver()
    const head2 = push(r, pr, 'export const ATTEMPTS = 2\n')
    await event(r, pr, head2)
    await deliver()
    expect((await rowsOf(r, pr)).map((x) => x.status)).toEqual(['canceled', 'queued'])
    // Azure DevOps shows the last status of a name, whichever commit it is for: "cancelled" is not written over the new one
    expect(statusesOf(pr)).toEqual([[1, 'pending', 'The drift check is queued.'], [2, 'pending', 'The drift check is queued.']])
    await w.t.admin`delete from jobs where kind = ${DISPATCH_JOB}`
  })

  test('a difference the project fails on is failed; a check that compared nothing is notApplicable and gets no comment', async () => {
    const r = await world()
    expect((await app.call(P.owner, 'PATCH', `${org()}/spec-projects/${r.projectId}/drift/settings`, { conclusionOnDifference: 'failure' })).status).toBe(200)
    const { pr, head } = open(r, `${r.key}-1 Fails on differences`)
    await event(r, pr, head)
    await deliver()
    answer({ [`${r.key}-1`]: 'differs' })
    await agentRuns()
    expect((await rowsOf(r, pr))[0]).toMatchObject({ status: 'completed', conclusion: 'failure' })
    expect(statusesOf(pr).at(-1)).toEqual([1, 'failed', '0 of 1 work item matches the spec'])
    expect(commentsOf(pr)).toHaveLength(1)

    const hourly = env.perRepositoryPerHour
    env.perRepositoryPerHour = 1
    try {
      const over = open(r, `${r.key}-1 Over the hourly limit`)
      await event(r, over.pr, over.head)
      await deliver()
      expect((await rowsOf(r, over.pr))[0]).toMatchObject({ status: 'skipped', reason: 'hourly_limit', jobId: null })
      expect(statusesOf(over.pr)).toEqual([[1, 'notApplicable', 'Hourly limit for drift checks reached']])
      await allRun(GITHUB_WRITE_JOB)
      expect(commentsOf(over.pr)).toEqual([])
    } finally {
      env.perRepositoryPerHour = hourly
    }
  })

  test('a public project: its status and comment hold the counts and the link only', async () => {
    const r = await world({ public: true })
    const { pr, head } = open(r, `${r.key}-1 Public`)
    await event(r, pr, head)
    await deliver()
    expect((await rowsOf(r, pr))[0]).toMatchObject({ repositoryPrivate: false })
    answer({ [`${r.key}-1`]: 'partial' })
    await agentRuns()
    const [comment] = commentsOf(pr)
    expect(comment!.content).toContain('0 of 1 work item matches the spec')
    expect(comment!.content).toContain('[Details in Nexgile]')
    for (const word of ['src/lock.ts', 'src/other.ts', `${r.key}-1`]) expect(comment!.content).not.toContain(word)
    expect(statusesOf(pr).at(-1)).toEqual([1, 'succeeded', '0 of 1 work item matches the spec (information only)'])
  })
})

describe('DFT-2: what the code and the documents say differently', () => {
  test('is written down by the check, named in the comment, decided there too, and counts from the merge on', async () => {
    // the first test's project: each has a workspace, and an organisation's are limited
    const r = made[0]!
    const byId = new Map<number, FakePullRequest>()
    await differenceFromCheckToMerge({
      w, app, orgId: A, registry, bus, sctx, people: P, projectId: r.projectId, gitRepositoryId: r.gitRepositoryId, run,
      async check() {
        const { pr, head } = open(r, `${r.key}-1 Smaller basket table`, { files: BASKET_FILES })
        byId.set(pr.id, pr)
        await event(r, pr, head)
        await deliver()
        answer({ [`${r.key}-1`]: 'matches' }, BASKET_DIFFERENCES)
        await agentRuns()
        return pr.id
      },
      comment: (id) => {
        expect(commentsOf(byId.get(id)!)).toHaveLength(1)
        return commentsOf(byId.get(id)!)[0]!.content
      },
      status: (id) => String(statusesOf(byId.get(id)!).at(-1)![2]),
      async merge(id) {
        expect(r.repository.complete(id)).toBe(true)
        await bus.publish({ provider: 'azure_devops', orgId: A, repositoryId: r.gitRepositoryId, event: 'git.pullrequest.updated', action: null, deliveryId: `merged-${id}`, payload: { pullRequest: { number: id, state: 'completed', branch: byId.get(id)!.source, headSha: null, mergeCommitSha: null } } } as never)
      },
    })
  })
})

describe("tests of today's behaviour (IMP-2)", () => {
  test("a pull request of such an item: the tests that name a rule are found in Azure DevOps' changes, and a product file that moved is warned of at both places", async () => {
    // the first test's project: each has a workspace, and an organisation's are limited
    const r = made[0]!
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
    expect(commentsOf(pr)[0]!.content).toContain("**Tests of today's behaviour**\n- No file of the product is changed: only tests, and what tests read\n")
    expect([...(await w.t.admin`select tests from spec_rule_holds where project_id = ${r.projectId}`)]).toEqual([{ tests: ['test/lock.test.ts'] }])

    const head2 = r.repository.write(pr.source, { 'src/lock.ts': null, 'src/account/lock.ts': 'export const ATTEMPTS = 5\n' })
    await event(r, pr, head2)
    await deliver()
    answer({ [key]: 'matches' })
    await agentRuns()
    expect((await rowsOf(r, pr)).at(-1)).toMatchObject({ headSha: head2, conclusion: 'neutral', counts: { heldChanges: 2 } })
    expect(commentsOf(pr)[0]!.content).toContain('it changes files of the product: `src/account/lock.ts`, `src/lock.ts`')
  })
})

describe("the events of Azure DevOps' service hooks", () => {
  test('created starts a check; an update without a new commit does not; a push does; a draft waits until it is ready; abandoned, completed and the same event again start nothing', async () => {
    const r = await world()
    const send = await az.hook(app, P.owner, A, r.installationId)
    const jobs = async () => Number(((await w.t.admin`select count(*)::int as n from jobs where kind = ${PULL_REQUEST_JOB} and payload->>'repositoryId' = ${r.gitRepositoryId}`) as unknown as Array<{ n: number }>)[0]!.n)
    /** The event through the route, its job, and what that queued. */
    const heard = async (what: 'created' | 'updated', pr: FakePullRequest, id?: string) => {
      expect(await send(azurePullRequestEvent(what, r.repository, pr, id))).toBeLessThan(300)
      await allRun(AZURE_WEBHOOK_JOB)
      await deliver()
    }
    const { pr, head } = open(r, `${r.key}-1 Lock the account sooner`)
    const id = crypto.randomUUID()
    await heard('created', pr, id)
    await heard('created', pr, id)
    expect((await rowsOf(r, pr)).map((x) => [x.headSha, x.status])).toEqual([[head, 'queued']])
    expect(statusesOf(pr)).toEqual([[1, 'pending', 'The drift check is queued.']])
    // a vote, a new title, a reviewer: Azure DevOps says "updated" to all of them
    await heard('updated', pr)
    expect([await jobs(), statusesOf(pr).length]).toEqual([1, 1])
    const head2 = push(r, pr, 'export const ATTEMPTS = 1\n')
    await heard('updated', pr)
    expect((await rowsOf(r, pr)).map((x) => [x.headSha, x.status])).toEqual([[head, 'canceled'], [head2, 'queued']])

    const draft = open(r, `${r.key}-1 Not yet`, { draft: true })
    await heard('created', draft.pr)
    expect(await rowsOf(r, draft.pr)).toEqual([])
    draft.pr.draft = false
    await heard('updated', draft.pr)
    expect((await rowsOf(r, draft.pr)).map((x) => [x.headSha, x.status])).toEqual([[draft.head, 'queued']])

    const before = await jobs()
    const left = open(r, `${r.key}-1 Abandoned`)
    r.repository.abandon(left.pr.id)
    await heard('updated', left.pr)
    const done = open(r, `${r.key}-1 Completed`, { files: { 'src/events.ts': 'export {}\n' } })
    expect(r.repository.complete(done.pr.id)).toBe(true)
    await heard('updated', done.pr)
    expect([await jobs(), await rowsOf(r, left.pr), await rowsOf(r, done.pr)]).toEqual([before, [], []])
    await w.t.admin`delete from jobs where kind = ${DISPATCH_JOB}`
  })
})

describe('pull requests that get no check', () => {
  test('a draft until it is ready, a fork although forks are on, one that was abandoned or completed, the kill switches, and a connection that may not write', async () => {
    const r = await world()
    expect((await app.call(P.owner, 'PATCH', `${org()}/spec-projects/${r.projectId}/drift/settings`, { forkPullRequests: true })).status).toBe(200)
    const before = ['draft', 'fork', 'closed'].map((why) => skipped(why))
    const nothing = async (x: { pr: FakePullRequest; head: string }, on: Repo = r) => {
      await event(on, x.pr, x.head)
      await deliver()
      expect([await rowsOf(on, x.pr), statusesOf(x.pr), commentsOf(x.pr)]).toEqual([[], [], []])
    }
    const draft = open(r, `${r.key}-1 Not yet`, { draft: true })
    await nothing(draft)
    draft.pr.draft = false
    await event(r, draft.pr, draft.head)
    await deliver()
    expect(statusesOf(draft.pr)).toHaveLength(1)
    // the same head again: the check is there
    await event(r, draft.pr, draft.head)
    await deliver()
    expect([(await rowsOf(r, draft.pr)).length, statusesOf(draft.pr).length]).toEqual([1, 1])
    await w.t.admin`delete from jobs where kind = ${DISPATCH_JOB}`

    await nothing(open(r, `${r.key}-1 From a fork`, { fork: true }))
    const abandoned = open(r, `${r.key}-1 Abandoned`)
    r.repository.abandon(abandoned.pr.id)
    await nothing(abandoned)
    const completed = open(r, `${r.key}-1 Completed`, { files: { 'src/done.ts': 'export {}\n' } })
    expect(r.repository.complete(completed.pr.id)).toBe(true)
    await nothing(completed)
    expect(['draft', 'fork', 'closed'].map((why, i) => skipped(why) - before[i]!)).toEqual([1, 1, 2])

    flag.on = false
    await nothing(open(r, `${r.key}-1 Drift checks off`))
    flag.on = true
    // Azure DevOps switched off: it is not asked
    az.enabled.on = false
    az.asked()
    await nothing(open(r, `${r.key}-1 Azure DevOps off`))
    expect(az.asked()).toEqual([])
    az.enabled.on = true

    r.repository.denyPullRequests.add(r.clientId)
    await nothing(open(r, `${r.key}-1 Read only`))
    expect(skipped('read_only')).toBe(1)
  })
})

describe('while the check waits, and writes that fail', () => {
  test('abandoned before the job starts: no runner; the status ends notApplicable and no comment', async () => {
    const r = await world()
    const { pr, head } = open(r, `${r.key}-1 Closed early`)
    await event(r, pr, head)
    await deliver()
    r.repository.abandon(pr.id)
    answer({ [`${r.key}-1`]: 'matches' })
    await agentRuns()
    const [row] = await rowsOf(r, pr)
    expect([row!.status, row!.reason]).toEqual(['completed', 'could_not_run:target_gone'])
    expect(requests.some((x) => x.jobId === row!.jobId)).toBe(false)
    expect(statusesOf(pr).at(-1)).toEqual([1, 'notApplicable', 'The drift check could not run'])
    expect(commentsOf(pr)).toEqual([])
  })

  test('a refused sign-in makes the row stale at once; down, after four attempts; Retry writes it; a wait is waited for', async () => {
    const r = await world()
    const statuses = { method: 'POST', path: /\/statuses/ }
    const lost = open(r, `${r.key}-1 Refused`)
    await event(r, lost.pr, lost.head)
    await allRun(PULL_REQUEST_JOB)
    r.organisation.removeUser(r.clientId)
    await allRun(GITHUB_WRITE_JOB)
    expect((await rowsOf(r, lost.pr)).map((x) => [x.status, x.staleFrom, x.githubError])).toEqual([['stale', 'queued', 'github_access_lost']])
    expect(log.lines.some((l) => l.includes('"event":"drift.github_write_failed"') && l.includes('"op":"azure_devops_status"'))).toBe(true)
    r.organisation.user(r.clientId, { projects: { 'Fabrikam Fiber': 'contributor' } })

    const down = open(r, `${r.key}-1 Down`)
    await event(r, down.pr, down.head)
    await allRun(PULL_REQUEST_JOB)
    const undo = az.server.fail({ ...statuses, times: Number.POSITIVE_INFINITY }, { kind: 'status', status: 500 })
    for (let attempt = 1; attempt <= 3; attempt++) expect((await run(GITHUB_WRITE_JOB)).filter(Boolean)).toHaveLength(1)
    await allRun(GITHUB_WRITE_JOB)
    const [row] = await rowsOf(r, down.pr)
    expect([row!.status, row!.githubError]).toEqual(['stale', 'github_unavailable'])
    undo()
    expect(statusesOf(down.pr)).toEqual([])
    expect((await app.call(P.viewer, 'POST', `${org()}/drift-checks/${row!.id}/retry`)).status).toBe(403)
    expect((await app.call(P.owner, 'POST', `${org()}/drift-checks/${row!.id}/retry`)).status).toBe(202)
    await allRun(GITHUB_WRITE_JOB)
    expect(statusesOf(down.pr)).toEqual([[1, 'pending', 'The drift check is queued.']])

    const waited = open(r, `${r.key}-1 Limited`)
    await event(r, waited.pr, waited.head)
    await allRun(PULL_REQUEST_JOB)
    az.server.fail(statuses, { kind: 'status', status: 429, retryAfter: 600 })
    expect((await run(GITHUB_WRITE_JOB)).map((e) => e?.name)).toEqual(['RetryJobAt'])
    expect(statusesOf(waited.pr)).toEqual([])
    w.clock.now += 601_000
    await allRun(GITHUB_WRITE_JOB)
    expect(statusesOf(waited.pr)).toEqual([[1, 'pending', 'The drift check is queued.']])
    await w.t.admin`delete from jobs where kind = ${DISPATCH_JOB}`
  })
})
