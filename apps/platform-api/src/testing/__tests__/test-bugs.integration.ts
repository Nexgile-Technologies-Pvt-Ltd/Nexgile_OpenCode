/**
 * TST-5 on PostgreSQL through platform-api's routes: bugs. Filing a bug with a result in one change (**Report & file
 * bug**: both saved, or neither), from an execution or a run (**Log bug**, **+ Bug**) and on its own; the description
 * it needs and the fields' limits; the evidence it keeps; changing it (version, Declined with its reason, the assignee
 * and their notice); promoting it to a work item (linking one, or making one of type `bug` with the bug's context and a
 * link back) and the rights that takes; its resolution when every live linked work item is Done (through the
 * subscriber's job, as the worker runs it), and the cases that leave it alone; the list's filters; comments, history and
 * files; rights per role and token; another organisation and row-level security; and the kill switch `specs.tests`.
 * Run by `bun run test:platform testing` with TEST_DATABASE_URL.
 *
 * The world's clock does not move by itself; each describe moves it a minute on so the per-minute rate limits of the
 * people of this file start again.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { answeredOrWaiting } from '../../../test/helpers/at-once.ts'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../specs/activity.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { BUG_RESOLUTION_SUBSCRIBER, createTestBug, linkBugWorkItem, resolvedComment, startTestBugs } from '../bugs.ts'
import { testBugsEnvOf } from '../routes.ts'
import { readExecution } from '../run-store.ts'

setDefaultTimeout(60_000)

const DAY_MS = 86_400_000

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
let queue: JobQueue
const registry = new JobRegistry()
let stopBugs: () => void = () => {}
/** owner, admin: of the organisation; editor, editor2, commenter, viewer: roles on the project; outsider: B's owner. */
const P = {} as Record<'owner' | 'admin' | 'editor' | 'editor2' | 'commenter' | 'viewer' | 'outsider', Person>
let keys = 0

// ---- helpers ----

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => w.call(who, method, path, body, headers)
const step = (n: number) => ({ action: `Do step ${n}`, expected: `Step ${n} works` })
const errorOf = (res: Answer) => [res.status, res.body.error?.code]

/** A private project of A with the people of this file in their roles. */
async function project(): Promise<{ id: string; key: string }> {
  const key = `TB${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  const id = await w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Bugs ${key}`, key, description: 'TST-5', visibility: 'private' })
      for (const k of ['editor', 'editor2'] as const) await putMember(tx, sctx, actor, p.id, P[k].userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.commenter.userId, 'commenter')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      return p.id
    },
    { userId: P.owner.userId },
  )
  return { id, key }
}

type Project = Awaited<ReturnType<typeof project>>

const bugsPath = (p: Pick<Project, 'id'>, orgId = A) => `${org(orgId)}/spec-projects/${p.id}/test-bugs`
const bugPath = (id: string, orgId = A) => `${org(orgId)}/test-bugs/${id}`
const execPath = (id: string, orgId = A) => `${org(orgId)}/test-executions/${id}`
const itemPath = (key: string, orgId = A) => `${org(orgId)}/work-items/${key}`

/** A run of one Active case (two steps) made by the editor; the run, its case and its execution. */
async function aRun(p: Project, title = 'Checkout applies the coupon'): Promise<{ run: any; testCase: any; execution: any }> {
  const made = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/test-cases`, { title, preconditions: 'A cart with 2 items', steps: [step(1), step(2)], status: 'active' })
  if (made.status !== 201) throw new Error(`case create answered ${made.status} ${made.text}`)
  const run = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/test-runs`, { name: 'Release 2.4', caseIds: [made.body.testCase.id] })
  if (run.status !== 201) throw new Error(`run create answered ${run.status} ${run.text}`)
  const execs = await call(P.editor, 'GET', `${org()}/test-runs/${run.body.run.id}/executions`)
  return { run: run.body.run, testCase: made.body.testCase, execution: execs.body.items[0] }
}

/** A failed result on the execution (by the editor); the execution as it is after. */
async function fail(execution: { id: string; version: number }, comment = 'The total ignores the coupon'): Promise<any> {
  const res = await call(P.editor, 'PATCH', execPath(execution.id), { version: execution.version, result: 'fail', comment })
  if (res.status !== 200) throw new Error(`record answered ${res.status} ${res.text}`)
  return res.body.execution
}

/** A bug filed by `who` through the route. */
async function aBug(who: Person, p: Project, body: Record<string, unknown> = {}): Promise<any> {
  const res = await call(who, 'POST', bugsPath(p), { description: 'The cart forgets the coupon', ...body })
  if (res.status !== 201) throw new Error(`bug create answered ${res.status} ${res.text}`)
  return res.body.bug
}

const getBug = (who: Person | null, id: string, headers?: Record<string, string>) => call(who, 'GET', bugPath(id), undefined, headers)
const patchBug = (who: Person | null, id: string, body: Record<string, unknown>, headers?: Record<string, string>) => call(who, 'PATCH', bugPath(id), body, headers)
const promote = (who: Person | null, id: string, body: Record<string, unknown>, headers?: Record<string, string>) => call(who, 'POST', `${bugPath(id)}/work-items`, body, headers)

/** A work item of the project made by the editor through the route. */
async function anItem(p: Project, title = 'Fix the coupon'): Promise<{ key: string; id: string; version: number }> {
  const res = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/work-items`, { title })
  if (res.status !== 201) throw new Error(`item create answered ${res.status} ${res.text}`)
  return res.body
}

const item = async (key: string) => (await call(P.editor, 'GET', itemPath(key))).body

/** Moves the item to `status` as a person (the editor), with the version it has now. */
async function moveItem(key: string, status: string): Promise<void> {
  const now = await item(key)
  const res = await call(P.editor, 'PATCH', itemPath(key), { version: now.version, status })
  if (res.status !== 200) throw new Error(`item update answered ${res.status} ${res.text}`)
}

/** Runs the queued jobs of the resolution's subscriber as the worker would; each run's error, or null. */
async function settle(): Promise<Array<Error | null>> {
  const kind = specsActivityJobKind(BUG_RESOLUTION_SUBSCRIBER)
  const def = registry.get(kind)
  if (!def) throw new Error(`${kind} is not registered`)
  const log = createCapturingLogger({ env: 'test', version: 'test' })
  const out: Array<Error | null> = []
  for (const job of await queue.claim('test-worker', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'test-worker')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'test-worker', err)
      out.push(err as Error)
    }
  }
  return out
}

/** A PLT-14 token of `who` in `orgId` with `scopes`. */
async function mint(who: Person, scopes: string[], orgId = A): Promise<string> {
  const at = new Date(w.clock.now)
  const { token } = await w.t.db.withOrg(orgId, (tx) =>
    insertToken(tx, { kind: 'personal', userId: who.userId, name: `bugs ${Math.random()}`, scopes, serviceRole: null, createdBy: who.userId, createdAt: at, expiresAt: new Date(at.getTime() + 30 * DAY_MS) }),
  )
  return token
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
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `TST-5 test: ${key} ${on ? 'on' : 'off'}` },
  )
  await w.deps.flags.refresh()
}

const nextMinute = () => {
  w.clock.now += 61_000
}

/** A ready evidence file of an execution (its row only, as the isolation fixtures' files). */
async function evidence(p: Project, executionId: string, name = `shot-${Math.random()}.png`): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, status, created_by, ready_at)
    values (${id}, ${A}, ${p.id}, 'test_execution', ${executionId}, null, ${name}, 'image/png', 64, ${'a'.repeat(64)}, 'ready', ${P.editor.userId}, now())`
  return id
}

const bugEvents = async (bugId: string) =>
  (await w.t.admin`select field, old, new, source, actor_user_id as "actor" from test_bug_events where bug_id = ${bugId} order by at, id`) as Array<{ field: string; old: any; new: any; source: string; actor: string | null }>

