/**
 * RUL-8 on PostgreSQL and the co-editing service, through the routes: test cases for the rules of a feature, and test runs
 * on the system that runs today.
 *
 * - the limit and the side that a link of a case to a rule says; what is refused; a rule that says something else since; the list's filters;
 * - the system of a run: naming and changing it, and that only a result on the new system counts as one of the product;
 * - what a run on the old system shows beside the rules, its open points, and what becomes of them when a result, the run or
 *   the rule changes;
 * - the run's cases as a table, and its results from one: every kind of row that is refused, sent again, rights, a token;
 * - rights, another organisation and the kill switch.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  CaseRules,
  FeatureRuleList,
  ImportedTestResults,
  OPEN_POINT_TESTS_LISTED,
  OpenPointDetail,
  OpenPointList,
  RULE_TEST_LIMITS,
  TEST_RUN_LIMITS,
  TestCase,
  TestExecution,
  TestRun,
  type FeatureRuleTests,
  type OpenPoint,
} from '@nexgile/platform-client'
import { NO_TABLES, savedTables } from '@nexgile/file-readers/testing/saved-tables'
import { manyLike } from '../../../test/helpers/many-rows.ts'
import { authHeaders } from '../../../test/helpers/sign-in.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../../specs/collab/index.ts'
import { openPointsEnv } from '../../specs/open-points/routes.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { testsJobEnv } from '../routes.ts'
import { draftableFeature } from '../rule-drafts.ts'
import { registerRulePointsJob, RULE_POINTS_JOB } from '../rule-sightings.ts'
import { proposeRuleLinks } from '../rules.ts'

setDefaultTimeout(60_000)

type Who = 'owner' | 'editor' | 'second' | 'viewer' | 'outsider' | 'stranger'
let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let collab: CollabService
let sctx: SpecsContext
const jobs = new JobRegistry()
let A = ''
const P = {} as Record<Who, Person>
const shop = { id: '' }
const other = { id: '' }
let n = 0

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'rts')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'second', 'viewer', 'stranger'] as const) {
    P[who] = await w.signIn(`rts-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.rule_tests', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { flags } })
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      for (const [p, key] of [[shop, 'OLD'], [other, 'OTH']] as const) {
        p.id = (await createProject(tx, sctx, actor, { name: `Shop ${key}`, key, description: 'RUL-8', visibility: 'private' })).id
        for (const [who, role] of [['editor', 'editor'], ['second', 'editor'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, actor, p.id, P[who].userId, role)
      }
    },
    { userId: P.owner.userId },
  )
  collab = await startCollab({
    db: w.t.db,
    config: { ...w.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: w.deps.logger,
    authenticator: w.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  registerRulePointsJob(jobs, () => ({ db: w.t.db, logger: w.deps.logger, points: openPointsEnv(w.deps) }))
}, 120_000)

afterAll(async () => {
  await collab?.close()
  await w?.close()
}, 60_000)

beforeEach(async () => {
  // a fresh minute of rate limits for each test, and none of the points of the last one
  w.clock.now += 61_000
  await w.t.admin`delete from jobs where kind = ${RULE_POINTS_JOB}`
})

// ── helpers ─────────────────────────────────────────────────────────────────

const org = () => `/api/v1/orgs/${A}`
const inShop = (path: string, p = shop) => `${org()}/spec-projects/${p.id}/${path}`
const answer = (res: { status: number; body: any }) => [res.status, res.body?.error?.code ?? null]
const wrong = (res: { status: number; body: any }) => [res.status, res.body?.error?.code ?? null, res.body?.error?.details?.field ?? null, res.body?.error?.details?.rule ?? null]
const today = () => new Date(w.clock.now).toISOString()

interface Feature {
  id: string
  /** Each rule's id by its stable id. */
  rules: Record<string, string>
}
const FEATURE = (rules: readonly string[]) => `# Shop\n\n## Overview\n\nOrders.\n\n## Requirements\n\n${rules.map((r) => `- ${r}`).join('\n')}\n`
const write = (documentId: string, rules: readonly string[]) => applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, FEATURE(rules), kind, 'api'))
const rulesOf = async (documentId: string, who = P.viewer, via: Pick<WorldApp, 'call'> = w) => FeatureRuleList.parse((await via.call(who, 'GET', `${org()}/documents/${documentId}/rules`)).body).items
async function aFeature(rules: readonly string[], p = shop): Promise<Feature> {
  const res = await w.call([P.editor, P.owner, P.second][n % 3]!, 'POST', inShop('documents', p), { kind: 'feature', name: `shop-${++n}`, title: `Shop ${n}` })
  expect(answer(res)).toEqual([201, null])
  await write(res.body.id, rules)
  return { id: res.body.id, rules: Object.fromEntries((await rulesOf(res.body.id)).map((r) => [r.ref!, r.id])) }
}
/** What stands beside a rule. */
const testsBeside = async (f: Feature, ref: string, who = P.viewer): Promise<FeatureRuleTests | null> => (await rulesOf(f.id, who)).find((r) => r.ref === ref)!.tests

type Says = { limit?: string | null; side?: 'below' | 'at' | 'above'; fits?: true }
type Named = Says & { ruleId: string }
const link = (caseId: string, { ruleId, ...says }: Named, who = P.editor, via: Pick<WorldApp, 'call'> = w) => via.call(who, 'PUT', `${org()}/test-cases/${caseId}/rules/${ruleId}`, Object.keys(says).length > 0 ? says : undefined)
const unlink = (caseId: string, ruleId: string) => w.call(P.editor, 'DELETE', `${org()}/test-cases/${caseId}/rules/${ruleId}`)
const linksOf = async (caseId: string) => CaseRules.parse((await w.call(P.viewer, 'GET', `${org()}/test-cases/${caseId}/rules`)).body).items
async function aCase(rules: readonly Named[] = [], body: Record<string, unknown> = {}): Promise<TestCase> {
  const res = await w.call(P.editor, 'POST', inShop('test-cases'), { title: `Case ${++n}`, status: 'active', steps: [{ action: `Do ${n}`, expected: `See ${n}` }], ...body })
  expect([...wrong(res)]).toEqual([201, null, null, null])
  const made = TestCase.parse(res.body.testCase)
  for (const rule of rules) expect(wrong(await link(made.id, rule))).toEqual([200, null, null, null])
  return made
}
const caseNow = async (id: string) => TestCase.parse((await w.call(P.viewer, 'GET', `${org()}/test-cases/${id}`)).body.testCase)
const setCase = async (id: string, change: Record<string, unknown>, via: Pick<WorldApp, 'call'> = w) => via.call(P.editor, 'PATCH', `${org()}/test-cases/${id}`, { version: (await caseNow(id)).version, ...change })

