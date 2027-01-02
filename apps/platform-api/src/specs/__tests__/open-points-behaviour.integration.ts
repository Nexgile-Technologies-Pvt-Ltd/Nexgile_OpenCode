/**
 * RUL-4 on PostgreSQL and the co-editing service, through the routes: a rule of a feature that looks wrong.
 *
 * - naming one: the rule with its lines of code, one to five sides, the line it concerns; what is refused;
 * - each of the three decisions with what it leaves in the document, its sources, the marks and the bugs;
 * - not twice: a decided rule is asked again only after its lines of code changed (or its words, without any);
 * - the bug: its text, one that is open already, declined, deleted, filed later, with bugs switched off;
 * - the new wording: too early, suggested once, accepted, rejected, somebody else's words in the way;
 * - an expert's answer that the code is wrong (RUL-3); rights, an agent, another organisation, the kill switch.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import type { TransactionSQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  AnsweredRuleCheck,
  FeatureRuleList,
  MyRuleChecks,
  OPEN_POINT_LIMITS,
  OpenPointDetail,
  OpenPointList,
  RequirementSourceList,
  SuggestedWording,
  TEST_BUG_LIMITS,
  type FeatureRuleDecision,
  type OpenPoint,
} from '@nexgile/platform-client'
import { guestRows } from '../../../test/helpers/guests.ts'
import { answeredOrWaiting, oneAfterTheOther, whileHeld } from '../../../test/helpers/at-once.ts'
import { addKnowledgeFile } from '../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../collab/index.ts'
import { proposePoint, RuleRefused, type ProposedPoint } from '../open-points/agent.ts'
import { openPointsEnv } from '../open-points/routes.ts'
import { wordingKey } from '../rule-certainty.ts'
import { ruleChecksEnv, startRuleChecks } from '../rule-checks/service.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { startSuggestions, suggestionsEnv } from '../suggestions.ts'

setDefaultTimeout(60_000)

type Who = 'owner' | 'editor' | 'second' | 'expert' | 'viewer' | 'outsider' | 'stranger'
let w: OrgsWorld
let c: TwoOrgContext
let noDecisions: WorldApp
let noBugs: WorldApp
let collab: CollabService
let sctx: SpecsContext
let stops: Array<() => void> = []
let A = ''
let project = { id: '', key: '' }
let policy = ''
const P = {} as Record<Who, Person>
const DAY = 86_400_000
let n = 0

/** Words that must never reach a log line, an audit row, the activity or a notification. */
const SECRET = { today: 'wombat amounts are rounded down', right: 'wombat amounts are rounded up', reason: 'The wombat policy says so' }

async function flags(off: string): Promise<FlagService> {
  const service = new FlagService({ env: 'test', source: staticFlagSource(new Map([[off, { enabled: false }]])), logger: w.deps.logger })
  await service.start()
  return service
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'bhv')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'second', 'expert', 'viewer', 'stranger'] as const) {
    P[who] = await w.signIn(`bhv-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  await w.t.admin`update users set display_name = 'Eva Expert' where id = ${P.expert.userId}`
  await w.t.admin`update users set display_name = 'Eddie Editor' where id = ${P.editor.userId}`
  noDecisions = w.app({ deps: { flags: await flags('specs.rule_decisions') } })
  noBugs = w.app({ deps: { flags: await flags('specs.tests') } })
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const made = await createProject(tx, sctx, actor, { name: 'Shop', key: 'BHV', description: 'RUL-4', visibility: 'private' })
      for (const [who, role] of [['editor', 'editor'], ['second', 'editor'], ['expert', 'commenter'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, actor, made.id, P[who].userId, role)
      project = { id: made.id, key: 'BHV' }
    },
    { userId: P.owner.userId },
  )
  policy = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: project.id, name: 'Rounding policy.md', createdBy: P.owner.userId, chunks: [{ path: ['Amounts'], text: `General words. The ${SECRET.right} to the next cent. More words.` }], versions: [{ version: 1 }] })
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
  stops = [startSuggestions(suggestionsEnv(w.deps)), startRuleChecks({ ...ruleChecksEnv(w.deps), now: () => w.clock.now })]
}, 120_000)

afterAll(async () => {
  for (const stop of stops) stop()
  await collab?.close()
  const lines = [...(w?.lines ?? []), ...(noBugs?.lines ?? []), ...(noDecisions?.lines ?? [])].join('\n')
  const text = async (q: Promise<unknown>) => JSON.stringify(await q)
  const places = [
    lines,
    await text(w.t.admin`select details from audit_events`),
    await text(w.t.admin`select data from spec_activity where verb like 'specs.open_point.%' or verb like 'specs.test_bug.%'`),
    await text(w.t.admin`select payload from notifications`),
  ]
  await w?.close()
  for (const place of places) expect(place.includes('wombat')).toBe(false)
}, 60_000)

beforeEach(() => {
  // a fresh minute of rate limits for each test; now and then a fresh hour for new documents
  w.clock.now += 61_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

const org = () => `/api/v1/orgs/${A}`
const base = () => `${org()}/spec-projects/${project.id}/open-points`
const answer = (res: { status: number; body: any }) => [res.status, res.body?.error?.code ?? null]
const reason = (res: { status: number; body: any }) => [res.status, res.body?.error?.details?.reason ?? res.body?.error?.details?.flag ?? null]
const day = (i: number) => new Date(w.clock.now + i * DAY).toISOString().slice(0, 10)
const REF = 'REQ-PRC-001'
const FEATURE = (...rules: string[]) => `# Prices\n\n## Overview\n\nMoney.\n\n## Requirements\n\n${rules.map((r) => `- ${r}`).join('\n')}\n`
const RULES = [`${REF}: The ${SECRET.today}.`, 'REQ-PRC-002: A price has two decimals.', 'A rule that has no id yet.'] as const

interface Feature {
  id: string
  /** Each rule's id by its stable id, or its words. */
  rules: Map<string, string>
  /** The source of its first rule: lines of code. */
  code: string | null
}
const write = (documentId: string, markdown: string) => applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'api'))
const rulesOf = async (documentId: string, who = P.viewer, via: Pick<WorldApp, 'call'> = w) => FeatureRuleList.parse((await via.call(who, 'GET', `${org()}/documents/${documentId}/rules`)).body).items
async function aFeature(opts: { code?: boolean; rules?: readonly string[] } = {}): Promise<Feature> {
  const res = await w.call([P.editor, P.owner, P.second][n % 3]!, 'POST', `${org()}/spec-projects/${project.id}/documents`, { kind: 'feature', name: `prices-${++n}`, title: `Prices ${n}` })
  expect(answer(res)).toEqual([201, null])
  const id = res.body.id as string
  await write(id, FEATURE(...(opts.rules ?? RULES)))
  const rules = new Map((await rulesOf(id)).map((r) => [r.ref ?? r.text, r.id]))
  return { id, rules, code: opts.code === false ? null : await lines(id, REF, `The ${SECRET.today}.`, 'return Math.floor(cents)') }
}
/** Lines of code that a rule rests on. */
async function lines(documentId: string, ref: string, rule: string, text: string): Promise<string> {
  const id = Bun.randomUUIDv7()
  const at = new Date(w.clock.now)
  await w.t.admin`
    insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
    values (${id}, ${A}, ${project.id}, ${documentId}, ${ref}, ${rule}, 'code', ${wordingKey(rule)}, 'agent', ${at}, ${at})`
  await w.t.admin`
    insert into requirement_source_code (source_id, org_id, project_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
    values (${id}, ${A}, ${project.id}, 'octo/shop', 'src/price/round.ts', 13, 17, ${'a'.repeat(40)}, ${text}, 'checked', ${at})`
  return id
}
/** What a push that changes the lines leaves (rule-evidence/check.ts). */
const push = (source: string, text: string, at = [15, 19]) =>
  w.t.admin`update requirement_source_code set state = 'changed', now_path = path, now_line_from = ${at[0]!}, now_line_to = ${at[1]!}, now_commit_sha = ${'b'.repeat(40)}, now_lines = ${text}, changed_at = now() where source_id = ${source}`