const notices = async (userId: string) =>
  (await w.t.admin`select payload from notifications where org_id = ${A} and user_id = ${userId} and type = 'specs.test_bug.assigned' order by created_at, id`) as Array<{ payload: Record<string, unknown> }>

const bugCount = async (projectId: string) => ((await w.t.admin`select count(*)::int as n from test_bugs where project_id = ${projectId}`) as Array<{ n: number }>)[0]!.n
const itemCount = async (projectId: string) => ((await w.t.admin`select count(*)::int as n from work_items where project_id = ${projectId}`) as Array<{ n: number }>)[0]!.n

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'tsb')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const k of ['editor2', 'commenter'] as const) {
    P[k] = await w.signIn(uniqueEmail(`tsb-${k}`))
    await addMember(w, A, P[k], 'editor')
  }
  await w.t.admin`update users set display_name = 'Eddie Editor' where id = ${P.editor.userId}`
  await w.t.admin`update users set display_name = 'Erin Editor' where id = ${P.editor2.userId}`
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  // the resolution's subscriber, as main.ts starts it; its jobs are run by `settle()`
  stopBugs = startTestBugs(testBugsEnvOf(w.deps))
  registerSpecsActivityJobs(registry)
})

afterAll(async () => {
  stopBugs()
  await w?.close()
})

// ---- filing ----

describe('Report & file bug: a result and its bug in one change', () => {
  test('a Fail with fileBug saves the result and a bug that names its run, execution and case and links the evidence', async () => {
    const p = await project()
    const { run, testCase, execution } = await aRun(p)
    const shot = await evidence(p, execution.id, 'checkout.png')
    const res = await call(P.editor, 'PATCH', execPath(execution.id), {
      version: execution.version,
      result: 'fail',
      comment: 'The total ignores the coupon',
      fileBug: { description: '## Coupon is ignored\n\nThe total stays at 40.00.', assigneeId: P.editor2.userId },
    })
    expect(res.status).toBe(200)
    expect(res.body.execution).toMatchObject({ result: 'fail', comment: 'The total ignores the coupon' })
    expect(res.body.filedBug.key).toBe('BUG-1')
    const got = await getBug(P.viewer, res.body.filedBug.id)
    expect(got.status).toBe(200)
    const bug = got.body.bug
    expect(bug).toMatchObject({
      key: 'BUG-1',
      number: 1,
      title: '',
      displayTitle: 'Coupon is ignored',
      status: 'unresolved',
      description: '## Coupon is ignored\n\nThe total stays at 40.00.',
      reporter: { id: P.editor.userId, name: 'Eddie Editor' },
      assignee: { id: P.editor2.userId, name: 'Erin Editor' },
      run: { id: run.id, name: 'Release 2.4' },
      execution: { id: execution.id, result: 'fail' },
      case: { id: testCase.id, key: testCase.key, title: 'Checkout applies the coupon' },
      workItems: [],
      source: 'person',
      declinedReason: '',
      resolvedAt: null,
      version: 1,
    })
    expect(bug.evidence.map((e: { id: string; name: string }) => [e.id, e.name])).toEqual([[shot, 'checkout.png']])
    expect(got.body.allowed).toEqual(['tests.read'])
    expect(got.body.mayCreateWorkItem).toBe(false)
    // one created event (no text), the activity and the audit row; the assignee is told
    expect((await bugEvents(bug.id)).map((e) => [e.field, e.new, e.source, e.actor])).toEqual([['created', { status: 'unresolved', fields: ['description', 'status', 'assignee'], evidence: 1 }, 'person', P.editor.userId]])
    const audit = (await auditRows(w.t.admin, A, 'specs.test_bug.created')).filter((r) => r.target_id === bug.id)
    expect(audit.map((r) => [r.actor_id, r.details])).toEqual([
      [P.editor.userId, { projectId: p.id, bugId: bug.id, bug: 'BUG-1', fields: ['description', 'status', 'assignee'], statusTo: 'unresolved', runId: run.id, executionId: execution.id, caseId: testCase.id }],
    ])
    expect(JSON.stringify(audit)).not.toContain('Coupon')
    expect((await notices(P.editor2.userId)).map((n) => n.payload)).toContainEqual({ projectId: p.id, projectKey: p.key, bugId: bug.id, bugKey: 'BUG-1', actorName: 'Eddie Editor' })
  })

  test('a refused bug leaves the result unsaved: blank description, Pass, a viewer as assignee, an over-long title', async () => {
    const p = await project()
    const { execution } = await aRun(p)
    const tries: Array<[Record<string, unknown>, Record<string, unknown>]> = [
      [{ result: 'fail', comment: 'x', fileBug: { description: '   ' } }, { field: 'body.fileBug.description', rule: 'required' }],
      [{ result: 'pass', fileBug: { description: 'It passed?' } }, { field: 'body.fileBug', rule: 'result', result: 'pass' }],
      [{ result: 'fail', comment: 'x', fileBug: { description: 'd', assigneeId: P.viewer.userId } }, { field: 'body.fileBug.assigneeId', rule: 'not_a_writer' }],
      [{ result: 'blocked', comment: 'x', fileBug: { description: 'd', title: 'x'.repeat(301) } }, { field: 'body.fileBug.title' }],
      [{ result: 'fail', comment: 'x', fileBug: { description: 'd', title: 'two\nlines' } }, { field: 'body.fileBug.title' }],
    ]
    for (const [body, details] of tries) {
      const res = await call(P.editor, 'PATCH', execPath(execution.id), { version: execution.version, ...body })
      expect(errorOf(res)).toEqual([422, 'invalid_test_bug'])
      expect(res.body.error.details).toMatchObject(details)
    }
    // nothing was saved: the execution is as it was, and no bug or number was taken
    const now = (await call(P.editor, 'GET', execPath(execution.id))).body.execution
    expect([now.result, now.version, now.comment]).toEqual(['untested', execution.version, ''])
    expect(await bugCount(p.id)).toBe(0)
    // a result's own refusal (a Fail without a comment) files nothing either
    expect(errorOf(await call(P.editor, 'PATCH', execPath(execution.id), { version: execution.version, result: 'fail', fileBug: { description: 'd' } }))).toEqual([422, 'comment_required'])
    expect(await bugCount(p.id)).toBe(0)
    // the next one that passes is BUG-1
    const ok = await call(P.editor, 'PATCH', execPath(execution.id), { version: execution.version, result: 'invalid', comment: 'Wrong data', fileBug: { description: 'Seed data is wrong' } })
    expect([ok.status, ok.body.filedBug?.key]).toEqual([200, 'BUG-1'])
  })

  test('fileBug alone on an execution that failed already files a bug; on a completed run it answers 409 like any change', async () => {
    const p = await project()
    const { run, execution } = await aRun(p)
    const failed = await fail(execution)
    const res = await call(P.editor, 'PATCH', execPath(execution.id), { version: failed.version, fileBug: { description: 'Logged after' } })
    expect([res.status, res.body.filedBug?.key, res.body.execution.version]).toEqual([200, 'BUG-1', failed.version])
    expect((await call(P.editor, 'POST', `${org()}/test-runs/${run.id}/end`)).status).toBe(200)
    expect(errorOf(await call(P.editor, 'PATCH', execPath(execution.id), { version: failed.version, fileBug: { description: 'Too late' } }))).toEqual([409, 'run_completed'])
    // Log bug still files from a completed run's execution
    const logged = await aBug(P.editor, p, { executionId: execution.id })
    expect(logged.execution).toEqual({ id: execution.id, result: 'fail' })
  })
})

