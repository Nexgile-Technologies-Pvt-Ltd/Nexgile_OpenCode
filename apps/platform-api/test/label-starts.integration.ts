/**
 * CWK-6 (#1920) against PostgreSQL: the label of an automation that builds items starts the coding agent on a work item, once for
 * each time somebody puts it on; what lacks something says what; and what has no room waits. The whole way is real: the item's
 * change, its event, the automations' jobs, the run in the cloud, its end; only the runner is a stand-in (handoff-world.ts).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import type { LabelStart } from '@nexgile/platform-client'
import { automationActionsOf } from '../src/automations/actions/env.ts'
import { registerAutomationActionJobs, startAutomationRunWatch } from '../src/automations/actions/index.ts'
import { RUN_JOB, WATCHDOG_JOB } from '../src/automations/actions/queue.ts'
import { sweepLabelStarts } from '../src/automations/actions/retention.ts'
import { LINE_JOB } from '../src/automations/label-starts/queue.ts'
import { automationsEnvOf } from '../src/automations/routes.ts'
import type { AutomationsEnv } from '../src/automations/service.ts'
import { registerAutomationJobs, startAutomationTriggers } from '../src/automations/triggers/index.ts'
import { EVENT_JOB } from '../src/automations/triggers/queue.ts'
import { registerHandoffJobs } from '../src/handoff/dispatcher.ts'
import { DISPATCH_JOB } from '../src/handoff/service.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../src/specs/activity.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember } from '../src/specs/store.ts'
import { updateWorkItem, type WorkItemActor } from '../src/specs/work-items/service.ts'
import { handoffWorld, type HandoffWorld } from './helpers/handoff-world.ts'
import { guestRows } from './helpers/guests.ts'
import type { Person } from './helpers/two-orgs.ts'

setDefaultTimeout(120_000)

const HOUR = 3_600_000
const DAY = 24 * HOUR
let h: HandoffWorld
let registry: JobRegistry
let queue: JobQueue
let envOverrides: Partial<AutomationsEnv> = {}
const stops: Array<() => void> = []
const org = () => `/api/v1/orgs/${h.A}`
/** One app for all calls: making it (every route of the API) takes longer than what most calls do. */
let app: ReturnType<HandoffWorld['app']> | undefined
const call = (who: Person | null, method: string, path: string, body?: unknown) => (app ??= h.app()).call(who, method, path, body)

/** The kinds of the jobs that a label sets off, but the watchdog: that one goes on by itself while a run works. */
const KINDS = [specsActivityJobKind('automations'), EVENT_JOB, LINE_JOB, RUN_JOB, DISPATCH_JOB]

/** Runs what is queued and due at the world's time, until nothing is; an error of a job fails the test. */
async function settle(kinds: readonly string[] = KINDS): Promise<void> {
  for (let i = 0; i < 40; i++) {
    // the queue claims by the database's clock, the services count by the world's
    await h.w.t.admin`update jobs set run_at = now() - interval '1 second' where kind = any(${`{${kinds.join(',')}}`}::text[]) and status = 'queued' and run_at <= ${new Date(h.w.clock.now)}`
    const jobs = await queue.claim('label-worker', [...kinds], 100, 60)
    if (jobs.length === 0) return
    for (const job of jobs) {
      const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: h.w.deps.logger, signal: new AbortController().signal, db: h.w.t.db, queue, now: () => new Date(h.w.clock.now) }
      await registry.get(job.kind)!.handler(job.payload, ctx)
      await queue.complete(job.id, 'label-worker')
    }
  }
  throw new Error('the jobs do not come to an end')
}

/** The watchdogs look at the runs, half a minute later. */
async function look(): Promise<void> {
  h.w.clock.now += 31_000
  await settle([...KINDS, WATCHDOG_JOB])
}

interface Item {
  id: string
  key: string
  version: number
  status: string
  labels: Array<{ name: string }>
}
const itemOf = async (key: string): Promise<Item> => (await call(h.P.owner, 'GET', `${org()}/work-items/${key}`)).body as Item
const labelsOf = async (key: string): Promise<string[]> => (await itemOf(key)).labels.map((l) => l.name).sort()

async function setLabels(who: Person, key: string, labels: string[]): Promise<void> {
  const { version } = await itemOf(key)
  const res = await call(who, 'PATCH', `${org()}/work-items/${key}`, { version, labels })
  if (res.status !== 200) throw new Error(`the labels answered ${res.status} ${res.text}`)
}

/** The label put on by something else than a person at the web app. */
async function labelBy(actor: WorkItemActor, key: string, labels: string[]): Promise<void> {
  const { id } = await itemOf(key)
  await h.w.t.db.withOrg(h.A, (tx) => updateWorkItem(tx, { audit: h.w.deps.auditSink, now: () => h.w.clock.now }, actor, id, { labels }, { ignoreVersion: true }), { userId: actor.userId })
}

const runsPage = async (key: string, who: Person = h.P.owner) => {
  const res = await call(who, 'GET', `${org()}/work-items/${key}/cloud-runs`)
  if (res.status !== 200) throw new Error(`the runs answered ${res.status} ${res.text}`)
  return res.body as { runs: Array<{ id: string; status: string; source: string; startedByLabel: { label: string; byName: string | null } | null }>; labelStart: LabelStart | null }
}
const startOf = async (key: string, who?: Person) => (await runsPage(key, who)).labelStart
const cloudRuns = async (key: string) => (await runsPage(key)).runs
const words = async (key: string): Promise<string[]> => (await h.comments(key)).map((c) => c.body)

