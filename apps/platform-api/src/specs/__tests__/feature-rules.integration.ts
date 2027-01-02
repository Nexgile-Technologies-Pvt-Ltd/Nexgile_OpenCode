/**
 * IMP-3 on PostgreSQL: whether each rule of a feature is live, changing or retired, through the real routes, the
 * co-editing service, the spec's activity and the feature update with a scripted agent.
 *
 * - three states at once, and "what is live today" as the counts and the rules in the text say it;
 * - the finish: the update's prompt names the linked rules, an answer that changes another rule is put back, and the
 *   new words are live, with the finish's date, only after a person accepted the suggestion; a rule a finished spec
 *   removes is retired with its date, reason and spec; one it replaces points to the rule in its place; an update that
 *   finds nothing to change; a finish before the link;
 * - cancelling (every work item Canceled, the spec deleted) removes the marks; restoring brings them back;
 * - reopening a finished spec sets its rules back to in work, in the database and before the activity's job ran;
 * - two specs on one rule;
 * - the coding agent: the text of `read_spec_document` and `search_specs` and a work item's brief, read by a scripted
 *   agent that answers "what is the limit today?" from them; a reader with only a share of the document;
 * - a project that links nothing: no mark, no note, the prompts and answers of before IMP-3;
 * - a link that follows its criterion when the spec is renumbered, reworded or loses it;
 * - drafts: the prompt lists the rules, the answer's block becomes proposals a person accepts or dismisses;
 * - roles, another organisation, bad input, the limit, the kill switch;
 * - RUL-1: the ids and the evidence of the rules an update leaves alone, a new rule's number, a feature without ids.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createJobQueue, type JobQueue, type OrgTx } from '@nexgile/db'
import { FEATURE_RULE_LIMITS, FeatureRuleList, ProjectDocumentSummary, RequirementSourceList, Spec, SpecRuleChange, SpecRuleChangeList } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import { shareAiConnection } from '../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../test/helpers/fake-runner-calls.ts'
import { issueTestGrant } from '../../../test/helpers/oauth.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../audit/sink.ts'
import type { SpecsAgentConfig, SpecsCollabConfig } from '../../config.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../jobs/registry.ts'
import { createRunnerServices, type RunnerServices } from '../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../modules/runners/providers/fake.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../activity.ts'
import { agentJobWaitsIdle, registerAgentJobJobs } from '../agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { configureAgentJobs, DISPATCH_JOB, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { applyServerChange, startCollab, type CollabService } from '../collab/index.ts'
import { rulesForDrafting, startFeatureRules, syncProjectRules, type PromptRule } from '../feature-rules.ts'
import { FEATURE_FINISH_SUBSCRIBER, FEATURE_UPDATE_JOB, registerFeatureUpdateJobs, startFeatureUpdates, type FeatureUpdatesEnv } from '../feature-updates.ts'
import { codeSource, conclusionSource, insertSources } from '../requirement-sources.ts'
import { indexDocument } from '../search/indexer.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { cancelWorkItem, createWorkItem, updateWorkItem } from '../work-items/service.ts'

setDefaultTimeout(60_000)

const FINISH_JOB = specsActivityJobKind(FEATURE_FINISH_SUBSCRIBER)
const ENGINE_WS = 'engine-ws-rules'

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
let off: WorldApp
let collab: CollabService
let runners: RunnerServices
let runner: FakeRunnerCalls
let jobsEnv: AgentJobsEnv
let fenv: FeatureUpdatesEnv
let queue: JobQueue
let sctx: SpecsContext
let stops: Array<() => void> = []
let A = ''
const registry = new JobRegistry()
const flags = { rules: true, evidence: true }
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'outsider' | 'sharedOnly', Person>
const cfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 25, orgConcurrentJobs: 10, personJobsPerHour: 1000, mcpUrl: 'http://localhost:8080/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 180_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 60, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }

const requests: SpecAgentJobRequest[] = []
let script: (req: SpecAgentJobRequest) => Partial<SpecAgentJobResult> | null = () => null

const collabConfig = (base: SpecsCollabConfig): SpecsCollabConfig => ({ ...base, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 })

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'frl')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer', 'sharedOnly'] as const) {
    P[who] = await w.signIn(`frl-${who.toLowerCase()}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxSpecsPerProject: 1000, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  // the brief's section follows the switch of the app that was built last
  const killed = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.rule_states', { enabled: false }]])), logger: w.deps.logger })
  await killed.start()
  off = w.app({ deps: { flags: killed } })
  api = w.app()
  await shareAiConnection(api, P.owner, A)
  collab = await startCollab({ db: w.t.db, config: collabConfig(api.config.specsCollab), logger: w.deps.logger, authenticator: api.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry(), flags: w.deps.flags })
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
  runners = createRunnerServices({ config: { ...w.config, runners: { ...w.config.runners, maxWorkspaces: 100, maxRunning: 100, maxRunningRunners: 100 } }, db: w.t.db, logger: w.deps.logger, metrics: w.deps.metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: new FakeRunnerProvider(), inProcess: false })
  // specs.full_depth is off, as it is unless somebody turns it on: with it a finished spec is finished-requirements.integration.ts'
  jobsEnv = { ...agentJobsEnvOf(w.deps), config: cfg, flagEnabled: (key) => (key === 'specs.rule_states' ? flags.rules : key === 'specs.rule_evidence' ? flags.evidence : key !== 'specs.agent_job_tools' && key !== 'specs.agent_job_guesses' && key !== 'specs.full_depth'), runnerCalls: runner.deps, runners, waitPollMs: 25, flagPollMs: 100 }
  configureAgentJobs(jobsEnv)
  fenv = { db: w.t.db, logger: w.deps.logger, flagEnabled: (key) => (key === 'specs.rule_states' ? flags.rules : key !== 'specs.full_depth'), jobs: () => jobsEnv, now: () => w.clock.now }
  stops = [startFeatureUpdates(fenv), startFeatureRules({ db: w.t.db, logger: w.deps.logger, now: () => w.clock.now, enabled: () => flags.rules })]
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
  // the words of a rule or a reason are never in a log line, an audit event or an activity row
  const kept = ((await w.t.admin`select details::text as t from audit_events where action like 'specs.rule_change.%' union all select data::text from spec_activity where verb like 'specs.rule_change.%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const logs = [...(w?.lines ?? []), ...(api?.lines ?? [])].join('\n')
  await w?.close()
  expect(kept.length).toBeGreaterThan(0)
  for (const secret of ['100 euros', '500 euros', 'nobody pays by cheque']) {
    expect(kept).not.toContain(secret)
    expect(logs).not.toContain(secret)
  }
}, 60_000)

beforeEach(() => {
  flags.rules = true
  flags.evidence = true
  script = () => null
  // minutes, not hours: the fake runner's workspace of the project stays awake
  w.clock.now += 60_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const person = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const wctx = () => ({ audit: w.deps.auditSink, now: () => w.clock.now })
let keys = 0

async function aProject(): Promise<string> {
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, person(P.owner), { name: 'Shop', key: `FR${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: 'IMP-3', visibility: 'private' })
      for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, person(P.owner), project.id, P[who].userId, who)
      return project.id
    },
    { userId: P.owner.userId },
  )
}

/** The feature every test starts from: three requirements, two behaviours. */
const FEATURE = [
  '# Checkout',
  '',
  '## Overview',
  '',
  'Buyers pay for their cart.',
  '',
  '## Requirements',
  '',
  '- REQ-PAY-001 The system shall take card payments up to 100 euros.',
  '- REQ-PAY-002 The system shall send a receipt by email within 5 minutes.',
  '- REQ-PAY-003 The system shall take payments by cheque.',
  '',
  '## Behaviour and rules',
  '',
  '- A cart is kept for 7 days.',
  '- A refund goes back to the card it was paid with.',
  '',
].join('\n')

const REQUIREMENTS = (...criteria: string[]) =>
  ['# Requirements Document: Payments', '', '## Requirements', '', '### Requirement 1: Pay', '', '**User Story:** As a buyer, I want to pay, so that I get my order.', '', '#### Acceptance Criteria', '', ...criteria.map((t, i) => `${i + 1}. ${t}`), ''].join('\n')
