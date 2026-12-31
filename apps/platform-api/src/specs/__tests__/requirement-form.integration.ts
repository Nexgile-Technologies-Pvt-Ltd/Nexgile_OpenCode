/**
 * DPH-1 on PostgreSQL: the rows of a requirement in full depth on the page of a feature, through the real routes.
 *
 * - the page of the issue: one row for the title and one for each criterion, the story is none; what the list says and counts;
 * - a criterion does what a rule can: evidence, a confirmation, a check by an expert, a test case, a comparison; the title of a
 *   requirement that has criteria is not counted, confirmed, checked or offered for a test;
 * - rows follow their lines: a requirement that moves, one that goes, a criterion in between, a rule of one line that becomes a
 *   requirement or a criterion, and back;
 * - the migration on a database that has 1,000 rules with evidence, tests and checks, and the release of before beside this one: every row
 *   says what it said, and a page that the old release read is read again before anybody sees it;
 * - 60 requirements with 600 criteria, and 200 criteria under one;
 * - roles and another organisation.
 *
 * Run by `bun run test:platform requirement-form` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runMigrations, MIGRATIONS_DIR } from '@nexgile/db/src/migrate.ts'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import type { OrgTx } from '@nexgile/db'
import { type Connections, FeatureRuleList, type FeatureRuleView } from '@nexgile/platform-client'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import { SQL } from 'bun'
import * as old from '../../../../../packages/spec-model/src/__tests__/fixtures/feature-rules-before-dph1.ts'
import { writeMarkdown } from '../../../test/helpers/feature-rules.ts'
import { addMember, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { createTestCase } from '../../testing/service.ts'
import { rulesIn } from '../comparisons/store.ts'
import { featureRules, syncFeatureRules } from '../feature-rules.ts'
import { rulesOf } from '../product-merges/store.ts'
import { createProjectDoc } from '../project-docs.ts'
import { codeSource, conclusionSource, insertSources } from '../requirement-sources.ts'
import { checkableRules, projectRuleCounts, wordingKey } from '../rule-certainty.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

type Who = 'owner' | 'editor' | 'viewer' | 'outsider'
let w: OrgsWorld
let c: TwoOrgContext
let sctx: SpecsContext
let A = ''
const P = {} as Record<Who, Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'rqf')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'viewer'] as const) {
    P[who] = await w.signIn(`rqf-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
}, 120_000)
afterAll(async () => {
  await w?.close()
}, 60_000)

// ── helpers ─────────────────────────────────────────────────────────────────

const org = (id = A) => `/api/v1/orgs/${id}`
const inA = <T>(fn: (tx: OrgTx) => Promise<T>, who = P.owner) => w.t.db.withOrg(A, fn, { userId: who.userId })
const as = (who: Person) => ({ userId: who.userId, source: 'person' as const })
let keys = 0
async function aProject(): Promise<string> {
  const n = ++keys
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, as(P.owner), { name: 'Shop', key: `Q${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + Math.floor(n / 26))}`, description: 'DPH-1', visibility: 'private' })
    for (const role of ['editor', 'viewer'] as const) await putMember(tx, sctx, as(P.owner), project.id, P[role].userId, role)
    return project.id
  })
}
let names = 0
const aFeature = (projectId: string, markdown: string, title = 'Cancel an order') =>
  inA(async (tx) => {
    const { id } = await createProjectDoc(tx, sctx, as(P.owner), projectId, { kind: 'feature', name: `feature-${++names}`, title })
    await writeMarkdown(tx, id, markdown)
    return id
  })
const write = (documentId: string, markdown: string) => inA((tx) => writeMarkdown(tx, documentId, markdown))
const good = <T>(a: Answer, status = 200): T => {
  if (a.status !== status) throw new Error(`answered ${a.status} ${a.text.slice(0, 600)}`)
  return a.body as T
}
const rules = async (documentId: string, who = P.viewer) => FeatureRuleList.parse(good(await w.call(who, 'GET', `${org()}/documents/${documentId}/rules`)))
const inText = (list: FeatureRuleList) => list.items.filter((r) => r.inText)
const named = (list: FeatureRuleList, ref: string): FeatureRuleView => inText(list).find((r) => r.ref === ref)!
/** What each line of the text is: its number, what it is, and the number of its requirement. */
const shape = (list: FeatureRuleList) => inText(list).map((r) => [r.ref, r.kind ?? 'rule', r.requirementId ? (list.items.find((x) => x.id === r.requirementId)?.ref ?? '?') : null])
const ids = (list: FeatureRuleList) => new Map(inText(list).map((r) => [r.text, r.id]))

