/**
 * RPO-16 on PostgreSQL, through its routes, the look of the worker and the agent job: three made-up systems with two shared
 * capabilities (made-up-systems.ts, whose vectors stand in for the language model), PLT-15's fake runner with an agent that
 * reads its prompt, and PLT-02's jobs run as the worker runs them.
 *
 * - the look: what it offers, with and without the model, a model that cannot be asked, what is read again, a look that
 *   died, the switch;
 * - answers: the same, not the same, taken back; refused pairs do not come back; which comparison takes a feature in;
 * - the table: each cell with its evidence, "not found", never "no"; rules that came, changed and went; features and
 *   systems that came and went while the agent worked; the export;
 * - who may: every role, projects a person may not read, another organisation, signed out; an agent job shows nothing of
 *   them; records without a title or a rule.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { LATE_STATISTICS, lateStatistics } from '@nexgile/db/src/testing.ts'
import { ComparisonCandidates, ComparisonList, FeatureComparison, type AnswerPairBody } from '@nexgile/platform-client'
import type { SpecAgentJobRequest } from '@nexgile/spec-model'
import { answeredOrWaiting } from '../../../../test/helpers/at-once.ts'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { addMember, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { EmbedUnavailable } from '@nexgile/text-vectors/embedder'
import { createRunnerServices, type RunnerServices } from '../../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../../modules/runners/providers/fake.ts'
import { agentJobWaitsIdle, registerAgentJobJobs } from '../../agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../../agent-jobs/env.ts'
import { configureAgentJobs, createAgentJobWith, DISPATCH_JOB, type AgentJobsEnv } from '../../agent-jobs/service.ts'
import { createProjectDoc, deleteProjectDoc } from '../../project-docs.ts'
import { wordingKey } from '../../rule-certainty.ts'
import { archiveProject, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { COMPARISON_LOOK_JOB, registerComparisonLook, STALE_LOOK_MS, type ComparisonLookEnv } from '../look.ts'
import { SAME, SYSTEMS, vectorOf } from './made-up-systems.ts'

setDefaultTimeout(60_000)

const ENGINE_WS = 'engine-ws-1'
let w: OrgsWorld
let c: TwoOrgContext
let runners: RunnerServices
let runner: FakeRunnerCalls
let env: AgentJobsEnv
let queue: JobQueue
let sctx: SpecsContext
let A = ''
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'viewer' | 'halfway' | 'stranger' | 'orgViewer' | 'outsider', Person>
const registry = new JobRegistry()
const off = new Set<string>()
/** Texts the language model was asked for. */
const read: string[] = []
let model: ComparisonLookEnv['embedder']
/** The agent: answers from its prompt. */
let reply: (prompt: string) => string
let beforeReply: () => Promise<void>
const turns: SpecAgentJobRequest[] = []

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'compare')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'commenter', 'viewer', 'halfway', 'stranger'] as const) {
    P[who] = await w.signIn(`compare-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  P.orgViewer = await w.signIn(`compare-orgviewer-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.orgViewer, 'viewer')
  await shareAiConnection(w, P.owner, A)
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  runner = createFakeRunnerCalls()
  runner.onCall('workspaces:get', () => [{ id: ENGINE_WS, rootPath: '/data/config/workspaces/cloud' }])
  runner.onCall('specs:runAgentJob', (args) => {
    const request = args[1] as SpecAgentJobRequest
    turns.push(request)
    const sessionId = `session-${turns.length}`
    void beforeReply().then(() => runner.push('specs:agentJobFinished', [ENGINE_WS, { jobId: request.jobId, sessionId, ok: true, reply: reply(request.prompt), usage: { model: 'deepseek-chat', inputTokens: 1200, outputTokens: 80, costUsd: 0.001 } }]))
    return { sessionId }
  })
  runners = createRunnerServices({ config: w.config, db: w.t.db, logger: w.deps.logger, metrics: w.deps.metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: new FakeRunnerProvider(), inProcess: false })
  env = { ...agentJobsEnvOf(w.deps), flagEnabled: (flag) => !off.has(flag), runnerCalls: runner.deps, runners, waitPollMs: 25, flagPollMs: 100 }
  configureAgentJobs(env)
  registerAgentJobJobs(registry)
  registerComparisonLook(registry, () => ({ db: w.t.db, now: () => w.clock.now, embedder: model, enabled: () => !off.has('specs.compare_systems'), readsMeaning: () => !off.has('specs.knowledge_meaning') }))
  queue = createJobQueue(w.t.db)
}, 120_000)

afterAll(async () => {
  configureAgentJobs(null)
  await agentJobWaitsIdle()
  await runners?.close()
  const rows = async (sql: Promise<unknown>) => JSON.stringify(await sql)
  const places = { logs: w.lines.join('\n'), audit: await rows(w.t.admin`select action, details from audit_events where action like 'specs.feature_%'`), jobs: await rows(w.t.admin`select payload from jobs`), reports: await rows(w.t.admin`select result from agent_jobs`) }
  await w?.close()
  for (const [place, said] of Object.entries(places)) for (const text of ['Preisfindung', 'Pricing', 'percent off', 'price_list', 'Who pays the freight']) expect([place, text, said.includes(text)]).toEqual([place, text, false])
}, 60_000)

beforeEach(async () => {
  // a plan has room for a few agent workspaces, and each project with a job has one
  await w.t.admin`delete from workspaces where org_id = ${A}`
  off.clear()
  read.length = 0
  turns.length = 0
  model = {
    model: 'made-up@1',
    async embed(_kind, texts) {
      read.push(...texts)
      return texts.map((t) => vectorOf(t.split('\n')[0]!))
    },
  }
  reply = () => 'nothing'
  beforeReply = async () => {}
  // a fresh minute of rate limits for each test
  w.clock.now += 61_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

const owner = () => ({ userId: P.owner.userId, source: 'person' as const })
const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })
const markdownOf = (f: { overview: string; rules: readonly string[] }) => `## Overview\n\n${f.overview}\n\n## Requirements\n\n${f.rules.map((r, i) => (r.startsWith('REQ-') ? `- ${r}` : `- REQ-X-${String(i + 1).padStart(3, '0')}: ${r}`)).join('\n')}\n`

