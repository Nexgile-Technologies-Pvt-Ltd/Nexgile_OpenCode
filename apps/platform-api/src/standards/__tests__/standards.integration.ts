/**
 * DSI-2 (#1096) on PostgreSQL: the company's standards for designs, from a knowledge file to the finding on a design
 * and the exception that takes it away. The routes run in a real app of the test world; the agent job is claimed from
 * the `jobs` table and run as the worker runs it, with PLT-15's fake runner answering `specs:runAgentJob`; the designs
 * live in real collaboration rooms, so comments stand on their passages.
 *
 * - Reading a file: numbered rules, must and should, a new version (new, changed, moved, retired and returned rules;
 *   what the organisation chose for a rule stays), a file that cannot be read any more, a note half written.
 * - The check: ten rules of which two are broken: both found with their passage and nothing else, one in doubt; the
 *   prompt; comments; a design that keeps a rule again; a changed rule checks that rule only; kinds of project; edits,
 *   quiet time, once an hour, a failed check, a requested review.
 * - Exceptions with a fake clock: asked for, decided by the rule's owner only (a project's Owner cannot), counts
 *   through its last day, comes back without a new check, extended, ended early, the question before the end.
 * - Rights of every role, another organisation, limits (the day's cost, the files, the hourly rate), the kill switch.
 * No rule, passage or reason may reach a log line, an audit row, an activity row or a job payload.
 * Run by `bun run test:platform standards` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { DesignStandards, ProjectStandards, StandardException, Standards, STANDARDS_API_LIMITS, StandardsOverview } from '@nexgile/platform-client'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { shareAiConnection } from '../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../test/helpers/fake-runner-calls.ts'
import { switchOff } from '../../../test/helpers/switched-off.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../audit/sink.ts'
import type { SpecsAgentConfig } from '../../config.ts'
import { changeFlag } from '../../flags/store.ts'
import { breakTags, chunkMarkdown, tailOf } from '../../knowledge/chunker.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { createRunnerServices, type RunnerServices } from '../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../modules/runners/providers/fake.ts'
import { agentJobWaitsIdle, registerAgentJobJobs } from '../../specs/agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../../specs/agent-jobs/env.ts'
import { configureAgentJobs, DISPATCH_JOB, type AgentJobsEnv } from '../../specs/agent-jobs/service.ts'
import { applyServerChange, startCollab, type CollabService } from '../../specs/collab/index.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { CHECK_MAX_USD, STANDARDS_CHECK_KIND, STANDARDS_COST_LIMIT_KEY } from '../checks.ts'
import { DESIGN_QUIET_MS, standardsSweepEnv, startStandards, sweepOrganisation, sweepStandards, type StandardsSweepEnv } from '../sweep.ts'

setDefaultTimeout(60_000)

const ENGINE_WS = 'engine-ws-1'
const DAY = 86_400_000
const MINUTE = 60_000

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
let runners: RunnerServices
let runner: FakeRunnerCalls
let env: AgentJobsEnv
let sweepEnv: StandardsSweepEnv
let queue: JobQueue
let collab: CollabService
let sctx: SpecsContext
let stopReviews: () => void
let A = ''
let B = ''
const registry = new JobRegistry()
const apps: WorldApp[] = []
/** `lead` and `architect` are members of the organisation without a role on the projects; `lead` owns project rules nowhere. */
const P = {} as Record<'orgOwner' | 'orgAdmin' | 'architect' | 'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'stranger' | 'outsider', Person>
const cfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 500, orgConcurrentJobs: 50, personJobsPerHour: 1000, mcpUrl: 'http://localhost:8080/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 180_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 60, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }

const requests: SpecAgentJobRequest[] = []
/** What the agent answers; by default what `verdicts` says about each rule of the prompt, else "does not apply". */
let script: (req: SpecAgentJobRequest) => Partial<SpecAgentJobResult> = () => ({ reply: answer({}) })

const run = Date.now().toString(36)
/** Words of the rules, the designs and the reasons: none may be in a log line, an audit row or a payload. */
const WORDS = [`quokka${run}`, `narwhal${run}`, `pangolin${run}`]

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'std')
  A = c.orgA.id
  B = c.orgB.id
  P.orgOwner = c.members.A.owner
  P.orgAdmin = c.members.A.admin
  P.outsider = c.members.B.owner
  for (const [name, role] of [['architect', 'viewer'], ['owner', 'editor'], ['admin', 'editor'], ['editor', 'editor'], ['commenter', 'editor'], ['viewer', 'editor'], ['stranger', 'editor']] as const) {
    P[name] = await w.signIn(uniqueEmail(`std-${name}`, 'a.test'))
    await addMember(w, A, P[name], role)
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxSpecsPerProject: 1000, maxDocumentsPerProject: 5000 }, now: () => w.clock.now }
  collab = await startCollab({
    db: w.t.db,
    config: { ...w.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 30, materializeMaxMs: 200, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: w.deps.logger,
    authenticator: w.app().deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:runAgentJob', (args) => {
    const req = args[1] as SpecAgentJobRequest
    requests.push(req)
    const sessionId = `session-${requests.length}`
    setTimeout(() => runner.push('specs:agentJobFinished', [ENGINE_WS, { jobId: req.jobId, sessionId, ok: true, usage: { model: 'deepseek-chat', inputTokens: 1200, outputTokens: 800, costUsd: 0.01 }, ...script(req) }]), 5)
    return { sessionId }
  })
  runner.onCall('specs:cancelAgentJob', () => ({ stopped: true }))
  runners = createRunnerServices({
    config: { ...w.config, runners: { ...w.config.runners, maxRunning: 200, maxWorkspaces: 200 } },
    db: w.t.db,
    logger: w.deps.logger,
    metrics: w.deps.metrics,
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    keys: w.deps.keys,
    now: () => w.clock.now,
    provider: new FakeRunnerProvider(),
    inProcess: false,
  })
  env = { ...agentJobsEnvOf(w.deps), config: cfg, flagEnabled: () => true, runnerCalls: runner.deps, runners, waitPollMs: 25, flagPollMs: 100 }
  configureAgentJobs(env)
  registerAgentJobJobs(registry)
  sweepEnv = { ...standardsSweepEnv(w.deps), jobs: () => env, now: () => w.clock.now }
  stopReviews = startStandards(() => sweepEnv)
  queue = createJobQueue(w.t.db)
  await shareAiConnection(w, P.orgOwner, A)
}, 120_000)

/** The sessions outlive the clock's jumps of days and months. */
const staySignedIn = () => w.t.admin`update user_sessions set idle_expires_at = ${new Date(w.clock.now + 400 * DAY)}, absolute_expires_at = ${new Date(w.clock.now + 400 * DAY)}`

beforeEach(async () => {
  api = w.app({ deps: { flags: w.deps.flags } })
  apps.push(api)
  script = () => ({ reply: answer({}) })
  // these tests move the clock by days and months, and every project gets an agent workspace of its own
  await staySignedIn()
  await w.t.admin`update workspaces set desired_state = 'stopped', state = 'stopped' where desired_state = 'running'`
})

