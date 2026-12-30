/**
 * Several open points about one sentence of a source, on PostgreSQL and the co-editing service, through the routes (open-points/alike.ts,
 * answer-alike.ts).
 *
 * - which are alike, for whom, in which order; what was decided there; the numbers in the list;
 * - one decision for several: a rule stays, a contradiction, one bug for all rules, a third answer, dismissed;
 * - all or none: changed, decided, reworded, about another sentence, not to be read, two people at once;
 * - an agent asks once about a sentence, unless its question is another one or the point was dismissed; a draft and a comparison only until it is out of date.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ALIKE_POINTS_MAX, FeatureRuleList, OpenPointDetail, OpenPointList, type AnsweredToo, type OpenPoint, type OpenPointAlike } from '@nexgile/platform-client'
import { addKnowledgeFile, readByOnly } from '../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../collab/index.ts'
import { proposePoint, type ProposedPoint } from '../open-points/agent.ts'
import { openPointsEnv } from '../open-points/routes.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

type Who = 'owner' | 'editor' | 'second' | 'commenter' | 'viewer' | 'outsider'
let w: OrgsWorld
let c: TwoOrgContext
let noBugs: WorldApp
let noRules: WorldApp
let collab: CollabService
let sctx: SpecsContext
let A = ''
let projectId = ''
const P = {} as Record<Who, Person>
let n = 0

async function off(flag: string): Promise<FlagService> {
  const service = new FlagService({ env: 'test', source: staticFlagSource(new Map([[flag, { enabled: false }]])), logger: w.deps.logger })
  await service.start()
  return service
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'alk')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'second', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`alk-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  await w.t.admin`update users set display_name = 'Eddie Editor' where id = ${P.editor.userId}`
  noBugs = w.app({ deps: { flags: await off('specs.tests') } })
  noRules = w.app({ deps: { flags: await off('specs.rule_decisions') } })
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      projectId = (await createProject(tx, sctx, actor, { name: 'Loans', key: 'ALK', description: '', visibility: 'private' })).id
      for (const [who, role] of [['editor', 'editor'], ['second', 'editor'], ['commenter', 'commenter'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, actor, projectId, P[who].userId, role)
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
}, 120_000)

afterAll(async () => {
  await collab?.close()
  await w?.close()
}, 60_000)

beforeEach(() => {
  w.clock.now += 61_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

const org = () => `/api/v1/orgs/${A}`
const base = () => `${org()}/spec-projects/${projectId}/open-points`
const answer = (res: { status: number; body: any }) => [res.status, res.body?.error?.code ?? null]
const refusal = (res: { status: number; body: any }) => [res.status, res.body?.error?.details?.reason ?? null, res.body?.error?.details?.points ?? null]

/** A handbook of its own for each test: a sentence that nobody else asks about, and another one. */
interface Handbook {
  id: string
  sentence: string
  next: string
}
async function handbook(): Promise<Handbook> {
  const number = ++n
  const sentence = `A loan ends after ${number} weeks.`
  const next = `A reminder costs ${number} euros.`
  const id = await addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: `Handbook ${number}.md`, createdBy: P.owner.userId, chunks: [{ path: ['Loans'], text: `General words. ${sentence} ${next}` }] })
  return { id, sentence, next }
}
const quoted = (fileId: string, quote: string) => ({ target: { kind: 'knowledge', fileId, quote } })
const inDocument = (documentId: string, quote: string) => ({ target: { kind: 'document', documentId, quote } })

