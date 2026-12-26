/**
 * SCP-14 on PostgreSQL, through HTTP and the co-editing service: goals that are read from the product documents and what
 * became of them, which requirements serve them, a goal that is removed or gets other words, what is decided about its
 * requirements one by one and as a group, the open work of what was dropped, two people at once, who may do what, the
 * switch, and the records (never a goal, a title or a reason). How a goal is read from a text is in
 * packages/spec-model/src/__tests__/goals.test.ts.
 * Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DocumentGoals, GoalChange, GoalRequirements, GoalsDecided, GoalWork, GoalWorkDecided, GOALS_LIMITS, ScopeBoard, SpecGoals, type DecideGoalsBody, type GoalView, type SpecGoal } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { createProjectDoc, deleteProjectDoc } from '../../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { proposeGoals } from '../agent.ts'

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
  c = await twoOrgs(w, 'goals')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.orgEditor = c.members.A.editor
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`goals-${who}-${Date.now().toString(36)}@a.test`)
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

const nameOf = async (who: Person): Promise<string> => (await w.t.admin`select display_name as name from users where id = ${who.userId}`)[0].name

let keys = 0
async function aProject(): Promise<string> {
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, ownerActor(), { name: 'Clinic', key: `GO${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: '', visibility: 'private' }, { builtinSkills: false })
    for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, ownerActor(), project.id, P[who].userId, who)
    return project.id
  })
}

const problem = (goals: Record<number, string>, more = '') => `# Problem and goals\n\n## Problem\n\nClinics order by fax.\n\n## Goals\n\n${Object.entries(goals).map(([n, words]) => `- GOAL-${n}: ${words}\n`).join('')}${more}`
const write = (documentId: string, markdown: string, kind: 'product' | 'requirements' = 'product', who: Person = P.editor) =>
  applyServerChange(A, documentId, { kind: 'suggestions', actorUserId: who.userId, ref: 'test' }, ({ doc, adapter }) => adapter.applyMarkdown(doc, markdown, kind, 'test'))
const product = async (projectId: string, markdown: string, name = 'problem') => {
  const { id } = await inA((tx) => createProjectDoc(tx, sctx, ownerActor(), projectId, { kind: 'product', name, title: 'Problem and goals' }))
  await write(id, markdown)
  return id
}
const HOUR = 3_600_000
/** What was changed so far was changed that much earlier. */
const later = (projectId: string, ms = 2 * HOUR) => w.t.admin`update goal_changes set changed_at = changed_at - make_interval(secs => ${ms / 1000}), created_at = created_at - make_interval(secs => ${ms / 1000}) where project_id = ${projectId}`