/** A project of its own, with the world's repository and people, so that no test counts another's runs. */
let projects = 0
async function project(o: { repository?: boolean } = {}): Promise<{ id: string; key: string }> {
  const key = `L${Date.now().toString(36).slice(-3).toUpperCase().replace(/[^A-Z0-9]/g, 'Q')}${String.fromCharCode(65 + Math.floor(projects / 26))}${String.fromCharCode(65 + (projects++ % 26))}`
  const sctx = { audit: h.w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000 }, now: () => h.w.clock.now }
  const id = await h.w.t.db.withOrg(
    h.A,
    async (tx) => {
      const actor = { userId: h.P.owner.userId, source: 'person' as const }
      const made = await createProject(tx, sctx, actor, { name: `Labels ${key}`, key, description: '', visibility: 'private' })
      for (const p of [h.P.dana, h.P.ravi]) await putMember(tx, sctx, actor, made.id, p.userId, 'editor')
      await putMember(tx, sctx, actor, made.id, h.P.admin.userId, 'admin')
      await putMember(tx, sctx, actor, made.id, h.P.viewer.userId, 'viewer')
      if (o.repository !== false) await connectRepository(tx, sctx, actor, made.id, { gitRepositoryId: h.repoId })
      return made.id
    },
    { userId: h.P.owner.userId },
  )
  return { id, key }
}

const BUILD = { type: 'cloud_task', prompt: 'Build the item', useTriggerWorkItem: true }
const RIGHTS = { cloudTaskPermissionMode: 'allow-all', mayOpenPullRequests: true }

/** An automation that builds, run as Dana (whose workspace has the repository): made by the owner, taken over by Dana. */
async function builder(projectId: string, o: { trigger?: Record<string, unknown>; restrictions?: Record<string, unknown>; name?: string; runAs?: Person } = {}): Promise<string> {
  const runAs = o.runAs ?? h.P.dana
  const made = await call(h.P.owner, 'POST', `${org()}/spec-projects/${projectId}/automations`, {
    name: o.name ?? 'Build it',
    trigger: { type: 'work_item_labeled', labels: ['build it'], ...o.trigger },
    action: BUILD,
    restrictions: { ...RIGHTS, maxRunsPerDay: 100, ...o.restrictions },
    runAsUserId: runAs.userId,
  })
  if (made.status !== 201) throw new Error(`the automation answered ${made.status} ${made.text}`)
  const id = made.body.automation.id as string
  if (runAs !== h.P.owner) {
    const accepted = await call(runAs, 'POST', `${org()}/automations/${id}/run-as/accept`)
    if (accepted.status !== 200) throw new Error(`taking it over answered ${accepted.status} ${accepted.text}`)
  }
  return id
}

/** A work item that lacks nothing. */
async function item(projectId: string, o: Record<string, unknown> = {}): Promise<string> {
  const res = await call(h.P.dana, 'POST', `${org()}/spec-projects/${projectId}/work-items`, { title: 'Show the returns', description: { purpose: 'Customers ask for it.', acceptance: ['The list shows each return.'] }, ...o })
  if (res.status !== 201) throw new Error(`the item answered ${res.status} ${res.text}`)
  return res.body.key as string
}

/** The run in the cloud of the item ends, and what waits for that hears of it at once: the clock stands still. */
async function endRun(key: string, state: 'finished' | 'failed' = 'finished', pullRequest?: number): Promise<void> {
  const [run] = await cloudRuns(key)
  const row = await h.row(run!.id)
  await h.event(row, { state, ...(pullRequest ? { pr: h.pr(pullRequest) } : {}) })
  // the watchdog's jobs that are due now, and no later one
  await settle([...KINDS, WATCHDOG_JOB])
}

const history = async (automationId: string) =>
  (await h.w.t.admin`select state, reason, label from work_item_label_starts where automation_id = ${automationId} order by asked_at, id`) as Array<{ state: string; reason: string | null; label: string }>
const runsOf = async (automationId: string) => ((await h.w.t.admin`select count(*)::int as n from automation_runs where automation_id = ${automationId} and status <> 'skipped'`) as Array<{ n: number }>)[0]!.n

beforeAll(async () => {
  h = await handoffWorld('label')
  registry = new JobRegistry()
  queue = createJobQueue(h.w.t.db)
  const env = () => ({ ...automationsEnvOf(h.w.deps), limits: { ...automationsEnvOf(h.w.deps).limits, orgRunsPerHour: 100_000 }, now: () => h.w.clock.now, ...envOverrides })
  stops.push(startAutomationTriggers({ db: h.w.t.db, logger: h.w.deps.logger, bus: null }), startAutomationRunWatch({ db: h.w.t.db, logger: h.w.deps.logger, env }))
  registerSpecsActivityJobs(registry)
  registerAutomationJobs(registry, env)
  registerAutomationActionJobs(registry, () => ({ ...env(), actions: automationActionsOf(h.w.deps) }))
  registerHandoffJobs(registry)
  // ahead of the database's clock, which names the time of some jobs, and with the hours of a whole evening before the day ends
  const ahead = Math.max(h.w.clock.now, Date.now()) + HOUR / 2
  const midnight = Math.ceil(ahead / DAY) * DAY
  h.w.clock.now = midnight - ahead < 6 * HOUR ? midnight + 60_000 : ahead
}, 120_000)

beforeEach(() => {
  envOverrides = {}
})

afterAll(async () => {
  for (const stop of stops) stop()
  await h?.close()
})

