/**
 * What the integration tests of the searches stand on (SCN-2): PostgreSQL, a Git host in memory, the real jobs, and a runner that really surveys and reads the made-up repository, whose agents
 * follow a simple rule: a line with `WEAK <kind> <words>` is a weakness, one with `LOOKS <kind> <words>` only looks like one, and the second agent finds that out. Time goes on
 * only when a test says so (`skew`).
 */
import { createJobQueue, type JobQueue } from '@nexgile/db'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { type ReadCodeAnswer, type ReadCodeRequest, surveyRepository, type SurveyAnswer, type SurveyRequest } from '@nexgile/shared/security-scan/survey'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { type Answer, orgsWorld, type OrgsWorld, type Person, twoOrgs, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import { JobRegistry, type JobContext, RetryJobAt } from '../../../jobs/registry.ts'
import { createRunnerServices, type RunnerServices } from '../../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../../modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { forgetRunnerWorkspace } from '../../../specs/agent-jobs/runner-workspace.ts'
import { InMemoryGitHostClient } from '../../../specs/repo-sync/__tests__/memory-host.ts'
import { SEARCH_LIMITS, type SearchEnv, searchEnv, WEAKNESS_SEARCH_FLAG } from '../env.ts'
import { registerCodeSearchJobs } from '../index.ts'
import { resetSearchesForTests, searchesIdle } from '../run.ts'
import { DUE_JOB } from '../schedule.ts'
import { RUN_JOB } from '../store.ts'

export const REPO = 'acme/shop-demo'
const ENGINE = 'engine-ws-search'
const COST = { targets: 0.03, follow: 0.05, disprove: 0.02 }

export type Step = 'targets' | 'follow' | 'disprove'
/** What an agent says instead of what it found: a text, a part of a result, or nothing at all (`null`: the turn goes on). */
export type Scripted = undefined | null | string | Partial<SpecAgentJobResult>

export const fenced = (v: unknown): string => `I read the code.\n\n\`\`\`json\n${JSON.stringify(v, null, 2)}\n\`\`\`\n`
export const stepOf = (req: SpecAgentJobRequest): Step => (/^# Agent job: (?:try to disprove|look for users)/.test(req.prompt) ? 'disprove' : req.prompt.startsWith('# Agent job: search one part') ? 'follow' : 'targets')
/** The files that a question is about. */
export const filesIn = (req: SpecAgentJobRequest): string[] => [.../<untrusted_part [^>]*>([\s\S]*)<\/untrusted_part>/.exec(req.prompt)![1]!.matchAll(/^(\S+) \(\d+ lines\)$/gm)].map((m) => m[1]!)

/** A made-up file with a way in, and the lines of its marks: `WEAK sql_injection Words` or `LOOKS sql_injection Words`. */
export const page = (name: string, ...marks: string[]): string =>
  [
    `import { app, db } from '../app'`, '',
    ...marks.flatMap((mark, i) => [
      `app.get('/${name}/${i}/:id', async (req, res) => {`,
      `  const wanted = req.params.id`,
      `  const rows = await db.query('select * from ${name}_${i} where id = ' + wanted) // ${mark}`,
      `  res.json(rows)`, `})`, '',
    ]),
    ...(marks.length === 0 ? [`app.get('/${name}', (req, res) => res.json(db.query('select 1 from ${name} where id = $1', [req.query.id])))`] : []),
  ].join('\n')

export interface FoundRow {
  id: string
  title: string
  kind: string
  state: string
  severity: string
  path: string
  line: number
  steps: string[]
  code: { startLine: number; lines: string[] } | null
  area: string
  amount: { value: number; unit: string; of: string | null } | null
  description: string | null
}

export class SearchWorld {
  skew = 0
  readonly log = createCapturingLogger({ env: 'test', version: 'test' })
  readonly registry = new JobRegistry()
  readonly numbers: string[] = []
  /** Every question that a runner began. */
  readonly questions: Array<{ id: string; step: Step; request: SpecAgentJobRequest }> = []
  /** Every survey that a runner made. */
  readonly surveys: SurveyRequest[] = []
  readonly turns = new Map<string, { sessionId: string; result: SpecAgentJobResult | null }>()
  /** A test says something else for the agent. */
  script: (step: Step, req: SpecAgentJobRequest) => Scripted | Promise<Scripted> = () => undefined
  /** Before the answer to any call of the runner; what it throws is the answer. */
  before: (channel: string, args: unknown[]) => unknown = () => undefined
  /** What the code graph says; a test sets it. */
  graph: unknown = { state: 'failed', code: 'not_available' }
  hasGraph = true
  /** How long an agent works. */
  agentMs = 2
  cost: Record<Step, number> = { ...COST }
  w!: OrgsWorld
  c!: TwoOrgContext
  env!: SearchEnv
  git!: InMemoryGitHostClient
  runner: FakeRunnerCalls = createFakeRunnerCalls()
  runners!: RunnerServices
  provider = new FakeRunnerProvider()
  queue!: JobQueue
  repositoryId = ''
  private count = 0

  get A(): string {
    return this.c.orgA.id
  }
  get owner(): Person {
    return this.c.members.A.owner
  }
  now = (): number => Date.now() + this.skew

  async start(tag: string): Promise<this> {
    this.w = await orgsWorld({ config: { rateLimitFactor: 1000 } })
    const { w } = this
    this.c = await twoOrgs(w, tag)
    this.queue = createJobQueue(w.t.db)
    await shareAiConnection(w, this.owner, this.A)
    this.runners = createRunnerServices({ config: w.config, db: w.t.db, logger: w.deps.logger, metrics: w.deps.metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: this.provider, inProcess: false })
    this.play()
    // the routes of the app use the same runners and the same Git host
    const host = () => this.git
    this.env = {
      ...searchEnv(w.deps), logger: this.log.logger, now: this.now, runnerCalls: this.runner.deps, runners: this.runners, hasRunners: () => true, hasCodeGraph: () => this.hasGraph, pauseMs: 5, source: { db: w.t.db, host, isHostOn: () => true },
      limits: { ...SEARCH_LIMITS, tickMs: 50, timeoutMs: 20_000, startingMs: 5_000 },
      metrics: { searches: { inc: (l) => void this.numbers.push(`search:${l?.status}:${l?.reason}`) }, claims: { inc: (l, n) => void (n && this.numbers.push(`claim:${l?.end}:${n}`)) } },
    }
    registerCodeSearchJobs(this.registry, () => this.env)
    await this.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${WEAKNESS_SEARCH_FLAG}, '{"enabled": true, "percent": 100}'::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
    await w.deps.flags.refresh()
    return this
  }

  async close(): Promise<void> {
    resetSearchesForTests(true)
    await this.runners?.close()
    await this.w?.close()
  }

  /** A new repository with these files, and nothing of the test before. */
  async anew(files: Record<string, string>, more: { provider?: string } = {}): Promise<void> {
    resetSearchesForTests(true)
    this.script = () => undefined
    this.before = () => undefined
    this.hasGraph = true
    this.agentMs = 2
    this.cost = { ...COST }
    this.env.limits = { ...this.env.limits, questionsAtOnce: 2, tries: 2, troubles: 8, againMs: 20_000 }
    this.questions.length = this.surveys.length = this.numbers.length = 0
    this.turns.clear()
    forgetRunnerWorkspace()
    await this.w.t.admin`delete from jobs where kind like 'code_search.%'`
    await this.w.t.admin`delete from code_searches`
    // the workspaces of the tests before would keep the places of the organisation
    await this.w.t.admin`delete from workspace_line`
    await this.w.t.admin`delete from workspaces where kind = 'search_agent'`
    this.git = new InMemoryGitHostClient('main', files)
    const [installation, n, at] = [Bun.randomUUIDv7(), ++this.count, new Date()]
    this.repositoryId = Bun.randomUUIDv7()
    const { admin } = this.w.t
    await admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${installation}, ${this.A}, 'github', ${String(910_000 + n)}, ${`acme-${n}`}, 'organization', 'selected', '{"metadata": "read"}'::jsonb, ${this.owner.userId}, ${at}, ${at})`
    await admin`update repositories set full_name = full_name || '-' || id where full_name = ${REPO}`
    await admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${this.repositoryId}, ${this.A}, ${installation}, ${more.provider ?? 'github'}, ${String(920_000 + n)}, ${REPO}, 'main', true, ${`https://github.com/${REPO}`}, ${`https://github.com/${REPO}.git`}, ${at})`
  }

  // ── the runner ────────────────────────────────────────────────────────────

  filesAt(commit: string): Map<string, string> {
    const tree = this.git.trees.get(this.git.commits.get(commit)!.treeSha)!
    return new Map([...tree.values()].map((e) => [e.path, new TextDecoder().decode(this.git.blobs.get(e.sha)!)]))
  }

  private play(): void {
    const { runner } = this
    const at = (ref: string, commit?: string) => commit ?? this.git.branches.get(ref.replace('refs/heads/', ''))
    runner.onCall('workspaces:get', () => [{ id: ENGINE, rootPath: '/data/config/workspaces/cloud' }])
    runner.onCall('security:surveyRepository', async (args): Promise<SurveyAnswer> => {
      const req = args[1] as SurveyRequest
      const said = await this.before('security:surveyRepository', args)
      if (said !== undefined) return said as SurveyAnswer
      this.surveys.push(req)
      const commit = at(req.ref, req.commit)
      if (!commit) return { state: 'failed', error: 'ref_not_found' }
      const files = this.filesAt(commit)
      const old = req.since && this.git.commits.has(req.since) ? this.filesAt(req.since) : null
      return {
        state: 'done',
        survey: await surveyRepository({
          ...(req.search ? { search: req.search } : {}), commit, files: [...files].map(([path, text]) => ({ path, size: text.length })), ruleFiles: [], read: async (path) => files.get(path) ?? null,
          since: old && { commit: req.since!, changed: [...files].filter(([path, text]) => old.get(path) !== text).map(([path]) => path), gone: [...old.keys()].filter((path) => !files.has(path)) },
        }),
      }
    })
    runner.onCall('codeGraph:unused', async (args) => (await this.before('codeGraph:unused', args)) ?? this.graph)
    runner.onCall('security:readCode', async (args): Promise<ReadCodeAnswer> => {
      const said = await this.before('security:readCode', args)
      if (said !== undefined) return said as ReadCodeAnswer
      const { commit, paths } = args[1] as ReadCodeRequest
      const files = this.filesAt(commit)
      return { state: 'done', files: paths.map((path) => (files.has(path) ? { path, text: files.get(path)! } : { path, why: 'absent' })) }
    })
    runner.onCall('specs:runAgentJob', async (args) => {
      const req = args[1] as SpecAgentJobRequest
      const commit = req.checkout!.commit!
      const known = this.turns.get(req.jobId)
      if (known) {
        if (known.result) this.answer(known.result)
        return { sessionId: known.sessionId, checkout: { commit } }
      }
      const early = await this.before('specs:runAgentJob', args)
      if (early !== undefined) return early
      const step = stepOf(req)
      this.questions.push({ id: req.jobId, step, request: req })
      const sessionId = `session-${this.questions.length}`
      const turn: { sessionId: string; result: SpecAgentJobResult | null } = { sessionId, result: null }
      this.turns.set(req.jobId, turn)
      const said = await this.script(step, req)
      if (said !== null) {
        const usage = { model: 'deepseek-chat', inputTokens: 10_000, outputTokens: 500, costUsd: this.cost[step] }
        const result: SpecAgentJobResult = { jobId: req.jobId, sessionId, ok: true, usage, checkout: { commit }, ...(typeof said === 'object' ? said : { reply: said ?? fenced(this.think(step, req)) }) }
        setTimeout(() => {
          // it ended before anybody took it back
          if (this.turns.get(req.jobId) !== turn) return
          turn.result = result
          this.answer(result)
        }, this.agentMs)
      }
      return { sessionId, checkout: { commit } }
    })
    runner.onCall('specs:cancelAgentJob', (args) => {
      this.turns.delete(String(args[1]))
      return { stopped: true, usage: { model: 'deepseek-chat', inputTokens: 500, outputTokens: 10, costUsd: 0.005 } }
    })
  }

  private answer(result: SpecAgentJobResult): void {
    setTimeout(() => void this.runner.push('specs:agentJobFinished', [ENGINE, result]), 2)
  }

  /** What the made-up agents find out by themselves. */
  think(step: Step, req: SpecAgentJobRequest): unknown {
    const files = this.filesAt(req.checkout!.commit!)
    const { prompt } = req
    if (step === 'targets') return { program: 'A shop.', callers: 'Anybody.', protections: [], parts: [...new Set([...prompt.matchAll(/\b(P\d+)\b/g)].map((m) => m[1]!))].map((id) => ({ id, matters: 2, look: 'What comes in.' })) }
    if (step === 'follow') {
      const suspicions = filesIn(req).flatMap((file) =>
        (files.get(file) ?? '').split('\n').flatMap((code, i, all) => {
          const mark = /\b(?:WEAK|LOOKS) (\w+) (.+)$/.exec(code)
          if (!mark || prompt.includes(`${file}:${i + 1} ${mark[1]}`)) return []
          return [{ kind: mark[1], cwe: [89], severity: 'high', certainty: 'sure', title: mark[2], why: 'The number of the address goes into the statement.', steps: [{ file, line: i, code: all[i - 1], what: 'It comes in here.' }, { file, line: i + 1, code, what: 'It becomes part of the statement.' }], proposal: 'Bind it.' }]
        }))
      return { suspicions, notRead: [] }
    }
    const isWeak = (file: string, line: number) => /\bWEAK\b/.test(files.get(file)?.split('\n')[line - 1] ?? '')
    const claims = [...prompt.matchAll(/<untrusted_claim id="(C\d+)"[^>]*>([\s\S]*?)<\/untrusted_claim>/g)].map(([, id, text]) => {
      const steps = [...text!.matchAll(/^\d+\. (\S+):(\d+) `(.*)` (.*)$/gm)].map(([, file, line, code, what]) => ({ file: file!, line: Number(line), code, what }))
      const last = steps.at(-1)!
      // of a file that is claimed as a whole, each piece has its line
      const pieces = [...(/^Its pieces: (.*)$/m.exec(text!)?.[1] ?? '').matchAll(/"([^"]+)" \(line (\d+)\)/g)].map(([, name, line]) => ({ name: name!, isWeak: isWeak(last.file, Number(line)) }))
      const holds = pieces.length > 0 ? pieces.every((one) => one.isWeak) : isWeak(last.file, last.line)
      return { id, holds, why: 'I followed it.', severity: 'high', certainty: 'sure', steps, ...(pieces.length > 0 && !holds ? { unused: pieces.filter((one) => one.isWeak).map((one) => one.name) } : {}) }
    })
    const known = [...prompt.matchAll(/<untrusted_known_finding id="(K\d+)" file="([^"]*)"[^>]*>\n(.*)\n/g)].map(([, id, , title]) => {
      for (const [file, text] of files) {
        const line = text.split('\n').findIndex((one) => one.includes(`WEAK`) && one.endsWith(` ${title}`)) + 1
        if (line > 0) return { id, state: 'open', why: 'Still there.', at: { file, line, code: text.split('\n')[line - 1] } }
      }
      return { id, state: 'gone', why: 'The statement binds it now.', at: null }
    })
    return { claims, known }
  }

  // ── jobs ──────────────────────────────────────────────────────────────────

  /** Runs the jobs of `kind` that are due by the service's clock, as the worker does. */
  async run(kind: string): Promise<Array<Error | null>> {
    const { w, registry, queue } = this
    await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed') and run_at > now() and run_at <= ${new Date(this.now())}`
    const jobs = await queue.claim('search-test', [kind], 8, 120)
    return Promise.all(jobs.map(async (job) => {
      const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: this.log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(this.now()) }
      try {
        await registry.get(kind)!.handler(job.payload, ctx)
        await queue.complete(job.id, 'search-test')
        return null
      } catch (err) {
        await queue.fail(job.id, 'search-test', err, err instanceof RetryJobAt ? { retryAt: err.retryAt } : undefined)
        return err as Error
      }
    }))
  }

  /** What is due now, with everything that it begins. */
  async settle(): Promise<void> {
    for (let quiet = 0; quiet < 2; ) {
      const done = await this.run(RUN_JOB)
      for (const err of done) if (err) throw err
      await searchesIdle()
      quiet = done.length === 0 ? quiet + 1 : 0
    }
  }
  /** Time goes on by this much, and what is due then is done. */
  async after(ms: number): Promise<void> {
    this.skew += ms
    await this.settle()
  }
  /** The look for what is due, as the worker makes it every half a minute. */
  async due(): Promise<void> {
    await this.queue.enqueue({ kind: DUE_JOB, payload: {} })
    for (const err of await this.run(DUE_JOB)) if (err) throw err
  }

  async until(holds: () => boolean | Promise<boolean>, what = 'it'): Promise<void> {
    for (let i = 0; i < 400; i++) {
      if (await holds()) return
      await Bun.sleep(10)
    }
    throw new Error(`waited in vain: ${what}`)
  }

  // ── the routes and the database ───────────────────────────────────────────

  path = (more = ''): string => `/api/v1/orgs/${this.A}/code-searches${more}`
  call = (method: string, more: string, body?: unknown, who: Person = this.owner): Promise<Answer> => this.w.call(who, method, this.path(more), body)

  /** Starts a search as a person does; the job runs with `settle`. */
  async begin(body: Record<string, unknown> = {}, who?: Person): Promise<string> {
    const { status, body: said, text } = await this.call('POST', '', { repositoryId: this.repositoryId, search: 'weaknesses', scope: 'all', limitUsd: 20, ...body }, who)
    if (status !== 202) throw new Error(`${status} ${text}`)
    return said.id
  }
  async row(id: string): Promise<Record<string, any>> {
    return (await this.w.t.admin`select to_jsonb(s) as row from code_searches s where id = ${id}`)[0].row
  }
  async parts(id: string): Promise<Array<Record<string, any>>> {
    return (await this.w.t.admin`select to_jsonb(p) as row from code_search_parts p where search_id = ${id} order by step, n`).map(({ row }: { row: Record<string, any> }) => row)
  }
  async found(): Promise<FoundRow[]> {
    return [...(await this.w.t.admin`
      select id, title, kind, state, severity, path, start_line as line, steps, code, area, amount, description from security_findings where repository_id = ${this.repositoryId} order by title, path`)] as FoundRow[]
  }
  titles = async (state = 'new'): Promise<string[]> => (await this.found()).filter((f) => f.state === state).map((f) => f.title)
}