const LIMIT_500 = 'WHEN a buyer pays by card THEN the system SHALL take payments up to 500 euros.'
const NO_CHEQUE = 'WHEN a buyer opens the checkout THEN the system SHALL offer no payment by cheque.'

async function write(documentId: string, markdown: string): Promise<void> {
  await applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'api'))
}
const textOfDocument = async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown

async function aFeature(projectId: string, markdown = FEATURE, name = 'checkout'): Promise<string> {
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'feature', name, title: 'Checkout' })
  expect(res.status).toBe(201)
  const { id } = ProjectDocumentSummary.parse(res.body)
  await write(id, markdown)
  return id
}

/** A Quick spec of the features (it finishes with its work items alone), its requirements document holding the criteria. */
async function aSpec(projectId: string, name: string, features: string[], criteria: string[]): Promise<{ id: string; slug: string; requirementsId: string }> {
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name, type: 'feature', features, flow: 'quick' })
  expect(res.status).toBe(201)
  const spec = Spec.parse(res.body)
  const [doc] = (await w.t.admin`select id from spec_documents where spec_id = ${spec.id} and kind = 'requirements'`) as Array<{ id: string }>
  await write(doc!.id, REQUIREMENTS(...criteria))
  return { id: spec.id, slug: spec.slug, requirementsId: doc!.id }
}

async function anItem(projectId: string, specId: string | null, status: 'backlog' | 'in_progress' | 'done' = 'backlog'): Promise<string> {
  return w.t.db.withOrg(A, async (tx) => (await createWorkItem(tx, wctx(), person(P.editor), projectId, { title: `Item ${++keys}`, specId, status })).id, { userId: P.editor.userId })
}
const setStatus = (itemId: string, status: 'done' | 'in_progress' | 'backlog') =>
  w.t.db.withOrg(A, (tx) => updateWorkItem(tx, wctx(), person(P.editor), itemId, { status }), { userId: P.editor.userId })
const cancel = (itemId: string) => w.t.db.withOrg(A, (tx) => cancelWorkItem(tx, wctx(), person(P.editor), itemId), { userId: P.editor.userId })

async function rules(documentId: string, who: Person = P.viewer): Promise<FeatureRuleList> {
  const res = await w.call(who, 'GET', `${org()}/documents/${documentId}/rules`)
  expect(res.status).toBe(200)
  return FeatureRuleList.parse(res.body)
}
const ruleOf = (list: FeatureRuleList, words: string) => list.items.find((r) => r.ref === words || r.text.includes(words))!

/** Comes back when `n` transactions of this database wait for a lock. */
async function waitingFor(n: number): Promise<void> {
  for (let i = 0; i < 400; i++) {
    const [row] = await w.t.admin<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`
    if (row!.n >= n) return
    await Bun.sleep(25)
  }
  throw new Error(`not ${n} transactions wait for a lock`)
}

async function changes(specId: string, who: Person = P.viewer): Promise<SpecRuleChangeList> {
  const res = await w.call(who, 'GET', `${org()}/specs/${specId}/rule-changes`)
  expect(res.status).toBe(200)
  return SpecRuleChangeList.parse(res.body)
}
const link = (specId: string, body: Record<string, unknown>, who: Person = P.editor): Promise<Answer> => w.call(who, 'POST', `${org()}/specs/${specId}/rule-changes`, body)
async function linked(specId: string, documentId: string, words: string, body: Record<string, unknown>): Promise<SpecRuleChange> {
  const res = await link(specId, { criterionId: '1.1', ruleId: ruleOf(await rules(documentId), words).id, action: 'change', ...body })
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return SpecRuleChange.parse(res.body)
}

async function run(kind: string): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const def = registry.get(kind)!
  const out: Array<Error | null> = []
  for (const job of await queue.claim('frl-test', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'frl-test')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'frl-test', err, err instanceof RetryJobAt ? { retryAt: err.retryAt } : undefined)
      out.push(err as Error)
    }
  }
  return out
}
const progress = async () => expect((await run(FINISH_JOB)).filter(Boolean)).toEqual([])
/** The finish's subscriber, the feature updates it queued, and the agent's answers. */
async function settle(): Promise<void> {
  await progress()
  await run(FEATURE_UPDATE_JOB)
  await run(DISPATCH_JOB)
  await agentJobWaitsIdle()
}

const reply = (markdown: string, after = '') => ({ reply: `Here it is.\n\n\`\`\`\`markdown\n${markdown.replace(/\n$/, '')}\n\`\`\`\`\n${after}` })
const suggestionsOf = async (documentId: string) =>
  (await w.t.admin`select id, before_text as before, after_text as after, status from spec_suggestions where document_id = ${documentId} order by created_at, id`) as Array<{ id: string; before: string; after: string; status: string }>
async function acceptAll(documentId: string): Promise<number> {
  const pending = (await suggestionsOf(documentId)).filter((s) => s.status === 'pending')
  for (const s of pending) {
    const res = await w.call(P.editor, 'POST', `${org()}/suggestions/${s.id}/accept`, {})
    expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  }
  return pending.length
}

/** Finishes the spec whose agent answers its feature with `markdown`, and accepts what it suggested. */
async function finishWith(itemId: string, documentId: string, markdown: string): Promise<void> {
  script = () => reply(markdown)
  await setStatus(itemId, 'done')
  await settle()
  await acceptAll(documentId)
}

// ── the coding agent ────────────────────────────────────────────────────────

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}

