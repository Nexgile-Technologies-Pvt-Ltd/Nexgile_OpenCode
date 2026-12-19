/**
 * TST-6 on PostgreSQL: the automation triggers of a project's Tests, through platform-api's routes and SPC-01's
 * activity subscriber, as the worker runs them. A test case created, a test case edited (after its quiet period, as a
 * document edit), a test run ended and a bug reported each start one run of the project's automations on that trigger,
 * with the case, run or bug by id and key in the run's summary; a webhook action receives the test run's id. The loop
 * guard skips a run for a bug or an edit that is the automation's own work, or a chain three deep. Corner cases: the
 * subscriber run twice, a run ended twice, a bug's later changes, a case deleted during its quiet period, an edit within
 * the hour after a run, a refused change, another project's events, a bug filed with a result (one change, one run), an
 * agent job on a Tests trigger without its spec (refused when saved, as it could never run).
 * Run by `bun run test:platform tests-triggers` with TEST_DATABASE_URL.
 *
 * Jobs are claimed and run as the worker does; a job due later is run with its payload at its due time. The world's
 * clock is the routes' clock, so the activity rows of a change carry it.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type Db, type JobQueue } from '@nexgile/db'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../test/helpers/two-orgs.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../specs/activity.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { createTestBug } from '../../testing/bugs.ts'
import { testBugsEnvOf } from '../../testing/routes.ts'
import { automationActionsOf, type AutomationActionsEnv } from '../actions/env.ts'
import { registerAutomationActionJobs } from '../actions/index.ts'
import { RUN_JOB } from '../actions/queue.ts'
import { automationsEnvOf } from '../routes.ts'
import { registerAutomationJobs, startAutomationTriggers } from '../triggers/index.ts'
import { DEBOUNCE_JOB, EVENT_JOB } from '../triggers/queue.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let A = ''
let sctx: SpecsContext
let registry: JobRegistry
let queue: JobQueue
let stopTriggers: () => void = () => undefined
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
const ACTIVITY_JOB = specsActivityJobKind('automations')
let keys = 0

/** What the webhook receiver got. */
const received: Array<{ url: string; body: string; headers: Record<string, string> }> = []
let actions: AutomationActionsEnv

// ---- helpers ----

const org = () => `/api/v1/orgs/${A}`
const call = (who: Person | null, method: string, path: string, body?: unknown) => w.call(who, method, path, body)
const step = (n: number) => ({ action: `Do step ${n}`, expected: `Step ${n} works` })

/** A private project of A: the admin is its admin, the editor an editor, the viewer a viewer. */
async function project(): Promise<{ id: string; key: string }> {
  const key = `TT${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  const id = await w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Tests triggers ${key}`, key, description: 'TST-6', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, P.admin.userId, 'admin')
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      return p.id
    },
    { userId: P.owner.userId },
  )
  return { id, key }
}

type Project = Awaited<ReturnType<typeof project>>

/** A webhook action to the fake receiver; `{{event.<name>}}` names the run's summary. */
const hook = (path: string, bodyTemplate: string) => ({ type: 'webhook', url: `https://hooks.example.com${path}`, bodyTemplate })

/** An automation of the project, made by its admin (a webhook action is an admin's), allowed to send to the receiver. */
async function automation(p: Project, trigger: Record<string, unknown>, action: Record<string, unknown> = hook('/tests', '{"trigger":"{{event.trigger}}"}')): Promise<Record<string, any>> {
  const a = await call(P.admin, 'POST', `${org()}/spec-projects/${p.id}/automations`, { name: `On ${String(trigger.type)}`, trigger, action, restrictions: { webhookAllowedHosts: ['hooks.example.com'] } })
  if (a.status !== 201) throw new Error(`create answered ${a.status} ${a.text}`)
  return a.body.automation
}

