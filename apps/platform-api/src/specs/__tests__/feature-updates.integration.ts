/**
 * DOC-1.2: a finished spec updates the features it changes. Through the spec's activity (`features.finish`), the
 * `specs.feature_update` job and SAG-01's pipeline with a fake runner and the collab service:
 *
 * - the story's second criterion: the last work item Done in a spec whose phases are all approved runs one
 *   `feature_update` job, whose answer becomes `agent` suggestions on the feature (the job's run as reference); the
 *   feature's text does not change until someone accepts;
 * - the fourth: reopening a phase and finishing again runs a new job (a new finish), the same finish never twice;
 * - the fifth: with `specs.agent_drafting` off the finish is recorded and no job runs (`not_updated`,
 *   `feature_disabled`); DOC-1.2's own kill switch `specs.feature_updates` does the same (`turned_off`);
 * - the corner cases: the feature deleted, the spec reopened or deleted before the update starts, someone's job still
 *   running on the feature, a feature linked after the finish, a spec without features, a work item without a spec,
 *   a title change; a person starting `feature_update` (roles, refusals, another organisation).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { FeatureChangeList, ProjectDocumentSummary, Spec, type FeatureChange } from '@nexgile/platform-client'
import { FEATURE_UPDATE_INSTRUCTION } from '@nexgile/spec-model/features'
import type { SpecAgentJobRequest, SpecAgentJobResult } from '@nexgile/spec-model'
import { shareAiConnection } from '../../../test/helpers/ai-connection.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../test/helpers/fake-runner-calls.ts'
import { setFullDepth } from '../../../test/helpers/full-depth.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../audit/sink.ts'
import type { SpecsAgentConfig, SpecsCollabConfig } from '../../config.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../jobs/registry.ts'
import { createRunnerServices, type RunnerServices } from '../../modules/runners/index.ts'
import { FakeRunnerProvider } from '../../modules/runners/providers/fake.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../activity.ts'
import { agentJobWaitsIdle, registerAgentJobJobs } from '../agent-jobs/dispatcher.ts'
import { agentJobsEnvOf } from '../agent-jobs/env.ts'
import { configureAgentJobs, createAgentJobWith, DISPATCH_JOB, type AgentJobsEnv } from '../agent-jobs/service.ts'
import { startCollab, type CollabService } from '../collab/index.ts'
import { FEATURE_FINISH_SUBSCRIBER, FEATURE_UPDATE_JOB, FEATURE_UPDATE_MAX_ATTEMPTS, noteSpecProgress, registerFeatureUpdateJobs, startFeatureUpdates, type FeatureUpdatesEnv } from '../feature-updates.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { createWorkItem, deleteWorkItem, updateWorkItem } from '../work-items/service.ts'

setDefaultTimeout(60_000)

const FINISH_JOB = specsActivityJobKind(FEATURE_FINISH_SUBSCRIBER)
const ENGINE_WS = 'engine-ws-feat'

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
let collab: CollabService
let runners: RunnerServices
let runner: FakeRunnerCalls
let jobsEnv: AgentJobsEnv
let fenv: FeatureUpdatesEnv
let queue: JobQueue
let sctx: SpecsContext
let stopUpdates: () => void = () => {}
let A = ''
const registry = new JobRegistry()
const flags = { drafting: true, updates: true }
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const cfg: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 25, orgConcurrentJobs: 10, personJobsPerHour: 1000, mcpUrl: 'http://localhost:8080/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 180_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 60, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }

/** Every request the fake runner got, and what it answers (null: nothing). */
const requests: SpecAgentJobRequest[] = []
let script: (req: SpecAgentJobRequest) => Partial<SpecAgentJobResult> | null = () => null

