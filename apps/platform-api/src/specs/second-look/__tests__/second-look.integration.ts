/**
 * RUL-6 on PostgreSQL, OPS-01's fake GitHub with real repositories, and a scripted agent: a second look at the code of a
 * feature.
 *
 * - A run with one rule more, one missing and one different: what the prompt holds and leaves out, the two sides beside
 *   each other, and taking rules over as suggestions with their lines of code.
 * - A rule that people confirmed stays word for word: an open point in place of a suggestion, one for each rule.
 * - The lines of an answer: wrong ones, invented ones, those of a document, a rule that was concluded.
 * - Which repository is read; one that the person cannot open.
 * - Two presses at once, a newer look, a rule that changed since, an approved document, a look that failed, was stopped or
 *   cleared, another job at work, limits.
 * - Roles, another organisation, tokens, a share, the kill switch.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { RequirementSourceList, SecondLook, TakenSecondLook, type SecondLookPair } from '@nexgile/platform-client'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { HAIKU, offerModels, OPUS } from '../../../../test/helpers/offered-models.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { useFullDepthSwitch } from '../../full-depth.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { clearPersonAccessCache } from '../../../modules/repository-rights/person-access.ts'
import { createRunnerServices, type RunnerServices } from '../../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../../modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { agentJobWaitsIdle, clearAgentJobResults, registerAgentJobJobs } from '../../agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../../agent-jobs/env.ts'
import { configureAgentJobs, DISPATCH_JOB } from '../../agent-jobs/service.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { sharedTrees } from '../../design-docs/link-check.ts'
import { rebuildDocumentLinks } from '../../design-docs/store.ts'
import { ruleChecksEnv, startRuleChecks } from '../../rule-checks/service.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../store.ts'
import { startSuggestions, suggestionsEnv } from '../../suggestions.ts'
import { startSecondLooks } from '../env.ts'

setDefaultTimeout(120_000)

const SHOP = 'octo-org/shop'
const MAIL = 'octo-org/mail'
const ENGINE_WS = 'engine-ws-second-look'
/** A word that every file and every rule of the tests has: it is nowhere in a log line or an audit entry. */
const SECRET = 'quokka'

let gh: FakeGitHub
let w: OrgsWorld
let app: WorldApp
let off: WorldApp
let deps: AppDeps
let queue: JobQueue
let collab: CollabService
let runner: FakeRunnerCalls
let runners: RunnerServices
let stops: Array<() => void> = []
let aiSlug = ''
let A = ''
let B = ''
const on = { looks: true, points: true, drafting: true, depth: false }
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'anna' | 'viewer' | 'outsider', Person>
const git = { [SHOP]: '', [MAIL]: '' } as Record<string, string>
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const requests: SpecAgentJobRequest[] = []
/** What the scripted agent answers; null: no runner takes a job, so what was started waits. */
let script: ((prompt: string) => string | Partial<SpecAgentJobResult>) | null = null
const org = () => `/api/v1/orgs/${A}`

const FILES: Record<string, string> = {
  'src/checkout/approval.ts': [`// ${SECRET}: an order of 9,999 needs two approvals`, 'export function approve(total: number): string {', '  const limit = 500', '  if (total > limit) {', "    return 'approval'", '  }', "  return 'ok'", '}', ''].join('\n'),
  'src/checkout/session.ts': ['export const MINUTES = 30', 'export const expired = (idle: number) => idle > MINUTES', ''].join('\n'),
  'src/checkout/stock.ts': ['export function order(pieces: number, stock: number): boolean {', "  if (pieces > stock) throw new Error('out of stock')", '  return true', '}', ''].join('\n'),
}
/** What the document says: the session is wrong, the stock is missing, and the balance stands nowhere in the code. */
const RULES = [`An order above 500 euros needs an approval, says the ${SECRET}.`, `A session ends after 20 minutes without a click of the ${SECRET}.`, `Owners can see the balance of the ${SECRET}.`] as const
/** What the second look writes. */
const FOUND = {
  approval: { section: 'requirements', text: `Orders over 500 € have to be approved, says the ${SECRET}.`, code: [{ path: 'src/checkout/approval.ts', from: 3, to: 4, quote: '  const limit = 500\n  if (total > limit) {' }] },
  session: { section: 'behaviour', text: `A session ends after 30 minutes without a click of the ${SECRET}.`, code: [{ path: 'src/checkout/session.ts', from: 1, to: 1, quote: 'export const MINUTES = 30' }] },
  stock: { section: 'behaviour', text: `The ${SECRET} refuses an order of more pieces than there are in stock.`, code: [{ path: 'src/checkout/stock.ts', from: 2, to: 2, quote: "  if (pieces > stock) throw new Error('out of stock')" }] },
} as const
const said = (...rules: object[]) => `I read the code.\n\n\`\`\`feature-rules\n${JSON.stringify({ rules })}\n\`\`\`\n`
const all = () => said(FOUND.approval, FOUND.session, FOUND.stock)

