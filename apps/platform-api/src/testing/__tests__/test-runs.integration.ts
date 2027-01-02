/**
 * TST-3 on PostgreSQL through platform-api's routes: test runs and their results. Making a run of Active cases (Draft,
 * Deprecated, deleted and other projects' cases refused or skipped), the case copies, results and their comments,
 * resetting to Untested (evidence deleted in the same change), the next Untested execution, starting and ending a run
 * (results locked after), adding cases, assigning testers and their notifications, rights per role, per tester and per
 * token, version conflicts and double clicks, the lists' filters and groups, the CSV export, deleting a run, a tester
 * who leaves the project, organisation isolation and row-level security, and the kill switch `specs.tests`. Run by
 * `bun run test:platform testing` with TEST_DATABASE_URL.
 *
 * The world's clock does not move by itself; each describe moves it a minute on so the per-minute rate limits of the
 * people of this file start again.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { answeredOrWaiting } from '../../../test/helpers/at-once.ts'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { addTestRunCases, assignTestExecutions } from '../runs.ts'
import { sameTable } from '../../../test/helpers/spreadsheet-tables.ts'

setDefaultTimeout(60_000)

const DAY_MS = 86_400_000

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
/** owner, admin: of the organisation; editor, editor2, commenter, viewer: roles on the project; stranger: an organisation editor with no role on the (private) project; outsider: B's owner. */
const P = {} as Record<'owner' | 'admin' | 'editor' | 'editor2' | 'commenter' | 'viewer' | 'stranger' | 'outsider', Person>
let keys = 0

// ---- helpers ----

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => w.call(who, method, path, body, headers)
const step = (n: number) => ({ action: `Do step ${n}`, expected: `Step ${n} works` })
const errorOf = (res: Answer) => [res.status, res.body.error?.code]

/** A private project of A with the people of this file in their roles. */
async function project(): Promise<{ id: string; key: string }> {
  const key = `TR${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  const id = await w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Runs ${key}`, key, description: 'TST-3', visibility: 'private' })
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

const runsPath = (p: Pick<Project, 'id'>, orgId = A) => `${org(orgId)}/spec-projects/${p.id}/test-runs`
const runPath = (id: string, orgId = A) => `${org(orgId)}/test-runs/${id}`
const execPath = (id: string, orgId = A) => `${org(orgId)}/test-executions/${id}`

