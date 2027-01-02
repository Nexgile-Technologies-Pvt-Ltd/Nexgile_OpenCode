/**
 * RUL-3 on PostgreSQL and SPC-02's co-editing service: rules sent to the people who know them, and their answers.
 *
 * - sending: 400 rules to six people by area, each of whom sees only theirs; the same again; who may, to whom, how many;
 *   one notification for a person and a send, without a rule's words;
 * - the queue: its order, a rule's neighbours, what changed while it waited;
 * - answers: right confirms with name and date, answering again changes it and keeps the first, one person's check is
 *   nobody else's, other words are not answered;
 * - corrections: a suggestion on the right line with the words that differ, accepted, rejected, taken back, repeated, in
 *   the way of another one, with rules without an id and with the same words twice;
 * - two confirmations, two people who disagree (an open point), a rule nobody can answer;
 * - passing on, by the person who was asked and by the sender; a person who left;
 * - reminders after 5 and 10 working days, the kill switch, rights.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  AnsweredRuleCheck,
  CheckedRuleList,
  ConfirmedRule,
  FeatureRuleList,
  MyRuleChecks,
  OpenPointDetail,
  OpenPointList,
  PassedOnRuleChecks,
  RULE_CHECK_LIMITS,
  RuleCheckAreas,
  ProjectHome,
  RuleCheckProgress,
  SentRuleChecks,
} from '@nexgile/platform-client'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, removeMember, type SpecsContext } from '../../store.ts'
import { wordingKey } from '../../rule-certainty.ts'
import { startSuggestions, suggestionsEnv } from '../../suggestions.ts'
import { forgetNameInPoints } from '../privacy.ts'
import { remindRuleChecks, sentBefore } from '../reminders.ts'
import { ruleChecksEnv, startRuleChecks } from '../service.ts'
import { indexOpenPoint } from '../../search/indexer.ts'

setDefaultTimeout(60_000)

type Who = 'owner' | 'editor' | 'anna' | 'ben' | 'cleo' | 'dora' | 'emil' | 'finn' | 'viewer' | 'stranger' | 'outsider'
let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let collab: CollabService
let sctx: SpecsContext
let stops: Array<() => void> = []
const on = { follow: true }
let A = ''
const P = {} as Record<Who, Person>
let n = 0
const org = (orgId = A) => `/api/v1/orgs/${orgId}`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'rch')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'anna', 'ben', 'cleo', 'dora', 'emil', 'finn', 'viewer', 'stranger'] as const) {
    P[who] = await w.signIn(`rch-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
    await w.t.admin`update users set display_name = ${NAMES[who] ?? who} where id = ${P[who].userId}`
  }
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.rule_checks', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { flags } })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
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
  stops = [startSuggestions(suggestionsEnv(w.deps)), startRuleChecks({ ...ruleChecksEnv(w.deps), now: () => w.clock.now, flagEnabled: () => on.follow })]
}, 120_000)

const NAMES: Partial<Record<Who, string>> = { anna: 'Anna Arndt', ben: 'Ben Beck', cleo: 'Cleo Conti', editor: 'Eve Editor' }
/** A word that every rule of the tests has: it is nowhere but in the documents, the checks, the suggestions and the open points. */
const SECRET = 'quokka'

afterAll(async () => {
  for (const stop of stops) stop()
  await collab?.close()
  const lines = w?.lines.join('\n') ?? ''
  const audits = JSON.stringify(await w.t.admin`select details from audit_events where action like 'specs.%'`)
  const told = JSON.stringify(await w.t.admin`select payload from notifications where type like 'specs.rule_checks.%'`)
  await w?.close()
  expect(told).toContain('projectKey')
  for (const place of [lines, audits, told]) expect(place).not.toContain(SECRET)
}, 60_000)

beforeEach(() => {
  // a fresh minute of rate limits for each test
  w.clock.now += 61_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

const person = (p: Person) => ({ userId: p.userId, source: 'person' as const })
const ROLES: Partial<Record<Who, 'editor' | 'commenter' | 'viewer'>> = { editor: 'editor', anna: 'commenter', ben: 'commenter', cleo: 'commenter', dora: 'commenter', emil: 'commenter', finn: 'commenter', viewer: 'viewer' }
interface World {
  id: string
  key: string
}
async function aProject(): Promise<World> {
  const key = `RC${++n}`
  const id = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, person(P.owner), { name: 'Checks', key, description: 'RUL-3', visibility: 'private' })
      for (const [who, role] of Object.entries(ROLES)) await putMember(tx, sctx, person(P.owner), project.id, P[who as Who].userId, role)
      return project.id
    },
    { userId: P.owner.userId },
  )
  return { id, key }
}

const FEATURE = (...rules: string[]) => `# Billing\n\n## Overview\n\nInvoices.\n\n## Requirements\n\n${rules.map((r) => `- ${r}`).join('\n')}\n`
const RULES = [`REQ-BIL-001: The ${SECRET} ships within 5 days.`, `REQ-BIL-002: The ${SECRET} pays at most 40 euros.`, `REQ-BIL-003: The ${SECRET} is told by email.`] as const
const words = (rule: string) => rule.replace(/^REQ-\w+-\d+: /, '')

async function write(documentId: string, markdown: string): Promise<void> {
  await applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'api'))
}
async function aFeature(project: World, markdown = FEATURE(...RULES), title = 'Billing'): Promise<string> {
  // a person makes at most 30 documents an hour
  const res = await w.call(n % 2 ? P.editor : P.owner, 'POST', `${org()}/spec-projects/${project.id}/documents`, { kind: 'feature', name: `feature-${++n}`, title })
  expect(res.status).toBe(201)
  await write(res.body.id, markdown)
  return res.body.id
}
const markdownOf = async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown
const base = (project: World) => `${org()}/spec-projects/${project.id}/rule-checks`
const answered = (res: { status: number; body: { error?: { code?: string; details?: unknown } } }) => [res.status, res.body?.error?.code ?? null]
const reasonOf = (res: { body: { error?: { details?: { reason?: string; limit?: string } } } }) => res.body.error?.details?.reason ?? res.body.error?.details?.limit

const send = (project: World, body: Record<string, unknown>, by = P.editor, via: Pick<WorldApp, 'call'> = w) => via.call(by, 'POST', base(project), body)
async function sent(project: World, body: Record<string, unknown>, by = P.editor): Promise<SentRuleChecks> {
  const res = await send(project, body, by)
  expect([res.status, res.body.error]).toEqual([200, undefined])
  return SentRuleChecks.parse(res.body)
}
const to = (documentId: string, ...people: Person[]) => ({ documentId, personIds: people.map((p) => p.userId) })
async function mine(project: World, who: Person, query = ''): Promise<MyRuleChecks> {
  const res = await w.call(who, 'GET', `${base(project)}/mine${query}`)
  expect([res.status, res.body.error]).toEqual([200, undefined])
  return MyRuleChecks.parse(res.body)
}
const put = (project: World, who: Person, id: string, body: Record<string, unknown>, via: Pick<WorldApp, 'call'> = w) => via.call(who, 'PUT', `${base(project)}/${id}/answer`, body)
async function say(project: World, who: Person, id: string, body: Record<string, unknown>): Promise<AnsweredRuleCheck> {
  const res = await put(project, who, id, body)
  expect([res.status, res.body.error]).toEqual([200, undefined])
  return AnsweredRuleCheck.parse(res.body)
}
/** Answers the check of the rule with these words, `text` as the person sees it. */
async function sayOf(project: World, who: Person, ref: string, body: Record<string, unknown>): Promise<AnsweredRuleCheck> {
  const all = [...(await mine(project, who, '?limit=100')).items, ...(await mine(project, who, '?show=answered&limit=100')).items]
  const check = all.find((i) => i.rule.ref === ref)!
  return say(project, who, check.id, body.answer === 'right' || body.answer === 'wrong' ? { text: check.rule.text, ...body } : body)
}
async function progress(project: World, by = P.editor, query = ''): Promise<RuleCheckProgress> {
  const res = await w.call(by, 'GET', `${base(project)}${query}`)
  expect(res.status).toBe(200)
  return RuleCheckProgress.parse(res.body)
}
async function rulesOf(project: World, query = '', by = P.editor): Promise<CheckedRuleList> {
  const res = await w.call(by, 'GET', `${base(project)}/rules${query}`)
  expect([res.status, res.body.error]).toEqual([200, undefined])
  return CheckedRuleList.parse(res.body)
}
const certainties = async (documentId: string) => {
  const res = await w.call(P.editor, 'GET', `${org()}/documents/${documentId}/rules`)
  expect(res.status).toBe(200)
  return FeatureRuleList.parse(res.body).items.filter((i) => !i.retired).map((i) => ({ ref: i.ref, text: i.text, state: i.certainty?.state, by: i.certainty?.confirmation?.current ? i.certainty.confirmation.byName : null, at: i.certainty?.confirmation?.at ?? null }))
}
const ruleIds = async (documentId: string) => new Map(FeatureRuleList.parse((await w.call(P.editor, 'GET', `${org()}/documents/${documentId}/rules`)).body).items.map((r) => [r.ref ?? r.text, r.id]))
const decide = (id: string, what: 'accept' | 'reject', by = P.editor) => w.call(by, 'POST', `${org()}/suggestions/${id}/${what}`, {})
async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  const end = Date.now() + 15_000
  for (;;) {
    const v = await read()
    if (ok(v)) return v
    if (Date.now() > end) throw new Error(`not in time: ${JSON.stringify(v)}`)
    await Bun.sleep(40)
  }
}
const suggestion = async (id: string) => ((await w.t.admin`select author_user_id as author, before_text as before, after_text as after, status, kind, source from spec_suggestions where id = ${id}`) as Array<{ author: string; before: string; after: string; status: string; kind: string; source: string }>)[0]!
const notified = async (project: World, type: 'sent' | 'reminder') => (await w.t.admin`select user_id as to, payload from notifications where type = ${`specs.rule_checks.${type}`} and payload ->> 'projectKey' = ${project.key} order by created_at, id`) as Array<{ to: string; payload: Record<string, unknown> }>
const verbs = async (project: World) => ((await w.t.admin`select action, details from audit_events where action like 'specs.rule_check.%' and details ->> 'project_id' = ${project.id} order by id`) as Array<{ action: string; details: Record<string, unknown> }>)

/** Two lines of code, or a conclusion, as what the rule with this id rests on. */
async function evidence(project: World, documentId: string, ref: string, text: string, kind: 'code' | 'conclusion'): Promise<string> {
  const id = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  const quote = kind === 'conclusion' ? 'Two places in the code suggest it.' : null
  await w.t.admin`
    insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, quote, quote_sha256, wording_key, source, created_at, activated_at)
    values (${id}, ${A}, ${project.id}, ${documentId}, ${ref}, ${text}, ${kind}, ${quote}, ${quote ? new Bun.CryptoHasher('sha256').update(quote).digest('hex') : null}, ${wordingKey(text)}, 'agent', ${now}, ${now})`
  if (kind === 'code') {
    await w.t.admin`
      insert into requirement_source_code (source_id, org_id, project_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
      values (${id}, ${A}, ${project.id}, 'octo/shop', 'src/a.ts', 1, 2, ${'a'.repeat(40)}, 'x', 'checked', ${now})`
  }
  return id
}

