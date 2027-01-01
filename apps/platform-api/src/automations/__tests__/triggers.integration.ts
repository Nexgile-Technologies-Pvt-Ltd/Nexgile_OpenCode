/**
 * SAG-04 M2 on PostgreSQL: the triggers. Schedules and once times through `automations.schedule` (a run at the due
 * time, the next weekday, a missed time run once, a stale job after an edit); the project events through SPC-01's
 * activity subscriber (`specs.activity.automations` → `automations.event`): documents created with their kinds, work
 * items created with spec and labels, status changes from and to, knowledge files and feedback (synthetic events);
 * document edits through the quiet period (`automations.debounce`); GitHub pushes as signed webhooks from OPS-01's fake
 * GitHub through PLT-05's `github.webhook` job and bus (`automations.push`), once per delivery; the loop guard; and what
 * a turned-off, paused or switched-off automation does.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 *
 * Jobs are claimed and run as the worker does (`runJobs`); a job due later is run with its payload at a chosen time
 * (`runAt`), since the queue claims by the database's clock.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type Db, type JobQueue } from '@nexgile/db'
import { CreateAutomationBody } from '@nexgile/platform-client'
import { startFakeGitHub, type FakeGitHub } from '../../../../../infra/dev/fake-github/server.ts'
import { githubConfigOf } from '../../../test/helpers/github.ts'
import { sign, testFixtures } from '../../../test/helpers/github-world.ts'
import { addMember, BASE, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { runWebhookJob, WEBHOOK_JOB } from '../../modules/git/github/webhooks.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { recordSpecsEvent, registerSpecsActivityJobs, specsActivityJobKind, type SpecsVerb } from '../../specs/activity.ts'
import type { SpecsRole } from '../../specs/authz.ts'
import { archiveProject, createProject, DEFAULT_SPECS_LIMITS, putMember, removeMember, restoreProject, type SpecsContext } from '../../specs/store.ts'
import { createSpecsFixture } from '../../specs/__tests__/fixtures.ts'
import { createWorkItemsFixture } from '../../specs/work-items/__tests__/fixtures.ts'
import { AUTOMATIONS_ACCESS_SUBSCRIBER, startAutomationAccessPauses } from '../access.ts'
import { nextRunTime } from '../rules.ts'
import { automationsEnvOf } from '../routes.ts'
import { createAutomation } from '../service.ts'
import { onAutomationActivity } from '../triggers/activity.ts'
import { pushesFor } from '../triggers/code-push.ts'
import { releaseBranchSwitches } from '../../specs/release-fixes/index.ts'
import { registerAutomationJobs, startAutomationTriggers } from '../triggers/index.ts'
import { DEBOUNCE_JOB, EVENT_JOB, PUSH_JOB, SCHEDULE_JOB } from '../triggers/queue.ts'

setDefaultTimeout(60_000)

let gh: FakeGitHub
let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
let registry: JobRegistry
let queue: JobQueue
let stopTriggers: () => void = () => undefined
let stopAccess: () => void = () => undefined
const P = {} as Record<'owner' | 'admin' | 'editor' | 'editor2' | 'viewer', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
let keys = 0
const ACTIVITY_JOB = specsActivityJobKind('automations')
const SHA = (n: number) => n.toString(16).padStart(40, 'a')

// ---- helpers ----

const org = () => `/api/v1/orgs/${A}`
const call = (who: Person | null, method: string, path: string, body?: unknown) => w.call(who, method, path, body)

async function project(): Promise<{ id: string; key: string }> {
  const key = `TR${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  const id = await w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Triggers ${key}`, key, description: 'SAG-04 M2', visibility: 'private' })
      const roles: Array<[keyof typeof P, SpecsRole]> = [
        ['editor', 'editor'],
        ['editor2', 'editor'],
        ['viewer', 'viewer'],
      ]
      for (const [k, role] of roles) await putMember(tx, sctx, actor, p.id, P[k].userId, role)
      return p.id
    },
    { userId: P.owner.userId },
  )
  return { id, key }
}

/** A job on the project's own steering document: whatever fires it, it has its work. */
const JOB = { type: 'agent_job', kind: 'refine', target: 'steering-tech' }

async function automation(projectId: string, trigger: Record<string, unknown>, over: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const a = await call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/automations`, { name: `On ${String(trigger.type)}`, trigger, action: JOB, ...over })
  if (a.status !== 201) throw new Error(`create answered ${a.status} ${a.text}`)
  return a.body.automation
}

function jobContext(kind: string, job: { id: string; orgId: string | null; attempt: number; maxAttempts: number }, at: number, db: Db = w.t.db): JobContext {
  return { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db, queue, now: () => new Date(at) }
}

/** A database whose every use throws: a job handed it fails as a broken automation would. */
const BROKEN_DB = new Proxy({} as Db, {
  get() {
    throw new Error('the database is not reachable (test)')
  },
})

/** Claims the due jobs of `kind` and runs them as the worker does, at the world's time; each run's error, or null. */
async function runJobs(kind: string): Promise<Array<Error | null>> {
  const def = registry.get(kind)
  if (!def) throw new Error(`${kind} is not registered`)
  const out: Array<Error | null> = []
  for (const job of await queue.claim('auto-worker', [kind], 100, 60)) {
    try {
      await def.handler(job.payload, jobContext(kind, job, w.clock.now))
      await queue.complete(job.id, 'auto-worker')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'auto-worker', err)
      out.push(err as Error)
    }
  }
  return out
}

/** The queued jobs of `kind` for an automation (payload and due time). */
async function jobsOf(kind: string, automationId: string): Promise<Array<{ id: string; orgId: string; payload: Record<string, any>; runAt: Date }>> {
  return (await w.t.admin`
    select id, org_id as "orgId", payload, run_at as "runAt" from jobs where kind = ${kind} and status = 'queued' and payload->>'automationId' = ${automationId}
    order by run_at, id`) as Array<{ id: string; orgId: string; payload: Record<string, any>; runAt: Date }>
}

/** Runs one queued job of `kind` for the automation, due later, at `at` (as the worker would then); marks it done. */
async function runAt(kind: string, automationId: string, at: number): Promise<void> {
  const [job] = await jobsOf(kind, automationId)
  if (!job) throw new Error(`no queued ${kind} job for ${automationId}`)
  await registry.get(kind)!.handler(job.payload, jobContext(kind, { id: job.id, orgId: job.orgId, attempt: 1, maxAttempts: 5 }, at))
  await w.t.admin`update jobs set status = 'done', finished_at = now() where id = ${job.id}`
}

/** Runs, in order, every queued job of `kind` for the automation due by `until`, each at its own due time. */
async function runDue(kind: string, automationId: string, until: number): Promise<number> {
  let n = 0
  for (;;) {
    const [job] = await jobsOf(kind, automationId)
    if (!job || job.runAt.getTime() > until) return n
    await runAt(kind, automationId, job.runAt.getTime())
    n++
  }
}

const runsOf = async (automationId: string) =>
  (await w.t.admin`
    select status, skipped_reason as "skippedReason", trigger_summary as "summary", chain_depth as "chainDepth" from automation_runs
    where automation_id = ${automationId} order by created_at, id`) as Array<{ status: string; skippedReason: string | null; summary: Record<string, any>; chainDepth: number }>

/** A synthetic activity row of the project, as SPC-01 records it, with its subscriber job. */
async function activity<V extends SpecsVerb>(projectId: string, verb: V, objectType: string, objectId: string, data: Record<string, unknown>, opts: { sourceRef?: string; chainDepth?: number } = {}): Promise<string> {
  const row = await w.t.db.withOrg(A, (tx) =>
    recordSpecsEvent(tx, sctx, {
      projectId,
      verb,
      objectType,
      objectId,
      source: opts.sourceRef ? 'automation' : 'person',
      actorUserId: P.editor.userId,
      ...(opts.sourceRef ? { sourceRef: opts.sourceRef } : {}),
      ...(opts.chainDepth !== undefined ? { chainDepth: opts.chainDepth } : {}),
      data: data as never,
    }),
  )
  return row.id
}

/** The activity subscriber's jobs, then the event jobs they enqueued. */
async function deliver(): Promise<void> {
  expect((await runJobs(ACTIVITY_JOB)).filter(Boolean)).toEqual([])
  expect((await runJobs(EVENT_JOB)).filter(Boolean)).toEqual([])
}

async function setFlag(key: string, on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    key,
    (before) => {
      const { denyOrgs, enabled: _enabled, ...rest } = before ?? { enabled: true }
      const deny = (denyOrgs ?? []).filter((id) => id !== A)
      if (!on) deny.push(A)
      return { ...rest, enabled: true, ...(deny.length > 0 ? { denyOrgs: deny } : {}) }
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `SAG-04 test: ${key} ${on ? 'on' : 'off'}` },
  )
  await w.deps.flags.refresh()
}

/** A GitHub repository of A (its own installation) connected to the project; its GitHub ids for the deliveries. */
async function repository(projectId: string, defaultBranch = 'main'): Promise<{ id: string; installation: number; external: number; fullName: string }> {
  const k = (Date.now() % 1_000_000) * 100 + ++keys
  const inst = Bun.randomUUIDv7()
  const id = Bun.randomUUIDv7()
  const at = new Date(w.clock.now)
  const fullName = `auto-${k}/repo`
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${A}, 'github', ${String(41_000_000 + k)}, ${`auto-${k}`}, 'organization', 'selected', ${at}, ${at})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${A}, ${inst}, 'github', ${String(42_000_000 + k)}, ${fullName}, ${defaultBranch}, true, ${`http://127.0.0.1:4110/${fullName}`}, ${`http://127.0.0.1:4110/${fullName}.git`}, ${at})`
  await w.t.admin`
    insert into spec_project_repositories (id, org_id, project_id, git_repository_id, created_at)
    values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${id}, ${at})`
  return { id, installation: 41_000_000 + k, external: 42_000_000 + k, fullName }
}

