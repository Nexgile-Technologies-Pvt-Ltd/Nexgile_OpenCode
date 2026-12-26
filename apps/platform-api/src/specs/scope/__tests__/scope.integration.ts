/**
 * SCP-11 on PostgreSQL, through HTTP and the co-editing service: the Scope board of a spec and of a planned release, two
 * people who sort at once, what a requirement needs, the cut that is taken and taken back, the places that follow the
 * text, what a release and a change request keep, what "not now" keeps out of the work items and the checks, who may do what, the switch, and the records (never a
 * title or who said so). The cut itself is worked out by hand in packages/spec-model/src/__tests__/scope.test.ts.
 * Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ChangeEffectNow, DocumentScope, ReleaseCompare, ReleaseContents, SCOPE_LIMITS, ScopeBoard, ScopeRequirement, SpecTraceabilityResult, type ScopeFields } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let service: CollabService
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'orgEditor' | 'outsider', Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'scope')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.orgEditor = c.members.A.editor
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`scope-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], who === 'admin' ? 'admin' : 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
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
}, 120_000)

afterAll(async () => {
  await service?.close()
  await w?.close()
}, 60_000)

const ownerActor = () => ({ userId: P.owner.userId, source: 'person' as const })
const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })

let keys = 0
async function aProject(): Promise<string> {
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, ownerActor(), { name: 'Shop', key: `SC${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: '', visibility: 'private' }, { builtinSkills: false })
    for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, ownerActor(), project.id, P[who].userId, who)
    return project.id
  })
}

const requirements = (titles: readonly string[]) =>
  `# Requirements Document\n\n## Introduction\n\nWords.\n\n## Requirements\n\n${titles
    .map((title, i) => `### Requirement ${i + 1}: ${title}\n\n**User Story:** As a customer, I want this.\n\n#### Acceptance Criteria\n\n1. WHEN a customer asks for number ${i + 1} THEN THE system SHALL answer.\n2. IF it fails THEN THE system SHALL say so for number ${i + 1}.\n`)
    .join('\n')}`
const FOUR = ['Pay by card', 'Pay by invoice', 'Collect points', 'Print a receipt']

interface ASpec {
  projectId: string
  specId: string
  documentId: string
  tasksId: string
}
let specs = 0
async function aSpec(projectId: string, titles: readonly string[] = FOUR, tasks?: string): Promise<ASpec> {
  return inA(async (tx) => {
    const made = await createSpec(tx, sctx, ownerActor(), projectId, { name: `Checkout ${++specs}`, type: 'feature', description: '', markdown: { requirements: requirements(titles), ...(tasks ? { tasks } : {}) } })
    const of = (kind: string) => made.documents.find((d) => d.kind === kind)?.id ?? ''
    return { projectId, specId: made.spec.id, documentId: of('requirements'), tasksId: of('tasks') }
  })
}
const rewrite = (documentId: string, titles: readonly string[]) =>
  applyServerChange(A, documentId, { kind: 'suggestions', actorUserId: P.editor.userId, ref: 'test' }, ({ doc, adapter }) => adapter.applyMarkdown(doc, requirements(titles), 'requirements', 'test'))

const base = (projectId: string, more = '', orgId = A) => `/api/v1/orgs/${orgId}/spec-projects/${projectId}/scope${more}`
const boardOf = async (at: { projectId: string }, of: string, who: Person = P.viewer): Promise<ScopeBoard> => {
  const res = await w.call(who, 'GET', `${base(at.projectId)}?${of}`)
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 200, error: undefined })
  return ScopeBoard.parse(res.body)
}
const board = (s: ASpec, who?: Person) => boardOf(s, `specId=${s.specId}`, who)
const nothing: Record<keyof ScopeFields, null> = { importance: null, value: null, effort: null, saidBy: null }
/** Sets fields of one requirement; `was` is what nobody said yet, where it is left out. */
const say = (s: ASpec, anchor: string, set: ScopeFields, more: Record<string, unknown> = {}, who: Person | null = P.editor) => {
  const was = Object.fromEntries(Object.keys(set).map((k) => [k, nothing[k as keyof ScopeFields]]))
  return w.call(who, 'PATCH', base(s.projectId, '/requirements'), { documentId: s.documentId, anchor, title: '', ...(Object.keys(set).length > 0 ? { set, was } : {}), ...more })
}
const ok = async (res: { status: number; body: unknown }) => {
  expect({ status: res.status, error: (res.body as { error?: unknown }).error }).toEqual({ status: 200, error: undefined })
  return res.body
}
const place = (s: ASpec, anchor: string, title = '') => ({ documentId: s.documentId, anchor, title })
const setPlan = (s: { projectId: string }, of: Record<string, string>, plan: Record<string, unknown>, was: Record<string, unknown> = { capacityDays: null, until: null }, who: Person | null = P.editor) => w.call(who, 'PUT', base(s.projectId, '/plan'), { of, plan: { capacityDays: null, until: null, ...plan }, was })
const cut = (s: { projectId: string }, body: Record<string, unknown>, who: Person | null = P.editor) => w.call(who, 'POST', base(s.projectId, '/cut'), body)
const importances = (b: ScopeBoard) => Object.fromEntries(b.requirements.map((r) => [r.anchor, r.importance]))
const audits = async (action: string, projectId: string) => (await w.t.admin`select details from audit_events where org_id = ${A} and action = ${action} and details->>'project_id' = ${projectId} order by id`).map((r: { details: Record<string, unknown> }) => r.details)