describe('the label starts one run', () => {
  test('put on later: one run in the cloud, the item says it, and the label changes and goes with the run', async () => {
    const p = await project()
    const auto = await builder(p.id)
    const key = await item(p.id, { labels: ['returns'] })
    await settle()
    expect([await startOf(key), await runsOf(auto)]).toEqual([null, 0])

    await setLabels(h.P.ravi, key, ['returns', 'build it'])
    await settle()
    const page = await runsPage(key)
    expect(page.runs).toHaveLength(1)
    expect(page.runs[0]).toMatchObject({ status: 'running', source: 'automation', startedByLabel: { label: 'build it', byName: expect.any(String) } })
    expect(page.labelStart).toMatchObject({ state: 'running', label: 'build it', automationId: auto, automationName: 'Build it', askedBy: { id: h.P.ravi.userId }, askedIn: null, runId: page.runs[0]!.id, refusal: null, missing: [] })
    expect(await labelsOf(key)).toEqual(['agent works', 'returns'])
    // the work is the item's: the runner got the item, a branch of its own and a pull request to open
    expect(h.starts.at(-1)!.input?.item.key).toBe(key)
    expect(await h.row(page.runs[0]!.id)).toMatchObject({ requestedBy: h.P.dana.userId, workspaceId: h.WS.dana, mode: 'code', openPullRequest: true, repositoryDefaultBranch: 'main', baseBranch: null, budgetUsd: 1 })

    const did = async () => (await call(h.P.owner, 'GET', `${org()}/spec-projects/${p.id}/automations/overview`)).body.facts
    expect(await did()).toMatchObject([{ automationId: auto, runs: 1, pullRequests: 0 }])
    await endRun(key, 'finished', 41)
    expect(await labelsOf(key)).toEqual(['returns'])
    expect((await startOf(key))?.state).toBe('ended')
    expect(await runsOf(auto)).toBe(1)
    expect(await did()).toMatchObject([{ automationId: auto, runs: 1, pullRequests: 1 }])
    // nothing was said: a label that worked needs no comment
    expect((await words(key)).filter((w) => w.includes('started nothing'))).toEqual([])
  })

  test('made with the label, in another spelling, and by the API: each starts one', async () => {
    const p = await project()
    const auto = await builder(p.id)
    const made = await item(p.id, { labels: ['Build-It'] })
    await settle()
    expect((await cloudRuns(made)).length).toBe(1)
    expect((await startOf(made))?.label).toBe('Build-It')

    const byApi = await item(p.id)
    await labelBy({ userId: h.P.ravi.userId, source: 'api' }, byApi, ['BUILD  it'])
    await settle()
    expect((await cloudRuns(byApi)).length).toBe(1)
    expect(await runsOf(auto)).toBe(2)
  })

  test('20 events of adding, removing and doubling the label: exactly as many runs as it was put on while nothing worked', async () => {
    const p = await project()
    const auto = await builder(p.id)
    const key = await item(p.id)
    let expected = 0
    for (let i = 0; i < 5; i++) {
      // on, the same again (nothing changes), off and on again before anybody looked, and on beside another label
      await setLabels(h.P.ravi, key, ['build it'])
      await setLabels(h.P.dana, key, ['build it'])
      await setLabels(h.P.dana, key, [])
      await setLabels(h.P.owner, key, ['build it', `round ${i}`])
      expected++
      await settle()
      expect((await cloudRuns(key)).length).toBe(expected)
      expect(await runsOf(auto)).toBe(expected)
      await endRun(key)
    }
    expect((await history(auto)).filter((s) => s.state === 'ended')).toHaveLength(5)
    expect((await words(key)).filter((w) => w.includes('started nothing'))).toEqual([])
  })

  test('two people at once, and the same event delivered twice: one run', async () => {
    const p = await project()
    const auto = await builder(p.id)
    const key = await item(p.id)
    const { version } = await itemOf(key)
    const both = await Promise.all([h.P.ravi, h.P.dana].map((who) => call(who, 'PATCH', `${org()}/work-items/${key}`, { version, labels: ['build it'] })))
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    await settle([specsActivityJobKind('automations')])
    const events = (await h.w.t.admin`select id, payload from jobs where kind = ${EVENT_JOB} and status = 'queued' and payload->>'automationId' = ${auto}`) as Array<{ id: string; payload: Record<string, unknown> }>
    await settle()
    // the job again, as after a crash that came before it was marked done
    for (const e of events) {
      await registry.get(EVENT_JOB)!.handler(e.payload, { jobId: e.id, kind: EVENT_JOB, orgId: h.A, attempt: 2, maxAttempts: 5, log: h.w.deps.logger, signal: new AbortController().signal, db: h.w.t.db, queue, now: () => new Date(h.w.clock.now) })
    }
    await settle()
    expect([(await cloudRuns(key)).length, await runsOf(auto)]).toEqual([1, 1])
  })

  test('taken off before it started: nothing starts, and the page says so to nobody as a fault', async () => {
    const p = await project()
    const auto = await builder(p.id, { restrictions: { maxAtOnce: 1 } })
    const [first, second] = [await item(p.id), await item(p.id)]
    await setLabels(h.P.ravi, first, ['build it'])
    await settle()
    await setLabels(h.P.ravi, second, ['build it'])
    await settle()
    expect(await startOf(second)).toMatchObject({ state: 'waiting', waitsFor: 'at_once', limit: { used: 1, max: 1 }, before: 0 })
    await setLabels(h.P.ravi, second, [])
    await settle()
    expect((await startOf(second))?.state).toBe('withdrawn')
    await endRun(first)
    expect(await cloudRuns(second)).toEqual([])
    expect(await words(second)).toEqual([])
    expect(await runsOf(auto)).toBe(1)
  })

  test('taken off, and the news of it did not come: its turn comes, and it still starts nothing', async () => {
    const p = await project()
    const auto = await builder(p.id, { restrictions: { maxAtOnce: 1 } })
    const [first, second] = [await item(p.id), await item(p.id)]
    for (const id of [first, second]) {
      await setLabels(h.P.ravi, id, ['build it'])
      await settle()
    }
    expect((await startOf(second))?.state).toBe('waiting')
    await h.w.t.admin`delete from work_item_label_links where item_id = (select id from work_items where project_id = ${p.id} and number = ${Number(second.split('-')[1])})`
    await endRun(first)
    await settle()
    expect((await startOf(second))?.state).toBe('withdrawn')
    expect(await cloudRuns(second)).toEqual([])
    expect(await runsOf(auto)).toBe(1)
  })

  test('put on again while its run works: nothing more starts, and the comment says that an agent has it', async () => {
    const p = await project()
    const auto = await builder(p.id)
    const key = await item(p.id)
    await setLabels(h.P.ravi, key, ['build it'])
    await settle()
    await setLabels(h.P.ravi, key, ['agent works', 'build it'])
    await settle()
    expect(await cloudRuns(key)).toHaveLength(1)
    expect((await words(key)).at(-1)).toContain('An agent works on it already.')
    // the page goes on showing the run, not the label that came to nothing
    expect((await startOf(key))?.state).toBe('running')
    expect(await labelsOf(key)).toEqual(['agent works'])
    expect(await runsOf(auto)).toBe(1)
  })

  test('a phase, a spec and a kind can be asked for', async () => {
    const p = await project()
    const phase = (await call(h.P.owner, 'POST', `${org()}/spec-projects/${p.id}/phases`, { name: 'Pilot' })).body
    const phaseId = (phase.phase ?? phase).id as string
    const auto = await builder(p.id, { trigger: { phaseId, itemTypes: ['bug'] } })
    const [task, bug, here] = [await item(p.id, { phaseId }), await item(p.id, { type: 'bug' }), await item(p.id, { type: 'bug', phaseId })]
    for (const key of [task, bug, here]) await setLabels(h.P.ravi, key, ['build it'])
    await settle()
    expect(await Promise.all([task, bug, here].map(async (k) => (await cloudRuns(k)).length))).toEqual([0, 0, 1])
    // an item that the automation is not for keeps its label and hears nothing
    expect([await labelsOf(task), await startOf(task), await words(task)]).toEqual([['build it'], null, []])
    expect(await runsOf(auto)).toBe(1)
  })
})