describe('filing a bug on its own, from an execution or a run', () => {
  beforeAll(nextMinute)

  test('Log bug and + Bug: from an execution (its run and case), a run (no case), or nothing; numbers go on', async () => {
    const p = await project()
    const { run, testCase, execution } = await aRun(p)
    await fail(execution)
    const fromExecution = await aBug(P.editor, p, { executionId: execution.id, title: '  Coupon lost  ' })
    expect(fromExecution).toMatchObject({ key: 'BUG-1', title: 'Coupon lost', displayTitle: 'Coupon lost', run: { id: run.id }, case: { id: testCase.id }, execution: { id: execution.id } })
    const fromRun = await aBug(P.editor, p, { runId: run.id })
    expect([fromRun.key, fromRun.run?.id, fromRun.execution, fromRun.case]).toEqual(['BUG-2', run.id, null, null])
    const alone = await aBug(P.editor2, p)
    expect([alone.key, alone.run, alone.reporter.id]).toEqual(['BUG-3', null, P.editor2.userId])
    // a run that is not the execution's, an execution or run of another project, an unknown id
    const other = await project()
    const elsewhere = await aRun(other)
    const refusals: Array<[Record<string, unknown>, Record<string, unknown>]> = [
      [{ executionId: execution.id, runId: elsewhere.run.id }, { field: 'body.runId', rule: 'not_the_execution_run' }],
      [{ executionId: elsewhere.execution.id }, { field: 'body.executionId', rule: 'not_in_project' }],
      [{ runId: elsewhere.run.id }, { field: 'body.runId', rule: 'not_in_project' }],
      [{ executionId: Bun.randomUUIDv7() }, { field: 'body.executionId', rule: 'not_in_project' }],
    ]
    for (const [body, details] of refusals) {
      const res = await call(P.editor, 'POST', bugsPath(p), { description: 'd', ...body })
      expect(errorOf(res)).toEqual([422, 'invalid_test_bug'])
      expect(res.body.error.details).toMatchObject(details)
    }
    expect(await bugCount(p.id)).toBe(3)
  })

  test('a tester fails a test and files a bug while a colleague files one from the same test: both bugs are there, nobody gets a deadlock', async () => {
    const p = await project()
    const { run, execution } = await aRun(p)
    let colleague: Promise<Answer> | undefined
    await w.t.db.withOrg(
      A,
      async (tx) => {
        // recording the result has the run and its test, and files its bug a moment later
        await readExecution(tx, execution.id, { forUpdate: true })
        colleague = call(P.editor2, 'POST', bugsPath(p), { title: 'From the list', description: 'x', executionId: execution.id })
        await answeredOrWaiting(w, colleague)
        await createTestBug(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, { userId: P.editor.userId, source: 'person' }, p.id, { title: 'With the result', description: 'x', runId: run.id }, { ownWords: true })
      },
      { userId: P.editor.userId },
    )
    expect((await colleague!).status).toBe(201)
    expect(await bugCount(p.id)).toBe(2)
  })

  test('the description is required (422) and holds 20,000 characters; other scripts and emoji are kept', async () => {
    const p = await project()
    expect(errorOf(await call(P.editor, 'POST', bugsPath(p), {}))).toEqual([400, 'validation_failed'])
    for (const description of ['', '   ', '\n\n']) {
      const res = await call(P.editor, 'POST', bugsPath(p), { description })
      expect(errorOf(res)).toEqual([422, 'invalid_test_bug'])
      expect(res.body.error.details).toMatchObject({ field: 'body.description', rule: 'required' })
    }
    expect((await call(P.editor, 'POST', bugsPath(p), { description: 'x'.repeat(20_001) })).body.error.details).toMatchObject({ field: 'body.description', rule: 'max_chars' })
    const long = await aBug(P.editor, p, { description: '🐞'.repeat(20_000) })
    expect([...long.description]).toHaveLength(20_000)
    const words = '## 购物车 Panier 🛒\n\n- العربية'
    const kept = await aBug(P.editor, p, { description: words })
    expect([kept.description, kept.displayTitle]).toEqual([words, '购物车 Panier 🛒'])
    expect(await bugCount(p.id)).toBe(2)
  })

  test("a title, description or reason that holds a key is refused, and the organisation's rules for personal data hold for them (DSI-6)", async () => {
    const p = await project()
    const { execution } = await aRun(p)
    const secret = `sent with sk_live_${'a1B2c3D4'.repeat(3)}`
    const refused = (field: string) => ({ field, rule: 'secret' })
    expect((await call(P.editor, 'POST', bugsPath(p), { description: secret })).body.error.details).toMatchObject(refused('body.description'))
    expect((await call(P.editor, 'POST', bugsPath(p), { title: secret, description: 'Coupon lost' })).body.error.details).toMatchObject(refused('body.title'))
    // a result whose comment is fine is not saved either when its bug is refused
    const withBug = await call(P.editor, 'PATCH', execPath(execution.id), { version: 1, result: 'fail', comment: 'Coupon lost', fileBug: { description: secret } })
    expect(withBug.body.error.details).toMatchObject(refused('body.fileBug.description'))
    expect((await call(P.editor, 'GET', execPath(execution.id))).body.execution.result).toBe('untested')
    expect(await bugCount(p.id)).toBe(0)
    const bug = await aBug(P.editor, p)
    expect((await call(P.editor, 'PATCH', bugPath(bug.id), { version: 1, status: 'declined', declinedReason: secret })).body.error.details).toMatchObject(refused('body.declinedReason'))

    const policy = async (email: string) => {
      const res = await call(P.owner, 'PUT', `/api/v1/orgs/${A}/settings/personal-data`, { policy: { person_name: 'ask', email, phone: 'ask', address: 'ask', birth_date: 'ask', iban: 'ask', card: 'ask', national_id: 'ask', ip_address: 'allow' } })
      expect(res.status).toBe(200)
    }
    try {
      await policy('refuse')
      expect(errorOf(await call(P.editor, 'POST', bugsPath(p), { description: 'Reported by m.nyberg@web-post.net' }))).toEqual([422, 'personal_data_refused'])
      await policy('mask')
      const kept = await aBug(P.editor, p, { description: 'Reported by m.nyberg@web-post.net' })
      expect(kept.description).not.toContain('nyberg')
      const changed = await call(P.editor, 'PATCH', bugPath(kept.id), { version: 1, description: 'Asked k.lindholm@web-post.net' })
      expect(changed.status).toBe(200)
      expect(changed.body.bug.description).not.toContain('k.lindholm')
    } finally {
      await policy('ask')
    }
  })

  test('with an Idempotency-Key, a retried create files one bug; a double click without one files two', async () => {
    const p = await project()
    const headers = { 'idempotency-key': `tsb-${Date.now()}-${Math.random()}` }
    const a = await call(P.editor, 'POST', bugsPath(p), { description: 'Once' }, headers)
    const b = await call(P.editor, 'POST', bugsPath(p), { description: 'Once' }, headers)
    expect([a.status, b.status, b.body.bug.id]).toEqual([201, 201, a.body.bug.id])
    const [x, y] = await Promise.all([aBug(P.editor, p), aBug(P.editor, p)])
    expect([x.key, y.key].sort()).toEqual(['BUG-2', 'BUG-3'])
    expect(await bugCount(p.id)).toBe(3)
  })

  test('with an Idempotency-Key, a result that is saved again after its answer was lost counts once, and its bug is filed once', async () => {
    const p = await project()
    const { execution } = await aRun(p)
    const headers = { 'idempotency-key': `tsr-${Date.now()}-${Math.random()}` }
    const body = { version: execution.version, result: 'fail', comment: 'x', fileBug: { description: 'The coupon is ignored' } }
    const first = await call(P.editor, 'PATCH', execPath(execution.id), body, headers)
    const again = await call(P.editor, 'PATCH', execPath(execution.id), body, headers)
    expect([first.status, again.status, again.body.filedBug]).toEqual([200, 200, first.body.filedBug])
    expect(again.body.execution.version).toBe(first.body.execution.version)
    expect(await bugCount(p.id)).toBe(1)
    // another request with that key, and the same one without it, are refused as before
    expect((await call(P.editor, 'PATCH', execPath(execution.id), { ...body, comment: 'y' }, headers)).body.error.details.reason).toBe('idempotency_key_reused')
    expect(errorOf(await call(P.editor, 'PATCH', execPath(execution.id), body))).toEqual([409, 'version_conflict'])
    expect(await bugCount(p.id)).toBe(1)
  })

  test('the evidence is what the execution had when the bug was filed; a file deleted since leaves the bug', async () => {
    const p = await project()
    const { execution } = await aRun(p)
    const first = await evidence(p, execution.id, 'one.png')
    const second = await evidence(p, execution.id, 'two.png')
    await fail(execution)
    const bug = await aBug(P.editor, p, { executionId: execution.id })
    expect(bug.evidence.map((e: { id: string }) => e.id).sort()).toEqual([first, second].sort())
    await evidence(p, execution.id, 'later.png')
    await w.t.admin`update spec_attachments set deleted_at = now() where id = ${first}`
    const again = (await getBug(P.editor, bug.id)).body.bug
    expect(again.evidence.map((e: { id: string }) => e.id)).toEqual([second])
    expect((await call(P.editor, 'GET', `${bugPath(bug.id)}/attachments`)).body.items).toEqual([])
  })
})