const STORY = 'As a customer, I want to know at once whether my order can still be stopped, so that I do not wait for nothing.'
const CRITERIA = [
  'WHEN the customer cancels an order that is submitted or waits for stock, THEN the shop SHALL set it to Cancelled.',
  'IF the order is paid or shipped, THEN the shop SHALL refuse and say why.',
  'IF the order does not belong to this customer, THEN the shop SHALL answer as if it did not exist.',
]
const requirement = (id: string, title: string, criteria: readonly string[], story: string | null = STORY) =>
  [`### ${id}: ${title}`, '', ...(story ? [`**User Story:** ${story}`, ''] : []), '#### Acceptance Criteria', '', ...criteria.map((t, i) => `${i + 1}. ${t}`), ''].join('\n')
const page = (...parts: string[]) => ['# Cancel an order', '', '## Overview', '', 'A customer who changed their mind stops an order.', '', '## Requirements', '', ...parts, '## Behaviour and rules', '', '- A canceled order stays in the list for 90 days.', ''].join('\n')

/** Lines of code, or a reason, as what the rule with this number rests on. */
async function rests(projectId: string, documentId: string, ref: string, what: 'code' | 'conclusion' = 'code', line = 48): Promise<void> {
  await inA(async (tx) => {
    const [doc] = await tx.named('tests.text')<{ markdown: string }>`select markdown from spec_documents where id = ${documentId}`
    const anchor = sourceAnchorsOf(doc!.markdown, 'feature').find((a) => a.id === ref)!
    const checked =
      what === 'code'
        ? codeSource({ repositoryId: null, repository: 'octo/shop', path: 'src/cancel-order.ts', lineFrom: line, lineTo: line + 1, commit: 'c'.repeat(40), blob: null, routine: null, part: null, text: `const line${line} = true`, state: 'checked', checkedAt: new Date(w.clock.now) })
        : conclusionSource('Two places in the code suggest it.')
    const made = await insertSources(tx, as(P.editor), { id: documentId, projectId }, [{ anchor, suggestionId: null, checked }], new Date(w.clock.now))
    expect(made).toEqual([{ id: expect.any(String) }])
  })
}

// ── the page of the issue ───────────────────────────────────────────────────

describe('a requirement in full depth', () => {
  test('is one row for its title and one for each criterion; the story is none; the criteria are what counts', async () => {
    const project = await aProject()
    const feature = await aFeature(project, page(requirement('REQ-ORD-002', 'A paid order cannot be cancelled', CRITERIA)))
    const list = await rules(feature)
    expect(shape(list)).toEqual([
      ['REQ-ORD-002', 'requirement', null],
      ['AC-ORD-002.1', 'criterion', 'REQ-ORD-002'],
      ['AC-ORD-002.2', 'criterion', 'REQ-ORD-002'],
      ['AC-ORD-002.3', 'criterion', 'REQ-ORD-002'],
      [null, 'rule', null],
    ])
    expect(inText(list).map((r) => r.text)).toEqual(['A paid order cannot be cancelled', ...CRITERIA, 'A canceled order stays in the list for 90 days.'])
    expect(named(list, 'REQ-ORD-002')).toMatchObject({ hasCriteria: true, certainty: null, tests: null, state: 'live' })
    expect(list.counts).toEqual({ live: 4, changing: 0, retired: 0, requirements: 1, criteria: 3 })
    expect(list.certainty).toEqual({ read: 0, concluded: 0, observed: 0, confirmed: 0, withoutEvidence: 4 })
    expect((await inA((tx) => projectRuleCounts(tx, project))).counts.withoutEvidence).toBe(4)
    expect((await inA((tx) => checkableRules(tx, project))).map((r) => r.ref)).toEqual(['AC-ORD-002.1', 'AC-ORD-002.2', 'AC-ORD-002.3', null])
    expect((await inA((tx) => rulesIn(tx, [feature]))).map((r) => r.ref)).toEqual(['AC-ORD-002.1', 'AC-ORD-002.2', 'AC-ORD-002.3', null])
  })

  test('without criteria yet its title is what holds, and it counts until the first criterion comes', async () => {
    const project = await aProject()
    const alone = `### REQ-ORD-001: A cancelled order cannot be sent\n\n**User Story:** ${STORY}\n\n`
    const feature = await aFeature(project, page(alone))
    const before = await rules(feature)
    expect(shape(before)[0]).toEqual(['REQ-ORD-001', 'requirement', null])
    expect(named(before, 'REQ-ORD-001').hasCriteria).toBeUndefined()
    expect(before.counts).toEqual({ live: 2, changing: 0, retired: 0, requirements: 1, criteria: 0 })
    expect(named(before, 'REQ-ORD-001').certainty?.state).toBe('without_evidence')
    await write(feature, page(`${alone}#### Acceptance Criteria\n\n1. ${CRITERIA[1]}\n`))
    const after = await rules(feature)
    expect(after.counts).toEqual({ live: 2, changing: 0, retired: 0, requirements: 1, criteria: 1 })
    expect(named(after, 'REQ-ORD-001')).toMatchObject({ id: named(before, 'REQ-ORD-001').id, hasCriteria: true, certainty: null })
  })

  test('both forms stand on one page, in English, German and French, each with its own counts', async () => {
    const project = await aProject()
    const german = '# Bestellung\n\n## Anforderungen\n\n- REQ-BES-001: Eine Bestellung hat eine Nummer.\n\n### REQ-BES-002: Stornieren\n\n**User Story:** Als Kundin möchte ich stornieren, damit ich nichts bezahle.\n\n#### Akzeptanzkriterien\n\n1. WENN die Bestellung bezahlt ist, DANN MUSS der Shop ablehnen.\n2. WENN sie offen ist, DANN MUSS der Shop sie stornieren.\n'
    const french = "# Commande\n\n## Exigences\n\n### REQ-CMD-001 : Annuler\n\n#### Critères d'acceptation\n\n1. SI la commande est payée, ALORS la boutique DOIT refuser.\n\n- REQ-CMD-002 : Une commande a un numéro.\n"
    expect(shape(await rules(await aFeature(project, german, 'Bestellung')))).toEqual([['REQ-BES-001', 'rule', null], ['REQ-BES-002', 'requirement', null], ['AC-BES-002.1', 'criterion', 'REQ-BES-002'], ['AC-BES-002.2', 'criterion', 'REQ-BES-002']])
    const fr = await rules(await aFeature(project, french, 'Commande'))
    expect(shape(fr)).toEqual([['REQ-CMD-001', 'requirement', null], ['AC-CMD-001.1', 'criterion', 'REQ-CMD-001'], ['REQ-CMD-002', 'rule', null]])
    expect(fr.counts).toEqual({ live: 2, changing: 0, retired: 0, requirements: 1, criteria: 1 })
  })
})