describe('what lacks something says what', () => {
  test('no line says when it is done, and it waits for another: one comment with both, the label comes off, no run', async () => {
    const p = await project()
    const auto = await builder(p.id)
    const before = await item(p.id, { title: 'First this' })
    const key = await item(p.id, { description: { purpose: 'Do it.' } })
    const linked = await call(h.P.dana, 'POST', `${org()}/work-items/${key}/dependencies`, { waitsFor: before })
    expect(linked.status).toBeLessThan(300)
    await setLabels(h.P.ravi, key, ['build it', 'returns'])
    await settle()
    const [said, ...more] = await words(key)
    expect(more).toEqual([])
    expect(said).toContain('`build it` started nothing. What is missing:')
    expect(said).toContain('- Nothing says when it is done.')
    expect(said).toContain(`- It waits for ${before}.`)
    expect(await labelsOf(key)).toEqual(['returns'])
    expect(await startOf(key)).toMatchObject({ state: 'refused', refusal: 'not_ready', missing: [{ what: 'criteria', names: [] }, { what: 'waits_for', names: [before] }] })
    expect([await cloudRuns(key), await runsOf(auto)]).toEqual([[], 0])
    // settled and put on again: it starts
    const { version } = await itemOf(key)
    await call(h.P.dana, 'PATCH', `${org()}/work-items/${key}`, { version, description: { purpose: 'Do it.', acceptance: ['It is done.'] } })
    await h.setStatus((await itemOf(before)).id, 'done')
    await setLabels(h.P.ravi, key, ['build it'])
    await settle()
    expect(await cloudRuns(key)).toHaveLength(1)
  })

  test('done or canceled; an epic; an item whose sub-items say when it is done', async () => {
    const p = await project()
    const auto = await builder(p.id)
    const done = await item(p.id)
    await h.setStatus((await itemOf(done)).id, 'done')
    await setLabels(h.P.ravi, done, ['build it'])

    const epic = await item(p.id, { title: 'Returns' })
    const child = await item(p.id, { title: 'The list', parent: epic })
    await item(p.id, { title: 'A row of it', parent: child })
    await setLabels(h.P.ravi, epic, ['build it'])

    const parent = await item(p.id, { title: 'Two steps', description: { purpose: 'Both.' } })
    await item(p.id, { title: 'Step one', parent: parent })
    await setLabels(h.P.ravi, parent, ['build it'])
    await settle()

    expect((await startOf(done))?.missing).toEqual([{ what: 'closed', names: [] }])
    expect((await words(done))[0]).toContain('It is done or canceled.')
    expect((await startOf(epic))?.missing.map((m) => m.what)).toEqual(['epic'])
    expect((await words(epic))[0]).toContain('Put the label on the items under it.')
    expect((await startOf(parent))?.state).toBe('running')
    expect(await runsOf(auto)).toBe(1)
  })

  test('no repository; no workspace that has it', async () => {
    const without = await project({ repository: false })
    await builder(without.id)
    const key = await item(without.id)
    await setLabels(h.P.ravi, key, ['build it'])

    const p = await project()
    // the owner has no workspace
    await builder(p.id, { runAs: h.P.owner })
    const other = await item(p.id)
    await setLabels(h.P.ravi, other, ['build it'])
    await settle()
    expect((await startOf(key))?.missing.map((m) => m.what)).toEqual(['repository'])
    expect((await words(key))[0]).toContain('The project has no repository.')
    expect((await startOf(other))?.missing.map((m) => m.what)).toEqual(['workspace'])
    expect((await words(other))[0]).toContain('has no workspace with the repository')
  })
})