// ---- changing ----

describe('changing a bug', () => {
  beforeAll(nextMinute)

  test('version: a stale change answers 409 with the bug as it is; a change with nothing new changes nothing', async () => {
    const p = await project()
    const bug = await aBug(P.editor, p)
    const a = await patchBug(P.editor, bug.id, { version: 1, title: 'Coupon' })
    expect([a.status, a.body.bug.version, a.body.bug.title]).toEqual([200, 2, 'Coupon'])
    const stale = await patchBug(P.editor2, bug.id, { version: 1, title: 'Other' })
    expect(errorOf(stale)).toEqual([409, 'version_conflict'])
    expect(stale.body.error.details.current).toMatchObject({ version: 2, title: 'Coupon' })
    const same = await patchBug(P.editor, bug.id, { version: 2, title: 'Coupon' })
    expect([same.status, same.body.bug.version]).toEqual([200, 2])
    expect((await bugEvents(bug.id)).map((e) => [e.field, e.old, e.new])).toEqual([
      ['created', null, { status: 'unresolved', fields: ['description', 'status'], evidence: 0 }],
      ['title', { chars: 0 }, { chars: 6 }],
    ])
  })

  test('Declined needs a reason, which leaves with the status; Resolved by a person sets resolvedAt', async () => {
    const p = await project()
    const bug = await aBug(P.editor, p)
    const noReason = await patchBug(P.editor, bug.id, { version: 1, status: 'declined' })
    expect(errorOf(noReason)).toEqual([422, 'invalid_test_bug'])
    expect(noReason.body.error.details).toMatchObject({ field: 'body.declinedReason', rule: 'required' })
    expect((await patchBug(P.editor, bug.id, { version: 1, status: 'declined', declinedReason: '   ' })).body.error.details).toMatchObject({ rule: 'required' })
    expect((await patchBug(P.editor, bug.id, { version: 1, status: 'declined', declinedReason: 'x'.repeat(2001) })).body.error.details).toMatchObject({ field: 'body.declinedReason' })
    const declined = await patchBug(P.editor, bug.id, { version: 1, status: 'declined', declinedReason: 'Works as designed' })
    expect(declined.body.bug).toMatchObject({ status: 'declined', declinedReason: 'Works as designed', version: 2 })
    const back = await patchBug(P.editor, bug.id, { version: 2, status: 'unresolved' })
    expect(back.body.bug).toMatchObject({ status: 'unresolved', declinedReason: '' })
    const resolved = await patchBug(P.editor, bug.id, { version: 3, status: 'resolved' })
    expect(resolved.body.bug.status).toBe('resolved')
    expect(resolved.body.bug.resolvedAt).not.toBeNull()
    const audit = (await auditRows(w.t.admin, A, 'specs.test_bug.resolved')).filter((r) => r.target_id === bug.id)
    expect(audit.map((r) => [r.actor_id, r.details])).toEqual([[P.editor.userId, { projectId: p.id, bugId: bug.id, bug: bug.key, fields: ['status'], statusFrom: 'unresolved', statusTo: 'resolved' }]])
    expect(JSON.stringify(await auditRows(w.t.admin, A, 'specs.test_bug.updated'))).not.toContain('Works as designed')
  })

  test('the assignee: a writer of the project, told once; never a viewer; not told when they set it themselves', async () => {
    const p = await project()
    const bug = await aBug(P.editor, p)
    const viewer = await patchBug(P.editor, bug.id, { version: 1, assigneeId: P.viewer.userId })
    expect(viewer.body.error.details).toMatchObject({ field: 'body.assigneeId', rule: 'not_a_writer' })
    const before = (await notices(P.editor2.userId)).length
    expect((await patchBug(P.editor, bug.id, { version: 1, assigneeId: P.editor2.userId })).body.bug.assignee.id).toBe(P.editor2.userId)
    expect((await notices(P.editor2.userId)).slice(before).map((n) => n.payload.bugId)).toEqual([bug.id])
    const mine = await aBug(P.editor, p)
    const self = (await notices(P.editor.userId)).length
    await patchBug(P.editor, mine.id, { version: 1, assigneeId: P.editor.userId })
    expect((await notices(P.editor.userId)).length).toBe(self)
    expect((await patchBug(P.editor, mine.id, { version: 2, assigneeId: null })).body.bug.assignee).toBeNull()
  })

  test('whoever had an open bug learns that it is not theirs any more and who has it now; not of what they did, and not once it is closed', async () => {
    const p = await project()
    const bug = await aBug(P.editor, p)
    const gone = async (userId: string) =>
      ((await w.t.admin`select payload from notifications where user_id = ${userId} and type = 'specs.test_bug.unassigned' and payload ->> 'bugId' = ${bug.id} order by created_at, id`) as Array<{ payload: Record<string, unknown> }>)
        .map((n) => [n.payload.bugKey, n.payload.to, n.payload.toName])
    let version = 1
    const give = async (who: Person, assigneeId: string | null) => {
      expect((await patchBug(who, bug.id, { version: version++, assigneeId })).status).toBe(200)
      w.clock.now += 6 * 60_000 // a burst of changes is one notice
    }
    // to a third person
    await give(P.editor, P.editor2.userId)
    await give(P.editor, P.owner.userId)
    expect(await gone(P.editor2.userId)).toEqual([[bug.key, 'somebody', expect.any(String)]])
    // to nobody
    await give(P.editor, null)
    expect(await gone(P.owner.userId)).toEqual([[bug.key, 'nobody', undefined]])
    // somebody takes it over
    await give(P.editor, P.editor2.userId)
    await give(P.owner, P.owner.userId)
    expect((await gone(P.editor2.userId)).at(-1)).toEqual([bug.key, undefined, undefined])
    // who gives their own away knows it
    await give(P.owner, P.editor2.userId)
    expect(await gone(P.owner.userId)).toHaveLength(1)
    // the same change closes it: nothing is left to do
    expect((await patchBug(P.editor, bug.id, { version: version++, assigneeId: null, status: 'resolved' })).status).toBe(200)
    expect(await gone(P.editor2.userId)).toHaveLength(2)
  })
})

// ---- promotion ----