/** A case made by the editor through the route, with `status`; its id, key and number. */
async function aCase(p: Project, status: 'draft' | 'active' | 'deprecated' = 'active', title = 'A case'): Promise<{ id: string; key: string; number: number }> {
  const res = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/test-cases`, { title, steps: [step(1), step(2)], status })
  if (res.status !== 201) throw new Error(`case create answered ${res.status} ${res.text}`)
  return res.body.testCase
}

async function cases(p: Project, n: number, status: 'draft' | 'active' | 'deprecated' = 'active') {
  const out = []
  for (let i = 0; i < n; i++) out.push(await aCase(p, status, `Case ${i + 1}`))
  return out
}

/** A run made by `who`; the answer's run and its executions by case number. */
async function aRun(who: Person, p: Project, body: Record<string, unknown>): Promise<{ run: any; executions: any[] }> {
  const res = await call(who, 'POST', runsPath(p), { name: 'Release 2.4', ...body })
  if (res.status !== 201) throw new Error(`run create answered ${res.status} ${res.text}`)
  return { run: res.body.run, executions: await executionsOf(who, res.body.run.id) }
}

async function executionsOf(who: Person, runId: string, query: Record<string, string> = {}): Promise<any[]> {
  const res = await call(who, 'GET', `${runPath(runId)}/executions?${new URLSearchParams(query)}`)
  if (res.status !== 200) throw new Error(`executions answered ${res.status} ${res.text}`)
  return res.body.items
}

const record = (who: Person | null, id: string, body: Record<string, unknown>, headers?: Record<string, string>) => call(who, 'PATCH', execPath(id), body, headers)
const getExec = (who: Person | null, id: string, headers?: Record<string, string>) => call(who, 'GET', execPath(id), undefined, headers)
const getRun = (who: Person | null, id: string, headers?: Record<string, string>) => call(who, 'GET', runPath(id), undefined, headers)

/** A PLT-14 token of `who` in `orgId` with `scopes`. */
async function mint(who: Person, scopes: string[], orgId = A): Promise<string> {
  const at = new Date(w.clock.now)
  const { token } = await w.t.db.withOrg(orgId, (tx) =>
    insertToken(tx, { kind: 'personal', userId: who.userId, name: `runs ${Math.random()}`, scopes, serviceRole: null, createdBy: who.userId, createdAt: at, expiresAt: new Date(at.getTime() + 30 * DAY_MS) }),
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
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `TST-3 test: ${key} ${on ? 'on' : 'off'}` },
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

const liveEvidence = async (executionId: string) =>
  ((await w.t.admin`select id from spec_attachments where target_type = 'test_execution' and target_id = ${executionId} and deleted_at is null`) as unknown[]).length

const execEvents = async (executionId: string) =>
  (await w.t.admin`select field, old, new, source, actor_user_id as "actor" from test_execution_events where execution_id = ${executionId} order by at, id`) as Array<{ field: string; old: unknown; new: unknown; source: string; actor: string | null }>

const notices = async (userId: string) =>
  (await w.t.admin`select payload, dedupe_key as "dedupeKey" from notifications where org_id = ${A} and user_id = ${userId} and type = 'specs.test_run.assigned' order by created_at, id`) as Array<{ payload: Record<string, unknown>; dedupeKey: string }>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'tsr')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const k of ['editor2', 'commenter', 'stranger'] as const) {
    P[k] = await w.signIn(uniqueEmail(`tsr-${k}`))
    await addMember(w, A, P[k], 'editor')
  }
  await w.t.admin`update users set display_name = 'Eddie Editor' where id = ${P.editor.userId}`
  await w.t.admin`update users set display_name = 'Erin Editor' where id = ${P.editor2.userId}`
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
})

afterAll(async () => {
  await w?.close()
})

// ---- making a run ----

describe('making a run', () => {
  test('5 Active and 1 Draft case through Select all (skipInactive): 5 Untested executions, the Draft one named as skipped', async () => {
    const p = await project()
    const active = await cases(p, 5)
    const draft = await aCase(p, 'draft', 'Still a draft')
    const res = await call(P.editor, 'POST', runsPath(p), { name: '  Release 2.4  ', environment: 'staging, build 2.4.1', caseIds: [...active.map((x) => x.id), draft.id], skipInactive: true })
    expect(res.status).toBe(201)
    expect(res.body.run).toMatchObject({ name: 'Release 2.4', environment: 'staging, build 2.4.1', status: 'draft', version: 1, startedAt: null, completedAt: null })
    expect(res.body.run.owner).toEqual({ id: P.editor.userId, name: 'Eddie Editor' })
    expect(res.body.run.counts).toEqual({ untested: 5, pass: 0, fail: 0, blocked: 0, skipped: 0, invalid: 0, total: 5 })
    expect(res.body.skipped).toEqual([{ caseId: draft.id, key: draft.key, reason: 'draft' }])
    expect(res.body.mayManage).toBe(true)
    const executions = await executionsOf(P.viewer, res.body.run.id)
    expect(executions.map((e) => [e.caseKey, e.result, e.tester, e.caseChanged, e.caseDeleted])).toEqual(active.map((x) => [x.key, 'untested', null, false, false]))
    const audit = (await auditRows(w.t.admin, A, 'specs.test_run.created')).filter((r) => r.target_id === res.body.run.id)
    expect(audit.map((r) => [r.actor_id, r.details])).toEqual([[P.editor.userId, { projectId: p.id, runId: res.body.run.id, cases: 5, skipped: 1 }]])
  })

  test('without skipInactive, Draft, Deprecated, deleted and other projects\' cases are refused (422 cases_not_active naming each) and nothing is made', async () => {
    const p = await project()
    const other = await project()
    const [ok] = await cases(p, 1)
    const draft = await aCase(p, 'draft')
    const old = await aCase(p, 'deprecated')
    const gone = await aCase(p)
    expect((await call(P.admin, 'DELETE', `${org()}/test-cases/${gone.id}`)).status).toBe(200)
    const elsewhere = await aCase(other)
    const missing = Bun.randomUUIDv7()
    const res = await call(P.editor, 'POST', runsPath(p), { name: 'R', caseIds: [ok!.id, draft.id, old.id, gone.id, elsewhere.id, missing] })
    expect(errorOf(res)).toEqual([422, 'cases_not_active'])
    expect(res.body.error.details.cases).toEqual([
      { caseId: draft.id, key: draft.key, reason: 'draft' },
      { caseId: old.id, key: old.key, reason: 'deprecated' },
      { caseId: gone.id, key: gone.key, reason: 'deleted' },
      { caseId: elsewhere.id, key: null, reason: 'deleted' },
      { caseId: missing, key: null, reason: 'deleted' },
    ])
    expect((await call(P.editor, 'GET', runsPath(p))).body.total).toBe(0)
  })

  test('the name: required, one line, at most 200 characters; other scripts and emoji are kept; an empty run is allowed', async () => {
    const p = await project()
    expect(errorOf(await call(P.editor, 'POST', runsPath(p), { caseIds: [] }))).toEqual([422, 'invalid_test_run'])
    const blank = await call(P.editor, 'POST', runsPath(p), { name: '   ' })
    expect(blank.body.error.details).toMatchObject({ field: 'body.name', rule: 'required' })
    expect((await call(P.editor, 'POST', runsPath(p), { name: 'two\nlines' })).body.error.details).toMatchObject({ field: 'body.name', rule: 'single_line' })
    expect((await call(P.editor, 'POST', runsPath(p), { name: 'x'.repeat(201) })).body.error.details).toMatchObject({ field: 'body.name', rule: 'max_chars', max: 200 })
    expect((await call(P.editor, 'POST', runsPath(p), { name: 'R', environment: 'e'.repeat(201) })).body.error.details).toMatchObject({ field: 'body.environment', rule: 'max_chars', max: 200 })
    expect(errorOf(await call(P.editor, 'POST', runsPath(p), { name: 'x'.repeat(5000) }))).toEqual([400, 'validation_failed'])
    const name = '回归 Régression 🧪'.padEnd(200, '界')
    const ok = await call(P.editor, 'POST', runsPath(p), { name })
    expect([ok.status, ok.body.run.name, ok.body.run.counts.total]).toEqual([201, name, 0])
    expect((await call(P.editor, 'GET', runsPath(p))).body.total).toBe(1)
  })

  test('a case named twice is refused by the binder; 500 ids at most', async () => {
    const p = await project()
    const [x] = await cases(p, 1)
    expect(errorOf(await call(P.editor, 'POST', runsPath(p), { name: 'R', caseIds: [x!.id, x!.id] }))).toEqual([400, 'validation_failed'])
    const many = Array.from({ length: 501 }, () => Bun.randomUUIDv7())
    expect(errorOf(await call(P.editor, 'POST', runsPath(p), { name: 'R', caseIds: many }))).toEqual([400, 'validation_failed'])
  })

  test('with an Idempotency-Key, a retried create makes one run', async () => {
    const p = await project()
    const [x] = await cases(p, 1)
    const headers = { 'idempotency-key': `tsr-${Date.now()}-${Math.random()}` }
    const a = await call(P.editor, 'POST', runsPath(p), { name: 'Once', caseIds: [x!.id] }, headers)
    const b = await call(P.editor, 'POST', runsPath(p), { name: 'Once', caseIds: [x!.id] }, headers)
    expect([a.status, b.status]).toEqual([201, 201])
    expect(b.body.run.id).toBe(a.body.run.id)
    expect((await call(P.editor, 'GET', runsPath(p))).body.total).toBe(1)
  })

  test('testers: one for all and one per case; a tester who may not write tests is refused; each tester is told once, never the one acting', async () => {
    const p = await project()
    const [x, y, z] = await cases(p, 3)
    const viewerTester = await call(P.editor, 'POST', runsPath(p), { name: 'R', caseIds: [x!.id], testerId: P.viewer.userId })
    expect(errorOf(viewerTester)).toEqual([422, 'invalid_test_run'])
    expect(viewerTester.body.error.details).toMatchObject({ field: 'body.testerId', rule: 'not_a_writer' })
    expect((await call(P.editor, 'POST', runsPath(p), { name: 'R', caseIds: [x!.id], testers: [{ caseId: y!.id, testerId: P.editor2.userId }] })).body.error.details).toMatchObject({
      field: 'body.testers.0.caseId',
      rule: 'not_in_run',
    })
    const before = (await notices(P.editor2.userId)).length
    const { run, executions } = await aRun(P.editor, p, { caseIds: [x!.id, y!.id, z!.id], testerId: P.editor2.userId, testers: [{ caseId: y!.id, testerId: P.editor.userId }, { caseId: z!.id, testerId: null }] })
    expect(executions.map((e) => e.tester?.id ?? null)).toEqual([P.editor2.userId, P.editor.userId, null])
    const told = (await notices(P.editor2.userId)).slice(before)
    expect(told.map((n) => n.payload)).toEqual([{ projectId: p.id, projectKey: p.key, runId: run.id, actorName: 'Eddie Editor' }])
    expect((await notices(P.editor.userId)).filter((n) => n.payload.runId === run.id)).toEqual([])
  })
})

// ---- the copy of a case ----

describe('an execution keeps the case as it was', () => {
  beforeAll(nextMinute)

  test("editing the case after the run started leaves the execution's steps; the execution says the case changed since", async () => {
    const p = await project()
    const [x] = await cases(p, 1)
    const { executions } = await aRun(P.editor, p, { caseIds: [x!.id] })
    const e = executions[0]
    expect((await record(P.editor, e.id, { version: 1, result: 'pass' })).status).toBe(200)
    // a label change only: not a change of what the case checks
    expect((await call(P.editor, 'PATCH', `${org()}/test-cases/${x!.id}`, { version: 1, labels: ['smoke'] })).status).toBe(200)
    expect((await getExec(P.viewer, e.id)).body.execution.caseChanged).toBe(false)
    const changed = await call(P.editor, 'PATCH', `${org()}/test-cases/${x!.id}`, { version: 2, title: 'Renamed', steps: [{ action: 'New action', expected: 'New result' }] })
    expect(changed.status).toBe(200)
    const got = await getExec(P.viewer, e.id)
    expect(got.body.execution).toMatchObject({ caseTitle: 'Case 1', caseSteps: [step(1), step(2)], caseChanged: true, caseDeleted: false })
    // deleting the case keeps the execution and its copy
    expect((await call(P.admin, 'DELETE', `${org()}/test-cases/${x!.id}`)).status).toBe(200)
    const after = await getExec(P.viewer, e.id)
    expect(after.body.execution).toMatchObject({ caseTitle: 'Case 1', caseChanged: false, caseDeleted: true, result: 'pass' })
  })
})

// ---- results ----

describe('recording results', () => {
  beforeAll(nextMinute)

  test('Fail without a comment is refused (422 comment_required); with a comment it is saved, starts the Draft run and points to the next Untested execution', async () => {
    const p = await project()
    const cs = await cases(p, 4)
    const { run, executions } = await aRun(P.editor, p, { caseIds: cs.map((x) => x.id), testerId: P.editor.userId, testers: [{ caseId: cs[2]!.id, testerId: P.editor2.userId }] })
    const [e1, e2, e3, e4] = executions
    expect(errorOf(await record(P.editor, e2.id, { version: 1, result: 'fail' }))).toEqual([422, 'comment_required'])
    expect(errorOf(await record(P.editor, e2.id, { version: 1, result: 'blocked', comment: '   ' }))).toEqual([422, 'comment_required'])
    for (const result of ['skipped', 'invalid']) expect(errorOf(await record(P.editor, e2.id, { version: 1, result }))).toEqual([422, 'comment_required'])
    w.clock.now += 1000
    const res = await record(P.editor, e2.id, { version: 1, result: 'fail', comment: '  Step 2 shows **an error**  ' })
    expect(res.status).toBe(200)
    // the answer is read after the run started
    expect(res.body.execution).toMatchObject({ result: 'fail', comment: 'Step 2 shows **an error**', hasComment: true, runStatus: 'in_progress', recordedSource: 'person', version: 2 })
    expect(res.body.execution.recordedBy).toEqual({ id: P.editor.userId, name: 'Eddie Editor' })
    expect(res.body.execution.startedAt).toBe(res.body.execution.finishedAt)
    // the next Untested execution of the same tester: after this one (e3 is Erin's), then from the start
    expect(res.body.nextUntestedId).toBe(e4.id)
    expect(res.body.mayRecord).toBe(true)
    const started = (await getRun(P.viewer, run.id)).body.run
    expect(started).toMatchObject({ status: 'in_progress', counts: { untested: 3, fail: 1, total: 4 } })
    expect((await auditRows(w.t.admin, A, 'specs.test_run.started')).filter((r) => r.target_id === run.id).map((r) => r.details.by)).toEqual(['first_result'])
    const last = await record(P.editor, e4.id, { version: 1, result: 'pass' })
    expect([last.status, last.body.execution.comment, last.body.nextUntestedId]).toEqual([200, '', e1.id])
    const first = await record(P.editor, e1.id, { version: 1, result: 'pass' })
    expect(first.body.nextUntestedId).toBeNull()
    // the history and the audit entry carry results and lengths, never the comment's text
    expect((await execEvents(e2.id)).map((x) => [x.field, x.old, x.new, x.source])).toEqual([
      ['result', 'untested', 'fail', 'person'],
      ['comment', { chars: 0 }, { chars: 25 }, 'person'],
    ])
    const audit = (await auditRows(w.t.admin, A, 'specs.test_execution.recorded')).filter((r) => r.target_id === e2.id)
    expect(audit.map((r) => r.details)).toEqual([{ projectId: p.id, runId: run.id, executionId: e2.id, caseId: cs[1]!.id, case: cs[1]!.key, resultFrom: 'untested', resultTo: 'fail', source: 'person', comment_chars: 25 }])
    expect(JSON.stringify(audit)).not.toContain('an error')
    expect(e3.tester.id).toBe(P.editor2.userId)
  })

  test('a comment of 10,000 characters (emoji too) is kept, 10,001 refused; control characters refused; a comment on Pass is optional', async () => {
    const p = await project()
    const cs = await cases(p, 2)
    const { executions } = await aRun(P.editor, p, { caseIds: cs.map((x) => x.id) })
    const [e1, e2] = executions
    const tooLong = await record(P.editor, e1.id, { version: 1, result: 'fail', comment: 'x'.repeat(10_001) })
    expect([...errorOf(tooLong), tooLong.body.error.details.rule]).toEqual([422, 'invalid_test_run', 'max_chars'])
    expect((await record(P.editor, e1.id, { version: 1, result: 'fail', comment: 'bell\u0007' })).body.error.details).toMatchObject({ field: 'body.comment', rule: 'control_characters' })
    const long = '🐞'.repeat(10_000)
    const ok = await record(P.editor, e1.id, { version: 1, result: 'fail', comment: long })
    expect([ok.status, ok.body.execution.comment]).toEqual([200, long])
    const pass = await record(P.editor, e2.id, { version: 1, result: 'pass', comment: 'Fine on Safari 18 ✅' })
    expect([pass.status, pass.body.execution.comment]).toEqual([200, 'Fine on Safari 18 ✅'])
    // clearing the comment of a Fail is refused; changing it alone is fine
    expect(errorOf(await record(P.editor, e1.id, { version: 2, comment: '' }))).toEqual([422, 'comment_required'])
    const edited = await record(P.editor, e1.id, { version: 2, comment: 'Shorter' })
    expect([edited.status, edited.body.execution.result, edited.body.execution.comment, edited.body.execution.finishedAt]).toEqual([200, 'fail', 'Shorter', ok.body.execution.finishedAt])
  })

  test("a comment that holds a key is refused and saves nothing; the organisation's rules for personal data hold for it, and for the bug that was filed with its words (DSI-6)", async () => {
    const p = await project()
    const cs = await cases(p, 2)
    const { run, executions } = await aRun(P.editor, p, { caseIds: cs.map((x) => x.id) })
    const [e1, e2] = executions
    // put together here, so that no scanner of this repository takes it for a key
    const key = `sk_live_${'a1B2c3D4e5F6g7H8i9J0'}`
    const refused = await record(P.editor, e1.id, { version: 1, result: 'fail', comment: `Sent with ${key}: 200` })
    expect(errorOf(refused)).toEqual([422, 'secret_in_comment'])
    expect(JSON.stringify(refused.body)).not.toContain(key)
    expect((await getRun(P.editor, run.id)).body.run).toMatchObject({ status: 'draft', counts: { untested: 2 } })
    const rule = async (email: string) => {
      const res = await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/settings/personal-data`, { policy: { person_name: 'ask', email, phone: 'ask', address: 'ask', birth_date: 'ask', iban: 'ask', card: 'ask', national_id: 'ask', ip_address: 'allow' } })
      if (res.status >= 300) throw new Error(`policy ${res.status} ${res.text}`)
    }
    const comment = 'The receipt went to m.nyberg@web-post.net twice.'
    try {
      await rule('refuse')
      expect(errorOf(await record(P.editor, e1.id, { version: 1, result: 'fail', comment }))).toEqual([422, 'personal_data_refused'])
      await rule('mask')
      const ok = await record(P.editor, e1.id, { version: 1, result: 'fail', comment, fileBug: { description: comment } })
      expect([ok.status, ok.body.execution.result]).toEqual([200, 'fail'])
      expect(ok.body.execution.comment).toStartWith('The receipt went to ')
      expect(ok.body.execution.comment).not.toContain('nyberg')
      const bugs = (await w.call(P.editor, 'GET', `/api/v1/orgs/${A}/spec-projects/${p.id}/test-bugs`)).body.items
      const bug = (await w.call(P.editor, 'GET', `/api/v1/orgs/${A}/test-bugs/${bugs[0].id}`)).body.bug
      expect(bug.description).toBe(ok.body.execution.comment)
    } finally {
      await rule('ask')
    }
    // what the rules ask about is a person's choice: the page's hint offers to hide it
    expect((await record(P.editor, e2.id, { version: 1, result: 'fail', comment })).body.execution.comment).toBe(comment)
  })

  test('the same result again changes nothing; Pass after Fail keeps the first start and moves the finish', async () => {
    const p = await project()
    const [x] = await cases(p, 1)
    const { executions } = await aRun(P.editor, p, { caseIds: [x!.id] })
    const e = executions[0]
    // the tester opened it two minutes after the run was made, and recorded 90 seconds later
    w.clock.now += 120_000
    const startedAt = new Date(w.clock.now - 90_000).toISOString()
    const fail = await record(P.editor, e.id, { version: 1, result: 'fail', comment: 'Broken', startedAt })
    expect(fail.body.execution.startedAt).toBe(startedAt)
    const same = await record(P.editor, e.id, { version: 2, result: 'fail' })
    expect([same.status, same.body.execution.version]).toEqual([200, 2])
    w.clock.now += 5_000
    const pass = await record(P.editor, e.id, { version: 2, result: 'pass' })
    expect(pass.body.execution).toMatchObject({ result: 'pass', comment: 'Broken', startedAt, finishedAt: new Date(w.clock.now).toISOString() })
  })

  test('startedAt is kept between the execution\'s creation and now (a clock ahead or far behind is clamped)', async () => {
    const p = await project()
    const cs = await cases(p, 2)
    const { executions } = await aRun(P.editor, p, { caseIds: cs.map((x) => x.id) })
    w.clock.now += 10_000
    const ahead = await record(P.editor, executions[0].id, { version: 1, result: 'pass', startedAt: new Date(w.clock.now + 3_600_000).toISOString() })
    expect(ahead.body.execution.startedAt).toBe(new Date(w.clock.now).toISOString())
    const behind = await record(P.editor, executions[1].id, { version: 1, result: 'pass', startedAt: '2001-01-01T00:00:00.000Z' })
    expect(new Date(behind.body.execution.startedAt).getTime()).toBeGreaterThanOrEqual(new Date(w.clock.now - 10_000 - 5_000).getTime())
    expect(new Date(behind.body.execution.startedAt).getTime()).toBeLessThanOrEqual(w.clock.now)
  })

  test('back to Untested clears the comment, the times and who recorded it, and deletes the evidence in the same change', async () => {
    const p = await project()
    const [x, y] = await cases(p, 2)
    const { run, executions } = await aRun(P.editor, p, { caseIds: [x!.id, y!.id] })
    const [e, other] = executions
    await record(P.editor, e.id, { version: 1, result: 'fail', comment: 'With a screenshot' })
    await evidence(p, e.id)
    await evidence(p, e.id)
    const kept = await evidence(p, other.id)
    expect(await liveEvidence(e.id)).toBe(2)
    expect((await record(P.editor, e.id, { version: 2, result: 'untested', comment: 'Why' })).body.error.details).toMatchObject({ field: 'body.comment', rule: 'untested' })
    const reset = await record(P.editor, e.id, { version: 2, result: 'untested' })
    expect(reset.status).toBe(200)
    expect(reset.body.execution).toMatchObject({ result: 'untested', comment: '', hasComment: false, startedAt: null, finishedAt: null, recordedBy: null, recordedSource: null })
    expect(await liveEvidence(e.id)).toBe(0)
    expect(await liveEvidence(other.id)).toBe(1)
    expect(kept).toBeTruthy()
    expect((await execEvents(e.id)).slice(-3).map((x) => [x.field, x.old, x.new])).toEqual([
      ['result', 'fail', 'untested'],
      ['comment', { chars: 17 }, { chars: 0 }],
      ['evidence', { count: 2 }, { count: 0 }],
    ])
    const audit = (await auditRows(w.t.admin, A, 'specs.test_execution.recorded')).filter((r) => r.target_id === e.id).at(-1)
    expect(audit?.details).toMatchObject({ resultFrom: 'fail', resultTo: 'untested', evidence_deleted: 2, comment_chars: 0 })
    // the run stays in progress
    expect((await getRun(P.editor, run.id)).body.run.status).toBe('in_progress')
  })

  test('a version read before someone else changed it answers 409 version_conflict with the execution now; two saves at once: one wins', async () => {
    const p = await project()
    const [x] = await cases(p, 1)
    const { executions } = await aRun(P.editor, p, { caseIds: [x!.id] })
    const e = executions[0]
    const [a, b] = await Promise.all([record(P.editor, e.id, { version: 1, result: 'pass' }), record(P.owner, e.id, { version: 1, result: 'fail', comment: 'No' })])
    expect([a.status, b.status].sort()).toEqual([200, 409])
    const lost = a.status === 409 ? a : b
    expect(lost.body.error.code).toBe('version_conflict')
    expect(lost.body.error.details.current.version).toBe(2)
    expect((await execEvents(e.id)).filter((x) => x.field === 'result')).toHaveLength(1)
  })
})

