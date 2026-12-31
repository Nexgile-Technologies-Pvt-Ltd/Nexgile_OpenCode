/**
 * DPH-1: a finished change puts its requirements on the page of its feature, word for word (finished-requirements.ts). Through the
 * activity that finishes a spec, the `specs.feature_update` job and the agent job, with a fake runner and the collab service:
 *
 * - the issue's criterion: a change with 3 requirements and 21 criteria adds exactly these, and finishing it twice adds nothing; also with
 *   the agent turned off, and also when the job runs twice;
 * - what was accepted is linked with the criteria of the change; what was rejected does not come again; a requirement whose words changed
 *   takes the place of the one that waits, with the number that it had;
 * - the agent is told, and what it adds to the rules itself is taken out;
 * - a change for two features, one in another language, a page that is approved, another organisation's page, the switch off.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { FeatureChangeList, FeatureRuleList, SuggestionList, type FeatureChange, type Suggestion } from '@nexgile/platform-client'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { parseFeatureRules, requirementBlocksOf } from '@nexgile/spec-model/feature-rules'
import { FEATURE_REST_INSTRUCTION, FEATURE_UPDATE_INSTRUCTION } from '@nexgile/spec-model/features'
import { shareAiConnection } from '../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../test/helpers/fake-runner-calls.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../audit/sink.ts'
import type { SpecsAgentConfig } from '../../config.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../jobs/registry.ts'
import { createRunnerServices, type RunnerServices } from '../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../modules/runners/providers/fake.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../activity.ts'
import { agentJobWaitsIdle, registerAgentJobJobs } from '../agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { configureAgentJobs, DISPATCH_JOB, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { startCollab, type CollabService } from '../collab/index.ts'
import { startFeatureRules } from '../feature-rules.ts'
import { FEATURE_FINISH_SUBSCRIBER, FEATURE_UPDATE_JOB, registerFeatureUpdateJobs, startFeatureUpdates, type FeatureUpdatesEnv } from '../feature-updates.ts'
import { suggestFinishedRequirements } from '../finished-requirements.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { createWorkItem, updateWorkItem } from '../work-items/service.ts'

setDefaultTimeout(60_000)

const FINISH_JOB = specsActivityJobKind(FEATURE_FINISH_SUBSCRIBER)
const ENGINE_WS = 'engine-ws-fire'

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
let collab: CollabService
let runners: RunnerServices
let runner: FakeRunnerCalls
let jobsEnv: AgentJobsEnv
let queue: JobQueue
let sctx: SpecsContext
let stops: Array<() => void> = []
let A = ''
const registry = new JobRegistry()
const flags = { drafting: true, updates: true, depth: true }
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'outsider', Person>
const cfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 25, orgConcurrentJobs: 10, personJobsPerHour: 1000, mcpUrl: 'http://localhost:8080/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 180_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 60, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }

const requests: SpecAgentJobRequest[] = []
let script: (req: SpecAgentJobRequest) => Partial<SpecAgentJobResult> | null = () => null

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'fire')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'viewer'] as const) {
    P[who] = await w.signIn(`fire-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxSpecsPerProject: 1000 }, now: () => w.clock.now }
  api = w.app()
  await shareAiConnection(api, P.owner, A)
  collab = await startCollab({
    db: w.t.db, config: { ...api.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: w.deps.logger, authenticator: api.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry(), flags: w.deps.flags,
  })
  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:runAgentJob', (args) => {
    const req = args[1] as SpecAgentJobRequest
    requests.push(req)
    const sessionId = `session-${requests.length}`
    const out = script(req)
    if (out) setTimeout(() => runner.push('specs:agentJobFinished', [ENGINE_WS, { jobId: req.jobId, sessionId, ok: true, usage: { model: 'fake-model', inputTokens: 100, outputTokens: 50, costUsd: 0.001 }, ...out }]), 5)
    return { sessionId }
  })
  runner.onCall('specs:cancelAgentJob', () => ({ stopped: true }))
  runners = createRunnerServices({ config: w.config, db: w.t.db, logger: w.deps.logger, metrics: w.deps.metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: new FakeRunnerProvider(), inProcess: false })
  const isOn = (key: string) => (key === 'specs.agent_drafting' ? flags.drafting : key === 'specs.feature_updates' ? flags.updates : key === 'specs.full_depth' ? flags.depth : key !== 'specs.agent_job_tools')
  jobsEnv = { ...agentJobsEnvOf(w.deps), config: cfg, flagEnabled: isOn, runnerCalls: runner.deps, runners, waitPollMs: 25, flagPollMs: 100 }
  configureAgentJobs(jobsEnv)
  const fenv: FeatureUpdatesEnv = { db: w.t.db, logger: w.deps.logger, flagEnabled: isOn, jobs: () => jobsEnv, now: () => w.clock.now }
  stops = [startFeatureUpdates(fenv), startFeatureRules({ db: w.t.db, logger: w.deps.logger, now: () => w.clock.now, enabled: () => true })]
  registerSpecsActivityJobs(registry)
  registerFeatureUpdateJobs(registry, () => fenv)
  registerAgentJobJobs(registry)
  queue = createJobQueue(w.t.db)
}, 120_000)

afterAll(async () => {
  for (const stop of stops) stop()
  configureAgentJobs(null)
  await agentJobWaitsIdle()
  await collab?.close()
  await runners?.close()
  const logs = [...(w?.lines ?? []), ...(api?.lines ?? [])].join('\n')
  await w?.close()
  // ids, numbers and codes: never what a document says
  expect(logs).toContain('specs.finished_requirements.suggested')
  expect(logs).not.toContain('Ask for a return')
}, 60_000)

beforeEach(async () => {
  // the organisation may run a few workspaces at once, and each test that asks the agent needs one
  await w.t.admin`update workspaces set desired_state = 'stopped', state = 'stopped' where org_id = ${A}`
  Object.assign(flags, { drafting: false, updates: true, depth: true })
  script = () => null
  w.clock.now += 3_601_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const owner = () => ({ userId: P.owner.userId, source: 'person' as const })
const wctx = () => ({ audit: w.deps.auditSink, now: () => w.clock.now })
let keys = 0

const criteria = (n: number, what: string) => Array.from({ length: n }, (_, i) => `${i + 1}. WHEN ${what} ${i + 1} happens THEN THE shop SHALL answer it within ${i + 1} minutes`)
const requirement = (id: string, title: string, lines: string[]) => [`### ${id}: ${title}`, '', `**User Story:** As a customer, I want ${title.toLowerCase()}, so that I save time.`, '', '#### Acceptance Criteria', '', ...lines, ''].join('\n')
const change = (...requirements: string[]) => ['# Requirements: Returns', '', '## Introduction', '', 'Customers send goods back to the shop.', '', '## Requirements', '', ...requirements].join('\n')
const page = (title: string, requirements: string) => `# ${title}\n\n## Overview\n\nCustomers send goods back to the shop and get their money.\n\n## Requirements\n\n${requirements}\n## Behaviour and rules\n\n- Refunds go back to the card that paid.\n`
const PARTS = [requirement('Requirement 1', 'Ask for a return', criteria(8, 'ask')), requirement('Requirement 2', 'Print a label', criteria(6, 'print')), requirement('Requirement 3', 'Get the money back', criteria(7, 'refund'))]
const PAGE = page('Returns', requirement('REQ-RET-001', 'See the orders', criteria(2, 'see')))

async function aProject(): Promise<string> {
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner(), { name: 'Shop', key: `FR${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: 'DPH-1', visibility: 'private' })
      await putMember(tx, sctx, owner(), project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner(), project.id, P.viewer.userId, 'viewer')
      return project.id
    },
    { userId: P.owner.userId },
  )
}

async function aFeature(projectId: string, name: string, title: string, markdown: string): Promise<string> {
  const res = await w.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'feature', name, title })
  expect(res.status).toBe(201)
  const { id } = res.body as { id: string }
  await w.t.admin`update spec_documents set markdown = ${markdown}, revision = revision + 1 where id = ${id}`
  return id
}

interface Change {
  id: string
  item: string
}

/** A change (quick flow: it is finished when its work is) with this text for its requirements. */
async function aChange(projectId: string, name: string, features: string[], markdown: string): Promise<Change> {
  const res = await w.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name, type: 'feature', features, flow: 'quick' })
  expect(res.status).toBe(201)
  const { id } = res.body as { id: string }
  await say(id, markdown)
  const item = await w.t.db.withOrg(A, (tx) => createWorkItem(tx, wctx(), owner(), projectId, { title: `Item ${++keys}`, specId: id, status: 'in_progress' }), { userId: P.owner.userId })
  await settle()
  return { id, item: item.id }
}