describe('Promote to work item', () => {
  beforeAll(nextMinute)

  test('Create: a work item of type bug in the backlog, with the bug\'s context and a link back; the bug is Planned', async () => {
    const p = await project()
    const { execution } = await aRun(p)
    await fail(execution, 'Total stays 40.00')
    const bug = await aBug(P.editor, p, { executionId: execution.id, description: 'The coupon is ignored at checkout.' })
    expect((await getBug(P.editor, bug.id)).body.mayCreateWorkItem).toBe(true)
    const res = await promote(P.editor, bug.id, { create: true })
    expect(res.status).toBe(201)
    expect(res.body.bug).toMatchObject({ status: 'planned', version: 2 })
    expect(res.body.bug.workItems).toHaveLength(1)
    const link = res.body.bug.workItems[0]
    expect(link).toMatchObject({ key: `${p.key}-1`, origin: 'created', status: 'backlog', deleted: false, title: 'BUG-1: The coupon is ignored at checkout.' })
    const made = await item(link.key)
    expect(made).toMatchObject({ type: 'bug', status: 'backlog', title: 'BUG-1: The coupon is ignored at checkout.' })
    const purpose: string = made.description.purpose
    expect(purpose).toContain(`[BUG-1](/o/${c.orgA.slug}/specs/${p.key}/tests/bugs/1)`)
    expect(purpose).toContain('The coupon is ignored at checkout.')
    expect(purpose).toContain('## Steps (TC-1: Checkout applies the coupon)')
    expect(purpose).toContain('1. Do step 1')
    expect(purpose).toContain('## Expected')
    expect(purpose).toContain('2. Step 2 works')
    expect(purpose).toContain('Result: fail. Total stays 40.00')
    expect(made.description.acceptance).toEqual(['TC-1 passes when it is run again.'])
    // the line that names the case has the case as its test, which failed; it does not say "No test"
    const lines = await call(P.editor, 'GET', `${org()}/spec-projects/${p.id}/line-tests?item=${link.key}`)
    expect(lines.body.items?.[0]?.lines).toMatchObject([{ criterion: null, text: 'TC-1 passes when it is run again.', state: 'failed', tests: [{ key: 'TC-1', changed: false, last: { result: 'fail' } }] }])
    const audit = (await auditRows(w.t.admin, A, 'specs.test_bug.updated')).filter((r) => r.target_id === bug.id)
    expect(audit.map((r) => r.details)).toEqual([{ projectId: p.id, bugId: bug.id, bug: 'BUG-1', fields: ['workItems', 'status'], statusFrom: 'unresolved', statusTo: 'planned', workItemId: link.id, workItemOrigin: 'created' }])
  })

  test('Link: an item of the project by key or id, once; another project\'s or an unknown one is refused; 20 at most', async () => {
    const p = await project()
    const bug = await aBug(P.editor, p)
    const x = await anItem(p)
    const linked = await promote(P.editor, bug.id, { workItem: x.key })
    expect([linked.status, linked.body.bug.status, linked.body.bug.workItems.map((l: { key: string; origin: string }) => [l.key, l.origin])]).toEqual([201, 'planned', [[x.key, 'linked']]])
    const again = await promote(P.editor, bug.id, { workItem: x.id })
    expect([again.status, again.body.bug.workItems.length, again.body.bug.version]).toEqual([201, 1, linked.body.bug.version])
    const other = await project()
    const theirs = await anItem(other)
    for (const ref of [theirs.key, theirs.id, `${p.key}-999`, Bun.randomUUIDv7()]) {
      const res = await promote(P.editor, bug.id, { workItem: ref })
      expect(errorOf(res)).toEqual([422, 'invalid_test_bug'])
      expect(res.body.error.details).toMatchObject({ field: 'body.workItem', rule: 'not_in_project' })
    }
    expect(errorOf(await promote(P.editor, bug.id, { workItem: x.key, create: true }))).toEqual([400, 'validation_failed'])
    for (let i = 1; i < 20; i++) expect((await promote(P.editor, bug.id, { workItem: (await anItem(p, `Item ${i}`)).key })).status).toBe(201)
    const full = await promote(P.editor, bug.id, { create: true })
    expect(errorOf(full)).toEqual([422, 'limit_reached'])
    expect(full.body.error.details).toEqual({ limit: 'work_items_per_bug', max: 20 })
  })

  test('two people press Create a work item at one moment: one item is made and the second is told; whoever sees it may make another one', async () => {
    const p = await project()
    const bug = await aBug(P.editor, p)
    const both = await Promise.all([P.editor, P.owner].map((who) => promote(who, bug.id, { create: true, seen: [] })))
    expect(both.map((r) => r.status).sort()).toEqual([201, 409])
    const refused = both.find((r) => r.status === 409)!
    expect(errorOf(refused)).toEqual([409, 'conflict'])
    expect(refused.body.error.details).toEqual({ reason: 'made_meanwhile' })
    const { bug: now } = (await getBug(P.editor, bug.id)).body
    expect([now.workItems.length, now.version, now.status]).toEqual([1, 2, 'planned'])
    expect(await itemCount(p.id)).toBe(1)
    // a page that is older than a linked item is told too; one that shows all of them makes the second item
    const x = await anItem(p)
    expect((await promote(P.editor, bug.id, { workItem: x.key })).status).toBe(201)
    expect(errorOf(await promote(P.owner, bug.id, { create: true, seen: [now.workItems[0].id] }))).toEqual([409, 'conflict'])
    const shown = (await getBug(P.owner, bug.id)).body.bug.workItems.map((i: { id: string }) => i.id)
    expect((await promote(P.owner, bug.id, { create: true, seen: shown })).body.bug.workItems).toHaveLength(3)
    // an item that was taken off since is no reason to refuse, and `seen` goes with `create` only
    expect((await call(P.editor, 'DELETE', `/api/v1/orgs/${A}/test-bugs/${bug.id}/work-items/${x.id}`)).status).toBe(200)
    expect((await promote(P.owner, bug.id, { create: true, seen: [...shown, (await getBug(P.owner, bug.id)).body.bug.workItems.at(-1).id] })).status).toBe(201)
    expect(errorOf(await promote(P.owner, bug.id, { workItem: x.key, seen: [] }))).toEqual([400, 'validation_failed'])
  })

  test('rights: a viewer or commenter gets 403 and nothing is made; making one without specs.workItem.write is refused (403) and makes nothing', async () => {
    const p = await project()
    const bug = await aBug(P.editor, p)
    const items = await itemCount(p.id)
    for (const who of [P.viewer, P.commenter]) {
      expect((await getBug(who, bug.id)).body.mayCreateWorkItem).toBe(false)
      expect(errorOf(await promote(who, bug.id, { create: true }))).toEqual([403, 'forbidden'])
    }
    // the second gate: tests.write without specs.workItem.write (no role gives one without the other today)
    const refused = await w.t.db
      .withOrg(A, (tx) => linkBugWorkItem(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, { userId: P.editor.userId, source: 'person' }, bug.id, { create: true }, false), { userId: P.editor.userId })
      .then(() => null, (err: { status?: number; code?: string }) => [err.status, err.code])
    expect(refused).toEqual([403, 'forbidden'])
    expect(await itemCount(p.id)).toBe(items)
    expect((await getBug(P.editor, bug.id)).body.bug).toMatchObject({ status: 'unresolved', workItems: [] })
  })

  test('removing the last link takes a Planned bug back to Unresolved; a Declined bug keeps its status when linked', async () => {
    const p = await project()
    const bug = await aBug(P.editor, p)
    const x = await anItem(p)
    const linked = (await promote(P.editor, bug.id, { workItem: x.key })).body.bug
    const workItemId = linked.workItems[0].id
    expect(errorOf(await call(P.editor, 'DELETE', `${bugPath(bug.id)}/work-items/${Bun.randomUUIDv7()}`))).toEqual([404, 'not_found'])
    expect(errorOf(await call(P.viewer, 'DELETE', `${bugPath(bug.id)}/work-items/${workItemId}`))).toEqual([403, 'forbidden'])
    const gone = await call(P.editor, 'DELETE', `${bugPath(bug.id)}/work-items/${workItemId}`)
    expect([gone.status, gone.body.bug.status, gone.body.bug.workItems]).toEqual([200, 'unresolved', []])
    const declined = await aBug(P.editor, p)
    await patchBug(P.editor, declined.id, { version: 1, status: 'declined', declinedReason: 'Duplicate' })
    expect((await promote(P.editor, declined.id, { workItem: x.key })).body.bug.status).toBe('declined')
  })
})