describe('a criterion does what a rule can', () => {
  test('evidence, a conclusion, a confirmation that ends with its words, and a test case; the title takes none of them', async () => {
    const project = await aProject()
    const text = page(requirement('REQ-ORD-002', 'A paid order cannot be cancelled', CRITERIA))
    const feature = await aFeature(project, text)
    await rests(project, feature, 'AC-ORD-002.2')
    await rests(project, feature, 'AC-ORD-002.3', 'conclusion')
    const list = await rules(feature)
    expect(named(list, 'AC-ORD-002.2').certainty).toMatchObject({ state: 'read', evidence: { pieces: 1, earlierWording: 0 } })
    expect(named(list, 'AC-ORD-002.3').certainty).toMatchObject({ state: 'concluded', reason: 'Two places in the code suggest it.' })
    const confirm = (ref: string, who = P.editor) => w.call(who, 'PUT', `${org()}/documents/${feature}/rules/${named(list, ref).id}/confirmation`, { text: named(list, ref).text })
    expect(good<{ certainty: { state: string }; counts: unknown }>(await confirm('AC-ORD-002.1'))).toMatchObject({ certainty: { state: 'confirmed' }, counts: { confirmed: 1, read: 1, concluded: 1, withoutEvidence: 1 } })
    const refused = await confirm('REQ-ORD-002')
    expect([refused.status, refused.body.error.details.reason]).toEqual([409, 'has_criteria'])
    const item = good<{ id: string }>(await w.call(P.editor, 'POST', `${org()}/spec-projects/${project}/work-items`, { title: 'Cancel after payment' }), 201)
    const looksWrong = (ref: string) => w.call(P.editor, 'POST', `${org()}/spec-projects/${project}/open-points`, { kind: 'behaviour', title: `Is ${ref} right?`, ruleId: named(list, ref).id, sides: [{ target: { kind: 'work_item', workItemId: item.id }, says: 'A paid order is cancelled.' }] })
    const ofTitle = await looksWrong('REQ-ORD-002')
    expect([ofTitle.status, ofTitle.body.error.details.reason]).toEqual([409, 'has_criteria'])
    expect((await looksWrong('AC-ORD-002.1')).status).toBe(201)

    const found = async (q: string) => good<{ items: Array<{ id: string; ref: string }> }>(await w.call(P.viewer, 'GET', `${org()}/spec-projects/${project}/test-cases/rules?${new URLSearchParams({ q })}`)).items.map((r) => r.ref)
    // by the number or the title of the requirement too, though the title itself is not tested
    for (const q of ['ORD-002', 'REQ-ORD-002', 'paid cannot cancelled']) expect([q, await found(q)]).toEqual([q, ['AC-ORD-002.1', 'AC-ORD-002.2', 'AC-ORD-002.3']])
    expect(await found('req-ord-002 refuse')).toEqual(['AC-ORD-002.2'])
    const testCase = await inA((tx) => createTestCase(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, as(P.owner), project, { title: 'Refused after payment', steps: [{ action: 'Cancel', expected: 'Refused' }] }))
    good(await w.call(P.editor, 'PUT', `${org()}/test-cases/${testCase.id}/rules/${named(list, 'AC-ORD-002.2').id}`))
    expect(named(await rules(feature), 'AC-ORD-002.2').tests).toMatchObject({ cases: 1 })

    // other words: what was named for the words of before says nothing of these, and the row is the same
    await write(feature, text.replace('paid or shipped, THEN the shop SHALL refuse', 'shipped, THEN the shop SHALL refuse').replace('set it to Cancelled', 'set it to Stopped'))
    const after = await rules(feature)
    for (const ref of ['AC-ORD-002.1', 'AC-ORD-002.2', 'AC-ORD-002.3']) expect(named(after, ref).id).toBe(named(list, ref).id)
    expect(named(after, 'AC-ORD-002.2').certainty).toMatchObject({ state: 'without_evidence', evidence: { pieces: 1, earlierWording: 1, readText: CRITERIA[1] } })
    expect(named(after, 'AC-ORD-002.1').certainty).toMatchObject({ state: 'without_evidence', confirmation: { current: false, text: CRITERIA[0] } })
    expect(named(after, 'AC-ORD-002.2').tests).toMatchObject({ cases: 1 })
  })

  test('one criterion has its own connections: its test case and its work; the title is not one of the rules that an agent reads', async () => {
    const project = await aProject()
    const feature = await aFeature(project, page(requirement('REQ-ORD-002', 'A paid order cannot be cancelled', CRITERIA)))
    const list = await rules(feature)
    const testCase = await inA((tx) => createTestCase(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, as(P.owner), project, { title: 'Refused after payment', steps: [{ action: 'Cancel', expected: 'Refused' }] }))
    good(await w.call(P.editor, 'PUT', `${org()}/test-cases/${testCase.id}/rules/${named(list, 'AC-ORD-002.2').id}`))
    const work = good<{ id: string }>(await w.call(P.editor, 'POST', `${org()}/spec-projects/${project}/work-items`, { title: 'Refuse it', requirementIds: ['AC-ORD-002.2'] }), 201)
    const of = async (ref: string) => good<Connections>(await w.call(P.viewer, 'GET', `${org()}/spec-projects/${project}/connections?${new URLSearchParams({ of: `${ref.startsWith('AC') ? 'criterion' : 'requirement'}:${feature}/${ref}`, depth: '1' })}`)).nodes.map((n) => n.ref)
    expect(await of('AC-ORD-002.2')).toEqual(expect.arrayContaining([`test:${testCase.id}`, `work_item:${work.id}`]))
    expect((await of('AC-ORD-002.1')).filter((r) => /^(?:test|work_item):/.test(r))).toEqual([])
    // the whole requirement has what its criteria have
    expect(await of('REQ-ORD-002')).toEqual(expect.arrayContaining([`test:${testCase.id}`, `work_item:${work.id}`]))
    expect((await inA((tx) => rulesOf(tx, { features: [feature] }))).map((r) => r.ref)).toEqual(['AC-ORD-002.1', 'AC-ORD-002.2', 'AC-ORD-002.3', null])
    // what somebody wrote down by its id is found, whatever it is
    expect((await inA((tx) => rulesOf(tx, { ids: [named(list, 'REQ-ORD-002').id] }))).map((r) => r.ref)).toEqual(['REQ-ORD-002'])
  })

  test('a requirement is proved when each of its criteria is, and a search for a place says what it is', async () => {
    const project = await aProject()
    const feature = await aFeature(project, page(requirement('REQ-ORD-002', 'A paid order cannot be cancelled', CRITERIA.slice(0, 2)), '- REQ-ORD-009 An order has a number.\n'))
    const list = await rules(feature)
    const state = async (ref: string) => {
      const of = `${ref.startsWith('AC') ? 'criterion' : 'requirement'}:${feature}/${ref}`
      const { nodes } = good<Connections>(await w.call(P.viewer, 'GET', `${org()}/spec-projects/${project}/connections?${new URLSearchParams({ of, depth: '1' })}`))
      const own = nodes.find((n) => n.ref === of)!
      return 'hidden' in own ? 'hidden' : own.state
    }
    const passes = async (ref: string) => {
      const { id } = await inA((tx) => createTestCase(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, as(P.owner), project, { title: `Checks ${ref}`, status: 'active', steps: [{ action: 'Cancel', expected: 'Refused' }] }))
      good(await w.call(P.editor, 'PUT', `${org()}/test-cases/${id}/rules/${named(list, ref).id}`))
      const run = good<{ run: { id: string } }>(await w.call(P.editor, 'POST', `${org()}/spec-projects/${project}/test-runs`, { name: `Run ${ref}`, caseIds: [id] }), 201).run.id
      const [execution] = (await w.t.admin`select id, version from test_executions where run_id = ${run}`) as Array<{ id: string; version: number }>
      good(await w.call(P.editor, 'PATCH', `${org()}/test-executions/${execution!.id}`, { version: execution!.version, result: 'pass', comment: 'Seen.' }))
    }
    await passes('AC-ORD-002.1')
    // one of two criteria: the requirement is not proved by it
    const [first, whole] = [await state('AC-ORD-002.1'), await state('REQ-ORD-002')]
    expect(first).not.toBe(whole)
    expect(whole).toBe(await state('AC-ORD-002.2'))
    await passes('AC-ORD-002.2')
    expect(await state('REQ-ORD-002')).toBe(first)

    const found = async (q: string) => good<{ items: Array<{ anchor: string }> }>(await w.call(P.editor, 'GET', `${org()}/spec-projects/${project}/demand-requirements?${new URLSearchParams({ q })}`)).items.map((r) => r.anchor)
    expect(await found('requirement ORD-')).toEqual(['REQ-ORD-002'])
    expect(await found('criterion ORD-')).toEqual(['AC-ORD-002.1', 'AC-ORD-002.2'])
    expect(await found('rule ORD-')).toEqual(expect.arrayContaining(['REQ-ORD-009']))
  })

  test('a requirement that a finished change ends counts with its criteria among the retired', async () => {
    const project = await aProject()
    const text = page(requirement('REQ-ORD-002', 'A paid order cannot be cancelled', CRITERIA))
    const feature = await aFeature(project, text)
    const list = await rules(feature)
    await w.t.admin`update feature_rules set gone_at = now(), retired_at = now(), retired_reason = 'Not sold any more' where document_id = ${feature} and ref is not null`
    // the text is the one that was read, so its rows are only listed
    const after = await rules(feature)
    expect(after.counts).toMatchObject({ live: 1, retired: 3 })
    expect(after.items.filter((r) => r.state === 'retired')).toHaveLength(4)
    expect(list.counts.retired).toBe(0)
  })

  test('an expert is asked about the criteria, not about the title', async () => {
    const project = await aProject()
    const feature = await aFeature(project, page(requirement('REQ-ORD-002', 'A paid order cannot be cancelled', CRITERIA)))
    good(await w.call(P.editor, 'POST', `${org()}/spec-projects/${project}/rule-checks`, { areas: [{ documentId: feature, personIds: [P.owner.userId] }] }))
    const mine = good<{ items: Array<{ rule: { ref: string | null } }> }>(await w.call(P.owner, 'GET', `${org()}/spec-projects/${project}/rule-checks/mine?limit=100`))
    expect(mine.items.map((i) => i.rule.ref)).toEqual(['AC-ORD-002.1', 'AC-ORD-002.2', 'AC-ORD-002.3', null])
  })

  test('a viewer reads and confirms nothing; somebody of another organisation finds nothing', async () => {
    const project = await aProject()
    const feature = await aFeature(project, page(requirement('REQ-ORD-002', 'A paid order cannot be cancelled', CRITERIA)))
    const rule = named(await rules(feature), 'AC-ORD-002.1')
    const path = `/documents/${feature}/rules/${rule.id}/confirmation`
    expect((await w.call(P.viewer, 'PUT', `${org()}${path}`, { text: rule.text })).status).toBe(403)
    expect((await w.call(P.outsider, 'GET', `${org()}/documents/${feature}/rules`)).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', `${org(c.orgB.id)}/documents/${feature}/rules`)).status).toBe(404)
    expect((await w.call(P.outsider, 'PUT', `${org(c.orgB.id)}${path}`, { text: rule.text })).status).toBe(404)
    expect((await w.call(null, 'GET', `${org()}/documents/${feature}/rules`)).status).toBe(401)
  })
})

describe('rows follow their lines', () => {
  const first = requirement('REQ-ORD-001', 'An order can be cancelled in time', ['WHEN an order is open, THEN the shop SHALL offer to cancel it.', 'WHEN an hour has passed, THEN the shop SHALL offer it no more.'])
  const second = requirement('REQ-ORD-002', 'A paid order cannot be cancelled', CRITERIA)
  const third = requirement('REQ-ORD-003', 'The reason is kept', ['WHEN an order is cancelled, THEN the shop SHALL ask why.'])

  test('a requirement that moves, and one that goes: no number and no row changes', async () => {
    const project = await aProject()
    const feature = await aFeature(project, page(first, second, third))
    const start = await rules(feature)
    await write(feature, page(third, first, second))
    const moved = await rules(feature)
    expect(ids(moved)).toEqual(ids(start))
    for (const r of inText(start)) expect(moved.items.find((x) => x.id === r.id)).toMatchObject({ ref: r.ref, text: r.text })
    await write(feature, page(third, second))
    const without = await rules(feature)
    for (const r of inText(without)) expect(r).toMatchObject({ id: ids(start).get(r.text)!, ref: start.items.find((x) => x.id === r.id)!.ref })
    expect(shape(without).map(([ref]) => ref)).toEqual(['REQ-ORD-003', 'AC-ORD-003.1', 'REQ-ORD-002', 'AC-ORD-002.1', 'AC-ORD-002.2', 'AC-ORD-002.3', null])
    // and back, as an undo does: the rows of before
    await write(feature, page(first, second, third))
    expect(ids(await rules(feature))).toEqual(ids(start))
  })

  test('a criterion that goes takes its row with it, and its number given to another sentence is another rule', async () => {
    const project = await aProject()
    const feature = await aFeature(project, page(second))
    const start = await rules(feature)
    await write(feature, page(second.replace(`3. ${CRITERIA[2]}\n`, '')))
    await rules(feature)
    await write(feature, page(second.replace(CRITERIA[2]!, 'WHILE stock is being checked, THE shop SHALL accept the cancellation and release the stock.')))
    const other = await rules(feature)
    expect(named(other, 'AC-ORD-002.3').id).not.toBe(named(start, 'AC-ORD-002.3').id)
    expect(named(other, 'AC-ORD-002.1').id).toBe(named(start, 'AC-ORD-002.1').id)
  })

  test('two requirements with one number after a paste are two, each with its own criteria', async () => {
    const project = await aProject()
    const feature = await aFeature(project, page(second, requirement('REQ-ORD-002', 'A paid order cannot be cancelled', CRITERIA)))
    const list = await rules(feature)
    expect(list.counts).toMatchObject({ requirements: 2, criteria: 6 })
    expect(new Set(inText(list).map((r) => r.id)).size).toBe(9)
    const [a, b] = inText(list).filter((r) => r.kind === 'requirement')
    expect(inText(list).filter((r) => r.requirementId === a!.id)).toHaveLength(3)
    expect(inText(list).filter((r) => r.requirementId === b!.id)).toHaveLength(3)
  })

  test('a rule of one line that becomes a requirement, or one of its criteria, keeps its row, its number and its evidence, and on the way back too', async () => {
    const project = await aProject()
    const lines = page(`- REQ-ORD-001: An order can be cancelled within an hour.\n- REQ-ORD-002: ${CRITERIA[1]}\n`)
    const feature = await aFeature(project, lines)
    await rests(project, feature, 'REQ-ORD-001', 'code', 10)
    await rests(project, feature, 'REQ-ORD-002', 'code', 20)
    const start = await rules(feature)
    const deep = page(`### REQ-ORD-001: An order can be cancelled within an hour.\n\n**User Story:** ${STORY}\n\n#### Acceptance Criteria\n\n1. WHEN an order is open, THEN the shop SHALL offer to cancel it.\n2. REQ-ORD-002: ${CRITERIA[1]}\n`)
    await write(feature, deep)
    const now = await rules(feature)
    expect(shape(now)).toEqual([['REQ-ORD-001', 'requirement', null], ['AC-ORD-001.1', 'criterion', 'REQ-ORD-001'], ['REQ-ORD-002', 'criterion', 'REQ-ORD-001'], [null, 'rule', null]])
    expect(named(now, 'REQ-ORD-001').id).toBe(named(start, 'REQ-ORD-001').id)
    expect(named(now, 'REQ-ORD-002')).toMatchObject({ id: named(start, 'REQ-ORD-002').id, certainty: { state: 'read', evidence: { pieces: 1, earlierWording: 0 } } })
    await write(feature, lines)
    const back = await rules(feature)
    expect(ids(back)).toEqual(ids(start))
    expect(shape(back)).toEqual([['REQ-ORD-001', 'rule', null], ['REQ-ORD-002', 'rule', null], [null, 'rule', null]])
    expect(back.counts).toEqual({ live: 3, changing: 0, retired: 0 })
    expect(named(back, 'REQ-ORD-001').certainty?.state).toBe('read')
  })
})

// ── the release of before ───────────────────────────────────────────────────

/** Reads a feature's text as the release before this one did, and writes the rows as it did: it knows no `kind`. */
async function oldRelease(sql: SQL, documentId: string): Promise<void> {
  const [doc] = (await sql`select org_id, project_id, revision, markdown from spec_documents where id = ${documentId}`) as Array<{ org_id: string; project_id: string; revision: string; markdown: string }>
  const present = (await sql`select id, ref, text, section from feature_rules where document_id = ${documentId} and gone_at is null order by position, id`) as Array<{ id: string; ref: string | null; text: string; section: old.FeatureRuleSection }>
  const lines = old.parseFeatureRules(doc!.markdown)
  const matched = old.matchFeatureRules(present, lines)
  const kept = new Set(matched.filter((i) => i >= 0))
  for (const [i, r] of present.entries()) if (!kept.has(i)) await sql`update feature_rules set gone_at = now() where id = ${r.id}`
  for (const [position, line] of lines.entries()) {
    const row = present[matched[position]!]
    if (row) await sql`update feature_rules set ref = ${line.ref}, text = ${line.text}, section = ${line.section}, heading = ${line.heading}, position = ${position}, text_key = ${wordingKey(line.text)}, updated_at = now() where id = ${row.id}`
    else
      await sql`insert into feature_rules (id, org_id, project_id, document_id, ref, text, section, heading, position, text_key) values (${Bun.randomUUIDv7()}, ${doc!.org_id}, ${doc!.project_id}, ${documentId}, ${line.ref}, ${line.text}, ${line.section}, ${line.heading}, ${position}, ${wordingKey(line.text)})`
  }
  await sql`update spec_documents set rules_revision = revision where id = ${documentId}`
}

describe('the release of before', () => {
  test('its rows of a page with a requirement in full depth are read again before anybody sees them, and the rows of this release stay what they are', async () => {
    const project = await aProject()
    const deep = page(requirement('REQ-ORD-002', 'A paid order cannot be cancelled', CRITERIA))
    // it reads a new page first, wrong as it does: the story is a rule there, and the criteria have no numbers
    const fresh = await aFeature(project, deep)
    await oldRelease(w.t.admin, fresh)
    expect(((await w.t.admin`select count(*)::int as n from feature_rules where document_id = ${fresh} and text like '%As a customer%'`) as Array<{ n: number }>)[0]!.n).toBe(1)
    const list = await rules(fresh)
    expect(shape(list).map(([ref, kind]) => `${ref} ${kind}`)).toEqual(['REQ-ORD-002 requirement', 'AC-ORD-002.1 criterion', 'AC-ORD-002.2 criterion', 'AC-ORD-002.3 criterion', 'null rule'])
    expect(inText(list).some((r) => r.text.includes('As a customer'))).toBe(false)

    // it reads the next text of a page that this release read
    const read = await aFeature(project, deep)
    await rests(project, read, 'AC-ORD-002.2')
    const start = await rules(read)
    await write(read, deep.replace('90 days', '30 days'))
    await oldRelease(w.t.admin, read)
    const after = await rules(read)
    expect(shape(after)).toEqual(shape(start))
    for (const ref of ['REQ-ORD-002', 'AC-ORD-002.1', 'AC-ORD-002.2', 'AC-ORD-002.3']) expect(named(after, ref).id).toBe(named(start, ref).id)
    expect(named(after, 'AC-ORD-002.2').certainty?.state).toBe('read')
  })

  test('a page of one-line rules costs no second reading, and its rows are not written again', async () => {
    const project = await aProject()
    const feature = await aFeature(project, page('- REQ-ORD-001: An order has a user story in its history.\n'))
    const start = await rules(feature)
    const stamps = async () => (await w.t.admin`select id, updated_at, kind from feature_rules where document_id = ${feature} order by id`) as unknown[]
    const before = await stamps()
    w.clock.now += 60_000
    expect(await rules(feature)).toEqual(start)
    expect(await stamps()).toEqual(before)
  })
})

test('the migration on a database with 1,000 rules: each row, and what hangs on it, says what it said', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'before-dph1-'))
  const FORM = '0581_requirement_form.sql'
  expect(readdirSync(MIGRATIONS_DIR)).toContain(FORM)
  for (const file of readdirSync(MIGRATIONS_DIR)) if (file < FORM || !file.endsWith('.sql')) cpSync(join(MIGRATIONS_DIR, file), join(dir, file), { recursive: true })
  const t = await createTestDatabase({ migrationsDir: dir })
  const sql = new SQL(t.url, { max: 1 })
  try {
    const [orgId, project, user] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    // only what is looked at is there
    await sql`set session_replication_role = replica`
    await sql`insert into organizations (id, slug, name) values (${orgId}, 'before', 'Before')`
    await sql`insert into users (id, display_name) values (${user}, 'Ida')`
    await sql`insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${project}, ${orgId}, 'BEF', 'Before', 'organisation', ${user})`
    const pages = Array.from({ length: 20 }, (_, d) => {
      const rule = (i: number) => (i % 3 === 0 ? `- REQ-D${d}-${String(i + 1).padStart(3, '0')}: The shop shall keep order ${i} for ${d + 2} days.` : i % 3 === 1 ? `- **Rule ${i}**: a buyer pays ${i * 5} euros at most.` : `${i}. The user story of buyer ${i} is told in the handbook.`)
      const half = Array.from({ length: 50 }, (_, i) => rule(i))
      return `# Page ${d}\n\n## Requirements\n\n${half.slice(0, 25).join('\n')}\n\n### Later\n\n## Behaviour and rules\n\n${half.slice(25).join('\n')}\n`
    })
    const documents: string[] = []
    for (const [d, markdown] of pages.entries()) {
      const id = Bun.randomUUIDv7()
      documents.push(id)
      await sql`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, revision) values (${id}, ${orgId}, ${project}, 'feature', ${`page-${d}`}, ${`Page ${d}`}, ${markdown}, ${'0'.repeat(64)}, ${markdown.length}, 1)`
      await oldRelease(sql, id)
    }
    await sql`insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, source, wording_key, created_at, activated_at)
      select gen_random_uuid(), org_id, project_id, document_id, ref, left(text, 1000), 'code', 'agent', text_key, now(), now() from feature_rules where ref is not null`
    await sql`insert into test_case_rules (id, org_id, project_id, case_id, rule_id, status, rule_key, source, decided_at, created_at) select gen_random_uuid(), org_id, project_id, gen_random_uuid(), id, 'accepted', text_key, 'person', now(), now() from feature_rules`
    await sql`insert into rule_checks (id, org_id, project_id, document_id, rule_id, expert_user_id, state, needed, wording, wording_key, evidence_key, sent_by, sent_at, created_at, updated_at) select gen_random_uuid(), org_id, project_id, document_id, id, ${user}, 'waiting', 1, text, text_key, ${'0'.repeat(32)}, ${user}, now(), now(), now() from feature_rules`
    const rows = async () => (await sql`select id, document_id, ref, text, section, heading, position, text_key, gone_at from feature_rules order by document_id, position, id`) as unknown[]
    const hangs = async () => (await sql`
      select 'source' as what, s.id, r.id as rule, r.text from requirement_sources s left join feature_rules r on r.document_id = s.document_id and r.ref = s.anchor and r.text_key = s.wording_key and r.gone_at is null
      union all select 'test', l.id, r.id, r.text from test_case_rules l left join feature_rules r on r.id = l.rule_id and r.text_key = l.rule_key
      union all select 'check', c.id, r.id, r.text from rule_checks c left join feature_rules r on r.id = c.rule_id and r.text_key = c.wording_key order by 1, 2`) as Array<{ rule: string | null }>
    const before = await rows()
    expect(before).toHaveLength(1000)
    const hung = await hangs()
    expect(hung.length).toBeGreaterThan(2300)
    expect(hung.every((h) => h.rule !== null)).toBe(true)

    expect((await runMigrations({ url: t.url, env: 'test', print: () => {} })).code).toBe(0)
    expect(await rows()).toEqual(before)
    expect(await hangs()).toEqual(hung)
    // this release reads each page, also after an edit elsewhere on it
    for (const id of documents) await sql`update spec_documents set revision = revision + 1, markdown = markdown || '\n' where id = ${id}`
    await sql`set session_replication_role = origin`
    await t.db.withOrg(orgId, async (tx) => {
      for (const id of documents) await syncFeatureRules(tx, id, new Date())
    })
    expect(await rows()).toEqual(before)
    expect(await hangs()).toEqual(hung)
    expect((await sql`select distinct kind, requirement_id, has_criteria from feature_rules`) as unknown[]).toEqual([{ kind: 'rule', requirement_id: null, has_criteria: false }])
  } finally {
    await sql.close()
    await t.drop()
    rmSync(dir, { recursive: true, force: true })
  }
}, 180_000)