const collabConfig = (base: SpecsCollabConfig): SpecsCollabConfig => ({ ...base, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 })

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'fup')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'viewer'] as const) {
    P[who] = await w.signIn(`fup-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxSpecsPerProject: 1000 }, now: () => w.clock.now }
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
  runners = createRunnerServices({ config: w.config, db: w.t.db, logger: w.deps.logger, metrics: w.deps.metrics, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider: new FakeRunnerProvider(), inProcess: false })
  // specs.full_depth is off, as it is unless somebody turns it on: with it a finished spec is finished-requirements.integration.ts'
  jobsEnv = { ...agentJobsEnvOf(w.deps), config: cfg, flagEnabled: (key) => (key === 'specs.agent_drafting' ? flags.drafting : key !== 'specs.agent_job_tools' && key !== 'specs.full_depth'), runnerCalls: runner.deps, runners, waitPollMs: 25, flagPollMs: 100 }
  configureAgentJobs(jobsEnv)
  fenv = { db: w.t.db, logger: w.deps.logger, flagEnabled: (key) => (key === 'specs.feature_updates' ? flags.updates : key !== 'specs.full_depth' && flags.drafting), jobs: () => jobsEnv, now: () => w.clock.now }
  stopUpdates = startFeatureUpdates(fenv)
  registerSpecsActivityJobs(registry)
  registerFeatureUpdateJobs(registry, () => fenv)
  registerAgentJobJobs(registry)
  queue = createJobQueue(w.t.db)
}, 120_000)

afterAll(async () => {
  stopUpdates()
  configureAgentJobs(null)
  await agentJobWaitsIdle()
  await collab?.close()
  await runners?.close()
  // payloads and log lines hold ids, numbers and codes: never a title or a document's text
  const payloads = ((await w.t.admin`select payload::text as t from jobs where kind = ${FEATURE_UPDATE_JOB}`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const logs = [...(w?.lines ?? []), ...(api?.lines ?? [])].join('\n')
  await w?.close()
  expect(payloads).not.toContain('Checkout')
  expect(logs).not.toContain('Saved cards keep the last four digits')
}, 60_000)

beforeEach(() => {
  flags.drafting = true
  flags.updates = true
  script = () => null
  w.clock.now += 3_601_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const owner = () => ({ userId: P.owner.userId, source: 'person' as const })
const wctx = () => ({ audit: w.deps.auditSink, now: () => w.clock.now })
let keys = 0

async function aProject(): Promise<string> {
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner(), { name: 'Shop', key: `FU${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: 'DOC-1.2', visibility: 'private' })
      for (const who of ['admin', 'editor', 'viewer'] as const) await putMember(tx, sctx, owner(), project.id, P[who].userId, who)
      return project.id
    },
    { userId: P.owner.userId },
  )
}

async function aFeature(projectId: string, name = 'checkout', title = 'Checkout'): Promise<ProjectDocumentSummary> {
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'feature', name, title })
  expect(res.status).toBe(201)
  return ProjectDocumentSummary.parse(res.body)
}

async function aSpec(projectId: string, name: string, features: string[], extra: Record<string, unknown> = {}): Promise<Spec> {
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name, type: 'feature', features, ...extra })
  expect(res.status).toBe(201)
  return Spec.parse(res.body)
}

/** A work item of the spec, made as `who` (its activity queues the subscriber's job). */
async function anItem(projectId: string, specId: string | null, status: 'backlog' | 'done' | 'in_progress' = 'backlog', who: Person = P.editor): Promise<{ id: string; version: number }> {
  return w.t.db.withOrg(A, async (tx) => {
    const row = await createWorkItem(tx, wctx(), { userId: who.userId, source: 'person' }, projectId, { title: `Item ${++keys}`, specId, status })
    return { id: row.id, version: row.version }
  }, { userId: who.userId })
}

async function setStatus(itemId: string, status: 'done' | 'in_progress' | 'backlog', who: Person = P.editor): Promise<void> {
  await w.t.db.withOrg(A, (tx) => updateWorkItem(tx, wctx(), { userId: who.userId, source: 'person' }, itemId, { status }), { userId: who.userId })
}

async function retitle(itemId: string): Promise<void> {
  await w.t.db.withOrg(A, (tx) => updateWorkItem(tx, wctx(), owner(), itemId, { title: `Renamed ${++keys}` }), { userId: P.owner.userId })
}

/** Approves each phase through the route, as the owner (the document's current revision). */
async function approve(specId: string, ...phases: Array<'requirements' | 'design' | 'tasks'>): Promise<void> {
  for (const phase of phases) {
    const [doc] = (await w.t.admin`select revision::int as revision from spec_documents where spec_id = ${specId} and kind = ${phase} and deleted_at is null`) as Array<{ revision: number }>
    const res = await w.call(P.owner, 'POST', `${org()}/specs/${specId}/phases/${phase}/approve`, { revision: doc!.revision })
    expect([res.status, phase]).toEqual([200, phase])
  }
}

