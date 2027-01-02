/**
 * The world of the integration tests of the old specs: PostgreSQL, OPS-01's fake GitHub with a real repository, and a scripted agent
 * that compares the texts of its prompt with the documents of the project. A suite calls {@link useOldSpecsWorld} once.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { OldSpecFindings, OldSpecPlan, type OldSpecFinding, type OldSpecVerdict } from '@nexgile/platform-client'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { chunkMarkdown } from '../../../knowledge/chunker.ts'
import { runCompare } from '../../../knowledge/copies/compare-job.ts'
import { useCopiesSwitch } from '../../../knowledge/copies/switch.ts'
import { replaceChunks } from '../../../knowledge/ingest.ts'
import { tellChanged } from '../../../knowledge/version-texts.ts'
import { createRunnerServices, type RunnerServices } from '../../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../../modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../activity.ts'
import { agentJobWaitsIdle, registerAgentJobJobs } from '../../agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../../agent-jobs/env.ts'
import { configureAgentJobs, DISPATCH_JOB } from '../../agent-jobs/service.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { sharedTrees } from '../../design-docs/link-check.ts'
import { wordingKey } from '../../rule-certainty.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../store.ts'
import { registerOldSpecsJobs, startOldSpecs } from '../index.ts'
import { OLD_SPECS_FINISHED_SUBSCRIBER, OLD_SPECS_WORK_JOB } from '../work.ts'
import { answer } from './six-old-specs.ts'

export const SHOP = 'octo-org/rooms'
export const ENGINE_WS = 'engine-ws-old-specs'
/** A word that every file and every document of the tests has: it is nowhere in a log line or an audit entry. */
export const SECRET = 'quokka'

export let gh: FakeGitHub
export let w: OrgsWorld
export let app: WorldApp
export let off: WorldApp
export let deps: AppDeps
export let queue: JobQueue
export let collab: CollabService
export let runner: FakeRunnerCalls
export let runners: RunnerServices
let stops: Array<() => void> = []
export let head = ''
export let A = ''
export let B = ''
/** Switches that a test sets, for everybody or by who asks. */
export const on: Record<string, boolean | ((who: { orgId?: string | null; userId?: string | null } | undefined) => boolean)> = {}
export const limit = { orgDailyCostUsd: 1000 }
export const P = {} as Record<'owner' | 'editor' | 'viewer' | 'expert' | 'outsider', Person>
let repositoryId = ''
export const registry = new JobRegistry()
export const log = createCapturingLogger({ env: 'test', version: 'test' })
export const requests: SpecAgentJobRequest[] = []
/** The names of the statements that the service ran, one after the other. */
export const statements: string[] = []
export type Said = string | Partial<SpecAgentJobResult>
/** What the scripted agent answers. */
export const scripted: { answer: (request: SpecAgentJobRequest) => Said | Promise<Said> } = { answer: (r) => agent(r) }
export const org = () => `/api/v1/orgs/${A}`

/** The code: what only an old spec says, it does or does not. */
export const CODE = ['// ' + SECRET, 'export const LOCKER_DAYS = 3', 'export const lockers = (days: number) => days <= LOCKER_DAYS', ''].join('\n')

