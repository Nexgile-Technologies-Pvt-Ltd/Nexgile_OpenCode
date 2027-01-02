/**
 * IMP-1.1 on PostgreSQL: the impact report of a spec, through the real routes, the co-editing service and the job. The
 * runner is a fake one that answers from a code graph the packed engine built of a small old system (Oracle, COBOL, a
 * job), or with a recorded answer.
 *
 * - "If we change this field": the program that writes it, the report that reads it, the rules that rest on them, the open
 *   spec on their feature with its work item, the test case of a rule, and not the code of a field of the same name;
 * - the same input gives the same report; each entry says how it was found and over how many steps;
 * - a sleeping machine is not woken, and what it could not answer is named beside the parts from Nexgile; a person who
 *   asks for it has it woken, and the job waits for its graph; each way a graph can be missing;
 * - a repository without one test file: its rules have no test, also while the machine sleeps; with one, or when its host
 *   does not answer, nobody knows it;
 * - rights over two projects on one repository, tests, code a person cannot open; roles, another organisation;
 * - what makes a report old: the design, the spec's rules, a push to a touched file, 51 commits, a rewritten branch;
 * - the agent's `get_spec_impact`: the same as the person reads, and nothing it could change;
 * - names, two people at once, a job that was lost, one that fails, the kill switch, no name in a log line.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { FeatureRuleList, IMPACT_GROUPS, ProjectDocumentSummary, Spec, SpecApprovals, SpecImpact, type ImpactGroupName, type ImpactReport } from '@nexgile/platform-client'
import { CODE_REACH_GROUPS, type CodeReachAnswer, type CodeReachRequest } from '@nexgile/shared/protocol'
import { build, ask as askGraph, hasNode } from '../../../../../../packages/code-graph/src/__tests__/helpers.ts'
import { OFFERS, PAYROLL_SYSTEM } from '../../../../../../packages/code-graph/src/__tests__/payroll-system.ts'
import { answerCodeReach, type CodeGraphAccess, type CodeGraphs } from '@nexgile/server-core/services/code-graph'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { answeredOrWaiting } from '../../../../test/helpers/at-once.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls, type FakeRunnerHandler } from '../../../../test/helpers/fake-runner-calls.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import type { SpecsCollabConfig } from '../../../config.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../../jobs/registry.ts'
import type { GitEvent } from '../../../modules/git/event-bus.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { RunnerCallError, type RunnerCalls } from '../../../modules/runners/call-runner.ts'
import { createRunnerServices } from '../../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../../modules/runners/providers/fake.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { forgetRunnerWorkspace } from '../../agent-jobs/runner-workspace.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { coverageEnv } from '../../design-docs/routes.ts'
import { TreeCache } from '../../design-docs/tree-cache.ts'
import { startFeatureRules } from '../../feature-rules.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { readDesignFiles } from '../../overlaps/files.ts'
import { InMemoryGitHostClient } from '../../repo-sync/__tests__/memory-host.ts'
import { createWorkItem } from '../../work-items/service.ts'
import { impactEnv, registerImpactJobs } from '../index.ts'
import { IMPACT_JOB } from '../job.ts'
import { repositoryHasNoTest } from '../no-tests.ts'
import { compareReports, impactJobForPush, type ImpactPushEnv } from '../pushes.ts'

setDefaultTimeout(60_000)

const COMMIT = 'c0de'.repeat(10)
const HEAD = 'beef'.repeat(10)

let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let api: WorldApp
let noTests: WorldApp
let collab: CollabService
let queue: JobQueue
let sctx: SpecsContext
let runner: FakeRunnerCalls
let stopRules: () => void
let A = ''
let dir = ''
const registry = new JobRegistry()
/** The Git host of every repository here: PL/SQL, whose tests have no names of their own. */
const old = () => new InMemoryGitHostClient('main', { 'db/payroll_api.pkb': 'x' })
let git = old()
/** Ann writes and Vic reads in the pay office's project; Cora writes in HR's, on the same repository; Olga owns the organisation. */
const P = {} as Record<'olga' | 'ann' | 'vic' | 'cora' | 'outsider', Person>
let n = 0

const collabConfig = (base: SpecsCollabConfig): SpecsCollabConfig => ({ ...base, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 })

beforeAll(async () => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'impact-graph-')))
  for (const [path, text] of Object.entries({ ...PAYROLL_SYSTEM, ...OFFERS })) {
    mkdirSync(dirname(join(dir, 'code', path)), { recursive: true })
    writeFileSync(join(dir, 'code', path), text)
  }
  if (hasNode) expect(build({ root: join(dir, 'code'), store: join(dir, 'store') }).last.type).toBe('done')
  w = await orgsWorld()
  c = await twoOrgs(w, 'imp')
  A = c.orgA.id
  P.olga = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['ann', 'vic', 'cora'] as const) {
    P[who] = await w.signIn(`imp-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  w.deps.runners = createRunnerServices({
    config: { ...w.config, runners: { ...w.config.runners, maxWorkspaces: 500, maxRunning: 500, maxRunningRunners: 500 } },
    db: w.t.db, logger: w.deps.logger, metrics: w.deps.metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: new FakeRunnerProvider(), inProcess: false,
  })
  runner = createFakeRunnerCalls()
  w.deps.runnerCalls = runner.deps as RunnerCalls
  const killed = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.impact', { enabled: false }]])), logger: w.deps.logger })
  await killed.start()
  off = w.app({ deps: { flags: killed } })
  const testless = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.tests', { enabled: false }]])), logger: w.deps.logger })
  await testless.start()
  noTests = w.app({ deps: { flags: testless } })
  api = w.app()
  collab = await startCollab({ db: w.t.db, config: collabConfig(api.config.specsCollab), logger: w.deps.logger, authenticator: api.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry(), flags: w.deps.flags })
  stopRules = startFeatureRules({ db: w.t.db, logger: w.deps.logger, now: () => w.clock.now, enabled: () => true })
  registerImpactJobs(registry, () => ({ ...impactEnv(w.deps), hasNoTest: (at) => repositoryHasNoTest({ ...coverageEnv(w.deps), githubConfigured: true, trees: new TreeCache(), host: () => git }, at) }))
  queue = createJobQueue(w.t.db)
}, 180_000)

/** Of the code, the rules, and what a person typed: never in a log line, an audit row or an activity row. */
const SECRETS = ['RAISE_SALARY', 'payroll_api', 'employees.salary', 'within 5 days of the month', 'Raise needs the board']

afterAll(async () => {
  stopRules?.()
  await collab?.close()
  const kept = ((await w.t.admin`select details::text as t from audit_events where action like 'specs.impact.%' union all select data::text from spec_activity where verb like 'specs.impact.%' union all select payload::text from jobs where kind like 'specs.impact.%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const logs = [w, off, noTests, api].flatMap((app) => app.logs()).map((e) => JSON.stringify(e)).join('\n')
  await w?.close()
  rmSync(dir, { recursive: true, force: true })
  expect(kept.length).toBeGreaterThan(0)
  expect(logs).toContain('specs.impact.reported')
  for (const secret of SECRETS) for (const text of [kept, logs]) expect(text.toLowerCase()).not.toContain(secret.toLowerCase())
}, 60_000)

