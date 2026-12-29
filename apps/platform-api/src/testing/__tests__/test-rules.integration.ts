/**
 * DBR-7 on PostgreSQL through the real routes: which rules of feature documents a test case checks.
 *
 * - What the agent proposed waits, by feature and rule; a person accepts or declines many at once, and two who do it at the same
 *   time decide each link once. A declined one is not proposed again; a person who links the rule takes it all the same.
 * - A link follows its rule: other words keep it, a rule that leaves the text (or whose document is deleted) is gone and counts
 *   nowhere, and it is back when the rule is. A deleted case takes its links out of every list.
 * - Cases without a rule and without a criterion are counted, and the list finds them.
 * - An accepted link counts for the test cases of the feature, for what a change can touch and for a control.
 * - Roles, a script's token, a person with a part of the project, another organisation, the kill switch, the limit of a case. No
 *   word of a rule or a reason is in a log line, an audit entry or an activity row.
 *
 * Run by `bun run test:platform testing` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SPECS_TEST_RULE_ROUTES, SPECS_TESTS_ROUTES, TEST_RULE_LIMITS, type CaseRules, type DecideTestRuleLinksResult, type FeatureConnected, type FoundTestRules, type TestRuleLinkList, type TestCasePage } from '@nexgile/platform-client'
import { writeMarkdown } from '../../../test/helpers/feature-rules.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { writeAreaMember } from '../../specs/areas/store.ts'
import { loadControls } from '../../specs/controls/chain.ts'
import { setSpecFeatures } from '../../specs/features.ts'
import { createProjectDoc } from '../../specs/project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { hasCasesToLink, proposeRuleLinks, type NamedRuleLink } from '../rules.ts'
import { createTestCase, type TestsEnv } from '../service.ts'

setDefaultTimeout(60_000)

type Who = 'owner' | 'editor' | 'commenter' | 'viewer' | 'stranger' | 'outsider'
let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let sctx: SpecsContext
let env: TestsEnv
let A = ''
const P = {} as Record<Who, Person>

/** Words that must not be in a log line, an audit entry or an activity row. */
const SECRETS = ['gift voucher', 'the third step pays']

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'tcr')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'commenter', 'viewer', 'stranger'] as const) {
    P[who] = await w.signIn(`tcr-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  env = { audit: w.deps.auditSink, now: () => w.clock.now }
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.test_case_rules', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { flags } })
}, 120_000)

afterAll(async () => {
  const kept = ((await w.t.admin`select details::text as t from audit_events where org_id = ${A} union all select data::text from spec_activity where org_id = ${A}`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const logs = [...w.lines, ...off.lines].join('\n')
  await w?.close()
  expect(kept).toContain('"links": 2')
  for (const secret of SECRETS) expect([secret, kept.includes(secret), logs.includes(secret)]).toEqual([secret, false, false])
}, 60_000)

// ---- helpers ----

const org = () => `/api/v1/orgs/${A}`
const RULES = ['REQ-SHP-001 The system shall take one gift voucher for each order.', 'REQ-SHP-002 The system shall refuse a voucher that ended yesterday.', 'REQ-SHP-003 The system shall keep a cart for a day.']
const feature = (rules: readonly string[], title = 'Vouchers') => `# ${title}\n\n## Requirements\n\n${rules.map((r) => `- ${r}\n`).join('')}\n## Behaviour and rules\n\n- A cart without an owner is thrown away at night.\n`

const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1], who = P.owner) => w.t.db.withOrg(A, fn, { userId: who.userId })
const as = (who: Person) => ({ userId: who.userId, source: 'person' as const })
let keys = 0
async function aProject(): Promise<string> {
  const n = ++keys
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, as(P.owner), { name: 'Shop', key: `R${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + Math.floor(n / 26))}`, description: 'DBR-7', visibility: 'private' })
    for (const role of ['editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, as(P.owner), project.id, P[role].userId, role)
    return project.id
  })
}
const aFeature = (projectId: string, rules: readonly string[] = RULES, name = 'vouchers', title = 'Vouchers') =>
  inA(async (tx) => {
    const { id } = await createProjectDoc(tx, sctx, as(P.owner), projectId, { kind: 'feature', name, title })
    await writeMarkdown(tx, id, feature(rules, title))
    return id
  })