async function callAs(who: Person, name: 'read_spec_document' | 'search_specs' | 'get_work_item', args: Record<string, unknown>, app: WorldApp = api): Promise<{ out: any; text: string }> {
  const grant = await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
  const client = new Client({ name: 'Rules test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
  try {
    const r = (await client.callTool({ name, arguments: args })) as ToolResult
    if (r.isError) return { out: r.structuredContent, text: '' }
    const parsed = SPECS_MCP_TOOLS[name].output.safeParse(r.structuredContent)
    if (!parsed.success) throw new Error(`${name}'s answer does not pass its schema: ${parsed.error.message}`)
    return { out: r.structuredContent, text: r.content.map((x) => x.text ?? '').join('\n') }
  } finally {
    await client.close()
  }
}

/**
 * A scripted coding agent asked "What is the card limit today?". It reads one text and does what a careful reader of it
 * does: a line that names what holds today wins, a text said to be a plan is no answer for today, and else it takes
 * the first limit it finds.
 */
function limitToday(text: string): string | null {
  const today = /today "([^"]*euros[^"]*)"/.exec(text)
  if (today) return /up to (\d+) euros/.exec(today[1]!)?.[1] ?? null
  if (/not in the code yet/.test(text)) return null
  return /up to (\d+) euros/.exec(text)?.[1] ?? null
}

// ── RUL-1: ids and evidence through the feature update ──────────────────────

describe('RUL-1: the update after a finished spec', () => {
  const NUMBERED = FEATURE.replace('- A cart is kept', '- REQ-PAY-004: A cart is kept').replace('- A refund goes back', '- REQ-PAY-005: A refund goes back').replace(/(REQ-PAY-00[123]) /g, '$1: ')
  const lines = (text: string) => text.split('\n').filter((l) => l.startsWith('- '))

  /** A line of code as what each of these rules rests on. */
  async function evidence(projectId: string, documentId: string, ids: string[]): Promise<void> {
    const places = sourceAnchorsOf(await textOfDocument(documentId), 'feature')
    const sources = ids.map((id, i) => ({
      anchor: places.find((a) => a.id === id)!,
      suggestionId: null,
      checked: codeSource({ repositoryId: null, repository: 'octo-org/shop', path: 'src/pay.ts', lineFrom: i + 1, lineTo: i + 1, commit: 'c'.repeat(40), blob: null, routine: null, part: null, text: `const rule${i} = true`, state: 'checked' as const, checkedAt: new Date(w.clock.now) }),
    }))
    const made = await w.t.db.withOrg(A, (tx) => insertSources(tx, person(P.editor), { id: documentId, projectId }, sources, new Date(w.clock.now)), { userId: P.editor.userId })
    expect(made.every((m) => 'id' in m)).toBe(true)
  }
  const evidenceOf = async (documentId: string) =>
    RequirementSourceList.parse((await w.call(P.viewer, 'GET', `${org()}/documents/${documentId}/sources`)).body).items.map((s) => [s.anchor, s.anchorText, s.code?.lineFrom, s.anchorGone]).sort()

  test('lines it does not change keep their ids and evidence, whatever the agent made of the ids; a new rule gets the next number', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId, NUMBERED)
    await evidence(projectId, feature, ['REQ-PAY-001', 'REQ-PAY-002', 'REQ-PAY-004', 'REQ-PAY-005'])
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    const item = await anItem(projectId, spec.id, 'in_progress')
    // the agent drops one id, swaps two others, and makes one up for its new rule
    const answer = NUMBERED.replace('up to 100 euros', 'up to 500 euros')
      .replace('- REQ-PAY-002: The', '- The')
      .replace('REQ-PAY-005: A refund', 'REQ-PAY-004: A refund')
      .replace('REQ-PAY-004: A cart', 'REQ-PAY-005: A cart')
      .replace('by cheque.\n', 'by cheque.\n- REQ-PAY-077: The system shall ask for a second factor above 250 euros.\n')
    script = () => reply(answer)
    await setStatus(item, 'done')
    await settle()
    // the list of requirements only: the behaviour is as it was once its ids are back
    expect((await suggestionsOf(feature)).map((s) => s.after).join('\n')).not.toMatch(/cart|refund/)
    await acceptAll(feature)
    expect(lines(await textOfDocument(feature))).toEqual([
      '- REQ-PAY-001: The system shall take card payments up to 500 euros.',
      '- REQ-PAY-002: The system shall send a receipt by email within 5 minutes.',
      '- REQ-PAY-003: The system shall take payments by cheque.',
      '- REQ-PAY-006: The system shall ask for a second factor above 250 euros.',
      '- REQ-PAY-004: A cart is kept for 7 days.',
      '- REQ-PAY-005: A refund goes back to the card it was paid with.',
    ])
    expect(await evidenceOf(feature)).toEqual([
      ['REQ-PAY-001', 'The system shall take card payments up to 500 euros.', 1, false],
      ['REQ-PAY-002', 'The system shall send a receipt by email within 5 minutes.', 2, false],
      ['REQ-PAY-004', 'A cart is kept for 7 days.', 3, false],
      ['REQ-PAY-005', 'A refund goes back to the card it was paid with.', 4, false],
    ])
  })

  test('the rule in the place of one that the spec replaces gets a new id, also when the agent kept the old one', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId, NUMBERED)
    const spec = await aSpec(projectId, 'Wallets', [feature], ['WHEN a buyer pays without a card THEN the system SHALL take payments from a phone wallet.'])
    await linked(spec.id, feature, 'REQ-PAY-003', { action: 'replace' })
    const item = await anItem(projectId, spec.id, 'in_progress')
    // two lines nobody linked come back without their ids, and in other words
    await finishWith(item, feature, NUMBERED.replace('REQ-PAY-003: The system shall take payments by cheque.', 'REQ-PAY-003: The system shall take payments from a phone wallet.').replace('REQ-PAY-004: A cart is kept for 7 days', 'A cart is kept for 9 days'))
    expect(lines(await textOfDocument(feature)).slice(2, 4)).toEqual(['- REQ-PAY-006: The system shall take payments from a phone wallet.', '- REQ-PAY-004: A cart is kept for 7 days.'])
    expect(ruleOf(await rules(feature), 'REQ-PAY-003')).toMatchObject({ state: 'retired', retired: { spec: { slug: 'wallets' }, replacedBy: { ref: 'REQ-PAY-006' } } })
  })

  test('a feature whose rules have no ids is updated as before: none is given', async () => {
    const projectId = await aProject()
    const plain = FEATURE.replace(/REQ-PAY-00[123] /g, '')
    const feature = await aFeature(projectId, plain)
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    const item = await anItem(projectId, spec.id, 'in_progress')
    await finishWith(item, feature, plain.replace('up to 100 euros', 'up to 500 euros').replace('by cheque.\n', 'by cheque.\n- The system shall ask for a second factor.\n'))
    const text = await textOfDocument(feature)
    expect(text).not.toContain('REQ-')
    expect(lines(text)).toContain('- The system shall ask for a second factor.')
  })

  test('the switch off: the answer is taken with the ids it has', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId, NUMBERED)
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    const item = await anItem(projectId, spec.id, 'in_progress')
    flags.evidence = false
    await finishWith(item, feature, NUMBERED.replace('- REQ-PAY-002: The', '- The'))
    expect(lines(await textOfDocument(feature))).toContain('- The system shall send a receipt by email within 5 minutes.')
  })
})

// ── the acceptance criteria ─────────────────────────────────────────────────

