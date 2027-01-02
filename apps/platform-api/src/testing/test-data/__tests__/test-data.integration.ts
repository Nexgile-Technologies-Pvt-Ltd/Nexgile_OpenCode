/**
 * OLD-8 on PostgreSQL through platform-api's routes: test data made up, made harmless and real, from the first request to the test
 * case that uses it, with the job of a real worker in a process of its own.
 *
 * - Made up: the rows of a plan meet the limits of a rule, lie on them and just miss them; a draft and the kept set are the same rows.
 * - Made harmless: no value of a replaced or removed column is in a row, a log line, a job or an audit entry; what the check finds stops
 *   the set; the uploaded files are gone once it is kept, when the work fails, when somebody deletes it, and before a day is over.
 * - Real: off at the start, an owner's reason and last day, never for a program, gone after that day.
 * - Rights for each role, for a token and for another organisation; two people at the same moment; the kill switch.
 *
 * Run by `bun run test:platform test-data` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import {
  CreatedTestData,
  TEST_DATA_COMPARISONS,
  TEST_DATA_LIMITS,
  TEST_DATA_PLAN_COLUMN_TYPES,
  TEST_DATA_PLAN_LIMITS,
  TestCaseData,
  TestDataRows,
  TestDataSetDetail,
  TestDataSetList,
  type TestDataColumnRule,
  type TestDataPlan,
  type TestDataTableDecisions,
} from '@nexgile/platform-client'
import { CASE_SIDES, PLAN_COLUMN_TYPES, PLAN_COMPARISONS, PLAN_LIMITS } from '@nexgile/shared/test-data'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { addMember, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../../specs/store.ts'
import { WORK_JOB } from '../object-class.ts'
import { registerTestDataJobs, testDataEnv } from '../routes.ts'
import { removeSet, sweepTestData, workOnSet } from '../service.ts'
import { requireSet } from '../store.ts'
import { readTable } from '../table-csv.ts'
import { doWork } from '../work.ts'

setDefaultTimeout(60_000)

const HOUR = 3_600_000
const DAY = 24 * HOUR
let w: OrgsWorld
let c: TwoOrgContext
let sctx: SpecsContext
let A = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'editor2' | 'commenter' | 'viewer' | 'stranger' | 'outsider', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
const registry = new JobRegistry()
const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const at = (id: string, rest = '', orgId = A) => `${org(orgId)}/test-data/${id}${rest}`
const day = (days: number) => new Date(w.clock.now + days * DAY).toISOString().slice(0, 10)

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'td')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const name of ['editor2', 'commenter', 'stranger'] as const) {
    P[name] = await w.signIn(`td-${name}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[name], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  registerTestDataJobs(registry, () => w.deps)
}, 120_000)

afterAll(async () => {
  const lines = [...log.lines, ...w.lines].join('\n')
  for (const value of ORIGINALS) expect(lines).not.toContain(value)
  await w?.close()
}, 60_000)

beforeEach(() => {
  // the limits of an hour start again
  w.clock.now += HOUR + 1_000
})

let n = 0
async function aProject(orgId = A, owner: Person = P.owner): Promise<string> {
  const by = { userId: owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    orgId,
    async (tx) => {
      const project = await createProject(tx, sctx, by, { name: `Policies ${++n}`, key: `TD${n}`, description: 'OLD-8', visibility: 'private' })
      if (orgId === A) {
        for (const e of ['editor', 'editor2'] as const) await putMember(tx, sctx, by, project.id, P[e].userId, 'editor')
        await putMember(tx, sctx, by, project.id, P.commenter.userId, 'commenter')
        await putMember(tx, sctx, by, project.id, P.viewer.userId, 'viewer')
      }
      return project.id
    },
    { userId: owner.userId },
  )
}

const listPath = (projectId: string, orgId = A) => `${org(orgId)}/spec-projects/${projectId}/test-data`
const create = (who: Person | null, projectId: string, body: unknown, headers?: Record<string, string>) => w.call(who, 'POST', listPath(projectId), body, headers)
const ok = (answer: Answer, status = 200): Answer => {
  if (answer.status !== status) throw new Error(`${answer.status} instead of ${status}: ${answer.text.slice(0, 600)}`)
  return answer
}
const get = async (id: string, who: Person = P.editor) => TestDataSetDetail.parse(ok(await w.call(who, 'GET', at(id))).body)
const refused = (answer: Answer) => [answer.status, answer.body.error?.code, answer.body.error?.details?.reason ?? answer.body.error?.details?.rule]
const rows = async (id: string, table = 0, query = '', who: Person = P.editor) => TestDataRows.parse(ok(await w.call(who, 'GET', at(id, `/tables/${table}/rows${query}`))).body)
const count = async (query: Promise<unknown>) => Number(((await query) as Array<{ n: number }>)[0]!.n)
const objectsLeft = (setId: string) => count(w.t.admin`select count(*)::int as n from objects where owner_ref = ${`test_data:${setId}`} and state not in ('deleting', 'deleted', 'rejected')`)

async function token(who: Person, scopes: string[]): Promise<Record<string, string>> {
  const now = new Date(w.clock.now)
  const { token } = await w.t.db.withOrg(A, (tx) => insertToken(tx, { kind: 'personal', userId: who.userId, name: `td ${Math.random()}`, scopes, serviceRole: null, createdBy: who.userId, createdAt: now, expiresAt: new Date(now.getTime() + 30 * DAY) }))
  return { authorization: `Bearer ${token}` }
}

// ── the plan of the picture ─────────────────────────────────────────────────

const POLICIES: TestDataPlan = {
  day: '2026-12-28',
  tables: [
    { name: 'policies', columns: [{ name: 'policy', type: 'id', shape: 'P-000' }, { name: 'customer', type: 'link', table: 'customers' }, { name: 'unpaid since', type: 'date' }, { name: 'premium', type: 'decimal', from: 10, to: 300 }] },
    { name: 'customers', columns: [{ name: 'customer', type: 'id', shape: 'C-000' }, { name: 'name', type: 'name' }, { name: 'date of birth', type: 'date', from: '1940-01-01', to: '2005-12-31', mayBeEmpty: true }] },
  ],
  rules: [
    {
      text: 'A policy that was unpaid for more than 60 days ends, unless the customer is older than 80.',
      ref: 'BR-4117',
      table: 'policies',
      when: [{ column: 'unpaid since', since: 'days', is: 'over', value: 60 }],
      then: 'ends',
      unless: [{ when: [{ table: 'customers', column: 'date of birth', since: 'years', is: 'over', value: 80 }], then: 'a person decides' }],
      otherwise: 'goes on',
    },
  ],
}
const madeUp = async (projectId: string, over: Record<string, unknown> = {}, who: Person = P.editor) =>
  CreatedTestData.parse(ok(await create(who, projectId, { way: 'made_up', name: 'Rule 4117', plan: POLICIES, seed: '20261227', ...over }), 201).body).set
const kept = async (projectId: string, over: Record<string, unknown> = {}) => {
  const set = await madeUp(projectId, over)
  return TestDataSetDetail.parse(ok(await w.call(P.editor, 'POST', at(set.id, '/keep'), { version: set.version })).body)
}

// ── files that a person uploads ─────────────────────────────────────────────

const FIRST = ['Annegret', 'Berthold', 'Clothilde', 'Dietmar', 'Edeltraud', 'Friedhelm', 'Gundula', 'Hartwig', 'Irmgard', 'Jochen']
const LAST = ['Quastenflosser', 'Zwiebelhofer', 'Pfannenstiel', 'Oberhuemer', 'Kesselflicker', 'Unterwieser', 'Ypsilanti']
const PEOPLE = 60
const CUSTOMERS = `customer_id;first name;surname;e-mail;phone;date of birth;street;iban;card number;tax id;remark;gender\n${Array.from({ length: PEOPLE }, (_, i) =>
  [
    `C-${String(i + 1).padStart(3, '0')}`,
    FIRST[i % 10],
    LAST[i % 7],
    `${FIRST[i % 10]}.${LAST[i % 7]}${i}@post.example.org`,
    `+49 171 ${2_000_000 + i * 7919}`,
    `${1930 + (i % 60)}-0${(i % 9) + 1}-1${i % 9}`,
    `Birnbaumsteig ${i + 1}`,
    'DE89 3704 0044 0532 0130 00',
    '4111 1111 1111 1111',
    `856-45-${1000 + i}`,
    `Spoke to ${FIRST[i % 10]} ${LAST[i % 7]}, call ${i}`,
    i % 2 ? 'f' : 'm',
  ].join(';'),
).join('\n')}\n`
const CONTRACTS = `policy,customer,signed on,premium\n${Array.from({ length: PEOPLE * 2 }, (_, i) => `P-${String(i + 1).padStart(4, '0')},C-${String((i % PEOPLE) + 1).padStart(3, '0')},2019-0${(i % 9) + 1}-2${i % 9},${100 + i}.50`).join('\n')}\n`
/** Every value of the columns that are replaced or removed. */
const ORIGINALS = CUSTOMERS.trim()
  .split('\n')
  .slice(1)
  .flatMap((line) => {
    const cells = line.split(';')
    return [1, 2, 3, 4, 6, 9, 10].map((i) => cells[i]!)
  })