const requirements = (titles: readonly string[]) =>
  `# Requirements Document\n\n## Introduction\n\nWords.\n\n## Requirements\n\n${titles
    .map((title, i) => `### Requirement ${i + 1}: ${title}\n\n**User Story:** As a clinic, I want this.\n\n#### Acceptance Criteria\n\n1. WHEN a clinic asks for "${title}" THEN THE system SHALL answer.\n2. IF "${title}" fails THEN THE system SHALL say so.\n`)
    .join('\n')}`

interface ASpec {
  projectId: string
  specId: string
  documentId: string
}
let specs = 0
async function aSpec(projectId: string, titles: readonly string[], tasks?: string): Promise<ASpec> {
  return inA(async (tx) => {
    const made = await createSpec(tx, sctx, ownerActor(), projectId, { name: `Orders ${String(++specs).padStart(3, '0')}`, type: 'feature', description: '', markdown: { requirements: requirements(titles), ...(tasks ? { tasks } : {}) } })
    return { projectId, specId: made.spec.id, documentId: made.documents.find((d) => d.kind === 'requirements')!.id }
  })
}
const titles = (n: number, word = 'Order') => Array.from({ length: n }, (_, i) => `${word} number ${i + 1}`)
/** One task for each of the first `n` requirements. */
const tasksFor = (n: number) => `# Implementation Plan\n\n${Array.from({ length: n }, (_, i) => `- [ ] ${i + 1}. Build number ${i + 1}\n  - _Requirements: ${i + 1}.1_\n`).join('')}`
const generate = async (s: ASpec) => ok(await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/specs/${s.specId}/work-items/generate`))

const ok = async (res: { status: number; body: unknown }) => {
  expect({ status: res.status, error: (res.body as { error?: unknown }).error }).toEqual({ status: 200, error: undefined })
  return res.body
}
const base = (projectId: string, more = '', orgId = A) => `/api/v1/orgs/${orgId}/spec-projects/${projectId}/goals${more}`
const page = async (projectId: string, who: Person = P.viewer) => SpecGoals.parse(await ok(await w.call(who, 'GET', base(projectId))))
const goal = async (projectId: string, number: number): Promise<SpecGoal> => (await page(projectId)).goals.find((g) => g.number === number)!
const list = async (projectId: string, view: GoalView, more = '') => GoalRequirements.parse(await ok(await w.call(P.viewer, 'GET', `${base(projectId, '/requirements')}?view=${view}${more}`)))
const call = (projectId: string, body: DecideGoalsBody, who: Person | null = P.editor) => w.call(who, 'POST', base(projectId, '/requirements'), body)
/** The co-editing service stores a text with the time of the machine: decisions are made after it. */
const decide = async (projectId: string, body: DecideGoalsBody, who: Person = P.editor) => {
  w.clock.now = Math.max(w.clock.now, Date.now())
  return GoalsDecided.parse(await ok(await call(projectId, body, who)))
}
const workOf = async (projectId: string) => GoalWork.parse(await ok(await w.call(P.viewer, 'GET', base(projectId, '/work'))))
const decideWork = (projectId: string, action: 'cancel' | 'keep', items: ReadonlyArray<{ id: string; version: number }>, who: Person | null = P.editor) => w.call(who, 'POST', base(projectId, '/work'), { action, items: items.map(({ id, version }) => ({ id, version })) })
const beside = async (documentId: string) => DocumentGoals.parse(await ok(await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/documents/${documentId}/goals`)))
const chosen = (g: SpecGoal) => ({ goalId: g.id, words: g.words })
const places = (s: ASpec, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ documentId: s.documentId, anchor: String(from + i) }))
const linkIds = (r: GoalRequirements, number: number) => r.items.map((i) => i.links.find((l) => l.number === number)!.id)
const importances = async (s: ASpec) => Object.fromEntries(ScopeBoard.parse(await ok(await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/spec-projects/${s.projectId}/scope?specId=${s.specId}`))).requirements.map((r) => [r.anchor, r.importance]))
const sortScope = (s: ASpec, anchor: string, importance: string | null, was: string | null = null) => w.call(P.editor, 'PATCH', `/api/v1/orgs/${A}/spec-projects/${s.projectId}/scope/requirements`, { documentId: s.documentId, anchor, title: '', set: { importance }, was: { importance: was } })
const audits = async (action: string, projectId: string) => (await w.t.admin`select details from audit_events where org_id = ${A} and action = ${action} and details->>'project_id' = ${projectId} order by id`).map((r: { details: Record<string, unknown> }) => r.details)
const error = (res: { status: number; body: { error?: { code: string; details?: unknown } } }) => [res.status, res.body.error?.code, res.body.error?.details]

/** A project whose GOAL-1 (and GOAL-2) are served by the requirements of one spec. */
async function served(n: number, by: Record<number, [number, number]>, tasks?: string) {
  const projectId = await aProject()
  const documentId = await product(projectId, problem({ 1: 'Clinics can order by phone', 2: 'Orders arrive on the same day' }))
  const spec = await aSpec(projectId, titles(n), tasks)
  for (const [number, [from, to]] of Object.entries(by)) expect(await decide(projectId, { action: 'link', ...chosen(await goal(projectId, Number(number))), places: places(spec, from, to) })).toEqual({ done: to - from + 1, skipped: 0 })
  return { projectId, documentId, spec }
}

describe('the goals of a project', () => {
  test('a project without the ID of a goal has none, whatever its product documents say', async () => {
    const projectId = await aProject()
    const documentId = await product(projectId, '# Problem and goals\n\n## Goals\n\n- Clinics can order by phone\n- Fewer lost orders\n')
    const spec = await aSpec(projectId, titles(3))
    expect(await page(projectId)).toEqual({ enabled: true, goals: [], requirements: 0, withoutGoal: 0, open: 0, proposed: 0, change: 0, dropped: 0, work: 0 })
    for (const view of ['without', 'open', 'proposed'] as const) expect(await list(projectId, view)).toEqual({ items: [], total: 0 })
    expect(await workOf(projectId)).toEqual({ items: [], total: 0, shared: 0 })
    for (const id of [documentId, spec.documentId]) expect(await beside(id)).toEqual({ enabled: true, goals: [], items: [] })
    // and other words change nothing
    await write(documentId, '# Problem and goals\n\n## Goals\n\n- Clinics order in the app\n')
    expect((await page(projectId)).goals).toEqual([])
    expect(await audits('specs.goals.changed', projectId)).toEqual([])
  })

  test('are read from the text as soon as it has them, wherever they stand, and say where', async () => {
    const projectId = await aProject()
    const documentId = await product(projectId, problem({ 1: 'Clinics can order by phone' }))
    const first = await page(projectId)
    expect(first.goals.map((g) => [g.number, g.words, g.isGone, g.document?.id, g.document?.line, g.isRepeated])).toEqual([[1, 'Clinics can order by phone', false, documentId, 9, false]])
    await write(documentId, problem({ 1: 'Clinics can order by phone', 12: 'お客様は一日で受け取る 🚚', 3: 'No order is lost' }, '- GOAL-1: Something else\n'))
    const now = await page(projectId)
    expect(now.goals.map((g) => [g.number, g.words, g.isRepeated])).toEqual([[1, 'Clinics can order by phone', true], [3, 'No order is lost', false], [12, 'お客様は一日で受け取る 🚚', false]])
    // a steering document has goals too; the first document that says one counts
    const vision = await product(projectId, '# Vision\n\n- GOAL-3: Another one\n- GOAL-20: Everywhere\n', 'vision')
    expect((await page(projectId)).goals.map((g) => [g.number, g.document?.id])).toEqual([[1, documentId], [3, documentId], [12, documentId], [20, vision]])
    expect(await audits('specs.goals.changed', projectId)).toEqual([
      { project_id: projectId, added: 1, changed: 0, removed: 0 },
      { project_id: projectId, added: 2, changed: 0, removed: 0 },
      { project_id: projectId, added: 1, changed: 0, removed: 0 },
    ])
  })

  test('keep what they were, with the date and who wrote it: what is typed within an hour is one change', async () => {
    const projectId = await aProject()
    const documentId = await product(projectId, problem({ 1: 'Clinics can order by phone' }))
    await later(projectId)
    const started = Date.now()
    for (const words of ['Clinics can order', 'Clinics can order by e', 'Clinics can order by email']) await write(documentId, problem({ 1: words }))
    let [change, ...older] = (await goal(projectId, 1)).changes
    expect(change).toMatchObject({ was: 'Clinics can order by phone', now: 'Clinics can order by email', byName: await nameOf(P.editor), reason: null })
    expect(Date.parse(change!.at)).toBeGreaterThanOrEqual(started)
    expect(older.map((c) => [c.was, c.now])).toEqual([[null, 'Clinics can order by phone']])
    // somebody else is another change, and so is the same person later
    await write(documentId, problem({ 1: 'Clinics can order by email and phone' }), 'product', P.admin)
    await later(projectId, HOUR + 1_000)
    await write(documentId, problem({ 1: 'Clinics can order anywhere' }), 'product', P.admin)
    expect((await goal(projectId, 1)).changes.map((c) => c.now)).toEqual(['Clinics can order anywhere', 'Clinics can order by email and phone', 'Clinics can order by email', 'Clinics can order by phone'])
    // back within the hour is no change; spaces and marks are none either
    await write(documentId, problem({ 1: 'Clinics can order by email and phone' }), 'product', P.admin)
    await write(documentId, problem({ 1: '**Clinics** can   order by email and phone' }), 'product', P.admin)
    expect((await goal(projectId, 1)).changes.map((c) => c.now)).toEqual(['Clinics can order by email and phone', 'Clinics can order by email', 'Clinics can order by phone'])
  })

  test('a reason is written, changed and taken away, and a later change of the goal is one of its own', async () => {
    const projectId = await aProject()
    const documentId = await product(projectId, problem({ 1: 'Clinics can order by phone' }))
    await later(projectId)
    await write(documentId, problem({ 1: 'Clinics can order in the app' }))
    const [change] = (await goal(projectId, 1)).changes
    const explain = (reason: string | null, was: string | null, id = change!.id, who: Person | null = P.editor) => w.call(who, 'PUT', base(projectId, `/changes/${id}/reason`), { reason, was })
    expect(GoalChange.parse(await ok(await explain('  The phone line closes in May  ', null)))).toMatchObject({ reason: 'The phone line closes in May', reasonByName: expect.any(String), reasonAt: expect.any(String) })
    expect(error(await explain('Mine', null, change!.id, P.admin))).toEqual([409, 'stale_revision', { reason: 'changed' }])
    // the same words twice are one step
    await ok(await explain('The phone line closes in May', null))
    expect(await audits('specs.goals.explained', projectId)).toHaveLength(1)
    await write(documentId, problem({ 1: 'Clinics can order in the web shop' }))
    expect((await goal(projectId, 1)).changes.map((c) => [c.was, c.now, c.reason])).toEqual([
      ['Clinics can order in the app', 'Clinics can order in the web shop', null],
      ['Clinics can order by phone', 'Clinics can order in the app', 'The phone line closes in May'],
      [null, 'Clinics can order by phone', null],
    ])
    expect(await ok(await explain('   ', 'The phone line closes in May'))).toMatchObject({ reason: null, reasonByName: null, reasonAt: null })
    for (const reason of ['two\nlines', '\u202Eevil', 'x'.repeat(GOALS_LIMITS.reasonChars + 1)]) expect(error(await explain(reason, null)).slice(0, 2)).toEqual([400, 'validation_failed'])
    expect((await explain('x', null, crypto.randomUUID())).status).toBe(404)
    const other = await aProject()
    expect((await w.call(P.editor, 'PUT', base(other, `/changes/${change!.id}/reason`), { reason: 'x', was: null })).status).toBe(404)
  })

  test('go when their document is deleted and come back when it is written again; one that nothing served leaves no trace of a typing error', async () => {
    const { projectId, documentId, spec } = await served(2, { 1: [1, 1] })
    await write(documentId, problem({ 1: 'Clinics can order by phone', 2: 'Orders arrive on the same day', 33: 'A typing error' }))
    await write(documentId, problem({ 1: 'Clinics can order by phone', 2: 'Orders arrive on the same day', 3: 'A typing error' }))
    expect((await page(projectId)).goals.map((g) => g.number)).toEqual([1, 2, 3])
    await inA((tx) => deleteProjectDoc(tx, sctx, ownerActor(), documentId))
    const gone = await page(projectId)
    expect(gone.goals.filter((g) => !g.isGone)).toEqual([])
    expect(gone.goals.find((g) => g.number === 1)).toMatchObject({ words: 'Clinics can order by phone', document: null, counts: { open: 1 } })
    await product(projectId, problem({ 1: 'Clinics can order by phone' }), 'goals')
    // the goal says what it said, so its requirement serves it as before
    expect((await goal(projectId, 1)).counts).toEqual({ serves: 1, open: 0, change: 0, dropped: 0, proposed: 0 })
    expect((await beside(spec.documentId)).items).toMatchObject([{ anchor: '1', links: [{ number: 1, state: 'serves' }] }])
  })
})

describe('which requirements serve a goal', () => {
  test('a person says so for one or many, and takes it back; a requirement without a goal stands in a list of its own', async () => {
    const { projectId, spec } = await served(5, { 1: [1, 3], 2: [3, 3] })
    expect(await page(projectId)).toMatchObject({ requirements: 5, withoutGoal: 2, open: 0, goals: [{ counts: { serves: 3 } }, { counts: { serves: 1 } }] })
    expect((await list(projectId, 'without')).items.map((r) => [r.anchor, r.title, r.links])).toEqual([['4', 'Order number 4', []], ['5', 'Order number 5', []]])
    const serves = await list(projectId, 'serves')
    expect(serves.items.map((r) => [r.anchor, r.links.map((l) => l.number)])).toEqual([['1', [1]], ['2', [1]], ['3', [1, 2]]])
    expect((await list(projectId, 'serves', `&goalId=${(await goal(projectId, 2)).id}`)).items.map((r) => r.anchor)).toEqual(['3'])
    expect((await beside(spec.documentId)).items.map((i) => [i.anchor, i.links.map((l) => l.number)])).toEqual([['1', [1]], ['2', [1]], ['3', [1, 2]]])
    // again is no second link; unlinked is without a goal
    await decide(projectId, { action: 'link', ...chosen(await goal(projectId, 1)), places: places(spec, 1, 5) })
    expect((await goal(projectId, 1)).counts.serves).toBe(5)
    expect(await decide(projectId, { action: 'unlink', linkIds: linkIds(await list(projectId, 'serves', `&goalId=${(await goal(projectId, 1)).id}`), 1).slice(1) })).toEqual({ done: 4, skipped: 0 })
    expect((await list(projectId, 'without')).items.map((r) => r.anchor)).toEqual(['2', '4', '5'])
  })

  test('a goal is chosen by what the person read, and only one of this project', async () => {
    const { projectId, documentId, spec } = await served(2, {})
    const [one, two] = (await page(projectId)).goals
    await write(documentId, problem({ 1: 'Clinics can order in the app' }))
    expect(error(await call(projectId, { action: 'link', ...chosen(one!), places: places(spec, 1, 1) }))).toEqual([409, 'stale_revision', { reason: 'goal_changed' }])
    expect(error(await call(projectId, { action: 'link', ...chosen(two!), places: places(spec, 1, 1) }))).toEqual([409, 'stale_revision', { reason: 'goal_gone' }])
    const other = await served(1, {})
    expect(error(await call(projectId, { action: 'link', ...chosen(await goal(other.projectId, 1)), places: places(spec, 1, 1) }))).toEqual([409, 'stale_revision', { reason: 'goal_gone' }])
    // a document of another project is not one of these
    expect(await decide(projectId, { action: 'link', ...chosen(await goal(projectId, 1)), places: [...places(other.spec, 1, 1), ...places(spec, 1, 1), { documentId: spec.documentId, anchor: '77', title: 'Not there' }] })).toEqual({ done: 1, skipped: 2 })
  })

  test('at most as many goals for one requirement as the limit says', async () => {
    const projectId = await aProject()
    const many = Object.fromEntries(Array.from({ length: GOALS_LIMITS.perRequirement + 1 }, (_, i) => [i + 1, `Goal of number ${i + 1}`]))
    await product(projectId, problem(many))
    const spec = await aSpec(projectId, titles(1))
    const { goals } = await page(projectId)
    for (const g of goals.slice(0, -1)) await decide(projectId, { action: 'link', ...chosen(g), places: places(spec, 1, 1) })
    expect(error(await call(projectId, { action: 'link', ...chosen(goals.at(-1)!), places: places(spec, 1, 1) }))).toEqual([422, 'limit_reached', { limit: 'goals_per_requirement', max: GOALS_LIMITS.perRequirement }])
  })

  test('follows a requirement that is renumbered or renamed, and waits while it is gone', async () => {
    const { projectId, spec } = await served(3, { 1: [2, 2] })
    const at = async () => (await list(projectId, 'serves')).items.map((r) => [r.anchor, r.title])
    const [, two, three] = titles(3)
    await write(spec.documentId, requirements(['A new first one', ...titles(3)]), 'requirements')
    expect(await at()).toEqual([['3', two]])
    await write(spec.documentId, requirements([three!]), 'requirements')
    expect(await at()).toEqual([])
    await write(spec.documentId, requirements([three!, two!]), 'requirements')
    expect(await at()).toEqual([['2', two]])
  })
})

describe('what the agent proposes', () => {
  const propose = (projectId: string, links: Array<{ number: number; documentId: string; anchor: string; reason?: string }>) =>
    inA((tx) => proposeGoals(tx, sctx, { userId: P.editor.userId, source: 'agent' }, projectId, links.map((l) => ({ reason: 'It is an order by phone.', ...l }))))

  test('waits for a person, who accepts and declines many at once; what was declined is not proposed again', async () => {
    const { projectId, documentId, spec } = await served(4, { 1: [1, 1] })
    expect(await propose(projectId, [
      { number: 1, documentId: spec.documentId, anchor: '1' },
      { number: 2, documentId: spec.documentId, anchor: '2' },
      { number: 1, documentId: spec.documentId, anchor: '3' },
      { number: 2, documentId: spec.documentId, anchor: '4' },
      { number: 2, documentId: spec.documentId, anchor: '4' },
      { number: 9, documentId: spec.documentId, anchor: '4' },
      { number: 1, documentId: documentId, anchor: '4' },
      { number: 1, documentId: spec.documentId, anchor: '9' },
    ])).toEqual(['exists', 'proposed', 'proposed', 'proposed', 'exists', 'goal_not_found', 'document_not_found', 'place_not_found'])
    const waiting = await list(projectId, 'proposed')
    expect(waiting.items.map((r) => [r.anchor, r.links.map((l) => [l.number, l.state, l.reason, l.decided])])).toEqual([
      ['2', [[2, 'proposed', 'It is an order by phone.', null]]],
      ['3', [[1, 'proposed', 'It is an order by phone.', null]]],
      ['4', [[2, 'proposed', 'It is an order by phone.', null]]],
    ])
    // a proposal is no goal yet
    expect(await page(projectId)).toMatchObject({ withoutGoal: 3, proposed: 3 })
    expect(await decide(projectId, { action: 'accept', linkIds: waiting.items.slice(0, 2).map((r) => r.links[0]!.id) })).toEqual({ done: 2, skipped: 0 })
    expect(await decide(projectId, { action: 'decline', linkIds: [waiting.items[2]!.links[0]!.id] })).toEqual({ done: 1, skipped: 0 })
    expect(await page(projectId)).toMatchObject({ withoutGoal: 1, proposed: 0 })
    expect(await propose(projectId, [{ number: 2, documentId: spec.documentId, anchor: '4' }])).toEqual(['declined'])
    // a person can still say so
    await decide(projectId, { action: 'link', ...chosen(await goal(projectId, 2)), places: places(spec, 4, 4) })
    expect((await page(projectId)).withoutGoal).toBe(0)
    // a second click finds nothing to do
    expect(await decide(projectId, { action: 'accept', linkIds: [waiting.items[0]!.links[0]!.id] })).toEqual({ done: 0, skipped: 1 })
    expect(await audits('specs.goals.proposed', projectId)).toEqual([{ project_id: projectId, proposed: 3 }])
  })

  test('a proposal for a goal that is gone waits for nobody', async () => {
    const { projectId, documentId, spec } = await served(1, {})
    await propose(projectId, [{ number: 2, documentId: spec.documentId, anchor: '1' }])
    await write(documentId, problem({ 1: 'Clinics can order by phone' }))
    expect((await list(projectId, 'proposed')).items).toEqual([])
    expect(await page(projectId)).toMatchObject({ proposed: 0, open: 0, withoutGoal: 1 })
  })
})

describe('a goal that changed', () => {
  test('removing a goal lists exactly the 23 requirements that served it, of three specs', async () => {
    const projectId = await aProject()
    const documentId = await product(projectId, problem({ 1: 'Clinics can order by phone', 2: 'Orders arrive on the same day', 3: 'No order is lost' }))
    const three = await goal(projectId, 3)
    const all = [await aSpec(projectId, titles(12)), await aSpec(projectId, titles(10)), await aSpec(projectId, titles(8))]
    await decide(projectId, { action: 'link', ...chosen(three), places: [...places(all[0]!, 1, 10), ...places(all[1]!, 1, 9), ...places(all[2]!, 1, 4)] })
    // others serve another goal, or none
    await decide(projectId, { action: 'link', ...chosen(await goal(projectId, 1)), places: [...places(all[0]!, 10, 12), ...places(all[2]!, 5, 6)] })
    await write(documentId, problem({ 1: 'Clinics can order by phone', 2: 'Orders arrive on the same day' }))
    const open = await list(projectId, 'open')
    expect(open.total).toBe(23)
    expect(open.items.map((r) => `${all.findIndex((s) => s.documentId === r.documentId)}/${r.anchor}`)).toEqual([...Array.from({ length: 10 }, (_, i) => `0/${i + 1}`), ...Array.from({ length: 9 }, (_, i) => `1/${i + 1}`), ...Array.from({ length: 4 }, (_, i) => `2/${i + 1}`)])
    expect(open.items.every((r) => r.links.some((l) => l.number === 3 && l.isGone && l.state === 'open'))).toBe(true)
    expect(await page(projectId)).toMatchObject({ open: 23, withoutGoal: 30 - 23 - 4, goals: [{}, {}, { number: 3, isGone: true, words: 'No order is lost', counts: { open: 23 }, changes: [{ was: 'No order is lost', now: null }, {}] }] })
    expect((await list(projectId, 'open', `&specId=${all[2]!.specId}`)).total).toBe(4)
    // each document says so beside its own
    expect((await beside(all[1]!.documentId)).items.filter((i) => i.links.some((l) => l.state === 'open'))).toHaveLength(9)
    expect((await beside(documentId)).goals.map((g) => [g.number, g.isGone, g.open])).toEqual([[1, false, 0], [2, false, 0], [3, true, 23]])
  })

  test('a document says which goals stand in it, or stood in it last', async () => {
    const projectId = await aProject()
    const one = await product(projectId, problem({ 1: 'Clinics can order by phone', 2: 'Orders arrive on the same day' }))
    const two = await product(projectId, problem({ 3: 'No order is lost' }), 'more-goals')
    const spec = await aSpec(projectId, titles(2))
    const here = async (id: string) => (await beside(id)).goals.map((g) => [g.number, g.isHere])
    expect([await here(one), await here(two), await here(spec.documentId)]).toEqual([[[1, true], [2, true], [3, false]], [[1, false], [2, false], [3, true]], [[1, false], [2, false], [3, false]]])
    // GOAL-2 moves to the other document with its words: nothing changed about it
    await decide(projectId, { action: 'link', ...chosen(await goal(projectId, 2)), places: places(spec, 1, 2) })
    await write(two, problem({ 2: 'Orders arrive on the same day', 3: 'No order is lost' }))
    await write(one, problem({ 1: 'Clinics can order by phone' }))
    expect([await here(one), await here(two)]).toEqual([[[1, true], [2, false], [3, false]], [[1, false], [2, true], [3, true]]])
    expect(await page(projectId)).toMatchObject({ open: 0, goals: [{}, { isGone: false, counts: { serves: 2 }, changes: [{ was: null }] }, {}] })
    // gone from both: the one that had it last says so
    await write(two, problem({ 3: 'No order is lost' }))
    expect((await beside(two)).goals.map((g) => [g.number, g.isHere, g.isGone, g.open])).toEqual([[1, false, false, 0], [2, true, true, 2], [3, true, false, 0]])
  })

  test('a copy of the project has the goals of its documents, and no requirement that serves them', async () => {
    const { projectId, documentId } = await served(2, { 1: [1, 2] })
    await write(documentId, problem({ 2: 'Orders arrive on the same day' }))
    const res = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/copy`, { name: 'Another clinic', key: `GC${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: '', visibility: 'private', parts: ['product'] })
    expect([res.status, res.body.error]).toEqual([201, undefined])
    const copy = res.body.project.id as string
    const theirs = await page(copy, P.editor)
    // GOAL-1 is gone in the text that was copied: the new project never had it
    expect(theirs).toMatchObject({ open: 0, requirements: 0, goals: [{ number: 2, words: 'Orders arrive on the same day', isGone: false, counts: { serves: 0 }, changes: [{ was: null, byName: await nameOf(P.editor) }] }] })
    expect(theirs.goals[0]!.document!.id).not.toBe(documentId)
    expect((await list(projectId, 'open')).total).toBe(2)
  })

  test('keeping asks for the goal, takes a whole group, and the goal of today', async () => {
    const { projectId, documentId } = await served(6, { 1: [1, 6], 2: [6, 6] })
    await write(documentId, problem({ 2: 'Orders arrive on the same day', 7: 'Nobody waits' }))
    const open = await list(projectId, 'open')
    expect(open.total).toBe(6)
    // without a goal it is no request
    expect(error(await call(projectId, { action: 'keep', from: 'open', linkIds: linkIds(open, 1) } as never)).slice(0, 2)).toEqual([400, 'validation_failed'])
    // the removed goal is none to keep it for
    expect(error(await call(projectId, { action: 'keep', from: 'open', linkIds: linkIds(open, 1), ...chosen(await goal(projectId, 1)) }))).toEqual([409, 'stale_revision', { reason: 'goal_gone' }])
    expect(await decide(projectId, { action: 'keep', from: 'open', linkIds: linkIds(open, 1).slice(0, 4), ...chosen(await goal(projectId, 7)) })).toEqual({ done: 4, skipped: 0 })
    expect(await decide(projectId, { action: 'keep', from: 'open', linkIds: linkIds(open, 1), ...chosen(await goal(projectId, 2)) })).toEqual({ done: 2, skipped: 4 })
    expect((await list(projectId, 'open')).total).toBe(0)
    // the sixth served GOAL-2 already: one link, not two
    expect((await list(projectId, 'serves')).items.map((r) => r.links.map((l) => l.number))).toEqual([[7], [7], [7], [7], [2], [2]])
    // nothing is left of the goal, and it is still told what became of it
    expect(await goal(projectId, 1)).toMatchObject({ isGone: true, counts: { serves: 0, open: 0 } })
    expect(await audits('specs.goals.decided', projectId)).toHaveLength(4)
  })

  test('other words ask again; the same goal can be kept as it reads now; its old words ask for nothing', async () => {
    const { projectId, documentId } = await served(3, { 1: [1, 3] })
    await write(documentId, problem({ 1: 'Clinics can order in the app', 2: 'Orders arrive on the same day' }))
    const open = await list(projectId, 'open')
    expect(open.items.map((r) => r.links.map((l) => [l.number, l.isGone]))).toEqual([[[1, false]], [[1, false]], [[1, false]]])
    await decide(projectId, { action: 'keep', from: 'open', linkIds: linkIds(open, 1).slice(0, 1), ...chosen(await goal(projectId, 1)) })
    expect((await list(projectId, 'open')).items.map((r) => r.anchor)).toEqual(['2', '3'])
    // back to what it was: only the one that was kept for the new words is asked about
    await write(documentId, problem({ 1: 'Clinics can order by phone', 2: 'Orders arrive on the same day' }))
    expect((await list(projectId, 'open')).items.map((r) => r.anchor)).toEqual(['1'])
  })

  test('one that needs another text is remembered, says when the text was changed, and is kept then', async () => {
    const { projectId, documentId, spec } = await served(2, { 1: [1, 2] })
    await write(documentId, problem({ 1: 'Clinics can order in the app' }))
    expect(await decide(projectId, { action: 'change', from: 'open', linkIds: linkIds(await list(projectId, 'open'), 1) })).toEqual({ done: 2, skipped: 0 })
    expect((await list(projectId, 'change')).items.map((r) => r.links[0])).toMatchObject([{ state: 'change', isTextChanged: false, decided: { byName: expect.any(String) } }, { state: 'change', isTextChanged: false }])
    // somebody whose page still shows them as open drops nothing
    expect(await decide(projectId, { action: 'drop', from: 'open', linkIds: linkIds(await list(projectId, 'change'), 1) })).toEqual({ done: 0, skipped: 2 })
    await write(spec.documentId, requirements(titles(2)).replace('WHEN a clinic asks for "Order number 2"', 'WHEN a clinic asks in the app for "Order number 2"'), 'requirements')
    const changed = await list(projectId, 'change')
    expect(changed.items.map((r) => r.links[0]!.isTextChanged)).toEqual([false, true])
    expect((await beside(spec.documentId)).items.map((i) => i.links[0]!.isTextChanged)).toEqual([false, true])
    await decide(projectId, { action: 'keep', from: 'change', linkIds: [changed.items[1]!.links[0]!.id], ...chosen(await goal(projectId, 1)) })
    await decide(projectId, { action: 'reopen', from: 'change', linkIds: [changed.items[0]!.links[0]!.id] })
    expect((await goal(projectId, 1)).counts).toEqual({ serves: 1, open: 1, change: 0, dropped: 0, proposed: 0 })
  })

  test('two people decide at once: the first counts, the other hears that nothing was left', async () => {
    const { projectId, documentId, spec } = await served(8, { 1: [1, 8] })
    await write(documentId, problem({ 2: 'Orders arrive on the same day' }))
    const ids = linkIds(await list(projectId, 'open'), 1)
    const two = chosen(await goal(projectId, 2))
    const [keep, drop, again] = await Promise.all([decide(projectId, { action: 'keep', from: 'open', linkIds: ids, ...two }), decide(projectId, { action: 'drop', from: 'open', linkIds: ids }, P.admin), decide(projectId, { action: 'keep', from: 'open', linkIds: ids, ...two })])
    expect([keep.done, drop.done, again.done].sort()).toEqual([0, 0, 8])
    const notNow = Object.values(await importances(spec)).filter((i) => i === 'not_now').length
    expect(notNow).toBe(drop.done)
    expect((await list(projectId, 'serves')).total).toBe(keep.done + again.done)
  })
})

describe('what was dropped', () => {
  test('is "not now", and its open work is proposed for cancelling, never cancelled', async () => {
    const { projectId, documentId, spec } = await served(4, { 1: [1, 3] }, `${tasksFor(4)}- [ ] 5. Both of them\n  - _Requirements: 1.2, 4.2_\n`)
    await generate(spec)
    await sortScope(spec, '2', 'should')
    await write(documentId, problem({ 2: 'Orders arrive on the same day' }))
    const open = await list(projectId, 'open')
    expect(open.items.map((r) => [r.openItems, r.items.map((i) => i.title)])).toEqual([[2, ['Build number 1', 'Both of them']], [1, ['Build number 2']], [1, ['Build number 3']]])
    expect(await workOf(projectId)).toEqual({ items: [], total: 0, shared: 0 })
    expect(await decide(projectId, { action: 'drop', from: 'open', linkIds: linkIds(open, 1) })).toEqual({ done: 3, skipped: 0 })
    expect(await importances(spec)).toEqual({ 1: 'not_now', 2: 'not_now', 3: 'not_now', 4: null })
    // nothing was cancelled; the item that is for requirement 4 too is only counted
    const statuses = async () => (await w.t.admin`select number, status from work_items where spec_id = ${spec.specId} order by number`).map((r: { status: string }) => r.status)
    const before = await statuses()
    expect(before.some((s: string) => s === 'canceled')).toBe(false)
    const work = await workOf(projectId)
    expect([work.total, work.shared, work.items.map((i) => [i.title, i.requirements.map((r) => r.anchor)])]).toEqual([3, 1, [['Build number 1', ['1']], ['Build number 2', ['2']], ['Build number 3', ['3']]]])
    expect((await page(projectId)).work).toBe(3)
    // a person cancels one and keeps one
    expect(GoalWorkDecided.parse(await ok(await decideWork(projectId, 'cancel', [work.items[0]!])))).toEqual({ done: 1, skipped: 0, withSubtasks: [] })
    expect(await statuses()).toEqual(['canceled', ...before.slice(1)])
    expect(await ok(await decideWork(projectId, 'keep', [work.items[1]!]))).toEqual({ done: 1, skipped: 0, withSubtasks: [] })
    expect((await workOf(projectId)).items.map((i) => i.title)).toEqual(['Build number 3'])
    // again, and with another version: nothing
    expect(await ok(await decideWork(projectId, 'cancel', [work.items[0]!, { id: work.items[2]!.id, version: work.items[2]!.version + 5 }]))).toEqual({ done: 0, skipped: 2, withSubtasks: [] })
    expect(await audits('specs.goals.work_decided', projectId)).toEqual([{ project_id: projectId, action: 'cancel', items: 1 }, { project_id: projectId, action: 'keep', items: 1 }])
    // taken back, each is as important as it was
    const dropped = await list(projectId, 'dropped')
    await decide(projectId, { action: 'reopen', from: 'dropped', linkIds: linkIds(dropped, 1).slice(0, 2) })
    expect(await importances(spec)).toEqual({ 1: null, 2: 'should', 3: 'not_now', 4: null })
    await decide(projectId, { action: 'keep', from: 'dropped', linkIds: linkIds(dropped, 1).slice(2), ...chosen(await goal(projectId, 2)) })
    expect(await importances(spec)).toEqual({ 1: null, 2: 'should', 3: null, 4: null })
    expect(await workOf(projectId)).toEqual({ items: [], total: 0, shared: 0 })
  })

  test('for one goal is dropped for all of them: nobody is asked about it again, and it comes back as important as it was', async () => {
    const { projectId, documentId, spec } = await served(4, { 1: [1, 3], 2: [2, 4] })
    expect((await sortScope(spec, '2', 'must')).status).toBe(200)
    await write(documentId, problem({ 2: 'Orders arrive on the next day' }))
    const open = await list(projectId, 'open')
    expect(open.items.map((r) => [r.anchor, r.links.map((l) => l.number)])).toEqual([['1', [1]], ['2', [1, 2]], ['3', [1, 2]], ['4', [2]]])
    await decide(projectId, { action: 'change', from: 'open', linkIds: [open.items[2]!.links[1]!.id] })
    expect(await decide(projectId, { action: 'drop', from: 'open', linkIds: [open.items[1]!.links[0]!.id, open.items[2]!.links[0]!.id] })).toEqual({ done: 2, skipped: 0 })
    expect((await list(projectId, 'open')).items.map((r) => r.anchor)).toEqual(['1', '4'])
    expect((await list(projectId, 'change')).total).toBe(0)
    const dropped = await list(projectId, 'dropped')
    expect(dropped.items.map((r) => [r.anchor, r.links.map((l) => [l.number, l.state])])).toEqual([['2', [[1, 'dropped'], [2, 'dropped']]], ['3', [[1, 'dropped'], [2, 'dropped']]]])
    expect(await page(projectId)).toMatchObject({ open: 2, change: 0, dropped: 2, goals: [{ counts: { open: 1, dropped: 2 } }, { counts: { open: 1, change: 0, dropped: 2 } }] })
    // it cannot be kept for the other goal behind its back
    expect(await decide(projectId, { action: 'keep', from: 'open', linkIds: [open.items[1]!.links[1]!.id], ...chosen(await goal(projectId, 2)) })).toEqual({ done: 0, skipped: 1 })
    // decided again under the goal it was not dropped for
    expect(await decide(projectId, { action: 'reopen', from: 'dropped', linkIds: [open.items[1]!.links[1]!.id] })).toEqual({ done: 1, skipped: 0 })
    expect(await importances(spec)).toMatchObject({ 2: 'must', 3: 'not_now' })
    expect((await list(projectId, 'open')).items.map((r) => [r.anchor, r.links.length])).toEqual([['1', 1], ['2', 2], ['4', 1]])
  })

  test('sorted in again on the Scope board, it is asked about again', async () => {
    const { projectId, documentId, spec } = await served(1, { 1: [1, 1] }, tasksFor(1))
    await generate(spec)
    await write(documentId, problem({ 2: 'Orders arrive on the same day' }))
    await decide(projectId, { action: 'drop', from: 'open', linkIds: linkIds(await list(projectId, 'open'), 1) })
    expect((await workOf(projectId)).total).toBe(1)
    await ok(await sortScope(spec, '1', 'must', 'not_now'))
    expect([(await list(projectId, 'open')).total, (await workOf(projectId)).total]).toEqual([1, 0])
  })

  test('an item with open sub-tasks goes after them when they are of the group, and stays otherwise', async () => {
    const { projectId, documentId, spec } = await served(2, { 1: [1, 2] }, '# Implementation Plan\n\n- [ ] 1. The whole\n  - _Requirements: 1.1_\n  - [ ] 1.1 A part\n    - _Requirements: 1.2_\n  - [ ] 1.2 Another part\n    - _Requirements: 2.1_\n')
    await generate(spec)
    await write(documentId, problem({ 2: 'Orders arrive on the same day' }))
    await decide(projectId, { action: 'drop', from: 'open', linkIds: linkIds(await list(projectId, 'open'), 1) })
    const { items } = await workOf(projectId)
    const whole = items.find((i) => i.title === 'The whole')!
    expect(items).toHaveLength(3)
    expect(await ok(await decideWork(projectId, 'cancel', [whole]))).toEqual({ done: 0, skipped: 0, withSubtasks: [whole.key] })
    expect(await ok(await decideWork(projectId, 'cancel', items))).toEqual({ done: 3, skipped: 0, withSubtasks: [] })
    expect((await workOf(projectId)).total).toBe(0)
  })
})

describe('who may do what', () => {
  test('whoever reads the project reads its goals; editors decide; nobody else hears of them', async () => {
    const { projectId, spec } = await served(1, { 1: [1, 1] })
    const one = await goal(projectId, 1)
    const calls = (who: Person | null, orgId: string) => ({
      get: () => w.call(who, 'GET', base(projectId, '', orgId)),
      requirements: () => w.call(who, 'GET', `${base(projectId, '/requirements', orgId)}?view=serves`),
      document: () => w.call(who, 'GET', `/api/v1/orgs/${orgId}/documents/${spec.documentId}/goals`),
      work: () => w.call(who, 'GET', base(projectId, '/work', orgId)),
      decide: () => w.call(who, 'POST', base(projectId, '/requirements', orgId), { action: 'link', ...chosen(one), places: places(spec, 1, 1) }),
      explain: () => w.call(who, 'PUT', base(projectId, `/changes/${one.changes[0]!.id}/reason`, orgId), { reason: null, was: null }),
      decideWork: () => w.call(who, 'POST', base(projectId, '/work', orgId), { action: 'keep', items: [{ id: crypto.randomUUID(), version: 1 }] }),
    })
    const statuses = async (who: Person | null, orgId = A) => Object.fromEntries(await Promise.all(Object.entries(calls(who, orgId)).map(async ([name, run]) => [name, (await run()).status] as const)))
    const all = (read: number, write: number) => ({ get: read, requirements: read, document: read, work: read, decide: write, explain: write, decideWork: write })
    for (const who of ['owner', 'admin', 'editor'] as const) expect([who, await statuses(P[who])]).toEqual([who, all(200, 200)])
    for (const who of ['commenter', 'viewer'] as const) expect([who, await statuses(P[who])]).toEqual([who, all(200, 403)])
    // not a member of this private project; another organisation; signed out
    expect(await statuses(P.orgEditor)).toEqual(all(404, 404))
    expect(await statuses(P.outsider)).toEqual(all(404, 404))
    expect(await statuses(P.outsider, c.orgB.id)).toEqual(all(404, 404))
    expect(await statuses(null)).toEqual(all(401, 401))
  })

  test('somebody with a part of the project hears of no goal, and what they write is followed', async () => {
    const projectId = await aProject()
    const documentId = await product(projectId, problem({ 1: 'Clinics can order by phone' }))
    const spec = await aSpec(projectId, ['Take an order', 'Know the caller'])
    await decide(projectId, { action: 'link', ...chosen(await goal(projectId, 1)), places: places(spec, 1, 2) })
    const feature = await inA((tx) => createProjectDoc(tx, sctx, ownerActor(), projectId, { kind: 'feature', name: 'orders', title: 'Orders' }))
    await ok(await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/specs/${spec.specId}/features`, { documentIds: [feature.id] }))
    await ok(await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/spec-projects/${projectId}/area-members/${P.orgEditor.userId}`, { role: 'editor', documentIds: [feature.id] }))
    const asked = async (path: string) => (await w.call(P.orgEditor, 'GET', path)).status
    expect(await asked(`/api/v1/orgs/${A}/documents/${spec.documentId}`)).toBe(200)
    expect(DocumentGoals.parse(await ok(await w.call(P.orgEditor, 'GET', `/api/v1/orgs/${A}/documents/${spec.documentId}/goals`)))).toEqual({ enabled: true, goals: [], items: [] })
    expect([await asked(base(projectId)), await asked(`${base(projectId, '/requirements')}?view=serves`), await asked(base(projectId, '/work')), await asked(`/api/v1/orgs/${A}/documents/${documentId}/goals`)]).toEqual([404, 404, 404, 404])
    expect([(await call(projectId, { action: 'link', ...chosen(await goal(projectId, 1)), places: places(spec, 1, 1) }, P.orgEditor)).status, (await decideWork(projectId, 'keep', [{ id: crypto.randomUUID(), version: 1 }], P.orgEditor)).status]).toEqual([404, 404])
    // a requirement of theirs moves: its goal goes with it
    await write(spec.documentId, requirements(['Say hello', 'Take an order', 'Know the caller']), 'requirements', P.orgEditor)
    expect((await list(projectId, 'serves')).items.map((r) => [r.anchor, r.title])).toEqual([['2', 'Take an order'], ['3', 'Know the caller']])
  })

  test('with the switch off nothing changes and what was decided can be read; the goals are followed all the same', async () => {
    const { projectId, documentId, spec } = await served(1, { 1: [1, 1] })
    const flip = async (on: boolean) => {
      await changeFlag(w.t.db, 'specs.goals', () => ({ enabled: true, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCP-14 test' })
      await w.deps.flags.refresh()
    }
    await flip(false)
    try {
      const one = await goal(projectId, 1)
      for (const res of [await call(projectId, { action: 'link', ...chosen(one), places: places(spec, 1, 1) }), await w.call(P.owner, 'PUT', base(projectId, `/changes/${one.changes[0]!.id}/reason`), { reason: 'x', was: null }), await decideWork(projectId, 'keep', [{ id: crypto.randomUUID(), version: 1 }])]) expect(res.body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'specs.goals' } })
      expect(await page(projectId)).toMatchObject({ enabled: false, goals: [{ counts: { serves: 1 } }, {}] })
      expect(await beside(spec.documentId)).toEqual({ enabled: false, goals: [], items: [] })
      await write(documentId, problem({ 2: 'Orders arrive on the same day' }))
    } finally {
      await flip(true)
    }
    expect((await list(projectId, 'open')).total).toBe(1)
  })

  test('no activity or audit entry has a goal, a title or a reason', async () => {
    const projectId = await aProject()
    const documentId = await product(projectId, problem({ 1: 'Zebragoal one', 2: 'Zebragoal two' }))
    const spec = await aSpec(projectId, ['Zebratitle'], tasksFor(1))
    await generate(spec)
    await inA((tx) => proposeGoals(tx, sctx, { userId: P.editor.userId, source: 'agent' }, projectId, [{ number: 1, documentId: spec.documentId, anchor: '1', reason: 'Zebrareason' }]))
    await decide(projectId, { action: 'accept', linkIds: linkIds(await list(projectId, 'proposed'), 1) })
    await later(projectId)
    await write(documentId, problem({ 2: 'Zebragoal two' }))
    await ok(await w.call(P.editor, 'PUT', base(projectId, `/changes/${(await goal(projectId, 1)).changes[0]!.id}/reason`), { reason: 'Zebrareason', was: null }))
    await decide(projectId, { action: 'drop', from: 'open', linkIds: linkIds(await list(projectId, 'open'), 1) })
    await ok(await decideWork(projectId, 'cancel', (await workOf(projectId)).items))
    const rows = await w.t.admin`select (select count(*)::int from audit_events where action like 'specs.goals.%' and details->>'project_id' = ${projectId}) as audits, (select count(*)::int from audit_events where action like 'specs.goals.%' and details::text ~ 'Zebra') as told, (select count(*)::int from spec_activity where verb like 'specs.goals.%' and data::text ~ 'Zebra') as said`
    expect(rows[0]).toEqual({ audits: 7, told: 0, said: 0 })
  })
})