const write = (documentId: string, rules: readonly string[]) => inA((tx) => writeMarkdown(tx, documentId, feature(rules)))
const cases = (projectId: string, titles: readonly string[], more: Partial<Parameters<typeof createTestCase>[4]> = {}) =>
  inA(async (tx) => {
    const ids: string[] = []
    for (const title of titles) ids.push((await createTestCase(tx, env, as(P.owner), projectId, { title, steps: [{ action: 'Pay', expected: 'It is paid' }], ...more })).id)
    return ids
  })
/** The agent of the editor proposes links. */
const propose = (projectId: string, links: Array<Omit<NamedRuleLink, 'reason'> & { reason?: string }>) =>
  inA((tx) => proposeRuleLinks(tx, env, { userId: P.editor.userId, source: 'agent', sourceRef: `agent-chat:${Bun.randomUUIDv7()}` }, projectId, links.map((l) => ({ reason: 'the third step pays with two', ...l }))), P.editor)

const good = <T>(a: Answer, status = 200): T => {
  if (a.status !== status) throw new Error(`answered ${a.status} ${a.text.slice(0, 600)}`)
  return a.body as T
}
const R = SPECS_TEST_RULE_ROUTES
const waiting = async (projectId: string, query = '', who = P.viewer) => R['specs.testCaseRules.list'].response.parse(good(await w.call(who, 'GET', `${org()}/spec-projects/${projectId}/test-cases/rule-links${query}`))) as TestRuleLinkList
const decide = (projectId: string, decision: string, linkIds: string[], who: Person | null = P.editor) => w.call(who, 'POST', `${org()}/spec-projects/${projectId}/test-cases/rule-links/decisions`, { decision, linkIds })
const find = async (projectId: string, q: string) => R['specs.testCaseRules.find'].response.parse(good(await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/test-cases/rules?${new URLSearchParams({ q })}`))) as FoundTestRules
const ofCase = async (caseId: string, who = P.viewer) => (R['specs.testCaseRules.ofCase'].response.parse(good(await w.call(who, 'GET', `${org()}/test-cases/${caseId}/rules`))) as CaseRules).items
const link = (caseId: string, ruleId: string, who: Person | null = P.editor) => w.call(who, 'PUT', `${org()}/test-cases/${caseId}/rules/${ruleId}`)
const unlink = (caseId: string, ruleId: string, who: Person | null = P.editor) => w.call(who, 'DELETE', `${org()}/test-cases/${caseId}/rules/${ruleId}`)
const list = async (projectId: string, query: Record<string, string> = {}) => SPECS_TESTS_ROUTES['specs.testCases.list'].response.parse(good(await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/test-cases?${new URLSearchParams(query)}`))) as TestCasePage
const history = async (caseId: string) => (good<{ items: Array<{ field: string; old: unknown; new: unknown; source: string }> }>(await w.call(P.viewer, 'GET', `${org()}/test-cases/${caseId}/history`))).items.filter((e) => e.field === 'rules').map((e) => [e.old, e.new, e.source])
const activity = async (projectId: string) => ((await w.t.admin`select verb, data from spec_activity where org_id = ${A} and project_id = ${projectId} and verb like 'specs.test_case%rule%' order by id`) as Array<{ verb: string; data: Record<string, unknown> }>).map((r) => [r.verb.replace('specs.', ''), r.data] as const)
const ruleId = async (projectId: string, q: string) => (await find(projectId, q)).items[0]!.id
const names = (l: TestRuleLinkList) => l.items.map((i) => `${i.rule.feature} ${i.rule.ref} TC-${i.case.number}`)

// ---- proposals ----