const uploadOf = (text: string | Uint8Array, table: string) => {
  const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : text
  return { bytes, body: { table, sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') } }
}
type Upload = ReturnType<typeof uploadOf>
const BOTH = () => [uploadOf(CUSTOMERS, 'customers'), uploadOf(CONTRACTS, 'policies')]

const jobCtx = (over: Partial<JobContext> = {}): JobContext => ({ orgId: A, attempt: 1, maxAttempts: 3, log: log.logger, now: () => new Date(w.clock.now), signal: new AbortController().signal, ...over }) as JobContext
async function runJobs(setId: string): Promise<number> {
  const jobs = (await w.t.admin`select id, payload from jobs where kind = ${WORK_JOB} and status = 'queued' and payload->>'setId' = ${setId} order by created_at, id`) as Array<{ id: string; payload: Record<string, unknown> }>
  for (const job of jobs) {
    await registry.get(WORK_JOB)!.handler(job.payload, jobCtx())
    await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
  }
  return jobs.length
}
/** The browser's part: the bytes go to the storage, and storage checks them. */
async function send(who: Person, objectId: string, bytes: Uint8Array): Promise<void> {
  const [row] = (await w.t.admin`select key from objects where id = ${objectId}`) as Array<{ key: string }>
  await w.deps.objectStore.put('exports', row!.key, bytes, { contentType: 'text/csv', sizeBytes: bytes.byteLength })
  expect((await w.call(who, 'POST', `${org()}/objects/${objectId}/complete`)).status).toBeLessThan(300)
  await w.deps.objects.verify(A, objectId)
}
const bodyOf = (files: Upload[], over: Record<string, unknown> = {}) => ({ way: 'harmless', name: 'Customers of May', files: files.map((f) => f.body), ...over })
async function uploaded(projectId: string, files: Upload[] = BOTH(), over: Record<string, unknown> = {}, who: Person = P.editor): Promise<string> {
  const { set, uploads } = CreatedTestData.parse(ok(await create(who, projectId, bodyOf(files, over)), 201).body)
  for (const [i, u] of uploads.entries()) await send(who, u.objectId, files[i]!.bytes)
  await runJobs(set.id)
  return set.id
}
const decisionsOf = (set: TestDataSetDetail, over: Record<string, TestDataColumnRule> = {}, known: Record<string, boolean> = {}): TestDataTableDecisions[] =>
  set.facts!.map((t) => ({ person: t.person, columns: t.columns.map((col) => ({ rule: over[col.name] ?? col.proposal, step: null, known: known[col.name] ?? col.known })) }))
async function decided(id: string, over: Record<string, TestDataColumnRule> = {}, known: Record<string, boolean> = {}): Promise<TestDataSetDetail> {
  const set = await get(id)
  const working = TestDataSetDetail.parse(ok(await w.call(P.editor, 'PUT', at(id, '/decisions'), { version: set.version, decisions: decisionsOf(set, over, known) })).body)
  expect(working).toMatchObject({ state: 'working', checks: null, tables: [] })
  expect(await runJobs(id)).toBe(1)
  return get(id)
}
const allowReal = async (enabled: boolean, who: Person = P.owner) => w.call(who, 'PUT', `${org()}/settings/real-test-data`, { enabled })

// ── made up ─────────────────────────────────────────────────────────────────

describe('made-up rows', () => {
  test('the lists of the client are those of the generator', () => {
    expect([...TEST_DATA_PLAN_COLUMN_TYPES]).toEqual([...PLAN_COLUMN_TYPES])
    expect([...TEST_DATA_COMPARISONS]).toEqual([...PLAN_COMPARISONS])
    expect({ ...TEST_DATA_PLAN_LIMITS }).toEqual({ ...PLAN_LIMITS })
    expect(CASE_SIDES).toHaveLength(7)
  })

  test('a draft has the rows of both limits, only for those who write tests; kept, it is the same for everybody', async () => {
    const projectId = await aProject()
    const draft = await madeUp(projectId)
    expect(draft).toMatchObject({ way: 'made_up', state: 'draft', usedBy: 'project', keepUntil: null, seed: '20261227', version: 1, may: { edit: true, delete: true }, facts: null, reason: null, filesDeletedBy: null })
    expect(draft.tables.map((t) => [t.name, t.rows])).toEqual([['policies', 8], ['customers', 8]])
    expect(await count(w.t.admin`select count(*)::int as n from objects where owner_ref = ${`test_data:${draft.id}`}`)).toBe(0)

    const page = await rows(draft.id)
    expect(page.items.map((r) => [...r.case!.reads.map((v) => v.value), r.case!.expected])).toEqual([
      ['61', '53', 'ends'],
      ['60', '53', 'goes on'],
      ['59', '53', 'goes on'],
      ['61', '81', 'a person decides'],
      ['61', '80', 'ends'],
      ['61', '79', 'ends'],
      ['0', '53', 'goes on'],
      ['61', null, null],
    ])
    expect(page.items.map((r) => [r.number, r.case!.side, r.case!.limit]).slice(0, 3)).toEqual([[0, 'over', '60'], [1, 'at', '60'], [2, 'under', '60']])
    expect(page.next).toBeNull()
    // each policy names a customer that is there
    const customers = new Set((await rows(draft.id, 1)).items.map((r) => r.cells[0]))
    for (const r of page.items) expect(customers).toContain(r.cells[1]!)
    // no other table links to a policy, and one policy links to each customer
    expect(page.items.every((r) => r.case!.related === undefined)).toBe(true)

    // nobody else sees a draft
    for (const who of [P.viewer, P.commenter]) {
      expect((await w.call(who, 'GET', at(draft.id))).status).toBe(404)
      expect(TestDataSetList.parse(ok(await w.call(who, 'GET', listPath(projectId))).body)).toMatchObject({ items: [], mayWrite: false, enabled: true, real: 'off' })
    }
    expect(TestDataSetList.parse(ok(await w.call(P.editor2, 'GET', listPath(projectId))).body)).toMatchObject({ items: [{ id: draft.id, state: 'draft', rows: 16 }], mayWrite: true })

    const ready = TestDataSetDetail.parse(ok(await w.call(P.editor2, 'POST', at(draft.id, '/keep'), { version: 1 })).body)
    expect(ready).toMatchObject({ state: 'ready', version: 2, keptBy: { id: P.editor2.userId }, tables: draft.tables })
    expect(await rows(draft.id, 0, '', P.viewer)).toEqual(page)
    expect((await rows(draft.id, 0, '?from=3&limit=2', P.viewer)).items).toEqual(page.items.slice(3, 5))
    expect((await rows(draft.id, 0, '?from=3&limit=2', P.viewer)).next).toBe(5)
    expect((await rows(draft.id, 0, '?from=8', P.viewer))).toMatchObject({ items: [], next: null })
    expect((await w.call(P.viewer, 'GET', at(draft.id, '/tables/2/rows'))).status).toBe(404)
    expect((await get(draft.id, P.viewer)).may).toEqual({ edit: false, delete: false })
    expect((await get(draft.id, P.editor2)).may).toEqual({ edit: true, delete: false })
    expect((await get(draft.id, P.admin)).may).toEqual({ edit: true, delete: true })
  })

  test('the same seed gives the same rows, another one others; more of a row is added at the end', async () => {
    const projectId = await aProject()
    const [one, two, other] = [await madeUp(projectId), await madeUp(projectId), await madeUp(projectId, { seed: 'other' })]
    const first = await rows(one.id)
    expect(await rows(two.id)).toEqual(first)
    expect((await rows(other.id)).items.map((r) => r.cells)).not.toEqual(first.items.map((r) => r.cells))
    const [like] = first.items.filter((r) => r.case!.exception !== null)
    const plan = { ...POLICIES, more: [{ table: 'policies', id: like!.cells[0]!, rows: 3 }] }
    const more = TestDataSetDetail.parse(ok(await w.call(P.editor, 'PUT', at(one.id, '/plan'), { version: 1, plan })).body)
    expect(more).toMatchObject({ version: 2, seed: '20261227', tables: [{ rows: 11 }, { rows: 11 }] })
    const now = await rows(one.id)
    expect(now.items.slice(0, 8)).toEqual(first.items)
    expect(now.items.slice(8).map((r) => [r.case!.isMore, r.case!.expected])).toEqual(Array.from({ length: 3 }, () => [true, like!.case!.expected]))
    // a set without a seed gets one of its day
    expect((await madeUp(projectId, { seed: undefined })).seed).toMatch(/^\d{8}-[0-9a-f]{4}$/)
    // a kept set does not change any more
    const done = await kept(projectId)
    expect(refused(await w.call(P.editor, 'PUT', at(done.id, '/plan'), { version: done.version, plan }))).toEqual([409, 'conflict', 'state'])
  })

  test('a row says how many rows of the other tables link to it, kept or not', async () => {
    const plan: TestDataPlan = {
      ...POLICIES,
      tables: [
        ...POLICIES.tables,
        { name: 'Payments', columns: [{ name: 'payment', type: 'id' }, { name: 'policy', type: 'link', table: 'Policies' }, { name: 'amount', type: 'decimal', from: 1, to: 9 }], each: { table: 'policies', from: 1, to: 3 } },
      ],
    }
    const set = await madeUp(await aProject(), { plan })
    const [policies, payments] = [(await rows(set.id)).items, (await rows(set.id, 2, '?limit=100')).items]
    const paid = (policy: string) => payments.filter((r) => r.cells[1] === policy).length
    expect(policies.map((r) => r.case!.related)).toEqual(policies.map((r) => [{ table: 'Payments', rows: paid(r.cells[0]!) }]))
    expect(new Set(policies.map((r) => r.case!.related![0]!.rows)).size).toBeGreaterThan(1)
    ok(await w.call(P.editor, 'POST', at(set.id, '/keep'), { version: set.version }))
    expect((await rows(set.id, 0, '', P.viewer)).items).toEqual(policies)
  })

  test('a plan that cannot be is refused with the place of each problem, and nothing is stored', async () => {
    const projectId = await aProject()
    const bad = { ...POLICIES, rules: [{ ...POLICIES.rules[0]!, when: [{ column: 'nothing', is: 'over', value: 60 }] }] }
    const answer = await create(P.editor, projectId, { way: 'made_up', name: 'x', plan: bad })
    expect([answer.status, answer.body.error.code, answer.body.error.details]).toEqual([422, 'invalid_test_data', { field: 'plan', rule: 'plan', problems: [expect.objectContaining({ name: 'nothing' })] }])
    const never = { ...POLICIES, more: [{ table: 'policies', id: 'P-999', rows: 1 }] }
    expect((await create(P.editor, projectId, { way: 'made_up', name: 'x', plan: never })).body.error.details.problems).toEqual([{ at: 'more[0].id', why: 'unknown_row', name: 'P-999' }])
    for (const body of [{}, { way: 'made_up', name: 'x' }, { way: 'made_up', name: '', plan: POLICIES }, { way: 'made_up', name: 'a\nb', plan: POLICIES }, { way: 'made_up', name: 'x'.repeat(101), plan: POLICIES }, { way: 'copied', name: 'x' }])
      expect((await create(P.editor, projectId, body)).status).toBe(400)
    expect(await count(w.t.admin`select count(*)::int as n from test_data_sets where project_id = ${projectId}`)).toBe(0)
  })

  test('downloads: a table as CSV, all of them as SQL with the customers before their policies', async () => {
    const projectId = await aProject()
    const draft = await madeUp(projectId, { name: 'Rule 4117, "both" limits/ü' })
    const files = async () => [await w.call(P.editor, 'GET', at(draft.id, '/download?format=csv&table=0')), await w.call(P.editor, 'GET', at(draft.id, '/download?format=sql'))]
    const before = await files()
    ok(await w.call(P.editor, 'POST', at(draft.id, '/keep'), { version: 1 }))
    const after = await files()
    expect(after.map((a) => a.text)).toEqual(before.map((a) => a.text))
    const [csv, sql] = after
    expect(csv!.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    expect(csv!.headers.get('cache-control')).toBe('private, no-store')
    expect(decodeURIComponent(csv!.headers.get('content-disposition')!)).toContain('Rule-4117-both-limits-ü-policies.csv')
    expect(readTable(csv!.text)).toEqual([['policy', 'customer', 'unpaid since', 'premium'], ...(await rows(draft.id)).items.map((r) => r.cells)])
    expect(sql!.headers.get('content-type')).toBe('application/sql; charset=utf-8')
    expect(sql!.text.indexOf('insert into "customers"')).toBeLessThan(sql!.text.indexOf('insert into "policies"'))
    // a real database takes it
    const names = await w.t.admin.begin(async (tx) => {
      await tx.unsafe('create temp table "customers" ("customer" text primary key, "name" text, "date of birth" date) on commit drop')
      await tx.unsafe('create temp table "policies" ("policy" text primary key, "customer" text references "customers", "unpaid since" date, "premium" numeric) on commit drop')
      await tx.unsafe(sql!.text)
      return (await tx.unsafe('select p."policy" from "policies" p join "customers" c using ("customer") order by 1')) as Array<{ policy: string }>
    })
    expect(names.map((r) => r.policy)).toEqual((await rows(draft.id)).items.map((r) => r.cells[0]!))
    // a CSV file holds one table
    expect(refused(await w.call(P.editor, 'GET', at(draft.id, '/download?format=csv')))).toEqual([400, 'validation_failed', undefined])
    expect((await w.call(P.editor, 'GET', at(draft.id, '/download?format=csv&table=7'))).status).toBe(404)
    expect((await auditRows(w.t.admin, A, 'specs.test_data.downloaded')).filter((r) => r.target_id === draft.id).map((r) => [r.actor_id, r.details.format, r.details.tables, r.details.rows])).toEqual([
      [P.editor.userId, 'csv', 1, 8],
      [P.editor.userId, 'sql', 2, 16],
      [P.editor.userId, 'csv', 1, 8],
      [P.editor.userId, 'sql', 2, 16],
    ])
  })
})

// ── made harmless ───────────────────────────────────────────────────────────

describe('uploaded rows made harmless', () => {
  test('the whole way: upload, look, decide, keep; no original gets through, and the files are gone', async () => {
    const projectId = await aProject()
    const files = BOTH()
    const { set, uploads } = CreatedTestData.parse(ok(await create(P.editor, projectId, bodyOf(files, { keepUntil: day(30) })), 201).body)
    expect(set).toMatchObject({ way: 'harmless', state: 'uploading', keepUntil: day(30), tables: [], plan: null, seed: null })
    expect(new Date(set.filesDeletedBy!).getTime() - w.clock.now).toBe(24 * HOUR)
    expect(uploads.map((u) => u.table)).toEqual(['customers', 'policies'])
    await send(P.editor, uploads[0]!.objectId, files[0]!.bytes)
    expect(await get(set.id)).toMatchObject({ state: 'uploading' })
    expect(await runJobs(set.id)).toBe(0)
    await send(P.editor, uploads[1]!.objectId, files[1]!.bytes)
    expect(await get(set.id)).toMatchObject({ state: 'reading', version: 2 })
    // nobody can download the upload, not even the person who sent it
    expect((await w.call(P.editor, 'GET', `${org()}/objects/${uploads[0]!.objectId}`)).status).toBe(404)
    expect(await runJobs(set.id)).toBe(1)

    const looked = await get(set.id)
    expect(looked).toMatchObject({ state: 'deciding', checks: null, tables: [], failure: null })
    const proposed = Object.fromEntries(looked.facts!.flatMap((t) => t.columns.map((col) => [`${t.name}.${col.name}`, col.proposal])))
    expect(proposed).toMatchObject({ 'customers.customer_id': 'replace', 'customers.e-mail': 'replace', 'customers.date of birth': 'shift', 'customers.remark': 'remove', 'policies.customer': 'replace', 'policies.signed on': 'shift' })
    // names in a column of free text: the finder does not find them, so it is removed unless a person says otherwise
    expect(['replace', 'remove']).toContain(proposed['customers.surname']!)
    expect(refused(await w.call(P.editor, 'POST', at(set.id, '/keep'), { version: looked.version }))).toEqual([409, 'conflict', 'state'])

    const checked = await decided(set.id)
    expect(checked).toMatchObject({ state: 'checked', checks: { found: [], originals: [] }, tables: [{ name: 'customers', rows: PEOPLE }, { name: 'policies', rows: PEOPLE * 2 }] })
    // a person looks at it first
    expect((await w.call(P.viewer, 'GET', at(set.id, '/tables/0/rows'))).status).toBe(404)
    expect((await rows(set.id, 0, '?limit=10')).items).toHaveLength(10)
    const done = TestDataSetDetail.parse(ok(await w.call(P.editor, 'POST', at(set.id, '/keep'), { version: checked.version })).body)
    expect(done).toMatchObject({ state: 'ready', filesDeletedBy: null, filesDeletedAt: expect.any(String) })

    // no original in a row, and what belongs together still fits
    const csv = async (table: number) => readTable((await w.call(P.viewer, 'GET', at(set.id, `/download?format=csv&table=${table}`))).text)
    const [customers, policies] = [await csv(0), await csv(1)]
    const cells = new Set([...customers.slice(1), ...policies.slice(1)].flat())
    expect(ORIGINALS.filter((value) => cells.has(value))).toEqual([])
    const ids = new Set(customers.slice(1).map((r) => r[0]))
    expect(ids.size).toBe(PEOPLE)
    expect(policies.slice(1).filter((r) => !ids.has(r[1]!))).toEqual([])
    // in no table of the database, no job and no audit entry
    for (const table of ['test_data_sets', 'test_data_files', 'test_data_tables', 'jobs', 'audit_events', 'spec_activity']) {
      const text = JSON.stringify(await w.t.admin.unsafe(`select t::text as t from ${table} t where org_id = '${A}'`))
      expect([table, ORIGINALS.filter((value) => text.includes(value))]).toEqual([table, []])
    }
    // the uploads are deleted, with every version
    for (const u of uploads) {
      expect(await count(w.t.admin`select count(*)::int as n from objects where id = ${u.objectId} and state not in ('deleting', 'deleted')`)).toBe(0)
      const [row] = (await w.t.admin`select key from objects where id = ${u.objectId}`) as Array<{ key: string }>
      await w.deps.objects.purge(A, u.objectId)
      expect(await w.deps.objectStore.get('objects', row!.key)).toBeNull()
    }
    expect(await objectsLeft(set.id)).toBe(2)
    const verbs = async (verb: string) => (await auditRows(w.t.admin, A, verb)).filter((r) => r.target_id === set.id)
    expect((await verbs('specs.test_data.created')).map((r) => [r.actor_id, r.details])).toEqual([[P.editor.userId, { projectId, way: 'harmless', tables: 2, usedBy: 'project', keepUntil: day(30) }]])
    expect((await verbs('specs.test_data.kept')).map((r) => [r.actor_id, r.details])).toEqual([[P.editor.userId, { projectId, way: 'harmless', tables: 2, rows: PEOPLE * 3 }]])
  })

  test('what the finder still finds stops the set, and another decision goes on from there', async () => {
    const id = await uploaded(await aProject())
    const stopped = await decided(id, { 'e-mail': 'keep' })
    expect(stopped).toMatchObject({ state: 'stopped', tables: [], checks: { found: [{ table: 0, column: 3, kind: 'email', count: PEOPLE }] } })
    expect(await objectsLeft(id)).toBe(2)
    expect(refused(await w.call(P.editor, 'POST', at(id, '/keep'), { version: stopped.version }))).toEqual([409, 'conflict', 'state'])
    expect((await w.call(P.editor, 'GET', at(id, '/tables/0/rows'))).status).toBe(404)
    expect(refused(await w.call(P.editor, 'GET', at(id, '/download?format=sql')))).toEqual([409, 'conflict', 'state'])
    const checked = await decided(id)
    expect(checked.state).toBe('checked')
    // and once more: the rows of the first time are replaced
    const again = await decided(id, { gender: 'remove' })
    expect(again.state).toBe('checked')
    expect(await objectsLeft(id)).toBe(4)
    expect(new Set((await rows(id)).items.map((r) => r.cells[11]))).toEqual(new Set(['']))
  })

  test('small groups of people are listed with the values that a person decided to keep', async () => {
    const table = `customer_id,age,town,surname\n${Array.from({ length: 23 }, (_, i) => `${i + 1},${i < 20 ? 40 : 91},${i < 20 ? 'Ulm' : 'Husum'},${LAST[i % 7]}`).join('\n')}\n`
    const id = await uploaded(await aProject(), [uploadOf(table, 'people')])
    const checked = await decided(id, { age: 'keep', town: 'keep' }, { age: true, town: true })
    expect(checked).toMatchObject({ state: 'checked', checks: { groups: [{ table: 0, counts: 'people', groups: 1, size: 3, listed: [{ values: ['91', 'Husum'], count: 3 }] }] } })
  })

  test('decisions that do not fit are refused with their place; those of an old look too', async () => {
    const id = await uploaded(await aProject())
    const set = await get(id)
    const put = (decisions: unknown, version = set.version) => w.call(P.editor, 'PUT', at(id, '/decisions'), { version, decisions })
    expect((await put(decisionsOf(set, { customer: 'keep' }))).body.error).toMatchObject({ code: 'invalid_test_data', details: { field: 'decisions', problems: [expect.objectContaining({ why: 'linked' })] } })
    expect((await put(decisionsOf(set).slice(1))).status).toBe(422)
    expect((await put(decisionsOf(set, { 'first name': 'shift' }))).body.error.details.problems).toEqual([{ table: 0, column: 1, why: 'rule' }])
    expect((await put([])).status).toBe(400)
    expect(refused(await put(decisionsOf(set), set.version - 1))).toEqual([409, 'conflict', 'version'])
    expect(await get(id)).toEqual(set)
  })

  test('two people decide at the same moment, and two keep: one of each, and the other is told', async () => {
    const id = await uploaded(await aProject())
    const set = await get(id)
    const both = await Promise.all([P.editor, P.editor2].map((who) => w.call(who, 'PUT', at(id, '/decisions'), { version: set.version, decisions: decisionsOf(set) })))
    expect(both.map((a) => a.status).sort()).toEqual([200, 409])
    expect(await runJobs(id)).toBe(1)
    const checked = await get(id)
    const keeps = await Promise.all([P.editor, P.editor2].map((who) => w.call(who, 'POST', at(id, '/keep'), { version: checked.version })))
    expect(keeps.map((a) => a.status).sort()).toEqual([200, 409])
    // a draft writes its files first: those of the loser do not stay
    const draft = await madeUp(await aProject())
    const drafts = await Promise.all([P.editor, P.editor2].map((who) => w.call(who, 'POST', at(draft.id, '/keep'), { version: 1 })))
    expect(drafts.map((a) => a.status).sort()).toEqual([200, 409])
    expect(await objectsLeft(draft.id)).toBe(2)
    expect((await rows(draft.id)).items).toHaveLength(8)
  })

  test('the same request twice makes one set', async () => {
    const projectId = await aProject()
    const key = { 'idempotency-key': crypto.randomUUID() }
    const body = { way: 'made_up', name: 'Once', plan: POLICIES }
    const [one, two] = [await create(P.editor, projectId, body, key), await create(P.editor, projectId, body, key)]
    expect([one.status, two.status]).toEqual([201, 201])
    expect(two.body.set.id).toBe(one.body.set.id)
    expect(await count(w.t.admin`select count(*)::int as n from test_data_sets where project_id = ${projectId}`)).toBe(1)
  })
})

describe('files that cannot be used', () => {
  const failed = async (files: Upload[]) => {
    const id = await uploaded(await aProject(), files)
    expect(await objectsLeft(id)).toBe(0)
    const set = await get(id)
    expect(set).toMatchObject({ state: 'failed', tables: [], filesDeletedBy: null, filesDeletedAt: expect.any(String) })
    return set.failure
  }
  test('each says why, with the table and the row, and its file is gone', async () => {
    expect(await failed([uploadOf(CUSTOMERS, 'customers'), uploadOf('a,b\n1,2\n1,2,3\n', 'damaged')])).toEqual({ code: 'damaged_row', table: 'damaged', row: 3 })
    expect(await failed([uploadOf(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0, 0x89]), 'zip')])).toEqual({ code: 'not_a_table', table: 'zip', row: null })
    expect(await failed([uploadOf('a,b\n', 'empty')])).toEqual({ code: 'no_rows', table: 'empty', row: null })
    expect(await failed([uploadOf(`${Array.from({ length: 201 }, (_, i) => `c${i}`).join(',')}\n`, 'wide')])).toMatchObject({ code: 'too_many_columns' })
  })

  test('5 million rows are refused with the limit', async () => {
    const bytes = new TextEncoder().encode(`number\n${'1\n'.repeat(5_000_000)}`)
    expect(await failed([uploadOf(bytes, 'five_million')])).toEqual({ code: 'too_many_rows', table: 'five_million', row: null })
  }, 120_000)

  test('too large, too many, twice the same name: refused before anything is uploaded', async () => {
    const projectId = await aProject()
    const file = (table: string, sizeBytes = 10) => ({ table, sizeBytes, sha256: 'a'.repeat(64) })
    const send = (files: unknown[]) => create(P.editor, projectId, { way: 'harmless', name: 'x', files })
    expect((await send([file('a', TEST_DATA_LIMITS.bytes + 1)])).status).toBe(400)
    expect((await send([file('a', 30_000_000), file('b', 30_000_000)])).status).toBe(413)
    expect((await send([])).status).toBe(400)
    expect((await send(Array.from({ length: 11 }, (_, i) => file(`t${i}`)))).status).toBe(400)
    expect(refused(await send([file('Customers'), file('customers')]))).toEqual([422, 'invalid_test_data', 'name_twice'])
    expect(refused(await create(P.editor, projectId, { way: 'harmless', name: 'x', files: [file('a')], keepUntil: day(-1) }))).toEqual([422, 'invalid_test_data', 'past'])
    expect(await count(w.t.admin`select count(*)::int as n from test_data_sets where project_id = ${projectId}`)).toBe(0)
  })

  test('a file that is not the announced one, and one that never comes', async () => {
    const projectId = await aProject()
    const files = BOTH()
    const { set, uploads } = CreatedTestData.parse(ok(await create(P.editor, projectId, bodyOf(files)), 201).body)
    await send(P.editor, uploads[1]!.objectId, files[1]!.bytes)
    const other = files[0]!.bytes.slice()
    other[100] = other[100]! ^ 1
    await send(P.editor, uploads[0]!.objectId, other)
    expect(await get(set.id)).toMatchObject({ state: 'failed', failure: { code: 'upload_rejected', table: 'customers' } })
    await sweepTestData(testDataEnv(w.deps), log.logger)
    expect(await objectsLeft(set.id)).toBe(0)
    expect(await runJobs(set.id)).toBe(0)

    const lost = CreatedTestData.parse(ok(await create(P.editor, projectId, bodyOf(BOTH())), 201).body)
    await send(P.editor, lost.uploads[0]!.objectId, files[0]!.bytes)
    const before = w.clock.now
    w.clock.now += 23.6 * HOUR
    try {
      await sweepTestData(testDataEnv(w.deps), log.logger)
      expect(await count(w.t.admin`select count(*)::int as n from objects where id = ${lost.uploads[0]!.objectId} and state = 'ready'`)).toBe(0)
      expect((await w.t.admin`select state, failure from test_data_sets where id = ${lost.set.id}`)[0]).toMatchObject({ state: 'failed', failure: 'upload_stopped' })
    } finally {
      w.clock.now = before
    }
  })

  test('the job stops: tried again, then failed, with no half set and no file left', async () => {
    const projectId = await aProject()
    const files = BOTH()
    const { set, uploads } = CreatedTestData.parse(ok(await create(P.editor, projectId, bodyOf(files)), 201).body)
    for (const [i, u] of uploads.entries()) await send(P.editor, u.objectId, files[i]!.bytes)
    const broken = testDataEnv(w.deps, undefined, { run: () => Promise.reject(new Error(`cannot read ${LAST[0]}`)) })
    const run = (attempt: number, version = 2) => workOnSet(broken, A, set.id, version, jobCtx({ attempt }))
    await expect(run(1)).rejects.toThrow(/stopped \(Error\)$/)
    expect(await get(set.id)).toMatchObject({ state: 'reading' })
    expect(await objectsLeft(set.id)).toBe(2)
    await run(3)
    expect(await get(set.id)).toMatchObject({ state: 'failed', failure: { code: 'failed', table: null, row: null } })
    expect(await objectsLeft(set.id)).toBe(0)
    // a job that comes late finds nothing to do
    await run(1)
    expect(await runJobs(set.id)).toBe(1)
    expect(await get(set.id)).toMatchObject({ state: 'failed' })
  })

  test.each(['has come', 'has not come'])('deleted in the moment in which the storage notes that its file %s: it goes, and neither waits for the other', async (what) => {
    const [file] = BOTH()
    const { set, uploads } = CreatedTestData.parse(ok(await create(P.editor, await aProject(), bodyOf([file!])), 201).body)
    const { objectId } = uploads[0]!
    const [row] = (await w.t.admin`select key from objects where id = ${objectId}`) as Array<{ key: string }>
    if (what === 'has come') await w.deps.objectStore.put('exports', row!.key, file!.bytes, { contentType: 'text/csv', sizeBytes: file!.bytes.byteLength })
    ok(await w.call(P.editor, 'POST', `${org()}/objects/${objectId}/complete`))
    const isWaiting = async () => (await count(w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)) > 0
    let noted: Promise<{ state: string | null }> | undefined
    await w.deps.db.withOrg(
      A,
      async (tx) => {
        const held = await requireSet(tx, set.id, { lock: true })
        noted = w.deps.objects.verify(A, objectId)
        for (let i = 0; i < 500 && !(await isWaiting()); i++) await Bun.sleep(10)
        await removeSet(tx, testDataEnv(w.deps), held, null, 'person')
      },
      { name: 'test.remove' },
    )
    expect(await noted).toMatchObject({ state: 'deleting' })
    expect((await w.call(P.editor, 'GET', at(set.id))).status).toBe(404)
    expect(await objectsLeft(set.id)).toBe(0)
  })

  test('deleted while the job works on it: nothing comes back', async () => {
    const projectId = await aProject()
    const id = await uploaded(projectId)
    const set = await get(id)
    ok(await w.call(P.editor, 'PUT', at(id, '/decisions'), { version: set.version, decisions: decisionsOf(set) }))
    const slow = testDataEnv(w.deps, undefined, {
      run: async () => {
        ok(await w.call(P.editor, 'DELETE', at(id)))
        const table = { name: 'customers', columns: ['a'], rows: 1, bytes: new TextEncoder().encode('a\n1\n'), marks: [2, 4] }
        return { ok: true, result: { facts: [], checks: { found: [], originals: [], groups: [] }, tables: [table] } }
      },
    })
    await workOnSet(slow, A, id, set.version + 1, jobCtx())
    expect((await w.call(P.editor, 'GET', at(id))).status).toBe(404)
    expect(await objectsLeft(id)).toBe(0)
  })
})

describe('another name while the files are at work', () => {
  const rename = async (id: string, name: string) => ok(await w.call(P.editor, 'PATCH', at(id), { version: (await get(id)).version, name }))

  test('before the job begins: the files are read and made harmless once, and the name stays', async () => {
    const files = BOTH()
    const { set, uploads } = CreatedTestData.parse(ok(await create(P.editor, await aProject(), bodyOf(files)), 201).body)
    for (const [i, u] of uploads.entries()) await send(P.editor, u.objectId, files[i]!.bytes)
    expect(await get(set.id)).toMatchObject({ state: 'reading' })
    await rename(set.id, 'Customers of June')
    await runJobs(set.id)
    const read = await get(set.id)
    expect(read).toMatchObject({ state: 'deciding', name: 'Customers of June' })
    ok(await w.call(P.editor, 'PUT', at(set.id, '/decisions'), { version: read.version, decisions: decisionsOf(read) }))
    await rename(set.id, 'Customers of July')
    await runJobs(set.id)
    expect(await get(set.id)).toMatchObject({ state: 'checked', name: 'Customers of July' })
    // two files and two tables: what a job did in vain is nowhere
    expect(await objectsLeft(set.id)).toBe(4)
  })

  test('while the job reads, and while it makes them harmless: its answer counts, and the job of the new name finds the work done', async () => {
    const files = BOTH()
    const { set, uploads } = CreatedTestData.parse(ok(await create(P.editor, await aProject(), bodyOf(files)), 201).body)
    for (const [i, u] of uploads.entries()) await send(P.editor, u.objectId, files[i]!.bytes)
    let runs = 0
    const inTheMiddle = (name: string) => testDataEnv(w.deps, undefined, { run: async (work) => (runs++, await rename(set.id, name), doWork(work)) })
    await workOnSet(inTheMiddle('Customers of June'), A, set.id, 2, jobCtx())
    const read = await get(set.id)
    expect(read).toMatchObject({ state: 'deciding', name: 'Customers of June' })
    const { version } = TestDataSetDetail.parse(ok(await w.call(P.editor, 'PUT', at(set.id, '/decisions'), { version: read.version, decisions: decisionsOf(read) })).body)
    await workOnSet(inTheMiddle('Customers of July'), A, set.id, version, jobCtx())
    const done = await get(set.id)
    expect(done).toMatchObject({ state: 'checked', name: 'Customers of July' })
    await runJobs(set.id)
    expect(await get(set.id)).toEqual(done)
    expect([runs, await objectsLeft(set.id)]).toEqual([2, 4])
  })

  test('while a job fails for the last time: the job of the new name does the work', async () => {
    const files = BOTH()
    const { set, uploads } = CreatedTestData.parse(ok(await create(P.editor, await aProject(), bodyOf(files)), 201).body)
    for (const [i, u] of uploads.entries()) await send(P.editor, u.objectId, files[i]!.bytes)
    const broken = testDataEnv(w.deps, undefined, { run: async () => (await rename(set.id, 'Customers of June'), Promise.reject(new Error('no memory'))) })
    await workOnSet(broken, A, set.id, 2, jobCtx({ attempt: 3 }))
    expect(await get(set.id)).toMatchObject({ state: 'reading' })
    await runJobs(set.id)
    expect(await get(set.id)).toMatchObject({ state: 'deciding', name: 'Customers of June' })
  })
})

// ── real ────────────────────────────────────────────────────────────────────

describe('real data', () => {
  const real = (over: Record<string, unknown> = {}) => bodyOf(BOTH(), { way: 'real', name: 'May', reason: 'The error shows with these rows only', keepUntil: day(7), ...over })

  test('off at the start; only an owner allows it and brings it in, with a reason and a last day', async () => {
    const projectId = await aProject()
    expect(ok(await w.call(P.viewer, 'GET', `${org()}/settings/real-test-data`)).body).toEqual({ enabled: false })
    expect(refused(await create(P.owner, projectId, real()))).toEqual([403, 'forbidden', 'real_data_off'])
    for (const who of [P.admin, P.editor, P.viewer]) expect((await allowReal(true, who)).status).toBe(403)
    expect((await allowReal(true, P.outsider)).status).toBe(404)
    expect(ok(await allowReal(true)).body).toEqual({ enabled: true })
    ok(await allowReal(true))
    expect((await auditRows(w.t.admin, A, 'org.real_test_data_changed')).map((r) => [r.actor_id, r.details])).toEqual([[P.owner.userId, { enabled: true }]])
    expect(ok(await w.call(P.owner, 'GET', listPath(projectId))).body.real).toBe('allowed')
    expect(ok(await w.call(P.admin, 'GET', listPath(projectId))).body.real).toBe('owners_only')
    for (const who of [P.admin, P.editor]) expect(refused(await create(who, projectId, real()))).toEqual([403, 'forbidden', 'owners_only'])
    for (const reason of [undefined, '', '         .          ', 'too short']) expect((await create(P.owner, projectId, real({ reason }))).status).toBe(400)
    expect((await create(P.owner, projectId, real({ keepUntil: undefined }))).status).toBe(400)
    expect((await create(P.owner, projectId, real({ keepUntil: null }))).status).toBe(400)
    expect(refused(await create(P.owner, projectId, real({ keepUntil: day(-1) })))).toEqual([422, 'invalid_test_data', 'past'])
    expect(refused(await create(P.owner, projectId, real({ keepUntil: day(91) })))).toEqual([422, 'invalid_test_data', 'too_late'])
    expect(await count(w.t.admin`select count(*)::int as n from test_data_sets where project_id = ${projectId}`)).toBe(0)
    expect((await create(P.owner, projectId, real({ keepUntil: day(90) }))).status).toBe(201)
    ok(await allowReal(false))
    expect(refused(await create(P.owner, projectId, real()))).toEqual([403, 'forbidden', 'real_data_off'])
  })

  test('ready after its reading, for editors; no program reads it; after its last day it is gone', async () => {
    ok(await allowReal(true))
    const projectId = await aProject()
    const id = await uploaded(projectId, BOTH(), { way: 'real', name: 'May', reason: 'The error shows with these rows only', keepUntil: day(2) }, P.owner)
    const set = await get(id)
    expect(set).toMatchObject({ way: 'real', state: 'ready', usedBy: 'editors', reason: 'The error shows with these rows only', keepUntil: day(2), keptBy: { id: P.owner.userId }, checks: null, filesDeletedAt: expect.any(String) })
    expect(await objectsLeft(id)).toBe(2)
    expect((await rows(id)).items[0]!.cells[2]).toBe(LAST[0]!)
    expect((await w.call(P.viewer, 'GET', at(id))).status).toBe(404)
    expect((await w.call(P.viewer, 'GET', at(id, '/tables/0/rows'))).status).toBe(404)
    // a token may belong to an agent
    const headers = await token(P.owner, ['specs:read', 'specs:write'])
    for (const path of ['/tables/0/rows', '/download?format=csv&table=0', '/download?format=sql']) expect(refused(await w.call(null, 'GET', at(id, path), undefined, headers))).toEqual([403, 'forbidden', 'people_only'])
    // the file says what it is
    const file = await w.call(P.editor, 'GET', at(id, '/download?format=sql'))
    expect(file.headers.get('content-disposition')).toContain('REAL-DATA-May.sql')
    // an owner's decision is changed by an owner
    expect(refused(await w.call(P.admin, 'PATCH', at(id), { version: set.version, usedBy: 'project' }))).toEqual([403, 'forbidden', 'owners_only'])
    expect(refused(await w.call(P.admin, 'PATCH', at(id), { version: set.version, keepUntil: day(60) }))).toEqual([403, 'forbidden', 'owners_only'])
    ok(await w.call(P.editor, 'PATCH', at(id), { version: set.version, name: 'May, rows of the error' }))
    expect(refused(await w.call(P.owner, 'PATCH', at(id), { version: set.version + 1, keepUntil: null }))).toEqual([422, 'invalid_test_data', 'required'])
    expect(refused(await w.call(P.owner, 'PATCH', at(id), { version: set.version + 1, keepUntil: day(91) }))).toEqual([422, 'invalid_test_data', 'too_late'])

    // the last day is over: at once for everybody, and the sweep deletes the rows
    await w.t.admin`update test_data_sets set keep_until = (now() at time zone 'utc')::date - 1 where id = ${id}`
    expect((await w.call(P.owner, 'GET', at(id))).status).toBe(404)
    expect((await w.call(P.owner, 'GET', at(id, '/download?format=sql'))).status).toBe(404)
    expect(ok(await w.call(P.owner, 'GET', listPath(projectId))).body.items).toEqual([])
    await sweepTestData(testDataEnv(w.deps), log.logger)
    expect(await objectsLeft(id)).toBe(0)
    expect(await count(w.t.admin`select count(*)::int as n from test_data_sets where id = ${id}`)).toBe(0)
    expect((await auditRows(w.t.admin, A, 'specs.test_data.deleted')).filter((r) => r.target_id === id).map((r) => [r.actor_type, r.details])).toEqual([['system', { projectId, way: 'real', reason: 'expired' }]])
  })
})

// ── changing, deleting, time ────────────────────────────────────────────────

describe('a set in its life', () => {
  test('name, who may use it and its last day; an old version is told', async () => {
    const projectId = await aProject()
    const set = await kept(projectId)
    const next = TestDataSetDetail.parse(ok(await w.call(P.editor, 'PATCH', at(set.id), { version: set.version, name: ' Rule 4117, both limits ', usedBy: 'editors', keepUntil: day(400) })).body)
    expect(next).toMatchObject({ name: 'Rule 4117, both limits', usedBy: 'editors', keepUntil: day(400), version: set.version + 1 })
    expect((await w.call(P.viewer, 'GET', at(set.id))).status).toBe(404)
    // an editor's token that only reads
    expect((await w.call(null, 'GET', at(set.id), undefined, await token(P.editor, ['specs:read']))).status).toBe(200)
    expect((await w.call(null, 'GET', at(set.id), undefined, await token(P.viewer, ['specs:read', 'specs:write']))).status).toBe(404)
    expect(refused(await w.call(P.editor, 'PATCH', at(set.id), { version: set.version, name: 'x' }))).toEqual([409, 'conflict', 'version'])
    const same = ok(await w.call(P.editor, 'PATCH', at(set.id), { version: next.version, name: next.name }))
    expect(same.body.version).toBe(next.version)
    expect((await auditRows(w.t.admin, A, 'specs.test_data.updated')).filter((r) => r.target_id === set.id).map((r) => r.details.fields)).toEqual([['name', 'usedBy', 'keepUntil']])
  })

  test('its author deletes it, or an admin of the project; its rows and those of test cases go with it', async () => {
    const projectId = await aProject()
    const set = await kept(projectId)
    for (const [who, status] of [[P.viewer, 403], [P.commenter, 403], [P.editor2, 403], [P.stranger, 404], [P.outsider, 404]] as const) expect([who.email, (await w.call(who, 'DELETE', at(set.id))).status]).toEqual([who.email, status])
    ok(await w.call(P.admin, 'DELETE', at(set.id)))
    expect((await w.call(P.editor, 'GET', at(set.id))).status).toBe(404)
    expect((await w.call(P.editor, 'DELETE', at(set.id))).status).toBe(404)
    expect(await objectsLeft(set.id)).toBe(0)
    const own = await uploaded(projectId)
    ok(await w.call(P.editor, 'DELETE', at(own)))
    expect(await objectsLeft(own)).toBe(0)
  })

  test('before a day is over the uploads are gone: what waits for a decision fails, what is checked can still be kept', async () => {
    const projectId = await aProject()
    const waiting = await uploaded(projectId)
    const checked = await uploaded(projectId)
    const version = (await decided(checked)).version
    const before = w.clock.now
    try {
      w.clock.now += 23 * HOUR
      await sweepTestData(testDataEnv(w.deps), log.logger)
      expect([await objectsLeft(waiting), await objectsLeft(checked)]).toEqual([2, 4])
      w.clock.now += 0.6 * HOUR
      await sweepTestData(testDataEnv(w.deps), log.logger)
      expect([await objectsLeft(waiting), await objectsLeft(checked)]).toEqual([0, 2])
    } finally {
      w.clock.now = before
    }
    expect(await get(waiting)).toMatchObject({ state: 'failed', failure: { code: 'files_deleted' } })
    const set = await get(checked)
    expect(set).toMatchObject({ state: 'checked', version, filesDeletedBy: null, filesDeletedAt: expect.any(String) })
    expect(refused(await w.call(P.editor, 'PUT', at(checked, '/decisions'), { version, decisions: decisionsOf(set) }))).toEqual([409, 'conflict', 'files_deleted'])
    ok(await w.call(P.editor, 'POST', at(checked, '/keep'), { version }))
  })

  test('drafts that nobody kept for a week, and objects that no set names, are deleted; a kept set stays', async () => {
    const projectId = await aProject()
    const [draft, ready] = [await madeUp(projectId), await kept(projectId)]
    const gone = await kept(projectId)
    await w.t.admin`delete from test_data_sets where id = ${gone.id}`
    const before = w.clock.now
    try {
      w.clock.now += 8 * DAY
      await sweepTestData(testDataEnv(w.deps), log.logger)
    } finally {
      w.clock.now = before
    }
    expect((await w.call(P.editor, 'GET', at(draft.id))).status).toBe(404)
    expect((await w.call(P.editor, 'GET', at(ready.id))).status).toBe(200)
    expect([await objectsLeft(ready.id), await objectsLeft(gone.id)]).toEqual([2, 0])
  })

  test('a project has room for 200 sets', async () => {
    const projectId = await aProject()
    await w.t.admin`
      insert into test_data_sets (id, org_id, project_id, name, way, state, used_by, plan, seed, created_at, updated_at)
      select gen_random_uuid(), ${A}, ${projectId}, 'Set ' || i, 'made_up', 'draft', 'project', '{}'::jsonb, 's', now(), now() from generate_series(1, ${TEST_DATA_LIMITS.sets - 1}) i`
    const both = await Promise.all([P.editor, P.editor2].map((who) => create(who, projectId, { way: 'made_up', name: 'x', plan: POLICIES })))
    expect(both.map((a) => a.status).sort()).toEqual([201, 422])
    expect(both.find((a) => a.status === 422)!.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'test_data_per_project', max: 200 } })
  })
})