// ── sending ─────────────────────────────────────────────────────────────────

describe('sending rules', () => {
  test('400 rules to six people by area, in one request and well under a minute: each sees only theirs, and hears of them once', async () => {
    const project = await aProject()
    const people = [P.anna, P.ben, P.cleo, P.dora, P.emil, P.finn]
    const features: string[] = []
    for (let f = 0; f < 6; f++) features.push(await aFeature(project, FEATURE(...Array.from({ length: f < 4 ? 70 : 60 }, (_, i) => `REQ-F${f}X-${String(i + 1).padStart(3, '0')}: The ${SECRET} does thing ${i} of ${f}.`)), `Area ${f}`))
    const started = performance.now()
    const out = await sent(project, { areas: features.map((id, f) => to(id, people[f]!)) })
    expect(performance.now() - started).toBeLessThan(15_000)
    expect(out).toEqual({ rules: 400, sent: 400, there: 0, people: people.map((p, f) => ({ id: p.userId, sent: f < 4 ? 70 : 60 })) })
    for (const [f, p] of people.entries()) {
      const queue = await mine(project, p, '?limit=100')
      expect(queue.counts).toEqual({ waiting: f < 4 ? 70 : 60, answered: 0 })
      expect(queue.items.map((i) => i.feature.id).every((id) => id === features[f])).toBe(true)
      expect(queue.items.map((i) => i.rule.ref)).toEqual(Array.from({ length: f < 4 ? 70 : 60 }, (_, i) => `REQ-F${f}X-${String(i + 1).padStart(3, '0')}`))
    }
    // the sender has none of them
    expect((await mine(project, P.editor)).counts).toEqual({ waiting: 0, answered: 0 })
    const told = await notified(project, 'sent')
    expect(told.map((t) => [t.to, t.payload]).sort()).toEqual(people.map((p, f) => [p.userId, { projectId: project.id, projectKey: project.key, count: f < 4 ? 70 : 60, actorName: 'Eve Editor' }]).sort() as never)
    expect(await verbs(project)).toEqual([{ action: 'specs.rule_check.sent', details: { project_id: project.id, rules: 400, checks: 400, people: 6 } }])
    const now = await progress(project)
    expect([now.rules, now.confirmed, now.counts.waiting, now.people.length, now.areas.map((a) => a.rules)]).toEqual([400, 0, 400, 6, [70, 70, 70, 70, 60, 60]])
  })

  test('the same rules to the same person add nothing; other words since the answer ask again; more people add theirs', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    expect(await sent(project, { areas: [to(doc, P.anna)] })).toMatchObject({ rules: 3, sent: 3, there: 0 })
    expect(await sent(project, { areas: [to(doc, P.anna)] })).toEqual({ rules: 0, sent: 0, there: 3, people: [{ id: P.anna.userId, sent: 0 }] })
    // from somebody else too
    expect(await sent(project, { areas: [to(doc, P.anna, P.ben)] }, P.owner)).toMatchObject({ rules: 3, sent: 3, there: 3 })
    await sayOf(project, P.anna, 'REQ-BIL-001', { answer: 'unknown' })
    expect(await sent(project, { areas: [to(doc, P.anna)] })).toMatchObject({ sent: 0, there: 3 })
    expect((await notified(project, 'sent')).length).toBe(2)
    await write(doc, FEATURE(RULES[0].replace('5 days', '6 days'), RULES[1], RULES[2]))
    expect(await sent(project, { areas: [to(doc, P.anna)] })).toMatchObject({ rules: 1, sent: 1, there: 2 })
    // for Ben it waits already, whatever words it had when it was sent
    expect(await sent(project, { areas: [to(doc, P.ben)] })).toMatchObject({ rules: 0, sent: 0, there: 3 })
    const queue = await mine(project, P.anna)
    expect(queue.items.map((i) => [i.rule.ref, i.rule.text, i.changed])).toEqual([['REQ-BIL-001', `The ${SECRET} ships within 6 days.`, null], ['REQ-BIL-002', words(RULES[1]), null], ['REQ-BIL-003', words(RULES[2]), null]])
    // her first answer is in the history
    expect((await rulesOf(project, `?personId=${P.anna.userId}`)).items[0]!.checks.find((x) => x.person?.id === P.anna.userId)).toMatchObject({ state: 'waiting', answers: [{ state: 'unknown', wording: words(RULES[0]) }] })
  })

  test('by how far a rule can be relied on, or single ones; a confirmed rule is never sent', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    const ids = await ruleIds(doc)
    await evidence(project, doc, 'REQ-BIL-001', words(RULES[0]), 'conclusion')
    await evidence(project, doc, 'REQ-BIL-002', words(RULES[1]), 'code')
    const areas = RuleCheckAreas.parse((await w.call(P.editor, 'GET', `${base(project)}/areas`)).body)
    expect(areas.areas).toEqual([expect.objectContaining({ feature: expect.objectContaining({ id: doc, title: 'Billing' }), parentId: null, level: 1, waiting: 0, proposed: [] })])
    expect(areas.areas[0]!.counts).toMatchObject({ concluded: 1, read: 1, withoutEvidence: 1, confirmed: 0 })
    expect(areas.people.map((p) => p.id)).toContain(P.anna.userId)
    for (const who of [P.viewer, P.stranger, P.outsider]) expect(areas.people.map((p) => p.id)).not.toContain(who.userId)
    expect(await sent(project, { areas: [to(doc, P.anna)], states: ['concluded'] })).toMatchObject({ rules: 1 })
    expect((await mine(project, P.anna)).items.map((i) => [i.rule.ref, i.concluded, i.code])).toEqual([['REQ-BIL-001', 'Two places in the code suggest it.', 0]])
    const confirm = await w.call(P.editor, 'PUT', `${org()}/documents/${doc}/rules/${ids.get('REQ-BIL-002')}/confirmation`, { text: words(RULES[1]) })
    expect(ConfirmedRule.parse(confirm.body).certainty.state).toBe('confirmed')
    // single ones: the confirmed one among them is left out
    expect(await sent(project, { areas: [{ ...to(doc, P.ben), ruleIds: [ids.get('REQ-BIL-002'), ids.get('REQ-BIL-003')] }] })).toMatchObject({ rules: 1, sent: 1 })
    expect((await mine(project, P.ben)).items.map((i) => [i.rule.ref, i.code])).toEqual([['REQ-BIL-003', 0]])
    const after = RuleCheckAreas.parse((await w.call(P.editor, 'GET', `${base(project)}/areas`)).body)
    // who confirmed a rule here may know the others
    expect([after.areas[0]!.waiting, after.areas[0]!.proposed, after.people.find((p) => p.id === P.anna.userId)!.waiting]).toEqual([2, [P.editor.userId], expect.any(Number) as never])
    expect(await sent(project, { areas: [to(doc, P.cleo)], states: ['read'] })).toEqual({ rules: 0, sent: 0, there: 0, people: [] })
  })

  test('who may send, and to whom: an editor, to people who may suggest in the project', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    const other = await aFeature(await aProject())
    const body = { areas: [to(doc, P.anna)] }
    for (const who of [P.anna, P.viewer]) expect(answered(await send(project, body, who))).toEqual([403, 'forbidden'])
    for (const who of [P.stranger, P.outsider]) expect(answered(await send(project, body, who))).toEqual([404, 'not_found'])
    for (const path of ['', '/areas', '/rules']) {
      expect(answered(await w.call(P.anna, 'GET', `${base(project)}${path}`))).toEqual([403, 'forbidden'])
      expect(answered(await w.call(P.outsider, 'GET', `${base(project)}${path}`))).toEqual([404, 'not_found'])
    }
    for (const who of [P.viewer, P.stranger, P.outsider]) {
      const res = await send(project, { areas: [to(doc, P.anna, who)] })
      expect([...answered(res), (res.body.error.details as Array<{ path: string }>)[0]!.path]).toEqual([400, 'validation_failed', 'body.areas.0.personIds.1'])
    }
    for (const [bad, path] of [
      [{ areas: [to(other, P.anna)] }, 'body.areas.0.documentId'],
      [{ areas: [{ ...to(doc, P.anna), ruleIds: [crypto.randomUUID()] }] }, 'body.areas.0.ruleIds.0'],
      [{ areas: [to(doc, P.anna), to(doc, P.ben)] }, 'body.areas.1.documentId'],
      [{ areas: [to(doc, P.anna)], needed: 2 }, 'body.areas.0.personIds'],
      [{ areas: [to(doc, P.anna, P.anna)], needed: 2 }, 'body.areas.0.personIds'],
      [{ areas: [to(doc, P.anna)], states: ['confirmed'] }, 'body.states.0'],
    ] as const) {
      const res = await send(project, bad as never)
      expect([res.status, (res.body.error.details as Array<{ path: string }>)[0]!.path]).toEqual([400, path])
    }
    expect((await mine(project, P.anna)).counts.waiting).toBe(0)
  })

  test(`at most ${RULE_CHECK_LIMITS.waitingPerPerson} rules wait for one person: more are refused with who has how many, and nothing is sent`, async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    const many = await aFeature(project, FEATURE(...RULES), 'Many')
    // the rules of another project of the organisation count too
    const crowd = await aProject()
    const big = await aFeature(crowd, FEATURE(...RULES), 'Crowd')
    await w.t.admin`
      insert into feature_rules (id, org_id, project_id, document_id, ref, text, section, position, text_key) select gen_random_uuid(), ${A}, ${crowd.id}, ${big}, null, 'Rule ' || i, 'requirements', 10 + i, ${'c'.repeat(64)}
      from generate_series(1, ${RULE_CHECK_LIMITS.waitingPerPerson - 4}::int) as i`
    await w.t.admin`
      insert into rule_checks (id, org_id, project_id, document_id, rule_id, expert_user_id, wording, wording_key, evidence_key, sent_at) select gen_random_uuid(), org_id, project_id, document_id, id, ${P.dora.userId}, text, text_key, md5(''), now()
      from feature_rules where document_id = ${big} and ref is null`
    const before = RuleCheckAreas.parse((await w.call(P.editor, 'GET', `${base(project)}/areas`)).body).people.find((p) => p.id === P.dora.userId)!.waiting
    const room = RULE_CHECK_LIMITS.waitingPerPerson - before
    // leave room for three
    await w.t.admin`delete from rule_checks where id in (select id from rule_checks where document_id = ${big} order by id limit ${Math.max(0, 3 - room)})`
    if (room > 3) throw new Error('the test needs a fuller queue')
    expect(await sent(project, { areas: [to(doc, P.dora)] })).toMatchObject({ sent: 3 })
    const over = await send(project, { areas: [to(many, P.anna, P.dora)] })
    expect([...answered(over), over.body.error.details]).toEqual([422, 'limit_reached', { limit: 'rule_checks_waiting', max: 2_000, people: [{ id: P.dora.userId, name: 'dora', waiting: 2_000 }] }])
    expect((await mine(project, P.anna)).counts.waiting).toBe(0)
    // the ones she has already are no reason to refuse
    expect(await sent(project, { areas: [to(doc, P.dora)] })).toMatchObject({ sent: 0, there: 3 })
    // room for three once more: of two sends at the same moment one is refused
    await w.t.admin`delete from rule_checks where id in (select id from rule_checks where document_id = ${big} order by id limit 3)`
    const more = await aFeature(project, FEATURE(...RULES), 'More')
    await Promise.all([many, more].map(ruleIds))
    // both have written their checks, or wait for the other, before the first of them can finish
    const both = await w.t.admin.begin(async (sql: typeof w.t.admin) => {
      await sql`lock table spec_activity in share mode`
      const sends = [many, more].map((d) => send(project, { areas: [to(d, P.dora)] }))
      await until(async () => ((await sql`select count(*)::int as n from pg_locks where not granted and database = (select oid from pg_database where datname = current_database())`) as [{ n: number }])[0].n, (n) => n === 2)
      return { sends }
    })
    expect((await Promise.all(both.sends)).map((r) => r.status).sort()).toEqual([200, 422])
    await w.t.admin`delete from rule_checks where document_id = ${big}`
  })
})