const said = (statement: string) => ({ target: { kind: 'statement', statement } })
const quoted = () => ({ target: { kind: 'knowledge', fileId: policy, quote: `The ${SECRET.right} to the next cent.` } })
const create = (who: Person | null, body: Record<string, unknown>, via: Pick<WorldApp, 'call'> = w) => via.call(who, 'POST', base(), { kind: 'behaviour', title: 'Up or down?', sides: [quoted()], ...body })
async function raised(f: Feature, body: Record<string, unknown> = {}, who = P.editor): Promise<OpenPoint> {
  const res = await create(who, { ruleId: f.rules.get(REF), ...body })
  expect([...answer(res), res.body?.error?.details ?? null]).toEqual([201, null, null])
  return OpenPointDetail.parse(res.body).point
}
const get = async (number: number, who = P.viewer) => OpenPointDetail.parse((await w.call(who, 'GET', `${base()}/${number}`)).body)
const TODAY = `The ${SECRET.today}.`
const RIGHT = `The ${SECRET.right}.`
const decide = (who: Person | null, p: Pick<OpenPoint, 'number' | 'updatedAt'>, body: Record<string, unknown>, via: Pick<WorldApp, 'call'> = w) =>
  via.call(who, 'POST', `${base()}/${p.number}/decisions`, { updatedAt: p.updatedAt, ...(body.outcome === 'keep' || body.outcome === 'fix' ? { rule: TODAY } : {}), ...(body.outcome === 'accepted' || body.outcome === 'unknown' ? {} : { reason: SECRET.reason }), ...(body.outcome === 'fix' ? { right: RIGHT } : {}), ...body })
async function decided(p: Pick<OpenPoint, 'number' | 'updatedAt'>, body: Record<string, unknown>, who = P.editor, via: Pick<WorldApp, 'call'> = w): Promise<OpenPoint> {
  const res = await decide(who, p, body, via)
  expect([...answer(res), res.body?.error?.details ?? null]).toEqual([200, null, null])
  return OpenPointDetail.parse(res.body).point
}
const markOf = async (f: Feature, ref: string = REF): Promise<FeatureRuleDecision | null> => (await rulesOf(f.id)).find((r) => r.ref === ref || r.text === ref)?.decision ?? null
const textOf = async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown
const sourcesOf = async (documentId: string) => RequirementSourceList.parse((await w.call(P.viewer, 'GET', `${org()}/documents/${documentId}/sources`)).body).items.filter((s) => s.kind !== 'code').map((s) => [s.anchor, s.kind, s.quote, s.name])
const bugOf = async (id: string) => (await w.call(P.viewer, 'GET', `${org()}/test-bugs/${id}`)).body.bug as { key: string; displayTitle: string; description: string; status: string; version: number; workItems: Array<{ key: string }> }
const setBug = async (id: string, change: Record<string, unknown>) => {
  const res = await w.call(P.editor, 'PATCH', `${org()}/test-bugs/${id}`, { version: (await bugOf(id)).version, ...change })
  expect(answer(res)).toEqual([200, null])
}
const wording = (who: Person | null, p: Pick<OpenPoint, 'number'>, via: Pick<WorldApp, 'call'> = w) => via.call(who, 'POST', `${base()}/${p.number}/wording`)
const fileBug = (who: Person | null, p: Pick<OpenPoint, 'number' | 'updatedAt'>, via: Pick<WorldApp, 'call'> = w) => via.call(who, 'POST', `${base()}/${p.number}/bug`, { updatedAt: p.updatedAt })
const accept = (id: string, what: 'accept' | 'reject' = 'accept') => w.call(P.editor, 'POST', `${org()}/suggestions/${id}/${what}`, {})
async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  const end = Date.now() + 15_000
  for (;;) {
    const v = await read()
    if (ok(v)) return v
    if (Date.now() > end) throw new Error(`not in time: ${JSON.stringify(v)}`)
    await Bun.sleep(40)
  }
}
/** What an agent proposes for the person, as its tool does (mcp/tools/propose-open-point.ts). */
const proposed = (f: Feature, over: Partial<ProposedPoint> = {}, who = P.editor) =>
  w.t.db.withOrg(
    A,
    (tx) =>
      proposePoint(tx, openPointsEnv(w.deps), { userId: who.userId }, { userId: who.userId, source: 'agent' }, { id: project.id, orgId: A, visibility: 'private' } as never, {
        kind: 'behaviour',
        title: 'The policy rounds up',
        rule: { documentId: f.id, rule: REF },
        sides: [{ fileId: policy, quote: `The ${SECRET.right} to the next cent.` }],
        links: [],
        ...over,
      }),
    { userId: who.userId },
  )

// ── naming a rule ───────────────────────────────────────────────────────────

describe('a rule that looks wrong', () => {
  test('has the rule with its lines of code on one side, and what speaks against it on the others; it concerns the line of the rule', async () => {
    const f = await aFeature()
    const p = await raised(f, { sides: [quoted(), said('Eva: up, of course')], ownerId: P.second.userId, dueOn: day(5) })
    expect(p).toMatchObject({ kind: 'behaviour', state: 'open', verdict: null, fix: null, ownerId: P.second.userId, dueOn: day(5), decision: null })
    expect(p.rule).toMatchObject({ id: f.rules.get(REF), ref: REF, text: TODAY, now: TODAY, changed: false, document: { id: f.id, kind: 'feature' } })
    expect(p.rule!.evidence.map((e) => [e.repository, e.path, e.lineFrom, e.lineTo, e.text])).toEqual([['octo/shop', 'src/price/round.ts', 13, 17, 'return Math.floor(cents)']])
    expect(p.sides.map((s) => s.says)).toEqual([`The ${SECRET.right} to the next cent.`, 'Eva: up, of course'])
    expect(p.links.map((l) => [l.kind, l.document?.id, l.anchor])).toEqual([['place', f.id, REF]])
    expect(await sourcesOf(f.id)).toEqual([[REF, 'open_point', null, `OP-${p.number} Up or down?`]])
    // the mark beside the rule
    expect(await markOf(f)).toEqual({ point: p.number, verdict: null, reason: null, byName: null, at: null, changed: false, right: null, stage: null, bug: null })
    expect((await rulesOf(f.id)).filter((r) => r.decision).map((r) => r.ref)).toEqual([REF])
    // the list has it with its rule
    const listed = OpenPointList.parse((await w.call(P.viewer, 'GET', `${base()}?kind=behaviour&documentId=${f.id}`)).body)
    expect([listed.items.map((i) => i.rule?.ref), listed.counts.open]).toEqual([[REF], 1])
  })

  test('a rule without an id is the document’s; one that is not in a feature of the project, no side, six sides and a side that is not in its file are refused', async () => {
    const f = await aFeature({ code: false })
    const p = await raised(f, { ruleId: f.rules.get('A rule that has no id yet.') })
    expect([p.rule?.ref, p.rule?.text, p.links.map((l) => [l.kind, l.document?.id])]).toEqual([null, 'A rule that has no id yet.', [['document', f.id]]])
    const ruleId = f.rules.get(REF)
    const refused = async (body: Record<string, unknown>) => {
      const res = await create(P.editor, body)
      return [res.status, res.body.error.code, res.body.error.details?.[0]?.path ?? res.body.error.details?.problem ?? null]
    }
    expect(await refused({ ruleId, sides: [] })).toEqual([400, 'validation_failed', 'body.sides'])
    expect(await refused({ ruleId, sides: Array.from({ length: 6 }, (_, i) => said(`side ${i}`)) })).toEqual([400, 'validation_failed', 'body.sides'])
    expect(await refused({})).toEqual([400, 'validation_failed', 'body.ruleId'])
    expect(await refused({ ruleId: crypto.randomUUID() })).toEqual([400, 'validation_failed', 'body.ruleId'])
    expect(await refused({ ruleId, assumed: 'x' })).toEqual([400, 'validation_failed', 'body.assumed'])
    expect(await refused({ kind: 'contradiction', ruleId, sides: [said('one side'), said('the other')] })).toEqual([400, 'validation_failed', 'body.ruleId'])
    expect(await refused({ ruleId, sides: [{ target: { kind: 'knowledge', fileId: policy, quote: 'Words that are not there at all' } }] })).toEqual([422, 'source_refused', 'quote_not_found'])
    // a rule whose line left the text
    await write(f.id, FEATURE(RULES[1]))
    await until(() => textOf(f.id), (t) => !t.includes(REF))
    expect(await refused({ ruleId })).toEqual([400, 'validation_failed', 'body.ruleId'])
  })

  test('who may: a Commenter names one, a Viewer reads, nobody else sees it; a Commenter, a Viewer and another organisation decide nothing', async () => {
    const f = await aFeature()
    const ruleId = f.rules.get(REF)
    expect(answer(await create(P.viewer, { ruleId }))).toEqual([403, 'forbidden'])
    expect(answer(await create(P.stranger, { ruleId }))).toEqual([404, 'not_found'])
    expect(answer(await create(P.outsider, { ruleId }))).toEqual([404, 'not_found'])
    expect(answer(await create(null, { ruleId }))).toEqual([401, 'unauthenticated'])
    const p = await raised(f, {}, P.expert)
    for (const body of [{ outcome: 'keep' }, { outcome: 'fix' }, { outcome: 'unknown', ownerId: P.editor.userId, dueOn: day(3) }]) {
      expect(answer(await decide(P.expert, p, body))).toEqual([403, 'forbidden'])
      expect(answer(await decide(P.viewer, p, body))).toEqual([403, 'forbidden'])
      expect(answer(await decide(P.stranger, p, body))).toEqual([404, 'not_found'])
      expect(answer(await decide(P.outsider, p, body))).toEqual([404, 'not_found'])
      expect(answer(await decide(null, p, body))).toEqual([401, 'unauthenticated'])
    }
    expect((await get(p.number)).point).toEqual(p)
    // a person without a role on the project sees no mark
    expect(answer(await w.call(P.stranger, 'GET', `${org()}/documents/${f.id}/rules`))).toEqual([404, 'not_found'])
  })

  test('each kind ends its own way: a rule is not decided or confirmed, and the others are not kept or fixed', async () => {
    const f = await aFeature()
    const p = await raised(f)
    for (const outcome of ['decided', 'confirmed', 'wrong']) expect(answer(await decide(P.editor, p, { outcome, decision: 'x' }))).toEqual([400, 'validation_failed'])
    const other = OpenPointDetail.parse((await create(P.editor, { kind: 'contradiction', sides: [said(`one ${++n}`), said(`two ${n}`)] })).body).point
    for (const body of [{ outcome: 'keep' }, { outcome: 'fix' }, { outcome: 'unknown', ownerId: P.editor.userId, dueOn: day(3) }]) expect(answer(await decide(P.editor, other, body))).toEqual([400, 'validation_failed'])
  })
})