describe('who may', () => {
  test('owner, admin and editor by default; a viewer cannot put labels on, and through the API starts nothing either', async () => {
    const p = await project()
    const auto = await builder(p.id)
    for (const who of [h.P.owner, h.P.admin, h.P.ravi]) {
      const key = await item(p.id)
      await setLabels(who, key, ['build it'])
      await settle()
      expect((await startOf(key))?.state).toBe('running')
    }
    const key = await item(p.id)
    const { version } = await itemOf(key)
    expect((await call(h.P.viewer, 'PATCH', `${org()}/work-items/${key}`, { version, labels: ['build it'] })).status).toBe(403)
    // somebody of another organisation gets nothing of it
    expect((await call(h.P.outsider, 'GET', `${org()}/work-items/${key}/cloud-runs`)).status).toBe(404)
    expect((await call(h.P.outsider, 'PATCH', `${org()}/work-items/${key}`, { version, labels: ['build it'] })).status).toBe(404)
    await settle()
    expect([await startOf(key), await runsOf(auto)]).toEqual([null, 3])
    await labelBy({ userId: h.P.viewer.userId, source: 'api' }, key, ['build it'])
    await settle()
    expect([(await startOf(key))?.refusal, await runsOf(auto)]).toEqual(['not_allowed', 3])
  })

  test('only the owners and one person by name: an editor starts nothing, and the item says who may', async () => {
    const p = await project()
    const auto = await builder(p.id, { trigger: { startedBy: { roles: ['owner'], people: [h.P.ravi.userId] } } })
    const [no, yes, admin] = [await item(p.id), await item(p.id), await item(p.id)]
    await setLabels(h.P.dana, no, ['build it'])
    await setLabels(h.P.admin, admin, ['build it'])
    await setLabels(h.P.ravi, yes, ['build it'])
    await settle()
    const start = await startOf(no)
    expect(start).toMatchObject({ state: 'refused', refusal: 'not_allowed', mayStart: { roles: ['owner'] } })
    expect(start!.mayStart!.people).toHaveLength(1)
    expect((await words(no))[0]).toMatch(/^`build it` started nothing: only the owners or .+ of this project may start the agent with it\. The label is off again\.$/)
    expect(await labelsOf(no)).toEqual([])
    expect((await startOf(admin))?.refusal).toBe('not_allowed')
    expect((await startOf(yes))?.state).toBe('running')
    expect(await runsOf(auto)).toBe(1)
  })

  test('a guest who may edit items starts nothing, unless the automation names them', async () => {
    const p = await project()
    const guest = await h.w.signIn(`label-guest-${Date.now().toString(36)}@guests.test`)
    await guestRows(h.w.t.admin, { orgId: h.A, projectId: p.id, by: h.P.owner.userId, userId: guest.userId, email: guest.email, role: 'editor', now: h.w.clock.now })
    const auto = await builder(p.id)
    const key = await item(p.id)
    await setLabels(guest, key, ['build it'])
    await settle()
    expect((await startOf(key))?.refusal).toBe('not_allowed')
    const trigger = { type: 'work_item_labeled', labels: ['build it'], startedBy: { roles: ['owner', 'admin'], people: [guest.userId] } }
    const changed = await call(h.P.owner, 'PATCH', `${org()}/automations/${auto}`, { trigger })
    expect([changed.status, changed.text.slice(0, 200)]).toEqual([200, expect.any(String)])
    await setLabels(guest, key, ['build it'])
    await settle()
    expect((await startOf(key))?.state).toBe('running')
  })

  test('an account that is switched off or suspended, and a member after the last day: the label that they put on starts nothing', async () => {
    const p = await project()
    const auto = await builder(p.id)
    const { admin } = h.w.t
    const who = h.P.dana
    const put = async () => {
      const key = await item(p.id)
      await setLabels(who, key, ['build it'])
      return key
    }
    const off: Array<[() => Promise<unknown>, () => Promise<unknown>]> = [
      [() => admin`update users set disabled_at = now() where id = ${who.userId}`, () => admin`update users set disabled_at = null where id = ${who.userId}`],
      [() => admin`update users set suspended_at = now(), suspended_reason = 'made up', suspended_by = 'ops@nexgile.test' where id = ${who.userId}`,
        () => admin`update users set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${who.userId}`],
      [() => admin`update memberships set ends_at = now() - interval '1 minute' where org_id = ${h.A} and user_id = ${who.userId}`, () => admin`update memberships set ends_at = null where org_id = ${h.A} and user_id = ${who.userId}`],
    ]
    for (const [on, back] of off) {
      // the label came in the last moment before that, and is looked at after it
      const key = await put()
      await on()
      await settle()
      expect((await startOf(key))?.refusal).toBe('not_allowed')
      await back()
    }
    expect(await runsOf(auto)).toBe(0)
    const key = await put()
    await settle()
    expect((await startOf(key))?.state).toBe('running')
  })

  test('a program puts it on: nothing starts, whoever it works for', async () => {
    const p = await project()
    const auto = await builder(p.id)
    const key = await item(p.id)
    for (const source of ['mcp', 'agent', 'automation'] as const) {
      await labelBy({ userId: h.P.owner.userId, source, sourceRef: 'x' }, key, ['build it'])
      await settle()
      expect([source, (await startOf(key))?.refusal]).toEqual([source, 'not_a_person'])
      expect(await labelsOf(key)).toEqual([])
    }
    expect((await words(key))[0]).toContain('a program put it on, and only a person may start the agent with it')
    expect(await runsOf(auto)).toBe(0)
  })
})