beforeEach(() => {
  forgetRunnerWorkspace()
  w.clock.now += 3_601_000
  runner.calls.length = 0
  runner.onCall('workspaces:get', () => [{ id: 'engine-ws', rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('codeGraph:reach', ([, request]) => fromGraph(request as CodeReachRequest))
})

// ── the runner ──────────────────────────────────────────────────────────────

/** What the runner answers from the graph of the old system: its own code, with the engine asked directly. */
async function fromGraph(request: CodeReachRequest): Promise<CodeReachAnswer> {
  const manifest = { file: 'graph.db', commit: COMMIT, builtAt: Date.parse('2026-12-23T01:00:00Z'), files: 20 }
  const access = {
    graphs: { status: () => ({ manifest }), files: async () => [], ask: async (_root: unknown, _from: string, _tool: 'reach', args: Record<string, unknown>) => ({ state: 'answered', text: (await askGraph(join(dir, 'store'), join(dir, 'code'), [['reach', args]]))[0]!, manifest }) } as unknown as CodeGraphs,
    locate: () => ({ root: { path: join(dir, 'code'), commit: COMMIT }, view: join(dir, 'code') }),
  } as CodeGraphAccess
  return answerCodeReach(access, { request, folder: dir, workspaceRootPath: dir })
}

type Answered = Extract<CodeReachAnswer, { state: 'answered' }>
const START: Answered['starts'][number] = { state: 'found', things: [], thingsTotal: 0, column: null, matches: [], matchesTotal: 0, direct: 1, total: 1, risk: 'low', more: false }
const REACHED: Answered['groups']['code']['entries'][number] = { name: 'RAISE_SALARY', what: 'method', file: 'db/payroll_api.pkb', line: 5, start: 2, end: 7, how: 'writes', steps: 1, through: null, in: 'payroll_api', test: false, print: 'p1', from: [0] }
/** A recorded answer: one routine that writes the table. */
const recorded = (over: Partial<Answered> = {}, entries = [REACHED]) => ([, request]: unknown[]): Answered => ({
  state: 'answered',
  graph: { commit: COMMIT, builtAt: Date.parse('2026-12-23T01:00:00Z'), files: 20, newer: false },
  starts: (request as CodeReachRequest).starts.map(() => START),
  groups: { ...(Object.fromEntries(CODE_REACH_GROUPS.map((g) => [g, { total: 0, entries: [] }])) as unknown as Answered['groups']), code: { total: entries.length, entries } },
  places: entries.map((e) => ({ file: e.file, start: e.start, end: e.end, steps: e.steps })),
  more: false,
  ...over,
})
const reachCalls = () => runner.calls.filter((call) => call.channel === 'codeGraph:reach')

// ── projects, rules and specs ───────────────────────────────────────────────

const count = async (rows: Promise<unknown>) => ((await rows) as Array<{ n: number }>)[0]!.n
const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const person = (who: Person) => ({ userId: who.userId, source: 'person' as const })

interface Project {
  id: string
  key: string
  /** The connection, and the repository of the organisation. */
  connectionId: string
  repositoryId: string
}

async function repository(fullName: string): Promise<string> {
  const [installation, id, external, now] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), String(900_000 + ++n), new Date()]
  await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', ${external}, 'acme', 'organization', 'selected', '{}'::jsonb, ${P.olga.userId}, ${now}, ${now})`
  await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${A}, ${installation}, 'github', ${external}, ${fullName}, 'main', true, ${`https://github.com/${fullName}`}, ${`https://github.com/${fullName}.git`}, ${now})`
  return id
}

async function aProject(team: Array<[Person, 'editor' | 'viewer']>, repositoryId: string | null, name = 'Pay office'): Promise<Project> {
  const key = `IM${(++n).toString(36).toUpperCase().padStart(3, '0')}`
  return w.t.db.withOrg(A, async (tx) => {
    const project = await createProject(tx, sctx, person(P.olga), { name, key, description: 'IMP-1', visibility: 'private' })
    for (const [who, role] of team) await putMember(tx, sctx, person(P.olga), project.id, who.userId, role)
    const connectionId = repositoryId ? (await connectRepository(tx, sctx, person(P.olga), project.id, { gitRepositoryId: repositoryId })).id : ''
    return { id: project.id, key, connectionId, repositoryId: repositoryId ?? '' }
  }, { userId: P.olga.userId })
}
const payOffice = async (repositoryId?: string) => aProject([[P.ann, 'editor'], [P.vic, 'viewer']], repositoryId ?? (await repository(`acme/pay${++n}`)))

/** The project's agent workspace, made and running with its repositories. */
async function runs(p: Project): Promise<string> {
  expect((await w.call(P.ann, 'POST', `${org()}/spec-projects/${p.id}/code-uses/start`)).status).toBe(202)
  const [row] = (await w.t.admin`select agent_workspace_id::text as id from spec_projects where id = ${p.id}`) as Array<{ id: string }>
  await setState(row!.id, 'running')
  return row!.id
}
const setState = (id: string, state: string, desired = 'running') => w.t.admin`update workspaces set state = ${state}, desired_state = ${desired} where id = ${id}`

const write = (documentId: string, markdown: string, who: Person) => applyServerChange(A, documentId, { kind: 'api', actorUserId: who.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'api'))

const RULES = ['The system shall pay a raise within 5 days of the month.', 'The report shall show the pay of a year.', 'The system shall greet a person by name.']
/** A feature with the three rules `REQ-PAY-001` to `003`. */
async function aFeature(p: Project, who: Person, title = 'Salaries'): Promise<string> {
  const res = await w.call(who, 'POST', `${org()}/spec-projects/${p.id}/documents`, { kind: 'feature', name: title.toLowerCase(), title })
  expect(res.status).toBe(201)
  const { id } = ProjectDocumentSummary.parse(res.body)
  await write(id, [`# ${title}`, '', '## Requirements', '', ...RULES.map((r, i) => `- REQ-PAY-00${i + 1} ${r}`), ''].join('\n'), who)
  return id
}

/** Lines of the code as the evidence of a rule, as the check would have kept them. */
async function evidence(p: Project, documentId: string, ref: string, path: string, from: number, to = from): Promise<string> {
  const [id, at] = [Bun.randomUUIDv7(), new Date(w.clock.now)]
  await w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, label, heading_path, origin, text_changed, source, created_by, created_at, activated_at)
    values (${id}, ${A}, ${p.id}, ${documentId}, ${ref}, ${ref}, 'code', ${`${path}:${from}`}, '{}', 'named', false, 'person', ${P.ann.userId}, ${at}, ${at})`
  const [repo] = (await w.t.admin`select full_name as name from repositories where id = ${p.repositoryId}`) as Array<{ name: string }>
  await w.t.admin`insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at, created_at, updated_at)
    values (${id}, ${A}, ${p.id}, ${p.connectionId}, ${repo!.name}, ${path}, ${from}, ${to}, ${COMMIT}, 'x', 'checked', ${at}, ${at}, ${at})`
  return id
}

interface Made {
  id: string
  slug: string
  documents: Record<string, string>
}
const REQUIREMENTS = ['# Requirements Document: Pay', '', '## Requirements', '', '### Requirement 1: Pay', '', '**User Story:** As a clerk, I want to pay, so that people have money.', '', '#### Acceptance Criteria', '', '1. WHEN a raise is approved THEN the system SHALL pay it within 3 days.', ''].join('\n')
const DESIGN = (text: string, ...files: string[]) => ['# Design Document: Pay', '', '## Overview', '', text, '', '## Modules and Files', '', ...files.map((f) => `- ${f}`), ''].join('\n')

async function aSpec(p: Project, who: Person, name: string, o: { features?: string[]; files?: string[]; criteria?: boolean; flow?: 'quick' | 'requirements-first' } = {}): Promise<Made> {
  const res = await w.call(who, 'POST', `${org()}/spec-projects/${p.id}/specs`, { name, type: 'feature', features: o.features ?? [], flow: o.flow ?? 'quick' })
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  const spec = Spec.parse(res.body)
  const rows = (await w.t.admin`select kind, id from spec_documents where spec_id = ${spec.id}`) as Array<{ kind: string; id: string }>
  const documents = Object.fromEntries(rows.map((r) => [r.kind, r.id]))
  if (o.criteria) await write(documents.requirements!, REQUIREMENTS, who)
  if (o.files) await write(documents.design!, DESIGN('How it is paid.', ...o.files), who)
  // as the check for overlaps does after each change of a design (IMP-6)
  if (o.files) await w.t.db.withOrg(A, (tx) => readDesignFiles(tx, { id: spec.id, projectId: p.id }, new Date(w.clock.now)))
  return { id: spec.id, slug: spec.slug, documents }
}

/** The spec's criterion 1.1 changes the rule. */
async function changes(who: Person, spec: Made, featureId: string, ref: string): Promise<string> {
  const list = FeatureRuleList.parse((await w.call(who, 'GET', `${org()}/documents/${featureId}/rules`)).body)
  const ruleId = list.items.find((r) => r.ref === ref)!.id
  const res = await w.call(who, 'POST', `${org()}/specs/${spec.id}/rule-changes`, { criterionId: '1.1', ruleId, action: 'change' })
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return ruleId
}

const anItem = (p: Project, spec: Made, title: string) => w.t.db.withOrg(A, (tx) => createWorkItem(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, person(P.ann), p.id, { specId: spec.id, title }))

// ── asking ──────────────────────────────────────────────────────────────────

const get = (who: Person | null, spec: Pick<Made, 'id'>, app: WorldApp | OrgsWorld = w, orgId = A) => app.call(who, 'GET', `${org(orgId)}/specs/${spec.id}/impact`)
const look = (who: Person | null, spec: Pick<Made, 'id'>, body: Record<string, unknown> = {}, app: WorldApp | OrgsWorld = w, orgId = A) => app.call(who, 'POST', `${org(orgId)}/specs/${spec.id}/impact`, body)

/** Runs the jobs that wait; what each threw. */
async function work(attempt = 1): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${IMPACT_JOB} and status in ('queued', 'failed')`
  const out: Array<Error | null> = []
  for (const job of await queue.claim('imp-test', [IMPACT_JOB], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind: IMPACT_JOB, orgId: job.orgId, attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    try {
      await registry.get(IMPACT_JOB)!.handler(job.payload, ctx)
      await queue.complete(job.id, 'imp-test')
      out.push(null)
    } catch (err) {
      await w.t.admin`update jobs set status = 'queued', locked_by = null, locked_until = null where id = ${job.id}`
      out.push(err as Error)
    }
  }
  return out
}