// ── the three decisions ─────────────────────────────────────────────────────

describe('keep', () => {
  test('the rule stays as it is, with the reason beside it; the decision is its source from then on; no bug; it is listed among what stays', async () => {
    const f = await aFeature()
    const before = await textOf(f.id)
    const p = await decided(await raised(f), { outcome: 'keep' })
    expect(p).toMatchObject({ state: 'decided', verdict: 'keep', fix: null, decision: { decision: TODAY, reason: SECRET.reason, by: P.editor.userId, byName: 'Eddie Editor' }, rule: { text: TODAY, now: TODAY, changed: false } })
    expect(await textOf(f.id)).toBe(before)
    expect(await sourcesOf(f.id)).toEqual([[REF, 'statement', TODAY, `OP-${p.number}`]])
    expect(await markOf(f)).toEqual({ point: p.number, verdict: 'keep', reason: SECRET.reason, byName: 'Eddie Editor', at: p.decision!.at, changed: false, right: null, stage: null, bug: null })
    expect((await w.t.admin`select 1 from open_points where id = ${p.id} and bug_id is not null`) as unknown[]).toHaveLength(0)
    expect((await get(p.number)).history.map((e) => [e.event, e.body, e.reason])).toEqual([['created', null, null], ['keep', TODAY, SECRET.reason]])
    const oddities = async (verdict: string) => OpenPointList.parse((await w.call(P.viewer, 'GET', `${base()}?kind=behaviour&state=all&verdict=${verdict}&documentId=${f.id}`)).body).items.map((i) => i.number)
    expect([await oddities('keep'), await oddities('fix'), await oddities('unknown')]).toEqual([[p.number], [], []])
  })

  test('the mark says when the code is another one since; other spaces or line numbers are the same code', async () => {
    const f = await aFeature()
    await decided(await raised(f), { outcome: 'keep' })
    await push(f.code!, '  return   Math.floor( cents )\n', [40, 44])
    expect((await markOf(f))?.changed).toBe(false)
    await push(f.code!, 'return Math.ceil(cents)')
    expect((await markOf(f))?.changed).toBe(true)
  })

  test('decides about the words the person read: other words since, and a rule that is gone, are 409; so is a point somebody else decided', async () => {
    const f = await aFeature()
    const p = await raised(f)
    expect(reason(await decide(P.editor, p, { outcome: 'keep', rule: 'Something else entirely.' }))).toEqual([409, 'reworded'])
    await write(f.id, FEATURE(`${REF}: The wombat amounts are cut.`, RULES[1]))
    expect(reason(await decide(P.editor, p, { outcome: 'keep' }))).toEqual([409, 'reworded'])
    expect((await get(p.number)).point.rule).toMatchObject({ text: TODAY, now: 'The wombat amounts are cut.' })
    await write(f.id, FEATURE(RULES[1]))
    await until(() => get(p.number), (d) => d.point.rule?.now === null)
    expect(reason(await decide(P.editor, p, { outcome: 'keep' }))).toEqual([409, 'not_in_text'])
    expect((await get(p.number)).point).toMatchObject({ state: 'open', verdict: null, rule: { text: TODAY, now: null, evidence: [] } })
    // two people at once: one decision
    const g = await aFeature()
    const q = await raised(g)
    const both = await Promise.all([decide(P.editor, q, { outcome: 'keep' }), decide(P.second, q, { outcome: 'fix' })])
    expect(both.map((r) => r.status).toSorted()).toEqual([200, 409])
    expect(both.find((r) => r.status === 409)!.body.error.code).toBe('version_conflict')
  })
})

