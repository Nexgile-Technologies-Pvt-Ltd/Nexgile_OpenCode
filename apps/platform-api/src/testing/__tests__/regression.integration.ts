/**
 * TST-7 on PostgreSQL through platform-api's routes: **Create regression test** (`POST …/test-bugs/:bugId/regression-case`).
 * A bug filed from an execution gives a Draft case with the execution's copy of the case's preconditions and steps,
 * the bug's expected behaviour as the last expected result and the case's criteria, linked both ways (criterion 1); a
 * bug without an execution gives one empty step, and the case cannot be made Active until it is filled in (criterion
 * 3). Then the title's ending and its limit, a description that says nothing expected, the history, idempotency,
 * the limit of 50 cases a bug, deleted cases and bugs, rights per role and token, another organisation and row-level
 * security, and the kill switch `specs.tests`. Run by `bun run test:platform regression` with TEST_DATABASE_URL.
 *
 * The world's clock does not move by itself; each describe moves it a minute on so the per-minute rate limits of the
 * people of this file start again.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { createSpec, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'

setDefaultTimeout(60_000)

const DAY_MS = 86_400_000

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
/** owner, admin: of the organisation; editor, commenter, viewer: roles on the project; outsider: B's owner. */
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'outsider', Person>
let keys = 0

const REQUIREMENTS = ['# Requirements Document: Theme', '', '## Requirements', '', '### Requirement 1: Dark mode', '', '#### Acceptance Criteria', '', '1. WHEN a person picks dark mode THE SYSTEM SHALL keep it after a reload', ''].join('\n')

// ---- helpers ----

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => w.call(who, method, path, body, headers)
const errorOf = (res: Answer) => [res.status, res.body.error?.code]

/** A private project of A with the people of this file in their roles, and a spec `theme` with criterion 1.1. */
async function project(): Promise<{ id: string; key: string; slug: string }> {
  const key = `RG${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Regression ${key}`, key, description: 'TST-7', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.commenter.userId, 'commenter')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      const spec = await createSpec(tx, sctx, actor, p.id, { name: 'Theme', type: 'feature', markdown: { requirements: REQUIREMENTS } })
      return { id: p.id, key, slug: spec.spec.slug }
    },
    { userId: P.owner.userId },
  )
}

type Project = Awaited<ReturnType<typeof project>>

const bugsPath = (p: Pick<Project, 'id'>, orgId = A) => `${org(orgId)}/spec-projects/${p.id}/test-bugs`
const bugPath = (id: string, orgId = A) => `${org(orgId)}/test-bugs/${id}`
const casePath = (id: string, orgId = A) => `${org(orgId)}/test-cases/${id}`
const regress = (who: Person | null, bugId: string, headers?: Record<string, string>, orgId = A) => call(who, 'POST', `${bugPath(bugId, orgId)}/regression-case`, undefined, headers)

/** A run of one Active case (two steps, checking theme:1.1) made by the editor; the run, its case and its execution. */
async function aRun(p: Project): Promise<{ testCase: any; execution: any }> {
  const made = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/test-cases`, {
    title: 'Dark mode stays',
    preconditions: 'Signed in as an Editor',
    steps: [
      { action: 'Pick dark mode', expected: 'The page is dark' },
      { action: 'Reload the page', expected: 'The page reloads' },
    ],
    status: 'active',
    criteria: [`${p.slug}:1.1`],
  })
  if (made.status !== 201) throw new Error(`case create answered ${made.status} ${made.text}`)
  const run = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/test-runs`, { name: 'Release 3', caseIds: [made.body.testCase.id] })
  if (run.status !== 201) throw new Error(`run create answered ${run.status} ${run.text}`)
  const execs = await call(P.editor, 'GET', `${org()}/test-runs/${run.body.run.id}/executions`)
  const execution = execs.body.items[0]
  const failed = await call(P.editor, 'PATCH', `${org()}/test-executions/${execution.id}`, { version: execution.version, result: 'fail', comment: 'It went light' })
  if (failed.status !== 200) throw new Error(`record answered ${failed.status} ${failed.text}`)
  return { testCase: made.body.testCase, execution: failed.body.execution }
}

/** A bug filed by the editor through the route. */
async function aBug(p: Project, body: Record<string, unknown> = {}): Promise<any> {
  const res = await call(P.editor, 'POST', bugsPath(p), { description: 'The page goes light after a reload', ...body })
  if (res.status !== 201) throw new Error(`bug create answered ${res.status} ${res.text}`)
  return res.body.bug
}