async function read(who: Person, spec: Pick<Made, 'id'>): Promise<SpecImpact> {
  const res = await get(who, spec)
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return SpecImpact.parse(res.body)
}
/** Asks, works and reads: the report that comes of it. */
async function report(who: Person, spec: Pick<Made, 'id'>, body: Record<string, unknown> = {}): Promise<ImpactReport> {
  // 10 a minute are allowed
  w.clock.now += 10_000
  const asked = await look(who, spec, body)
  expect([asked.status, asked.body?.error ?? null]).toEqual([202, null])
  expect(asked.body.looking).toMatchObject({ state: 'queued' })
  expect(await work()).toEqual([null])
  const now = await read(who, spec)
  expect(now.looking).toBeNull()
  return now.report!
}
const listed = (r: ImpactReport, group: ImpactGroupName) => r.groups[group].entries.map((e) => `${e.steps} ${e.how} ${e.in ? `${e.in}: ` : ''}${e.what ? `${e.what} ` : ''}${e.name}`)
/** Code by its file: Oracle's names are in the case the code has them in. */
const code = (r: ImpactReport, group: 'code' | 'jobs' | 'routes' | 'tests' = 'code') => r.groups[group].entries.map((e) => `${e.steps} ${e.how} ${e.name.toLowerCase()} ${e.file}`)
/** All of a report but when it was made. */
const content = ({ id: _, askedAt: __, finishedAt: ___, ...rest }: ImpactReport) => rest

describe('if we change this field, what breaks?', () => {
  let pay: Project
  let feature = ''
  let mine: Made
  let theirs: Made

  beforeAll(async () => {
    pay = await payOffice()
    feature = await aFeature(pay, P.ann)
    // two rules rest on code that uses the salary, the third on code that only uses the name
    await evidence(pay, feature, 'REQ-PAY-001', 'db/payroll_api.pkb', 5, 6)
    await evidence(pay, feature, 'REQ-PAY-002', 'reports/report_api.pkb', 4)
    theirs = await aSpec(pay, P.ann, 'Yearly report', { features: [feature] })
    await anItem(pay, theirs, 'Print the year')
    mine = await aSpec(pay, P.ann, 'Salary in cents')
    await runs(pay)
  }, 60_000)

  test.skipIf(!hasNode)('names what writes it, what reads it, the rules, the open spec, and not a field of the same name', async () => {
    const r = await report(P.ann, mine, { names: [{ name: 'employees.salary' }] })
    expect(r.starts).toMatchObject([{ origin: 'name', name: 'employees.salary', state: 'found', things: [{ name: 'employees', what: 'table', file: 'db/tables.sql', line: 1 }], column: { name: 'salary', without: 2 }, direct: 4, risk: 'low' }])
    expect(code(r)).toEqual([
      '1 writes raise_salary db/payroll_api.pkb',
      '1 reads pay_of db/payroll_api.pkb',
      '1 uses check_salary db/check_salary.trg.sql',
      '1 uses well_paid db/tables.sql',
      '2 calls yearly db/payroll_api.pkb',
      '2 calls yearly reports/report_api.pkb',
    ])
    expect(JSON.stringify(r.groups).toLowerCase()).not.toMatch(/raise_offer|offers_api|cobol\/payroll\.cbl|rename/)
    expect(code(r, 'jobs')).toEqual([])
    // each names its file, at the commit of the graph
    expect(r.groups.code.entries.find((e) => e.name.toLowerCase() === 'raise_salary')).toMatchObject({ file: 'db/payroll_api.pkb', line: 6, from: [0], url: expect.stringMatching(new RegExp(`^https://github.com/acme/pay\\d+/blob/${COMMIT}/db/payroll_api.pkb#L6$`)) })
    expect(listed(r, 'rules')).toEqual(['1 evidence Salaries: REQ-PAY-001 ' + RULES[0], '2 evidence Salaries: REQ-PAY-002 ' + RULES[1]])
    expect(listed(r, 'features')).toEqual(['1 evidence feature Salaries'])
    expect(r.groups.specs.entries).toMatchObject([{ name: 'Yearly report', how: 'same_feature', in: 'Salaries', target: { kind: 'spec', id: theirs.id, spec: theirs.slug, project: pay.key }, project: null }])
    expect(r.groups.work_items.entries).toMatchObject([{ name: 'Print the year', how: 'same_feature', in: 'Yearly report', target: { kind: 'work_item', number: 1 } }])
    expect(r.counts).toMatchObject({ rules: 2, rulesWithoutTest: 2, rulesTestUnknown: 0, specs: 1, jobs: r.groups.jobs.total, routes: 0 })
    // tables.sql, both packages and the files that use them
    expect(r.counts.files).toBe(new Set(['db/tables.sql', ...['code', 'jobs'].flatMap((g) => r.groups[g as 'code'].entries.map((e) => e.file))]).size)
    expect(r.repositories).toMatchObject([{ commit: COMMIT, builtAt: '2026-12-23T01:00:00.000Z' }])
    expect([r.missing, r.old, r.names]).toEqual([[], null, [{ name: 'employees.salary' }]])
    // and then, of the rules that turned out to rest on it, which tests reach their lines (IMP-2)
    expect(reachCalls().map((call) => (call.args[1] as CodeReachRequest).starts)).toEqual([[{ symbol: 'employees.salary' }], [{ file: 'db/payroll_api.pkb', from: 5, to: 6 }, { file: 'reports/report_api.pkb', from: 4, to: 4 }]])
    expect(reachCalls()[0]).toMatchObject({ wake: false, service: 'code-index', actingFor: { userId: P.ann.userId } })
  })

  test.skipIf(!hasNode)('the same input gives the same report', async () => {
    const first = await report(P.ann, mine)
    const second = await report(P.ann, mine)
    expect(second.id).not.toBe(first.id)
    expect(content(second)).toEqual(content(first))
    // the names were kept, and only the newest report is
    expect(second.names).toEqual([{ name: 'employees.salary' }])
    expect(await count(w.t.admin`select count(*)::int as n from spec_impact_reports where spec_id = ${mine.id}`)).toBe(1)
  })

  test.skipIf(!hasNode)('a name that several things have waits for a choice; one that nothing has is said', async () => {
    const r = await report(P.ann, mine, { names: [{ name: 'yearly' }, { name: 'no_such_table' }] })
    expect(r.starts.map((s) => [s.name, s.state])).toEqual([['yearly', 'choose'], ['no_such_table', 'not_found']])
    const things = r.starts[0]!.things
    expect(things.map((t) => t.in?.toLowerCase()).sort()).toEqual(expect.arrayContaining(['payroll_api', 'report_api']))
    const chosen = things.find((t) => t.in?.toLowerCase() === 'payroll_api' && t.file?.endsWith('.pkb'))!
    const again = await report(P.ann, mine, { names: [{ name: 'yearly', match: chosen.match }] })
    expect(again.starts).toMatchObject([{ state: 'found', things: [{ match: chosen.match }] }])
  })

  test.skipIf(!hasNode)('starts from the rules the spec changes, and from the files of its design', async () => {
    const spec = await aSpec(pay, P.ann, 'Pay faster', { features: [feature], criteria: true, files: ['web/pay.ts', 'web/new-page.ts'] })
    const ruleId = await changes(P.ann, spec, feature, 'REQ-PAY-001')
    const [item] = (await w.t.admin`
      insert into test_cases (id, org_id, project_id, number, title, description, preconditions, steps, status, version, source, created_by, created_at, updated_at)
      values (${Bun.randomUUIDv7()}, ${A}, ${pay.id}, 7, 'Raise is paid', '', '', '[{"action": "Pay", "expected": "Paid"}]'::jsonb, 'active', 1, 'person', ${P.ann.userId}, now(), now()) returning id`) as Array<{ id: string }>
    await w.t.admin`insert into test_case_criteria (org_id, case_id, spec_id, criterion_id) values (${A}, ${item!.id}, ${spec.id}, '1.1')`
    const r = await report(P.ann, spec)
    expect(r.starts.map((s) => [s.origin, s.name, s.state, s.rule?.ref ?? null, s.rule?.changed ?? null])).toEqual([['rule', 'db/payroll_api.pkb', 'found', 'REQ-PAY-001', true], ['file', 'web/pay.ts', 'found', null, null], ['file', 'web/new-page.ts', 'not_found', null, null]])
    expect(code(r)).toEqual(['1 calls yearly db/payroll_api.pkb', '1 calls page web/page.ts', '1 uses unused web/page.ts'])
    expect(code(r, 'tests')).toEqual(['1 calls pay.test.ts web/__tests__/pay.test.ts'])
    // the rule it changes, with its test; the other one rests on code that calls what changes no more than by its feature
    expect(r.groups.rules.entries[0]).toMatchObject({ how: 'changes', steps: 0, what: 'REQ-PAY-001', tested: true })
    expect(listed(r, 'features')[0]).toBe('0 linked feature Salaries')
    expect(r.groups.test_cases.entries).toMatchObject([{ name: 'Raise is paid', how: 'checks', in: 'REQ-PAY-001', target: { kind: 'test_case', number: 7 } }])
    expect(r.counts.rulesWithoutTest).toBe(r.counts.rules - 1)
    expect(ruleId).toBeTruthy()
    // to somebody who may not read tests nothing says which rules have one
    const without = SpecImpact.parse((await get(P.vic, spec, noTests)).body).report!
    expect([without.groups.rules.entries.map((e) => [e.tested, e.testsInCode]), without.counts.rulesWithoutTest, without.counts.rulesTestUnknown]).toEqual([r.groups.rules.entries.map(() => [null, null]), null, null])
    expect(without.groups.test_cases).toEqual({ total: 1, hidden: 1, entries: [] })
    await w.t.admin`delete from test_cases where id = ${item!.id}`
    await w.t.admin`update specs set deleted_at = now() where id = ${spec.id}`
  })

  test.skipIf(!hasNode)('a case that a person linked to a rule is a test of it; one that waits for a person is not (DBR-7)', async () => {
    const spec = await aSpec(pay, P.ann, 'Salary with more digits')
    const made = (await w.t.admin`
      insert into test_cases (id, org_id, project_id, number, title, description, preconditions, steps, status, version, source, created_by, created_at, updated_at)
      select gen_random_uuid(), ${A}, ${pay.id}, n, 'Case ' || n, '', '', '[{"action": "Pay", "expected": "Paid"}]'::jsonb, 'draft', 1, 'person', ${P.ann.userId}, now(), now() from generate_series(8, 9) n returning id, number`) as Array<{ id: string; number: number }>
    for (const [number, ref, status] of [[8, 'REQ-PAY-001', 'accepted'], [9, 'REQ-PAY-002', 'proposed']] as const) {
      await w.t.admin`
        insert into test_case_rules (id, org_id, project_id, case_id, rule_id, status, source, decided_at, created_at)
        select gen_random_uuid(), ${A}, ${pay.id}, ${made.find((m) => m.number === number)!.id}, id, ${status}, 'agent', ${status === 'accepted' ? new Date() : null}, now() from feature_rules where document_id = ${feature} and ref = ${ref}`
    }
    const r = await report(P.ann, spec, { names: [{ name: 'employees.salary' }] })
    expect(r.groups.rules.entries.map((e) => [e.what, e.tested])).toEqual([['REQ-PAY-001', true], ['REQ-PAY-002', false]])
    expect(r.counts).toMatchObject({ rules: 2, rulesWithoutTest: 1 })
    expect(r.groups.test_cases.entries).toMatchObject([{ name: 'Case 8', how: 'checks', in: 'REQ-PAY-001', target: { kind: 'test_case', number: 8 } }])
    await w.t.admin`delete from test_cases where id = any(${`{${made.map((m) => m.id).join(',')}}`}::uuid[])`
    await w.t.admin`update specs set deleted_at = now() where id = ${spec.id}`
  })

  test.skipIf(!hasNode)('a rule that a test in the code reaches has one; whether one without known code has one, nobody knows (IMP-2)', async () => {
    const web = await payOffice()
    const page = await aFeature(web, P.ann, 'Paypage')
    await evidence(web, page, 'REQ-PAY-001', 'web/pay.ts', 1, 3)
    await evidence(web, page, 'REQ-PAY-002', 'web/page.ts', 3)
    // of its two places a test reaches the second
    await evidence(web, page, 'REQ-PAY-003', 'reports/report_api.pkb', 4)
    await evidence(web, page, 'REQ-PAY-003', 'web/pay.ts', 2)
    await runs(web)
    const spec = await aSpec(web, P.ann, 'Round the pay', { features: [page] })
    const tests = (r: ImpactReport) => [...r.groups.rules.entries].sort((a, b) => (a.what < b.what ? -1 : 1)).map((e) => [e.what, e.tested, e.testsInCode])
    const known = await report(P.ann, spec)
    expect(tests(known)).toEqual([['REQ-PAY-001', true, 1], ['REQ-PAY-002', false, 0], ['REQ-PAY-003', true, 1]])
    expect(known.counts).toMatchObject({ rules: 3, rulesWithoutTest: 1, rulesTestUnknown: 0 })
    expect(known.groups.rules.entries.every((e) => e.hold === null)).toBe(true)

    // a runner of before does not say
    runner.onCall('codeGraph:reach', recorded())
    const older = await report(P.ann, spec)
    expect([tests(older), older.counts.rulesWithoutTest, older.counts.rulesTestUnknown]).toEqual([[['REQ-PAY-001', null, null], ['REQ-PAY-002', null, null], ['REQ-PAY-003', null, null]], 0, 3])

    // a report of before IMP-2 is read as it is
    await w.t.admin`update spec_impact_reports set counts = counts - 'rulesTestUnknown', groups = jsonb_set(groups, '{rules,entries}', (select jsonb_agg(e - 'testsInCode') from jsonb_array_elements(groups #> '{rules,entries}') e)) where spec_id = ${spec.id}`
    const before = (await read(P.ann, spec)).report!
    expect([before.counts.rulesTestUnknown, before.groups.rules.entries.map((e) => e.testsInCode)]).toEqual([0, [null, null, null]])
  })

  test('a graph that does not answer the question about the tests leaves them unknown; the rest of the report is there', async () => {
    const web = await payOffice()
    const page = await aFeature(web, P.ann, 'Paypage')
    await evidence(web, page, 'REQ-PAY-001', 'db/payroll_api.pkb', 5, 6)
    await runs(web)
    const spec = await aSpec(web, P.ann, 'Pay in cents')
    let asked = 0
    runner.onCall('codeGraph:reach', (args) => {
      if (++asked > 1) throw new RunnerCallError('timeout', 'late')
      return recorded()(args)
    })
    const r = await report(P.ann, spec, { names: [{ name: 'employees' }] })
    expect([asked, r.missing, r.groups.code.total, r.groups.rules.entries.map((e) => e.tested), r.counts.rulesTestUnknown]).toEqual([2, [], 1, [null], 1])
  })

  test('a feature that the spec only links starts from the evidence of all its rules', async () => {
    runner.onCall('codeGraph:reach', recorded())
    const spec = await aSpec(pay, P.ann, 'Salaries again', { features: [feature] })
    const r = await report(P.ann, spec)
    expect(r.starts.map((s) => [s.rule?.ref, s.rule?.changed, s.name, s.lines])).toEqual([['REQ-PAY-001', false, 'db/payroll_api.pkb', { from: 5, to: 6 }], ['REQ-PAY-002', false, 'reports/report_api.pkb', { from: 4, to: 4 }]])
    expect((reachCalls()[0]!.args[1] as CodeReachRequest).starts).toEqual([{ file: 'db/payroll_api.pkb', from: 5, to: 6 }, { file: 'reports/report_api.pkb', from: 4, to: 4 }])
    await w.t.admin`update specs set deleted_at = now() where id = ${spec.id}`
  })

  test('a spec that starts from nothing has an empty report, and no runner is asked', async () => {
    const spec = await aSpec(pay, P.ann, 'An idea')
    const r = await report(P.ann, spec)
    expect([r.starts, r.missing, r.counts]).toEqual([[], [], { files: 0, modules: 0, routes: 0, jobs: 0, rules: 0, rulesWithoutTest: 0, rulesTestUnknown: 0, specs: 0 }])
    expect(IMPACT_GROUPS.map((g) => r.groups[g].total)).toEqual(IMPACT_GROUPS.map(() => 0))
    expect(reachCalls()).toEqual([])
  })
})