const say = (specId: string, markdown: string) => w.t.admin`update spec_documents set markdown = ${markdown}, revision = revision + 1 where spec_id = ${specId} and kind = 'requirements'`

async function run(kind: string): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const out: Array<Error | null> = []
  for (const job of await queue.claim('fire-test', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    try {
      await registry.get(kind)!.handler(job.payload, ctx)
      await queue.complete(job.id, 'fire-test')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'fire-test', err, err instanceof RetryJobAt ? { retryAt: err.retryAt } : undefined)
      out.push(err as Error)
    }
  }
  return out
}

async function settle(): Promise<void> {
  expect((await run(FINISH_JOB)).filter(Boolean)).toEqual([])
  expect((await run(FEATURE_UPDATE_JOB)).filter(Boolean)).toEqual([])
  await run(DISPATCH_JOB)
  await agentJobWaitsIdle()
}

const setStatus = (item: string, status: 'done' | 'in_progress', who: Person = P.owner) => w.t.db.withOrg(A, (tx) => updateWorkItem(tx, wctx(), { userId: who.userId, source: 'person' }, item, { status }), { userId: who.userId })
async function finish(spec: Change, who: Person = P.owner): Promise<void> {
  w.clock.now += 60_000
  await setStatus(spec.item, 'done', who)
  await settle()
}
async function open(spec: Change): Promise<void> {
  await setStatus(spec.item, 'in_progress')
  await settle()
}