// ---- resolution ----

describe('resolution when the work is done', () => {
  beforeAll(nextMinute)

  test('the only linked item moves to Done: the bug is Resolved with a comment that a retest is needed (source automation)', async () => {
    const p = await project()
    const bug = await aBug(P.editor, p)
    const x = await anItem(p)
    await promote(P.editor, bug.id, { workItem: x.key })
    await settle()
    await moveItem(x.key, 'in_progress')
    expect(await settle()).toEqual([null])
    expect((await getBug(P.editor, bug.id)).body.bug.status).toBe('planned')
    await moveItem(x.key, 'done')
    expect(await settle()).toEqual([null])
    const got = (await getBug(P.editor, bug.id)).body.bug
    expect(got.status).toBe('resolved')
    expect(got.resolvedAt).not.toBeNull()
    const comments = (await call(P.editor, 'GET', `${bugPath(bug.id)}/comments`)).body.items
    expect(comments.map((x: { body: string; source: string; authorUserId: string | null }) => [x.body, x.source, x.authorUserId])).toEqual([[resolvedComment([x.key]), 'automation', null]])
    expect(comments[0].body).toContain('Retest')
    expect((await bugEvents(bug.id)).at(-1)).toMatchObject({ field: 'status', old: 'planned', new: 'resolved', source: 'automation', actor: null })
    const audit = (await auditRows(w.t.admin, A, 'specs.test_bug.resolved')).filter((r) => r.target_id === bug.id)
    expect(audit.map((r) => r.details)).toEqual([{ projectId: p.id, bugId: bug.id, bug: bug.key, fields: ['status'], statusFrom: 'planned', statusTo: 'resolved' }])
    // the job again changes nothing
    await moveItem(x.key, 'done')
    await settle()
    expect((await call(P.editor, 'GET', `${bugPath(bug.id)}/comments`)).body.items).toHaveLength(1)
  })

  test('one of two items Done and the other In progress: Planned; both Done: Resolved', async () => {
    const p = await project()
    const bug = await aBug(P.editor, p)
    const [x, y] = [await anItem(p, 'Server'), await anItem(p, 'Client')]
    await promote(P.editor, bug.id, { workItem: x.key })
    await promote(P.editor, bug.id, { workItem: y.key })
    await moveItem(y.key, 'in_progress')
    await moveItem(x.key, 'done')
    await settle()
    expect((await getBug(P.editor, bug.id)).body.bug.status).toBe('planned')
    await moveItem(y.key, 'done')
    await settle()
    expect((await getBug(P.editor, bug.id)).body.bug.status).toBe('resolved')
  })

  test('a Declined bug never changes by itself; an Unresolved one with a Done item resolves; a canceled or deleted item does not count', async () => {
    const p = await project()
    const declined = await aBug(P.editor, p)
    const x = await anItem(p)
    await promote(P.editor, declined.id, { workItem: x.key })
    await patchBug(P.editor, declined.id, { version: 2, status: 'declined', declinedReason: 'Not a bug' })
    await moveItem(x.key, 'done')
    await settle()
    expect((await getBug(P.editor, declined.id)).body.bug.status).toBe('declined')

    // canceled: the other item decides
    const bug = await aBug(P.editor, p)
    const [y, z] = [await anItem(p, 'Kept'), await anItem(p, 'Dropped')]
    await promote(P.editor, bug.id, { workItem: y.key })
    await promote(P.editor, bug.id, { workItem: z.key })
    await moveItem(y.key, 'done')
    await settle()
    expect((await getBug(P.editor, bug.id)).body.bug.status).toBe('planned')
    const cancel = await call(P.editor, 'POST', `${itemPath(z.key)}/cancel`, {})
    expect(cancel.status).toBeLessThan(300)
    await settle()
    expect((await getBug(P.editor, bug.id)).body.bug.status).toBe('resolved')

    // deleted: the item is gone from the count, named as deleted
    const third = await aBug(P.editor, p)
    const [d, e] = [await anItem(p, 'Done one'), await anItem(p, 'Deleted one')]
    await promote(P.editor, third.id, { workItem: d.key })
    await promote(P.editor, third.id, { workItem: e.key })
    await moveItem(d.key, 'done')
    await settle()
    expect((await getBug(P.editor, third.id)).body.bug.status).toBe('planned')
    expect((await call(P.owner, 'DELETE', itemPath(e.key))).status).toBe(204)
    await settle()
    const after = (await getBug(P.editor, third.id)).body.bug
    expect(after.status).toBe('resolved')
    expect(after.workItems.find((l: { key: string }) => l.key === e.key)).toMatchObject({ deleted: true, status: null, title: null })

    // a bug whose only item is canceled is left as it is
    const lone = await aBug(P.editor, p)
    const only = await anItem(p, 'Only')
    await promote(P.editor, lone.id, { workItem: only.key })
    await call(P.editor, 'POST', `${itemPath(only.key)}/cancel`, {})
    await settle()
    expect((await getBug(P.editor, lone.id)).body.bug.status).toBe('planned')
  })

  test('linking an item that is already Done makes the bug Planned, also when the job of its move to Done runs after the link; its next move to Done resolves it', async () => {
    const p = await project()
    const bug = await aBug(P.editor, p)
    const x = await anItem(p)
    await moveItem(x.key, 'done')
    // the move's job has not run yet when the item is linked
    expect((await promote(P.editor, bug.id, { workItem: x.key })).body.bug.status).toBe('planned')
    expect(await settle()).toEqual([null])
    expect((await getBug(P.editor, bug.id)).body.bug.status).toBe('planned')
    expect((await call(P.editor, 'GET', `${bugPath(bug.id)}/comments`)).body.items).toEqual([])
    await moveItem(x.key, 'in_progress')
    await moveItem(x.key, 'done')
    await settle()
    expect((await getBug(P.editor, bug.id)).body.bug.status).toBe('resolved')
  })

  test('removing the one link that was not Done resolves a bug whose other items are Done', async () => {
    const p = await project()
    const bug = await aBug(P.editor, p)
    const [x, y] = [await anItem(p, 'Done'), await anItem(p, 'Open')]
    await promote(P.editor, bug.id, { workItem: x.key })
    const both = (await promote(P.editor, bug.id, { workItem: y.key })).body.bug
    await moveItem(x.key, 'done')
    await settle()
    const yId = both.workItems.find((l: { key: string }) => l.key === y.key).id
    const res = await call(P.editor, 'DELETE', `${bugPath(bug.id)}/work-items/${yId}`)
    expect([res.status, res.body.bug.status]).toEqual([200, 'resolved'])
  })

  test('while specs.tests is off, a Done item resolves nothing (the job passes); the bug is as it was', async () => {
    const p = await project()
    const bug = await aBug(P.editor, p)
    const x = await anItem(p)
    await promote(P.editor, bug.id, { workItem: x.key })
    await settle()
    await setFlag('specs.tests', false)
    try {
      await moveItem(x.key, 'done')
      expect(await settle()).toEqual([null])
    } finally {
      await setFlag('specs.tests', true)
    }
    expect((await getBug(P.editor, bug.id)).body.bug.status).toBe('planned')
  })
})

