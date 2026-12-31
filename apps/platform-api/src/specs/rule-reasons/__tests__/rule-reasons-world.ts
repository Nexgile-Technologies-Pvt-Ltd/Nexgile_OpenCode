/**
 * SOU-5: a world for the tests of the reasons of rules, on PostgreSQL: a project with a feature whose rules rest on lines of code, copied tickets, files
 * of Knowledge, a scripted runner that tells the history, and a scripted agent that answers each `match_tickets` prompt.
 */
import { expect } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { RuleReasonRows, RuleReasons, RuleReasonsDecided, RuleReasonsOfRule, RuleWishRows, type RuleReasonRow } from '@nexgile/platform-client'
import type { MergedWork, MergedWorkRequest } from '@nexgile/shared/protocol'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { writeMarkdown } from '../../../../test/helpers/feature-rules.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../../jobs/registry.ts'
import { RunnerCallError } from '../../../modules/runners/call-runner.ts'
import { createRunnerServices, type RunnerServices } from '../../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../../modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../activity.ts'
import { agentJobWaitsIdle, registerAgentJobJobs } from '../../agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../../agent-jobs/env.ts'
import { configureAgentJobs, DISPATCH_JOB, registerAgentJobKind } from '../../agent-jobs/service.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { syncFeatureRules } from '../../feature-rules.ts'
import { createProjectDoc } from '../../project-docs.ts'
import type { HostMergedRequest, MergedRequestsPage } from '../../repo-sync/git-host.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../store.ts'
import { ruleReasonsEnv, type RuleReasonsEnv } from '../env.ts'
import { followAll, registerFollow } from '../follow.ts'
import { registerGather, RULE_REASONS_GATHER_JOB } from '../gather.ts'
import { matchTicketsKind } from '../kind.ts'
import { registerWork, RULE_REASONS_FINISHED_SUBSCRIBER, RULE_REASONS_WORK_JOB, watchRuleReasons } from '../work.ts'

const ENGINE_WS = 'engine-ws-rule-reasons'
export const SHOP = 'octo-org/shop'
export const API = 'octo-org/api'
const NAMES = [SHOP, API]

/** A wish as the prompt shows it. */
export interface PromptWish {
  key: string
  name: string
  what: string
  state: string
  title: string
  text: string
}
export interface PromptRule {
  key: string
  id: string | null
  text: string
  candidates: Array<{ key: string; known: string }>
}
const unescaped = (s: string) => s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&')
/** The rules and wishes of a `match_tickets` prompt. */
export function inPrompt(prompt: string): { rules: PromptRule[]; wishes: PromptWish[] } {
  const attr = (head: string, name: string) => unescaped(new RegExp(` ${name}="([^"]*)"`).exec(head)?.[1] ?? '')
  const rules = [...prompt.matchAll(/<untrusted_rule number="(R\d+)"([^>]*)>\n([\s\S]*?)\n<\/untrusted_rule>\nCandidates of R\d+: (.*)/g)].map((m) => ({
    key: m[1]!,
    id: attr(m[2]!, 'id') || null,
    text: unescaped(m[3]!),
    candidates: [...m[4]!.matchAll(/(T\d+)(?: \(([^)]*)\))?/g)].map((c) => ({ key: c[1]!, known: c[2] ?? '' })),
  }))
  const wishes = [...prompt.matchAll(/<untrusted_wish number="(T\d+)"([^>]*)>\n([\s\S]*?)\n<\/untrusted_wish>/g)].map((m) => ({
    key: m[1]!,
    name: attr(m[2]!, 'name'),
    what: attr(m[2]!, 'what'),
    state: attr(m[2]!, 'state'),
    title: attr(m[2]!, 'title'),
    text: unescaped(m[3]!),
  }))
  return { rules, wishes }
}

export interface Fit {
  fit: number
  words?: string[]
  quote?: string
}
type Said = string | Partial<SpecAgentJobResult>

