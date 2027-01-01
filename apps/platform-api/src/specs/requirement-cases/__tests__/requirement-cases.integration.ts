/**
 * DPH-3 on PostgreSQL, through HTTP and the co-editing service: a project's list of cases and its organisation's (two people
 * at once, own cases that are deleted and taken back, the limits, the languages), how the requirements of a page stand with
 * them (what an agent found, what a person said and what counts), what follows the text, also from one page to another, who
 * may do what, the switch, and the records (never a word of a case, a requirement or a reason). Which cases apply to a
 * requirement is tested in packages/spec-model/src/__tests__/requirement-cases.test.ts.
 * Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { CasedRequirementStates, DocumentCaseStates, REQUIREMENT_CASE_LIMITS, RequirementCaseList, type RequirementCaseEntry } from '@nexgile/platform-client'
import { CASE_LIMITS, REQUIREMENT_CASE_IDS, REQUIREMENT_CASES } from '@nexgile/spec-model/requirement-cases'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { putWritingStandard } from '../../templates.ts'
import { casesFor, casesGuideFor } from '../list.ts'
import { readCasedPage, recordFoundCases, type FoundCase } from '../states.ts'
import { requirementSha } from '../rows.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let service: CollabService
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'orgEditor' | 'outsider', Person>

/** Turns the switch `specs.full_depth` on or off for the organisation. */
const flip = async (on: boolean) => {
  await changeFlag(w.t.db, 'specs.full_depth', () => ({ enabled: true, percent: 100, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'DPH-3 test' })
  await Promise.all([w.deps.flags.refresh(), app.deps.flags.refresh()])
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'cases')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.orgEditor = c.members.A.editor
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`cases-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], who === 'admin' ? 'admin' : 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => (w.clock.now += 1_000) }
  app = w.app({ config: { port: 0, internalPort: 0 } })
  service = await startCollab({
    db: w.t.db,
    config: { ...app.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: app.deps.logger,
    authenticator: app.deps.authenticator,
    audit: app.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  await flip(true)
}, 120_000)

afterAll(async () => {
  await service?.close()
  await w?.close()
}, 60_000)

const ownerActor = () => ({ userId: P.owner.userId, source: 'person' as const })
const agent = () => ({ userId: P.editor.userId, source: 'agent' as const })
const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })

let keys = 0
async function aProject(): Promise<string> {
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, ownerActor(), { name: 'Invoices', key: `CA${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: '', visibility: 'private' }, { builtinSkills: false })
    for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, ownerActor(), project.id, P[who].userId, who)
    return project.id
  })
}

const ofProject = (projectId: string, orgId = A) => `/api/v1/orgs/${orgId}/spec-projects/${projectId}/requirement-cases`
const ofOrg = (orgId = A) => `/api/v1/orgs/${orgId}/spec-requirement-cases`
const ok = (res: { status: number; body: unknown }) => {
  expect({ status: res.status, error: (res.body as { error?: unknown }).error }).toEqual({ status: 200, error: undefined })
  return res.body
}
const listAt = async (path: string, who: Person = P.viewer) => RequirementCaseList.parse(ok(await w.call(who, 'GET', path)))
const save = (path: string, list: RequirementCaseList, cases: RequirementCaseEntry[], who: Person | null = P.admin) => w.call(who, 'PUT', path, { version: list.version, cases })
const saved = async (path: string, list: RequirementCaseList, cases: RequirementCaseEntry[], who?: Person) => RequirementCaseList.parse(ok(await save(path, list, cases, who)))
/** The list as the page sends it: words of ours are left out where nobody changed them. */
const entriesOf = (list: RequirementCaseList): RequirementCaseEntry[] =>
  list.cases.map((one) => ({ id: one.id, on: one.on, ...(one.isOwn || one.isReworded ? { name: one.name, question: one.question, example: one.example, notNeeded: one.notNeeded } : {}) }))
const own = (name: string, more: Partial<RequirementCaseEntry> = {}): RequirementCaseEntry => ({ id: crypto.randomUUID(), on: true, name, question: 'What happens then?', ...more })
const off = (entries: RequirementCaseEntry[], ...ids: string[]) => entries.map((e) => (ids.includes(e.id) ? { ...e, on: false } : e))
const audits = async (action: string) => (await w.t.admin`select details from audit_events where org_id = ${A} and action = ${action} order by id`).map((r: { details: Record<string, unknown> }) => r.details)
const giveUpOrgList = () => w.call(P.owner, 'DELETE', ofOrg())