describe('the settings', () => {
  const change = (who: Person, id: string, body: Record<string, unknown>) => call(who, 'PATCH', `${org()}/automations/${id}`, body)

  test('an editor cannot let more people start it; fewer they can, and an admin both', async () => {
    const p = await project()
    const id = await builder(p.id, { trigger: { startedBy: { roles: ['owner', 'admin'], people: [] } } })
    const by = (roles: string[], people: string[] = []) => ({ trigger: { type: 'work_item_labeled', labels: ['build it'], startedBy: { roles, people } } })
    for (const wider of [by(['owner', 'admin', 'editor']), by(['owner'], [h.P.ravi.userId]), { trigger: { type: 'work_item_labeled', labels: ['build it'] } }, { trigger: { type: 'work_item_created', labels: ['build it'] } }]) {
      const res = await change(h.P.ravi, id, wider)
      expect([wider, res.status, res.body.error?.details]).toEqual([wider, 403, { reason: 'risky_setting', settings: ['startedBy'] }])
    }
    expect((await change(h.P.ravi, id, by(['owner']))).status).toBe(200)
    // what was taken away is wider again
    expect((await change(h.P.ravi, id, by(['owner', 'admin']))).status).toBe(403)
    expect((await change(h.P.admin, id, by(['owner', 'admin', 'editor']))).status).toBe(200)
    // now everybody who edits may start it: an editor changes the rest, and the limits, as before
    expect((await change(h.P.ravi, id, { ...by(['editor'], [h.P.ravi.userId]), restrictions: { ...RIGHTS, maxRunsPerDay: 5, maxCostUsdPerDay: 25, maxAtOnce: 1 } })).status).toBe(200)
  })

  test('what cannot work is refused and names its field', async () => {
    const p = await project()
    const other = await project()
    const phase = await call(h.P.owner, 'POST', `${org()}/spec-projects/${other.id}/phases`, { name: 'Elsewhere' })
    expect(phase.status).toBe(201)
    const make = (o: { trigger?: Record<string, unknown>; action?: Record<string, unknown>; restrictions?: Record<string, unknown> }) =>
      call(h.P.owner, 'POST', `${org()}/spec-projects/${p.id}/automations`, { name: 'Build it', trigger: { type: 'work_item_labeled', labels: ['build it'], ...o.trigger }, action: { ...BUILD, ...o.action }, restrictions: { ...RIGHTS, ...o.restrictions } })
    const wrong: Array<[Parameters<typeof make>[0], string]> = [
      [{ trigger: { labels: ['ok', 'Agent-Works'] } }, 'body.trigger.labels.1'],
      [{ trigger: { labels: [] } }, 'body.trigger.labels'],
      [{ trigger: { phaseId: phase.body.id ?? phase.body.phase?.id } }, 'body.trigger.phaseId'],
      [{ trigger: { specId: other.id } }, 'body.trigger.specId'],
      [{ trigger: { startedBy: { roles: ['owner'], people: [h.P.outsider.userId] } } }, 'body.trigger.startedBy.people.0'],
      [{ trigger: { startedBy: { roles: [], people: [] } } }, 'body.trigger.startedBy'],
      [{ trigger: { startedBy: { roles: ['owner'], people: [] } }, action: { useTriggerWorkItem: false } }, 'body.trigger.startedBy'],
      [{ action: { useTriggerWorkItem: false }, restrictions: { maxAtOnce: 2 } }, 'body.restrictions.maxAtOnce'],
      [{ restrictions: { maxCostUsdPerRun: 2, maxCostUsdPerDay: 1 } }, 'body.restrictions.maxCostUsdPerDay'],
      [{ restrictions: { hours: { from: '08:00', to: '18:00', timezone: 'Mars/Olympus' } } }, 'body.restrictions.hours.timezone'],
      [{ restrictions: { hours: { from: '08:00', to: '08:00', timezone: 'UTC' } } }, 'body.restrictions.hours.to'],
    ]
    for (const [body, path] of wrong) {
      const res = await make(body)
      expect([body, res.status, (res.body.error?.details as Array<{ path: string }> | undefined)?.[0]?.path]).toEqual([body, 400, path])
    }
    expect((await make({ restrictions: { maxCostUsdPerRun: 2, maxCostUsdPerDay: 2, maxAtOnce: 1, hours: { from: '22:00', to: '06:00', timezone: 'Asia/Kolkata' } } })).status).toBe(201)
  })
})