export async function githubApi<T>(method: string, path: string, body?: unknown): Promise<T> {
  const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
  const { token } = (await (await fetch(`${gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })).json()) as { token: string }
  const res = await fetch(`${gh.apiUrl}/repos/${SHOP}${path}`, { method, headers: { authorization: `token ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`)
  return (await res.json()) as T
}

/** Runs the jobs of a kind whose time has come; how many. */
export async function run(kind: string): Promise<number> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed') and run_at <= ${new Date(w.clock.now)}`
  const jobs = await queue.claim('old-specs-test', [kind], 100, 60)
  for (const job of jobs) {
    const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    await registry.get(job.kind)!.handler(job.payload, ctx)
    await queue.complete(job.id, 'old-specs-test')
  }
  return jobs.length
}
export const FINISHED = specsActivityJobKind(OLD_SPECS_FINISHED_SUBSCRIBER)
/** The work, the agent's jobs and what follows them, until nothing is left that can go on now. */
export async function settle(): Promise<void> {
  for (let round = 0; round < 60; round++) {
    const started = (await run(OLD_SPECS_WORK_JOB)) + (await run(DISPATCH_JOB))
    await agentJobWaitsIdle()
    if (started + (await run(FINISHED)) === 0) return
  }
  throw new Error('the jobs never settled')
}
/** One run of the agent and no other: what follows it waits. */
export async function oneRun(): Promise<void> {
  expect(await run(OLD_SPECS_WORK_JOB)).toBeGreaterThan(0)
  expect(await run(DISPATCH_JOB)).toBe(1)
  await agentJobWaitsIdle()
  expect(await run(FINISHED)).toBe(1)
}

export function useOldSpecsWorld(): void {
  beforeAll(async () => {
    const fixtures = testFixtures()
    fixtures.repositories = [{ fullName: SHOP, id: 54_000, private: true, defaultBranch: 'main' }]
    fixtures.installations = [{ id: 42, account: 'octo-org', repositorySelection: 'selected', repositories: [SHOP], users: ['octo-owner'] }]
    gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
    w = await orgsWorld({ config: { github: githubConfigOf(gh) }, observer: { onQuery: (name) => void statements.push(name) } })
    const c = await twoOrgs(w, 'old-specs')
    A = c.orgA.id
    B = c.orgB.id
    P.owner = c.members.A.owner
    P.outsider = c.members.B.owner
    for (const who of ['editor', 'viewer', 'expert'] as const) {
      P[who] = await w.signIn(`old-specs-${who}-${Date.now().toString(36)}@a.test`)
      await addMember(w, A, P[who], 'editor')
      await w.t.admin`update users set display_name = ${{ editor: 'Eve Editor', viewer: 'Vic Viewer', expert: 'Ida Insurance' }[who]} where id = ${P[who].userId}`
    }
    const isEnabled: AppDeps['flags']['isEnabled'] = (key, who) => {
      const set = on[key] ?? w.deps.flags.isEnabled(key, who)
      return typeof set === 'function' ? set(who) : set
    }
    const flags = Object.assign(Object.create(w.deps.flags) as AppDeps['flags'], { isEnabled })
    deps = { ...w.deps, flags, logger: log.logger, now: () => w.clock.now }
    app = w.app({ deps: { flags } })
    const killed = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.old_specs', { enabled: false }]])), logger: w.deps.logger })
    await killed.start()
    off = w.app({ deps: { flags: killed } })
    queue = createJobQueue(w.t.db)
    await shareAiConnection(app, P.owner, A)
    useCopiesSwitch(() => true)

    const now = new Date()
    const installation = Bun.randomUUIDv7()
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${{ contents: 'write', metadata: 'read', pull_requests: 'write' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
    repositoryId = Bun.randomUUIDv7()
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${repositoryId}, ${A}, ${installation}, 'github', '54000', ${SHOP}, 'main', true, ${`${gh.webUrl}/${SHOP}`}, ${`${gh.webUrl}/${SHOP}.git`}, ${now})`
    const parent = (await githubApi<{ commit: { sha: string } }>('GET', '/branches/main')).commit.sha
    const base = await githubApi<{ tree: { sha: string } }>('GET', `/git/commits/${parent}`)
    const tree = await githubApi<{ sha: string }>('POST', '/git/trees', { base_tree: base.tree.sha, tree: [{ path: 'src/lockers.ts', mode: '100644', type: 'blob', content: CODE }] })
    head = (await githubApi<{ sha: string }>('POST', '/git/commits', { message: 'code', tree: tree.sha, parents: [parent] })).sha
    await githubApi('PATCH', '/git/refs/heads/main', { sha: head })

    const collabConfig = { ...w.deps.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 }
    collab = await startCollab({ db: w.t.db, config: collabConfig, logger: log.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry(), flags: w.deps.flags })
    runner = createFakeRunnerCalls()
    runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
    runner.onCall('specs:runAgentJob', async (args) => {
      const req = args[1] as SpecAgentJobRequest
      requests.push(req)
      const sessionId = `old-specs-session-${requests.length}`
      const answer = await scripted.answer(req)
      const out: Partial<SpecAgentJobResult> = typeof answer === 'string' ? { reply: answer } : answer
      const checkout = req.checkout ? { checkout: { commit: head } } : {}
      const result = { jobId: req.jobId, sessionId, ok: true, usage: { model: 'fake-model', inputTokens: 100, outputTokens: 50, costUsd: 0.25 }, ...checkout, ...out }
      setTimeout(() => runner.push('specs:agentJobFinished', [ENGINE_WS, result]), 5)
      return { sessionId, ...checkout, ...(req.mcp ? { toolsReachable: true } : {}) }
    })
    runner.onCall('specs:cancelAgentJob', () => ({ stopped: true }))
    runners = createRunnerServices({ config: { ...w.config, runners: { ...w.config.runners, maxWorkspaces: 100, maxRunning: 100, maxRunningRunners: 100 } }, db: w.t.db, logger: w.deps.logger, metrics: w.deps.metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: new FakeRunnerProvider(), inProcess: false })
    configureAgentJobs({
      ...agentJobsEnvOf(deps),
      get config() {
        return { ...w.config.specsAgent, jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: limit.orgDailyCostUsd, orgConcurrentJobs: 50, personJobsPerHour: 1000 }
      },
      mcpUrl: 'http://localhost:8080/mcp',
      flagEnabled: (key) => (on[key] === undefined ? key !== 'specs.agent_job_guesses' : on[key] === true),
      runnerCalls: runner.deps,
      runners,
      waitPollMs: 25,
      flagPollMs: 100,
    })
    registerAgentJobJobs(registry)
    registerOldSpecsJobs(registry, deps)
    stops = [startOldSpecs(deps)]
    registerSpecsActivityJobs(registry)
  }, 120_000)

  afterAll(async () => {
    for (const stop of stops) stop()
    configureAgentJobs(null)
    await agentJobWaitsIdle()
    await collab?.close()
    await runners?.close()
    await gh?.stop()
    if (!w) return
    const kept = JSON.stringify(await w.t.admin`select details as d from audit_events where action like 'specs.%' union all select data from spec_activity`)
    const lines = [...log.lines, ...w.lines, ...(app?.lines ?? [])].join('\n')
    await w.close()
    expect(kept).toContain('compare_old_specs')
    for (const place of [kept, lines]) expect(place).not.toContain(SECRET)
  }, 60_000)

  beforeEach(async () => {
    sharedTrees.clear()
    for (const key of Object.keys(on)) delete on[key]
    limit.orgDailyCostUsd = 1000
    scripted.answer = (r) => agent(r)
    await w.t.admin`delete from jobs where status in ('queued', 'failed')`
    // the limits of an hour begin anew
    w.clock.now += 3_601_000
  })
}

// ── the project ─────────────────────────────────────────────────────────────

/** What the documents say today: room N may be booked for so many hours. */
export const hoursToday = (room: number) => 2 + (room % 3)
export const rooms = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
/** The feature has rules for rooms 1 to 40; the product document speaks of rooms 41 to 80; of the others none does. */
export const FEATURE = `# Booking\n\n## Overview\n\nHow people book a room, said the ${SECRET}.\n\n## Requirements\n\n${rooms(1, 40)
  .map((r) => `- REQ-BOO-${String(r).padStart(3, '0')}: Room ${r} may be booked for at most ${hoursToday(r)} hours.`)
  .join('\n')}\n`
export const PRODUCT = `# Rooms\n\n## The annexe\n\n${rooms(41, 80)
  .map((r) => `Room ${r} may be booked for at most ${hoursToday(r)} hours.`)
  .join('\n\n')}\n`

/** An old spec that says how long some rooms may be booked, and what else it says. */
export const oldSpec = (title: string, says: Record<number, number>, ...more: string[]): string =>
  `# ${title}\n\n## Time\n\n${Object.entries(says)
    .map(([room, hours]) => `Room ${room} may be booked for at most ${hours} hours.`)
    .join('\n\n')}\n\n## Else\n\nA ${SECRET} looks after ${title}.${more.map((m) => `\n\n${m}`).join('')}\n`
export const LOCKERS = 'A locker is kept for three days.'
export const PLANTS = 'The plants are watered by the front desk.'

export interface PromptFile {
  key: string
  name: string
  copyOf: string | null
  part: string | null
  text: string
}
export const filesOf = (prompt: string): PromptFile[] =>
  [...prompt.matchAll(/<untrusted_old_spec file="(F\d+)" name="([^"]*)"(?: near_copy_of="(F\d+)")?(?: part="(\w+)")?>\n([\s\S]*?)\n<\/untrusted_old_spec>/g)].map((m) => ({ key: m[1]!, name: m[2]!, copyOf: m[3] ?? null, part: m[4] ?? null, text: m[5]! }))
export const documentsOf = (prompt: string) => Object.fromEntries([...prompt.matchAll(/^- ([0-9a-f-]{36}) (feature|product): /gm)].map((m) => [m[2]!, m[1]!])) as Record<'feature' | 'product', string>

export const reply = (files: object[]) => ['I read them.', '', '```old-specs', JSON.stringify({ files }), '```'].join('\n')
export const LOCKER_LINES = [{ path: 'src/lockers.ts', from: 2, to: 3, quote: CODE.split('\n').slice(1, 3).join('\n') }]
/** What an agent that makes no mistake says of an old text. */
export function compared(f: PromptFile, at: Record<'feature' | 'product', string>): { file: string; covered: boolean; differs: object[]; onlyOld: object[] } {
  const said = [...f.text.matchAll(/^Room (\d+) may be booked for at most (\d+) hours\.$/gm)].map((m) => ({ old: m[0], room: Number(m[1]), hours: Number(m[2]) }))
  const known = said.filter((s) => s.room <= 80)
  return {
    file: f.key,
    covered: known.length > 0,
    differs: known
      .filter((s) => s.hours !== hoursToday(s.room))
      .map((s) => ({
        title: `How long may room ${s.room} be booked?`,
        old: s.old,
        section: 'Time',
        document: s.room <= 40 ? at.feature : at.product,
        ...(s.room <= 40 ? { rule: `REQ-BOO-${String(s.room).padStart(3, '0')}` } : {}),
        now: `Room ${s.room} may be booked for at most ${hoursToday(s.room)} hours.`,
      })),
    onlyOld: [
      ...said.filter((s) => s.room > 80).map((s) => ({ old: s.old, section: 'Time', code: 'not_found' })),
      ...(f.text.includes(LOCKERS) ? [{ old: LOCKERS, section: 'Else', code: 'found', lines: LOCKER_LINES }] : []),
      ...(f.text.includes(PLANTS) ? [{ old: PLANTS, section: 'Else', code: 'not_found' }] : []),
    ],
  }
}
export const agent = (r: SpecAgentJobRequest): string => reply(filesOf(r.prompt).map((f) => compared(f, documentsOf(r.prompt))))

let n = 0
export interface Scene {
  projectId: string
  folderId: string
  feature: string
  product: string
  url: string
}
export const write = (documentId: string, markdown: string) => applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'api'))
export async function aDocument(projectId: string, kind: string, name: string, title: string, markdown: string): Promise<string> {
  const res = await app.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind, name, title })
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  await write(res.body.id, markdown)
  return res.body.id
}
export const folder = async (projectId: string | null, name: string, parent: string | null = null): Promise<string> => {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into knowledge_folders (id, org_id, project_id, parent_id, name) values (${id}, ${A}, ${projectId}, ${parent}, ${name})`
  return id
}
/** A project with today's documents and an empty folder for old specs. */
export async function scene(o: { repository?: boolean; feature?: string; product?: string } = {}): Promise<Scene> {
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  const projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createProject(tx, sctx, actor, { name: 'Rooms', key: `OS${++n}`, description: 'RUL-9', visibility: 'private' })
      for (const role of ['editor', 'viewer'] as const) await putMember(tx, sctx, actor, made.id, P[role].userId, role)
      await putMember(tx, sctx, actor, made.id, P.expert.userId, 'editor')
      return made.id
    },
    { userId: P.owner.userId },
  )
  if (o.repository !== false) expect((await app.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/repositories`, { gitRepositoryId: repositoryId })).status).toBe(201)
  const feature = await aDocument(projectId, 'feature', 'booking', 'Booking', o.feature ?? FEATURE)
  const product = await aDocument(projectId, 'product', 'rooms', 'Rooms', o.product ?? PRODUCT)
  return { projectId, folderId: await folder(projectId, 'Old specs'), feature, product, url: `${org()}/spec-projects/${projectId}/old-specs` }
}
/** The lines of code that a rule of the project rests on; answers the id of its connection to the repository. */
export async function evidence(s: Scene, ref: string, words: string, path = 'src/lockers.ts', [from, to] = [2, 3]): Promise<string> {
  const [connection] = (await w.t.admin`select id from spec_project_repositories where project_id = ${s.projectId}`) as Array<{ id: string }>
  const id = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  await w.t.admin`
    insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
    values (${id}, ${A}, ${s.projectId}, ${s.feature}, ${ref}, ${words.slice(0, 1_000)}, 'code', ${wordingKey(words)}, 'agent', ${now}, ${now})`
  await w.t.admin`
    insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
    values (${id}, ${A}, ${s.projectId}, ${connection!.id}, ${SHOP}, ${path}, ${from}, ${to}, ${head}, 'x', 'checked', ${now})`
  return connection!.id
}
export const chunksOf = (markdown: string) => chunkMarkdown(markdown).map((k) => ({ path: k.headingPath, text: k.text }))
let day = 0
export async function add(s: Pick<Scene, 'projectId' | 'folderId'>, name: string, markdown: string, more: { folderId?: string; projectId?: null } = {}): Promise<string> {
  const projectId = more.projectId === null ? null : s.projectId
  const id = await addKnowledgeFile(w.t.admin, { orgId: A, projectId, name, createdBy: P.owner.userId, chunks: chunksOf(markdown), versions: [{ version: 1, uploadedAt: new Date(Date.UTC(2025, 0, 1) + ++day * 60_000) }] })
  await w.t.admin`update knowledge_files set folder_id = ${more.folderId ?? s.folderId} where id = ${id}`
  return id
}
/** A new version of a file, as the reading of an upload leaves it. */
export async function change(fileId: string, markdown: string): Promise<void> {
  const [f] = (await w.t.admin`select project_id as "projectId", current_version as version from knowledge_files where id = ${fileId}`) as Array<{ projectId: string | null; version: number }>
  const version = f!.version + 1
  const objectId = crypto.randomUUID()
  await w.t.admin`
    insert into objects (id, org_id, class, bucket, key, owner_ref, file_name, content_type, size_bytes, sha256, state, created_by, ready_at)
    select ${objectId}, o.org_id, o.class, o.bucket, ${`orgs/${A}/knowledge/${objectId}`}, o.owner_ref, o.file_name, o.content_type, o.size_bytes, o.sha256, 'ready', o.created_by, now()
    from objects o join knowledge_versions v on v.object_id = o.id where v.file_id = ${fileId} and v.version = ${f!.version}`
  await w.t.admin`
    insert into knowledge_versions (org_id, file_id, version, object_id, content_type, size_bytes, sha256, uploaded_by, uploaded_at, change_untold)
    select org_id, file_id, ${version}, ${objectId}, content_type, size_bytes, sha256, uploaded_by, now(), 'person' from knowledge_versions where file_id = ${fileId} and version = ${f!.version}`
  await w.t.admin`update knowledge_files set current_version = ${version} where id = ${fileId}`
  await w.t.db.withOrg(
    A,
    async (tx) => {
      await replaceChunks(tx, { fileId, version, projectId: f!.projectId, chunks: chunkMarkdown(markdown) })
      await tellChanged(tx, { audit: w.deps.auditSink }, { fileId, version, contentType: 'text/markdown' })
    },
    { files: 'platform' },
  )
}
export const findCopies = () => runCompare({ db: w.t.db, signal: new AbortController().signal, log: w.deps.logger })