type Repo = Awaited<ReturnType<typeof repository>>

/** A signed `push` delivery to the webhook route, then the `github.webhook` job that publishes it on the bus. */
async function push(repo: Repo, deliveryId: string, ref: string, after: string, extra: Record<string, unknown> = {}): Promise<void> {
  const body = JSON.stringify({
    ref,
    before: SHA(0),
    after,
    installation: { id: repo.installation },
    repository: { id: repo.external, full_name: repo.fullName, private: true, default_branch: 'main' },
    ...extra,
  })
  const res = await w.fetch(`${BASE}/api/v1/webhooks/github`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-github-event': 'push', 'x-github-delivery': deliveryId, 'x-hub-signature-256': sign(gh.webhookSecret, body), 'user-agent': 'GitHub-Hookshot/test' },
    body,
  })
  await res.body?.cancel()
  expect(res.status).toBeLessThan(300)
  expect((await runJobs(WEBHOOK_JOB)).filter(Boolean)).toEqual([])
}

beforeAll(async () => {
  gh = await startFakeGitHub({ port: 0, fixtures: testFixtures(), lazyRepos: true })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  c = await twoOrgs(w, 'trig')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.editor2 = await w.signIn(uniqueEmail('trig-editor2'))
  await addMember(w, A, P.editor2, 'editor')
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
  registry = new JobRegistry()
  queue = createJobQueue(w.t.db)
  stopTriggers = startAutomationTriggers({ db: w.t.db, logger: log.logger, bus: w.deps.git.bus, releaseBranches: releaseBranchSwitches(w.deps) })
  stopAccess = startAutomationAccessPauses({ db: w.t.db, logger: log.logger, env: () => automationsEnvOf(w.deps) })
  // as main.ts registers them for the worker role
  registry.register(WEBHOOK_JOB, { samplePayload: { provider: 'github', deliveryId: 'd' }, maxAttempts: 3, handler: (payload, ctx) => runWebhookJob(w.deps.git, payload, ctx) })
  registerSpecsActivityJobs(registry)
  registerAutomationJobs(registry, () => automationsEnvOf(w.deps))
}, 120_000)

afterAll(async () => {
  stopTriggers()
  stopAccess()
  await gh?.stop()
  await w?.close()
})

// ---- schedules ----

describe('schedule and once', () => {
  test('a weekday schedule: one job at the next time; it runs once, then waits for the next weekday; an old job does nothing', async () => {
    const p = await project()
    const trigger = { type: 'schedule', cron: '0 9 * * 1-5', timezone: 'Asia/Kolkata' }
    const auto = await automation(p.id, trigger)
    const due = new Date(auto.nextRunAt)
    const [job] = await jobsOf(SCHEDULE_JOB, auto.id)
    expect([job!.runAt.toISOString(), job!.payload]).toEqual([due.toISOString(), { automationId: auto.id, dueAt: due.toISOString() }])
    // a weekday at 09:00 in Kolkata (03:30 UTC), never Saturday or Sunday
    expect([due.getUTCHours(), due.getUTCMinutes()]).toEqual([3, 30])
    expect(new Date(due.getTime() + 5.5 * 3_600_000).getUTCDay()).toBeOneOf([1, 2, 3, 4, 5])

    await runAt(SCHEDULE_JOB, auto.id, due.getTime() + 2_000)
    const runs = await runsOf(auto.id)
    expect(runs.map((r) => [r.status, r.summary])).toEqual([['queued', { type: 'schedule', dueAt: due.toISOString() }]])
    const next = nextRunTime(trigger as never, due)!
    const view = (await call(P.viewer, 'GET', `${org()}/automations/${auto.id}`)).body.automation
    expect(view.nextRunAt).toBe(next.toISOString())
    expect((await jobsOf(SCHEDULE_JOB, auto.id)).map((j) => j.payload.dueAt)).toEqual([next.toISOString()])
    expect(new Date(next.getTime() + 5.5 * 3_600_000).getUTCDay()).toBeOneOf([1, 2, 3, 4, 5])

    // the old time's job again (a crash after the run): nothing more
    await registry.get(SCHEDULE_JOB)!.handler({ automationId: auto.id, dueAt: due.toISOString() }, jobContext(SCHEDULE_JOB, { id: 'x', orgId: A, attempt: 2, maxAttempts: 5 }, due.getTime() + 60_000))
    expect(await runsOf(auto.id)).toHaveLength(1)
  })

  test('a time missed for three days runs once when its job is taken; the next time is counted from then', async () => {
    const p = await project()
    const trigger = { type: 'schedule', cron: '*/30 * * * *', timezone: 'UTC' }
    const auto = await automation(p.id, trigger)
    const due = new Date(auto.nextRunAt)
    const late = due.getTime() + 3 * 86_400_000 + 7 * 60_000
    await runAt(SCHEDULE_JOB, auto.id, late)
    expect((await runsOf(auto.id)).map((r) => r.status)).toEqual(['queued'])
    const next = nextRunTime(trigger as never, new Date(late))!
    expect((await jobsOf(SCHEDULE_JOB, auto.id)).map((j) => j.payload.dueAt)).toEqual([next.toISOString()])
  })

  test('an edit of the time, turning off and pausing leave the old job stale; turning on again enqueues the time', async () => {
    const p = await project()
    const auto = await automation(p.id, { type: 'schedule', cron: '0 9 * * *', timezone: 'UTC' })
    const first = new Date(auto.nextRunAt)
    w.clock.now += 1000
    const edited = (await call(P.editor, 'PATCH', `${org()}/automations/${auto.id}`, { trigger: { type: 'schedule', cron: '0 10 * * *', timezone: 'UTC' } })).body.automation
    expect(new Date(edited.nextRunAt).getUTCHours()).toBe(10)
    const queued = (await jobsOf(SCHEDULE_JOB, auto.id)).map((j) => j.payload.dueAt)
    expect(queued).toContain(edited.nextRunAt)
    // the 09:00 job: stale
    await registry.get(SCHEDULE_JOB)!.handler({ automationId: auto.id, dueAt: first.toISOString() }, jobContext(SCHEDULE_JOB, { id: 'x', orgId: A, attempt: 1, maxAttempts: 5 }, first.getTime()))
    expect(await runsOf(auto.id)).toEqual([])
    // off: the 10:00 job is stale too
    w.clock.now += 1000
    expect((await call(P.editor, 'POST', `${org()}/automations/${auto.id}/disable`)).status).toBe(200)
    // by its own time, not as the first in the queue: from 09:00 to 10:00 UTC the 09:00 job is tomorrow's and comes second
    await registry.get(SCHEDULE_JOB)!.handler({ automationId: auto.id, dueAt: edited.nextRunAt }, jobContext(SCHEDULE_JOB, { id: 'y', orgId: A, attempt: 1, maxAttempts: 5 }, new Date(edited.nextRunAt).getTime()))
    expect(await runsOf(auto.id)).toEqual([])
    w.clock.now += 1000
    const on = (await call(P.editor, 'POST', `${org()}/automations/${auto.id}/enable`)).body.automation
    expect((await jobsOf(SCHEDULE_JOB, auto.id)).map((j) => j.payload.dueAt)).toContain(on.nextRunAt)
  })

  test('a once time runs once and then waits for nothing', async () => {
    const p = await project()
    const at = new Date(w.clock.now + 3_600_000)
    const auto = await automation(p.id, { type: 'once', runAt: at.toISOString() })
    expect(auto.nextRunAt).toBe(at.toISOString())
    await runAt(SCHEDULE_JOB, auto.id, at.getTime() + 1000)
    expect((await runsOf(auto.id)).map((r) => [r.status, r.summary.type])).toEqual([['queued', 'once']])
    expect((await call(P.viewer, 'GET', `${org()}/automations/${auto.id}`)).body.automation.nextRunAt).toBeNull()
    expect(await jobsOf(SCHEDULE_JOB, auto.id)).toEqual([])
  })

  test('the organisation paused: the time is skipped org_paused and the next one is still kept', async () => {
    const p = await project()
    const auto = await automation(p.id, { type: 'schedule', cron: '15 * * * *', timezone: 'UTC' })
    expect((await call(P.admin, 'POST', `${org()}/automations/pause`)).status).toBe(200)
    try {
      const due = new Date(auto.nextRunAt)
      await runAt(SCHEDULE_JOB, auto.id, due.getTime())
      expect((await runsOf(auto.id)).map((r) => r.skippedReason)).toEqual(['org_paused'])
      expect(await jobsOf(SCHEDULE_JOB, auto.id)).toHaveLength(1)
    } finally {
      await call(P.admin, 'POST', `${org()}/automations/resume`)
    }
  })
})

// ---- project events ----