describe('IMP-3: the state of each rule', () => {
  test('AC1: a live, a changing and a retired rule at once, each with what it needs; the live ones are the text as it holds', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const first = await rules(feature)
    // nothing linked: every line of the two sections is a live rule, in the text's order, and nothing else is one
    expect(first.items.map((r) => [r.ref, r.state, r.section])).toEqual([
      ['REQ-PAY-001', 'live', 'requirements'],
      ['REQ-PAY-002', 'live', 'requirements'],
      ['REQ-PAY-003', 'live', 'requirements'],
      [null, 'live', 'behaviour'],
      [null, 'live', 'behaviour'],
    ])
    expect(first.counts).toEqual({ live: 5, changing: 0, retired: 0 })

    const cheque = await aSpec(projectId, 'Drop cheques', [feature], [NO_CHEQUE])
    await linked(cheque.id, feature, 'REQ-PAY-003', { action: 'remove', reason: 'nobody pays by cheque' })
    const item = await anItem(projectId, cheque.id, 'in_progress')
    await finishWith(item, feature, FEATURE.replace('- REQ-PAY-003 The system shall take payments by cheque.\n', ''))
    const limit = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    await linked(limit.id, feature, 'REQ-PAY-001', {})

    const now = await rules(feature)
    expect(now.counts).toEqual({ live: 3, changing: 1, retired: 1 })
    expect(ruleOf(now, 'REQ-PAY-001')).toMatchObject({
      state: 'changing',
      inText: true,
      text: 'The system shall take card payments up to 100 euros.',
      changes: [{ spec: { id: limit.id, slug: 'raise-the-card-limit', title: 'Raise the card limit' }, state: 'planned', action: 'change', criterionId: '1.1', wording: LIMIT_500 }],
      retired: null,
    })
    expect(ruleOf(now, 'REQ-PAY-002')).toMatchObject({ state: 'live', inText: true, changes: [], liveSince: null })
    expect(ruleOf(now, 'REQ-PAY-003')).toMatchObject({ state: 'retired', inText: false, retired: { reason: 'nobody pays by cheque', spec: { slug: 'drop-cheques' }, replacedBy: null } })
    expect(ruleOf(now, 'REQ-PAY-003').retired!.at).toBe(new Date(w.clock.now).toISOString())
    // what is live today: the rules in the text, word for word
    const text = await textOfDocument(feature)
    for (const r of now.items.filter((i) => i.inText)) expect(text).toContain(r.text)
    expect(text).not.toContain('cheque')

    // its work items started: in work
    await anItem(projectId, limit.id, 'in_progress')
    expect(ruleOf(await rules(feature), 'REQ-PAY-001').changes[0]!.state).toBe('in_work')
    expect((await changes(limit.id)).state).toBe('in_work')
  })

  test('AC2: the finish names the linked rule to the agent, no other rule changes, and the new words are live with the date only after a person accepted them', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    const change = await linked(spec.id, feature, 'REQ-PAY-001', {})
    const item = await anItem(projectId, spec.id, 'in_progress')
    const before = requests.length
    // the agent changes the linked rule, and two others nobody linked
    const answer = FEATURE.replace('up to 100 euros', 'up to 500 euros').replace('within 5 minutes', 'within a day').replace('- A cart is kept for 7 days.\n', '')
    script = () => reply(answer)
    await setStatus(item, 'done')
    const finished = new Date(w.clock.now).toISOString()
    await settle()

    const prompt = requests[before]!.prompt
    expect(prompt).toContain('<untrusted_rule_changes>')
    expect(prompt).toContain('REQ-PAY-001')
    // one suggestion: the linked rule's; the others were put back
    const made = await suggestionsOf(feature)
    expect(made).toHaveLength(1)
    expect(`${made[0]!.before} -> ${made[0]!.after}`).toMatch(/100|500/)
    // the spec is finished, the feature still says 100: the rule still changes
    const waiting = ruleOf(await rules(feature), 'REQ-PAY-001')
    expect(waiting).toMatchObject({ state: 'changing', text: 'The system shall take card payments up to 100 euros.', changes: [{ state: 'finished' }], liveSince: null })
    expect((await changes(spec.id)).items[0]).toMatchObject({ id: change.id, landedAt: null })

    w.clock.now += 600_000
    expect(await acceptAll(feature)).toBe(1)
    const live = ruleOf(await rules(feature), 'REQ-PAY-001')
    // live since the spec was finished, not since the suggestion was accepted later
    expect(live).toMatchObject({ id: waiting.id, state: 'live', text: 'The system shall take card payments up to 500 euros.', changes: [], liveSince: finished, liveSpec: { slug: 'raise-the-card-limit' } })
    expect((await changes(spec.id)).items[0]!.landedAt).toBe(new Date(w.clock.now).toISOString())
    const text = await textOfDocument(feature)
    expect(text).toContain('within 5 minutes')
    expect(text).toContain('A cart is kept for 7 days.')
  })

  test('AC2: a rejected suggestion leaves the old words and the mark; the words written by hand later land it', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    await linked(spec.id, feature, 'REQ-PAY-001', {})
    const item = await anItem(projectId, spec.id, 'in_progress')
    script = () => reply(FEATURE.replace('up to 100 euros', 'up to 500 euros'))
    await setStatus(item, 'done')
    await settle()
    const [made] = await suggestionsOf(feature)
    expect((await w.call(P.editor, 'POST', `${org()}/suggestions/${made!.id}/reject`, {})).status).toBe(200)
    expect(ruleOf(await rules(feature), 'REQ-PAY-001')).toMatchObject({ state: 'changing', changes: [{ state: 'finished' }] })
    // a typing error put right is not the change
    await write(feature, FEATURE.replace('card payments up', 'card payments, up'))
    expect(ruleOf(await rules(feature), 'REQ-PAY-001')).toMatchObject({ state: 'changing' })
    await write(feature, FEATURE.replace('card payments up to 100 euros', 'payments by card up to 500 euros'))
    expect(ruleOf(await rules(feature), 'REQ-PAY-001')).toMatchObject({ state: 'live', liveSpec: { slug: 'raise-the-card-limit' } })
  })

  test('AC2: a replaced rule is retired and points to the one in its place, which is live since the finish', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Wallets', [feature], ['WHEN a buyer pays without a card THEN the system SHALL take payments from a phone wallet.'])
    await linked(spec.id, feature, 'REQ-PAY-003', { action: 'replace' })
    const item = await anItem(projectId, spec.id, 'in_progress')
    await finishWith(item, feature, FEATURE.replace('- REQ-PAY-003 The system shall take payments by cheque.', '- REQ-PAY-004 The system shall take payments from a phone wallet.'))
    const now = await rules(feature)
    expect(ruleOf(now, 'REQ-PAY-003')).toMatchObject({ state: 'retired', retired: { spec: { slug: 'wallets' }, replacedBy: { ref: 'REQ-PAY-004' } } })
    expect(ruleOf(now, 'REQ-PAY-004')).toMatchObject({ state: 'live', liveSpec: { slug: 'wallets' } })
    expect(ruleOf(now, 'REQ-PAY-004').liveSince).not.toBeNull()
  })

  test('AC2: an update that finds nothing to change (someone wrote the words before) makes the rule live since the finish', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], ['WHEN a buyer pays THEN the system SHALL allow a bigger sum by card.'])
    await linked(spec.id, feature, 'REQ-PAY-001', {})
    const item = await anItem(projectId, spec.id, 'in_progress')
    script = () => reply(FEATURE)
    await setStatus(item, 'done')
    await settle()
    expect(await suggestionsOf(feature)).toEqual([])
    expect(ruleOf(await rules(feature), 'REQ-PAY-001')).toMatchObject({ state: 'live', liveSpec: { slug: 'raise-the-card-limit' } })
  })

  test('#2487: the same, in the moment in which somebody writes the words of the spec into the feature: neither waits for the other for good', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    const link = await linked(spec.id, feature, 'REQ-PAY-001', {})
    const item = await anItem(projectId, spec.id, 'in_progress')
    script = () => reply(FEATURE)
    await setStatus(item, 'done')
    const begun: Array<Promise<unknown>> = []
    // somebody else has the change of the rule, which both write: the update is first in the queue for it, and both write the rule too
    await w.t.admin.begin(async (held) => {
      await held`select 1 from spec_rule_changes where id = ${link.id} for update`
      const written = async () => {
        await write(feature, FEATURE.replace('up to 100 euros', 'up to 500 euros'))
        await rules(feature)
      }
      for (const go of [settle, written]) {
        begun.push(go())
        await waitingFor(begun.length)
      }
    })
    await Promise.all(begun)
    expect(w.lines.filter((l) => l.includes('deadlock'))).toEqual([])
    expect(ruleOf(await rules(feature), 'REQ-PAY-001')).toMatchObject({ state: 'live', text: expect.stringContaining('500 euros'), changes: [] })
    expect((await changes(spec.id)).items.map((i) => i.landedAt)).toEqual([expect.any(String)])
  })

  test('#2487: two people who read the rules of the same features, one by their titles and one by their place: neither waits for the other for good', async () => {
    const projectId = await aProject()
    const [older, newer] = [await aFeature(projectId, FEATURE, 'zebra'), await aFeature(projectId, FEATURE, 'apple')]
    const spec = await aSpec(projectId, 'Raise the card limit', [older, newer], [LIMIT_500])
    // both pages are newer than their rules, and by its title the one that was made later comes first
    await w.t.admin`update spec_documents set title = name, rules_revision = 0 where id in (${older}, ${newer})`
    const inOrg = (work: (tx: OrgTx) => Promise<unknown>) => w.t.db.withOrg(A, work, { userId: P.editor.userId })
    const at = new Date(w.clock.now)
    const begun: Array<Promise<unknown>> = []
    await w.t.admin.begin(async (held) => {
      await held`select 1 from spec_documents where id = ${newer} for update`
      for (const go of [() => inOrg((tx) => rulesForDrafting(tx, spec.id, at, 50, { certainty: false })), () => inOrg((tx) => syncProjectRules(tx, projectId, at))]) {
        begun.push(go())
        await waitingFor(begun.length)
      }
    })
    const [read] = await Promise.all(begun)
    expect(w.lines.filter((l) => l.includes('deadlock'))).toEqual([])
    expect([...new Set((read as PromptRule[]).map((r) => r.feature))]).toEqual(['apple', 'zebra'])
  })

  test('a criterion linked after the finish: it waits while the suggestion waits, and is live at once when the feature says it', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    const item = await anItem(projectId, spec.id, 'in_progress')
    script = () => reply(FEATURE.replace('up to 100 euros', 'up to 500 euros'))
    await setStatus(item, 'done')
    await settle()
    await linked(spec.id, feature, 'REQ-PAY-001', {})
    expect(ruleOf(await rules(feature), 'REQ-PAY-001')).toMatchObject({ state: 'changing', changes: [{ state: 'finished' }] })
    expect(await acceptAll(feature)).toBe(1)
    expect(ruleOf(await rules(feature), 'REQ-PAY-001')).toMatchObject({ state: 'live', liveSpec: { slug: 'raise-the-card-limit' } })

    // the second rule of the same spec, linked when nothing waits any more
    const late = await linked(spec.id, feature, 'REQ-PAY-002', {})
    expect(late.landedAt).not.toBeNull()
    expect(ruleOf(await rules(feature), 'REQ-PAY-002')).toMatchObject({ state: 'live', liveSpec: { slug: 'raise-the-card-limit' } })
  })

  test('AC3: cancelling a spec removes its marks: every work item Canceled, or the spec deleted; restored, they are back', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    await linked(spec.id, feature, 'REQ-PAY-001', {})
    const items = [await anItem(projectId, spec.id, 'in_progress'), await anItem(projectId, spec.id)]
    expect((await rules(feature)).counts.changing).toBe(1)
    await cancel(items[0]!)
    // one of two: the spec goes on
    expect((await rules(feature)).counts.changing).toBe(1)
    await cancel(items[1]!)
    const canceled = await rules(feature)
    expect(canceled.counts).toEqual({ live: 5, changing: 0, retired: 0 })
    expect(ruleOf(canceled, 'REQ-PAY-001')).toMatchObject({ state: 'live', changes: [] })
    expect((await changes(spec.id)).state).toBe('canceled')
    // another item: planned again
    await anItem(projectId, spec.id)
    expect((await rules(feature)).counts.changing).toBe(1)

    expect((await w.call(P.admin, 'DELETE', `${org()}/specs/${spec.id}`)).status).toBe(204)
    expect((await rules(feature)).counts).toEqual({ live: 5, changing: 0, retired: 0 })
    expect((await w.call(P.viewer, 'GET', `${org()}/specs/${spec.id}/rule-changes`)).status).toBe(404)
    expect((await w.call(P.admin, 'POST', `${org()}/specs/${spec.id}/restore`)).status).toBe(200)
    expect((await rules(feature)).counts.changing).toBe(1)
  })

  test('AC4: reopening a finished spec sets its rules back to in work, its live and its retired one, at once and after the job; finished again they land again', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Payments', [feature], [LIMIT_500, NO_CHEQUE])
    await linked(spec.id, feature, 'REQ-PAY-001', {})
    await linked(spec.id, feature, 'REQ-PAY-003', { criterionId: '1.2', action: 'remove', reason: 'nobody pays by cheque' })
    const item = await anItem(projectId, spec.id, 'in_progress')
    const after = FEATURE.replace('up to 100 euros', 'up to 500 euros').replace('- REQ-PAY-003 The system shall take payments by cheque.\n', '')
    await finishWith(item, feature, after)
    const done = await rules(feature)
    expect(ruleOf(done, 'REQ-PAY-001').state).toBe('live')
    expect(ruleOf(done, 'REQ-PAY-003').state).toBe('retired')

    await setStatus(item, 'in_progress')
    const check = async () => {
      const now = await rules(feature)
      expect(ruleOf(now, 'REQ-PAY-001')).toMatchObject({ state: 'changing', liveSince: null, liveSpec: null, changes: [{ state: 'in_work' }] })
      expect(ruleOf(now, 'REQ-PAY-003')).toMatchObject({ state: 'changing', retired: null, changes: [{ state: 'in_work', action: 'remove' }] })
    }
    // the activity's job did not run yet
    await check()
    await progress()
    await check()
    expect((await changes(spec.id)).items.map((i) => i.landedAt)).toEqual([null, null])

    w.clock.now += 60_000
    script = () => reply(after)
    await setStatus(item, 'done')
    const again = new Date(w.clock.now).toISOString()
    await settle()
    const last = await rules(feature)
    expect(ruleOf(last, 'REQ-PAY-001')).toMatchObject({ state: 'live', liveSince: again })
    expect(ruleOf(last, 'REQ-PAY-003').state).toBe('retired')
  })

  test('two specs on one rule: both show; the first to finish gives it its words and the other still changes it', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const a = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    const b = await aSpec(projectId, 'Cards for business', [feature], ['WHEN a company pays by card THEN the system SHALL take payments up to 9000 euros.'])
    await linked(a.id, feature, 'REQ-PAY-001', {})
    await linked(b.id, feature, 'REQ-PAY-001', {})
    const item = await anItem(projectId, a.id, 'in_progress')
    await anItem(projectId, b.id)
    expect(ruleOf(await rules(feature), 'REQ-PAY-001').changes.map((x) => [x.spec.slug, x.state])).toEqual([
      ['raise-the-card-limit', 'in_work'],
      ['cards-for-business', 'planned'],
    ])
    await finishWith(item, feature, FEATURE.replace('up to 100 euros', 'up to 500 euros'))
    const now = ruleOf(await rules(feature), 'REQ-PAY-001')
    expect(now).toMatchObject({ state: 'changing', text: 'The system shall take card payments up to 500 euros.', liveSpec: { slug: 'raise-the-card-limit' } })
    expect(now.changes.map((x) => x.spec.slug)).toEqual(['cards-for-business'])
  })
})