afterAll(async () => {
  stopReviews?.()
  configureAgentJobs(null)
  await agentJobWaitsIdle()
  await collab?.close()
  await runners?.close()
  const logs = [...(w?.lines ?? []), ...apps.flatMap((a) => a.lines)].join('\n')
  const audit = ((await w.t.admin`select details::text as t from audit_events`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const payloads = ((await w.t.admin`select payload::text as t from jobs union all select payload::text from notifications`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  await w?.close()
  expect(WORDS.filter((s) => logs.includes(s) || audit.includes(s) || payloads.includes(s))).toEqual([])
}, 60_000)

// ── helpers ─────────────────────────────────────────────────────────────────

const org = (id = A) => `/api/v1/orgs/${id}`
const call = (who: Person | null, method: string, path: string, body?: unknown) => api.call(who, method, path, body)
async function ok(who: Person, method: string, path: string, body?: unknown, status = 200) {
  const res = await call(who, method, path, body)
  if (res.status !== status) throw new Error(`${method} ${path} answered ${res.status} ${res.text}`)
  return res.body
}
const refusal = async (who: Person | null, method: string, path: string, body?: unknown) => {
  const res = await call(who, method, path, body)
  return [res.status, res.body?.error?.code ?? null, res.body?.error?.details?.reason ?? res.body?.error?.details?.limit ?? null].filter((v) => v !== null)
}
const day = (days: number) => new Date(w.clock.now + days * DAY).toISOString().slice(0, 10)

let files = 0
/** A knowledge file (or note) of the organisation with `markdown` as its converted text. */
async function aFile(markdown: string, o: { name?: string; orgId?: string; projectId?: string; status?: string; kind?: 'file' | 'note' } = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  const orgId = o.orgId ?? A
  await w.t.admin`
    insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by, created_at, updated_at)
    values (${id}, ${orgId}, ${o.projectId ?? null}, ${o.name ?? `standards-${++files}.md`}, ${o.kind ?? 'file'}, 1, ${o.status ?? 'ready'}, ${P.orgOwner.userId}, ${new Date(w.clock.now)}, ${new Date(w.clock.now)})`
  await indexed(orgId, id, 1, markdown, o.projectId)
  return id
}
/** The file's text in the index, cut into pieces as the ingest cuts it. */
async function indexed(orgId: string, fileId: string, version: number, markdown: string, projectId?: string): Promise<void> {
  for (const c of chunkMarkdown(markdown)) {
    await w.t.admin`
      insert into knowledge_chunks (org_id, file_id, version, project_id, ordinal, heading_path, heading_text, text)
      values (${orgId}, ${fileId}, ${version}, ${projectId ?? null}, ${c.ordinal}, array(select jsonb_array_elements_text((${{ path: c.headingPath }}::jsonb) -> 'path')), ${breakTags(c.headingText)}, ${breakTags(c.text)})`
  }
}
/** A new version of the file, as the ingest writes it. */
async function newVersion(fileId: string, markdown: string): Promise<void> {
  await w.t.admin`delete from knowledge_chunks where file_id = ${fileId}`
  const [f] = (await w.t.admin`update knowledge_files set current_version = current_version + 1, status = 'ready', updated_at = ${new Date(w.clock.now)} where id = ${fileId} returning org_id, current_version`) as [{ org_id: string; current_version: number }]
  await indexed(f.org_id, fileId, f.current_version, markdown)
}

const TEN = [
  `1. Every service must keep customer data in the EU region quokka${run}.`,
  '2. Every public API must require OAuth 2.0.',
  '3. Services must not share a database.',
  '4. Personal data must be encrypted at rest with AES-256.',
  '5. Every service must have a health check route.',
  '6. Dates in APIs should be ISO 8601 in UTC.',
  '7. Queues should have a dead letter queue.',
  '8. Every design must name its on-call team.',
  '9. Secrets must live in the vault.',
  '10. Services should log in JSON.',
]
const BROKEN_1 = 'Orders are kept in the us-east-1 region, next to the old warehouse.'
const BROKEN_3 = `The billing service reads the orders tables directly, narwhal${run}.`
const DESIGN = ['# Design', '', '## Storage', '', BROKEN_1, 'All columns with personal data are encrypted with AES-256.', '', '## Billing', '', BROKEN_3, '', '## API', '', 'Partners call GET /orders with an OAuth 2.0 token.', ''].join('\n')

type Verdicts = Record<string, { verdict: string; passage?: string; why?: string }>
/** The agent's answer: `verdicts` by rule key, every other rule of the prompt does not apply. */
function answer(verdicts: Verdicts, keys: readonly string[] = []): string {
  const all = [...new Set([...Object.keys(verdicts), ...keys])]
  return `I read the design.\n\n\`\`\`json\n${JSON.stringify({ results: all.map((rule) => ({ rule, ...(verdicts[rule] ?? { verdict: 'not_applicable' }) })) })}\n\`\`\`\n`
}
const keysOf = (req: SpecAgentJobRequest): string[] => [...req.prompt.matchAll(/<untrusted_rule key="([^"]+)"/g)].map((m) => m[1]!)
/** The agent reads the design in the prompt: rules 1 and 3 are broken while their passages are there, 8 is in doubt. */
const honest = (req: SpecAgentJobRequest): Partial<SpecAgentJobResult> => {
  const has = (s: string) => req.prompt.includes(s)
  return {
    reply: answer(
      Object.fromEntries(
        keysOf(req).map((k) => {
          const n = k.replace(/^[A-Z]+/, '')
          if (n === '1' && has(BROKEN_1)) return [k, { verdict: 'breaks', passage: BROKEN_1, why: 'us-east-1 is not in the EU.' }]
          if (n === '3' && has(BROKEN_3)) return [k, { verdict: 'breaks', passage: BROKEN_3, why: 'Billing and orders share tables.' }]
          if (n === '4') return [k, { verdict: 'keeps', passage: 'All columns with personal data are encrypted with AES-256.' }]
          if (n === '2') return [k, { verdict: 'keeps', passage: 'Partners call GET /orders with an OAuth 2.0 token.' }]
          if (n === '8') return [k, { verdict: 'unclear', why: 'The design names no team.' }]
          return [k, { verdict: 'not_applicable' }]
        }),
      ),
    ),
  }
}

interface Project {
  id: string
  key: string
  specId: string
  slug: string
  design: string
}
let projects = 0
async function aProject(o: { markdown?: string } = {}): Promise<Project> {
  const key = `ST${String.fromCharCode(65 + (projects % 26))}${String.fromCharCode(65 + (Math.floor(projects / 26) % 26))}`
  projects++
  const p = await w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const project = await createProject(tx, sctx, actor, { name: `Standards ${key}`, key, description: 'DSI-2', visibility: 'private' })
      for (const [who, role] of [['admin', 'admin'], ['editor', 'editor'], ['commenter', 'commenter'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, actor, project.id, P[who].userId, role)
      const { spec, documents } = await createSpec(tx, sctx, actor, project.id, { name: `Checkout ${key}`, type: 'feature', description: 'A shop' })
      return { id: project.id, key, specId: spec.id, slug: spec.slug, design: documents.find((d) => d.kind === 'design')?.id ?? '' }
    },
    { userId: P.owner.userId },
  )
  if (!p.design) p.design = (await ok(P.editor, 'POST', `${org()}/specs/${p.specId}/phases/design/start`, {}, 201).catch(() => ({ document: { id: '' } }))).document?.id ?? ''
  await write(p.design, o.markdown ?? DESIGN)
  return p
}

async function until<T>(read: () => Promise<T | null | undefined | false>, what: string, ms = 10_000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = await read()
    if (v) return v
    if (Date.now() > end) throw new Error(`waited for ${what}`)
    await Bun.sleep(20)
  }
}

const markdownOf = async (id: string) => ((await w.t.admin`select markdown from spec_documents where id = ${id}`) as [{ markdown: string }])[0].markdown
/** The design's text through its room, edited `at` (the test's clock; the store writes the database's). */
async function write(documentId: string, markdown: string, who: Person = P.editor): Promise<void> {
  const before = await markdownOf(documentId)
  await applyServerChange(A, documentId, { kind: 'person', actorUserId: who.userId } as never, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'server'))
  if (before.trim() !== markdown.trim()) await until(async () => (await markdownOf(documentId)) !== before, 'the design stored')
  await until(async () => (await markdownOf(documentId)).trim() === markdown.trim() || null, 'the whole design stored')
  await w.t.admin`update spec_documents set updated_at = ${new Date(w.clock.now)} where id = ${documentId}`
}

async function settings(o: Partial<{ enabled: boolean; dailyCostUsd: number; kinds: string[] }> = {}): Promise<Standards> {
  const now = Standards.parse(await ok(P.orgOwner, 'GET', `${org()}/standards`))
  return Standards.parse(await ok(P.orgOwner, 'PUT', `${org()}/standards/settings`, { version: now.version, enabled: o.enabled ?? true, dailyCostUsd: o.dailyCostUsd ?? 100, kinds: o.kinds ?? now.kinds }))
}
const standards = async (who = P.orgOwner) => Standards.parse(await ok(who, 'GET', `${org()}/standards`))
const mark = async (fileId: string, ownerId?: string) => Standards.parse(await ok(P.orgOwner, 'POST', `${org()}/standards`, { fileId, ...(ownerId ? { ownerId } : {}) }, 201)).files.find((f) => f.fileId === fileId)!
/** Takes every standards file away again, so that the next test starts with its own. */
async function noStandards(): Promise<void> {
  await agentJobWaitsIdle()
  await w.t.admin`delete from design_standards where org_id = ${A}`
  await w.t.admin`delete from knowledge_files where org_id = ${A}`
  await w.t.admin`delete from design_standard_settings where org_id = ${A}`
  await w.t.admin`delete from agent_jobs where org_id = ${A} and kind = ${STANDARDS_CHECK_KIND}`
  await w.t.admin`update spec_projects set standards_kinds = '{}' where org_id = ${A}`
}

const designView = async (p: Project, who = P.editor) => DesignStandards.parse(await ok(who, 'GET', `${org()}/documents/${p.design}/standards`))
const projectView = async (p: Project, who = P.editor) => ProjectStandards.parse(await ok(who, 'GET', `${org()}/spec-projects/${p.id}/standards`))
const overview = async (who = P.orgOwner) => StandardsOverview.parse(await ok(who, 'GET', `${org()}/standards/overview`))
const byNumber = (v: DesignStandards) => Object.fromEntries(v.rows.map((r) => [r.rule.number, r.exception ? `${r.verdict}+exception` : r.verdict]))

async function dispatchAll(): Promise<void> {
  const def = registry.get(DISPATCH_JOB)!
  const errors: string[] = []
  for (const job of await queue.claim('test-worker', [DISPATCH_JOB], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind: DISPATCH_JOB, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'test-worker')
    } catch (err) {
      await queue.fail(job.id, 'test-worker', err)
      errors.push((err as Error).message)
    }
  }
  await agentJobWaitsIdle()
  expect(errors).toEqual([])
}
/** Check now, run to its end. */
async function check(p: Project, who = P.editor): Promise<DesignStandards> {
  const started = DesignStandards.parse(await ok(who, 'POST', `${org()}/documents/${p.design}/standards/check`, {}, 202))
  expect(started.state).toBe('running')
  await dispatchAll()
  return designView(p)
}
/** One round of the sweep, and the checks it started. */
async function sweep() {
  const done = await sweepOrganisation(sweepEnv, A)
  await dispatchAll()
  return done
}

interface Thread {
  id: string
  status: string
  quote: string | null
  type: string
  source: string
  bodies: string[]
}
const threadsOf = async (documentId: string): Promise<Thread[]> =>
  (await w.t.admin`
    select t.id, t.status, t.anchor->'quote'->>'exact' as quote, t.anchor->>'type' as type, min(c.source) as source, array_agg(c.body order by c.created_at, c.id) as bodies
    from spec_comment_threads t join spec_comments c on c.thread_id = t.id where t.document_id = ${documentId} group by t.id order by t.created_at, t.id`) as Thread[]
const checksOf = async (documentId: string) =>
  (await w.t.admin`select cause, status, reason, cardinality(rule_ids) as rules, requested_by from design_standard_checks where document_id = ${documentId} order by created_at, id`) as Array<{ cause: string; status: string; reason: string | null; rules: number; requested_by: string }>
const ruleOf = (s: { files: Standards['files'] }, number: string) => s.files.flatMap((f) => f.rules).find((r) => r.number === number)!
async function setFlag(on: boolean): Promise<void> {
  await changeFlag(w.t.db, 'specs.company_standards', (before) => ({ ...(before ?? {}), enabled: on }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `DSI-2 test: ${on ? 'on' : 'off'}` })
  await w.deps.flags.refresh()
}

// ── the file ────────────────────────────────────────────────────────────────

describe('reading a standards file', () => {
  test('its numbered rules are there at once, with must and should; a new version adds, changes, retires and brings back rules, and what was chosen for a rule stays', async () => {
    await noStandards()
    const fileId = await aFile(TEN.join('\n'), { name: 'Company standards.md' })
    const file = await mark(fileId, P.architect.userId)
    expect(file).toMatchObject({ status: 'ready', name: 'Company standards.md', owner: { userId: P.architect.userId }, problems: [] })
    expect(file.rules.map((r) => [r.number, r.level])).toEqual([['1', 'must'], ['2', 'must'], ['3', 'must'], ['4', 'must'], ['5', 'must'], ['6', 'should'], ['7', 'should'], ['8', 'must'], ['9', 'must'], ['10', 'should']])
    expect(file.rules[0]).toMatchObject({ text: TEN[0]!.slice(3), owner: { userId: P.architect.userId }, ownOwner: false, kinds: [], broken: 0, exceptions: 0 })

    await settings({ kinds: ['Web app', 'Batch job'] })
    const seven = file.rules[6]!
    await ok(P.orgAdmin, 'PATCH', `${org()}/standard-rules/${seven.id}`, { level: 'must', kinds: ['Batch job'], ownerId: P.orgAdmin.userId, expected: { kinds: [] } })
    // two Admins at once (#1148): the one who saw it for every project is told for which it is now
    expect(await w.call(P.orgAdmin, 'PATCH', `${org()}/standard-rules/${seven.id}`, { kinds: ['Web app'], expected: { kinds: [] } })).toMatchObject({ status: 409, body: { error: { code: 'conflict', details: { reason: 'settings_changed', current: { kinds: ['Batch job'] } } } } })
    w.clock.now += MINUTE
    // rule 2 has new words, rule 5 only other spacing, rule 7 new words that say "should", rule 9 is gone, 11 is new
    await newVersion(fileId, [TEN[0], '2. Every public API must require OAuth 2.1 with PKCE.', TEN[2], TEN[3], '5. Every service  must have a **health check** route.', TEN[5], '7. Queues should have a dead letter queue with an alarm.', TEN[7], TEN[9], '11. Every table must have an owner.'].join('\n'))
    expect((await sweep()).read).toBe(1)
    const now = (await standards()).files[0]!
    expect(now.rules.map((r) => r.number)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '10', '11'])
    expect(now.rules.find((r) => r.number === '7')).toMatchObject({ id: seven.id, level: 'must', kinds: ['Batch job'], ownOwner: true, owner: { userId: P.orgAdmin.userId } })
    const revisions = Object.fromEntries(((await w.t.admin`select number, revision from design_standard_rules where standard_id = ${file.id}`) as Array<{ number: string; revision: number }>).map((r) => [r.number, r.revision]))
    expect(revisions).toEqual({ '1': 1, '2': 2, '3': 1, '4': 1, '5': 1, '6': 1, '7': 2, '8': 1, '9': 1, '10': 1, '11': 1 })
    // nothing changed: nothing is read
    expect((await sweep()).read).toBe(0)

    w.clock.now += MINUTE
    await newVersion(fileId, TEN.join('\n'))
    await sweep()
    const back = (await standards()).files[0]!
    expect(back.rules.map((r) => r.number)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'])
    expect(back.rules.find((r) => r.number === '9')!.id).toBe(file.rules[8]!.id)
  })

  test('the rules of a long file are whole: a list without blank lines, a rule longer than a piece of the index, and paragraphs that belong to a rule', async () => {
    await noStandards()
    const tight = Array.from({ length: 40 }, (_, i) => `${i + 1}. Every service of group ${i + 1} must write an audit record of each change. The record names the person, the time and the reason ${i + 1}.`)
    const reasons = Array.from({ length: 14 }, (_, i) => `Reason ${i + 1} is that a second copy of the same amount drifts away from the first one after a while, and nobody sees it.`)
    const markdown = ['# Standards', '', '## Audit', '', ...tight, '', '## Amounts', '', `41. Amounts are kept once. ${reasons.join(' ')}`, '', '42. Refunds follow the payment.', '', '    This holds for partial refunds too.', '', `43. ${'Nobody reads a rule this long. '.repeat(90)}`].join('\n')
    const file = await mark(await aFile(markdown), P.architect.userId)
    expect(file.rules.map((r) => r.number)).toEqual(Array.from({ length: 43 }, (_, i) => String(i + 1)))
    expect(file.rules.slice(0, 40).filter((r, i) => r.text.replaceAll('\n', ' ') !== tight[i]!.replace(/^\d+\. /, ''))).toEqual([])
    expect(file.rules[40]!.text.replaceAll('\n', ' ')).toBe(`Amounts are kept once. ${reasons.join(' ')}`)
    expect(file.rules[41]!.text).toBe('Refunds follow the payment.\nThis holds for partial refunds too.')
    // what is too long for a rule is said, not cut in silence
    expect(file.rules[42]!.text).toHaveLength(2_000)
    expect(file.problems).toEqual([{ code: 'too_long', numbers: ['43'] }])
  })

  test('no rule of a long list is lost where the index cuts it: rules of one sentence, and lines that a converter broke at a width', async () => {
    await noStandards()
    const rule = (n: number) => `Every service of team ${n} writes what it did into the log, with the time and the name of the step, so that a person can follow it.`
    const wide = Array.from({ length: 80 }, (_, i) => `${i + 1}. ${rule(i + 1)}`).join('\n')
    const broken = Array.from({ length: 80 }, (_, i) => `${i + 1}. ${rule(i + 1).replace(/(.{1,60})(?: |$)/g, '$1\n   ').trimEnd()}`).join('\n')
    for (const markdown of [wide, broken]) {
      const file = await mark(await aFile(markdown))
      expect(file.rules.map((r) => [r.number, r.text.replaceAll('\n', ' ')])).toEqual(Array.from({ length: 80 }, (_, i) => [String(i + 1), rule(i + 1)]))
      expect(file.problems).toEqual([])
    }
  })

  test('a file that was read before the index kept a number with its words is read again after the update, and gets the rule it lost', async () => {
    await noStandards()
    const fileId = await aFile('1. Names are kept once.\n3. Dates are in UTC.')
    const standard = await mark(fileId)
    expect(standard.rules.map((r) => r.number)).toEqual(['1', '3'])
    // the index as it was cut then: behind the number of the second rule, in the middle of a long list
    const before = `1. Names are kept once${', and nobody writes them down a second time'.repeat(30)}.\n2.`
    await w.t.admin`update knowledge_chunks set text = ${breakTags(before)} where file_id = ${fileId}`
    await w.t.admin`
      insert into knowledge_chunks (org_id, file_id, version, ordinal, heading_path, heading_text, text)
      values (${A}, ${fileId}, 1, 1, '{}', '', ${breakTags(`${tailOf(before, 150)}\n\nEvery amount has its currency.\n3. Dates are in UTC.`)})`
    expect(await sweepOrganisation(sweepEnv, A)).toMatchObject({ read: 0 })
    await w.t.admin.unsafe(await Bun.file(new URL('../../../../../packages/db/migrations/0554_standards_read_again.sql', import.meta.url)).text())
    expect(await sweepOrganisation(sweepEnv, A)).toMatchObject({ read: 1 })
    expect((await standards()).files.find((f) => f.fileId === fileId)!.rules.map((r) => [r.number, r.text.slice(0, 30)])).toEqual([['1', 'Names are kept once, and nobod'], ['2', 'Every amount has its currency.'], ['3', 'Dates are in UTC.']])
    expect(await sweepOrganisation(sweepEnv, A)).toMatchObject({ read: 0 })
  })

  test('a file that cannot be read any more keeps its rules and says so; one without rules or text says that; one still being converted, or that waits for a decision about its personal data, waits', async () => {
    await noStandards()
    const fileId = await aFile(TEN.join('\n'))
    await mark(fileId)
    w.clock.now += MINUTE
    await newVersion(fileId, 'Our standards moved to the wiki.')
    await sweep()
    expect((await standards()).files[0]).toMatchObject({ status: 'unreadable', problems: [{ code: 'no_rules' }] })
    expect((await standards()).files[0]!.rules).toHaveLength(10)
    await w.t.admin`update knowledge_files set status = 'refused', refused_reason = 'github-token:3', updated_at = ${new Date(w.clock.now + MINUTE)} where id = ${fileId}`
    await w.t.admin`delete from knowledge_chunks where file_id = ${fileId}`
    await sweep()
    expect((await standards()).files[0]).toMatchObject({ status: 'unreadable', problems: [{ code: 'no_text' }] })

    const waiting = await mark(await aFile('', { status: 'processing', name: 'waiting.md' }))
    expect(waiting).toMatchObject({ status: 'reading', rules: [], readAt: null })
    await sweep()
    expect((await standards()).files.find((f) => f.name === 'waiting.md')!.status).toBe('reading')
    await newVersion(waiting.fileId, '1. One rule.\n1. The same number again.')
    await sweep()
    expect((await standards()).files.find((f) => f.name === 'waiting.md')).toMatchObject({ status: 'ready', problems: [{ code: 'duplicate_number', numbers: ['1'] }], rules: [{ number: '1' }] })

    // DSI-6: a new version that waits for a decision about its personal data leaves the rules of the one before it
    const held = await aFile('1. A design names its owner.', { name: 'held.md' })
    await mark(held)
    await w.t.admin`update knowledge_files set status = 'held', updated_at = ${new Date(w.clock.now + 2 * MINUTE)} where id = ${held}`
    await sweep()
    expect((await standards()).files.find((f) => f.name === 'held.md')).toMatchObject({ status: 'ready', problems: [], rules: [{ number: '1', text: 'A design names its owner.' }] })
    const marked = await mark(await aFile('', { status: 'held', name: 'held-first.md' }))
    expect(marked).toMatchObject({ status: 'reading', rules: [], problems: [], readAt: null })
  })

  test('a note is read again only once nobody edited it for five minutes', async () => {
    await noStandards()
    const fileId = await aFile('1. One rule.', { kind: 'note' })
    const doc = Bun.randomUUIDv7()
    const p = await aProject()
    await w.t.admin`
      insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, created_at, updated_at)
      values (${doc}, ${A}, ${p.id}, 'knowledge', ${`knowledge-${fileId.replaceAll('-', '')}`}, 'A note', '', ${'0'.repeat(64)}, 0, now(), now())`
    await w.t.admin`update knowledge_files set document_id = ${doc} where id = ${fileId}`
    await mark(fileId)
    await newVersion(fileId, '1. One rule.\n2. Half a ru')
    await w.t.admin`update knowledge_files set updated_at = ${new Date(w.clock.now + 1)} where id = ${fileId}`
    expect((await sweep()).read).toBe(0)
    w.clock.now += 5 * MINUTE + 1
    expect((await sweep()).read).toBe(1)
  })

  test('only files of the organisation itself; not one of a project, of another organisation, deleted, or marked already; at most ten; deleted or moved into a project, a file takes its rules with it', async () => {
    await noStandards()
    const p = await aProject()
    for (const fileId of [await aFile(TEN.join('\n'), { projectId: p.id }), await aFile(TEN.join('\n'), { orgId: B }), await aFile('', { status: 'deleted' }), Bun.randomUUIDv7()]) {
      expect(await refusal(P.orgOwner, 'POST', `${org()}/standards`, { fileId })).toEqual([400, 'validation_failed'])
    }
    const first = await aFile(TEN.join('\n'))
    const file = await mark(first)
    expect(await refusal(P.orgOwner, 'POST', `${org()}/standards`, { fileId: first })).toEqual([409, 'conflict', 'already_added'])
    expect(await refusal(P.orgOwner, 'POST', `${org()}/standards`, { fileId: await aFile('1. A.'), ownerId: P.outsider.userId })).toEqual([422, 'not_org_member'])
    for (let i = 1; i < STANDARDS_API_LIMITS.files; i++) await mark(await aFile('1. A rule.'))
    expect(await refusal(P.orgOwner, 'POST', `${org()}/standards`, { fileId: await aFile('1. A.') })).toEqual([422, 'limit_reached', 'standards_files'])
    await w.t.admin`update knowledge_files set project_id = ${p.id} where id = ${first}`
    expect((await standards()).files.map((f) => f.id)).not.toContain(file.id)
    await ok(P.orgOwner, 'DELETE', `${org()}/standards/${file.id}`, undefined, 204)
    expect(await refusal(P.orgOwner, 'DELETE', `${org()}/standards/${file.id}`)).toEqual([404, 'not_found'])
  })
})

// ── the check ───────────────────────────────────────────────────────────────

describe('checking a design', () => {
  test('ten rules, two of them broken: both are found with their passage and nothing else, one is in doubt; each broken rule has one comment on its passage', async () => {
    await noStandards()
    await mark(await aFile(TEN.join('\n'), { name: 'Company standards.md' }), P.architect.userId)
    const p = await aProject()
    expect((await designView(p)).state).toBe('off')
    await settings()
    expect(await designView(p)).toMatchObject({ state: 'unchecked', counts: { unchecked: 10 }, mayCheck: true, mayAsk: true })
    script = honest
    const v = await check(p)
    expect(v).toMatchObject({ state: 'checked', counts: { breaksMust: 2, breaksShould: 0, excepted: 0, unclear: 1, keeps: 2, notApplicable: 5, unchecked: 0 } })
    expect(byNumber(v)).toEqual({ '1': 'breaks', '2': 'keeps', '3': 'breaks', '4': 'keeps', '5': 'not_applicable', '6': 'not_applicable', '7': 'not_applicable', '8': 'unclear', '9': 'not_applicable', '10': 'not_applicable' })
    expect(v.rows.filter((r) => r.verdict === 'breaks').map((r) => [r.rule.number, r.passage, r.why])).toEqual([['1', BROKEN_1, 'us-east-1 is not in the EU.'], ['3', BROKEN_3, 'Billing and orders share tables.']])

    const prompt = requests.at(-1)!.prompt
    expect(keysOf(requests.at(-1)!)).toEqual(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10'])
    expect(prompt).toContain(BROKEN_1)
    expect(requests.at(-1)).not.toHaveProperty('mcp')
    const [job] = (await w.t.admin`select document_id, spec_id, source, requested_by, max_cost_usd::float8 as cap, status from agent_jobs where kind = ${STANDARDS_CHECK_KIND} and project_id = ${p.id}`) as Array<Record<string, unknown>>
    expect(job).toEqual({ document_id: null, spec_id: p.specId, source: 'person', requested_by: P.editor.userId, cap: CHECK_MAX_USD, status: 'succeeded' })

    const threads = await threadsOf(p.design)
    expect(threads.map((t) => [t.status, t.quote, t.source, t.bodies.length])).toEqual([['open', BROKEN_1, 'agent', 1], ['open', BROKEN_3, 'agent', 1]])
    expect(threads[0]!.bodies[0]).toBe(`Conflict: this goes against rule 1 of Company standards.md (must).\n\n> ${TEN[0]!.slice(3)}\n\nus-east-1 is not in the EU.\n\nChange the design, or ask the rule's owner for an exception in the Standards panel.`)
    expect(v.rows.filter((r) => r.threadId).map((r) => r.threadId)).toEqual(threads.map((t) => t.id))
    expect(ruleOf(await standards(), '1').broken).toBe(1)
    expect((await overview()).mostBroken.map((r) => [r.rule.number, r.designs])).toEqual([['1', 1], ['3', 1]])

    // the same again: nothing new is written
    expect(byNumber(await check(p))).toEqual(byNumber(v))
    expect((await threadsOf(p.design)).map((t) => t.bodies.length)).toEqual([1, 1])
  })

  test('a design that keeps the rule after an edit: the result changes and its comment is resolved; an edited passage keeps its open comment', async () => {
    await noStandards()
    await mark(await aFile(TEN.join('\n')))
    await settings()
    const p = await aProject()
    script = honest
    await check(p)
    await write(p.design, DESIGN.replace(BROKEN_1, 'Orders are kept in eu-central-1.'))
    expect((await designView(p))).toMatchObject({ state: 'outdated', rows: expect.arrayContaining([expect.objectContaining({ verdict: 'breaks', outdated: true })]) })
    script = (req) => ({ reply: answer({ ...(JSON.parse(/```json\n([\s\S]*?)\n```/.exec(honest(req).reply!)![1]!).results as Array<{ rule: string; verdict: string }>).reduce((m, r) => ({ ...m, [r.rule]: r }), {} as Verdicts), A1: { verdict: 'keeps', passage: 'Orders are kept in eu-central-1.' } }) })
    const v = await check(p)
    expect(byNumber(v)).toMatchObject({ '1': 'keeps', '3': 'breaks' })
    expect((await threadsOf(p.design)).map((t) => [t.status, t.bodies.at(-1)])).toEqual([['resolved', 'The design keeps rule 1 now.'], ['open', expect.stringContaining('Conflict: this goes against rule 3')]])
    expect(v.rows[0]!.threadId).toBeNull()

    // broken again somewhere else: a new comment
    await write(p.design, DESIGN.replace(BROKEN_1, 'Backups go to us-west-2.'))
    script = () => ({ reply: answer({ A1: { verdict: 'breaks', passage: 'Backups go to us-west-2.' }, A3: { verdict: 'breaks', passage: BROKEN_3 } }, []) })
    await check(p)
    expect((await threadsOf(p.design)).map((t) => [t.status, t.quote])).toEqual([['resolved', BROKEN_1], ['open', BROKEN_3], ['open', 'Backups go to us-west-2.']])
  })

  test("a comment a person resolved is not written again for the same passage; words that are in the design twice get a comment on the document that quotes them; a passage the design does not have is in doubt, without a comment", async () => {
    await noStandards()
    await mark(await aFile(TEN.slice(0, 3).join('\n')))
    await settings()
    const twice = 'We store it in us-east-1.'
    const p = await aProject({ markdown: `# Design\n\n## Orders\n\n${twice}\n\n## Invoices\n\n${twice}\n\n${BROKEN_3}\n` })
    script = () => ({ reply: answer({ A1: { verdict: 'breaks', passage: twice, why: 'Not in the EU.' }, A2: { verdict: 'breaks', passage: 'Everybody may call it.' }, A3: { verdict: 'breaks', passage: BROKEN_3 } }) })
    const v = await check(p)
    expect(v.rows.map((r) => [r.verdict, r.doubt])).toEqual([['breaks', null], ['unclear', 'passage_not_found'], ['breaks', null]])
    const [first, second] = await threadsOf(p.design)
    expect([first!.type, first!.bodies[0]!.includes(`In the design: "${twice}"`), second!.quote]).toEqual(['document', true, BROKEN_3])
    await ok(P.editor, 'POST', `${org()}/comment-threads/${second!.id}/resolve`, {})
    await check(p)
    expect((await threadsOf(p.design)).map((t) => t.status)).toEqual(['open', 'resolved'])
  })

  test('one changed rule leads to a new check of that rule only, and the design is listed to look at again until then', async () => {
    await noStandards()
    const fileId = await aFile(TEN.join('\n'))
    await mark(fileId, P.architect.userId)
    await settings()
    const p = await aProject()
    script = honest
    await check(p)
    w.clock.now += DESIGN_QUIET_MS + MINUTE
    expect(await sweep()).toMatchObject({ started: 0 })
    await newVersion(fileId, TEN.map((r) => (r.startsWith('5.') ? '5. Every service must have a health check route and a readiness route.' : r)).join('\n'))
    // the file is read and the check waits for the next look: the kill switch stops it here
    env.flagEnabled = () => false
    try {
      await sweep()
      const again = (await overview()).again
      expect(again).toEqual([expect.objectContaining({ document: { id: p.design, title: `Checkout ${p.key}: Design`, kind: 'design', name: null }, project: { key: p.key, name: `Standards ${p.key}` }, specSlug: p.slug, running: false, rules: [expect.objectContaining({ number: '5' })] })])
      // the rule's owner has no role on the project: counted, not named
      expect(await overview(P.architect)).toMatchObject({ view: 'own', again: [], againMore: 1, spentTodayUsd: null })
      expect((await overview(P.stranger))).toMatchObject({ view: 'none', again: [], againMore: 0 })
      expect((await designView(p)).rows.filter((r) => r.outdated).map((r) => r.rule.number)).toEqual(['5'])
    } finally {
      env.flagEnabled = () => true
    }
    requests.length = 0
    expect(await sweep()).toMatchObject({ started: 1 })
    expect(keysOf(requests[0]!)).toEqual(['A5'])
    expect((await checksOf(p.design)).at(-1)).toMatchObject({ cause: 'rules_changed', status: 'done', rules: 1, requested_by: P.editor.userId })
    expect(await designView(p)).toMatchObject({ state: 'checked', counts: { breaksMust: 2 } })
    expect((await overview()).again).toEqual([])
  })

  test('a rule for one kind of project is asked about in those projects only; a kind that is used cannot be taken away', async () => {
    await noStandards()
    const file = await mark(await aFile(TEN.slice(0, 3).join('\n')))
    await settings({ kinds: ['Web app', 'Batch job'] })
    await ok(P.orgOwner, 'PATCH', `${org()}/standard-rules/${file.rules[0]!.id}`, { kinds: ['Batch job'] })
    const web = await aProject()
    const batch = await aProject()
    expect(ProjectStandards.parse(await ok(P.admin, 'PUT', `${org()}/spec-projects/${web.id}/standards/kinds`, { kinds: ['Web app'] })).kinds).toEqual(['Web app'])
    await ok(P.owner, 'PUT', `${org()}/spec-projects/${batch.id}/standards/kinds`, { kinds: ['Batch job'] })
    script = honest
    expect(byNumber(await check(web))).toEqual({ '2': 'keeps', '3': 'breaks' })
    expect(keysOf(requests.at(-1)!)).toEqual(['A2', 'A3'])
    expect(byNumber(await check(batch))).toEqual({ '1': 'breaks', '2': 'keeps', '3': 'breaks' })
    expect((await projectView(web)).rules.map((r) => r.number)).toEqual(['2', '3'])
    // the web app becomes a batch job too: the rule is due there now
    await ok(P.admin, 'PUT', `${org()}/spec-projects/${web.id}/standards/kinds`, { kinds: ['Web app', 'Batch job'] })
    expect(await designView(web)).toMatchObject({ state: 'outdated', counts: { unchecked: 1 } })
    const v = (await standards()).version
    expect(await refusal(P.orgOwner, 'PUT', `${org()}/standards/settings`, { version: v, enabled: true, dailyCostUsd: 5, kinds: ['Web app'] })).toEqual([409, 'conflict', 'kind_in_use'])
    expect(await refusal(P.orgOwner, 'PATCH', `${org()}/standard-rules/${file.rules[1]!.id}`, { kinds: ['Desktop'] })).toEqual([400, 'validation_failed'])
    expect(await refusal(P.admin, 'PUT', `${org()}/spec-projects/${web.id}/standards/kinds`, { kinds: ['Desktop'] })).toEqual([400, 'validation_failed'])
    // two admins at once (#1148): the second one is told what the first one saved
    const late = await w.call(P.owner, 'PUT', `${org()}/spec-projects/${web.id}/standards/kinds`, { kinds: [], expected: ['Web app'] })
    expect(late).toMatchObject({ status: 409, body: { error: { code: 'conflict', details: { reason: 'settings_changed', current: ['Web app', 'Batch job'] } } } })
    expect(ProjectStandards.parse(await ok(P.owner, 'PUT', `${org()}/spec-projects/${web.id}/standards/kinds`, { kinds: ['Batch job'], expected: ['Batch job', 'Web app'] })).kinds).toEqual(['Batch job'])
    expect(await refusal(P.orgOwner, 'PUT', `${org()}/standards/settings`, { version: v - 1, enabled: true, dailyCostUsd: 5, kinds: ['Web app', 'Batch job'] })).toEqual([409, 'version_conflict'])
    expect(await refusal(P.orgOwner, 'PUT', `${org()}/standards/settings`, { version: v, enabled: true, dailyCostUsd: 5, kinds: ['Web app', 'web app', 'Batch job'] })).toEqual([400, 'validation_failed'])
  })
})

describe('checks by themselves', () => {
  test('an edited design ten minutes after its last edit, once an hour for edits, as the person who edited it; a design nobody touched since it was turned on is left alone; turned off, nothing is', async () => {
    await noStandards()
    await mark(await aFile(TEN.join('\n')))
    const old = await aProject()
    w.clock.now += MINUTE
    await settings()
    w.clock.now += MINUTE
    const p = await aProject()
    script = honest
    expect(await sweep()).toMatchObject({ started: 0 })
    w.clock.now += DESIGN_QUIET_MS
    expect(await sweep()).toMatchObject({ started: 1 })
    expect(await checksOf(p.design)).toEqual([{ cause: 'edited', status: 'done', reason: null, rules: 10, requested_by: P.editor.userId }])
    expect(await checksOf(old.design)).toEqual([])
    await write(p.design, DESIGN.replace(BROKEN_1, 'Orders are kept in eu-central-1.'), P.owner)
    w.clock.now += DESIGN_QUIET_MS
    expect(await sweep()).toMatchObject({ started: 0 })
    w.clock.now += 60 * MINUTE
    expect(await sweep()).toMatchObject({ started: 1 })
    expect((await checksOf(p.design)).map((x) => x.cause)).toEqual(['edited', 'edited'])
    await settings({ enabled: false })
    await write(p.design, DESIGN)
    w.clock.now += 120 * MINUTE
    expect(await sweep()).toMatchObject({ started: 0 })
    expect(await refusal(P.editor, 'POST', `${org()}/documents/${p.design}/standards/check`, {})).toEqual([409, 'conflict', 'standards_off'])
  })

  test('a design of a project whose system was switched off is not looked at, and is once it is open again (#2541)', async () => {
    await noStandards()
    await mark(await aFile(TEN.join('\n')))
    await settings()
    w.clock.now += MINUTE
    const p = await aProject()
    script = honest
    w.clock.now += DESIGN_QUIET_MS
    const turnOn = await switchOff(w.t.admin, A, p.id)
    try {
      expect(await sweep()).toMatchObject({ started: 0 })
      expect(await checksOf(p.design)).toEqual([])
    } finally {
      await turnOn()
    }
    expect(await sweep()).toMatchObject({ started: 1 })
    expect((await checksOf(p.design)).map((x) => [x.cause, x.status])).toEqual([['edited', 'done']])
  })

  test('a check that failed says why and is not tried again for the same text within six hours; an answer that is no answer fails too; a person may try at once', async () => {
    await noStandards()
    await mark(await aFile(TEN.join('\n')))
    await settings()
    w.clock.now += MINUTE
    const p = await aProject()
    script = () => ({ reply: 'I think it is fine.' })
    w.clock.now += DESIGN_QUIET_MS
    expect(await sweep()).toMatchObject({ started: 1 })
    expect(await designView(p)).toMatchObject({ state: 'failed', reason: 'no_verdict', rows: expect.arrayContaining([expect.objectContaining({ verdict: null })]) })
    w.clock.now += 60 * MINUTE
    expect(await sweep()).toMatchObject({ started: 0 })
    script = () => ({ ok: false, errorCode: 'turn_failed' }) as never
    await ok(P.editor, 'POST', `${org()}/documents/${p.design}/standards/check`, {}, 202)
    await dispatchAll()
    expect(await designView(p)).toMatchObject({ state: 'failed', reason: 'turn_failed' })
    await sweep()
    expect((await checksOf(p.design)).map((x) => [x.cause, x.status, x.reason])).toEqual([['edited', 'failed', 'no_verdict'], ['person', 'failed', 'turn_failed']])
    script = honest
    w.clock.now += 6 * 60 * MINUTE + MINUTE
    expect(await sweep()).toMatchObject({ started: 1 })
    expect((await designView(p)).state).toBe('checked')
  })

  test('two at a time; a design that is empty is not checked; two starts at once make one check', async () => {
    await noStandards()
    await mark(await aFile(TEN.slice(0, 2).join('\n')))
    await settings()
    w.clock.now += MINUTE
    const [one, two, three] = [await aProject(), await aProject(), await aProject()]
    w.clock.now += DESIGN_QUIET_MS
    expect(await sweepOrganisation(sweepEnv, A)).toMatchObject({ started: 2 })
    expect(await sweepOrganisation(sweepEnv, A)).toMatchObject({ started: 0 })
    await dispatchAll()
    expect(await sweep()).toMatchObject({ started: 1 })
    expect((await Promise.all([one, two, three].map((p) => checksOf(p!.design)))).map((x) => x.length)).toEqual([1, 1, 1])
    const starts = await Promise.all([1, 2, 3].map(() => call(P.editor, 'POST', `${org()}/documents/${one!.design}/standards/check`, {})))
    expect(starts.map((r) => [r.status, r.body.state])).toEqual([[202, 'running'], [202, 'running'], [202, 'running']])
    await dispatchAll()
    expect(await checksOf(one!.design)).toHaveLength(2)
    await w.t.admin`update spec_documents set markdown = '', size_bytes = 0 where id = ${one!.design}`
    expect(await refusal(P.editor, 'POST', `${org()}/documents/${one!.design}/standards/check`, {})).toEqual([409, 'conflict', 'empty_design'])
  })

  test('QAL: nobody entered a price for the model: those who manage the standards are told, until a price is there', async () => {
    const priced = (details: Record<string, { inputPrice?: number }> | null) =>
      w.t.admin`update org_ai_connections set preset_id = ${details ? 'custom' : 'deepseek'}, base_url = ${details ? 'https://models.shop.test/v1' : null}, model_details = ${details ?? {}}::jsonb where org_id = ${A}`
    const told = async (who?: Person) => (await overview(who)).withoutPrice
    expect(await told()).toBeUndefined()
    try {
      await priced({})
      expect(await told()).toBe(true)
      expect(await told(P.architect)).toBeUndefined()
      await priced({ 'deepseek-chat': { inputPrice: 0 } })
      expect(await told()).toBeUndefined()
    } finally {
      await priced(null)
    }
  })

  test("the day's own limit: a person is told, the sweep waits for the next day; the overview says so", async () => {
    await noStandards()
    await mark(await aFile(TEN.slice(0, 2).join('\n')))
    // a limit under what one check may cost at most: the check may then cost what is left, and is not refused with nothing spent
    await settings({ dailyCostUsd: 0.1 })
    w.clock.now += MINUTE
    const p = await aProject()
    await check(p)
    // the check cost 0.01: what is left is too little for a second one today
    expect(await overview()).toMatchObject({ limitReached: true, spentTodayUsd: 0.01 })
    const res = await call(P.editor, 'POST', `${org()}/documents/${p.design}/standards/check`, {})
    expect([res.status, res.body.error.code, res.body.error.details]).toEqual([402, 'quota_exceeded', { limitKey: STANDARDS_COST_LIMIT_KEY, limit: 0.1, used: 0.01, resetsAt: expect.any(String) }])
    await write(p.design, `${DESIGN}\nMore.\n`)
    w.clock.now += 2 * 60 * MINUTE
    const sameDay = new Date(w.clock.now).getUTCDate() === new Date(w.clock.now - 2 * 60 * MINUTE).getUTCDate()
    if (sameDay) expect(await sweep()).toMatchObject({ started: 0 })
    w.clock.now += DAY
    await staySignedIn()
    expect(await sweep()).toMatchObject({ started: 1 })
    expect(await refusal(P.orgOwner, 'PUT', `${org()}/standards/settings`, { version: 1, enabled: true, dailyCostUsd: 0, kinds: [] })).toEqual([400, 'validation_failed'])
  })

  test('asking for a review of the Design phase starts a check at once; without anything due, none', async () => {
    await noStandards()
    await mark(await aFile(TEN.join('\n')))
    await settings()
    const p = await aProject()
    script = honest
    const entry = { orgId: A, projectId: p.id, specId: p.specId, id: '1', verb: 'specs.phase.review_requested', objectType: 'approval', objectId: p.specId, source: 'person', sourceRef: null, chainDepth: 0, actorUserId: P.editor.userId, data: { phase: 'design' }, at: new Date() }
    const [job] = (await import('../../specs/activity.ts')).specsActivitySubscribers().filter((s) => s.name === 'standards.review')
    expect(job!.verbs).toEqual(['specs.phase.review_requested'])
    await w.t.admin`insert into spec_activity (org_id, project_id, actor_user_id, source, chain_depth, verb, object_type, object_id, spec_id, event_type, data) values (${A}, ${p.id}, ${P.editor.userId}, 'person', 0, ${entry.verb}, 'approval', ${p.specId}, ${p.specId}, 'approval.changed', ${{ specId: p.specId, phase: 'design' }}::jsonb)`
    const [{ id }] = (await w.t.admin`select id::text as id from spec_activity where spec_id = ${p.specId} and verb = ${entry.verb}`) as [{ id: string }]
    const reg = new JobRegistry()
    ;(await import('../../specs/activity.ts')).registerSpecsActivityJobs(reg)
    const deliver = () => reg.get(job!.kind)!.handler({ activityId: id }, { orgId: A, db: w.t.db, log: w.deps.logger, attempt: 1, maxAttempts: 1, now: () => new Date(w.clock.now) } as never)
    await deliver()
    await dispatchAll()
    expect(await checksOf(p.design)).toEqual([{ cause: 'approval', status: 'done', reason: null, rules: 10, requested_by: P.editor.userId }])
    await deliver()
    expect(await checksOf(p.design)).toHaveLength(1)
  })
})

// ── exceptions ──────────────────────────────────────────────────────────────

describe('exceptions', () => {
  const ask = async (p: Project, ruleId: string, o: { documentId?: string | null; until?: string; reason?: string } = {}, who = P.editor) =>
    StandardException.parse(await ok(who, 'POST', `${org()}/spec-projects/${p.id}/standard-exceptions`, { ruleId, reason: o.reason ?? `The warehouse moves in spring, pangolin${run}.`, until: o.until ?? day(40), ...(o.documentId ? { documentId: o.documentId } : {}) }, 201))
  const decide = async (who: Person, e: { id: string; version: number }, approve = true, note?: string) => StandardException.parse(await ok(who, 'POST', `${org()}/standard-exceptions/${e.id}/decision`, { version: e.version, approve, ...(note ? { note } : {}) }))
  const notices = async (type: string, exceptionId: string) => ((await w.t.admin`select user_id from notifications where type = ${type} and payload->>'exceptionId' = ${exceptionId} order by created_at`) as Array<{ user_id: string }>).map((r) => r.user_id)
  /** The lines of the project's history about an exception: verb, event, who, and how many audit rows it has. */
  const happened = async (exceptionId: string) =>
    ((await w.t.admin`
      select a.verb, a.event_type, a.actor_user_id, (select count(*)::int from audit_events x where x.action = a.verb and x.target_id = a.object_id::text) as audits
      from spec_activity a where a.object_id = ${exceptionId} order by a.id`) as Array<{ verb: string; event_type: string; actor_user_id: string; audits: number }>).map((r) => [r.verb, r.event_type, r.actor_user_id, r.audits])

  async function broken(): Promise<{ p: Project; rule: string; fileId: string }> {
    await noStandards()
    const file = await mark(await aFile(TEN.join('\n')), P.architect.userId)
    await settings()
    const p = await aProject()
    script = honest
    await check(p)
    return { p, rule: file.rules[0]!.id, fileId: file.fileId }
  }

  test("an approved exception takes the finding away through its last day, then it comes back without a new check; a project's Owner cannot approve it", async () => {
    const { p, rule } = await broken()
    const e = await ask(p, rule)
    expect(e).toMatchObject({ state: 'requested', document: null, rule: { number: '1', owner: { userId: P.architect.userId } }, requestedBy: { userId: P.editor.userId }, mayDecide: false, mayWithdraw: true })
    expect((await designView(p)).rows[0]).toMatchObject({ verdict: 'breaks', exception: null, requested: true })
    expect(await notices('specs.standards.exception_requested', e.id)).toEqual([P.architect.userId])
    for (const who of [P.owner, P.admin, P.editor, P.orgOwner, P.orgAdmin]) expect(await refusal(who, 'POST', `${org()}/standard-exceptions/${e.id}/decision`, { version: 1, approve: true })).toEqual([403, 'forbidden'])
    for (const who of [P.stranger]) expect(await refusal(who, 'POST', `${org()}/standard-exceptions/${e.id}/decision`, { version: 1, approve: true })).toEqual([404, 'not_found'])
    expect((await overview(P.architect)).requests).toEqual([expect.objectContaining({ id: e.id, mayDecide: true, project: { id: p.id, key: p.key, name: `Standards ${p.key}` } })])
    expect(await refusal(P.architect, 'POST', `${org()}/standard-exceptions/${e.id}/decision`, { version: 2, approve: true })).toEqual([409, 'version_conflict'])

    const done = await decide(P.architect, e, true, 'Until the move, then EU.')
    expect(done).toMatchObject({ state: 'approved', decidedBy: { userId: P.architect.userId }, note: 'Until the move, then EU.', version: 2, endsSoon: false })
    expect(await notices('specs.standards.exception_decided', e.id)).toEqual([P.editor.userId])
    expect(await designView(p)).toMatchObject({ state: 'checked', counts: { breaksMust: 1, excepted: 1 } })
    expect((await designView(p)).rows[0]).toMatchObject({ verdict: 'breaks', exception: { id: e.id, until: e.until, forProject: true }, requested: false })
    expect((await threadsOf(p.design)).map((t) => [t.quote, t.status])).toEqual([[BROKEN_1, 'resolved'], [BROKEN_3, 'open']])
    expect(ruleOf(await standards(), '1')).toMatchObject({ broken: 0, exceptions: 1 })
    expect(await refusal(P.architect, 'POST', `${org()}/standard-exceptions/${e.id}/decision`, { version: 2, approve: false })).toEqual([409, 'conflict', 'decided'])

    // the project's history says both, and its event tells the pages that are open; the audit log has them once
    expect(await happened(e.id)).toEqual([
      ['specs.standards.exception_requested', 'standards.changed', P.editor.userId, 1],
      ['specs.standards.exception_decided', 'standards.changed', P.architect.userId, 1],
    ])

    // a check in the meantime finds it broken still, and says nothing
    expect(byNumber(await check(p))).toMatchObject({ '1': 'breaks+exception' })
    expect((await threadsOf(p.design)).map((t) => t.status)).toEqual(['resolved', 'open'])

    // its last day: it still counts
    const checksBefore = (await checksOf(p.design)).length
    w.clock.now = Date.parse(`${e.until}T23:59:00Z`)
    await staySignedIn()
    await sweep()
    expect((await designView(p)).rows[0]!.exception).not.toBeNull()
    // the day after: back, before any sweep and without a check
    w.clock.now += 2 * MINUTE
    expect(await designView(p)).toMatchObject({ counts: { breaksMust: 2, excepted: 0 } })
    expect(await sweep()).toMatchObject({ ended: 1, started: 0 })
    expect(await checksOf(p.design)).toHaveLength(checksBefore)
    const first = (await threadsOf(p.design))[0]!
    expect([first.status, first.bodies.at(-1)]).toEqual(['open', 'The exception from rule 1 is over, and the design still goes against it.'])
    expect((await projectView(p)).exceptions[0]).toMatchObject({ state: 'ended', mayWithdraw: false })
    expect(await sweep()).toMatchObject({ ended: 0 })
  })

  test('QAL (#1865): the overview lists twenty of each kind and says how many it leaves out', async () => {
    const { rule } = await broken()
    const [file] = await w.t.admin<{ id: string }[]>`select standard_id::text as id from design_standard_rules where id = ${rule}`
    const projects = [await aProject(), await aProject(), await aProject()]
    expect((await overview(P.architect)).more).toEqual({ mostBroken: 0, requests: 0, ending: 0 })
    for (const p of projects)
      await w.t.admin`
        insert into design_standard_exceptions (id, org_id, project_id, rule_id, reason, until, state, requested_by, requested_at)
        select gen_random_uuid(), ${A}, ${p.id}, r.id, 'We move in spring.', ${new Date(w.clock.now + 60 * 86_400_000).toISOString().slice(0, 10)}::text::date, 'requested', ${P.editor.userId}, now() from design_standard_rules r where r.standard_id = ${file!.id}`
    const asked = await overview(P.architect)
    expect([asked.requests.length, asked.ending.length, asked.more]).toEqual([20, 0, { mostBroken: 0, requests: 10, ending: 0 }])
    // they are allowed, and their last day comes near
    await w.t.admin`update design_standard_exceptions set state = 'approved', decided_by = ${P.architect.userId}, decided_at = now(), until = ${new Date(w.clock.now + 5 * 86_400_000).toISOString().slice(0, 10)}::text::date where org_id = ${A} and project_id in ${w.t.admin(projects.map((p) => p.id))}`
    const near = await overview(P.architect)
    expect([near.requests.length, near.ending.length, near.more]).toEqual([0, 20, { mostBroken: 0, requests: 0, ending: 10 }])
  })

  test('a rule taken out of the list gives the others new numbers: an exception, a level and an owner stay with the words they were given for', async () => {
    const { p, fileId } = await broken()
    const before = (await standards()).files[0]!
    const [region, , shared, encrypted] = before.rules
    await decide(P.architect, await ask(p, shared!.id))
    await ok(P.orgAdmin, 'PATCH', `${org()}/standard-rules/${encrypted!.id}`, { level: 'should', ownerId: P.orgAdmin.userId })
    expect(byNumber(await designView(p))).toMatchObject({ '1': 'breaks', '3': 'breaks+exception' })

    // the first rule goes, as a person deletes a line in the editor, and every rule behind it moves up
    const renumbered = (rules: string[]) => rules.map((r, i) => `${i + 1}. ${r.replace(/^\d+\. /, '')}`).join('\n')
    w.clock.now += MINUTE
    await newVersion(fileId, renumbered(TEN.slice(1)))
    expect(await sweep()).toMatchObject({ read: 1, started: 0 })
    const after = (await standards()).files[0]!
    expect(after.rules.map((r) => [r.number, r.id])).toEqual(before.rules.slice(1).map((r, i) => [String(i + 1), r.id]))
    expect(ruleOf({ files: [after] }, '2')).toMatchObject({ id: shared!.id, exceptions: 1, broken: 0 })
    expect(ruleOf({ files: [after] }, '3')).toMatchObject({ id: encrypted!.id, level: 'should', ownOwner: true, owner: { userId: P.orgAdmin.userId }, exceptions: 0 })
    // the exception counts for "no shared database" and for nothing else; no rule is asked about again
    const now = await designView(p)
    expect(byNumber(now)).toMatchObject({ '2': 'breaks+exception' })
    expect(now.rows.filter((r) => r.exception).map((r) => r.rule.id)).toEqual([shared!.id])
    expect(now.rows.filter((r) => r.outdated)).toEqual([])
    expect((await overview()).again).toEqual([])

    // it comes back at the end: the rule it was, with what the check found
    w.clock.now += MINUTE
    await newVersion(fileId, renumbered([...TEN.slice(1), TEN[0]!]))
    await sweep()
    expect(ruleOf(await standards(), '10')).toMatchObject({ id: region!.id, broken: 1 })
    expect(byNumber(await designView(p))).toMatchObject({ '2': 'breaks+exception', '10': 'breaks' })

    // another rule takes the number of one that is gone: it has nothing of the old one
    w.clock.now += MINUTE
    await newVersion(fileId, [...TEN.slice(1).map((r, i) => `${i + 1}. ${r.replace(/^\d+\. /, '')}`), ''].join('\n'))
    await sweep()
    w.clock.now += MINUTE
    await newVersion(fileId, renumbered([...TEN.slice(1), 'Every service must have a run book.']))
    await sweep()
    expect(ruleOf(await standards(), '10').id).not.toBe(region!.id)
    expect((await w.t.admin`select count(*)::int as n from design_standard_rules r join design_standards s on s.id = r.standard_id where s.file_id = ${fileId} and r.number = '10' and r.retired_at is null`) as unknown).toEqual([{ n: 1 }])
  })

  test('for one design it covers that design only; one asked for twice is refused; rejected, the finding stays; an extension replaces the one before it', async () => {
    const { p, rule } = await broken()
    const second = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, { name: 'Returns', type: 'feature', description: '' }), { userId: P.owner.userId })
    const design2 = second.documents.find((d) => d.kind === 'design')
    const e = await ask(p, rule, { documentId: p.design })
    expect(e.document).toEqual({ id: p.design, title: `Checkout ${p.key}: Design`, kind: 'design', name: null, specSlug: p.slug })
    expect(await refusal(P.editor, 'POST', `${org()}/spec-projects/${p.id}/standard-exceptions`, { ruleId: rule, documentId: p.design, reason: 'Again', until: day(3) })).toEqual([409, 'conflict', 'already_requested'])
    await decide(P.architect, e)
    if (design2) {
      await write(design2.id, DESIGN)
      expect(byNumber(await check({ ...p, design: design2.id }))).toMatchObject({ '1': 'breaks' })
      expect((await DesignStandards.parse(await ok(P.editor, 'GET', `${org()}/documents/${design2.id}/standards`))).rows[0]!.exception).toBeNull()
    }
    const wide = await decide(P.architect, await ask(p, rule), false, 'Move it now.')
    expect(wide.state).toBe('rejected')
    const longer = await decide(P.architect, await ask(p, rule, { documentId: p.design, until: day(100) }))
    const all = (await projectView(p)).exceptions
    expect(all.map((x) => [x.id, x.state])).toEqual([[longer.id, 'approved'], [wide.id, 'rejected'], [e.id, 'ended']])
    // the comment stays resolved: the longer one covers it
    await sweep()
    expect((await threadsOf(p.design))[0]!.status).toBe('resolved')
    expect((await designView(p)).rows[0]!.exception).toMatchObject({ id: longer.id, until: day(100), forProject: false })
  })

  test('what may be asked for: a rule for this project, a design of it, a day from today to two years; not by a Commenter', async () => {
    const { p, rule } = await broken()
    const other = await aProject()
    const path = `${org()}/spec-projects/${p.id}/standard-exceptions`
    const base = { ruleId: rule, reason: 'Why', until: day(10) }
    for (const body of [{ ...base, ruleId: Bun.randomUUIDv7() }, { ...base, documentId: other.design }, { ...base, until: day(-1) }, { ...base, until: day(STANDARDS_API_LIMITS.exceptionDays + 1) }, { ...base, until: '2027-02-30' }, { ...base, reason: '   ' }]) expect(await refusal(P.editor, 'POST', path, body)).toEqual([400, 'validation_failed'])
    for (const who of [P.commenter, P.viewer]) expect(await refusal(who, 'POST', path, base)).toEqual([403, 'forbidden'])
    for (const who of [P.stranger, P.architect]) expect((await refusal(who, 'POST', path, base))[0]).toBe(404)
    expect(await refusal(P.outsider, 'POST', path, base)).toEqual([404, 'not_found'])
    expect((await ask(p, rule, { until: day(0) })).until).toBe(day(0))
  })

  test('taken back and ended early: who asked takes a request back, an Admin or the owner of the rule ends an approved one, and the comment is open again', async () => {
    const { p, rule } = await broken()
    const first = await ask(p, rule)
    for (const who of [P.commenter, P.viewer]) expect(await refusal(who, 'DELETE', `${org()}/standard-exceptions/${first.id}`)).toEqual([403, 'forbidden'])
    for (const who of [P.stranger, P.outsider]) expect((await refusal(who, 'DELETE', `${org()}/standard-exceptions/${first.id}`))[0]).toBe(404)
    await ok(P.editor, 'DELETE', `${org()}/standard-exceptions/${first.id}`, undefined, 204)
    expect(await refusal(P.editor, 'DELETE', `${org()}/standard-exceptions/${first.id}`)).toEqual([409, 'conflict', 'decided'])
    expect(await refusal(P.architect, 'POST', `${org()}/standard-exceptions/${first.id}/decision`, { version: 2, approve: true })).toEqual([409, 'conflict', 'decided'])
    const second = await decide(P.architect, await ask(p, rule))
    expect(await refusal(P.editor, 'DELETE', `${org()}/standard-exceptions/${second.id}`)).toEqual([403, 'forbidden'])
    await ok(P.admin, 'DELETE', `${org()}/standard-exceptions/${second.id}`, undefined, 204)
    expect((await designView(p)).rows[0]!.exception).toBeNull()
    expect(await sweep()).toMatchObject({ ended: 1 })
    expect((await threadsOf(p.design))[0]!.status).toBe('open')
  })

  test('30 days before the end who asked and the project Owners are asked once; a short one halfway', async () => {
    const { p, rule } = await broken()
    const long = await decide(P.architect, await ask(p, rule, { until: day(100) }))
    const short = await decide(P.architect, await ask(p, (await standards()).files[0]!.rules[2]!.id, { until: day(10) }))
    expect((await sweep()).reminded).toBe(0)
    w.clock.now += 5 * DAY
    await staySignedIn()
    expect((await sweep()).reminded).toBe(1)
    expect((await notices('specs.standards.exception_ending', short.id)).sort()).toEqual([P.editor.userId, P.owner.userId].sort())
    w.clock.now += 64 * DAY
    await staySignedIn()
    expect((await sweep()).reminded).toBe(0)
    w.clock.now += DAY
    await staySignedIn()
    expect((await overview(P.architect)).ending.map((e) => [e.id, e.endsSoon])).toEqual([[long.id, true]])
    expect((await sweep()).reminded).toBe(1)
    expect((await sweep()).reminded).toBe(0)
    expect(await notices('specs.standards.exception_ending', long.id)).toHaveLength(2)
  })

  test("a rule of its own owner; an owner who left the organisation: its Owners and Admins decide", async () => {
    const { p, rule } = await broken()
    const leaver = await w.signIn(uniqueEmail('std-leaver', 'a.test'))
    await addMember(w, A, leaver, 'viewer')
    await ok(P.orgAdmin, 'PATCH', `${org()}/standard-rules/${rule}`, { ownerId: leaver.userId })
    const e = await ask(p, rule)
    expect(e.rule.owner).toMatchObject({ userId: leaver.userId })
    expect(await refusal(P.architect, 'POST', `${org()}/standard-exceptions/${e.id}/decision`, { version: 1, approve: true })).toEqual([404, 'not_found'])
    await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${leaver.userId}`
    // the file's owner owns it again
    expect(ruleOf(await standards(), '1')).toMatchObject({ owner: { userId: P.architect.userId }, ownOwner: false })
    const fileId = (await standards()).files[0]!.id
    await ok(P.orgOwner, 'PATCH', `${org()}/standards/${fileId}`, { ownerId: P.orgAdmin.userId })
    await w.t.admin`update design_standards set owner_id = null where id = ${fileId}`
    expect(ruleOf(await standards(), '1').owner).toBeNull()
    expect(await refusal(P.owner, 'POST', `${org()}/standard-exceptions/${e.id}/decision`, { version: 1, approve: true })).toEqual([403, 'forbidden'])
    expect((await decide(P.orgOwner, e)).state).toBe('approved')
  })
})

// ── rights, limits, the switch ──────────────────────────────────────────────

describe('who may do what', () => {
  test('every member reads the standards, Owners and Admins of the organisation change them; designs and projects by their own rights; another organisation and nobody see nothing', async () => {
    await noStandards()
    const file = await mark(await aFile(TEN.join('\n')))
    await settings()
    const p = await aProject()
    const reads = [`${org()}/standards`, `${org()}/standards/overview`]
    for (const who of [P.orgAdmin, P.stranger, P.architect]) for (const path of reads) expect((await call(who, 'GET', path)).status).toBe(200)
    for (const path of [...reads, `${org()}/documents/${p.design}/standards`, `${org()}/spec-projects/${p.id}/standards`]) {
      expect((await call(P.outsider, 'GET', path)).status).toBe(404)
      expect((await call(null, 'GET', path)).status).toBe(401)
    }
    expect((await standards(P.stranger)).mayManage).toBe(false)
    const writes: Array<[string, string, unknown?]> = [
      ['PUT', `${org()}/standards/settings`, { version: 1, enabled: true, dailyCostUsd: 5, kinds: [] }],
      ['POST', `${org()}/standards`, { fileId: await aFile('1. A.') }],
      ['PATCH', `${org()}/standards/${file.id}`, { ownerId: P.editor.userId }],
      ['PATCH', `${org()}/standard-rules/${file.rules[0]!.id}`, { level: 'should' }],
      ['DELETE', `${org()}/standards/${file.id}`],
    ]
    for (const [method, path, body] of writes) {
      for (const who of [P.owner, P.stranger, P.architect]) expect(await refusal(who, method, path, body)).toEqual([403, 'forbidden'])
      expect((await refusal(P.outsider, method, path, body))[0]).toBe(404)
    }
    for (const who of [P.stranger, P.architect]) for (const path of [`${org()}/documents/${p.design}/standards`, `${org()}/spec-projects/${p.id}/standards`]) expect((await call(who, 'GET', path)).status).toBe(404)
    expect(await designView(p, P.viewer)).toMatchObject({ mayCheck: false, mayAsk: false })
    expect(await designView(p, P.commenter)).toMatchObject({ mayCheck: true, mayAsk: false })
    expect(await refusal(P.viewer, 'POST', `${org()}/documents/${p.design}/standards/check`, {})).toEqual([403, 'forbidden'])
    for (const who of [P.editor, P.commenter, P.viewer]) expect(await refusal(who, 'PUT', `${org()}/spec-projects/${p.id}/standards/kinds`, { kinds: [] })).toEqual([403, 'forbidden'])
    // a document that is no design has no standards
    const [req] = (await w.t.admin`select id from spec_documents where spec_id = ${p.specId} and kind = 'requirements'`) as [{ id: string }]
    expect((await call(P.editor, 'GET', `${org()}/documents/${req.id}/standards`)).status).toBe(404)
  })

  test('a changed level or a new owner keeps the results; the audit log has each change with ids only', async () => {
    await noStandards()
    const file = await mark(await aFile(TEN.join('\n')))
    await settings()
    const p = await aProject()
    script = honest
    await check(p)
    await ok(P.orgOwner, 'PATCH', `${org()}/standard-rules/${file.rules[0]!.id}`, { level: 'should', ownerId: P.architect.userId })
    expect(await designView(p)).toMatchObject({ state: 'checked', counts: { breaksMust: 1, breaksShould: 1 } })
    const rows = (await w.t.admin`select action, target_type, details from audit_events where org_id = ${A} and action like 'specs.standards.%' order by id desc limit 3`) as Array<{ action: string; target_type: string; details: Record<string, unknown> }>
    expect(rows.map((r) => [r.action, r.target_type])).toEqual([['specs.standards.rule_changed', 'design_standard'], ['specs.standards.settings_changed', 'organization'], ['specs.standards.file_added', 'design_standard']])
    expect(rows[0]!.details).toMatchObject({ standardId: file.id, ruleId: file.rules[0]!.id, level: 'should', ownerId: P.architect.userId })
  })

  test('with specs.company_standards off nothing is changed, checked or read again; what is there is shown, and an exception still counts', async () => {
    await noStandards()
    const fileId = await aFile(TEN.join('\n'))
    const file = await mark(fileId, P.architect.userId)
    await settings()
    const p = await aProject()
    script = honest
    await check(p)
    const asked = await ok(P.editor, 'POST', `${org()}/spec-projects/${p.id}/standard-exceptions`, { ruleId: file.rules[0]!.id, reason: 'Why', until: day(10) }, 201)
    await setFlag(false)
    try {
      for (const [who, method, path, body] of [
        [P.orgOwner, 'PUT', `${org()}/standards/settings`, { version: 1, enabled: true, dailyCostUsd: 5, kinds: [] }],
        [P.orgOwner, 'PATCH', `${org()}/standard-rules/${file.rules[0]!.id}`, { level: 'should' }],
        [P.editor, 'POST', `${org()}/documents/${p.design}/standards/check`, {}],
        [P.editor, 'POST', `${org()}/spec-projects/${p.id}/standard-exceptions`, { ruleId: file.rules[2]!.id, reason: 'Why', until: day(10) }],
        [P.architect, 'POST', `${org()}/standard-exceptions/${asked.id}/decision`, { version: 1, approve: true }],
      ] as const) expect((await refusal(who, method, path, body)).slice(0, 2)).toEqual([403, 'feature_disabled'])
      await newVersion(fileId, '1. Only one.')
      expect((await sweepStandards(sweepEnv)).organisations).toBe(0)
      expect(await designView(p)).toMatchObject({ state: 'checked', counts: { breaksMust: 2 } })
    } finally {
      await setFlag(true)
    }
    expect(await sweepStandards(sweepEnv)).toMatchObject({ organisations: 1, read: 1, failed: 0 })
  })
})