interface Run {
  id: string
  /** The execution of each case, by the case's id. */
  of: Map<string, string>
}
async function aRun(cases: readonly TestCase[], body: Record<string, unknown> = {}, who = P.editor): Promise<Run> {
  const res = await w.call(who, 'POST', inShop('test-runs'), { name: `Run ${++n}`, caseIds: cases.map((k) => k.id), ...body })
  expect(answer(res)).toEqual([201, null])
  const run = TestRun.parse(res.body.run)
  const items = (await w.call(who, 'GET', `${org()}/test-runs/${run.id}/executions`)).body.items as Array<{ id: string; caseId: string }>
  return { id: run.id, of: new Map(items.map((e) => [e.caseId, e.id])) }
}
const executionNow = async (id: string) => TestExecution.parse((await w.call(P.editor, 'GET', `${org()}/test-executions/${id}`)).body.execution)
async function record(run: Run, k: TestCase, result: string, comment?: string, who = P.editor): Promise<string> {
  const id = run.of.get(k.id)!
  const res = await w.call(who, 'PATCH', `${org()}/test-executions/${id}`, { version: (await executionNow(id)).version, result, ...(comment === undefined ? {} : { comment }) })
  expect(answer(res)).toEqual([200, null])
  return id
}
const setRun = async (run: Run, change: Record<string, unknown>, via: Pick<WorldApp, 'call'> = w) =>
  via.call(P.editor, 'PATCH', `${org()}/test-runs/${run.id}`, { version: (await w.call(P.editor, 'GET', `${org()}/test-runs/${run.id}`)).body.run.version, ...change })

/** Runs the jobs that wait; how many there were. */
async function work(): Promise<number> {
  const rows = (await w.t.admin`delete from jobs where kind = ${RULE_POINTS_JOB} returning org_id as "orgId", payload`) as Array<{ orgId: string; payload: Record<string, unknown> }>
  for (const { orgId, payload } of rows) await jobs.get(RULE_POINTS_JOB)!.handler(payload, { orgId } as JobContext)
  return rows.length
}
const pointsNow = async (): Promise<OpenPoint[]> => OpenPointList.parse((await w.call(P.viewer, 'GET', `${inShop('open-points')}?kind=behaviour`)).body).items
const point = async (number: number, who = P.viewer) => OpenPointDetail.parse((await w.call(who, 'GET', `${inShop('open-points')}/${number}`)).body)
const comments = (d: OpenPointDetail) => d.history.filter((h) => h.event === 'comment').map((h) => h.body)

const EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const csvPath = (run: Run) => `${org()}/test-runs/${run.id}/results`
async function send(who: Person | null, run: Run, text: string | Uint8Array, o: { token?: string; type?: string; via?: Pick<WorldApp, 'fetch'> } = {}): Promise<{ status: number; body: any }> {
  const headers = { ...(who ? authHeaders(who, new URL(BASE).origin) : {}), ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), 'content-type': o.type ?? 'text/csv' }
  const res = await (o.via ?? w).fetch(`${BASE}${csvPath(run)}`, { method: 'POST', headers, body: text })
  return { status: res.status, body: await res.json() }
}
const sent = async (run: Run, text: string, who = P.editor): Promise<ImportedTestResults> => {
  const res = await send(who, run, text)
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return ImportedTestResults.parse(res.body)
}
async function mint(who: Person, scopes: string[]): Promise<string> {
  const at = new Date(w.clock.now)
  return w.t.db.withOrg(A, async (tx) =>
    (await insertToken(tx, { kind: 'personal', userId: who.userId, name: `rts ${n++}`, scopes, serviceRole: null, createdBy: who.userId, createdAt: at, expiresAt: new Date(at.getTime() + 30 * 86_400_000) })).token,
  )
}

// ── tests ───────────────────────────────────────────────────────────────────

const SHIPPING = ['REQ-SHP-001: An order from 50 EUR ships free of charge.', 'REQ-SHP-002: A cart holds at most 20 items.', 'REQ-SHP-003: The confirmation goes to the address of the account.'] as const