async function aCase(p: Project, title = 'Checkout applies the coupon'): Promise<any> {
  const made = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/test-cases`, { title, steps: [step(1), step(2)], status: 'active' })
  if (made.status !== 201) throw new Error(`case create answered ${made.status} ${made.text}`)
  return made.body.testCase
}

/**
 * Changes a case's title as the editor, with the version it has now. The activity row takes the database's clock; `at`
 * moves it to the time the test needs (before the subscriber reads it), as triggers.integration.ts does for documents.
 */
async function editCase(caseId: string, title: string, at?: number): Promise<void> {
  const now = await call(P.editor, 'GET', `${org()}/test-cases/${caseId}`)
  const res = await call(P.editor, 'PATCH', `${org()}/test-cases/${caseId}`, { version: now.body.testCase.version, title })
  if (res.status !== 200) throw new Error(`case update answered ${res.status} ${res.text}`)
  if (at !== undefined) {
    await w.t.admin`
      update spec_activity set at = ${new Date(at)}
      where id = (select max(id) from spec_activity where object_id = ${caseId} and verb = 'specs.test_case.updated')`
  }
}

/** A started run of the cases (by the editor); the run and its executions. */
async function aRun(p: Project, caseIds: string[]): Promise<{ run: any; executions: any[] }> {
  const run = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/test-runs`, { name: 'Release 2.4', caseIds })
  if (run.status !== 201) throw new Error(`run create answered ${run.status} ${run.text}`)
  const started = await call(P.editor, 'POST', `${org()}/test-runs/${run.body.run.id}/start`, {})
  if (started.status !== 200) throw new Error(`run start answered ${started.status} ${started.text}`)
  const execs = await call(P.editor, 'GET', `${org()}/test-runs/${run.body.run.id}/executions`)
  return { run: run.body.run, executions: execs.body.items }
}

async function record(execution: { id: string; version: number }, result: string, extra: Record<string, unknown> = {}): Promise<any> {
  const res = await call(P.editor, 'PATCH', `${org()}/test-executions/${execution.id}`, { version: execution.version, result, ...extra })
  if (res.status !== 200) throw new Error(`record answered ${res.status} ${res.text}`)
  return res.body
}

function jobContext(kind: string, job: { id: string; orgId: string | null; attempt: number; maxAttempts: number }, at: number, db: Db = w.t.db): JobContext {
  return { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db, queue, now: () => new Date(at) }
}

/** Claims the due jobs of `kind` and runs them as the worker does, at the world's time; each run's error, or null. */
async function runJobs(kind: string): Promise<Array<Error | null>> {
  const def = registry.get(kind)
  if (!def) throw new Error(`${kind} is not registered`)
  const out: Array<Error | null> = []
  for (const job of await queue.claim('tst6-worker', [kind], 100, 60)) {
    try {
      await def.handler(job.payload, jobContext(kind, job, w.clock.now))
      await queue.complete(job.id, 'tst6-worker')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'tst6-worker', err)
      out.push(err as Error)
    }
  }
  return out
}

/** The queued jobs of `kind` whose payload names `key` = `value` (payload and due time). */
async function jobsOf(kind: string, key: string, value: string): Promise<Array<{ id: string; orgId: string; payload: Record<string, any>; runAt: Date }>> {
  return (await w.t.admin`
    select id, org_id as "orgId", payload, run_at as "runAt" from jobs where kind = ${kind} and status = 'queued' and payload->>${key} = ${value}
    order by run_at, id`) as Array<{ id: string; orgId: string; payload: Record<string, any>; runAt: Date }>
}

/** Runs, in order, every queued debounce job of the automation due by `until`, each at its own due time. */
async function runDebounceDue(automationId: string, until: number): Promise<number> {
  let n = 0
  for (;;) {
    const [job] = await jobsOf(DEBOUNCE_JOB, 'automationId', automationId)
    if (!job || job.runAt.getTime() > until) return n
    await registry.get(DEBOUNCE_JOB)!.handler(job.payload, jobContext(DEBOUNCE_JOB, { id: job.id, orgId: job.orgId, attempt: 1, maxAttempts: 5 }, job.runAt.getTime()))
    await w.t.admin`update jobs set status = 'done', finished_at = now() where id = ${job.id}`
    n++
  }
}