describe('the list of a project', () => {
  test('is ours until somebody changes it: 13 cases, all on, in the language of the documents', async () => {
    const projectId = await aProject()
    const list = await listAt(ofProject(projectId))
    expect(list).toMatchObject({ enabled: true, from: 'product', above: null, version: 'product:0', language: 'en', deleted: [], updatedAt: null, updatedByName: null })
    expect(list.cases.map((x) => x.id)).toEqual([...REQUIREMENT_CASE_IDS])
    expect(list.cases.every((x) => x.on && !x.isOwn && !x.isReworded && x.question !== '')).toBe(true)

    await inA((tx) => putWritingStandard(tx, sctx, ownerActor(), projectId, { requirementIds: 'numbered', terminology: false, behaviourRules: false, language: 'de' }))
    const german = await listAt(ofProject(projectId))
    expect(german.language).toBe('de')
    expect(german.cases.map((x) => x.name)).toEqual(REQUIREMENT_CASES.map((x) => x.texts.de.name))
  })

  test('two cases off, an own one at the top: it stays so, and every reader asks this list', async () => {
    const projectId = await aProject()
    const before = await listAt(ofProject(projectId))
    const offline = own('Works without a network', { example: 'WHEN the network is gone THE SYSTEM SHALL keep what was typed.' })
    const list = await saved(ofProject(projectId), before, [offline, ...off(entriesOf(before), 'two_at_once', 'dates_languages')])
    expect(list).toMatchObject({ from: 'project', above: 'product', version: 'project:1' })
    expect(list.cases[0]).toEqual({ id: offline.id, on: true, isOwn: true, isReworded: false, name: 'Works without a network', question: 'What happens then?', example: offline.example!, notNeeded: '' })
    expect(await listAt(ofProject(projectId))).toEqual(list)
    expect(list.updatedByName).not.toBeNull()

    const { cases } = await inA((tx) => casesFor(tx, projectId))
    expect(cases.map((x) => x.id)).toEqual([offline.id, ...REQUIREMENT_CASE_IDS.filter((id) => id !== 'two_at_once' && id !== 'dates_languages')])
    const guide = await inA((tx) => casesGuideFor(tx, projectId))
    expect(guide).toContain('Works without a network')
    expect(guide).not.toContain('two_at_once')
    // another project is not touched
    expect((await listAt(ofProject(await aProject()))).from).toBe('product')
  })

  test('words of ours that somebody changed are the project\'s; the ones that are the same stay ours', async () => {
    const projectId = await aProject()
    const before = await listAt(ofProject(projectId))
    const all = before.cases.map(({ id, on, name, question, example, notNeeded }) => ({ id, on, name, question, example, notNeeded }))
    const list = await saved(ofProject(projectId), before, all.map((e) => (e.id === 'limits' ? { ...e, name: 'At the limit' } : e)))
    expect(list.cases.filter((x) => x.isReworded).map((x) => [x.id, x.name])).toEqual([['limits', 'At the limit']])
    const [row] = await w.t.admin`select entries from requirement_case_lists where project_id = ${projectId}`
    expect(row!.entries.find((e: RequirementCaseEntry) => e.id === 'limits')).toEqual({ id: 'limits', on: true, name: 'At the limit' })
    expect(row!.entries.find((e: RequirementCaseEntry) => e.id === 'normal_way')).toEqual({ id: 'normal_way', on: true })
    // ours again
    const back = await saved(ofProject(projectId), list, all)
    expect(back.cases.some((x) => x.isReworded)).toBe(false)
  })

  test('the same request twice changes it once, one after the other and at the same moment', async () => {
    const projectId = await aProject()
    const before = await listAt(ofProject(projectId))
    const cases = [own('Works without a network'), ...entriesOf(before)]
    const both = await Promise.all([save(ofProject(projectId), before, cases), save(ofProject(projectId), before, cases)])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    expect(both[0]!.body).toEqual(both[1]!.body)
    expect((await saved(ofProject(projectId), before, cases)).version).toBe('project:1')
    const [events] = await w.t.admin`select count(*)::int as n from spec_activity where project_id = ${projectId} and verb = 'specs.requirement_cases.updated'`
    expect(events!.n).toBe(1)
    // the list that holds anyway makes no list of its own
    const other = await aProject()
    expect((await saved(ofProject(other), before, entriesOf(before))).from).toBe('product')
  })

  test('two admins who change the order at the same moment: the second is told and nothing is lost', async () => {
    const projectId = await aProject()
    const before = await listAt(ofProject(projectId))
    const up = (id: string) => {
      const all = entriesOf(before)
      return [all.find((e) => e.id === id)!, ...all.filter((e) => e.id !== id)]
    }
    const both = await Promise.all([save(ofProject(projectId), before, up('limits'), P.admin), save(ofProject(projectId), before, up('no_right'), P.owner)])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    const refused = both.find((r) => r.status === 409)!
    expect(refused.body.error).toMatchObject({ code: 'stale_revision', details: { version: 'project:1' } })
    const now = await listAt(ofProject(projectId))
    expect(now.cases[0]!.id).toBe(both[0]!.status === 200 ? 'limits' : 'no_right')
  })

  test('refuses what cannot be asked, and says which field', async () => {
    const projectId = await aProject()
    const list = await listAt(ofProject(projectId))
    const ours = entriesOf(list)
    const bad: Array<[cases: unknown, path: string]> = [
      [[own('normal  WAY'), ...ours], 'cases.1.name'],
      [[own('Same'), own('same'), ...ours], 'cases.1.name'],
      [[own('')], 'body.cases.0.name'],
      [[own('A'.repeat(201))], 'body.cases.0.name'],
      [[own('No question', { question: undefined })], 'cases.0.question'],
      [[own('Two\nlines')], 'body.cases.0.name'],
      [[{ id: 'made_up', on: true, name: 'Made up', question: 'Why?' }], 'cases.0.id'],
      [[{ id: 'limits', on: true }, { id: 'limits', on: false }], 'body.cases'],
      [[], 'body.cases'],
      [[{ id: 'limits' }], 'body.cases.0.on'],
      [[{ id: 'limits', on: true, colour: 'red' }], 'body.cases.0.colour'],
    ]
    for (const [cases, path] of bad) {
      const res = await w.call(P.admin, 'PUT', ofProject(projectId), { version: list.version, cases })
      const paths = (res.body.error?.details as Array<{ path: string }> | undefined)?.map((d) => d.path)
      expect([path, res.status, res.body.error?.code, paths]).toEqual([path, 400, 'validation_failed', paths])
      expect([path, paths?.includes(path)]).toEqual([path, true])
    }
    for (const body of [{}, { cases: ours }, { version: list.version }, { version: 'ours', cases: ours }, { version: list.version, cases: ours, more: 1 }]) expect((await w.call(P.admin, 'PUT', ofProject(projectId), body)).status).toBe(400)
    expect(await listAt(ofProject(projectId))).toEqual(list)
  })

  test('a name of 200 characters with umlauts, emoji, right-to-left letters and <b> comes back as it was typed; 20 own cases, not 21', async () => {
    const projectId = await aProject()
    const list = await listAt(ofProject(projectId))
    const name = `<b>Größe</b> 🧾 שלום ${'ä'.repeat(200)}`.slice(0, 200)
    const twenty = [own(name), ...Array.from({ length: 19 }, (_, i) => own(`Own ${i}`))]
    const full = await saved(ofProject(projectId), list, [...twenty, ...entriesOf(list)])
    expect(full.cases[0]!.name).toBe(name)
    expect(full.cases).toHaveLength(33)
    const res = await save(ofProject(projectId), full, [own('One more'), ...entriesOf(full)])
    expect({ status: res.status, error: { code: res.body.error.code, details: res.body.error.details } }).toEqual({ status: 422, error: { code: 'limit_reached', details: { limit: 'own_cases_per_list', max: 20 } } })
    expect(await listAt(ofProject(projectId))).toEqual(full)
    expect(REQUIREMENT_CASE_LIMITS).toMatchObject({ own: CASE_LIMITS.own, nameChars: CASE_LIMITS.name, questionChars: CASE_LIMITS.question, exampleChars: CASE_LIMITS.example, notNeededChars: CASE_LIMITS.notNeeded })
  })

  test('an own case that is deleted waits beside the list and comes back with its id', async () => {
    const projectId = await aProject()
    const before = await listAt(ofProject(projectId))
    const offline = own('Works without a network', { notNeeded: 'It needs no network.' })
    const with_ = await saved(ofProject(projectId), before, [offline, ...entriesOf(before)])
    const without = await saved(ofProject(projectId), with_, entriesOf(before))
    expect(without.cases.map((x) => x.id)).toEqual([...REQUIREMENT_CASE_IDS])
    expect(without.deleted).toEqual([{ id: offline.id, name: 'Works without a network', question: 'What happens then?', example: '', notNeeded: 'It needs no network.' }])
    const back = await saved(ofProject(projectId), without, [...entriesOf(without), offline])
    expect(back.cases.at(-1)).toMatchObject({ id: offline.id, isOwn: true, name: 'Works without a network' })
    expect(back.deleted).toEqual([])
  })
})