describe('the rules of a case', () => {
  test('a case is linked to rules with the limit and the side it tests, and they are counted beside the rules', async () => {
    const f = await aFeature(SHIPPING)
    expect(await testsBeside(f, 'REQ-SHP-001')).toEqual({ cases: 0, active: 0, limits: [], seen: null })
    const at = await aCase([{ ruleId: f.rules['REQ-SHP-001']!, limit: '50 EUR', side: 'at' }, { ruleId: f.rules['REQ-SHP-003']! }])
    expect((await linksOf(at.id)).map((l) => [l.rule.ref, l.rule.text, l.rule.gone, l.limit, l.side, l.changed, l.rule.documentId])).toEqual([
      ['REQ-SHP-001', 'An order from 50 EUR ships free of charge.', false, '50 EUR', 'at', false, f.id],
      ['REQ-SHP-003', 'The confirmation goes to the address of the account.', false, null, null, false, f.id],
    ])
    expect(await testsBeside(f, 'REQ-SHP-001')).toEqual({ cases: 1, active: 1, limits: [{ limit: '50 EUR', sides: ['below', 'above'] }], seen: null })
    expect(await testsBeside(f, 'REQ-SHP-003')).toEqual({ cases: 1, active: 1, limits: [], seen: null })
    expect(await testsBeside(f, 'REQ-SHP-002')).toEqual({ cases: 0, active: 0, limits: [], seen: null })

    const rest = [await aCase([{ ruleId: f.rules['REQ-SHP-001']!, limit: '50 EUR', side: 'below' }], { status: 'draft' }), await aCase([{ ruleId: f.rules['REQ-SHP-001']!, limit: '50 EUR', side: 'above' }])]
    expect(await testsBeside(f, 'REQ-SHP-001')).toEqual({ cases: 3, active: 2, limits: [], seen: null })
    // a deprecated case and a deleted one test nothing any more
    await setCase(rest[1]!.id, { status: 'deprecated' })
    await w.call(P.owner, 'DELETE', `${org()}/test-cases/${rest[0]!.id}`)
    expect(await testsBeside(f, 'REQ-SHP-001')).toEqual({ cases: 1, active: 1, limits: [{ limit: '50 EUR', sides: ['below', 'above'] }], seen: null })
  })

  test('a link that waits for a person counts for nothing, also with a result on the old system', async () => {
    const f = await aFeature(SHIPPING)
    const ruleId = f.rules['REQ-SHP-003']!
    const k = await aCase()
    await w.t.db.withOrg(A, (tx) => proposeRuleLinks(tx, testsJobEnv(w.deps), { userId: P.editor.userId, source: 'agent' }, shop.id, [{ number: k.number, documentId: f.id, rule: 'REQ-SHP-003', reason: 'Step 1.' }]), { userId: P.editor.userId })
    expect(await linksOf(k.id)).toMatchObject([{ status: 'proposed', limit: null, side: null, changed: false }])
    const run = await aRun([k], { system: 'old' })
    await record(run, k, 'pass')
    expect(await testsBeside(f, 'REQ-SHP-003')).toEqual({ cases: 0, active: 0, limits: [], seen: null })
    const found = async () => ((await w.call(P.viewer, 'GET', `${inShop('test-cases')}?rule=${ruleId}`)).body.items as unknown[]).length
    expect(await found()).toBe(0)
    // the rule gets other words before somebody accepts: who accepts reads it as it is now
    await write(f.id, [...SHIPPING.slice(0, 2), 'REQ-SHP-003: The confirmation goes to the address of the order.'])
    expect(await linksOf(k.id)).toMatchObject([{ status: 'proposed', changed: true }])
    expect(answer(await link(k.id, { ruleId }))).toEqual([200, null])
    expect(await linksOf(k.id)).toMatchObject([{ status: 'accepted', changed: false }])
    expect(await found()).toBe(1)
    await write(f.id, [...SHIPPING.slice(0, 2), 'REQ-SHP-003: The confirmation goes to nobody.'])
    expect(await linksOf(k.id)).toMatchObject([{ status: 'accepted', changed: true }])
    // the result is from before the link
    expect(await testsBeside(f, 'REQ-SHP-003')).toEqual({ cases: 1, active: 1, limits: [], seen: null })
  })

  test('what a link cannot say is refused, and nothing is kept', async () => {
    const f = await aFeature(SHIPPING)
    const elsewhere = await aFeature(SHIPPING, other)
    const r1 = f.rules['REQ-SHP-001']!
    const k = await aCase()
    for (const ruleId of [Bun.randomUUIDv7(), elsewhere.rules['REQ-SHP-001']!]) expect(answer(await link(k.id, { ruleId }))).toEqual([400, 'validation_failed'])
    // a number that the rule does not have
    expect(wrong(await link(k.id, { ruleId: r1, limit: '60 EUR', side: 'at' }))).toEqual([422, 'invalid_test_case', 'body.limit', 'not_a_limit'])
    // a limit without its side, and a side without a limit
    for (const says of [{ limit: '50 EUR' }, { side: 'at' as const }]) expect(answer(await link(k.id, { ruleId: r1, ...says }))).toEqual([400, 'validation_failed'])
    expect(answer(await link(k.id, { ruleId: r1 }, P.viewer))).toEqual([403, 'forbidden'])
    expect(answer(await link(k.id, { ruleId: r1 }, P.stranger))).toEqual([404, 'not_found'])
    expect(await linksOf(k.id)).toEqual([])
  })

  test('a rule that says something else marks its links, until a person says that the case fits or what it tests now', async () => {
    const f = await aFeature(SHIPPING)
    const id = f.rules['REQ-SHP-001']!
    const k = await aCase([{ ruleId: id, limit: '50 EUR', side: 'at' }])
    const { version } = await caseNow(k.id)
    await write(f.id, ['REQ-SHP-001: An order from 80 EUR ships free of charge.', ...SHIPPING.slice(1)])
    expect(await linksOf(k.id)).toMatchObject([{ rule: { id, text: 'An order from 80 EUR ships free of charge.' }, limit: '50 EUR', side: 'at', changed: true }])
    // the case is on no side of the limit that the rule has now
    expect((await testsBeside(f, 'REQ-SHP-001'))!.limits).toEqual([{ limit: '80 EUR', sides: ['below', 'at', 'above'] }])

    // linking it again leaves the mark, with the same limit too; it cannot fit a number that the rule does not have any more
    for (const says of [{}, { limit: '50 EUR', side: 'at' as const }]) expect(answer(await link(k.id, { ruleId: id, ...says }))).toEqual([200, null])
    expect(wrong(await link(k.id, { ruleId: id, fits: true }))).toEqual([422, 'invalid_test_case', 'body.limit', 'not_a_limit'])
    expect(await linksOf(k.id)).toMatchObject([{ limit: '50 EUR', changed: true }])
    expect(answer(await link(k.id, { ruleId: id, limit: '80 EUR', side: 'at' }))).toEqual([200, null])
    expect(await linksOf(k.id)).toMatchObject([{ limit: '80 EUR', side: 'at', changed: false }])
    expect(answer(await link(k.id, { ruleId: id, limit: null }))).toEqual([200, null])
    expect(await linksOf(k.id)).toMatchObject([{ limit: null, side: null, changed: false }])

    const plain = await aCase([{ ruleId: f.rules['REQ-SHP-003']! }])
    await write(f.id, [...SHIPPING.slice(0, 2), 'REQ-SHP-003: The confirmation goes to the address of the order.'])
    expect((await linksOf(plain.id))[0]!.changed).toBe(true)
    for (let i = 0; i < 2; i++) expect(answer(await link(plain.id, { ruleId: f.rules['REQ-SHP-003']!, fits: true }))).toEqual([200, null])
    expect((await linksOf(plain.id))[0]!.changed).toBe(false)

    // a rule that left the text stays linked, and no other case can be linked to it
    await write(f.id, SHIPPING.slice(0, 2))
    expect(await linksOf(plain.id)).toMatchObject([{ rule: { ref: 'REQ-SHP-003', gone: true } }])
    expect(answer(await link(k.id, { ruleId: f.rules['REQ-SHP-003']! }))).toEqual([400, 'validation_failed'])

    const history = async (caseId: string) => ((await w.call(P.viewer, 'GET', `${org()}/test-cases/${caseId}/history`)).body.items as Array<{ field: string; old: unknown; new: unknown }>).filter((h) => h.field === 'rules').map((h) => [h.old, h.new])
    expect(await history(k.id)).toEqual([
      [null, 'REQ-SHP-001 (at 50 EUR)'],
      ['REQ-SHP-001 (at 50 EUR)', 'REQ-SHP-001 (at 80 EUR)'],
      ['REQ-SHP-001 (at 80 EUR)', 'REQ-SHP-001'],
    ])
    // looking twice is said once
    expect(await history(plain.id)).toEqual([[null, 'REQ-SHP-003'], ['REQ-SHP-003', 'REQ-SHP-003']])
    // somebody who has the case open can go on: a link is no other version of it
    expect((await caseNow(k.id)).version).toBe(version)
  })

  test('the list finds the cases of a rule and of a whole feature', async () => {
    const f = await aFeature(SHIPPING)
    const [one, two] = [await aCase([{ ruleId: f.rules['REQ-SHP-001']! }]), await aCase([{ ruleId: f.rules['REQ-SHP-002']! }])]
    await aCase()
    const keys = async (query: string) => ((await w.call(P.viewer, 'GET', `${inShop('test-cases')}?${query}`)).body.items as Array<{ key: string }>).map((k) => k.key)
    expect(await keys(`rule=${f.rules['REQ-SHP-001']}`)).toEqual([one.key])
    expect(await keys(`feature=${f.id}`)).toEqual([one.key, two.key])
    expect(await keys(`feature=${Bun.randomUUIDv7()}`)).toEqual([])
    // the case is not linked any more
    expect(answer(await unlink(two.id, f.rules['REQ-SHP-002']!))).toEqual([200, null])
    expect(await keys(`feature=${f.id}`)).toEqual([one.key])
  })
})

