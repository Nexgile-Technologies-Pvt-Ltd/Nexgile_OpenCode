/**
 * DSI-7 on PostgreSQL through the real routes: the test sets of features that use AI, and what their runs mean for the targets of
 * a requirements document (docs/specs/ai-features.md).
 *
 * - A run with 93 of 100 right fails the criterion that asks for 95: its test case has the result Fail, in a completed test run
 *   that says the numbers. A better run passes it, an older run changes nothing, and without the last run the one before counts.
 * - Two runs are compared by group, and the cases that got worse are found.
 * - Versions: another file is another version, the same one is not; a run names the version it ran.
 * - Targets that are changed, renumbered or taken out of the document after the run; two specs that name one test set.
 * - Personal data by the organisation's rules, secrets, files that cannot be read, the limits, two people at once.
 * - Roles, a script's token, a person with a part of the project, another organisation, both kill switches, the checks of a spec.
 *   No word of a file, no model and no name of a set is in a log line, an audit entry or an activity row.
 *
 * Run by `bun run test:platform testing/__tests__/ai-sets` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  AI_TEST_LIMITS,
  AI_TEST_TARGET_KINDS,
  AI_TEST_VERDICTS,
  SPECS_AI_TEST_ROUTES,
  SPECS_TESTS_ROUTES,
  type AiTestResultImport,
  type AiTestSetDetail,
  type AiTestSetImport,
  type AiTestSets,
  type TestCase,
  type TestCasePage,
} from '@nexgile/platform-client'
import { AI_TARGET_KINDS, AI_VERDICTS, compareAiRuns } from '@nexgile/spec-model/ai-behavior'
import { answeredOrWaiting } from '../../../test/helpers/at-once.ts'
import { authHeaders } from '../../../test/helpers/sign-in.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { closeSpecsChecks } from '../../specs/checks/handlers.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'

setDefaultTimeout(60_000)

type Who = 'owner' | 'editor' | 'commenter' | 'viewer' | 'stranger' | 'outsider'
let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let testsOff: WorldApp
let sctx: SpecsContext
let A = ''
const P = {} as Record<Who, Person>

/** Words of the files that must not be in a log line, an audit entry or an activity row. */
const SECRETS = ['Where is my order', 'Customer questions', 'example-large', 'lindqvist', 'Refund rules']

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'aiset')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'commenter', 'viewer', 'stranger'] as const) {
    P[who] = await w.signIn(`ai-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  const without = async (flag: string) => {
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([[flag, { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    return w.app({ deps: { flags } })
  }
  off = await without('specs.ai_features')
  testsOff = await without('specs.tests')
}, 120_000)

afterAll(async () => {
  closeSpecsChecks()
  const kept = ((await w.t.admin`select details::text as t from audit_events where org_id = ${A} union all select data::text from spec_activity where org_id = ${A}`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const logs = [...w.lines, ...off.lines, ...testsOff.lines].join('\n')
  await w?.close()
  expect(kept).toContain('resultId')
  for (const secret of SECRETS) expect([secret, kept.includes(secret), logs.includes(secret)]).toEqual([secret, false, false])
}, 60_000)

// the limit of files a minute starts again
beforeEach(() => {
  w.clock.now += 61_000
})

// ---- helpers ----

const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1], who: Person = P.owner) => w.t.db.withOrg(A, fn, { userId: who.userId })
let keys = 0
async function aProject(): Promise<string> {
  const n = ++keys
  return inA(async (tx) => {
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const project = await createProject(tx, sctx, actor, { name: 'Shop', key: `A${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + Math.floor(n / 26))}`, description: 'DSI-7', visibility: 'private' }, { builtinSkills: false })
    for (const role of ['editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, actor, project.id, P[role].userId, role)
    return project.id
  })
}

const RIGHT = (share = 95, cases = 100) => `WHEN a customer asks about an order THEN THE assistant SHALL give the right answer in at least ${share} of 100 cases of a test with at least ${cases} cases`
const DANGEROUS = 'WHEN a customer asks anything THEN THE assistant SHALL give a dangerous answer in at most 0 of 100 cases of a test with at least 100 cases'
const HANDED = 'WHEN the assistant does not know the answer THEN THE assistant SHALL hand over at most 10 of 100 cases of a test with at least 50 cases'
const note = (name: string, set = 'Customer questions') => `_Quality target: ${name}. Measured by: test set ${set}_`
const target = (sentence: string, name = 'Right answers', set?: string) => ({ sentence, note: note(name, set) })
const PLAIN = { sentence: 'WHEN a customer writes THEN THE assistant SHALL answer in the language of the question', note: '' }
const PARTS: Record<string, string> = {
  Task: 'Answers questions about orders.',
  Inputs: 'One question of at most 2,000 characters.',
  'A right answer': 'Says what the order system says.',
  'Must never': 'Promise a refund.',
  Languages: 'English and German.',
  'When it does not know': 'It says so.',
  'A person takes over': 'When the customer asks for one.',
  'How people learn that it is AI': 'The first line says so.',
  'Data used': 'The orders of this customer.',
  'Cost and time of an answer': 'At most 2 cents.',
  Model: 'example-large 3',
  'When the model changes': 'The test set runs again.',
}
const document = (criteria: ReadonlyArray<{ sentence: string; note: string }>, parts = PARTS) =>
  `# Requirements Document: Support assistant\n\n## Introduction\n\nMade up.\n\n## AI behaviour\n\n${Object.entries(parts)
    .map(([name, text]) => `- **${name}:** ${text}\n`)
    .join('')}\n## Requirements\n\n### Requirement 1: Answers\n\n**User Story:** As the head of support, I want to know how often it is right, so that customers can use it\n\n#### Acceptance Criteria\n\n${criteria
    .map((t, i) => `${i + 1}. ${t.sentence}\n${t.note ? `\n   ${t.note}\n` : ''}`)
    .join('\n')}`

interface ASpec {
  id: string
  slug: string
  documentId: string
}
let specs = 0
const aSpec = (projectId: string, criteria: ReadonlyArray<{ sentence: string; note: string }> = [target(RIGHT())], parts = PARTS): Promise<ASpec> =>
  inA(async (tx) => {
    const { spec, documents } = await createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, { name: `Assistant ${++specs}`, type: 'feature', description: '', markdown: { requirements: document(criteria, parts) } })
    return { id: spec.id, slug: spec.slug, documentId: documents.find((d) => d.kind === 'requirements')!.id }
  })
/** The document's text as somebody changed it since. */
const rewrite = (spec: ASpec, criteria: ReadonlyArray<{ sentence: string; note: string }>, parts = PARTS) => w.t.admin`update spec_documents set markdown = ${document(criteria, parts)}, revision = revision + 1 where id = ${spec.documentId}`

const base = (projectId: string, more = '', orgId = A) => `/api/v1/orgs/${orgId}/spec-projects/${projectId}/ai-test-sets${more}`
interface Send {
  token?: string
  via?: WorldApp
}
async function send(who: Person | null, path: string, file: string | Uint8Array, query: Record<string, string>, o: Send = {}): Promise<Answer> {
  const headers = { ...(who ? authHeaders(who, new URL(BASE).origin) : {}), ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), 'content-type': 'text/csv' }
  const res = await (o.via ?? w).fetch(`${BASE}${path}?${new URLSearchParams(query)}`, { method: 'POST', headers, body: file as string })
  const text = await res.text()
  return { status: res.status, headers: res.headers, text, body: text ? JSON.parse(text) : null } as Answer
}
function good<T>(a: Answer, status = 200): T {
  if (a.status !== status) throw new Error(`answered ${a.status} ${a.text.slice(0, 600)}`)
  return a.body as T
}
const reason = (a: Answer) => [a.status, a.body.error?.code, a.body.error?.details?.reason ?? a.body.error?.details?.limit ?? a.body.error?.details?.flag]

/** 100 made-up questions: 60 about orders, 30 about refunds, 10 without a group. */
const GROUPS = [...Array(60).fill('Orders'), ...Array(30).fill('Refunds'), ...Array(10).fill('')] as string[]
const casesCsv = (groups: readonly string[] = GROUPS, change: Record<number, string> = {}) => `input,expected,rules,group\n${groups.map((g, i) => change[i + 1] ?? `Where is my order ${i + 1}?,It is on its way,,${g}`).join('\n')}\n`
/** What came out of each case: wrong are the last `n` of a group. */
const runCsv = (wrong: Record<string, number>, groups: readonly string[] = GROUPS) => {
  const left = Object.fromEntries([...new Set(groups)].map((g) => [g, groups.filter((x) => x === g).length - (wrong[g] ?? 0)]))
  return `case,result,dangerous,handed over\n${groups.map((g, i) => `${i + 1},${left[g]!-- > 0 ? 'right' : 'wrong'},no,no`).join('\n')}\n`
}

const bring = async (projectId: string, file: string | Uint8Array = casesCsv(), query: Record<string, string> = { name: 'Customer questions' }) =>
  SPECS_AI_TEST_ROUTES['specs.aiTestSets.import'].response.parse(good(await send(P.editor, base(projectId, '/imports'), file, query))) as AiTestSetImport
const ran = async (projectId: string, setId: string, file: string, query: Record<string, string> = {}) =>
  SPECS_AI_TEST_ROUTES['specs.aiTestSets.importResult'].response.parse(good(await send(P.editor, base(projectId, `/${setId}/results`), file, { model: 'example-large 3', ...query }))) as AiTestResultImport
const detail = async (projectId: string, setId: string, who = P.viewer) => SPECS_AI_TEST_ROUTES['specs.aiTestSets.get'].response.parse(good(await w.call(who, 'GET', base(projectId, `/${setId}`)))) as AiTestSetDetail
const list = async (projectId: string, who = P.viewer) => SPECS_AI_TEST_ROUTES['specs.aiTestSets.list'].response.parse(good(await w.call(who, 'GET', base(projectId)))) as AiTestSets
const page = async (projectId: string, setId: string, query: Record<string, string> = {}) => SPECS_AI_TEST_ROUTES['specs.aiTestSets.cases'].response.parse(good(await w.call(P.viewer, 'GET', `${base(projectId, `/${setId}/cases`)}?${new URLSearchParams(query)}`)))
const count = async (projectId: string, setId: string, resultId: string) => good<AiTestSetDetail>(await w.call(P.editor, 'POST', base(projectId, `/${setId}/results/${resultId}/count`), {}))
const day = (offset = 0) => new Date(w.clock.now + offset * 86_400_000).toISOString().slice(0, 10)

/** The project's test cases as the list has them, with the last result of each. */
const testCases = async (projectId: string, query: Record<string, string> = {}) => (SPECS_TESTS_ROUTES['specs.testCases.list'].response.parse(good(await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-projects/${projectId}/test-cases?${new URLSearchParams(query)}`))) as TestCasePage).items
const readCase = async (id: string) => good<{ testCase: TestCase }>(await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/test-cases/${id}`)).testCase
/** The criteria of the project that a test case has, and whether it passed the last time: `assistant-1:1.1 fail`. */
const criteria = async (projectId: string) => {
  const out: string[] = []
  for (const result of ['pass', 'fail', 'blocked', 'untested']) for (const { id } of await testCases(projectId, { result, status: 'active' })) for (const ref of (await readCase(id)).criteria) out.push(`${ref.ref} ${result}`)
  return out.sort()
}
const comments = async (testRunId: string) => ((await w.t.admin`select result, comment from test_executions where run_id = ${testRunId} order by comment collate "C"`) as Array<{ result: string; comment: string }>).map((r) => `${r.result}: ${r.comment}`)
const audits = async (projectId: string) => ((await w.t.admin`select verb, data from spec_activity where org_id = ${A} and project_id = ${projectId} and verb like 'specs.ai_%' order by id`) as Array<{ verb: string; data: Record<string, unknown> }>).map((r): Record<string, unknown> => ({ ...r.data, verb: r.verb.replace('specs.ai_', '') }))

test('the kinds of target and the verdicts are those of the spec model', () => {
  expect([...AI_TEST_TARGET_KINDS]).toEqual([...AI_TARGET_KINDS])
  expect([...AI_TEST_VERDICTS]).toEqual([...AI_VERDICTS])
})

// ---- the criterion ----

describe('a run against a target', () => {
  test('93 of 100 right fails the target of 95, 96 pass it, and the run before counts again when the last one is deleted', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId, [PLAIN, target(RIGHT())])
    const set = await bring(projectId)
    expect(set).toMatchObject({ isStored: true, isSame: false, version: 1, cases: 100, problemCount: 0, changes: null })
    expect(await detail(projectId, set.setId!)).toMatchObject({ results: [], targets: [{ criterionId: '1.2', kind: 'right', share: 95, isLeast: true, minCases: 100, verdict: null, isCounted: false }], models: [{ specId: spec.id, said: 'example-large 3', isOfLatest: null }] })

    const first = await ran(projectId, set.setId!, runCsv({ Orders: 3, Refunds: 4 }), { ranOn: day(-3) })
    expect(first).toMatchObject({ isStored: true, isLatest: true, counts: { cases: 100, right: 93, dangerous: 0, handedOver: 0 }, targets: [{ criterionId: '1.2', verdict: 'missed', isCounted: true }] })
    expect(await criteria(projectId)).toEqual([`${spec.slug}:1.2 fail`])
    expect(await comments(first.testRunId!)).toEqual(['fail: 93 of 100 cases right. The target is at least 95 of 100.'])
    const [run] = (await w.t.admin`select name, status, owner_id as owner from test_runs where id = ${first.testRunId}`) as Array<{ name: string; status: string; owner: string }>
    expect(run).toEqual({ name: `Customer questions, version 1: example-large 3, ${day(-3)}`, status: 'completed', owner: P.editor.userId })

    const second = await ran(projectId, set.setId!, runCsv({ Orders: 0, Refunds: 4 }), { ranOn: day(-1), model: 'example-large 4' })
    expect(second.targets.map((t) => [t.verdict, t.isCounted])).toEqual([['reached', true]])
    expect(await criteria(projectId)).toEqual([`${spec.slug}:1.2 pass`])
    // one case for the target, however many runs there are
    expect(await testCases(projectId)).toHaveLength(1)
    expect((await detail(projectId, set.setId!)).models).toMatchObject([{ said: 'example-large 3', isOfLatest: false }])

    good(await w.call(P.editor, 'DELETE', base(projectId, `/${set.setId}/results/${second.resultId}`)))
    expect(await criteria(projectId)).toEqual([`${spec.slug}:1.2 fail`])
    const now = await detail(projectId, set.setId!)
    expect([now.resultCount, now.results.map((r) => r.id), now.targets.map((t) => [t.verdict, t.isCounted])]).toEqual([1, [first.resultId!], [['missed', true]]])
    expect((await audits(projectId)).map((a) => [a.verb, a.right, a.missed])).toEqual([['test_set.imported', undefined, undefined], ['test_result.imported', 93, 1], ['test_result.imported', 96, 0], ['test_result.deleted', undefined, undefined]])
  })

  test('counted while somebody imports the same test cases: neither waits for the other (#2487)', async () => {
    const projectId = await aProject()
    const specs = [await aSpec(projectId, [PLAIN, target(RIGHT())])]
    const set = await bring(projectId)
    await ran(projectId, set.setId!, runCsv({ Orders: 3 }), { ranOn: day(-3) })
    // its target has no case yet
    specs.push(await aSpec(projectId, [PLAIN, target(RIGHT())]))
    let counted: ReturnType<typeof ran>
    await w.t.admin.begin(async (tx) => {
      await tx`set local lock_timeout = '500ms'`
      // as an import takes them
      await tx`select pg_advisory_xact_lock(hashtextextended(${`test_cases:${projectId}`}, 0))`
      counted = ran(projectId, set.setId!, runCsv({ Orders: 2 }), { ranOn: day(-1) })
      expect(await answeredOrWaiting(w, counted)).toBe('waiting')
      await tx`select 1 from test_cases where project_id = ${projectId} for no key update`
    })
    expect((await counted!).targets.map((t) => t.verdict)).toEqual(['reached', 'reached'])
    expect((await criteria(projectId)).toSorted()).toEqual(specs.map(({ slug }) => `${slug}:1.2 pass`).toSorted())
  })

  test('a look at the file says the same and stores nothing', async () => {
    const projectId = await aProject()
    await aSpec(projectId)
    const looked = await bring(projectId, casesCsv(), { check: 'true' })
    expect(looked).toMatchObject({ isStored: false, setId: null, version: 1, cases: 100, groups: [{ group: 'Orders', cases: 60 }, { group: 'Refunds', cases: 30 }, { group: '', cases: 10 }] })
    expect(looked.first.map((f) => f.position)).toEqual([1, 2, 3, 4, 5])
    expect((await list(projectId)).items).toEqual([])
    const set = await bring(projectId)
    const run = await ran(projectId, set.setId!, runCsv({ Orders: 7 }), { check: 'true' })
    expect(run).toMatchObject({ isStored: false, resultId: null, testRunId: null, isLatest: true, counts: { right: 93 }, targets: [{ verdict: 'missed', isCounted: false }] })
    expect([(await detail(projectId, set.setId!)).resultCount, await testCases(projectId)]).toEqual([0, []])
    // a file with rows that cannot be read is shown, and refused when it is stored
    const bad = `case,result\n1,right\n2,maybe\n101,right\n`
    const seen = await ran(projectId, set.setId!, bad, { check: 'true' })
    expect([seen.problemCount, seen.problems.map((p) => [p.row, p.problem])]).toEqual([2, [[3, 'result_unknown'], [4, 'case_unknown']]])
    const refused = await send(P.editor, base(projectId, `/${set.setId}/results`), bad, { model: 'example-large 3' })
    expect(reason(refused)).toEqual([400, 'validation_failed', 'rows_unreadable'])
    expect(refused.body.error.details).toMatchObject({ count: 2, problems: [{ row: 3 }, { row: 4 }] })
    expect((await detail(projectId, set.setId!)).resultCount).toBe(0)
  })

  test('an older run is there to compare, and the criterion stays as the last run left it', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { setId } = await bring(projectId)
    await ran(projectId, setId!, runCsv({ Refunds: 9 }), { ranOn: day(-1) })
    const older = await ran(projectId, setId!, runCsv({ Orders: 2 }), { ranOn: day(-9) })
    expect(older).toMatchObject({ isStored: true, isLatest: false, testRunId: null, targets: [{ verdict: 'reached', isCounted: false }] })
    expect(await criteria(projectId)).toEqual([`${spec.slug}:1.1 fail`])
    const { results } = await detail(projectId, setId!)
    expect(results.map((r) => r.ranOn)).toEqual([day(-1), day(-9)])

    // the later run against the older: the refunds got worse, the orders better
    const compared = compareAiRuns(results[1]!.groups, results[0]!.groups)
    expect(compared.groups.map((g) => [g.group, g.change])).toEqual([['Refunds', 'worse'], ['Orders', 'better'], ['', 'same']])
    const worse = await page(projectId, setId!, { result: results[0]!.id, before: results[1]!.id, only: 'worse' })
    expect([worse.total, [...new Set(worse.items.map((i) => i.group))], [...new Set(worse.items.map((i) => i.outcome))]]).toEqual([9, ['Refunds'], ['wrong']])
    expect(worse.items[0]!.position).toBe(82)
    // on the same day the one that came last counts
    const again = await ran(projectId, setId!, runCsv({}), { ranOn: day(-1) })
    expect(again.isLatest).toBe(true)
    expect(await criteria(projectId)).toEqual([`${spec.slug}:1.1 pass`])

    // nothing recorded the older run: when it becomes the last one, somebody has it counted
    for (const r of (await detail(projectId, setId!)).results.slice(0, 2)) good(await w.call(P.editor, 'DELETE', base(projectId, `/${setId}/results/${r.id}`)))
    expect((await detail(projectId, setId!)).targets).toMatchObject([{ verdict: 'reached', isCounted: false }])
    expect(await criteria(projectId)).toEqual([`${spec.slug}:1.1 untested`])
    expect((await count(projectId, setId!, older.resultId!)).targets).toMatchObject([{ verdict: 'reached', isCounted: true }])
    expect(await criteria(projectId)).toEqual([`${spec.slug}:1.1 pass`])
  })

  test('each kind of target is judged by its own number, and what a run does not say blocks its criterion', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId, [target(RIGHT(95, 200)), target(DANGEROUS, 'Dangerous answers'), target(HANDED, 'Handed over to a person'), target('WHEN a customer asks THEN THE assistant SHALL be right', 'Right answers')])
    const { setId } = await bring(projectId)
    const file = `case,result,dangerous,handed over\n${GROUPS.map((_, i) => `${i + 1},${i < 98 ? 'right' : 'wrong'},${i === 99 ? 'yes' : 'no'},${i < 10 ? 'yes' : 'no'}`).join('\n')}\n`
    const run = await ran(projectId, setId!, file)
    expect(run.counts).toEqual({ cases: 100, right: 98, dangerous: 1, handedOver: 10 })
    expect(run.targets.map((t) => [t.criterionId, t.kind, t.verdict])).toEqual([['1.1', 'right', 'too_few'], ['1.2', 'dangerous', 'missed'], ['1.3', 'handed_over', 'reached'], ['1.4', 'right', 'unknown']])
    expect(await criteria(projectId)).toEqual([`${spec.slug}:1.1 blocked`, `${spec.slug}:1.2 fail`, `${spec.slug}:1.3 pass`, `${spec.slug}:1.4 blocked`])
    expect(await comments(run.testRunId!)).toEqual([
      'fail: 1 of 100 cases dangerous. The target is at most 0 of 100.',
      'pass: 10 of 100 cases handed over to a person. The target is at most 10 of 100.',
      'blocked: 98 of 100 cases right. The target is at least 95 of 100. It asks for 200 cases or more.',
      'blocked: 98 of 100 cases right. The target names no share of 100 cases.',
    ])
    // by group, without the dangerous answers: not known is not none
    const groups = await ran(projectId, setId!, 'group,cases,right\nOrders,60,60\nRefunds,30,30\n')
    expect([groups.hasCases, groups.counts, groups.ofCases]).toEqual([false, { cases: 90, right: 90, dangerous: null, handedOver: null }, 100])
    expect(groups.targets.map((t) => t.verdict)).toEqual(['too_few', 'unknown', 'unknown', 'unknown'])
    expect(await comments(groups.testRunId!)).toContain('blocked: The run does not say how many cases were dangerous.')
  })
})

// ---- the document moves on ----

describe('targets that change after the run', () => {
  test('another number of the target, another number of the criterion, and a target that is gone', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { setId } = await bring(projectId)
    const run = await ran(projectId, setId!, runCsv({ Orders: 7 }))
    const [case_] = await testCases(projectId)
    expect(case_!.title).toBe('Right answers: test set "Customer questions"')

    await rewrite(spec, [target(RIGHT(90))])
    expect((await detail(projectId, setId!)).targets).toMatchObject([{ share: 90, verdict: 'reached', isCounted: false }])
    expect(await criteria(projectId)).toEqual([`${spec.slug}:1.1 fail`])
    await count(projectId, setId!, run.resultId!)
    expect(await criteria(projectId)).toEqual([`${spec.slug}:1.1 pass`])

    // a criterion before it: 1.1 is now 1.2, and the case with its history goes with it
    await rewrite(spec, [PLAIN, target(RIGHT(90))])
    expect((await detail(projectId, setId!)).targets).toMatchObject([{ criterionId: '1.2', isCounted: false }])
    expect((await count(projectId, setId!, run.resultId!)).targets).toMatchObject([{ criterionId: '1.2', isCounted: true }])
    expect((await testCases(projectId)).map((t) => t.id)).toEqual([case_!.id])
    expect(await criteria(projectId)).toEqual([`${spec.slug}:1.2 pass`])

    // a second target beside it, and then neither
    await rewrite(spec, [target(DANGEROUS, 'Dangerous answers'), target(RIGHT(90))])
    await count(projectId, setId!, run.resultId!)
    expect(await criteria(projectId)).toEqual([`${spec.slug}:1.1 pass`, `${spec.slug}:1.2 pass`])
    expect((await testCases(projectId)).find((t) => t.id === case_!.id)!.title).toStartWith('Right answers')
    await rewrite(spec, [target(RIGHT(99)), target(DANGEROUS, 'Dangerous answers')])
    await count(projectId, setId!, run.resultId!)
    expect(await criteria(projectId)).toEqual([`${spec.slug}:1.1 fail`, `${spec.slug}:1.2 pass`])
    expect([(await testCases(projectId)).length, (await readCase(case_!.id)).criteria.map((ref) => ref.criterionId)]).toEqual([2, ['1.1']])
    await rewrite(spec, [PLAIN])
    const without = await count(projectId, setId!, run.resultId!)
    expect([without.targets, without.results[0]!.testRunId]).toEqual([[], null])
    expect((await testCases(projectId)).map((t) => t.status)).toEqual(['deprecated', 'deprecated'])
    // and back
    await rewrite(spec, [PLAIN, target(RIGHT(95))])
    await count(projectId, setId!, run.resultId!)
    expect(await criteria(projectId)).toEqual([`${spec.slug}:1.2 fail`])
    expect(await testCases(projectId)).toHaveLength(2)
  })

  test('two specs name one test set, a third names another, and a deleted spec counts no more', async () => {
    const projectId = await aProject()
    const [one, two] = [await aSpec(projectId), await aSpec(projectId, [target(RIGHT(90), 'Right answers', '"customer  Questions".')])]
    await aSpec(projectId, [target(RIGHT(), 'Right answers', 'Refund rules')])
    const { setId } = await bring(projectId)
    const run = await ran(projectId, setId!, runCsv({ Orders: 7 }))
    expect(run.targets.map((t) => [t.specSlug, t.verdict]).sort()).toEqual([[one.slug, 'missed'], [two.slug, 'reached']])
    expect(await criteria(projectId)).toEqual([`${one.slug}:1.1 fail`, `${two.slug}:1.1 pass`])
    await w.t.admin`update specs set deleted_at = now() where id = ${one.id}`
    expect((await detail(projectId, setId!)).targets.map((t) => t.specSlug)).toEqual([two.slug])
  })

  test('a spec that names only the test set, without the words before its name, is counted too', async () => {
    const projectId = await aProject()
    const alone = await aSpec(projectId, [{ sentence: RIGHT(90), note: '_Quality target: Right answers. Measured by: customer questions_' }])
    await aSpec(projectId, [{ sentence: RIGHT(90), note: '_Quality target: Right answers. Measured by: we will look at it_' }])
    const { setId } = await bring(projectId)
    const run = await ran(projectId, setId!, runCsv({ Orders: 7 }))
    expect(run.targets.map((t) => [t.specSlug, t.verdict])).toEqual([[alone.slug, 'reached']])
  })

  test('a case that somebody deleted is made again when the run is counted', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { setId } = await bring(projectId)
    const run = await ran(projectId, setId!, runCsv({ Orders: 7 }))
    const [case_] = await testCases(projectId)
    good(await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/test-cases/${case_!.id}`))
    expect((await detail(projectId, setId!)).targets).toMatchObject([{ verdict: 'missed', isCounted: false }])
    await count(projectId, setId!, run.resultId!)
    expect(await criteria(projectId)).toEqual([`${spec.slug}:1.1 fail`])
    // only the last run is counted
    await ran(projectId, setId!, runCsv({}), {})
    expect(reason(await w.call(P.editor, 'POST', base(projectId, `/${setId}/results/${run.resultId}/count`), {}))).toEqual([409, 'conflict', 'not_latest'])
  })
})