describe('project events', () => {
  test('a work item status change: ready to in_progress runs; ready to blocked does not; the subscriber twice starts one run', async () => {
    const p = await project()
    const auto = await automation(p.id, { type: 'work_item_status', from: ['ready'], to: ['in_progress'] })
    const item = Bun.randomUUIDv7()
    const moved = await activity(p.id, 'specs.work_item.updated', 'work_item', item, { item: `${p.key}-1`, fields: ['status'], statusFrom: 'ready', statusTo: 'in_progress' })
    await activity(p.id, 'specs.work_item.updated', 'work_item', item, { item: `${p.key}-1`, fields: ['status'], statusFrom: 'ready', statusTo: 'blocked' })
    await activity(p.id, 'specs.work_item.updated', 'work_item', item, { item: `${p.key}-1`, fields: ['title'] })
    await deliver()
    const runs = await runsOf(auto.id)
    expect(runs.map((r) => [r.status, r.summary])).toEqual([
      ['queued', { type: 'work_item_status', activityId: moved, verb: 'specs.work_item.updated', objectType: 'work_item', objectId: item, statusFrom: 'ready', statusTo: 'in_progress' }],
    ])
    // the subscriber's handler again (a crash after it enqueued): no second run
    const [row] = (await w.t.admin`select id::text as id, project_id as "projectId", verb, object_type as "objectType", object_id as "objectId", source, source_ref as "sourceRef", chain_depth as "chainDepth", actor_user_id as "actorUserId", data, at from spec_activity where id = ${moved}::bigint`) as Array<Record<string, any>>
    expect(await onAutomationActivity(w.t.db, { ...row!, orgId: A } as never)).toBe(1)
    await runJobs(EVENT_JOB)
    expect(await runsOf(auto.id)).toHaveLength(1)
  })

  test('a new spec starts the automations whose kinds it creates; a work item made for a spec with a label', async () => {
    const p = await project()
    const tasks = await automation(p.id, { type: 'document_created', kinds: ['tasks'] })
    const bugfix = await automation(p.id, { type: 'document_created', kinds: ['bugfix'] })
    const any = await automation(p.id, { type: 'document_created' })
    const spec = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/specs`, { name: 'Login flow', type: 'feature', description: 'Sign in' })
    expect(spec.status).toBe(201)
    const specId = spec.body.id as string
    const labelled = await automation(p.id, { type: 'work_item_created', specId, labels: ['Urgent'] })
    const other = await automation(p.id, { type: 'work_item_created', labels: ['later'] })
    const made = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/work-items`, { title: 'Wire the button', specId, labels: ['urgent'] })
    expect(made.status).toBe(201)
    await deliver()
    expect([(await runsOf(tasks.id)).length, (await runsOf(bugfix.id)).length, (await runsOf(any.id)).length]).toEqual([1, 0, 1])
    expect((await runsOf(tasks.id))[0]!.summary).toMatchObject({ type: 'document_created', verb: 'specs.spec.created', objectId: specId })
    expect([(await runsOf(labelled.id)).length, (await runsOf(other.id)).length]).toEqual([1, 0])
  })

  test('a knowledge file (its first version only) and a feedback item (its theme) start their automations', async () => {
    const p = await project()
    const files = await automation(p.id, { type: 'knowledge_file_added' })
    const feedback = await automation(p.id, { type: 'feedback_created' })
    const themed = await automation(p.id, { type: 'feedback_created', themeId: Bun.randomUUIDv7() }).catch((e: Error) => e)
    // a theme of another project is refused when saved (M1); a feedback trigger without a theme matches every item
    expect(themed).toBeInstanceOf(Error)
    const file = Bun.randomUUIDv7()
    await activity(p.id, 'specs.knowledge.file_added', 'knowledge_file', file, { project_id: p.id, version: 1, kind: 'file', size_bytes: 10, content_type: 'application/pdf' })
    await activity(p.id, 'specs.knowledge.file_added', 'knowledge_file', file, { project_id: p.id, version: 2, kind: 'file', size_bytes: 12, content_type: 'application/pdf' })
    const fb = Bun.randomUUIDv7()
    await activity(p.id, 'specs.feedback.created', 'feedback_item', fb, { itemId: fb, projectId: p.id, source: 'web_form' })
    await deliver()
    expect((await runsOf(files.id)).map((r) => r.summary.objectId)).toEqual([file])
    expect((await runsOf(feedback.id)).map((r) => r.summary.objectId)).toEqual([fb])
  })

  test('TRC-2: a new version of a knowledge file starts its automations once, and those for an added file not at all', async () => {
    const p = await project()
    const changed = await automation(p.id, { type: 'knowledge_file_changed' })
    const added = await automation(p.id, { type: 'knowledge_file_added' })
    const file = Bun.randomUUIDv7()
    await activity(p.id, 'specs.knowledge.file_added', 'knowledge_file', file, { project_id: p.id, version: 2, kind: 'file', size_bytes: 12, content_type: 'application/pdf' })
    await deliver()
    // uploaded, but not read yet
    expect(await runsOf(changed.id)).toEqual([])
    await activity(p.id, 'specs.knowledge.file_changed', 'knowledge_file', file, { project_id: p.id, version: 2, kind: 'file', content_type: 'application/pdf' })
    await deliver()
    await deliver()
    expect((await runsOf(changed.id)).map((r) => r.summary)).toEqual([expect.objectContaining({ type: 'knowledge_file_changed', verb: 'specs.knowledge.file_changed', objectType: 'knowledge_file', objectId: file })])
    expect(await runsOf(added.id)).toEqual([])
  })

  test('the loop guard: an event the automation made itself, or a chain 3 deep, is skipped loop_guard; depth 2 runs', async () => {
    const p = await project()
    const auto = await automation(p.id, { type: 'work_item_status', to: ['done'] })
    const item = Bun.randomUUIDv7()
    const data = { item: `${p.key}-2`, fields: ['status'], statusFrom: 'in_review', statusTo: 'done' }
    await activity(p.id, 'specs.work_item.updated', 'work_item', item, data, { sourceRef: `automation:${auto.id}`, chainDepth: 1 })
    await activity(p.id, 'specs.work_item.updated', 'work_item', item, data, { sourceRef: `automation:${Bun.randomUUIDv7()}`, chainDepth: 3 })
    await activity(p.id, 'specs.work_item.updated', 'work_item', item, data, { sourceRef: `automation:${Bun.randomUUIDv7()}`, chainDepth: 2 })
    await deliver()
    expect((await runsOf(auto.id)).map((r) => [r.status, r.skippedReason, r.chainDepth])).toEqual([
      ['skipped', 'loop_guard', 1],
      ['skipped', 'loop_guard', 3],
      ['queued', null, 2],
    ])
  })

  test('turned off and paused automations get no job; the kill switch skips feature_disabled', async () => {
    const p = await project()
    const off = await automation(p.id, { type: 'knowledge_file_added' }, { enabled: false })
    const on = await automation(p.id, { type: 'knowledge_file_added' })
    await w.t.admin`update automations set paused_reason = 'failing' where id = ${(await automation(p.id, { type: 'knowledge_file_added' })).id}`
    await setFlag('specs.automations', false)
    try {
      await activity(p.id, 'specs.knowledge.file_added', 'knowledge_file', Bun.randomUUIDv7(), { project_id: p.id, version: 1, kind: 'note', size_bytes: 1, content_type: 'text/markdown' })
      await deliver()
    } finally {
      await setFlag('specs.automations', true)
    }
    expect(await runsOf(off.id)).toEqual([])
    expect((await runsOf(on.id)).map((r) => r.skippedReason)).toEqual(['feature_disabled'])
    const paused = (await w.t.admin`select id from automations where project_id = ${p.id} and paused_reason = 'failing'`) as Array<{ id: string }>
    expect(await runsOf(paused[0]!.id)).toEqual([])
  })
})

// ---- an archived project ----