/** The run job of an automation run, run now (the webhook is sent to the fake receiver). */
async function act(runId: string): Promise<void> {
  const [job] = await jobsOf(RUN_JOB, 'runId', runId)
  if (!job) throw new Error(`no queued run job for ${runId}`)
  await registry.get(RUN_JOB)!.handler(job.payload, jobContext(RUN_JOB, { id: job.id, orgId: job.orgId, attempt: 1, maxAttempts: 5 }, w.clock.now))
  await w.t.admin`update jobs set status = 'done', finished_at = now() where id = ${job.id}`
}

const runsOf = async (automationId: string) =>
  (await w.t.admin`
    select id, status, skipped_reason as "skippedReason", trigger_summary as "summary", chain_depth as "chainDepth", webhook_status as "webhookStatus"
    from automation_runs where automation_id = ${automationId} order by created_at, id`) as Array<{ id: string; status: string; skippedReason: string | null; summary: Record<string, any>; chainDepth: number; webhookStatus: number | null }>

/** The activity subscriber's jobs, then the event jobs they enqueued. */
async function deliver(): Promise<void> {
  expect((await runJobs(ACTIVITY_JOB)).filter(Boolean)).toEqual([])
  expect((await runJobs(EVENT_JOB)).filter(Boolean)).toEqual([])
}

/** A bug filed as an automation's work (the actor an automation's agent turn writes as: source automation, its id, the run's depth plus one). */
async function bugAsAutomation(p: Project, automationId: string, chainDepth: number): Promise<void> {
  const env = testBugsEnvOf(w.deps).env(A)
  await w.t.db.withOrg(A, (tx) => createTestBug(tx, env, { userId: P.editor.userId, source: 'automation', sourceRef: `automation:${automationId}`, chainDepth }, p.id, { description: 'Filed by an automation' }), {
    userId: P.editor.userId,
  })
}

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'tst6')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
  registry = new JobRegistry()
  queue = createJobQueue(w.t.db)
  const real = automationActionsOf(w.deps)
  actions = {
    ...real,
    webhook: {
      resolve: async () => ['93.184.216.34'],
      async fetch(url, init) {
        received.push({ url, body: String(init.body ?? ''), headers: { ...(init.headers as Record<string, string>) } })
        return new Response('ok', { status: 200 })
      },
      sleep: async () => undefined,
    },
  }
  stopTriggers = startAutomationTriggers({ db: w.t.db, logger: log.logger, bus: null })
  registerSpecsActivityJobs(registry)
  registerAutomationJobs(registry, () => automationsEnvOf(w.deps))
  registerAutomationActionJobs(registry, () => ({ ...automationsEnvOf(w.deps), actions }))
}, 120_000)

afterAll(async () => {
  stopTriggers()
  await w?.close()
})

describe('a test run completed', () => {
  test("a webhook automation fires once when the run ends, with the test run's id and counts in its body; the subscriber twice and a second end start nothing more", async () => {
    const p = await project()
    const other = await project()
    const cases = [await aCase(p, 'Pay by card'), await aCase(p, 'Sign out')]
    const auto = await automation(p, { type: 'test_run_completed' }, hook('/runs', '{"testRun":"{{event.testRunId}}","pass":"{{event.pass}}","fail":"{{event.fail}}","trigger":"{{event.trigger}}","run":"{{event.runId}}"}'))
    const elsewhere = await automation(other, { type: 'test_run_completed' })
    const onBugs = await automation(p, { type: 'bug_reported' })
    await deliver()

    const { run, executions } = await aRun(p, cases.map((c) => c.id))
    await record(executions[0], 'pass')
    await record(executions[1], 'fail', { comment: 'The card is declined' })
    await deliver()
    // creating, starting and recording results start nothing
    expect(await runsOf(auto.id)).toEqual([])

    const ended = await call(P.editor, 'POST', `${org()}/test-runs/${run.id}/end`, {})
    expect(ended.status).toBe(200)
    await deliver()
    await deliver()
    const runs = await runsOf(auto.id)
    expect(runs.map((r) => [r.status, r.chainDepth])).toEqual([['queued', 0]])
    expect(runs[0]!.summary).toMatchObject({ type: 'test_run_completed', verb: 'specs.test_run.completed', objectType: 'test_run', objectId: run.id, testRunId: run.id, pass: 1, fail: 1, untested: 0 })
    expect(runs[0]!.summary.name).toBeUndefined()
    expect(await runsOf(elsewhere.id)).toEqual([])
    expect(await runsOf(onBugs.id)).toEqual([])

    const before = received.length
    await act(runs[0]!.id)
    const sent = received.slice(before)
    expect(sent.map((s) => s.url)).toEqual(['https://hooks.example.com/runs'])
    expect(JSON.parse(sent[0]!.body)).toEqual({ testRun: run.id, pass: '1', fail: '1', trigger: 'test_run_completed', run: runs[0]!.id })
    expect(sent[0]!.headers).toMatchObject({ 'X-Nexgile-Automation': auto.id, 'X-Nexgile-Run': runs[0]!.id })
    expect((await runsOf(auto.id))[0]).toMatchObject({ status: 'succeeded', webhookStatus: 200 })

    // the run is over: a second end is refused and starts nothing
    const again = await call(P.editor, 'POST', `${org()}/test-runs/${run.id}/end`, {})
    expect([again.status, again.body.error?.code]).toEqual([409, 'run_not_in_progress'])
    await deliver()
    expect(await runsOf(auto.id)).toHaveLength(1)
  })
})