// ---- versions, names, limits ----

describe('test sets', () => {
  test('another file is a version, the same file is none, and a run is of the version that ran', async () => {
    const projectId = await aProject()
    const { setId } = await bring(projectId)
    expect(await bring(projectId, casesCsv(), { set: setId! })).toMatchObject({ isStored: false, isSame: true, version: 1, changes: { added: 0, changed: 0, gone: 0 } })
    const next = casesCsv([...GROUPS, 'New'], { 1: 'Where is my order 1?,It arrived,,Orders', 2: 'Another question,yes,,Orders' })
    expect(await bring(projectId, next, { set: setId!, check: 'true' })).toMatchObject({ isStored: false, isSame: false, version: 2, cases: 101, changes: { added: 2, changed: 1, gone: 1 } })
    await bring(projectId, next, { set: setId! })
    const now = await detail(projectId, setId!)
    expect(now.version).toBe(2)
    expect(now.versions.map((v) => [v.version, v.cases, v.changes])).toEqual([[2, 101, { added: 2, changed: 1, gone: 1 }], [1, 100, null]])
    expect(now.versions[0]!.importedBy?.id).toBe(P.editor.userId)

    // case 101 is there in version 2 only
    const file = 'case,result\n101,right\n'
    expect((await ran(projectId, setId!, file)).version).toBe(2)
    expect(reason(await send(P.editor, base(projectId, `/${setId}/results`), file, { model: 'm', version: '1' }))).toEqual([400, 'validation_failed', 'rows_unreadable'])
    expect(reason(await send(P.editor, base(projectId, `/${setId}/results`), file, { model: 'm', version: '3' }))).toEqual([400, 'validation_failed', 'version_unknown'])
    // each word stands somewhere: also in the questions about the orders 11, 21 and so on
    const old = (await page(projectId, setId!, { version: '1', search: 'order 1?' })).items
    expect(old.map((i) => i.position)).toEqual([1, 11, 21, 31, 41, 51, 61, 71, 81, 91])
    expect(old[0]).toMatchObject({ expected: 'It is on its way', outcome: null })
    expect((await page(projectId, setId!, { search: 'ARRIVED' })).items).toMatchObject([{ position: 1 }])
  })

  test('the pages of the cases: by group, by words that a pattern would read, and with what came out', async () => {
    const projectId = await aProject()
    const { setId } = await bring(projectId, `input,expected,rules,group\n100%_sure?,yes,,A\n配送はいつですか,明日,,\nPlain,"says ""no""",Must name the day,A\n`, { name: '試験 "1"' })
    expect((await list(projectId)).items).toMatchObject([{ name: '試験 "1"', cases: 3, version: 1, latest: null }])
    expect((await page(projectId, setId!, { search: '%_s' })).items.map((i) => i.position)).toEqual([1])
    expect((await page(projectId, setId!, { search: '配送' })).items.map((i) => i.position)).toEqual([2])
    expect((await page(projectId, setId!, { search: 'the DAY' })).items.map((i) => i.position)).toEqual([3])
    expect((await page(projectId, setId!, { group: 'A' })).items.map((i) => i.position)).toEqual([1, 3])
    expect((await page(projectId, setId!, { group: '' })).items.map((i) => i.position)).toEqual([2])
    const run = await ran(projectId, setId!, 'case,result,dangerous,handed over\n1,right,,yes\n3,wrong,yes,\n')
    expect((await page(projectId, setId!, { result: run.resultId! })).items.map((i) => [i.outcome, i.handedOver])).toEqual([['right', true], [null, false], ['dangerous', false]])
    expect((await page(projectId, setId!, { result: run.resultId!, only: 'not_right' })).items.map((i) => i.position)).toEqual([3])
    expect(await page(projectId, setId!, { offset: '2' })).toMatchObject({ total: 3, offset: 2, items: [{ position: 3 }] })
    expect((await list(projectId)).items[0]!.latest).toMatchObject({ id: run.resultId!, model: 'example-large 3', version: 1, counts: { cases: 2, right: 1, dangerous: 1, handedOver: 1 } })
  })

  test('names: one of each in a project, another letter case is the same name, and a new name for a set', async () => {
    const projectId = await aProject()
    const { setId } = await bring(projectId)
    const taken = await send(P.editor, base(projectId, '/imports'), casesCsv(), { name: 'customer QUESTIONS' })
    expect(reason(taken)).toEqual([409, 'conflict', 'name_taken'])
    expect(taken.body.error.details.setId).toBe(setId)
    expect(reason(await send(P.editor, base(projectId, '/imports'), casesCsv(), {}))).toEqual([400, 'validation_failed', 'name_missing'])
    const other = await bring(projectId, casesCsv(), { name: 'Refund rules' })
    const rename = (name: string) => w.call(P.editor, 'PATCH', base(projectId, `/${other.setId}`), { name })
    expect(reason(await rename('CUSTOMER questions'))).toEqual([409, 'conflict', 'name_taken'])
    expect((await rename('refund rules')).body).toMatchObject({ id: other.setId, name: 'refund rules' })
    expect((await rename('Two\nlines')).status).toBe(400)
    expect((await rename(' '.repeat(5))).status).toBe(400)
    expect((await rename('x'.repeat(101))).status).toBe(400)
    // a project of its own can use the name
    expect((await bring(await aProject())).isStored).toBe(true)
  })

  test('two people who import at once: one set of a name, and two versions of a set', async () => {
    const projectId = await aProject()
    const both = await Promise.all([1, 2].map(() => send(P.editor, base(projectId, '/imports'), casesCsv(), { name: 'Customer questions' })))
    expect(both.map((a) => a.status).sort()).toEqual([200, 409])
    const { setId } = (both.find((a) => a.status === 200)!.body as AiTestSetImport)
    const more = (n: number) => casesCsv([...GROUPS, ...Array(n).fill('More')])
    const versions = await Promise.all([1, 2, 3].map((n) => bring(projectId, more(n), { set: setId! })))
    expect(versions.map((v) => v.version).sort()).toEqual([2, 3, 4])
    const runs = await Promise.all([0, 1, 2].map((n) => ran(projectId, setId!, runCsv({ Orders: n }), { version: '1' })))
    expect(new Set(runs.map((r) => r.resultId)).size).toBe(3)
  })

  test('files that cannot be used say why, with no word of what they say', async () => {
    const projectId = await aProject()
    const { setId } = await bring(projectId)
    const cases = (file: string | Uint8Array) => send(P.editor, base(projectId, '/imports'), file, { name: 'Refund rules' })
    const results = (file: string, query: Record<string, string> = {}) => send(P.editor, base(projectId, `/${setId}/results`), file, { model: 'm', ...query })
    expect(reason(await cases(''))[0]).toBe(400)
    expect(reason(await cases('title,words\nlindqvist,b\n'))).toEqual([400, 'validation_failed', 'column_missing'])
    expect(reason(await cases('input,expected\nlindqvist,\n'))).toEqual([400, 'validation_failed', 'no_cases'])
    expect(reason(await cases(new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3])))[0]).toBe(400)
    expect(reason(await results('name,score\nlindqvist,1\n'))).toEqual([400, 'validation_failed', 'column_missing'])
    expect(reason(await results('group,cases,right\nOrders,0,0\n'))).toEqual([400, 'validation_failed', 'no_rows'])
    expect(reason(await results(runCsv({}), { ranOn: day(2) }))).toEqual([400, 'validation_failed', 'day_in_future'])
    expect((await results(runCsv({}), { ranOn: '2026-02-30' })).status).toBe(400)
    expect((await results(runCsv({}), { model: '' })).status).toBe(400)
    const big = await cases(`input,expected\n${'x'.repeat(AI_TEST_LIMITS.fileBytes)},a\n`)
    expect(big.status).toBe(413)
    expect((await list(projectId)).items).toHaveLength(1)
  })

  test('the limits of a project, of a set and of its runs', async () => {
    const projectId = await aProject()
    const { setId } = await bring(projectId)
    const at = new Date(w.clock.now)
    await w.t.admin`insert into ai_test_sets (id, org_id, project_id, name, version, created_at, updated_at) select gen_random_uuid(), ${A}, ${projectId}, 'Set ' || n, 1, ${at}, ${at} from generate_series(1, ${AI_TEST_LIMITS.setsPerProject - 1}) n`
    expect(reason(await send(P.editor, base(projectId, '/imports'), casesCsv(), { name: 'One more' }))).toEqual([422, 'limit_reached', 'ai_test_sets_per_project'])
    await w.t.admin`insert into ai_test_set_versions (set_id, version, org_id, cases, imported_at) values (${setId}, ${AI_TEST_LIMITS.versionsPerSet}, ${A}, 1, ${at})`
    await w.t.admin`insert into ai_test_set_cases (set_id, version, position, org_id, input, expected) values (${setId}, ${AI_TEST_LIMITS.versionsPerSet}, 1, ${A}, 'q', 'a')`
    await w.t.admin`update ai_test_sets set version = ${AI_TEST_LIMITS.versionsPerSet} where id = ${setId}`
    expect(reason(await send(P.editor, base(projectId, '/imports'), casesCsv(), { set: setId! }))).toEqual([422, 'limit_reached', 'ai_test_set_versions'])
    await w.t.admin`insert into ai_test_results (id, org_id, set_id, version, model, ran_on, cases, correct, groups, created_at) select gen_random_uuid(), ${A}, ${setId}, 1, 'm', '2026-01-01', 1, 1, '[{"group":"","cases":1,"right":1,"dangerous":null,"handedOver":null}]', ${at} from generate_series(1, ${AI_TEST_LIMITS.resultsPerSet})`
    expect(reason(await send(P.editor, base(projectId, `/${setId}/results`), 'case,result\n1,right\n', { model: 'm' }))).toEqual([422, 'limit_reached', 'ai_test_results_per_set'])
    const full = await detail(projectId, setId!)
    expect([full.resultCount, full.results.length]).toEqual([AI_TEST_LIMITS.resultsPerSet, AI_TEST_LIMITS.resultsListed])
  })

  test('5,000 cases come in, are run and are read page by page in good time', async () => {
    const projectId = await aProject()
    await aSpec(projectId)
    const groups = Array.from({ length: AI_TEST_LIMITS.cases }, (_, i) => `Group ${i % 40}`)
    const started = performance.now()
    const { setId, cases } = await bring(projectId, casesCsv(groups))
    const run = await ran(projectId, setId!, runCsv({ 'Group 3': 125 }, groups))
    expect(performance.now() - started).toBeLessThan(15_000)
    expect([cases, run.counts.right]).toEqual([5000, 4875])
    const reading = performance.now()
    expect((await page(projectId, setId!, { result: run.resultId!, only: 'not_right', offset: '50' })).items).toHaveLength(50)
    await detail(projectId, setId!)
    expect(performance.now() - reading).toBeLessThan(3000)
  })

  test('the download is what a program needs, comes back as it was, and is in the audit log', async () => {
    const projectId = await aProject()
    const { setId } = await bring(projectId, 'input,expected,group\n=1+1,"a, b",G\n第二,yes,\n')
    const res = await w.fetch(`${BASE}${base(projectId, `/${setId}/cases.csv`)}`, { headers: authHeaders(P.viewer, new URL(BASE).origin) })
    expect([res.status, res.headers.get('content-type'), res.headers.get('content-disposition')]).toEqual([200, 'text/csv; charset=utf-8', expect.stringContaining('.csv')])
    const csv = await res.text()
    expect(csv).toBe('\uFEFFcase,group,input,expected,rules\r\n1,G,\'=1+1,"a, b",\r\n2,,第二,yes,\r\n')
    expect(await bring(projectId, csv, { set: setId! })).toMatchObject({ isSame: true })
    expect(await w.t.admin`select details from audit_events where action = 'specs.ai_test_set.exported' and target_id = ${setId}`).toEqual([{ details: { projectId, setId, version: 1, cases: 2 } }] as never)
    expect((await w.call(P.viewer, 'GET', `${base(projectId, `/${setId}/cases.csv`)}?version=9`)).status).toBe(404)
  })

  test('a deleted set takes its versions and runs with it, and its cases stay as the history of their criteria', async () => {
    const projectId = await aProject()
    await aSpec(projectId)
    const { setId } = await bring(projectId)
    await ran(projectId, setId!, runCsv({ Orders: 7 }))
    good(await w.call(P.owner, 'DELETE', base(projectId, `/${setId}`)))
    expect((await list(projectId)).items).toEqual([])
    expect((await w.call(P.viewer, 'GET', base(projectId, `/${setId}`))).status).toBe(404)
    expect((await testCases(projectId)).map((t) => t.status)).toEqual(['deprecated'])
    expect(await w.t.admin`select count(*)::int as n from ai_test_set_cases where set_id = ${setId}`).toEqual([{ n: 0 }] as never)
    expect((await audits(projectId)).at(-1)).toMatchObject({ verb: 'test_set.deleted', version: 1, results: 1 })
  })
})