// ---- the list, comments, history ----

describe('the bug list', () => {
  beforeAll(nextMinute)

  test('filters: status, assignee (id, me, none), reporter (id, me), run, words and keys; newest first; total', async () => {
    const p = await project()
    const { run, execution } = await aRun(p)
    await fail(execution)
    const b1 = await aBug(P.editor, p, { executionId: execution.id, description: 'Coupon lost at checkout', assigneeId: P.editor2.userId })
    const b2 = await aBug(P.editor2, p, { runId: run.id, description: 'Tax rounding wrong' })
    const b3 = await aBug(P.editor, p, { description: 'Footer typo', assigneeId: P.editor.userId })
    await patchBug(P.editor, b3.id, { version: 1, status: 'declined', declinedReason: 'Cosmetic' })
    const q = async (query: Record<string, string>, who = P.editor) => {
      const res = await call(who, 'GET', `${bugsPath(p)}?${new URLSearchParams(query)}`)
      expect(res.status).toBe(200)
      return [res.body.items.map((b: { key: string }) => b.key), res.body.total]
    }
    expect(await q({})).toEqual([[b3.key, b2.key, b1.key], 3])
    expect(await q({ status: 'declined' })).toEqual([[b3.key], 1])
    expect(await q({ status: 'unresolved' })).toEqual([[b2.key, b1.key], 2])
    expect(await q({ assignee: P.editor2.userId })).toEqual([[b1.key], 1])
    expect(await q({ assignee: 'me' })).toEqual([[b3.key], 1])
    expect(await q({ assignee: 'me' }, P.editor2)).toEqual([[b1.key], 1])
    expect(await q({ assignee: 'none' })).toEqual([[b2.key], 1])
    expect(await q({ reporter: P.editor2.userId })).toEqual([[b2.key], 1])
    expect(await q({ reporter: 'me' })).toEqual([[b3.key, b1.key], 2])
    expect(await q({ run: run.id })).toEqual([[b2.key, b1.key], 2])
    expect(await q({ execution: execution.id })).toEqual([[b1.key], 1])
    expect(await q({ q: 'coupon' })).toEqual([[b1.key], 1])
    expect(await q({ q: 'checkout coupon' })).toEqual([[b1.key], 1])
    expect(await q({ q: 'checkout tax' })).toEqual([[], 0])
    expect(await q({ q: 'bug-2' })).toEqual([[b2.key], 1])
    expect(await q({ q: '100%_' })).toEqual([[], 0])
    expect(await q({ run: run.id, reporter: 'me', status: 'unresolved' })).toEqual([[b1.key], 1])
    const page = await call(P.editor, 'GET', `${bugsPath(p)}?limit=2`)
    expect([page.body.items.length, page.body.total, typeof page.body.nextCursor]).toEqual([2, 3, 'string'])
    const rest = await call(P.editor, 'GET', `${bugsPath(p)}?limit=2&cursor=${page.body.nextCursor}`)
    expect([rest.body.items.map((b: { key: string }) => b.key), rest.body.nextCursor]).toEqual([[b1.key], null])
    expect(errorOf(await call(P.editor, 'GET', `${bugsPath(p)}?assignee=nobody`))).toEqual([400, 'validation_failed'])
    // a deleted bug leaves the list; a deleted run is no longer named
    expect((await call(P.admin, 'DELETE', bugPath(b2.id))).status).toBe(200)
    expect(await q({})).toEqual([[b3.key, b1.key], 2])
    expect((await call(P.admin, 'DELETE', `${org()}/test-runs/${run.id}`)).status).toBe(200)
    expect((await getBug(P.editor, b1.id)).body.bug.run).toBeNull()
  })

  test('comments (a commenter may, a viewer may not) and the history (lengths of texts, never the text)', async () => {
    const p = await project()
    const bug = await aBug(P.editor, p)
    const said = await call(P.commenter, 'POST', `${bugPath(bug.id)}/comments`, { body: 'Seen on Safari too' })
    expect([said.status, said.body.comment.source, said.body.comment.authorUserId]).toEqual([201, 'person', P.commenter.userId])
    expect(errorOf(await call(P.viewer, 'POST', `${bugPath(bug.id)}/comments`, { body: 'x' }))).toEqual([403, 'forbidden'])
    expect(errorOf(await call(P.commenter, 'POST', `${bugPath(bug.id)}/comments`, { body: 'token ghp_' + 'a'.repeat(36) }))).toEqual([422, 'secret_in_comment'])
    expect((await call(P.viewer, 'GET', `${bugPath(bug.id)}/comments`)).body.items.map((x: { body: string }) => x.body)).toEqual(['Seen on Safari too'])
    await patchBug(P.editor, bug.id, { version: 1, description: 'A longer description' })
    const history = (await call(P.viewer, 'GET', `${bugPath(bug.id)}/history`)).body.items
    expect(history.map((e: { field: string; new: unknown }) => [e.field, e.new])).toEqual([
      ['created', { status: 'unresolved', fields: ['description', 'status'], evidence: 0 }],
      ['description', { chars: 20 }],
    ])
    expect(JSON.stringify(history)).not.toContain('longer')
    const audit = (await auditRows(w.t.admin, A, 'specs.test_bug.commented')).filter((r) => r.target_id === bug.id)
    expect(audit.map((r) => r.details)).toEqual([{ projectId: p.id, bugId: bug.id, bug: bug.key, commentId: said.body.comment.id, source: 'person', body_chars: 18, mentions: 0 }])
  })

  test('a mention in the discussion tells the person mentioned, never the one who wrote it, and never with the text', async () => {
    const p = await project()
    const bug = await aBug(P.editor, p)
    const mention = (who: Person, name: string) => `@[${name}](user:${who.userId})`
    const mentioned = async (userId: string) =>
      ((await w.t.admin`select payload from notifications where org_id = ${A} and user_id = ${userId} and type = 'specs.test_bug.mentioned' order by created_at, id`) as Array<{ payload: Record<string, unknown> }>).filter((n) => n.payload.bugId === bug.id)
    const posted = await call(P.commenter, 'POST', `${bugPath(bug.id)}/comments`, { body: `Can ${mention(P.admin, 'Ada')} and ${mention(P.viewer, 'Vic')} look? ${mention(P.commenter, 'me')} saw it on Safari.` })
    expect([posted.status, posted.body.comment.mentions]).toEqual([201, [P.admin.userId, P.viewer.userId, P.commenter.userId]])
    for (const who of [P.admin, P.viewer]) {
      expect((await mentioned(who.userId)).map((n) => n.payload)).toEqual([{ projectId: p.id, projectKey: p.key, bugId: bug.id, bugKey: bug.key, actorName: expect.any(String) }])
    }
    expect(await mentioned(P.commenter.userId)).toEqual([])
    expect(JSON.stringify(await mentioned(P.admin.userId))).not.toContain('Safari')
    // a second comment in the same minutes tells the same person once
    expect((await call(P.commenter, 'POST', `${bugPath(bug.id)}/comments`, { body: `${mention(P.admin, 'Ada')} once more` })).status).toBe(201)
    expect((await mentioned(P.admin.userId)).length).toBe(1)
    // a refused comment tells nobody
    expect(errorOf(await call(P.commenter, 'POST', `${bugPath(bug.id)}/comments`, { body: `${mention(P.editor, 'Ed')} token ghp_` + 'a'.repeat(36) }))).toEqual([422, 'secret_in_comment'])
    expect(await mentioned(P.editor.userId)).toEqual([])
  })
})

// ---- rights, tokens, isolation, kill switch ----