/** A PLT-14 token of `who` in `orgId` with `scopes`. */
async function mint(who: Person, scopes: string[], orgId = A): Promise<string> {
  const at = new Date(w.clock.now)
  const { token } = await w.t.db.withOrg(orgId, (tx) =>
    insertToken(tx, { kind: 'personal', userId: who.userId, name: `regression ${Math.random()}`, scopes, serviceRole: null, createdBy: who.userId, createdAt: at, expiresAt: new Date(at.getTime() + 30 * DAY_MS) }),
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
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `TST-7 test: ${key} ${on ? 'on' : 'off'}` },
  )
  await w.deps.flags.refresh()
}

const nextMinute = () => {
  w.clock.now += 61_000
}

const caseCount = async (projectId: string) => ((await w.t.admin`select count(*)::int as n from test_cases where project_id = ${projectId}`) as Array<{ n: number }>)[0]!.n
const linksOf = async (bugId: string) => (await w.t.admin`select case_id as "caseId", origin, linked_by as "by" from test_bug_cases where bug_id = ${bugId} order by linked_at, case_id`) as Array<{ caseId: string; origin: string; by: string | null }>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'trg')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.commenter = await w.signIn(uniqueEmail('trg-commenter'))
  await addMember(w, A, P.commenter, 'editor')
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
})

afterAll(async () => {
  await w?.close()
})

describe('Create regression test from a bug filed from an execution (criterion 1)', () => {
  beforeAll(nextMinute)

  test("a Draft case with the execution's preconditions and steps, the bug's expected behaviour last, the case's criteria, linked both ways", async () => {
    const p = await project()
    const { testCase, execution } = await aRun(p)
    // the case changes after the run: the regression case takes the steps as they were run
    const edited = await call(P.editor, 'PATCH', casePath(testCase.id), { version: testCase.version, steps: [{ action: 'Open settings', expected: 'Settings open' }] })
    expect(edited.status).toBe(200)
    const bug = await aBug(p, { executionId: execution.id, title: 'Dark mode is lost after a reload.', description: 'Reload the page in dark mode.\n\n**Expected result:** the page stays dark 🌙\n**Actual:** it goes light' })
    const before = await caseCount(p.id)

    const res = await regress(P.editor, bug.id)
    expect(res.status).toBe(201)
    const made = res.body.testCase
    expect(made).toMatchObject({ status: 'draft', title: 'Dark mode is lost after a reload stays fixed', preconditions: 'Signed in as an Editor', source: 'person', createdBy: { id: P.editor.userId } })
    expect(made.steps.map((s: { action: string; expected: string }) => [s.action, s.expected])).toEqual([
      ['Pick dark mode', 'The page is dark'],
      ['Reload the page', 'the page stays dark 🌙'],
    ])
    expect(made.criteria.map((k: { ref: string }) => k.ref)).toEqual([`${p.slug}:1.1`])
    expect(made.description).toStartWith(`Guards against [${bug.key}](/o/`)
    expect(made.description).toContain(`/specs/${p.key}/tests/bugs/${bug.number}) coming back once it is fixed.`)
    expect(made.description).toContain('## The bug\n\nReload the page in dark mode.')
    expect(made.bugs).toEqual([{ id: bug.id, key: bug.key, title: 'Dark mode is lost after a reload.', status: 'unresolved', deleted: false }])
    expect(await caseCount(p.id)).toBe(before + 1)
    expect(await linksOf(bug.id)).toEqual([{ caseId: made.id, origin: 'created', by: P.editor.userId }])
    // the bug's page lists it; a viewer reads both lists
    const got = await call(P.viewer, 'GET', bugPath(bug.id))
    expect(got.body.bug.regressionCases).toEqual([{ id: made.id, key: made.key, title: made.title, status: 'draft', origin: 'created', deleted: false, linkedAt: expect.any(String) }])
    expect((await call(P.viewer, 'GET', casePath(made.id))).body.testCase.bugs).toHaveLength(1)
    // a new case as any other: its history starts with created, by the editor as a person
    const events = (await w.t.admin`select field, source, actor_user_id as "actor" from test_case_events where case_id = ${made.id}`) as Array<{ field: string; source: string; actor: string }>
    expect(events).toEqual([{ field: 'created', source: 'person', actor: P.editor.userId }])
    // a second regression test of the same bug: another case, both listed in order
    const second = await regress(P.editor, bug.id)
    expect(second.status).toBe(201)
    expect((await call(P.editor, 'GET', bugPath(bug.id))).body.bug.regressionCases.map((x: { key: string }) => x.key)).toEqual([made.key, second.body.testCase.key])
    // the original case is unchanged, and guards nothing
    expect((await call(P.editor, 'GET', casePath(testCase.id))).body.testCase.bugs).toEqual([])
  })

  test("a description that says nothing expected keeps the step's own; prose is not a label; a heading's list is kept", async () => {
    const p = await project()
    const { execution } = await aRun(p)
    const cases: Array<[string, string]> = [
      ['Expected the page to stay dark, but it went light', 'The page reloads'],
      ['Steps\n\n## Expected\n\n- dark\n- no flash\n\n## Actual\n\nlight', '- dark\n- no flash'],
      ['- Expected: dark\n- Actual: light', 'dark'],
    ]
    for (const [description, last] of cases) {
      const bug = await aBug(p, { executionId: execution.id, description })
      const res = await regress(P.editor, bug.id)
      expect(res.status).toBe(201)
      expect(res.body.testCase.steps.at(-1).expected).toBe(last)
    }
  })

  test("the title keeps its ending within 300 characters; an untitled bug's first line is the title", async () => {
    const p = await project()
    const long = await aBug(p, { title: '🌙'.repeat(300) })
    const res = await regress(P.editor, long.id)
    expect(res.status).toBe(201)
    expect([...res.body.testCase.title].length).toBeLessThanOrEqual(300)
    expect(res.body.testCase.title).toEndWith('… stays fixed')
    const untitled = await aBug(p, { description: '## Dark mode resets\n\nIt goes light.' })
    expect((await regress(P.editor, untitled.id)).body.testCase.title).toBe('Dark mode resets stays fixed')
  })
})