describe('which system a run tests', () => {
  test('a run says it, its results carry it, and it can be corrected until the run ends', async () => {
    const k = await aCase()
    const run = await aRun([k], { system: 'old' })
    const now = async () => TestRun.parse((await w.call(P.viewer, 'GET', `${org()}/test-runs/${run.id}`)).body.run)
    expect(await now()).toMatchObject({ system: 'old', systemName: null })
    expect(await executionNow(run.of.get(k.id)!)).toMatchObject({ runSystem: 'old', runSystemName: null })
    expect(wrong(await setRun(run, { system: 'other' }))).toEqual([422, 'invalid_test_run', 'body.systemName', 'required'])
    expect(answer(await setRun(run, { system: 'other', systemName: '  The till  ' }))).toEqual([200, null])
    expect(await now()).toMatchObject({ system: 'other', systemName: 'The till' })
    // only the name; the name of a system that has none of its own is dropped
    expect(answer(await setRun(run, { systemName: 'The till in Bern' }))).toEqual([200, null])
    expect(answer(await setRun(run, { system: 'new', systemName: 'x' }))).toEqual([200, null])
    expect(await now()).toMatchObject({ system: 'new', systemName: null })
    const history = (await w.call(P.viewer, 'GET', `${org()}/test-cases/${k.id}/executions`)).body.items
    expect(history).toMatchObject([{ runSystem: 'new', runSystemName: null }])

    await record(run, k, 'pass')
    await w.call(P.editor, 'POST', `${org()}/test-runs/${run.id}/end`)
    expect(answer(await setRun(run, { system: 'old' }))).toEqual([409, 'run_completed'])

    expect(wrong(await w.call(P.editor, 'POST', inShop('test-runs'), { name: 'X', system: 'other' }))).toEqual([422, 'invalid_test_run', 'body.systemName', 'required'])
    expect(wrong(await w.call(P.editor, 'POST', inShop('test-runs'), { name: 'X', system: 'other', systemName: 'y'.repeat(101) }))).toEqual([422, 'invalid_test_run', 'body.systemName', 'max_chars'])
    // nobody said it: the run is found with those of the product
    const none = await aRun([k])
    const list = async (system: string) => ((await w.call(P.viewer, 'GET', `${inShop('test-runs')}?system=${system}&limit=100`)).body.items as Array<{ id: string }>).map((r) => r.id)
    expect((await list('new')).filter((id) => [run.id, none.id].includes(id)).sort()).toEqual([run.id, none.id].sort())
    expect(await list('old')).not.toContain(run.id)
  })

  test('a result on the old system does not count as passed for the new one', async () => {
    const k = await aCase([], { title: 'Only on the old one' })
    const resultIs = async (result: string) => ((await w.call(P.viewer, 'GET', `${inShop('test-cases')}?q=${k.key}&result=${result}`)).body.items as unknown[]).length === 1
    await record(await aRun([k], { system: 'old' }), k, 'pass')
    await record(await aRun([k], { system: 'other', systemName: 'The till' }), k, 'fail', 'No')
    expect([await resultIs('untested'), await resultIs('pass'), await resultIs('fail')]).toEqual([true, false, false])
    const run = await aRun([k], { system: 'new' })
    w.clock.now += 1000
    await record(run, k, 'fail', 'Not built yet')
    expect(await resultIs('fail')).toBe(true)
    await setRun(run, { system: 'old' })
    expect(await resultIs('untested')).toBe(true)
    await record(await aRun([k]), k, 'pass')
    expect(await resultIs('pass')).toBe(true)
  })
})

/** Twelve rules of a made-up old shop; the shop does the last one another way. */
const OLD_SHOP = [
  'REQ-OLD-001: An order from 50 EUR ships free of charge.',
  'REQ-OLD-002: A cart holds at most 20 items.',
  'REQ-OLD-003: A voucher is taken off before the tax.',
  'REQ-OLD-004: The confirmation goes to the address of the account.',
  'REQ-OLD-005: An order can be cancelled for 30 minutes.',
  'REQ-OLD-006: An invoice has a number without gaps.',
  'REQ-OLD-007: A customer without a login pays by card.',
  'REQ-OLD-008: The stock is held for 15 minutes.',
  'REQ-OLD-009: Prices show the tax of the country of delivery.',
  'REQ-OLD-010: A return is free within 14 days.',
  'REQ-OLD-011: The search finds an article by its number.',
  'REQ-OLD-012: A reminder is sent after 7 days.',
]