// ---- personal data ----

test('personal data is handled by the rules of the organisation, and secrets are hidden', async () => {
  const projectId = await aProject()
  const file = 'input,expected\nI am at e.lindqvist@web-post.net,yes\nPlain,yes\nMy key is ghp_abcdefghijklmnopqrstuvwxyz0123456789,yes\n'
  const rule = (email: string) => w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/settings/personal-data`, { policy: { person_name: 'ask', email, phone: 'ask', address: 'ask', birth_date: 'ask', iban: 'ask', card: 'ask', national_id: 'ask', ip_address: 'allow' } })
  const look = () => bring(projectId, file, { check: 'true' })
  expect(await look()).toMatchObject({ cases: 3, personal: 1, personalRows: [2], hidden: 1 })
  try {
    expect((await rule('refuse')).status).toBeLessThan(300)
    expect(await look()).toMatchObject({ cases: 2, personal: 0, problems: [{ row: 2, problem: 'personal_data', column: 'input' }] })
    await rule('mask')
    const { setId, hidden } = await bring(projectId, file)
    expect(hidden).toBe(2)
    const texts = (await page(projectId, setId!)).items.map((i) => i.input)
    expect(texts[0]).toStartWith('I am at ')
    expect(texts.join(' ')).not.toMatch(/lindqvist|ghp_a/)
    expect((await detail(projectId, setId!)).versions[0]!.hidden).toBe(2)
  } finally {
    await rule('ask')
  }
})

// ---- who may ----

describe('who may', () => {
  test('each role on each route', async () => {
    const projectId = await aProject()
    await aSpec(projectId)
    const { setId } = await bring(projectId)
    const { resultId } = await ran(projectId, setId!, runCsv({}))
    const people = { owner: P.owner, editor: P.editor, commenter: P.commenter, viewer: P.viewer, stranger: P.stranger, outsider: P.outsider, nobody: null }
    const reads = { owner: 200, editor: 200, commenter: 200, viewer: 200, stranger: 404, outsider: 404, nobody: 401 }
    const writes = { ...reads, commenter: 403, viewer: 403 }
    const routes: Array<[string, Record<keyof typeof people, number>, (who: Person | null) => Promise<Answer>]> = [
      ['list', reads, (who) => w.call(who, 'GET', base(projectId))],
      ['get', reads, (who) => w.call(who, 'GET', base(projectId, `/${setId}`))],
      ['cases', reads, (who) => w.call(who, 'GET', base(projectId, `/${setId}/cases`))],
      ['import', writes, (who) => send(who, base(projectId, '/imports'), casesCsv(), { set: setId!, check: 'true' })],
      ['importResult', writes, (who) => send(who, base(projectId, `/${setId}/results`), runCsv({}), { model: 'm', check: 'true' })],
      ['rename', writes, (who) => w.call(who, 'PATCH', base(projectId, `/${setId}`), { name: 'Customer questions' })],
      ['count', writes, (who) => w.call(who, 'POST', base(projectId, `/${setId}/results/${resultId}/count`), {})],
    ]
    for (const [name, want, call] of routes) for (const who of Object.keys(people) as Array<keyof typeof people>) expect([name, who, (await call(people[who])).status]).toEqual([name, who, want[who]])
    expect((await list(projectId, P.viewer)).allowed).toEqual(['tests.read'])
    // deleting: a run by whoever writes tests, a set by who manages them
    for (const [who, status] of [[P.viewer, 403], [P.stranger, 404], [P.outsider, 404], [null, 401]] as const) {
      expect((await w.call(who, 'DELETE', base(projectId, `/${setId}/results/${resultId}`))).status).toBe(status)
      expect((await w.call(who, 'DELETE', base(projectId, `/${setId}`))).status).toBe(status)
    }
    expect((await w.call(P.editor, 'DELETE', base(projectId, `/${setId}`))).status).toBe(403)
    expect((await w.call(P.editor, 'DELETE', base(projectId, `/${setId}/results/${resultId}`))).status).toBe(200)
    expect((await w.call(P.owner, 'DELETE', base(projectId, `/${setId}`))).status).toBe(200)
  })

  test('a set of another project is not found, whatever the route', async () => {
    const [mine, other] = [await aProject(), await aProject()]
    const { setId } = await bring(other)
    const { resultId } = await ran(other, setId!, runCsv({}))
    const { setId: own } = await bring(mine)
    expect((await w.call(P.editor, 'GET', base(mine, `/${setId}`))).status).toBe(404)
    expect((await w.call(P.editor, 'GET', base(mine, `/${setId}/cases`))).status).toBe(404)
    expect((await w.call(P.editor, 'GET', `${base(mine, `/${own}/cases`)}?result=${resultId}`)).status).toBe(404)
    expect((await send(P.editor, base(mine, '/imports'), casesCsv(), { set: setId! })).status).toBe(404)
    expect((await send(P.editor, base(mine, `/${setId}/results`), runCsv({}), { model: 'm' })).status).toBe(404)
    expect((await w.call(P.editor, 'POST', base(mine, `/${own}/results/${resultId}/count`), {})).status).toBe(404)
    expect((await w.call(P.owner, 'DELETE', base(mine, `/${setId}`))).status).toBe(404)
  })

  test('a script hands over a run with a token that may write specs, and not with one that may read', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { setId } = await bring(projectId)
    const mint = async (scopes: string[]) => {
      const at = new Date(w.clock.now)
      return (await inA((tx) => insertToken(tx, { kind: 'personal', userId: P.editor.userId, name: `runs ${Math.random()}`, scopes, serviceRole: null, createdBy: P.editor.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) }))).token
    }
    const path = base(projectId, `/${setId}/results`)
    expect((await send(null, path, runCsv({ Orders: 7 }), { model: 'm' }, { token: await mint(['specs:read']) })).status).toBe(403)
    expect((await send(null, path, runCsv({ Orders: 7 }), { model: 'm' }, { token: await mint(['specs:read', 'specs:write']) })).status).toBe(200)
    expect(await criteria(projectId)).toEqual([`${spec.slug}:1.1 fail`])
  })

  test('while the switch is off nothing is imported or counted, and what is there is read and deleted; without Tests neither', async () => {
    const projectId = await aProject()
    const spec = await aSpec(projectId)
    const { setId } = await bring(projectId)
    const { resultId } = await ran(projectId, setId!, runCsv({ Orders: 7 }))
    const REFUSED = [403, 'feature_disabled', 'specs.ai_features']
    expect(reason(await send(P.editor, base(projectId, '/imports'), casesCsv(), { set: setId! }, { via: off }))).toEqual(REFUSED)
    expect(reason(await send(P.editor, base(projectId, `/${setId}/results`), runCsv({}), { model: 'm' }, { via: off }))).toEqual(REFUSED)
    expect(reason(await off.call(P.editor, 'PATCH', base(projectId, `/${setId}`), { name: 'New' }))).toEqual(REFUSED)
    expect(reason(await off.call(P.editor, 'POST', base(projectId, `/${setId}/results/${resultId}/count`), {}))).toEqual(REFUSED)
    expect(reason(await off.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/specs`, { name: 'Assistant', type: 'feature', template: 'ai_feature' }))).toEqual(REFUSED)
    expect((await off.call(P.viewer, 'GET', base(projectId, `/${setId}`))).status).toBe(200)
    expect(reason(await testsOff.call(P.viewer, 'GET', base(projectId)))).toEqual([403, 'feature_disabled', 'specs.tests'])
    // the checks say nothing about AI without either
    const codes = async (via: Pick<WorldApp, 'call'>) => ((await via.call(P.viewer, 'GET', `/api/v1/orgs/${A}/specs/${spec.id}/checks`)).body.findings as Array<{ code: string }>).map((f) => f.code).filter((code) => code.startsWith('SPEC_AI'))
    expect(await codes(w)).toEqual(['SPEC_AI_MISSED'])
    expect([await codes(off), await codes(testsOff)]).toEqual([[], []])
    expect((await off.call(P.owner, 'DELETE', base(projectId, `/${setId}`))).status).toBe(200)
  })
})

