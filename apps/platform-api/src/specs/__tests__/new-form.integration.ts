/**
 * DPH-1, "Bring this page to the new form" (new-form.ts, agent-jobs/kinds/requirement-form.ts), through the route, SAG-01's pipeline with a
 * fake runner, the collab service and the reader of a feature's rules:
 *
 * - the issue's scenario: a page with twelve rules of one line, half of the suggestions accepted, half rejected: each keeps its number, its
 *   evidence and what a person said of it, the rejected lines stay letter for letter, and asked again only those come;
 * - the page is changed by nobody but the person who accepts; an answer that lost a number is written in the rule's own words;
 * - a line that somebody changes, takes away or suggests on while the agent works is left alone; two that ask at once get one job;
 * - refusals: a viewer, somebody outside the project, another organisation, the switch off, a page that is approved, retired or deleted,
 *   one without such a rule, another field.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { AgentJob, FeatureRuleList, RequirementSourceList, SuggestionList, type Suggestion } from '@nexgile/platform-client'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { parseFeatureRules } from '@nexgile/spec-model/feature-rules'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import { shareAiConnection } from '../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../test/helpers/fake-runner-calls.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../audit/sink.ts'
import type { SpecsAgentConfig } from '../../config.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { createRunnerServices, type RunnerServices } from '../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../modules/runners/providers/fake.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { agentJobWaitsIdle, registerAgentJobJobs } from '../agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { configureAgentJobs, DISPATCH_JOB, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { startCollab, type CollabService } from '../collab/index.ts'
import { startFeatureRules } from '../feature-rules.ts'
import { codeSource, insertSources } from '../requirement-sources.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

const ENGINE_WS = 'engine-ws-form'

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
const flags = { depth: true }
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'outsider', Person>
const cfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 25, orgConcurrentJobs: 10, personJobsPerHour: 1000, mcpUrl: 'http://localhost:8080/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 180_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 60, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }

const requests: SpecAgentJobRequest[] = []
type Answer = Partial<SpecAgentJobResult> | null
let script: (req: SpecAgentJobRequest) => Answer | Promise<Answer> = () => null

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'nfo')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'viewer'] as const) {
    P[who] = await w.signIn(`nfo-${who}-${Date.now().toString(36)}@a.test`)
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
    setTimeout(async () => {
      const out = await script(req)
      if (out) runner.push('specs:agentJobFinished', [ENGINE_WS, { jobId: req.jobId, sessionId, ok: true, usage: { model: 'fake-model', inputTokens: 100, outputTokens: 50, costUsd: 0.001 }, ...out }])
    }, 5)
    return { sessionId }
  })
  runner.onCall('specs:cancelAgentJob', () => ({ stopped: true }))
  runners = createRunnerServices({ config: w.config, db: w.t.db, logger: w.deps.logger, metrics: w.deps.metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: new FakeRunnerProvider(), inProcess: false })
  const isOn = (key: string) => (key === 'specs.full_depth' ? flags.depth : key !== 'specs.agent_job_tools')
  jobsEnv = { ...agentJobsEnvOf(w.deps), config: cfg, flagEnabled: isOn, runnerCalls: runner.deps, runners, waitPollMs: 25, flagPollMs: 100 }
  configureAgentJobs(jobsEnv)
  stops = [startFeatureRules({ db: w.t.db, logger: w.deps.logger, now: () => w.clock.now, enabled: () => true })]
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
  expect(logs).not.toContain('paid order')
}, 60_000)

beforeEach(async () => {
  // the organisation may run a few workspaces at once, and each test that asks the agent needs one
  await w.t.admin`update workspaces set desired_state = 'stopped', state = 'stopped' where org_id = ${A}`
  flags.depth = true
  script = () => null
  w.clock.now += 3_601_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const owner = () => ({ userId: P.owner.userId, source: 'person' as const })
let keys = 0

async function aProject(): Promise<string> {
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner(), { name: 'Shop', key: `NF${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: 'DPH-1', visibility: 'private' })
      await putMember(tx, sctx, owner(), project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner(), project.id, P.viewer.userId, 'viewer')
      return project.id
    },
    { userId: P.owner.userId },
  )
}

const maker = () => (keys % 2 === 0 ? P.owner : P.editor)
async function aFeature(projectId: string, markdown: string, title = 'Orders'): Promise<string> {
  const res = await w.call(maker(), 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'feature', name: `orders-${++keys}`, title })
  expect(res.status).toBe(201)
  const { id } = res.body as { id: string }
  await w.t.admin`update spec_documents set markdown = ${markdown}, revision = revision + 1 where id = ${id}`
  return id
}

async function dispatch(): Promise<void> {
  await w.t.admin`update jobs set run_at = now() where kind = ${DISPATCH_JOB} and status in ('queued', 'failed')`
  for (const job of await queue.claim('nfo-test', [DISPATCH_JOB], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind: DISPATCH_JOB, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    await registry.get(DISPATCH_JOB)!.handler(job.payload, ctx)
    await queue.complete(job.id, 'nfo-test')
  }
  await agentJobWaitsIdle()
}

const ask = (projectId: string, documentId: string, who: Person = P.editor, more: Record<string, unknown> = {}, orgId = A) => w.call(who, 'POST', `${org(orgId)}/spec-projects/${projectId}/agent-jobs`, { kind: 'requirement_form', documentId, ...more })
/** Asks for the new form and answers the job as it ended. */
async function form(projectId: string, documentId: string, who: Person = P.editor): Promise<AgentJob> {
  const res = await ask(projectId, documentId, who)
  expect(res.status).toBe(202)
  const { id } = (res.body as { job: { id: string } }).job
  await dispatch()
  return AgentJob.parse(((await w.call(who, 'GET', `${org()}/agent-jobs/${id}`)).body as { job: unknown }).job)
}