describe('the list of the organisation', () => {
  test('every project without a list of its own follows it at once, one with its own does not', async () => {
    const [follows, alone] = [await aProject(), await aProject()]
    const ours = await listAt(ofProject(alone))
    await saved(ofProject(alone), ours, off(entriesOf(ours), 'limits'))
    const org = await listAt(ofOrg())
    expect(org).toMatchObject({ from: 'product', above: null, language: 'en' })
    const audit = own('Shown to an auditor')
    const now = RequirementCaseList.parse(ok(await save(ofOrg(), org, [audit, ...off(entriesOf(org), 'taken_back')], P.owner)))
    expect(now).toMatchObject({ from: 'organisation', above: 'product' })

    const list = await listAt(ofProject(follows))
    expect(list).toMatchObject({ from: 'organisation', above: 'product', version: now.version })
    expect(list.cases).toEqual(now.cases)
    expect((await listAt(ofProject(alone))).cases.map((x) => x.id)).toEqual([...REQUIREMENT_CASE_IDS])
    expect((await listAt(ofProject(alone))).above).toBe('organisation')

    // changed in one project only: the organisation's case that it does not want can be taken back there
    const mine = await saved(ofProject(follows), list, entriesOf(list).filter((e) => e.id !== audit.id))
    expect(mine).toMatchObject({ from: 'project', above: 'organisation', deleted: [{ id: audit.id, name: 'Shown to an auditor' }] })
    expect((await listAt(ofOrg())).cases).toEqual(now.cases)
    // and it follows again
    const again = RequirementCaseList.parse(ok(await w.call(P.admin, 'DELETE', `${ofProject(follows)}?version=${encodeURIComponent(mine.version)}`)))
    expect(again).toMatchObject({ from: 'organisation', version: now.version })
    expect(again.cases).toEqual(now.cases)
    ok(await giveUpOrgList())
    expect((await listAt(ofProject(follows))).from).toBe('product')
  })

  test('a project gives its list to the organisation, follows it, and everything said about an own case stays', async () => {
    const [from, other] = [await aProject(), await aProject()]
    const before = await listAt(ofProject(from))
    const offline = own('Works without a network')
    const mine = await saved(ofProject(from), before, [offline, ...off(entriesOf(before), 'limits')])
    const org = await listAt(ofOrg())
    const res = await w.call(P.owner, 'PUT', ofOrg(), { version: org.version, fromProjectId: from })
    const given = RequirementCaseList.parse(ok(res))
    expect(given.cases).toEqual(mine.cases)
    expect(given.from).toBe('organisation')
    for (const projectId of [from, other]) expect(await listAt(ofProject(projectId))).toMatchObject({ from: 'organisation', cases: mine.cases })
    // once more: there is nothing to give, and nothing changes
    expect(RequirementCaseList.parse(ok(await w.call(P.owner, 'PUT', ofOrg(), { version: org.version, fromProjectId: from }))).version).toBe(given.version)
    // neither both nor none
    for (const body of [{ version: given.version }, { version: given.version, fromProjectId: from, cases: entriesOf(before) }]) expect((await w.call(P.owner, 'PUT', ofOrg(), body)).status).toBe(400)
    expect((await w.call(P.owner, 'PUT', ofOrg(), { version: given.version, fromProjectId: crypto.randomUUID() })).status).toBe(404)
    ok(await giveUpOrgList())
  })

  test('a project that is changed from the organisation\'s list as it was before says so', async () => {
    const projectId = await aProject()
    const org = await listAt(ofOrg())
    ok(await save(ofOrg(), org, off(entriesOf(org), 'limits'), P.owner))
    const seen = await listAt(ofProject(projectId))
    ok(await save(ofOrg(), await listAt(ofOrg()), off(entriesOf(org), 'limits', 'done_twice'), P.owner))
    const res = await save(ofProject(projectId), seen, off(entriesOf(seen), 'no_right'))
    expect([res.status, res.body.error.code]).toEqual([409, 'stale_revision'])
    // a list is not given up unseen either
    expect((await w.call(P.owner, 'DELETE', `${ofOrg()}?version=organisation%3A999`)).status).toBe(409)
    ok(await giveUpOrgList())
  })
})

// ── how requirements stand with the cases ───────────────────────────────────

interface Req {
  title: string
  criteria: string[]
}
const APPROVE: Req = { title: 'Approve an invoice', criteria: ['WHEN an approver presses Approve THE SYSTEM SHALL set the invoice to approved.', 'IF the approver has no right THEN THE SYSTEM SHALL say who has it.', 'WHEN two people approve at once THE SYSTEM SHALL keep the first.'] }
const LIST: Req = { title: 'See the waiting invoices', criteria: ['THE SYSTEM SHALL list the invoices that wait, the oldest first.', 'WHILE no invoice waits THE SYSTEM SHALL say that nothing waits.'] }
const page = (requirements: readonly Req[]) =>
  `# Requirements: Invoices\n\n## Introduction\n\nWords.\n\n## Requirements\n\n${requirements.map((r, i) => `### Requirement ${i + 1}: ${r.title}\n\n**User Story:** As a clerk, I want this, so that nobody waits.\n\n#### Acceptance Criteria\n\n${r.criteria.map((t, n) => `${n + 1}. ${t}`).join('\n')}\n`).join('\n')}`