describe('what the old system does', () => {
  test('a run marks eleven rules as seen, and the wrong one becomes a point with what the tester found', async () => {
    const f = await aFeature(OLD_SHOP)
    const cases: TestCase[] = []
    for (const id of Object.values(f.rules)) cases.push(await aCase([{ ruleId: id }]))
    const run = await aRun(cases, { name: 'Old shop, April', system: 'old' }, P.second)
    for (const k of cases.slice(0, 11)) await record(run, k, 'pass')
    const failed = await record(run, cases[11]!, 'fail', 'The reminder came after 10 days.')
    await w.t.admin`
      insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, status, created_by, ready_at)
      values (${Bun.randomUUIDv7()}, ${A}, ${shop.id}, 'test_execution', ${failed}, null, 'reminder.png', 'image/png', 64, ${'a'.repeat(64)}, 'ready', ${P.editor.userId}, now())`

    const beside = async () => (await rulesOf(f.id)).map((r) => [r.ref, r.tests!.seen?.state ?? null, r.tests!.seen?.at ?? null, r.tests!.seen?.point ?? null])
    const eleven = OLD_SHOP.slice(0, 11).map((r) => [r.slice(0, 11), 'seen', today(), null])
    expect(await beside()).toEqual([...eleven, ['REQ-OLD-012', 'differs', today(), null]])
    // only the wrong one asked for work
    expect(await work()).toBe(1)
    const made = (await pointsNow()).filter((p) => p.title.includes('REQ-OLD-012'))
    expect(made).toHaveLength(1)
    const d = await point(made[0]!.number)
    expect(d.point).toMatchObject({ kind: 'behaviour', state: 'open', ownerId: P.second.userId, title: 'The running system does something else: REQ-OLD-012' })
    const statement = d.point.sides.map((s) => s.says).join('\n')
    expect(statement).toContain(cases[11]!.key)
    expect(statement).toContain('Old shop, April')
    expect(statement).toContain('The reminder came after 10 days.')
    expect(d.tests).toEqual([{ executionId: failed, runId: run.id, runName: 'Old shop, April', caseKey: cases[11]!.key, caseTitle: cases[11]!.title, result: 'fail', at: today(), files: 1 }])
    expect(await beside()).toEqual([...eleven, ['REQ-OLD-012', 'differs', today(), d.point.number]])
    expect((await testsBeside(f, 'REQ-OLD-012'))!.seen).toEqual({ state: 'differs', at: today(), passed: 0, failed: 1, execution: { id: failed, runId: run.id, runName: 'Old shop, April', caseKey: cases[11]!.key }, point: d.point.number })

    // the same job again tells nobody twice
    await jobs.get(RULE_POINTS_JOB)!.handler({ runId: run.id, executionId: null, userId: P.editor.userId, source: 'person' }, { orgId: A } as JobContext)
    expect(comments(await point(d.point.number))).toEqual([])
    expect((await pointsNow()).filter((p) => p.title.includes('REQ-OLD-012'))).toHaveLength(1)
  })

  test('a point that more tests reached than it lists says how many older ones there are', async () => {
    const f = await aFeature(['REQ-MNY-001: The system shall send a reminder after 5 days.'])
    const c = await aCase([{ ruleId: f.rules['REQ-MNY-001']! }])
    const run = await aRun([c], { name: 'Old shop, many', system: 'old' })
    const failed = await record(run, c, 'fail', 'It came after 10 days.')
    await work()
    const number = (await pointsNow()).find((p) => p.title.includes('REQ-MNY-001'))!.number
    expect([(await point(number)).tests?.length, (await point(number)).moreTests]).toEqual([1, undefined])
    const runs = await manyLike(w.t.admin, 'test_runs', run.id, OPEN_POINT_TESTS_LISTED + 4, { name: "'Night ' || n" })
    const made = await manyLike(w.t.admin, 'test_executions', failed, runs.length, { run_id: `('{${runs.join(',')}}'::uuid[])[n]` })
    await w.t.admin`
      insert into rule_sightings (org_id, project_id, execution_id, rule_id, result, rule_key, seen_at, open_point_id, told)
      select s.org_id, s.project_id, m.id, s.rule_id, s.result, s.rule_key, s.seen_at + m.n * interval '1 minute', s.open_point_id, s.told
      from rule_sightings s cross join unnest(${`{${made.join(',')}}`}::uuid[]) with ordinality as m(id, n) where s.execution_id = ${failed}`
    const d = await point(number)
    // the newest are there, the first one is among the five that are not
    expect([d.tests!.length, d.tests![0]!.runName, d.moreTests]).toEqual([OPEN_POINT_TESTS_LISTED, `Night ${runs.length}`, 5])
  })

  test('a second case that fails, a result that changes and one taken back are said on the same point', async () => {
    const f = await aFeature(['REQ-SEC-001: A cart holds at most 20 items.'])
    const rule = f.rules['REQ-SEC-001']!
    const [at, above] = [await aCase([{ ruleId: rule, limit: '20', side: 'at' }]), await aCase([{ ruleId: rule, limit: '20', side: 'above' }])]
    const run = await aRun([at, above], { system: 'old' })
    await record(run, at, 'pass')
    w.clock.now += 1000
    await record(run, above, 'fail', 'It took 21.')
    expect(await work()).toBe(1)
    const number = (await testsBeside(f, 'REQ-SEC-001'))!.seen!.point!
    expect((await testsBeside(f, 'REQ-SEC-001'))!.seen).toMatchObject({ state: 'differs', passed: 1, failed: 1 })
    await record(run, at, 'fail', 'It took 19 only.')
    await work()
    expect(comments(await point(number))).toEqual([expect.stringContaining('It took 19 only.')])
    expect((await point(number)).tests.map((t) => [t.caseKey, t.result]).sort()).toEqual([[at.key, 'fail'], [above.key, 'fail']].sort())

    await record(run, at, 'pass', '')
    await record(run, above, 'untested', '')
    await work()
    expect(comments(await point(number)).slice(1).sort()).toEqual([expect.stringContaining(`Test case ${at.key} passes now`), expect.stringContaining(`The result of test case ${above.key}`)])
    expect((await point(number)).tests.map((t) => [t.caseKey, t.result]).sort()).toEqual([[at.key, 'pass'], [above.key, 'none']].sort())
    // what is left is a rule that was seen
    expect((await testsBeside(f, 'REQ-SEC-001'))!.seen).toMatchObject({ state: 'seen', passed: 1, failed: 0, point: null })
    // blocked says nothing of the rule
    await record(run, above, 'blocked', 'The shop was down.')
    expect(await work()).toBe(0)
    expect((await testsBeside(f, 'REQ-SEC-001'))!.seen).toMatchObject({ state: 'seen', passed: 1, failed: 0 })
  })

  test('a point that waits about the rule already hears of the test, and one about a decided rule does not hold up the result', async () => {
    const f = await aFeature(['REQ-WAI-001: A return is free.'])
    const res = await w.call(P.editor, 'POST', inShop('open-points'), { kind: 'behaviour', title: 'Free or not?', ruleId: f.rules['REQ-WAI-001'], sides: [{ target: { kind: 'statement', statement: 'The flyer says 5 EUR.' } }] })
    expect(answer(res)).toEqual([201, null])
    const waiting = OpenPointDetail.parse(res.body).point
    const k = await aCase([{ ruleId: f.rules['REQ-WAI-001']! }])
    await record(await aRun([k], { system: 'old' }), k, 'fail', 'It asked for 5 EUR.')
    await work()
    expect((await pointsNow()).filter((p) => p.title.includes('REQ-WAI-001'))).toEqual([])
    const told = await point(waiting.number)
    expect(comments(told)).toEqual([expect.stringContaining('It asked for 5 EUR.')])
    expect(told.tests.map((t) => t.caseKey)).toEqual([k.key])
  })

  test('the system of a run corrected, the run deleted, the rule rewritten or the case unlinked: the rule was not seen', async () => {
    const f = await aFeature(['REQ-GON-001: The search finds an article by its number.'])
    const k = await aCase([{ ruleId: f.rules['REQ-GON-001']! }])
    const seen = async () => (await testsBeside(f, 'REQ-GON-001'))!.seen?.state ?? null
    const run = await aRun([k])
    await record(run, k, 'pass')
    expect(await seen()).toBeNull()
    await setRun(run, { system: 'old' })
    expect(await seen()).toBe('seen')
    await setRun(run, { system: 'new' })
    expect(await seen()).toBeNull()
    await setRun(run, { system: 'old' })

    await write(f.id, ['REQ-GON-001: The search finds an article by its name.'])
    expect(await seen()).toBeNull()
    await write(f.id, ['REQ-GON-001: The search finds an article by its number.'])
    expect(await seen()).toBe('seen')
    await unlink(k.id, f.rules['REQ-GON-001']!)
    expect(await seen()).toBeNull()
    await link(k.id, { ruleId: f.rules['REQ-GON-001']! })
    expect(await seen()).toBe('seen')
    expect(answer(await w.call(P.owner, 'DELETE', `${org()}/test-runs/${run.id}`))).toEqual([200, null])
    expect(await seen()).toBeNull()
    expect(await work()).toBe(0)
  })

  test('IMP-11: a rule of a retired feature is not seen by a new result, asks nobody, and gets no other test', async () => {
    const f = await aFeature(['REQ-RET-001: The till prints a receipt.'])
    const [k, other] = [await aCase([{ ruleId: f.rules['REQ-RET-001']! }]), await aCase([])]
    const run = await aRun([k], { system: 'old' })
    await record(run, k, 'pass')
    const seen = async () => ((await w.t.admin`select result from rule_sightings where rule_id = ${f.rules['REQ-RET-001']!}`) as Array<{ result: string }>).map((r) => r.result)
    const drafted = () => w.t.db.withOrg(A, (tx) => draftableFeature(tx, shop.id, f.id, new Date(w.clock.now)), { userId: P.editor.userId })
    expect([await seen(), (await drafted())!.rules.length]).toEqual([['pass'], 1])
    await w.t.admin`update spec_documents set retired_at = ${new Date(w.clock.now)}, lock = 'approved' where id = ${f.id}`
    await record(run, k, 'fail', 'No receipt.')
    expect([await seen(), await work(), await drafted()]).toEqual([[], 0, null])
    expect((await pointsNow()).filter((p) => p.title.includes('REQ-RET-001'))).toEqual([])
    expect(answer(await link(other.id, { ruleId: f.rules['REQ-RET-001']! }))).toEqual([400, 'validation_failed'])
  })

  test('a test that was wrong is deprecated: the rule stands again', async () => {
    const f = await aFeature(['REQ-DEP-001: Prices show the tax.'])
    const [bad, good] = [await aCase([{ ruleId: f.rules['REQ-DEP-001']! }]), await aCase([{ ruleId: f.rules['REQ-DEP-001']! }])]
    const run = await aRun([bad, good], { system: 'old' })
    await record(run, bad, 'fail', 'Wrong page.')
    await record(run, good, 'pass')
    expect((await testsBeside(f, 'REQ-DEP-001'))!.seen!.state).toBe('differs')
    await setCase(bad.id, { status: 'deprecated' })
    expect((await testsBeside(f, 'REQ-DEP-001'))!.seen).toMatchObject({ state: 'seen', passed: 1, failed: 0 })
  })

  test('the newest run on the old system says it', async () => {
    const f = await aFeature(['REQ-NEW-001: The stock is held.'])
    const k = await aCase([{ ruleId: f.rules['REQ-NEW-001']! }])
    await record(await aRun([k], { system: 'old' }), k, 'fail', 'Sold twice.')
    w.clock.now += 3_600_000
    const later = await aRun([k], { system: 'old' })
    await record(later, k, 'pass')
    expect((await testsBeside(f, 'REQ-NEW-001'))!.seen).toMatchObject({ state: 'seen', at: today(), passed: 1, failed: 0, execution: { runId: later.id } })
  })
})