describe('Create regression test from a bug with no execution (criterion 3)', () => {
  beforeAll(nextMinute)

  test('one empty step to fill in; the case stays Draft until it is filled in, on its page and in a bulk change', async () => {
    const p = await project()
    const bug = await aBug(p, { title: 'Dark mode resets', description: 'It goes light.\n\nExpected: it stays dark' })
    const res = await regress(P.editor, bug.id)
    expect(res.status).toBe(201)
    const made = res.body.testCase
    expect(made.steps.map((s: { action: string; expected: string }) => [s.action, s.expected])).toEqual([['', 'it stays dark']])
    expect(made.criteria).toEqual([])
    expect(made.preconditions).toBe('')
    // with nothing expected either: a step with neither
    const bare = await aBug(p, { description: 'It goes light.' })
    const blank = (await regress(P.editor, bare.id)).body.testCase
    expect(blank.steps.map((s: { action: string; expected: string }) => [s.action, s.expected])).toEqual([['', '']])

    // Active is refused while a step is blank, with the step named; nothing changes
    const active = await call(P.editor, 'PATCH', casePath(made.id), { version: made.version, status: 'active' })
    expect(errorOf(active)).toEqual([422, 'invalid_test_case'])
    expect(active.body.error.details).toMatchObject({ field: 'steps.0.action', rule: 'step_incomplete' })
    const bulk = await call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/test-cases/bulk`, { ids: [made.id, blank.id], status: 'active' })
    expect(errorOf(bulk)).toEqual([422, 'invalid_test_case'])
    for (const id of [made.id, blank.id]) expect((await call(P.editor, 'GET', casePath(id))).body.testCase).toMatchObject({ status: 'draft', version: 1 })
    // a blank step cannot be saved by hand either
    const still = await call(P.editor, 'PATCH', casePath(made.id), { version: made.version, steps: [{ action: '', expected: 'x' }] })
    expect(errorOf(still)).toEqual([422, 'invalid_test_case'])
    // filled in: Active, in the same change or after
    const filled = await call(P.editor, 'PATCH', casePath(made.id), { version: made.version, steps: [{ action: 'Reload in dark mode', expected: 'It stays dark' }], status: 'active' })
    expect([filled.status, filled.body.testCase?.status]).toEqual([200, 'active'])
    const later = await call(P.editor, 'PATCH', casePath(blank.id), { version: blank.version, steps: [{ action: 'Reload', expected: 'Dark' }] })
    expect(later.status).toBe(200)
    expect((await call(P.editor, 'PATCH', casePath(blank.id), { version: later.body.testCase.version, status: 'active' })).status).toBe(200)
  })
})

describe('repeats, limits and deletions', () => {
  beforeAll(nextMinute)

  test('the same Idempotency-Key makes one case; the 51st case of a bug is refused with nothing made', async () => {
    const p = await project()
    const bug = await aBug(p)
    const key = { 'idempotency-key': `regression-${Math.random()}` }
    const first = await regress(P.editor, bug.id, key)
    const again = await regress(P.editor, bug.id, key)
    expect([first.status, again.status]).toEqual([201, 201])
    expect(again.body.testCase.id).toBe(first.body.testCase.id)
    expect(await linksOf(bug.id)).toHaveLength(1)

    // 49 more links (copies of the case, numbered apart): 50 in all
    await w.t.admin`
      with copies as (
        insert into test_cases
        select (jsonb_populate_record(null::test_cases, to_jsonb(c) || jsonb_build_object('id', gen_random_uuid(), 'number', 1000 + g))).*
        from test_cases c, generate_series(1, 49) g where c.id = ${first.body.testCase.id}
        returning id
      )
      insert into test_bug_cases (org_id, project_id, bug_id, case_id, origin, linked_by)
      select ${A}, ${p.id}, ${bug.id}, id, 'created', ${P.editor.userId} from copies`
    expect(await linksOf(bug.id)).toHaveLength(50)
    const before = await caseCount(p.id)
    const full = await regress(P.editor, bug.id)
    expect(errorOf(full)).toEqual([422, 'limit_reached'])
    expect(full.body.error.details).toMatchObject({ limit: 'cases_per_bug', max: 50 })
    expect(await caseCount(p.id)).toBe(before)
    expect((await call(P.editor, 'GET', bugPath(bug.id))).body.bug.regressionCases).toHaveLength(50)
  })

  test('a deleted bug is not found; a deleted case stays listed as deleted, as does a deleted bug on its case', async () => {
    const p = await project()
    const bug = await aBug(p)
    const made = (await regress(P.editor, bug.id)).body.testCase
    expect((await call(P.admin, 'DELETE', casePath(made.id))).status).toBe(200)
    expect((await call(P.editor, 'GET', bugPath(bug.id))).body.bug.regressionCases).toMatchObject([{ id: made.id, deleted: true }])
    const other = await aBug(p)
    const guard = (await regress(P.editor, other.id)).body.testCase
    expect((await call(P.admin, 'DELETE', bugPath(other.id))).status).toBe(200)
    expect(errorOf(await regress(P.editor, other.id))).toEqual([404, 'not_found'])
    expect((await call(P.editor, 'GET', casePath(guard.id))).body.testCase.bugs).toMatchObject([{ id: other.id, deleted: true }])
  })
})

describe('rights per role and token', () => {
  beforeAll(nextMinute)

  test('an Editor, Admin or Owner may; a Commenter and a Viewer get 403; a token needs specs:write; signed out 401', async () => {
    const p = await project()
    const bug = await aBug(p)
    for (const who of [P.commenter, P.viewer]) expect(errorOf(await regress(who, bug.id))).toEqual([403, 'forbidden'])
    expect(errorOf(await regress(null, bug.id))).toEqual([401, 'unauthenticated'])
    expect(await linksOf(bug.id)).toEqual([])
    const narrow = await regress(null, bug.id, bearer(await mint(P.editor, ['specs:read'])))
    expect([...errorOf(narrow), narrow.body.error?.details?.requiredScopes]).toEqual([403, 'forbidden', ['specs:write']])
    expect((await regress(null, bug.id, bearer(await mint(P.editor, ['specs:read', 'specs:write'])))).status).toBe(201)
    expect((await regress(null, bug.id, bearer(await mint(P.viewer, ['specs:read', 'specs:write'])))).status).toBe(403)
    for (const who of [P.admin, P.owner]) expect((await regress(who, bug.id)).status).toBe(201)
    expect((await linksOf(bug.id)).map((l) => l.by)).toEqual([P.editor.userId, P.admin.userId, P.owner.userId])
  })
})

describe('another organisation', () => {
  beforeAll(nextMinute)

  test("B's people and tokens get 404 for A's bug, and B's session sees no link of A's", async () => {
    const p = await project()
    const bug = await aBug(p)
    await regress(P.editor, bug.id)
    const token = await mint(P.outsider, ['specs:read', 'specs:write'], B)
    for (const [who, headers] of [
      [P.outsider, undefined],
      [null, bearer(token)],
    ] as const) {
      expect(errorOf(await regress(who, bug.id, headers))).toEqual([404, 'not_found'])
      expect(errorOf(await regress(who, bug.id, headers, B))).toEqual([404, 'not_found'])
    }
    expect(await linksOf(bug.id)).toHaveLength(1)
    const seen = await w.t.db.withOrg(B, async (tx) => (await tx.sql`select bug_id from test_bug_cases where bug_id = ${bug.id}`).length)
    expect(seen).toBe(0)
  })
})

describe('the kill switch specs.tests', () => {
  beforeAll(nextMinute)

  test('off: 403 feature_disabled and nothing made; on again: it works', async () => {
    const p = await project()
    const bug = await aBug(p)
    const before = await caseCount(p.id)
    await setFlag('specs.tests', false)
    try {
      expect(errorOf(await regress(P.editor, bug.id))).toEqual([403, 'feature_disabled'])
    } finally {
      await setFlag('specs.tests', true)
    }
    expect(await caseCount(p.id)).toBe(before)
    expect((await regress(P.editor, bug.id)).status).toBe(201)
  })
})