let specs = 0
async function aPage(projectId: string, requirements: readonly Req[] = [APPROVE, LIST]): Promise<string> {
  return inA(async (tx) => {
    const made = await createSpec(tx, sctx, ownerActor(), projectId, { name: `Invoices ${++specs}`, type: 'feature', description: '', markdown: { requirements: page(requirements) } })
    return made.documents.find((d) => d.kind === 'requirements')!.id
  })
}
const rewrite = (documentId: string, requirements: readonly Req[]) =>
  applyServerChange(A, documentId, { kind: 'suggestions', actorUserId: P.editor.userId, ref: 'test' }, ({ doc, adapter }) => adapter.applyMarkdown(doc, page(requirements), 'requirements', 'test'))

const statesPath = (documentId: string, more = '', orgId = A) => `/api/v1/orgs/${orgId}/spec-documents/${documentId}/cases${more}`
const statesAt = async (documentId: string, who: Person = P.viewer) => DocumentCaseStates.parse(ok(await w.call(who, 'GET', statesPath(documentId))))
const stateOf = (states: DocumentCaseStates, title: string, caseId: string) => states.requirements.find((r) => r.title === title)?.cases.find((x) => x.caseId === caseId)
const found = (documentId: string, list: FoundCase[], read?: ReadonlyMap<string, string>) => inA((tx) => recordFoundCases(tx, sctx, agent(), documentId, list, read))
const say = (documentId: string, caseId: string, body: Record<string, unknown>, who: Person | null = P.editor) => w.call(who, 'PUT', statesPath(documentId, `/${caseId}`), { requirement: { anchor: '1', title: APPROVE.title }, from: null, ...body })