describe('rights per role and token', () => {
  beforeAll(nextMinute)

  test('viewer reads; commenter comments; editor files, changes and promotes; only an admin deletes (in a session)', async () => {
    const p = await project()
    const bug = await aBug(P.editor, p)
    expect((await getBug(P.viewer, bug.id)).body.allowed).toEqual(['tests.read'])
    expect((await getBug(P.commenter, bug.id)).body.allowed).toEqual(['tests.read', 'tests.comment'])
    expect((await getBug(P.editor, bug.id)).body.allowed).toEqual(['tests.read', 'tests.comment', 'tests.write'])
    expect((await getBug(P.admin, bug.id)).body.allowed).toEqual(['tests.read', 'tests.comment', 'tests.write', 'tests.manage'])
    for (const who of [P.viewer, P.commenter]) {
      expect(errorOf(await call(who, 'POST', bugsPath(p), { description: 'x' }))).toEqual([403, 'forbidden'])
      expect(errorOf(await patchBug(who, bug.id, { version: 1, title: 'x' }))).toEqual([403, 'forbidden'])
    }
    expect(errorOf(await call(P.editor, 'DELETE', bugPath(bug.id)))).toEqual([403, 'forbidden'])
    const token = await mint(P.admin, ['specs:read', 'specs:write'])
    expect((await call(null, 'DELETE', bugPath(bug.id), undefined, bearer(token))).status).toBe(401)
    expect((await call(P.admin, 'DELETE', bugPath(bug.id))).status).toBe(200)
    for (const path of [bugPath(bug.id), `${bugPath(bug.id)}/history`, `${bugPath(bug.id)}/comments`, `${bugPath(bug.id)}/attachments`]) expect(errorOf(await call(P.admin, 'GET', path))).toEqual([404, 'not_found'])
    expect(errorOf(await patchBug(P.admin, bug.id, { version: 1, title: 'x' }))).toEqual([404, 'not_found'])
    expect(errorOf(await call(P.admin, 'DELETE', bugPath(bug.id)))).toEqual([404, 'not_found'])
    // its number is not used again
    expect((await aBug(P.editor, p)).key).toBe('BUG-2')
    expect((await auditRows(w.t.admin, A, 'specs.test_bug.deleted')).filter((r) => r.target_id === bug.id).map((r) => r.details)).toEqual([{ projectId: p.id, bugId: bug.id, bug: 'BUG-1', fields: ['deleted'] }])
  })

  test('tokens: specs:read reads, specs:write files (source api) and promotes; a person outside the private project gets 404', async () => {
    const p = await project()
    const read = await mint(P.editor, ['specs:read'])
    const write = await mint(P.editor, ['specs:read', 'specs:write'])
    expect(errorOf(await call(null, 'POST', bugsPath(p), { description: 'x' }, bearer(read)))).toEqual([403, 'forbidden'])
    const made = await call(null, 'POST', bugsPath(p), { description: 'From CI' }, bearer(write))
    expect([made.status, made.body.bug.source, made.body.mayCreateWorkItem]).toEqual([201, 'api', true])
    expect((await getBug(null, made.body.bug.id, bearer(read))).body.mayCreateWorkItem).toBe(false)
    expect((await promote(null, made.body.bug.id, { create: true }, bearer(write))).status).toBe(201)
    const stranger = await w.signIn(uniqueEmail('tsb-stranger'))
    await addMember(w, A, stranger, 'editor')
    expect(errorOf(await getBug(stranger, made.body.bug.id))).toEqual([404, 'not_found'])
    expect(errorOf(await call(stranger, 'GET', bugsPath(p)))).toEqual([404, 'not_found'])
  })
})

describe('another organisation', () => {
  beforeAll(nextMinute)

  test("a globex person and token get 404 on A's bugs; row-level security hides the rows", async () => {
    const p = await project()
    const bug = await aBug(P.editor, p, { description: 'Only for A' })
    const x = await anItem(p)
    await promote(P.editor, bug.id, { workItem: x.key })
    const token = await mint(P.outsider, ['specs:read', 'specs:write'], B)
    for (const [who, headers] of [
      [P.outsider, undefined],
      [null, bearer(token)],
    ] as const) {
      expect(errorOf(await getBug(who, bug.id, headers))).toEqual([404, 'not_found'])
      expect(errorOf(await call(who, 'GET', bugPath(bug.id, B), undefined, headers))).toEqual([404, 'not_found'])
      expect(errorOf(await patchBug(who, bug.id, { version: 2, title: 'B' }, headers))).toEqual([404, 'not_found'])
      expect(errorOf(await call(who, 'GET', bugsPath(p), undefined, headers))).toEqual([404, 'not_found'])
      expect(errorOf(await call(who, 'POST', bugsPath(p), { description: 'B' }, headers))).toEqual([404, 'not_found'])
      expect(errorOf(await promote(who, bug.id, { create: true }, headers))).toEqual([404, 'not_found'])
      expect(errorOf(await call(who, 'POST', `${bugPath(bug.id)}/comments`, { body: 'B' }, headers))).toEqual([404, 'not_found'])
    }
    // B's own bug cannot name A's execution or work item
    const bp = await w.t.db.withOrg(
      B,
      async (tx) => (await createProject(tx, sctx, { userId: P.outsider.userId, source: 'person' }, { name: 'B bugs', key: 'BBUG', description: '', visibility: 'private' })).id,
      { userId: P.outsider.userId },
    )
    const theirs = await call(P.outsider, 'POST', `${org(B)}/spec-projects/${bp}/test-bugs`, { description: 'B bug' })
    expect(theirs.status).toBe(201)
    const cross = await call(P.outsider, 'POST', `${org(B)}/test-bugs/${theirs.body.bug.id}/work-items`, { workItem: x.id })
    expect(cross.body.error.details).toMatchObject({ field: 'body.workItem', rule: 'not_in_project' })
    const seen = await w.t.db.withOrg(B, async (tx) => {
      const bugs = await tx.sql`select id from test_bugs where id = ${bug.id}`
      const links = await tx.sql`select bug_id from test_bug_work_items where bug_id = ${bug.id}`
      const evs = await tx.sql`select id from test_bug_events where bug_id = ${bug.id}`
      return bugs.length + links.length + evs.length
    })
    expect(seen).toBe(0)
    expect((await getBug(P.editor, bug.id)).body.bug.title).toBe('')
  })
})

describe('the kill switch specs.tests', () => {
  beforeAll(nextMinute)

  test('off: every bug route and fileBug answer 403 feature_disabled and nothing changes; on again: the bug is back as it was', async () => {
    const p = await project()
    const { execution } = await aRun(p)
    const bug = await aBug(P.editor, p)
    await setFlag('specs.tests', false)
    try {
      const answers = [
        await call(P.editor, 'GET', bugsPath(p)),
        await call(P.editor, 'POST', bugsPath(p), { description: 'Off' }),
        await getBug(P.editor, bug.id),
        await patchBug(P.editor, bug.id, { version: 1, title: 'Off' }),
        await promote(P.editor, bug.id, { create: true }),
        await call(P.editor, 'GET', `${bugPath(bug.id)}/history`),
        await call(P.editor, 'POST', `${bugPath(bug.id)}/comments`, { body: 'Off' }),
        await call(P.admin, 'DELETE', bugPath(bug.id)),
        await call(P.editor, 'PATCH', execPath(execution.id), { version: execution.version, result: 'fail', comment: 'x', fileBug: { description: 'Off' } }),
      ]
      for (const res of answers) expect(errorOf(res)).toEqual([403, 'feature_disabled'])
    } finally {
      await setFlag('specs.tests', true)
    }
    const got = await getBug(P.editor, bug.id)
    expect([got.status, got.body.bug.title, got.body.bug.version]).toEqual([200, '', 1])
    expect(await bugCount(p.id)).toBe(1)
  })
})