describe('AC5: what the coding agent is told', () => {
  test('asked for the limit today, it answers the live one from the feature, the planned spec, a search and the brief', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    const bare = await callAs(P.viewer, 'read_spec_document', { document: spec.requirementsId })
    // without a link the plan reads like a fact: the agent answers the planned limit
    expect(bare.out.ruleStates).toBeUndefined()
    expect(limitToday(bare.text)).toBe('500')

    await linked(spec.id, feature, 'REQ-PAY-001', {})
    const requirements = await callAs(P.viewer, 'read_spec_document', { document: spec.requirementsId })
    expect(requirements.out.ruleStates).toMatchObject({ spec: { slug: 'raise-the-card-limit', state: 'planned' }, total: 1, rules: [{ documentId: feature, ref: 'REQ-PAY-001', state: 'planned', action: 'change', criterionId: '1.1' }] })
    expect(requirements.out.markdown).toBe(await textOfDocument(spec.requirementsId))
    expect(limitToday(requirements.text)).toBe('100')
    const doc = await callAs(P.viewer, 'read_spec_document', { document: feature })
    expect(doc.out.ruleStates).toMatchObject({ spec: null, rules: [{ spec: 'raise-the-card-limit', wording: LIMIT_500 }] })
    expect(limitToday(doc.text)).toBe('100')
    // a later page of the same document does not say it again
    expect((await callAs(P.viewer, 'read_spec_document', { document: feature, offset: 10 })).out.ruleStates).toBeUndefined()

    const [project] = (await w.t.admin`select key from spec_projects where id = ${projectId}`) as Array<{ key: string }>
    await reindex(spec.requirementsId, feature)
    const found = await callAs(P.viewer, 'search_specs', { query: 'euros', project: project!.key, type: 'document' })
    const states = Object.fromEntries(found.out.results.map((r: { documentId: string; specState?: string }) => [r.documentId, r.specState ?? null]))
    expect(states).toEqual({ [spec.requirementsId]: 'planned', [feature]: null })
    for (const line of found.text.split('\n')) if (line.includes('500 euros')) expect(limitToday(line)).toBeNull()

    const itemId = await anItem(projectId, spec.id)
    const [{ number }] = (await w.t.admin`select number from work_items where id = ${itemId}`) as [{ number: number }]
    const item = await w.call(P.viewer, 'GET', `${org()}/work-items/${project!.key}-${number}?include=brief`)
    expect(item.status).toBe(200)
    expect(item.body.brief).toContain('## Rules this spec changes')
    expect(limitToday(item.body.brief.slice(item.body.brief.indexOf('## Rules this spec changes')))).toBe('100')

    // finished and accepted: today's limit is the new one, and no text says otherwise
    await setStatus(itemId, 'in_progress')
    await finishWith(itemId, feature, FEATURE.replace('up to 100 euros', 'up to 500 euros'))
    for (const document of [feature, spec.requirementsId]) {
      const read = await callAs(P.viewer, 'read_spec_document', { document })
      expect(read.out.ruleStates).toBeUndefined()
      expect(limitToday(read.text)).toBe('500')
    }
  })

  test('someone who may read the feature through a share alone gets neither its rules nor the words of the spec', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    await linked(spec.id, feature, 'REQ-PAY-001', {})
    const shared = await w.call(P.owner, 'PUT', `${org()}/documents/${feature}/shares/${P.sharedOnly.userId}`, { role: 'viewer' })
    expect(shared.status).toBeLessThan(300)
    const read = await callAs(P.sharedOnly, 'read_spec_document', { document: feature })
    expect(read.out).toMatchObject({ code: 'not_found' })
    expect(JSON.stringify(read)).not.toContain('500 euros')
    expect((await w.call(P.sharedOnly, 'GET', `${org()}/documents/${feature}/rules`)).status).toBe(404)
  })
})