async function reopen(specId: string, phase: 'requirements' | 'design' | 'tasks'): Promise<void> {
  const res = await w.call(P.owner, 'POST', `${org()}/specs/${specId}/phases/${phase}/reopen`, { reason: 'A card type was missed' })
  expect(res.status).toBe(200)
}

/** Claims the due jobs of `kind` and runs them as the worker does; returns each run's error (null when it passed). */
async function run(kind: string): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const def = registry.get(kind)!
  const out: Array<Error | null> = []
  for (const job of await queue.claim('fup-test', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'fup-test')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'fup-test', err, err instanceof RetryJobAt ? { retryAt: err.retryAt } : undefined)
      out.push(err as Error)
    }
  }
  return out
}

/** The activity's subscriber jobs, then the feature updates they queued, then the agent jobs (and their answers). */
async function settle(): Promise<void> {
  expect((await run(FINISH_JOB)).filter(Boolean)).toEqual([])
  await run(FEATURE_UPDATE_JOB)
  await run(DISPATCH_JOB)
  await agentJobWaitsIdle()
}

const updateJobs = async (specId: string) =>
  (await w.t.admin`select payload, status, attempts from jobs where kind = ${FEATURE_UPDATE_JOB} and payload->>'specId' = ${specId} order by created_at`) as Array<{ payload: { specId: string; documentId: string; finish: number; requestedBy?: string }; status: string; attempts: number }>

const agentJobs = async (documentId: string) =>
  (await w.t.admin`select id, kind, source, requested_by::text as "requestedBy", automation_id as "automationId", spec_id::text as "specId", status, error_code as "errorCode", suggestion_count as "suggestionCount" from agent_jobs where document_id = ${documentId} order by created_at`) as Array<{ id: string; kind: string; source: string; requestedBy: string; automationId: string | null; specId: string; status: string; errorCode: string | null; suggestionCount: number }>

const specRow = async (specId: string) => ((await w.t.admin`select finished_at as "finishedAt", finish_count as "finishCount" from specs where id = ${specId}`) as Array<{ finishedAt: Date | null; finishCount: number }>)[0]!

async function changesOf(documentId: string, who: Person = P.viewer): Promise<FeatureChange[]> {
  const res = await w.call(who, 'GET', `${org()}/documents/${documentId}/changes`)
  expect(res.status).toBe(200)
  return FeatureChangeList.parse(res.body).items
}

const featureText = async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown

/** A reply that holds `markdown` as the agent's document. */
const replyWith = (markdown: string) => `Here is the feature.\n\n\`\`\`\`markdown\n${markdown.replace(/\n$/, '')}\n\`\`\`\`\n`