// ── the queue ───────────────────────────────────────────────────────────────

describe('a queue', () => {
  test('has the rule that somebody reads in front as long as it waits, wherever it is in the queue, and nobody else’s', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.anna, P.ben)] })
    const [one, , three] = (await mine(project, P.anna)).items
    const read = async (query: string) => (await mine(project, P.anna, query)).items.map((i) => i.rule.ref)
    expect(await read(`?limit=2&first=${three!.id}`)).toEqual(['REQ-BIL-003', 'REQ-BIL-001'])
    expect(await read(`?limit=2&first=${one!.id}`)).toEqual(['REQ-BIL-001', 'REQ-BIL-002'])
    await sayOf(project, P.anna, 'REQ-BIL-003', { answer: 'unknown' })
    expect(await read(`?limit=1&first=${three!.id}`)).toEqual(['REQ-BIL-001'])
    const bens = (await mine(project, P.ben)).items[2]!
    expect(await read(`?first=${bens.id}`)).toEqual(['REQ-BIL-001', 'REQ-BIL-002'])
    expect((await w.call(P.anna, 'GET', `${base(project)}/mine?first=x`)).status).toBe(400)
  })

  test('is in the order of the Features page, with the rules next to each, and says what changed while it waited', async () => {
    const project = await aProject()
    const second = await aFeature(project, FEATURE('REQ-ZED-001: The last one.'), 'Zed')
    const doc = await aFeature(project)
    // the second feature goes to the top
    expect((await w.call(P.editor, 'PATCH', `${org()}/documents/${doc}/position`, { parentId: null, before: second })).status).toBe(200)
    await sent(project, { areas: [to(second, P.anna), to(doc, P.anna)] })
    let queue = await mine(project, P.anna)
    expect(queue.items.map((i) => [i.rule.ref, i.before, i.after, i.changed, i.answer])).toEqual([
      ['REQ-BIL-001', null, words(RULES[1]), null, null],
      ['REQ-BIL-002', words(RULES[0]), words(RULES[2]), null, null],
      ['REQ-BIL-003', words(RULES[1]), null, null, null],
      ['REQ-ZED-001', null, null, null, null],
    ])
    expect([queue.items[0]!.sentBy, queue.items[0]!.passedBy, queue.items[0]!.feature.title]).toEqual([{ id: P.editor.userId, name: 'Eve Editor' }, null, 'Billing'])
    expect((await mine(project, P.anna, '?limit=2')).items.map((i) => i.rule.ref)).toEqual(['REQ-BIL-001', 'REQ-BIL-002'])

    // other words, and lines of code that changed, while it waits
    const source = await evidence(project, doc, 'REQ-BIL-002', words(RULES[1]), 'code')
    await sent(project, { areas: [to(doc, P.ben)] })
    expect((await mine(project, P.ben)).items.map((i) => i.changed)).toEqual([null, null, null])
    await w.t.admin`update requirement_source_code set state = 'changed', now_path = path, now_commit_sha = ${'b'.repeat(40)}, now_line_from = 1, now_line_to = 2, now_lines = 'y', changed_at = now() where source_id = ${source}`
    await write(doc, FEATURE(RULES[0].replace('5 days', '9 days'), RULES[1], RULES[2]))
    queue = await mine(project, P.ben)
    expect(queue.items.map((i) => [i.rule.text, i.changed])).toEqual([
      [`The ${SECRET} ships within 9 days.`, { from: words(RULES[0]), code: false }],
      [words(RULES[1]), { from: null, code: true }],
      [words(RULES[2]), null],
    ])
    // the answer is about the words that are there, never about the old ones
    const old = await put(project, P.ben, queue.items[0]!.id, { answer: 'right', text: words(RULES[0]) })
    expect([...answered(old), reasonOf(old)]).toEqual([409, 'conflict', 'reworded'])
    expect((await say(project, P.ben, queue.items[0]!.id, { answer: 'right', text: queue.items[0]!.rule.text })).confirmed).toBe(true)
    // a rule that others confirmed waits for nobody any more
    expect((await mine(project, P.anna)).items.map((i) => i.rule.ref)).toEqual(['REQ-BIL-002', 'REQ-BIL-003', 'REQ-ZED-001'])

    // a line that is gone waits for nobody, and cannot be answered
    const gone = queue.items[2]!.id
    await write(doc, FEATURE(RULES[0].replace('5 days', '9 days'), RULES[1]))
    expect((await mine(project, P.ben)).counts).toEqual({ waiting: 1, answered: 1 })
    const late = await put(project, P.ben, gone, { answer: 'unknown' })
    expect([...answered(late), reasonOf(late)]).toEqual([409, 'conflict', 'not_in_text'])
  })
})

// ── answers ─────────────────────────────────────────────────────────────────

describe('an answer', () => {
  test('**Right** confirms the rule with name and date; again it is the same, another answer takes that back and keeps the first', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.anna)] })
    const check = (await mine(project, P.anna)).items[0]!
    const first = await say(project, P.anna, check.id, { answer: 'right', text: check.rule.text })
    expect(first).toMatchObject({ confirmed: true, counts: { waiting: 2, answered: 1 }, passedTo: null, notSuggested: null, check: { answer: { state: 'confirmed', wording: check.rule.text, right: null, codeWrong: null } } })
    const at = new Date(w.clock.now).toISOString()
    expect((await certainties(doc))[0]).toEqual({ ref: 'REQ-BIL-001', text: words(RULES[0]), state: 'confirmed', by: 'Anna Arndt', at })
    // twice: nothing new
    w.clock.now += 1_000
    await say(project, P.anna, check.id, { answer: 'right', text: ` ${check.rule.text.toUpperCase()}` })
    expect((await certainties(doc))[0]!.at).toBe(at)
    expect((await verbs(project)).filter((v) => v.action === 'specs.rule_check.answered')).toHaveLength(1)
    // she thinks again
    const second = await say(project, P.anna, check.id, { answer: 'unknown' })
    expect([second.confirmed, second.check.answer!.state]).toEqual([false, 'unknown'])
    expect((await certainties(doc))[0]).toMatchObject({ state: 'without_evidence', by: null, at: null })
    expect((await verbs(project)).filter((v) => v.action === 'specs.rule_check.answered').map((v) => [v.details.answer, v.details.again])).toEqual([['right', false], ['unknown', true]])
    const all = (await rulesOf(project)).items[0]!
    expect(all.checks[0]!.answers.map((a) => a.state)).toEqual(['unknown', 'confirmed'])
    expect((await mine(project, P.anna, '?show=answered')).items.map((i) => [i.rule.ref, i.answer!.state])).toEqual([['REQ-BIL-001', 'unknown']])
  })

  test('is the person’s own: 404 for somebody else, 403 for who may no longer suggest, 404 for who left and in another project', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.anna, P.ben)] })
    const [one, two] = (await mine(project, P.anna)).items
    const right = { answer: 'right', text: one!.rule.text }
    for (const who of [P.ben, P.editor, P.owner]) expect(answered(await put(project, who, one!.id, right))).toEqual([404, 'not_found'])
    expect(answered(await put(await aProject(), P.anna, one!.id, right))).toEqual([404, 'not_found'])
    expect(answered(await put(project, P.anna, crypto.randomUUID(), right))).toEqual([404, 'not_found'])
    expect(answered(await put(project, P.outsider, one!.id, right))).toEqual([404, 'not_found'])
    expect(answered(await w.call(null, 'PUT', `${base(project)}/${one!.id}/answer`, right))).toEqual([401, 'unauthenticated'])
    // nor does a refused correction leave anything in the document
    expect(answered(await put(project, P.ben, one!.id, { answer: 'wrong', text: one!.rule.text, right: 'It is mine.' }))).toEqual([404, 'not_found'])
    expect(((await w.t.admin`select count(*)::int as n from spec_suggestions where document_id = ${doc}`) as [{ n: number }])[0].n).toBe(0)
    const role = (value: 'viewer' | 'commenter') => w.t.db.withOrg(A, (tx) => putMember(tx, sctx, person(P.owner), project.id, P.anna.userId, value), { userId: P.owner.userId })
    await role('viewer')
    expect(answered(await put(project, P.anna, one!.id, right))).toEqual([403, 'forbidden'])
    expect((await mine(project, P.anna)).counts.waiting).toBe(3)
    await role('commenter')
    await w.t.db.withOrg(A, (tx) => removeMember(tx, sctx, person(P.owner), project.id, P.anna.userId), { userId: P.owner.userId })
    expect(answered(await put(project, P.anna, one!.id, right))).toEqual([404, 'not_found'])
    // what waits for somebody who left is on the sender's list
    const now = await progress(project)
    expect(now.people.map((p) => [p.id, p.active, p.counts.waiting])).toEqual(expect.arrayContaining([[P.anna.userId, false, 3], [P.ben.userId, true, 3]]))
    expect(two!.rule.ref).toBe('REQ-BIL-002')
  })

  test('confirming the rule in the document answers the check; taking that back lets it be asked again', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.editor)] }, P.owner)
    const check = (await mine(project, P.editor)).items[0]!
    const path = `${org()}/documents/${doc}/rules/${check.rule.id}/confirmation`
    expect((await w.call(P.editor, 'PUT', path, { text: check.rule.text })).status).toBe(200)
    expect((await mine(project, P.editor)).counts).toEqual({ waiting: 2, answered: 1 })
    expect((await rulesOf(project)).items[0]).toMatchObject({ confirmed: true, checks: [{ state: 'confirmed', answers: [{ state: 'confirmed', wording: check.rule.text }] }] })
    w.clock.now += 1_000
    expect((await w.call(P.owner, 'DELETE', path)).status).toBe(200)
    expect((await certainties(doc))[0]!.state).toBe('without_evidence')
    expect(await sent(project, { areas: [to(doc, P.editor)] }, P.owner)).toMatchObject({ sent: 1, there: 2 })
    expect((await mine(project, P.editor)).counts).toEqual({ waiting: 3, answered: 0 })
  })
})