describe('a table of cases, and results from one', () => {
  async function three(o: Record<string, unknown> = {}) {
    const f = await aFeature(['REQ-CSV-001: An order from 50 EUR ships free of charge.'])
    const id = f.rules['REQ-CSV-001']!
    const cases = [
      await aCase([{ ruleId: id, limit: '50 EUR', side: 'below' }], { title: 'Below, "49.99"', preconditions: 'A cart\nwith one article', steps: [{ action: 'Put 49.99 EUR, no more', expected: '4.90 EUR shipping' }, { action: 'Pay', expected: 'Paid' }] }),
      await aCase([{ ruleId: id, limit: '50 EUR', side: 'at' }]),
      await aCase([{ ruleId: id, limit: '50 EUR', side: 'above' }]),
    ] as const
    return { f, cases, run: await aRun(cases, { system: 'old', ...o }) }
  }

  test('the cases of a run have a row for each step, with the input, the expected result and the rules', async () => {
    const { cases, run } = await three({ name: 'Old shop / nightly' })
    const res = await w.fetch(`${BASE}${org()}/test-runs/${run.id}/cases.csv`, { headers: { cookie: P.viewer.cookie } })
    expect([res.status, res.headers.get('content-type'), res.headers.get('content-disposition')]).toEqual([200, 'text/csv; charset=utf-8', expect.stringContaining('Old-shop-nightly-cases.csv')])
    const rows = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer())
    expect(rows.startsWith('\uFEFFcase,step,title,preconditions,input,expected,rules\r\n')).toBe(true)
    expect(rows).toContain(`${cases[0].key},1,"Below, ""49.99""","A cart\nwith one article","Put 49.99 EUR, no more",4.90 EUR shipping,REQ-CSV-001 (below 50 EUR)\r\n${cases[0].key},2,`)
    expect(rows).toContain(`,REQ-CSV-001 (above 50 EUR)\r\n`)
    const [audit] = await w.t.admin`select details from audit_events where action = 'specs.test_run.exported' and target_id = ${run.id}`
    expect(audit.details).toMatchObject({ runId: run.id, rows: 3 })
  })

  test('an unknown case is refused by its row and the others are kept, and the same file again changes nothing', async () => {
    const { f, cases, run } = await three()
    const file = `case;result;comment;seconds\r\n${cases[0].key};passed;;3\r\nTC-99999;passed;;1\r\n${cases[1].key.slice(3)};FAILED;"It cost 4.90; not free";2\r\n`
    expect(await sent(run, file)).toEqual({ recorded: 2, unchanged: 0, refusedRows: 1, refused: [{ row: 3, case: 'TC-99999', reason: 'case_unknown' }] })
    expect(await executionNow(run.of.get(cases[1].id)!)).toMatchObject({ result: 'fail', comment: 'It cost 4.90; not free', recordedSource: 'person' })
    expect(await executionNow(run.of.get(cases[2].id)!)).toMatchObject({ result: 'untested' })
    expect((await testsBeside(f, 'REQ-CSV-001'))!.seen).toMatchObject({ state: 'differs', passed: 1, failed: 1 })
    // one job for the whole file
    expect(await work()).toBe(1)
    const again = await sent(run, file)
    expect(again).toMatchObject({ recorded: 0, unchanged: 2, refusedRows: 1 })
    expect(await work()).toBe(0)
    // the run was started by its first result
    expect((await w.call(P.viewer, 'GET', `${org()}/test-runs/${run.id}`)).body.run.status).toBe('in_progress')
  })

  test('a table that was filled in with Excel records the same, as CSV and as a workbook', async () => {
    const { cases, run } = await three()
    const forms = Object.entries(savedTables([['case', 'result', 'comment'], [cases[0].key, 'pass', ''], [cases[1].key, 'fail', 'Zeigt 4,90 €; nicht „frei“'], ['TC-99999', 'pass', '']]))
    for (const [i, [form, file]] of forms.entries()) {
      const res = await send(P.editor, run, file, { type: form.includes('workbook') ? EXCEL : 'text/csv' })
      expect([form, res.status, res.body]).toMatchObject([form, 200, i === 0 ? { recorded: 2, unchanged: 0, refusedRows: 1 } : { recorded: 0, unchanged: 2, refusedRows: 1 }])
    }
    expect(await executionNow(run.of.get(cases[1].id)!)).toMatchObject({ result: 'fail', comment: 'Zeigt 4,90 €; nicht „frei“' })
  })

  test('each kind of row that says nothing usable is refused with its reason', async () => {
    const { cases, run } = await three()
    const [a, b, d] = cases.map((k) => k.key)
    const foreign = await aCase()
    const file = [
      'Case,Result,Comment', // 1
      `${a},pass,`, // 2
      `${a},fail,again`, // 3
      ',pass,', // 4
      `${b},green,`, // 5
      `${b},,`, // 6
      `${b},fail,`, // 7
      `${d},fail,${'x'.repeat(TEST_RUN_LIMITS.commentChars + 1)}`, // 8
      `${d},fail,bell\u0007`, // 9
      `${d},fail,one, two`, // 10
      `${foreign.key},pass,`, // 11: a case of the project that the run does not have
      'abc,pass,', // 12
      '', // 13
      `${d},untested,`, // 14
      `${b},fail,Sent with ${`sk_live_${'a1B2c3D4e5F6g7H8i9J0'}`}`, // 15
    ].join('\n')
    const out = await sent(run, file)
    expect(out.refused.map((r) => [r.row, r.case, r.reason])).toEqual([
      [3, a!, 'case_twice'],
      [4, '', 'case_missing'],
      [5, b!, 'result_unknown'],
      [6, b!, 'result_unknown'],
      [7, b!, 'comment_missing'],
      [8, d!, 'comment_too_long'],
      [9, d!, 'characters'],
      [10, d!, 'cells'],
      [11, foreign.key, 'case_unknown'],
      [12, 'abc', 'case_unknown'],
      [15, b!, 'comment_secret'],
    ])
    expect(out).toMatchObject({ recorded: 1, unchanged: 1, refusedRows: 11 })
    // a row that was refused does not speak for its case: the next one that can be used does, and only that one
    const again = await sent(run, `case,result,comment\n${b},fail,\n${b},fail,Sold twice.\n${b},pass,\n`)
    expect([again.recorded, again.refused.map((r) => [r.row, r.reason])]).toEqual([1, [[2, 'comment_missing'], [4, 'case_twice']]])
  })

  test('a row without a comment leaves what a person wrote, and `untested` takes back nobody\'s result', async () => {
    const { cases, run } = await three()
    await record(run, cases[0], 'fail', 'Seen by hand.')
    await record(run, cases[1], 'pass', 'Fine.')
    expect(await sent(run, `case,result\n${cases[0].key},fail\n${cases[1].key},untested\n`)).toMatchObject({ recorded: 0, unchanged: 2 })
    expect(await executionNow(run.of.get(cases[0].id)!)).toMatchObject({ result: 'fail', comment: 'Seen by hand.' })
    // another result: what was written about the last one is gone
    expect(await sent(run, `case,result\n${cases[0].key},pass\n`)).toMatchObject({ recorded: 1 })
    expect(await executionNow(run.of.get(cases[0].id)!)).toMatchObject({ result: 'pass', comment: '' })
  })

  test('a file that is no table is refused as a whole', async () => {
    const { cases, run } = await three()
    const why = async (text: string | Uint8Array) => {
      const res = await send(P.editor, run, text)
      return [res.status, res.body.error.code, res.body.error.details.reason, res.body.error.details.column ?? null]
    }
    expect(await why('')).toEqual([400, 'validation_failed', 'not_a_table', null])
    expect(await why('just words')).toEqual([400, 'validation_failed', 'not_a_table', null])
    expect(await why(`case,outcome\n${cases[0].key},pass\n`)).toEqual([400, 'validation_failed', 'column_missing', 'result'])
    expect(await why(`case,result,Result\n${cases[0].key},pass,fail\n`)).toEqual([400, 'validation_failed', 'column_twice', 'result'])
    for (const [reason, files] of Object.entries(NO_TABLES)) for (const file of files) expect(await why(file)).toEqual([400, 'validation_failed', reason, null])
    expect(await why(`case,result\n${`${cases[0].key},pass\n`.repeat(RULE_TEST_LIMITS.importRows + 1)}`)).toEqual([400, 'validation_failed', 'too_many_rows', null])
    expect((await send(P.editor, run, '{"a":1}', { type: 'application/json' })).status).toBe(415)
    expect((await send(P.editor, run, `case,result\n${'x'.repeat(RULE_TEST_LIMITS.importBytes)}`)).status).toBe(413)
    expect(await executionNow(run.of.get(cases[0].id)!)).toMatchObject({ result: 'untested' })
  })

  test('who may: a token of an editor, not a reader; another tester\'s case is theirs; an ended run is closed', async () => {
    const { cases, run } = await three({ testerId: P.owner.userId })
    const file = `case,result\n${cases[0].key},pass\n`
    expect(answer(await send(P.viewer, run, file))).toEqual([403, 'forbidden'])
    expect(answer(await send(P.stranger, run, file))).toEqual([404, 'not_found'])
    expect(answer(await send(null, run, file))).toEqual([401, 'unauthenticated'])
    expect(answer(await send(null, run, file, { token: await mint(P.editor, ['specs:read']) }))).toEqual([403, expect.any(String)])
    expect((await send(null, run, file, { token: await mint(P.second, ['specs:read', 'specs:write']) })).body).toEqual({ recorded: 0, unchanged: 0, refusedRows: 1, refused: [{ row: 2, case: cases[0].key, reason: 'not_yours' }] })
    // the run is the editor's own
    expect((await send(null, run, file, { token: await mint(P.editor, ['specs:read', 'specs:write']) })).body).toMatchObject({ recorded: 1 })
    expect(await executionNow(run.of.get(cases[0].id)!)).toMatchObject({ result: 'pass', recordedSource: 'api' })
    await w.call(P.editor, 'POST', `${org()}/test-runs/${run.id}/end`)
    expect(answer(await send(P.editor, run, file))).toEqual([409, 'run_completed'])
  })
})