/** The feature with one requirement added under Requirements. */
const withRequirement = (base: string, line: string) => base.replace(/(## Requirements\n\n)_[^\n]*_\n/, `$1${line}\n`)

// ── the story's criteria ────────────────────────────────────────────────────

describe('DOC-1.2: a finished spec updates its features', () => {
  test('AC2: the last item Done in a spec whose phases are approved runs one feature_update job; its answer becomes agent suggestions, and the feature is unchanged until someone accepts', async () => {
    const projectId = await aProject()
    const checkout = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Saved cards', [checkout.id])
    const first = await anItem(projectId, spec.id, 'done')
    const last = await anItem(projectId, spec.id, 'in_progress')
    await approve(spec.id, 'requirements', 'design', 'tasks')
    await settle()
    // every phase approved, one item still in progress: not finished, nothing queued
    expect(await specRow(spec.id)).toEqual({ finishedAt: null, finishCount: 0 })
    expect(await updateJobs(spec.id)).toEqual([])
    expect((await changesOf(checkout.id))[0]).toMatchObject({ state: 'open', finishedAt: null, update: { state: 'none' } })

    const base = await featureText(checkout.id)
    script = () => ({ reply: replyWith(withRequirement(base, '1. WHERE a buyer has saved cards, the system SHALL offer them first. Saved cards keep the last four digits.')) })
    await setStatus(last.id, 'done', P.admin)
    expect((await run(FINISH_JOB)).filter(Boolean)).toEqual([])
    // finished: recorded once, one update queued for the feature, as the person whose change finished it
    const row = await specRow(spec.id)
    expect(row.finishCount).toBe(1)
    expect(row.finishedAt).toBeInstanceOf(Date)
    expect((await updateJobs(spec.id)).map((j) => j.payload)).toEqual([{ specId: spec.id, documentId: checkout.id, finish: 1, requestedBy: P.admin.userId }])
    expect((await changesOf(checkout.id))[0]).toMatchObject({ state: 'finished', finishedAt: row.finishedAt!.toISOString(), update: { state: 'queued', jobId: null } })

    expect((await run(FEATURE_UPDATE_JOB)).filter(Boolean)).toEqual([])
    const [job] = await agentJobs(checkout.id)
    expect(job).toMatchObject({ kind: 'feature_update', source: 'automation', requestedBy: P.admin.userId, automationId: null, specId: spec.id, status: 'queued' })
    expect((await changesOf(checkout.id))[0]!.update).toMatchObject({ state: 'running', jobId: job!.id })

    await run(DISPATCH_JOB)
    await agentJobWaitsIdle()
    // the prompt: the fixed instruction, the feature as the target and the spec's documents, inside the data tags
    const req = requests.at(-1)!
    expect(req.jobId).toBe(job!.id)
    expect(req.prompt).toContain(FEATURE_UPDATE_INSTRUCTION)
    expect(req.prompt).toContain('<untrusted_feature_document file="checkout.md" title="Checkout" target="true">')
    expect(req.prompt).toContain('<untrusted_spec_document file="requirements.md"')
    expect(req.prompt).toContain('The feature spec "Saved cards", which changes this feature, is finished')
    const [done] = await agentJobs(checkout.id)
    expect(done).toMatchObject({ status: 'succeeded', suggestionCount: 1 })
    // an agent suggestion with the job's run as reference; the feature's text is as it was
    const suggestions = (await w.t.admin`select source, source_ref, author_user_id::text as author, status from spec_suggestions where document_id = ${checkout.id}`) as Array<{ source: string; source_ref: Record<string, unknown>; author: string; status: string }>
    expect(suggestions).toHaveLength(1)
    expect(suggestions[0]).toMatchObject({ source: 'agent', status: 'pending', author: P.admin.userId })
    expect(suggestions[0]!.source_ref).toMatchObject({ agentRunId: job!.id })
    expect(await featureText(checkout.id)).toBe(base)
    expect((await changesOf(checkout.id))[0]).toMatchObject({ state: 'finished', update: { state: 'updated', jobId: job!.id, suggestionCount: 1, reason: null } })

    // the same activity read again, and a change that cannot finish anything: no second job
    await w.t.db.withOrg(A, (tx) => noteSpecProgress(tx, spec.id, P.owner.userId, new Date(w.clock.now)))
    await retitle(first.id)
    await settle()
    expect(await updateJobs(spec.id)).toHaveLength(1)
    expect(await agentJobs(checkout.id)).toHaveLength(1)
  })

  test('AC2: a Quick spec finishes with its items alone; every feature it changes gets its own job; an answer with nothing to change makes no suggestion', async () => {
    const projectId = await aProject()
    const checkout = await aFeature(projectId)
    const payments = await aFeature(projectId, 'payments', 'Payments 💳')
    const spec = await aSpec(projectId, 'Quick fix', [checkout.id, payments.id], { flow: 'quick' })
    const unchanged = { payments: await featureText(payments.id) }
    script = (req) => (req.prompt.includes('title="Payments 💳"') ? { reply: replyWith(unchanged.payments) } : { reply: replyWith('# Checkout\n\n## Overview\n\nBuyers pay.\n') })
    await anItem(projectId, spec.id, 'done')
    await settle()
    expect((await updateJobs(spec.id)).map((j) => j.payload.documentId).sort()).toEqual([checkout.id, payments.id].sort())
    expect((await agentJobs(payments.id))[0]).toMatchObject({ kind: 'feature_update', status: 'succeeded', suggestionCount: 0 })
    expect((await changesOf(payments.id))[0]!.update).toMatchObject({ state: 'updated', suggestionCount: 0 })
    expect((await agentJobs(checkout.id))[0]!.suggestionCount).toBeGreaterThan(0)
  })

  test('LNG-3: a German feature is brought up to date in German, by its own sections, also from a spec in English', async () => {
    const projectId = await aProject()
    const update = async (feature: { id: string }, name: string): Promise<string> => {
      const spec = await aSpec(projectId, name, [feature.id])
      const before = requests.length
      const text = await featureText(feature.id)
      script = () => ({ reply: replyWith(text) })
      expect((await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/agent-jobs`, { kind: 'feature_update', specId: spec.id, documentId: feature.id })).status).toBe(202)
      await settle()
      expect(requests).toHaveLength(before + 1)
      return requests.at(-1)!.prompt
    }
    // all in English: the prompt says nothing of a language
    const english = await aFeature(projectId, 'checkout', 'Checkout')
    expect(await update(english, 'Saved cards')).not.toContain('Write all of it in')
    expect((await w.call(P.owner, 'PUT', `${org()}/spec-projects/${projectId}/writing-standard`, { requirementIds: 'numbered', terminology: false, behaviourRules: false, language: 'de' })).status).toBe(200)
    for (const [on, sections] of [[false, 'Überblick, Begriffe, Anforderungen, Verhalten und Regeln, Nicht im Umfang'], [true, 'Überblick, Begriffe, Anforderungen, Regeln, Gehört nicht dazu']] as const) {
      await setFullDepth(w, on, A)
      const prompt = await update(await aFeature(projectId, on ? 'kasse' : 'ladentisch', on ? 'Kasse' : 'Ladentisch'), `Saved cards again, ${on}`)
      expect(prompt).toContain(`Keep the document's sections (${sections})`)
      expect(prompt).toContain('Write all of it in German (Deutsch)')
    }
    // the feature written in English stays in English, whatever the project writes now
    await w.t.admin`update spec_documents set markdown = '# Checkout\n\n## Overview\n\nThe page where the buyer pays with a card that is saved for the next time.\n\n## Requirements\n\n- The buyer pays by card.\n' where id = ${english.id}`
    const kept = await update(english, 'Karten sichern')
    expect(kept).toContain("Keep the document's sections (Overview, Terminology, Requirements, ")
    expect(kept).toContain('Write all of it in English, also where')
    // the organisation may run a few workspaces at once, and the tests after this one need theirs
    await w.t.admin`update workspaces set desired_state = 'stopped', state = 'stopped' where spec_project_id = ${projectId}`
  })

  test('AC4: a phase reopened and the spec finished again runs a new job (a new finish); a finish is never run twice', async () => {
    const projectId = await aProject()
    const checkout = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Saved cards', [checkout.id])
    script = () => ({ reply: replyWith('# Checkout\n\n## Overview\n\nSaved cards.\n') })
    const item = await anItem(projectId, spec.id, 'done')
    await approve(spec.id, 'requirements', 'design', 'tasks')
    await settle()
    expect((await specRow(spec.id)).finishCount).toBe(1)
    expect(await agentJobs(checkout.id)).toHaveLength(1)

    // reopening a phase reopens the spec; nothing runs
    await reopen(spec.id, 'tasks')
    await settle()
    expect(await specRow(spec.id)).toEqual({ finishedAt: null, finishCount: 1 })
    expect((await changesOf(checkout.id))[0]).toMatchObject({ state: 'open', finishedAt: null, update: { state: 'updated' } })
    expect(await agentJobs(checkout.id)).toHaveLength(1)

    // finished again: the second finish, a new job
    await approve(spec.id, 'tasks')
    await settle()
    expect((await specRow(spec.id)).finishCount).toBe(2)
    expect((await updateJobs(spec.id)).map((j) => j.payload.finish)).toEqual([1, 2])
    const jobs = await agentJobs(checkout.id)
    expect(jobs).toHaveLength(2)
    expect(new Set(jobs.map((j) => j.id)).size).toBe(2)

    // an item reopened (the worker sees it within seconds) and done again is a third finish; the subscriber's jobs run
    // twice change nothing more
    await setStatus(item.id, 'in_progress')
    await settle()
    expect((await specRow(spec.id)).finishedAt).toBeNull()
    await setStatus(item.id, 'done')
    await settle()
    await w.t.db.withOrg(A, (tx) => noteSpecProgress(tx, spec.id, null, new Date(w.clock.now)))
    await settle()
    expect((await updateJobs(spec.id)).map((j) => j.payload.finish)).toEqual([1, 2, 3])
    expect(await agentJobs(checkout.id)).toHaveLength(3)

    // The newest update takes the place of what an earlier one of the same spec left pending, and of nothing else. In the
    // same project: each project's workspace counts for the plan's limit.
    const basket = await aFeature(projectId, 'basket', 'Basket')
    const base = await featureText(basket.id)
    const overview = base.match(/## Overview\n\n([^\n]+)\n/)![1]!
    // each answer writes other words for the placeholder under Requirements; `Gift cards` changes the overview alone
    const answer = (words: string) => () => ({ reply: replyWith(withRequirement(base, words)) })
    const other = await aSpec(projectId, 'Gift cards', [basket.id], { flow: 'quick' })
    script = () => ({ reply: replyWith(base.replace(overview, 'Buyers pay with gift cards too.')) })
    await anItem(projectId, other.id, 'done')
    await settle()
    const cards = await aSpec(projectId, 'Saved cards again', [basket.id], { flow: 'quick' })
    script = answer('1. THE system SHALL offer saved cards.')
    const work = await anItem(projectId, cards.id, 'done')
    await settle()
    const words = async () =>
      ((await w.t.admin`select status, after_text as text from spec_suggestions where document_id = ${basket.id}`) as Array<{ status: string; text: string | null }>)
        .map((s) => `${/gift cards|saved cards first|saved cards/.exec(s.text ?? '')?.[0]}: ${s.status}`)
        .sort()
    expect(await words()).toEqual(['gift cards: pending', 'saved cards: pending'])

    // more work, finished by another person: the new words stand there, not beside the old ones
    await setStatus(work.id, 'in_progress')
    await settle()
    script = answer('1. THE system SHALL offer saved cards first.')
    await setStatus(work.id, 'done', P.admin)
    await settle()
    expect(await words()).toEqual(['gift cards: pending', 'saved cards first: pending', 'saved cards: withdrawn'])

    // an answer that changes nothing leaves what waits
    await setStatus(work.id, 'in_progress')
    await settle()
    script = () => ({ reply: replyWith(base) })
    await setStatus(work.id, 'done')
    await settle()
    expect(await words()).toEqual(['gift cards: pending', 'saved cards first: pending', 'saved cards: withdrawn'])
  })

  test('AC5: with specs.agent_drafting off the finish is recorded and no job runs; with specs.feature_updates off the same', async () => {
    const projectId = await aProject()
    const checkout = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Saved cards', [checkout.id], { flow: 'quick' })
    flags.drafting = false
    await anItem(projectId, spec.id, 'done')
    await settle()
    expect((await specRow(spec.id)).finishCount).toBe(1)
    expect(await agentJobs(checkout.id)).toEqual([])
    expect((await changesOf(checkout.id))[0]).toMatchObject({ state: 'finished', finishedAt: expect.any(String), update: { state: 'not_updated', reason: 'feature_disabled', jobId: null } })
    // turned back on: the finish that passed is not run again
    flags.drafting = true
    await settle()
    expect(await agentJobs(checkout.id)).toEqual([])

    const other = await aSpec(projectId, 'Card limits', [checkout.id], { flow: 'quick' })
    flags.updates = false
    await anItem(projectId, other.id, 'done')
    await settle()
    expect(await agentJobs(checkout.id)).toEqual([])
    const listed = Object.fromEntries((await changesOf(checkout.id)).map((ch) => [ch.slug, ch.update]))
    expect(listed['card-limits']).toMatchObject({ state: 'not_updated', reason: 'turned_off' })
    expect(listed['saved-cards']).toMatchObject({ state: 'not_updated', reason: 'feature_disabled' })
  })
})

// ── corner cases ────────────────────────────────────────────────────────────

describe('DOC-1.2: corner cases', () => {
  test('the feature deleted, the spec reopened or deleted before its update starts: not updated, with the reason', async () => {
    const projectId = await aProject()
    const gone = await aFeature(projectId, 'gone', 'Gone')
    const kept = await aFeature(projectId, 'kept', 'Kept')
    const spec = await aSpec(projectId, 'Saved cards', [gone.id, kept.id], { flow: 'quick' })
    const item = await anItem(projectId, spec.id, 'done')
    expect((await run(FINISH_JOB)).filter(Boolean)).toEqual([])
    // the feature deleted (Admin) and the spec reopened before the updates run
    expect((await w.call(P.admin, 'DELETE', `${org()}/documents/${gone.id}`)).status).toBe(204)
    await setStatus(item.id, 'in_progress')
    await run(FINISH_JOB)
    await run(FEATURE_UPDATE_JOB)
    const why = async (documentId: string) => ((await w.t.admin`select update_state as s, update_reason as r from spec_feature_links where document_id = ${documentId}`) as Array<{ s: string; r: string }>)[0]
    expect(await why(gone.id)).toEqual({ s: 'not_updated', r: 'feature_deleted' })
    expect(await why(kept.id)).toEqual({ s: 'not_updated', r: 'spec_reopened' })
    expect(await agentJobs(kept.id)).toEqual([])
    // finished again: the deleted feature gets no update, the other one does
    script = () => ({ reply: replyWith('# Kept\n\nDone.\n') })
    await setStatus(item.id, 'done')
    await settle()
    // the first two were queued in one transaction, at the same time
    expect((await updateJobs(spec.id)).map((j) => j.payload.documentId).sort()).toEqual([gone.id, kept.id, kept.id].sort())
    expect(await agentJobs(kept.id)).toHaveLength(1)

    // the spec deleted before its update starts
    const other = await aSpec(projectId, 'Deleted later', [kept.id], { flow: 'quick' })
    await anItem(projectId, other.id, 'done')
    await run(FINISH_JOB)
    expect((await w.call(P.admin, 'DELETE', `${org()}/specs/${other.id}`)).status).toBe(204)
    await run(FEATURE_UPDATE_JOB)
    expect(((await w.t.admin`select update_reason as r from spec_feature_links where spec_id = ${other.id}`) as Array<{ r: string }>)[0]!.r).toBe('spec_deleted')
    // a deleted spec is not listed among the changes, and its activity finishes nothing
    expect((await changesOf(kept.id)).map((ch) => ch.slug)).not.toContain('deleted-later')
    expect(await w.t.db.withOrg(A, (tx) => noteSpecProgress(tx, other.id, null, new Date(w.clock.now)))).toEqual({ kind: 'unchanged' })
  })

  test("someone's job still running on the feature: the update waits for it, then records job_running after its last attempt", async () => {
    const projectId = await aProject()
    const checkout = await aFeature(projectId)
    const helper = await aSpec(projectId, 'Helper', [checkout.id], { flow: 'quick' })
    // a person's feature_update of the feature (no answer comes, so it keeps running)
    const held = await w.t.db.withOrg(A, (tx) => createAgentJobWith(jobsEnv, tx, { projectId, kind: 'feature_update', specId: helper.id, documentId: checkout.id, requestedBy: P.editor.userId, source: 'person' }), { userId: P.editor.userId })
    const spec = await aSpec(projectId, 'Saved cards', [checkout.id], { flow: 'quick' })
    await anItem(projectId, spec.id, 'done')
    await run(FINISH_JOB)
    for (let attempt = 1; attempt < FEATURE_UPDATE_MAX_ATTEMPTS; attempt++) {
      const [err] = await run(FEATURE_UPDATE_JOB)
      expect(err).toBeInstanceOf(RetryJobAt)
      expect((await changesOf(checkout.id)).find((ch) => ch.specId === spec.id)!.update.state).toBe('queued')
    }
    expect(await run(FEATURE_UPDATE_JOB)).toEqual([null])
    expect((await changesOf(checkout.id)).find((ch) => ch.specId === spec.id)!.update).toMatchObject({ state: 'not_updated', reason: 'job_running' })
    expect((await agentJobs(checkout.id)).map((j) => j.id)).toEqual([held.id])
  })

  test('a feature linked after the finish, a spec without features, a work item without a spec, an item deleted: nothing runs that should not', async () => {
    const projectId = await aProject()
    const checkout = await aFeature(projectId)
    // a spec without features finishes: recorded, nothing queued
    const lone = await aSpec(projectId, 'No features', [], { flow: 'quick' })
    await anItem(projectId, lone.id, 'done')
    await anItem(projectId, null, 'done')
    await settle()
    expect((await specRow(lone.id)).finishCount).toBe(1)
    expect(await updateJobs(lone.id)).toEqual([])
    // linked after it finished: listed as finished, with no update of its own
    expect((await w.call(P.editor, 'PUT', `${org()}/specs/${lone.id}/features`, { documentIds: [checkout.id] })).status).toBe(200)
    await settle()
    expect((await changesOf(checkout.id))[0]).toMatchObject({ state: 'finished', finishedAt: expect.any(String), update: { state: 'none' } })
    expect(await agentJobs(checkout.id)).toEqual([])

    // the only open item deleted (Admin) finishes the spec
    const spec = await aSpec(projectId, 'Saved cards', [checkout.id], { flow: 'quick' })
    await anItem(projectId, spec.id, 'done')
    const open = await anItem(projectId, spec.id, 'in_progress')
    await settle()
    expect((await specRow(spec.id)).finishCount).toBe(0)
    script = () => ({ reply: replyWith('# Checkout\n\nCards.\n') })
    await w.t.db.withOrg(A, (tx) => deleteWorkItem(tx, wctx(), { userId: P.admin.userId, source: 'person' }, open.id), { userId: P.admin.userId })
    await settle()
    expect((await specRow(spec.id)).finishCount).toBe(1)
    expect(await agentJobs(checkout.id)).toHaveLength(1)
  })
})

// ── a person starts the update ──────────────────────────────────────────────

describe('DOC-1.2: feature_update through the create route', () => {
  test('an Editor starts it; a Viewer cannot; the spec must change the feature; other fields, other documents and another organisation are refused', async () => {
    const projectId = await aProject()
    const checkout = await aFeature(projectId)
    const spec = await aSpec(projectId, 'Saved cards', [checkout.id])
    const unlinked = await aSpec(projectId, 'Unrelated', [])
    const jobsPath = `${org()}/spec-projects/${projectId}/agent-jobs`
    const body = { kind: 'feature_update', specId: spec.id, documentId: checkout.id }

    expect((await w.call(P.viewer, 'POST', jobsPath, body)).status).toBe(403)
    expect((await w.call(null, 'POST', jobsPath, body)).status).toBe(401)
    expect((await w.call(P.outsider, 'POST', `${org()}/spec-projects/${projectId}/agent-jobs`, body)).status).toBe(404)
    const notLinked = await w.call(P.editor, 'POST', jobsPath, { ...body, specId: unlinked.id })
    expect([notLinked.status, notLinked.body.error?.details?.reason]).toEqual([422, 'not_linked'])
    const notFeature = await w.call(P.editor, 'POST', jobsPath, { ...body, documentId: spec.documents.find((d) => d.kind === 'requirements')!.id })
    expect([notFeature.status, notFeature.body.error?.details?.reason]).toEqual([422, 'not_feature_document'])
    const noSpec = await w.call(P.editor, 'POST', jobsPath, { kind: 'feature_update', documentId: checkout.id })
    expect([noSpec.status, noSpec.body.error?.details?.reason]).toEqual([422, 'spec_required'])
    expect((await w.call(P.editor, 'POST', jobsPath, { ...body, instruction: 'Rewrite it all' })).status).toBe(400)
    expect((await w.call(P.editor, 'POST', jobsPath, { ...body, target: 'requirements' })).status).toBe(400)
    expect((await w.call(P.editor, 'POST', jobsPath, { ...body, specId: 'not-a-uuid' })).status).toBe(400)

    const started = await w.call(P.editor, 'POST', jobsPath, body)
    expect(started.status).toBe(202)
    expect(started.body.job).toMatchObject({ kind: 'feature_update', source: 'person', target: null, specId: spec.id, documentId: checkout.id, status: 'queued' })
    // one job a document at a time
    expect((await w.call(P.admin, 'POST', jobsPath, body)).status).toBe(409)
    // with the agent turned off
    flags.drafting = false
    expect((await w.call(P.admin, 'POST', jobsPath, body)).status).toBe(403)
  })
})