describe('how the requirements of a page stand with the cases', () => {
  test('nobody looked: each requirement has every case that is on, unchecked, with whether it applies', async () => {
    const projectId = await aProject()
    const states = await statesAt(await aPage(projectId))
    expect(states).toMatchObject({ enabled: true, revision: 1 })
    expect(states.cases.map((x) => x.id)).toEqual([...REQUIREMENT_CASE_IDS])
    expect(states.requirements.map((r) => [r.anchor, r.title, r.criteria, r.cases.length])).toEqual([['1', APPROVE.title, 3, 13], ['2', LIST.title, 2, 13]])
    expect(states.requirements.flatMap((r) => r.cases).every((x) => x.state === 'unchecked' && x.source === null && x.at === null)).toBe(true)
    expect([stateOf(states, APPROVE.title, 'nothing_yet')!.applies, stateOf(states, LIST.title, 'nothing_yet')!.applies]).toEqual([false, true])
  })

  test('what an agent found: an answer counts only with a criterion that is there, and "not needed" only with a reason', async () => {
    const documentId = await aPage(await aProject())
    const out = await found(documentId, [
      { anchor: '1', caseId: 'normal_way', state: 'answered', criteria: ['1.1', '1.9', '2.1'] },
      { anchor: '1', caseId: 'no_right', state: 'answered', criteria: ['1.9'] },
      { anchor: '1', caseId: 'limits', state: 'not_needed' },
      { anchor: '1', caseId: 'nothing_yet', state: 'not_needed', reason: 'It shows no list.' },
      { anchor: '1', caseId: 'taken_back', state: 'question', reason: 'Can an approval be taken back?' },
      { anchor: '7', caseId: 'normal_way', state: 'missing' },
      { anchor: '1', caseId: 'made_up', state: 'missing' },
    ])
    expect(out).toEqual({ recorded: 5, skipped: 2 })
    const states = await statesAt(documentId)
    const of = (id: string) => stateOf(states, APPROVE.title, id)!
    expect(of('normal_way')).toMatchObject({ state: 'answered', criteria: ['1.1', '2.1'], source: 'agent', isOutdated: false })
    expect(of('no_right')).toMatchObject({ state: 'missing', criteria: [] })
    expect(of('limits').state).toBe('missing')
    expect(of('nothing_yet')).toMatchObject({ state: 'not_needed', reason: 'It shows no list.', source: 'agent' })
    expect(of('taken_back')).toMatchObject({ state: 'question', reason: 'Can an approval be taken back?' })
    // the activity counts what holds, not what the agent claimed
    const [said] = (await w.t.admin`select data from spec_activity where object_id = ${documentId} and verb = 'specs.requirement_case.checked'`) as Array<{ data: Record<string, number> }>
    expect(said!.data).toMatchObject({ requirements: 1, answered: 1, questions: 1, not_needed: 1, missing: 2 })
    // looked at once more: the newer answer stands alone
    await found(documentId, [{ anchor: '1', caseId: 'no_right', state: 'answered', criteria: ['1.2'] }])
    expect(stateOf(await statesAt(documentId), APPROVE.title, 'no_right')).toMatchObject({ state: 'answered', criteria: ['1.2'] })
    const [rows] = await w.t.admin`select count(*)::int as n from requirement_case_states where document_id = ${documentId}`
    expect(rows!.n).toBe(5)
  })

  test('a requirement that was written anew while an agent read it is left out', async () => {
    const documentId = await aPage(await aProject())
    const read = await inA(async (tx) => new Map((await readCasedPage(tx, documentId)).requirements.map((r) => [r.anchor, requirementSha(r)])))
    await rewrite(documentId, [{ ...APPROVE, criteria: [...APPROVE.criteria, 'WHEN an approval is taken back THE SYSTEM SHALL ask why.'] }, LIST])
    const out = await found(documentId, [{ anchor: '1', caseId: 'taken_back', state: 'missing' }, { anchor: '2', caseId: 'nothing_yet', state: 'answered', criteria: ['2.2'] }], read)
    expect(out).toEqual({ recorded: 1, skipped: 1 })
    const states = await statesAt(documentId)
    expect([stateOf(states, APPROVE.title, 'taken_back')!.state, stateOf(states, LIST.title, 'nothing_yet')!.state]).toEqual(['unchecked', 'answered'])
  })

  test('"not needed" of a person is never overwritten by an agent; taken back, what the agent found is there again', async () => {
    const documentId = await aPage(await aProject())
    await found(documentId, [{ anchor: '1', caseId: 'two_at_once', state: 'missing' }])
    const before = stateOf(await statesAt(documentId), APPROVE.title, 'two_at_once')!
    const answer = CasedRequirementStates.parse(ok(await say(documentId, 'two_at_once', { state: 'not_needed', reason: 'Only one person approves.', from: before.at })))
    expect(answer.cases.find((x) => x.caseId === 'two_at_once')).toMatchObject({ state: 'not_needed', source: 'person', reason: 'Only one person approves.', isOutdated: false })
    // the same once more
    ok(await say(documentId, 'two_at_once', { state: 'not_needed', reason: 'Only one person approves.', from: before.at }))
    for (const state of ['missing', 'question', 'answered'] as const) await found(documentId, [{ anchor: '1', caseId: 'two_at_once', state, criteria: ['1.3'], reason: 'Who wins?' }])
    const said = stateOf(await statesAt(documentId), APPROVE.title, 'two_at_once')!
    expect(said).toMatchObject({ state: 'not_needed', source: 'person', reason: 'Only one person approves.' })
    ok(await say(documentId, 'two_at_once', { state: null, from: said.at }))
    expect(stateOf(await statesAt(documentId), APPROVE.title, 'two_at_once')).toMatchObject({ state: 'answered', source: 'agent', criteria: ['1.3'] })
  })

  test('a question of a person stays until an agent finds the criteria that answer it', async () => {
    const documentId = await aPage(await aProject())
    ok(await say(documentId, 'taken_back', { state: 'question', reason: 'Mia, can it be taken back?' }))
    await found(documentId, [{ anchor: '1', caseId: 'taken_back', state: 'missing' }])
    expect(stateOf(await statesAt(documentId), APPROVE.title, 'taken_back')).toMatchObject({ state: 'question', source: 'person' })
    await found(documentId, [{ anchor: '1', caseId: 'taken_back', state: 'answered', criteria: ['1.3'] }])
    expect(stateOf(await statesAt(documentId), APPROVE.title, 'taken_back')).toMatchObject({ state: 'answered', source: 'agent' })
  })

  test('two people say something about one case: the second is told, and nothing is overwritten', async () => {
    const documentId = await aPage(await aProject())
    const both = await Promise.all([say(documentId, 'limits', { state: 'not_needed', reason: 'No amount matters.' }, P.editor), say(documentId, 'limits', { state: 'question', reason: 'Up to which amount?' }, P.admin)])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(both.find((r) => r.status === 409)!.body.error).toMatchObject({ code: 'stale_revision', details: { reason: 'state_changed' } })
    const [rows] = await w.t.admin`select count(*)::int as n from requirement_case_states where document_id = ${documentId}`
    expect(rows!.n).toBe(1)
  })

  test('refuses an empty reason, a case that is off, a requirement that is gone and a comment of another page', async () => {
    const projectId = await aProject()
    const list = await listAt(ofProject(projectId))
    await saved(ofProject(projectId), list, off(entriesOf(list), 'limits'))
    const documentId = await aPage(projectId)
    for (const [caseId, body, status, path] of [
      ['two_at_once', { state: 'not_needed' }, 400, 'body.reason'],
      ['two_at_once', { state: 'not_needed', reason: '  ' }, 400, 'body.reason'],
      ['two_at_once', { state: 'not_needed', reason: 'x'.repeat(501) }, 400, 'body.reason'],
      ['two_at_once', { state: 'answered', reason: 'I say so' }, 400, 'body.state'],
      ['two_at_once', { state: 'not_needed', reason: 'x', threadId: crypto.randomUUID() }, 400, 'body.threadId'],
      ['two_at_once', { state: 'question', threadId: crypto.randomUUID() }, 400, 'threadId'],
      ['limits', { state: 'not_needed', reason: 'x' }, 404, null],
      ['made_up', { state: 'not_needed', reason: 'x' }, 404, null],
      ['two_at_once', { state: 'not_needed', reason: 'x', requirement: { anchor: '9', title: 'Gone' } }, 409, null],
    ] as const) {
      const res = await say(documentId, caseId, body)
      expect([caseId, body, res.status]).toEqual([caseId, body, status])
      if (path) expect((res.body.error.details as Array<{ path: string }>).map((d) => d.path)).toContain(path)
    }
    expect(stateOf(await statesAt(documentId), APPROVE.title, 'limits')).toBeUndefined()
  })

  test('a case that is deleted takes along nothing: what 40 requirements answered is there again when it is taken back', async () => {
    const projectId = await aProject()
    const before = await listAt(ofProject(projectId))
    const offline = own('Works without a network')
    const with_ = await saved(ofProject(projectId), before, [offline, ...entriesOf(before)])
    const forty = Array.from({ length: 40 }, (_, i): Req => ({ title: `Screen number ${i + 1} of the app`, criteria: [`WHEN the network is gone THE SYSTEM SHALL keep screen ${i + 1}.`] }))
    const documentId = await aPage(projectId, forty)
    await found(documentId, forty.map((_, i) => ({ anchor: String(i + 1), caseId: offline.id, state: 'answered', criteria: [`${i + 1}.1`] })))
    const answered = async () => (await statesAt(documentId)).requirements.flatMap((r) => r.cases.filter((x) => x.caseId === offline.id && x.state === 'answered')).length
    expect(await answered()).toBe(40)
    const without = await saved(ofProject(projectId), with_, entriesOf(before))
    expect(await answered()).toBe(0)
    expect((await statesAt(documentId)).cases.some((x) => x.id === offline.id)).toBe(false)
    await saved(ofProject(projectId), without, [offline, ...entriesOf(without)])
    expect(await answered()).toBe(40)
  })
})