describe('a regression test that is made from a bug (TST-7)', () => {
  test('checks the rules of the case that found it, with their limits; not what waits, nor a rule that is gone', async () => {
    const project = await aProject()
    const limits = ['REQ-SHP-001 The system shall take one gift voucher for each order.', 'REQ-SHP-002 The system shall refuse a voucher of more than 50 EUR.', 'REQ-SHP-003 The system shall keep a cart for a day.']
    const vouchers = await aFeature(project, limits)
    const [found] = await cases(project, ['A voucher of 50 EUR'], { status: 'active' })
    good(await w.call(P.editor, 'PUT', `${org()}/test-cases/${found}/rules/${await ruleId(project, 'REQ-SHP-002')}`, { limit: '50 EUR', side: 'at' }))
    good(await link(found!, await ruleId(project, 'REQ-SHP-003')))
    await propose(project, [{ number: 1, documentId: vouchers, rule: 'REQ-SHP-001' }])
    const { run } = good<{ run: { id: string } }>(await w.call(P.editor, 'POST', `${org()}/spec-projects/${project}/test-runs`, { name: 'Release 3', caseIds: [found] }), 201)
    const [execution] = good<{ items: Array<{ id: string; version: number }> }>(await w.call(P.editor, 'GET', `${org()}/test-runs/${run.id}/executions`)).items
    const { filedBug } = good<{ filedBug: { id: string } }>(await w.call(P.editor, 'PATCH', `${org()}/test-executions/${execution!.id}`, { version: execution!.version, result: 'fail', comment: 'It was refused.', fileBug: { description: 'A voucher of 50 EUR is refused.' } }))
    await write(vouchers, limits.slice(0, 2))

    const regress = () => w.call(P.editor, 'POST', `${org()}/test-bugs/${filedBug.id}/regression-case`)
    const made = good<{ testCase: { id: string; status: string } }>(await regress(), 201).testCase
    expect(made.status).toBe('draft')
    expect((await ofCase(made.id)).map((l) => [l.status, l.rule.ref, l.limit, l.side, l.changed])).toEqual([['accepted', 'REQ-SHP-002', '50 EUR', 'at', false]])
    // the case that found the bug keeps what it had
    expect((await ofCase(found!)).map((l) => [l.status, l.rule.ref])).toEqual(expect.arrayContaining([['accepted', 'REQ-SHP-002'], ['proposed', 'REQ-SHP-001']]))
  })
})