// ── corrections ─────────────────────────────────────────────────────────────

describe('what is right instead', () => {
  test('is a suggestion in the person’s name on the rule’s own line, with only the words that differ; accepted, it confirms the new wording', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.anna)] })
    const out = await sayOf(project, P.anna, 'REQ-BIL-002', { answer: 'wrong', right: `  The ${SECRET} pays at  most **50** euros. `, codeWrong: false })
    expect(out).toMatchObject({ confirmed: false, notSuggested: null, check: { answer: { state: 'corrected', right: `The ${SECRET} pays at most 50 euros.`, codeWrong: false, wording: words(RULES[1]) }, suggestion: { status: 'pending' } } })
    const id = out.check.suggestion!.id
    expect(await suggestion(id)).toEqual({ author: P.anna.userId, before: '40', after: '50', status: 'pending', kind: 'replace', source: 'person' })
    // the text is as it was until an editor accepts
    expect(await markdownOf(doc)).toContain(RULES[1])
    expect(answered(await decide(id, 'accept', P.anna))).toEqual([403, 'forbidden'])
    expect((await decide(id, 'accept')).status).toBe(200)
    const now = await until(() => certainties(doc), (r) => r[1]!.state === 'confirmed')
    expect(now.map((r) => [r.ref, r.text, r.state, r.by])).toEqual([
      ['REQ-BIL-001', words(RULES[0]), 'without_evidence', null],
      ['REQ-BIL-002', `The ${SECRET} pays at most 50 euros.`, 'confirmed', 'Anna Arndt'],
      ['REQ-BIL-003', words(RULES[2]), 'without_evidence', null],
    ])
    expect((await mine(project, P.anna, '?show=answered')).items[0]).toMatchObject({ changed: null, suggestion: { id, status: 'accepted' } })
    // taking the confirmation back stays so, whatever is typed elsewhere afterwards
    w.clock.now += 1_000
    expect((await w.call(P.owner, 'DELETE', `${org()}/documents/${doc}/rules/${out.check.rule.id}/confirmation`)).status).toBe(200)
    await write(doc, (await markdownOf(doc)).replace('Invoices.', 'Invoices and more.'))
    await Bun.sleep(300)
    expect((await certainties(doc))[1]!.state).toBe('without_evidence')
  })

  test('rejected by an editor, the rule stays as it is and is on the sender’s list; another answer takes a waiting suggestion back', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.anna)] })
    const first = await sayOf(project, P.anna, 'REQ-BIL-001', { answer: 'wrong', right: `The ${SECRET} ships within 3 days.` })
    expect((await progress(project)).attention).toEqual({ nobody: 0, wrong: 0, disagree: 0 })
    expect((await decide(first.check.suggestion!.id, 'reject')).status).toBe(200)
    expect((await progress(project)).attention).toEqual({ nobody: 0, wrong: 1, disagree: 0 })
    expect((await rulesOf(project, '?show=wrong')).items.map((i) => i.rule.ref)).toEqual(['REQ-BIL-001'])
    expect((await certainties(doc))[0]!.state).toBe('without_evidence')

    const second = await sayOf(project, P.anna, 'REQ-BIL-003', { answer: 'wrong', right: `The ${SECRET} is told by email or post.` })
    expect((await suggestion(second.check.suggestion!.id)).after).toBe('email or post.')
    // the same again is the same answer with the same suggestion
    expect((await sayOf(project, P.anna, 'REQ-BIL-003', { answer: 'wrong', right: `The ${SECRET} is told by email or post.` })).check.suggestion!.id).toBe(second.check.suggestion!.id)
    const third = await sayOf(project, P.anna, 'REQ-BIL-003', { answer: 'wrong', right: `The ${SECRET} is told by post.` })
    expect([(await suggestion(second.check.suggestion!.id)).status, (await suggestion(third.check.suggestion!.id)).status]).toEqual(['withdrawn', 'pending'])
    // and the one she had before, once more, is a new suggestion
    const fourth = await sayOf(project, P.anna, 'REQ-BIL-003', { answer: 'wrong', right: `The ${SECRET} is told by email or post.` })
    expect([(await suggestion(third.check.suggestion!.id)).status, (await suggestion(fourth.check.suggestion!.id)).status]).toEqual(['withdrawn', 'pending'])
    const last = await sayOf(project, P.anna, 'REQ-BIL-003', { answer: 'right' })
    expect([last.confirmed, last.check.suggestion, (await suggestion(fourth.check.suggestion!.id)).status]).toEqual([true, null, 'withdrawn'])
    expect((await rulesOf(project, '?show=all')).items.at(-1)!.checks[0]!.answers.map((a) => a.state)).toEqual(['confirmed', 'corrected', 'corrected', 'corrected'])
    // not right, without saying what is: no suggestion, and the sender hears of it
    const bare = await sayOf(project, P.anna, 'REQ-BIL-002', { answer: 'wrong' })
    expect([bare.check.answer!.state, bare.check.suggestion]).toEqual(['rejected', null])
    expect((await progress(project)).attention.wrong).toBe(2)
    // what the rule says already is no correction
    expect(answered(await put(project, P.anna, bare.check.id, { answer: 'wrong', text: bare.check.rule.text, right: `REQ-BIL-002: ${bare.check.rule.text.toLowerCase()}` }))).toEqual([400, 'validation_failed'])
  })

  test('SCP-10: of a rule that names a value changes its words only, and the rule keeps the value', async () => {
    const project = await aProject()
    const doc = await aFeature(project, `# Billing\n\n## Requirements\n\n- REQ-BIL-001: From {Pieces} pieces on, the ${SECRET} costs 5 percent less.\n  _Value: Pieces: 500; BANK: 250_\n`)
    await sent(project, { areas: [to(doc, P.anna)] })
    const rule = (percent: number, values = ' (Pieces: 500; BANK: 250)') => `From {Pieces} pieces on, the ${SECRET} costs ${percent} percent less.${values}`
    expect((await mine(project, P.anna)).items[0]!.rule.text).toBe(rule(5))
    const same = await put(project, P.anna, (await mine(project, P.anna)).items[0]!.id, { answer: 'wrong', text: rule(5), right: rule(5, '') })
    expect(answered(same)).toEqual([400, 'validation_failed'])
    const out = await sayOf(project, P.anna, 'REQ-BIL-001', { answer: 'wrong', right: rule(6, '') })
    expect(out).toMatchObject({ notSuggested: null, check: { answer: { state: 'corrected', right: rule(6) } } })
    const id = out.check.suggestion!.id
    expect(await suggestion(id)).toMatchObject({ before: '5', after: '6' })
    expect((await decide(id, 'accept')).status).toBe(200)
    expect((await until(() => certainties(doc), (r) => r[0]!.state === 'confirmed')).map((r) => [r.text, r.state, r.by])).toEqual([[rule(6), 'confirmed', 'Anna Arndt']])
    expect(await markdownOf(doc)).toContain('_Value: Pieces: 500; BANK: 250_')
  })

  test('finds its line without an id, with the same words twice, under a sub-heading and in bold; the id never changes', async () => {
    const project = await aProject()
    const doc = await aFeature(project, `# Billing\n\n## Requirements\n\n- Same ${SECRET} words here.\n- **REQ-BIL-004**: The *big* ${SECRET} costs 10 euros.\n\n### Refunds\n\n- Same ${SECRET} words here.\n  - A ${SECRET} within a ${SECRET}.\n\nA paragraph of the ${SECRET} is a rule too.\n\n## Behaviour and rules\n\n1. First ${SECRET}.\n`)
    await sent(project, { areas: [to(doc, P.anna)] })
    const items = (await mine(project, P.anna)).items
    expect(items.map((i) => [i.rule.ref, i.rule.heading])).toEqual([[null, null], ['REQ-BIL-004', null], [null, 'Refunds'], [null, 'Refunds'], [null, 'Refunds'], [null, null]])
    const right = [null, `REQ-BIL-004: The small ${SECRET} costs 12 euros.`, `Same ${SECRET} words there.`, `A ${SECRET} within two.`, `A paragraph of the ${SECRET} is a rule as well.`, `Second ${SECRET} of __all__.`]
    const made: string[] = []
    for (const [i, item] of items.entries()) {
      if (right[i] === null) continue
      const out = await say(project, P.anna, item.id, { answer: 'wrong', text: item.rule.text, right: right[i] })
      expect([i, out.notSuggested]).toEqual([i, null])
      made.push(out.check.suggestion!.id)
    }
    for (const id of made) expect((await decide(id, 'accept')).status).toBe(200)
    const now = await until(() => certainties(doc), (r) => r.filter((x) => x.state === 'confirmed').length === 5)
    expect(now.map((r) => [r.ref, r.text, r.state])).toEqual([
      [null, `Same ${SECRET} words here.`, 'without_evidence'],
      ['REQ-BIL-004', `The small ${SECRET} costs 12 euros.`, 'confirmed'],
      [null, `Same ${SECRET} words there.`, 'confirmed'],
      [null, `A ${SECRET} within two.`, 'confirmed'],
      [null, `A paragraph of the ${SECRET} is a rule as well.`, 'confirmed'],
      // the name of something in the code keeps its signs
      [null, `Second ${SECRET} of __all__.`, 'confirmed'],
    ])
    const text = await markdownOf(doc)
    expect(text).toContain('**REQ-BIL-004**: The ')
    expect(text).toContain(`\n  - A ${SECRET} within two.`)
  })

  test('is plain text whatever is typed, also with signs of Markdown, other scripts and emoji', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.anna)] })
    const typed = [`# The ${SECRET}_id is 5 * 3 <b>x</b> [ok] 🦘 für 東京`, `The ${SECRET} pays at most 40 euros.\nAnd\tnothing else.`]
    for (const [i, right] of typed.entries()) {
      const out = await sayOf(project, P.anna, `REQ-BIL-00${i + 1}`, { answer: 'wrong', right })
      expect((await decide(out.check.suggestion!.id, 'accept')).status).toBe(200)
    }
    const now = await until(() => certainties(doc), (r) => r[0]!.state === 'confirmed' && r[1]!.state === 'confirmed')
    expect(now.map((r) => r.text)).toEqual([typed[0]!, `The ${SECRET} pays at most 40 euros. And nothing else.`, words(RULES[2])])
    expect(answered(await put(project, P.anna, (await mine(project, P.anna)).items[0]!.id, { answer: 'wrong', text: words(RULES[2]), right: 'x\u0000y' }))).toEqual([400, 'validation_failed'])
    expect(answered(await put(project, P.anna, (await mine(project, P.anna)).items[0]!.id, { answer: 'wrong', text: words(RULES[2]), right: 'x'.repeat(4_001) }))).toEqual([400, 'validation_failed'])
  })

  test('an answer that cannot be stored leaves no suggestion behind, and the same answer works afterwards', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.anna)] })
    const check = (await mine(project, P.anna)).items[0]!
    // around an empty object: what the database's own object fixes (knowledge/readers/fresh.ts), a proxy around it may not change
    const db = w.deps.db
    const broken = new Proxy({} as typeof db, {
      get(_, name) {
        const value = Reflect.get(db, name, db) as unknown
        if (name !== 'withOrg') return typeof value === 'function' ? value.bind(db) : value
        return (orgId: string, run: never, opts?: { name?: string }) => (opts?.name === 'specs.rule_checks.answer' ? Promise.reject(new Error('the database went away')) : db.withOrg(orgId, run, opts as never))
      },
    })
    const body = { answer: 'wrong', text: check.rule.text, right: `The ${SECRET} ships within 9 days.` }
    expect((await put(project, P.anna, check.id, body, w.app({ deps: { db: broken } }))).status).toBe(500)
    const statuses = async () => ((await w.t.admin`select status from spec_suggestions where document_id = ${doc}`) as Array<{ status: string }>).map((s) => s.status).sort()
    expect(await statuses()).toEqual(['withdrawn'])
    expect((await mine(project, P.anna)).counts).toEqual({ waiting: 3, answered: 0 })
    expect((await put(project, P.anna, check.id, body)).status).toBe(200)
    expect(await statuses()).toEqual(['pending', 'withdrawn'])
  })

  test('where another suggestion changes the same words, or the document is full of them, the answer is kept and says so', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.anna, P.ben)] })
    const one = await sayOf(project, P.anna, 'REQ-BIL-001', { answer: 'wrong', right: `The ${SECRET} ships within 3 days.` })
    const two = await sayOf(project, P.ben, 'REQ-BIL-001', { answer: 'wrong', right: `The ${SECRET} ships within 4 days.` })
    expect([two.notSuggested, two.check.suggestion, two.check.answer!.right]).toEqual(['overlap', null, `The ${SECRET} ships within 4 days.`])
    // elsewhere in the same line there is room
    const three = await sayOf(project, P.ben, 'REQ-BIL-001', { answer: 'wrong', right: `The brown ${SECRET} ships within 5 days.` })
    expect([three.notSuggested, (await suggestion(three.check.suggestion!.id)).after]).toEqual([null, 'brown '])
    // the way is free: the same answer again makes its suggestion
    await sayOf(project, P.ben, 'REQ-BIL-001', { answer: 'wrong', right: `The ${SECRET} ships within 4 days.` })
    expect((await decide(one.check.suggestion!.id, 'reject')).status).toBe(200)
    const again = await sayOf(project, P.ben, 'REQ-BIL-001', { answer: 'wrong', right: `The ${SECRET} ships within 4 days.` })
    expect([again.notSuggested, (await suggestion(again.check.suggestion!.id)).after]).toEqual([null, '4'])
    expect((await rulesOf(project)).items[0]!.checks.find((x) => x.person!.id === P.ben.userId)!.answers).toHaveLength(3)

    await w.t.admin`
      insert into spec_suggestions (id, org_id, project_id, document_id, author_user_id, source, source_key, kind, anchor, status, marks_seen_at)
      select gen_random_uuid(), ${A}, ${project.id}, ${doc}, ${P.owner.userId}, 'person', 'x', 'insert', '{}'::jsonb, 'pending', null from generate_series(1, 500)`
    const full = await sayOf(project, P.anna, 'REQ-BIL-002', { answer: 'wrong', right: `The ${SECRET} pays nothing.` })
    expect([full.notSuggested, full.check.suggestion, full.check.answer!.state]).toEqual(['full', null, 'corrected'])
  })
})

