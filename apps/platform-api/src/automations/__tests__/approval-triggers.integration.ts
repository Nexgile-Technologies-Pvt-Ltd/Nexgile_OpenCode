/**
 * The automation triggers of a project's approvals and releases on PostgreSQL, through platform-api's routes and SPC-01's
 * activity subscriber, as the worker runs them: a review asked for, a phase approved, an approved phase reopened and a
 * release frozen each start one run, with the phase, its spec and its document (or the release) by id in the run's
 * summary. The webhook of such a run is a message for a team's channel: a sentence and a link, and the address it goes to
 * may be one of the organisation's secrets. Corner cases: a phase the trigger does not name, an approval that is not the
 * last one, a spec or document deleted before the webhook is sent, a secret that is missing or holds no address or one of
 * another host, an address nobody but the secret says, and Test on a document or a release.
 * Run by `bun run test:platform approval-triggers` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../test/helpers/two-orgs.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../specs/activity.ts'
import { approvalsEnv, startApprovals } from '../../specs/approvals.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { automationActionsOf, type AutomationActionsEnv } from '../actions/env.ts'
import { registerAutomationActionJobs } from '../actions/index.ts'
import { RUN_JOB } from '../actions/queue.ts'
import { automationsEnvOf } from '../routes.ts'
import { registerAutomationJobs, startAutomationTriggers } from '../triggers/index.ts'
import { EVENT_JOB } from '../triggers/queue.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let A = ''
let slug = ''
let sctx: SpecsContext
let registry: JobRegistry
let queue: JobQueue
let stops: Array<() => void> = []
let actions: AutomationActionsEnv
let keys = 0
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
const received: Array<{ url: string; body: string }> = []
const SECRET_ADDRESS = 'https://hooks.example.com/services/T0/B0/only-the-secret-says'

const org = () => `/api/v1/orgs/${A}`
const call = (who: Person | null, method: string, path: string, body?: unknown) => w.call(who, method, path, body)

interface Project {
  id: string
  key: string
  spec: { id: string; slug: string; docs: Record<string, string> }
}

/** A project of A with one spec; the admin is its admin, the editor an editor, the viewer a viewer. */
async function project(): Promise<Project> {
  const key = `AP${String.fromCharCode(65 + (keys++ % 26))}`
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Approval triggers ${key}`, key, description: '', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, P.admin.userId, 'admin')
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      const made = await createSpec(tx, sctx, actor, p.id, { name: 'Secret merger', type: 'feature', markdown: { requirements: '# Requirements Document\n\n## Introduction\n\nCustomers sign in.\n' } })
      return { id: p.id, key, spec: { id: made.spec.id, slug: made.spec.slug, docs: Object.fromEntries(made.documents.map((d) => [d.kind, d.id])) } }
    },
    { userId: P.owner.userId },
  )
}

const MESSAGE = JSON.stringify({ text: '{{event.text}}\n{{event.link}}', project: '{{event.project}}' })
const hook = (over: Record<string, unknown> = {}) => ({ type: 'webhook', url: 'https://hooks.example.com/channel', bodyTemplate: MESSAGE, ...over })

const create = (p: Project, trigger: Record<string, unknown>, action: Record<string, unknown> = hook(), hosts = ['hooks.example.com']) =>
  call(P.admin, 'POST', `${org()}/spec-projects/${p.id}/automations`, { name: `On ${String(trigger.type)}`, trigger, action, restrictions: { webhookAllowedHosts: hosts } })
async function automation(p: Project, trigger: Record<string, unknown>, action?: Record<string, unknown>, hosts?: string[]): Promise<Record<string, any>> {
  const a = await create(p, trigger, action, hosts)
  if (a.status !== 201) throw new Error(`create answered ${a.status} ${a.text}`)
  return a.body.automation
}

const putSecret = (name: string, value: string) =>
  w.t.db.withOrg(A, (tx) => w.deps.keys.secrets.put(tx, { userId: P.owner.userId, requestId: `ap-${++keys}`, ip: '127.0.0.1', userAgent: null }, { scope: 'org' }, name, { value, kind: 'env' }), { userId: P.owner.userId })

const revisionOf = async (documentId: string) => ((await w.t.admin`select revision::int as n from spec_documents where id = ${documentId}`) as Array<{ n: number }>)[0]!.n
const phasePath = (p: Project, phase: string, rest: string) => `${org()}/specs/${p.spec.id}/phases/${phase}/${rest}`
async function approve(p: Project, phase: 'requirements' | 'design' = 'requirements') {
  const res = await call(P.admin, 'POST', phasePath(p, phase, 'approve'), { revision: await revisionOf(p.spec.docs[phase]!) })
  if (res.status !== 200) throw new Error(`approve answered ${res.status} ${res.text}`)
}

function jobContext(kind: string, job: { id: string; orgId: string | null; attempt: number; maxAttempts: number }): JobContext {
  return { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
}

/** The activity subscriber's jobs, then the event jobs they enqueued, as the worker runs them. */
async function deliver(): Promise<void> {
  for (const kind of [specsActivityJobKind('automations'), EVENT_JOB]) {
    for (const job of await queue.claim('approval-worker', [kind], 100, 60)) {
      await registry.get(kind)!.handler(job.payload, jobContext(kind, job))
      await queue.complete(job.id, 'approval-worker')
    }
  }
}

/** The run job of an automation run, run now (the webhook is sent to the fake receiver); what the receiver got. */
async function act(runId: string): Promise<Array<{ url: string; body: string }>> {
  const before = received.length
  const [job] = (await w.t.admin`select id, org_id as "orgId", payload from jobs where kind = ${RUN_JOB} and status = 'queued' and payload->>'runId' = ${runId}`) as Array<{ id: string; orgId: string; payload: Record<string, any> }>
  if (!job) throw new Error(`no queued run job for ${runId}`)
  await registry.get(RUN_JOB)!.handler(job.payload, jobContext(RUN_JOB, { id: job.id, orgId: job.orgId, attempt: 1, maxAttempts: 5 }))
  await w.t.admin`update jobs set status = 'done', finished_at = now() where id = ${job.id}`
  return received.slice(before)
}

const runsOf = async (automationId: string) =>
  (await w.t.admin`
    select id, status, error_code as "errorCode", trigger_summary as "summary", test from automation_runs where automation_id = ${automationId} order by created_at, id`) as Array<{ id: string; status: string; errorCode: string | null; summary: Record<string, any>; test: boolean }>

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'aptrig')
  A = c.orgA.id
  slug = ((await w.t.admin`select slug from organizations where id = ${A}`) as Array<{ slug: string }>)[0]!.slug
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
  registry = new JobRegistry()
  queue = createJobQueue(w.t.db)
  actions = {
    ...automationActionsOf(w.deps),
    webhook: {
      resolve: async () => ['93.184.216.34'],
      async fetch(url, init) {
        received.push({ url, body: String(init.body ?? '') })
        return new Response('ok', { status: 200 })
      },
      sleep: async () => undefined,
    },
  }
  stops = [startApprovals(approvalsEnv(w.deps)), startAutomationTriggers({ db: w.t.db, logger: log.logger, bus: null })]
  registerSpecsActivityJobs(registry)
  registerAutomationJobs(registry, () => automationsEnvOf(w.deps))
  registerAutomationActionJobs(registry, () => ({ ...automationsEnvOf(w.deps), actions }))
}, 120_000)

afterAll(async () => {
  for (const stop of stops) stop()
  // whoever has a channel's address may post there: it is in no log line
  expect([...log.lines, ...w.lines].some((l) => l.includes('only-the-secret-says'))).toBe(false)
  await w?.close()
})

describe('approvals', () => {
  test('a review asked for, an approval and a reopening each start one run with the phase, its spec and its document, and send a sentence with a link', async () => {
    const p = await project()
    const autos = {
      asked: await automation(p, { type: 'review_requested' }),
      approved: await automation(p, { type: 'phase_approved', phases: ['requirements'] }),
      design: await automation(p, { type: 'phase_approved', phases: ['design', 'tasks'] }),
      reopened: await automation(p, { type: 'phase_reopened' }),
    }
    await deliver()
    const link = `${w.deps.config.publicUrl}/o/${slug}/specs/${p.key}/s/${p.spec.slug}/requirements`
    const about = { objectType: 'approval', objectId: p.spec.id, specId: p.spec.id, documentId: p.spec.docs.requirements, phase: 'requirements' }

    const asked = await call(P.editor, 'POST', phasePath(p, 'requirements', 'review-requests'), { userIds: [P.admin.userId] })
    expect(asked.status).toBe(201)
    await deliver()
    const first = await runsOf(autos.asked.id)
    expect(first.map((r) => r.summary)).toEqual([expect.objectContaining({ type: 'review_requested', verb: 'specs.phase.review_requested', ...about })])
    expect((await act(first[0]!.id)).map((s) => JSON.parse(s.body))).toEqual([{ text: `Review asked for in ${p.key}: Requirements\n${link}`, project: p.key }])
    expect(await runsOf(autos.approved.id)).toEqual([])

    await approve(p)
    await deliver()
    await deliver()
    const approved = await runsOf(autos.approved.id)
    expect(approved.map((r) => r.summary)).toEqual([expect.objectContaining({ type: 'phase_approved', verb: 'specs.phase.approved', versionId: expect.any(String), ...about })])
    expect((await act(approved[0]!.id)).map((s) => JSON.parse(s.body).text)).toEqual([`Document approved in ${p.key}: Requirements\n${link}`])
    // the other phases' automation has nothing to do yet
    expect(await runsOf(autos.design.id)).toEqual([])

    const reopened = await call(P.admin, 'POST', phasePath(p, 'requirements', 'reopen'), { reason: 'The merger is off' })
    expect(reopened.status).toBe(200)
    await deliver()
    const again = await runsOf(autos.reopened.id)
    expect(again.map((r) => r.summary)).toEqual([expect.objectContaining({ type: 'phase_reopened', ...about })])
    expect((await act(again[0]!.id)).map((s) => JSON.parse(s.body).text)).toEqual([`Approved document reopened in ${p.key}: Requirements\n${link}`])
    // ids and codes only: no title, reason or text is kept or sent
    expect(JSON.stringify([first, approved, again])).not.toContain('merger is off')
    expect(received.some((s) => /Secret merger|The merger is off|Customers sign in/.test(s.body))).toBe(false)
    // each event once
    expect([(await runsOf(autos.asked.id)).length, (await runsOf(autos.approved.id)).length]).toEqual([1, 1])
  })

  test('two approvals are needed: the first starts nothing, the last one run', async () => {
    const p = await project()
    const policy = await call(P.admin, 'PATCH', `${org()}/specs/${p.spec.id}/approval-policy`, { required: 2 })
    expect([policy.status, policy.text]).toEqual([200, policy.text])
    const auto = await automation(p, { type: 'phase_approved' })
    await approve(p)
    await deliver()
    expect(await runsOf(auto.id)).toEqual([])
    expect((await call(P.owner, 'POST', phasePath(p, 'requirements', 'approve'), { revision: await revisionOf(p.spec.docs.requirements!) })).status).toBe(200)
    await deliver()
    expect(await runsOf(auto.id)).toHaveLength(1)
  })

  test('the document is gone before the webhook is sent: the message names the phase and links to the run', async () => {
    const p = await project()
    const auto = await automation(p, { type: 'phase_approved' })
    await approve(p)
    await deliver()
    const [run] = await runsOf(auto.id)
    await w.t.admin`update automation_runs set trigger_summary = jsonb_set(trigger_summary, '{documentId}', to_jsonb('0190a1b2-0000-7000-8000-0000000000ff'::text)) where id = ${run!.id}`
    expect((await act(run!.id)).map((s) => JSON.parse(s.body).text)).toEqual([`Document approved in ${p.key}: Requirements\n${w.deps.config.publicUrl}/o/${slug}/specs/${p.key}/automations/runs/${run!.id}`])
  })
})

describe('a release', () => {
  test('frozen, it starts one run that names it and what it was frozen with; a planned one starts nothing', async () => {
    const p = await project()
    const auto = await automation(p, { type: 'release_frozen' })
    const planned = await call(P.admin, 'POST', `${org()}/spec-projects/${p.id}/releases`, { name: 'Planned merger', kind: 'release', date: '2027-02-01' })
    expect([planned.status, planned.text]).toEqual([201, planned.text])
    await deliver()
    expect(await runsOf(auto.id)).toEqual([])
    const frozen = await call(P.admin, 'POST', `${org()}/spec-projects/${p.id}/releases`, { name: 'Merger baseline', kind: 'baseline', freeze: true })
    expect(frozen.status).toBe(201)
    const id = frozen.body.release.id as string
    await deliver()
    const runs = await runsOf(auto.id)
    expect(runs.map((r) => r.summary)).toEqual([expect.objectContaining({ type: 'release_frozen', objectType: 'release', objectId: id, releaseId: id, documents: expect.any(Number), unapprovedPhases: expect.any(Number) })])
    expect((await act(runs[0]!.id)).map((s) => JSON.parse(s.body).text)).toEqual([`Release frozen in ${p.key}\n${w.deps.config.publicUrl}/o/${slug}/specs/${p.key}/releases/${id}`])

    // Test takes a frozen release, not the planned one
    const path = `${org()}/automations/${auto.id}`
    const records = await call(P.admin, 'GET', `${path}/test-records`)
    expect([records.body.type, records.body.items.map((r: { id: string }) => r.id)]).toEqual(['release', [id]])
    const wrong = await call(P.admin, 'POST', `${path}/test`, { recordId: planned.body.release.id })
    expect([wrong.status, wrong.body.error.details?.[0]?.message]).toEqual([400, 'is a release this trigger does not fire for (it is not frozen)'])
    expect((await call(P.admin, 'POST', `${path}/test`, { recordId: id })).status).toBe(202)
    expect((await runsOf(auto.id)).at(-1)).toMatchObject({ test: true, summary: { type: 'release_frozen', releaseId: id, objectType: 'release' } })
  })
})

describe('the address in a secret', () => {
  test('is read when the webhook is sent, and nobody reads it in the automation or its run', async () => {
    const p = await project()
    await putSecret('CHANNEL', `${SECRET_ADDRESS}\n`)
    const auto = await automation(p, { type: 'phase_approved' }, hook({ url: { secretRef: 'CHANNEL' } }))
    expect(auto.action.url).toEqual({ secretRef: 'CHANNEL' })
    await approve(p)
    await deliver()
    const [run] = await runsOf(auto.id)
    expect((await act(run!.id)).map((s) => s.url)).toEqual([SECRET_ADDRESS])
    const read = await call(P.viewer, 'GET', `${org()}/automation-runs/${run!.id}`)
    expect([read.status, read.text.includes('only-the-secret-says')]).toEqual([200, false])
  })

  test('without an allowed host it is not saved; missing, no address or of another host, nothing is sent and the run says why', async () => {
    const p = await project()
    const none = await create(p, { type: 'phase_approved' }, hook({ url: { secretRef: 'CHANNEL' } }), [])
    expect([none.status, none.body.error.details]).toEqual([400, [{ path: 'body.restrictions.webhookAllowedHosts', message: "must name the host of the address in the webhook's secret" }]])

    await putSecret('NO_ADDRESS', 'only-the-secret-says')
    await putSecret('ELSEWHERE', 'https://elsewhere.example.com/only-the-secret-says')
    await putSecret('PLAIN', 'http://hooks.example.com/only-the-secret-says')
    const autos = [] as Array<Record<string, any>>
    for (const name of ['NOT_THERE', 'NO_ADDRESS', 'ELSEWHERE', 'PLAIN']) autos.push(await automation(p, { type: 'phase_approved' }, hook({ url: { secretRef: name } })))
    await approve(p)
    await deliver()
    const ends: Array<[number, string | null]> = []
    for (const a of autos) {
      const [run] = await runsOf(a.id)
      const sent = await act(run!.id)
      ends.push([sent.length, (await runsOf(a.id))[0]!.errorCode])
    }
    expect(ends).toEqual([
      [0, 'webhook_secret_missing'],
      [0, 'webhook_refused'],
      [0, 'webhook_refused'],
      [0, 'webhook_refused'],
    ])
  })
})

describe('Test', () => {
  test("an approval trigger is tried on a document of its phases, with the summary its own run would carry", async () => {
    const p = await project()
    const auto = await automation(p, { type: 'phase_approved', phases: ['requirements'] })
    const path = `${org()}/automations/${auto.id}`
    const records = await call(P.admin, 'GET', `${path}/test-records`)
    expect([records.body.type, records.body.items.map((r: { id: string }) => r.id)]).toEqual(['document', [p.spec.docs.requirements]])
    const tried = await call(P.admin, 'POST', `${path}/test`, { recordId: p.spec.docs.requirements })
    expect([tried.status, tried.text]).toEqual([202, tried.text])
    const [run] = await runsOf(auto.id)
    expect(run).toMatchObject({ test: true, summary: { type: 'phase_approved', test: true, objectType: 'approval', objectId: p.spec.id, specId: p.spec.id, documentId: p.spec.docs.requirements, phase: 'requirements' } })
    expect((await act(run!.id)).map((s) => JSON.parse(s.body).text)).toEqual([`Test: Document approved in ${p.key}: Requirements\n${w.deps.config.publicUrl}/o/${slug}/specs/${p.key}/s/${p.spec.slug}/requirements`])
  })
})