describe('a project that rests: archived, or read only (part of #2231)', () => {
  const actor = () => ({ userId: P.owner.userId, source: 'person' as const })
  const archive = (id: string) => w.t.db.withOrg(A, (tx) => archiveProject(tx, sctx, actor(), id), { userId: P.owner.userId })
  const restore = (id: string) => w.t.db.withOrg(A, (tx) => restoreProject(tx, sctx, actor(), id), { userId: P.owner.userId })
  const view = async (id: string) => (await call(P.owner, 'GET', `${org()}/automations/${id}`)).body.automation
  const told = async (id: string) => (await w.t.admin`select type from notifications where payload->>'automationId' = ${id}`).length

  test('at its time nothing runs, nothing is paused and nobody is told that somebody lost access; after a restore it goes on at its next time', async () => {
    const p = await project()
    const trigger = { type: 'schedule', cron: '0 9 * * *', timezone: 'UTC' }
    const auto = await automation(p.id, trigger)
    const first = new Date(auto.nextRunAt)
    await archive(p.id)
    await runAt(SCHEDULE_JOB, auto.id, first.getTime() + 2_000)
    const second = nextRunTime(trigger as never, first)!
    await runAt(SCHEDULE_JOB, auto.id, second.getTime() + 2_000)
    expect(await runsOf(auto.id)).toEqual([])
    await restore(p.id)
    const third = nextRunTime(trigger as never, second)!
    const back = await view(auto.id)
    expect([back.state, back.pausedReason, back.nextRunAt, back.lastRun]).toEqual(['active', null, third.toISOString(), null])
    await runAt(SCHEDULE_JOB, auto.id, third.getTime() + 2_000)
    expect((await runsOf(auto.id)).map((r) => [r.status, r.skippedReason])).toEqual([['queued', null]])
    expect(await told(auto.id)).toBe(0)
  })

  test('what happened a moment before it was archived, and a push after it, start nothing, also not after a restore', async () => {
    const p = await project()
    const repo = await repository(p.id)
    const onFiles = await automation(p.id, { type: 'knowledge_file_added' })
    const onEdits = await automation(p.id, { type: 'document_edited', quietMinutes: 15 })
    const onPush = await automation(p.id, { type: 'code_push', repositoryId: repo.id })
    const spec = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/specs`, { name: 'Goes', type: 'feature' })
    const file = (n: number) => activity(p.id, 'specs.knowledge.file_added', 'knowledge_file', Bun.randomUUIDv7(), { project_id: p.id, version: 1, kind: 'file', size_bytes: n, content_type: 'application/pdf' })
    await file(1)
    await activity(p.id, 'specs.document.changed', 'spec_document', spec.body.documents[0].id, { project_id: p.id, revision: 2, size_bytes: 10, previous_size_bytes: 9 })
    await push(repo, Bun.randomUUIDv7(), 'refs/heads/main', SHA(7_001))
    // the jobs of the file, of the edit and of the push wait when the project goes; another file's event was not looked at yet
    expect((await runJobs(ACTIVITY_JOB)).filter(Boolean)).toEqual([])
    for (const [kind, auto] of [[EVENT_JOB, onFiles], [DEBOUNCE_JOB, onEdits], [PUSH_JOB, onPush]] as const) expect(await jobsOf(kind, auto.id)).toHaveLength(1)
    await file(2)
    await archive(p.id)
    await deliver()
    expect(await runDue(DEBOUNCE_JOB, onEdits.id, w.clock.now + 86_400_000)).toBe(1)
    await push(repo, Bun.randomUUIDv7(), 'refs/heads/main', SHA(7_002))
    expect((await runJobs(PUSH_JOB)).filter(Boolean)).toEqual([])
    await restore(p.id)
    await deliver()
    expect((await runJobs(PUSH_JOB)).filter(Boolean)).toEqual([])
    for (const auto of [onFiles, onEdits, onPush]) {
      expect(await runsOf(auto.id)).toEqual([])
      const back = await view(auto.id)
      expect([back.state, back.pausedReason, await told(auto.id)]).toEqual(['active', null, 0])
    }
    await push(repo, Bun.randomUUIDv7(), 'refs/heads/main', SHA(7_003))
    expect((await runJobs(PUSH_JOB)).filter(Boolean)).toEqual([])
    expect((await runsOf(onPush.id)).map((r) => [r.status, r.summary.commit])).toEqual([['queued', SHA(7_003)]])
  })

  test('a project whose system was switched off is read only: its automations rest too, say so, and go on when it is opened again (RPL-9)', async () => {
    const p = await project()
    const repo = await repository(p.id)
    const trigger = { type: 'schedule', cron: '0 9 * * *', timezone: 'UTC' }
    const daily = await automation(p.id, trigger)
    const onPush = await automation(p.id, { type: 'code_push', repositoryId: repo.id })
    const [plan, closing] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await w.t.admin`insert into parity_plans (id, org_id, project_id, name, old_project_name) values (${plan}, ${A}, ${p.id}, 'The old shop', 'Shop')`
    await w.t.admin`insert into parity_closings (id, org_id, project_id, plan_id, read_only_project_id, switched_off_on, closed_at) values (${closing}, ${A}, ${p.id}, ${plan}, ${p.id}, '2026-12-01', now())`
    const shown = await view(daily.id)
    expect([shown.state, shown.pausedReason]).toEqual(['project_read_only', null])
    const first = new Date(daily.nextRunAt)
    await runAt(SCHEDULE_JOB, daily.id, first.getTime() + 2_000)
    await push(repo, Bun.randomUUIDv7(), 'refs/heads/main', SHA(7_101))
    expect((await runJobs(PUSH_JOB)).filter(Boolean)).toEqual([])
    for (const auto of [daily, onPush]) expect([await runsOf(auto.id), await told(auto.id)]).toEqual([[], 0])
    await w.t.admin`delete from parity_closings where id = ${closing}`
    const second = nextRunTime(trigger as never, first)!
    const back = await view(daily.id)
    expect([back.state, back.nextRunAt]).toEqual(['active', second.toISOString()])
    await runAt(SCHEDULE_JOB, daily.id, second.getTime() + 2_000)
    expect((await runsOf(daily.id)).map((r) => r.status)).toEqual(['queued'])
  })
})

// ---- generated work items ----

describe('the run-as person loses the project (AUTO-1)', () => {
  test('removed from the project: its activity job pauses the automations they run there and tells who can go on; others stay on; a second delivery does nothing', async () => {
    const p = await project()
    const elsewhere = await project()
    const trigger = { type: 'schedule', cron: '0 9 * * *', timezone: 'UTC' }
    const theirs = await automation(p.id, trigger)
    const kept = await automation(elsewhere.id, trigger)
    const made = await call(P.editor2, 'POST', `${org()}/spec-projects/${p.id}/automations`, { name: 'Not theirs', trigger, action: JOB })
    expect(made.status).toBe(201)
    const other = made.body.automation
    await w.t.db.withOrg(A, (tx) => removeMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, P.editor.userId), { userId: P.owner.userId })
    const kind = specsActivityJobKind(AUTOMATIONS_ACCESS_SUBSCRIBER)
    expect(await runJobs(kind)).toEqual([null])
    const view = async (id: string) => (await call(P.owner, 'GET', `${org()}/automations/${id}`)).body.automation
    const paused = await view(theirs.id)
    expect([paused.state, paused.pausedReason, paused.nextRunAt, paused.lastRun]).toEqual(['paused', 'run_as_no_access', null, null])
    expect([(await view(kept.id)).state, (await view(other.id)).state]).toEqual(['active', 'active'])
    const told = (await w.t.admin`select user_id as "userId" from notifications where type = 'automations.paused' and payload->>'automationId' = ${theirs.id} order by user_id`) as Array<{ userId: string }>
    // not the person who was removed: the project is closed to them, and the notice would lead them to no page
    expect(told.map((r) => r.userId)).toEqual([P.owner.userId])
    // the same job again (a retry after a crash): already paused, nobody is told twice
    const [done] = (await w.t.admin`select id, org_id as "orgId", payload from jobs where kind = ${kind} and org_id = ${A} and status = 'done' order by created_at desc limit 1`) as Array<{ id: string; orgId: string; payload: Record<string, unknown> }>
    await registry.get(kind)!.handler(done!.payload, jobContext(kind, { id: done!.id, orgId: done!.orgId, attempt: 2, maxAttempts: 5 }, w.clock.now))
    expect(((await w.t.admin`select count(*)::int as n from notifications where type = 'automations.paused' and payload->>'automationId' = ${theirs.id}`) as Array<{ n: number }>)[0]!.n).toBe(1)
  })
})

describe('generated work items', () => {
  test("SPC-10's generation of five items starts one run per item; a failing run job leaves the items and its retry runs", async () => {
    const f = await createSpecsFixture(w.t.db)
    const owner = f.people.owner
    const env = { ...automationsEnvOf(w.deps), log: log.logger }
    const body = CreateAutomationBody.parse({ name: 'Each new item', trigger: { type: 'work_item_created' }, action: JOB })
    const auto = await w.t.db.withOrg(f.orgA.id, (tx) => createAutomation(tx, env, owner.userId, f.project.id, body), { userId: owner.userId })
    const made = await createWorkItemsFixture(w.t.db, f)
    expect((await runJobs(ACTIVITY_JOB)).filter(Boolean)).toEqual([])
    const jobs = await jobsOf(EVENT_JOB, auto.id)
    expect(jobs).toHaveLength(5)
    // every run job fails once, as a broken automation would: the items stay, and nothing ran
    for (const job of jobs) {
      const failed = await registry
        .get(EVENT_JOB)!
        .handler(job.payload, jobContext(EVENT_JOB, { id: job.id, orgId: f.orgA.id, attempt: 1, maxAttempts: 5 }, w.clock.now, BROKEN_DB))
        .then(() => null, (err: Error) => err)
      expect(failed?.message).toContain('not reachable')
    }
    const items = (await w.t.admin`select count(*)::int as n from work_items where org_id = ${f.orgA.id} and spec_id = ${f.spec.id}`) as Array<{ n: number }>
    expect(items[0]!.n).toBe(made.keys.length)
    expect(await runsOf(auto.id)).toEqual([])
    // the retries: one run per item, each naming its item
    for (let i = 0; i < 5; i++) await runAt(EVENT_JOB, auto.id, w.clock.now)
    const runs = await runsOf(auto.id)
    expect(runs.map((r) => r.status)).toEqual(['queued', 'queued', 'queued', 'queued', 'queued'])
    expect(new Set(runs.map((r) => r.summary.objectId))).toEqual(new Set(made.keys.map((k) => made.items[k]!.id)))
  })
})

// ---- document edits ----

describe('document edits and the quiet period', () => {
  test('20 edits over 5 minutes: one run when the quiet period after the last ends; an edit within the hour after it runs when the hour ends', async () => {
    const p = await project()
    const spec = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/specs`, { name: 'Quiet', type: 'feature' })
    expect(spec.status).toBe(201)
    const documentId = spec.body.documents[0].id as string
    const auto = await automation(p.id, { type: 'document_edited', quietMinutes: 10 })
    await deliver()
    const t0 = Math.ceil(w.clock.now / 60_000) * 60_000 + 60_000
    const edit = async (at: number) => {
      const id = await activity(p.id, 'specs.document.changed', 'spec_document', documentId, { project_id: p.id, revision: 2, size_bytes: 10, previous_size_bytes: 9 })
      await w.t.admin`update spec_activity set at = ${new Date(at)} where id = ${id}::bigint`
    }
    for (let i = 0; i < 20; i++) await edit(t0 + i * 15_000)
    expect((await runJobs(ACTIVITY_JOB)).filter(Boolean)).toEqual([])
    const last = t0 + 19 * 15_000
    // the job of the minute in which the last quiet period ends
    const due = Math.ceil((last + 10 * 60_000) / 60_000) * 60_000
    expect(due - (last + 10 * 60_000)).toBeLessThan(60_000)
    // one job per minute in which a quiet period ends: 5 minutes of edits make 5 or 6 jobs, not 20
    const jobs = await jobsOf(DEBOUNCE_JOB, auto.id)
    expect(jobs.length).toBeLessThanOrEqual(6)
    expect(jobs.at(-1)!.runAt.getTime()).toBe(due)
    // the earlier jobs find the quiet period still going and end
    expect(await runDue(DEBOUNCE_JOB, auto.id, due - 1)).toBe(jobs.length - 1)
    expect(await runsOf(auto.id)).toEqual([])
    expect(await runDue(DEBOUNCE_JOB, auto.id, due)).toBe(1)
    expect((await runsOf(auto.id)).map((r) => [r.status, r.summary.type, r.summary.documentId, r.chainDepth])).toEqual([['queued', 'document_edited', documentId, 0]])
    expect(await jobsOf(DEBOUNCE_JOB, auto.id)).toEqual([])

    // an edit 20 minutes later: its quiet period ends inside the hour after the run, so it waits for the hour's end
    await edit(last + 20 * 60_000)
    await runJobs(ACTIVITY_JOB)
    await runDue(DEBOUNCE_JOB, auto.id, due + 3_600_000 - 1)
    expect(await runsOf(auto.id)).toHaveLength(1)
    expect((await jobsOf(DEBOUNCE_JOB, auto.id)).map((j) => j.runAt.getTime())).toEqual([due + 3_600_000])
    expect(await runDue(DEBOUNCE_JOB, auto.id, due + 3_600_000)).toBe(1)
    expect(await runsOf(auto.id)).toHaveLength(2)
    expect(await jobsOf(DEBOUNCE_JOB, auto.id)).toEqual([])
  })

  test("the automation's own edit and a chain 3 deep are skipped loop_guard at once; a chain 2 deep keeps its depth through the quiet period", async () => {
    const p = await project()
    const spec = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/specs`, { name: 'Own edits', type: 'feature' })
    const documentId = spec.body.documents[0].id as string
    const auto = await automation(p.id, { type: 'document_edited', quietMinutes: 5 })
    await deliver()
    const other = `automation:${Bun.randomUUIDv7()}`
    const data = { project_id: p.id, revision: 3, size_bytes: 10, previous_size_bytes: 9 }
    await activity(p.id, 'specs.document.changed', 'spec_document', documentId, data, { sourceRef: `automation:${auto.id}`, chainDepth: 1 })
    await activity(p.id, 'specs.document.changed', 'spec_document', documentId, data, { sourceRef: other, chainDepth: 3 })
    await activity(p.id, 'specs.document.changed', 'spec_document', documentId, data, { sourceRef: other, chainDepth: 2 })
    await activity(p.id, 'specs.document.changed', 'spec_document', documentId, data)
    await deliver()
    expect((await runsOf(auto.id)).map((r) => [r.status, r.skippedReason, r.chainDepth])).toEqual([
      ['skipped', 'loop_guard', 1],
      ['skipped', 'loop_guard', 3],
    ])
    const jobs = await jobsOf(DEBOUNCE_JOB, auto.id)
    expect(jobs.length).toBeGreaterThanOrEqual(1)
    await runDue(DEBOUNCE_JOB, auto.id, jobs.at(-1)!.runAt.getTime())
    expect((await runsOf(auto.id)).map((r) => [r.status, r.skippedReason, r.chainDepth])).toEqual([
      ['skipped', 'loop_guard', 1],
      ['skipped', 'loop_guard', 3],
      ['queued', null, 2],
    ])
  })
})

// ---- code pushes ----

describe('code pushes', () => {
  test('a push to main runs once per delivery (a redelivery starts nothing); feature/x, tags and deleted branches do not; globs match', async () => {
    const p = await project()
    const repo = await repository(p.id)
    const main = await automation(p.id, { type: 'code_push', repositoryId: repo.id })
    const release = await automation(p.id, { type: 'code_push', repositoryId: repo.id, branches: ['release/*'] })
    const [d1, d2, d3, d4, d5] = Array.from({ length: 5 }, () => Bun.randomUUIDv7())
    await push(repo, d1!, 'refs/heads/main', SHA(1))
    await push(repo, d1!, 'refs/heads/main', SHA(1))
    await push(repo, d2!, 'refs/heads/feature/x', SHA(2))
    await push(repo, d3!, 'refs/tags/v1', SHA(3))
    await push(repo, d4!, 'refs/heads/release/1.2', SHA(4))
    await push(repo, d5!, 'refs/heads/main', '0'.repeat(40), { deleted: true })
    expect((await runJobs(PUSH_JOB)).filter(Boolean)).toEqual([])
    expect((await runsOf(main.id)).map((r) => r.summary)).toEqual([{ type: 'code_push', deliveryId: d1, repositoryId: repo.id, commit: SHA(1), before: SHA(0) }])
    expect((await runsOf(release.id)).map((r) => r.summary)).toEqual([{ type: 'code_push', deliveryId: d4, repositoryId: repo.id, commit: SHA(4), before: SHA(0) }])
    // the branch name is never kept
    const kept = (await w.t.admin`select trigger_summary::text as t from automation_runs where automation_id = ${release.id}`) as Array<{ t: string }>
    expect(kept.some((r) => r.t.includes('release/1.2'))).toBe(false)
  })

  test('RPO-14: a push to a release branch runs an automation that checks release branches, and says which branch it was; the default branch runs as before', async () => {
    const p = await project()
    const repo = await repository(p.id)
    const [connection] = (await w.t.admin`select id from spec_project_repositories where project_id = ${p.id} and git_repository_id = ${repo.id}`) as Array<{ id: string }>
    const release = await call(P.owner, 'POST', `${org()}/spec-projects/${p.id}/releases`, { name: 'Version 5', kind: 'release', repositories: [{ repositoryId: connection!.id, refType: 'branch', ref: 'release/5' }] })
    expect(release.status).toBe(201)
    const both = await automation(p.id, { type: 'code_push', repositoryId: repo.id, releaseBranches: { ofReleases: true, patterns: ['hotfix/*'] } })
    const plain = await automation(p.id, { type: 'code_push', repositoryId: repo.id })
    const named = await automation(p.id, { type: 'code_push', repositoryId: repo.id, releaseBranches: { ofReleases: true, patterns: [] } })
    const saw = async (id: string) => (await runsOf(id)).map((r) => [r.summary.branch, r.summary.mainBranch, r.summary.commit])
    const send = async (branch: string, after: string, extra: Record<string, unknown> = { before: SHA(90) }) => {
      await push(repo, Bun.randomUUIDv7(), `refs/heads/${branch}`, after, extra)
      expect((await runJobs(PUSH_JOB)).filter(Boolean)).toEqual([])
    }
    await send('main', SHA(20))
    await send('release/5', SHA(21))
    await send('hotfix/login', SHA(22))
    await send('feature/x', SHA(23))
    await send('release/4', SHA(24))
    // made just now: nothing was changed on it yet
    await send('hotfix/new', SHA(25), { before: '0'.repeat(40) })
    await send('release/5', '0'.repeat(40), { before: SHA(21), deleted: true })
    expect(await saw(both.id)).toEqual([[undefined, undefined, SHA(20)], ['release/5', 'main', SHA(21)], ['hotfix/login', 'main', SHA(22)]])
    expect(await saw(plain.id)).toEqual([[undefined, undefined, SHA(20)]])
    expect(await saw(named.id)).toEqual([[undefined, undefined, SHA(20)], ['release/5', 'main', SHA(21)]])
    // a Test picks one of these pushes: the ones of a release branch say which
    const picks = await call(P.owner, 'GET', `${org()}/automations/${both.id}/test-records?triggerIndex=0`)
    expect(new Map(picks.body.items.map((i: { id: string; context: string }) => [i.id, i.context.split(' ')[1]]))).toEqual(new Map([[SHA(20), undefined], [SHA(21), 'release/5'], [SHA(22), 'hotfix/login']]))

    // the switch of release branches, and that of code in releases: a pattern still names branches
    await setFlag('specs.code_releases', false)
    await send('release/5', SHA(26))
    await send('hotfix/login', SHA(27))
    await setFlag('specs.code_releases', true)
    await setFlag('specs.release_fixes', false)
    await send('hotfix/login', SHA(28))
    await send('main', SHA(29))
    await setFlag('specs.release_fixes', true)
    expect((await saw(both.id)).slice(3)).toEqual([['hotfix/login', 'main', SHA(27)], [undefined, undefined, SHA(29)]])
    // refused: a trigger that watches release branches and names none
    const none = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/automations`, { name: 'None', trigger: { type: 'code_push', repositoryId: repo.id, releaseBranches: { ofReleases: false, patterns: [] } }, action: JOB })
    expect(none.status).toBe(400)
  })

  test('the bus delivering the same push twice enqueues one job per automation (the delivery id is the key)', async () => {
    const p = await project()
    const repo = await repository(p.id)
    const auto = await automation(p.id, { type: 'code_push', repositoryId: repo.id, branches: ['main', 'hot-*'] })
    const deliveryId = Bun.randomUUIDv7()
    const event = { provider: 'github' as const, orgId: A, repositoryId: repo.id, event: 'push', action: null, deliveryId, payload: { ref: 'refs/heads/hot-fix', after: SHA(7) } }
    expect(await pushesFor(w.t.db, event)).toEqual([auto.id])
    expect(await pushesFor(w.t.db, event)).toEqual([auto.id])
    expect((await runJobs(PUSH_JOB)).filter(Boolean)).toEqual([])
    expect((await runsOf(auto.id)).map((r) => r.summary.deliveryId)).toEqual([deliveryId])
  })

  test('the code is another one because the default branch is another one, or access came back: nobody pushed, and nothing starts', async () => {
    const p = await project()
    const repo = await repository(p.id)
    const auto = await automation(p.id, { type: 'code_push', repositoryId: repo.id, branches: [] })
    const event = (again: boolean) => ({
      provider: 'github' as const, orgId: A, repositoryId: repo.id, event: 'push', action: null, deliveryId: Bun.randomUUIDv7(), payload: null,
      push: { branch: 'main', tag: null, change: 'updated' as const, forced: null, before: SHA(1), after: SHA(8), files: [], complete: false, defaultBranch: 'main', ...(again ? { again: true as const } : {}) },
    })
    expect(await pushesFor(w.t.db, event(true))).toEqual([])
    expect(await pushesFor(w.t.db, event(false))).toEqual([auto.id])
  })

  test('a repository no longer connected to the project, or another repository, starts nothing', async () => {
    const p = await project()
    const repo = await repository(p.id)
    const auto = await automation(p.id, { type: 'code_push', repositoryId: repo.id })
    await w.t.admin`delete from spec_project_repositories where project_id = ${p.id} and git_repository_id = ${repo.id}`
    await push(repo, Bun.randomUUIDv7(), 'refs/heads/main', SHA(5))
    const otherRepo = await repository(p.id)
    await push(otherRepo, Bun.randomUUIDv7(), 'refs/heads/main', SHA(6))
    await runJobs(PUSH_JOB)
    expect(await runsOf(auto.id)).toEqual([])
  })
})