// ── more than one person ────────────────────────────────────────────────────

describe('two people', () => {
  test('two confirmations: the first alone confirms nothing, the second does; words that a correction changed are asked again', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.anna, P.ben)], needed: 2 })
    const others = async () => [(await progress(project)).attention.nobody, (await rulesOf(project, '?show=nobody')).items.map((i) => i.rule.ref)]
    expect((await sayOf(project, P.anna, 'REQ-BIL-001', { answer: 'right' })).confirmed).toBe(false)
    expect((await certainties(doc))[0]!.state).toBe('without_evidence')
    expect(await others()).toEqual([0, []])
    expect((await sayOf(project, P.ben, 'REQ-BIL-001', { answer: 'right' })).confirmed).toBe(true)
    expect((await certainties(doc))[0]).toMatchObject({ state: 'confirmed', by: 'Ben Beck' })
    // one of them changes their mind
    expect((await sayOf(project, P.anna, 'REQ-BIL-001', { answer: 'unknown' })).confirmed).toBe(false)
    expect((await certainties(doc))[0]!.state).toBe('without_evidence')
    // nobody is asked any more and one of two said right: the sender has to find somebody else
    expect(await others()).toEqual([1, ['REQ-BIL-001']])
    expect((await sayOf(project, P.anna, 'REQ-BIL-001', { answer: 'right' })).confirmed).toBe(true)
    expect(await others()).toEqual([0, []])

    // Anna says right, Ben corrects it, and an editor accepts: Anna is asked about the new words
    await sayOf(project, P.anna, 'REQ-BIL-002', { answer: 'right' })
    const out = await sayOf(project, P.ben, 'REQ-BIL-002', { answer: 'wrong', right: `The ${SECRET} pays at most 45 euros.` })
    expect((await decide(out.check.suggestion!.id, 'accept')).status).toBe(200)
    const queue = await until(() => mine(project, P.anna), (q) => q.items.some((i) => i.rule.ref === 'REQ-BIL-002'))
    const asked = queue.items.find((i) => i.rule.ref === 'REQ-BIL-002')!
    expect([asked.rule.text, asked.changed]).toEqual([`The ${SECRET} pays at most 45 euros.`, { from: words(RULES[1]), code: false }])
    expect((await certainties(doc))[1]!.state).toBe('without_evidence')
    expect((await say(project, P.anna, asked.id, { answer: 'right', text: asked.rule.text })).confirmed).toBe(true)
    // sent again for one confirmation, a rule that asks for two keeps that
    await sent(project, { areas: [to(doc, P.cleo)] })
    expect((await rulesOf(project)).items.at(-1)!.needed).toBe(2)
  })

  test('who contradict each other make one open point with both answers, for the sender to decide, and the rule is not confirmed', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.anna, P.ben, P.cleo)], needed: 2 })
    await sayOf(project, P.anna, 'REQ-BIL-001', { answer: 'right' })
    const out = await sayOf(project, P.ben, 'REQ-BIL-001', { answer: 'wrong', right: `The ${SECRET} ships within 3 days.` })
    expect(out.check.openPoint).toBe(1)
    expect((await certainties(doc))[0]!.state).toBe('without_evidence')
    const points = async () => OpenPointList.parse((await w.call(P.editor, 'GET', `${org()}/spec-projects/${project.id}/open-points`)).body).items
    const [point] = await points()
    expect([point!.title, point!.state, point!.ownerId]).toEqual(['People answered a rule differently: REQ-BIL-001', 'open', P.editor.userId])
    const detail = OpenPointDetail.parse((await w.call(P.editor, 'GET', `${org()}/spec-projects/${project.id}/open-points/1`)).body).point
    expect(detail.sides.map((s) => [s.kind, s.says])).toEqual([
      ['statement', words(RULES[0])],
      ['statement', `The ${SECRET} ships within 3 days.`],
    ])
    expect(detail.note).toBe(`Anna Arndt: the rule is right as it is.\nBen Beck: it is not right, this is: The ${SECRET} ships within 3 days.`)
    expect(detail.links.map((l) => l.anchor)).toEqual(['REQ-BIL-001'])
    // a third voice is of the same point
    await sayOf(project, P.cleo, 'REQ-BIL-001', { answer: 'wrong' })
    expect(await points()).toHaveLength(1)
    expect((await progress(project)).attention).toMatchObject({ disagree: 1 })
    expect((await rulesOf(project, '?show=disagree')).items.map((i) => [i.rule.ref, i.openPoint, i.confirmed])).toEqual([['REQ-BIL-001', 1, false]])
    // Anna's second right would be enough without the others
    await sayOf(project, P.cleo, 'REQ-BIL-001', { answer: 'right' })
    expect((await certainties(doc))[0]!.state).toBe('without_evidence')
    // Ben agrees after all
    expect((await sayOf(project, P.ben, 'REQ-BIL-001', { answer: 'right' })).confirmed).toBe(true)
    expect((await progress(project)).attention.disagree).toBe(0)

    // two corrections that say different things contradict each other too; "I do not know" contradicts nobody
    await sayOf(project, P.anna, 'REQ-BIL-003', { answer: 'wrong', right: `The ${SECRET} is told by post.` })
    await sayOf(project, P.cleo, 'REQ-BIL-003', { answer: 'unknown' })
    expect(await points()).toHaveLength(1)
    expect((await sayOf(project, P.ben, 'REQ-BIL-003', { answer: 'wrong', right: `The ${SECRET} is never told.` })).check.openPoint).toBe(2)
    expect(await points()).toHaveLength(2)
    // once it is decided the same answers ask nothing anew; another answer does
    const second = (await points()).find((p) => p.number === 2)!
    const needsSender = async () => [(await progress(project)).attention.disagree, (await rulesOf(project, '?show=disagree')).items.map((i) => i.rule.ref), (await rulesOf(project)).items.map((i) => [i.openPoint, i.pointDecided])]
    expect(await needsSender()).toEqual([1, ['REQ-BIL-003'], [[1, false], [null, false], [2, false]]])
    expect((await w.call(P.editor, 'POST', `${org()}/spec-projects/${project.id}/open-points/2/decisions`, { outcome: 'decided', decision: 'By post', reason: 'We asked', updatedAt: second.updatedAt })).status).toBe(200)
    // the sender has nothing left to do about it
    expect(await needsSender()).toEqual([0, [], [[1, false], [null, false], [2, true]]])
    await sayOf(project, P.ben, 'REQ-BIL-003', { answer: 'wrong', right: `The ${SECRET} is never told.` })
    expect((await points()).map((p) => p.number)).not.toContain(3)
    expect((await sayOf(project, P.cleo, 'REQ-BIL-003', { answer: 'right' })).check.openPoint).toBe(3)
  })

  test('somebody who has another name has it in what says who answered what, and of an account that is deleted the name goes out; what they said, and somebody else who is called the same, stay', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.anna, P.ben)], needed: 2 })
    await sayOf(project, P.anna, 'REQ-BIL-001', { answer: 'right' })
    await sayOf(project, P.ben, 'REQ-BIL-001', { answer: 'wrong', right: `Ben Beck: the ${SECRET} is his.` })
    await sayOf(project, P.anna, 'REQ-BIL-003', { answer: 'right' })
    await sayOf(project, P.ben, 'REQ-BIL-003', { answer: 'wrong' })
    const noteOf = async (n: number) => OpenPointDetail.parse((await w.call(P.editor, 'GET', `${org()}/spec-projects/${project.id}/open-points/${n}`)).body).point
    // what a person added to the note is theirs
    const { note, updatedAt } = await noteOf(2)
    expect((await w.call(P.editor, 'PATCH', `${org()}/spec-projects/${project.id}/open-points/2`, { note: `${note}\nBen Beck, please ask the shop.`, updatedAt })).status).toBe(200)
    // the history keeps the note as it was before
    const kept = async () => ((await w.t.admin`select e.body from open_point_events e join open_points o on o.id = e.point_id where o.project_id = ${project.id} and e.event = 'edited'`) as Array<{ body: string }>).map((e) => e.body)
    expect(await kept()).toEqual([`People answered a rule differently: REQ-BIL-003\n\n${note}`])
    // Ben thinks otherwise now, so the check has no point any more; the note says still what they had said
    await sayOf(project, P.ben, 'REQ-BIL-003', { answer: 'right' })
    expect((await w.t.admin`select open_point_id from rule_checks where project_id = ${project.id} and expert_user_id = ${P.ben.userId} and open_point_id is not null`).length).toBe(1)
    const step = (who: { userId: string }) => forgetNameInPoints(w.t.db, who.userId)
    // the search finds a point by its note
    const [{ id: pointId }] = (await w.t.admin`select id from open_points where project_id = ${project.id} and number = 1`) as [{ id: string }]
    await w.t.db.withOrg(A, (tx) => indexOpenPoint(tx, pointId))
    const found = async () => ((await w.t.admin`select text from spec_search_chunks where object_id = ${pointId}`) as Array<{ text: string }>)[0]!.text
    expect(await found()).toContain('Ben Beck: it is not right')

    // Ben has another name for a moment: whoever reads the notes, the history or the search finds that one
    const call = async (was: string, now: string) => {
      await w.t.admin`update users set display_name = ${now} where id = ${P.ben.userId}`
      return forgetNameInPoints(w.t.db, P.ben.userId, { was: [was], now })
    }
    expect(await call('Ben Beck', 'Bea $& Beck')).toBeGreaterThanOrEqual(3)
    expect((await noteOf(1)).note).toBe(`Anna Arndt: the rule is right as it is.\nBea $& Beck: it is not right, this is: Ben Beck: the ${SECRET} is his.`)
    expect((await noteOf(2)).note).toBe('Anna Arndt: the rule is right as it is.\nBea $& Beck: it is not right. What is, they did not say.\nBen Beck, please ask the shop.')
    expect((await kept())[0]).toContain('\nBea $& Beck: it is not right')
    expect(await found()).toContain('Bea $& Beck: it is not right')
    expect(await call('Bea $& Beck', 'Ben Beck')).toBeGreaterThanOrEqual(3)
    expect((await noteOf(1)).note).toContain('\nBen Beck: it is not right')

    // Cleo is called the same for a moment and answered nothing here: no note of this project is known to be about them
    const [cleo] = (await w.t.admin`select display_name as name from users where id = ${P.cleo.userId}`) as Array<{ name: string }>
    await w.t.admin`update users set display_name = 'Ben Beck' where id = ${P.cleo.userId}`
    try {
      await step(P.cleo)
      expect((await noteOf(1)).note).toContain('\nBen Beck: it is not right')
      expect((await noteOf(2)).note).toContain('\nBen Beck: it is not right')
      expect((await kept())[0]).toContain('\nBen Beck: it is not right')
      expect(await step(P.ben)).toBeGreaterThanOrEqual(3)
    } finally {
      await w.t.admin`update users set display_name = ${cleo!.name} where id = ${P.cleo.userId}`
    }
    expect((await noteOf(1)).note).toBe(`Anna Arndt: the rule is right as it is.\nSomeone who has left: it is not right, this is: Ben Beck: the ${SECRET} is his.`)
    expect(await found()).not.toContain('Ben Beck: it is not right')
    expect((await noteOf(2)).note).toBe('Anna Arndt: the rule is right as it is.\nSomeone who has left: it is not right. What is, they did not say.\nBen Beck, please ask the shop.')
    expect(await kept()).toEqual(['People answered a rule differently: REQ-BIL-003\n\nAnna Arndt: the rule is right as it is.\nSomeone who has left: it is not right. What is, they did not say.'])
    expect(await step(P.ben)).toBe(0)
  })

  test('what somebody else said in the list of the rules stays: a confirmation, and one that was taken back', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.anna, P.ben)] })
    const one = (await ruleIds(doc)).get('REQ-BIL-001')!
    const confirmation = (method: 'PUT' | 'DELETE') => w.call(P.editor, method, `${org()}/documents/${doc}/rules/${one}/confirmation`, method === 'PUT' ? { text: words(RULES[0]) } : undefined)
    expect((await confirmation('PUT')).status).toBe(200)
    // Anna had the rule open; what she says contradicts the editor and does not take their word back
    const [anna, ben] = (await Promise.all([P.anna, P.ben].map(async (who) => ((await w.t.admin`select id from rule_checks where rule_id = ${one} and expert_user_id = ${who.userId}`) as [{ id: string }])[0].id))) as [string, string]
    const wrong = AnsweredRuleCheck.parse((await put(project, P.anna, anna, { answer: 'wrong', text: words(RULES[0]) })).body)
    expect([wrong.confirmed, wrong.check.openPoint]).toEqual([true, 1])
    expect((await certainties(doc))[0]).toMatchObject({ state: 'confirmed', by: 'Eve Editor' })
    // Anna says right, the editor takes the confirmation back: nobody's "I do not know" brings it again, only a "right"
    expect((await put(project, P.anna, anna, { answer: 'right', text: words(RULES[0]) })).status).toBe(200)
    expect((await confirmation('DELETE')).status).toBe(200)
    expect(AnsweredRuleCheck.parse((await put(project, P.ben, ben, { answer: 'unknown' })).body).confirmed).toBe(false)
    expect((await certainties(doc))[0]!.state).toBe('without_evidence')
    expect(AnsweredRuleCheck.parse((await put(project, P.ben, ben, { answer: 'right', text: words(RULES[0]) })).body).confirmed).toBe(true)
  })

  test('#2544: once the system is switched off, the sender reads who said what of every rule still, and nobody sends, passes on or answers', async () => {
    // the limit of documents an hour begins anew
    w.clock.now += 3_601_000
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.anna, P.ben)], needed: 2 })
    await sayOf(project, P.anna, 'REQ-BIL-001', { answer: 'right' })
    await sayOf(project, P.ben, 'REQ-BIL-001', { answer: 'wrong', right: `The ${SECRET} ships within 3 days.` })
    const waits = (await mine(project, P.anna)).items[0]!
    // whether somebody could answer is another thing: nobody can now
    const reads = (who: Person) => Promise.all([base(project), `${base(project)}/rules`].map(async (url) => {
      const res = await w.call(who, 'GET', url)
      return { status: res.status, body: JSON.parse(JSON.stringify(res.body, (key, value: unknown) => (key === 'active' ? undefined : value))) as unknown }
    }))
    const before = (await reads(P.editor)).map((r) => r.body)
    expect(JSON.stringify(before[1])).toContain('ships within 3 days')
    const open = await switchOff(w.t.admin, A, project.id)
    for (const who of [P.editor, P.owner]) expect((await reads(who)).map((r) => [r.status, r.body])).toEqual(before.map((body) => [200, body]))
    for (const who of [P.anna, P.viewer]) expect((await reads(who)).map((r) => r.status)).toEqual([403, 403])
    const writes = [
      await w.call(P.editor, 'POST', base(project), { areas: [to(doc, P.cleo)], needed: 1 }),
      await w.call(P.editor, 'POST', `${base(project)}/pass-on`, { from: P.anna.userId, to: P.cleo.userId }),
      await put(project, P.anna, waits.id, { answer: 'unknown' }),
    ]
    expect(writes.map((r) => r.status)).toEqual([403, 403, 403])
    await open()
    expect((await reads(P.editor)).map((r) => r.body)).toEqual(before)
  })

  test('a rule that nobody can answer is listed as such; who knows gets it', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.anna, P.ben)] })
    await sayOf(project, P.anna, 'REQ-BIL-001', { answer: 'unknown' })
    expect((await progress(project)).attention.nobody).toBe(0)
    const passed = await sayOf(project, P.ben, 'REQ-BIL-001', { answer: 'not_mine', passTo: P.cleo.userId })
    expect(passed.passedTo).toEqual({ id: P.cleo.userId, name: 'Cleo Conti' })
    const got = (await mine(project, P.cleo)).items
    expect(got.map((i) => [i.rule.ref, i.passedBy, i.sentBy?.id])).toEqual([['REQ-BIL-001', { id: P.ben.userId, name: 'Ben Beck' }, P.editor.userId]])
    expect((await notified(project, 'sent')).filter((t) => t.to === P.cleo.userId).map((t) => t.payload)).toEqual([{ projectId: project.id, projectKey: project.key, count: 1, actorName: 'Ben Beck' }])
    expect((await progress(project)).attention.nobody).toBe(0)
    await say(project, P.cleo, got[0]!.id, { answer: 'not_mine' })
    expect((await progress(project)).attention.nobody).toBe(1)
    expect((await rulesOf(project, '?show=nobody')).items.map((i) => [i.rule.ref, i.checks.map((x) => x.state).sort()])).toEqual([['REQ-BIL-001', ['not_mine', 'not_mine', 'unknown']]])
    for (const passTo of [P.cleo.userId, P.viewer.userId, P.stranger.userId, P.outsider.userId, crypto.randomUUID()]) expect(answered(await put(project, P.cleo, got[0]!.id, { answer: 'not_mine', passTo }))).toEqual([400, 'validation_failed'])
  })

  test('a rule that somebody changed after the answers is listed for the sender, for nobody is asked about its new words', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.anna, P.ben)], needed: 2 })
    const listed = async () => [(await progress(project)).attention.nobody, (await rulesOf(project, '?show=nobody')).items.map((i) => i.rule.ref)]
    await sayOf(project, P.anna, 'REQ-BIL-001', { answer: 'right' })
    await write(doc, FEATURE(RULES[0].replace('5 days', '6 days'), RULES[1], RULES[2]))
    // Ben is still asked, and reads the new words
    expect(await listed()).toEqual([0, []])
    expect((await sayOf(project, P.ben, 'REQ-BIL-001', { answer: 'right' })).confirmed).toBe(false)
    expect(await listed()).toEqual([1, ['REQ-BIL-001']])
    // sent to Anna again it waits for her, and her answer completes it
    expect(await sent(project, { areas: [to(doc, P.anna)] })).toMatchObject({ sent: 1 })
    expect(await listed()).toEqual([0, []])
    expect((await sayOf(project, P.anna, 'REQ-BIL-001', { answer: 'right' })).confirmed).toBe(true)
    // a correction that waits in the document is somebody's to decide; what an editor rejects and rewords is not
    const out = await sayOf(project, P.ben, 'REQ-BIL-002', { answer: 'wrong', right: `The ${SECRET} pays at most 45 euros.` })
    await sayOf(project, P.anna, 'REQ-BIL-002', { answer: 'unknown' })
    expect(await listed()).toEqual([0, []])
    expect((await decide(out.check.suggestion!.id, 'reject')).status).toBe(200)
    await write(doc, FEATURE(RULES[0].replace('5 days', '6 days'), RULES[1].replace('40', '42'), RULES[2]))
    expect(await listed()).toEqual([1, ['REQ-BIL-002']])
  })
})