const rulesOf = async (documentId: string) => FeatureRuleList.parse((await w.call(P.viewer, 'GET', `${org()}/documents/${documentId}/rules`)).body).items
const write = (documentId: string, markdown: string) => applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'api'))
const feature = (rules: readonly string[]) => `# Loans\n\n## Overview\n\nBooks.\n\n## Requirements\n\n${rules.map((r) => `- ${r}`).join('\n')}\n`
interface Rule {
  id: string
  text: string
  documentId: string
}
/** A feature with these rules, and their ids. */
async function rules(...texts: string[]): Promise<Rule[]> {
  const res = await w.call([P.editor, P.owner, P.second][n % 3]!, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'feature', name: `loans-${++n}`, title: `Loans ${n}` })
  expect(answer(res)).toEqual([201, null])
  const documentId = res.body.id as string
  await write(documentId, feature(texts))
  const items = await rulesOf(documentId)
  return texts.map((text) => {
    const rule = items.find((r) => r.text === text.replaceAll('**', ''))!
    return { id: rule.id, text: rule.text, documentId }
  })
}
/** A spec whose requirements say this. */
async function design(says: string): Promise<string> {
  const requirements = `# Requirements\n\n## Introduction\n\nWords.\n\n## Requirements\n\n### Requirement 1: Loans\n\n#### Acceptance Criteria\n\n1. ${says}\n`
  return w.t.db.withOrg(
    A,
    async (tx) => (await createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, { name: `Loans ${++n}`, type: 'feature', description: '', markdown: { requirements } })).documents.find((d) => d.kind === 'requirements')!.id,
    { userId: P.owner.userId },
  )
}

async function made(body: Record<string, unknown>, who = P.editor): Promise<OpenPoint> {
  const res = await w.call(who, 'POST', base(), { title: `Question ${++n}`, ...body })
  expect([...answer(res), res.body?.error?.details ?? null]).toEqual([201, null, null])
  return OpenPointDetail.parse(res.body).point
}
/** A rule that looks wrong beside this sentence. */
const ofRule = (rule: Rule, h: Handbook, quote = h.sentence) => made({ kind: 'behaviour', ruleId: rule.id, sides: [quoted(h.id, quote)] })
/** A sentence beside what a spec says. */
const ofDesign = async (h: Handbook, says: string, quote = h.sentence) => made({ sides: [quoted(h.id, quote), inDocument(await design(says), says)] })

const get = async (number: number, who = P.viewer) => OpenPointDetail.parse((await w.call(who, 'GET', `${base()}/${number}`)).body)
const alike = async (number: number, who = P.viewer): Promise<OpenPointAlike[]> => (await get(number, who)).alike ?? []
const keys = async (number: number, who = P.viewer) => (await alike(number, who)).map((a) => a.number)
/** The others, as the page of this point has them now. */
const too = async (number: number, ...of: number[]): Promise<AnsweredToo> =>
  (await alike(number, P.editor)).filter((a) => of.length === 0 || of.includes(a.number)).map((a) => ({ number: a.number, updatedAt: a.updatedAt, ...(a.rule ? { rule: a.rule.text } : {}) }))
const decide = (p: Pick<OpenPoint, 'number' | 'updatedAt'>, body: Record<string, unknown>, who: Person | null = P.editor, via: Pick<WorldApp, 'call'> = w) =>
  via.call(who, 'POST', `${base()}/${p.number}/decisions`, { updatedAt: p.updatedAt, ...body })
async function decided(p: Pick<OpenPoint, 'number' | 'updatedAt'>, body: Record<string, unknown>, via: Pick<WorldApp, 'call'> = w): Promise<OpenPointDetail> {
  const res = await decide(p, body, P.editor, via)
  expect([...answer(res), res.body?.error?.details ?? null]).toEqual([200, null, null])
  return OpenPointDetail.parse(res.body)
}
const states = async (...points: ReadonlyArray<Pick<OpenPoint, 'number'>>) => Promise.all(points.map(async (p) => (await get(p.number)).point.state))
const REASON = 'The new terms of the library say so.'

// ── which are alike ─────────────────────────────────────────────────────────