describe('fix', () => {
  test('files a bug with the rule, file and lines, what is right and why, and a link back; the document and its sources keep today’s behaviour', async () => {
    const f = await aFeature()
    const before = await textOf(f.id)
    const p = await decided(await raised(f), { outcome: 'fix', right: `${REF}: **${RIGHT}**` })
    expect(p).toMatchObject({ state: 'decided', verdict: 'fix', decision: { decision: RIGHT, reason: SECRET.reason }, fix: { stage: 'bug', bug: { status: 'unresolved', workItems: [] } }, rule: { text: TODAY, now: TODAY } })
    const bug = await bugOf(p.fix!.bug!.id)
    expect([bug.key, bug.displayTitle]).toEqual([p.fix!.bug!.key, `${REF} should be: ${RIGHT}`])
    for (const words of [`[OP-${p.number}](/o/${c.orgA.slug}/specs/BHV/open-points/OP-${p.number})`, `/specs/BHV/features/prices-`, `${REF}: ${TODAY}`, 'octo/shop: `src/price/round.ts`, lines 13 to 17', '(commit `aaaaaaaaaaaa`)', RIGHT, SECRET.reason]) expect(bug.description).toContain(words)
    // of a platform's export the object is named: the lines are those of its words (DBR-9)
    const exported = await aFeature()
    await w.t.admin`update requirement_source_code set path = 'now/sys_remote_update_set_1.xml', routine = ${'Business rule "Cut amounts" (sys_script 8a0b, export of 2026-11-03)'} where source_id = ${exported.code}`
    const ofExport = await decided(await raised(exported), { outcome: 'fix', right: `${REF}: **${RIGHT}**` })
    const said = (await bugOf(ofExport.fix!.bug!.id)).description
    expect(said).toContain('octo/shop: `now/sys_remote_update_set_1.xml`, Business rule "Cut amounts" (sys\\_script 8a0b, export of 2026-11-03)')
    expect(said).not.toMatch(/lines? 13/)
    // the lines themselves stay here: a bug can go to a tracker outside
    expect(bug.description).not.toContain('Math.floor')
    expect(await textOf(f.id)).toBe(before)
    expect(await textOf(f.id)).not.toContain(SECRET.right)
    // what is right is no source of what the product does today
    expect(await sourcesOf(f.id)).toEqual([[REF, 'open_point', null, `OP-${p.number} Up or down?`]])
    expect(await markOf(f)).toMatchObject({ point: p.number, verdict: 'fix', right: RIGHT, stage: 'bug', bug: p.fix!.bug!.number })
    expect((await get(p.number)).history.map((e) => [e.event, e.body])).toEqual([['created', null], ['fix', RIGHT], ['bug', bug.key]])
    // promoted: the work item is on the point's page
    expect(answer(await w.call(P.editor, 'POST', `${org()}/test-bugs/${p.fix!.bug!.id}/work-items`, { create: true }))[0]).toBeLessThan(300)
    const planned = (await get(p.number)).point.fix!
    expect([planned.stage, planned.bug!.status, planned.bug!.workItems.map((i) => i.key)]).toEqual(['bug', 'planned', (await bugOf(planned.bug!.id)).workItems.map((i) => i.key)])
    expect(planned.bug!.workItems).toHaveLength(1)
  })

  test('a requirement of a spec that waited for the point does get what is right as its source', async () => {
    const f = await aFeature()
    const spec = await w.call(P.editor, 'POST', `${org()}/spec-projects/${project.id}/specs`, { name: `Rounding ${++n}`, type: 'feature' })
    expect(answer(spec)).toEqual([201, null])
    const [requirements] = (await w.t.admin`select id from spec_documents where spec_id = ${spec.body.spec?.id ?? spec.body.id} and kind = 'requirements'`) as Array<{ id: string }>
    await applyServerChange(A, requirements!.id, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, '# Requirements: Rounding\n\n## Introduction\n\nWords.\n\n## Requirements\n\n### Requirement 1: Round\n\n#### Acceptance Criteria\n\n1. WHEN a price is shown THE SYSTEM SHALL round it up.\n', kind, 'api'))
    const p = await raised(f, { links: [{ documentId: requirements!.id, anchor: '1.1' }] })
    await decided(p, { outcome: 'fix' })
    expect([await sourcesOf(requirements!.id), (await sourcesOf(f.id))[0]![1]]).toEqual([[['1.1', 'statement', RIGHT, `OP-${p.number}`]], 'open_point'])
  })

  test('needs what is right: nothing, no words and the same words are refused; the longest allowed is taken', async () => {
    const f = await aFeature()
    const p = await raised(f)
    for (const right of ['', '   ', '**', TODAY, `${REF}: ${TODAY}`, `  ${TODAY}\n`, 'x'.repeat(OPEN_POINT_LIMITS.decisionChars + 1)]) expect(answer(await decide(P.editor, p, { outcome: 'fix', right }))).toEqual([400, 'validation_failed'])
    expect(answer(await decide(P.editor, p, { outcome: 'fix', reason: ' ' }))).toEqual([400, 'validation_failed'])
    expect((await get(p.number)).point.state).toBe('open')
    const long = `${'ß漢🙂 '.repeat(400)}end`
    const done = await decided(p, { outcome: 'fix', right: long, reason: 'r'.repeat(OPEN_POINT_LIMITS.reasonChars) })
    expect(done.decision!.decision).toBe(long)
    expect((await bugOf(done.fix!.bug!.id)).displayTitle).toBe([...`${REF} should be: ${long}`].slice(0, TEST_BUG_LIMITS.titleChars).join(''))
  })

  test('decided again: the bug that is open hears of it, a declined one is left for a new one', async () => {
    const f = await aFeature()
    const first = await decided(await raised(f), { outcome: 'fix' })
    const bug = first.fix!.bug!
    const again = await decided(await decided(first, { outcome: 'reopened' }), { outcome: 'fix', right: 'The wombat amounts are rounded to even.' })
    expect(again.fix!.bug!.id).toBe(bug.id)
    const comments = (await w.t.admin`select body from test_comments where target_type = 'test_bug' and target_id = ${bug.id}`) as Array<{ body: string }>
    expect(comments).toHaveLength(1)
    expect(comments[0]!.body).toContain('rounded to even')
    await setBug(bug.id, { status: 'declined', declinedReason: 'Not now' })
    expect((await get(again.number)).point.fix!.stage).toBe('declined')
    expect((await markOf(f))?.stage).toBe('declined')
    // a declined bug is no reason for a second one: the point is opened again to decide anew
    expect((await get(again.number)).point.fix!.bug!.id).toBe(bug.id)
    const third = await decided(await decided((await get(again.number)).point, { outcome: 'reopened' }), { outcome: 'fix' })
    expect(third.fix!.bug!.id).not.toBe(bug.id)
    // kept after all: the rule is not to be fixed any more, whatever becomes of the bug
    const kept = await decided(await decided(third, { outcome: 'reopened' }), { outcome: 'keep' })
    expect([kept.verdict, kept.fix, await sourcesOf(f.id)]).toEqual(['keep', null, [[REF, 'statement', TODAY, `OP-${kept.number}`]]])
  })

  test('a deleted bug: the decision stands without one, and another one can be filed, once', async () => {
    const f = await aFeature()
    const p = await decided(await raised(f), { outcome: 'fix' })
    expect(answer(await w.call(P.owner, 'DELETE', `${org()}/test-bugs/${p.fix!.bug!.id}`))[0]).toBeLessThan(300)
    const without = (await get(p.number)).point
    expect(without).toMatchObject({ state: 'decided', verdict: 'fix', fix: { stage: 'no_bug', bug: null } })
    expect(await markOf(f)).toMatchObject({ verdict: 'fix', stage: 'no_bug', bug: null, right: RIGHT })
    for (const [who, code] of [[P.viewer, 403], [P.expert, 403], [P.stranger, 404], [null, 401]] as const) expect((await fileBug(who, without)).status).toBe(code)
    const both = await Promise.all([fileBug(P.editor, without), fileBug(P.second, without)])
    expect(both.map((r) => r.status).toSorted()).toEqual([201, 409])
    const now = (await get(p.number)).point
    expect(now.fix).toMatchObject({ stage: 'bug', bug: { status: 'unresolved' } })
    // there already: the same answer, no second one
    expect(OpenPointDetail.parse((await fileBug(P.editor, now)).body).point.fix!.bug!.id).toBe(now.fix!.bug!.id)
    expect((await w.t.admin`select 1 from test_bugs where source_ref = ${`open-point:OP-${p.number}`}`) as unknown[]).toHaveLength(2)
  })

  test('with bugs switched off the decision stands, and the bug is filed once they are back', async () => {
    const f = await aFeature()
    const p = await decided(await raised(f), { outcome: 'fix' }, P.editor, noBugs)
    expect(p.fix).toEqual({ stage: 'no_bug', bug: null })
    expect(reason(await fileBug(P.editor, p, noBugs))).toEqual([403, 'specs.tests'])
    expect(OpenPointDetail.parse((await fileBug(P.editor, p)).body).point.fix!.stage).toBe('bug')
    // only of a rule that is to be fixed
    const kept = await decided(await raised(await aFeature()), { outcome: 'keep' })
    expect(answer(await fileBug(P.editor, kept))).toEqual([400, 'validation_failed'])
  })
})