describe('what was said follows the text', () => {
  const three = async (documentId: string) => {
    await found(documentId, [{ anchor: '1', caseId: 'normal_way', state: 'answered', criteria: ['1.1'] }, { anchor: '1', caseId: 'no_right', state: 'answered', criteria: ['1.2'] }])
    ok(await say(documentId, 'limits', { state: 'not_needed', reason: 'No amount matters.' }))
  }
  const read = async (documentId: string, title: string = APPROVE.title) => {
    const states = await statesAt(documentId)
    return Object.fromEntries((['normal_way', 'no_right', 'limits'] as const).map((id) => [id, [stateOf(states, title, id)?.state, ...(stateOf(states, title, id)?.criteria ?? [])].join(' ')]))
  }

  test('when the requirement gets another number, another title or another criterion', async () => {
    const documentId = await aPage(await aProject())
    await three(documentId)
    const all = { normal_way: 'answered 1.1', no_right: 'answered 1.2', limits: 'not_needed' }
    expect(await read(documentId)).toEqual(all)
    // under another one: it is number 2 now
    await rewrite(documentId, [LIST, APPROVE])
    expect(await read(documentId)).toEqual({ normal_way: 'answered 2.1', no_right: 'answered 2.2', limits: 'not_needed' })
    // renamed
    await rewrite(documentId, [LIST, { ...APPROVE, title: 'Approve an incoming invoice' }])
    expect(await read(documentId, 'Approve an incoming invoice')).toEqual({ normal_way: 'answered 2.1', no_right: 'answered 2.2', limits: 'not_needed' })
    // a criterion above the others: their numbers move, the answers with them, and the page says that it reads differently now
    await rewrite(documentId, [LIST, { ...APPROVE, title: 'Approve an incoming invoice', criteria: ['WHEN an invoice is opened THE SYSTEM SHALL show its picture.', ...APPROVE.criteria] }])
    expect(await read(documentId, 'Approve an incoming invoice')).toEqual({ normal_way: 'answered 2.2', no_right: 'answered 2.3', limits: 'not_needed' })
    const states = await statesAt(documentId)
    expect([stateOf(states, 'Approve an incoming invoice', 'normal_way')!.isOutdated, stateOf(states, 'Approve an incoming invoice', 'limits')!.isOutdated]).toEqual([true, false])
  })

  test('a criterion that is taken out leaves its case open, and an undo brings the answer back', async () => {
    const documentId = await aPage(await aProject())
    await three(documentId)
    await rewrite(documentId, [{ ...APPROVE, criteria: [APPROVE.criteria[0]!, APPROVE.criteria[2]!] }, LIST])
    expect(await read(documentId)).toEqual({ normal_way: 'answered 1.1', no_right: 'missing', limits: 'not_needed' })
    await rewrite(documentId, [APPROVE, LIST])
    expect(await read(documentId)).toEqual({ normal_way: 'answered 1.1', no_right: 'answered 1.2', limits: 'not_needed' })
    // the whole requirement away and back
    await rewrite(documentId, [LIST])
    expect((await statesAt(documentId)).requirements.map((r) => r.cases.filter((x) => x.state !== 'unchecked').length)).toEqual([0])
    await rewrite(documentId, [LIST, APPROVE])
    expect(await read(documentId)).toEqual({ normal_way: 'answered 2.1', no_right: 'answered 2.2', limits: 'not_needed' })
  })

  test('a criterion of another requirement of the page answers a case too, as long as it stands there', async () => {
    const projectId = await aProject()
    const documentId = await aPage(projectId)
    await found(documentId, [{ anchor: '1', caseId: 'no_right', state: 'answered', criteria: ['2.1'] }])
    const now = async (id = documentId, title: string = APPROVE.title) => {
      const states = await statesAt(id)
      const { state, criteria, isOutdated } = stateOf(states, title, 'no_right')!
      return [state, ...criteria, ...(isOutdated ? ['outdated'] : [])].join(' ')
    }
    expect(await now()).toBe('answered 2.1')
    // the two change places
    await rewrite(documentId, [LIST, APPROVE])
    expect(await now()).toBe('answered 1.1')
    // its words are other ones now: whoever looks is told, as for the requirement's own words
    const STRANGER: Req = { title: 'Pay an invoice', criteria: ['WHEN the day comes THE SYSTEM SHALL pay it.'] }
    await rewrite(documentId, [STRANGER, APPROVE])
    expect(await now()).toBe('answered 1.1 outdated')
    await rewrite(documentId, [LIST, APPROVE])
    expect(await now()).toBe('answered 1.1')
    // it is taken out, and comes back
    await rewrite(documentId, [APPROVE])
    expect(await now()).toBe('missing outdated')
    await rewrite(documentId, [LIST, APPROVE])
    expect(await now()).toBe('answered 1.1')
    // cut out alone it finds nothing that answers it there; together with the other one it does
    const alone = await aPage(projectId, [STRANGER])
    await rewrite(documentId, [LIST])
    await rewrite(alone, [STRANGER, APPROVE])
    expect(await now(alone)).toBe('missing outdated')
    const both = await aPage(projectId, [STRANGER])
    await rewrite(alone, [STRANGER])
    await rewrite(both, [STRANGER, APPROVE, LIST])
    expect(await now(both)).toBe('answered 3.1')
  })

  test('when it is cut out of one page and put into another, whichever is stored first', async () => {
    const OTHER: Req = { title: 'Pay an invoice', criteria: ['WHEN the day comes THE SYSTEM SHALL pay it.'] }
    for (const first of ['cut', 'put'] as const) {
      const projectId = await aProject()
      const [from, to] = [await aPage(projectId), await aPage(projectId, [OTHER])]
      await three(from)
      const cut = () => rewrite(from, [LIST])
      const put = () => rewrite(to, [OTHER, APPROVE])
      if (first === 'cut') { await cut(); await put() } else { await put(); await cut() }
      expect([first, await read(to)]).toEqual([first, { normal_way: 'answered 2.1', no_right: 'answered 2.2', limits: 'not_needed' }])
      const [left] = await w.t.admin`select count(*)::int as n from requirement_case_states where document_id = ${from}`
      expect(left!.n).toBe(0)
    }
  })

  test('a copy, a requirement with only the same title, and another project get nothing', async () => {
    const projectId = await aProject()
    const from = await aPage(projectId)
    await three(from)
    const copy = await aPage(projectId, [LIST])
    await rewrite(copy, [LIST, APPROVE])
    expect(await read(copy)).toEqual({ normal_way: 'unchecked', no_right: 'unchecked', limits: 'unchecked' })
    expect((await read(from)).limits).toBe('not_needed')

    await rewrite(copy, [LIST])
    await rewrite(from, [LIST])
    await rewrite(copy, [LIST, { ...APPROVE, criteria: ['THE SYSTEM SHALL do something else.'] }])
    expect((await read(copy)).limits).toBe('unchecked')
    const elsewhere = await aPage(await aProject(), [LIST])
    await rewrite(elsewhere, [LIST, APPROVE])
    expect((await read(elsewhere)).limits).toBe('unchecked')
  })
})