describe('a test case edited, and its quiet period', () => {
  test('three edits within the quiet period start one run, after the last; an edit within the hour after it runs when the hour ends', async () => {
    const p = await project()
    const tc = await aCase(p)
    await deliver()
    const auto = await automation(p, { type: 'test_case_edited', quietMinutes: 10 })
    const onCreated = await automation(p, { type: 'test_case_created' })
    await deliver()
    const t0 = Math.ceil(w.clock.now / 60_000) * 60_000 + 60_000
    for (let i = 0; i < 3; i++) await editCase(tc.id, `Checkout applies the coupon, take ${i + 2}`, t0 + i * 2 * 60_000)
    expect((await runJobs(ACTIVITY_JOB)).filter(Boolean)).toEqual([])
    const last = t0 + 4 * 60_000
    const due = Math.ceil((last + 10 * 60_000) / 60_000) * 60_000
    const jobs = await jobsOf(DEBOUNCE_JOB, 'automationId', auto.id)
    expect(jobs.length).toBe(3)
    expect(jobs.every((j) => j.payload.caseId === tc.id && j.payload.documentId === undefined)).toBe(true)
    // the jobs of the first two edits find the quiet period still going
    expect(await runDebounceDue(auto.id, due - 1)).toBe(2)
    expect(await runsOf(auto.id)).toEqual([])
    expect(await runDebounceDue(auto.id, due)).toBe(1)
    const runs = await runsOf(auto.id)
    expect(runs.map((r) => [r.status, r.chainDepth])).toEqual([['queued', 0]])
    expect(runs[0]!.summary).toEqual({ type: 'test_case_edited', objectType: 'test_case', objectId: tc.id, caseId: tc.id, case: tc.key, caseNumber: tc.number, lastEditAt: new Date(last).toISOString() })
    // an edit is not a new case
    await deliver()
    expect(await runsOf(onCreated.id)).toEqual([])

    // an edit 20 minutes later ends its quiet period inside the hour after the run: it waits for the hour's end
    await editCase(tc.id, 'Checkout applies the coupon once', last + 20 * 60_000)
    await runJobs(ACTIVITY_JOB)
    const ranAt = due
    await runDebounceDue(auto.id, ranAt + 3_600_000 - 1)
    expect(await runsOf(auto.id)).toHaveLength(1)
    expect((await jobsOf(DEBOUNCE_JOB, 'automationId', auto.id)).map((j) => j.runAt.getTime())).toEqual([ranAt + 3_600_000])
    expect(await runDebounceDue(auto.id, ranAt + 3_600_000)).toBe(1)
    expect(await runsOf(auto.id)).toHaveLength(2)
  })

  test('a case deleted during its quiet period starts nothing; a refused edit and another case of another automation start nothing', async () => {
    const p = await project()
    const tc = await aCase(p)
    const auto = await automation(p, { type: 'test_case_edited', quietMinutes: 5 })
    await deliver()
    await editCase(tc.id, 'Edited before it was deleted', w.clock.now)
    // a viewer's edit is refused: no change, no event
    const refused = await call(P.viewer, 'PATCH', `${org()}/test-cases/${tc.id}`, { version: 2, title: 'Not allowed' })
    expect(refused.status).toBe(403)
    expect((await runJobs(ACTIVITY_JOB)).filter(Boolean)).toEqual([])
    expect((await jobsOf(DEBOUNCE_JOB, 'automationId', auto.id)).length).toBe(1)
    const del = await call(P.admin, 'DELETE', `${org()}/test-cases/${tc.id}`)
    expect(del.status).toBe(200)
    await runDebounceDue(auto.id, w.clock.now + 6 * 60_000 + 60_000)
    expect(await runsOf(auto.id)).toEqual([])
    expect(await jobsOf(DEBOUNCE_JOB, 'automationId', auto.id)).toEqual([])
  })

  test("the automation's own edit and a chain 3 deep are skipped loop_guard at once; another automation's edit keeps its depth through the quiet period", async () => {
    const p = await project()
    const tc = await aCase(p)
    const auto = await automation(p, { type: 'test_case_edited', quietMinutes: 5 })
    await deliver()
    const env = testBugsEnvOf(w.deps).env(A)
    const { updateTestCase } = await import('../../testing/service.ts')
    const edit = async (sourceRef: string, chainDepth: number, title: string) =>
      w.t.db.withOrg(
        A,
        async (tx) => {
          const [row] = (await tx.named('test.case_version')`select version from test_cases where org_id = ${A} and id = ${tc.id}`) as Array<{ version: number }>
          await updateTestCase(tx, env, { userId: P.editor.userId, source: 'automation', sourceRef, chainDepth }, tc.id, { version: row!.version, title })
        },
        { userId: P.editor.userId },
      )
    await edit(`automation:${auto.id}`, 1, 'Its own edit')
    await edit(`automation:${Bun.randomUUIDv7()}`, 3, 'Three deep')
    await edit(`automation:${Bun.randomUUIDv7()}`, 2, 'Two deep')
    await deliver()
    expect((await runsOf(auto.id)).map((r) => [r.status, r.skippedReason, r.chainDepth])).toEqual([
      ['skipped', 'loop_guard', 1],
      ['skipped', 'loop_guard', 3],
    ])
    const jobs = await jobsOf(DEBOUNCE_JOB, 'automationId', auto.id)
    await runDebounceDue(auto.id, jobs.at(-1)!.runAt.getTime())
    expect((await runsOf(auto.id)).map((r) => [r.status, r.skippedReason, r.chainDepth])).toEqual([
      ['skipped', 'loop_guard', 1],
      ['skipped', 'loop_guard', 3],
      ['queued', null, 2],
    ])
  })
})

