/**
 * What the integration tests of the automatic review stand on (PRQ-1): PostgreSQL, the made-up GitHub whose signed webhooks go to this process's
 * real webhook route, the real jobs, and a runner whose agent answers as a test says. Time goes on only when a test says so (`later`).
 */
import { createHmac } from 'node:crypto'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { specAgentCheckoutProblem, type SpecAgentJobRequest, type SpecAgentJobResult } from '@nexgile/spec-model'
import { startFakeGitHub, type FakeGitHub } from '../../../../../infra/dev/fake-github/server.ts'
import type { Pull, ReviewComment } from '../../../../../infra/dev/fake-github/state.ts'
import { shareAiConnection } from '../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../test/helpers/fake-runner-calls.ts'
import { testFixtures } from '../../../test/helpers/github-world.ts'
import { githubConfigOf } from '../../../test/helpers/github.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../audit/sink.ts'
import type { AppDeps } from '../../http/deps.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../jobs/registry.ts'
import { runWebhookJob, WEBHOOK_JOB } from '../../modules/git/github/webhooks.ts'
import { REPOSITORY_MOUNT_ROOT } from '../../modules/runners/control.ts'
import { createRunnerServices, type RunnerServices } from '../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { forgetRunnerWorkspace } from '../../specs/agent-jobs/runner-workspace.ts'
import { APPROVAL_JOB, TOGETHER_MS } from '../approvals/store.ts'
import { APPROVE_FLAG, REVIEW_FLAG, REVIEW_LIMITS, reviewEnv, type ReviewEnv } from '../env.ts'
import { registerReviewJobs, subscribeApprovalDeliveries, subscribeReviewDeliveries } from '../index.ts'
import { PULL_REQUEST_JOB } from '../pull-request-job.ts'
import { REVIEW_CHECK_NAME, SUMMARY_MARK } from '../host.ts'
import { GITHUB_WORDS } from '../hosts/words.ts'
import { resetReviewsForTests, reviewsIdle } from '../run.ts'
import { RUN_JOB, SHOW_JOB } from '../store.ts'

export const REPO = 'octo-org/alpha'
export const PUBLIC_REPO = 'octo-org/beta'
const PERMISSIONS = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }
const ENGINE = 'engine-ws-review'

export interface Said {
  file: string
  line: number
  endLine?: number
  code?: string
  severity?: string
  certainty?: string
  category?: string
  title: string
  reason?: string
  failure?: string
  suggestion?: string | null
  kind?: string | null
  rule?: string | null
}
export interface LookAnswer { findings: Said[]; earlier?: Array<{ id: string; state: string }>; summary?: string }
export interface CheckAnswer { findings: Array<{ id: string; holds: boolean; severity?: string; certainty?: string }>; earlier?: Array<{ id: string; state: string }> }
export type Scripted<T> = T | string | Partial<SpecAgentJobResult> | null

export interface Row {
  id: string
  headSha: string
  status: string
  step: string
  reason: string | null
  trigger: string
  tries: number
  asked: number
  takenOver: number
  counts: Record<string, number> | null
  notRead: Array<{ path: string; why: string }> | null
  costUsd: number
  inputTokens: number
  model: string | null
  workspaceId: string | null
  checkRunId: number | null
  hostError: string | null
  summary: string | null
  maxCostUsd: number
  limitedBy: string | null
  rules: { branch: string; commit: string; files: Array<{ path: string; state: string }> } | null
  isOver: boolean
}
export interface FoundRow { kind: string | null; rule: string | null; rulePath: string | null; id: string; path: string; side: string | null; line: number | null; status: string; written: string | null; severity: string; title: string; code: string; reason: string; suggestion: string | null; solvedSha: string | null; closedBy: string | null; commentId: number | null }

export const fencedJson = (v: unknown): string => `I read the change.\n\n\`\`\`json\n${JSON.stringify(v, null, 2)}\n\`\`\`\n`
export const isLook = (req: SpecAgentJobRequest): boolean => req.prompt.startsWith('# Agent job: review of a pull request')
const idsIn = (prompt: string, tag: string): string[] => [...prompt.matchAll(new RegExp(`<untrusted_${tag} id="([EF]\\d+)"`, 'g'))].map((m) => m[1]!)