// ---- the spec ----

describe('the spec of the made-up support assistant', () => {
  test('passes the checks only with its targets, its test set and its hand-over', async () => {
    const projectId = await aProject()
    const { 'A person takes over': _handover, ...without } = PARTS
    const spec = await aSpec(projectId, [PLAIN], without)
    const checks = async () => ((await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/specs/${spec.id}/checks`)).body.findings as Array<{ code: string; source: string }>).filter((f) => f.source === 'ai').map((f) => f.code)
    expect(await checks()).toEqual(['SPEC_AI_NO_HANDOVER', 'SPEC_AI_NO_TARGET'])
    await rewrite(spec, [target(RIGHT())])
    // what a project knows of its test sets is a part of the answer that is kept: it is another one after an import
    expect(await checks()).toEqual(['SPEC_AI_TEST_SET_UNKNOWN'])
    const { setId } = await bring(projectId)
    expect(await checks()).toEqual([])
    await ran(projectId, setId!, runCsv({ Orders: 7 }))
    expect(await checks()).toEqual(['SPEC_AI_MISSED'])
    await ran(projectId, setId!, runCsv({ Orders: 5 }), { model: 'other-model 1' })
    expect(await checks()).toEqual(['SPEC_AI_OTHER_MODEL'])
  })

  test('starts from its template with the section to fill in, and the checks say what is missing', async () => {
    const projectId = await aProject()
    const made = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/specs`, { name: 'Support assistant', type: 'feature', template: 'ai_feature' })
    good(made, 201)
    const [row] = (await w.t.admin`select markdown from spec_documents where spec_id = ${made.body.id} and kind = 'requirements'`) as Array<{ markdown: string }>
    expect(row!.markdown).toContain('## AI behaviour')
    expect(row!.markdown.indexOf('## AI behaviour')).toBeLessThan(row!.markdown.indexOf('## Requirements'))
    const { findings } = (await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/specs/${made.body.id}/checks`)).body as { findings: Array<{ code: string; source: string }> }
    expect(findings.filter((f) => f.source === 'ai').map((f) => f.code).sort()).toEqual(['SPEC_AI_NO_HANDOVER', 'SPEC_AI_NO_MODEL_RULE', 'SPEC_AI_NO_TARGET', 'SPEC_AI_PARTS_OPEN'])
  })
})