describe('at the same moment', () => {
  test('a double click is one answer with one suggestion; people who answer one rule together never block each other and make one point', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.anna, P.ben, P.cleo, P.dora)], needed: 2 })
    const of = async (who: Person, ref: string) => (await mine(project, who)).items.find((i) => i.rule.ref === ref)!
    const check = await of(P.anna, 'REQ-BIL-003')
    const twice = await Promise.all(Array.from({ length: 4 }, () => put(project, P.anna, check.id, { answer: 'wrong', text: check.rule.text, right: `The ${SECRET} is told by post.` })))
    expect(twice.map((r) => r.status)).toEqual([200, 200, 200, 200])
    const [kept] = (await w.t.admin`select c.suggestion_id as id, (select count(*)::int from rule_check_answers a where a.check_id = c.id) as answers, (select count(*)::int from spec_suggestions s where s.document_id = c.document_id) as suggestions from rule_checks c where c.id = ${check.id}`) as Array<{ id: string; answers: number; suggestions: number }>
    expect([(await suggestion(kept!.id)).status, kept!.answers, kept!.suggestions]).toEqual(['pending', 1, 1])

    for (const [i, ref] of ['REQ-BIL-001', 'REQ-BIL-002'].entries()) {
      const bodies = [{ answer: 'right' }, { answer: 'right' }, { answer: 'wrong' }, { answer: 'wrong', right: `The ${SECRET} is gone.` }]
      const checks = await Promise.all([P.anna, P.ben, P.cleo, P.dora].map((p) => of(p, ref)))
      const all = await Promise.all([P.anna, P.ben, P.cleo, P.dora].map((p, j) => put(project, p, checks[j]!.id, { ...bodies[(j + i) % 4], text: checks[j]!.rule.text })))
      expect(all.map((r) => r.status)).toEqual([200, 200, 200, 200])
    }
    expect((await certainties(doc)).map((r) => r.state)).toEqual(['without_evidence', 'without_evidence', 'without_evidence'])
    expect(OpenPointList.parse((await w.call(P.editor, 'GET', `${org()}/spec-projects/${project.id}/open-points`)).body).items.map((p) => p.title).sort()).toEqual(['People answered a rule differently: REQ-BIL-001', 'People answered a rule differently: REQ-BIL-002'])
    // two sends at once add each rule once
    const other = await aFeature(project)
    const sends = await Promise.all([P.editor, P.owner, P.editor].map((p) => sent(project, { areas: [to(other, P.finn, P.emil)] }, p)))
    expect(sends.map((s) => s.sent).sort()).toEqual([0, 0, 6])
  })

  test('#2487: an answer in the moment in which the rule is sent to one more person: neither waits for the other for good', async () => {
    const project = await aProject()
    const documentId = await aFeature(project)
    await sent(project, { areas: [to(documentId, P.anna)] })
    const check = (await mine(project, P.anna)).items.find((i) => i.rule.ref === 'REQ-BIL-001')!
    const begun: Array<Promise<{ status: number }>> = []
    // somebody else has the check, which both take: the sender is first in the queue for it, and the answer has the rule by then
    await w.t.admin.begin(async (held) => {
      await held`select 1 from rule_checks where id = ${check.id} for update`
      for (const go of [() => send(project, { areas: [to(documentId, P.anna, P.ben)] }), () => put(project, P.anna, check.id, { answer: 'right', text: check.rule.text })]) {
        begun.push(go())
        await until(async () => ((await w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as [{ n: number }])[0].n, (waiting) => waiting >= begun.length)
      }
    })
    expect((await Promise.all(begun)).map((r) => r.status)).toEqual([200, 200])
    // it is confirmed by now, so that nobody is asked about it any more
    expect((await mine(project, P.ben)).items.map((i) => i.rule.ref)).toEqual(['REQ-BIL-002', 'REQ-BIL-003'])
    expect((await certainties(documentId)).find((r) => r.ref === 'REQ-BIL-001')).toMatchObject({ state: 'confirmed' })
  })

  test('#2487: an answer that contradicts another one in the moment in which somebody asks about the same feature: each gets a point', async () => {
    const project = await aProject()
    const documentId = await aFeature(project)
    await sent(project, { areas: [to(documentId, P.anna, P.ben)] })
    const [annas, bens] = [(await mine(project, P.anna)).items[0]!, (await mine(project, P.ben)).items[0]!]
    expect((await put(project, P.ben, bens.id, { answer: 'wrong', text: bens.rule.text })).status).toBe(200)
    const points = `${org()}/spec-projects/${project.id}/open-points`
    const asks = { title: 'Who ships on a holiday?', sides: ['The shop', 'The post'].map((statement) => ({ target: { kind: 'statement', statement } })), links: [{ documentId, anchor: 'REQ-BIL-002' }] }
    const waits = async (n: number) => (await w.t.admin<Array<{ n: number }>>`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)[0]!.n >= n
    // the question is first in the queue for the numbers of the points, and the answer comes while it waits
    const begun: Array<Promise<{ status: number }>> = []
    await w.t.admin.begin(async (held) => {
      await held`select pg_advisory_xact_lock(hashtextextended(${`open_points:${project.id}`}, 0))`
      for (const go of [() => w.call(P.editor, 'POST', points, asks), () => put(project, P.anna, annas.id, { answer: 'right', text: annas.rule.text })]) {
        begun.push(go())
        await until(() => waits(begun.length), (there) => there)
      }
    })
    expect((await Promise.all(begun)).map((r) => r.status)).toEqual([201, 200])
    const items = OpenPointList.parse((await w.call(P.editor, 'GET', points)).body).items
    expect(items.map((p) => p.title).sort()).toEqual(['People answered a rule differently: REQ-BIL-001', 'Who ships on a holiday?'])
    expect(w.lines.filter((l) => l.includes('deadlock'))).toEqual([])
  })

  test('without open points the answers stay and the rule is not confirmed; the sender sees that they contradict each other', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.anna, P.ben)] })
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.open_points', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const without = w.app({ deps: { flags } })
    // Ben first: what he says is not right, Anna says is
    const [bens, annas] = [(await mine(project, P.ben)).items[0]!, (await mine(project, P.anna)).items[0]!]
    expect((await put(project, P.ben, bens.id, { answer: 'wrong', text: bens.rule.text }, without)).status).toBe(200)
    const out = AnsweredRuleCheck.parse((await put(project, P.anna, annas.id, { answer: 'right', text: annas.rule.text }, without)).body)
    expect([out.confirmed, out.check.openPoint]).toEqual([false, null])
    expect((await progress(project)).attention).toEqual({ nobody: 0, wrong: 1, disagree: 1 })
    // the same answer once they are back on makes the point
    expect((await sayOf(project, P.anna, 'REQ-BIL-001', { answer: 'right' })).check.openPoint).toBe(1)
  })
})

// ── the home of the project ─────────────────────────────────────────────────

describe('the home of the project', () => {
  const homeOf = async (project: World, who: Person, via: Pick<WorldApp, 'call'> = w) => {
    const res = await via.call(who, 'GET', `${org()}/spec-projects/${project.id}/home`)
    expect([res.status, res.body.error]).toEqual([200, undefined])
    return ProjectHome.parse(res.body).needsAttention.ruleChecks
  }
  const NONE = { count: 0, items: [] }
  test('has one entry for all rules that wait for the person, with who asked last; it goes with the last answer', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    const other = await aFeature(project, FEATURE('REQ-OTH-001: Other one.'), 'Other')
    expect(await homeOf(project, P.anna)).toEqual(NONE)
    await sent(project, { areas: [to(doc, P.anna)] })
    w.clock.now += 5_000
    await sent(project, { areas: [to(other, P.anna, P.ben)] }, P.owner)
    const [owner] = (await w.t.admin`select display_name as name from users where id = ${P.owner.userId}`) as [{ name: string }]
    expect(await homeOf(project, P.anna)).toEqual({ count: 1, items: [{ waiting: 4, sentAt: new Date(w.clock.now).toISOString(), sentByName: owner.name }] })
    expect((await homeOf(project, P.ben)).items.map((i) => i.waiting)).toEqual([1])
    // nobody else's, not in another project, and not while the switch is off
    for (const who of [P.editor, P.cleo, P.viewer]) expect(await homeOf(project, who)).toEqual(NONE)
    expect(await homeOf(await aProject(), P.anna)).toEqual(NONE)
    expect(await homeOf(project, P.anna, off)).toEqual(NONE)

    for (const ref of ['REQ-BIL-001', 'REQ-BIL-002', 'REQ-BIL-003']) await sayOf(project, P.anna, ref, { answer: 'unknown' })
    // the one that is left is Ben's question too: his word confirms it, and it waits for nobody
    expect(await homeOf(project, P.anna)).toMatchObject({ count: 1, items: [{ waiting: 1 }] })
    await sayOf(project, P.ben, 'REQ-OTH-001', { answer: 'right' })
    expect([(await homeOf(project, P.anna)).count, (await mine(project, P.anna)).counts.waiting]).toEqual([0, 0])
    expect(await homeOf(project, P.ben)).toEqual(NONE)
  })

  test('counts as the queue does: not rules whose line is gone; and nothing for who may only read by now', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.dora)] })
    await write(doc, FEATURE(RULES[0]))
    await ruleIds(doc)
    expect((await homeOf(project, P.dora)).items.map((i) => i.waiting)).toEqual([(await mine(project, P.dora)).counts.waiting])
    expect((await mine(project, P.dora)).counts.waiting).toBe(1)
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, person(P.owner), project.id, P.dora.userId, 'viewer'), { userId: P.owner.userId })
    expect(await homeOf(project, P.dora)).toEqual(NONE)
    // the document in the trash: nothing waits
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, person(P.owner), project.id, P.dora.userId, 'commenter'), { userId: P.owner.userId })
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${doc}`
    expect(await homeOf(project, P.dora)).toEqual(NONE)
  })
})