describe('a machine or a graph that is not there', () => {
  let pay: Project
  let spec: Made
  beforeAll(async () => {
    pay = await payOffice()
    const feature = await aFeature(pay, P.ann)
    await evidence(pay, feature, 'REQ-PAY-001', 'db/payroll_api.pkb', 5)
    spec = await aSpec(pay, P.ann, 'Pay sooner', { features: [feature], files: ['db/payroll_api.pkb'] })
  }, 60_000)

  test('a sleeping machine is not woken; what it could not say is named, and the parts from Nexgile are there', async () => {
    for (const make of [async () => {}, async () => setState(await runs(pay), 'stopped', 'stopped')]) {
      await make()
      const r = await report(P.ann, spec)
      expect(r.missing).toEqual([{ reason: 'asleep', repository: expect.stringMatching(/^acme\/pay/) }])
      expect(r.starts.map((s) => s.state)).toEqual(['not_asked', 'not_asked'])
      expect(listed(r, 'rules')).toEqual([`0 evidence Salaries: REQ-PAY-001 ${RULES[0]}`])
      expect(r.counts).toMatchObject({ files: 1, modules: 1, rules: 1 })
      expect(r.repositories).toEqual([])
    }
    expect(runner.calls).toEqual([])
    const [ws] = (await w.t.admin`select w.desired_state as desired from workspaces w join spec_projects p on p.agent_workspace_id = w.id where p.id = ${pay.id}`) as Array<{ desired: string }>
    expect(ws!.desired).toBe('stopped')
  })

  test('without one test file in the repository a rule has no test, and that needs no machine; else nobody knows it', async () => {
    const shop = await payOffice()
    const feature = await aFeature(shop, P.ann, 'Checkout')
    await evidence(shop, feature, 'REQ-PAY-001', 'src/pay.ts', 1, 3)
    // of a second place nobody knows the repository
    await evidence(shop, feature, 'REQ-PAY-002', 'src/report.ts', 1)
    await evidence(shop, feature, 'REQ-PAY-002', 'src/lost.ts', 1)
    await w.t.admin`update requirement_source_code set repository_id = null, repository = 'acme/gone' where project_id = ${shop.id} and path = 'src/lost.ts'`
    const cheaper = await aSpec(shop, P.ann, 'Pay in cents', { features: [feature] })
    const tests = async () => {
      const r = await report(P.ann, cheaper)
      expect(r.missing.map((m) => m.reason)).toEqual(r.missing.length > 1 ? ['no_repository', 'asleep'] : ['asleep'])
      return [r.groups.rules.entries.map((e) => [e.what, e.tested, e.testsInCode]).sort(), r.counts.rulesWithoutTest, r.counts.rulesTestUnknown]
    }
    const unknown = [[['REQ-PAY-001', null, null], ['REQ-PAY-002', null, null]], 0, 2]
    try {
      git = new InMemoryGitHostClient('main', { 'package.json': '{}', 'src/pay.ts': 'x', 'src/report.ts': 'x' })
      expect(await tests()).toEqual([[['REQ-PAY-001', false, 0], ['REQ-PAY-002', null, null]], 1, 1])
      // the host does not answer: the report is there without it
      git.failNext('getBranchHead', new Error('down'))
      expect(await tests()).toEqual(unknown)
      git.push('main', { 'src/pay.test.ts': 'x' })
      expect(await tests()).toEqual(unknown)
    } finally {
      git = old()
    }
    expect(runner.calls).toEqual([])
  })

  test('a person who asks for it has it woken, and the job waits for the graph', async () => {
    const asked = await look(P.ann, spec, { wake: true })
    expect([asked.status, asked.body.looking]).toEqual([202, { askedAt: expect.any(String), askedByName: expect.any(String), state: 'queued', wake: true }])
    const [ws] = (await w.t.admin`select w.id::text as id, w.desired_state as desired from workspaces w join spec_projects p on p.agent_workspace_id = w.id where p.id = ${pay.id}`) as Array<{ id: string; desired: string }>
    expect(ws!.desired).toBe('running')
    // it starts, then builds its graph; the report before stays on the page
    await setState(ws!.id, 'starting')
    expect((await work())[0]).toBeInstanceOf(RetryJobAt)
    await setState(ws!.id, 'running')
    runner.onCall('codeGraph:reach', () => ({ state: 'building', phase: 'parsing', current: 3, total: 9 }))
    expect((await work(2))[0]).toMatchObject({ retryAt: new Date(w.clock.now + 15_000) })
    expect(await read(P.vic, spec)).toMatchObject({ looking: { state: 'waiting', wake: true }, report: { missing: [{ reason: 'asleep' }] } })
    runner.onCall('codeGraph:reach', recorded())
    expect(await work(3)).toEqual([null])
    expect(await read(P.vic, spec)).toMatchObject({ looking: null, report: { missing: [], groups: { code: { total: 1 } } } })
    expect(runner.calls.every((call) => !call.wake)).toBe(true)
  })

  test('after 15 minutes the report is made without the code', async () => {
    runner.onCall('codeGraph:reach', () => ({ state: 'building', phase: 'parsing', current: 3, total: 9 }))
    await look(P.ann, spec, { wake: true })
    expect((await work())[0]).toBeInstanceOf(RetryJobAt)
    w.clock.now += 15 * 60_000
    expect(await work(60)).toEqual([null])
    expect((await read(P.ann, spec)).report).toMatchObject({ missing: [{ reason: 'building' }], groups: { rules: { total: 1 } } })
  })

  test('each part that failed is named', async () => {
    const said = async (answer: FakeRunnerHandler) => {
      runner.onCall('codeGraph:reach', answer)
      return (await report(P.ann, spec)).missing.map((m) => m.reason)
    }
    const refused = (reason: ConstructorParameters<typeof RunnerCallError>[0], detail?: string) => () => {
      throw new RunnerCallError(reason, 'x', detail)
    }
    expect(await said(() => ({ state: 'building', phase: 'parsing', current: 3, total: 9 }))).toEqual(['building'])
    expect(await said(() => ({ state: 'failed', code: 'too_large' }))).toEqual(['too_large'])
    expect(await said(() => ({ state: 'failed', code: 'off' }))).toEqual(['off'])
    expect(await said(() => ({ state: 'failed', code: 'fetch_failed' }))).toEqual(['fetch_failed'])
    expect(await said(() => ({ state: 'error', code: 'timeout' }))).toEqual(['timeout'])
    expect(await said(() => ({ state: 'error', code: 'engine_error' }))).toEqual(['no_answer'])
    expect(await said(() => ({ state: 'answered', odd: true }))).toEqual(['no_answer'])
    expect(await said(refused('timeout'))).toEqual(['timeout'])
    expect(await said(refused('refused', 'CHANNEL_NOT_FOUND'))).toEqual(['old_version'])
    expect(await said(refused('workspace_unavailable', 'starting'))).toEqual(['starting'])
    expect(await said(recorded({ graph: { commit: COMMIT, builtAt: 1, files: 1, newer: true }, more: true }))).toEqual(['newer', 'more'])
    expect(await said((args) => ({ ...recorded()(args), starts: (args[1] as CodeReachRequest).starts.map((_, i) => (i === 0 ? { ...START, state: 'late' } : START)) }))).toEqual(['late'])
    await w.t.admin`update repositories set removed_at = now() where id = ${pay.repositoryId}`
    expect(await said(recorded())).toEqual(['repository_removed'])
    await w.t.admin`update repositories set removed_at = null where id = ${pay.repositoryId}`
  })

  test('a project without a repository, and a design that names one that is not connected', async () => {
    const bare = await aProject([[P.ann, 'editor']], null)
    const lone = await aSpec(bare, P.ann, 'Alone', { files: ['src/a.ts'] })
    expect((await report(P.ann, lone)).missing).toEqual([{ reason: 'no_repository', repository: null }])
    runner.onCall('codeGraph:reach', recorded())
    const other = await aSpec(pay, P.ann, 'Elsewhere', { files: ['#[[file:acme/other//src/a.ts]]', 'db/payroll_api.pkb'] })
    const r = await report(P.ann, other)
    expect([r.missing, r.starts.map((s) => [s.repository?.startsWith('acme/') ?? null, s.state])]).toEqual([[{ reason: 'no_repository', repository: 'acme/other' }], [[true, 'not_asked'], [true, 'found']]])
  })

  test('more than 200 starts: the first are looked at, and it says so', async () => {
    runner.onCall('codeGraph:reach', recorded())
    const wide = await aSpec(pay, P.ann, 'Wide', { files: Array.from({ length: 230 }, (_, i) => `src/m${i}/f.ts`) })
    const r = await report(P.ann, wide, { names: [{ name: 'employees' }] })
    expect([r.starts.length, r.starts[0]!.origin, r.missing]).toEqual([200, 'name', [{ reason: 'too_many_starts', repository: null }]])
  })
})