interface System {
  id: string
  name: string
  /** Document ids by the feature's title. */
  features: Map<string, string>
}
let n = 0
type Made = { title: string; overview: string; rules: readonly string[]; code?: readonly string[] }
/** A private project; `editor`, `commenter` and `viewer` are in each, `halfway` where `halfway` says so. */
async function aSystem(name: string, features: readonly Made[], opts: { halfway?: boolean } = {}): Promise<System> {
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, owner(), { name, key: `CS${(++n).toString(36).toUpperCase().padStart(3, '0')}`, description: '', visibility: 'private' }, { builtinSkills: false })
    for (const who of ['editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner(), project.id, P[who].userId, who)
    if (opts.halfway) await putMember(tx, sctx, owner(), project.id, P.halfway.userId, 'editor')
    const out = new Map<string, string>()
    for (const f of features) out.set(f.title, await addFeature(tx, project.id, f))
    return { id: project.id, name, features: out }
  })
}
async function addFeature(tx: Parameters<Parameters<typeof w.t.db.withOrg>[1]>[0], projectId: string, f: Made): Promise<string> {
  const doc = await createProjectDoc(tx, sctx, owner(), projectId, { kind: 'feature', name: `feature-${++n}`, title: f.title })
  await tx.sql`update spec_documents set markdown = ${markdownOf(f)}, revision = revision + 1 where id = ${doc.id}`
  for (const lines of f.code ?? []) await evidence(tx, projectId, doc.id, 'REQ-X-001', f.rules[0]!, lines)
  return doc.id
}
async function evidence(tx: Parameters<Parameters<typeof w.t.db.withOrg>[1]>[0], projectId: string, documentId: string, ref: string, text: string, lines: string): Promise<void> {
  const id = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  await tx.sql`insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at) values (${id}, ${A}, ${projectId}, ${documentId}, ${ref}, ${text}, 'code', ${wordingKey(text)}, 'agent', ${now}, ${now})`
  await tx.sql`insert into requirement_source_code (source_id, org_id, project_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at) values (${id}, ${A}, ${projectId}, 'octo/system', ${`src/part-${++n}.sql`}, 3, 7, ${'a'.repeat(40)}, ${lines}, 'checked', ${now})`
}
const rewrite = (documentId: string, f: Made) => inA((tx) => tx.sql`update spec_documents set markdown = ${markdownOf(f)}, revision = revision + 1 where id = ${documentId}`)
const threeSystems = async (opts: { halfway?: boolean } = {}) => [await aSystem('Web shop', SYSTEMS.shop, { halfway: true }), await aSystem('Depot', SYSTEMS.wholesale, { halfway: true }), await aSystem('Plant', SYSTEMS.factory, opts)] as const

const base = (orgId = A) => `/api/v1/orgs/${orgId}/feature-comparisons`
const candidates = async (systems: readonly System[], who = P.viewer) => {
  const res = await w.call(who, 'GET', `${base()}/candidates?projects=${systems.map((s) => s.id).join()}`)
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return ComparisonCandidates.parse(res.body)
}
const lookIn = (systems: readonly System[], who: Person | null = P.editor) => w.call(who, 'POST', `${base()}/look`, { projects: systems.map((s) => s.id) })
const answer = (features: readonly [string, string], says: AnswerPairBody['answer'], who: Person | null = P.editor) => w.call(who, 'PUT', `${base()}/pairs`, { features, answer: says })
async function same(a: string, b: string, who = P.editor): Promise<string> {
  const res = await answer([a, b], 'same', who)
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return res.body.comparisonId as string
}
const get = async (id: string, who = P.viewer, via: Pick<WorldApp, 'call'> = w) => {
  const res = await via.call(who, 'GET', `${base()}/${id}`)
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return FeatureComparison.parse(res.body)
}
const list = async (who = P.viewer) => ComparisonList.parse((await w.call(who, 'GET', base())).body).items
const titles = (found: ComparisonCandidates) => found.pairs.map((p) => p.features.map((f) => f.title).join(' = '))