const textOf = async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown
const suggestionsOf = async (documentId: string, status = 'pending', who: Person = P.owner): Promise<Suggestion[]> => {
  const res = await w.call(who, 'GET', `${org()}/documents/${documentId}/suggestions?status=all&limit=100`)
  expect(res.status).toBe(200)
  return SuggestionList.parse(res.body).items.filter((s) => s.status === status)
}
const fromChange = async (documentId: string, status = 'pending') => (await suggestionsOf(documentId, status)).filter((s) => s.source === 'automation').sort((a, b) => (a.createdAt + a.id < b.createdAt + b.id ? -1 : 1))
const numbersOf = (list: readonly Suggestion[]) => list.map((s) => s.sourceRef.requirements!.map((r) => `${r.id} ${r.ref}`).join(', ')).sort()

async function decide(documentId: string, decision: 'accept' | 'reject', which: (s: Suggestion) => boolean = () => true): Promise<void> {
  const before = await textOf(documentId)
  for (const s of (await fromChange(documentId)).filter(which)) expect((await w.call(P.editor, 'POST', `${org()}/suggestions/${s.id}/${decision}`, {})).status).toBe(200)
  if (decision === 'reject') return
  for (let i = 0; i < 100 && (await textOf(documentId)) === before; i++) await Bun.sleep(50)
  await Bun.sleep(400)
}

const changeOf = async (documentId: string, specId: string): Promise<FeatureChange> => {
  const res = await w.call(P.viewer, 'GET', `${org()}/documents/${documentId}/changes`)
  expect(res.status).toBe(200)
  return FeatureChangeList.parse(res.body).items.find((i) => i.specId === specId)!
}
const rulesOf = async (documentId: string) => {
  const res = await w.call(P.viewer, 'GET', `${org()}/documents/${documentId}/rules`)
  expect(res.status).toBe(200)
  return FeatureRuleList.parse(res.body)
}
const counts = (text: string) => {
  const rules = parseFeatureRules(text)
  return { requirements: rules.filter((r) => r.kind === 'requirement').length, criteria: rules.filter((r) => r.kind === 'criterion').length, rules: rules.filter((r) => r.kind === undefined).length }
}
const linksOf = async (specId: string) =>
  (await w.t.admin`select c.criterion_id as criterion, r.ref, c.action, c.status, c.landed_at is not null as landed, r.live_spec_id is not null as live from spec_rule_changes c join feature_rules r on r.id = c.rule_id where c.spec_id = ${specId} order by r.position`) as Array<{ criterion: string; ref: string; action: string; status: string; landed: boolean; live: boolean }>

// ── the issue's criterion ───────────────────────────────────────────────────