describe('who may see what', () => {
  let pay: Project
  let hr: Project
  let spec: Made
  let hers: Made
  beforeAll(async () => {
    pay = await payOffice()
    hr = await aProject([[P.cora, 'editor']], pay.repositoryId, 'HR desk')
    const feature = await aFeature(hr, P.cora, 'Raises')
    await evidence(hr, feature, 'REQ-PAY-001', 'db/payroll_api.pkb', 5)
    hers = await aSpec(hr, P.cora, 'Raise needs the board', { features: [feature], files: ['db/payroll_api.pkb'] })
    await w.t.db.withOrg(A, (tx) => createWorkItem(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, person(P.cora), hr.id, { specId: hers.id, title: 'Ask the board' }))
    spec = await aSpec(pay, P.ann, 'Pay sooner', { files: ['db/payroll_api.pkb'] })
    await runs(pay)
  }, 60_000)
  beforeEach(() => runner.onCall('codeGraph:reach', recorded()))

  test('what is in a project the reader may not see is counted, without a name', async () => {
    const r = await report(P.ann, spec)
    expect(r.groups).toMatchObject({ rules: { total: 1, hidden: 1, entries: [] }, features: { total: 1, hidden: 1, entries: [] }, designs: { total: 1, hidden: 1, entries: [] }, specs: { total: 1, hidden: 1, entries: [] }, work_items: { total: 1, hidden: 1, entries: [] }, projects: { total: 1, hidden: 1, entries: [] }, code: { total: 1, hidden: 0 } })
    expect(r.counts).toMatchObject({ rules: 1, specs: 1 })
    const text = JSON.stringify(r)
    for (const name of ['Raise needs the board', 'Raises', 'HR desk', 'Ask the board', hr.key, hr.id, hers.id, hers.slug]) expect(text).not.toContain(name)
  })

  test('someone who may see it reads it, with its project', async () => {
    const r = (await read(P.olga, spec)).report!
    expect(r.groups.rules).toMatchObject({ hidden: 0, entries: [{ what: 'REQ-PAY-001', project: { key: hr.key, name: 'HR desk' }, how: 'evidence' }] })
    expect(r.groups.specs.entries).toMatchObject([{ name: 'Raise needs the board', project: { key: hr.key }, target: { project: hr.key, spec: hers.slug } }])
    expect(r.groups.designs.entries).toMatchObject([{ name: 'Raise needs the board', what: 'design', how: 'links', target: { documentKind: 'design', spec: hers.slug } }])
    expect(r.groups.projects.entries).toMatchObject([{ name: 'HR desk', how: 'same_repository', target: { kind: 'project', id: hr.id } }])
    // the stored rows' own fields are not in an answer
    expect(JSON.stringify(r)).not.toMatch(/projectId|gitRepositoryId|"print"/)
  })

  test('code that a person cannot open on its host is counted only, where the organisation asks for that', async () => {
    await w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access) values (${A}, true) on conflict (org_id) do update set agent_reads_person_access = true`
    try {
      const r = (await read(P.vic, spec)).report!
      expect(r.groups.code).toEqual({ total: 1, hidden: 1, entries: [] })
      expect(r.starts.every((s) => s.things.length === 0)).toBe(true)
      expect(r.counts.files).toBeGreaterThan(0)
    } finally {
      await w.t.admin`update org_git_settings set agent_reads_person_access = false where org_id = ${A}`
    }
    expect((await read(P.vic, spec)).report!.groups.code).toMatchObject({ hidden: 0, entries: [{ name: 'RAISE_SALARY' }] })
  })

  test('readers read, editors look; a stranger, another organisation and a signed-out person do neither', async () => {
    expect((await get(P.vic, spec)).status).toBe(200)
    expect((await look(P.vic, spec)).status).toBe(403)
    for (const [who, status] of [[P.cora, 404], [P.outsider, 404], [null, 401]] as const) {
      expect((await get(who, spec)).status).toBe(status)
      expect((await look(who, spec)).status).toBe(status)
    }
    expect((await get(P.outsider, spec, w, c.orgB.id)).status).toBe(404)
    expect(await count(w.t.admin`select count(*)::int as n from spec_impact_reports where spec_id = ${spec.id} and status = 'queued'`)).toBe(0)
  })

  test('the audit log says who asked and what came of it', async () => {
    const rows = (await w.t.admin`select action, actor_type as actor, details from audit_events where details ->> 'spec_id' = ${spec.id} and action like 'specs.impact.%' order by id`) as Array<{ action: string; actor: string; details: unknown }>
    expect(rows.slice(0, 2)).toEqual([
      { action: 'specs.impact.asked', actor: 'user', details: { project_id: pay.id, spec_id: spec.id, names: 0, wake: false } },
      { action: 'specs.impact.reported', actor: 'system', details: { project_id: pay.id, spec_id: spec.id, starts: 1, repositories: 1, missing: 0 } },
    ])
  })
})

/** The tool as an answer of `who`'s chat in the project calls it. */
async function tool(who: Person, p: Project, args: Record<string, unknown>, app: WorldApp = api) {
  await ensureInternalAgentClient(w.t.db)
  const [chatId, messageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${p.id}, ${who.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
  const { accessToken } = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId: p.id, scopes: ['specs:read'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }))
  try {
    // biome-ignore lint/suspicious/noExplicitAny: the fields of one tool's answer
    const res = (await client.callTool({ name: 'get_spec_impact', arguments: { project: p.key, ...args } })) as any
    const { tools } = await client.listTools()
    return { isListed: tools.some((t) => t.name === 'get_spec_impact'), names: tools.map((t) => t.name), code: res.isError ? (res.structuredContent.code as string) : null, answer: res.structuredContent, text: (res.content as Array<{ text?: string }>).map((x) => x.text ?? '').join('\n') }
  } finally {
    await client.close()
  }
}

describe('the agent reads it', () => {
  let pay: Project
  let hr: Project
  let spec: Made
  beforeAll(async () => {
    pay = await payOffice()
    hr = await aProject([[P.cora, 'editor']], pay.repositoryId, 'HR desk')
    const feature = await aFeature(hr, P.cora, 'Raises')
    await evidence(hr, feature, 'REQ-PAY-001', 'db/payroll_api.pkb', 5)
    spec = await aSpec(pay, P.ann, 'Pay sooner', { files: ['db/payroll_api.pkb'] })
  }, 60_000)

  test('before the first report it says so; then the entries, with how they were found and what is missing', async () => {
    const before = await tool(P.vic, pay, { spec: spec.slug })
    expect([before.code, before.answer.report, before.answer.looking]).toEqual([null, null, false])
    expect(before.text).toContain('Nobody has looked at it yet')
    await runs(pay)
    runner.onCall('codeGraph:reach', recorded({ graph: { commit: COMMIT, builtAt: 1, files: 1, newer: true } }, Array.from({ length: 40 }, (_, i) => ({ ...REACHED, name: `ROUTINE_${i}`, line: i + 1 }))))
    const seen = await report(P.ann, spec)
    const { code, answer, text } = await tool(P.vic, pay, { spec: spec.id })
    expect(code).toBeNull()
    expect(answer).toMatchObject({ project: { key: pay.key }, spec: { slug: spec.slug }, looking: false, report: { lookedAt: seen.finishedAt, old: [], counts: seen.counts, missing: seen.missing, startsTotal: 1, starts: [{ origin: 'file', name: 'db/payroll_api.pkb', state: 'found', rule: null }] } })
    expect(answer.url).toEndWith(`/o/${c.orgA.slug}/specs/${pay.key}/s/${spec.slug}/impact`)
    const group = (name: string) => answer.report.groups.find((g: { group: string }) => g.group === name)
    expect([group('code').total, group('code').entries.length]).toEqual([40, 15])
    expect(group('code').entries[0]).toMatchObject({ name: 'ROUTINE_0', how: 'writes', steps: 1, file: 'db/payroll_api.pkb', line: 1 })
    expect(text).toContain('- method **ROUTINE_0** (writes, 1 step, in payroll_api) ')
    expect(text).toContain('25 more: call again with group code')
    expect(text).toContain('Not looked at: newer')
    const one = await tool(P.vic, pay, { spec: spec.slug, group: 'code' })
    expect(one.answer.report.groups.map((g: { group: string; entries: unknown[] }) => [g.group, g.entries.length])).toEqual([['code', 40]])
  })

  test('#1118: it is told how many entries are open and how many people marked each one, never who or why', async () => {
    runner.onCall('codeGraph:reach', recorded({}, [REACHED, { ...REACHED, name: 'PAY_BONUS', line: 9, print: 'p9' }]))
    const seen = await report(P.ann, spec)
    const keyOf = (name: string) => seen.groups.code.entries.find((e) => e.name === name)!.key
    const told = async () => {
      const { answer, text } = await tool(P.vic, pay, { spec: spec.slug })
      const entries = answer.report.groups.flatMap((g: { entries: Array<{ name: string; lookedAt: number; notAffected: number }> }) => g.entries)
      return { answer, text, open: answer.report.open as number, marks: Object.fromEntries(entries.map((e: { name: string; lookedAt: number; notAffected: number }) => [e.name, [e.lookedAt, e.notAffected]])) }
    }
    const before = await told()
    expect(before.open).toBe(seen.open)
    expect(before.open).toBeGreaterThan(1)
    expect(before.marks).toMatchObject({ RAISE_SALARY: [0, 0], PAY_BONUS: [0, 0] })
    expect(before.text).toContain(`${seen.open} entries are open: nobody marked them as looked at or as not affected yet.`)
    expect(before.text).toMatch(/\*\*RAISE_SALARY\*\* \([^\n]*\) [^\n]*\[open: nobody looked at it\]/)

    const marks = `${org()}/specs/${spec.id}/impact/marks`
    expect((await w.call(P.ann, 'PUT', marks, { reportId: seen.id, keys: [keyOf('RAISE_SALARY')], mark: 'looked_at' })).status).toBe(200)
    expect((await w.call(P.olga, 'PUT', marks, { reportId: seen.id, keys: [keyOf('RAISE_SALARY')], mark: 'not_affected', reason: 'Only the night shift bonus uses it.' })).status).toBe(200)
    const after = await told()
    expect(after.open).toBe(seen.open - 1)
    expect(after.marks).toMatchObject({ RAISE_SALARY: [1, 1], PAY_BONUS: [0, 0] })
    expect(after.text).toMatch(/\*\*RAISE_SALARY\*\* [^\n]*\[looked at by 1; not affected, says 1\]/)
    expect(after.text).toMatch(/\*\*PAY_BONUS\*\* [^\n]*\[open: nobody looked at it\]/)
    // who marked it and the reason are a person's words: they stay on the page
    const onThePage = (await read(P.ann, spec)).report!.groups.code.entries.find((e) => e.name === 'RAISE_SALARY')!.marks
    expect(onThePage.map((m) => [m.mark, m.reason])).toEqual(expect.arrayContaining([['looked_at', null], ['not_affected', 'Only the night shift bonus uses it.']]))
    for (const word of ['night shift', ...onThePage.map((m) => m.byName!)]) expect(JSON.stringify([after.answer, after.text])).not.toContain(word)

    const keys = Object.values(seen.groups).flatMap((g) => g.entries.map((e) => e.key))
    expect((await w.call(P.ann, 'PUT', marks, { reportId: seen.id, keys, mark: 'looked_at' })).status).toBe(200)
    const done = await told()
    expect(done.open).toBe(0)
    expect(done.text).toContain('Every entry was looked at: somebody marked each one as it is now.')
  })

  test('what the person may not see is counted, as on the page; no tool changes the list or has it made', async () => {
    const { answer, text, names } = await tool(P.vic, pay, { spec: spec.slug, group: 'rules' })
    expect(answer.report.groups).toEqual([{ group: 'rules', total: 1, hidden: 1, entries: [] }])
    expect(text).toContain('1 more that you cannot open')
    for (const name of ['Raises', 'HR desk', hr.key]) expect(JSON.stringify([answer, text])).not.toContain(name)
    expect((await tool(P.olga, pay, { spec: spec.slug, group: 'rules' })).answer.report.groups[0].entries).toMatchObject([{ what: 'REQ-PAY-001', project: hr.key, how: 'evidence' }])
    expect(names.filter((name) => name.includes('impact'))).toEqual(['get_spec_impact'])
  })

  test('IMP-2: a rule of which nobody knows a test, and the item that holds how it behaves today', async () => {
    const feature = await aFeature(pay, P.ann, 'Payslips')
    await evidence(pay, feature, 'REQ-PAY-001', 'db/payroll_api.pkb', 5)
    runner.onCall('codeGraph:reach', recorded({}, [REACHED]))
    const seen = await report(P.ann, spec)
    const [rule] = seen.groups.rules.entries.filter((e) => e.project === null)
    const ruleOf = async () => {
      const { answer, text } = await tool(P.ann, pay, { spec: spec.slug, group: 'rules' })
      return { text, entry: answer.report.groups[0].entries.find((e: { project: string | null }) => e.project === null) }
    }
    expect((await ruleOf()).entry).toMatchObject({ what: 'REQ-PAY-001', tested: rule!.tested, heldBy: null })
    const made = await w.call(P.ann, 'POST', `${org()}/specs/${spec.id}/impact/holds`, { reportId: seen.id, rules: [{ key: rule!.key }] })
    expect(made.status).toBe(201)
    const item: string = made.body.items[0].key
    const { entry, text } = await ruleOf()
    expect(entry.heldBy).toEqual({ item, status: 'backlog', tests: [] })
    expect(text).toContain(`today's behaviour held by ${item}, backlog`)
  })

  test('a project or spec that the person cannot open, and the switch', async () => {
    expect((await tool(P.vic, pay, { spec: 'nothing-like-it' })).code).toBe('not_found')
    expect((await tool(P.vic, pay, { project: hr.key, spec: 'x' })).code).toBe('not_found')
    expect((await tool(P.vic, pay, { spec: spec.slug, group: 'people' })).code).toBe('invalid_input')
    expect(await tool(P.vic, pay, { spec: spec.slug }, off)).toMatchObject({ isListed: false, code: 'feature_disabled' })
  })
})