describe('unknown', () => {
  test('stays open with an owner and a date, and tells the owner; it can be decided later', async () => {
    const f = await aFeature()
    const p = await raised(f)
    const missing = async (body: Record<string, unknown>) => answer(await decide(P.editor, p, { outcome: 'unknown', ...body }))
    expect(await missing({ ownerId: P.second.userId })).toEqual([400, 'validation_failed'])
    expect(await missing({ dueOn: day(4) })).toEqual([400, 'validation_failed'])
    expect(await missing({ ownerId: P.outsider.userId, dueOn: day(4) })).toEqual([400, 'validation_failed'])
    expect(await missing({ ownerId: P.second.userId, dueOn: day(-3) })).toEqual([400, 'validation_failed'])
    const open = await decided(p, { outcome: 'unknown', ownerId: P.second.userId, dueOn: day(4), reason: SECRET.reason })
    expect(open).toMatchObject({ state: 'open', verdict: 'unknown', ownerId: P.second.userId, dueOn: day(4), decision: null })
    expect(await markOf(f)).toMatchObject({ point: p.number, verdict: 'unknown', reason: null, stage: null })
    expect(await sourcesOf(f.id)).toEqual([[REF, 'open_point', null, `OP-${p.number} Up or down?`]])
    const told = (await w.t.admin`select user_id::text as "to" from notifications where type = 'specs.open_point.assigned' and payload ->> 'pointKey' = ${`OP-${p.number}`}`) as Array<{ to: string }>
    expect(told.map((t) => t.to)).toEqual([P.second.userId])
    expect((await get(p.number)).history.at(-1)).toMatchObject({ event: 'unknown', reason: SECRET.reason, personId: P.second.userId, dueOn: day(4) })
    const done = await decided(open, { outcome: 'keep' })
    expect([done.verdict, done.state]).toEqual(['keep', 'decided'])
  })
})

// ── not twice ───────────────────────────────────────────────────────────────

describe('a later run', () => {
  test('raises nothing for a rule that waits or is decided, and raises it again after its lines of code changed', async () => {
    const f = await aFeature()
    const first = await proposed(f)
    expect(first).toMatchObject({ result: 'proposed', state: 'proposed' })
    // what an agent proposed says nothing beside the rule before a person took it over
    expect(await markOf(f)).toBeNull()
    const point = (await get(first.number)).point
    expect(point).toMatchObject({ source: 'agent', kind: 'behaviour', rule: { ref: REF }, links: [{ kind: 'place', anchor: REF }] })
    expect(await proposed(f)).toEqual({ result: 'exists', number: first.number, state: 'proposed' })
    const kept = await decided(point, { outcome: 'keep' })
    // by the rule's id or by its words, with another source against it: the same rule
    for (const rule of [REF, 'req-prc-001', TODAY, `${REF}: ${TODAY}`]) expect(await proposed(f, { rule: { documentId: f.id, rule }, sides: [{ documentId: f.id, quote: 'A price has two decimals.' }] })).toEqual({ result: 'exists', number: first.number, state: 'decided' })
    // the lines moved, and the rule got other words: nothing the code does changed
    await push(f.code!, 'return Math.floor(cents)', [90, 94])
    await write(f.id, FEATURE(`${REF}: The wombat amounts are always rounded down.`, RULES[1]))
    await until(() => textOf(f.id), (t) => t.includes('always'))
    expect(await proposed(f)).toMatchObject({ result: 'exists', number: first.number })
    await push(f.code!, 'return Math.round(cents)')
    const second = await proposed(f)
    expect(second).toMatchObject({ result: 'proposed', state: 'proposed' })
    expect(second.number).not.toBe(first.number)
    // the first decision still says what was decided, and that the code changed since
    expect((await get(kept.number)).point.rule!.changed).toBe(true)
  })

  test('the same after a dismissal, a fix, lines that are gone and lines named anew; a person may raise it all the same', async () => {
    const f = await aFeature()
    const p = await decided(await raised(f), { outcome: 'dismissed' })
    expect(await markOf(f)).toBeNull()
    expect(await proposed(f)).toMatchObject({ result: 'exists', state: 'dismissed' })
    const res = await create(P.editor, { ruleId: f.rules.get(REF) })
    expect([res.status, res.body.error.code, res.body.error.details]).toEqual([409, 'open_point_exists', { number: p.number, state: 'dismissed' }])
    const mine = await raised(f, { evenIfThere: true })
    const fixed = await decided(mine, { outcome: 'fix' })
    expect(await proposed(f)).toMatchObject({ result: 'exists', number: fixed.number, state: 'decided' })
    // one more piece of code for the same rule changes nothing that was decided about
    await lines(f.id, REF, TODAY, 'const cents = price * 100')
    expect(await proposed(f)).toMatchObject({ result: 'exists' })
    await w.t.admin`update requirement_source_code set state = 'gone', changed_at = now() where source_id = ${f.code}`
    expect(await proposed(f)).toMatchObject({ result: 'proposed' })
  })

  test('a rule without lines of code: its words count', async () => {
    const f = await aFeature({ code: false })
    await decided(await raised(f), { outcome: 'keep' })
    expect(await proposed(f)).toMatchObject({ result: 'exists' })
    // lines that somebody names now are no change
    await lines(f.id, REF, TODAY, 'return Math.floor(cents)')
    expect(await proposed(f)).toMatchObject({ result: 'exists' })
    await write(f.id, FEATURE(`${REF}: The wombat amounts are cut off.`, RULES[1]))
    await until(() => textOf(f.id), (t) => t.includes('cut off'))
    expect(await proposed(f)).toMatchObject({ result: 'proposed' })
  })

  test('two runs at once raise one; a rule that is not there, or there twice, is refused', async () => {
    const f = await aFeature()
    const both = await Promise.all([proposed(f), proposed(f)])
    expect(both.map((b) => b.result).toSorted()).toEqual(['exists', 'proposed'])
    const problem = async (rule: { documentId: string; rule: string }) => proposed(f, { rule }).then(() => 'none', (err: unknown) => (err instanceof RuleRefused ? err.problem : String(err)))
    expect(await problem({ documentId: f.id, rule: 'REQ-PRC-999' })).toBe('not_found')
    expect(await problem({ documentId: crypto.randomUUID(), rule: REF })).toBe('not_a_feature')
    const twice = await aFeature({ rules: ['Said twice.', 'Said twice.'] })
    expect(await problem({ documentId: twice.id, rule: 'Said twice.' })).toBe('repeated')
  })
})

// ── a rule whose words are ahead of its code ────────────────────────────────