/** What the agent was asked about, by the keys of its rules. */
const rulesIn = (prompt: string) => [...prompt.slice(prompt.indexOf('<untrusted_rules>')).matchAll(/^(R\d+)(?: \(a heading\))?(?: \(under ".*"\))?: (.*)$/gm)].map((m) => ({ rule: m[1]!, text: m[2]! }))
type Written = { title?: string; story?: string | null; criteria?: string[] } | null
/** An answer with a requirement for each rule; `of` says it in other words, or leaves it out. */
const answer = (prompt: string, of: (text: string) => Written = () => ({})) => {
  const requirements = rulesIn(prompt).flatMap(({ rule, text }) => {
    const written = of(text)
    return written ? [{ rule, title: `About ${text.replace(/\d+|[^\p{L} ]/gu, '').trim().split(/ +/).slice(1, 5).join(' ')}`, story: null, criteria: [`WHEN the time comes THEN THE shop SHALL see that ${text.replace(/^./, (l) => l.toLowerCase())}`], ...written }] : []
  })
  return { reply: `\`\`\`json\n${JSON.stringify({ requirements })}\n\`\`\`` }
}

const textOf = async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown
const suggestionsOf = async (documentId: string, status = 'pending'): Promise<Suggestion[]> => {
  const res = await w.call(P.owner, 'GET', `${org()}/documents/${documentId}/suggestions?status=all&limit=100`)
  expect(res.status).toBe(200)
  return SuggestionList.parse(res.body).items.filter((s) => s.status === status).sort((a, b) => (a.id < b.id ? -1 : 1))
}
async function decide(documentId: string, list: readonly Suggestion[], decision: 'accept' | 'reject'): Promise<void> {
  const before = await textOf(documentId)
  for (const s of list) expect((await w.call(P.editor, 'POST', `${org()}/suggestions/${s.id}/${decision}`, {})).status).toBe(200)
  if (decision === 'reject') return void (await Bun.sleep(400))
  for (let i = 0; i < 100 && (await textOf(documentId)) === before; i++) await Bun.sleep(50)
  await Bun.sleep(400)
}
const rulesOf = async (documentId: string) => {
  const res = await w.call(P.viewer, 'GET', `${org()}/documents/${documentId}/rules`)
  expect(res.status).toBe(200)
  return FeatureRuleList.parse(res.body).items
}

const THINGS = ['A paid order cannot be cancelled', 'A cart is kept for 30 days', 'An invoice is sent within 2 hours', 'A refund goes back to the card that paid', 'A gift card holds at most 500 euros', 'A parcel has one label', 'The stock is counted every night', 'A customer sees the last 12 orders', 'A price has two decimals', 'An address needs a postcode', 'A review is shown after a check', 'A coupon works once']
/** Twelve rules in three groups, every second one with a number. */
const line = (i: number) => `- ${i % 2 === 0 ? `REQ-ORD-${String(i + 1).padStart(3, '0')}: ` : ''}${THINGS[i]}`
const lines = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => line(from + i)).join('\n')
const TWELVE = `# Orders\n\n## Overview\n\nWhat customers do with their orders.\n\n## Requirements\n\n${lines(0, 5)}\n\n### Delivery\n\n${lines(5, 9)}\n\n## Behaviour and rules\n\n${lines(9, 12)}\n\n## Notes\n\nNothing else.\n`