/** Turns the switch `specs.scope` on or off for the organisation. */
const flip = async (on: boolean) => {
  await changeFlag(w.t.db, 'specs.scope', () => ({ enabled: true, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCP-11 test' })
  await Promise.all([w.deps.flags.refresh(), app.deps.flags.refresh()])
}

describe('the board of a spec', () => {
  test('lists every requirement in the order of the text, unsorted until somebody says something', async () => {
    const s = await aSpec(await aProject())
    const b = await board(s)
    expect(b).toMatchObject({ enabled: true, of: { type: 'spec', id: s.specId }, plan: { capacityDays: null, until: null }, settings: { days: { S: 1, M: 3, L: 8 }, mustShare: 60 }, elsewhere: [] })
    expect(b.requirements.map((r) => [r.anchor, r.title])).toEqual(FOUR.map((title, i) => [String(i + 1), title]))
    expect(b.requirements.every((r) => r.importance === null && r.value === null && r.effort === null && r.days === null && r.decided === null && r.needs.length === 0 && r.openItems === 0)).toBe(true)
    // nothing is counted as nought
    expect(b.cut.rows).toEqual([])
    expect(b.cut.unsorted).toHaveLength(4)
  })

  test('keeps what people say: a size counts as the project says, days as they are, and who wrote it down is named', async () => {
    const s = await aSpec(await aProject())
    const first = ScopeRequirement.parse(await ok(await say(s, '1', { importance: 'must', value: 5, effort: { size: 'M' }, saidBy: '  Sales, workshop of 3 May  ' })))
    expect(first).toMatchObject({ anchor: '1', importance: 'must', value: 5, effort: { size: 'M' }, days: 3, saidBy: 'Sales, workshop of 3 May', decided: { byName: expect.any(String) } })
    await ok(await say(s, '2', { effort: { days: 2.5 }, importance: 'could' }))
    // the days of a size are the project's
    await ok(await w.call(P.admin, 'PUT', base(s.projectId, '/settings'), { days: { S: 2, M: 5, L: 13 }, mustShare: 50 }))
    const b = await board(s)
    expect(b.settings).toEqual({ days: { S: 2, M: 5, L: 13 }, mustShare: 50 })
    expect(b.requirements.map((r) => r.days)).toEqual([5, 2.5, null, null])
    expect(b.cut.used).toBe(7.5)
    expect(b.cut.left).toBeNull()
    expect(DocumentScope.parse((await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/documents/${s.documentId}/scope`)).body)).toMatchObject({ enabled: true, settings: { mustShare: 50 }, items: [{ anchor: '1', importance: 'must' }, { anchor: '2', importance: 'could' }] })
    // and a word is taken back
    expect(ScopeRequirement.parse(await ok(await w.call(P.editor, 'PATCH', base(s.projectId, '/requirements'), { ...place(s, '1'), set: { ...nothing }, was: { importance: 'must', value: 5, effort: { size: 'M' }, saidBy: 'Sales, workshop of 3 May' } })))).toMatchObject({ importance: null, days: null, decided: null })
  })

  test('refuses what is not a value, an effort or a line', async () => {
    const s = await aSpec(await aProject())
    const bad: ScopeFields[] = [{ value: 0 }, { value: 6 }, { value: 2.5 }, { effort: { days: 0 } }, { effort: { days: -1 } }, { effort: { days: 1.234 } }, { effort: { days: SCOPE_LIMITS.effortDaysMax + 1 } }, { saidBy: 'a\nb' }, { saidBy: '\u202Eevil' }, { saidBy: 'x'.repeat(SCOPE_LIMITS.saidByChars + 1) }, { importance: 'won’t' as never }, { effort: { size: 'XL' } as never }]
    for (const set of bad) expect({ set, status: (await say(s, '1', set)).status }).toEqual({ set, status: 400 })
    // nothing to change, and a change without what stood there
    expect((await say(s, '1', {})).status).toBe(400)
    expect((await w.call(P.editor, 'PATCH', base(s.projectId, '/requirements'), { ...place(s, '1'), set: { value: 3 } })).status).toBe(400)
    await ok(await say(s, '1', { saidBy: '👩‍🚀'.repeat(20), effort: { days: SCOPE_LIMITS.effortDaysMax }, value: 1 }))
    await ok(await say(s, '2', { saidBy: 'قسم المبيعات · 営業部', effort: { days: 0.01 } }))
    expect((await board(s)).requirements.slice(0, 2).map((r) => [r.saidBy, r.days])).toEqual([['👩‍🚀'.repeat(20), 10_000], ['قسم المبيعات · 営業部', 0.01]])
    // an empty line is none
    await ok(await say(s, '3', { saidBy: '   ' , value: 2 }))
    expect((await board(s)).requirements[2]!.saidBy).toBeNull()
  })

  test('names a requirement by its words when its number is another one by now, and says when it is gone', async () => {
    const s = await aSpec(await aProject())
    // the page still shows "2 Pay by invoice"; meanwhile a requirement was put before it
    await rewrite(s.documentId, ['Pay by card', 'Pay by voucher', 'Pay by invoice', 'Collect points', 'Print a receipt'])
    expect(await ok(await say(s, '2', { value: 4 }, { title: 'Pay by invoice' }))).toMatchObject({ anchor: '3', title: 'Pay by invoice', value: 4 })
    const gone = await say(s, '9', { value: 4 }, { title: 'Pay by telegram' })
    expect({ status: gone.status, code: gone.body.error.code, reason: gone.body.error.details.reason }).toEqual({ status: 409, code: 'stale_revision', reason: 'requirement_gone' })
    // a document of another project, or none at all
    const other = await aSpec(await aProject())
    for (const documentId of [other.documentId, s.tasksId || crypto.randomUUID()]) expect((await w.call(P.editor, 'PATCH', base(s.projectId, '/requirements'), { ...place(s, '1'), documentId, set: { value: 3 }, was: { value: null } })).status).toBe(400)
  })
})

describe('two people at once', () => {
  test('one sorts and one estimates the same requirement: both are kept', async () => {
    const s = await aSpec(await aProject())
    const [a, b] = await Promise.all([say(s, '1', { importance: 'must' }), say(s, '1', { effort: { days: 4 } }, {}, P.admin)])
    expect([a.status, b.status]).toEqual([200, 200])
    expect((await board(s)).requirements[0]).toMatchObject({ importance: 'must', effort: { days: 4 } })
  })

  test('two sort the same requirement: one is told that the other was first, and nothing is lost', async () => {
    const s = await aSpec(await aProject())
    const answers = await Promise.all([say(s, '1', { importance: 'must' }), say(s, '1', { importance: 'could' }, {}, P.admin)])
    expect(answers.map((r) => r.status).sort()).toEqual([200, 409])
    const second = answers.find((r) => r.status === 409)!
    expect(second.body.error).toMatchObject({ code: 'stale_revision', details: { reason: 'changed', field: 'importance' } })
    const won = answers[0]!.status === 200 ? 'must' : 'could'
    expect((await board(s)).requirements[0]!.importance).toBe(won)
    // the same word twice (a double click) is no clash
    await ok(await say(s, '1', { importance: won }))
    expect(await audits('specs.scope.changed', s.projectId)).toHaveLength(1)
  })

  test('forty at once on eight requirements: every one of them stands', async () => {
    const titles = Array.from({ length: 8 }, (_, i) => `Number ${i + 1} of eight`)
    const s = await aSpec(await aProject(), titles)
    const set: ScopeFields[] = [{ importance: 'should' }, { value: 3 }, { effort: { size: 'S' } }, { saidBy: 'Support' }]
    const answers = await Promise.all(titles.flatMap((_, i) => [...set.map((f, n) => say(s, String(i + 1), f, {}, n % 2 ? P.admin : P.editor)), ...(i > 0 ? [say(s, String(i + 1), {}, { addNeeds: [place(s, '1')] })] : [])]))
    expect(answers.map((r) => r.status).filter((x) => x !== 200)).toEqual([])
    const { requirements: all } = await board(s)
    expect(all.map((r) => [r.importance, r.value, r.effort, r.saidBy, r.needs.length])).toEqual(titles.map((_, i) => ['should', 3, { size: 'S' }, 'Support', i > 0 ? 1 : 0]))
    expect((await w.t.admin`select count(*)::int as n from requirement_scope where document_id = ${s.documentId}`)[0].n).toBe(8)
  })

  test('two set the days there are: the second hears of the first', async () => {
    const s = await aSpec(await aProject())
    const answers = await Promise.all([setPlan(s, { specId: s.specId }, { capacityDays: 40 }), setPlan(s, { specId: s.specId }, { capacityDays: 50 }, undefined, P.admin)])
    expect(answers.map((r) => r.status).sort()).toEqual([200, 409])
    // the date is another field: it gets through beside the days
    const days = answers[0]!.status === 200 ? 40 : 50
    expect(ScopeBoard.parse(await ok(await setPlan(s, { specId: s.specId }, { capacityDays: days, until: '2027-03-31' }, { capacityDays: null, until: null }))).plan).toEqual({ capacityDays: days, until: '2027-03-31' })
  })
})

describe('what a requirement needs', () => {
  test('is kept both ways, also of another spec of the project, and never in a circle', async () => {
    const projectId = await aProject()
    const [s, other] = [await aSpec(projectId), await aSpec(projectId, ['Sign in'])]
    await ok(await say(s, '3', {}, { addNeeds: [place(s, '1', 'Pay by card'), place(other, '1')] }))
    const b = await board(s)
    const key = (at: ASpec, anchor: string) => `${at.documentId} ${anchor}`
    expect(b.requirements[2]!.needs.sort()).toEqual([key(s, '1'), key(other, '1')].sort())
    expect(b.elsewhere).toEqual([{ key: key(other, '1'), documentId: other.documentId, specTitle: expect.any(String), anchor: '1', title: 'Sign in', importance: null }])
    // twice is once
    await ok(await say(s, '3', {}, { addNeeds: [place(s, '1')] }))
    expect((await board(s)).requirements[2]!.needs).toHaveLength(2)
    // itself, and the way back, also over a third
    const refused = async (res: Promise<{ status: number; body: { error?: { code: string; details: unknown } } }>, reason: string) => {
      const r = await res
      expect([r.status, r.body.error]).toMatchObject([422, { code: 'scope_need_invalid', details: { reason } }] as never)
    }
    await refused(say(s, '3', {}, { addNeeds: [place(s, '3')] }), 'itself')
    await refused(say(s, '1', {}, { addNeeds: [place(s, '3')] }), 'loop')
    await ok(await say(s, '1', {}, { addNeeds: [place(s, '4')] }))
    await refused(say(s, '4', { value: 2 }, { addNeeds: [place(s, '3')] }), 'loop')
    // refused as a whole: the value was not kept either
    expect((await board(s)).requirements[3]!.value).toBeNull()
    // taken away again
    await ok(await say(s, '3', {}, { removeNeeds: [place(s, '1')] }))
    expect((await board(s)).requirements[2]!.needs).toEqual([key(other, '1')])
    await ok(await say(s, '1', {}, { removeNeeds: [place(s, '4')] }))
    await ok(await say(s, '4', {}, { addNeeds: [place(s, '3')] }))
  })

  test('two people who make a circle at the same moment: only one of them can', async () => {
    const s = await aSpec(await aProject())
    const answers = await Promise.all([say(s, '1', {}, { addNeeds: [place(s, '2')] }), say(s, '2', {}, { addNeeds: [place(s, '1')] }, P.admin)])
    expect(answers.map((r) => r.status).sort()).toEqual([200, 422])
  })

  test('at most as many as the limit says', async () => {
    const titles = Array.from({ length: SCOPE_LIMITS.needs + 2 }, (_, i) => `Thing ${i + 1}`)
    const s = await aSpec(await aProject(), titles)
    const all = titles.slice(1).map((_, i) => place(s, String(i + 2)))
    expect((await say(s, '1', {}, { addNeeds: all })).status).toBe(400)
    await ok(await say(s, '1', {}, { addNeeds: all.slice(0, SCOPE_LIMITS.needs) }))
    expect((await say(s, '1', {}, { addNeeds: all.slice(SCOPE_LIMITS.needs) })).body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'needs_per_requirement', max: SCOPE_LIMITS.needs } })
  })
})

describe('the cut', () => {
  /** Must 1 (3 days), should 2 (4) which needs 4 (2, "not now"), could 3 (8). */
  async function sorted(): Promise<ASpec> {
    const s = await aSpec(await aProject())
    await ok(await say(s, '1', { importance: 'must', effort: { days: 3 }, value: 5 }))
    await ok(await say(s, '2', { importance: 'should', effort: { days: 4 }, value: 4 }, { addNeeds: [place(s, '4')] }))
    await ok(await say(s, '3', { importance: 'could', effort: { size: 'L' }, value: 2 }))
    await ok(await say(s, '4', { importance: 'not_now', effort: { days: 2 } }))
    return s
  }

  test('says what fits, brings back what is needed, and is a person’s to take and to take back', async () => {
    const s = await sorted()
    const planned = ScopeBoard.parse(await ok(await setPlan(s, { specId: s.specId }, { capacityDays: 10, until: '2027-03-31' })))
    const [k1, k2, k3, k4] = ['1', '2', '3', '4'].map((a) => `${s.documentId} ${a}`)
    expect(planned.cut).toMatchObject({ used: 9, left: 1, withoutEffort: [], unsorted: [] })
    expect(planned.cut.rows.map((r) => [r.key, r.state, r.returns, r.neededBy])).toEqual([[k1, 'in', false, null], [k4, 'in', true, k2], [k2, 'in', false, null], [k3, 'out', false, null]] as never)
    // looked at, and nothing is moved by looking
    expect(importances(await board(s))).toEqual({ '1': 'must', '2': 'should', '3': 'could', '4': 'not_now' })
    const taken = ScopeBoard.parse(await ok(await cut(s, { action: 'take', of: { specId: s.specId }, digest: planned.digest, takeAlso: false })))
    expect(importances(taken)).toEqual({ '1': 'must', '2': 'should', '3': 'not_now', '4': 'should' })
    expect(taken.requirements.map((r) => r.cutFrom)).toEqual([null, null, 'could', 'not_now'])
    expect(await audits('specs.scope.cut_taken', s.projectId)).toEqual([{ project_id: s.projectId, spec_id: s.specId, left_out: 1, returned: 1, capacity_days: 10 }])
    // a second click takes the same cut of an old page
    expect((await cut(s, { action: 'take', of: { specId: s.specId }, digest: planned.digest, takeAlso: false })).body.error).toMatchObject({ code: 'stale_revision', details: { reason: 'changed' } })
    const back = ScopeBoard.parse(await ok(await cut(s, { action: 'undo', of: { specId: s.specId } })))
    expect(importances(back)).toEqual({ '1': 'must', '2': 'should', '3': 'could', '4': 'not_now' })
    expect(back.requirements.every((r) => r.cutFrom === null)).toBe(true)
    // nothing left to take back
    await ok(await cut(s, { action: 'undo', of: { specId: s.specId } }))
    expect(await audits('specs.scope.cut_undone', s.projectId)).toEqual([{ project_id: s.projectId, spec_id: s.specId, restored: 2 }])
  })

  test('what somebody sorted by hand after the cut stays when it is taken back; two cuts go back to before the first', async () => {
    const s = await sorted()
    let b = ScopeBoard.parse(await ok(await setPlan(s, { specId: s.specId }, { capacityDays: 10 })))
    b = ScopeBoard.parse(await ok(await cut(s, { action: 'take', of: { specId: s.specId }, digest: b.digest, takeAlso: false })))
    b = ScopeBoard.parse(await ok(await setPlan(s, { specId: s.specId }, { capacityDays: 5 }, { capacityDays: 10, until: null })))
    b = ScopeBoard.parse(await ok(await cut(s, { action: 'take', of: { specId: s.specId }, digest: b.digest, takeAlso: false })))
    expect(importances(b)).toEqual({ '1': 'must', '2': 'not_now', '3': 'not_now', '4': 'not_now' })
    // 4 was "not now" before the first cut: there is nothing to take back of it
    expect(b.requirements.map((r) => r.cutFrom)).toEqual([null, 'should', 'could', null])
    await ok(await w.call(P.admin, 'PATCH', base(s.projectId, '/requirements'), { ...place(s, '2'), set: { importance: 'could' }, was: { importance: 'not_now' } }))
    b = ScopeBoard.parse(await ok(await cut(s, { action: 'undo', of: { specId: s.specId } })))
    expect(importances(b)).toEqual({ '1': 'must', '2': 'could', '3': 'could', '4': 'not_now' })
  })

  test('is refused when anything changed since the person looked, and without days', async () => {
    const s = await sorted()
    expect((await cut(s, { action: 'take', of: { specId: s.specId }, digest: (await board(s)).digest, takeAlso: false })).status).toBe(400)
    const { digest } = ScopeBoard.parse(await ok(await setPlan(s, { specId: s.specId }, { capacityDays: 10 })))
    await ok(await w.call(P.admin, 'PATCH', base(s.projectId, '/requirements'), { ...place(s, '3'), set: { value: 5 }, was: { value: 2 } }))
    expect((await cut(s, { action: 'take', of: { specId: s.specId }, digest, takeAlso: false })).status).toBe(409)
    expect(importances(await board(s))['3']).toBe('could')
  })

  test('one without an effort is listed apart, never counted as nought, and never moved', async () => {
    const s = await aSpec(await aProject())
    await ok(await say(s, '1', { importance: 'must', effort: { days: 5 } }))
    await ok(await say(s, '2', { importance: 'must', value: 5 }))
    await ok(await say(s, '3', { importance: 'could', effort: { days: 1 } }))
    const b = ScopeBoard.parse(await ok(await setPlan(s, { specId: s.specId }, { capacityDays: 5 })))
    expect(b.cut).toMatchObject({ used: 5, left: 0, withoutEffort: [`${s.documentId} 2`], unsorted: [`${s.documentId} 4`] })
    expect(b.cut.rows.map((r) => r.key)).not.toContain(`${s.documentId} 2`)
    expect(importances(ScopeBoard.parse(await ok(await cut(s, { action: 'take', of: { specId: s.specId }, digest: b.digest, takeAlso: false }))))).toEqual({ '1': 'must', '2': 'must', '3': 'not_now', '4': null })
  })
})

describe('a planned release', () => {
  const release = async (projectId: string, body: Record<string, unknown>) => {
    const res = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/releases`, body)
    expect(res.status).toBe(201)
    return res.body.release as { id: string; version: number }
  }

  test('has a board of everything it takes, with its own date and its own days; a frozen one has none', async () => {
    const projectId = await aProject()
    const [one, two, three] = [await aSpec(projectId), await aSpec(projectId, ['Sign in']), await aSpec(projectId, ['Sign out'])]
    const r = await release(projectId, { name: 'Spring', kind: 'release', date: '2027-04-01', scope: { type: 'specs', specIds: [one.specId, two.specId] } })
    const of = { releaseId: r.id }
    let b = await boardOf({ projectId }, `releaseId=${r.id}`)
    expect(b.of).toEqual({ type: 'release', id: r.id, title: 'Spring' })
    expect(b.plan).toEqual({ capacityDays: null, until: '2027-04-01' })
    expect(b.requirements.map((x) => x.specId)).toEqual([...FOUR.map(() => one.specId), two.specId])
    expect(b.specs.map((x) => x.id)).not.toContain(three.specId)
    b = ScopeBoard.parse(await ok(await setPlan({ projectId }, of, { capacityDays: 12, until: '2030-01-01' }, { capacityDays: null, until: '2027-04-01' })))
    // the date stays the release's own
    expect(b.plan).toEqual({ capacityDays: 12, until: '2027-04-01' })
    // the spec has days of its own
    expect((await board(one)).plan.capacityDays).toBeNull()
    expect((await audits('specs.scope.plan_set', projectId)).at(-1)).toEqual({ project_id: projectId, release_id: r.id, capacity_days: 12, until: '2027-04-01' })
    const frozen = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-releases/${r.id}/freeze`, { version: r.version })
    expect(frozen.status).toBeLessThan(300)
    for (const res of [await w.call(P.editor, 'GET', `${base(projectId)}?releaseId=${r.id}`), await setPlan({ projectId }, of, { capacityDays: 1 }), await cut({ projectId }, { action: 'undo', of })]) expect([res.status, res.body.error.code]).toEqual([409, 'release_frozen'])
  })

  test('a spec and a release of another project, and neither of them, are refused', async () => {
    const [projectId, other] = [await aProject(), await aProject()]
    const theirs = await aSpec(other)
    const r = await release(other, { name: 'Theirs', kind: 'release', scope: { type: 'project' } })
    for (const q of [`specId=${theirs.specId}`, `releaseId=${r.id}`, `specId=${crypto.randomUUID()}`]) expect((await w.call(P.editor, 'GET', `${base(projectId)}?${q}`)).status).toBe(404)
    for (const q of ['', `specId=${theirs.specId}&releaseId=${r.id}`]) expect((await w.call(P.editor, 'GET', `${base(projectId)}?${q}`)).status).toBe(400)
    expect((await setPlan({ projectId }, { specId: theirs.specId }, { capacityDays: 3 })).status).toBe(404)
  })

  test('a spec without requirements has an empty board', async () => {
    const projectId = await aProject()
    const spec = await inA((tx) => createSpec(tx, sctx, ownerActor(), projectId, { name: 'A bug', type: 'bugfix', description: '' }))
    const b = await boardOf({ projectId }, `specId=${spec.spec.id}`)
    expect([b.requirements, b.cut.rows, b.specs]).toEqual([[], [], []])
  })
})

describe('releases and change requests', () => {
  const freeze = async (projectId: string, name: string, kind = 'baseline') => {
    const res = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/releases`, { name, kind, freeze: true, scope: { type: 'project' } })
    expect(res.status).toBe(201)
    return res.body.release.id as string
  }
  const contents = async (id: string) => ReleaseContents.parse((await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-releases/${id}/contents`)).body)
  const compare = async (id: string, to = 'current') => ReleaseCompare.parse((await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-releases/${id}/compare?to=${to}`)).body)

  test('a release keeps what was decided when it was frozen, and says later what is decided otherwise', async () => {
    const s = await aSpec(await aProject())
    expect((await contents(await freeze(s.projectId, 'Before'))).requirementScope).toBeUndefined()
    await ok(await w.call(P.admin, 'PUT', base(s.projectId, '/settings'), { days: { S: 1, M: 4, L: 9 }, mustShare: 60 }))
    await ok(await say(s, '1', { importance: 'must', effort: { size: 'M' }, value: 5, saidBy: 'Sales' }))
    await ok(await say(s, '2', { importance: 'should', effort: { days: 2.5 } }))
    // who said it alone is no decision, and what another one needs is none either
    await ok(await say(s, '3', { saidBy: 'Support' }, { addNeeds: [place(s, '4')] }))
    const id = await freeze(s.projectId, 'June')
    const kept = [
      { documentId: s.documentId, specId: s.specId, anchor: '1', title: 'Pay by card', importance: 'must', value: 5, effort: { size: 'M' }, days: 4, saidBy: 'Sales' },
      { documentId: s.documentId, specId: s.specId, anchor: '2', title: 'Pay by invoice', importance: 'should', value: null, effort: { days: 2.5 }, days: 2.5 },
    ]
    expect((await contents(id)).requirementScope).toEqual(kept as never)
    expect(await compare(id)).toMatchObject({ complete: true, counts: { requirements: { changed: 0 } } })
    expect((await compare(id)).scope).toBeUndefined()

    // 1 is left out, 2 is gone from the text (which the requirements say), 3 has its number and is decided now
    await ok(await w.call(P.editor, 'PATCH', base(s.projectId, '/requirements'), { ...place(s, '1'), set: { importance: 'not_now' }, was: { importance: 'must' } }))
    await rewrite(s.documentId, ['Pay by card', 'Collect points', 'Print a receipt'])
    await ok(await say(s, '2', { importance: 'could' }))
    const now = await compare(id)
    expect(now.counts.scope).toBe(2)
    expect(now.scope!.map((x) => [x.id, x.title, x.from?.importance ?? null, x.to?.importance ?? null])).toEqual([['1', 'Pay by card', 'must', 'not_now'], ['2', 'Collect points', null, 'could']])
    // the release says what it said
    expect((await contents(id)).requirementScope).toEqual(kept as never)
    expect((await compare(id, await freeze(s.projectId, 'July'))).scope).toEqual(now.scope!)
  })

  test('a change request says what was decided about each requirement it touches, and hears of another decision', async () => {
    const s = await aSpec(await aProject())
    await ok(await say(s, '1', { importance: 'must', effort: { size: 'L' }, value: 4 }))
    const at = `/api/v1/orgs/${A}/spec-projects/${s.projectId}/change-requests`
    const made = await w.call(P.editor, 'POST', at, { title: 'Pay later', askedBy: 'Sales', why: 'Asked for', what: 'An invoice', effortDays: 2, dateStays: true, places: [{ documentId: s.documentId, anchor: '1', change: 'changed' }, { documentId: s.documentId, anchor: '2', change: 'changed' }] })
    expect({ status: made.status, error: made.body.error }).toEqual({ status: 201, error: undefined })
    const { request } = made.body
    const effect = async () => ChangeEffectNow.parse((await w.call(P.viewer, 'GET', `${at}/${request.number}/effect`)).body)
    const lines = (await effect()).effect.documents[0]!.requirements
    expect(lines.map((r) => [r.anchor, r.decision ?? null])).toEqual([['1', { importance: 'must', value: 4, effort: { size: 'L' }, days: 8 }], ['2', null]])
    const sent = await w.call(P.editor, 'POST', `${at}/${request.number}/send`, { version: request.version })
    expect({ status: sent.status, error: sent.body.error }).toEqual({ status: 200, error: undefined })
    expect((await effect()).differs).toBe(false)
    await ok(await w.call(P.editor, 'PATCH', base(s.projectId, '/requirements'), { ...place(s, '1'), set: { importance: 'not_now' }, was: { importance: 'must' } }))
    expect((await effect()).differs).toBe(true)
  })
})

describe('the text changes', () => {
  test('what was decided follows a requirement that is renumbered or renamed, and waits while it is gone', async () => {
    const s = await aSpec(await aProject())
    await ok(await say(s, '2', { importance: 'must', effort: { days: 4 }, saidBy: 'Finance' }))
    await ok(await say(s, '3', { importance: 'not_now' }, { addNeeds: [place(s, '2')] }))
    const at = async () => (await board(s)).requirements.flatMap((r) => (r.importance ? [[r.anchor, r.title, r.importance, r.needs.map((k) => k.split(' ')[1])]] : []))
    await rewrite(s.documentId, ['Pay by voucher', ...FOUR])
    expect(await at()).toEqual([['3', 'Pay by invoice', 'must', []], ['4', 'Collect points', 'not_now', ['3']]])
    await rewrite(s.documentId, ['Pay by voucher', 'Pay by card', 'Pay by an open invoice', 'Collect points', 'Print a receipt'])
    expect((await at())[0]).toEqual(['3', 'Pay by an open invoice', 'must', []])
    // gone with its text, and what needs it says nothing of it
    await rewrite(s.documentId, ['Pay by voucher', 'Pay by card', 'Collect points', 'Print a receipt'])
    expect(await at()).toEqual([['3', 'Collect points', 'not_now', []]])
    // and there again when somebody undoes that
    await rewrite(s.documentId, ['Pay by voucher', 'Pay by card', 'Pay by an open invoice', 'Collect points', 'Print a receipt'])
    expect(await at()).toEqual([['3', 'Pay by an open invoice', 'must', []], ['4', 'Collect points', 'not_now', ['3']]])
  })
})

describe('what is "not now"', () => {
  const TASKS = ['# Implementation Plan', '', '- [ ] 1. Cards', '  - _Requirements: 1.1, 1.2_', '- [ ] 2. Invoices', '  - [ ] 2.1 The form', '    - _Requirements: 2.1_', '  - [ ] 2.2 The letter', '    - _Requirements: 2.2_', '- [ ] 3. Points and cards', '  - _Requirements: 3.1, 1.2_', '- [ ] 4. Tidy up', ''].join('\n')
  const generate = async (s: ASpec) => (await ok(await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/specs/${s.specId}/work-items/generate`))) as { created: number | string[]; notNow: number }
  const items = async (s: ASpec) => (await w.t.admin`select title from work_items where spec_id = ${s.specId} order by number`).map((r: { title: string }) => r.title)

  test('no work item is made for it; the lines stay, and an item is made once it is wanted again', async () => {
    const s = await aSpec(await aProject(), FOUR, TASKS)
    await ok(await say(s, '2', { importance: 'not_now' }))
    await ok(await say(s, '3', { importance: 'not_now' }))
    expect((await generate(s)).notNow).toBe(3)
    // 3 is for requirement 1 too: it is made
    expect(await items(s)).toEqual(['Cards', 'Points and cards', 'Tidy up'])
    // by hand neither, with words that say so
    const make = (requirementIds: string[]) => w.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${s.projectId}/work-items`, { title: 'By hand', specId: s.specId, requirementIds })
    expect((await make(['2.1'])).body.error).toMatchObject({ code: 'requirement_not_now', details: { requirementIds: ['2.1'] } })
    expect((await make(['2.1', '1.1'])).status).toBe(201)
    // two of the open items are for requirement 1 and one of them for 2 as well
    expect((await board(s)).requirements.map((r) => r.openItems)).toEqual([3, 1, 1, 0])
    await ok(await w.call(P.editor, 'PATCH', base(s.projectId, '/requirements'), { ...place(s, '2'), set: { importance: 'should' }, was: { importance: 'not_now' } }))
    expect((await generate(s)).notNow).toBe(0)
    expect((await items(s)).slice(4)).toEqual(['Invoices', 'The form', 'The letter'])
  })

  test('a coding agent makes no item of it either, and hears why; with the switch off it does', async () => {
    const s = await aSpec(await aProject(), FOUR, TASKS)
    await ok(await say(s, '2', { importance: 'not_now' }))
    const { key } = (await w.t.admin`select key from spec_projects where id = ${s.projectId}`)[0] as { key: string }
    const slug = (await board(s)).specs[0]!.slug
    const make = async (criteria: string[]) => {
      const grant = await issueTestGrant({ db: w.t.db, userId: P.editor.userId, scopes: ['specs:read', 'specs:write'], resources: ['/mcp'], now: new Date(w.clock.now) })
      const client = new Client({ name: 'Scope test', version: '1.0.0' })
      await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
      try {
        const r = await client.callTool({ name: 'create_work_item', arguments: { project: key, spec: slug, title: `For ${criteria.join(' and ')}`, criteria } })
        return r.isError ? (r.structuredContent as { code: string; message: string }) : null
      } finally {
        await client.close()
      }
    }
    expect(await make(['2.1', `${slug}:2.2`])).toMatchObject({ code: 'invalid_input', message: expect.stringContaining('The team left out for now what these criteria are about ("not now" on the Scope board): 2.1, 2.2 (criteria).') })
    expect(await items(s)).toEqual([])
    // one that is for something wanted as well is made, as everywhere else
    expect(await make(['2.1', '1.1'])).toBeNull()
    await flip(false)
    try {
      expect(await make(['2.1'])).toBeNull()
    } finally {
      await flip(true)
    }
    expect(await items(s)).toEqual(['For 2.1 and 1.1', 'For 2.1'])
  })

  test('nobody is told that no task covers it', async () => {
    const s = await aSpec(await aProject(), FOUR, TASKS)
    const trace = async () => SpecTraceabilityResult.parse((await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/specs/${s.specId}/traceability`)).body)
    const uncovered = async () => ((await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/specs/${s.specId}/checks`)).body.findings as Array<{ code: string }>).filter((f) => f.code === 'SPEC104').length
    // 3.2, 4.1 and 4.2
    expect(await uncovered()).toBe(3)
    expect((await trace()).covered).toBe(5)
    await ok(await say(s, '4', { importance: 'not_now' }))
    expect(await uncovered()).toBe(1)
    const now = await trace()
    expect(now).toMatchObject({ covered: 5, total: 8 })
    expect(now.criteria.filter((x) => x.notNow).map((x) => x.id)).toEqual(['4.1', '4.2'])
  })
})

describe('beside a document, and for an agent that reads it', () => {
  const TASKS = '# Implementation Plan\n\n- [ ] 1. Cards\n  - _Requirements: 1.1_\n'
  const beside = async (documentId: string) => {
    const res = await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/documents/${documentId}/scope`)
    return res.status === 200 ? DocumentScope.parse(res.body) : res.status
  }

  test('every document of a spec says what was decided about the requirements of that spec', async () => {
    const s = await aSpec(await aProject(), FOUR, TASKS)
    const slug = (await board(s)).specs[0]!.slug
    expect(await beside(s.tasksId)).toMatchObject({ enabled: true, specSlug: slug, items: [] })
    await ok(await say(s, '2', { importance: 'not_now' }))
    for (const id of [s.documentId, s.tasksId]) expect(await beside(id)).toMatchObject({ specSlug: slug, items: [{ documentId: s.documentId, anchor: '2', importance: 'not_now' }] })
    // a bug report has no requirements, and a document of the project no spec
    const made = await inA(async (tx) => {
      const bug = await createSpec(tx, sctx, ownerActor(), s.projectId, { name: 'Total is wrong', type: 'bugfix', description: '' })
      const steering = await createProjectDoc(tx, sctx, ownerActor(), s.projectId, { kind: 'steering', name: 'tech', title: 'Tech' })
      return { bug: bug.documents[0]!.id, steering: steering.id }
    })
    expect(await beside(made.bug)).toMatchObject({ items: [] })
    expect(await beside(made.steering)).toBe(404)
  })

  test('somebody a document is only shared with hears nothing of what was decided', async () => {
    const s = await aSpec(await aProject())
    await ok(await say(s, '2', { importance: 'not_now' }))
    expect((await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/documents/${s.documentId}/shares/${P.orgEditor.userId}`, { role: 'commenter' })).status).toBeLessThan(300)
    expect((await w.call(P.orgEditor, 'GET', `/api/v1/orgs/${A}/documents/${s.documentId}`)).status).toBe(200)
    expect((await w.call(P.orgEditor, 'GET', `/api/v1/orgs/${A}/documents/${s.documentId}/scope`)).status).toBe(404)
  })

  test('read_spec_document names the requirements that are "not now", with the requirements only', async () => {
    const s = await aSpec(await aProject(), FOUR, TASKS)
    const read = async (document: string, more: Record<string, unknown> = {}) => {
      const grant = await issueTestGrant({ db: w.t.db, userId: P.viewer.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
      const client = new Client({ name: 'Scope test', version: '1.0.0' })
      await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
      try {
        const r = await client.callTool({ name: 'read_spec_document', arguments: { document, ...more } })
        return { note: SPECS_MCP_TOOLS.read_spec_document.output.parse(r.structuredContent).notNow, text: (r.content as Array<{ text?: string }>).map((x) => x.text ?? '').join('\n') }
      } finally {
        await client.close()
      }
    }
    await ok(await say(s, '1', { importance: 'must' }))
    expect(await read(s.documentId)).toMatchObject({ note: undefined, text: expect.not.stringContaining('left these requirements out') })
    await ok(await say(s, '4', { importance: 'not_now' }))
    await ok(await say(s, '2', { importance: 'not_now' }))
    expect(await read(s.documentId)).toMatchObject({ note: { requirements: ['2', '4'], total: 2 }, text: expect.stringContaining('the team left these requirements out for now: 2, 4.') })
    expect((await read(s.tasksId)).note).toBeUndefined()
    // a later page of the same document does not say it again
    expect((await read(s.documentId, { offset: 10 })).note).toBeUndefined()
  })
})

describe('who may do what', () => {
  test('whoever reads the project reads the board; editors sort; the settings are for its managers', async () => {
    const s = await aSpec(await aProject())
    const { digest } = ScopeBoard.parse(await ok(await setPlan(s, { specId: s.specId }, { capacityDays: 3 })))
    const calls = (who: Person | null, orgId = A) => ({
      read: () => w.call(who, 'GET', `${base(s.projectId, '', orgId)}?specId=${s.specId}`),
      document: () => w.call(who, 'GET', `/api/v1/orgs/${orgId}/documents/${s.documentId}/scope`),
      set: () => w.call(who, 'PATCH', base(s.projectId, '/requirements', orgId), { ...place(s, '1'), set: { importance: 'must' }, was: { importance: 'must' } }),
      plan: () => w.call(who, 'PUT', base(s.projectId, '/plan', orgId), { of: { specId: s.specId }, plan: { capacityDays: 3, until: null }, was: { capacityDays: 3, until: null } }),
      cut: () => w.call(who, 'POST', base(s.projectId, '/cut', orgId), { action: 'undo', of: { specId: s.specId } }),
      settings: () => w.call(who, 'PUT', base(s.projectId, '/settings', orgId), { days: { S: 1, M: 3, L: 8 }, mustShare: 60 }),
    })
    expect(digest).toHaveLength(64)
    await ok(await say(s, '1', { importance: 'must' }))
    const statuses = async (who: Person | null, orgId = A) => Object.fromEntries(await Promise.all(Object.entries(calls(who, orgId)).map(async ([name, call]) => [name, (await call()).status] as const)))
    const all = (read: number, write: number, manage: number) => ({ read, document: read, set: write, plan: write, cut: write, settings: manage })
    expect(await statuses(P.owner)).toEqual(all(200, 200, 200))
    expect(await statuses(P.admin)).toEqual(all(200, 200, 200))
    expect(await statuses(P.editor)).toEqual(all(200, 200, 403))
    expect(await statuses(P.commenter)).toEqual(all(200, 403, 403))
    expect(await statuses(P.viewer)).toEqual(all(200, 403, 403))
    // not a member of this private project; another organisation; signed out
    expect(await statuses(P.orgEditor)).toEqual(all(404, 404, 404))
    expect(await statuses(P.outsider)).toEqual(all(404, 404, 404))
    expect(await statuses(P.outsider, c.orgB.id)).toEqual(all(404, 404, 404))
    expect(await statuses(null)).toEqual(all(401, 401, 401))
  })

  test('with the switch off nothing changes, what was decided can be read, and "not now" keeps nothing out', async () => {
    const s = await aSpec(await aProject(), FOUR, '# Implementation Plan\n\n- [ ] 1. Invoices\n  - _Requirements: 2.1_\n')
    await ok(await say(s, '2', { importance: 'not_now' }))
    await flip(false)
    try {
      expect((await say(s, '1', { importance: 'must' })).body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'specs.scope' } })
      for (const res of [await setPlan(s, { specId: s.specId }, { capacityDays: 1 }), await cut(s, { action: 'undo', of: { specId: s.specId } }), await w.call(P.owner, 'PUT', base(s.projectId, '/settings'), { days: { S: 1, M: 2, L: 3 }, mustShare: 9 })]) expect(res.body.error.code).toBe('feature_disabled')
      const b = await board(s)
      expect([b.enabled, importances(b)['2']]).toEqual([false, 'not_now'])
      expect(((await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/specs/${s.specId}/traceability`)).body.criteria as Array<{ notNow?: true }>).some((x) => x.notNow)).toBe(false)
      expect((await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/specs/${s.specId}/work-items/generate`)).body).toMatchObject({ notNow: 0 })
      expect((await w.t.admin`select count(*)::int as n from work_items where spec_id = ${s.specId}`)[0].n).toBe(1)
    } finally {
      await flip(true)
    }
  })

  test('no log line, activity or audit entry has a title or who said so', async () => {
    const s = await aSpec(await aProject(), ['Zebratitle one', 'Zebratitle two'])
    await ok(await say(s, '1', { importance: 'must', value: 3, saidBy: 'Zebraperson', effort: { days: 2 } }, { addNeeds: [place(s, '2')] }))
    const { digest } = ScopeBoard.parse(await ok(await setPlan(s, { specId: s.specId }, { capacityDays: 1 })))
    await ok(await cut(s, { action: 'take', of: { specId: s.specId }, digest, takeAlso: true }))
    const [seen] = await w.t.admin`select (select count(*)::int from audit_events where details::text ~ 'Zebra') + (select count(*)::int from spec_activity where data::text ~ 'Zebra') as n`
    expect(seen.n).toBe(0)
    expect(await audits('specs.scope.changed', s.projectId)).toEqual([{ project_id: s.projectId, fields: ['importance', 'value', 'effort', 'saidBy', 'needs'], from: 'unsorted', to: 'must' }])
  })
})
