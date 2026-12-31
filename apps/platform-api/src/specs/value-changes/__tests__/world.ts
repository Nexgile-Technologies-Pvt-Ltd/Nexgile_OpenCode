/**
 * SOU-3's integration tests on PostgreSQL, with the collaboration service, a fake Git host and a scripted agent: what they share. Each file has a
 * database of its own (`valueWorld`).
 */
import { expect } from 'bun:test'
import { createJobQueue, type OrgTx } from '@nexgile/db'
import { ValueChange, ValueChanges, type ValueChangePlace } from '@nexgile/platform-client'
import { createCollabProvider, yjsAdapter, type CollabProvider, type CollabSocket, type CollabTicket, type SpecDocumentKind } from '@nexgile/spec-editor'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import type { CodeReadingSearchRequest } from '@nexgile/shared/protocol'
import * as Y from 'yjs'
import { startFakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../../jobs/registry.ts'
import { ensureInternalAgentClient } from '../../../modules/oauth/internal-agent.ts'
import { createRunnerServices } from '../../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../../modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { startServers, WebSocketRouteRegistry } from '../../../server.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../activity.ts'
import { agentJobWaitsIdle, registerAgentJobJobs } from '../../agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../../agent-jobs/env.ts'
import { configureAgentJobs, DISPATCH_JOB } from '../../agent-jobs/service.ts'
import { applyServerChange, startCollab } from '../../collab/index.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { startSuggestions, suggestionsEnv } from '../../suggestions.ts'
import { registerValueChangesJobs, startValueChanges } from '../env.ts'
import { VALUE_CHANGES_LOOK_JOB } from '../notice.ts'
import { VALUE_CHANGES_PUT_JOB } from '../put.ts'
import { VALUE_CHANGES_FINISHED_SUBSCRIBER, VALUE_CHANGES_WORK_JOB } from '../work.ts'

const REPO = 'octo-org/invoices'
const ENGINE_WS = 'engine-ws-value-changes'
/** A word of the pages of these tests: it is in no log line, audit entry or activity row. */
export const SECRET = 'QUOKKA'

export interface AskedPlace {
  key: string
  name: string
  sentence: string
}
const plain = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
/** The places that a prompt asks about. */
export const asksOf = (prompt: string): AskedPlace[] =>
  [...prompt.matchAll(/<untrusted_place place="(P\d+)" on="([^"]*)"[^>]*>([\s\S]*?)<\/untrusted_place>/g)].map((m) => ({ key: m[1]!, name: plain(m[2]!), sentence: plain(m[3]!).trim() }))

export type Verdict = { same: boolean | null; why?: string } | undefined
export type World = Awaited<ReturnType<typeof valueWorld>>
export interface Scene {
  projectId: string
  key: string
  url: string
}
export interface Page {
  id: string
  /** The name of a page of the product, or the slug of a change. */
  name: string
}
type Who = 'owner' | 'editor' | 'second' | 'commenter' | 'viewer' | 'outsider'

export async function valueWorld(prefix: string) {
  const fixtures = testFixtures()
  fixtures.repositories = [{ fullName: REPO, id: 58_000, private: true, defaultBranch: 'main' }]
  fixtures.installations = [{ id: 42, account: 'octo-org', repositorySelection: 'selected', repositories: [REPO], users: ['octo-owner'] }]
  const gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  const w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  const c = await twoOrgs(w, prefix)
  const [A, B] = [c.orgA.id, c.orgB.id]
  const P = { owner: c.members.A.owner, outsider: c.members.B.owner } as Record<Who, Person>
  for (const who of ['editor', 'second', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`${prefix}-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
    await w.t.admin`update users set display_name = ${{ editor: 'Eve Editor', second: 'Sam Second', commenter: 'Cora Commenter', viewer: 'Vic Viewer' }[who]} where id = ${P[who].userId}`
  }
  const log = createCapturingLogger({ env: 'test', version: 'test' })
  const on: Record<string, boolean> = { 'specs.full_depth': true }
  const isEnabled: AppDeps['flags']['isEnabled'] = (key, who) => on[key] ?? w.deps.flags.isEnabled(key, who)
  const flags = Object.assign(Object.create(w.deps.flags) as AppDeps['flags'], { isEnabled })
  /** What a test lets go wrong: `before` a place is written, `after` it was written and before that is noted; `keep`: the same, for each place alone. */
  const breaks = { before: null, after: null, keep: null } as Record<'before' | 'after' | 'keep', (() => void) | null>
  const db = new Proxy(w.t.db, {
    get(target, key) {
      const own = Reflect.get(target, key) as unknown
      if (key !== 'withOrg') return typeof own === 'function' ? own.bind(target) : own
      return (orgId: string, fn: (tx: OrgTx) => Promise<unknown>, options?: { name?: string }) => {
        if (options?.name === 'specs.value_changes.page') breaks.before?.()
        if (options?.name === 'specs.value_changes.keep_written') (breaks.after?.(), breaks.keep?.())
        return target.withOrg(orgId, fn, options)
      }
    },
  })
  const deps: AppDeps = { ...w.deps, db, flags, logger: log.logger, now: () => w.clock.now }
  const app: WorldApp = w.app({ config: { port: 0, internalPort: 0 }, deps: { flags, logger: log.logger } })
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  const queue = createJobQueue(w.t.db)
  const connection = (await shareAiConnection(app, P.owner, A)).slug
  await ensureInternalAgentClient(w.t.db)
  const now = new Date()
  const [installation, gitId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${{ contents: 'write', metadata: 'read', pull_requests: 'write' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${gitId}, ${A}, ${installation}, 'github', '58000', ${REPO}, 'main', true, ${`${gh.webUrl}/${REPO}`}, ${`${gh.webUrl}/${REPO}.git`}, ${now})`

  // ---- the scripted agent ----

  /** What a test sets, and `reset` puts back. */
  const agent = {
    /** What it says of a place; undefined: it leaves it out. */
    says: ((_: AskedPlace) => ({ same: true, why: 'It is the limit.' })) as (place: AskedPlace) => Verdict,
    /** What it answers as a whole; undefined: what `says` says of each place. */
    script: (() => undefined) as (request: SpecAgentJobRequest) => string | Partial<SpecAgentJobResult> | undefined | Promise<string | Partial<SpecAgentJobResult> | undefined>,
    /** The lines that the index of the code has. */
    code: (() => []) as (request: CodeReadingSearchRequest) => Array<{ path: string; line: number; text: string }>,
    requests: [] as SpecAgentJobRequest[],
    searches: [] as CodeReadingSearchRequest[],
    costUsd: 0.002,
  }
  const runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('codeReading:search', (args) => {
    const request = (args.length > 1 ? args[1] : args[0]) as CodeReadingSearchRequest
    agent.searches.push(request)
    return { state: 'ready', hits: agent.code(request).map((h, i) => ({ repositoryId: gitId, path: h.path, startLine: Math.max(1, h.line - 1), endLine: h.line + 3, line: h.line, text: h.text, score: 1 - i / 100 })) }
  })
  runner.onCall('specs:runAgentJob', async (args) => {
    const req = args[1] as SpecAgentJobRequest
    agent.requests.push(req)
    const sessionId = `value-changes-session-${agent.requests.length}`
    const places = asksOf(req.prompt).flatMap((p) => {
      const said = agent.says(p)
      return said ? [{ place: p.key, same: said.same, why: said.why ?? '' }] : []
    })
    const answer = (await agent.script(req)) ?? ['I read them.', '', '```same-value', JSON.stringify({ places }), '```'].join('\n')
    const out: Partial<SpecAgentJobResult> = typeof answer === 'string' ? { reply: answer } : answer
    const result = { jobId: req.jobId, sessionId, ok: true, usage: { model: 'fake-model', inputTokens: 100, outputTokens: 50, costUsd: Math.min(agent.costUsd, req.maxCostUsd) }, ...out }
    setTimeout(() => runner.push('specs:agentJobFinished', [ENGINE_WS, result]), 5)
    return { sessionId }
  })
  runner.onCall('specs:cancelAgentJob', () => ({ stopped: true }))
  const runners = createRunnerServices({
    config: { ...w.config, runners: { ...w.config.runners, maxWorkspaces: 100, maxRunning: 100, maxRunningRunners: 100 } },
    db: w.t.db,
    logger: w.deps.logger,
    metrics: w.deps.metrics,
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    keys: w.deps.keys,
    now: () => w.clock.now,
    provider: new FakeRunnerProvider(),
    inProcess: false,
  })
  configureAgentJobs({
    ...agentJobsEnvOf(deps),
    config: { ...w.config.specsAgent, jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 1000, orgConcurrentJobs: 3, personJobsPerHour: 1000 },
    mcpUrl: 'http://localhost:8080/mcp',
    flagEnabled: (key) => on[key] ?? key !== 'specs.agent_job_guesses',
    runnerCalls: runner.deps,
    runners,
    waitPollMs: 25,
    flagPollMs: 100,
  })
  const webSockets = new WebSocketRouteRegistry()
  const collab = await startCollab({
    db: w.t.db,
    config: { ...w.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: log.logger,
    authenticator: w.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets,
    flags: w.deps.flags,
  })
  const servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  const editors: CollabProvider[] = []

  // ---- the jobs ----

  const registry = new JobRegistry()
  registerAgentJobJobs(registry)
  registerValueChangesJobs(registry, deps)
  const stops = [startValueChanges(deps), startSuggestions(suggestionsEnv(deps))]
  registerSpecsActivityJobs(registry)
  const failed: Error[] = []
  async function run(kind: string): Promise<number> {
    await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed') and run_at <= ${new Date(w.clock.now)} and run_at <= now() + interval '3 minutes'`
    const jobs = await queue.claim('value-changes-test', [kind], 100, 60)
    await Promise.all(
      jobs.map(async (job) => {
        const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
        try {
          await registry.get(job.kind)!.handler(job.payload, ctx)
          await queue.complete(job.id, 'value-changes-test')
        } catch (err) {
          failed.push(err as Error)
          await queue.fail(job.id, 'value-changes-test', err, err instanceof RetryJobAt ? { retryAt: err.retryAt } : undefined)
        }
      }),
    )
    return jobs.length
  }
  const FINISHED = specsActivityJobKind(VALUE_CHANGES_FINISHED_SUBSCRIBER)
  /** Nobody types any more: what they wrote a moment ago is long ago. */
  const quiet = () => w.t.admin`update value_change_looks set first_at = first_at - interval '10 seconds', last_at = last_at - interval '10 seconds'`
  /** The looks, the agents and the writing, until nothing is left that can go on now. */
  async function settle(): Promise<void> {
    for (let round = 0; round < 100; round++) {
      await quiet()
      const started = (await run(VALUE_CHANGES_LOOK_JOB)) + (await run(VALUE_CHANGES_WORK_JOB)) + (await run(DISPATCH_JOB)) + (await run(VALUE_CHANGES_PUT_JOB))
      await agentJobWaitsIdle()
      if (started + (await run(FINISHED)) === 0) return
    }
    throw new Error('the jobs never settled')
  }

  // ---- a project and what is in it ----

  const org = (id = A) => `/api/v1/orgs/${id}`
  const inOrg = <T>(fn: (tx: OrgTx) => Promise<T>, who = P.owner): Promise<T> => w.t.db.withOrg(A, fn, { userId: who.userId })
  const ok = <T>(res: { status: number; body: unknown }, schema: { parse(value: unknown): T }, status = 200): T => {
    expect([res.status, res.status === status ? null : res.body]).toEqual([status, null])
    return schema.parse(res.body)
  }
  const any = { parse: (v: unknown) => v as Record<string, never> & { id: string } }
  let n = 0
  async function scene({ code = false }: { code?: boolean } = {}): Promise<Scene> {
    const by = { userId: P.owner.userId, source: 'person' as const }
    const key = `VC${++n}`
    const projectId = await inOrg(async (tx) => {
      const made = await createProject(tx, sctx, by, { name: 'Invoices', key, description: 'SOU-3', visibility: 'private' })
      for (const [who, role] of [['editor', 'admin'], ['second', 'editor'], ['commenter', 'commenter'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, by, made.id, P[who].userId, role)
      return made.id
    })
    if (code) ok(await app.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/repositories`, { gitRepositoryId: gitId }), any, 201)
    return { projectId, key, url: `${org()}/spec-projects/${projectId}/value-changes` }
  }
  const markdownOf = async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown
  async function until(is: () => Promise<boolean>): Promise<void> {
    for (const end = Date.now() + 10_000; !(await is()); await Bun.sleep(15)) if (Date.now() > end) throw new Error('it did not happen in time')
  }
  const revisionOf = async (documentId: string) => Number(((await w.t.admin`select revision from spec_documents where id = ${documentId}`) as Array<{ revision: number }>)[0]!.revision)
  /** Until the copy of the page says it. */
  const saved = (documentId: string, is: (markdown: string) => boolean) => until(async () => is(await markdownOf(documentId)))
  /** Somebody writes the whole page anew in one go; `editor` is for what is typed. */
  async function write(documentId: string, markdown: string, { who = P.second }: { who?: Person } = {}): Promise<string> {
    const before = await revisionOf(documentId)
    await applyServerChange(A, documentId, { kind: 'api', actorUserId: who.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'api'))
    await until(async () => (await revisionOf(documentId)) > before)
    return markdownOf(documentId)
  }
  /** A person who has the page open in an editor of their own, and types. */
  async function editor(documentId: string, kind: SpecDocumentKind, who = P.second): Promise<{ type(from: string, to: string): Promise<void>; close(): void }> {
    const provider = createCollabProvider({
      documentId,
      doc: new Y.Doc(),
      kind,
      getTicket: async () => ok(await app.call(who, 'POST', `${org()}/documents/${documentId}/collab-ticket`), { parse: (v) => v as CollabTicket }, 201),
      createSocket: (url) => new WebSocket(url.replace(/^wss?:\/\/[^/]+/, `ws://127.0.0.1:${servers.public.port}`), { headers: { origin: BASE, cookie: who.cookie } } as unknown as string[]) as unknown as CollabSocket,
      backoff: { minMs: 50, maxMs: 200 },
    })
    editors.push(provider)
    await until(async () => provider.status() === 'synced')
    return {
      async type(from, to) {
        const text = yjsAdapter.toMarkdown(provider.doc(), kind)
        expect(text).toContain(from)
        yjsAdapter.applyMarkdown(provider.doc(), text.replace(from, to), kind, 'editor')
        await saved(documentId, (md) => md.includes(to))
      },
      close: () => provider.destroy(),
    }
  }
  /** The page says this instead of that. */
  async function edit(documentId: string, from: string, to: string, options?: { who?: Person }): Promise<string> {
    const now = await markdownOf(documentId)
    expect(now).toContain(from)
    return write(documentId, now.replace(from, to), options)
  }
  /** The text of a page without a look at what changed: it was always so. */
  async function born(documentId: string, markdown: string): Promise<void> {
    await write(documentId, markdown)
    await Bun.sleep(5)
    await w.t.admin`delete from value_change_looks where document_id = ${documentId}`
  }
  let made = 0
  const turn = () => [P.owner, P.editor, P.second][made++ % 3]!
  async function page(s: Scene, kind: 'feature' | 'product' | 'system_design', title: string, markdown: string): Promise<Page> {
    const name = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${made}`
    const { id } = ok(await app.call(turn(), 'POST', `${org()}/spec-projects/${s.projectId}/documents`, { kind, name, title }), any, 201)
    await born(id, markdown)
    return { id, name }
  }
  /** A change with its three pages. */
  async function spec(s: Scene, name: string, pages: Partial<Record<'requirements' | 'design' | 'tasks', string>>): Promise<Record<'requirements' | 'design' | 'tasks', string> & { specId: string; slug: string }> {
    const res = ok(await app.call(turn(), 'POST', `${org()}/spec-projects/${s.projectId}/specs`, { name, type: 'feature' }), { parse: (v) => v as { id: string; slug: string } }, 201)
    const rows = (await w.t.admin`select id, kind from spec_documents where spec_id = ${res.id}`) as Array<{ id: string; kind: 'requirements' | 'design' | 'tasks' }>
    const ids = Object.fromEntries(rows.map((r) => [r.kind, r.id])) as Record<'requirements' | 'design' | 'tasks', string>
    for (const [kind, markdown] of Object.entries(pages)) await born(ids[kind as 'design'], markdown)
    return { ...ids, specId: res.id, slug: res.slug }
  }
  const post = async (path: string, body: object, who = P.editor, status = 201) => ok(await app.call(who, 'POST', `${org()}${path}`, body), any, status)
  const testCase = async (s: Scene, body: object) => ((await post(`/spec-projects/${s.projectId}/test-cases`, body)) as unknown as { testCase: { id: string; key: string } }).testCase
  const item = async (s: Scene, body: object) => (await post(`/spec-projects/${s.projectId}/work-items`, body)) as unknown as { id: string; key: string }
  const term = async (s: Scene, body: object) => post(`/spec-projects/${s.projectId}/terms`, body)
  const thread = async (documentId: string, body: object, who = P.commenter) => post(`/documents/${documentId}/comment-threads`, body, who)
  const suggestion = async (documentId: string, exact: string, text: string, who = P.commenter, prefix?: string) =>
    post(`/documents/${documentId}/suggestions`, { ...(text === '' ? { kind: 'delete' } : { kind: 'replace', text }), anchor: { quote: { exact, prefix } } }, who)

  interface MeetingPoint {
    kind?: 'change' | 'add' | 'remove' | 'against'
    was?: string
    text?: string
    documentId?: string
    at?: string
    second?: number
  }
  /** One thing more that this meeting decided, of which the suggestion was made, or the comment that says that the page and the meeting contradict each other. */
  async function point(s: Scene, fileId: string, suggestionId: string, { kind, was, text = 'It is another one.', documentId, at, second = 0 }: MeetingPoint): Promise<void> {
    const isPage = kind === undefined
    await w.t.admin`
      insert into spec_meeting_points (id, org_id, project_id, reading_id, file_id, part, position, kind, title, document_id, at, was, text, short, quote, second, state, result_type, result_id, done_at)
      select ${kind === 'against' ? Bun.randomUUIDv7() : suggestionId}, ${A}, ${s.projectId}, r.id, ${fileId}, 0, (select count(*) from spec_meeting_points p where p.reading_id = r.id) + 1, ${kind ?? 'page'}, ${isPage ? 'A limit' : null}, ${documentId ?? null},
        ${at ?? null}, ${was ?? null}, ${text}, 'another limit', 'Let us say so.', ${second}, 'done', ${kind === 'against' ? 'comment' : 'suggestion'}, ${suggestionId}, now()
      from spec_meeting_readings r where r.file_id = ${fileId}`
  }
  let meetings = 0
  /** The suggestion was made of a decision in a meeting, at this second of its recording (specs/meetings/store.ts). Answers the meeting's file. */
  async function meeting(s: Scene, suggestionId: string, second: number, made: MeetingPoint = {}): Promise<string> {
    const fileId = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: s.projectId, name: `Weekly${meetings++ === 0 ? '' : ` ${meetings}`}.md`, createdBy: P.owner.userId, chunks: [{ path: ['Weekly'], text: 'Let us say so.' }] })
    await w.t.admin`
      insert into spec_meeting_readings (id, org_id, project_id, file_id, file_version, words_hash, parts, parts_read, started_by, started_at, updated_at)
      values (${Bun.randomUUIDv7()}, ${A}, ${s.projectId}, ${fileId}, 1, ${'0'.repeat(64)}, 1, 1, ${P.owner.userId}, now(), now())`
    await point(s, fileId, suggestionId, { ...made, second })
    return fileId
  }

  // ---- a change ----

  const list = async (s: Scene, who = P.viewer, query = '') => ok(await app.call(who, 'GET', `${s.url}${query}`), ValueChanges).changes
  const get = async (s: Scene, id: string, who = P.editor) => ok(await app.call(who, 'GET', `${s.url}/${id}`), ValueChange)
  /** The one change of a project that waits for somebody. */
  async function only(s: Scene, who = P.editor): Promise<ValueChange> {
    const all = await list(s, who)
    expect(all.map((c2) => [c2.was, c2.now])).toHaveLength(1)
    return get(s, all[0]!.id, who)
  }
  const act = (s: Scene, id: string, what: 'change' | 'flag' | 'other' | 'back' | 'item', places?: readonly ValueChangePlace[], who = P.editor, via = app) => via.call(who, 'POST', `${s.url}/${id}/${what}`, places ? { placeIds: places.map((p) => p.id) } : undefined)
  async function done(s: Scene, id: string, what: 'change' | 'flag' | 'back', places?: readonly ValueChangePlace[], who = P.editor): Promise<ValueChange> {
    ok(await act(s, id, what, places, who), ValueChange)
    await settle()
    return get(s, id, who)
  }
  /** What the activity says happened to the changes of a project, in order. */
  const eventsOf = async (s: Scene) => ((await w.t.admin`select data ->> 'change' as change from spec_activity where project_id = ${s.projectId} and verb = 'specs.value_change.changed' order by at, id`) as Array<{ change: string }>).map((r) => r.change)

  async function reset(): Promise<void> {
    for (const key of Object.keys(on)) delete on[key]
    on['specs.full_depth'] = true
    Object.assign(breaks, { before: null, after: null, keep: null })
    Object.assign(agent, { says: () => ({ same: true, why: 'It is the limit.' }), script: () => undefined, code: () => [], costUsd: 0.002 })
    failed.length = 0
    meetings = 0
    agent.requests.length = 0
    agent.searches.length = 0
    await w.t.admin`delete from jobs where status in ('queued', 'failed')`
    await w.t.admin`delete from value_change_looks`
    // the limits of an hour and of a day begin anew
    w.clock.now = (Math.floor(w.clock.now / 86_400_000) + 1) * 86_400_000 + 3_600_000
    await w.t.admin`update user_sessions set last_seen_at = ${new Date(w.clock.now)}, idle_expires_at = ${new Date(w.clock.now + 30 * 86_400_000)}, absolute_expires_at = ${new Date(w.clock.now + 30 * 86_400_000)}`
  }
  async function close(): Promise<void> {
    for (const stop of stops) stop()
    for (const e of editors) e.destroy()
    configureAgentJobs(null)
    await agentJobWaitsIdle()
    await collab.close()
    servers.forceClose()
    await runners.close()
    await gh.stop()
    const kept = JSON.stringify(await w.t.admin`select details as d from audit_events where action like 'specs.%' union all select data from spec_activity union all select payload from jobs where kind like 'specs.value%' or kind like 'specs.agent%'`)
    const lines = [...log.lines, ...w.lines, ...app.lines].join('\n')
    await w.close()
    // no value, name or sentence is in a log line, an audit entry or an activity row
    for (const place of [kept, lines]) expect(place).not.toContain(SECRET)
  }
  return {
    w, app, deps, P, A, B, on, breaks, log, agent, runner, registry, queue, failed, connection, gitId, REPO, sctx,
    org, inOrg, ok, any, scene, markdownOf, until, saved, write, edit, editor, born, page, spec, post, testCase, item, term, thread, suggestion, meeting, point,
    list, get, only, act, done, eventsOf, run, quiet, settle, reset, close,
  }
}

/** Where the places of a change are, in the order in which they are shown. */
export const placesAs = (c: ValueChange): string[] => c.places.map((p) => `${p.foundOn === 'page' ? p.pageKind : p.foundOn} ${p.objectKey ?? p.name}${p.ref ? ` ${p.ref}` : ''}: ${p.sentence.slice(0, p.at)}[${p.written}]${p.sentence.slice(p.at + p.written.length)}`)