describe('a rule that was given other words before its code was changed', () => {
  const RIGHT_RULES = [`${REF}: ${RIGHT}`, ...RULES.slice(1)]

  test('its words can be right as they are: the bug does not call them what the product does, and the mark goes when the code has changed, not before', async () => {
    const f = await aFeature()
    await write(f.id, FEATURE(...RIGHT_RULES))
    const p = await raised(f)
    expect(p.rule!.evidence.map((e) => e.earlier)).toEqual([true])
    for (const right of ['', '**']) expect(answer(await decide(P.editor, p, { outcome: 'fix', rule: RIGHT, right }))).toEqual([400, 'validation_failed'])
    const done = await decided(p, { outcome: 'fix', rule: RIGHT, right: RIGHT })
    expect([done.fix!.stage, done.decision!.decision]).toEqual(['bug', RIGHT])
    const bug = await bugOf(done.fix!.bug!.id)
    expect(bug.description).not.toContain('What the product does today')
    expect(bug.description).toContain('nothing shows that the code does what they say')
    expect(bug.description).toContain(`## What is right\n\n${RIGHT}`)
    expect(bug.description).toContain('src/price/round.ts')
    expect(await markOf(f)).toMatchObject({ verdict: 'fix', stage: 'bug', right: RIGHT, bug: done.fix!.bug!.number })
    await setBug(done.fix!.bug!.id, { status: 'resolved' })
    expect((await markOf(f))?.stage).toBe('code')
    expect(reason(await wording(P.editor, p))).toEqual([409, 'code_unchanged'])
    await push(f.code!, 'return Math.ceil(cents)')
    expect(await markOf(f)).toBeNull()
    expect((await get(p.number)).point.fix!.stage).toBe('done')
  })

  test('written into the text while the bug is open or was declined: that is still said beside the rule', async () => {
    const f = await aFeature()
    const p = await decided(await raised(f), { outcome: 'fix' })
    await write(f.id, FEATURE(...RIGHT_RULES))
    expect((await markOf(f))?.stage).toBe('bug')
    expect((await get(p.number)).point.fix!.stage).toBe('bug')
    await setBug(p.fix!.bug!.id, { status: 'declined', declinedReason: 'Not now' })
    expect((await markOf(f))?.stage).toBe('declined')
    await setBug(p.fix!.bug!.id, { status: 'resolved' })
    expect(await markOf(f)).toBeNull()
  })

  test('one that was to stay and has other words now did not stay: list and point say so, and the agent is not asked again about the same lines', async () => {
    const f = await aFeature()
    const p = await decided(await raised(f), { outcome: 'keep' })
    expect((await markOf(f))?.changed).toBe(false)
    expect((await get(p.number)).point.rule!.changed).toBe(false)
    await write(f.id, FEATURE(...RIGHT_RULES))
    expect((await markOf(f))?.changed).toBe(true)
    expect((await get(p.number)).point.rule).toMatchObject({ changed: true, text: TODAY, now: RIGHT })
    // back to the words that were to stay: it holds again
    await write(f.id, FEATURE(...RULES))
    expect((await markOf(f))?.changed).toBe(false)
  })
})

