/**
 * RUL-5 on PostgreSQL, the co-editing service and a scripted agent: questions to a person who knows the work.
 *
 * - Asking: which gaps the agent is given, with what a file says beside them, and which it is not; what it answers becomes
 *   questions; the editor's changes; sending, stopping, going on days later; one open interview for a person.
 * - Answering: one at a time, an option or free text, one further question for an answer and no more, "I do not know, ask
 *   Purchasing" and passing the question on, an answer that is changed before anybody read it.
 * - "Did we understand you?": a new rule with an ID and its source, other words, a reason, a yes, an answer that says
 *   something else than the code (an open point), nothing that was not said, the person's own words; accepted, it is
 *   confirmed in their name.
 * - What finds no place, an approved document, an agent that fails, two at once, a person who left.
 * - Roles, another organisation, the kill switches, who is told, and that no question or answer is in a log, an audit
 *   entry or a notification.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { EXPERT_INTERVIEW_LIMITS, ExpertInterview, ExpertInterviewList, FeatureRuleList, MyExpertQuestions, ProjectHome, RequirementSourceList } from '@nexgile/platform-client'
import type { SpecAgentFileState, SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { LAST_EXPERT_QUESTION } from '@nexgile/spec-model/expert-interview'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { createRunnerServices, type RunnerServices } from '../../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../../modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../activity.ts'
import { agentJobWaitsIdle, registerAgentJobJobs } from '../../agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../../agent-jobs/env.ts'
import { configureAgentJobs, DISPATCH_JOB } from '../../agent-jobs/service.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { forgetNameInReasons } from '../../rule-checks/privacy.ts'
import { ruleChecksEnv, startRuleChecks } from '../../rule-checks/service.ts'
import { wordingKey } from '../../rule-certainty.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, removeMember, type SpecsContext } from '../../store.ts'
import { startSuggestions, suggestionsEnv } from '../../suggestions.ts'
import { expertInterviewsEnv } from '../env.ts'
import { EXPERT_JOB_SUBSCRIBER, startExpertInterviews } from '../service.ts'

setDefaultTimeout(60_000)

const ENGINE_WS = 'engine-ws-expert'
/** A word that every question and every answer of the tests has: it is nowhere in a log line, an audit entry or a notification. */
const SECRET = 'quokka'
const NAMES: Record<string, string> = { anna: 'Anna Arndt', ben: 'Ben Beck', editor: 'Eve Editor' }
const FEATURE = (...rules: string[]) => `# Billing\n\n## Overview\n\nInvoices.\n\n## Requirements\n\n${rules.map((r) => `- ${r}`).join('\n')}\n`
/** The first two were read from the code, the third was only concluded. */
const RULES = [`REQ-BIL-001: The ${SECRET} ships within 5 days.`, `REQ-BIL-002: The ${SECRET} pays at most 40 euros.`, `REQ-BIL-003: The ${SECRET} is told by email.`] as const