// ---- AUTO-3: several triggers ----

/** An automation with several triggers (AUTO-3), saved by the editor. */
async function several(projectId: string, triggers: Array<Record<string, unknown>>, over: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const a = await call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/automations`, { name: 'Several', triggers, action: JOB, ...over })
  if (a.status !== 201) throw new Error(`create answered ${a.status} ${a.text}`)
  return a.body.automation
}

const runTimes = async (automationId: string) =>
  ((await w.t.admin`select created_at as at from automation_runs where automation_id = ${automationId} order by created_at, id`) as Array<{ at: Date }>).map((r) => r.at.getTime())

async function edit(projectId: string, documentId: string, at: number): Promise<void> {
  const id = await activity(projectId, 'specs.document.changed', 'spec_document', documentId, { project_id: projectId, revision: 2, size_bytes: 10, previous_size_bytes: 9 })
  await w.t.admin`update spec_activity set at = ${new Date(at)} where id = ${id}::bigint`
}

async function newSpec(projectId: string, name: string): Promise<{ id: string; doc: (kind: string) => string }> {
  const spec = await call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name, type: 'feature' })
  expect(spec.status).toBe(201)
  const documents = spec.body.documents as Array<{ id: string; kind: string }>
  return { id: spec.body.id as string, doc: (kind) => documents.find((d) => d.kind === kind)!.id }
}

async function workItem(projectId: string, body: Record<string, unknown>): Promise<string> {
  const made = await call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/work-items`, body)
  expect(made.status).toBe(201)
  return made.body.id as string
}