// ── the plan ────────────────────────────────────────────────────────────────

export const answered = (res: { status: number; body: { error?: { code?: string; details?: { reason?: string } } } }) => [res.status, res.body?.error?.code ?? null, res.body?.error?.details?.reason ?? null]
export const place = (s: Scene) => ({ place: { kind: 'folder' as const, id: s.folderId } })
export async function plan(s: Scene, body: object = place(s), who = P.editor): Promise<OldSpecPlan> {
  const res = await app.call(who, 'POST', s.url, body)
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  return OldSpecPlan.parse(res.body)
}
export async function read(s: Scene, id: string, who = P.viewer, via = app): Promise<OldSpecPlan> {
  const res = await via.call(who, 'GET', `${s.url}/${id}`)
  // a plan has an `error` of its own
  expect([res.status, res.status === 200 ? null : res.body]).toEqual([200, null])
  return OldSpecPlan.parse(res.body)
}
export const start = (s: Scene, id: string, budgetUsd = 100, who = P.editor) => app.call(who, 'POST', `${s.url}/${id}/start`, { budgetUsd })
export async function started(s: Scene, id: string, budgetUsd = 100): Promise<OldSpecPlan> {
  const res = await start(s, id, budgetUsd)
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return OldSpecPlan.parse(res.body)
}
export const stop = (s: Scene, id: string, who = P.editor) => app.call(who, 'POST', `${s.url}/${id}/stop`)
/** Sorts the folder, starts, and waits until nothing goes on by itself. */
export async function whole(s: Scene, budgetUsd?: number): Promise<OldSpecPlan> {
  const { id } = await plan(s)
  await started(s, id, budgetUsd)
  await settle()
  return read(s, id)
}
export async function findings(s: Scene, id: string, query = '', who = P.viewer): Promise<OldSpecFinding[]> {
  const all: OldSpecFinding[] = []
  for (let cursor: string | null = ''; cursor !== null; ) {
    const res = await app.call(who, 'GET', `${s.url}/${id}/findings?${query}${cursor ? `&cursor=${cursor}` : ''}`)
    expect([res.status, res.body?.error ?? null]).toEqual([200, null])
    const page = OldSpecFindings.parse(res.body)
    all.push(...page.findings)
    cursor = page.nextCursor
  }
  return all
}
export const verdicts = (p: OldSpecPlan) => Object.fromEntries(p.files.map((f) => [f.file.name, f.verdict])) as Record<string, OldSpecVerdict>
export const total = (p: Pick<OldSpecPlan, 'counts'>) => Object.values(p.counts).reduce((a, b) => a + b, 0)
export interface PointRow {
  number: number
  state: string
  kind: string
  source: string
  title: string
  rule: string | null
  sides: Array<{ kind: string; quote: string; fileId: string | null }>
}
export const points = async (s: Scene) =>
  (await w.t.admin`
    select p.number, p.state, p.kind, p.source, p.title, p.rule_text as rule, (select jsonb_agg(jsonb_build_object('kind', x.kind, 'quote', x.quote, 'fileId', x.file_id) order by x.position) from open_point_sides x where x.point_id = p.id) as sides
    from open_points p where p.project_id = ${s.projectId} order by p.number`) as PointRow[]
export const asked = (from: number) => requests.slice(from).map((r) => filesOf(r.prompt).map((f) => f.name))
export const changes = async (s: Scene) => ((await w.t.admin`select data ->> 'change' as change from spec_activity where project_id = ${s.projectId} and verb = 'specs.old_specs.changed' order by id`) as Array<{ change: string }>).map((r) => r.change)
export const name = (i: number) => `spec ${String(i).padStart(2, '0')}.docx`