/** Reads the documents into the search index as the job after a revision does. */
async function reindex(...documentIds: string[]): Promise<void> {
  for (const id of documentIds) await w.t.db.withOrg(A, (tx) => indexDocument(tx, id), { userId: P.owner.userId })
}

describe('AC6: a project that links nothing', () => {
  test('no mark, no note, no section in a prompt or a brief, and a finish works as before', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    const item = await anItem(projectId, spec.id, 'in_progress')
    const list = await rules(feature)
    expect(list.items.every((r) => r.state === 'live' && r.changes.length === 0 && r.retired === null)).toBe(true)
    expect(await changes(spec.id)).toMatchObject({ state: 'in_work', items: [] })
    const before = requests.length
    script = () => reply(FEATURE.replace('up to 100 euros', 'up to 500 euros').replace('within 5 minutes', 'within a day'))
    await setStatus(item, 'done')
    await settle()
    expect(requests[before]!.prompt).not.toContain('untrusted_rule_changes')
    // every rule may change, as before
    expect(await acceptAll(feature)).toBeGreaterThan(0)
    const now = await rules(feature)
    expect(ruleOf(now, 'REQ-PAY-002').text).toContain('within a day')
    expect(now.counts).toEqual({ live: 5, changing: 0, retired: 0 })
    expect(ruleOf(now, 'REQ-PAY-001')).toMatchObject({ text: expect.stringContaining('500 euros'), liveSince: null })
    // an empty feature, and one without the two sections, have no rules and no error
    const empty = await aFeature(projectId, '# Search\n\nWords.\n', 'search')
    expect(await rules(empty)).toMatchObject({ items: [], counts: { live: 0, changing: 0, retired: 0 } })
  })

  test('a line deleted by hand is gone without a word and the same rule when it comes back; a purged row after 30 days', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const rule = ruleOf(await rules(feature), 'A cart is kept')
    const without = FEATURE.replace('- A cart is kept for 7 days.\n', '')
    await write(feature, without)
    expect((await rules(feature)).counts).toEqual({ live: 4, changing: 0, retired: 0 })
    await write(feature, FEATURE)
    expect(ruleOf(await rules(feature), 'A cart is kept').id).toBe(rule.id)
    await write(feature, without)
    await rules(feature)
    await w.t.admin`update feature_rules set gone_at = gone_at - interval '31 days' where id = ${rule.id}`
    await write(feature, `${without}\nMore.\n`)
    await rules(feature)
    expect(await w.t.admin`select id from feature_rules where id = ${rule.id}`).toHaveLength(0)
  })
})

describe('the drafting agent proposes links', () => {
  const block = (...lines: Array<Record<string, unknown>>) => `\n\`\`\`rule-changes\n${lines.map((l) => JSON.stringify(l)).join('\n')}\n\`\`\`\n`
  const draft = (specId: string, projectId: string) => w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/agent-jobs`, { kind: 'draft', target: 'requirements', specId })

  test('the prompt lists the rules of today; the answer makes proposals that count for nothing until a person accepts them', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], ['WHEN x THEN the system SHALL y.'])
    const before = requests.length
    script = () => reply(REQUIREMENTS(LIMIT_500, NO_CHEQUE), block({ criterion: '1.1', rule: 1, action: 'change' }, { criterion: '1.2', rule: 3, action: 'remove', reason: 'nobody pays by cheque' }, { criterion: '7.7', rule: 2, action: 'change' }, { criterion: '1.1', rule: 99, action: 'change' }))
    expect((await draft(spec.id, projectId)).status).toBe(202)
    await run(DISPATCH_JOB)
    await agentJobWaitsIdle()
    const prompt = requests[before]!.prompt
    expect(prompt).not.toContain('uncertain')
    expect(prompt).toContain('<untrusted_feature_rules>')
    expect(prompt).toContain('take card payments up to 100 euros')
    // a criterion the document does not have and a rule the prompt did not list are left out
    const listed = await changes(spec.id)
    expect(listed.items.map((i) => [i.criterionId, i.action, i.status, i.source, i.rule.ref])).toEqual([
      ['1.1', 'change', 'proposed', 'agent', 'REQ-PAY-001'],
      ['1.2', 'remove', 'proposed', 'agent', 'REQ-PAY-003'],
    ])
    // the draft is still a suggestion: each proposal says the words it was made for, not those of the text's own 1.1
    expect(listed.items.map((i) => i.wording)).toEqual([LIMIT_500, NO_CHEQUE])
    expect((await rules(feature)).counts.changing).toBe(0)
    expect((await callAs(P.viewer, 'read_spec_document', { document: feature })).out.ruleStates).toBeUndefined()

    const accepted = await w.call(P.editor, 'PATCH', `${org()}/specs/${spec.id}/rule-changes/${listed.items[0]!.id}`, { status: 'active' })
    expect(SpecRuleChange.parse(accepted.body)).toMatchObject({ status: 'active', source: 'agent' })
    // accepted before the suggestion with its criterion: it keeps the draft's words, in the feature too, also after another change of the text
    const said = async () => [(await changes(spec.id)).items.find((i) => i.criterionId === '1.1')!.wording, ruleOf(await rules(feature), 'take card payments').changes.map((c) => c.wording)]
    expect(await said()).toEqual([LIMIT_500, [LIMIT_500]])
    const documentId = ((await w.t.admin`select id from spec_documents where spec_id = ${spec.id} and kind = 'requirements'`) as Array<{ id: string }>)[0]!.id
    await write(documentId, `${await textOfDocument(documentId)}\nA word more.\n`)
    expect(await said()).toEqual([LIMIT_500, [LIMIT_500]])
    // the criterion comes, with a word that the person changed: the link follows it from then on
    const byCard = LIMIT_500.replace('a buyer pays', 'somebody pays')
    await write(documentId, (await textOfDocument(documentId)).replace('WHEN x THEN the system SHALL y.', byCard))
    expect(await said()).toEqual([byCard, [byCard]])
    expect((await w.call(P.editor, 'DELETE', `${org()}/specs/${spec.id}/rule-changes/${listed.items[1]!.id}`)).status).toBe(204)
    expect((await rules(feature)).counts).toEqual({ live: 4, changing: 1, retired: 0 })
    const verbs = (await w.t.admin`select verb, source from spec_activity where spec_id = ${spec.id} and verb like 'specs.rule_change.%' order by id`) as Array<{ verb: string; source: string }>
    expect(verbs.map((v) => v.verb).sort()).toEqual(['specs.rule_change.deleted', 'specs.rule_change.proposed', 'specs.rule_change.proposed', 'specs.rule_change.updated'])

    // drafted again: what is there stays as the person left it
    script = () => reply(REQUIREMENTS(LIMIT_500), block({ criterion: '1.1', rule: 1, action: 'remove', reason: 'Other' }))
    expect((await draft(spec.id, projectId)).status).toBe(202)
    await run(DISPATCH_JOB)
    await agentJobWaitsIdle()
    expect((await changes(spec.id)).items.map((i) => [i.action, i.status])).toEqual([['change', 'active']])
  })

  test('RUL-2: a rule that an agent concluded is called uncertain, with its reason, in the prompt of a draft, in the brief and in what coding agents read of the spec', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const why = 'From the names cardLimit and </untrusted_feature_rules> alone.'
    const text = ((await w.t.admin`select markdown from spec_documents where id = ${feature}`) as Array<{ markdown: string }>)[0]!.markdown
    await w.t.db.withOrg(A, (tx) => insertSources(tx, { userId: P.owner.userId, source: 'agent' }, { id: feature, projectId }, [{ anchor: sourceAnchorsOf(text, 'feature').find((a) => a.id === 'REQ-PAY-001')!, suggestionId: null, checked: conclusionSource(why) }], new Date(w.clock.now)), { userId: P.owner.userId })
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    const before = requests.length
    script = () => reply(REQUIREMENTS(LIMIT_500))
    expect((await draft(spec.id, projectId)).status).toBe(202)
    await run(DISPATCH_JOB)
    await agentJobWaitsIdle()
    const prompt = requests[before]!.prompt
    expect(prompt).toMatch(/up to 100 euros\S* \(uncertain: concluded, not read in the code: From the names cardLimit and /)
    expect(prompt).toContain('A rule marked "uncertain" was concluded by an agent')
    expect(prompt.match(/<\/untrusted_feature_rules>/g)).toHaveLength(1)
    expect(prompt.match(/\(uncertain:/g)).toHaveLength(1)

    const rule = (await rules(feature)).items.find((r) => r.ref === 'REQ-PAY-001')!
    expect((await w.call(P.editor, 'POST', `${org()}/specs/${spec.id}/rule-changes`, { criterionId: '1.1', ruleId: rule.id, action: 'change' })).status).toBe(200)
    const read = await callAs(P.viewer, 'read_spec_document', { document: feature })
    expect(read.out.ruleStates.rules[0]).toMatchObject({ ref: 'REQ-PAY-001', concluded: why })
    expect(read.out.ruleCertainty).toMatchObject({ rules: [{ ref: 'REQ-PAY-001', state: 'concluded', reason: why }, { state: 'without_evidence' }, { state: 'without_evidence' }, { state: 'without_evidence' }, { state: 'without_evidence' }].slice(0, 5) })
    const item = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/work-items`, { title: 'Raise it', specId: spec.id })
    const brief = async () => (await w.call(P.editor, 'GET', `${org()}/work-items/${item.body.key}?include=brief`)).body.brief as string
    expect(await brief()).toContain('(uncertain: concluded, not read in the code:')
    // confirmed by a person, it is a fact like any other
    expect((await w.call(P.editor, 'PUT', `${org()}/documents/${feature}/rules/${rule.id}/confirmation`, { text: rule.text })).status).toBe(200)
    expect(await brief()).toContain('## Rules this spec changes')
    expect(await brief()).not.toContain('uncertain')
  })

  test('with specs.rule_states off: no rules in the prompt, a block in the answer is ignored; a spec without features gets no section', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    const alone = await aSpec(projectId, 'No features', [], [LIMIT_500])
    script = () => reply(REQUIREMENTS(LIMIT_500), block({ criterion: '1.1', rule: 1, action: 'change' }))
    let before = requests.length
    expect((await draft(alone.id, projectId)).status).toBe(202)
    await run(DISPATCH_JOB)
    await agentJobWaitsIdle()
    expect(requests[before]!.prompt).not.toContain('untrusted_feature_rules')
    flags.rules = false
    before = requests.length
    expect((await draft(spec.id, projectId)).status).toBe(202)
    await run(DISPATCH_JOB)
    await agentJobWaitsIdle()
    expect(requests[before]!.prompt).not.toContain('untrusted_feature_rules')
    expect(await w.t.admin`select id from spec_rule_changes where spec_id in (${spec.id}, ${alone.id})`).toHaveLength(0)
  })
})