// ── a test case uses it ─────────────────────────────────────────────────────

describe('the rows of a test case', () => {
  const aCase = async (projectId: string) => ok(await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/test-cases`, { title: 'A policy ends', steps: [{ action: 'Run the job', expected: 'It ends' }] }), 201).body.testCase as { id: string; key: string }
  const path = (caseId: string, rest = '') => `${org()}/test-cases/${caseId}/test-data${rest}`

  test('a test names a set and rows, shows them with what should happen, and gives them as a file', async () => {
    const projectId = await aProject()
    const [set, test] = [await kept(projectId), await aCase(projectId)]
    const all = (await rows(set.id)).items
    expect(TestCaseData.parse(ok(await w.call(P.viewer, 'GET', path(test.id))).body)).toEqual({ items: [], mayWrite: false })
    const put = (items: unknown, who: Person = P.editor) => w.call(who, 'PUT', path(test.id), { items })
    const answer = TestCaseData.parse(ok(await put([{ setId: set.id, table: 0, rows: [3, 0] }, { setId: set.id, table: 1, rows: [3] }])).body)
    expect(answer.items.map((i) => [i.setName, i.tableName, i.way, i.rows.length])).toEqual([['Rule 4117', 'policies', 'made_up', 2], ['Rule 4117', 'customers', 'made_up', 1]])
    expect(answer.items[0]!.rows).toEqual([all[3]!, all[0]!])
    expect(answer.items[0]!.rows[0]!.case!.expected).toBe('a person decides')
    expect((await get(set.id)).cases).toBe(1)

    const csv = await w.call(P.viewer, 'GET', path(test.id, '/download?format=csv'))
    expect(readTable(csv.text)).toEqual([answer.items[0]!.columns, all[3]!.cells, all[0]!.cells])
    expect(csv.headers.get('content-disposition')).toContain(`${test.key}-policies.csv`)
    expect(readTable((await w.call(P.viewer, 'GET', path(test.id, '/download?format=csv&item=1'))).text)).toHaveLength(2)
    expect((await w.call(P.viewer, 'GET', path(test.id, '/download?format=csv&item=2'))).status).toBe(404)
    expect((await w.call(P.viewer, 'GET', path(test.id, '/download?format=sql'))).text.match(/insert into/g)).toHaveLength(3)

    // for editors only from now on: a viewer sees the test without its rows
    ok(await w.call(P.editor, 'PATCH', at(set.id), { version: set.version, usedBy: 'editors' }))
    expect(ok(await w.call(P.viewer, 'GET', path(test.id))).body.items).toEqual([])
    expect((await w.call(P.viewer, 'GET', path(test.id, '/download?format=sql'))).status).toBe(404)
    // and none of them once the set is deleted
    ok(await w.call(P.editor, 'DELETE', at(set.id)))
    expect(ok(await w.call(P.editor, 'GET', path(test.id))).body.items).toEqual([])
    expect((await auditRows(w.t.admin, A, 'specs.test_data.used')).filter((r) => r.target_id === test.id).map((r) => r.details)).toEqual([{ projectId, caseId: test.id, sets: 1, rows: 3 }])
  })

  test('refused: rows that are not there, a draft, another project, twice the same, and people who do not write tests', async () => {
    const projectId = await aProject()
    const [set, draft, test] = [await kept(projectId), await madeUp(projectId), await aCase(projectId)]
    const other = await kept(await aProject())
    const put = (items: unknown, who: Person = P.editor) => w.call(who, 'PUT', path(test.id), { items })
    const item = { setId: set.id, table: 0, rows: [0] }
    ok(await put([item]))
    expect(refused(await put([{ ...item, rows: [8] }]))).toEqual([422, 'invalid_test_data', 'unknown'])
    expect(refused(await put([{ ...item, table: 2 }]))).toEqual([422, 'invalid_test_data', 'unknown'])
    expect(refused(await put([{ ...item, rows: [1, 1] }]))).toEqual([422, 'invalid_test_data', 'twice'])
    expect(refused(await put([item, { ...item, rows: [2] }]))).toEqual([422, 'invalid_test_data', 'twice'])
    expect(refused(await put([{ ...item, setId: other.id }]))).toEqual([422, 'invalid_test_data', 'unknown_set'])
    expect(refused(await put([{ ...item, setId: crypto.randomUUID() }]))).toEqual([422, 'invalid_test_data', 'unknown_set'])
    expect(refused(await put([{ ...item, setId: draft.id }]))).toEqual([409, 'conflict', 'state'])
    expect((await put([{ ...item, rows: [] }])).status).toBe(400)
    expect((await put([{ ...item, rows: Array.from({ length: 51 }, (_, i) => i) }])).status).toBe(400)
    for (const [who, status] of [[P.viewer, 403], [P.commenter, 403], [P.stranger, 404], [P.outsider, 404]] as const) expect((await put([], who)).status).toBe(status)
    // what was there still is
    expect(ok(await w.call(P.editor, 'GET', path(test.id))).body.items[0].rows.map((r: { number: number }) => r.number)).toEqual([0])
    const twice = await Promise.all([P.editor, P.editor2].map((who, i) => put([{ ...item, rows: [i + 1] }], who)))
    expect(twice.map((a) => a.status)).toEqual([200, 200])
    expect(ok(await w.call(P.editor, 'GET', path(test.id))).body.items[0].rows).toHaveLength(1)
    ok(await put([]))
    expect(ok(await w.call(P.editor, 'GET', path(test.id))).body.items).toEqual([])
  })

  test('whoever says what the test named before never takes away what somebody else added meanwhile', async () => {
    const projectId = await aProject()
    const [set, test] = [await kept(projectId), await aCase(projectId)]
    const put = (body: unknown, who: Person = P.editor) => w.call(who, 'PUT', path(test.id), body)
    const [first, second] = [{ setId: set.id, table: 0, rows: [0, 1] }, { setId: set.id, table: 1, rows: [0] }]
    ok(await put({ items: [first], was: [] }))
    expect(refused(await put({ items: [second], was: [] }, P.editor2))).toEqual([409, 'conflict', 'version'])
    // in another order it is the same
    ok(await put({ items: [first, second], was: [{ ...first, rows: [1, 0] }] }, P.editor2))
    const both = await Promise.all([P.editor, P.editor2].map((who, i) => put({ items: [[first], [second]][i], was: [second, first] }, who)))
    expect(both.map((a) => a.status).sort()).toEqual([200, 409])
    expect(ok(await w.call(P.editor, 'GET', path(test.id))).body.items).toHaveLength(1)
  })
})

// ── who may do what ─────────────────────────────────────────────────────────

describe('rights and the switch', () => {
  test('members read, editors make, and for everybody else there is nothing', async () => {
    const projectId = await aProject()
    const set = await kept(projectId)
    const draft = await madeUp(projectId)
    const test = ok(await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/test-cases`, { title: 'A policy ends', steps: [{ action: 'Run the job', expected: 'It ends' }] }), 201).body.testCase as { id: string }
    const ofTest = (rest = '') => `${org()}/test-cases/${test.id}/test-data${rest}`
    ok(await w.call(P.editor, 'PUT', ofTest(), { items: [{ setId: set.id, table: 0, rows: [0] }] }))
    const requests = (): Array<[string, string, unknown?]> => [
      ['GET', listPath(projectId)],
      ['GET', at(set.id)],
      ['GET', at(set.id, '/tables/0/rows')],
      ['GET', at(set.id, '/download?format=sql')],
      ['POST', listPath(projectId), { way: 'made_up', name: 'Another', plan: POLICIES }],
      ['PATCH', at(set.id), { version: 99, name: 'x' }],
      ['PUT', at(draft.id, '/plan'), { version: 99, plan: POLICIES }],
      ['PUT', at(draft.id, '/decisions'), { version: 99, decisions: [{ person: null, columns: [{ rule: 'keep', known: false }] }] }],
      ['POST', at(draft.id, '/keep'), { version: 99 }],
      ['GET', ofTest()],
      ['GET', ofTest('/download?format=sql')],
      ['PUT', ofTest(), { items: [{ setId: set.id, table: 0, rows: [0] }] }],
    ]
    const statuses = async (who: Person | null, headers?: Record<string, string>) => {
      const out: number[] = []
      for (const [method, path, body] of requests()) out.push((await w.call(who, method, path, body, headers)).status)
      return out
    }
    const manage = async (who: Person | null, headers?: Record<string, string>) => TestDataSetList.parse(ok(await w.call(who, 'GET', listPath(projectId), undefined, headers)).body).mayManage
    expect([await manage(P.owner), await manage(P.admin), await manage(P.editor), await manage(P.commenter), await manage(P.viewer)]).toEqual([true, true, false, false, false])
    expect(await manage(null, await token(P.owner, ['specs:read', 'specs:write']))).toBe(false)
    for (const who of [P.owner, P.admin, P.editor]) expect(await statuses(who)).toEqual([200, 200, 200, 200, 201, 409, 409, 409, 409, 200, 200, 200])
    for (const who of [P.commenter, P.viewer]) expect(await statuses(who)).toEqual([200, 200, 200, 200, 403, 403, 404, 404, 404, 200, 200, 403])
    for (const who of [P.stranger, P.outsider]) expect(await statuses(who)).toEqual(requests().map(() => 404))
    expect(await statuses(null)).toEqual(requests().map(() => 401))
    w.clock.now += 61_000
    // a program makes a draft and changes its plan; people decide and keep
    expect(await statuses(null, await token(P.editor, ['specs:read', 'specs:write']))).toEqual([200, 200, 200, 200, 201, 401, 409, 401, 401, 200, 200, 200])
    expect(await statuses(null, await token(P.editor, ['specs:read']))).toEqual([200, 200, 200, 200, 403, 401, 403, 401, 401, 200, 200, 403])
    expect(refused(await create(null, projectId, bodyOf(BOTH()), await token(P.editor, ['specs:read', 'specs:write'])))).toEqual([403, 'forbidden', 'people_only'])
    // the same ids under the other organisation, by its own owner
    const B = c.orgB.id
    for (const path of [listPath(projectId, B), at(set.id, '', B), at(set.id, '/tables/0/rows', B), at(set.id, '/download?format=sql', B)]) expect((await w.call(P.outsider, 'GET', path)).status).toBe(404)
    // deleting, last: its author, or whoever leads the project
    const mine = (await madeUp(projectId, {}, P.editor2)).id
    const remove = async (who: Person | null, headers?: Record<string, string>) => (await w.call(who, 'DELETE', at(mine), undefined, headers)).status
    const program = await token(P.editor2, ['specs:read', 'specs:write'])
    expect([await remove(null), await remove(P.outsider), await remove(P.stranger), await remove(P.viewer), await remove(P.commenter), await remove(P.editor), await remove(null, program), await remove(P.editor2)]).toEqual([401, 404, 404, 404, 404, 403, 401, 200])
    expect(await remove(P.admin)).toBe(404)
  })

  test('while the switch is off, sets are read and deleted, and nothing is made', async () => {
    const projectId = await aProject()
    const [set, draft] = [await kept(projectId), await madeUp(projectId)]
    const files = BOTH()
    const { set: waiting, uploads } = CreatedTestData.parse(ok(await create(P.editor, projectId, bodyOf(files)), 201).body)
    for (const [i, u] of uploads.entries()) await send(P.editor, u.objectId, files[i]!.bytes)
    const flag = (off: boolean) => changeFlag(w.t.db, 'specs.test_data', () => ({ enabled: true, ...(off ? { denyOrgs: [A] } : {}) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'OLD-8 test' })
    await flag(true)
    await w.deps.flags.refresh()
    try {
      expect(ok(await w.call(P.editor, 'GET', listPath(projectId))).body).toMatchObject({ enabled: false })
      ok(await w.call(P.viewer, 'GET', at(set.id, '/download?format=sql')))
      for (const answer of [await create(P.editor, projectId, { way: 'made_up', name: 'x', plan: POLICIES }), await w.call(P.editor, 'POST', at(draft.id, '/keep'), { version: 1 }), await w.call(P.editor, 'PUT', at(draft.id, '/plan'), { version: 1, plan: POLICIES }), await w.call(P.editor, 'PATCH', at(set.id), { version: 2, name: 'x' })])
        expect([answer.status, answer.body.error.code]).toEqual([403, 'feature_disabled'])
      await runJobs(waiting.id)
      expect(await get(waiting.id)).toMatchObject({ state: 'failed', failure: { code: 'failed' } })
      expect(await objectsLeft(waiting.id)).toBe(0)
      ok(await w.call(P.editor, 'DELETE', at(set.id)))
    } finally {
      await flag(false)
      await w.deps.flags.refresh()
    }
  })
})