describe('a place in the line', () => {
  test('an open page of the item hears that it waits, although nothing of the item changed', async () => {
    const heard: string[] = []
    const listener = await h.w.t.db.listen('agents_at_work', (payload) => void heard.push(payload))
    try {
      const p = await project()
      await builder(p.id, { restrictions: { maxAtOnce: 1 } })
      const [first, second] = [await item(p.id), await item(p.id)]
      await setLabels(h.P.dana, first, ['build it'])
      await settle()
      heard.length = 0
      await setLabels(h.P.dana, second, ['build it'])
      await settle()
      expect(await startOf(second)).toMatchObject({ state: 'waiting', waitsFor: 'at_once' })
      for (let i = 0; i < 40 && !heard.includes(p.id); i++) await new Promise((r) => setTimeout(r, 50))
      // the project's id, and nothing of the item, the label or who put it on
      expect(new Set(heard)).toEqual(new Set([p.id]))
    } finally {
      await listener.unlisten()
    }
  })

  test('two at once: the others wait in their order and go on as each ends; what a day may cost holds too', async () => {
    const p = await project()
    const auto = await builder(p.id, { restrictions: { maxAtOnce: 2, maxCostUsdPerRun: 5, maxCostUsdPerDay: 12 } })
    const keys: string[] = []
    for (let i = 0; i < 4; i++) keys.push(await item(p.id))
    for (const key of keys) {
      await setLabels(h.P.ravi, key, ['build it'])
      await settle()
    }
    expect((await startOf(keys[2]!))).toMatchObject({ waitsFor: 'at_once', limit: { used: 2, max: 2 }, before: 0, roomAt: null })
    expect((await startOf(keys[3]!))?.before).toBe(1)
    // one run cost 4 and the other may cost 5: the 3 that are left of the day's 12 are too little for an item
    const [run] = await cloudRuns(keys[0]!)
    await h.event(await h.row(run!.id), { state: 'finished', spentUsd: 4 })
    await look()
    expect((await startOf(keys[2]!))).toMatchObject({ state: 'waiting', waitsFor: 'day_cost', limit: { used: 9, max: 12 } })
    // money is for those who may see a run's cost
    expect((await startOf(keys[2]!, h.P.viewer))?.limit).toBeNull()
    expect(await runsOf(auto)).toBe(2)
    // the owner lets more be spent: it starts without another label
    const raised = await call(h.P.owner, 'PATCH', `${org()}/automations/${auto}`, { restrictions: { ...RIGHTS, maxRunsPerDay: 100, maxAtOnce: 2, maxCostUsdPerRun: 5, maxCostUsdPerDay: 100 } })
    expect(raised.status).toBe(200)
    if (raised.body.automation.pendingRunAs) await call(h.P.dana, 'POST', `${org()}/automations/${auto}/run-as/accept`)
    await settle()
    expect((await startOf(keys[2]!))?.state).toBe('running')
    expect((await startOf(keys[3]!))).toMatchObject({ state: 'waiting', waitsFor: 'at_once', before: 0 })
  })

  test('the hours of the day: it waits for the hour and says when that is', async () => {
    const p = await project()
    const now = new Date(h.w.clock.now)
    const clock = (hours: number) => `${String((now.getUTCHours() + hours) % 24).padStart(2, '0')}:00`
    const auto = await builder(p.id, { restrictions: { hours: { from: clock(2), to: clock(4), timezone: 'UTC' } } })
    const key = await item(p.id)
    await setLabels(h.P.ravi, key, ['build it'])
    await settle()
    const start = await startOf(key)
    expect(start).toMatchObject({ state: 'waiting', waitsFor: 'hours', limit: null })
    expect(new Date(start!.roomAt!).toISOString().slice(11, 16)).toBe(clock(2))
    h.w.clock.now = new Date(start!.roomAt!).getTime() + 1000
    await settle()
    expect((await startOf(key))?.state).toBe('running')
    expect(await runsOf(auto)).toBe(1)
  })

  test('30 items at once: 30 lines, the limits hold, nothing is started twice', async () => {
    const p = await project()
    const auto = await builder(p.id, { restrictions: { maxAtOnce: 3, maxRunsPerDay: 100 } })
    const keys: string[] = []
    for (let i = 0; i < 30; i++) keys.push(await item(p.id, i % 10 === 9 ? { description: { purpose: 'x' } } : {}))
    const items = await Promise.all(keys.map(async (key) => ({ key, version: (await itemOf(key)).version })))
    const res = await call(h.P.ravi, 'PATCH', `${org()}/spec-projects/${p.id}/work-items/bulk`, { items, set: { labelsAdd: ['build it'] } })
    expect([res.status, res.body.changed]).toEqual([200, 30])
    await settle()
    const states = await history(auto)
    const count = (state: string) => states.filter((s) => s.state === state).length
    expect([states.length, count('running'), count('refused'), count('waiting')]).toEqual([30, 3, 3, 24])
    // each of the three that lack something got its own comment
    expect((await words(keys[9]!)).length + (await words(keys[19]!)).length + (await words(keys[29]!)).length).toBe(3)
    // every one of them is off its label or waits with it, and all start in the end
    for (let i = 0; i < 12 && (await history(auto)).some((s) => s.state === 'waiting' || s.state === 'running'); i++) {
      for (const key of keys) if ((await startOf(key))?.state === 'running') await h.event(await h.row((await cloudRuns(key))[0]!.id), { state: 'finished' })
      await look()
    }
    expect((await history(auto)).filter((s) => s.state === 'ended')).toHaveLength(27)
    expect(await runsOf(auto)).toBe(27)
    expect(await Promise.all(keys.map(labelsOf))).toEqual(keys.map(() => []))
  })

  test('turned off: nothing is recorded; what waits stays, says so, and goes on when it is turned on', async () => {
    const p = await project()
    const auto = await builder(p.id, { restrictions: { maxAtOnce: 1 } })
    const [first, second, third] = [await item(p.id), await item(p.id), await item(p.id)]
    await setLabels(h.P.ravi, first, ['build it'])
    await settle()
    await setLabels(h.P.ravi, second, ['build it'])
    await settle()
    expect((await call(h.P.owner, 'POST', `${org()}/automations/${auto}/disable`)).status).toBe(200)
    await setLabels(h.P.ravi, third, ['build it'])
    await settle()
    expect([(await startOf(second))?.waitsFor, await startOf(third)]).toEqual(['off', null])
    await endRun(first)
    expect((await startOf(second))?.state).toBe('waiting')
    expect((await call(h.P.owner, 'POST', `${org()}/automations/${auto}/enable`)).status).toBe(200)
    await settle()
    expect((await startOf(second))?.state).toBe('running')
    // the label that was put on while it was off did not wait: it is asked for by putting it on again
    expect(await startOf(third)).toBeNull()
  })

  test('the organisation paused its automations: the runs stop, the labels go, what waits goes on after it', async () => {
    const p = await project()
    const auto = await builder(p.id, { restrictions: { maxAtOnce: 1 } })
    const [first, second] = [await item(p.id), await item(p.id)]
    await setLabels(h.P.ravi, first, ['build it'])
    await settle()
    await setLabels(h.P.ravi, second, ['build it'])
    await settle()
    expect((await call(h.P.owner, 'POST', `${org()}/automations/pause`, {})).status).toBe(200)
    await settle()
    expect((await startOf(first))?.state).toBe('ended')
    expect(await labelsOf(first)).toEqual([])
    expect((await startOf(second))).toMatchObject({ state: 'waiting', waitsFor: 'org_paused' })
    expect((await call(h.P.owner, 'POST', `${org()}/automations/resume`, {})).status).toBe(200)
    await settle()
    expect((await startOf(second))?.state).toBe('running')
    expect(await runsOf(auto)).toBe(2)
  })
})