describe('points about the same sentence', () => {
  test('are the others that quote it: beside another rule, beside a design, with one more sentence; not another sentence, another file or the same words of a person', async () => {
    const h = await handbook()
    const other = await handbook()
    const [first, second, third, fourth] = await rules('A loan ends after two weeks.', 'A reminder goes out when a loan ends.', 'A loan is renewed once.', 'A fee is charged at the desk.')
    const a = await ofRule(first!, h)
    const b = await ofRule(second!, h, `${h.sentence} ${h.next}`)
    const d = await ofDesign(h, 'WHEN three weeks are over THE SYSTEM SHALL end the loan.')
    await ofRule(third!, other)
    const fee = await ofRule(fourth!, h, h.next)
    await made({ sides: [{ target: { kind: 'statement', statement: h.sentence } }, { target: { kind: 'statement', statement: 'Never.' } }] })
    expect(await alike(a.number)).toEqual([
      { number: b.number, key: b.key, kind: 'behaviour', state: 'open', title: b.title, updatedAt: b.updatedAt, sideId: a.sides[0]!.id, rule: { ref: null, text: second!.text }, today: null, decision: null },
      { number: d.number, key: d.key, kind: 'contradiction', state: 'open', title: d.title, updatedAt: d.updatedAt, sideId: a.sides[0]!.id, rule: null, today: 'WHEN three weeks are over THE SYSTEM SHALL end the loan.', decision: null },
    ])
    expect(await keys(b.number)).toEqual([a.number, d.number, fee.number])
    // two sentences have each of theirs, which does not make these two alike
    expect(await keys(fee.number)).toEqual([b.number])
    const listed = OpenPointList.parse((await w.call(P.viewer, 'GET', `${base()}?documentId=${first!.documentId}`)).body).items
    expect(new Map(listed.map((p) => [p.number, p.alike]))).toEqual(new Map<number, number[] | undefined>([[a.number, [b.number, d.number]], [b.number, [a.number, d.number, fee.number]], [fee.number, [b.number]], ...listed.filter((p) => p.alike === undefined).map((p) => [p.number, undefined] as const)]))
    expect(listed.map((p) => p.alikeDecided)).toEqual(listed.map(() => undefined))
    expect((await get(a.number)).point.alike).toBeUndefined()
  })

  test('those that wait come first, then what was decided with what it says of the sentence, then what was dismissed; the list leaves that out', async () => {
    const h = await handbook()
    const [r1, r2, r3, r4, r5] = await rules('A loan ends after two weeks.', 'A loan ends on a Friday.', 'A loan ends at noon.', 'A loan ends with a mail.', 'A loan never ends.')
    const [kept, fixed, dismissed, waiting, mine] = [await ofRule(r1!, h), await ofRule(r2!, h), await ofRule(r3!, h), await ofRule(r4!, h), await ofRule(r5!, h)]
    await decided(kept, { outcome: 'keep', rule: r1!.text, reason: REASON })
    w.clock.now += 1_000
    await decided(fixed, { outcome: 'fix', rule: r2!.text, right: h.sentence, reason: 'The desk works like that.' })
    await decided(dismissed, { outcome: 'dismissed', reason: 'Another country.' })
    const list = await alike(mine.number)
    expect(list.map((p) => [p.number, p.state, p.decision?.says ?? null, p.decision?.text ?? null, p.decision?.reason ?? null, p.decision?.byName ?? null])).toEqual([
      [waiting.number, 'open', null, null, null, null],
      [fixed.number, 'decided', 'right', h.sentence, 'The desk works like that.', 'Eddie Editor'],
      [kept.number, 'decided', 'stays', r1!.text, REASON, 'Eddie Editor'],
      [dismissed.number, 'dismissed', null, null, null, null],
    ])
    const [row] = OpenPointList.parse((await w.call(P.viewer, 'GET', `${base()}?state=all&documentId=${r5!.documentId}`)).body).items.filter((p) => p.number === mine.number)
    expect(row!.alike).toEqual([kept.number, fixed.number, waiting.number])
    expect(row!.alikeDecided).toEqual([kept.number, fixed.number])
    // a rule that left the text is no rule that can be decided
    await write(r4!.documentId, feature([r1!.text, r2!.text, r3!.text, r5!.text]))
    expect((await rulesOf(r4!.documentId)).map((r) => r.text)).not.toContain(r4!.text)
    expect((await alike(mine.number))[0]).toMatchObject({ number: waiting.number, rule: null })
  })

  test('nobody learns of them who may not open the file, in the list and on the page; and they decide none of them', async () => {
    const h = await handbook()
    const [r1, r2] = await rules('A loan ends after two weeks.', 'A loan ends on a Friday.')
    const [a, b] = [await ofRule(r1!, h), await ofRule(r2!, h)]
    expect(await keys(a.number, P.second)).toEqual([b.number])
    const also = await too(a.number)
    await readByOnly(w.t.admin, { orgId: A, projectId, fileId: h.id, people: [P.editor.userId, P.owner.userId] })
    expect(await keys(a.number, P.editor)).toEqual([b.number])
    const hidden = await get(a.number, P.second)
    expect([hidden.alike, hidden.point.sides[0]!.readable]).toEqual([undefined, false])
    const listed = OpenPointList.parse((await w.call(P.second, 'GET', `${base()}?documentId=${r1!.documentId}`)).body).items
    expect(listed.map((p) => [p.number, p.alike])).toEqual([[b.number, undefined], [a.number, undefined]])
    expect(refusal(await decide(a, { outcome: 'keep', rule: r1!.text, reason: REASON, also }, P.second))).toEqual([409, 'alike_changed', [b.number]])
    expect(await states(a, b)).toEqual(['open', 'open'])
    expect(answer(await w.call(P.outsider, 'GET', `${base()}/${a.number}`))).toEqual([404, 'not_found'])
  })

  test(`names at most ${ALIKE_POINTS_MAX}, and takes no more with a decision`, async () => {
    const h = await handbook()
    const texts = Array.from({ length: ALIKE_POINTS_MAX + 2 }, (_, i) => `A loan of kind ${i + 1} ends early.`)
    const all: OpenPoint[] = []
    for (const rule of await rules(...texts)) {
      all.push(await ofRule(rule, h))
      w.clock.now += 5_000
    }
    const [first, ...others] = all
    expect(await keys(first!.number)).toEqual(others.slice(0, ALIKE_POINTS_MAX).map((p) => p.number))
    const also = others.map((p) => ({ number: p.number, updatedAt: p.updatedAt, rule: p.rule!.text }))
    expect(answer(await decide(first!, { outcome: 'keep', rule: texts[0], reason: REASON, also }))).toEqual([400, 'validation_failed'])
    await decided(first!, { outcome: 'keep', rule: texts[0], reason: REASON, also: also.slice(0, ALIKE_POINTS_MAX) })
    const after = await states(...all)
    expect(after.filter((s) => s === 'decided')).toHaveLength(ALIKE_POINTS_MAX + 1)
    expect(after.at(-1)).toBe('open')
  })
})