describe('a rule that the code does not do today (QAL-2)', () => {
  let repository = ''
  let numbers = 0
  /** A difference between the first rule of a feature and its lines of code. */
  async function difference(f: Feature, state: 'open' | 'code_wrong', does = 'rounds up'): Promise<number> {
    if (!repository) {
      const [installation, id] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      await w.t.admin`
        insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
        values (${installation}, ${A}, 'github', '4242', 'octo', 'organization', 'selected', '{}'::jsonb, ${P.owner.userId}, now(), now())`
      await w.t.admin`
        insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
        values (${id}, ${A}, ${installation}, 'github', '64000', 'octo/shop', 'main', true, 'https://github.example/octo/shop', 'https://github.example/octo/shop.git', now())`
      repository = id
    }
    const id = Bun.randomUUIDv7()
    const now = new Date(w.clock.now)
    await w.t.admin`
      insert into drift_differences (id, org_id, project_id, number, question, state, before_merge, sides, since, decided_at, created_at, updated_at)
      values (${id}, ${A}, ${project.id}, ${++numbers}, 'Up or down?', ${state}, false, '{requirement,code}', ${now}, ${state === 'code_wrong' ? now : null}, ${now}, ${now})`
    await w.t.admin`insert into drift_difference_places (org_id, project_id, difference_id, position, kind, document_id, anchor, says, value) values (${A}, ${project.id}, ${id}, 1, 'requirement', ${f.id}, ${REF}, 'rounded down', 'rounds down')`
    await w.t.admin`insert into drift_difference_places (org_id, project_id, difference_id, position, kind, repository_id, commit_sha, path, line_from, line_to, says, value) values (${A}, ${project.id}, ${id}, 2, 'code', ${repository}, ${'c'.repeat(40)}, 'src/price/round.ts', 13, 17, ${does}, ${does})`
    return numbers
  }
  const rowOf = async (number: number, who = P.viewer) => OpenPointList.parse((await w.call(who, 'GET', `${base()}?state=all&kind=behaviour`)).body).items.find((p) => p.number === number)!

  test('the point says so on its page and in the list, with the number of the difference; one that the code does says nothing', async () => {
    const f = await aFeature()
    const p = await raised(f)
    expect(p.rule).not.toHaveProperty('codeToday')
    const number = await difference(f, 'open')
    const expected = [{ why: 'undecided', does: 'rounds up', right: null, differences: [number], openPoint: null, at: null, work: [] }]
    expect((await get(p.number)).point.rule!.codeToday).toEqual(expected as never)
    expect((await rowOf(p.number)).rule!.codeToday).toEqual(expected as never)
    // another rule of the same feature has nothing of it
    const other = await raised(f, { ruleId: f.rules.get('REQ-PRC-002') })
    expect(other.rule).not.toHaveProperty('codeToday')
    // it was settled
    await w.t.admin`update drift_differences set state = 'gone', ended_why = 'agree', ended_at = now() where org_id = ${A} and project_id = ${project.id} and number = ${number}`
    expect((await get(p.number)).point.rule).not.toHaveProperty('codeToday')
  })

  test('the rule can be right as it stands: "the code is wrong" takes its own words, and the bug says what the code does instead', async () => {
    const f = await aFeature()
    const p = await raised(f)
    // as long as nothing speaks against it, its own words are no answer
    expect(answer(await decide(P.editor, p, { outcome: 'fix', right: TODAY }))).toEqual([400, 'validation_failed'])
    const number = await difference(f, 'code_wrong')
    const done = await decided(p, { outcome: 'fix', right: TODAY })
    expect([done.fix!.stage, done.decision!.decision]).toEqual(['bug', TODAY])
    const bug = await bugOf(done.fix!.bug!.id)
    expect(bug.description).toStartWith('Decided in [OP-')
    expect(bug.description).toContain('the code does not do what a rule of the feature')
    for (const wrong of ['What the product does today', 'is not as it should be']) expect(bug.description).not.toContain(wrong)
    expect(bug.description).toContain(`## Which rule\n\n${REF}: ${TODAY}\n\nThe code does something else today: “rounds up”. A person decided that the code is wrong (difference ${number} on the page “Code and documents”).`)
    expect(bug.description).toContain(`## What is right\n\n${TODAY}`)
    // the point and the difference said it both, once
    expect((await get(p.number)).point.rule!.codeToday).toEqual([{ why: 'code_is_wrong', does: 'rounds up', right: null, differences: [number], openPoint: p.number, at: expect.any(String), work: [{ key: bug.key, title: expect.any(String), isBug: true }] }] as never)
    // the rule stands as it is until the code is another one
    expect(await textOf(f.id)).toContain(TODAY)
    await setBug(done.fix!.bug!.id, { status: 'resolved' })
    expect((await markOf(f))?.stage).toBe('code')
    await push(f.code!, 'return Math.trunc(cents)')
    expect(await markOf(f)).toBeNull()
  })

  test('while the project has a guest: they read that the code does something else, not what nor where, and so does the bug', async () => {
    const f = await aFeature()
    const p = await raised(f)
    const number = await difference(f, 'code_wrong')
    const guest = await w.signIn(uniqueEmail('today', 'customer.test'))
    const { guestId } = await guestRows(w.t.admin, { orgId: A, projectId: project.id, by: P.owner.userId, userId: guest.userId, email: guest.email, role: 'commenter', now: w.clock.now })
    const { point } = await get(p.number, guest)
    expect(point).toMatchObject({ hidesCode: true, rule: { evidence: [], codeToday: [{ why: 'code_is_wrong', does: null, differences: [number] }] } })
    expect((await get(p.number)).point.rule!.codeToday).toMatchObject([{ does: 'rounds up' }])
    const bug = await bugOf((await decided(p, { outcome: 'fix', right: TODAY })).fix!.bug!.id)
    expect(bug.description).toContain('The code does something else today.')
    expect(bug.description).toContain(`The place in the code is at [${p.key}](`)
    for (const code of ['rounds up', 'octo/shop', 'src/']) expect(bug.description).not.toContain(code)
    // a check that read the code asks: a side says what it found, and to members where
    const [found, where] = ['A check against the code on 2026-12-23 says: “It rounds down.”', '(src/fees.ts:16, commit d1a8e5ad860b)']
    const asked = await raised(await aFeature(), { sides: [said(`${found} ${where}`)] })
    expect((await get(asked.number)).point.sides[0]!.says).toBe(`${found} ${where}`)
    expect((await get(asked.number, guest)).point.sides[0]).toMatchObject({ readable: true, says: found })
    expect(JSON.stringify((await w.call(guest, 'GET', `${base()}?limit=100`)).body)).not.toContain('src/')
    await w.t.admin`delete from org_guest_grants where guest_id = ${guestId}`
    await w.t.admin`delete from org_guests where id = ${guestId}`
  })

  test('lines that a push changed, which nobody compared: its own words are an answer too', async () => {
    const f = await aFeature()
    const p = await raised(f)
    await push(f.code!, 'return Math.ceil(cents)')
    expect((await get(p.number)).point.rule!.codeToday).toEqual([{ why: 'changed', does: null, right: null, differences: [], openPoint: null, at: expect.any(String), work: [] }] as never)
    const done = await decided(p, { outcome: 'fix', right: TODAY })
    expect((await bugOf(done.fix!.bug!.id)).description).toContain('Its lines of code were changed on')
  })

  test('of a rule that says what the code does and was called wrong the point does not say that the code does something else', async () => {
    const f = await aFeature()
    const p = await decided(await raised(f), { outcome: 'fix' })
    expect(p.rule!.codeToday).toEqual([{ why: 'code_is_wrong', does: null, right: RIGHT, differences: [], openPoint: p.number, at: expect.any(String), work: [{ key: p.fix!.bug!.key, title: expect.any(String), isBug: true }] }] as never)
    expect((await bugOf(p.fix!.bug!.id)).description).toContain('## What the product does today')
  })

  test('where the organisation shows code only to who may open its repository, the point says that the code does something else, and not what', async () => {
    const f = await aFeature()
    const p = await raised(f)
    const number = await difference(f, 'code_wrong')
    await w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access, updated_by, updated_at) values (${A}, true, ${P.owner.userId}, now()) on conflict (org_id) do update set agent_reads_person_access = true`
    try {
      expect((await get(p.number)).point.rule!.codeToday).toMatchObject([{ why: 'code_is_wrong', does: null, differences: [number] }])
      const done = await decided(p, { outcome: 'fix', right: TODAY })
      const { description } = await bugOf(done.fix!.bug!.id)
      expect(description).toContain('The code does something else today. A person decided')
      expect(description).not.toContain('rounds up')
    } finally {
      await w.t.admin`update org_git_settings set agent_reads_person_access = false where org_id = ${A}`
    }
  })
})

// ── the new wording ─────────────────────────────────────────────────────────

describe('once the bug is resolved', () => {
  test('and the code changed, the mark leads to a suggestion of the rule’s new words; accepted, the rule says what is right, with the decision as its source, and the mark is gone', async () => {
    const f = await aFeature()
    const p = await decided(await raised(f), { outcome: 'fix' })
    const bug = p.fix!.bug!.id
    expect(reason(await wording(P.editor, p))).toEqual([409, 'bug_open'])
    await setBug(bug, { status: 'resolved' })
    expect((await markOf(f))?.stage).toBe('code')
    expect(reason(await wording(P.editor, p))).toEqual([409, 'code_unchanged'])
    await push(f.code!, 'return Math.ceil(cents)')
    expect((await markOf(f))?.stage).toBe('wording')
    for (const [who, code] of [[P.viewer, 403], [P.stranger, 404], [P.outsider, 404], [null, 401]] as const) expect((await wording(who, p)).status).toBe(code)
    // a Commenter may suggest
    const made = SuggestedWording.parse((await wording(P.expert, p)).body)
    expect([made.documentId, made.point.point.fix!.stage, made.point.history.at(-1)!.event]).toEqual([f.id, 'suggested', 'wording'])
    expect(await textOf(f.id)).toContain(TODAY)
    expect((await markOf(f))?.stage).toBe('suggested')
    // pressed again: the same one
    expect(SuggestedWording.parse((await wording(P.editor, p)).body).suggestionId).toBe(made.suggestionId)
    const [s] = (await w.t.admin`select before_text as before, after_text as after, author_user_id::text as author from spec_suggestions where id = ${made.suggestionId}`) as Array<{ before: string; after: string; author: string }>
    expect(s).toEqual({ before: 'down.', after: 'up.', author: P.expert.userId })
    // rejected: it can be suggested anew
    await accept(made.suggestionId, 'reject')
    expect((await markOf(f))?.stage).toBe('wording')
    const second = SuggestedWording.parse((await wording(P.editor, p)).body)
    await accept(second.suggestionId)
    await until(() => textOf(f.id), (t) => t.includes(`${REF}: ${RIGHT}`))
    expect(await markOf(f)).toBeNull()
    expect((await until(() => get(p.number), (d) => d.point.fix?.stage === 'done')).point.rule).toMatchObject({ text: TODAY, now: RIGHT })
    expect(await until(() => sourcesOf(f.id), (s) => s.length === 1)).toEqual([[REF, 'statement', RIGHT, `OP-${p.number}`]])
    expect(answer(await wording(P.editor, p))).toEqual([409, 'conflict'])
  })

  test('two presses at once leave one suggestion; other words in the way are said', async () => {
    const f = await aFeature()
    const p = await decided(await raised(f), { outcome: 'fix' })
    await setBug(p.fix!.bug!.id, { status: 'resolved' })
    await push(f.code!, 'return Math.ceil(cents)')
    const both = await Promise.all([wording(P.editor, p), wording(P.second, p)])
    const pending = (await w.t.admin`select id::text as id from spec_suggestions where document_id = ${f.id} and status = 'pending'`) as Array<{ id: string }>
    expect(pending).toHaveLength(1)
    for (const r of both) if (r.status === 201) expect(r.body.suggestionId).toBe(pending[0]!.id)
    expect(both.some((r) => r.status === 201)).toBe(true)
    // somebody else suggests other words for the same place
    const g = await aFeature()
    const q = await decided(await raised(g), { outcome: 'fix' })
    await setBug(q.fix!.bug!.id, { status: 'resolved' })
    await push(g.code!, 'return Math.ceil(cents)')
    const other = await w.call(P.second, 'POST', `${org()}/documents/${g.id}/suggestions`, { kind: 'replace', anchor: { quote: { exact: 'rounded down', prefix: 'are ', suffix: '.' } }, text: 'left as they are' })
    expect([other.status, other.body?.error?.code ?? null]).toEqual([201, null])
    expect(reason(await wording(P.editor, q))).toEqual([409, 'overlap'])
    expect((await markOf(g))?.stage).toBe('wording')
  })

  test('without a bug the changed code is enough; a person who writes the right words themselves ends it too', async () => {
    const f = await aFeature()
    const p = await decided(await raised(f), { outcome: 'fix' }, P.editor, noBugs)
    expect(reason(await wording(P.editor, p))).toEqual([409, 'bug_open'])
    await push(f.code!, 'return Math.ceil(cents)')
    expect((await get(p.number)).point.fix!.stage).toBe('wording')
    await write(f.id, FEATURE(`${REF}: ${RIGHT}`, RULES[1]))
    await until(() => textOf(f.id), (t) => t.includes(RIGHT))
    expect([await markOf(f), (await get(p.number)).point.fix!.stage]).toEqual([null, 'done'])
  })
})

// ── the expert's answer ─────────────────────────────────────────────────────

describe('an expert who says that the code is wrong', () => {
  const checks = () => `${org()}/spec-projects/${project.id}/rule-checks`
  async function asked(f: Feature): Promise<{ id: string; text: string }> {
    const res = await w.call(P.editor, 'POST', checks(), { areas: [{ documentId: f.id, personIds: [P.expert.userId] }] })
    expect(answer(res)).toEqual([200, null])
    const queue = MyRuleChecks.parse((await w.call(P.expert, 'GET', `${checks()}/mine?limit=100`)).body)
    const check = queue.items.find((i) => i.feature.id === f.id && i.rule.ref === REF)!
    return { id: check.id, text: check.rule.text }
  }
  const say = async (id: string, body: Record<string, unknown>, via: Pick<WorldApp, 'call'> = w) => {
    const res = await via.call(P.expert, 'PUT', `${checks()}/${id}/answer`, { text: TODAY, ...body })
    expect([res.status, res.body?.error ?? null]).toEqual([200, null])
    return AnsweredRuleCheck.parse(res.body)
  }
  const pending = async (f: Feature) => ((await w.t.admin`select 1 from spec_suggestions where document_id = ${f.id} and status = 'pending'`) as unknown[]).length

  test('raises a point with their words on the other side for the sender, and corrects nothing in the document', async () => {
    const f = await aFeature()
    const check = await asked(f)
    const out = await say(check.id, { answer: 'wrong', right: RIGHT, codeWrong: true })
    expect([out.notSuggested, out.check.suggestion, out.check.answer?.state, await pending(f)]).toEqual(['code_wrong', null, 'corrected', 0])
    const p = (await get(out.check.openPoint!)).point
    expect(p).toMatchObject({ kind: 'behaviour', state: 'open', ownerId: P.editor.userId, createdBy: P.expert.userId, title: `Is the code wrong here? ${REF}`, rule: { ref: REF, now: TODAY } })
    expect(p.sides.map((s) => [s.kind, s.says])).toEqual([['statement', RIGHT]])
    // the same answer again changes nothing; another one tells the point
    await say(check.id, { answer: 'wrong', right: RIGHT, codeWrong: true })
    expect((await get(p.number)).history.map((e) => e.event)).toEqual(['created', 'assigned'])
    const other = await say(check.id, { answer: 'wrong', right: 'The wombat amounts are rounded to even.', codeWrong: true })
    expect(other.check.openPoint).toBe(p.number)
    const right = await say(check.id, { answer: 'right' })
    expect([right.check.openPoint, right.confirmed]).toEqual([null, true])
    expect((await get(p.number)).history.filter((e) => e.event === 'comment').map((e) => e.body)).toEqual(['The code does it wrong. This is right: The wombat amounts are rounded to even.', 'I changed my answer. The rule is right as it is.'])
    // fixed: the words become the text with the expert's name
    const done = await decided((await get(p.number)).point, { outcome: 'fix' })
    expect(done.fix!.bug).not.toBeNull()
  })

  test('without "the code is wrong too" the document is corrected as before, and so it is while the switch is off', async () => {
    const f = await aFeature()
    const plain = await say((await asked(f)).id, { answer: 'wrong', right: RIGHT, codeWrong: false })
    expect([plain.notSuggested, plain.check.suggestion?.status, plain.check.openPoint, await pending(f)]).toEqual([null, 'pending', null, 1])
    const g = await aFeature()
    const off = await say((await asked(g)).id, { answer: 'wrong', right: RIGHT, codeWrong: true }, noDecisions)
    expect([off.notSuggested, off.check.suggestion?.status, off.check.openPoint]).toEqual([null, 'pending', null])
  })
})

// ── the switch ──────────────────────────────────────────────────────────────

// ── at the same moment as somebody else ─────────────────────────────────────

describe('whoever writes the page of the rule at the same moment', () => {
  /** The rules of the page are read anew with the next change that needs them. */
  const unread = (f: Feature) => w.t.admin`update spec_documents set rules_revision = null where id = ${f.id}`

  test('and then gives a point its number, as an expert’s answer does, does not wait for whoever names a rule', async () => {
    const f = await aFeature()
    const res = await whileHeld(w, f.id, () => create(P.editor, { ruleId: f.rules.get(REF) }), (theirs) => theirs`select pg_advisory_xact_lock(hashtextextended(${`open_points:${project.id}`}, 0))`)
    expect(answer(res)).toEqual([201, null])
  })

  test('and then writes the rule’s new words into its point does not wait for whoever decides it', async () => {
    const f = await aFeature()
    const p = await raised(f)
    await unread(f)
    const res = await whileHeld(w, f.id, () => decide(P.editor, p, { outcome: 'keep', reason: 'As it is' }), (theirs) => theirs`update open_points set rule_text = rule_text where id = ${p.id}`)
    expect(answer(res)).toEqual([200, null])
  })

  test('does not wait for whoever links the point to the page either', async () => {
    const [f, other] = [await aFeature(), await aFeature()]
    const p = await raised(f)
    const res = await whileHeld(w, other.id, () => w.call(P.editor, 'POST', `${base()}/${p.number}/links`, { documentId: other.id, anchor: REF }), (theirs) => theirs`update open_points set rule_text = rule_text where id = ${p.id}`)
    expect([res.status, res.body.links?.length ?? res.body.point?.links.length]).toEqual([200, 2])
  })

  /** Somebody has the project and goes on to the page of the point, as they do who add or take back a page. */
  const whileInProject = <T>(f: Feature, mine: () => Promise<T>, has?: (theirs: TransactionSQL) => Promise<unknown>): Promise<T> =>
    oneAfterTheOther(
      w,
      has ?? ((theirs) => theirs`select 1 from spec_projects where id = ${project.id} for no key update`),
      mine,
      (theirs) => theirs`select 1 from spec_documents where id = ${f.id} for no key update`,
    )

  test('as a release that is frozen does, does not wait for whoever writes the decision to the log', async () => {
    const f = await aFeature()
    const p = await decided(await raised(f), { outcome: 'keep', reason: 'As it is' })
    const res = await whileInProject(
      f,
      () => w.call(P.editor, 'POST', `${base()}/${p.number}/decision-log`, { updatedAt: p.updatedAt }),
      (theirs) => theirs`select pg_advisory_xact_lock(hashtextextended(${`specs.freeze:${project.id}`}, 0))`,
    )
    expect(answer(res)).toEqual([201, null])
    expect(OpenPointDetail.parse(res.body).log).not.toBeNull()
  })

  test('nor for whoever asks for a test of what is kept', async () => {
    const f = await aFeature()
    const p = await decided(await raised(f), { outcome: 'keep', reason: 'As it is' })
    const res = await whileInProject(f, () => w.call(P.editor, 'POST', `${base()}/${p.number}/test`, { updatedAt: p.updatedAt }))
    expect(answer(res)).toEqual([201, null])
    expect(OpenPointDetail.parse(res.body).point.test).not.toBeNull()
  })

  test('what only names a point does not keep a decision waiting', async () => {
    const f = await aFeature()
    const p = await raised(f)
    await w.t.admin.begin(async (theirs) => {
      await theirs`select 1 from open_points where id = ${p.id} for key share`
      const sent = decide(P.editor, p, { outcome: 'keep', reason: 'As it is' })
      expect(await answeredOrWaiting(w, sent)).toBe('answered')
      expect(answer(await sent)).toEqual([200, null])
    })
  })
})

test('while the switch is off nothing is raised or decided and there are no marks; the points stay and can be dismissed', async () => {
  const f = await aFeature()
  const p = await raised(f)
  const g = await aFeature()
  expect(reason(await create(P.editor, { ruleId: g.rules.get(REF) }, noDecisions))).toEqual([403, 'specs.rule_decisions'])
  for (const body of [{ outcome: 'keep' }, { outcome: 'fix' }, { outcome: 'unknown', ownerId: P.editor.userId, dueOn: day(3) }]) expect(reason(await decide(P.editor, p, body, noDecisions))).toEqual([403, 'specs.rule_decisions'])
  expect(reason(await fileBug(P.editor, p, noDecisions))).toEqual([403, 'specs.rule_decisions'])
  expect(reason(await wording(P.editor, p, noDecisions))).toEqual([403, 'specs.rule_decisions'])
  expect((await rulesOf(f.id, P.viewer, noDecisions)).every((r) => r.decision === null)).toBe(true)
  expect((await noDecisions.call(P.viewer, 'GET', `${base()}/${p.number}`)).status).toBe(200)
  expect((await decided(p, { outcome: 'dismissed' }, P.editor, noDecisions)).state).toBe('dismissed')
})