describe('DPH-1: a finished change fills its feature', () => {
  test('3 requirements with 21 criteria: exactly these come, word for word, without an agent; twice adds nothing', async () => {
    const projectId = await aProject()
    const returns = await aFeature(projectId, 'returns', 'Returns', PAGE)
    const spec = await aChange(projectId, 'Send goods back', [returns], change(...PARTS))
    await finish(spec, P.editor)

    // one suggestion each, in the name of whoever finished it, named after the change; the page is as it was
    const waiting = await fromChange(returns)
    expect(numbersOf(waiting)).toEqual(['1 REQ-RET-002', '2 REQ-RET-003', '3 REQ-RET-004'])
    for (const s of waiting) expect(s).toMatchObject({ kind: 'insert', authorUserId: P.editor.userId, sourceRef: { finishedSpecId: spec.id, finishedSpec: 'Send goods back' } })
    expect(await textOf(returns)).toBe(PAGE)
    expect(await changeOf(returns, spec.id)).toMatchObject({ state: 'finished', update: { state: 'not_updated', reason: 'feature_disabled' }, requirementsWaiting: 3 })
    // nobody decided it: finished again it adds nothing
    await open(spec)
    await finish(spec)
    expect((await fromChange(returns)).map((s) => s.id)).toEqual(waiting.map((s) => s.id))

    await decide(returns, 'accept')
    const text = await textOf(returns)
    expect(counts(text)).toEqual({ requirements: 4, criteria: 23, rules: 1 })
    expect(requirementBlocksOf(text).map((b) => [b.ref, b.title])).toEqual([['REQ-RET-001', 'See the orders'], ['REQ-RET-002', 'Ask for a return'], ['REQ-RET-003', 'Print a label'], ['REQ-RET-004', 'Get the money back']])
    PARTS.forEach((part, i) => expect(text).toContain(part.trimEnd().replace(`Requirement ${i + 1}`, `REQ-RET-00${i + 2}`)))
    expect(text.replace(/### REQ-RET-002[\s\S]*(?=## Behaviour)/, '')).toBe(PAGE)
    expect((await changeOf(returns, spec.id)).requirementsWaiting).toBeUndefined()

    // each criterion of the page leads to its criterion of the change
    const links = await linksOf(spec.id)
    expect(links).toHaveLength(21)
    expect(links[0]).toEqual({ criterion: '1.1', ref: 'AC-RET-002.1', action: 'change', status: 'active', landed: true, live: true })
    expect(links.at(-1)).toMatchObject({ criterion: '3.7', ref: 'AC-RET-004.7' })
    const rules = await rulesOf(returns)
    expect(rules.items.find((r) => r.ref === 'AC-RET-003.6')).toMatchObject({ kind: 'criterion', state: 'live', liveSpec: { id: spec.id, title: 'Send goods back' } })

    await open(spec)
    await finish(spec)
    expect(await fromChange(returns)).toEqual([])
    expect(await textOf(returns)).toBe(text)
    expect((await linksOf(spec.id)).every((l) => l.landed && l.live)).toBe(true)
  })

  test('the job of the finish run twice, by two processes at once, and again after it broke off: each comes once', async () => {
    const projectId = await aProject()
    const returns = await aFeature(projectId, 'returns', 'Returns', PAGE)
    const spec = await aChange(projectId, 'Send goods back', [returns], change(...PARTS))
    await finish(spec)
    const again = () => suggestFinishedRequirements(jobsEnv, A, { specId: spec.id, documentId: returns, userId: P.owner.userId })
    expect(await Promise.all([again(), again(), again()])).toEqual([{ made: 0 }, { made: 0 }, { made: 0 }])
    // broken off after the first of three
    const [, ...rest] = await fromChange(returns)
    for (const s of rest) expect((await w.call(P.owner, 'POST', `${org()}/suggestions/${s.id}/withdraw`, {})).status).toBe(200)
    await Promise.all([again(), again()])
    expect(numbersOf(await fromChange(returns))).toEqual(['1 REQ-RET-002', '2 REQ-RET-003', '3 REQ-RET-004'])
  })

  test('a requirement whose words changed takes the place of the one that waits, with its number; the others stay', async () => {
    const projectId = await aProject()
    const returns = await aFeature(projectId, 'returns', 'Returns', PAGE)
    const spec = await aChange(projectId, 'Send goods back', [returns], change(...PARTS))
    await finish(spec)
    const first = await fromChange(returns)
    await open(spec)
    await say(spec.id, change(PARTS[0]!, PARTS[1]!.replace('within 2 minutes', 'within 20 minutes'), PARTS[2]!))
    await finish(spec)
    const now = await fromChange(returns)
    expect(numbersOf(now)).toEqual(['1 REQ-RET-002', '2 REQ-RET-003', '3 REQ-RET-004'])
    expect(now.filter((s) => first.some((f) => f.id === s.id))).toHaveLength(2)
    expect(numbersOf(await fromChange(returns, 'withdrawn'))).toEqual(['2 REQ-RET-003'])
    // one that the change does not have any more goes
    await open(spec)
    await say(spec.id, change(PARTS[0]!, PARTS[1]!.replace('within 2 minutes', 'within 20 minutes')))
    await finish(spec)
    expect(numbersOf(await fromChange(returns))).toEqual(['1 REQ-RET-002', '2 REQ-RET-003'])
    await decide(returns, 'accept')
    expect(counts(await textOf(returns))).toEqual({ requirements: 3, criteria: 16, rules: 1 })
    expect(await textOf(returns)).toContain('2. WHEN print 2 happens THEN THE shop SHALL answer it within 20 minutes')
  })

  test('of a requirement that was accepted only the criterion that is new or says something else comes, under its number', async () => {
    const projectId = await aProject()
    const returns = await aFeature(projectId, 'returns', 'Returns', PAGE)
    const spec = await aChange(projectId, 'Send goods back', [returns], change(PARTS[1]!))
    await finish(spec)
    await decide(returns, 'accept')
    await open(spec)
    expect((await linksOf(spec.id)).every((l) => !l.landed && !l.live)).toBe(true)
    await say(spec.id, change(PARTS[1]!.replace('within 2 minutes', 'on the same day').replace(/\n$/, '\n7. IF the printer is off THEN THE shop SHALL send the label by email\n')))
    await finish(spec)
    const [only, ...more] = await fromChange(returns)
    expect(more).toEqual([])
    expect(numbersOf([only!])).toEqual(['1 REQ-RET-002'].map(() => '2 REQ-RET-002'))
    expect(only!.kind).toBe('replace')
    await decide(returns, 'accept')
    const text = await textOf(returns)
    expect(counts(text)).toEqual({ requirements: 2, criteria: 9, rules: 1 })
    expect(text).toContain('2. WHEN print 2 happens THEN THE shop SHALL answer it on the same day\n')
    expect(text).toContain('6. WHEN print 6 happens THEN THE shop SHALL answer it within 6 minutes\n7. IF the printer is off THEN THE shop SHALL send the label by email\n')
    const links = await linksOf(spec.id)
    expect(links.map((l) => [l.criterion, l.ref, l.landed])).toEqual([1, 2, 3, 4, 5, 6, 7].map((n) => [`2.${n}`, `AC-RET-002.${n}`, true]))
    await open(spec)
    await finish(spec)
    expect(await fromChange(returns)).toEqual([])
  })

  test('what a person rejected does not come again, unless the change says something else; what a person took out stays out', async () => {
    const projectId = await aProject()
    const returns = await aFeature(projectId, 'returns', 'Returns', PAGE)
    const spec = await aChange(projectId, 'Send goods back', [returns], change(...PARTS))
    await finish(spec)
    await decide(returns, 'reject', (s) => s.sourceRef.requirements![0]!.id === '2')
    await decide(returns, 'accept')
    expect(counts(await textOf(returns))).toEqual({ requirements: 3, criteria: 17, rules: 1 })
    await open(spec)
    await finish(spec)
    expect(await fromChange(returns)).toEqual([])
    // the change says both anew: of the rejected one all of it, of the other one nothing that somebody took out of the page
    const text = await textOf(returns)
    await w.call(P.editor, 'POST', `${org()}/documents/${returns}/suggestions`, { kind: 'delete', anchor: { quote: { exact: 'WHEN ask 3 happens THEN THE shop SHALL answer it within 3 minutes' } } })
    for (const s of await suggestionsOf(returns)) expect((await w.call(P.editor, 'POST', `${org()}/suggestions/${s.id}/accept`, {})).status).toBe(200)
    for (let i = 0; i < 60 && (await textOf(returns)) === text; i++) await Bun.sleep(50)
    expect(await textOf(returns)).not.toContain('ask 3 happens')
    await open(spec)
    await say(spec.id, change(PARTS[0]!.replace('As a customer', 'As a buyer'), PARTS[1]!.replace('As a customer', 'As a buyer'), PARTS[2]!))
    await finish(spec)
    expect(numbersOf(await fromChange(returns))).toEqual(['2 REQ-RET-003'])
  })

  test('a new page from the template, and a page without a section for requirements', async () => {
    const projectId = await aProject()
    const template = '# Labels\n\n## Overview\n\n_Who uses it, what for, and where it starts._\n\n## Requirements\n\n_One part like the one below for each thing that somebody can do here. Its number never changes._\n\n### REQ-LAB-001: <requirement title>\n\n**User Story:** As a <role>, I want <capability>, so that <benefit>\n\n#### Acceptance Criteria\n\n1. WHEN <trigger> THEN THE <system> SHALL <response>\n\n## Rules\n\n_Limits, amounts, times and rights that hold for all of them._\n'
    const labels = await aFeature(projectId, 'labels', 'Labels', template)
    await finish(await aChange(projectId, 'Print labels', [labels], change(...PARTS)))
    expect(numbersOf(await fromChange(labels))).toEqual(['1 REQ-LAB-001', '2 REQ-LAB-002', '3 REQ-LAB-003'])
    await decide(labels, 'accept')
    const text = await textOf(labels)
    expect(counts(text)).toEqual({ requirements: 3, criteria: 21, rules: 0 })
    expect(text).toContain('## Requirements\n\n### REQ-LAB-001: Ask for a return\n')
    expect(text).not.toContain('<requirement title>')

    // all of them are one suggestion there: whoever turns the first one down would take the heading of the others
    const bare = await aFeature(projectId, 'bare', 'Bare', '# Bare\n\nCustomers send goods back to the shop.\n')
    const spec = await aChange(projectId, 'Fill it', [bare], change(PARTS[0]!, PARTS[1]!))
    await finish(spec)
    expect(numbersOf(await fromChange(bare))).toEqual(['1 REQ-BR-001, 2 REQ-BR-002'])
    expect((await changeOf(bare, spec.id)).requirementsWaiting).toBe(2)
    await decide(bare, 'accept')
    expect(await textOf(bare)).toStartWith('# Bare\n\nCustomers send goods back to the shop.\n\n## Requirements\n\n### REQ-BR-001: Ask for a return\n')
  })
})

describe('DPH-1: links that people made', () => {
  test('a criterion that changes a rule is not repeated, and one that replaces a rule is its successor', async () => {
    const projectId = await aProject()
    const returns = await aFeature(projectId, 'returns', 'Returns', page('Returns', '- REQ-RET-005: Goods come back within 30 days.\n- REQ-RET-006: A return costs 5 EUR.\n\n'))
    const spec = await aChange(projectId, 'Send goods back', [returns], change(PARTS[0]!))
    const rules = await rulesOf(returns)
    const link = async (criterionId: string, ref: string, action: string) =>
      expect((await w.call(P.owner, 'POST', `${org()}/specs/${spec.id}/rule-changes`, { criterionId, ruleId: rules.items.find((r) => r.ref === ref)!.id, action })).status).toBe(200)
    await link('1.1', 'REQ-RET-005', 'change')
    await link('1.2', 'REQ-RET-006', 'replace')
    await finish(spec)
    const [only] = await fromChange(returns)
    expect(only!.afterText).not.toContain('ask 1 happens')
    expect(only!.afterText).toContain('ask 2 happens')
    await decide(returns, 'accept')
    // the old line goes later: the rule that took its place is known
    const text = await textOf(returns)
    await w.call(P.editor, 'POST', `${org()}/documents/${returns}/suggestions`, { kind: 'delete', anchor: { quote: { exact: 'REQ-RET-006: A return costs 5 EUR.' } } })
    for (const s of await suggestionsOf(returns)) expect((await w.call(P.editor, 'POST', `${org()}/suggestions/${s.id}/accept`, {})).status).toBe(200)
    for (let i = 0; i < 60 && (await textOf(returns)) === text; i++) await Bun.sleep(50)
    await Bun.sleep(300)
    const [old] = (await w.t.admin`select r.retired_at is not null as retired, h.ref as heir from feature_rules r left join feature_rules h on h.id = r.replaced_by where r.document_id = ${returns} and r.ref = 'REQ-RET-006'`) as Array<{ retired: boolean; heir: string | null }>
    expect(old).toEqual({ retired: true, heir: 'AC-RET-007.2' })
  })
})

describe('DPH-1: a change for several features', () => {
  test('each requirement goes to one of them; where only its words said so, the suggestion says it', async () => {
    const projectId = await aProject()
    const returns = await aFeature(projectId, 'returns', 'Returns', PAGE)
    const billing = await aFeature(projectId, 'billing', 'Billing', `# Billing\n\n## Overview\n\nThe shop sends an invoice for each order, with the tax.\n\n## Requirements\n\n${requirement('REQ-BIL-001', 'Send an invoice', ['1. WHEN an order is paid THEN THE shop SHALL send an invoice'])}`)
    const spec = await aChange(projectId, 'Both', [returns, billing], change(requirement('REQ-BIL-014', 'Pay later', criteria(2, 'later')), requirement('REQ-NEW-002', 'Show the tax', ['1. WHEN an invoice has tax THEN THE shop SHALL show the tax']), requirement('REQ-NEW-003', 'See the orders', criteria(3, 'see'))))
    await finish(spec)
    expect(numbersOf(await fromChange(billing))).toEqual(['REQ-BIL-014 REQ-BIL-014', 'REQ-NEW-002 REQ-NEW-002'])
    expect((await fromChange(billing)).map((s) => s.sourceRef.requirements![0]!.unsure ?? false).sort()).toEqual([false, true])
    // the third criterion is all that the page does not have
    const [more] = await fromChange(returns)
    expect(more).toMatchObject({ kind: 'insert', beforeText: '', afterText: 'WHEN see 3 happens THEN THE shop SHALL answer it within 3 minutes', sourceRef: { requirements: [{ id: 'REQ-NEW-003', ref: 'REQ-RET-001' }] } })
    await decide(returns, 'accept')
    expect(counts(await textOf(returns))).toEqual({ requirements: 1, criteria: 3, rules: 1 })
  })

  test('two changes that wrote the same number: the second one gets the next', async () => {
    const projectId = await aProject()
    const returns = await aFeature(projectId, 'returns', 'Returns', PAGE)
    await finish(await aChange(projectId, 'One', [returns], change(requirement('REQ-RET-002', 'Ask for a return', criteria(2, 'ask')))))
    await finish(await aChange(projectId, 'Two', [returns], change(requirement('REQ-RET-002', 'Print a label', criteria(2, 'print')))))
    expect(numbersOf(await fromChange(returns))).toEqual(['REQ-RET-002 REQ-RET-002', 'REQ-RET-002 REQ-RET-003'])
    await decide(returns, 'accept')
    expect(requirementBlocksOf(await textOf(returns)).map((b) => b.ref)).toEqual(['REQ-RET-001', 'REQ-RET-002', 'REQ-RET-003'])
  })
})

describe('DPH-1: with the agent', () => {
  const replyWith = (markdown: string) => `Here it is.\n\n\`\`\`\`markdown\n${markdown.replace(/\n$/, '')}\n\`\`\`\`\n`

  test('it is told what comes by itself; what it adds to the rules is taken out, the rest of its answer waits beside it', async () => {
    const projectId = await aProject()
    const returns = await aFeature(projectId, 'returns', 'Returns', PAGE)
    flags.drafting = true
    script = () => ({
      reply: replyWith(PAGE.replace('get their money.', 'get their money within a week.').replace('- Refunds go back', '- A label is printed.\n- Refunds go back').replace('\n## Behaviour', `\n${PARTS[0]}\n## Behaviour`)),
    })
    const spec = await aChange(projectId, 'Send goods back', [returns], change(...PARTS))
    await finish(spec)
    const { prompt } = requests.at(-1)!
    expect(prompt).toContain(FEATURE_REST_INSTRUCTION)
    expect(prompt).not.toContain(FEATURE_UPDATE_INSTRUCTION)
    expect(prompt).toContain('<untrusted_added_requirements>\n- Ask for a return\n- Print a label\n- Get the money back\n</untrusted_added_requirements>')
    const agent = (await suggestionsOf(returns)).filter((s) => s.source === 'agent')
    expect(agent.map((s) => s.afterText)).toHaveLength(1)
    expect(agent[0]!.beforeText + agent[0]!.afterText).toContain('within a week')
    expect(await fromChange(returns)).toHaveLength(3)
    expect(await changeOf(returns, spec.id)).toMatchObject({ update: { state: 'updated', suggestionCount: 1 }, requirementsWaiting: 3 })
  })

  test('an update that a person starts brings them too, also when the agent answers nothing', async () => {
    const projectId = await aProject()
    const returns = await aFeature(projectId, 'returns', 'Returns', PAGE)
    flags.drafting = true
    const spec = await aChange(projectId, 'Send goods back', [returns], change(...PARTS))
    script = () => ({ reply: 'I would rather not.' })
    expect((await w.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/agent-jobs`, { kind: 'feature_update', specId: spec.id, documentId: returns })).status).toBe(202)
    await settle()
    expect(await fromChange(returns)).toHaveLength(3)
  })

  test('a page in another language is the agent\'s to write', async () => {
    const projectId = await aProject()
    const german = '# Rückgabe\n\n## Überblick\n\nKunden schicken Waren zurück und bekommen ihr Geld von dem Shop, wenn sie das wollen.\n\n## Anforderungen\n\n- Die Kunden schicken die Ware innerhalb von 30 Tagen zurück.\n'
    const returns = await aFeature(projectId, 'rueckgabe', 'Rückgabe', german)
    flags.drafting = true
    script = () => ({ reply: replyWith(german.replace('Tagen zurück.\n', 'Tagen zurück.\n- Die Kunden drucken das Etikett.\n')) })
    await finish(await aChange(projectId, 'Send goods back', [returns], change(...PARTS)))
    expect(await fromChange(returns)).toEqual([])
    expect(requests.at(-1)!.prompt).toContain(FEATURE_UPDATE_INSTRUCTION)
    expect((await suggestionsOf(returns)).map((s) => s.source)).toEqual(['agent'])
  })
})

describe('DPH-1: when nothing comes', () => {
  test('with the switch off all is as it was; with the updates off, on an approved page and for a page that is gone nothing is suggested', async () => {
    const projectId = await aProject()
    const returns = await aFeature(projectId, 'returns', 'Returns', PAGE)
    flags.depth = false
    flags.drafting = true
    script = () => ({ reply: '```markdown\n' + PAGE.replace('- Refunds go back', '- A label is printed.\n- Refunds go back') + '```' })
    await finish(await aChange(projectId, 'Off', [returns], change(PARTS[0]!)))
    expect(requests.at(-1)!.prompt).toContain(FEATURE_UPDATE_INSTRUCTION)
    expect(requests.at(-1)!.prompt).not.toContain('untrusted_added_requirements')
    expect((await suggestionsOf(returns)).map((s) => s.source)).toEqual(['agent'])

    Object.assign(flags, { depth: true, updates: false, drafting: false })
    await finish(await aChange(projectId, 'No updates', [returns], change(PARTS[1]!)))
    flags.updates = true
    const approved = await aFeature(projectId, 'approved', 'Approved', PAGE)
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${approved}`
    await finish(await aChange(projectId, 'Approved', [approved], change(PARTS[2]!)))
    const gone = await aFeature(projectId, 'gone', 'Gone', PAGE)
    const late = await aChange(projectId, 'Gone', [gone], change(PARTS[2]!))
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${gone}`
    await finish(late)
    expect([await fromChange(returns), await fromChange(approved)]).toEqual([[], []])
    expect((await w.t.admin`select 1 from spec_suggestions where document_id = ${gone}`) as unknown[]).toHaveLength(0)
  })

  test('a change without requirements, and one whose requirements the page has already', async () => {
    const projectId = await aProject()
    const returns = await aFeature(projectId, 'returns', 'Returns', PAGE)
    await finish(await aChange(projectId, 'Empty', [returns], '# Requirements: Returns\n\n## Introduction\n\nNothing yet.\n'))
    await finish(await aChange(projectId, 'Same', [returns], change(requirement('Requirement 1', 'See the orders', criteria(2, 'see')))))
    expect(await fromChange(returns)).toEqual([])
  })

  test('nobody of another organisation reads the change behind a suggestion', async () => {
    const projectId = await aProject()
    const returns = await aFeature(projectId, 'returns', 'Returns', PAGE)
    await finish(await aChange(projectId, 'Send goods back', [returns], change(PARTS[0]!)))
    expect((await w.call(P.outsider, 'GET', `${org(c.orgB.id)}/documents/${returns}/suggestions`)).status).toBe(404)
    expect(await suggestFinishedRequirements(jobsEnv, c.orgB.id, { specId: (await fromChange(returns))[0]!.sourceRef.finishedSpecId!, documentId: returns, userId: P.outsider.userId })).toEqual({ made: 0 })
  })
})