/** A second reader who confirms everything. */
const confirmed = (req: SpecAgentJobRequest): CheckAnswer => ({ findings: idsIn(req.prompt, 'finding').map((id) => ({ id, holds: true })), earlier: idsIn(req.prompt, 'earlier_finding').map((id) => ({ id, state: 'solved' })) })

export class ReviewWorld {
  /** Milliseconds that the service's clock is ahead of the real one. */
  skew = 0
  readonly log = createCapturingLogger({ env: 'test', version: 'test' })
  readonly requests: SpecAgentJobRequest[] = []
  readonly numbers: string[] = []
  /** Every event that GitHub sent. */
  readonly deliveries: Array<{ event: string; id: string; body: string }> = []
  readonly registry = new JobRegistry()
  /** What the agents answer. `null`: nothing, the turn goes on. */
  look: (req: SpecAgentJobRequest) => Scripted<LookAnswer> = () => ({ findings: [] })
  check: (req: SpecAgentJobRequest) => Scripted<CheckAnswer> = confirmed
  /** Before the answer of `specs:runAgentJob` itself. */
  begin: ((req: SpecAgentJobRequest) => unknown) | null = null
  /** Turns that the runner still has, by their number. */
  readonly turns = new Map<string, { sessionId: string; result: SpecAgentJobResult | null }>()
  gh!: FakeGitHub
  w!: OrgsWorld
  c!: TwoOrgContext
  env!: ReviewEnv
  runner: FakeRunnerCalls = createFakeRunnerCalls()
  runners!: RunnerServices
  provider = new FakeRunnerProvider()
  queue!: JobQueue
  readonly repoId = {} as Record<string, string>
  /** The jobs of the hosts' webhooks. */
  protected readonly hooks: string[] = [WEBHOOK_JOB]
  private stopDeliveries: () => void = () => {}
  private forwarder!: ReturnType<typeof Bun.serve>
  private branches = 0

  get A(): string {
    return this.c.orgA.id
  }
  now = (): number => Date.now() + this.skew