/** What the worker does with the queued jobs of a kind; the errors that put one back. */
async function work(kind = DISPATCH_JOB, tries?: number): Promise<string[]> {
  const failed: string[] = []
  for (const job of await queue.claim('test-worker', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: tries ?? job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    try {
      await registry.get(kind)!.handler(job.payload, ctx)
      await queue.complete(job.id, 'test-worker')
    } catch (err) {
      await queue.fail(job.id, 'test-worker', err)
      failed.push((err as Error).message)
    }
  }
  await agentJobWaitsIdle()
  return failed
}
async function looked(systems: readonly System[], who = P.editor): Promise<ComparisonCandidates> {
  expect((await lookIn(systems, who)).status).toBe(200)
  expect(await work(COMPARISON_LOOK_JOB)).toEqual([])
  return candidates(systems, who)
}
/** The numbers of the rules in a prompt, by their words. */
const numberOf = (prompt: string, words: string) => new RegExp(`^([XYZ]\\d+): .*${words}`, 'm').exec(prompt)?.[1] ?? '?'
const rows = (of: unknown[]) => `\`\`\`feature-comparison\n${JSON.stringify({ rows: of })}\n\`\`\``
const PRICING = (prompt: string) =>
  rows([
    { about: 'Discount for large quantities', rules: [numberOf(prompt, '20 pieces'), numberOf(prompt, '100 pieces'), numberOf(prompt, 'Ab 50')], result: 'same', difference: '' },
    { about: 'Who pays the freight', rules: [numberOf(prompt, 'for shipping'), numberOf(prompt, 'Freight')], result: 'different', difference: 'Web shop charges 4.90 EUR below 50 EUR, Depot nothing above 500 EUR.' },
    { about: 'Rounding', rules: [numberOf(prompt, 'round each')], result: 'different', difference: 'Depot and Plant do not round.' },
    { about: 'Rebate of a group', rules: [numberOf(prompt, 'group A')], result: 'same', difference: '' },
  ])
async function compared(id: string, who = P.editor): Promise<FeatureComparison> {
  const res = await w.call(who, 'POST', `${base()}/${id}/compare`)
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  expect(await work()).toEqual([])
  return get(id, who)
}

// ── the look ────────────────────────────────────────────────────────────────

describe('looking for the same capability', () => {
  test('two shared capabilities of three systems are found; "Orders" and "Order of steps" are not', async () => {
    const systems = await threeSystems()
    const before = await candidates(systems)
    expect(before).toMatchObject({ enabled: true, mayChange: false, look: null, pairs: [], refused: [] })
    expect(before.projects.map((p) => p.name)).toEqual(['Web shop', 'Depot', 'Plant'])

    const started = await lookIn(systems)
    expect(started.status).toBe(200)
    expect(ComparisonCandidates.parse(started.body).look).toMatchObject({ state: 'looking', read: 0, isByMeaning: false })
    // a second person who looks at the same moment gets the same look
    expect((await lookIn(systems, P.owner)).status).toBe(200)
    expect(await work(COMPARISON_LOOK_JOB)).toEqual([])
    expect(read).toHaveLength(15)

    const found = await candidates(systems)
    expect(found.look).toMatchObject({ state: 'done', error: null, features: 15, read: 15, isByMeaning: true })
    expect(titles(found).toSorted()).toEqual(SAME.map((p) => p.join(' = ')).toSorted())
    expect(found.pairs.find((p) => p.features[0].title === 'Pricing' && p.features[1].title === 'Conditions')).toMatchObject({ why: ['meaning', 'code', 'words'], shared: ['price_list'] })
    // in the order in which the systems were asked for
    expect((await candidates([systems[2], systems[0]])).look).toBeNull()
    const turned = await candidates([systems[1], systems[2], systems[0]])
    expect(turned.pairs.every((p) => [systems[1].id, systems[2].id, systems[0].id].indexOf(p.features[0].projectId) < [systems[1].id, systems[2].id, systems[0].id].indexOf(p.features[1].projectId))).toBe(true)
  })

  test('only what changed is read again, and a feature that went takes its pairs along', async () => {
    const systems = await threeSystems()
    await looked(systems)
    read.length = 0
    await rewrite(systems[0].features.get('Pricing')!, { ...SYSTEMS.shop[1]!, rules: ['One new rule.'] })
    await looked(systems)
    expect(read.map((t) => t.split('\n')[0])).toEqual(['Pricing'])
    await inA((tx) => deleteProjectDoc(tx, sctx, owner(), systems[0].features.get('Pricing')!))
    expect(titles(await candidates(systems)).some((t) => t.includes('Pricing'))).toBe(false)
    // another model reads everything
    read.length = 0
    model = { ...model!, model: 'made-up@2' }
    await looked(systems)
    expect(read).toHaveLength(14)
  })

  test('without the model, words and names decide, and the page can say so', async () => {
    const systems = await threeSystems()
    model = null
    const found = await looked(systems)
    expect(found.look).toMatchObject({ state: 'done', isByMeaning: false, read: 0, features: 15 })
    expect(titles(found)).toEqual(['Pricing = Conditions'])
    off.add('specs.knowledge_meaning')
    model = { model: 'x', embed: () => Promise.reject(new Error('is never asked')) }
    expect((await looked(systems)).look).toMatchObject({ state: 'done', isByMeaning: false })
  })

  test('a model that does not answer is tried again, then the look goes on without it', async () => {
    const systems = await threeSystems()
    model = { model: 'made-up@1', embed: () => Promise.reject(new EmbedUnavailable('no memory')) }
    await lookIn(systems)
    expect(await work(COMPARISON_LOOK_JOB)).toEqual(['no memory'])
    expect((await candidates(systems)).look?.state).toBe('looking')
    await w.t.admin`update jobs set run_at = now() where kind = ${COMPARISON_LOOK_JOB}`
    expect(await work(COMPARISON_LOOK_JOB, 4)).toEqual([])
    expect((await candidates(systems)).look).toMatchObject({ state: 'done', isByMeaning: false })
  })

  test('a look that broke is failed at its last try, and one that died can be started again', async () => {
    const systems = await threeSystems()
    model = { model: 'made-up@1', embed: () => Promise.reject(new Error('broken')) }
    await lookIn(systems)
    expect(await work(COMPARISON_LOOK_JOB, 4)).toEqual(['broken'])
    expect((await candidates(systems)).look).toMatchObject({ state: 'failed', error: 'internal' })
    await w.t.admin`delete from jobs where kind = ${COMPARISON_LOOK_JOB}`

    await lookIn(systems)
    await w.t.admin`delete from jobs where kind = ${COMPARISON_LOOK_JOB}`
    await lookIn(systems)
    expect(await w.t.admin`select 1 from jobs where kind = ${COMPARISON_LOOK_JOB}`).toHaveLength(0)
    w.clock.now += STALE_LOOK_MS + 1_000
    await lookIn(systems)
    expect(await w.t.admin`select 1 from jobs where kind = ${COMPARISON_LOOK_JOB}`).toHaveLength(1)
    await w.t.admin`delete from jobs where kind = ${COMPARISON_LOOK_JOB}`
  })

  test('while the switch is off a look at work ends, and nobody starts one', async () => {
    const systems = await threeSystems()
    await lookIn(systems)
    off.add('specs.compare_systems')
    expect(await work(COMPARISON_LOOK_JOB)).toEqual([])
    expect(read).toEqual([])
    expect((await candidates(systems)).look).toMatchObject({ state: 'failed', error: 'paused' })
  })

  test('empty projects, and a request that names one project twice, four, or a word', async () => {
    const empty = [await aSystem('Empty', []), await aSystem('Also empty', [])]
    expect(await looked(empty)).toMatchObject({ look: { state: 'done', features: 0, read: 0 }, pairs: [] })
    const [a, b] = empty as [System, System]
    for (const projects of [[a.id], [a.id, a.id.toUpperCase()], [a.id, b.id, a.id], [a.id, b.id, Bun.randomUUIDv7(), Bun.randomUUIDv7()], ['x', b.id], []]) {
      expect([projects.length, (await w.call(P.editor, 'POST', `${base()}/look`, { projects })).status]).toEqual([projects.length, 400])
      expect((await w.call(P.editor, 'GET', `${base()}/candidates?projects=${projects.join()}`)).status).toBe(400)
    }
    expect((await w.call(P.editor, 'GET', `${base()}/candidates`)).status).toBe(400)
    expect((await w.call(P.editor, 'GET', `${base()}/candidates?projects=${a.id.toUpperCase()},${b.id}`)).status).toBe(200)
  })
})

// ── answers ─────────────────────────────────────────────────────────────────

describe('saying which are the same', () => {
  test('a refused pair does not come back, for anyone, until somebody takes that back', async () => {
    const systems = await threeSystems()
    const found = await looked(systems)
    const pair = found.pairs.find((p) => p.features[1].title === 'Conditions')!.features
    const ids = [pair[1].id, pair[0].id] as const
    expect((await answer(ids, 'different')).body).toEqual({ comparisonId: null })
    // twice is once
    expect((await answer(ids, 'different', P.owner)).status).toBe(200)
    for (const who of [P.editor, P.viewer, P.owner]) {
      const now = await candidates(systems, who)
      expect(titles(now)).not.toContain('Pricing = Conditions')
      expect(now.refused.map((r) => r.features.map((f) => f.title))).toEqual([['Pricing', 'Conditions']])
      expect(now.refused[0]!.byName).toBeTruthy()
    }
    expect(titles(await looked(systems))).not.toContain('Pricing = Conditions')
    // nor in a look at two of them
    expect(titles(await looked(systems.slice(0, 2)))).toEqual(['Orders = Sales orders'])
    await answer(ids, 'open')
    expect(titles(await candidates(systems))).toContain('Pricing = Conditions')
    expect((await candidates(systems)).refused).toEqual([])
  })

  test('confirmed pairs join in one comparison and are offered no more', async () => {
    const systems = await threeSystems()
    await looked(systems)
    const [shop, depot, plant] = systems.map((s) => s.features) as [Map<string, string>, Map<string, string>, Map<string, string>]
    const id = await same(shop.get('Pricing')!, depot.get('Conditions')!)
    expect(await same(depot.get('Conditions')!, plant.get('Preisfindung')!)).toBe(id)
    // the third pair is in it already
    expect(await same(plant.get('Preisfindung')!, shop.get('Pricing')!)).toBe(id)
    const orders = await same(shop.get('Orders')!, plant.get('Bestellungen der Filialen')!)
    expect(orders).not.toBe(id)
    expect(titles(await candidates(systems)).toSorted()).toEqual(['Orders = Sales orders', 'Sales orders = Bestellungen der Filialen'])
    const comparison = await get(id)
    expect(comparison.systems.map((s) => [s.project.name, s.features.map((f) => [f.title, f.rules, f.isCompared])])).toEqual([
      ['Web shop', [['Pricing', 3, false]]],
      ['Depot', [['Conditions', 3, false]]],
      ['Plant', [['Preisfindung', 2, false]]],
    ])
    expect(comparison).toMatchObject({ rows: [], job: null, comparedAt: null, mayChange: false, mayCompare: false })
    expect(comparison.left).toHaveLength(8)
    expect((await get(id, P.editor)).mayCompare).toBe(true)
    // an agent compares: where no AI is used the features stand beside each other, and can still be changed
    const aiOff = new FlagService({ env: 'test', source: staticFlagSource(new Map([['cloud.ai', { enabled: false }]])), logger: w.deps.logger })
    await aiOff.start()
    expect(await get(id, P.editor, w.app({ deps: { flags: aiOff } }))).toMatchObject({ enabled: true, mayChange: true, mayCompare: false })
    // what is together cannot be called different
    const res = await answer([shop.get('Pricing')!, depot.get('Conditions')!], 'different')
    expect([res.status, res.body.error.details]).toEqual([409, { reason: 'together' }])
  })

  test('two features that a look did not offer can be put together, and a fourth system gets a comparison of its own', async () => {
    const [shop, depot, plant] = await threeSystems()
    const bank = await aSystem('Bank', SYSTEMS.bank)
    const [a, b, d, e] = [shop.features.get('Customer accounts')!, depot.features.get('Commission')!, plant.features.get('Shift plan')!, bank.features.get('Sign in')!]
    const id = await same(a, b)
    expect(await same(b, d)).toBe(id)
    const other = await same(a, e)
    expect(other).not.toBe(id)
    // a second feature of a system that is in it
    expect(await same(b, shop.features.get('Reviews')!)).toBe(id)
    expect((await get(id)).systems.map((s) => s.features.length)).toEqual([2, 1, 1])
    expect((await list()).slice(0, 2).map((x) => x.id)).toEqual([other, id])
  })

  test('a refusal that turns out wrong: the same after all', async () => {
    const [shop, depot] = await threeSystems()
    const pair = [shop.features.get('Reviews')!, depot.features.get('Truck routes')!] as const
    await answer(pair, 'different')
    const id = await same(...pair)
    expect((await candidates([shop, depot])).refused).toEqual([])
    expect((await get(id)).systems).toHaveLength(2)
  })

  test('features of one project, documents that are none, and gone ones', async () => {
    const [shop, depot] = await threeSystems()
    const [a, b] = [shop.features.get('Orders')!, depot.features.get('Sales orders')!]
    expect((await answer([a, shop.features.get('Pricing')!], 'same')).status).toBe(400)
    expect((await answer([a, a.toUpperCase()], 'same')).status).toBe(400)
    expect((await answer([a, Bun.randomUUIDv7()], 'same')).status).toBe(404)
    await inA((tx) => deleteProjectDoc(tx, sctx, owner(), b))
    for (const says of ['same', 'different', 'open'] as const) expect((await answer([a, b], says)).status).toBe(404)
  })

  test('two people who confirm at the same moment make one comparison', async () => {
    const [shop, depot] = await threeSystems()
    const pair = [shop.features.get('Orders')!, depot.features.get('Sales orders')!] as const
    const made = await Promise.all([same(...pair), same(pair[1], pair[0], P.owner), same(...pair)])
    expect(new Set(made).size).toBe(1)
  })
})

// ── the table ───────────────────────────────────────────────────────────────

describe('the table', () => {
  async function pricing(systems?: readonly System[]) {
    const [shop, depot, plant] = systems ?? (await threeSystems())
    const id = await same(shop!.features.get('Pricing')!, depot!.features.get('Conditions')!)
    await same(shop!.features.get('Pricing')!, plant!.features.get('Preisfindung')!)
    return { id, shop: shop!, depot: depot!, plant: plant! }
  }

  test('says what each system does with its evidence, "not found" where nothing was found, and never no', async () => {
    const { id } = await pricing()
    reply = PRICING
    const res = await w.call(P.editor, 'POST', `${base()}/${id}/compare`)
    expect([res.status, res.body.job.status, res.body.mayCompare]).toEqual([200, 'queued', false])
    // a second press while it works
    const again = await w.call(P.owner, 'POST', `${base()}/${id}/compare`)
    expect([again.status, again.body.error.code]).toEqual([409, 'job_running'])
    expect((await list()).find((x) => x.id === id)).toMatchObject({ isRunning: true, comparedAt: null })
    expect(await work()).toEqual([])
    expect(turns).toHaveLength(1)
    expect(turns[0]!.prompt).toContain('X1: WHEN an order has more than 20 pieces THE SYSTEM SHALL take 5 percent off.')

    const table = await get(id)
    expect(table.job).toMatchObject({ status: 'succeeded', errorCode: null })
    expect(table.rows.map((r) => [r.about, r.result, r.note, r.cells.map((x) => (x.state === 'found' ? x.rules.map((rule) => rule.ref).join() : x.state))])).toEqual([
      // the agent called three different numbers the same
      ['Discount for large quantities', 'different', null, ['REQ-X-001', 'REQ-X-002', 'REQ-X-001']],
      ['Who pays the freight', 'different', 'Web shop charges 4.90 EUR below 50 EUR, Depot nothing above 500 EUR.', ['REQ-X-002', 'REQ-X-003', 'not_found']],
      // it wrote that the others do not round: nobody knows that
      ['Rounding', null, null, ['REQ-X-003', 'not_found', 'not_found']],
      ['Rebate of a group', null, null, ['not_found', 'REQ-X-001', 'not_found']],
    ])
    expect(JSON.stringify(table)).not.toContain('do not round')
    const [discount] = table.rows
    expect(discount!.cells[0]!.rules[0]).toMatchObject({ text: 'WHEN an order has more than 20 pieces THE SYSTEM SHALL take 5 percent off.', since: null, moreEvidence: 0, evidence: [{ repository: 'octo/system', lineFrom: 3, lineTo: 7, isOld: false, url: null }, { repository: 'octo/system' }] })
    expect(discount!.cells[1]!.rules[0]!.evidence).toEqual([])
    // one rule is in no row, and the page says so
    expect(table.left.map((r) => r.text)).toEqual(['Preise gelten für ein Quartal.'])
    expect((await list()).find((x) => x.id === id)).toMatchObject({ isRunning: false, rows: 4, different: 2, onlyInOne: 2 })
  })

  test('rules that came, changed and went since are said to have', async () => {
    const { id, shop } = await pricing()
    reply = PRICING
    await compared(id)
    const [first, second, third] = SYSTEMS.shop[1]!.rules as [string, string, string]
    await rewrite(shop.features.get('Pricing')!, { ...SYSTEMS.shop[1]!, rules: [first.replace('20 pieces', '30 pieces'), second, 'REQ-X-009: A gift card counts as money.'] })
    const table = await get(id)
    const cells = table.rows.flatMap((r) => r.cells[0]!.rules)
    expect(cells.map((r) => [r.text, r.since])).toEqual([
      [first.replace('20 pieces', '30 pieces'), 'reworded'],
      [second, null],
      [third, 'gone'],
    ])
    expect(cells[0]!.evidence.every((e) => e.isOld)).toBe(true)
    expect(table.left.map((r) => r.text)).toContain('A gift card counts as money.')
  })

  test('a feature that came later is not compared yet, and one that is taken out leaves no trace', async () => {
    const { id, shop, depot, plant } = await pricing()
    await w.call(P.editor, 'DELETE', `${base()}/${id}/features/${plant.features.get('Preisfindung')!}`)
    reply = PRICING
    await compared(id)
    expect((await get(id)).systems).toHaveLength(2)
    await same(shop.features.get('Pricing')!, plant.features.get('Preisfindung')!)
    let table = await get(id)
    expect(table.rows.map((r) => r.cells[2]!.state)).toEqual(['not_compared', 'not_compared', 'not_compared', 'not_compared'])
    expect(table.systems.map((s) => s.features[0]!.isCompared)).toEqual([true, true, false])
    table = await compared(id)
    expect(table.rows[0]!.cells[2]!.state).toBe('found')

    const gone = await w.call(P.editor, 'DELETE', `${base()}/${id}/features/${depot.features.get('Conditions')!.toUpperCase()}`)
    table = FeatureComparison.parse(gone.body)
    expect(table.systems.map((s) => s.project.name)).toEqual(['Web shop', 'Plant'])
    // "different" was said of three systems, and nobody knows of which
    expect(table.rows.map((r) => [r.about, r.result, r.note])).toEqual([
      ['Discount for large quantities', null, null],
      ['Who pays the freight', null, null],
      ['Rounding', null, null],
    ])
    const two = await w.call(P.editor, 'DELETE', `${base()}/${id}/features/${shop.features.get('Pricing')!}`)
    expect([two.status, two.body.error.details]).toEqual([409, { reason: 'needs_two' }])
    expect((await w.call(P.editor, 'DELETE', `${base()}/${id}/features/${Bun.randomUUIDv7()}`)).status).toBe(404)
    expect((await w.call(P.editor, 'DELETE', `${base()}/${id}`)).status).toBe(204)
    expect((await w.call(P.editor, 'GET', `${base()}/${id}`)).status).toBe(404)
    expect((await w.call(P.editor, 'DELETE', `${base()}/${id}`)).status).toBe(404)
  })

  test('one of two features of a system is taken out: nothing says that the system has no rule about what stood there', async () => {
    const { shop, depot, id } = await pricing()
    await same(shop.features.get('Orders')!, depot.features.get('Conditions')!)
    reply = (prompt) =>
      rows([
        { about: 'Discount for large quantities', rules: [numberOf(prompt, '20 pieces'), numberOf(prompt, '100 pieces')], result: 'different', difference: '5 or 8 percent.' },
        { about: 'Cancelling', rules: [numberOf(prompt, 'let the customer cancel')], result: 'same' },
        { about: 'Large orders', rules: [numberOf(prompt, '10 pieces of one article'), numberOf(prompt, 'round each'), numberOf(prompt, 'group A')], result: 'different', difference: 'Another limit.' },
        { about: 'Freight', rules: [numberOf(prompt, 'Freight')], result: 'same' },
      ])
    await compared(id)
    const gone = await w.call(P.editor, 'DELETE', `${base()}/${id}/features/${shop.features.get('Pricing')!}`)
    const table = FeatureComparison.parse(gone.body)
    expect(table.rows.map((r) => [r.about, r.cells.slice(0, 2).map((x) => x.state)])).toEqual([
      ['Cancelling', ['found', 'not_found']],
      ['Large orders', ['found', 'found']],
      // the agent found no rule for it in either feature of the shop
      ['Freight', ['not_found', 'found']],
    ])
    expect(table.left.map((r) => r.text)).toContain('WHEN an order has more than 100 pieces THE SYSTEM SHALL take 8 percent off.')
  })

  test('a feature is taken out while somebody writes in the page of another one: neither waits for the other', async () => {
    const { shop, depot, id } = await pricing()
    await same(shop.features.get('Orders')!, depot.features.get('Conditions')!)
    reply = (prompt) => rows([{ about: 'Discount for large quantities', rules: [numberOf(prompt, '20 pieces'), numberOf(prompt, '100 pieces')], result: 'different', difference: '5 or 8 percent.' }])
    await compared(id)
    const page = depot.features.get('Conditions')!
    const made = SYSTEMS.wholesale.find((f) => f.title === 'Conditions')!
    // it was changed, and nobody read its rules since
    await rewrite(page, { ...made, rules: [...made.rules, 'A pallet counts as 40 pieces.'] })
    let gone: Promise<Answer> | undefined
    await w.t.admin.begin(async (theirs) => {
      await theirs`select 1 from spec_documents where id = ${page} for no key update`
      gone = w.call(P.editor, 'DELETE', `${base()}/${id}/features/${shop.features.get('Pricing')!}`)
      expect(await answeredOrWaiting(w, gone)).toBe('waiting')
      await theirs`set local lock_timeout = '2s'`
      await theirs`update feature_comparison_cells c set text_key = c.text_key from feature_rules r where r.id = c.rule_id and r.document_id = ${page}`
    })
    const table = FeatureComparison.parse((await gone!).body)
    // the shop has another feature here, which has no rule about it
    expect([table.rows, table.left.map((r) => r.text).includes('A pallet counts as 40 pieces.')]).toEqual([[], true])
  })

  test('an answer about features that changed meanwhile is dropped, and so is one for a comparison that is gone', async () => {
    const { id, plant } = await pricing()
    reply = PRICING
    beforeReply = async () => {
      expect((await w.call(P.editor, 'DELETE', `${base()}/${id}/features/${plant.features.get('Preisfindung')!}`)).status).toBe(200)
    }
    const table = await compared(id)
    expect(table.rows).toEqual([])
    expect(table.job).toMatchObject({ status: 'canceled' })
    beforeReply = async () => {
      expect((await w.call(P.editor, 'DELETE', `${base()}/${id}`)).status).toBe(204)
    }
    expect((await w.call(P.editor, 'POST', `${base()}/${id}/compare`)).status).toBe(200)
    expect(await work()).toEqual([])
    expect((await w.t.admin`select status from agent_jobs where result ->> 'comparisonId' = ${id} order by created_at desc limit 1`)[0]?.status).toBe('canceled')
  })

  test('an answer without a table keeps the last one', async () => {
    const { id } = await pricing()
    reply = PRICING
    await compared(id)
    reply = () => 'They are all the same.'
    const table = await compared(id)
    expect(table.job).toMatchObject({ status: 'failed', errorCode: 'no_verdict' })
    expect(table.rows).toHaveLength(4)
    expect(table.mayCompare).toBe(true)
  })

  test('nothing to compare, and too much', async () => {
    const [shop, depot] = [await aSystem('Shop', [{ title: 'Empty', overview: 'Nothing yet.', rules: [] }]), await aSystem('Depot', [{ title: 'Full', overview: '', rules: Array.from({ length: 301 }, (_, i) => `Rule number ${i}.`) }])]
    const id = await same(shop.features.get('Empty')!, depot.features.get('Full')!)
    const none = await w.call(P.editor, 'POST', `${base()}/${id}/compare`)
    expect([none.status, none.body.error.details]).toEqual([409, { reason: 'nothing_to_compare' }])
    await rewrite(shop.features.get('Empty')!, { title: '', overview: '', rules: ['One.'] })
    const many = await w.call(P.editor, 'POST', `${base()}/${id}/compare`)
    expect([many.status, many.body.error.details]).toEqual([422, { limit: 'rules_per_feature_comparison', max: 300 }])
    const page = await get(id)
    expect([page.left.length, page.moreLeft]).toEqual([300, 2])
    for (const known of LATE_STATISTICS) {
      await lateStatistics(w.t.admin, known, ['feature_rules', 'requirement_sources', 'requirement_source_code'])
      const start = performance.now()
      expect((await get(id)).left).toHaveLength(300)
      // 0.1 s; through all sources of the organisation again for each rule it was 9 s with 400 sources
      expect([known, performance.now() - start < 3000]).toEqual([known, true])
    }
  })

  test('while the switch is off nobody is paid for, and an answer that comes then is not used', async () => {
    const { id } = await pricing()
    reply = PRICING
    expect((await w.call(P.editor, 'POST', `${base()}/${id}/compare`)).status).toBe(200)
    off.add('specs.compare_systems')
    expect(await work()).toEqual([])
    expect(turns).toEqual([])
    expect((await get(id)).job).toMatchObject({ status: 'canceled', errorCode: 'feature_disabled' })
    off.clear()
    beforeReply = async () => void off.add('specs.compare_systems')
    expect((await compared(id)).rows).toEqual([])
  })

  test('the export is Markdown with every cell, its evidence, and what nobody compared', async () => {
    const [shop, depot] = [await aSystem('Shop | *one*', [{ title: 'Refunds', overview: '', rules: ['A refund above 500 EUR | needs <b>two</b> people.', 'Kept [for ever](x).'], code: ['select 1 from refunds'] }]), await aSystem('Depot', [{ title: 'Credit notes', overview: '', rules: ['A credit note above 200 EUR needs two people.'] }])]
    const id = await same(shop.features.get('Refunds')!, depot.features.get('Credit notes')!)
    const file = () => w.call(P.viewer, 'GET', `${base()}/${id}/export.md`)
    expect((await file()).text).toContain('Nobody compared these systems yet.')
    reply = () => rows([{ about: 'Second person | for a refund', rules: ['X1', 'Y1'], result: 'different', difference: 'From 500 or from 200 EUR.' }, { about: 'Kept', rules: ['X2'], result: 'same' }])
    await compared(id)
    await inA((tx) => addFeature(tx, depot.id, { title: 'Later', overview: '', rules: ['Later.'] }).then((later) => tx.sql`insert into feature_comparison_features (org_id, comparison_id, document_id, added_at) values (${A}, ${id}, ${later}, now() + interval '1 day')`))
    const res = await file()
    expect([res.status, res.headers.get('content-type'), res.headers.get('content-disposition')]).toEqual([200, 'text/markdown; charset=utf-8', expect.stringContaining('refunds-comparison.md')])
    const { text } = res
    const lines = text.split('\n')
    const table = lines.filter((l) => l.startsWith('| '))
    expect(table[0]).toBe('| What | Shop \\| \\*one\\* | Depot | Result |')
    expect(table[1]).toBe('| --- | --- | --- | --- |')
    expect(table[2]).toMatch(/^\| Second person \\\| for a refund \| \*\*REQ-X-001\*\* A refund above 500 EUR \\\| needs \\<b\\>two\\<\/b\\> people\.<br>src\/part-\d+\.sql:3-7 \| \*\*REQ-X-001\*\* A credit note above 200 EUR needs two people\.<br>[^|]+ \| Different<br>From 500 or from 200 EUR\. \|$/)
    // the depot has a feature that nobody compared
    expect(table[3]).toEndWith('| not compared yet | Found in one system only |')
    expect(text).toContain('- Depot: **REQ-X-001** Later.')
    expect((await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.feature_comparison.changed' order by id desc limit 1`)[0]?.details).toEqual({ change: 'exported', rows: 2 })
  })
})

// ── who may ─────────────────────────────────────────────────────────────────

describe('who may', () => {
  test('every role: who edits documents of one of the projects changes, who reads all of them reads', async () => {
    const systems = await threeSystems()
    const pair = [systems[0].features.get('Orders')!, systems[1].features.get('Sales orders')!] as const
    const id = await same(...pair)
    const codes = async (who: Person | null) => [
      (await w.call(who, 'GET', `${base()}/candidates?projects=${systems.map((s) => s.id).join()}`)).status,
      (await lookIn(systems, who)).status,
      (await w.call(who, 'GET', `${base()}/${id}`)).status,
      (await w.call(who, 'GET', `${base()}/${id}/export.md`)).status,
      (await answer([systems[0].features.get('Reviews')!, systems[1].features.get('Truck routes')!], 'open', who)).status,
      (await w.call(who, 'POST', `${base()}/${id}/compare`)).status,
      (await w.call(who, 'DELETE', `${base()}/${id}/features/${Bun.randomUUIDv7()}`)).status,
      (await w.call(who, 'DELETE', `${base()}/${id}`)).status,
    ]
    expect(await codes(P.viewer)).toEqual([200, 403, 200, 200, 403, 403, 403, 403])
    expect(await codes(P.commenter)).toEqual([200, 403, 200, 200, 403, 403, 403, 403])
    expect(await codes(P.stranger)).toEqual([404, 404, 404, 404, 404, 404, 404, 404])
    expect(await codes(null)).toEqual([401, 401, 401, 401, 401, 401, 401, 401])
    expect(await codes(P.outsider)).toEqual([404, 404, 404, 404, 404, 404, 404, 404])
    // the same ids below their own organisation
    expect((await w.call(P.outsider, 'GET', `${base(c.orgB.id)}/${id}`)).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', `${base(c.orgB.id)}/candidates?projects=${systems.map((s) => s.id).join()}`)).status).toBe(404)
    expect(await codes(P.editor)).toEqual([200, 200, 200, 200, 200, 200, 404, 204])
    await w.t.admin`delete from jobs`
  })

  test('only projects count that the person may read: a comparison with a third one is not there for them', async () => {
    const systems = await threeSystems()
    await looked(systems)
    const [shop, depot, plant] = systems
    const id = await same(shop.features.get('Pricing')!, depot.features.get('Conditions')!)
    expect((await list(P.halfway)).map((x) => x.id)).toContain(id)
    await same(shop.features.get('Pricing')!, plant.features.get('Preisfindung')!)
    // halfway may edit in two of the three
    expect((await list(P.halfway)).map((x) => x.id)).not.toContain(id)
    expect((await w.call(P.halfway, 'GET', `${base()}/${id}`)).status).toBe(404)
    expect((await w.call(P.halfway, 'GET', `${base()}/candidates?projects=${systems.map((s) => s.id).join()}`)).status).toBe(404)
    // they are offered the pair as if nobody had said a word, and get a comparison of their own
    expect(titles(await looked([shop, depot], P.halfway))).toContain('Pricing = Conditions')
    const own = await same(shop.features.get('Pricing')!, depot.features.get('Conditions')!, P.halfway)
    expect(own).not.toBe(id)
    expect((await answer([shop.features.get('Pricing')!, plant.features.get('Preisfindung')!], 'different', P.halfway)).status).toBe(404)
  })

  test('the agent job says nothing of the other systems, and stops when the person may not read one any more', async () => {
    const [shop, depot, plant] = await threeSystems({ halfway: true })
    const id = await same(shop.features.get('Pricing')!, depot.features.get('Conditions')!, P.halfway)
    await same(shop.features.get('Pricing')!, plant.features.get('Preisfindung')!, P.halfway)
    reply = PRICING
    const table = await compared(id, P.halfway)
    expect(table.rows).toHaveLength(4)
    const job = await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/agent-jobs/${table.job!.id}`)
    expect(job.status).toBe(200)
    expect(JSON.stringify(job.body)).not.toContain('Depot')
    expect(job.body.job.result.counts).toEqual({ systems: 3, rows: 4, different: 2, left: 1 })

    beforeReply = async () => void (await w.t.admin`delete from spec_project_members where project_id = ${plant.id} and user_id = ${P.halfway.userId}`)
    reply = () => rows([{ about: 'Everything', rules: ['X1', 'Y1', 'Z1'], result: 'same' }])
    expect((await w.call(P.halfway, 'POST', `${base()}/${id}/compare`)).status).toBe(200)
    expect(await work()).toEqual([])
    const after = await get(id, P.viewer)
    expect(after.job).toMatchObject({ status: 'canceled' })
    expect(after.rows.map((r) => r.about)).not.toContain('Everything')
  })

  test('nobody starts the job by its kind, and not in a project where they only read', async () => {
    const [shop, depot] = await threeSystems()
    const id = await same(shop.features.get('Pricing')!, depot.features.get('Conditions')!)
    expect((await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${shop.id}/agent-jobs`, { kind: 'compare_features', comparisonId: id })).status).toBe(400)
    const start = (who: Person, projectId: string, comparisonId?: string) => inA((tx) => createAgentJobWith(env, tx, { projectId, kind: 'compare_features', requestedBy: who.userId, source: 'person', ...(comparisonId ? { comparisonId } : {}) }))
    await expect(start(P.editor, shop.id)).rejects.toMatchObject({ code: 'validation_failed' })
    await expect(start(P.viewer, shop.id, id)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(start(P.stranger, shop.id, id)).rejects.toMatchObject({ code: 'not_found' })
  })

  test('a feature in the trash and an archived project are out of the table, and come back', async () => {
    const [shop, depot, plant] = await threeSystems()
    const id = await same(shop.features.get('Pricing')!, depot.features.get('Conditions')!)
    await same(shop.features.get('Pricing')!, plant.features.get('Preisfindung')!)
    reply = PRICING
    await compared(id)
    await inA((tx) => deleteProjectDoc(tx, sctx, owner(), plant.features.get('Preisfindung')!))
    let table = await get(id)
    expect(table.systems.map((s) => s.project.name)).toEqual(['Web shop', 'Depot'])
    expect(table.rows.every((r) => r.cells.length === 2)).toBe(true)
    await w.t.admin`update spec_documents set deleted_at = null where id = ${plant.features.get('Preisfindung')!}`
    expect((await get(id)).systems).toHaveLength(3)
    await inA((tx) => archiveProject(tx, sctx, owner(), depot.id))
    table = await get(id)
    expect(table.systems.map((s) => s.project.name)).toEqual(['Web shop', 'Plant'])
    // the third system can come back: there is no room for a fourth
    const bank = await aSystem('Bank', SYSTEMS.bank)
    expect(await same(shop.features.get('Pricing')!, bank.features.get('Loans')!)).not.toBe(id)
    expect((await w.call(P.editor, 'GET', `${base()}/candidates?projects=${shop.id},${depot.id}`)).status).toBe(404)
  })

  test('the records name what happened by ids and counts', async () => {
    const [shop, depot] = await threeSystems()
    const from = (await w.t.admin`select coalesce(max(id::text), '') as id from audit_events`)[0]!.id as string
    const pair = [shop.features.get('Pricing')!, depot.features.get('Conditions')!].toSorted() as [string, string]
    await answer(pair, 'different')
    const id = await same(...pair)
    reply = PRICING
    await compared(id)
    const said = (await w.t.admin`select action, target_id, actor_type, details from audit_events where org_id = ${A} and action like 'specs.feature_%' and id::text > ${from} order by id`) as Array<{ action: string; target_id: string; actor_type: string; details: unknown }>
    expect(said.map((e) => [e.action, e.target_id, e.actor_type, e.details])).toEqual([
      ['specs.feature_pair.answered', pair[0], 'user', { other_document_id: pair[1], answer: 'different' }],
      ['specs.feature_pair.answered', pair[0], 'user', { other_document_id: pair[1], answer: 'same' }],
      ['specs.feature_comparison.changed', id, 'user', { change: 'created', features: 2 }],
      ['specs.feature_comparison.changed', id, 'user', { change: 'compare_started', features: 2 }],
      ['specs.feature_comparison.changed', id, 'system', { change: 'compared', rows: 4, different: 2 }],
    ])
  })
})