// ---- rights ----

describe('who may record, assign and end', () => {
  beforeAll(nextMinute)

  test('a viewer and a commenter read runs and results but record nothing (403); someone without a role gets 404', async () => {
    const p = await project()
    const [x] = await cases(p, 1)
    const { run, executions } = await aRun(P.editor, p, { caseIds: [x!.id] })
    const e = executions[0]
    for (const who of [P.viewer, P.commenter]) {
      const got = await getExec(who, e.id)
      expect([got.status, got.body.mayRecord, got.body.mayAssign]).toEqual([200, false, false])
      expect((await getRun(who, run.id)).body.mayManage).toBe(false)
      expect(errorOf(await record(who, e.id, { version: 1, result: 'pass' }))).toEqual([403, 'forbidden'])
      expect(errorOf(await call(who, 'POST', runsPath(p), { name: 'R' }))).toEqual([403, 'forbidden'])
      expect(errorOf(await call(who, 'POST', `${runPath(run.id)}/start`))).toEqual([403, 'forbidden'])
      expect((await call(who, 'GET', `${runPath(run.id)}/export.csv`)).status).toBe(200)
    }
    expect(errorOf(await getRun(P.stranger, run.id))).toEqual([404, 'not_found'])
    expect(errorOf(await getExec(P.stranger, e.id))).toEqual([404, 'not_found'])
    expect(errorOf(await call(P.stranger, 'GET', runsPath(p)))).toEqual([404, 'not_found'])
    expect((await getRun(null, run.id)).status).toBe(401)
  })

  test("an editor records on their own and on nobody's execution, not on another tester's; the run's owner and an admin record on anyone's", async () => {
    const p = await project()
    const cs = await cases(p, 4)
    const { executions } = await aRun(P.editor, p, { caseIds: cs.map((x) => x.id), testers: [{ caseId: cs[0]!.id, testerId: P.editor2.userId }, { caseId: cs[1]!.id, testerId: P.editor.userId }] })
    const [ofErin, ofEddie, nobodys, fourth] = executions
    // Erin (editor2) is not the run's owner
    expect((await getExec(P.editor2, ofEddie.id)).body.mayRecord).toBe(false)
    expect(errorOf(await record(P.editor2, ofEddie.id, { version: 1, result: 'pass' }))).toEqual([403, 'forbidden'])
    expect((await record(P.editor2, nobodys.id, { version: 1, result: 'pass' })).status).toBe(200)
    expect((await record(P.editor2, ofErin.id, { version: 1, result: 'pass' })).status).toBe(200)
    // Eddie owns the run: he records on Erin's
    expect((await record(P.editor, ofErin.id, { version: 2, result: 'fail', comment: 'Seen on my machine' })).status).toBe(200)
    // an admin records on anyone's
    expect((await record(P.admin, ofEddie.id, { version: 1, result: 'blocked', comment: 'Sandbox down' })).status).toBe(200)
    // only the owner or an admin gives an execution to a tester, here or in bulk
    expect(errorOf(await record(P.editor2, fourth.id, { version: 1, testerId: P.editor2.userId }))).toEqual([403, 'forbidden'])
    const given = await record(P.editor, fourth.id, { version: 1, testerId: P.editor2.userId })
    expect([given.status, given.body.execution.tester.id]).toEqual([200, P.editor2.userId])
  })

  test('assigning: the owner or an admin, up to 500 executions of the run, all or nothing; a tester who may not write tests is refused; one notice per batch', async () => {
    const p = await project()
    const cs = await cases(p, 3)
    const other = await aRun(P.editor, p, { caseIds: [cs[0]!.id] })
    const { run, executions } = await aRun(P.editor, p, { caseIds: cs.map((x) => x.id) })
    const ids = executions.map((e) => e.id)
    const path = `${runPath(run.id)}/executions/assign`
    expect(errorOf(await call(P.editor2, 'POST', path, { ids, testerId: P.editor2.userId }))).toEqual([403, 'forbidden'])
    const foreign = await call(P.editor, 'POST', path, { ids: [...ids, other.executions[0].id], testerId: P.editor2.userId })
    expect(errorOf(foreign)).toEqual([404, 'not_found'])
    expect(foreign.body.error.details.missing).toEqual([other.executions[0].id])
    expect((await executionsOf(P.editor, run.id)).every((e) => e.tester === null)).toBe(true)
    expect((await call(P.editor, 'POST', path, { ids, testerId: P.viewer.userId })).body.error.details).toMatchObject({ field: 'body.testerId', rule: 'not_a_writer' })
    const before = (await notices(P.editor2.userId)).length
    const done = await call(P.editor, 'POST', path, { ids, testerId: P.editor2.userId })
    expect([done.status, done.body.changed]).toEqual([200, 3])
    expect((await notices(P.editor2.userId)).length - before).toBe(1)
    // the same again changes nothing and tells nobody
    expect((await call(P.admin, 'POST', path, { ids, testerId: P.editor2.userId })).body.changed).toBe(0)
    expect((await notices(P.editor2.userId)).length - before).toBe(1)
    const back = await call(P.admin, 'POST', path, { ids: [ids[0]], testerId: null })
    expect(back.body.changed).toBe(1)
    expect((await executionsOf(P.editor, run.id, { tester: 'none' })).map((e) => e.id)).toEqual([ids[0]])
    const audit = (await auditRows(w.t.admin, A, 'specs.test_executions.assigned')).filter((r) => r.target_id === run.id)
    expect(audit.map((r) => [r.actor_id, r.details.count, r.details.changed, r.details.testerId])).toEqual([
      [P.editor.userId, 3, 3, P.editor2.userId],
      [P.admin.userId, 1, 1, null],
    ])
  })

  test('a result is recorded while the owner gives the same tests to somebody: the tester is told of the change, and neither ends as a deadlock', async () => {
    const p = await project()
    const cs = await cases(p, 2)
    const { run, executions } = await aRun(P.editor, p, { caseIds: cs.map((x) => x.id) })
    const env = { audit: w.deps.auditSink, now: () => w.clock.now }
    let recorded: Promise<Answer> | undefined
    const given = await w.t.db.withOrg(
      A,
      async (tx) => {
        // the owner's change has the run and comes to its executions a moment later
        await tx.named('test.hold_run')`select 1 from test_runs where id = ${run.id} for update`
        recorded = record(P.editor, executions[0].id, { version: 1, result: 'pass' })
        expect(await answeredOrWaiting(w, recorded)).toBe('waiting')
        return assignTestExecutions(tx, env, { userId: P.editor.userId, source: 'person' }, run.id, { ids: executions.map((e) => e.id), testerId: P.editor2.userId }, { manage: false })
      },
      { userId: P.editor.userId },
    )
    expect(given).toEqual({ changed: 2 })
    const late = await recorded!
    expect(errorOf(late)).toEqual([409, 'version_conflict'])
    expect(late.body.error.details.current).toMatchObject({ version: 2, result: 'untested', tester: { id: P.editor2.userId } })
    expect((await record(P.editor, executions[0].id, { version: 2, result: 'pass' })).status).toBe(200)
  })

  test('ending: refused to someone who is not the owner or an admin (403); by the owner it answers the counts, Completed, and every later change answers 409 run_completed', async () => {
    const p = await project()
    const cs = await cases(p, 3)
    const { run, executions } = await aRun(P.editor, p, { caseIds: cs.map((x) => x.id) })
    // a Draft run cannot be ended
    expect(errorOf(await call(P.editor, 'POST', `${runPath(run.id)}/end`))).toEqual([409, 'run_not_in_progress'])
    await record(P.editor, executions[0].id, { version: 1, result: 'pass' })
    await record(P.editor, executions[1].id, { version: 1, result: 'fail', comment: 'Broken' })
    expect(errorOf(await call(P.editor2, 'POST', `${runPath(run.id)}/end`))).toEqual([403, 'forbidden'])
    expect(errorOf(await call(P.viewer, 'POST', `${runPath(run.id)}/end`))).toEqual([403, 'forbidden'])
    const ended = await call(P.editor, 'POST', `${runPath(run.id)}/end`)
    expect(ended.status).toBe(200)
    expect(ended.body.run).toMatchObject({ status: 'completed', counts: { untested: 1, pass: 1, fail: 1, total: 3 } })
    expect(ended.body.run.completedBy).toEqual({ id: P.editor.userId, name: 'Eddie Editor' })
    expect((await auditRows(w.t.admin, A, 'specs.test_run.completed')).filter((r) => r.target_id === run.id).map((r) => r.details)).toEqual([
      { projectId: p.id, runId: run.id, untested: 1, pass: 1, fail: 1, blocked: 0, skipped: 0, invalid: 0 },
    ])
    // locked
    expect(errorOf(await record(P.editor, executions[0].id, { version: 2, result: 'fail', comment: 'Late' }))).toEqual([409, 'run_completed'])
    expect(errorOf(await record(P.admin, executions[2].id, { version: 1, result: 'pass' }))).toEqual([409, 'run_completed'])
    expect(errorOf(await record(P.editor, executions[1].id, { version: 2, result: 'untested' }))).toEqual([409, 'run_completed'])
    expect(errorOf(await call(P.editor, 'PATCH', runPath(run.id), { version: ended.body.run.version, name: 'Late' }))).toEqual([409, 'run_completed'])
    expect(errorOf(await call(P.editor, 'POST', `${runPath(run.id)}/cases`, { caseIds: [cs[0]!.id] }))).toEqual([409, 'run_completed'])
    expect(errorOf(await call(P.editor, 'POST', `${runPath(run.id)}/executions/assign`, { ids: [executions[0].id], testerId: null }))).toEqual([409, 'run_completed'])
    expect(errorOf(await call(P.editor, 'POST', `${runPath(run.id)}/start`))).toEqual([409, 'run_completed'])
    const again = await call(P.editor, 'POST', `${runPath(run.id)}/end`)
    expect([...errorOf(again), again.body.error.details.status]).toEqual([409, 'run_not_in_progress', 'completed'])
    const got = await getExec(P.editor, executions[2].id)
    expect([got.body.mayRecord, got.body.mayAssign, got.body.execution.runStatus]).toEqual([false, false, 'completed'])
    expect((await call(P.editor, 'GET', `${runPath(run.id)}/executions`)).body.mayManage).toBe(false)
  })

  test("an admin ends anyone's run; End run twice at once ends it once", async () => {
    const p = await project()
    const [x] = await cases(p, 1)
    const { run } = await aRun(P.editor, p, { caseIds: [x!.id] })
    expect((await call(P.editor2, 'POST', `${runPath(run.id)}/start`)).status).toBe(200)
    const answers = await Promise.all([call(P.admin, 'POST', `${runPath(run.id)}/end`), call(P.editor, 'POST', `${runPath(run.id)}/end`)])
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409])
    expect((await auditRows(w.t.admin, A, 'specs.test_run.completed')).filter((r) => r.target_id === run.id)).toHaveLength(1)
  })

  test('the run\'s details: an editor renames it; only the owner or an admin gives it to someone else, who must write tests; a stale version answers 409', async () => {
    const p = await project()
    const { run } = await aRun(P.editor, p, {})
    const renamed = await call(P.editor2, 'PATCH', runPath(run.id), { version: 1, name: 'Release 2.5', environment: 'prod' })
    expect([renamed.status, renamed.body.run.name, renamed.body.run.environment, renamed.body.run.version]).toEqual([200, 'Release 2.5', 'prod', 2])
    expect(errorOf(await call(P.editor2, 'PATCH', runPath(run.id), { version: 2, ownerId: P.editor2.userId }))).toEqual([403, 'forbidden'])
    expect((await call(P.editor, 'PATCH', runPath(run.id), { version: 2, ownerId: P.viewer.userId })).body.error.details).toMatchObject({ field: 'body.ownerId', rule: 'not_a_writer' })
    const stale = await call(P.editor, 'PATCH', runPath(run.id), { version: 1, name: 'Old' })
    expect([...errorOf(stale), stale.body.error.details.current.name]).toEqual([409, 'version_conflict', 'Release 2.5'])
    const given = await call(P.editor, 'PATCH', runPath(run.id), { version: 2, ownerId: P.editor2.userId })
    expect([given.status, given.body.run.owner.id, given.body.mayManage]).toEqual([200, P.editor2.userId, false])
    expect((await getRun(P.editor2, run.id)).body.mayManage).toBe(true)
    const same = await call(P.editor2, 'PATCH', runPath(run.id), { version: 3, name: 'Release 2.5' })
    expect([same.status, same.body.run.version]).toEqual([200, 3])
    expect((await auditRows(w.t.admin, A, 'specs.test_run.updated')).filter((r) => r.target_id === run.id).map((r) => r.details.fields)).toEqual([['name', 'environment'], ['owner']])
  })
})