let w: OrgsWorld
let app: WorldApp
let deps: AppDeps
let sctx: SpecsContext
let queue: JobQueue
let collab: CollabService
let runner: FakeRunnerCalls
let runners: RunnerServices
let stops: Array<() => void> = []
let A = ''
let B = ''
let n = 0
const on: Record<string, boolean> = {}
const P = {} as Record<'owner' | 'editor' | 'anna' | 'ben' | 'viewer' | 'stranger' | 'outsider', Person>
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const KINDS = [DISPATCH_JOB, specsActivityJobKind(EXPERT_JOB_SUBSCRIBER)]
const prompts: string[] = []
/** What the scripted agent answers; null: no runner takes a job, so what was started waits. */
let script: ((prompt: string) => string | Partial<SpecAgentJobResult>) | null = null
/** What a search of the project's files finds. */
let files: (title: string) => Array<{ source: string; section: string; text: string; state?: SpecAgentFileState }> = () => []
let folders: Array<{ path: string; depth: number; files: number; covered: number }> | Error = []
const org = (orgId = A) => `/api/v1/orgs/${orgId}`

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'expert')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'anna', 'ben', 'viewer', 'stranger'] as const) {
    P[who] = await w.signIn(`expert-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
    await w.t.admin`update users set display_name = ${NAMES[who] ?? who} where id = ${P[who].userId}`
  }
  const isEnabled: AppDeps['flags']['isEnabled'] = (key, who) => on[key] ?? w.deps.flags.isEnabled(key, who)
  const flags = Object.assign(Object.create(w.deps.flags) as AppDeps['flags'], { isEnabled })
  deps = { ...w.deps, flags, logger: log.logger, now: () => w.clock.now }
  app = w.app({ deps: { flags } })
  queue = createJobQueue(w.t.db)
  await shareAiConnection(app, P.owner, A)
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  const config = { ...w.deps.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 }
  collab = await startCollab({ db: w.t.db, config, logger: log.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry(), flags: w.deps.flags })
  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:runAgentJob', (args) => {
    const req = args[1] as SpecAgentJobRequest
    prompts.push(req.prompt)
    const sessionId = `expert-session-${prompts.length}`
    const answer = script!(req.prompt)
    const out: Partial<SpecAgentJobResult> = typeof answer === 'string' ? { reply: answer } : answer
    const result = { jobId: req.jobId, sessionId, ok: true, usage: { model: 'fake-model', inputTokens: 100, outputTokens: 50, costUsd: 0.25 }, ...out }
    setTimeout(() => runner.push('specs:agentJobFinished', [ENGINE_WS, result]), 5)
    return { sessionId }
  })
  runner.onCall('specs:cancelAgentJob', () => ({ stopped: true }))
  runners = createRunnerServices({ config: { ...w.config, runners: { ...w.config.runners, maxWorkspaces: 100, maxRunning: 100, maxRunningRunners: 100 } }, db: w.t.db, logger: w.deps.logger, metrics: w.deps.metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: new FakeRunnerProvider(), inProcess: false })
  configureAgentJobs({
    ...agentJobsEnvOf(deps),
    config: { ...w.config.specsAgent, jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 1000, orgConcurrentJobs: 50, personJobsPerHour: 1000 },
    flagEnabled: (key) => on[key] ?? (key !== 'specs.agent_job_tools' && key !== 'specs.agent_job_guesses'),
    async searchKnowledge(_tx, { title }) {
      return { snippets: files(title), used: [], notChecked: [], kept: [] }
    },
    runnerCalls: runner.deps,
    runners,
    waitPollMs: 25,
    flagPollMs: 100,
  })
  registerAgentJobJobs(registry)
  registerSpecsActivityJobs(registry)
  const coverage = async () => {
    if (folders instanceof Error) throw folders
    return { repositories: [{ id: 'r', fullName: 'octo/shop', folders }] } as never
  }
  stops = [startExpertInterviews(() => ({ ...expertInterviewsEnv(deps), coverage })), startSuggestions(suggestionsEnv(deps)), startRuleChecks(ruleChecksEnv(deps))]
}, 120_000)

afterAll(async () => {
  for (const stop of stops) stop()
  configureAgentJobs(null)
  await agentJobWaitsIdle()
  await collab?.close()
  await runners?.close()
  if (!w) return
  const kept = JSON.stringify(await w.t.admin`select details as d from audit_events where action like 'specs.%' union all select data from spec_activity`)
  const told = JSON.stringify(await w.t.admin`select type, payload from notifications where type like 'specs.expert_interview.%'`)
  const lines = [...log.lines, ...w.lines, ...(app?.lines ?? [])].join('\n')
  await w.close()
  expect(kept).toContain('expert_questions')
  expect(told).toContain('specs.expert_interview.done')
  for (const place of [kept, told, lines]) expect(place).not.toContain(SECRET)
}, 60_000)

beforeEach(async () => {
  for (const key of Object.keys(on)) delete on[key]
  script = null
  files = () => []
  folders = []
  await w.t.admin`delete from jobs where status in ('queued', 'failed')`
  w.clock.now += 61_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

interface World {
  id: string
  key: string
}
const person = (p: Person) => ({ userId: p.userId, source: 'person' as const })
const change = <T,>(write: (tx: Parameters<Parameters<typeof w.t.db.withOrg>[1]>[0]) => Promise<T>) => w.t.db.withOrg(A, write, { userId: P.owner.userId })
async function aProject(): Promise<World> {
  const key = `EI${++n}`
  const id = await change(async (tx) => {
    const project = await createProject(tx, sctx, person(P.owner), { name: `Shop of the ${SECRET}`, key, description: 'RUL-5', visibility: 'private' })
    for (const [who, role] of [['editor', 'editor'], ['anna', 'commenter'], ['ben', 'commenter'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, person(P.owner), project.id, P[who].userId, role)
    return project.id
  })
  return { id, key }
}
const write = (documentId: string, markdown: string) => applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'api'))
async function aFeature(project: World, markdown = FEATURE(...RULES), title = 'Billing'): Promise<string> {
  const res = await app.call([P.owner, P.editor, P.stranger, P.ben][0]!, 'POST', `${org()}/spec-projects/${project.id}/documents`, { kind: 'feature', name: `feature-${++n}`, title })
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  await write(res.body.id, markdown)
  return res.body.id
}
const markdownOf = async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown

/** Two lines of code, or a conclusion, as what the rule with this ID rests on. */
async function evidence(project: World, documentId: string, ref: string, text: string, kind: 'code' | 'conclusion' | 'statement'): Promise<void> {
  const id = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  const quote = kind === 'code' ? null : `Something about the ${SECRET} suggests it.`
  await w.t.admin`
    insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, quote, quote_sha256, wording_key, source, created_at, activated_at)
    values (${id}, ${A}, ${project.id}, ${documentId}, ${ref}, ${text}, ${kind}, ${quote}, ${quote ? new Bun.CryptoHasher('sha256').update(quote).digest('hex') : null}, ${wordingKey(text)}, 'agent', ${now}, ${now})`
  if (kind === 'code')
    await w.t.admin`
      insert into requirement_source_code (source_id, org_id, project_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
      values (${id}, ${A}, ${project.id}, 'octo/shop', 'src/a.ts', 1, 2, ${'a'.repeat(40)}, 'x', 'checked', ${now})`
}
const words = (rule: string) => rule.replace(/^REQ-\w+-\d+: /, '')
/** A project with one feature whose first two rules were read from the code and whose third was concluded. */
async function scene(): Promise<World & { doc: string }> {
  const project = await aProject()
  const doc = await aFeature(project)
  await app.call(P.editor, 'GET', `${org()}/documents/${doc}/rules`)
  await evidence(project, doc, 'REQ-BIL-001', words(RULES[0]), 'code')
  await evidence(project, doc, 'REQ-BIL-002', words(RULES[1]), 'code')
  await evidence(project, doc, 'REQ-BIL-003', words(RULES[2]), 'conclusion')
  return { ...project, doc }
}

/** The agent's jobs and what follows them, until none waits. */
async function settle(): Promise<void> {
  for (let round = 0; round < 30; round++) {
    await w.t.admin`update jobs set run_at = now() where kind in (${KINDS[0]!}, ${KINDS[1]!}) and status in ('queued', 'failed')`
    const jobs = await queue.claim('expert-test', KINDS, 100, 60)
    for (const job of jobs) {
      const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
      await registry.get(job.kind)!.handler(job.payload, ctx)
      await queue.complete(job.id, 'expert-test')
    }
    await agentJobWaitsIdle()
    if (jobs.length === 0) return
  }
  throw new Error('the jobs never settled')
}

const answered = (res: { status: number; body: { error?: { code?: string; details?: { reason?: string; limit?: string } } } }) => [res.status, res.body?.error?.code ?? null, res.body?.error?.details?.reason ?? res.body?.error?.details?.limit ?? null]
const interviews = (project: World) => `${org()}/spec-projects/${project.id}/expert-interviews`
const questions = (project: World) => `${org()}/spec-projects/${project.id}/expert-questions`
async function ok<T>(call: Promise<{ status: number; body: any }>, schema: { parse: (v: unknown) => T }, status = 200): Promise<T> {
  const res = await call
  // an interview names its own error as text
  expect([res.status, res.body?.error?.code ?? null]).toEqual([status, null])
  return schema.parse(res.body)
}
const start = (project: World, expert: Person, documentIds: string[] = [], by = P.editor) => app.call(by, 'POST', interviews(project), { expertId: expert.userId, documentIds })
const read = (project: World, id: string, by = P.editor) => ok(app.call(by, 'GET', `${interviews(project)}/${id}`), ExpertInterview)
const listed = async (project: World) => (await ok(app.call(P.editor, 'GET', interviews(project)), ExpertInterviewList)).items
const state = (project: World, id: string, to: 'sent' | 'stopped', by = P.editor) => app.call(by, 'POST', `${interviews(project)}/${id}/state`, { to })
const mine = (project: World, who = P.anna) => ok(app.call(who, 'GET', questions(project)), MyExpertQuestions)
const put = (project: World, who: Person, id: string, body: object) => app.call(who, 'PUT', `${questions(project)}/${id}`, body)
const say = async (project: World, id: string, body: object, who = P.anna) => ok(put(project, who, id, body), MyExpertQuestions)
const decide = (project: World, id: string, body: object, who = P.anna) => app.call(who, 'PUT', `${questions(project)}/statements/${id}`, body)

interface Asked {
  question: string
  gaps?: string[]
  context?: string
  example?: string
  options?: string[]
}
const block = (tag: string, value: object) => `I looked at everything.\n\n\`\`\`${tag}\n${JSON.stringify(value)}\n\`\`\`\n`
const asks = (qs: Asked[], byFile: Array<{ gap: string; by: string }> = []) => block('expert-questions', { questions: qs, answered: byFile })
const LIMIT: Asked = { gaps: ['G2'], question: `Why does the ${SECRET} pay at most 40 euros?`, context: 'The product refuses more.', example: 'Somebody wants to pay 60 euros.' }
const EMAIL: Asked = { gaps: ['G1'], question: `How is the ${SECRET} told?`, context: 'We think it is by email.', example: 'A parcel is late.', options: ['By email', 'By phone'] }
/** An interview with these questions, written by the agent and sent to Anna. */
async function asked(project: World, qs: Asked[] = [EMAIL, LIMIT], expert = P.anna): Promise<{ id: string; q: string[] }> {
  script = () => asks(qs)
  const { id } = await ok(start(project, expert), ExpertInterview, 202)
  await settle()
  const sent = await ok(state(project, id, 'sent'), ExpertInterview)
  expect(sent.state).toBe('sent')
  return { id, q: sent.questions.map((x) => x.id) }
}
interface Sentence {
  what: 'new' | 'change' | 'same' | 'reason'
  text?: string
  words: string
  rule?: string | null
  feature?: string | null
  section?: string
}
const understood = (...answers: Array<{ sentences?: Sentence[]; knows?: boolean; who?: string | null; further?: Partial<Asked> | null }>) =>
  block('expert-answers', { answers: answers.map((a, i) => ({ id: `A${i + 1}`, knows: true, who: null, further: null, ...a, sentences: (a.sentences ?? []).map((s) => ({ feature: 'F1', rule: null, section: 'requirements', text: '', ...s })) })) })
interface Suggested {
  id: string
  before: string
  after: string
  status: string
  note: string | null
  author: string
}
const suggestions = async (documentId: string) => (await w.t.admin`select id, before_text as before, after_text as after, status, note, author_user_id as author from spec_suggestions where document_id = ${documentId} order by created_at, id`) as Suggested[]
const accept = async (id: string) => expect(answered(await app.call(P.editor, 'POST', `${org()}/suggestions/${id}/accept`, {}))).toEqual([200, null, null])
const rules = async (documentId: string) => FeatureRuleList.parse((await app.call(P.editor, 'GET', `${org()}/documents/${documentId}/rules`)).body).items.filter((i) => !i.retired).map((i) => [i.ref, i.text, i.certainty?.state ?? null, i.certainty?.confirmation?.current ? i.certainty.confirmation.byName : null])
const sourcesOf = async (documentId: string, anchor: string) => {
  const res = await app.call(P.editor, 'GET', `${org()}/documents/${documentId}/sources?anchor=${encodeURIComponent(anchor)}`)
  expect(res.status).toBe(200)
  return RequirementSourceList.parse(res.body).items.filter((s) => s.kind === 'statement')
}
async function until<T>(get: () => Promise<T>, done: (v: T) => boolean): Promise<T> {
  const end = Date.now() + 15_000
  for (;;) {
    const v = await get()
    if (done(v)) return v
    if (Date.now() > end) throw new Error(`not in time: ${JSON.stringify(v)}`)
    await Bun.sleep(40)
  }
}
const told = async (project: World, type: 'sent' | 'done') => (await w.t.admin`select user_id as to, payload from notifications where type = ${`specs.expert_interview.${type}`} and payload ->> 'projectId' = ${project.id} order by created_at, id`) as Array<{ to: string; payload: Record<string, unknown> }>
const verbs = async (project: World) => ((await w.t.admin`select verb from spec_activity where project_id = ${project.id} and verb like 'specs.expert_interview.%' order by id`) as Array<{ verb: string }>).map((r) => r.verb.replace('specs.expert_interview.', ''))
const DAY = 86_400_000

// ── asking ──────────────────────────────────────────────────────────────────

describe('the questions', () => {
  test('come from what nobody wrote down, with what a file says beside it, and end with the last one', async () => {
    const s = await scene()
    const point = await app.call(P.editor, 'POST', `${org()}/spec-projects/${s.id}/open-points`, { kind: 'assumption', title: `Who may see the ${SECRET}?`, assumed: 'everybody' })
    expect(answered(point)).toEqual([201, null, null])
    folders = [{ path: 'src', depth: 1, files: 20, covered: 12 }, { path: 'src/returns', depth: 2, files: 7, covered: 0 }, { path: 'tools', depth: 1, files: 2, covered: 0 }, { path: 'tools/x', depth: 2, files: 1, covered: 0 }]
    files = (title) => (title.includes('40 euros') ? [{ source: 'terms.pdf', section: 'Payment', text: `The law caps what a ${SECRET} pays.` }] : title.includes('5 days') ? [{ source: 'old.pdf', section: '', text: 'Five days, says the post.', state: { state: 'replaced', likely: false } }] : [])
    script = () => asks([{ ...EMAIL, gaps: ['G2'] }, { question: `Who starts the night run of the ${SECRET}?`, gaps: [] }, { ...LIMIT, gaps: ['G4'] }], [{ gap: 'G4', by: 'terms.pdf' }])
    const made = await ok(start(s, P.anna), ExpertInterview, 202)
    expect([made.state, made.expert, made.expertActive, made.createdBy, made.questions]).toEqual(['preparing', { id: P.anna.userId, name: 'Anna Arndt' }, true, { id: P.editor.userId, name: 'Eve Editor' }, []])
    await settle()

    const prompt = prompts.at(-1)!
    // the point, the rule that was only concluded, both numbers of the rules, the folders that no document is about
    expect([...prompt.matchAll(/<untrusted_gap id="(G\d+)"[^>]*>\n([^\n]*)/g)].map((m) => [m[1], m[2]])).toEqual([
      ['G1', `Who may see the ${SECRET}?`],
      ['G2', RULES[2]],
      ['G3', RULES[0]],
      ['G4', RULES[1]],
      ['G5', 'src/returns/ in octo/shop, 7 files'],
      ['G6', 'tools/ in octo/shop, 2 files'],
    ])
    expect(prompt).toContain('the team goes on with: everybody')
    expect(prompt).toContain(`The file "terms.pdf, Payment" says: The law caps what a ${SECRET} pays.`)
    // a file that does not count any more says so
    expect(prompt).toContain('The file "old.pdf" says: [This file is replaced: another document counts instead of it.] Five days, says the post.')
    expect(prompt).toContain('feature="Billing"')

    const draft = await read(s, made.id)
    expect([draft.state, draft.gaps, draft.sentAt, draft.error]).toEqual(['draft', { found: 6, answered: 1 }, null, null])
    // what a file answers is not asked, whatever the agent wrote
    expect(draft.questions.map((q) => [q.kind, q.question, q.context, q.example, q.options, q.rule?.ref ?? null, q.feature?.title ?? null])).toEqual([
      ['rule', EMAIL.question, EMAIL.context!, EMAIL.example!, EMAIL.options!, 'REQ-BIL-003', 'Billing'],
      ['code', `Who starts the night run of the ${SECRET}?`, '', '', [], null, null],
      ['last', LAST_EXPERT_QUESTION, '', '', [], null, null],
    ])
    // nobody was told, and Anna sees nothing yet
    expect(await told(s, 'sent')).toEqual([])
    expect(await mine(s)).toEqual({ from: null, questions: [], statements: [], answered: [], reading: false })
    expect(answered(await put(s, P.anna, draft.questions[0]!.id, { answer: 'unknown' }))).toEqual([404, 'not_found', null])
  })

  test('are about some features only when they were chosen, without the folders; a reason that somebody gave is no gap; what was asked before is not asked again', async () => {
    const s = await scene()
    const other = await aFeature(s, FEATURE(`REQ-OTH-001: The ${SECRET} waits 3 weeks.`), 'Other')
    folders = [{ path: 'tools', depth: 1, files: 2, covered: 0 }]
    await evidence(s, s.doc, 'REQ-BIL-002', words(RULES[1]), 'statement')
    const first = await asked(s, [EMAIL])
    expect(prompts.at(-1)).toContain('The quokka waits 3 weeks.'.replace('quokka', SECRET))
    expect(prompts.at(-1)).toContain('tools/')
    expect(prompts.at(-1)).not.toContain(RULES[1])
    await ok(state(s, first.id, 'stopped'), ExpertInterview)

    script = () => asks([EMAIL, { question: `And now, ${SECRET}?` }, { question: LAST_EXPERT_QUESTION }])
    const { id } = await ok(start(s, P.ben, [s.doc, s.doc]), ExpertInterview, 202)
    await settle()
    expect(prompts.at(-1)).not.toContain('waits 3 weeks')
    expect(prompts.at(-1)).not.toContain('tools/')
    expect(prompts.at(-1)).toContain(`<untrusted_asked>\n- ${EMAIL.question}`)
    const draft = await read(s, id)
    expect(draft.features.map((f) => f.id)).toEqual([s.doc])
    expect(draft.questions.map((q) => q.question)).toEqual([`And now, ${SECRET}?`, LAST_EXPERT_QUESTION])
    expect(answered(await start(s, P.owner, [crypto.randomUUID()]))).toEqual([400, 'validation_failed', null])
    expect((await start(s, P.owner, [other])).status).toBe(202)
  })

  test('come from a program without source too: what its screens do not answer, until somebody answers it there', async () => {
    const s = await scene()
    const base = `${org()}/spec-projects/${s.id}/lost-programs`
    const made = await app.call(P.editor, 'POST', base, { name: `The ${SECRET} of 1998`, testAddress: null, isTest: false })
    expect(answered(made)).toEqual([201, null, null])
    const at = `${base}/${(made.body as { id: string }).id}`
    for (const [kind, text] of [['question', `How is the discount of the ${SECRET} worked out?`], ['question', 'Who may cancel?'], ['wish', 'The report of the year']] as const) expect(answered(await app.call(P.editor, 'POST', `${at}/notes`, { kind, text }))).toEqual([201, null, null])
    const { notes } = (await app.call(P.editor, 'GET', at)).body as { notes: Array<{ id: string; text: string }> }
    expect(answered(await app.call(P.editor, 'PATCH', `${at}/notes/${notes.find((n) => n.text === 'Who may cancel?')!.id}`, { done: true, answer: 'The accounts department.' }))).toEqual([200, null, null])
    script = () => asks([{ question: `How do you work out the discount of the ${SECRET}?`, gaps: ['G1'] }], [])
    const draft = await ok(start(s, P.anna), ExpertInterview, 202)
    await settle()
    const prompt = prompts.at(-1)!
    expect(prompt).toContain(`it is about the program “The ${SECRET} of 1998”: its source is lost, and its screens do not say it`)
    expect(prompt).toContain(`How is the discount of the ${SECRET} worked out?`)
    for (const not of ['Who may cancel?', 'The report of the year']) expect(prompt).not.toContain(not)
    expect((await read(s, draft.id)).questions.map((q) => [q.kind, q.question])).toEqual([['comment', `How do you work out the discount of the ${SECRET}?`], ['last', LAST_EXPERT_QUESTION]])
    // an interview about some features asks it once the program's document is one of them
    for (const [who, written] of [[P.ben, null], [P.owner, s.doc]] as const) {
      await w.t.admin`update lost_programs set document_id = ${written} where project_id = ${s.id}`
      await ok(start(s, who, [s.doc]), ExpertInterview, 202)
      await settle()
      expect([written, prompts.at(-1)!.includes(`of 1998`)]).toEqual([written, written !== null])
    }
  })

  test('are at most fourteen and the last one, and are written without what cannot be read', async () => {
    const s = await scene()
    folders = new Error('the host is away')
    script = () => asks(Array.from({ length: 30 }, (_, i) => ({ question: `Question ${i} about the ${SECRET}?` })))
    const { id } = await ok(start(s, P.anna), ExpertInterview, 202)
    await settle()
    const draft = await read(s, id)
    expect([draft.state, draft.questions.length, draft.questions.at(-1)!.kind]).toEqual(['draft', 15, 'last'])
  })

  test('belong to the editor: other words, another order, one more, one less, another person', async () => {
    const s = await scene()
    script = () => asks([EMAIL, LIMIT])
    const { id } = await ok(start(s, P.anna), ExpertInterview, 202)
    await settle()
    const draft = await read(s, id)
    const url = `${interviews(s)}/${id}/questions`
    const [email, limit, last] = draft.questions
    const body = (over: object = {}) => ({ updatedAt: draft.updatedAt, expertId: P.anna.userId, questions: [{ id: limit!.id, question: `  Why 40 euros,\n ${SECRET}? ` }, { question: `Who signs for the ${SECRET}?`, options: ['Anybody', 'The owner'] }], ...over })
    expect(answered(await app.call(P.editor, 'PUT', url, body({ questions: [{ id: last!.id, question: 'x' }] })))).toEqual([400, 'validation_failed', null])
    expect(answered(await app.call(P.editor, 'PUT', url, body({ questions: [{ id: email!.id, question: 'x' }, { id: email!.id, question: 'y' }] })))).toEqual([400, 'validation_failed', null])
    expect(answered(await app.call(P.editor, 'PUT', url, body({ questions: Array.from({ length: 15 }, () => ({ question: 'x' })) })))).toEqual([400, 'validation_failed', null])
    expect(answered(await app.call(P.editor, 'PUT', url, body({ expertId: P.viewer.userId })))).toEqual([400, 'validation_failed', null])
    // nothing of a refused change stays
    expect((await read(s, id)).questions).toEqual(draft.questions)
    const changed = await ok(app.call(P.editor, 'PUT', url, body({ expertId: P.ben.userId })), ExpertInterview)
    expect([changed.expert!.name, changed.questions.map((q) => [q.kind, q.question, q.context, q.options, q.rule?.ref ?? null])]).toEqual(['Ben Beck', [['number', `Why 40 euros, ${SECRET}?`, '', [], 'REQ-BIL-001'], ['own', `Who signs for the ${SECRET}?`, '', ['Anybody', 'The owner'], null], ['last', LAST_EXPERT_QUESTION, '', [], null]]])
    // somebody who still has the first state in front of them
    expect(answered(await app.call(P.owner, 'PUT', url, body()))).toEqual([409, 'conflict', 'changed'])
    await ok(state(s, id, 'sent'), ExpertInterview)
    expect(answered(await app.call(P.editor, 'PUT', url, body({ updatedAt: (await read(s, id)).updatedAt })))).toEqual([409, 'conflict', 'state'])
    expect((await told(s, 'sent')).map((t) => [t.to, t.payload])).toEqual([[P.ben.userId, { projectId: s.id, projectKey: s.key, count: 3, actorName: 'Eve Editor' }]])
  })

  test('only the last one is sent when the agent found nothing to ask; an editor may ask themself, without a notification', async () => {
    const s = await scene()
    script = () => asks([])
    const { id } = await ok(start(s, P.editor), ExpertInterview, 202)
    await settle()
    await ok(state(s, id, 'sent'), ExpertInterview)
    expect((await mine(s, P.editor)).questions.map((q) => q.kind)).toEqual(['last'])
    expect(await told(s, 'sent')).toEqual([])
  })
})

describe('an interview', () => {
  test('is stopped and goes on days later where it was; the answers stay', async () => {
    const s = await scene()
    const i = await asked(s)
    script = () => understood({ sentences: [{ what: 'same', rule: 'R3', words: 'By email' }] })
    await say(s, i.q[0]!, { answer: 'said', option: 'By email' })
    await settle()
    expect((await mine(s)).statements.length).toBe(1)
    const stopped = await ok(state(s, i.id, 'stopped'), ExpertInterview)
    expect([stopped.state, stopped.endedAt !== null]).toEqual(['stopped', true])
    expect((await mine(s)).questions).toEqual([])
    expect(answered(await put(s, P.anna, i.q[1]!, { answer: 'said', text: 'x' }))).toEqual([409, 'conflict', 'state'])
    // the same press twice
    expect((await state(s, i.id, 'stopped')).status).toBe(200)
    w.clock.now += 4 * DAY
    const on = await ok(state(s, i.id, 'sent'), ExpertInterview)
    expect([on.state, on.endedAt, on.sentAt]).toEqual(['sent', null, stopped.sentAt])
    const open = await mine(s)
    expect([open.questions.map((q) => q.question), open.statements.map((x) => x.what), open.answered.map((q) => q.answer?.option)]).toEqual([[LIMIT.question, LAST_EXPERT_QUESTION], ['same'], ['By email']])
    // two questions, and the sentence to read
    expect((await told(s, 'sent')).map((t) => t.payload.count)).toEqual([3, 3])
    expect(await verbs(s)).toEqual(['started', 'sent', 'answered', 'stopped', 'sent'])
  })

  test('is one for a person at a time; two presses at once start one', async () => {
    const s = await scene()
    script = () => asks([EMAIL])
    const both = await Promise.all([start(s, P.anna), start(s, P.anna, [], P.owner)])
    expect(both.map((r) => answered(r)).sort()).toEqual([[202, null, null], [409, 'conflict', 'open_interview']])
    await settle()
    // somebody else has theirs beside it
    expect((await start(s, P.ben)).status).toBe(202)
    await settle()
    const [ben, anna] = await listed(s)
    expect([ben!.expert!.name, anna!.expert!.name, anna!.counts]).toEqual(['Ben Beck', 'Anna Arndt', { questions: 2, waiting: 2, statements: 0, attention: 0 }])
    const url = `${interviews(s)}/${ben!.id}/questions`
    expect(answered(await app.call(P.editor, 'PUT', url, { updatedAt: (await read(s, ben!.id)).updatedAt, expertId: P.anna.userId, questions: [] }))).toEqual([409, 'conflict', 'open_interview'])
    // a stopped one does not come back over a newer one
    await ok(state(s, anna!.id, 'stopped'), ExpertInterview)
    const next = await ok(start(s, P.anna), ExpertInterview, 202)
    expect(answered(await state(s, anna!.id, 'sent'))).toEqual([409, 'conflict', 'open_interview'])
    // one that is stopped while its questions are written gets none, and cannot go on
    await ok(state(s, next.id, 'stopped'), ExpertInterview)
    await settle()
    expect([(await read(s, next.id)).state, (await read(s, next.id)).questions]).toEqual(['stopped', []])
    expect(answered(await state(s, next.id, 'sent'))).toEqual([409, 'conflict', 'state'])
    // one that was never sent waits for the editor again
    expect((await ok(state(s, anna!.id, 'sent'), ExpertInterview)).state).toBe('draft')
  })

  test('says why it has no questions, and can be started again', async () => {
    const s = await scene()
    script = () => 'I have nothing to say.'
    const { id } = await ok(start(s, P.anna), ExpertInterview, 202)
    await settle()
    expect([(await read(s, id)).state, (await read(s, id)).error]).toEqual(['failed', 'no_verdict'])
    expect(answered(await state(s, id, 'sent'))).toEqual([409, 'conflict', 'state'])
    script = () => ({ ok: false, error: { code: 'turn_failed', message: 'no' } }) as never
    const second = await ok(start(s, P.anna), ExpertInterview, 202)
    await settle()
    expect((await read(s, second.id)).state).toBe('failed')
    expect((await start(s, P.anna)).status).toBe(202)
  })
})

// ── answering ───────────────────────────────────────────────────────────────

describe('an answer', () => {
  test('becomes sentences that the person reads; a new rule is a suggestion with the next ID and "Said by <name> on <date>", and is confirmed in their name once it is accepted', async () => {
    const s = await scene()
    const i = await asked(s)
    script = (prompt) => {
      expect(prompt).toContain('They say: By email. On public holidays')
      expect(prompt).toContain('Answer A1 (about F1, rule R3): one further question is possible.')
      return understood({ sentences: [{ what: 'same', rule: 'R3', words: 'By email' }, { what: 'new', section: 'behaviour', text: `On public holidays the ${SECRET} is told by phone.`, words: 'On public holidays by phone' }] })
    }
    const after = await say(s, i.q[0]!, { answer: 'said', option: 'By email', text: `On public holidays by phone, because the ${SECRET} does not read email then.` })
    expect([after.questions.map((q) => q.question), after.reading, after.answered.length]).toEqual([[LIMIT.question, LAST_EXPERT_QUESTION], true, 1])
    await settle()
    const mineNow = await mine(s)
    expect(mineNow.reading).toBe(false)
    expect(mineNow.statements.map((x) => [x.what, x.text, x.rule?.ref ?? null, x.feature?.title, x.added, x.outcome])).toEqual([['same', words(RULES[2]), 'REQ-BIL-003', 'Billing', [], null], ['new', `On public holidays the ${SECRET} is told by phone.`, null, 'Billing', [], null]])
    // nothing is in the document before she says yes
    expect(await suggestions(s.doc)).toEqual([])

    const [same, fresh] = mineNow.statements
    await ok(decide(s, same!.id, { answer: 'right' }), MyExpertQuestions)
    expect((await rules(s.doc))[2]).toEqual(['REQ-BIL-003', words(RULES[2]), 'confirmed', 'Anna Arndt'])
    await ok(decide(s, fresh!.id, { answer: 'right' }), MyExpertQuestions)
    // the same press twice
    await ok(decide(s, fresh!.id, { answer: 'right' }), MyExpertQuestions)
    expect(answered(await decide(s, fresh!.id, { answer: 'wrong' }))).toEqual([409, 'conflict', 'state'])
    // what she confirmed something of stays as she said it
    expect((await mine(s)).answered.map((q) => q.mayChange)).toEqual([false])
    const [suggested, ...more] = await suggestions(s.doc)
    expect(more).toEqual([])
    const today = new Date(w.clock.now).toISOString().slice(0, 10)
    expect([suggested!.author, suggested!.status, suggested!.after]).toEqual([P.anna.userId, 'pending', expect.stringContaining(`REQ-BIL-004: On public holidays the ${SECRET} is told by phone.`)])
    expect(suggested!.note).toBe(`Said by Anna Arndt on ${today}: “By email. On public holidays by phone, because the ${SECRET} does not read email then.”`)
    const seen = await read(s, i.id)
    expect(seen.statements.map((x) => x.outcome)).toEqual([{ kind: 'written' }, { kind: 'suggestion', id: suggested!.id, status: 'pending' }])

    await accept(suggested!.id)
    const now = await until(() => rules(s.doc), (r) => r[3]?.[2] === 'confirmed')
    expect(now[3]).toEqual(['REQ-BIL-004', `On public holidays the ${SECRET} is told by phone.`, 'confirmed', 'Anna Arndt'])
    expect((await sourcesOf(s.doc, 'REQ-BIL-004')).map((x) => x.quote)).toEqual([expect.stringContaining('On public holidays by phone')])
    expect((await read(s, i.id)).statements[1]!.outcome).toEqual({ kind: 'suggestion', id: suggested!.id, status: 'accepted' })

    // when her account is deleted, her name goes out of the reason, and what she said stays; nobody else's deletion changes it
    const reasons = async () => (await suggestions(s.doc)).map((x) => x.note)
    await forgetNameInReasons(w.t.db, P.ben.userId)
    expect(await reasons()).toEqual([suggested!.note])
    // another name for a moment, in the longest reason that there may be: its end goes
    const call = async (was: string, now: string) => {
      await w.t.admin`update users set display_name = ${now} where id = ${P.anna.userId}`
      return forgetNameInReasons(w.t.db, P.anna.userId, { was: [was], now })
    }
    const long = suggested!.note!.padEnd(2_000, 'x')
    await w.t.admin`update spec_suggestions set note = ${long} where id = ${suggested!.id}`
    expect(await call('Anna Arndt', 'Annabel $& Arndt')).toBeGreaterThanOrEqual(1)
    expect(await reasons()).toEqual([`${long.replace('Anna Arndt', () => 'Annabel $& Arndt').slice(0, 1_999)}…`])
    expect(await call('Annabel $& Arndt', 'Anna Arndt')).toBeGreaterThanOrEqual(1)
    await w.t.admin`update spec_suggestions set note = ${suggested!.note} where id = ${suggested!.id}`
    // also where somebody else is called the same: it is known to be hers
    const [ben] = await w.t.admin<{ name: string }[]>`select display_name as name from users where id = ${P.ben.userId}`
    await w.t.admin`update users set display_name = 'Anna Arndt' where id = ${P.ben.userId}`
    try {
      await forgetNameInReasons(w.t.db, P.ben.userId)
      expect(await reasons()).toEqual([suggested!.note])
      expect(await forgetNameInReasons(w.t.db, P.anna.userId)).toBeGreaterThanOrEqual(1)
    } finally {
      await w.t.admin`update users set display_name = ${ben!.name} where id = ${P.ben.userId}`
    }
    expect(await reasons()).toEqual([suggested!.note!.replace('Said by Anna Arndt', 'Said by someone who has left')])
    expect(await forgetNameInReasons(w.t.db, P.anna.userId)).toBe(0)
  })

  test('that says yes to a rule whose check needs two people counts, and is not called confirmed before the second one said so too', async () => {
    const s = await scene()
    const mail = FeatureRuleList.parse((await app.call(P.editor, 'GET', `${org()}/documents/${s.doc}/rules`)).body).items.find((r) => r.ref === 'REQ-BIL-003')
    const sent = await app.call(P.editor, 'POST', `${org()}/spec-projects/${s.id}/rule-checks`, { areas: [{ documentId: s.doc, personIds: [P.anna.userId, P.ben.userId], ruleIds: [mail!.id] }], needed: 2 })
    expect(sent.status).toBe(200)
    const i = await asked(s)
    script = () => understood({ sentences: [{ what: 'same', rule: 'R3', words: 'By email' }] })
    await say(s, i.q[0]!, { answer: 'said', option: 'By email' })
    await settle()
    expect((await decide(s, (await mine(s)).statements[0]!.id, { answer: 'right' })).status).toBe(200)
    expect((await rules(s.doc))[2]!.slice(2)).toEqual(['concluded', null])
    expect((await read(s, i.id)).statements.map((x) => x.outcome)).toEqual([{ kind: 'counted' }])
    const [check] = (await app.call(P.ben, 'GET', `${org()}/spec-projects/${s.id}/rule-checks/mine`)).body.items
    expect((await app.call(P.ben, 'PUT', `${org()}/spec-projects/${s.id}/rule-checks/${check.id}/answer`, { answer: 'right', text: check.rule.text })).status).toBe(200)
    expect((await read(s, i.id)).statements.map((x) => x.outcome)).toEqual([{ kind: 'written' }])
  })

  test('that says something else than the code is an open point for who asked, and the document stays as it is; one about a rule that no code says is a suggestion', async () => {
    const s = await scene()
    const i = await asked(s)
    const before = await markdownOf(s.doc)
    script = ((answers) => () => answers.shift()!)([understood({ sentences: [{ what: 'change', rule: 'R2', text: `The ${SECRET} pays at most 60 euros.`, words: '60 euros since spring' }] }), understood({ sentences: [{ what: 'change', rule: 'R3', text: `The ${SECRET} is told by phone.`, words: 'By phone' }] })])
    await say(s, i.q[1]!, { answer: 'said', text: 'It is 60 euros since spring.' })
    await settle()
    await say(s, i.q[0]!, { answer: 'said', option: 'By phone' })
    await settle()
    const open = await mine(s)
    expect(open.statements.map((x) => [x.rule?.ref, x.readInCode, x.text])).toEqual([['REQ-BIL-003', false, `The ${SECRET} is told by phone.`], ['REQ-BIL-002', true, `The ${SECRET} pays at most 60 euros.`]])
    for (const x of open.statements) await ok(decide(s, x.id, { answer: 'right' }), MyExpertQuestions)
    const [phone, limit] = (await read(s, i.id)).statements
    expect(limit!.outcome).toEqual({ kind: 'point', number: 1 })
    const [point] = (await w.t.admin`select kind, state, source, owner_user_id as owner, rule_ref as ref, (select string_agg(quote, ' | ' order by position) from open_point_sides x where x.point_id = p.id) as sides from open_points p where project_id = ${s.id}`) as Array<Record<string, string>>
    expect(point).toMatchObject({ state: 'open', owner: P.editor.userId, ref: 'REQ-BIL-002' })
    expect(point!.sides).toContain('60 euros')
    expect(await markdownOf(s.doc)).toBe(before)
    const [suggested] = await suggestions(s.doc)
    expect([phone!.outcome, suggested!.before, suggested!.after]).toEqual([{ kind: 'suggestion', id: suggested!.id, status: 'pending' }, expect.stringContaining('email'), expect.stringContaining('phone')])
    // rejected, it stays rejected
    expect((await app.call(P.editor, 'POST', `${org()}/suggestions/${suggested!.id}/reject`, {})).status).toBe(200)
    expect((await read(s, i.id)).statements[0]!.outcome).toMatchObject({ status: 'rejected' })
    expect(await markdownOf(s.doc)).toBe(before)
  })

  test('that says why a rule is as it is becomes a source of the rule, with name and date', async () => {
    const s = await scene()
    const i = await asked(s)
    const at = new Date(w.clock.now)
    script = () => understood({ sentences: [{ what: 'reason', rule: 'R2', text: 'The law allows no more.', words: 'The law allows no more' }] })
    await say(s, i.q[1]!, { answer: 'said', text: 'The law allows no more.' })
    await settle()
    const [reason] = (await mine(s)).statements
    expect(reason).toMatchObject({ what: 'reason', rule: { ref: 'REQ-BIL-002' } })
    await ok(decide(s, reason!.id, { answer: 'right' }), MyExpertQuestions)
    const [source] = await sourcesOf(s.doc, 'REQ-BIL-002')
    expect([source!.quote, JSON.stringify(source).includes('Anna Arndt'), JSON.stringify(source).includes(at.toISOString().slice(0, 10))]).toEqual(['The law allows no more.', true, true])
    // the next interview does not ask for it any more
    await ok(state(s, i.id, 'stopped'), ExpertInterview)
    script = () => asks([])
    await start(s, P.anna)
    await settle()
    expect(prompts.at(-1)).not.toContain(RULES[1])
  })

  test('adds nothing that was not said: a number nobody named and words that are not in the answer are left out, and many own words are shown', async () => {
    const s = await scene()
    const i = await asked(s)
    script = () =>
      understood({
        sentences: [
          { what: 'new', text: 'It takes 14 days.', words: 'a while' },
          { what: 'new', text: 'It takes a while.', words: 'a long time' },
          { what: 'new', text: `Afterwards the accounting department checks every parcel of the ${SECRET} twice.`, words: 'a while' },
        ],
      })
    await say(s, i.q[0]!, { answer: 'said', text: 'It takes a while.' })
    await settle()
    const seen = await read(s, i.id)
    expect(seen.leftOut).toBe(2)
    expect(seen.statements.map((x) => [x.text.startsWith('Afterwards'), x.added.length > 2, x.added.includes('accounting')])).toEqual([[true, true, true]])
    // she says that it is wrong: nothing comes of it
    await ok(decide(s, seen.statements[0]!.id, { answer: 'wrong' }), MyExpertQuestions)
    expect([(await mine(s)).statements, await suggestions(s.doc)]).toEqual([[], []])
    expect((await read(s, i.id)).statements[0]).toMatchObject({ state: 'refused', outcome: null })
  })

  test('counts when the next one is read: the rule has the words that the person said, and is not called right as it was', async () => {
    const s = await scene()
    const i = await asked(s)
    const first = `The ${SECRET} is told by post, not by email.`
    script = () => understood({ sentences: [{ what: 'change', rule: 'R3', text: first, words: 'by post, not by email' }] })
    await say(s, i.q[0]!, { answer: 'said', text: 'They are told by post, not by email.' })
    await settle()
    let prompt = ''
    script = (p) => ((prompt = p), understood({ sentences: [{ what: 'same', rule: 'R3', words: 'every one of them' }] }))
    await say(s, i.q[1]!, { answer: 'said', text: 'It holds for every one of them.' })
    await settle()
    expect(prompt).toContain(`R3 [said before]: (REQ-BIL-003) ${first}`)
    expect(prompt).not.toContain('is told by email.')
    expect((await mine(s)).statements.map((x) => [x.what, x.text])).toEqual([['change', first]])
  })

  test('is corrected by the person: their own words are the rule, also in place of a yes', async () => {
    const s = await scene()
    const i = await asked(s)
    script = () => understood({ sentences: [{ what: 'new', text: `The ${SECRET} waits.`, words: 'waits' }, { what: 'same', rule: 'R3', words: 'email' }] })
    await say(s, i.q[0]!, { answer: 'said', text: 'It waits, and gets an email.' })
    await settle()
    const [fresh, same] = (await mine(s)).statements
    expect(answered(await decide(s, fresh!.id, { answer: 'right', text: 'REQ-XX-1:' }))).toEqual([400, 'validation_failed', null])
    await ok(decide(s, fresh!.id, { answer: 'right', text: `The ${SECRET} waits outside.` }), MyExpertQuestions)
    await ok(decide(s, same!.id, { answer: 'right', text: `The ${SECRET} is told by email and by post.` }), MyExpertQuestions)
    const made = await suggestions(s.doc)
    expect(made.map((x) => x.after)).toEqual([expect.stringContaining('waits outside'), expect.stringContaining('by post')])
    for (const x of made) await accept(x.id)
    const now = await until(() => rules(s.doc), (r) => r[2]?.[2] === 'confirmed' && r[3]?.[2] === 'confirmed')
    expect(now.slice(2)).toEqual([['REQ-BIL-003', `The ${SECRET} is told by email and by post.`, 'confirmed', 'Anna Arndt'], ['REQ-BIL-004', `The ${SECRET} waits outside.`, 'confirmed', 'Anna Arndt']])
  })

  test('has at most one further question; its answer has none', async () => {
    const s = await scene()
    const i = await asked(s)
    const further = { question: `How long is a while for the ${SECRET}?`, context: 'The rule needs a number.', example: '', options: [] }
    script = () => understood({ further })
    await say(s, i.q[0]!, { answer: 'said', text: 'It takes a while.' })
    await settle()
    const open = await mine(s)
    // it comes right after the question it is about
    expect(open.questions.map((q) => [q.kind, q.question, q.follows])).toEqual([['further', further.question, i.q[0]!], ['number', LIMIT.question, null], ['last', LAST_EXPERT_QUESTION, null]])
    script = (prompt) => {
      expect(prompt).toContain('Answer A1: no further question.'.replace('A1:', 'A1 (about F1, rule R3):'))
      expect(prompt).toContain(`Asked before: ${EMAIL.question}`)
      return understood({ sentences: [{ what: 'new', text: 'It takes 3 days.', words: '3 days' }], further })
    }
    await say(s, open.questions[0]!.id, { answer: 'said', text: 'About 3 days.' })
    await settle()
    expect((await mine(s)).questions.map((q) => q.kind)).toEqual(['number', 'last'])
    // answered again, the first question gets no second one either
    script = () => understood({ further: { ...further, question: 'Are you sure?' } })
    await say(s, i.q[0]!, { answer: 'said', text: 'It takes long.' })
    await settle()
    expect((await mine(s)).questions.map((q) => q.kind)).toEqual(['number', 'last'])
  })

  test('#1118: an answer that changes takes the further question nobody answered with it, and the new answer may get its own', async () => {
    const s = await scene()
    const i = await asked(s)
    const further = { question: 'How long is a while?', context: 'The rule needs a number.', example: '', options: [] }
    script = () => understood({ further })
    await say(s, i.q[0]!, { answer: 'said', text: 'It takes a while.' })
    await settle()
    expect((await mine(s)).questions.map((q) => [q.kind, q.question])).toEqual([['further', further.question], ['number', LIMIT.question], ['last', LAST_EXPERT_QUESTION]])
    // the person says something else before they answered it: a question about words they took back would only confuse
    script = (prompt) => {
      expect(prompt).toContain('one further question is possible.')
      return understood({ sentences: [{ what: 'new', text: 'It takes 3 days.', words: '3 days' }], further: { ...further, question: 'Are these working days?' } })
    }
    await say(s, i.q[0]!, { answer: 'said', text: 'It takes 3 days.' })
    await settle()
    expect((await mine(s)).questions.map((q) => [q.kind, q.question, q.follows])).toEqual([['further', 'Are these working days?', i.q[0]!], ['number', LIMIT.question, null], ['last', LAST_EXPERT_QUESTION, null]])
  })

  test('"I do not know, ask Purchasing" names who knows it, and the question goes to a person there', async () => {
    const s = await scene()
    const i = await asked(s)
    // in free text: the agent finds it out
    script = () => understood({ knows: false, who: 'Purchasing' })
    await say(s, i.q[0]!, { answer: 'said', text: 'I do not know, ask Purchasing.' })
    await settle()
    // with the button, and a person of the project
    await say(s, i.q[1]!, { answer: 'unknown', who: 'that would be ben beck' })
    await say(s, i.q[2]!, { answer: 'unknown' })
    const seen = await read(s, i.id)
    expect(seen.questions.map((q) => [q.state, q.who, q.passedTo])).toEqual([['unknown', { words: 'Purchasing', person: null }, null], ['unknown', { words: 'that would be ben beck', person: { id: P.ben.userId, name: 'Ben Beck' } }, null], ['unknown', null, null]])
    // nothing else is open: it is done, and says that two questions wait for the editor
    expect([seen.state, (await listed(s))[0]!.counts]).toEqual(['done', { questions: 3, waiting: 0, statements: 0, attention: 2 }])
    expect((await told(s, 'done')).map((t) => [t.to, t.payload])).toEqual([[P.editor.userId, { projectId: s.id, projectKey: s.key, interviewId: i.id, count: 0, actorName: 'Anna Arndt' }]])

    const pass = (q: string, who: Person, by = P.editor) => app.call(by, 'POST', `${interviews(s)}/${i.id}/questions/${q}/pass`, { personId: who.userId })
    expect(answered(await pass(i.q[0]!, P.anna))).toEqual([400, 'validation_failed', null])
    expect(answered(await pass(i.q[0]!, P.viewer))).toEqual([400, 'validation_failed', null])
    const passed = await ok(pass(i.q[0]!, P.ben), ExpertInterview)
    expect(passed.questions[0]!.passedTo).toEqual({ id: P.ben.userId, name: 'Ben Beck' })
    expect(answered(await pass(i.q[0]!, P.ben))).toEqual([409, 'conflict', 'state'])
    await ok(pass(i.q[1]!, P.ben), ExpertInterview)
    // one interview for Ben, with both questions and the last one
    const bens = await mine(s, P.ben)
    expect(bens.questions.map((q) => [q.kind, q.question, q.options, q.rule?.ref ?? null])).toEqual([['rule', EMAIL.question, EMAIL.options!, 'REQ-BIL-003'], ['number', LIMIT.question, [], 'REQ-BIL-001'], ['last', LAST_EXPERT_QUESTION, [], null]])
    // one message a day about what is passed on
    expect((await told(s, 'sent')).map((t) => [t.to === P.ben.userId, t.payload.count])).toEqual([[false, 3], [true, 1]])
    expect((await listed(s)).map((x) => [x.expert!.name, x.counts.attention])).toEqual([['Ben Beck', 0], ['Anna Arndt', 0]])
  })

  test('is changed before anybody confirmed what came of it: only the last one counts', async () => {
    const s = await scene()
    const i = await asked(s)
    // she changes it before the agent read the first one
    script = () => understood({ sentences: [{ what: 'new', text: 'First.', words: 'First' }] })
    await say(s, i.q[0]!, { answer: 'said', text: 'First.' })
    await say(s, i.q[0]!, { answer: 'said', text: 'Second.' })
    script = (prompt) => understood({ sentences: [{ what: 'new', text: prompt.includes('Second.') ? 'Second.' : 'First.', words: prompt.includes('Second.') ? 'Second' : 'First' }] })
    await settle()
    expect((await mine(s)).statements.map((x) => x.text)).toEqual(['Second.'])
    await say(s, i.q[0]!, { answer: 'unknown' })
    expect([(await mine(s)).statements, (await mine(s)).answered.map((q) => q.mayChange)]).toEqual([[], [true]])
    // read again after the no
    await say(s, i.q[0]!, { answer: 'said', text: 'Second.' })
    await settle()
    await ok(decide(s, (await mine(s)).statements[0]!.id, { answer: 'right' }), MyExpertQuestions)
    expect(answered(await put(s, P.anna, i.q[0]!, { answer: 'unknown' }))).toEqual([409, 'conflict', 'state'])
  })

  test('refuses what it is not: an option that was not offered, nothing at all, too much', async () => {
    const s = await scene()
    const i = await asked(s)
    for (const body of [{ answer: 'said', option: 'By pigeon' }, { answer: 'said', text: '  ' }, { answer: 'said', text: 'x'.repeat(EXPERT_INTERVIEW_LIMITS.answerChars + 1) }, { answer: 'unknown', who: 'x'.repeat(EXPERT_INTERVIEW_LIMITS.whoChars + 1) }, { answer: 'maybe' }])
      expect(answered(await put(s, P.anna, i.q[0]!, body))).toEqual([400, 'validation_failed', null])
    // somebody else's question is not there for them
    for (const who of [P.ben, P.editor]) expect(answered(await put(s, who, i.q[0]!, { answer: 'unknown' }))).toEqual([404, 'not_found', null])
  })

  test('waits when the agent cannot read it now, and is read when somebody asks for it', async () => {
    const s = await scene()
    const i = await asked(s)
    on['specs.agent_drafting'] = false
    script = () => understood({ sentences: [{ what: 'new', text: 'It waits.', words: 'waits' }] })
    await say(s, i.q[0]!, { answer: 'said', text: 'It waits.' })
    let seen = await read(s, i.id)
    expect([seen.error, seen.unread, seen.reading, (await listed(s))[0]!.counts.attention]).toEqual(['feature_disabled', 1, false, 1])
    delete on['specs.agent_drafting']
    script = () => 'nothing'
    await ok(app.call(P.editor, 'POST', `${interviews(s)}/${i.id}/read`), ExpertInterview)
    await settle()
    seen = await read(s, i.id)
    expect([seen.error, seen.unread, seen.statements]).toEqual(['no_verdict', 1, []])
    script = () => understood({ sentences: [{ what: 'new', text: 'It waits.', words: 'waits' }] })
    await ok(app.call(P.editor, 'POST', `${interviews(s)}/${i.id}/read`), ExpertInterview)
    await settle()
    seen = await read(s, i.id)
    expect([seen.error, seen.unread, seen.statements.length]).toEqual([null, 0, 1])
  })
})

// ── what finds no place, and who may ────────────────────────────────────────

describe('a sentence without a place', () => {
  test('waits for the editor, who names the feature, tries it again or leaves it out', async () => {
    const s = await scene()
    const i = await asked(s)
    script = () => understood({ sentences: [{ what: 'new', feature: null, text: 'Stock is counted by hand.', words: 'counted by hand' }, { what: 'new', feature: null, text: 'Nobody counts.', words: 'by hand' }] })
    await say(s, i.q[2]!, { answer: 'said', text: 'Stock is counted by hand.' })
    await settle()
    for (const x of (await mine(s)).statements) await ok(decide(s, x.id, { answer: 'right' }), MyExpertQuestions)
    const [counted, nobody] = (await read(s, i.id)).statements
    expect([counted!.outcome, (await listed(s))[0]!.counts.attention]).toEqual([{ kind: 'waiting', problem: 'no_feature' }, 2])
    const place = (id: string, body: object, by = P.editor) => app.call(by, 'POST', `${interviews(s)}/${i.id}/statements/${id}/place`, body)
    expect(answered(await place(counted!.id, { documentId: crypto.randomUUID() }))).toEqual([400, 'validation_failed', null])
    const other = await aFeature(await aProject())
    expect(answered(await place(counted!.id, { documentId: other }))).toEqual([400, 'validation_failed', null])
    const placed = await ok(place(counted!.id, { documentId: s.doc }), ExpertInterview)
    expect(placed.statements[0]).toMatchObject({ feature: { id: s.doc }, outcome: { kind: 'suggestion', status: 'pending' } })
    // in the editor's name, with the expert as its source
    expect((await suggestions(s.doc)).map((x) => [x.author, x.after.includes('REQ-BIL-004: Stock is counted by hand.'), x.note?.startsWith('Said by Anna Arndt on ')])).toEqual([[P.editor.userId, true, true]])
    expect(answered(await place(counted!.id, { leave: true }))).toEqual([409, 'conflict', 'state'])
    expect((await ok(place(nobody!.id, { leave: true }), ExpertInterview)).statements[1]!.outcome).toEqual({ kind: 'waiting', problem: 'left' })
    expect((await w.t.admin`select actor_id from audit_events where action = 'specs.expert_interview.left' and target_id = ${i.id}`) as unknown[]).toEqual([{ actor_id: P.editor.userId }])
    expect((await listed(s))[0]!.counts.attention).toBe(0)
    await accept((await suggestions(s.doc))[0]!.id)
    await until(() => rules(s.doc), (r) => r[3]?.[3] === 'Anna Arndt')
  })

  test('is said for a rule that reads otherwise by now, and for one that is gone', async () => {
    const s = await scene()
    const i = await asked(s)
    script = () => understood({ sentences: [{ what: 'same', rule: 'R3', words: 'email' }, { what: 'change', rule: 'R1', text: `The ${SECRET} ships within a week.`, words: 'within a week' }] })
    await say(s, i.q[0]!, { answer: 'said', text: 'By email, and it ships within a week.' })
    await settle()
    const open = (await mine(s)).statements
    await write(s.doc, FEATURE(RULES[1], `REQ-BIL-003: The ${SECRET} is told by letter.`))
    for (const x of open) await ok(decide(s, x.id, { answer: 'right' }), MyExpertQuestions)
    const seen = await read(s, i.id)
    expect(seen.statements.map((x) => x.outcome?.kind)).toEqual(['waiting', 'suggestion'])
    // the rule that is gone comes back as a new one
    expect((await suggestions(s.doc)).map((x) => x.after)).toEqual([expect.stringMatching(/REQ-BIL-\d+: .* within a week/)])
  })

  test('an approved document gets suggestions as every other: what counts stays approved', async () => {
    const s = await scene()
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${s.doc}`
    const i = await asked(s)
    script = () => understood({ sentences: [{ what: 'new', text: 'It waits.', words: 'waits' }] })
    await say(s, i.q[0]!, { answer: 'said', text: 'It waits.' })
    await settle()
    await ok(decide(s, (await mine(s)).statements[0]!.id, { answer: 'right' }), MyExpertQuestions)
    expect((await read(s, i.id)).statements[0]!.outcome).toMatchObject({ kind: 'suggestion' })
    expect(((await w.t.admin`select lock from spec_documents where id = ${s.doc}`) as Array<{ lock: string }>)[0]!.lock).toBe('approved')
  })
})

describe('who may', () => {
  test('editors ask, the person answers their own, and nobody else sees either', async () => {
    const s = await scene()
    const i = await asked(s)
    for (const [who, status] of [[P.anna, 403], [P.viewer, 403], [P.stranger, 404], [P.outsider, 404]] as const) {
      expect([who === P.anna, (await app.call(who, 'GET', interviews(s))).status, (await app.call(who, 'GET', `${interviews(s)}/${i.id}`)).status, (await start(s, P.ben, [], who)).status]).toEqual([who === P.anna, status, status, status])
    }
    expect((await mine(s, P.viewer)).questions).toEqual([])
    expect((await app.call(P.outsider, 'GET', questions(s))).status).toBe(404)
    expect((await app.call(P.outsider, 'GET', `${org(B)}/spec-projects/${s.id}/expert-interviews`)).status).toBe(404)
    // another project of the same organisation does not know it
    const other = await aProject()
    expect((await app.call(P.editor, 'GET', `${interviews(other)}/${i.id}`)).status).toBe(404)
    expect((await put(other, P.anna, i.q[0]!, { answer: 'unknown' })).status).toBe(404)
    // only for people who can answer
    for (const who of [P.viewer, P.stranger, P.outsider]) expect(answered(await start(s, who))).toEqual([400, 'validation_failed', null])
  })

  test('#2544: once the system is switched off, who asked reads the questions and answers still, and nobody asks or answers', async () => {
    const s = await scene()
    const i = await asked(s)
    await say(s, i.q[0]!, { answer: 'said', text: `The ${SECRET} is told by phone.` })
    // whether the person could answer is another thing: nobody can now
    const reads = (who: Person) => Promise.all([interviews(s), `${interviews(s)}/${i.id}`].map(async (url) => {
      const res = await app.call(who, 'GET', url)
      return { status: res.status, body: JSON.parse(JSON.stringify(res.body, (key, value: unknown) => (key === 'expertActive' ? undefined : value))) as unknown }
    }))
    const before = (await reads(P.editor)).map((r) => r.body)
    expect(JSON.stringify(before[1])).toContain('is told by phone')
    const open = await switchOff(w.t.admin, A, s.id)
    for (const who of [P.editor, P.owner]) expect((await reads(who)).map((r) => [r.status, r.body])).toEqual(before.map((body) => [200, body]))
    for (const who of [P.anna, P.viewer]) expect((await reads(who)).map((r) => r.status)).toEqual([403, 403])
    for (const res of [await start(s, P.ben), await state(s, i.id, 'stopped'), await put(s, P.anna, i.q[1]!, { answer: 'unknown' })]) expect(answered(res).slice(0, 2)).toEqual([403, 'forbidden'])
    await open()
    expect((await reads(P.editor)).map((r) => r.body)).toEqual(before)
  })

  test('a person who left: what waits goes to somebody else, and the interview is done', async () => {
    const s = await scene()
    const i = await asked(s, [EMAIL])
    const pass = (q: string) => app.call(P.editor, 'POST', `${interviews(s)}/${i.id}/questions/${q}/pass`, { personId: P.ben.userId })
    // she may still answer it herself
    expect(answered(await pass(i.q[0]!))).toEqual([409, 'conflict', 'state'])
    await change((tx) => removeMember(tx, sctx, person(P.owner), s.id, P.anna.userId))
    expect([(await read(s, i.id)).expertActive, (await app.call(P.anna, 'GET', questions(s))).status]).toEqual([false, 404])
    await ok(pass(i.q[0]!), ExpertInterview)
    expect((await ok(pass(i.q[1]!), ExpertInterview)).state).toBe('done')
    expect((await mine(s, P.ben)).questions.map((q) => q.question)).toEqual([EMAIL.question, LAST_EXPERT_QUESTION, LAST_EXPERT_QUESTION])
  })

  test('the switch, and the checks of rules that it needs, turn it off; nothing is lost', async () => {
    const s = await scene()
    const i = await asked(s)
    for (const flag of ['specs.expert_interviews', 'specs.rule_checks']) {
      on[flag] = false
      expect(answered(await app.call(P.editor, 'GET', interviews(s))).slice(0, 2)).toEqual([403, 'feature_disabled'])
      expect(answered(await put(s, P.anna, i.q[0]!, { answer: 'unknown' })).slice(0, 2)).toEqual([403, 'feature_disabled'])
      expect(answered(await app.call(P.anna, 'GET', questions(s))).slice(0, 2)).toEqual([403, 'feature_disabled'])
      delete on[flag]
    }
    expect((await mine(s)).questions.length).toBe(3)
  })

  test('the home of the project shows the person what waits for them, and nobody else', async () => {
    const s = await scene()
    const home = async (who: Person) => ProjectHome.parse((await app.call(who, 'GET', `${org()}/spec-projects/${s.id}/home`)).body).needsAttention.expertQuestions
    const none = { count: 0, items: [] }
    expect(await home(P.anna)).toEqual(none)
    const i = await asked(s)
    expect(await home(P.anna)).toEqual({ count: 1, items: [{ waiting: 3, toRead: 0, sentAt: expect.any(String), sentByName: 'Eve Editor' }] })
    script = () => understood({ sentences: [{ what: 'same', rule: 'R3', words: 'By email' }] })
    await say(s, i.q[0]!, { answer: 'said', option: 'By email' })
    await settle()
    expect((await home(P.anna)).items[0]).toMatchObject({ waiting: 2, toRead: 1 })
    expect(await home(P.ben)).toEqual(none)
    on['specs.expert_interviews'] = false
    expect(await home(P.anna)).toEqual(none)
  })

  test('an agent job of an interview is not started by hand, and its report names no question', async () => {
    const s = await scene()
    for (const kind of ['expert_questions', 'expert_answers']) expect((await app.call(P.editor, 'POST', `${org()}/spec-projects/${s.id}/agent-jobs`, { kind })).status).toBe(400)
    await asked(s)
    const jobs = await app.call(P.editor, 'GET', `${org()}/spec-projects/${s.id}/agent-jobs`)
    expect(jobs.status).toBe(200)
    expect(JSON.stringify(jobs.body)).toContain('expert_questions')
    expect(JSON.stringify(jobs.body)).not.toContain(SECRET)
  })
})