describe('links that the agent proposed', () => {
  test('wait by feature, rule and case, with what they rest on; a person decides many at once', async () => {
    const project = await aProject()
    // the chat is told of the tool only while there is something to propose
    const toLink = () => inA((tx) => hasCasesToLink(tx, project))
    const ids = await cases(project, ['One voucher', 'Two vouchers', 'An old voucher', 'An empty cart'])
    expect(await toLink()).toBe(false)
    const cart = await aFeature(project, ['REQ-CRT-001 The system shall empty a cart that was paid.'], 'cart', 'Cart')
    const vouchers = await aFeature(project)
    expect(await toLink()).toBe(true)
    const results = await propose(project, [
      { number: 2, documentId: vouchers, rule: 'REQ-SHP-001' },
      { number: 1, documentId: vouchers, rule: 'req-shp-001:' },
      { number: 3, documentId: vouchers, rule: 'The system shall refuse a voucher that ended yesterday.' },
      { number: 3, documentId: vouchers, rule: 'A cart without an owner is thrown away at night.' },
      { number: 4, documentId: cart, rule: 'REQ-CRT-001' },
    ])
    expect(results.map((r) => r.result)).toEqual(['added', 'added', 'added', 'added', 'added'])
    expect(await toLink()).toBe(false)
    const page = await waiting(project)
    expect(names(page)).toEqual(['Cart REQ-CRT-001 TC-4', 'Vouchers REQ-SHP-001 TC-1', 'Vouchers REQ-SHP-001 TC-2', 'Vouchers REQ-SHP-002 TC-3', 'Vouchers null TC-3'])
    expect(page.items[1]).toMatchObject({ status: 'proposed', reason: 'the third step pays with two', case: { id: ids[0], title: 'One voucher', originKey: null }, rule: { text: 'The system shall take one gift voucher for each order.', documentId: vouchers, gone: false } })
    expect([page.total, page.counts, page.mayDecide]).toEqual([5, { proposed: 5, accepted: 0, cases: 4, withoutRule: 0 }, false])
    expect(page.features).toEqual([{ documentId: cart, title: 'Cart', name: 'cart', proposed: 1, accepted: 0 }, { documentId: vouchers, title: 'Vouchers', name: 'vouchers', proposed: 4, accepted: 0 }])
    const one = await waiting(project, `?documentId=${cart}`, P.editor)
    expect([names(one), one.total, one.counts.proposed, one.mayDecide]).toEqual([['Cart REQ-CRT-001 TC-4'], 1, 5, true])

    // nothing counts before a person said yes
    expect(await history(ids[0]!)).toEqual([])
    const accepted = good<DecideTestRuleLinksResult>(await decide(project, 'accept', page.items.slice(1, 3).map((i) => i.id)))
    expect(accepted).toEqual({ decided: 2, skipped: 0 })
    expect(good<DecideTestRuleLinksResult>(await decide(project, 'decline', [page.items[3]!.id, page.items[1]!.id, page.items[3]!.id]))).toEqual({ decided: 1, skipped: 1 })
    const after = await waiting(project)
    expect([names(after), after.counts]).toEqual([['Cart REQ-CRT-001 TC-4', 'Vouchers null TC-3'], { proposed: 2, accepted: 2, cases: 4, withoutRule: 0 }])
    expect((await ofCase(ids[0]!)).map((l) => [l.status, l.rule.ref])).toEqual([['accepted', 'REQ-SHP-001']])
    expect((await ofCase(ids[2]!)).map((l) => [l.status, l.rule.ref])).toEqual([['proposed', null]])
    expect(await history(ids[0]!)).toEqual([[null, 'REQ-SHP-001', 'person']])
    expect(await history(ids[2]!)).toEqual([])
    expect(await activity(project)).toEqual([
      ['test_case_rules.proposed', { projectId: project, links: 5 }],
      ['test_case_rules.decided', { projectId: project, decision: 'accept', links: 2 }],
      ['test_case_rules.decided', { projectId: project, decision: 'decline', links: 1 }],
    ])
  })

  test('what a person said no to does not come back, what is there is not made twice, and what is not there is refused', async () => {
    const [project, other] = [await aProject(), await aProject()]
    const vouchers = await aFeature(project, [...RULES, 'The system shall print a receipt.', 'The system shall print a receipt.'])
    const elsewhere = await aFeature(other)
    const [first, second] = await cases(project, ['One', 'Two', 'Three'])
    await propose(project, [{ number: 1, documentId: vouchers, rule: 'REQ-SHP-001' }, { number: 2, documentId: vouchers, rule: 'REQ-SHP-001' }])
    const { items } = await waiting(project)
    good(await decide(project, 'decline', [items[0]!.id]))
    // taking an accepted one away says no as well
    good(await decide(project, 'accept', [items[1]!.id]))
    good(await unlink(second!, items[1]!.rule.id))
    expect(await history(second!)).toEqual([[null, 'REQ-SHP-001', 'person'], ['REQ-SHP-001', null, 'person']])
    const again = await propose(project, [
      { number: 1, documentId: vouchers, rule: 'REQ-SHP-001' },
      { number: 2, documentId: vouchers, rule: 'REQ-SHP-001' },
      { number: 1, documentId: vouchers, rule: 'REQ-SHP-002' },
      { number: 1, documentId: vouchers, rule: 'REQ-SHP-002' },
      { number: 9, documentId: vouchers, rule: 'REQ-SHP-002' },
      { number: 1, documentId: elsewhere, rule: 'REQ-SHP-002' },
      { number: 1, documentId: Bun.randomUUIDv7(), rule: 'REQ-SHP-002' },
      { number: 1, documentId: vouchers, rule: 'REQ-SHP-404' },
      { number: 1, documentId: vouchers, rule: 'The system shall print a receipt.' },
    ])
    expect(again.map((r) => r.problem ?? r.result)).toEqual(['declined', 'declined', 'added', 'exists', 'case_not_found', 'not_a_feature', 'not_a_feature', 'rule_not_found', 'rule_repeated'])
    // a person who links the rule says yes to it all the same
    expect((good<CaseRules>(await link(first!, items[0]!.rule.id))).items.map((l) => [l.status, l.rule.ref])).toEqual([['accepted', 'REQ-SHP-001'], ['proposed', 'REQ-SHP-002']])
    expect(names(await waiting(project))).toEqual(['Vouchers REQ-SHP-002 TC-1'])
  })

  test('two people who decide at the same time decide each link once', async () => {
    const project = await aProject()
    const vouchers = await aFeature(project)
    await cases(project, Array.from({ length: 12 }, (_, i) => `Case ${i + 1}`))
    await propose(project, Array.from({ length: 12 }, (_, i) => ({ number: i + 1, documentId: vouchers, rule: `REQ-SHP-00${(i % 3) + 1}` })))
    const ids = (await waiting(project)).items.map((i) => i.id)
    const answers = await Promise.all([decide(project, 'accept', ids), decide(project, 'decline', [...ids].reverse(), P.owner), decide(project, 'accept', ids.slice(3))])
    const sums = answers.map((a) => good<DecideTestRuleLinksResult>(a))
    expect(sums.reduce((n, a) => n + a.decided, 0)).toBe(12)
    const after = await waiting(project)
    expect(after.counts.proposed).toBe(0)
    expect(after.counts.accepted === 12 || after.counts.accepted === 0 || after.counts.accepted === 9).toBe(true)
    expect(after.counts.accepted + after.counts.withoutRule).toBe(12)
  })

  test('at most 200 are listed and decided at once; the next ones follow', async () => {
    const project = await aProject()
    const rules = Array.from({ length: 11 }, (_, i) => `REQ-BIG-${String(i + 1).padStart(3, '0')} The system shall do thing ${i + 1}.`)
    const doc = await aFeature(project, rules)
    await cases(project, Array.from({ length: 20 }, (_, i) => `Case ${i + 1}`))
    for (let r = 1; r <= 11; r += 1) await propose(project, Array.from({ length: 20 }, (_, i) => ({ number: i + 1, documentId: doc, rule: `REQ-BIG-${String(r).padStart(3, '0')}` })))
    const page = await waiting(project)
    expect([page.items.length, page.total]).toEqual([200, 220])
    const ids = page.items.map((i) => i.id)
    expect((await decide(project, 'accept', [...ids, Bun.randomUUIDv7()])).status).toBe(400)
    expect((await decide(project, 'accept', [])).status).toBe(400)
    expect((await decide(project, 'maybe', ids)).status).toBe(400)
    expect(good<DecideTestRuleLinksResult>(await decide(project, 'accept', ids))).toEqual({ decided: 200, skipped: 0 })
    const rest = await waiting(project)
    expect([rest.items.length, rest.counts.accepted]).toEqual([20, 200])
  })
})