// ---- adding cases ----

describe('adding cases', () => {
  beforeAll(nextMinute)

  test('new Active cases are added; one the run has keeps its result; Draft ones are refused or skipped; a tester for them needs the owner or an admin', async () => {
    const p = await project()
    const cs = await cases(p, 3)
    const draft = await aCase(p, 'draft')
    const { run, executions } = await aRun(P.editor, p, { caseIds: [cs[0]!.id] })
    await record(P.editor, executions[0].id, { version: 1, result: 'pass' })
    const path = `${runPath(run.id)}/cases`
    expect(errorOf(await call(P.editor2, 'POST', path, { caseIds: [cs[1]!.id, draft.id] }))).toEqual([422, 'cases_not_active'])
    expect(errorOf(await call(P.editor2, 'POST', path, { caseIds: [cs[1]!.id], testerId: P.editor2.userId }))).toEqual([403, 'forbidden'])
    const added = await call(P.editor2, 'POST', path, { caseIds: [cs[0]!.id, cs[1]!.id, cs[2]!.id, draft.id], skipInactive: true })
    expect(added.status).toBe(200)
    expect([added.body.added, added.body.already, added.body.skipped]).toEqual([2, 1, [{ caseId: draft.id, key: draft.key, reason: 'draft' }]])
    expect(added.body.run.counts).toMatchObject({ pass: 1, untested: 2, total: 3 })
    const after = await executionsOf(P.editor, run.id)
    expect(after.map((e) => [e.caseKey, e.result])).toEqual([
      [cs[0]!.key, 'pass'],
      [cs[1]!.key, 'untested'],
      [cs[2]!.key, 'untested'],
    ])
    // nothing new: no activity, the version stays
    const v = (await getRun(P.editor, run.id)).body.run.version
    const none = await call(P.editor, 'POST', path, { caseIds: [cs[1]!.id] })
    expect([none.body.added, none.body.already, none.body.run.version]).toEqual([0, 1, v])
  })

  test('a run holds at most its limit of executions (422 limit_reached, executions_per_run) and nothing is added past it', async () => {
    const p = await project()
    const cs = await cases(p, 4)
    const { run } = await aRun(P.editor, p, { caseIds: [cs[0]!.id, cs[1]!.id] })
    const env = { audit: w.deps.auditSink, now: () => w.clock.now, limits: { executionsPerRun: 3 } }
    const refused = await w.t.db
      .withOrg(A, (tx) => addTestRunCases(tx, env, { userId: P.editor.userId, source: 'person' }, run.id, { caseIds: [cs[2]!.id, cs[3]!.id] }, { manage: false }), { userId: P.editor.userId })
      .catch((e: { code?: string; details?: unknown }) => [e.code, e.details])
    expect(refused).toEqual(['limit_reached', { limit: 'executions_per_run', max: 3, current: 2 }])
    const ok = await w.t.db.withOrg(A, (tx) => addTestRunCases(tx, env, { userId: P.editor.userId, source: 'person' }, run.id, { caseIds: [cs[2]!.id] }, { manage: false }), { userId: P.editor.userId })
    expect(ok.added).toBe(1)
  })
})