describe('the kill switch', () => {
  test('while it is off: no limit, no system, no file, nothing beside a rule, and nothing that was there is lost', async () => {
    const f = await aFeature(['REQ-OFF-001: The stock is held for 3 days.'])
    const rule = { ruleId: f.rules['REQ-OFF-001']! }
    const k = await aCase([rule])
    const run = await aRun([k], { system: 'old' })
    const flagged = (res: { status: number; body: any }) => [res.status, res.body?.error?.code ?? null, res.body?.error?.details?.flag ?? null]
    const REFUSED = [403, 'feature_disabled', 'specs.rule_tests']
    expect(flagged(await link(k.id, { ...rule, limit: '3 days', side: 'at' }, P.editor, off))).toEqual(REFUSED)
    // the links themselves have their own switch
    expect(answer(await link(k.id, rule, P.editor, off))).toEqual([200, null])
    expect(flagged(await off.call(P.editor, 'POST', inShop('test-runs'), { name: 'X', system: 'old' }))).toEqual(REFUSED)
    expect(answer(await off.call(P.editor, 'POST', inShop('test-runs'), { name: 'X' }))).toEqual([201, null])
    expect(flagged(await setRun(run, { system: 'new' }, off))).toEqual(REFUSED)
    expect(flagged(await send(P.editor, run, 'case,result\n', { via: off }))).toEqual(REFUSED)
    expect(flagged(await off.call(P.editor, 'GET', `${org()}/test-runs/${run.id}/cases.csv`))).toEqual(REFUSED)
    expect(flagged(await off.call(P.editor, 'GET', inShop('test-environments')))).toEqual(REFUSED)
    const id = run.of.get(k.id)!
    expect(answer(await off.call(P.editor, 'PATCH', `${org()}/test-executions/${id}`, { version: 1, result: 'fail', comment: 'No.' }))).toEqual([200, null])
    expect(await work()).toBe(0)
    expect((await rulesOf(f.id, P.viewer, off))[0]!.tests).toBeNull()
    expect((await testsBeside(f, 'REQ-OFF-001'))).toEqual({ cases: 1, active: 1, limits: [], seen: null })
  })

  test('another organisation sees and changes nothing of it', async () => {
    const f = await aFeature(['REQ-ORG-001: The stock is held.'])
    const run = await aRun([await aCase([{ ruleId: f.rules['REQ-ORG-001']! }])], { system: 'old' })
    expect(answer(await send(P.outsider, run, 'case,result\n'))).toEqual([404, 'not_found'])
    expect((await w.call(P.outsider, 'GET', `${org()}/test-runs/${run.id}/cases.csv`)).status).toBe(404)
  })
})