// ── passing on ──────────────────────────────────────────────────────────────

describe('what waits for somebody', () => {
  const passOn = async (project: World, body: Record<string, unknown>) => {
    const res = await w.call(P.editor, 'POST', `${base(project)}/pass-on`, body)
    expect([res.status, res.body.error]).toEqual([200, undefined])
    return PassedOnRuleChecks.parse(res.body)
  }
  test('goes to another person or back, all of it or one area; answers stay with who gave them', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    const other = await aFeature(project, FEATURE('REQ-OTH-001: Other one.'), 'Other')
    await sent(project, { areas: [to(doc, P.anna), to(other, P.anna)] })
    await sent(project, { areas: [{ ...to(doc, P.ben), ruleIds: [(await ruleIds(doc)).get('REQ-BIL-002')] }] })
    await sayOf(project, P.anna, 'REQ-BIL-001', { answer: 'wrong' })
    for (const [who, status] of [[P.anna, 403], [P.viewer, 403], [P.outsider, 404]] as const) expect((await w.call(who, 'POST', `${base(project)}/pass-on`, { from: P.anna.userId, to: null })).status).toBe(status)
    expect((await w.call(P.editor, 'POST', `${base(project)}/pass-on`, { from: P.anna.userId, to: P.viewer.userId })).status).toBe(400)
    expect((await w.call(P.editor, 'POST', `${base(project)}/pass-on`, { from: P.anna.userId, to: P.anna.userId })).status).toBe(400)
    // Ben has one of the two already
    expect(await passOn(project, { from: P.anna.userId, to: P.ben.userId, documentId: doc })).toEqual({ moved: 1, there: 1 })
    expect((await mine(project, P.anna)).items.map((i) => i.rule.ref)).toEqual(['REQ-OTH-001'])
    expect((await mine(project, P.anna)).counts).toEqual({ waiting: 1, answered: 1 })
    expect((await mine(project, P.ben)).items.map((i) => i.rule.ref)).toEqual(['REQ-BIL-002', 'REQ-BIL-003'])
    expect(await passOn(project, { from: P.anna.userId, to: null })).toEqual({ moved: 1, there: 0 })
    expect(await passOn(project, { from: P.anna.userId, to: null })).toEqual({ moved: 0, there: 0 })
    expect((await mine(project, P.anna)).counts).toEqual({ waiting: 0, answered: 1 })
    expect((await verbs(project)).map((v) => v.action).slice(-2)).toEqual(['specs.rule_check.passed_on', 'specs.rule_check.taken_back'])
    // open pages hear of each of them by one name, as of an answer (`rule_check.changed`, of its object's type)
    expect((await w.t.admin`select distinct split_part(verb, '.', 3) as verb, event_type as event, object_type as about from spec_activity where project_id = ${project.id} and verb like 'specs.rule_check.%' order by 1`) as unknown[]).toEqual([
      { verb: 'answered', event: null, about: 'rule_check' },
      { verb: 'passed_on', event: 'rule_check.changed', about: 'spec_project' },
      { verb: 'sent', event: 'rule_check.changed', about: 'spec_project' },
      { verb: 'taken_back', event: 'rule_check.changed', about: 'spec_project' },
    ])

    // one that waits once more after an answer says that answer again when it is taken back
    await write(doc, FEATURE(RULES[0].replace('5', '7'), RULES[1], RULES[2]))
    expect(await sent(project, { areas: [{ ...to(doc, P.anna), ruleIds: [(await ruleIds(doc)).get('REQ-BIL-001')] }] })).toMatchObject({ sent: 1 })
    expect((await mine(project, P.anna)).counts).toEqual({ waiting: 1, answered: 0 })
    expect(await passOn(project, { from: P.anna.userId, to: P.cleo.userId })).toEqual({ moved: 1, there: 0 })
    expect((await rulesOf(project)).items[0]!.checks.map((x) => [x.person!.id, x.state, x.earlierWording, x.answers.length])).toEqual([[P.anna.userId, 'rejected', true, 1], [P.cleo.userId, 'waiting', false, 0]])
  })

  test('of an account that was deleted, too', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    const gone = await w.signIn(`rch-gone-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, gone, 'editor')
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, person(P.owner), project.id, gone.userId, 'commenter'), { userId: P.owner.userId })
    await sent(project, { areas: [to(doc, gone)] })
    await w.t.admin`update rule_checks set expert_user_id = null where expert_user_id = ${gone.userId}`
    const now = await progress(project)
    expect(now.people).toEqual([{ id: null, name: null, active: false, counts: { waiting: 3, confirmed: 0, corrected: 0, rejected: 0, unknown: 0, not_mine: 0 } }])
    expect((await rulesOf(project, '?personId=deleted')).total).toBe(3)
    expect(await passOn(project, { from: null, to: P.finn.userId })).toEqual({ moved: 3, there: 0 })
    expect((await mine(project, P.finn)).counts.waiting).toBe(3)
  })
})

// ── the sender's lists, reminders, the switch ───────────────────────────────

describe('the sender', () => {
  test('reads the rules page by page, by state, feature and person, and only their own when asked', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    const other = await aFeature(project, FEATURE('REQ-OTH-001: Other one.', 'REQ-OTH-002: Other two.'), 'Other')
    await sent(project, { areas: [to(doc, P.anna)] })
    await sent(project, { areas: [to(other, P.ben)] }, P.owner)
    const one = await rulesOf(project, '?limit=2')
    expect([one.total, one.items.map((i) => i.rule.ref)]).toEqual([5, ['REQ-BIL-001', 'REQ-BIL-002']])
    const two = await rulesOf(project, `?limit=2&cursor=${one.nextCursor}`)
    const three = await rulesOf(project, `?limit=2&cursor=${two.nextCursor}`)
    expect([two.items.map((i) => i.rule.ref), three.items.map((i) => i.rule.ref), three.nextCursor]).toEqual([['REQ-BIL-003', 'REQ-OTH-001'], ['REQ-OTH-002'], null])
    expect((await rulesOf(project, '?by=me')).total).toBe(3)
    expect((await rulesOf(project, '?by=me', P.owner)).total).toBe(2)
    expect([(await progress(project, P.owner, '?by=me')).rules, (await progress(project, P.owner)).rules]).toEqual([2, 5])
    expect((await rulesOf(project, `?documentId=${other}`)).total).toBe(2)
    expect((await rulesOf(project, `?personId=${P.anna.userId}&show=waiting`)).total).toBe(3)
    await sayOf(project, P.anna, 'REQ-BIL-001', { answer: 'right' })
    expect((await rulesOf(project, `?personId=${P.anna.userId}&show=waiting`)).total).toBe(2)
    // somebody else said that it is right: Ben need not answer any more
    await sent(project, { areas: [to(other, P.finn)] }, P.owner)
    await sayOf(project, P.finn, 'REQ-OTH-001', { answer: 'right' })
    expect((await rulesOf(project, `?documentId=${other}`)).items.map((i) => [i.confirmed, i.checks.map((c) => [c.person!.id === P.ben.userId ? 'ben' : 'finn', c.state, c.waits])])).toEqual([
      [true, [['ben', 'waiting', false], ['finn', 'confirmed', false]]],
      [false, [['ben', 'waiting', true], ['finn', 'waiting', true]]],
    ])
    for (const cursor of ['x', `${doc}_1_x`, `${doc}_a_${doc}`]) expect((await w.call(P.editor, 'GET', `${base(project)}/rules?cursor=${cursor}`)).status).toBe(400)
    for (const show of ['waiting', 'answered']) expect((await w.call(P.anna, 'GET', `${base(project)}/mine?show=${show}&cursor=x`)).status).toBe(400)
    // the answers of a person, page by page
    await sayOf(project, P.anna, 'REQ-BIL-002', { answer: 'unknown' })
    w.clock.now += 5
    await sayOf(project, P.anna, 'REQ-BIL-003', { answer: 'unknown' })
    const page = await mine(project, P.anna, '?show=answered&limit=2')
    expect(page.items[0]!.rule.ref).toBe('REQ-BIL-003')
    const rest = await mine(project, P.anna, `?show=answered&limit=2&cursor=${encodeURIComponent(page.nextCursor!)}`)
    expect([...page.items, ...rest.items].map((i) => i.rule.ref).sort()).toEqual(['REQ-BIL-001', 'REQ-BIL-002', 'REQ-BIL-003'])
    expect(rest.nextCursor).toBeNull()
  })

  test('the person hears again once after 5 and once after 10 working days, with how many wait; not of confirmed rules, and not once they left', async () => {
    expect([sentBefore('2026-12-23', 5), sentBefore('2026-12-26', 5), sentBefore('2026-12-28', 5), sentBefore('2026-12-28', 10)]).toEqual(['2026-12-16', '2026-12-20', '2026-12-21', '2026-12-14'])
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.anna, P.ben)] })
    await sayOf(project, P.anna, 'REQ-BIL-001', { answer: 'right' })
    const start = w.clock.now
    const DAY = 86_400_000
    // from a Monday, 09:00 UTC
    const monday = (() => {
      let t = Date.parse(`${new Date(start).toISOString().slice(0, 10)}T09:00:00Z`)
      while (new Date(t).getUTCDay() !== 1) t += DAY
      return t
    })()
    await w.t.admin`update rule_checks set sent_at = ${new Date(monday)} where project_id = ${project.id}`
    const run = async (day: number, hour = 9) => {
      const env = ruleChecksEnv(w.deps)
      await remindRuleChecks({ ...env, db: w.t.db, now: () => monday + day * DAY + (hour - 9) * 3_600_000 }, { batch: 1 })
      return (await notified(project, 'reminder')).map((t) => [t.to === P.anna.userId ? 'anna' : 'ben', t.payload.count])
    }
    expect(await run(6)).toEqual([])
    expect(await run(7, 5)).toEqual([])
    expect((await run(7, 6)).sort()).toEqual([['anna', 2], ['ben', 2]])
    expect(await run(8)).toHaveLength(2)
    await w.t.db.withOrg(A, (tx) => removeMember(tx, sctx, person(P.owner), project.id, P.ben.userId), { userId: P.owner.userId })
    await sayOf(project, P.anna, 'REQ-BIL-002', { answer: 'unknown' })
    expect(await run(13)).toHaveLength(2)
    expect((await run(14)).slice(2)).toEqual([['anna', 1]])
    expect(await run(40)).toHaveLength(3)
  })

  test('while the switch is off every route answers feature_disabled, an accepted correction confirms nothing, and all of it is there afterwards', async () => {
    const project = await aProject()
    const doc = await aFeature(project)
    await sent(project, { areas: [to(doc, P.anna)] })
    const check = (await mine(project, P.anna)).items[0]!
    const calls: Array<[Person, 'GET' | 'POST' | 'PUT', string, unknown?]> = [
      [P.editor, 'GET', ''],
      [P.editor, 'GET', '/areas'],
      [P.editor, 'GET', '/rules'],
      [P.editor, 'POST', '', { areas: [to(doc, P.ben)] }],
      [P.editor, 'POST', '/pass-on', { from: P.anna.userId, to: null }],
      [P.anna, 'GET', '/mine'],
      [P.anna, 'PUT', `/${check.id}/answer`, { answer: 'unknown' }],
    ]
    for (const [who, method, path, body] of calls) expect([path, ...answered(await off.call(who, method, `${base(project)}${path}`, body as never))]).toEqual([path, 403, 'feature_disabled'])
    expect((await mine(project, P.anna)).counts.waiting).toBe(3)
    const out = await sayOf(project, P.anna, 'REQ-BIL-001', { answer: 'wrong', right: `The ${SECRET} ships today.` })
    on.follow = false
    try {
      expect((await decide(out.check.suggestion!.id, 'accept')).status).toBe(200)
      await until(() => markdownOf(doc), (m) => m.includes('ships today'))
      await Bun.sleep(300)
      expect((await certainties(doc))[0]!.state).toBe('without_evidence')
    } finally {
      on.follow = true
    }
    // the next change of the document after it is back on catches up
    await write(doc, (await markdownOf(doc)).replace('Invoices.', 'Bills.'))
    await until(() => certainties(doc), (r) => r[0]!.state === 'confirmed' && r[0]!.by === 'Anna Arndt')
  })
})