async function evidence(projectId: string, documentId: string, ids: string[]): Promise<void> {
  const places = sourceAnchorsOf(await textOf(documentId), 'feature')
  const sources = ids.map((id, i) => ({
    anchor: places.find((a) => a.id === id)!,
    suggestionId: null,
    checked: codeSource({ repositoryId: null, repository: 'octo-org/shop', path: 'src/orders.ts', lineFrom: i + 1, lineTo: i + 1, commit: 'c'.repeat(40), blob: null, routine: null, part: null, text: `const rule${i} = true`, state: 'checked' as const, checkedAt: new Date(w.clock.now) }),
  }))
  const made = await w.t.db.withOrg(A, (tx) => insertSources(tx, { userId: P.editor.userId, source: 'person' }, { id: documentId, projectId }, sources, new Date(w.clock.now)), { userId: P.editor.userId })
  expect(made.every((m) => 'id' in m)).toBe(true)
}
const evidenceOf = async (documentId: string) =>
  RequirementSourceList.parse((await w.call(P.viewer, 'GET', `${org()}/documents/${documentId}/sources`)).body).items.map((s) => `${s.anchor} ${s.code?.lineFrom}${s.anchorGone ? ' gone' : ''}`).sort()

// ── the issue's scenario ────────────────────────────────────────────────────