// ---- lists ----

describe('the lists', () => {
  beforeAll(nextMinute)

  test('runs: newest first, with their counts; filters by words, status, owner and creation time; pages', async () => {
    const p = await project()
    const [x] = await cases(p, 1)
    const first = await aRun(P.editor, p, { name: 'Smoke 1', caseIds: [x!.id] })
    w.clock.now += 1000
    const second = await aRun(P.editor2, p, { name: 'Regression 100%_done' })
    w.clock.now += 1000
    const third = await aRun(P.editor, p, { name: 'Smoke 2' })
    await call(P.editor, 'POST', `${runPath(third.run.id)}/start`)
    const all = await call(P.viewer, 'GET', runsPath(p))
    expect(all.body.items.map((r: { name: string }) => r.name)).toEqual(['Smoke 2', 'Regression 100%_done', 'Smoke 1'])
    expect(all.body.items[2].counts).toMatchObject({ untested: 1, total: 1 })
    expect(all.body.allowed).toEqual(['tests.read'])
    const q = (query: Record<string, string>, who = P.editor) => call(who, 'GET', `${runsPath(p)}?${new URLSearchParams(query)}`)
    expect((await q({ q: 'smoke' })).body.items.map((r: { name: string }) => r.name)).toEqual(['Smoke 2', 'Smoke 1'])
    expect((await q({ q: '2 smoke' })).body.items.map((r: { name: string }) => r.name)).toEqual(['Smoke 2'])
    expect((await q({ q: '100%_' })).body.total).toBe(1)
    expect((await q({ q: '%' })).body.total).toBe(1)
    expect((await q({ status: 'in_progress' })).body.items.map((r: { id: string }) => r.id)).toEqual([third.run.id])
    expect((await q({ owner: 'me' }, P.editor2)).body.items.map((r: { id: string }) => r.id)).toEqual([second.run.id])
    expect((await q({ owner: P.editor.userId })).body.total).toBe(2)
    expect((await q({ createdAfter: new Date(w.clock.now - 1500).toISOString() })).body.items.map((r: { id: string }) => r.id)).toEqual([third.run.id, second.run.id])
    expect((await q({ createdBefore: new Date(w.clock.now - 1500).toISOString() })).body.items.map((r: { id: string }) => r.id)).toEqual([first.run.id])
    const page1 = await q({ limit: '2' })
    expect([page1.body.items.length, page1.body.total]).toEqual([2, 3])
    const page2 = await q({ limit: '2', cursor: page1.body.nextCursor })
    expect([page2.body.items.map((r: { id: string }) => r.id), page2.body.nextCursor]).toEqual([[first.run.id], null])
    expect(errorOf(await q({ cursor: 'not-a-cursor' }))).toEqual([400, 'validation_failed'])
  })

  test('executions: by case number; filters by words or key, result and tester; grouped by result or tester with the counts of the whole list', async () => {
    const p = await project()
    const cs = []
    for (const title of ['Pay by card', 'Pay by voucher', 'Add to cart', 'Remove 50%_ items']) cs.push(await aCase(p, 'active', title))
    const { run, executions } = await aRun(P.editor, p, { caseIds: cs.map((x) => x.id), testers: [{ caseId: cs[0]!.id, testerId: P.editor2.userId }, { caseId: cs[1]!.id, testerId: P.editor.userId }] })
    await record(P.editor, executions[0].id, { version: 1, result: 'fail', comment: 'Card declined' })
    await record(P.editor, executions[1].id, { version: 1, result: 'pass' })
    const list = (query: Record<string, string>, who = P.editor) => call(who, 'GET', `${runPath(run.id)}/executions?${new URLSearchParams(query)}`)
    expect((await list({ q: 'pay' })).body.items.map((e: { caseTitle: string }) => e.caseTitle)).toEqual(['Pay by card', 'Pay by voucher'])
    expect((await list({ q: cs[2]!.key.toLowerCase() })).body.items.map((e: { caseKey: string }) => e.caseKey)).toEqual([cs[2]!.key])
    expect((await list({ q: 'card pay' })).body.items.map((e: { caseTitle: string }) => e.caseTitle)).toEqual(['Pay by card'])
    expect((await list({ q: '50%_' })).body.total).toBe(1)
    expect((await list({ result: 'untested' })).body.total).toBe(2)
    expect((await list({ tester: 'me' })).body.items.map((e: { id: string }) => e.id)).toEqual([executions[1].id])
    expect((await list({ tester: 'none' })).body.total).toBe(2)
    expect((await list({ tester: P.editor2.userId })).body.items[0].hasComment).toBe(true)
    const byResult = await list({ groupBy: 'result' })
    expect(byResult.body.groups).toEqual([
      { value: 'untested', count: 2 },
      { value: 'pass', count: 1 },
      { value: 'fail', count: 1 },
    ])
    expect(byResult.body.items.map((e: { result: string }) => e.result)).toEqual(['untested', 'untested', 'pass', 'fail'])
    const byTester = await list({ groupBy: 'tester', limit: '1' })
    expect(byTester.body.groups).toEqual([
      { value: P.editor.userId, count: 1 },
      { value: P.editor2.userId, count: 1 },
      { value: null, count: 2 },
    ])
    expect([byTester.body.items.length, byTester.body.total, typeof byTester.body.nextCursor]).toEqual([1, 4, 'string'])
    expect(byTester.body.mayManage).toBe(true)
    expect((await list({}, P.editor2)).body.mayManage).toBe(false)
  })

  test('untested tests that are answered while they are read page by page: each is read once, in every order, also after a tester got another name (#2538)', async () => {
    for (const groupBy of ['none', 'result', 'tester']) {
      const p = await project()
      const cs = await cases(p, 7)
      const { run, executions } = await aRun(P.editor, p, { caseIds: cs.map((x) => x.id), testers: [0, 3, 5].map((i) => ({ caseId: cs[i]!.id, testerId: (i === 3 ? P.editor : P.editor2).userId })) })
      const seen: string[] = []
      for (let cursor: string | null = null; ;) {
        const page = await call(P.editor, 'GET', `${runPath(run.id)}/executions?${new URLSearchParams({ result: 'untested', groupBy, limit: '2', ...(cursor && { cursor }) })}`)
        expect(page.status).toBe(200)
        for (const { id, version } of page.body.items) {
          seen.push(id)
          expect((await record(P.editor, id, { version, result: 'pass' })).status).toBe(200)
        }
        cursor = page.body.nextCursor
        if (!cursor) break
      }
      expect([groupBy, seen.toSorted()]).toEqual([groupBy, executions.map((e) => e.id).toSorted()])
      // the whole run by the same order, one at a time
      const whole = (await executionsOf(P.editor, run.id, { groupBy })).map((e) => e.id)
      const one: string[] = []
      for (let cursor: string | null = null; ;) {
        const page = await call(P.editor, 'GET', `${runPath(run.id)}/executions?${new URLSearchParams({ groupBy, limit: '1', ...(cursor && { cursor }) })}`)
        one.push(...page.body.items.map((e: { id: string }) => e.id))
        cursor = page.body.nextCursor
        if (!cursor) break
        // the tester of the last row has another name from now on, which stands at the same place
        if (groupBy === 'tester') await w.t.admin`update users set display_name = display_name || ' ' where id = ${P.editor2.userId}`
      }
      expect(one).toEqual(whole)
      expect(errorOf(await call(P.editor, 'GET', `${runPath(run.id)}/executions?cursor=${Buffer.from("n.none..5' or true").toString('base64url')}`))).toEqual([400, 'validation_failed'])
    }
  })

  test("a case's executions in every run, newest run first; a deleted run is left out", async () => {
    const p = await project()
    const [x] = await cases(p, 1)
    const one = await aRun(P.editor, p, { name: 'One', caseIds: [x!.id] })
    w.clock.now += 1000
    const two = await aRun(P.editor, p, { name: 'Two', caseIds: [x!.id] })
    w.clock.now += 1000
    const three = await aRun(P.editor, p, { name: 'Three', caseIds: [x!.id] })
    await record(P.editor, two.executions[0].id, { version: 1, result: 'pass' })
    expect((await call(P.admin, 'DELETE', runPath(three.run.id))).status).toBe(200)
    const res = await call(P.viewer, 'GET', `${org()}/test-cases/${x!.id}/executions`)
    expect(res.body.items.map((e: { runName: string; result: string }) => [e.runName, e.result])).toEqual([
      ['Two', 'pass'],
      ['One', 'untested'],
    ])
    expect(res.body.items[1].runId).toBe(one.run.id)
  })
})