let ghToken = ''
async function api<T>(repository: string, method: string, path: string, body?: unknown): Promise<T> {
  if (!ghToken) {
    const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
    ghToken = ((await (await fetch(`${gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })).json()) as { token: string }).token
  }
  const res = await fetch(`${gh.apiUrl}/repos/${repository}${path}`, { method, headers: { authorization: `token ${ghToken}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`)
  return (await res.json()) as T
}
const heads: Record<string, string> = {}
async function commit(repository: string, files: Record<string, string>): Promise<void> {
  const parent = (await api<{ commit: { sha: string } }>(repository, 'GET', '/branches/main')).commit.sha
  const base = await api<{ tree: { sha: string } }>(repository, 'GET', `/git/commits/${parent}`)
  const tree = await api<{ sha: string }>(repository, 'POST', '/git/trees', { base_tree: base.tree.sha, tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) })
  const { sha } = await api<{ sha: string }>(repository, 'POST', '/git/commits', { message: 'code', tree: tree.sha, parents: [parent] })
  await api(repository, 'PATCH', '/git/refs/heads/main', { sha })
  heads[repository] = sha
}

/** The agent's jobs, until none waits. */
async function settle(): Promise<void> {
  for (let round = 0; round < 20; round++) {
    await w.t.admin`update jobs set run_at = now() where kind = ${DISPATCH_JOB} and status in ('queued', 'failed')`
    const jobs = await queue.claim('look-test', [DISPATCH_JOB], 100, 60)
    for (const job of jobs) {
      const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
      await registry.get(job.kind)!.handler(job.payload, ctx)
      await queue.complete(job.id, 'look-test')
    }
    await agentJobWaitsIdle()
    if (jobs.length === 0) return
  }
  throw new Error('the jobs never settled')
}

beforeAll(async () => {
  const fixtures = testFixtures()
  fixtures.repositories = [SHOP, MAIL].map((fullName, i) => ({ fullName, id: 53_000 + i, private: true, defaultBranch: 'main' }))
  fixtures.installations = [{ id: 42, account: 'octo-org', repositorySelection: 'selected', repositories: [SHOP, MAIL], users: ['octo-owner'] }]
  gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  const c = await twoOrgs(w, 'second-look')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'commenter', 'anna', 'viewer'] as const) {
    P[who] = await w.signIn(`second-look-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
    await w.t.admin`update users set display_name = ${{ anna: 'Anna Arndt', editor: 'Eve Editor' }[who as string] ?? who} where id = ${P[who].userId}`
  }
  const isEnabled: AppDeps['flags']['isEnabled'] = (key, who) => (key === 'specs.second_look' ? on.looks : key === 'specs.rule_decisions' ? on.points : key === 'specs.agent_drafting' ? on.drafting : key === 'specs.full_depth' ? on.depth : w.deps.flags.isEnabled(key, who))
  const flags = Object.assign(Object.create(w.deps.flags) as AppDeps['flags'], { isEnabled })
  deps = { ...w.deps, flags, logger: log.logger, now: () => w.clock.now }
  app = w.app({ deps: { flags } })
  const killed = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.second_look', { enabled: false }]])), logger: w.deps.logger })
  await killed.start()
  off = w.app({ deps: { flags: killed } })
  queue = createJobQueue(w.t.db)
  aiSlug = (await shareAiConnection(app, P.owner, A)).slug

  const now = new Date()
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${{ contents: 'write', metadata: 'read', pull_requests: 'write' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  for (const [i, name] of [SHOP, MAIL].entries()) {
    git[name] = Bun.randomUUIDv7()
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${git[name]}, ${A}, ${installation}, 'github', ${String(53_000 + i)}, ${name}, 'main', true, ${`${gh.webUrl}/${name}`}, ${`${gh.webUrl}/${name}.git`}, ${now})`
  }
  await commit(SHOP, { ...FILES, '.nexgile/specs/checkout/notes.md': `A ${SECRET} note.\n` })
  await commit(MAIL, { 'src/send.ts': `// ${SECRET}\nexport const RETRIES = 3\nexport const send = () => RETRIES\n` })

  const collabConfig = { ...w.deps.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 }
  collab = await startCollab({ db: w.t.db, config: collabConfig, logger: log.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry(), flags: w.deps.flags })
  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:runAgentJob', (args) => {
    const req = args[1] as SpecAgentJobRequest
    requests.push(req)
    const sessionId = `second-look-session-${requests.length}`
    const answer = script!(req.prompt)
    const out: Partial<SpecAgentJobResult> = typeof answer === 'string' ? { reply: answer } : answer
    const repository = req.checkout!.repositoryPath.split('/').slice(-2).join('/')
    const checkout = { commit: heads[repository] }
    const result = { jobId: req.jobId, sessionId, ok: true, usage: { model: 'fake-model', inputTokens: 100, outputTokens: 50, costUsd: 0.25 }, checkout, ...out }
    setTimeout(() => runner.push('specs:agentJobFinished', [ENGINE_WS, result]), 5)
    return { sessionId, checkout }
  })
  runner.onCall('specs:cancelAgentJob', () => ({ stopped: true }))
  runners = createRunnerServices({ config: { ...w.config, runners: { ...w.config.runners, maxWorkspaces: 100, maxRunning: 100, maxRunningRunners: 100 } }, db: w.t.db, logger: w.deps.logger, metrics: w.deps.metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: new FakeRunnerProvider(), inProcess: false })
  configureAgentJobs({
    ...agentJobsEnvOf(deps),
    config: { ...w.config.specsAgent, jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 1000, orgConcurrentJobs: 50, personJobsPerHour: 1000 },
    flagEnabled: (key) => (key === 'specs.agent_drafting' ? on.drafting : key !== 'specs.agent_job_tools' && key !== 'specs.agent_job_guesses'),
    runnerCalls: runner.deps,
    runners,
    waitPollMs: 25,
    flagPollMs: 100,
  })
  registerAgentJobJobs(registry)
  stops = [startSecondLooks(deps), startSuggestions(suggestionsEnv(deps)), startRuleChecks(ruleChecksEnv(deps))]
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
  expect(kept).toContain('feature_second_look')
  for (const place of [kept, lines]) expect(place).not.toContain(SECRET)
}, 60_000)

beforeEach(async () => {
  gh.clearFaults()
  sharedTrees.clear()
  Object.assign(on, { looks: true, points: true, drafting: true, depth: false })
  script = null
  await w.t.admin`delete from jobs where status in ('queued', 'failed')`
  w.clock.now += 3_601_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

let n = 0
interface Scene {
  projectId: string
  /** The feature document, and the address of its second look. */
  id: string
  url: string
}
const documentsUrl = (id: string) => `${org()}/documents/${id}`
const write = (documentId: string, markdown: string) => applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'api'))
const textOf = async (documentId: string): Promise<string> => ((await w.t.admin`select markdown as text from spec_documents where id = ${documentId}`)[0] as { text: string }).text
const answered = (res: { status: number; body: { error?: { code?: string; details?: { reason?: string } } } }) => [res.status, res.body?.error?.code ?? null, res.body?.error?.details?.reason ?? null]

async function project(repositories: readonly string[] = [SHOP]): Promise<string> {
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  const projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createProject(tx, sctx, actor, { name: 'Shop', key: `SL${++n}`, description: 'RUL-6', visibility: 'private' })
      for (const [who, role] of [['editor', 'editor'], ['commenter', 'commenter'], ['anna', 'commenter'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, actor, made.id, P[who].userId, role)
      return made.id
    },
    { userId: P.owner.userId },
  )
  for (const name of repositories) {
    w.clock.now += 1_000
    expect((await app.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/repositories`, { gitRepositoryId: git[name] })).status).toBe(201)
  }
  return projectId
}
async function aDocument(projectId: string, kind: string, name: string, title: string, markdown: string, more: object = {}): Promise<string> {
  const res = await app.call([P.owner, P.editor][n % 2]!, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind, name, title, ...more })
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  await write(res.body.id, markdown)
  await w.t.db.withOrg(A, (tx) => rebuildDocumentLinks(tx, res.body.id), { userId: P.owner.userId })
  return res.body.id
}
async function evidence(documentId: string, anchor: string, path: string, from: number, to = from, repository?: string): Promise<void> {
  w.clock.now += 1_000
  const res = await app.call(P.editor, 'POST', `${documentsUrl(documentId)}/sources`, { anchor, target: { kind: 'code', path, lineFrom: from, lineTo: to, ...(repository ? { repository } : {}) } })
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
}
const ruleText = (rules: readonly string[]) => rules.map((r, i) => `- REQ-CHE-${String(i + 1).padStart(3, '0')}: ${r}`).join('\n')
/** The feature Checkout with its three rules, two of which were read from the code. */
async function scene(o: { repositories?: readonly string[]; rules?: readonly string[]; evidence?: boolean } = {}): Promise<Scene> {
  const projectId = await project(o.repositories)
  const id = await aDocument(projectId, 'feature', 'checkout', 'Checkout', `# Checkout\n\n## Overview\n\nHow people pay.\n\n## Requirements\n\n${ruleText(o.rules ?? RULES)}\n`)
  if (o.evidence !== false) {
    await evidence(id, 'REQ-CHE-001', 'src/checkout/approval.ts', 3, 4)
    await evidence(id, 'REQ-CHE-002', 'src/checkout/session.ts', 1)
  }
  return { projectId, id, url: `${documentsUrl(id)}/second-look` }
}
async function read(s: Pick<Scene, 'url'>, who = P.viewer, via = app): Promise<SecondLook> {
  const res = await via.call(who, 'GET', s.url)
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return SecondLook.parse(res.body)
}
/** Presses **Look again** and waits for what the agent says. */
async function look(s: Scene, answer: string | Partial<SpecAgentJobResult> = all(), who = P.editor): Promise<SecondLook> {
  script = () => answer
  w.clock.now += 1_000
  const res = await app.call(who, 'POST', s.url)
  expect([res.status, res.body?.error ?? null]).toEqual([202, null])
  expect(SecondLook.parse(res.body)).toMatchObject({ state: 'reading', mayStart: false, mayStop: true })
  await settle()
  return read(s, who)
}
const take = (s: Scene, l: SecondLook, as: 'suggestion' | 'point', rules: number[], who = P.editor) => app.call(who, 'POST', `${s.url}/take`, { jobId: l.result!.jobId, as, rules })
async function took(s: Scene, l: SecondLook, as: 'suggestion' | 'point', rules: number[], who = P.editor): Promise<TakenSecondLook> {
  const res = await take(s, l, as, rules, who)
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return TakenSecondLook.parse(res.body)
}
/** Each pair in a few words: the rule of the document, the one of the second look, and how they differ. */
const NAMES: ReadonlyArray<[string, string]> = Object.entries(FOUND).map(([name, r]) => [r.text, name])
const nameOf = (text: string) => NAMES.find(([t]) => t === text)?.[1] ?? text
const short = (p: SecondLookPair) => [p.first?.ref?.slice(-3) ?? null, p.second && nameOf(p.second.text), p.by, p.difference]
const pairs = (l: SecondLook) => l.result!.pairs.map(short)
const place = (l: SecondLook, name: string) => l.result!.pairs.find((p) => p.second && nameOf(p.second.text) === name)!
interface Suggested {
  id: string
  before: string
  after: string
  status: string
  source: string
  note: string | null
  author: string
}
const suggestions = async (documentId: string) => (await w.t.admin`select id, before_text as before, after_text as after, status, source, note, author_user_id as author from spec_suggestions where document_id = ${documentId} order by created_at, id`) as Suggested[]
const decide = async (id: string, what: 'accept' | 'reject') => {
  const res = await app.call(P.editor, 'POST', `${org()}/suggestions/${id}/${what}`, {})
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
}
const points = async (s: Scene) => (await w.t.admin`
  select p.number, p.state, p.kind, p.source, p.title, p.rule_text as rule, (select string_agg(quote, ' | ' order by position) from open_point_sides x where x.point_id = p.id) as sides
  from open_points p where p.project_id = ${s.projectId} order by p.number`) as Array<{ number: number; state: string; kind: string; source: string; title: string; rule: string; sides: string }>
/** Anna says that the rules are right as they are. */
async function confirmed(s: Scene, refs?: readonly string[]): Promise<void> {
  const checks = `${org()}/spec-projects/${s.projectId}/rule-checks`
  expect((await app.call(P.editor, 'POST', checks, { areas: [{ documentId: s.id, personIds: [P.anna.userId] }] })).status).toBe(200)
  for (const c of (await app.call(P.anna, 'GET', `${checks}/mine`)).body.items as Array<{ id: string; rule: { ref: string; text: string } }>) {
    if (refs && !refs.includes(c.rule.ref)) continue
    expect((await app.call(P.anna, 'PUT', `${checks}/${c.id}/answer`, { answer: 'right', text: c.rule.text })).status).toBe(200)
  }
}

// ── what a second look finds ────────────────────────────────────────────────

test('a run with one rule more, one missing and one different: both sides beside each other, and a person takes over what they want', async () => {
  const s = await scene()
  expect(await read(s)).toEqual({ state: 'none', jobId: null, startedAt: null, startedBy: null, errorCode: null, costUsd: 0, result: null, approved: false, enabled: true, mayStart: false, mayStop: false })
  const before = await textOf(s.id)
  const l = await look(s)

  // the prompt says where the code is, and nothing of the rules that are there
  const { prompt, checkout } = requests.at(-1)!
  expect(checkout).toMatchObject({ ref: 'refs/heads/main' })
  expect(checkout!.repositoryPath).toEndWith(`/${SHOP}`)
  for (const part of ['Title: Checkout', '- src/checkout/approval.ts', '- src/checkout/session.ts', 'Write the rules in English.']) expect(prompt).toContain(part)
  expect(prompt).toContain('<untrusted_documents>\n- .nexgile/specs/\n')
  for (const part of ['REQ-CHE', '20 minutes', 'balance', SECRET, 'How people pay']) expect(prompt).not.toContain(part)

  expect(l).toMatchObject({ state: 'done', startedBy: 'Eve Editor', errorCode: null, costUsd: 0.25, mayStart: true, mayStop: false, result: { repository: SHOP, commit: heads[SHOP], otherRepositories: [], left: 0 } })
  expect(pairs(l)).toEqual([
    ['001', 'approval', 'code', null],
    ['002', 'session', 'code', 'number'],
    ['003', null, null, null],
    [null, 'stock', null, null],
  ])
  expect(place(l, 'stock').second).toEqual({ section: 'behaviour', text: FOUND.stock.text, concluded: null, code: [{ path: 'src/checkout/stock.ts', lineFrom: 2, lineTo: 2, url: `${gh.webUrl}/${SHOP}/blob/${heads[SHOP]}/src/checkout/stock.ts#L2` }] })
  expect(l.result!.pairs.map((p) => p.may)).toEqual([[], ['suggestion', 'point'], [], ['suggestion']])
  // who only reads sees the same and may do nothing
  expect((await read(s, P.viewer)).result!.pairs.map((p) => [p.first?.text ?? null, p.may.length])).toEqual([[RULES[0], 0], [RULES[1], 0], [RULES[2], 0], [null, 0]])
  // looking changed nothing
  expect(await textOf(s.id)).toBe(before)
  expect([await suggestions(s.id), await points(s)]).toEqual([[], []])

  const { taken, left, look: after } = await took(s, l, 'suggestion', [place(l, 'session').n, place(l, 'stock').n])
  expect([taken, left]).toEqual([2, 0])
  expect(after.result!.pairs.map((p) => p.suggestion?.status ?? null)).toEqual([null, 'pending', null, 'pending'])
  expect(after.result!.pairs.map((p) => p.may)).toEqual([[], ['point'], [], []])
  expect(await textOf(s.id)).toBe(before)
  const written = await suggestions(s.id)
  const day = new Date(w.clock.now).toISOString().slice(0, 10)
  expect(written.map((x) => [x.before, x.source, x.author === P.editor.userId, x.note])).toEqual([
    ['20', 'agent', true, `A second look at the code on ${day} wrote this rule.`],
    ['', 'agent', true, `A second look at the code on ${day} wrote this rule.`],
  ])
  expect(written[0]!.after).toBe('30')
  expect(written[1]!.after).toContain(FOUND.stock.text)

  for (const x of written) await decide(x.id, 'accept')
  const text = await textOf(s.id)
  expect(text).toContain(`REQ-CHE-002: ${FOUND.session.text}`)
  expect(text).toContain(`REQ-CHE-004: ${FOUND.stock.text}`)
  expect(text).toContain(RULES[2])
  // the lines are the new rule's evidence
  const sources = RequirementSourceList.parse((await app.call(P.viewer, 'GET', `${documentsUrl(s.id)}/sources`)).body).items
  expect(sources.filter((x) => x.anchor.startsWith('REQ-CHE-004')).map((x) => [x.kind, x.code!.path, x.code!.lineFrom, x.code!.state])).toEqual([['code', 'src/checkout/stock.ts', 2, 'checked']])
  // and those of the rule that has other words now, although the document had named the same ones
  const certain = (await app.call(P.viewer, 'GET', `${documentsUrl(s.id)}/rules`)).body.items as Array<{ ref: string; certainty: { state: string } }>
  expect(certain.map((r) => [r.ref, r.certainty.state])).toEqual([['REQ-CHE-001', 'read'], ['REQ-CHE-002', 'read'], ['REQ-CHE-003', 'without_evidence'], ['REQ-CHE-004', 'read']])
  expect((await read(s)).result!.pairs.map((p) => [p.first?.now ?? null, p.suggestion?.status ?? null])).toEqual([['same', null], ['changed', 'accepted'], ['same', null], [null, 'accepted']])
  // looked at again, only what the code never says is left
  expect(pairs(await look(s))).toEqual([
    ['001', 'approval', 'code', null],
    ['002', 'session', 'code', null],
    ['003', null, null, null],
    ['004', 'stock', 'code', null],
  ])
})

test('a rule that somebody confirmed stays word for word: a contradiction is an open point, one for the rule', async () => {
  const s = await scene()
  await confirmed(s, ['REQ-CHE-001', 'REQ-CHE-002'])
  const before = await textOf(s.id)
  const certainty = async () => (await w.t.admin`select ref, text, confirmed_key = text_key as confirmed from feature_rules where document_id = ${s.id} and gone_at is null order by position`) as unknown[]
  const rules = await certainty()
  const l = await look(s)
  const day = new Date(w.clock.now).toISOString().slice(0, 10)
  const session = place(l, 'session')
  expect(session).toMatchObject({ first: { text: RULES[1], confirmed: true, now: 'same' }, difference: 'number', point: { number: 1, state: 'proposed' }, suggestion: null, may: [] })
  expect(await points(s)).toEqual([
    {
      number: 1,
      state: 'proposed',
      kind: 'behaviour',
      source: 'agent',
      title: 'Does the code say something else? REQ-CHE-002',
      rule: RULES[1],
      sides: `A second look at the code on ${day} says: “${FOUND.session.text}” (src/checkout/session.ts:1 in ${SHOP}, commit ${heads[SHOP]!.slice(0, 12)})`,
    },
  ])
  // asked for all the same, it takes no suggestion
  expect(await took(s, l, 'suggestion', [session.n])).toMatchObject({ taken: 0, left: 1 })
  expect(await suggestions(s.id)).toEqual([])

  // a second and a third run change neither the words nor the point
  expect(place(await look(s), 'session').point).toEqual({ number: 1, state: 'proposed' })
  const opposite = said({ section: 'requirements', text: `An order above 500 euros needs no approval, says the ${SECRET}.`, code: FOUND.approval.code }, { ...FOUND.session, text: `A session never ends without a click of the ${SECRET}.` })
  await look(s, opposite)
  expect(await textOf(s.id)).toBe(before)
  expect(await certainty()).toEqual(rules)
  expect((await points(s)).map((p) => [p.number, p.rule])).toEqual([[1, RULES[1]], [2, RULES[0]]])
  expect(await suggestions(s.id)).toEqual([])
})

test('no point is made by itself while the decisions about rules are switched off, and the look still ends well', async () => {
  const s = await scene()
  await confirmed(s)
  on.points = false
  const l = await look(s)
  expect(place(l, 'session')).toMatchObject({ point: null, may: [] })
  expect(await points(s)).toEqual([])
})

test('which of the two is right, a person asks as an open point; the same words again find the one there is', async () => {
  const s = await scene()
  const l = await look(s)
  const { n: session } = place(l, 'session')
  expect(await took(s, l, 'point', [session, place(l, 'stock').n, place(l, 'approval').n, 999], P.commenter)).toMatchObject({ taken: 1, left: 3 })
  expect((await points(s)).map((p) => [p.number, p.state, p.source])).toEqual([[1, 'open', 'person']])
  expect(await took(s, l, 'point', [session])).toMatchObject({ taken: 0, left: 1 })
  expect(place(await look(s), 'session')).toMatchObject({ point: null, may: ['suggestion', 'point'] })
  const again = await read(s, P.editor)
  expect(place((await took(s, again, 'point', [session])).look, 'session').point).toEqual({ number: 1, state: 'open' })
  expect(await points(s)).toHaveLength(1)
})

// ── the lines of an answer ──────────────────────────────────────────────────

test('lines count only where they stand in the code: wrong numbers are put right, invented lines and documents are not kept, a conclusion is one', async () => {
  const s = await scene({ rules: [RULES[0]], evidence: false })
  const l = await look(
    s,
    said(
      // the lines stand somewhere else in the file
      { ...FOUND.stock, code: [{ path: 'src/checkout/stock.ts', from: 40, to: 40, quote: "if (pieces > stock) throw new Error('out of stock')" }] },
      { ...FOUND.session, code: [{ path: 'src/checkout/session.ts', from: 1, to: 1, quote: 'export const MINUTES = 45' }, { path: 'src/nowhere.ts', from: 1, to: 1 }, { path: '.nexgile/specs/checkout/notes.md', from: 1, to: 1 }] },
      { section: 'behaviour', text: `Nobody at the ${SECRET} is told when a payment fails.`, concluded: 'No code sends a message after a failure.' },
      { section: 'requirements', text: '  ', code: [] },
    ),
  )
  expect(l.result!.pairs.filter((p) => p.second).map((p) => [p.second!.text, p.second!.code.map((c) => `${c.path}:${c.lineFrom}`), p.second!.concluded])).toEqual([
    [FOUND.stock.text, ['src/checkout/stock.ts:2'], null],
    [FOUND.session.text, [], null],
    [`Nobody at the ${SECRET} is told when a payment fails.`, [], 'No code sends a message after a failure.'],
  ])
  const last = l.result!.pairs.find((p) => p.second?.concluded)!
  expect(await took(s, l, 'suggestion', [last.n])).toMatchObject({ taken: 1 })
  await decide((await suggestions(s.id))[0]!.id, 'accept')
  const rules = (await app.call(P.viewer, 'GET', `${documentsUrl(s.id)}/rules`)).body.items as Array<{ text: string; certainty: { state: string; reason: string | null } }>
  expect(rules.find((r) => r.text.startsWith('Nobody'))!.certainty).toMatchObject({ state: 'concluded', reason: 'No code sends a message after a failure.' })
})

test('a weakness of the code goes to the security contacts alone, and nothing of it stays with the look', async () => {
  const s = await scene()
  const weakness = { title: 'Orders are approved for anybody', description: `No sign-in is asked for.\u0007 The ${SECRET} is open.`, kind: 'access_check', severity: 'high', code: [{ path: 'src/checkout/approval.ts', from: 2, to: 8, place: 'approve' }] }
  const answer = `\`\`\`feature-rules\n${JSON.stringify({ rules: [FOUND.approval], weaknesses: [weakness, { ...weakness, title: 'The key stands in the code', kind: 'a new word', severity: 'very', code: [{ path: 'src/checkout/session.ts' }] }] })}\n\`\`\``
  const l = await look(s, answer)
  expect(l).toMatchObject({ state: 'done', errorCode: null })
  expect(pairs(l).filter((p) => p[1])).toEqual([['001', 'approval', 'code', null]])
  expect(requests.at(-1)!.prompt).toContain('put that into `weaknesses` of your answer')

  const findings = async (who: Person) => (await app.call(who, 'GET', `${org()}/spec-projects/${s.projectId}/security-findings`)).body.items as Array<{ id: string; title: string; kind: string; severity: string; state: string; reports: number }>
  const reported = await findings(P.owner)
  expect(reported.map((f) => [f.title, f.kind, f.severity, f.state, f.reports]).sort()).toEqual([
    ['Orders are approved for anybody', 'access_check', 'high', 'open', 1],
    ['The key stands in the code', 'other', 'medium', 'open', 1],
  ])
  const one = await app.call(P.owner, 'GET', `${org()}/security-findings/${reported.find((f) => f.kind === 'access_check')!.id}`)
  expect(one.body).toMatchObject({ description: `No sign-in is asked for.  The ${SECRET} is open.`, evidence: [{ repository: SHOP, path: 'src/checkout/approval.ts', startLine: 2, endLine: 8, place: 'approve' }], reportedFor: { userId: P.editor.userId } })

  // who started the look learns nothing of it, and neither does anybody else who reads it
  expect(await findings(P.editor)).toEqual([])
  const kept = JSON.stringify([l, await read(s), await w.t.admin`select result, error_code from agent_jobs where project_id = ${s.projectId}`, await w.t.admin`select data from spec_activity where project_id = ${s.projectId}`])
  for (const part of [weakness.title, 'The key stands in the code', 'weakness', 'finding']) expect(kept).not.toContain(part)

  // the same again is one entry
  await look(s, answer)
  expect((await findings(P.owner)).map((f) => f.reports)).toEqual([2, 2])
})

test('while the Git host is silent the rules are still compared, by the lines as the agent named them', async () => {
  const s = await scene()
  script = () => all()
  expect((await app.call(P.editor, 'POST', s.url)).status).toBe(202)
  gh.fault({ path: /\/repos\/octo-org\/shop\//, status: 502, body: { message: 'Bad Gateway' } })
  await settle()
  const l = await read(s, P.editor)
  expect(l.state).toBe('done')
  expect(pairs(l).map((p) => p[1])).toEqual(['approval', 'session', null, 'stock'])
})

// ── which code ──────────────────────────────────────────────────────────────

test('the repository that most of the rules were read from is read; a rule from another one is not looked at, and says so', async () => {
  const s = await scene({ repositories: [MAIL, SHOP], evidence: false, rules: [...RULES, `The ${SECRET} tries to send a mail 3 times.`] })
  await evidence(s.id, 'REQ-CHE-001', 'src/checkout/approval.ts', 3, 4, SHOP)
  await evidence(s.id, 'REQ-CHE-002', 'src/checkout/session.ts', 1, 1, SHOP)
  await evidence(s.id, 'REQ-CHE-004', 'src/send.ts', 2, 2, MAIL)
  const l = await look(s)
  expect(requests.at(-1)!.checkout!.repositoryPath).toEndWith(`/${SHOP}`)
  expect(requests.at(-1)!.prompt).not.toContain('src/send.ts')
  expect(l.result).toMatchObject({ repository: SHOP, otherRepositories: [MAIL] })
  expect(l.result!.pairs.map((p) => [...short(p), p.elsewhere])).toEqual([
    ['001', 'approval', 'code', null, false],
    ['002', 'session', 'code', 'number', false],
    ['003', null, null, null, false],
    ['004', null, null, null, true],
    [null, 'stock', null, null, false],
  ])
})

test('code links of the feature say where to look, then those of its design documents; without any the agent looks by the name', async () => {
  const projectId = await project()
  const s = async (name: string, text: string): Promise<Scene> => {
    const id = await aDocument(projectId, 'feature', name, `The ${name}`, `# ${name}\n\n## Requirements\n\n- Somebody pays.\n${text}`)
    return { projectId, id, url: `${documentsUrl(id)}/second-look` }
  }
  await look(await s('linked', '\nIn #[[file:src/checkout/stock.ts]] and #[[file:src/checkout]].\n'))
  expect(requests.at(-1)!.prompt).toContain('Its files:\n- src/checkout/stock.ts\nIts folders:\n- src/checkout/\n')
  await aDocument(projectId, 'system_design', 'designed-design', 'Design', '# Design\n\nIn #[[file:src/checkout/session.ts]].\n', { scope: 'module' })
  await look(await s('designed', ''))
  expect(requests.at(-1)!.prompt).toContain('Its files:\n- src/checkout/session.ts\n')
  await look(await s('nowhere', ''))
  expect(requests.at(-1)!.prompt).toContain('Nobody has said where the code of the feature is.')
  expect(requests.at(-1)!.prompt).toContain('Other features, whose rules do not belong here:\n- The linked\n- The designed\n')
})

test('a project without a repository has no code to look at', async () => {
  const s = await scene({ repositories: [], evidence: false })
  expect(answered(await app.call(P.editor, 'POST', s.url))).toEqual([409, 'conflict', 'no_repository'])
  expect(await read(s, P.editor)).toMatchObject({ state: 'none', mayStart: true })
})

test('RPO-10: a feature about the code of a release is not compared with the code of today', async () => {
  const s = await scene()
  const release = await app.call(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/releases`, { name: 'Release 5', kind: 'release' })
  expect([release.status, release.body?.error ?? null]).toEqual([201, null])
  const about = (releaseId: string | null) => app.call(P.editor, 'PUT', `${org()}/documents/${s.id}/release`, { releaseId })
  expect((await about(release.body.release.id)).status).toBe(200)
  expect(answered(await app.call(P.editor, 'POST', s.url))).toEqual([409, 'conflict', 'about_release'])
  expect(await read(s, P.editor)).toMatchObject({ state: 'none' })
  expect((await about(null)).status).toBe(200)
  expect((await look(s)).result).not.toBeNull()
})

test('a person who cannot open the repository at the Git host gets no look and no result, whoever started it', async () => {
  const s = await scene()
  const l = await look(s)
  expect(l.result).not.toBeNull()
  clearPersonAccessCache()
  await w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access, updated_by, updated_at) values (${A}, true, ${P.owner.userId}, now()) on conflict (org_id) do update set agent_reads_person_access = true`
  try {
    expect(await read(s, P.editor)).toMatchObject({ state: 'none', result: null })
    expect(answered(await app.call(P.editor, 'POST', s.url))).toEqual([409, 'conflict', 'repository_not_read'])
    expect(answered(await take(s, l, 'suggestion', [place(l, 'stock').n]))).toEqual([404, 'not_found', null])
    expect(await suggestions(s.id)).toEqual([])
  } finally {
    await w.t.admin`update org_git_settings set agent_reads_person_access = false where org_id = ${A}`
    clearPersonAccessCache()
  }
  expect((await read(s, P.editor)).result).not.toBeNull()
})

// ── what happens meanwhile ──────────────────────────────────────────────────

test('two presses at once make one suggestion', async () => {
  const s = await scene()
  const l = await look(s)
  const { n: stock } = place(l, 'stock')
  const both = await Promise.all([take(s, l, 'suggestion', [stock, stock]), take(s, l, 'suggestion', [stock], P.commenter)])
  expect(both.map((r) => r.status)).toEqual([200, 200])
  expect(both.map((r) => TakenSecondLook.parse(r.body)).map((t) => [t.taken, t.left]).sort()).toEqual([[0, 1], [1, 0]])
  expect(await suggestions(s.id)).toHaveLength(1)
  // turned down once, it is not offered again
  await decide((await suggestions(s.id))[0]!.id, 'reject')
  expect(place(await read(s, P.editor), 'stock')).toMatchObject({ suggestion: { status: 'rejected' }, may: [] })
})

test('a suggestion that still waits is not offered a second time by the next look; the result of the one before is over', async () => {
  const s = await scene()
  const first = await look(s)
  await took(s, first, 'suggestion', [place(first, 'stock').n, place(first, 'session').n])
  const waiting = await suggestions(s.id)
  const next = await look(s, said(FOUND.approval, FOUND.session, { ...FOUND.stock, text: `An order for more pieces than the stock has is refused by the ${SECRET}.` }))
  expect(next.result!.pairs.filter((p) => p.suggestion).map((p) => p.suggestion!.id).sort()).toEqual(waiting.map((x) => x.id).sort())
  expect(answered(await take(s, first, 'suggestion', [place(first, 'stock').n]))).toEqual([409, 'conflict', 'looked_again'])
  expect(await suggestions(s.id)).toHaveLength(2)
})

test('a rule that has other words by now, or is not there, is left as it is', async () => {
  const s = await scene()
  const l = await look(s)
  const session = place(l, 'session')
  await write(s.id, (await textOf(s.id)).replace('20 minutes', '25 minutes').replace(`- REQ-CHE-003: ${RULES[2]}\n`, `- REQ-CHE-003: ${FOUND.stock.text}\n`))
  await Bun.sleep(200)
  const now = await read(s, P.editor)
  expect(now.result!.pairs.map((p) => p.first?.now ?? null)).toEqual(['same', 'changed', 'changed', null])
  expect(now.result!.pairs.map((p) => p.may)).toEqual([[], [], [], []])
  for (const as of ['suggestion', 'point'] as const) expect(await took(s, l, as, [session.n, place(l, 'stock').n])).toMatchObject({ taken: 0, left: 2 })
  expect([await suggestions(s.id), await points(s)]).toEqual([[], []])
})

test('an approved document takes no suggestions; which of the two is right can still be asked', async () => {
  const s = await scene()
  const l = await look(s)
  await w.t.admin`update spec_documents set lock = 'approved' where id = ${s.id}`
  const now = await read(s, P.editor)
  expect([now.approved, now.mayStart, now.result!.pairs.map((p) => p.may)]).toEqual([true, true, [[], ['point'], [], []]])
  expect(answered(await take(s, l, 'suggestion', [place(l, 'stock').n]))).toEqual([409, 'conflict', 'approved'])
  expect(await suggestions(s.id)).toEqual([])
})

test('a look that failed says why and the result before it stays; one at work can be stopped by who started it and by an Admin', async () => {
  const s = await scene()
  const l = await look(s)
  expect(await look(s, 'I found nothing worth a rule.')).toMatchObject({ state: 'failed', errorCode: 'no_verdict', result: { jobId: l.jobId }, mayStart: true })
  expect(await look(s, { ok: false, error: 'boom' } as never)).toMatchObject({ state: 'failed', result: { jobId: l.jobId } })
  // no code of the feature found: everything is only in the document
  expect(pairs(await look(s, said()))).toEqual([['001', null, null, null], ['002', null, null, null], ['003', null, null, null]])

  script = null
  w.clock.now += 1_000
  const running = SecondLook.parse((await app.call(P.commenter, 'POST', s.url)).body)
  expect(await read(s, P.editor)).toMatchObject({ state: 'reading', startedBy: 'commenter', mayStart: false, mayStop: false })
  expect(await read(s, P.owner)).toMatchObject({ state: 'reading', mayStop: true })
  expect(answered(await app.call(P.editor, 'POST', s.url))).toEqual([409, 'job_running', null])
  expect((await app.call(P.commenter, 'POST', `${org()}/agent-jobs/${running.jobId}/cancel`)).status).toBe(200)
  expect(await read(s, P.editor)).toMatchObject({ state: 'failed', errorCode: 'canceled', mayStart: true })
})

test('TIM-3: a look takes the strong model, and the quick one when somebody says so; what it found names the model', async () => {
  await offerModels(w.t.admin, A, aiSlug)
  useFullDepthSwitch(() => on.depth)
  try {
    const s = await scene()
    const started = requests.length
    const before = await look(s)
    expect([requests[started]!.model, before.result!.model]).toEqual([undefined, undefined])
    on.depth = true
    const l = await look(s, { reply: all(), usage: { model: OPUS, inputTokens: 1, outputTokens: 1, costUsd: 0.1 } } as never)
    expect([requests[started + 1]!.model, l.result!.model]).toEqual([OPUS, OPUS])
    script = () => all()
    w.clock.now += 1_000
    expect((await app.call(P.editor, 'POST', s.url, { model: 'quick' })).status).toBe(202)
    await settle()
    expect(requests[started + 2]!.model).toBe(HAIKU)
    expect((await app.call(P.editor, 'POST', s.url, { model: 'cheap' })).status).toBe(400)
  } finally {
    useFullDepthSwitch(() => false)
    await offerModels(w.t.admin, A, aiSlug, ['deepseek-chat'], null)
  }
})

test('the job routes answer counts only, and after 90 days nothing of a look is left', async () => {
  const s = await scene()
  const l = await look(s)
  const job = await app.call(P.viewer, 'GET', `${org()}/agent-jobs/${l.jobId}`)
  expect(job.body.job).toMatchObject({ kind: 'feature_second_look', suggestionCount: 0, baseCommit: heads[SHOP], result: { kind: 'feature_second_look', counts: { rules: 3, found: 3, different: 1, onlyFirst: 1, onlySecond: 1, same: 1 } } })
  expect(JSON.stringify(job.body)).not.toContain(SECRET)
  const listed = await app.call(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/agent-jobs`, { kind: 'feature_second_look', documentId: s.id })
  expect(listed.status).toBe(400)
  await w.t.admin`update agent_jobs set finished_at = finished_at - interval '91 days' where id = ${l.jobId}`
  await clearAgentJobResults({ db: w.t.db }, w.clock.now)
  expect(await read(s, P.editor)).toMatchObject({ state: 'none', result: null, mayStart: true })
  expect(answered(await take(s, l, 'suggestion', [place(l, 'stock').n]))).toEqual([404, 'not_found', null])
})

test('a feature that is deleted, and a document that is no feature, have no second look', async () => {
  const s = await scene()
  const design = await aDocument(s.projectId, 'system_design', 'overview', 'Overview', '# Overview\n', { scope: 'overview' })
  for (const method of ['GET', 'POST'] as const) expect(answered(await app.call(P.editor, method, `${documentsUrl(design)}/second-look`))).toEqual([409, 'conflict', 'not_feature'])
  script = () => all()
  const started = SecondLook.parse((await app.call(P.editor, 'POST', s.url)).body)
  await w.t.admin`update spec_documents set deleted_at = now() where id = ${s.id}`
  await settle()
  expect((await w.t.admin`select status, error_code as code from agent_jobs where id = ${started.jobId}`)[0]).toEqual({ status: 'failed', code: 'target_gone' })
  expect((await app.call(P.editor, 'GET', s.url)).status).toBe(404)
})

// ── who ─────────────────────────────────────────────────────────────────────

describe('who may', () => {
  test('look: who may suggest; read: who may read; nobody of another organisation, no token, and not by a share', async () => {
    const s = await scene()
    script = null
    expect(answered(await app.call(P.viewer, 'POST', s.url))).toEqual([403, 'forbidden', null])
    const l = await look(s, all(), P.commenter)
    const body = { jobId: l.jobId, as: 'suggestion', rules: [place(l, 'stock').n] }
    expect(answered(await app.call(P.viewer, 'POST', `${s.url}/take`, body))).toEqual([403, 'forbidden', null])
    expect(await took(s, l, 'suggestion', body.rules, P.commenter)).toMatchObject({ taken: 1 })
    for (const at of [A, B]) {
      const url = s.url.replace(A, at)
      for (const [method, path, sent] of [['GET', url, undefined], ['POST', url, undefined], ['POST', `${url}/take`, body]] as const) expect((await app.call(P.outsider, method, path, sent)).status).toBe(404)
    }
    // somebody of the organisation who is not in the project, with a share of the document
    const reader = await w.signIn(`second-look-reader-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, reader, 'viewer')
    expect((await app.call(reader, 'GET', s.url)).status).toBe(404)
  })

  test('while the switch is off, what was found is there and nothing starts or is taken; a look at work ends without a result', async () => {
    const s = await scene()
    const l = await look(s)
    const seen = await read(s, P.editor, off)
    expect([seen.enabled, seen.mayStart, seen.result!.pairs.every((p) => p.may.length === 0)]).toEqual([false, false, true])
    expect(answered(await off.call(P.editor, 'POST', s.url))).toEqual([403, 'feature_disabled', null])
    expect(answered(await off.call(P.editor, 'POST', `${s.url}/take`, { jobId: l.jobId, as: 'point', rules: [1] }))).toEqual([403, 'feature_disabled', null])

    // switched off before the agent started, and while it read
    expect((await app.call(P.editor, 'POST', s.url)).status).toBe(202)
    on.looks = false
    await settle()
    on.looks = true
    expect(await read(s, P.editor)).toMatchObject({ state: 'failed', errorCode: 'feature_disabled', result: { jobId: l.jobId } })
    script = () => {
      on.looks = false
      return all()
    }
    w.clock.now += 1_000
    expect((await app.call(P.editor, 'POST', s.url)).status).toBe(202)
    await settle()
    on.looks = true
    expect(await read(s, P.editor)).toMatchObject({ state: 'failed', errorCode: 'feature_disabled', result: { jobId: l.jobId } })
    expect([await suggestions(s.id), await points(s)]).toEqual([[], []])
  })
})