describe('a test case created and a bug reported', () => {
  test('a new case starts one run naming it; a bug filed with a failed result starts one run naming the bug, its run, execution and case; its later changes start nothing', async () => {
    const p = await project()
    const onCase = await automation(p, { type: 'test_case_created' })
    const onBug = await automation(p, { type: 'bug_reported' })
    await deliver()
    const tc = await aCase(p, 'Dark mode sticks')
    await deliver()
    const caseRuns = await runsOf(onCase.id)
    expect(caseRuns.map((r) => r.status)).toEqual(['queued'])
    expect(caseRuns[0]!.summary).toMatchObject({ type: 'test_case_created', objectId: tc.id, caseId: tc.id, case: tc.key, caseNumber: tc.number })
    expect(caseRuns[0]!.summary.title).toBeUndefined()
    expect(await runsOf(onBug.id)).toEqual([])

    // Report & file bug: the result and the bug in one change, one run
    const { run, executions } = await aRun(p, [tc.id])
    const saved = await record(executions[0], 'fail', { comment: 'Light after a reload', fileBug: { description: 'Dark mode is lost after a reload' } })
    expect(saved.filedBug.key).toBe('BUG-1')
    await deliver()
    await deliver()
    const bugRuns = await runsOf(onBug.id)
    expect(bugRuns.map((r) => r.status)).toEqual(['queued'])
    expect(bugRuns[0]!.summary).toMatchObject({
      type: 'bug_reported',
      objectType: 'test_bug',
      objectId: saved.filedBug.id,
      bugId: saved.filedBug.id,
      bug: 'BUG-1',
      bugNumber: 1,
      testRunId: run.id,
      executionId: executions[0].id,
      caseId: tc.id,
    })
    expect(bugRuns[0]!.summary.description).toBeUndefined()
    // a second case starts a second run; the bug's changes, its comment and the run's end start no bug run
    const bug = await call(P.editor, 'GET', `${org()}/test-bugs/${saved.filedBug.id}`)
    const declined = await call(P.editor, 'PATCH', `${org()}/test-bugs/${saved.filedBug.id}`, { version: bug.body.bug.version, status: 'declined', declinedReason: 'Works as designed' })
    expect(declined.status).toBe(200)
    expect((await call(P.editor, 'POST', `${org()}/test-bugs/${saved.filedBug.id}/comments`, { body: 'Checked again' })).status).toBe(201)
    await aCase(p, 'Sign out')
    await deliver()
    expect(await runsOf(onBug.id)).toHaveLength(1)
    expect(await runsOf(onCase.id)).toHaveLength(2)

    // a bug on its own (+ Bug) is reported too
    const own = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/test-bugs`, { description: 'The footer covers the Pay button' })
    expect(own.status).toBe(201)
    await deliver()
    const all = await runsOf(onBug.id)
    expect(all).toHaveLength(2)
    expect(all[1]!.summary).toMatchObject({ bugId: own.body.bug.id, bug: 'BUG-2', bugNumber: 2 })
    expect(all[1]!.summary.testRunId).toBeUndefined()
  })

  test('an automation whose own work files a bug does not loop: its second run is skipped loop_guard; another automation runs one deeper; a chain 3 deep starts nothing', async () => {
    const p = await project()
    const a = await automation(p, { type: 'bug_reported' })
    const b = await automation(p, { type: 'bug_reported' })
    await deliver()
    // a person files a bug: both run
    expect((await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/test-bugs`, { description: 'The cart forgets the coupon' })).status).toBe(201)
    await deliver()
    expect((await runsOf(a.id)).map((r) => [r.status, r.chainDepth])).toEqual([['queued', 0]])
    // a's run files a bug (its work: automation a, one deeper): a is not started again, b runs at depth 1
    await bugAsAutomation(p, a.id, 1)
    await deliver()
    expect((await runsOf(a.id)).map((r) => [r.status, r.skippedReason, r.chainDepth])).toEqual([
      ['queued', null, 0],
      ['skipped', 'loop_guard', 1],
    ])
    expect((await runsOf(b.id)).map((r) => [r.status, r.skippedReason, r.chainDepth])).toEqual([
      ['queued', null, 0],
      ['queued', null, 1],
    ])
    // b's run at depth 2 files one: a runs at 2; a's run at depth 3 files one: nobody runs
    await bugAsAutomation(p, b.id, 2)
    await bugAsAutomation(p, a.id, 3)
    await deliver()
    expect((await runsOf(a.id)).map((r) => [r.status, r.skippedReason, r.chainDepth])).toEqual([
      ['queued', null, 0],
      ['skipped', 'loop_guard', 1],
      ['queued', null, 2],
      ['skipped', 'loop_guard', 3],
    ])
    expect((await runsOf(b.id)).map((r) => [r.status, r.skippedReason, r.chainDepth])).toEqual([
      ['queued', null, 0],
      ['queued', null, 1],
      ['skipped', 'loop_guard', 2],
      ['skipped', 'loop_guard', 3],
    ])
  })
})