describe('several triggers (AUTO-3)', () => {
  test('"document created" and "document edited": a new spec runs on the first, a later edit of its design on the second, each run naming its trigger', async () => {
    const p = await project()
    const triggers = [
      { type: 'document_created', kinds: ['design'] },
      { type: 'document_edited', kinds: ['design'], quietMinutes: 5 },
    ]
    const auto = await several(p.id, triggers)
    expect([auto.trigger, auto.triggers]).toEqual([triggers[0], triggers])
    const spec = await newSpec(p.id, 'Review')
    await deliver()
    expect((await runsOf(auto.id)).map((r) => r.summary)).toEqual([
      { type: 'document_created', triggerIndex: 0, activityId: expect.any(String), verb: 'specs.spec.created', objectType: 'spec', objectId: spec.id },
    ])
    // the design edited a minute after the creation's run: the quiet period ends, one run of the second trigger
    const [created] = await runTimes(auto.id)
    const at = created! + 60_000
    await edit(p.id, spec.doc('design'), at)
    // the requirements are not a kind of either trigger
    await edit(p.id, spec.doc('requirements'), at)
    expect((await runJobs(ACTIVITY_JOB)).filter(Boolean)).toEqual([])
    const [job] = await jobsOf(DEBOUNCE_JOB, auto.id)
    expect(job!.runAt.getTime() - at).toBeGreaterThanOrEqual(5 * 60_000)
    expect(await runDue(DEBOUNCE_JOB, auto.id, job!.runAt.getTime())).toBe(1)
    expect((await runsOf(auto.id)).map((r) => [r.status, r.summary.type, r.summary.triggerIndex, r.summary.documentId ?? r.summary.objectId])).toEqual([
      ['queued', 'document_created', 0, spec.id],
      ['queued', 'document_edited', 1, spec.doc('design')],
    ])
    // the audit names every trigger's type
    const [audit] = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'automations.created' and target_id = ${auto.id}`) as Array<{ details: Record<string, unknown> }>
    expect(audit!.details).toMatchObject({ trigger: 'document_created', triggers: ['document_created', 'document_edited'] })
  })

  test('one event two triggers match runs once, naming the first; the quiet period is the shortest of the edit triggers that match', async () => {
    const p = await project()
    const spec = await newSpec(p.id, 'Dedupe')
    const items = await several(p.id, [{ type: 'work_item_created', labels: ['urgent'] }, { type: 'work_item_created' }])
    const edits = await several(p.id, [
      { type: 'document_edited', kinds: ['design'], quietMinutes: 30 },
      { type: 'document_edited', quietMinutes: 5 },
    ])
    await deliver()
    const urgent = await workItem(p.id, { title: 'Wire the button', labels: ['Urgent'] })
    const plain = await workItem(p.id, { title: 'Polish the copy' })
    await deliver()
    expect((await runsOf(items.id)).map((r) => [r.summary.objectId, r.summary.triggerIndex])).toEqual([
      [urgent, 0],
      [plain, 1],
    ])
    // the subscriber's handler again (a crash after it enqueued): still one run per item
    const rows = (await w.t.admin`select id::text as id, project_id as "projectId", verb, object_type as "objectType", object_id as "objectId", source, source_ref as "sourceRef", chain_depth as "chainDepth", actor_user_id as "actorUserId", data, at from spec_activity where project_id = ${p.id} and verb = 'specs.work_item.created'`) as Array<Record<string, any>>
    for (const row of rows) await onAutomationActivity(w.t.db, { ...row, orgId: A } as never)
    await runJobs(EVENT_JOB)
    expect(await runsOf(items.id)).toHaveLength(2)

    // a design edit matches both edit triggers: one quiet period of 5 minutes, one run naming the first
    const at = Math.ceil(w.clock.now / 60_000) * 60_000 + 60_000
    await edit(p.id, spec.doc('design'), at)
    expect((await runJobs(ACTIVITY_JOB)).filter(Boolean)).toEqual([])
    const jobs = await jobsOf(DEBOUNCE_JOB, edits.id)
    expect(jobs.map((j) => j.runAt.getTime())).toEqual([at + 5 * 60_000])
    expect(await runDue(DEBOUNCE_JOB, edits.id, at + 30 * 60_000)).toBe(1)
    expect((await runsOf(edits.id)).map((r) => [r.summary.type, r.summary.triggerIndex, r.summary.documentId])).toEqual([['document_edited', 0, spec.doc('design')]])
    // the requirements match the second only
    await edit(p.id, spec.doc('requirements'), at)
    await runJobs(ACTIVITY_JOB)
    await runDue(DEBOUNCE_JOB, edits.id, at + 30 * 60_000)
    expect((await runsOf(edits.id)).map((r) => [r.summary.triggerIndex, r.summary.documentId])).toEqual([
      [0, spec.doc('design')],
      [1, spec.doc('requirements')],
    ])
  })

  test("a creation's run that began after an edit covers it: one run, not two; not when no creation trigger takes the edited document's kind", async () => {
    const p = await project()
    const covered = await several(p.id, [{ type: 'document_created' }, { type: 'document_edited', quietMinutes: 5 }])
    const tasksOnly = await several(p.id, [{ type: 'document_created', kinds: ['tasks'] }, { type: 'document_edited', quietMinutes: 5 }])
    const spec = await newSpec(p.id, 'Busy queue')
    // the person's first save came before the creation's run began (a busy queue)
    const at = w.clock.now - 30_000
    await edit(p.id, spec.doc('design'), at)
    await deliver()
    expect((await runsOf(covered.id)).map((r) => r.summary.type)).toEqual(['document_created'])
    expect((await runsOf(tasksOnly.id)).map((r) => r.summary.type)).toEqual(['document_created'])
    for (const a of [covered, tasksOnly]) await runDue(DEBOUNCE_JOB, a.id, at + 6 * 60_000)
    expect((await runsOf(covered.id)).map((r) => r.summary.type)).toEqual(['document_created'])
    expect((await runsOf(tasksOnly.id)).map((r) => [r.summary.type, r.summary.triggerIndex])).toEqual([
      ['document_created', 0],
      ['document_edited', 1],
    ])
    // an edit two hours later runs as an edit
    const later = w.clock.now + 2 * 3_600_000
    await edit(p.id, spec.doc('design'), later)
    await runJobs(ACTIVITY_JOB)
    await runDue(DEBOUNCE_JOB, covered.id, later + 6 * 60_000)
    expect((await runsOf(covered.id)).map((r) => [r.summary.type, r.summary.triggerIndex])).toEqual([
      ['document_created', 0],
      ['document_edited', 1],
    ])
  })

  test('pushes: each repository and branch rule is matched; one push two triggers match runs once; the run names the trigger and the repository', async () => {
    const p = await project()
    const r1 = await repository(p.id)
    const r2 = await repository(p.id)
    const auto = await several(p.id, [
      { type: 'code_push', repositoryId: r1.id },
      { type: 'code_push', repositoryId: r2.id, branches: ['release/*'] },
      { type: 'code_push', repositoryId: r1.id, branches: ['main', 'dev'] },
    ])
    const [d1, d2, d3, d4] = Array.from({ length: 4 }, () => Bun.randomUUIDv7())
    await push(r1, d1!, 'refs/heads/main', SHA(21))
    await push(r1, d2!, 'refs/heads/dev', SHA(22))
    await push(r2, d3!, 'refs/heads/main', SHA(23))
    await push(r2, d4!, 'refs/heads/release/2', SHA(24))
    expect((await runJobs(PUSH_JOB)).filter(Boolean)).toEqual([])
    expect((await runsOf(auto.id)).map((r) => r.summary)).toEqual([
      { type: 'code_push', triggerIndex: 0, deliveryId: d1, repositoryId: r1.id, commit: SHA(21), before: SHA(0) },
      { type: 'code_push', triggerIndex: 2, deliveryId: d2, repositoryId: r1.id, commit: SHA(22), before: SHA(0) },
      { type: 'code_push', triggerIndex: 1, deliveryId: d4, repositoryId: r2.id, commit: SHA(24), before: SHA(0) },
    ])
  })

  test('a schedule and a once time: the next run is the sooner; each time runs once, naming its trigger; two due at the same minute run once', async () => {
    const p = await project()
    const hour = Math.ceil(w.clock.now / 3_600_000) * 3_600_000 + 3_600_000
    // half a year away, so that the once time is always the sooner one, also on New Year's Eve
    const yearly = { type: 'schedule', cron: `0 0 1 ${((new Date(hour).getUTCMonth() + 6) % 12) + 1} *`, timezone: 'UTC' }
    const auto = await several(p.id, [yearly, { type: 'once', runAt: new Date(hour).toISOString() }])
    expect(auto.nextRunAt).toBe(new Date(hour).toISOString())
    await runAt(SCHEDULE_JOB, auto.id, hour + 1000)
    const later = nextRunTime(yearly as never, new Date(hour))!
    expect((await runsOf(auto.id)).map((r) => r.summary)).toEqual([{ type: 'once', triggerIndex: 1, dueAt: new Date(hour).toISOString() }])
    expect((await call(P.viewer, 'GET', `${org()}/automations/${auto.id}`)).body.automation.nextRunAt).toBe(later.toISOString())
    expect((await jobsOf(SCHEDULE_JOB, auto.id)).map((j) => j.payload.dueAt)).toEqual([later.toISOString()])
    await runAt(SCHEDULE_JOB, auto.id, later.getTime() + 1000)
    expect((await runsOf(auto.id)).map((r) => [r.summary.type, r.summary.triggerIndex])).toEqual([
      ['once', 1],
      ['schedule', 0],
    ])

    // an hourly schedule and a once time at the next hour: one run
    const next = Math.floor(w.clock.now / 3_600_000) * 3_600_000 + 3_600_000
    const both = await several(p.id, [
      { type: 'schedule', cron: '0 * * * *', timezone: 'UTC' },
      { type: 'once', runAt: new Date(next).toISOString() },
    ])
    expect(both.nextRunAt).toBe(new Date(next).toISOString())
    await runAt(SCHEDULE_JOB, both.id, next + 1000)
    expect((await runsOf(both.id)).map((r) => [r.summary.type, r.summary.triggerIndex])).toEqual([['schedule', 0]])
    expect((await jobsOf(SCHEDULE_JOB, both.id)).map((j) => j.payload.dueAt)).toEqual([new Date(next + 3_600_000).toISOString()])
  })

  test('the save: trigger or triggers, one to five, no two the same, each checked at its own path; an edit replaces them; an older row reads its single trigger', async () => {
    const p = await project()
    const create = (body: Record<string, unknown>) => call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/automations`, { name: 'Checked', action: JOB, ...body })
    const problem = async (body: Record<string, unknown>) => {
      const res = await create(body)
      return [res.status, ((res.body.error?.details ?? []) as Array<{ path: string }>).map((d) => d.path)]
    }
    const one = { type: 'work_item_created' }
    expect(await problem({ trigger: one, triggers: [one] })).toEqual([400, ['body.triggers']])
    expect(await problem({})).toEqual([400, ['body.triggers']])
    expect((await problem({ triggers: [] }))[0]).toBe(400)
    const six = [one, { type: 'knowledge_file_added' }, { type: 'feedback_created' }, { type: 'document_created' }, { type: 'document_edited' }, { type: 'work_item_status' }]
    expect(await problem({ triggers: six })).toEqual([400, ['body.triggers']])
    // the same trigger twice (a default left out is the same as written)
    expect(await problem({ triggers: [one, { type: 'knowledge_file_added' }, { type: 'work_item_created' }] })).toEqual([400, ['body.triggers.2']])
    expect(await problem({ triggers: [{ type: 'document_edited' }, { type: 'document_edited', quietMinutes: 10 }] })).toEqual([400, ['body.triggers.1']])
    // each trigger is checked where it is
    const repo = await problem({ triggers: [one, { type: 'code_push', repositoryId: Bun.randomUUIDv7() }] })
    expect(repo).toEqual([400, ['body.triggers.1.repositoryId']])
    expect(await problem({ triggers: [one, { type: 'once', runAt: new Date(w.clock.now - 60_000).toISOString() }] })).toEqual([400, ['body.triggers.1.runAt']])
    // five are kept, in order; a viewer reads them
    const five = six.slice(0, 5)
    const made = await create({ triggers: five })
    expect([made.status, made.body.automation.triggers.map((t: { type: string }) => t.type)]).toEqual([201, five.map((t) => t.type)])
    const id = made.body.automation.id as string
    expect((await call(P.viewer, 'GET', `${org()}/automations/${id}`)).body.automation.triggers).toHaveLength(5)

    // an edit: triggers replace them all (the first is `trigger`); trigger alone leaves one; both at once is refused
    const edited = await call(P.editor, 'PATCH', `${org()}/automations/${id}`, { triggers: [{ type: 'feedback_created' }, one] })
    expect([edited.status, edited.body.automation.trigger, edited.body.automation.triggers]).toEqual([200, { type: 'feedback_created' }, [{ type: 'feedback_created' }, one]])
    const [updated] = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'automations.updated' and target_id = ${id} order by occurred_at desc, id desc limit 1`) as Array<{ details: Record<string, any> }>
    expect(updated!.details.fields).toEqual(['trigger'])
    expect((await call(P.editor, 'PATCH', `${org()}/automations/${id}`, { trigger: one, triggers: [one] })).status).toBe(400)
    expect((await call(P.editor, 'PATCH', `${org()}/automations/${id}`, { triggers: [one, one] })).status).toBe(400)
    const single = await call(P.editor, 'PATCH', `${org()}/automations/${id}`, { trigger: { type: 'knowledge_file_added' } })
    expect(single.body.automation.triggers).toEqual([{ type: 'knowledge_file_added' }])

    // a row saved before AUTO-3 (no triggers), or one whose first trigger an older server changed alone: its trigger
    await w.t.admin`update automations set triggers = null where id = ${id}`
    expect((await call(P.viewer, 'GET', `${org()}/automations/${id}`)).body.automation.triggers).toEqual([{ type: 'knowledge_file_added' }])
    await w.t.admin`update automations set triggers = ${JSON.stringify([{ type: 'feedback_created' }, one])}::text::jsonb where id = ${id}`
    expect((await call(P.viewer, 'GET', `${org()}/automations/${id}`)).body.automation.triggers).toEqual([{ type: 'knowledge_file_added' }])
    // and it matches by that trigger only
    await activity(p.id, 'specs.work_item.created', 'work_item', Bun.randomUUIDv7(), { item: `${p.key}-1`, fields: ['title'] })
    await activity(p.id, 'specs.knowledge.file_added', 'knowledge_file', Bun.randomUUIDv7(), { project_id: p.id, version: 1, kind: 'note', size_bytes: 1, content_type: 'text/markdown' })
    await deliver()
    expect((await runsOf(id)).map((r) => r.summary.type)).toEqual(['knowledge_file_added'])
  })
})

// ---- AUTO-3: Test ----

const records = (automationId: string, triggerIndex: number | string, q?: string, who: Person = P.editor) =>
  call(who, 'GET', `${org()}/automations/${automationId}/test-records?triggerIndex=${triggerIndex}${q === undefined ? '' : `&q=${encodeURIComponent(q)}`}`)
const testRun = (automationId: string, body: Record<string, unknown>, who: Person = P.editor, headers: Record<string, string> = {}) =>
  w.call(who, 'POST', `${org()}/automations/${automationId}/test`, body, headers)
const summaryOf = async (runId: string) => ((await w.t.admin`select trigger_summary as s from automation_runs where id = ${runId}`) as Array<{ s: Record<string, unknown> }>)[0]!.s
const pathsOf = (res: { body: any }) => ((res.body.error?.details ?? []) as Array<{ path: string }>).map((d) => d.path)

describe('Test on a real record (AUTO-3)', () => {
  test("work items: the records a trigger fires for, newest first, found by words (wildcards are words); a record the filters leave out, another project's, a malformed id or none answers as it should; a schedule takes none; the kill switch refuses a Test", async () => {
    const p = await project()
    const spec = await newSpec(p.id, 'Records')
    const urgent = await workItem(p.id, { title: 'Wire the button', specId: spec.id, labels: ['urgent'] })
    const plain = await workItem(p.id, { title: 'Polish 100% of the copy' })
    const auto = await several(p.id, [
      { type: 'work_item_created', labels: ['Urgent'] },
      { type: 'schedule', cron: '0 9 * * *', timezone: 'UTC' },
      { type: 'work_item_status', to: ['done'] },
    ])
    const first = await records(auto.id, 0)
    expect([first.status, first.body.type, first.body.items.map((r: { id: string }) => r.id)]).toEqual([200, 'work_item', [urgent]])
    expect(first.body.items[0]).toMatchObject({ label: expect.stringMatching(new RegExp(`^${p.key}-\\d+ Wire the button$`)), kind: expect.any(String), context: 'Records' })
    expect((await records(auto.id, 2)).body.items.map((r: { id: string }) => r.id)).toEqual([plain, urgent])
    expect((await records(auto.id, 2, '100%')).body.items.map((r: { id: string }) => r.id)).toEqual([plain])
    expect((await records(auto.id, 2, '%')).body.items.map((r: { id: string }) => r.id)).toEqual([plain])
    expect((await records(auto.id, 2, '_')).body.items).toEqual([])
    expect((await records(auto.id, 2, 'WIRE')).body.items.map((r: { id: string }) => r.id)).toEqual([urgent])
    expect((await records(auto.id, 2, '   ')).body.items).toHaveLength(2)
    expect((await records(auto.id, 1)).body).toEqual({ type: null, items: [] })
    for (const bad of [3, 5, -1, 'x']) expect([(await records(auto.id, bad)).status, pathsOf(await records(auto.id, bad))]).toEqual([400, ['query.triggerIndex']])
    expect((await records(auto.id, 0, 'x'.repeat(201))).status).toBe(400)
    expect((await records(auto.id, 0, undefined, P.viewer)).status).toBe(403)
    expect((await records(auto.id, 0, undefined, c.members.B.owner)).status).toBe(404)

    // the picks that are refused, and start nothing
    const other = await project()
    const elsewhere = await workItem(other.id, { title: 'Not here', labels: ['urgent'] })
    const refusals: Array<[Record<string, unknown>, number, string[]]> = [
      [{ triggerIndex: 0, recordId: plain }, 400, ['body.recordId']],
      [{ triggerIndex: 0, recordId: elsewhere }, 404, []],
      [{ triggerIndex: 0, recordId: Bun.randomUUIDv7() }, 404, []],
      [{ triggerIndex: 0, recordId: 'not-a-uuid' }, 404, []],
      [{ triggerIndex: 0, recordId: null }, 400, ['body.recordId']],
      [{ triggerIndex: 0 }, 400, ['body.recordId']],
      [{ triggerIndex: 1, recordId: urgent }, 400, ['body.recordId']],
      [{ triggerIndex: 3, recordId: null }, 400, ['body.triggerIndex']],
      [{ triggerIndex: 9, recordId: null }, 400, ['body.triggerIndex']],
    ]
    for (const [body, status, paths] of refusals) {
      const res = await testRun(auto.id, body)
      expect([body, res.status, status === 400 ? pathsOf(res) : []]).toEqual([body, status, paths])
    }
    expect((await testRun(auto.id, { triggerIndex: 0, recordId: urgent }, P.viewer)).status).toBe(403)
    expect((await testRun(auto.id, { triggerIndex: 0, recordId: urgent }, c.members.B.owner)).status).toBe(404)
    expect(await runsOf(auto.id)).toEqual([])

    // the picks that run, each once, marked test, as the trigger's own run would say it
    const key = Bun.randomUUIDv7()
    const a1 = await testRun(auto.id, { triggerIndex: 0, recordId: urgent.toUpperCase() }, P.editor, { 'Idempotency-Key': key })
    const a2 = await testRun(auto.id, { triggerIndex: 0, recordId: urgent.toUpperCase() }, P.editor, { 'Idempotency-Key': key })
    expect([a1.status, a2.status, a2.body.run.id]).toEqual([202, 202, a1.body.run.id])
    expect(await summaryOf(a1.body.run.id)).toEqual({ type: 'work_item_created', triggerIndex: 0, test: true, objectType: 'work_item', objectId: urgent })
    const scheduled = await testRun(auto.id, { triggerIndex: 1, recordId: null })
    expect(await summaryOf(scheduled.body.run.id)).toEqual({ type: 'schedule', triggerIndex: 1, test: true })
    const status = await testRun(auto.id, { triggerIndex: 2, recordId: plain })
    expect(await summaryOf(status.body.run.id)).toMatchObject({ type: 'work_item_status', triggerIndex: 2, test: true, objectType: 'work_item', objectId: plain, statusTo: expect.any(String) })
    expect((await runsOf(auto.id)).map((r) => r.status)).toEqual(['queued', 'queued', 'queued'])
    const listed = await call(P.viewer, 'GET', `${org()}/automations/${auto.id}/runs`)
    expect(listed.body.items.map((r: { test: boolean }) => r.test)).toEqual([true, true, true])
    // the run page of a Test says who started it
    const page = await call(P.viewer, 'GET', `${org()}/automation-runs/${a1.body.run.id}`)
    expect([page.body.run.test, page.body.run.requestedBy?.userId]).toEqual([true, P.editor.userId])

    // the kill switch off: Test answers 403 as Run now does, starting nothing; the records still read
    await setFlag('specs.automations', false)
    try {
      const killed = await testRun(auto.id, { triggerIndex: 0, recordId: urgent })
      expect([killed.status, killed.body.error?.code]).toEqual([403, 'feature_disabled'])
      expect((await records(auto.id, 0)).status).toBe(200)
    } finally {
      await setFlag('specs.automations', true)
    }
    expect(await runsOf(auto.id)).toHaveLength(3)
  })

  test('feedback of the theme, knowledge files that are not deleted, documents of the kinds in specs that are not deleted, and pushes that reached an automation', async () => {
    const p = await project()
    const repo = await repository(p.id)
    const theme = Bun.randomUUIDv7()
    await w.t.admin`insert into feedback_themes (id, org_id, project_id, number, title, status) values (${theme}, ${A}, ${p.id}, 1, 'Billing', 'open')`
    const feedback = async (n: number, title: string, themeId: string | null) => {
      const id = Bun.randomUUIDv7()
      await w.t.admin`insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter, theme_id)
        values (${id}, ${A}, ${p.id}, ${n}, ${title}, 'Please', 'member', ${JSON.stringify({ kind: 'member', userId: P.editor.userId })}::text::jsonb, ${themeId})`
      return id
    }
    const billed = await feedback(1, 'Invoices are late', theme)
    await feedback(2, 'Dark mode 🌙', null)
    const file = async (name: string, status: string) => {
      const id = Bun.randomUUIDv7()
      await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, status, created_by) values (${id}, ${A}, ${p.id}, ${name}, 'note', ${status}, ${P.editor.userId})`
      return id
    }
    const kept = await file('Glossary', 'ready')
    await file('Old notes', 'deleted')
    const spec = await newSpec(p.id, 'Docs')
    const auto = await several(p.id, [
      { type: 'feedback_created', themeId: theme },
      { type: 'knowledge_file_changed' },
      { type: 'code_push', repositoryId: repo.id },
      { type: 'document_edited', kinds: ['design'] },
    ])
    const ids = async (i: number, q?: string) => (await records(auto.id, i, q)).body.items.map((r: { id: string }) => r.id)
    expect((await records(auto.id, 0)).body).toEqual({ type: 'feedback', items: [{ id: billed, label: 'FB-1 Invoices are late', kind: null, context: 'Billing', at: expect.any(String) }] })
    expect(await ids(1)).toEqual([kept])
    expect(await ids(3)).toEqual([spec.doc('design')])
    // #1123: by the words a person sees: the key of a feedback item, and the spec a document is of (all designs have one title)
    expect(await ids(0, 'fb-1')).toEqual([billed])
    for (const words of ['docs', 'design docs', 'Docs Design']) expect(await ids(3, words)).toEqual([spec.doc('design')])
    expect(await ids(3, 'Pause')).toEqual([])
    // #1118: words that do not stand side by side in the label ("email req" for the requirements of "Email notices")
    for (const words of ['des docs', 'do  des', 'D d']) expect([words, await ids(3, words)]).toEqual([words, [spec.doc('design')]])
    expect(await ids(3, 'docs pause')).toEqual([])

    // no push yet: none to pick; a push that reached the automation is one, once, with its repository
    expect((await records(auto.id, 2)).body).toEqual({ type: 'push', items: [] })
    await push(repo, Bun.randomUUIDv7(), 'refs/heads/main', SHA(31))
    await push(repo, Bun.randomUUIDv7(), 'refs/heads/main', SHA(31))
    expect((await runJobs(PUSH_JOB)).filter(Boolean)).toEqual([])
    expect((await records(auto.id, 2)).body.items).toEqual([{ id: SHA(31), label: SHA(31).slice(0, 7), kind: null, context: repo.fullName, at: expect.any(String) }])
    const pushed = await testRun(auto.id, { triggerIndex: 2, recordId: SHA(31) })
    expect(await summaryOf(pushed.body.run.id)).toEqual({ type: 'code_push', triggerIndex: 2, test: true, repositoryId: repo.id, commit: SHA(31), before: SHA(0) })
    expect((await records(auto.id, 2)).body.items).toHaveLength(1)
    for (const recordId of [SHA(32), 'main']) expect((await testRun(auto.id, { triggerIndex: 2, recordId })).status).toBe(404)

    expect(await summaryOf((await testRun(auto.id, { triggerIndex: 0, recordId: billed })).body.run.id)).toMatchObject({ objectType: 'feedback_item', objectId: billed })
    expect(await summaryOf((await testRun(auto.id, { triggerIndex: 1, recordId: kept })).body.run.id)).toMatchObject({ objectType: 'knowledge_file', objectId: kept })
    expect(await summaryOf((await testRun(auto.id, { triggerIndex: 3, recordId: spec.doc('design') })).body.run.id)).toEqual({
      type: 'document_edited',
      triggerIndex: 3,
      test: true,
      objectType: 'spec_document',
      objectId: spec.doc('design'),
      documentId: spec.doc('design'),
    })
    // the spec deleted meanwhile: its documents are gone from the list, and a Test on one answers 404
    await w.t.admin`update specs set deleted_at = now() where id = ${spec.id}`
    expect(await ids(3)).toEqual([])
    expect((await testRun(auto.id, { triggerIndex: 3, recordId: spec.doc('design') })).status).toBe(404)
  })
})