// ---- export ----

describe('the CSV export', () => {
  beforeAll(nextMinute)

  test('every execution whatever the filters; a comment starting with = arrives as text; named after the run; audited', async () => {
    const p = await project()
    const cs = await cases(p, 3)
    const { run, executions } = await aRun(P.editor, p, { name: 'Release 2.4 / smoke', caseIds: cs.map((x) => x.id), testerId: P.editor.userId })
    await record(P.editor, executions[0].id, { version: 1, result: 'fail', comment: '=HYPERLINK("https://evil.test","click")' })
    await record(P.editor, executions[1].id, { version: 1, result: 'pass', comment: 'Line one\nLine "two", with a comma' })
    expect((await executionsOf(P.editor, run.id, { result: 'fail' })).length).toBe(1)
    const res = await call(P.viewer, 'GET', `${runPath(run.id)}/export.csv`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename*=UTF-8''${encodeURIComponent('Release-2.4-smoke.csv')}`)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const lines = res.text.replace(/^\uFEFF/, '').split('\r\n')
    expect(lines[0]).toBe('Case,Title,Steps,Result,Tester,Comment,Started,Finished,Duration (seconds),Recorded by')
    expect(lines[1]).toContain(`${cs[0]!.key},Case 1,`)
    expect(lines[1]).toContain(`,Fail,Eddie Editor,"'=HYPERLINK(""https://evil.test"",""click"")",`)
    expect(res.text).toContain('"Line one\nLine ""two"", with a comma"')
    expect(lines.filter((l) => /^TC-\d+,/.test(l))).toHaveLength(3)
    expect(lines.at(-1)).toBe('')
    const audit = (await auditRows(w.t.admin, A, 'specs.test_run.exported')).filter((r) => r.target_id === run.id)
    expect(audit.map((r) => [r.actor_id, r.details])).toEqual([[P.viewer.userId, { projectId: p.id, runId: run.id, rows: 3 }]])
    expect(sameTable((await call(P.viewer, 'GET', `${runPath(run.id)}/export.csv?separator=semicolon`)).text, res.text)).toHaveLength(4)
  })
})

// ---- deleting, leaving, isolation, tokens, kill switch ----

describe('deleting a run', () => {
  beforeAll(nextMinute)

  test('an admin deletes a run (an editor may not, nor a token): it leaves the lists, its executions answer 404 and its evidence is deleted', async () => {
    const p = await project()
    const [x] = await cases(p, 1)
    const { run, executions } = await aRun(P.editor, p, { caseIds: [x!.id] })
    await evidence(p, executions[0].id)
    expect(errorOf(await call(P.editor, 'DELETE', runPath(run.id)))).toEqual([403, 'forbidden'])
    const token = await mint(P.admin, ['specs:read', 'specs:write'])
    expect((await call(null, 'DELETE', runPath(run.id), undefined, bearer(token))).status).toBe(401)
    expect((await call(P.admin, 'DELETE', runPath(run.id))).status).toBe(200)
    expect(errorOf(await getRun(P.admin, run.id))).toEqual([404, 'not_found'])
    expect(errorOf(await getExec(P.admin, executions[0].id))).toEqual([404, 'not_found'])
    expect(errorOf(await record(P.admin, executions[0].id, { version: 1, result: 'pass' }))).toEqual([404, 'not_found'])
    expect(errorOf(await call(P.admin, 'GET', `${runPath(run.id)}/export.csv`))).toEqual([404, 'not_found'])
    expect(errorOf(await call(P.admin, 'DELETE', runPath(run.id)))).toEqual([404, 'not_found'])
    expect((await call(P.admin, 'GET', runsPath(p))).body.total).toBe(0)
    expect(await liveEvidence(executions[0].id)).toBe(0)
    expect((await auditRows(w.t.admin, A, 'specs.test_run.deleted')).filter((r) => r.target_id === run.id).map((r) => r.details)).toEqual([{ projectId: p.id, runId: run.id, executions: 1 }])
  })
})

describe('a tester who leaves the project', () => {
  beforeAll(nextMinute)

  test('stops being the tester of their Untested executions in runs not completed; recorded results and completed runs keep them', async () => {
    const p = await project()
    const cs = await cases(p, 3)
    const open = await aRun(P.editor, p, { caseIds: [cs[0]!.id, cs[1]!.id], testerId: P.editor2.userId })
    const done = await aRun(P.editor, p, { caseIds: [cs[2]!.id], testerId: P.editor2.userId })
    await record(P.editor2, open.executions[0].id, { version: 1, result: 'pass' })
    await record(P.editor2, done.executions[0].id, { version: 1, result: 'pass' })
    // a second Untested one in the completed run is kept too
    await call(P.editor, 'POST', `${runPath(done.run.id)}/cases`, { caseIds: [cs[0]!.id], testerId: P.editor2.userId })
    expect((await call(P.editor, 'POST', `${runPath(done.run.id)}/end`)).status).toBe(200)
    expect((await call(P.owner, 'DELETE', `${org()}/spec-projects/${p.id}/members/${P.editor2.userId}`)).status).toBeLessThan(300)
    const after = await executionsOf(P.editor, open.run.id)
    expect(after.map((e) => [e.result, e.tester?.id ?? null])).toEqual([
      ['pass', P.editor2.userId],
      ['untested', null],
    ])
    expect((await executionsOf(P.editor, done.run.id)).map((e) => e.tester?.id ?? null)).toEqual([P.editor2.userId, P.editor2.userId])
    expect((await execEvents(open.executions[1].id)).at(-1)).toMatchObject({ field: 'tester', old: P.editor2.userId, new: null, source: 'system', actor: null })
  })
})

describe('another organisation and tokens', () => {
  beforeAll(nextMinute)

  test("a globex person and token get 404 on A's run, executions and export; row-level security hides the rows", async () => {
    const p = await project()
    const [x] = await cases(p, 1)
    const { run, executions } = await aRun(P.editor, p, { name: 'Only for A', caseIds: [x!.id] })
    const token = await mint(P.outsider, ['specs:read', 'specs:write'], B)
    for (const [who, headers] of [
      [P.outsider, undefined],
      [null, bearer(token)],
    ] as const) {
      expect(errorOf(await getRun(who, run.id, headers))).toEqual([404, 'not_found'])
      expect(errorOf(await call(who, 'GET', runPath(run.id, B), undefined, headers))).toEqual([404, 'not_found'])
      expect(errorOf(await getExec(who, executions[0].id, headers))).toEqual([404, 'not_found'])
      expect(errorOf(await record(who, executions[0].id, { version: 1, result: 'pass' }, headers))).toEqual([404, 'not_found'])
      expect(errorOf(await call(who, 'GET', `${runPath(run.id)}/export.csv`, undefined, headers))).toEqual([404, 'not_found'])
      expect(errorOf(await call(who, 'GET', runsPath(p), undefined, headers))).toEqual([404, 'not_found'])
      expect(errorOf(await call(who, 'POST', `${runPath(run.id)}/end`, undefined, headers))).toEqual([404, 'not_found'])
    }
    const seen = await w.t.db.withOrg(B, async (tx) => {
      const runs = await tx.sql`select id from test_runs where id = ${run.id}`
      const execs = await tx.sql`select id from test_executions where run_id = ${run.id}`
      const evs = await tx.sql`select id from test_execution_events where run_id = ${run.id}`
      return runs.length + execs.length + evs.length
    })
    expect(seen).toBe(0)
    expect((await getExec(P.editor, executions[0].id)).body.execution.result).toBe('untested')
  })

  test("tokens: specs:read reads and exports, specs:write records (source api); an admin's token does not manage another's run", async () => {
    const p = await project()
    const [x] = await cases(p, 1)
    const { run, executions } = await aRun(P.editor, p, { caseIds: [x!.id] })
    const read = await mint(P.editor, ['specs:read'])
    const write = await mint(P.editor, ['specs:write'])
    const adminBoth = await mint(P.admin, ['specs:read', 'specs:write'])
    expect((await getRun(null, run.id, bearer(read))).body.allowed).toEqual(['tests.read'])
    expect((await call(null, 'GET', `${runPath(run.id)}/export.csv`, undefined, bearer(read))).status).toBe(200)
    expect(errorOf(await record(null, executions[0].id, { version: 1, result: 'pass' }, bearer(read)))).toEqual([403, 'forbidden'])
    const res = await record(null, executions[0].id, { version: 1, result: 'pass' }, bearer(write))
    expect([res.status, res.body.execution.recordedSource]).toEqual([200, 'api'])
    expect((await getRun(null, run.id, bearer(adminBoth))).body.mayManage).toBe(false)
    expect(errorOf(await call(null, 'POST', `${runPath(run.id)}/end`, undefined, bearer(adminBoth)))).toEqual([403, 'forbidden'])
    // the owner's own token ends their run
    expect((await call(null, 'POST', `${runPath(run.id)}/end`, undefined, bearer(await mint(P.editor, ['specs:read', 'specs:write'])))).status).toBe(200)
  })
})

describe('the kill switch specs.tests', () => {
  beforeAll(nextMinute)

  test('off: every run route answers 403 feature_disabled and nothing changes; on again: the run is back as it was', async () => {
    const p = await project()
    const [x] = await cases(p, 1)
    const { run, executions } = await aRun(P.editor, p, { caseIds: [x!.id] })
    await setFlag('specs.tests', false)
    try {
      const answers = [
        await call(P.editor, 'GET', runsPath(p)),
        await call(P.editor, 'POST', runsPath(p), { name: 'Off' }),
        await getRun(P.editor, run.id),
        await call(P.editor, 'GET', `${runPath(run.id)}/executions`),
        await call(P.editor, 'GET', `${runPath(run.id)}/export.csv`),
        await getExec(P.editor, executions[0].id),
        await record(P.editor, executions[0].id, { version: 1, result: 'pass' }),
        await call(P.editor, 'POST', `${runPath(run.id)}/start`),
        await call(P.editor, 'GET', `${org()}/test-cases/${x!.id}/executions`),
      ]
      for (const res of answers) expect(errorOf(res)).toEqual([403, 'feature_disabled'])
    } finally {
      await setFlag('specs.tests', true)
    }
    const got = await getRun(P.editor, run.id)
    expect([got.status, got.body.run.status, got.body.run.counts.untested]).toEqual([200, 'draft', 1])
  })
})