// ---- a person links ----

describe('a rule that a person links', () => {
  test('counts at once and only once, stands in the history, and is found by its id, its words or its feature', async () => {
    const project = await aProject()
    await aFeature(project)
    const [first] = await cases(project, ['One'])
    expect((await find(project, 'gift ORDER')).items.map((r) => r.ref)).toEqual(['REQ-SHP-001'])
    expect((await find(project, 'shp-002')).items.map((r) => r.ref)).toEqual(['REQ-SHP-002'])
    expect((await find(project, 'vouchers')).items.map((r) => r.ref)).toEqual(['REQ-SHP-001', 'REQ-SHP-002', 'REQ-SHP-003', null])
    expect(await find(project, '100%')).toEqual({ items: [], isMore: false })
    expect((await find(project, '_')).items).toEqual([])
    const rule = await ruleId(project, 'REQ-SHP-001')
    for (let i = 0; i < 2; i += 1) expect(good<CaseRules>(await link(first!, rule)).items.map((l) => [l.status, l.reason, l.rule.id])).toEqual([['accepted', null, rule]])
    expect(await history(first!)).toEqual([[null, 'REQ-SHP-001', 'person']])
    const at = await activity(project)
    expect(at.map(([verb, data]) => [verb, data.case, Object.keys(data).sort()])).toEqual([['test_case.rule_linked', 'TC-1', ['case', 'caseId', 'documentId', 'projectId']]])
    expect((await unlink(first!, rule)).status).toBe(200)
    expect((await unlink(first!, rule)).status).toBe(404)
    expect(await ofCase(first!)).toEqual([])
  })

  test('two clicks at once make one link', async () => {
    const project = await aProject()
    await aFeature(project)
    const [first] = await cases(project, ['One'])
    const rule = await ruleId(project, 'REQ-SHP-001')
    const both = await Promise.all([link(first!, rule), link(first!, rule, P.owner), link(first!, rule)])
    expect(both.map((a) => a.status)).toEqual([200, 200, 200])
    expect((await ofCase(first!)).length).toBe(1)
    expect((await history(first!)).length).toBe(1)
  })

  test('must be in the text of a feature of the same project, and a case has at most 20', async () => {
    const [project, other] = [await aProject(), await aProject()]
    const many = Array.from({ length: 21 }, (_, i) => `REQ-MNY-${String(i + 1).padStart(3, '0')} The system shall count to ${i + 1}.`)
    const doc = await aFeature(project, many)
    await aFeature(other)
    const [first] = await cases(project, ['One'])
    const refused = async (id: string) => {
      const a = await link(first!, id)
      return [a.status, (a.body as { error: { code: string } }).error.code]
    }
    expect(await refused(await ruleId(other, 'REQ-SHP-001'))).toEqual([400, 'validation_failed'])
    expect(await refused(Bun.randomUUIDv7())).toEqual([400, 'validation_failed'])
    expect((await link(Bun.randomUUIDv7(), await ruleId(project, 'REQ-MNY-001'))).status).toBe(404)
    const ids = (await find(project, 'REQ-MNY')).items.map((r) => r.id)
    for (const id of ids.slice(0, TEST_RULE_LIMITS.rulesPerCase)) good(await link(first!, id))
    const full = await link(first!, ids[20]!)
    expect([full.status, (full.body as { error: { code: string; details: unknown } }).error]).toMatchObject([422, { code: 'limit_reached', details: { limit: 'rules_per_case', max: 20 } }])
    expect((await propose(project, [{ number: 1, documentId: doc, rule: 'REQ-MNY-021' }]))[0]).toEqual({ result: 'refused', problem: 'full' })
    // one goes, another comes
    good(await unlink(first!, ids[0]!))
    good(await link(first!, ids[20]!))
    expect((await ofCase(first!)).length).toBe(20)
  })
})