describe('the action of a Tests trigger', () => {
  /** A spec of the project, made by its owner. */
  async function aSpec(p: Project): Promise<string> {
    return w.t.db.withOrg(
      A,
      async (tx) => (await createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, { name: `Checkout ${p.key}`, type: 'feature', markdown: { requirements: '# Requirements Document: Checkout\n' } })).spec.id,
      { userId: P.owner.userId },
    )
  }
  const create = (p: Project, trigger: Record<string, unknown>, action: Record<string, unknown>) =>
    call(P.admin, 'POST', `${org()}/spec-projects/${p.id}/automations`, { name: 'Tests job', trigger, action })
  const detailPaths = (res: { body: any }) => (res.body?.error?.details ?? []).map((d: { path: string }) => d.path)

  test('an agent job names its spec (a refine its document kind too): a test case, run or bug names none, so without it the create and the edit answer 400 at the field', async () => {
    const p = await project()
    const specId = await aSpec(p)
    for (const type of ['test_case_created', 'test_case_edited', 'test_run_completed', 'bug_reported']) {
      // no spec: refused at action.specId, for every kind
      for (const kind of ['refine', 'analyze_requirements', 'check_against_code']) {
        const res = await create(p, { type }, { type: 'agent_job', kind, ...(kind === 'refine' ? { target: 'requirements' } : {}) })
        expect([res.status, res.body.error?.code, detailPaths(res)]).toEqual([400, 'validation_failed', ['body.action.specId']])
      }
      // a refine with its spec but no document kind: refused at action.target
      const noTarget = await create(p, { type }, { type: 'agent_job', kind: 'refine', specId })
      expect([noTarget.status, detailPaths(noTarget)]).toEqual([400, ['body.action.target']])
    }
    // with them, saved; the other kinds need only the spec
    expect((await create(p, { type: 'bug_reported' }, { type: 'agent_job', kind: 'refine', specId, target: 'requirements' })).status).toBe(201)
    expect((await create(p, { type: 'test_run_completed' }, { type: 'agent_job', kind: 'analyze_requirements', specId })).status).toBe(201)
    // a spec of no project of this one is still refused as before
    const other = await project()
    const foreign = await aSpec(other)
    expect(detailPaths(await create(p, { type: 'bug_reported' }, { type: 'agent_job', kind: 'analyze_requirements', specId: foreign }))).toEqual(['body.action.specId'])
    // the other actions need nothing more
    expect((await create(p, { type: 'bug_reported' }, { type: 'agent_prompt', instructions: 'Triage the bug.' })).status).toBe(201)
    expect((await create(p, { type: 'test_case_created' }, { type: 'cloud_task', prompt: 'Write the test.' })).status).toBe(201)

    // an edit: a schedule's job without a spec stays as it was; moving it to a Tests trigger is refused, and nothing changes
    const made = await create(p, { type: 'schedule', cron: '0 9 * * 1', timezone: 'UTC' }, { type: 'agent_job', kind: 'analyze_requirements' })
    expect(made.status).toBe(201)
    const id = made.body.automation.id
    const moved = await call(P.admin, 'PATCH', `${org()}/automations/${id}`, { trigger: { type: 'test_run_completed' } })
    expect([moved.status, detailPaths(moved)]).toEqual([400, ['body.action.specId']])
    expect((await call(P.admin, 'GET', `${org()}/automations/${id}`)).body.automation.trigger.type).toBe('schedule')
    // with the spec in the same edit, saved; then taking the spec away is refused
    const both = await call(P.admin, 'PATCH', `${org()}/automations/${id}`, { trigger: { type: 'test_run_completed' }, action: { type: 'agent_job', kind: 'analyze_requirements', specId } })
    expect([both.status, both.body.automation?.trigger.type, both.body.automation?.action.specId]).toEqual([200, 'test_run_completed', specId])
    const dropped = await call(P.admin, 'PATCH', `${org()}/automations/${id}`, { action: { type: 'agent_job', kind: 'analyze_requirements' } })
    expect([dropped.status, detailPaths(dropped)]).toEqual([400, ['body.action.specId']])
    // a rename alone of an automation saved before this check is not refused for it (only a change of trigger or action is checked)
    expect((await call(P.admin, 'PATCH', `${org()}/automations/${id}`, { name: 'Renamed' })).status).toBe(200)
  })
})