export interface Scene {
  projectId: string
  documentId: string
  url: string
  /** The connection of each repository, by its name. */
  repositories: Record<string, string>
  trackerId: string | null
}
export interface Ticket {
  key: string
  title: string
  body?: string
  /** `done`, `doing` or `todo`; `dropped` is done with the resolution that nobody does it. */
  is?: 'done' | 'doing' | 'todo' | 'dropped'
  created?: string
  resolved?: string
  parent?: string
  comments?: Array<{ author: string; body: string; limited?: boolean }>
  facts?: Record<string, unknown>
}
export interface CodeRule {
  text: string
  /** Lines of the shop's code that it rests on. */
  code?: { repository?: string; path: string; from: number; to: number }
}
/** The history of lines, by `path:from`: the commits that wrote them, the newest first. */
export type Lines = Array<{ commit: string; date: string; message: string }>

export async function ruleReasonsWorld(label: string) {
  const on: Record<string, boolean> = {}
  const limit = { orgDailyCostUsd: 1000, orgConcurrentJobs: 5 }
  const registry = new JobRegistry()
  const log = createCapturingLogger({ env: 'test', version: 'test' })
  const requests: SpecAgentJobRequest[] = []
  const works: Record<string, MergedWork[]> = {}
  const people: Record<string, string[]> = {}
  const lines = new Map<string, Lines>()
  const askedLines: string[] = []
  const askedWorks: MergedWorkRequest[] = []
  const failed: Error[] = []

  const x = {
    /** What the agent says of a rule and one of its candidates; null: nothing. */
    fits: ((): Fit | number | null => null) as (rule: PromptRule, wish: PromptWish, known: string) => Fit | number | null,
    /** What it answers as a whole; undefined: what `fits` says of each pair. */
    script: (() => undefined) as (request: SpecAgentJobRequest) => Said | undefined | Promise<Said | undefined>,
    names: (() => []) as (prompt: string) => string[],
    /** The runner before it answers: throws, or answers something itself. */
    onRunner: (() => undefined) as (channel: string, request: unknown) => unknown,
    host: null as ((name: string, cursor: string | null) => MergedRequestsPage | Promise<MergedRequestsPage>) | null,
    pullRequestsOf: null as ((commit: string) => Array<Pick<HostMergedRequest, 'name' | 'title' | 'body'>>) | null,
    /** Throws in place of the end of a job, as a worker that dies does. */
    dies: null as ((kind: string) => boolean) | null,
    partSize: 1_000,
    costUsd: 0.01,
  }

  const fixtures = testFixtures()
  fixtures.repositories = NAMES.map((fullName, i) => ({ fullName, id: 67_000 + i, private: true, defaultBranch: 'main' }))
  fixtures.installations = [{ id: 42, account: 'octo-org', repositorySelection: 'selected', repositories: NAMES, users: ['octo-owner'] }]
  const gh: FakeGitHub = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  const w: OrgsWorld = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  const c = await twoOrgs(w, label)
  const A = c.orgA.id
  const P = { owner: c.members.A.owner, outsider: c.members.B.owner } as Record<'owner' | 'editor' | 'second' | 'viewer' | 'outsider', Person>
  for (const who of ['editor', 'second', 'viewer'] as const) {
    P[who] = await w.signIn(`${label}-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
    await w.t.admin`update users set display_name = ${{ editor: 'Eve Editorsson', second: 'Sam Second', viewer: 'Vic Viewer' }[who]} where id = ${P[who].userId}`
  }
  const isEnabled: AppDeps['flags']['isEnabled'] = (key, who) => on[key] ?? (key === 'specs.full_depth' || w.deps.flags.isEnabled(key, who))
  const flags = Object.assign(Object.create(w.deps.flags) as AppDeps['flags'], { isEnabled })
  const app: WorldApp = w.app({ deps: { flags, logger: log.logger } })
  const killed = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.full_depth', { enabled: false }]])), logger: w.deps.logger })
  await killed.start()
  const off: WorldApp = w.app({ deps: { flags: killed } })
  const queue: JobQueue = createJobQueue(w.t.db)
  await shareAiConnection(app, P.owner, A)

  const git: Record<string, string> = {}
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${{ contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write' }}::jsonb, ${P.owner.userId}, now(), now())`
  for (const [i, name] of NAMES.entries()) {
    git[name] = Bun.randomUUIDv7()
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${git[name]}, ${A}, ${installation}, 'github', ${String(67_000 + i)}, ${name}, 'main', true, ${`${gh.webUrl}/${name}`}, ${`${gh.webUrl}/${name}.git`}, now())`
  }

  // ---- the runner and the agent ----

  const runner: FakeRunnerCalls = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('codeHistory:merged', async (args) => {
    const request = args[1] as MergedWorkRequest
    askedWorks.push(request)
    const own = await x.onRunner('codeHistory:merged', request)
    if (own !== undefined) return own
    const all = works[request.repository] ?? []
    if (all.length === 0) return { state: 'none', code: 'empty' }
    const end = request.until === null ? all.length : Math.max(0, all.findIndex((m) => m.commit === request.until))
    const from = request.cursor === null ? 0 : all.findIndex((m) => m.commit === request.cursor!.commit)
    if (from < 0) return { state: 'none', code: 'commit_not_found' }
    const some = all.slice(from, Math.min(end, from + Math.min(request.most, x.partSize)))
    const next = from + some.length < end ? { commit: all[from + some.length]!.commit, skip: 0 } : null
    return { state: 'answered', head: all[0]!.commit, works: some, next, people: people[request.repository] ?? [], releases: [], shallow: false, truncated: false }
  })
  runner.onCall('codeHistory:lines', async (args) => {
    const request = args[1] as { file: string; from: number; to: number }
    askedLines.push(`${request.file}:${request.from}`)
    const own = await x.onRunner('codeHistory:lines', request)
    if (own !== undefined) return own
    const found = lines.get(`${request.file}:${request.from}`)
    if (!found) return { state: 'none', code: 'commit_not_found' }
    return {
      state: 'answered',
      changes: found.map((l) => ({ ...l, how: 'changed', file: request.file, from: request.from, to: request.to, difference: `+ ${request.from}| code` })),
      total: found.length,
      passedOver: 0,
      end: 'first',
      comments: [],
      commentsCommit: null,
      people: [],
    }
  })
  /** The answer that `fits` gives to a prompt. */
  const answerOf = (prompt: string): string => {
    const { rules, wishes } = inPrompt(prompt)
    const out = rules.map((rule) => ({
      rule: rule.key,
      fits: rule.candidates.flatMap(({ key, known }) => {
        const wish = wishes.find((o) => o.key === key)!
        const said = x.fits(rule, wish, known)
        if (said === null) return []
        const f = typeof said === 'number' ? { fit: said } : said
        const quote = f.quote ?? (wish.text.startsWith('(nothing') ? wish.title : wish.text.split(/(?<=[.!?])\s+|\n/)[0]!)
        return [{ wish: key, fit: f.fit, words: f.words ?? [], quote }]
      }),
    }))
    return ['I compared them.', '', '```json', JSON.stringify({ rules: out, names: x.names(prompt) }), '```'].join('\n')
  }
  runner.onCall('specs:runAgentJob', async (args) => {
    const req = args[1] as SpecAgentJobRequest
    requests.push(req)
    const sessionId = `${label}-session-${requests.length}`
    const answer = (await x.script(req)) ?? answerOf(req.prompt)
    const said: Partial<SpecAgentJobResult> = typeof answer === 'string' ? { reply: answer } : answer
    const result = { jobId: req.jobId, sessionId, ok: true, usage: { model: 'fake-model', inputTokens: 100, outputTokens: 50, costUsd: x.costUsd }, ...said }
    setTimeout(() => runner.push('specs:agentJobFinished', [ENGINE_WS, result]), 5)
    return { sessionId }
  })
  runner.onCall('specs:cancelAgentJob', () => ({ stopped: true }))
  const runners: RunnerServices = createRunnerServices({ config: { ...w.config, runners: { ...w.config.runners, maxWorkspaces: 100, maxRunning: 100, maxRunningRunners: 100 } }, db: w.t.db, logger: w.deps.logger, metrics: w.deps.metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: new FakeRunnerProvider(), inProcess: false })
  const deps: AppDeps = { ...w.deps, flags, runners, logger: log.logger, now: () => w.clock.now }
  configureAgentJobs({
    ...agentJobsEnvOf(deps),
    get config() {
      return { ...w.config.specsAgent, jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: limit.orgDailyCostUsd, orgConcurrentJobs: limit.orgConcurrentJobs, personJobsPerHour: 1000 }
    },
    mcpUrl: 'http://localhost:8080/mcp',
    flagEnabled: (key) => on[key] ?? key !== 'specs.agent_job_guesses',
    runnerCalls: runner.deps,
    runners,
    waitPollMs: 25,
    flagPollMs: 100,
  })
  registerAgentJobJobs(registry)
  const envOf = (): RuleReasonsEnv => ({
    ...ruleReasonsEnv(deps),
    host: (_, repo) => ({
      mergedRequests: async (_ref, _since, cursor) => (x.host ? x.host(repo.fullName, cursor) : { requests: [], next: null }),
      pullRequestsOf: async (_ref, commit) => (x.pullRequestsOf?.(commit) ?? []) as never,
    }),
  })
  registerGather(registry, envOf)
  registerWork(registry, envOf)
  registerFollow(registry, envOf)
  const stops = [registerAgentJobKind(matchTicketsKind(envOf)), watchRuleReasons(envOf)]
  registerSpecsActivityJobs(registry)
  // a reason that a person keeps is written among the sources of the rule, whose place is read from the live document
  const collab: CollabService = await startCollab({
    db: w.t.db,
    config: { ...w.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: log.logger,
    authenticator: app.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })

  // ---- the jobs ----

  async function run(kind: string): Promise<number> {
    await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed') and run_at <= ${new Date(w.clock.now)}`
    const jobs = await queue.claim('rule-reasons-test', [kind], 100, 60)
    await Promise.all(
      jobs.map(async (job) => {
        const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
        try {
          await registry.get(job.kind)!.handler(job.payload, ctx)
          if (x.dies?.(kind)) throw new RetryJobAt(new Date(w.clock.now), 'the worker died')
          await queue.complete(job.id, 'rule-reasons-test')
        } catch (err) {
          failed.push(err as Error)
          await queue.fail(job.id, 'rule-reasons-test', err, err instanceof RetryJobAt ? { retryAt: err.retryAt } : { retryAt: new Date(w.clock.now) })
        }
      }),
    )
    return jobs.length
  }
  const FINISHED = specsActivityJobKind(RULE_REASONS_FINISHED_SUBSCRIBER)
  /** The reading, the work, the agents and what follows them, until nothing is left that can go on now. */
  async function settle(): Promise<void> {
    for (let round = 0; round < 300; round++) {
      const started = (await run(RULE_REASONS_GATHER_JOB)) + (await run(RULE_REASONS_WORK_JOB)) + (await run(DISPATCH_JOB))
      await agentJobWaitsIdle()
      if (started + (await run(FINISHED)) === 0) return
    }
    throw new Error('the jobs never settled')
  }

  /** Time goes by, and what waited for it goes on. */
  async function later(ms: number): Promise<void> {
    w.clock.now += ms
    await settle()
  }

  // ---- a project ----

  const actor = { userId: P.owner.userId, source: 'person' as const }
  const sctx = () => ({ audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now })
  let n = 0
  const markdownOf = (title: string, rules: readonly CodeRule[]) => `# ${title}\n\n## Requirements\n\n${rules.map((r, i) => `- REQ-SHP-${String(i + 1).padStart(3, '0')}: ${r.text}`).join('\n')}\n`

  /** Writes the text of the feature and the sources of its rules: the lines of code that these rest on. */
  async function write(s: Pick<Scene, 'projectId' | 'documentId' | 'repositories'>, title: string, rules: readonly CodeRule[]): Promise<void> {
    await w.t.db.withOrg(
      A,
      async (tx) => {
        await writeMarkdown(tx, s.documentId, markdownOf(title, rules))
        await syncFeatureRules(tx, s.documentId, new Date(w.clock.now))
      },
      { userId: P.owner.userId },
    )
  }
  async function sourcesOf(s: Scene, rules: readonly CodeRule[]): Promise<void> {
    for (const [i, rule] of rules.entries()) {
      if (!rule.code) continue
      const id = Bun.randomUUIDv7()
      const repository = rule.code.repository ?? SHOP
      await w.t.admin`
        insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
        select ${id}, ${A}, ${s.projectId}, ${s.documentId}, r.ref, r.text, 'code', r.text_key, 'person', now(), now() from feature_rules r
        where r.document_id = ${s.documentId} and r.ref = ${`REQ-SHP-${String(i + 1).padStart(3, '0')}`} and r.gone_at is null`
      await w.t.admin`
        insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
        values (${id}, ${A}, ${s.projectId}, ${s.repositories[repository]!}, ${repository}, ${rule.code.path}, ${rule.code.from}, ${rule.code.to}, ${'c'.repeat(40)}, 'return amount', 'checked', now())`
    }
  }
  async function scene(rules: readonly CodeRule[], { repositories = [SHOP], title = 'Basket' }: { repositories?: string[]; title?: string } = {}): Promise<Scene> {
    const { projectId, documentId } = await w.t.db.withOrg(
      A,
      async (tx) => {
        const made = await createProject(tx, sctx(), actor, { name: `A shop ${++n}`, key: `RR${n}`, description: 'SOU-5', visibility: 'private' })
        for (const [who, role] of [['editor', 'editor'], ['second', 'editor'], ['viewer', 'viewer']] as const) await putMember(tx, sctx(), actor, made.id, P[who].userId, role)
        const doc = await createProjectDoc(tx, sctx(), actor, made.id, { kind: 'feature', name: `basket-${n}`, title })
        return { projectId: made.id, documentId: doc.id }
      },
      { userId: P.owner.userId },
    )
    const s: Scene = { projectId, documentId, url: `/api/v1/orgs/${A}/spec-projects/${projectId}/rule-reasons`, repositories: {}, trackerId: null }
    for (const name of repositories) {
      const res = await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/repositories`, { gitRepositoryId: git[name] })
      expect(res.status).toBe(201)
      s.repositories[name] = res.body.id
    }
    await write(s, title, rules)
    await sourcesOf(s, rules)
    return s
  }

  /** Tickets of the project's copied tracker: new ones, and others in place of those with the same key. */
  async function tickets(s: Scene, all: readonly Ticket[]): Promise<void> {
    if (s.trackerId === null) {
      s.trackerId = Bun.randomUUIDv7()
      await w.t.admin`insert into tracker_projects (id, org_id, project_id, kind, address, external_id, key, name, created_at, updated_at) values (${s.trackerId}, ${A}, ${s.projectId}, 'jira_cloud', 'https://jira.test', ${String(++n)}, 'SHP', 'Shop', now(), now())`
    }
    const at = new Date(w.clock.now)
    for (const t of all) {
      const is = t.is ?? 'done'
      const [row] = (await w.t.admin`
        insert into tracker_items (id, org_id, tracker_id, external_id, key, title, body, type_id, status_id, type, status, category, facts, parent_key, created_on, changed_on, resolved_on, digest, read_at)
        values (${Bun.randomUUIDv7()}, ${A}, ${s.trackerId}, ${Number(t.key.split('-').at(-1))}, ${t.key}, ${t.title}, ${t.body ?? ''}, '1', ${is === 'dropped' ? 'done' : is}, 'Story', ${{ done: 'Done', dropped: 'Done', doing: 'In progress', todo: 'To do' }[is]},
          ${is === 'dropped' ? 'done' : is}, ${{ ...(is === 'dropped' ? { resolution: "Won't Do" } : is === 'done' ? { resolution: 'Done' } : {}), ...t.facts }}::jsonb, ${t.parent ?? null},
          ${new Date(t.created ?? '2021-02-01')}, ${at}, ${is === 'done' || is === 'dropped' ? new Date(t.resolved ?? '2021-03-10') : null}, decode(md5(${t.title + (t.body ?? '')}), 'hex'), ${at})
        on conflict (org_id, tracker_id, external_id) do update set title = excluded.title, body = excluded.body, status = excluded.status, status_id = excluded.status_id, category = excluded.category, facts = excluded.facts,
          resolved_on = excluded.resolved_on, changed_on = excluded.changed_on, state = 'here'
        returning id`) as Array<{ id: string }>
      for (const [i, comment] of (t.comments ?? []).entries())
        await w.t.admin`
          insert into tracker_comments (id, org_id, tracker_id, item_id, external_id, number, author, body, limited, created_on, changed_on)
          values (${Bun.randomUUIDv7()}, ${A}, ${s.trackerId}, ${row!.id}, ${++n * 1000 + i}, ${i + 1}, ${comment.author}, ${comment.body}, ${comment.limited ?? false}, ${at}, ${at})`
    }
  }
  const file = (s: Scene, name: string, chunks: Array<{ path: string[]; text: string }>) => addKnowledgeFile(w.t.admin, { orgId: A, projectId: s.projectId, name, createdBy: P.owner.userId, chunks })

  // ---- the routes ----

  const ok = (res: { status: number; body: unknown }) => {
    expect([res.status, res.status === 200 ? null : res.body]).toEqual([200, null])
    return res.body
  }
  const get = async (s: Scene, who = P.viewer, via = app): Promise<RuleReasons> => RuleReasons.parse(ok(await via.call(who, 'GET', s.url)))
  const compare = (s: Scene, body: object = {}, who = P.editor, via = app) => via.call(who, 'POST', `${s.url}/compare`, { budgetUsd: 2, ...body })
  /** Compares, and lets everything run to its end. */
  async function whole(s: Scene, body: object = {}): Promise<RuleReasons> {
    ok(await compare(s, body))
    await settle()
    let now = await get(s)
    // after a job without an answer the next one waits for a minute or two
    for (let i = 0; i < 5 && now.check!.state === 'running'; i++) {
      await later(60_000)
      now = await get(s)
    }
    expect(now.check).toMatchObject({ state: 'done', pause: null, error: null })
    return now
  }
  async function pages<T extends { nextCursor: string | null }>(url: string, parse: (body: unknown) => T, who: Person): Promise<T[]> {
    const all: T[] = []
    for (let cursor: string | null = ''; cursor !== null; ) {
      const page = parse(ok(await app.call(who, 'GET', `${url}${url.includes('?') ? '&' : '?'}${cursor ? `cursor=${cursor}` : ''}`)))
      all.push(page)
      cursor = page.nextCursor
    }
    return all
  }
  const rules = async (s: Scene, query = '', who = P.viewer): Promise<RuleReasonRow[]> => (await pages(`${s.url}/rules?${query}`, (b) => RuleReasonRows.parse(b), who)).flatMap((p) => p.rules)
  const wishes = async (s: Scene, query = '', who = P.viewer) => (await pages(`${s.url}/wishes?${query}`, (b) => RuleWishRows.parse(b), who)).flatMap((p) => p.wishes)
  const rule = async (s: Scene, ruleId: string, who = P.viewer): Promise<RuleReasonsOfRule> => RuleReasonsOfRule.parse(ok(await app.call(who, 'GET', `${s.url}/rules/${ruleId}`)))
  /** The rule whose text has these words, with all that was compared. */
  async function about(s: Scene, words: string, who = P.viewer): Promise<RuleReasonsOfRule> {
    const [one, more] = (await rules(s, '', who)).filter((r) => r.text.includes(words))
    if (!one || more) throw new Error(`${words}: ${one ? 'more than one rule' : 'no rule'}`)
    return rule(s, one.ruleId, who)
  }
  const decide = (s: Scene, decision: 'keep' | 'refuse' | 'take_back', pairs: Array<{ ruleId: string; wishId: string; seen?: 'kept' | 'refused' | null }>, who = P.editor) => app.call(who, 'POST', `${s.url}/decisions`, { decision, pairs })
  const decided = async (...a: Parameters<typeof decide>): Promise<RuleReasonsDecided> => RuleReasonsDecided.parse(ok(await decide(...a)))
  const changes = async (s: Scene): Promise<string[]> =>
    ((await w.t.admin`select data ->> 'change' as change from spec_activity where project_id = ${s.projectId} and verb = 'specs.rule_reasons.changed' order by id`) as Array<{ change: string }>).map((r) => r.change)

  async function clean(): Promise<void> {
    gh.clearFaults()
    for (const key of Object.keys(on)) delete on[key]
    Object.assign(limit, { orgDailyCostUsd: 1000, orgConcurrentJobs: 5 })
    Object.assign(x, { fits: () => null, script: () => undefined, names: () => [], onRunner: () => undefined, host: null, pullRequestsOf: null, dies: null, partSize: 1_000, costUsd: 0.01 })
    for (const of of [works, people]) for (const key of Object.keys(of)) delete of[key]
    lines.clear()
    for (const list of [askedLines, askedWorks, failed, requests]) list.length = 0
    await w.t.admin`delete from rule_reason_checks`
    await w.t.admin`delete from jobs where status in ('queued', 'failed')`
    w.clock.now += 3_601_000
  }
  async function close(): Promise<{ kept: string; logged: string }> {
    for (const stop of stops) stop()
    configureAgentJobs(null)
    await collab.close()
    await agentJobWaitsIdle()
    await runners.close()
    await gh.stop()
    const kept = JSON.stringify(await w.t.admin`select details as d from audit_events where action like 'specs.%' union all select data from spec_activity`)
    const logged = [...log.lines, ...w.lines, ...app.lines].join('\n')
    await w.close()
    return { kept, logged }
  }

  return {
    w, app, off, A, P, on, limit, x, works, people, lines, askedLines, askedWorks, failed, requests, git, registry, deps, queue, envOf,
    run, settle, later, scene, write, tickets, file, sourcesOf, get, compare, whole, rules, rule, about, wishes, decide, decided, changes, clean, close, answerOf,
    follow: () => followAll(envOf()),
    /** A file, as a browser gets it. */
    raw: (who: Person, url: string) => app.fetch(`${BASE}${url}`, { headers: { cookie: who.cookie } }),
  }
}
export type RuleReasonsWorld = Awaited<ReturnType<typeof ruleReasonsWorld>>

let made = 0
/** A commit id that nothing else has. */
export const sha = (): string => new Bun.CryptoHasher('sha1').update(`rule-reasons ${++made}`).digest('hex')
export const workOf = (message: string, files: string[], more: Partial<MergedWork> = {}): MergedWork => ({
  commit: sha(), writtenAt: '2021-03-08T10:00:00.000Z', at: '2021-03-09T10:00:00.000Z', message, request: Number(/\(#(\d+)\)/.exec(message)?.[1] ?? 0) || null, isMerge: false, joins: 0, commits: 1, subjects: [], files, fileCount: files.length, isHidden: false, ...more,
})
export const noAnswer = () => new RunnerCallError('runner_error', 'It broke', 'EBROKEN')