// ---- what becomes of a link ----

describe('a link', () => {
  test('follows its rule to other words, is gone with it and comes back with it', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    const [first, second] = await cases(project, ['One', 'Two'])
    await propose(project, [{ number: 2, documentId: doc, rule: 'REQ-SHP-001' }])
    good(await link(first!, await ruleId(project, 'REQ-SHP-001')))
    await write(doc, [RULES[1]!, 'REQ-SHP-001 The system shall take two gift vouchers for each order.', RULES[2]!])
    expect((await ofCase(first!)).map((l) => [l.rule.text, l.rule.gone])).toEqual([['The system shall take two gift vouchers for each order.', false]])
    // the rule leaves the text
    const { items: before } = await waiting(project)
    await write(doc, RULES.slice(1))
    expect((await ofCase(first!)).map((l) => [l.status, l.rule.ref, l.rule.gone])).toEqual([['accepted', 'REQ-SHP-001', true]])
    expect(await ofCase(second!)).toEqual([])
    const without = await waiting(project)
    expect([without.items, without.features, without.counts]).toEqual([[], [], { proposed: 0, accepted: 0, cases: 2, withoutRule: 2 }])
    expect(good<DecideTestRuleLinksResult>(await decide(project, 'accept', [before[0]!.id]))).toEqual({ decided: 0, skipped: 1 })
    expect((await link(second!, before[0]!.rule.id)).status).toBe(400)
    // and comes back
    await write(doc, RULES)
    const back = await waiting(project)
    expect([names(back), back.counts]).toEqual([['Vouchers REQ-SHP-001 TC-2'], { proposed: 1, accepted: 1, cases: 2, withoutRule: 0 }])
    // one whose rule is gone can be taken away
    await write(doc, RULES.slice(1))
    expect(good<CaseRules>(await unlink(first!, before[0]!.rule.id)).items).toEqual([])
  })

  test('goes out of every list with a deleted feature or a deleted case', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    const [first, second] = await cases(project, ['One', 'Two'])
    const rule = await ruleId(project, 'REQ-SHP-001')
    good(await link(first!, rule))
    await propose(project, [{ number: 2, documentId: doc, rule: 'REQ-SHP-002' }])
    const [waits] = (await waiting(project)).items
    good(await w.call(P.owner, 'DELETE', `${org()}/test-cases/${second}`))
    expect((await waiting(project)).counts).toEqual({ proposed: 0, accepted: 1, cases: 1, withoutRule: 0 })
    expect(good<DecideTestRuleLinksResult>(await decide(project, 'accept', [waits!.id]))).toEqual({ decided: 0, skipped: 1 })
    expect((await w.call(P.editor, 'GET', `${org()}/test-cases/${second}/rules`)).status).toBe(404)
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${doc}`
    expect((await waiting(project)).counts).toEqual({ proposed: 0, accepted: 0, cases: 1, withoutRule: 1 })
    expect((await ofCase(first!)).map((l) => l.rule.gone)).toEqual([true])
    expect((await find(project, 'voucher')).items).toEqual([])
  })
})

test('the list finds the cases that nothing says the rule of', async () => {
  const project = await aProject()
  const doc = await aFeature(project)
  const ids = await cases(project, ['Linked', 'Proposed', 'Declined', 'None'])
  const spec = await inA((tx) => createSpec(tx, sctx, as(P.owner), project, { name: 'Pay', type: 'feature', markdown: { requirements: '# Requirements\n\n## Requirement 1: Pay\n\n### Acceptance criteria\n\n1.1 THE system SHALL pay.\n' } }))
  await cases(project, ['With a criterion'], { criteria: [`${spec.spec.slug}:1.1`] })
  good(await link(ids[0]!, await ruleId(project, 'REQ-SHP-001')))
  await propose(project, [{ number: 2, documentId: doc, rule: 'REQ-SHP-001' }, { number: 3, documentId: doc, rule: 'REQ-SHP-001' }])
  good(await decide(project, 'decline', [(await waiting(project)).items[1]!.id]))
  const none = await list(project, { noRule: 'true' })
  expect([none.items.map((i) => i.title), none.total]).toEqual([['Declined', 'None'], 2])
  expect((await list(project, { noRule: 'true', q: 'None' })).total).toBe(1)
  expect((await list(project, { noRule: 'false' })).total).toBe(5)
  expect((await waiting(project)).counts).toMatchObject({ cases: 5, withoutRule: 2 })
})

// ---- where it counts ----

test('an accepted link counts for the test cases of the feature and for a control, a proposed one does not', async () => {
  const project = await aProject()
  const doc = await aFeature(project)
  const ids = await cases(project, ['Two vouchers', 'Waits', 'A draft'], { status: 'active' })
  await inA((tx) => tx.named('test.draft')`update test_cases set status = 'draft' where id = ${ids[2]!}`)
  const [one, noId] = [await ruleId(project, 'REQ-SHP-001'), await ruleId(project, 'thrown away')]
  await propose(project, [{ number: 2, documentId: doc, rule: 'REQ-SHP-001' }])
  const connected = async () => (good<FeatureConnected>(await w.call(P.viewer, 'GET', `${org()}/documents/${doc}/connected`))).testCases!.map((t) => [t.number, t.criteria, t.rules])
  expect(await connected()).toEqual([])

  // a control that rests on the rule
  const [listId, demandId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`insert into demand_lists (id, org_id, project_id, name, kind, created_at) values (${listId}, ${A}, ${project}, 'Our policy', 'regulation', now())`
  await w.t.admin`insert into demands (id, org_id, list_id, position, edition, kind, title, body, text_key, status, source) values (${demandId}, ${A}, ${listId}, 0, 1, 'must', 'Vouchers', 'One voucher.', ${'0'.repeat(64)}, 'listed', 'person')`
  await w.t.admin`insert into demand_requirements (id, org_id, project_id, demand_id, document_id, anchor, status, source) values (${Bun.randomUUIDv7()}, ${A}, ${project}, ${demandId}, ${doc}, 'REQ-SHP-001', 'accepted', 'person')`
  const control = async () => (await inA((tx) => loadControls(tx, { listId, projectIds: [project] }, '2027-01-01'))).get(project)!.get(demandId)!.facts.requirements.map((r) => [r.isTested, r.tests.map((t) => t.caseId)])
  expect(await control()).toEqual([[false, []]])

  good(await link(ids[2]!, one))
  expect(await control()).toEqual([[false, []]])
  good(await link(ids[0]!, one))
  good(await link(ids[0]!, noId))
  expect(await control()).toEqual([[true, [ids[0]!]]])
  expect(await connected()).toEqual([[1, [], ['REQ-SHP-001', 'A cart without an owner is thrown away at night.']], [3, [], ['REQ-SHP-001']]])
  good(await unlink(ids[0]!, one))
  expect(await control()).toEqual([[false, []]])
})

// ---- who may ----

describe('who may', () => {
  test('read: every role of the project; link and decide: who writes its test cases', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    const [first] = await cases(project, ['One'])
    await propose(project, [{ number: 1, documentId: doc, rule: 'REQ-SHP-001' }])
    const [waits] = (await waiting(project)).items
    const rule = waits!.rule.id
    const calls = (who: Person | null, via: Pick<OrgsWorld, 'call'> = w) => [
      via.call(who, 'GET', `${org()}/spec-projects/${project}/test-cases/rule-links`),
      via.call(who, 'GET', `${org()}/spec-projects/${project}/test-cases/rules?q=x`),
      via.call(who, 'GET', `${org()}/test-cases/${first}/rules`),
      via.call(who, 'POST', `${org()}/spec-projects/${project}/test-cases/rule-links/decisions`, { decision: 'decline', linkIds: [Bun.randomUUIDv7()] }),
      via.call(who, 'PUT', `${org()}/test-cases/${first}/rules/${rule}`),
      via.call(who, 'DELETE', `${org()}/test-cases/${first}/rules/${rule}`),
    ]
    const statuses = async (who: Person | null, via?: Pick<OrgsWorld, 'call'>) => {
      const out: number[] = []
      for (const answer of calls(who, via)) out.push((await answer).status)
      return out
    }
    expect(await statuses(P.viewer)).toEqual([200, 200, 200, 403, 403, 403])
    expect(await statuses(P.commenter)).toEqual([200, 200, 200, 403, 403, 403])
    expect(await statuses(P.stranger)).toEqual([404, 404, 404, 404, 404, 404])
    expect(await statuses(P.outsider)).toEqual([404, 404, 404, 404, 404, 404])
    expect(await statuses(null)).toEqual([401, 401, 401, 401, 401, 401])
    // switched off: nothing is shown or changed, for nobody
    expect(await statuses(P.owner, off)).toEqual([403, 403, 403, 403, 403, 403])
    const refused = await off.call(P.owner, 'GET', `${org()}/test-cases/${first}/rules`)
    expect((refused.body as { error: unknown }).error).toMatchObject({ code: 'feature_disabled', details: { flag: 'specs.test_case_rules' } })
    expect((await ofCase(first!)).map((l) => l.status)).toEqual(['proposed'])
  })

  test("a script's token reads and links within its scopes", async () => {
    const project = await aProject()
    await aFeature(project)
    const [first] = await cases(project, ['One'])
    const rule = await ruleId(project, 'REQ-SHP-001')
    const at = new Date(w.clock.now)
    const tokenOf = async (scopes: string[]) =>
      (await inA((tx) => insertToken(tx, { kind: 'personal', userId: P.editor.userId, name: `links ${scopes.length}`, scopes, serviceRole: null, createdBy: P.editor.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) }), P.editor)).token
    const put = (token: string) => w.fetch(`${BASE}${org()}/test-cases/${first}/rules/${rule}`, { method: 'PUT', headers: { authorization: `Bearer ${token}` } })
    expect((await put(await tokenOf(['specs:read']))).status).toBe(403)
    expect((await put(await tokenOf(['specs:read', 'specs:write']))).status).toBe(200)
    expect(await history(first!)).toEqual([[null, 'REQ-SHP-001', 'api']])
  })

  test('for a person with a part of the project a link shows with both its ends, and the pages of the links not at all', async () => {
    const project = await aProject()
    const ours = await aFeature(project)
    await aFeature(project, ['REQ-CRT-001 The system shall empty a cart that was paid.'], 'cart', 'Cart')
    const spec = await inA(async (tx) => {
      const made = await createSpec(tx, sctx, as(P.owner), project, { name: 'Pay', type: 'feature', markdown: { requirements: '# Requirements\n\n## Requirement 1: Pay\n\n### Acceptance criteria\n\n1.1 THE system SHALL pay.\n' } })
      await setSpecFeatures(tx, sctx, as(P.owner), made.spec.id, [ours])
      return made
    })
    const [shown] = await cases(project, ['Of our spec'], { criteria: [`${spec.spec.slug}:1.1`] })
    const [hidden, tests] = await cases(project, ['Of another feature', 'Of a rule of ours'])
    const [voucher, cart] = [await ruleId(project, 'REQ-SHP-001'), await ruleId(project, 'REQ-CRT-001')]
    for (const [of, rule] of [[shown, voucher], [shown, cart], [hidden, cart], [tests, voucher]] as const) good(await link(of!, rule))
    await inA((tx) => writeAreaMember(tx, { projectId: project, userId: P.stranger.userId, role: 'viewer', documentIds: [ours], by: P.owner.userId, at: new Date(w.clock.now) }))
    const seen = (who: Person, areas: boolean) =>
      w.t.db.withOrg(A, async (tx) => (await tx.named('test.seen')<{ caseId: string; ruleId: string }>`select case_id as "caseId", rule_id as "ruleId" from test_case_rules where project_id = ${project} order by created_at, id`).map((r) => [r.caseId, r.ruleId]), { userId: who.userId, areas })
    expect(await seen(P.viewer, false)).toHaveLength(4)
    // a case is also theirs through a rule of their part that it tests (RUL-8)
    expect(await seen(P.stranger, true)).toEqual([[shown!, voucher], [tests!, voucher]])
    for (const path of [`/test-cases/${shown}/rules`, `/spec-projects/${project}/test-cases/rule-links`, `/spec-projects/${project}/test-cases/rules?q=cart`]) expect((await w.call(P.stranger, 'GET', `${org()}${path}`)).status).toBe(404)
  })
})