describe('DPH-1: bring this page to the new form', () => {
  test('twelve rules: half accepted, half rejected; numbers, evidence and rows stay, and asked again only the rest comes', async () => {
    const projectId = await aProject()
    const orders = await aFeature(projectId, TWELVE)
    const before = await rulesOf(orders)
    expect(before).toHaveLength(12)
    await evidence(projectId, orders, ['REQ-ORD-001', 'REQ-ORD-003', 'REQ-ORD-005'])

    script = (req) => answer(req.prompt)
    const job = await form(projectId, orders)
    expect(job).toMatchObject({ kind: 'requirement_form', status: 'succeeded', suggestionCount: 12, skippedCount: 0, result: { kind: 'requirement_form', counts: { rules: 12, left: 0, more: 0 } } })
    // nothing changed yet, and each is a suggestion of the agent for the person who asked
    expect(await textOf(orders)).toBe(TWELVE)
    const waiting = await suggestionsOf(orders)
    expect(waiting).toHaveLength(12)
    for (const s of waiting) expect(s).toMatchObject({ source: 'agent', kind: 'replace', authorUserId: P.editor.userId, sourceRef: { agentRunId: job.id, model: 'fake-model' } })
    expect(waiting[0]!.beforeText).toBe('REQ-ORD-001: A paid order cannot be cancelled')
    expect(waiting[0]!.afterText).toContain('REQ-ORD-001: About')
    expect(waiting[1]!.afterText).toContain('REQ-ORD-012: About')

    // while they wait there is nothing to ask for
    const again = await ask(projectId, orders)
    expect([again.status, (again.body as { error: { details: { reason: string } } }).error.details.reason]).toEqual([422, 'form_waits'])

    const half = waiting.filter((_, i) => i % 4 < 2)
    await decide(orders, half, 'accept')
    await decide(orders, waiting.filter((s) => !half.includes(s)), 'reject')
    const text = await textOf(orders)
    const read = parseFeatureRules(text)
    expect(read.filter((r) => r.kind === undefined).map((r) => r.text)).toEqual(THINGS.filter((_, i) => i % 4 >= 2))
    expect(read.filter((r) => r.kind === 'requirement').map((r) => r.ref)).toEqual(['REQ-ORD-001', 'REQ-ORD-012', 'REQ-ORD-005', 'REQ-ORD-014', 'REQ-ORD-009', 'REQ-ORD-016'])
    for (const kept of [2, 3, 6, 7, 10, 11]) expect(text).toContain(`\n${line(kept)}\n`)
    expect(text).toEndWith('## Notes\n\nNothing else.\n')
    expect(text).toContain('\n\n### Delivery\n\n')

    // every rule from before is there, as itself or as the criterion that says it, with the code it rests on
    const after = await rulesOf(orders)
    for (const rule of before) {
      const now = after.find((r) => r.id === rule.id)
      expect(now?.text.toLowerCase()).toEndWith(rule.text.toLowerCase())
    }
    expect(await evidenceOf(orders)).toEqual(['AC-ORD-001.1 1', 'AC-ORD-005.1 3', 'REQ-ORD-003 2'])

    // once more: the rejected ones, and only these
    const second = await form(projectId, orders, P.owner)
    expect(second).toMatchObject({ status: 'succeeded', suggestionCount: 6, result: { counts: { rules: 6, left: 0, more: 0 } } })
    expect(rulesIn(requests.at(-1)!.prompt).map((r) => r.text)).toEqual(THINGS.filter((_, i) => i % 4 >= 2))
    await decide(orders, await suggestionsOf(orders), 'accept')
    const whole = parseFeatureRules(await textOf(orders))
    expect([whole.filter((r) => r.kind === undefined).length, whole.filter((r) => r.kind === 'criterion').length]).toEqual([0, 12])
    expect(await evidenceOf(orders)).toEqual(['AC-ORD-001.1 1', 'AC-ORD-003.1 2', 'AC-ORD-005.1 3'])
    const last = await rulesOf(orders)
    for (const rule of before) expect(last.some((r) => r.id === rule.id)).toBe(true)
    const none = await ask(projectId, orders)
    expect([none.status, (none.body as { error: { details: { reason: string } } }).error.details.reason]).toEqual([422, 'nothing_to_form'])
  })

  test('a heading that is a rule keeps its number and title; its short points become criteria that keep their rows', async () => {
    const projectId = await aProject()
    const page = '# Orders\n\n## Requirements\n\n### REQ-ORD-001: The clerk is told\n\nIt is told:\n\n- By email\n- In the app\n- REQ-ORD-002: Never twice a day\n\n### Prices\n\n- Prices\n  - have two decimals\n  - are never below zero\n'
    const orders = await aFeature(projectId, page)
    const before = await rulesOf(orders)
    script = (req) =>
      answer(req.prompt, (text) =>
        text === 'The clerk is told'
          ? { title: 'Something else', story: 'As a clerk, I want to be told, so that I can act.', criteria: ['WHEN an order changes THEN THE shop SHALL write the clerk an email', 'WHEN an order changes THEN THE shop SHALL show it to the clerk in the app'] }
          : text === 'Prices' ? { title: 'What a price looks like', criteria: ['THE shop SHALL give prices', 'THE shop SHALL write each price with two decimals', 'THE shop SHALL never take a price below zero'] } : {},
      )
    expect(await form(projectId, orders)).toMatchObject({ suggestionCount: 3, result: { counts: { rules: 3, left: 0, more: 0 } } })
    await decide(orders, await suggestionsOf(orders), 'accept')
    expect(await textOf(orders)).toBe(
      '# Orders\n\n## Requirements\n\n### REQ-ORD-001: The clerk is told\n\nIt is told:\n\n**User Story:** As a clerk, I want to be told, so that I can act.\n\n#### Acceptance Criteria\n\n1. WHEN an order changes THEN THE shop SHALL write the clerk an email\n2. WHEN an order changes THEN THE shop SHALL show it to the clerk in the app\n\n' +
        '### REQ-ORD-002: About twice a day\n\n#### Acceptance Criteria\n\n1. WHEN the time comes THEN THE shop SHALL see that never twice a day\n\n### Prices\n\n' +
        '#### REQ-ORD-003: What a price looks like\n\n##### Acceptance Criteria\n\n1. THE shop SHALL give prices\n2. THE shop SHALL write each price with two decimals\n3. THE shop SHALL never take a price below zero\n',
    )
    const after = new Map((await rulesOf(orders)).map((r) => [r.id, r]))
    expect(before.map((r) => [r.text, after.get(r.id)?.ref])).toEqual([
      ['The clerk is told', 'REQ-ORD-001'], ['By email', 'AC-ORD-001.1'], ['In the app', 'AC-ORD-001.2'], ['Never twice a day', 'AC-ORD-002.1'],
      ['Prices', 'AC-ORD-003.1'], ['have two decimals', 'AC-ORD-003.2'], ['are never below zero', 'AC-ORD-003.3'],
    ])
  })

  test('what the agent lost or made up does not reach the page', async () => {
    const projectId = await aProject()
    const orders = await aFeature(projectId, `# Orders\n\n## Requirements\n\n- ${THINGS[0]}\n- ${THINGS[1]}\n- ${THINGS[2]}\n- ${THINGS[3]}\n- With a table\n\n  | a | b |\n  |---|---|\n  | 1 | 2 |\n`)
    script = (req) =>
      answer(req.prompt, (text) =>
        text === THINGS[0] ? { criteria: ['WHEN an order is paid THEN THE shop SHALL let the customer cancel it'] }
          : text === THINGS[1] ? { criteria: ['WHEN a cart is left THEN THE shop SHALL keep it for 90 days\n## Purpose\n- x'] }
          : text === THINGS[2] ? { title: 'Within 7 hours' } : null,
      )
    // the third has a title with a number nobody wrote, the fourth has no answer, and the fifth holds a table
    expect(await form(projectId, orders)).toMatchObject({ suggestionCount: 2, skippedCount: 2, result: { counts: { rules: 2, left: 3, more: 0 } } })
    const made = await suggestionsOf(orders)
    expect(made.map((s) => s.afterText.split('\n').at(-1))).toEqual([THINGS[0]!, THINGS[1]!])
    await decide(orders, made, 'accept')
    expect(await textOf(orders)).toContain('| 1 | 2 |')
    expect((await textOf(orders)).match(/^## /gm)).toHaveLength(1)
  })

  test('an answer without requirements ends the job, and nothing is written', async () => {
    const projectId = await aProject()
    const orders = await aFeature(projectId, TWELVE)
    script = () => ({ reply: 'I would rather not.' })
    expect(await form(projectId, orders)).toMatchObject({ status: 'failed', errorCode: 'no_verdict', suggestionCount: 0 })
    script = (req) => answer(req.prompt, () => null)
    expect(await form(projectId, orders)).toMatchObject({ status: 'succeeded', suggestionCount: 0, skippedCount: 12, result: { counts: { rules: 0, left: 12, more: 0 } } })
    expect(await suggestionsOf(orders)).toEqual([])
    expect(await textOf(orders)).toBe(TWELVE)
  })
})

describe('DPH-1: somebody else is at the page', () => {
  test('a line that changed, went or waits in another suggestion while the agent wrote is left alone', async () => {
    const projectId = await aProject()
    const orders = await aFeature(projectId, `# Orders\n\n## Requirements\n\n${THINGS.slice(0, 5).map((t) => `- ${t}`).join('\n')}\n`)
    const suggest = async (kind: 'replace' | 'delete', exact: string, text?: string): Promise<string> => {
      const res = await w.call(P.owner, 'POST', `${org()}/documents/${orders}/suggestions`, { kind, anchor: { quote: { exact, prefix: '', suffix: '' } }, ...(text ? { text } : {}) })
      expect(res.status).toBe(201)
      return (res.body as { id: string }).id
    }
    let waits = ''
    script = async (req) => {
      const other = [await suggest('replace', '30 days', '60 days'), await suggest('delete', THINGS[3]!)]
      for (const id of other) expect((await w.call(P.editor, 'POST', `${org()}/suggestions/${id}/accept`, {})).status).toBe(200)
      waits = await suggest('replace', 'within 2 hours', 'at once')
      return answer(req.prompt)
    }
    expect(await form(projectId, orders)).toMatchObject({ suggestionCount: 2, skippedCount: 3, result: { counts: { rules: 2, left: 3, more: 0 } } })
    const mine = (await suggestionsOf(orders)).filter((s) => s.source === 'agent')
    expect(mine.map((s) => s.beforeText)).toEqual([THINGS[0]!, THINGS[4]!])
    // the other one is accepted first, then these: all of it holds
    expect((await w.call(P.editor, 'POST', `${org()}/suggestions/${waits}/accept`, {})).status).toBe(200)
    await decide(orders, mine, 'accept')
    expect(await textOf(orders)).toStartWith('# Orders\n\n## Requirements\n\n- A cart is kept for 60 days\n- An invoice is sent at once\n\n### REQ-ORD-001: About')
  })

  test('asked twice at once: one job; the other one hears that the agent is at it', async () => {
    const projectId = await aProject()
    const orders = await aFeature(projectId, TWELVE)
    const answers = await Promise.all([ask(projectId, orders), ask(projectId, orders, P.owner)])
    expect(answers.map((r) => r.status).sort()).toEqual([202, 409])
    script = (req) => answer(req.prompt)
    await dispatch()
    expect(await suggestionsOf(orders)).toHaveLength(12)
  })

  test('a page with 70 rules: 60 now, and the next ones when asked again, those that were rejected last', async () => {
    const projectId = await aProject()
    const orders = await aFeature(projectId, `# Orders\n\n## Requirements\n\n${Array.from({ length: 70 }, (_, i) => `- REQ-ORD-${String(i + 1).padStart(3, '0')}: ${THINGS[i % 12]} in shop ${i + 1}`).join('\n')}\n`)
    script = (req) => answer(req.prompt)
    expect(await form(projectId, orders)).toMatchObject({ suggestionCount: 60, result: { counts: { rules: 60, left: 0, more: 10 } } })
    const [first, ...rest] = await suggestionsOf(orders)
    await decide(orders, [first!], 'reject')
    expect(rest).toHaveLength(59)
    expect(await form(projectId, orders)).toMatchObject({ suggestionCount: 11, result: { counts: { rules: 11, left: 0, more: 0 } } })
    expect(await suggestionsOf(orders)).toHaveLength(70)
  })
})

describe('DPH-1: who may, and where not', () => {
  const reasonOf = (res: { body: unknown }) => {
    const { error } = res.body as { error: { code: string; details?: { reason?: string } } }
    return error.details?.reason ?? error.code
  }

  test('a viewer, somebody of another organisation, the switch, another field', async () => {
    const projectId = await aProject()
    const orders = await aFeature(projectId, TWELVE)
    expect((await ask(projectId, orders, P.viewer)).status).toBe(403)
    expect((await ask(projectId, orders, P.outsider)).status).toBe(404)
    expect((await ask(projectId, orders, P.outsider, {}, c.orgB.id)).status).toBe(404)
    for (const more of [{ instruction: 'Add ten more' }, { target: 'requirements' }, { specId: orders }]) expect((await ask(projectId, orders, P.editor, more)).status).toBe(400)
    expect((await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/agent-jobs`, { kind: 'requirement_form' })).status).toBe(422)
    flags.depth = false
    const off = await ask(projectId, orders)
    expect([off.status, reasonOf(off)]).toEqual([403, 'feature_disabled'])
    expect(await suggestionsOf(orders)).toEqual([])
  })

  test('a page that is approved, retired, deleted, of another project, or has no rule of one line', async () => {
    const projectId = await aProject()
    const [approved, retired, deleted, deep, empty, elsewhere] = [await aFeature(projectId, TWELVE), await aFeature(projectId, TWELVE), await aFeature(projectId, TWELVE), await aFeature(projectId, '# A\n\n## Requirements\n\n### REQ-AAA-001: Deep\n\n#### Acceptance Criteria\n\n1. WHEN a THEN b\n'), await aFeature(projectId, '# A\n\n## Requirements\n\n'), await aFeature(await aProject(), TWELVE)]
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${approved}`
    await w.t.admin`update spec_documents set retired_at = now() where id = ${retired}`
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${deleted}`
    const said = async (id: string) => {
      const res = await ask(projectId, id)
      return [res.status, reasonOf(res)]
    }
    expect(await said(approved)).toEqual([409, 'phase_approved'])
    expect(await said(retired)).toEqual([422, 'not_feature_document'])
    expect(await said(deleted)).toEqual([422, 'not_feature_document'])
    expect(await said(elsewhere)).toEqual([422, 'not_feature_document'])
    expect(await said(deep)).toEqual([422, 'nothing_to_form'])
    expect(await said(empty)).toEqual([422, 'nothing_to_form'])
  })

  test('deleted before the agent begins, or while it writes: the job ends, and nothing is written', async () => {
    const projectId = await aProject()
    const orders = await aFeature(projectId, TWELVE)
    const other = await aFeature(projectId, TWELVE)
    const gone = (id: string) => w.t.admin`update spec_documents set deleted_at = now() where id = ${id}`
    for (const [documentId, isWriting] of [[orders, false], [other, true]] as const) {
      script = async (req) => {
        await gone(documentId)
        return answer(req.prompt)
      }
      const res = await ask(projectId, documentId)
      expect(res.status).toBe(202)
      if (!isWriting) await gone(documentId)
      await dispatch()
      const [job] = (await w.t.admin`select status, error_code as code from agent_jobs where id = ${(res.body as { job: { id: string } }).job.id}`) as Array<{ status: string; code: string }>
      expect(job).toEqual({ status: 'failed', code: 'target_gone' })
      expect(await w.t.admin`select 1 from spec_suggestions where document_id = ${documentId}`).toHaveLength(0)
    }
  })
})