describe('what starts nothing, and what goes', () => {
  test('a copied project, and one whose automation is made after the labels: nothing starts by itself', async () => {
    const p = await project()
    const keys = [await item(p.id, { labels: ['build it'] }), await item(p.id, { labels: ['build it'] })]
    await settle()
    const auto = await builder(p.id)
    await settle()
    expect([await runsOf(auto), await Promise.all(keys.map((key) => startOf(key)))]).toEqual([0, [null, null]])
    const copied = await call(h.P.owner, 'POST', `${org()}/spec-projects/${p.id}/copy`, { name: 'Copy', key: `C${p.key.slice(1)}`, visibility: 'private', parts: ['labels', 'automations'] })
    expect([copied.status, copied.text.slice(0, 300)]).toEqual([201, expect.any(String)])
    await settle()
    const [{ n }] = (await h.w.t.admin`select count(*)::int as n from work_item_label_starts s join spec_projects q on q.id = s.project_id where q.id <> ${p.id} and q.name = 'Copy'`) as [{ n: number }]
    expect(n).toBe(0)
  })

  test('an automation that is not for building runs for the label as for any event, for whoever put it on', async () => {
    const p = await project()
    const made = await call(h.P.owner, 'POST', `${org()}/spec-projects/${p.id}/automations`, { name: 'Tell', trigger: { type: 'work_item_labeled', labels: ['urgent'] }, action: { type: 'agent_job', kind: 'refine', target: 'steering-tech' } })
    expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
    const key = await item(p.id)
    await setLabels(h.P.dana, key, ['Urgent'])
    await settle([specsActivityJobKind('automations'), EVENT_JOB])
    const runs = (await h.w.t.admin`select trigger_summary as s from automation_runs where automation_id = ${made.body.automation.id}`) as Array<{ s: Record<string, unknown> }>
    expect(runs.map((r) => [r.s.type, r.s.objectType])).toEqual([['work_item_labeled', 'work_item']])
    // its own job needs the agent of the project, which this world has not
    await h.w.t.admin`update jobs set status = 'done', finished_at = now() where kind = ${RUN_JOB} and status = 'queued'`
    // the label stays: only a build takes it off
    expect([await labelsOf(key), await startOf(key)]).toEqual([['Urgent'], null])
  })

  test('the automation or the item is deleted: its lines go; old ones that are over go after 90 days', async () => {
    const p = await project()
    const auto = await builder(p.id, { restrictions: { maxAtOnce: 1 } })
    const [first, second] = [await item(p.id), await item(p.id)]
    await setLabels(h.P.ravi, first, ['build it'])
    await settle()
    await endRun(first)
    await setLabels(h.P.ravi, first, ['build it'])
    await settle()
    await setLabels(h.P.ravi, second, ['build it'])
    await settle()
    expect((await history(auto)).map((s) => s.state)).toEqual(['ended', 'running', 'waiting'])
    await sweepLabelStarts(h.w.t.db, h.w.clock.now + 91 * DAY)
    expect((await history(auto)).map((s) => s.state)).toEqual(['running', 'waiting'])
    expect((await call(h.P.owner, 'DELETE', `${org()}/automations/${auto}`)).status).toBeLessThan(300)
    await settle()
    expect(await history(auto)).toEqual([])
    expect([await labelsOf(first), await startOf(second)]).toEqual([[], null])
  })
})

// last: the clock goes on by a day here, and the sessions of the people end
describe('the next day', () => {
  test('five a day: the sixth waits and says so, and starts on the next day by itself', async () => {
    const p = await project()
    const auto = await builder(p.id, { restrictions: { maxRunsPerDay: 5 } })
    const keys: string[] = []
    for (let i = 0; i < 6; i++) keys.push(await item(p.id, { title: `Item ${i + 1}` }))
    for (const key of keys) await setLabels(h.P.ravi, key, ['build it'])
    await settle()
    expect(await runsOf(auto)).toBe(5)
    const sixth = await startOf(keys[5]!)
    const tomorrow = new Date((Math.floor(h.w.clock.now / DAY) + 1) * DAY).toISOString()
    expect(sixth).toMatchObject({ state: 'waiting', waitsFor: 'day_items', limit: { used: 5, max: 5 }, roomAt: tomorrow, before: 0 })
    // it waits with its label on, and without a comment
    expect([await labelsOf(keys[5]!), await words(keys[5]!)]).toEqual([['build it'], []])
    for (const key of keys.slice(0, 5)) await endRun(key)
    expect(await runsOf(auto)).toBe(5)
    h.w.clock.now = new Date(tomorrow).getTime() + 60_000
    await settle()
    expect(await runsOf(auto)).toBe(6)
    // read as it is stored: nobody is signed in any more after a day
    expect((await history(auto)).at(-1)?.state).toBe('running')
  })
})