  async start(tag: string): Promise<this> {
    this.forwarder = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: async (req) => {
        const headers: Record<string, string> = {}
        for (const h of ['content-type', 'x-github-event', 'x-github-delivery', 'x-hub-signature-256', 'user-agent']) headers[h] = req.headers.get(h) ?? ''
        const body = await req.text()
        this.deliveries.push({ event: headers['x-github-event']!, id: headers['x-github-delivery']!, body })
        const res = await this.w.fetch(`${BASE}/api/v1/webhooks/github`, { method: 'POST', headers, body })
        return new Response(await res.text(), { status: res.status })
      },
    })
    this.gh = await startFakeGitHub({ port: 0, fixtures: testFixtures(), lazyRepos: true, webhookTarget: `http://127.0.0.1:${this.forwarder.port}/` })
    this.w = await orgsWorld({ config: { github: githubConfigOf(this.gh), rateLimitFactor: 1000 } })
    const { w } = this
    this.c = await twoOrgs(w, tag)
    this.queue = createJobQueue(w.t.db)
    const { owner } = this.c.members.A
    // by the service's clock: what GitHub says later is newer
    const at = new Date(w.clock.now)
    const installationId = Bun.randomUUIDv7()
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${installationId}, ${this.A}, 'github', '42', 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${owner.userId}, ${at}, ${at})`
    for (const [name, ext, isPrivate] of [[REPO, 50_001, true], [PUBLIC_REPO, 50_002, false]] as const) {
      const id = (this.repoId[name] = Bun.randomUUIDv7())
      await w.t.admin`
        insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
        values (${id}, ${this.A}, ${installationId}, 'github', ${String(ext)}, ${name}, 'main', ${isPrivate}, ${`${this.gh.webUrl}/${name}`}, ${`${this.gh.webUrl}/${name}.git`}, ${at})`
    }
    // on a public repository nobody writes but who was given the right
    await this.maySay(PUBLIC_REPO, this.gh.state.fixtures.users[0]!.login, 'write')
    await shareAiConnection(w, owner, this.A)
    this.runners = createRunnerServices({ config: w.config, db: w.t.db, logger: w.deps.logger, metrics: w.deps.metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: this.provider, inProcess: false })
    this.agent()
    this.env = {
      ...reviewEnv(await this.depsOf()), logger: this.log.logger, now: this.now, runnerCalls: this.runner.deps, runners: this.runners, codeIndex: null,
      limits: { ...REVIEW_LIMITS, tickMs: 50, timeoutMs: 20_000, startingMs: 5_000 },
      metrics: {
        reviews: { inc: (l) => void this.numbers.push(`review:${l?.status}:${l?.reason}`) },
        seconds: { observe: () => void this.numbers.push('seconds') },
        findings: { inc: (l, n) => void this.numbers.push(`finding:${l?.severity}${n === undefined ? '' : `:${n}`}`) },
        approvals: { inc: (l) => void this.numbers.push(`approval:${l?.end}:${l?.why}`) },
      },
    }
    this.registry.register(WEBHOOK_JOB, { samplePayload: { provider: 'github', deliveryId: 'd' }, maxAttempts: 3, handler: (payload, ctx) => runWebhookJob(w.deps.git, payload, ctx) })
    registerReviewJobs(this.registry, () => this.env)
    const stops = [subscribeReviewDeliveries(w.deps.git.bus, () => this.env), subscribeApprovalDeliveries(w.deps.git.bus, () => this.env)]
    this.stopDeliveries = () => stops.forEach((stop) => stop())
    await this.switchTo(true)
    return this
  }

  /** What the reviews get of the process. The world of the other hosts puts theirs in. */
  protected async depsOf(): Promise<AppDeps> {
    return this.w.deps
  }

  /** The runner: it knows a turn that it had before, as the real one does. */
  private agent(): void {
    const { runner } = this
    forgetRunnerWorkspace()
    runner.onCall('workspaces:get', () => [{ id: ENGINE, rootPath: '/data/config/workspaces/cloud' }])
    runner.onCall('specs:runAgentJob', async (args) => {
      const req = args[1] as SpecAgentJobRequest
      const known = this.turns.get(req.jobId)
      if (known) {
        if (known.result) this.answer(known.result)
        return { sessionId: known.sessionId, checkout: { commit: known.result?.checkout?.commit ?? this.commitOf(req) } }
      }
      this.requests.push(req)
      // the runner refuses other refs before it asks Git
      const problem = specAgentCheckoutProblem(req.checkout!)
      if (problem) throw new Error(`the runner takes no such checkout: ${problem} of ${JSON.stringify(req.checkout)}`)
      const early = await this.begin?.(req)
      if (early !== undefined && early !== null) return early
      const sessionId = `session-${this.requests.length}`
      const commit = this.commitOf(req)
      const said = isLook(req) ? this.look(req) : this.check(req)
      const turn: { sessionId: string; result: SpecAgentJobResult | null } = { sessionId, result: null }
      this.turns.set(req.jobId, turn)
      if (said !== null) {
        const usage = { model: 'deepseek-chat', inputTokens: 1_000, outputTokens: 200, costUsd: 0.01 }
        const isWhole = typeof said === 'object' && !('findings' in said)
        turn.result = { jobId: req.jobId, sessionId, ok: true, usage, checkout: { commit }, ...(isWhole ? (said as Partial<SpecAgentJobResult>) : { reply: typeof said === 'string' ? said : fencedJson({ summary: 'It changes a sum.', earlier: [], ...said }) }) }
        this.answer(turn.result)
      }
      return { sessionId, checkout: { commit } }
    })
    runner.onCall('specs:cancelAgentJob', (args) => {
      this.turns.delete(String(args[1]))
      return { stopped: true, usage: { model: 'deepseek-chat', inputTokens: 500, outputTokens: 10, costUsd: 0.005 } }
    })
  }

  /** Before each test: the agents find nothing, and nothing of the test before is left, also when that one failed. */
  async clean(): Promise<void> {
    this.look = () => ({ findings: [] })
    this.check = confirmed
    this.begin = null
    this.gh.clearFaults()
    resetReviewsForTests(true)
    const at = new Date(this.now())
    await this.w.t.admin`update pull_request_reviews set status = 'canceled', reason = 'closed', holder = null, held_until = null, work = null, finished_at = ${at}, reported_at = ${at} where finished_at is null`
    await this.w.t.admin`delete from jobs where kind like 'review.%' and status in ('queued', 'failed')`
    await this.w.t.admin`delete from review_approval_rules`
    await this.w.t.admin`delete from review_approvals`
    this.requests.length = this.numbers.length = 0
    this.turns.clear()
  }

  answer(result: SpecAgentJobResult): void {
    setTimeout(() => void this.runner.push('specs:agentJobFinished', [ENGINE, result]), 5)
  }

  protected commitOf(req: SpecAgentJobRequest): string {
    const repo = req.checkout!.repositoryPath.slice(REPOSITORY_MOUNT_ROOT.length + 1)
    return this.head(Number(/^refs\/pull\/(\d+)\/head$/.exec(req.checkout!.ref)![1]), repo)
  }

  async close(): Promise<string[]> {
    this.stopDeliveries()
    await this.runners?.close()
    this.forwarder?.stop(true)
    const tokens = [...(this.gh?.state.installationTokens.keys() ?? [])]
    await this.gh?.stop()
    const lines = [...this.log.lines, ...(this.w?.lines ?? [])]
    await this.w?.close()
    return lines.filter((l) => tokens.some((t) => l.includes(t)) || /\bghs_[A-Za-z0-9]{8}/.test(l))
  }

  // ── jobs ──────────────────────────────────────────────────────────────────

  /** Runs the jobs of `kind` that are due by the service's clock, as the worker does. */
  async run(kind: string, opts: { places?: number } = {}): Promise<Array<Error | null>> {
    const { w, registry, queue } = this
    await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed') and run_at > now() and run_at <= ${new Date(this.now())}`
    const def = registry.get(kind)!
    // as many at once as a worker takes
    const jobs = await queue.claim('review-test', [kind], opts.places ?? 8, 120)
    return Promise.all(jobs.map(async (job) => {
      const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: this.log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(this.now()) }
      try {
        await def.handler(job.payload, ctx)
        await queue.complete(job.id, 'review-test')
        return null
      } catch (err) {
        await queue.fail(job.id, 'review-test', err, err instanceof RetryJobAt ? { retryAt: err.retryAt } : undefined)
        // the queue waits a day at most, by the clock of the database, and these tests go on by weeks
        if (err instanceof RetryJobAt) await w.t.admin`update jobs set run_at = ${err.retryAt} where id = ${job.id} and status in ('queued', 'failed')`
        return err as Error
      }
    }))
  }

  /** From the webhooks to the last job that is due, with everything that they begin. */
  async settle(opts: { idle?: boolean } = {}): Promise<Error[]> {
    const errors: Error[] = []
    for (let quiet = 0; quiet < 2; ) {
      let ran = 0
      for (const kind of [...this.hooks, PULL_REQUEST_JOB, SHOW_JOB, RUN_JOB, APPROVAL_JOB]) {
        const done = await this.run(kind)
        ran += done.length
        errors.push(...done.filter((e): e is Error => e !== null))
      }
      if (opts.idle !== false) await reviewsIdle()
      quiet = ran === 0 ? quiet + 1 : 0
    }
    return errors
  }

  /** A whole window before the next look of a rule: none comes while a test opens its pull request and prepares what the look is to find. */
  beforeALook(): void {
    this.skew += TOGETHER_MS - (this.now() % TOGETHER_MS)
    this.w.clock.now = Math.max(this.w.clock.now, this.now())
  }

  /** Time goes on until what waits for others to join it is due, such as a look of a rule at a pull request (PRQ-9). */
  async looked(ms = 11_000): Promise<Error[]> {
    const errors = await this.settle()
    this.skew += ms
    this.w.clock.now = Math.max(this.w.clock.now, this.now())
    return [...errors, ...(await this.settle())]
  }

  /** Waits until `holds`, or fails. */
  async until(holds: () => boolean | Promise<boolean>, what = 'it'): Promise<void> {
    for (let i = 0; i < 400; i++) {
      if (await holds()) return
      await Bun.sleep(25)
    }
    throw new Error(`waited in vain: ${what}`)
  }

  // ── GitHub ────────────────────────────────────────────────────────────────

  async dev(path: string, body: Record<string, unknown> = {}): Promise<{ number: number; delivery: string }> {
    const res = await fetch(`${this.gh.apiUrl}/_dev/pulls/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (!res.ok) throw new Error(`_dev/pulls/${path} answered ${res.status} ${await res.text()}`)
    return (await res.json()) as { number: number; delivery: string }
  }
  /** Files on the base branch (null takes one away), through a merged pull request. */
  async onMain(files: Record<string, string | null>, repo = REPO, links: Record<string, string> = {}): Promise<void> {
    const was = this.isOn
    await this.switchTo(false)
    const { number } = await this.dev(repo, { title: 'Before', head: `base-${++this.branches}`, files, links })
    await this.dev(`${repo}/${number}/merge`)
    await this.settle()
    await this.switchTo(was)
  }
  async open(files: Record<string, string | null>, more: Record<string, unknown> = {}, repo = REPO): Promise<number> {
    return (await this.dev(repo, { title: 'Add up the orders', body: 'The total of all orders.', head: `change-${++this.branches}`, files, ...more })).number
  }
  /** What an account may do in a repository there. */
  async maySay(repo: string, login: string, role: string): Promise<void> {
    const res = await fetch(`${this.gh.apiUrl}/_dev/repos/${repo}/collaborators`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login, role }) })
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`)
  }
  /** An event as GitHub sends it, once more or changed. */
  async deliver(event: string, body: string, id: string = crypto.randomUUID(), signature?: string): Promise<number> {
    const signed = signature ?? `sha256=${createHmac('sha256', this.gh.webhookSecret).update(body).digest('hex')}`
    const res = await this.w.fetch(`${BASE}/api/v1/webhooks/github`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-github-delivery': id, 'x-hub-signature-256': signed, 'user-agent': 'GitHub-Hookshot/test' }, body })
    await res.text()
    return res.status
  }
  push(n: number, files: Record<string, string | null>, more: Record<string, unknown> = {}, repo = REPO): Promise<unknown> {
    return this.dev(`${repo}/${n}/push`, { files, ...more })
  }
  pull(n: number, repo = REPO): Pull {
    return this.gh.state.pull(repo, n)!
  }
  head(n: number, repo = REPO): string {
    return this.gh.state.headSha(this.pull(n, repo))!
  }
  comments(n: number, repo = REPO): ReviewComment[] {
    return this.pull(n, repo).reviewComments
  }
  summaries(n: number, repo = REPO): string[] {
    return this.pull(n, repo).comments.filter((c) => c.body.startsWith(GITHUB_WORDS.hidden(SUMMARY_MARK))).map((c) => c.body)
  }
  checks(n: number, sha: string | undefined = undefined, repo = REPO) {
    sha ??= this.head(n, repo)
    return this.gh.state.checkRuns.filter((r) => r.repo === repo && r.headSha === sha && r.name === REVIEW_CHECK_NAME)
  }

  // ── the database ──────────────────────────────────────────────────────────

  private isOn = false
  /** The switch `cloud.auto_review`, as an operator sets it. */
  async switchTo(on: boolean): Promise<void> {
    this.isOn = on
    const rules = { enabled: on, percent: on ? 100 : 0 }
    await this.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${REVIEW_FLAG}, ${rules}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await this.w.deps.flags.refresh()
  }

  /** The switch `cloud.auto_approve` (PRQ-9). */
  async approveBySwitch(on: boolean): Promise<void> {
    const rules = { enabled: on, percent: on ? 100 : 0 }
    await this.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${APPROVE_FLAG}, ${rules}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
    await this.w.deps.flags.refresh()
  }

  async turnOn(repo = REPO, body: Record<string, unknown> = { isOn: true }): Promise<void> {
    const res = await this.w.call(this.c.members.A.owner, 'PUT', `/api/v1/orgs/${this.A}/review/repositories/${this.repoId[repo]}`, body)
    if (res.status !== 200) throw new Error(`${res.status} ${res.text}`)
  }
  rows(n: number, repo = REPO): Promise<Row[]> {
    return this.w.t.admin`
      select id, head_sha as "headSha", status, step, reason, trigger, tries, asked, taken_over as "takenOver", counts, not_read as "notRead", cost_usd::float8 as "costUsd", input_tokens::float8 as "inputTokens", model,
        workspace_id as "workspaceId", check_run_id::float8 as "checkRunId", host_error as "hostError", summary,
        max_cost_usd::float8 as "maxCostUsd", limited_by as "limitedBy", rules, is_over as "isOver"
      from pull_request_reviews where repository_id = ${this.repoId[repo]!} and pr_number = ${n} order by created_at, id` as unknown as Promise<Row[]>
  }
  found(n: number, repo = REPO): Promise<FoundRow[]> {
    return this.w.t.admin`
      select kind, rule, rule_path as "rulePath", id, path, side, line, status, written, severity, title, code, reason, suggestion, solved_sha as "solvedSha", closed_by as "closedBy", comment_id::float8 as "commentId"
      from pull_request_review_findings where repository_id = ${this.repoId[repo]!} and pr_number = ${n} order by created_at, line, id` as unknown as Promise<FoundRow[]>
  }
}