describe('links: who, what and how many', () => {
  test('editors link, change and take away; commenters and viewers read; another organisation and signed out find nothing', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    const body = { criterionId: '1.1', ruleId: ruleOf(await rules(feature), 'REQ-PAY-001').id, action: 'change' }
    for (const [who, status] of [
      [P.commenter, 403],
      [P.viewer, 403],
      [P.outsider, 404],
    ] as const) {
      expect((await link(spec.id, body, who)).status).toBe(status)
    }
    expect((await w.call(null, 'GET', `${org()}/documents/${feature}/rules`)).status).toBe(401)
    expect((await w.call(P.outsider, 'GET', `${org()}/documents/${feature}/rules`)).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', `${org(c.orgB.id)}/documents/${feature}/rules`)).status).toBe(404)
    const made = SpecRuleChange.parse((await link(spec.id, body)).body)
    expect(made).toMatchObject({ status: 'active', source: 'person', createdBy: P.editor.userId, reason: null })
    // the same pair again, from a double click or a second tab, is the same link
    expect(SpecRuleChange.parse((await link(spec.id, body)).body).id).toBe(made.id)
    const both = await Promise.all([link(spec.id, { ...body, criterionId: '1.1', ruleId: ruleOf(await rules(feature), 'REQ-PAY-002').id }), link(spec.id, { ...body, criterionId: '1.1', ruleId: ruleOf(await rules(feature), 'REQ-PAY-002').id })])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    expect(both[0]!.body.id).toBe(both[1]!.body.id)
    expect((await changes(spec.id)).items).toHaveLength(2)

    const at = `${org()}/specs/${spec.id}/rule-changes/${made.id}`
    expect((await w.call(P.viewer, 'PATCH', at, { action: 'replace' })).status).toBe(403)
    expect((await w.call(P.editor, 'PATCH', at, { action: 'remove' })).status).toBe(400)
    expect(SpecRuleChange.parse((await w.call(P.editor, 'PATCH', at, { action: 'remove', reason: 'Ünneeded 🧾 不要' })).body)).toMatchObject({ action: 'remove', reason: 'Ünneeded 🧾 不要' })
    expect((await w.call(P.viewer, 'DELETE', at)).status).toBe(403)
    expect((await w.call(P.editor, 'DELETE', at)).status).toBe(204)
    expect((await w.call(P.editor, 'DELETE', at)).status).toBe(404)

    // linked again with something else, the link says that: the page answers "linked", so nothing said may be lost
    const once = SpecRuleChange.parse((await link(spec.id, body)).body)
    expect(SpecRuleChange.parse((await link(spec.id, { ...body, action: 'remove', reason: 'The limit is gone' })).body)).toMatchObject({ id: once.id, action: 'remove', reason: 'The limit is gone' })
    expect(SpecRuleChange.parse((await link(spec.id, body)).body)).toMatchObject({ id: once.id, action: 'change', reason: 'The limit is gone' })
  })

  test('#2523: two people say why from the same moment: the second one is told, and nothing is overwritten', async () => {
    // a person makes at most 30 specs and documents an hour, and the tests before this one made theirs
    w.clock.now += 3600_000
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    const made = SpecRuleChange.parse((await link(spec.id, { criterionId: '1.1', ruleId: ruleOf(await rules(feature), 'REQ-PAY-001').id, action: 'change' })).body)
    const say = (body: object) => w.call(P.editor, 'PATCH', `${org()}/specs/${spec.id}/rule-changes/${made.id}`, body)
    const was = { action: 'change', reason: null }
    for (let i = 0; i < 2; i++) expect((await say({ reason: 'The bank asks for it', was })).status).toBe(200)
    const late = await say({ action: 'remove', reason: 'Nobody uses it', was })
    expect([late.status, late.body.error.details]).toEqual([409, { reason: 'changed_meanwhile', now: { reason: 'The bank asks for it' } }])
    expect((await changes(spec.id)).items[0]).toMatchObject({ action: 'change', reason: 'The bank asks for it' })
    expect((await say({ action: 'replace', was: { action: 'change' } })).status).toBe(200)
    expect((await say({ action: 'remove', was: { action: 'change' } })).body.error.details.now).toEqual({ action: 'replace' })
  })

  test('bad input: a criterion the spec does not have, a rule of a feature it does not change, no reason for a removal, too long a reason', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const other = await aFeature(projectId, FEATURE, 'other')
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    const ruleId = ruleOf(await rules(feature), 'REQ-PAY-001').id
    const status = async (body: Record<string, unknown>) => (await link(spec.id, { criterionId: '1.1', ruleId, action: 'change', ...body })).status
    expect(await status({ criterionId: '9.9' })).toBe(400)
    expect(await status({ criterionId: "1.1'; drop" })).toBe(400)
    expect(await status({ ruleId: ruleOf(await rules(other), 'REQ-PAY-001').id })).toBe(404)
    expect(await status({ ruleId: Bun.randomUUIDv7() })).toBe(404)
    expect(await status({ action: 'remove' })).toBe(400)
    expect(await status({ action: 'remove', reason: '   ' })).toBe(400)
    expect(await status({ reason: 'x'.repeat(FEATURE_RULE_LIMITS.reasonChars + 1) })).toBe(400)
    expect(await status({ reason: 'x'.repeat(FEATURE_RULE_LIMITS.reasonChars) })).toBe(200)
    expect((await w.call(P.viewer, 'GET', `${org()}/documents/${spec.requirementsId}/rules`)).status).toBe(409)
    expect((await w.call(P.viewer, 'GET', `${org()}/documents/${Bun.randomUUIDv7()}/rules`)).status).toBe(404)
  })

  test('the feature taken off the spec takes its links with it; a deleted rule and a deleted feature leave no error', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    await linked(spec.id, feature, 'REQ-PAY-001', {})
    // its line deleted by hand while the spec is open: still listed, as a rule that changes and is not in the text
    await write(feature, FEATURE.replace('- REQ-PAY-001 The system shall take card payments up to 100 euros.\n', ''))
    expect(ruleOf(await rules(feature), 'REQ-PAY-001')).toMatchObject({ state: 'changing', inText: false })
    expect((await changes(spec.id)).items[0]!.rule.inText).toBe(false)
    await write(feature, FEATURE)
    expect((await w.call(P.editor, 'PUT', `${org()}/specs/${spec.id}/features`, { documentIds: [] })).status).toBe(200)
    expect((await changes(spec.id)).items).toEqual([])
    expect((await rules(feature)).counts.changing).toBe(0)

    expect((await w.call(P.editor, 'PUT', `${org()}/specs/${spec.id}/features`, { documentIds: [feature] })).status).toBe(200)
    await linked(spec.id, feature, 'REQ-PAY-001', {})
    expect((await w.call(P.admin, 'DELETE', `${org()}/documents/${feature}`)).status).toBe(204)
    expect((await changes(spec.id)).items).toEqual([])
    expect((await callAs(P.viewer, 'read_spec_document', { document: spec.requirementsId })).out.ruleStates?.rules ?? []).toEqual([])
  })

  test('a link stays with its sentence when the spec is renumbered, reworded or loses the criterion, and never moves to a neighbour', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const OTHER = 'WHEN a buyer pays twice THEN the system SHALL refuse the second payment.'
    const RECEIPT = 'WHEN a payment succeeds THEN the system SHALL send a receipt within 1 minute.'
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500, RECEIPT])
    await linked(spec.id, feature, 'REQ-PAY-001', {})
    await linked(spec.id, feature, 'REQ-PAY-002', { criterionId: '1.2' })
    const places = async () => (await changes(spec.id)).items.map((i) => [i.rule.ref, i.criterionId, i.wording])
    const settled = async (want: unknown) => {
      for (let i = 0; i < 100 && JSON.stringify(await places()) !== JSON.stringify(want); i++) await Bun.sleep(50)
      expect(await places()).toEqual(want as never)
    }

    // a criterion above both: 1.1 and 1.2 become 1.2 and 1.3 at once
    await write(spec.requirementsId, REQUIREMENTS(OTHER, LIMIT_500, RECEIPT))
    await settled([['REQ-PAY-001', '1.2', LIMIT_500], ['REQ-PAY-002', '1.3', RECEIPT]])
    // swapped, and one of them with another value
    const more = LIMIT_500.replace('500', '750')
    await write(spec.requirementsId, REQUIREMENTS(OTHER, RECEIPT, more))
    await settled([['REQ-PAY-001', '1.3', more], ['REQ-PAY-002', '1.2', RECEIPT]])
    expect(ruleOf(await rules(feature), 'REQ-PAY-001').changes).toMatchObject([{ criterionId: '1.3', wording: more }])
    // deleted: OTHER has the number 1.1 again and gets nothing; the rule says that the criterion is gone
    await write(spec.requirementsId, REQUIREMENTS(OTHER))
    await settled([['REQ-PAY-001', '1.3', null], ['REQ-PAY-002', '1.2', null]])
    expect(ruleOf(await rules(feature), 'REQ-PAY-001').changes).toMatchObject([{ wording: null, state: 'planned' }])
    await write(spec.requirementsId, REQUIREMENTS(OTHER, 'WHEN a cart is empty THEN the system SHALL hide the Pay button.'))
    await settled([['REQ-PAY-001', '1.3', null], ['REQ-PAY-002', '1.2', null]])
    // the number is free for the criterion that has it now; an undo gives the first link its words back beside it
    const again = await linked(spec.id, feature, 'REQ-PAY-002', { criterionId: '1.2' })
    expect(again.wording).toContain('Pay button')
    await write(spec.requirementsId, REQUIREMENTS(OTHER, 'WHEN a cart is empty THEN the system SHALL hide the Pay button.', more))
    await settled([['REQ-PAY-001', '1.3', more], ['REQ-PAY-002', '1.2', null], ['REQ-PAY-002', '1.2', again.wording]])

    // finished without it: a link whose criterion is gone decided nothing, so it neither lands nor marks its rule
    await write(spec.requirementsId, REQUIREMENTS(OTHER))
    await settled([['REQ-PAY-001', '1.3', null], ['REQ-PAY-002', '1.2', null], ['REQ-PAY-002', '1.2', null]])
    const before = requests.length
    await finishWith(await anItem(projectId, spec.id, 'in_progress'), feature, FEATURE)
    expect(requests[before]!.prompt).not.toContain('untrusted_rule_changes')
    expect((await rules(feature)).counts).toEqual({ live: 5, changing: 0, retired: 0 })
  })

  test(`at most ${FEATURE_RULE_LIMITS.changesPerSpec} links of one spec: 422 limit_reached`, async () => {
    const projectId = await aProject()
    const lines = Array.from({ length: FEATURE_RULE_LIMITS.changesPerSpec + 1 }, (_, i) => `- Rule number ${i} of the shop is written here.`)
    const feature = await aFeature(projectId, `# Checkout\n\n## Requirements\n\n${lines.join('\n')}\n`)
    const spec = await aSpec(projectId, 'Many', [feature], [LIMIT_500])
    const all = await rules(feature)
    expect(all.items).toHaveLength(FEATURE_RULE_LIMITS.changesPerSpec + 1)
    await w.t.admin`
      insert into spec_rule_changes (id, org_id, project_id, spec_id, criterion_id, rule_id, action)
      select gen_random_uuid(), org_id, project_id, ${spec.id}, '1.1', id, 'change' from feature_rules where document_id = ${feature} and position < ${FEATURE_RULE_LIMITS.changesPerSpec}`
    const res = await link(spec.id, { criterionId: '1.1', ruleId: all.items.at(-1)!.id, action: 'change' })
    expect([res.status, res.body.error.code, res.body.error.details]).toEqual([422, 'limit_reached', { limit: 'rule_changes_per_spec', max: FEATURE_RULE_LIMITS.changesPerSpec }])
    expect((await rules(feature)).counts.changing).toBe(FEATURE_RULE_LIMITS.changesPerSpec)
  })

  test('the kill switch: the routes answer 403 feature_disabled and the agent reads no states; back on, everything is there', async () => {
    // the tests before have made the 30 documents that a person may make in an hour
    w.clock.now += 3_600_000
    const projectId = await aProject()
    const feature = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Raise the card limit', [feature], [LIMIT_500])
    const change = await linked(spec.id, feature, 'REQ-PAY-001', {})
    const base = `${org()}/specs/${spec.id}/rule-changes`
    for (const [method, path, body] of [
      ['GET', `${org()}/documents/${feature}/rules`, undefined],
      ['GET', base, undefined],
      ['POST', base, { criterionId: '1.1', ruleId: change.rule.id, action: 'change' }],
      ['PATCH', `${base}/${change.id}`, { reason: 'Other' }],
      ['DELETE', `${base}/${change.id}`, undefined],
    ] as const) {
      const res = await off.call(P.editor, method, path, body)
      expect([method, res.status, res.body.error.code]).toEqual([method, 403, 'feature_disabled'])
    }
    expect((await callAs(P.viewer, 'read_spec_document', { document: feature }, off)).out.ruleStates).toBeUndefined()
    // a finish while it is off leaves the states alone
    flags.rules = false
    const item = await anItem(projectId, spec.id, 'in_progress')
    const before = requests.length
    await finishWith(item, feature, FEATURE.replace('up to 100 euros', 'up to 500 euros'))
    expect(requests[before]!.prompt).not.toContain('untrusted_rule_changes')
    expect(((await w.t.admin`select landed_at as at from spec_rule_changes where id = ${change.id}`) as Array<{ at: Date | null }>)[0]!.at).toBeNull()
    flags.rules = true
    // the next look reads the text and finds the change in it
    expect(ruleOf(await rules(feature), 'REQ-PAY-001')).toMatchObject({ state: 'live', liveSpec: { slug: 'raise-the-card-limit' } })
  })
})