// ── one answer for several ──────────────────────────────────────────────────

describe('one decision for several', () => {
  test('the rule stays: so do the others, and a contradiction follows its document; each has its own history and the same reason', async () => {
    const h = await handbook()
    const [r1, r2, r3] = await rules('A loan ends after two weeks.', 'A loan ends on a Friday.', 'A loan ends at noon.')
    const [a, b, left] = [await ofRule(r1!, h), await ofRule(r2!, h), await ofRule(r3!, h)]
    const says = 'WHEN two weeks are over THE SYSTEM SHALL end the loan.'
    const d = await ofDesign(h, says)
    const answered = await decided(a, { outcome: 'keep', rule: r1!.text, reason: REASON, also: await too(a.number, b.number, d.number) })
    expect(answered.point).toMatchObject({ state: 'decided', verdict: 'keep' })
    expect(answered.alike!.map((p) => `${p.number} ${p.state} ${p.decision?.says}`)).toEqual([`${left.number} open undefined`, `${d.number} decided stays`, `${b.number} decided stays`])
    const kept = await get(b.number)
    expect(kept.point).toMatchObject({ state: 'decided', verdict: 'keep', decision: { decision: r2!.text, reason: REASON, byName: 'Eddie Editor' } })
    expect(kept.history.map((e) => [e.event, e.reason])).toEqual([['created', null], ['keep', REASON]])
    const followed = await get(d.number)
    expect(followed.point.decision).toMatchObject({ decision: says, reason: REASON, sideId: d.sides[1]!.id })
    expect(await states(left)).toEqual(['open'])
  })

  test('to be fixed: one bug for all of them, which says what each rule should say; a rule that says it already stays; a contradiction follows the sentence', async () => {
    const h = await handbook()
    const [r1, r2, r3] = await rules('A loan ends after two weeks.', 'A loan ends on a Friday.', `**${h.sentence}**`)
    const [a, b, right] = [await ofRule(r1!, h), await ofRule(r2!, h), await ofRule(r3!, h)]
    const d = await ofDesign(h, 'WHEN two weeks are over THE SYSTEM SHALL end the loan.')
    const first = await decided(a, { outcome: 'fix', rule: r1!.text, right: h.sentence, reason: REASON, also: await too(a.number) })
    const bug = first.point.fix!.bug!
    expect(bug).not.toBeNull()
    const second = (await get(b.number)).point
    expect([second.verdict, second.decision!.decision, second.fix!.bug!.key]).toEqual(['fix', h.sentence, bug.key])
    expect((await get(right.number)).point).toMatchObject({ verdict: 'keep', fix: null })
    expect((await get(d.number)).point.decision).toMatchObject({ decision: h.sentence, sideId: d.sides[0]!.id })
    const page = (await w.call(P.viewer, 'GET', `${org()}/test-bugs/${bug.id}`)).body
    expect(page.bug.description).toContain(r1!.text)
    const comments = ((await w.t.admin`select body from test_comments where target_type = 'test_bug' and target_id = ${bug.id} order by created_at, id`) as Array<{ body: string }>).map((x) => x.body)
    expect(comments).toHaveLength(1)
    expect(comments[0]).toStartWith(`${b.key} is about this mistake too.\n`)
    expect(comments[0]).toContain(r2!.text)
    expect(comments[0]).toContain(REASON)
    // decided again, the second one's bug is still that one
    const again = await decided(second, { outcome: 'reopened', reason: 'Look again.' })
    await decided(again.point, { outcome: 'fix', rule: r2!.text, right: 'A loan ends after nine weeks.', reason: REASON })
    expect((await get(b.number)).point.fix!.bug!.key).toBe(bug.key)
  })

  test('the sentence is right in a contradiction: its rules are to be fixed, in one bug too; without bugs none is filed', async () => {
    for (const via of [w, noBugs]) {
      const h = await handbook()
      const [r1, r2] = await rules('A loan ends after two weeks.', 'A loan ends on a Friday.')
      const d = await ofDesign(h, 'WHEN two weeks are over THE SYSTEM SHALL end the loan.')
      const [a, b] = [await ofRule(r1!, h), await ofRule(r2!, h)]
      await decided(d, { outcome: 'decided', sideId: d.sides[0]!.id, decision: h.sentence, reason: REASON, also: await too(d.number) }, via)
      const points = [(await get(a.number)).point, (await get(b.number)).point]
      expect(points.map((p) => [p.state, p.verdict, p.decision!.decision])).toEqual([['decided', 'fix', h.sentence], ['decided', 'fix', h.sentence]])
      const bugs = points.map((p) => p.fix!.bug?.key ?? null)
      if (via === w) {
        expect(bugs[0]).not.toBeNull()
        expect(bugs[1]).toBe(bugs[0]!)
      } else expect(bugs).toEqual([null, null])
    }
  })

  test('a third answer goes to contradictions only: it says of no rule that it stays or not; so does a source that is right against the document', async () => {
    const h = await handbook()
    const [r1] = await rules('A loan ends after two weeks.')
    const rule = await ofRule(r1!, h)
    const d = await ofDesign(h, 'WHEN two weeks are over THE SYSTEM SHALL end the loan.')
    const e = await made({ sides: [quoted(h.id, h.sentence), inDocument(await design('WHEN a month is over THE SYSTEM SHALL end the loan.'), 'WHEN a month is over THE SYSTEM SHALL end the loan.'), { target: { kind: 'statement', statement: 'The board said ten days.' } }] })
    const third = { outcome: 'decided', sideId: null, decision: 'It ends after ten days.', reason: REASON }
    expect(refusal(await decide(d, { ...third, also: await too(d.number) }))).toEqual([409, 'alike_changed', [rule.number]])
    expect(await states(d, e, rule)).toEqual(['open', 'open', 'open'])
    // what the board said is right: neither the sentence nor the documents
    await decided(e, { outcome: 'decided', sideId: e.sides[2]!.id, decision: 'It ends after ten days.', reason: REASON, also: await too(e.number, d.number) })
    expect((await get(d.number)).point.decision).toMatchObject({ decision: 'It ends after ten days.', sideId: null })
    expect((await alike(rule.number)).map((p) => p.decision?.says)).toEqual(['other', 'other'])
    // the sentence does not hold, so neither a draft nor a comparison asks about it again
    const [r2] = await rules('A loan ends on a Friday.')
    expect(await propose({ kind: 'behaviour', rule: { documentId: r2!.documentId, rule: r2!.text }, sides: [{ fileId: h.id, quote: h.sentence }], oncePerSentence: 'outdated' })).toMatchObject({ result: 'exists', state: 'decided', isOfSentence: true })
  })

  test('dismissed: the others too; one that somebody accepted needs a reason, and without it nothing is dismissed', async () => {
    const h = await handbook()
    const [r1, r2] = await rules('A loan ends after two weeks.', 'A loan ends on a Friday.')
    const rule = await ofRule(r1!, h)
    const proposal = await propose({ kind: 'behaviour', title: 'Friday?', rule: { documentId: r2!.documentId, rule: r2!.text }, sides: [{ fileId: h.id, quote: h.sentence }] })
    const { point } = await get(proposal.number)
    expect(answer(await decide(point, { outcome: 'dismissed', also: await too(point.number) }))).toEqual([400, 'validation_failed'])
    expect(await states(point, rule)).toEqual(['proposed', 'open'])
    await decided(point, { outcome: 'dismissed', reason: 'Another country.', also: await too(point.number) })
    expect(await states(point, rule)).toEqual(['dismissed', 'dismissed'])
    expect((await get(rule.number)).history.at(-1)).toMatchObject({ event: 'dismissed', reason: 'Another country.' })
  })

  test('all or none: one that somebody changed, decided or gave other words, one about another sentence, the point itself, one that is not there', async () => {
    const h = await handbook()
    const [r1, r2, r3, r4] = await rules('A loan ends after two weeks.', 'A loan ends on a Friday.', 'A loan ends at noon.', 'A fee is due at once.')
    const [a, b, d] = [await ofRule(r1!, h), await ofRule(r2!, h), await ofRule(r3!, h)]
    const fee = await ofRule(r4!, h, h.next)
    const keep = async (also: AnsweredToo) => refusal(await decide(a, { outcome: 'keep', rule: r1!.text, reason: REASON, also }))
    const seen = await too(a.number)
    expect(await keep([...seen, { number: fee.number, updatedAt: fee.updatedAt, rule: r4!.text }])).toEqual([409, 'alike_changed', [fee.number]])
    expect(await keep([{ number: a.number, updatedAt: a.updatedAt, rule: r1!.text }])).toEqual([409, 'alike_changed', [a.number]])
    expect(await keep([{ number: 999_999, updatedAt: a.updatedAt }])).toEqual([409, 'alike_changed', [999_999]])
    // somebody changed the second and decided the third
    expect((await w.call(P.second, 'PATCH', `${base()}/${b.number}`, { updatedAt: b.updatedAt, title: 'Friday or not?' })).status).toBe(200)
    await decided(d, { outcome: 'keep', rule: r3!.text, reason: 'Noon is fine.' })
    expect(await keep(seen)).toEqual([409, 'alike_changed', [b.number, d.number]])
    // the words of a rule are others than the person read
    const now = await too(a.number, b.number)
    expect(await keep([{ ...now[0]!, rule: 'A loan ends on a Monday.' }])).toEqual([409, 'alike_changed', [b.number]])
    expect(answer(await decide(a, { outcome: 'keep', rule: r1!.text, reason: REASON, also: [{ number: b.number, updatedAt: now[0]!.updatedAt }] }))).toEqual([400, 'validation_failed'])
    // a number that no point can have
    expect(answer(await decide(a, { outcome: 'keep', rule: r1!.text, reason: REASON, also: [{ ...now[0]!, number: Number.MAX_SAFE_INTEGER }] }))).toEqual([400, 'validation_failed'])
    expect([await states(a, b, d, fee), (await get(a.number)).history.map((e) => e.event)]).toEqual([['open', 'open', 'decided', 'open'], ['created']])
    // the first one is refused as always
    expect(answer(await decide({ ...a, updatedAt: new Date(0).toISOString() }, { outcome: 'keep', rule: r1!.text, reason: REASON, also: now }))).toEqual([409, 'version_conflict'])
    await decided(a, { outcome: 'keep', rule: r1!.text, reason: REASON, also: [...now, ...now] })
    expect(await states(a, b)).toEqual(['decided', 'decided'])
  })

  test('who may not decide one decides none; while rules cannot be decided, a contradiction does not decide one', async () => {
    const h = await handbook()
    const [r1] = await rules('A loan ends after two weeks.')
    const rule = await ofRule(r1!, h)
    const d = await ofDesign(h, 'WHEN two weeks are over THE SYSTEM SHALL end the loan.')
    const body = { outcome: 'decided', sideId: d.sides[1]!.id, decision: 'Two weeks.', reason: REASON, also: await too(d.number) }
    for (const who of [P.viewer, P.commenter]) expect(answer(await decide(d, body, who))).toEqual([403, 'forbidden'])
    expect(answer(await decide(d, body, P.outsider))).toEqual([404, 'not_found'])
    expect(answer(await decide(d, body, null))).toEqual([401, 'unauthenticated'])
    expect(answer(await decide(d, body, P.editor, noRules))).toEqual([403, 'feature_disabled'])
    expect(await states(d, rule)).toEqual(['open', 'open'])
  })

  test('two people at once, each from the other’s point: one of them decides both, and the other is told', async () => {
    for (let round = 0; round < 4; round++) {
      const h = await handbook()
      const [r1, r2] = await rules('A loan ends after two weeks.', 'A loan ends on a Friday.')
      const [a, b] = [await ofRule(r1!, h), await ofRule(r2!, h)]
      const [ofA, ofB] = [await too(a.number), await too(b.number)]
      const results = await Promise.all([
        decide(a, { outcome: 'keep', rule: r1!.text, reason: 'Eddie: it stays.', also: ofA }),
        decide(b, { outcome: 'fix', rule: r2!.text, right: h.sentence, reason: 'Second: it is wrong.', also: ofB }, P.second),
      ])
      expect(results.map((r) => r.status).toSorted()).toEqual([200, 409])
      const points = [(await get(a.number)).point, (await get(b.number)).point]
      expect(points[0]!.verdict).toBe(points[1]!.verdict!)
      expect(points[0]!.decision!.reason).toBe(points[1]!.decision!.reason)
    }
  })
})