describe('a report gets old', () => {
  let pay: Project
  let feature = ''
  let spec: Made
  beforeAll(async () => {
    pay = await payOffice()
    feature = await aFeature(pay, P.ann)
    await evidence(pay, feature, 'REQ-PAY-001', 'db/payroll_api.pkb', 5)
    spec = await aSpec(pay, P.ann, 'Pay sooner', { criteria: true, files: ['web/pay.ts'] })
    await runs(pay)
  }, 60_000)
  beforeEach(() => runner.onCall('codeGraph:reach', recorded()))
  const old = async () => (await read(P.vic, spec)).report!.old

  test('when the design changes, or what the spec starts from; looking again makes it new', async () => {
    expect((await report(P.ann, spec)).old).toBeNull()
    await write(spec.documents.design!, DESIGN('Paid by card now.', 'web/pay.ts'), P.ann)
    expect(await old()).toEqual({ why: ['design'], files: 0, commits: 0 })
    expect((await report(P.ann, spec)).old).toBeNull()
    expect((await w.call(P.ann, 'PUT', `${org()}/specs/${spec.id}/features`, { documentIds: [feature] })).status).toBe(200)
    expect(await old()).toMatchObject({ why: ['starts'] })
    await report(P.ann, spec)
    await changes(P.ann, spec, feature, 'REQ-PAY-001')
    expect(await old()).toMatchObject({ why: ['starts'] })
    expect((await report(P.ann, spec)).old).toBeNull()
    // a new source of a rule it changes is a new start; one that a push moved is not
    const source = await evidence(pay, feature, 'REQ-PAY-001', 'web/page.ts', 3)
    expect(await old()).toMatchObject({ why: ['starts'] })
    await report(P.ann, spec)
    await w.t.admin`update requirement_source_code set line_from = 9, line_to = 9 where source_id = ${source}`
    expect(await old()).toBeNull()
  })

  const env = (changes: unknown, head = HEAD): ImpactPushEnv => ({
    db: w.t.db, logger: w.deps.logger, now: () => w.clock.now, events: impactEnv(w.deps).events,
    host: () => ({ getBranchHead: async () => ({ commitSha: head, treeSha: 't' }), compareCommits: async () => changes }) as never,
  })
  const compared = (files: string[], over: Record<string, unknown> = {}) => ({ status: 'ahead', totalCommits: 1, truncated: false, files: files.map((path) => ({ path, status: 'modified', previousPath: null })), ...over })
  const push = (changes: unknown, head?: string) => compareReports(env(changes, head), A, pay.repositoryId)

  test('when a push changes one of its files, and no longer once that is taken back', async () => {
    await report(P.ann, spec)
    expect(await push(compared(['README.md']))).toEqual([])
    expect(await old()).toBeNull()
    expect(await push(compared(['README.md', 'db/payroll_api.pkb'], { totalCommits: 3 }))).toEqual([spec.id])
    expect(await old()).toEqual({ why: ['files'], files: 1, commits: 3 })
    // the page is told once
    expect(await push(compared(['db/payroll_api.pkb'], { totalCommits: 4 }))).toEqual([])
    expect(await count(w.t.admin`select count(*)::int as n from spec_activity where verb = 'specs.impact.outdated' and spec_id = ${spec.id}`)).toBe(1)
    expect(await push(compared([], { totalCommits: 5 }))).toEqual([])
    expect(await old()).toBeNull()
    // a file that was renamed counts by its old name
    await push({ ...compared([]), files: [{ path: 'db/pay.pkb', status: 'renamed', previousPath: 'db/payroll_api.pkb' }] })
    expect(await old()).toMatchObject({ why: ['files'], files: 1 })
    expect((await report(P.ann, spec)).old).toBeNull()
  })

  test('not in a project whose system was switched off: a push does not make it old, and the next one does once it is open again', async () => {
    await report(P.ann, spec)
    const event = { provider: 'github', orgId: A, repositoryId: pay.repositoryId, event: 'push', action: null, deliveryId: crypto.randomUUID(), payload: { ref: 'refs/heads/main', before: COMMIT, after: HEAD, repository: { default_branch: 'main' } } } as unknown as GitEvent
    const open = await switchOff(w.t.admin, A, pay.id)
    try {
      expect(await impactJobForPush({ db: w.t.db, enabled: () => true }, event)).toBe(false)
      expect(await push(compared(['db/payroll_api.pkb'], { totalCommits: 3 }))).toEqual([])
      expect(await old()).toBeNull()
    } finally {
      await open()
    }
    expect(await push(compared(['db/payroll_api.pkb'], { totalCommits: 4 }))).toEqual([spec.id])
    expect(await old()).toEqual({ why: ['files'], files: 1, commits: 4 })
    expect((await report(P.ann, spec)).old).toBeNull()
  })

  test('after a push, looking again keeps the marks of what is the same; the report of an approval is not compared any more', async () => {
    const spec = await aSpec(pay, P.ann, 'Pay by card', { features: [feature], files: ['web/pay.ts'], flow: 'requirements-first' })
    const first = await report(P.ann, spec)
    const keys = Object.values(first.groups).flatMap((g) => g.entries.map((e) => e.key))
    expect(keys.length).toBeGreaterThan(1)
    expect((await w.call(P.ann, 'PUT', `${org()}/specs/${spec.id}/impact/marks`, { reportId: first.id, keys, mark: 'looked_at' })).status).toBe(200)
    const { phases } = SpecApprovals.parse((await w.call(P.olga, 'GET', `${org()}/specs/${spec.id}/approvals`)).body)
    expect((await w.call(P.olga, 'POST', `${org()}/specs/${spec.id}/phases/requirements/approve`, { revision: phases[0]!.revision! })).status).toBe(200)
    expect(await push(compared(['db/payroll_api.pkb']))).toContain(spec.id)
    // one piece of code is another one at that commit
    runner.onCall('codeGraph:reach', recorded({}, [REACHED, { ...REACHED, name: 'PAY_BONUS', line: 9, print: 'p9' }]))
    const again = await report(P.ann, spec)
    expect(again.old).toBeNull()
    expect(Object.fromEntries(again.groups.code.entries.map((e) => [e.name, e.marks.length]))).toEqual({ RAISE_SALARY: 1, PAY_BONUS: 0 })
    expect(again.open).toBe(1)
    await push(compared(['db/payroll_api.pkb', 'web/pay.ts'], { totalCommits: 7 }))
    const rows = (await w.t.admin`select report_id as id, commits from spec_impact_repositories where report_id in (${first.id}, ${again.id})`) as Array<{ id: string; commits: number }>
    expect(Object.fromEntries(rows.map((r) => [r.id, r.commits]))).toEqual({ [first.id]: 1, [again.id]: 7 })
  })

  test('after 51 commits, a rewritten branch, and a comparison the host cuts', async () => {
    await report(P.ann, spec)
    await push(compared(['README.md'], { totalCommits: 50 }))
    expect(await old()).toBeNull()
    await push(compared(['README.md'], { totalCommits: 51 }))
    expect(await old()).toEqual({ why: ['commits'], files: 0, commits: 51 })
    await push(compared([], { status: 'diverged', totalCommits: 2 }))
    expect(await old()).toMatchObject({ why: ['files'] })
    await push(compared(['README.md'], { truncated: true }))
    expect(await old()).toMatchObject({ why: ['files'] })
    await push(null)
    expect(await old()).toMatchObject({ why: ['files'] })
    await push(null, COMMIT)
    expect(await old()).toBeNull()
  })

  test('only a push to the default branch of a repository that a report looked at is followed, once for a push; #1265: one that takes the branch back to a commit it had is another push', async () => {
    const event = (o: { ref?: string; repositoryId?: string } = {}): GitEvent => ({
      provider: 'github', orgId: A, repositoryId: o.repositoryId ?? pay.repositoryId, event: 'push', action: null, deliveryId: crypto.randomUUID(),
      payload: { ref: o.ref ?? 'refs/heads/main', before: COMMIT, after: HEAD, created: false, deleted: false, forced: false, commits: [], repository: { default_branch: 'main' } },
    }) as unknown as GitEvent
    const o = { db: w.t.db, enabled: () => true }
    expect(await impactJobForPush(o, event({ ref: 'refs/heads/topic' }))).toBe(false)
    expect(await impactJobForPush(o, event({ repositoryId: await repository('acme/unread') }))).toBe(false)
    expect(await impactJobForPush({ ...o, enabled: () => false }, event())).toBe(false)
    const queued = () => count(w.t.admin`select count(*)::int as n from jobs where kind = 'specs.impact.push' and payload ->> 'gitRepositoryId' = ${pay.repositoryId}`)
    const told = event()
    expect([await impactJobForPush(o, told), await impactJobForPush(o, told)]).toEqual([true, true])
    expect(await queued()).toBe(1)
    expect(await impactJobForPush(o, event())).toBe(true)
    expect(await queued()).toBe(2)
  })
})