describe('a large page', () => {
  test('60 requirements with their 13 cases: one query, under 30 ms', async () => {
    const projectId = await aProject()
    const list = await listAt(ofProject(projectId))
    await saved(ofProject(projectId), list, [own('Works without a network'), ...entriesOf(list).slice(1), { id: 'normal_way', on: false }])
    const sixty = Array.from({ length: 60 }, (_, i): Req => ({ title: `${APPROVE.title} of supplier ${i + 1}`, criteria: [...APPROVE.criteria.map((t) => `${t} (${i + 1})`), ...LIST.criteria.map((t) => `${t} (${i + 1})`)] }))
    const documentId = await aPage(projectId, sixty)
    await found(documentId, sixty.flatMap((_, i) => REQUIREMENT_CASE_IDS.map((caseId): FoundCase => ({ anchor: String(i + 1), caseId, state: 'answered', criteria: [`${i + 1}.1`, `${i + 1}.2`] }))))
    const times: number[] = []
    let queries = 0
    await inA(async (tx) => {
      const counted = new Proxy(tx, { get: (t, key) => (key === 'named' ? (...args: Parameters<typeof t.named>) => (queries++, t.named(...args)) : Reflect.get(t, key, t)) })
      for (let i = 0; i < 30; i++) {
        const at = performance.now()
        const p = await readCasedPage(counted, documentId)
        times.push(performance.now() - at)
        expect(p.requirements).toHaveLength(60)
        expect(p.rows.size).toBe(60 * 12)
      }
    })
    expect(queries).toBe(30)
    times.sort((a, b) => a - b)
    console.log(`[DPH-3] list and states of 60 requirements: median ${times[15]!.toFixed(1)} ms, p95 ${times[28]!.toFixed(1)} ms`)
    // the quickest quarter: beside other suites the rest measures the machine
    expect(times[7]!).toBeLessThan(30)
  })
})