describe('large pages', () => {
  const many = (requirements: number, criteria: number) =>
    page(...Array.from({ length: requirements }, (_, r) => requirement(`REQ-BIG-${String(r + 1).padStart(3, '0')}`, `Requirement number ${r + 1}`, Array.from({ length: criteria }, (_, i) => `WHEN case ${r + 1} meets ${i + 1}, THEN the shop SHALL do thing ${r * 1000 + i}.`))))
  test('60 requirements with 600 criteria, and 200 criteria under one: each has its number, and the list comes fast', async () => {
    const project = await aProject()
    const big = await aFeature(project, many(60, 10))
    const list = await rules(big)
    expect(list.counts).toEqual({ live: 601, changing: 0, retired: 0, requirements: 60, criteria: 600 })
    const times: number[] = []
    for (let i = 0; i < 20; i++) {
      const start = performance.now()
      await rules(big)
      times.push(performance.now() - start)
    }
    const p95 = times.sort((a, b) => a - b)[18]!
    console.log(`[DPH-1] the rules of a page with 60 requirements and 600 criteria: p95 ${Math.round(p95)} ms`)
    expect(p95).toBeLessThan(1_000)
    const one = await rules(await aFeature(project, many(1, 200)))
    expect(named(one, 'AC-BIG-001.200')).toMatchObject({ kind: 'criterion', text: 'WHEN case 1 meets 200, THEN the shop SHALL do thing 199.' })
    expect(one.counts).toMatchObject({ requirements: 1, criteria: 200 })
  })

  test('two who read the same new text at once write each row once', async () => {
    const project = await aProject()
    const feature = await aFeature(project, many(5, 5))
    await Promise.all(Array.from({ length: 6 }, () => rules(feature)))
    expect(((await w.t.admin`select count(*)::int as n from feature_rules where document_id = ${feature}`) as Array<{ n: number }>)[0]!.n).toBe(31)
    expect((await inA((tx) => featureRules(tx, feature, new Date(w.clock.now), { certainty: false }))).list.counts.criteria).toBe(25)
  })
})