describe('asking', () => {
  let pay: Project
  let spec: Made
  beforeAll(async () => {
    pay = await payOffice()
    spec = await aSpec(pay, P.ann, 'Pay sooner', { files: ['db/payroll_api.pkb'] })
    await runs(pay)
  }, 60_000)
  beforeEach(() => runner.onCall('codeGraph:reach', recorded()))
  const waiting = () => count(w.t.admin`select count(*)::int as n from jobs where kind = ${IMPACT_JOB} and status = 'queued'`)

  test('before the first report there is none', async () => {
    expect(await read(P.vic, spec)).toEqual({ specId: spec.id, report: null, looking: null, failedAt: null, approval: null })
  })

  test('two people who ask at once wait for one report; other names, or waking the machine, ask anew', async () => {
    const both = await Promise.all([look(P.ann, spec), look(P.olga, spec)])
    expect(both.map((r) => r.status)).toEqual([202, 202])
    expect(await waiting()).toBe(1)
    await look(P.olga, spec, { names: [{ name: 'employees' }] })
    expect(await waiting()).toBe(2)
    // the first job finds that nobody waits for it any more
    expect(await work()).toEqual([null, null])
    expect(reachCalls()).toHaveLength(1)
    expect(await read(P.vic, spec)).toMatchObject({ looking: null, failedAt: null, report: { names: [{ name: 'employees' }], askedByName: expect.any(String) } })
  })

  test('the first report of a spec begins while somebody asks for another one: neither waits for the other', async () => {
    const fresh = await aSpec(pay, P.ann, 'Asked about twice', { files: ['db/payroll_api.pkb'] })
    // its design was not read yet, so the report writes that down at the spec
    await w.t.admin`update specs set design_files_at = null where id = ${fresh.id}`
    await look(P.ann, fresh)
    let working: Promise<Array<Error | null>> | undefined
    await w.t.admin.begin(async (asks) => {
      // whoever asks for another report holds the spec, and then lets the one before go
      await asks`select 1 from specs where id = ${fresh.id} for no key update`
      working = work()
      expect(await answeredOrWaiting(w, working)).toBe('waiting')
      await asks`set local lock_timeout = '2s'`
      await asks`update spec_impact_reports set asked_at = asked_at where spec_id = ${fresh.id}`
    })
    expect(await working!).toEqual([null])
    expect((await read(P.ann, fresh)).report!.starts).toHaveLength(1)
  })

  test('names are checked', async () => {
    for (const names of [[{ name: '' }], [{ name: 'a\nb' }], [{ name: 'x'.repeat(301) }], Array.from({ length: 51 }, () => ({ name: 'x' })), 'employees', [{ name: 'x', file: 'y' }]]) expect((await look(P.ann, spec, { names })).status).toBe(400)
    const r = await report(P.ann, spec, { names: [] })
    expect(r.names).toEqual([])
  })

  test('a job that fails is tried again for 15 minutes, then the page says so and the report before stays', async () => {
    const before = await report(P.ann, spec)
    const broken = new JobRegistry()
    registerImpactJobs(broken, () => ({ ...impactEnv(w.deps), runnerCalls: { callRunner: async () => { throw new Error('the socket fell over') } } as never }))
    await look(P.ann, spec)
    const [job] = (await w.t.admin`select id, payload from jobs where kind = ${IMPACT_JOB} and status = 'queued'`) as Array<{ id: string; payload: Record<string, unknown> }>
    const ctx = { orgId: A, attempt: 1, maxAttempts: 80 } as JobContext
    await expect(broken.get(IMPACT_JOB)!.handler(job!.payload, ctx)).rejects.toThrow('fell over')
    expect((await read(P.ann, spec)).looking).not.toBeNull()
    w.clock.now += 16 * 60_000
    await broken.get(IMPACT_JOB)!.handler(job!.payload, ctx)
    expect(await read(P.ann, spec)).toMatchObject({ looking: null, failedAt: expect.any(String), report: { id: before.id } })
    await w.t.admin`delete from jobs where id = ${job!.id}`
    expect((await report(P.ann, spec)).id).not.toBe(before.id)
    expect((await read(P.ann, spec)).failedAt).toBeNull()
  })

  test('a report whose job was lost does not stand in the way', async () => {
    await look(P.ann, spec)
    await w.t.admin`delete from jobs where kind = ${IMPACT_JOB}`
    await look(P.ann, spec)
    expect(await waiting()).toBe(0)
    w.clock.now += 21 * 60_000
    await report(P.ann, spec)
  })

  test('a spec that was deleted meanwhile has no report', async () => {
    const gone = await aSpec(pay, P.ann, 'Gone', { files: ['db/payroll_api.pkb'] })
    await look(P.ann, gone)
    await w.t.admin`update specs set deleted_at = now() where id = ${gone.id}`
    expect(await work()).toEqual([null])
    expect(reachCalls()).toEqual([])
    expect((await get(P.ann, gone)).status).toBe(404)
  })

  test('while the switch is off, nothing is answered and nothing is worked out', async () => {
    for (const res of [await get(P.ann, spec, off), await look(P.ann, spec, {}, off)]) expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
    const silent = new JobRegistry()
    registerImpactJobs(silent, () => ({ ...impactEnv(w.deps), enabled: () => false }))
    await look(P.ann, spec)
    const [job] = (await w.t.admin`select id, payload from jobs where kind = ${IMPACT_JOB} and status = 'queued'`) as Array<{ id: string; payload: Record<string, unknown> }>
    await silent.get(IMPACT_JOB)!.handler(job!.payload, { orgId: A } as JobContext)
    expect(reachCalls()).toEqual([])
    expect((await read(P.ann, spec)).looking).toBeNull()
    await w.t.admin`delete from jobs where id = ${job!.id}`
  })
})