describe('who may do what', () => {
  test('everybody of the project reads, admins of the project change its list, Owners and Admins the organisation\'s', async () => {
    const projectId = await aProject()
    const documentId = await aPage(projectId)
    const list = await listAt(ofProject(projectId))
    const change = off(entriesOf(list), 'limits')
    for (const who of [P.viewer, P.commenter, P.editor, P.admin, P.owner]) {
      await listAt(ofProject(projectId), who)
      await listAt(ofOrg(), who)
      await statesAt(documentId, who)
    }
    for (const who of [P.viewer, P.commenter, P.editor]) {
      expect((await save(ofProject(projectId), list, change, who)).status).toBe(403)
      expect((await w.call(who, 'DELETE', ofProject(projectId))).status).toBe(403)
      expect((await save(ofOrg(), await listAt(ofOrg()), change, who)).status).toBe(403)
      expect((await w.call(who, 'DELETE', ofOrg())).status).toBe(403)
    }
    for (const who of [P.viewer, P.commenter]) expect((await say(documentId, 'limits', { state: 'not_needed', reason: 'x' }, who)).status).toBe(403)
    expect((await say(documentId, 'limits', { state: 'not_needed', reason: 'x' }, P.editor)).status).toBe(200)
    // a member of the organisation who is not in the private project, somebody of another organisation, nobody
    for (const [who, status] of [[P.orgEditor, 404], [P.outsider, 404], [null, 401]] as const) {
      const calls = [w.call(who, 'GET', ofProject(projectId)), save(ofProject(projectId), list, change, who), w.call(who, 'DELETE', ofProject(projectId)), w.call(who, 'GET', statesPath(documentId)), say(documentId, 'limits', { state: null }, who)]
      expect((await Promise.all(calls)).map((r) => r.status)).toEqual(calls.map(() => status))
    }
    for (const call of [w.call(P.outsider, 'GET', ofOrg()), save(ofOrg(), list, change, P.outsider), w.call(P.outsider, 'DELETE', ofOrg())]) expect((await call).status).toBe(404)
    // the page of one organisation under the address of another
    expect((await w.call(P.outsider, 'GET', statesPath(documentId, '', c.orgB.id))).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', ofProject(projectId, c.orgB.id))).status).toBe(404)
  })

  test('a guest sees how the cases of their page stand, in its language and with its list, and not who said so or why', async () => {
    const projectId = await aProject()
    const [documentId, other] = [await aPage(projectId), await aPage(projectId)]
    await inA((tx) => putWritingStandard(tx, sctx, ownerActor(), projectId, { requirementIds: 'numbered', terminology: false, behaviourRules: false, language: 'de' }))
    await saved(ofProject(projectId), await listAt(ofProject(projectId)), [own('Works without a network'), ...off(entriesOf(await listAt(ofProject(projectId))), 'dates_languages')])
    await found(documentId, [{ anchor: '1', caseId: 'normal_way', state: 'answered', criteria: ['1.1'] }, { anchor: '1', caseId: 'done_twice', state: 'question', reason: 'Zwickel: what happens the second time?' }])
    ok(await say(documentId, 'limits', { state: 'not_needed', reason: 'Zwickel says no amount matters.' }))
    const thread = async (membersOnly: boolean) => {
      const made = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/documents/${documentId}/comment-threads`, { anchor: { type: 'document' }, body: 'Zwickel, who knows?', membersOnly })
      expect(made.status).toBe(201)
      return made.body.id as string
    }
    const [closed, open] = [await thread(true), await thread(false)]
    ok(await say(documentId, 'two_at_once', { state: 'question', reason: 'Zwickel, who knows?', threadId: closed }))
    ok(await say(documentId, 'taken_back', { state: 'question', reason: 'Zwickel, who knows it?', threadId: open }))
    const [ofPage, ofAll] = [await w.signIn(`cases-page-${Date.now().toString(36)}@client.test`), await w.signIn(`cases-all-${Date.now().toString(36)}@client.test`)]
    for (const [who, more] of [[ofPage, { documentId }], [ofAll, {}]] as const) await guestRows(w.t.admin, { orgId: A, projectId, by: P.owner.userId, userId: who.userId, email: who.email, now: Date.now(), ...more })

    const inside = await statesAt(documentId)
    const states = await statesAt(documentId, ofPage)
    expect(states.cases).toEqual(inside.cases)
    expect(states.cases[0]).toMatchObject({ isOwn: true, name: 'Works without a network' })
    expect(states.cases[1]!.name).toBe(REQUIREMENT_CASES[0]!.texts.de.name)
    // the same but for the words, the names and the comments
    expect(states).toEqual({ ...inside, requirements: inside.requirements.map((r) => ({ ...r, cases: r.cases.map((x) => ({ ...x, reason: null, byName: null, threadId: null })) })) })
    expect(['normal_way', 'done_twice', 'limits', 'two_at_once', 'taken_back', 'no_right'].map((id) => stateOf(states, APPROVE.title, id)!.state)).toEqual(['answered', 'question', 'not_needed', 'question', 'question', 'unchecked'])
    expect((await w.call(ofPage, 'GET', statesPath(other))).status).toBe(404)
    expect((await say(documentId, 'no_right', { state: 'not_needed', reason: 'x' }, ofPage)).status).toBeGreaterThanOrEqual(403)
    // no table is open to them, and somebody else's function call finds nothing
    await w.t.db.withGuest(A, ofPage.userId, async (tx) => {
      expect(await tx.sql`select id from requirement_case_states union all select id from requirement_case_lists union all select id from spec_projects`).toHaveLength(0)
      expect(await tx.sql`select 1 from guest_requirement_cases(${other}::uuid)`).toHaveLength(0)
    })
    expect(await inA((tx) => tx.sql`select 1 from guest_requirement_cases(${documentId}::uuid)`)).toHaveLength(0)

    // a guest of the whole project works with its members: only what stands in a comment for members stays with those
    const whole = await statesAt(documentId, ofAll)
    expect(stateOf(whole, APPROVE.title, 'limits')).toEqual(stateOf(inside, APPROVE.title, 'limits')!)
    expect(stateOf(whole, APPROVE.title, 'taken_back')).toEqual(stateOf(inside, APPROVE.title, 'taken_back')!)
    expect(stateOf(whole, APPROVE.title, 'two_at_once')).toMatchObject({ state: 'question', reason: null, threadId: null })
    expect(stateOf(inside, APPROVE.title, 'two_at_once')).toMatchObject({ state: 'question', reason: 'Zwickel, who knows?', threadId: closed })
  })

  test('while the switch is off nothing changes, and what was said stays readable', async () => {
    const projectId = await aProject()
    const documentId = await aPage(projectId)
    const list = await listAt(ofProject(projectId))
    const mine = await saved(ofProject(projectId), list, off(entriesOf(list), 'done_twice'))
    ok(await say(documentId, 'limits', { state: 'not_needed', reason: 'No amount matters.' }))
    await flip(false)
    try {
      expect(await listAt(ofProject(projectId))).toEqual({ ...mine, enabled: false })
      const states = await statesAt(documentId)
      expect(states.enabled).toBe(false)
      expect(stateOf(states, APPROVE.title, 'limits')!.state).toBe('not_needed')
      const refused = await Promise.all([save(ofProject(projectId), mine, entriesOf(list)), w.call(P.admin, 'DELETE', ofProject(projectId)), save(ofOrg(), await listAt(ofOrg()), entriesOf(mine), P.owner), w.call(P.owner, 'DELETE', ofOrg()), say(documentId, 'two_at_once', { state: 'not_needed', reason: 'x' })])
      expect(refused.map((r) => [r.status, r.body.error?.code])).toEqual(refused.map(() => [403, 'feature_disabled']))
      // the text is followed all the same
      await rewrite(documentId, [LIST, APPROVE])
      expect(stateOf(await statesAt(documentId), APPROVE.title, 'limits')!.state).toBe('not_needed')
    } finally {
      await flip(true)
    }
  })
})

describe('what is kept about it', () => {
  test('the records have ids and numbers, never the words of a case, a requirement or a reason', async () => {
    const projectId = await aProject()
    const documentId = await aPage(projectId, [{ ...APPROVE, title: 'Zwickelpunkt approval' }])
    const list = await listAt(ofProject(projectId))
    await saved(ofProject(projectId), list, [own('Zwickelpunkt case', { question: 'Zwickelpunkt question?' }), ...off(entriesOf(list), 'limits')])
    ok(await w.call(P.editor, 'PUT', statesPath(documentId, '/no_right'), { requirement: { anchor: '1', title: 'Zwickelpunkt approval' }, state: 'not_needed', reason: 'Zwickelpunkt reason', from: null }))
    await found(documentId, [{ anchor: '1', caseId: 'two_at_once', state: 'question', reason: 'Zwickelpunkt doubt?' }])
    ok(await w.call(P.admin, 'DELETE', ofProject(projectId)))
    expect((await audits('specs.requirement_cases.updated')).at(-1)).toEqual({ project_id: projectId, cases: 14, on: 13, own: 1, reworded: 0 })
    expect((await audits('specs.requirement_cases.reset')).at(-1)).toEqual({ project_id: projectId })
    expect((await audits('specs.requirement_case.said')).at(-1)).toEqual({ project_id: projectId, anchor: '1', case_id: 'no_right', state: 'not_needed' })
    expect((await audits('specs.requirement_case.checked')).at(-1)).toEqual({ project_id: projectId, requirements: 1, answered: 0, questions: 1, not_needed: 0, missing: 0 })
    for (const table of ['audit_events', 'spec_activity', 'jobs']) {
      const [n] = await w.t.admin.unsafe(`select count(*)::int as n from ${table} t where t::text like '%Zwickelpunkt%'`)
      expect([table, n!.n]).toEqual([table, 0])
    }
  })

  test('a copy of the project has its list, with the same ids', async () => {
    const projectId = await aProject()
    const list = await listAt(ofProject(projectId))
    const mine = await saved(ofProject(projectId), list, [own('Works without a network'), ...off(entriesOf(list), 'limits')])
    const res = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/copy`, { name: 'Invoices copy', key: `CC${Date.now().toString(36).slice(-3).toUpperCase()}`, visibility: 'private', parts: ['templates'] })
    expect(res.status).toBeLessThan(300)
    const copyId = (res.body.project ?? res.body).id as string
    for (let i = 0; i < 100 && (await listAt(ofProject(copyId), P.owner)).from !== 'project'; i++) await Bun.sleep(50)
    const copied = await listAt(ofProject(copyId), P.owner)
    expect(copied.cases).toEqual(mine.cases)
  })
})