// ── an agent asks once ──────────────────────────────────────────────────────

const propose = (over: Partial<ProposedPoint>, who = P.editor) =>
  w.t.db.withOrg(
    A,
    (tx) => proposePoint(tx, openPointsEnv(w.deps), { userId: who.userId }, { userId: who.userId, source: 'agent' }, { id: projectId, orgId: A, visibility: 'private' } as never, { title: `Proposal ${++n}`, links: [], ...over }),
    { userId: who.userId },
  )

describe('what an agent names', () => {
  test('is answered with the point about the same sentence, first with one that was decided; its own question is a point all the same', async () => {
    const h = await handbook()
    const [r1, r2, r3] = await rules('A loan ends after two weeks.', 'A loan ends on a Friday.', 'A loan ends at noon.')
    const about = (rule: Rule, over: Partial<ProposedPoint> = {}) => propose({ kind: 'behaviour', rule: { documentId: rule.documentId, rule: rule.text }, sides: [{ fileId: h.id, quote: h.sentence }], oncePerSentence: 'any', ...over })
    const first = await about(r1!)
    expect(first).toMatchObject({ result: 'proposed' })
    // the same rule is the same point, as ever
    expect(await about(r1!)).toEqual({ result: 'exists', number: first.number, state: 'proposed' })
    expect(await about(r2!)).toEqual({ result: 'exists', number: first.number, state: 'proposed', isOfSentence: true })
    const says = 'WHEN two weeks are over THE SYSTEM SHALL end the loan.'
    const sides = [{ fileId: h.id, quote: h.sentence }, { documentId: await design(says), quote: says }]
    expect(await propose({ sides, oncePerSentence: 'any' })).toMatchObject({ result: 'exists', number: first.number, isOfSentence: true })
    // a draft asks as long as nobody called the sentence out of date
    const drafted = await propose({ sides, oncePerSentence: 'outdated' })
    expect(drafted.result).toBe('proposed')
    const another = await about(r2!, { oncePerSentence: undefined })
    expect(another).toMatchObject({ result: 'proposed' })
    await decided((await get(another.number)).point, { outcome: 'fix', rule: r2!.text, right: h.sentence, reason: REASON })
    expect(await about(r3!)).toEqual({ result: 'exists', number: another.number, state: 'decided', isOfSentence: true })
    const again = 'WHEN a month is over THE SYSTEM SHALL end the loan.'
    const month = async (oncePerSentence: 'any' | 'outdated') => propose({ sides: [sides[0]!, { documentId: await design(again), quote: again }], oncePerSentence })
    const right = await month('outdated')
    expect(right.result).toBe('proposed')
    await decided((await get(drafted.number)).point, { outcome: 'decided', sideId: (await get(drafted.number)).point.sides[1]!.id, decision: says, reason: REASON })
    expect(await month('outdated')).toEqual({ result: 'exists', number: drafted.number, state: 'decided', isOfSentence: true })
    // the other sentence of the same file is another question
    expect(await propose({ kind: 'behaviour', rule: { documentId: r3!.documentId, rule: r3!.text }, sides: [{ fileId: h.id, quote: h.next }], oncePerSentence: 'any' })).toMatchObject({ result: 'proposed' })
  })

  test('is kept back by one that is open again while an agent of the chat asks, and by none that was dismissed', async () => {
    const h = await handbook()
    const [r1, r2] = await rules('A loan ends after two weeks.', 'A loan ends on a Friday.')
    const a = await ofRule(r1!, h)
    const { point } = await decided(a, { outcome: 'keep', rule: r1!.text, reason: REASON })
    const second = (oncePerSentence: 'any' | 'outdated') => propose({ kind: 'behaviour', rule: { documentId: r2!.documentId, rule: r2!.text }, sides: [{ fileId: h.id, quote: h.sentence }], oncePerSentence })
    expect(await second('outdated')).toMatchObject({ result: 'exists', number: a.number })
    const open = await decided(point, { outcome: 'reopened', reason: 'Look again.' })
    expect(await second('any')).toMatchObject({ result: 'exists', number: a.number, state: 'open', isOfSentence: true })
    await decided(open.point, { outcome: 'dismissed', reason: 'Another country.' })
    expect(await second('any')).toMatchObject({ result: 'proposed' })
  })
})
