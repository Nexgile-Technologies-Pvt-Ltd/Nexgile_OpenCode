/**
 * SHL-2 on PostgreSQL: the five numbers of a project's home and the lists behind them. What each number counts and what it
 * leaves out (deleted, archived, canceled, "not now"), that a list has exactly the rows of its number, what somebody with a part
 * of the project, a guest and another organisation get, the facts of a document (written, its criteria) after a change and for old
 * rows, that one failed number leaves the other four, and the time with 200 features, 2,000 items and 3,000 criteria. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { PROJECT_STAGE_LISTS, PROJECT_STAGE_SHOWS, ProjectHome, ProjectStageRows, type ProjectStageList, type ProjectStages, type ProjectStageShow } from '@nexgile/platform-client'
import { guestRows } from '../../../test/helpers/guests.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { createLogger } from '../../observability/logger.ts'
import { catchUpDocumentFacts, catchUpEveryOrganisation, catchUpInRequest } from '../document-facts.ts'
import { projectStages, type StagesEnv } from '../home-stages.ts'
import { createProjectDoc } from '../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { seedLargeProject } from '../work-items/seed-large.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
let owner: Person
let editor: Person
let viewer: Person
let outsider: Person
const DAY = 86_400_000

const flag = async (key: string, on: boolean) => {
  await changeFlag(w.t.db, key, () => (on ? { enabled: true, percent: 100 } : { enabled: false }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `SHL-2 test: ${key}` })
  await w.deps.flags.refresh()
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'stages')
  A = c.orgA.id
  owner = c.members.A.owner
  editor = c.members.A.editor
  viewer = c.members.A.viewer
  outsider = c.members.B.owner
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxDocumentsPerProject: 5000 }, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const by = () => ({ userId: owner.userId, source: 'person' as const })
const inA = <T>(fn: Parameters<OrgsWorld['t']['db']['withOrg']>[1]) => w.t.db.withOrg(A, fn, { userId: owner.userId }) as Promise<T>
const at = (projectId: string, rest = '') => `/api/v1/orgs/${A}/spec-projects/${projectId}${rest}`
const ok = async (call: Promise<{ status: number; body: any }>, status = 200) => {
  const res = await call
  expect([res.status, res.body?.error?.code]).toEqual([status, undefined])
  return res.body
}

let keys = 0
async function newProject(): Promise<string> {
  const key = `ST${(++keys).toString(36).toUpperCase().padStart(2, '0')}`
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, by(), { name: `Stages ${key}`, key, visibility: 'private' })
    await putMember(tx, sctx, by(), project.id, editor.userId, 'editor')
    await putMember(tx, sctx, by(), project.id, viewer.userId, 'viewer')
    return project.id
  })
}

const requirements = (title: string, criteria: number) =>
  [`# Requirements: ${title}`, '', '### Requirement 1: Keep it', '', '**User Story:** As a buyer, I want it kept, so that I can come back.', '', '#### Acceptance Criteria', '',
    ...Array.from({ length: criteria }, (_, i) => `${i + 1}. WHEN step ${i + 1} of ${title} is done THEN THE shop SHALL keep the basket`), ''].join('\n')

interface Spec {
  id: string
  slug: string
  docs: Record<string, string>
}
const newSpec = (projectId: string, name: string, markdown: Partial<Record<'requirements' | 'design' | 'tasks' | 'bugfix', string>> = {}, type: 'feature' | 'bugfix' = 'feature'): Promise<Spec> =>
  inA(async (tx) => {
    const made = await createSpec(tx, sctx, by(), projectId, { name, type, flow: type === 'bugfix' ? 'bugfix' : 'requirements-first', markdown } as never)
    return { id: made.spec.id, slug: made.spec.slug, docs: Object.fromEntries(made.documents.map((d) => [d.kind, d.id])) }
  })
const newFeature = (projectId: string, title: string, markdown?: string): Promise<string> =>
  inA(async (tx) => (await createProjectDoc(tx, sctx, by(), projectId, { kind: 'feature', name: title.toLowerCase().replaceAll(' ', '-'), title, ...(markdown === undefined ? {} : { markdown }) } as never)).id)

async function store(documentId: string, markdown: string) {
  const sha = new Bun.CryptoHasher('sha256').update(markdown).digest('hex')
  await w.t.admin`update spec_documents set markdown = ${markdown}, markdown_sha256 = ${sha}, size_bytes = ${Buffer.byteLength(markdown)}, revision = revision + 1 where id = ${documentId}`
}
const approve = (specId: string, phase: string) =>
  w.t.admin`update specs set workflow = jsonb_set(jsonb_set(workflow, '{approvals}', coalesce(workflow -> 'approvals', '{}')), array['approvals', ${phase}::text], jsonb_build_object('at', now()::text, 'by', ${owner.userId}::text)) where id = ${specId}`

async function stagesOf(who: Person, projectId: string): Promise<ProjectStages> {
  const home = ProjectHome.parse(await ok(w.call(who, 'GET', at(projectId, '/home'))))
  expect(home.stages).toBeDefined()
  return home.stages!
}
async function rowsOf(who: Person, projectId: string, stage: ProjectStageList, show: ProjectStageShow = 'all', limit = 100): Promise<{ counts: ProjectStageRows['counts']; items: ProjectStageRows['items'] }> {
  const items: ProjectStageRows['items'] = []
  let cursor: string | null = null
  for (;;) {
    const page: ProjectStageRows = ProjectStageRows.parse(await ok(w.call(who, 'GET', at(projectId, `/stages/${stage}?show=${show}&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`))))
    items.push(...page.items)
    cursor = page.nextCursor
    if (cursor === null) return { counts: page.counts, items }
  }
}
/** Every number of the home is the length of its list, for this person. */
async function expectSame(who: Person, projectId: string): Promise<void> {
  const stages = await stagesOf(who, projectId)
  for (const stage of PROJECT_STAGE_LISTS) {
    const n = stages[stage]!
    const expected = n.state === 'counted' ? { all: n.total, done: n.done, open: n.total - n.done, waiting: n.waiting } : { all: 0, done: 0, open: 0, waiting: 0 }
    for (const show of PROJECT_STAGE_SHOWS) {
      const { counts, items } = await rowsOf(who, projectId, stage, show, 3)
      expect([stage, show, items.length, counts]).toEqual([stage, show, expected[show], expected])
      expect(new Set(items.map((i) => `${i.documentId} ${i.criterion?.id}`)).size).toBe(items.length)
    }
  }
}

const newCase = async (projectId: string, criteria: string[], status = 'active'): Promise<{ id: string }> =>
  (await ok(w.call(editor, 'POST', at(projectId, '/test-cases'), { title: `Checks ${criteria.join(' ')}`, steps: [{ action: 'Open the basket', expected: 'It is there' }], status, criteria }), 201)).testCase
const newItem = (projectId: string, title: string) => ok(w.call(editor, 'POST', at(projectId, '/work-items'), { title }), 201)

describe('what is counted', () => {
  test('a new project uses none of the five, and its lists are empty', async () => {
    const p = await newProject()
    expect(await stagesOf(owner, p)).toEqual({ requirements: { state: 'unused' }, designs: { state: 'unused' }, work: { state: 'unused' }, tests: { state: 'unused' }, feedback: { state: 'unused' } })
    await expectSame(owner, p)
  })

  test('requirements: starter text and a title alone are not written, a text of its own is; an open comment that says what is wrong is a flag; deleted and retired ones are gone', async () => {
    const p = await newProject()
    const starter = await newSpec(p, 'Only the starter text')
    expect((await stagesOf(owner, p)).requirements).toEqual({ state: 'counted', total: 1, done: 0, waiting: 0 })
    // no criterion of the starter text is one, so nothing is asked of the tests, and an empty design is no design
    expect((await stagesOf(owner, p)).tests).toEqual({ state: 'unused' })
    expect((await stagesOf(owner, p)).designs).toEqual({ state: 'unused' })
    await w.t.admin`update specs set title = 'Another title' where id = ${starter.id}`
    const [before] = (await w.t.admin`select markdown from spec_documents where id = ${starter.docs.requirements!}`) as Array<{ markdown: string }>
    await store(starter.docs.requirements!, before!.markdown.replace(/^# .*/, '# Another title'))
    expect((await stagesOf(owner, p)).requirements).toEqual({ state: 'counted', total: 1, done: 0, waiting: 0 })

    const written = await newSpec(p, 'Saved baskets', { requirements: requirements('saved baskets', 2) })
    const half = await newSpec(p, 'Half written', { requirements: `${requirements('half', 1)}2. WHEN <trigger> THEN THE <system> SHALL <response>\n` })
    const feature = await newFeature(p, 'Checkout')
    await newFeature(p, 'Basket', '# Basket\n\n## Overview\n\nA basket holds what a buyer wants.\n')
    expect((await stagesOf(owner, p)).requirements).toEqual({ state: 'counted', total: 5, done: 2, waiting: 0 })

    await ok(w.call(editor, 'POST', `/api/v1/orgs/${A}/documents/${written.docs.requirements}/comment-threads`, { anchor: { type: 'document' }, body: 'How long?' }), 201)
    expect((await stagesOf(owner, p)).requirements).toMatchObject({ waiting: 0 })
    const flag = (await ok(w.call(editor, 'POST', `/api/v1/orgs/${A}/documents/${written.docs.requirements}/comment-threads`, { anchor: { type: 'document' }, body: 'How long is a basket kept?', kind: 'missing' }), 201)) as { id: string }
    expect((await stagesOf(owner, p)).requirements).toEqual({ state: 'counted', total: 5, done: 2, waiting: 1 })
    const flagged = await rowsOf(owner, p, 'requirements', 'waiting')
    expect(flagged.items.map((i) => [i.specSlug, i.done, i.waiting])).toEqual([['saved-baskets', true, true]])
    await expectSame(owner, p)
    await ok(w.call(editor, 'POST', `/api/v1/orgs/${A}/comment-threads/${flag.id}/resolve`))
    expect((await stagesOf(owner, p)).requirements).toMatchObject({ waiting: 0 })

    // the text of a feature is written: the next answer says so, without any job
    await store(feature, '# Checkout\n\n## Overview\n\nA buyer pays here.\n')
    expect((await stagesOf(owner, p)).requirements).toMatchObject({ total: 5, done: 3 })
    await w.t.admin`update spec_documents set retired_at = now() where id = ${feature}`
    await w.t.admin`update specs set deleted_at = now() where id = ${half.id}`
    expect((await stagesOf(owner, p)).requirements).toMatchObject({ total: 3, done: 2 })
    await expectSame(owner, p)
  })

  test('a bug report counts by its own text, and its criteria are criteria', async () => {
    const p = await newProject()
    const bug = await newSpec(p, 'Basket is lost', {}, 'bugfix')
    expect((await stagesOf(owner, p)).requirements).toEqual({ state: 'counted', total: 1, done: 0, waiting: 0 })
    await store(bug.docs.bugfix!, ['# Bugfix Document: Basket is lost', '', '## Summary', '', 'A sign-in empties the basket.', '', '## Current Behaviour', '', '- C1: WHEN a buyer signs in THEN THE shop empties the basket', '', '## Expected Behaviour', '', '- E1: WHEN a buyer signs in THEN THE shop SHALL keep the basket', '', '## Unchanged Behaviour', '', '- U1: WHEN a guest leaves THEN THE shop SHALL CONTINUE TO drop the basket', '', '## Root Cause', '', 'The sign-in makes a new one.', ''].join('\n'))
    const stages = await stagesOf(owner, p)
    expect(stages.requirements).toEqual({ state: 'counted', total: 1, done: 1, waiting: 0 })
    // what happens today is not something to test; what should happen and what must stay are
    expect(stages.tests).toEqual({ state: 'counted', total: 2, done: 0, waiting: 2 })
    expect((await rowsOf(owner, p, 'tests')).items.map((i) => i.criterion?.id)).toEqual(['E1', 'U1'])
    await expectSame(owner, p)
  })

  test('designs: one that somebody began counts; it is agreed with its approval, one of the system without; a file that is gone and a difference take that back', async () => {
    const p = await newProject()
    const spec = await newSpec(p, 'Pay again', { requirements: requirements('pay again', 1), design: '# Design\n\n## Overview\n\nThe card is charged by a queue.\n' })
    await newSpec(p, 'No design yet', { requirements: requirements('none', 1) })
    const system = await inA<{ id: string }>((tx) => createProjectDoc(tx, sctx, by(), p, { kind: 'system_design', scope: 'service', name: 'checkout', title: 'Checkout service' } as never))
    expect((await stagesOf(owner, p)).designs).toEqual({ state: 'counted', total: 1, done: 0, waiting: 0 })
    await store(system.id, '# Checkout service\n\nIt takes the money in `src/pay.ts`.\n')
    expect((await stagesOf(owner, p)).designs).toEqual({ state: 'counted', total: 2, done: 1, waiting: 0 })
    await approve(spec.id, 'design')
    expect((await stagesOf(owner, p)).designs).toEqual({ state: 'counted', total: 2, done: 2, waiting: 0 })
    await w.t.admin`
      insert into spec_document_links (id, org_id, project_id, document_id, position, kind, href, target_path, status, checked_at)
      values (${crypto.randomUUID()}, ${A}, ${p}, ${system.id}, 900, 'code', 'src/pay.ts', 'src/pay.ts', 'missing', now())`
    expect((await stagesOf(owner, p)).designs).toEqual({ state: 'counted', total: 2, done: 1, waiting: 1 })
    expect((await rowsOf(owner, p, 'designs', 'waiting')).items.map((i) => [i.kind, i.name])).toEqual([['system_design', 'checkout']])
    await expectSame(owner, p)

    // the design of the spec says something else than its requirements: a difference (DFT-1), until the sides agree or a person says that it is none
    const difference = crypto.randomUUID()
    await w.t.admin`
      insert into drift_differences (id, org_id, project_id, number, question, state, before_merge, sides, since, created_at, updated_at)
      values (${difference}, ${A}, ${p}, 1, 'How often is a card tried?', 'open', true, array['requirement', 'design'], now(), now(), now())`
    for (const [position, kind, document] of [[1, 'requirement', spec.docs.requirements!], [2, 'design', spec.docs.design!]] as const)
      await w.t.admin`
        insert into drift_difference_places (org_id, project_id, difference_id, position, kind, document_id, anchor, says, value)
        values (${A}, ${p}, ${difference}, ${position}, ${kind}, ${document}, ${kind === 'design' ? 'overview' : '1.1'}, 'It is tried twice', 'twice')`
    const set = async (change: { state?: string; before_merge?: boolean; decided_at?: string | null; decide_reason?: string | null; ended_at?: string | null; ended_why?: string | null }) => {
      await w.t.admin`update drift_differences set ${w.t.admin({ state: 'open', before_merge: false, decided_at: null, decide_reason: null, ended_at: null, ended_why: null, ...change })} where id = ${difference}`
      const { designs } = await stagesOf(owner, p)
      return designs.state === 'counted' ? [designs.done, designs.waiting] : []
    }
    const now = new Date().toISOString()
    expect(await set({ before_merge: true }), 'only in a pull request').toEqual([1, 1])
    expect(await set({})).toEqual([0, 2])
    await expectSame(owner, p)
    // decided: it no longer counts as one that nobody looked at, and the list says what is still to come
    const list = async () => (await rowsOf(owner, p, 'designs', 'all')).items.map((i) => [i.kind, i.done, i.waiting, i.decided ?? false])
    const decidedOf = async () => {
      const { designs } = await stagesOf(owner, p)
      return designs.state === 'counted' ? (designs.decided ?? 0) : null
    }
    const right = (position: number | null) => w.t.admin`update drift_differences set right_position = ${position} where id = ${difference}`
    expect(await set({ state: 'code_wrong', decided_at: now }), 'the design is right, the code follows').toEqual([1, 1])
    // (the system design names a file that is gone: that waits, whatever was decided)
    expect([await decidedOf(), await list()]).toEqual([1, [['system_design', false, true, false], ['design', true, false, true]]])
    await expectSame(owner, p)
    expect(await set({ state: 'text_wrong', decided_at: now }), 'the texts are still to change').toEqual([0, 1])
    expect([await decidedOf(), await list()]).toEqual([1, [['system_design', false, true, false], ['design', false, false, true]]])
    await right(2)
    expect(await set({ state: 'text_wrong', decided_at: now }), 'the design is the one that is right').toEqual([1, 1])
    await right(1)
    expect(await set({ state: 'text_wrong', decided_at: now }), 'it says the same as the one that is right').toEqual([1, 1])
    await w.t.admin`update drift_difference_places set value = 'once' where difference_id = ${difference} and position = 2`
    expect(await set({ state: 'text_wrong', decided_at: now }), 'it does not').toEqual([0, 1])
    await right(null)
    expect(await set({ state: 'text_wrong', decided_at: now, before_merge: true }), 'only in a pull request').toEqual([1, 1])
    expect(await decidedOf()).toBe(0)
    expect(await set({ state: 'not_a_difference', decided_at: now, decide_reason: 'Both are fine' })).toEqual([1, 1])
    expect(await set({ state: 'gone', ended_at: now, ended_why: 'agree' })).toEqual([1, 1])
    await w.t.admin`update drift_difference_places set gone_at = now() where difference_id = ${difference} and position = 2`
    expect(await set({}), 'the passage was deleted').toEqual([1, 1])
    await expectSame(owner, p)
  })

  test('work: done, in progress and blocked of the items that are not canceled and whose spec is there', async () => {
    const p = await newProject()
    const items: Array<{ id: string }> = []
    for (const title of ['One', 'Two', 'Three', 'Four', 'Five', 'Six']) items.push(await newItem(p, title))
    const set = (i: number, status: string) => w.t.admin`update work_items set status = ${status}, blocked_reason = ${status === 'blocked' ? 'The card provider' : null} where id = ${items[i]!.id}`
    await set(0, 'done')
    await set(1, 'done')
    await set(2, 'in_progress')
    await set(3, 'blocked')
    await set(4, 'canceled')
    expect((await stagesOf(owner, p)).work).toEqual({ state: 'counted', total: 5, done: 2, waiting: 1, inProgress: 1 })
    const spec = await newSpec(p, 'Gone soon')
    await w.t.admin`update work_items set spec_id = ${spec.id} where id = ${items[0]!.id}`
    await w.t.admin`update specs set deleted_at = now() where id = ${spec.id}`
    expect((await stagesOf(owner, p)).work).toEqual({ state: 'counted', total: 4, done: 1, waiting: 1, inProgress: 1 })
    // the same as the list that the number opens
    const listed = async (query: string) => (await ok(w.call(viewer, 'GET', at(p, `/work-items?limit=100${query}`)))).items.length
    expect([await listed('&status=done'), await listed('&status=in_progress'), await listed('&status=blocked')]).toEqual([1, 1, 1])
  })

  test('tests: a criterion with an active case is tested, one with a draft, a deleted case or none is not; "not now" is left out; the module off', async () => {
    const p = await newProject()
    const spec = await newSpec(p, 'Saved basket', { requirements: requirements('basket', 4) })
    await newCase(p, [`${spec.slug}:1.1`])
    const second = await newCase(p, [`${spec.slug}:1.1`, `${spec.slug}:1.2`])
    await newCase(p, [`${spec.slug}:1.3`], 'draft')
    expect((await stagesOf(owner, p)).tests).toEqual({ state: 'counted', total: 4, done: 2, waiting: 2 })
    const open = await rowsOf(viewer, p, 'tests', 'waiting')
    expect(open.items.map((i) => [i.specSlug, i.criterion?.id, i.criterion?.text])).toEqual([
      ['saved-basket', '1.3', 'WHEN step 3 of basket is done THEN THE shop SHALL keep the basket'],
      ['saved-basket', '1.4', 'WHEN step 4 of basket is done THEN THE shop SHALL keep the basket'],
    ])
    await expectSame(owner, p)
    await w.t.admin`update test_cases set deleted_at = now() where id = ${second.id}`
    expect((await stagesOf(owner, p)).tests).toEqual({ state: 'counted', total: 4, done: 1, waiting: 3 })
    // one more criterion in the text is one more to test
    await store(spec.docs.requirements!, requirements('basket', 5))
    expect((await stagesOf(owner, p)).tests).toEqual({ state: 'counted', total: 5, done: 1, waiting: 4 })
    await w.t.admin`
      insert into requirement_scope (id, org_id, project_id, document_id, anchor, importance, decided_by) values (${crypto.randomUUID()}, ${A}, ${p}, ${spec.docs.requirements!}, '1', 'not_now', ${owner.userId})`
    expect((await stagesOf(owner, p)).tests).toEqual({ state: 'unused' })
    await w.t.admin`delete from requirement_scope where project_id = ${p}`

    await flag('specs.tests', false)
    try {
      expect((await stagesOf(owner, p)).tests).toEqual({ state: 'unused' })
      const refused = await w.call(owner, 'GET', at(p, '/stages/tests'))
      expect([refused.status, refused.body.error.code]).toEqual([403, 'feature_disabled'])
    } finally {
      await flag('specs.tests', true)
    }
  })

  test('feedback: what came in seven days, what nobody sorted, and the themes it belongs to; archived themes do not grow', async () => {
    const p = await newProject()
    const item = async (title: string): Promise<{ id: string }> => (await ok(w.call(viewer, 'POST', at(p, '/feedback'), { title, body: 'It would help.' }), 201)).item
    const theme = async (status: string, n: number) => {
      const id = crypto.randomUUID()
      await w.t.admin`insert into feedback_themes (id, org_id, project_id, number, title, status) values (${id}, ${A}, ${p}, ${n}, ${`Theme ${n}`}, ${status})`
      return id
    }
    const old = await item('Long ago')
    await w.t.admin`update feedback_items set created_at = ${new Date(w.clock.now - 8 * DAY)} where id = ${old.id}`
    expect((await stagesOf(viewer, p)).feedback).toEqual({ state: 'counted', total: 0, done: 0, waiting: 0, growing: 0 })
    const items = [await item('One'), await item('Two'), await item('Three')]
    const [open, archived] = [await theme('open', 91), await theme('archived', 92)]
    await w.t.admin`update feedback_items set theme_id = ${open}, status = 'triaged' where id = ${items[0]!.id}`
    await w.t.admin`update feedback_items set theme_id = ${archived}, status = 'triaged' where id = ${items[1]!.id}`
    expect((await stagesOf(viewer, p)).feedback).toEqual({ state: 'counted', total: 3, done: 2, waiting: 1, growing: 1 })
  })
})

describe('rights', () => {
  test('somebody with a part of the project gets the numbers of that part, no feedback, and nothing that tells of the rest', async () => {
    const p = await newProject()
    const part = await newFeature(p, 'Shipping', '# Shipping\n\n## Overview\n\nParcels leave at noon.\n')
    const theirs: Spec[] = []
    for (let i = 0; i < 10; i++) {
      const spec = await newSpec(p, `Spec ${i}`, { requirements: requirements(`spec ${i}`, 2) })
      if (i < 3) {
        theirs.push(spec)
        await w.t.admin`insert into spec_feature_links (org_id, project_id, spec_id, document_id) values (${A}, ${p}, ${spec.id}, ${part})`
      }
    }
    await newCase(p, ['spec-0:1.1'])
    await newCase(p, ['spec-9:1.1'])
    await newItem(p, 'Not theirs')
    await ok(w.call(viewer, 'POST', at(p, '/feedback'), { title: 'Hello', body: 'Not theirs either.' }), 201)
    const supplier = await w.signIn(uniqueEmail('stages-supplier'))
    await addMember(w, A, supplier, 'editor')
    await w.t.admin`insert into spec_project_area_members (org_id, project_id, user_id, role, created_at, updated_at) values (${A}, ${p}, ${supplier.userId}, 'editor', now(), now())`
    await w.t.admin`insert into spec_project_area_features (org_id, project_id, user_id, document_id) values (${A}, ${p}, ${supplier.userId}, ${part})`

    const whole = await stagesOf(owner, p)
    expect([whole.requirements, whole.tests]).toEqual([{ state: 'counted', total: 11, done: 11, waiting: 0 }, { state: 'counted', total: 20, done: 2, waiting: 18 }])
    const mine = await stagesOf(supplier, p)
    expect(mine.requirements).toEqual({ state: 'counted', total: 4, done: 4, waiting: 0 })
    expect(mine.tests).toMatchObject({ state: 'counted', total: 6 })
    expect(mine.work).toEqual({ state: 'unused' })
    expect(mine.feedback).toBeNull()
    const rows = await rowsOf(supplier, p, 'requirements')
    expect(rows.items.flatMap((i) => i.specId ?? []).sort()).toEqual(theirs.map((s) => s.id).sort())
    await expectSame(supplier, p)
  })

  test('a guest with a role on the project gets no feedback; another organisation, a stranger and signed out get nothing', async () => {
    const p = await newProject()
    const shared = await newSpec(p, 'For the guest', { requirements: requirements('guest', 1) })
    const guest = await w.signIn(uniqueEmail('stages-guest'))
    await guestRows(w.t.admin, { orgId: A, projectId: p, by: owner.userId, userId: guest.userId, email: guest.email, role: 'viewer', now: w.clock.now } as never)
    const mine = await stagesOf(guest, p)
    expect(mine.requirements).toEqual({ state: 'counted', total: 1, done: 1, waiting: 0 })
    expect(mine.feedback).toBeNull()

    // a comment that only members read is no open flag of the guest's, not even as a number
    const comment = (membersOnly: boolean, body: string) => ok(w.call(owner, 'POST', `/api/v1/orgs/${A}/documents/${shared.docs.requirements}/comment-threads`, { anchor: { type: 'document' }, body, kind: 'unclear', membersOnly }), 201)
    await comment(true, 'Which goods does the guest see?')
    expect((await stagesOf(owner, p)).requirements).toMatchObject({ waiting: 1 })
    expect((await stagesOf(guest, p)).requirements).toMatchObject({ waiting: 0 })
    expect((await rowsOf(guest, p, 'requirements', 'waiting')).items).toEqual([])
    await comment(false, 'Say how long an order may take.')
    expect((await stagesOf(guest, p)).requirements).toMatchObject({ waiting: 1 })
    await expectSame(guest, p)

    const stranger = await w.signIn(uniqueEmail('stages-stranger'))
    await addMember(w, A, stranger, 'editor')
    for (const stage of PROJECT_STAGE_LISTS) {
      for (const who of [outsider, stranger]) {
        const res = await w.call(who, 'GET', at(p, `/stages/${stage}`))
        expect([res.status, res.body.error.code]).toEqual([404, 'not_found'])
      }
      expect((await w.call(null, 'GET', at(p, `/stages/${stage}`))).status).toBe(401)
    }
  })

  test('wrong questions are refused with a sentence: a list that is none, a choice that is none, a page too large, a cursor that is none', async () => {
    const p = await newProject()
    for (const rest of ['/stages/work', '/stages/tests?show=some', '/stages/tests?limit=101', '/stages/tests?limit=0', '/stages/tests?cursor=nothing', `/stages/tests?cursor=${Buffer.from('["a","b",1]').toString('base64url')}`]) {
      const res = await w.call(owner, 'GET', at(p, rest))
      expect([rest, [400, 422].includes(res.status), typeof res.body.error.message]).toEqual([rest, true, 'string'])
    }
  })
})

describe('the facts of a document', () => {
  test('the job works out what is behind in every organisation, once; many at the same moment do it without an error', async () => {
    const p = await newProject()
    for (let i = 0; i < 25; i++) await newSpec(p, `Old ${i}`, { requirements: requirements(`old ${i}`, 1) })
    const behind = async () => Number(((await w.t.admin`select count(*)::int as n from spec_documents where project_id = ${p} and kind in ('requirements', 'design') and facts_revision is distinct from revision`) as Array<{ n: number }>)[0]!.n)
    expect(await behind()).toBe(50)
    await Promise.all([1, 2, 3].map(() => catchUpDocumentFacts(w.t.db, A, { projectId: p }, 1000)))
    expect(await behind()).toBe(0)
    await w.t.admin`update spec_documents set facts_revision = null, is_written = null, criterion_ids = null where project_id = ${p}`
    expect((await catchUpEveryOrganisation(w.t.db)).documents).toBeGreaterThanOrEqual(50)
    expect(await behind()).toBe(0)
    expect((await catchUpEveryOrganisation(w.t.db)).documents).toBe(0)
    const answers = await Promise.all(Array.from({ length: 6 }, () => stagesOf(owner, p)))
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1)
  })

  test('requests that come at once work out each text once: who comes later waits, and has what was written meanwhile; one that fails takes no other along', async () => {
    const p = await newProject()
    for (let i = 0; i < 25; i++) await newSpec(p, `Many ${i}`, { requirements: requirements(`many ${i}`, 1) })
    const behind = async (projectId = p) => Number(((await w.t.admin`select count(*)::int as n from spec_documents where project_id = ${projectId} and kind in ('requirements', 'design') and (facts_revision is distinct from revision or (kind = 'requirements' and depth_revision is distinct from revision))`) as Array<{ n: number }>)[0]!.n)
    let transactions = 0
    /** What happens before the transaction with this number begins. */
    const before = new Map<number, () => Promise<unknown>>()
    const db: Pick<typeof w.t.db, 'withOrg'> = {
      withOrg: async (...args: Parameters<typeof w.t.db.withOrg>) => {
        await before.get(++transactions)?.()
        return w.t.db.withOrg(...args) as never
      },
    } as never
    expect(await behind()).toBe(50)
    await Promise.all(Array.from({ length: 5 }, () => catchUpInRequest(db, A, p)))
    // 20, 20 and 10 texts, and one look for the four that came later
    expect([await behind(), transactions]).toEqual([0, 4])

    const forget = () => w.t.admin`update spec_documents set facts_revision = null, depth_revision = null where project_id = ${p}`
    // somebody writes after the first pass has read for the last time: who came later has it
    await forget()
    transactions = 0
    before.set(4, () => w.t.admin`update spec_documents set facts_revision = null where project_id = ${p} and kind = 'design'`)
    const first = catchUpInRequest(db, A, p)
    const later = [catchUpInRequest(db, A, p), catchUpInRequest(db, A, p)]
    await first
    await Promise.all(later)
    expect([await behind(), transactions]).toEqual([0, 5])

    // the first one fails: it says so, the others work, and nothing of it is left for the next
    await forget()
    transactions = 0
    before.clear()
    before.set(1, () => Promise.reject(new Error('The database is away')))
    const answers = await Promise.allSettled(Array.from({ length: 3 }, () => catchUpInRequest(db, A, p)))
    expect(answers.map((a) => a.status)).toEqual(['rejected', 'fulfilled', 'fulfilled'])
    expect([await behind(), transactions]).toEqual([0, 4])
    await forget()
    await catchUpInRequest(db, A, p)
    expect(await behind()).toBe(0)

    // another project does not wait for this one
    const other = await newProject()
    await newSpec(other, 'Beside it', { requirements: requirements('beside it', 1) })
    await forget()
    transactions = 0
    let go = () => {}
    const held = new Promise<void>((resolve) => (go = resolve))
    before.clear()
    before.set(1, () => held)
    const slow = catchUpInRequest(db, A, p)
    await catchUpInRequest(db, A, other)
    expect([await behind(other), await behind()]).toEqual([0, 50])
    go()
    await slow
    expect(await behind()).toBe(0)
  })
})

describe('when one fails', () => {
  test('the other four are there, and the next answer has all five', async () => {
    const p = await newProject()
    await newSpec(p, 'Counted', { requirements: requirements('counted', 1) })
    await newItem(p, 'Counted too')
    const reader = { userId: owner.userId, tests: true, feedback: true }
    const env = (failing?: string): StagesEnv => ({
      db: w.t.db,
      now: () => w.clock.now,
      logger: createLogger({ level: 'silent' } as never),
      beforeStage: (stage) => {
        if (stage === failing) throw new Error('down')
      },
    })
    const all = await projectStages(env(), A, p, reader)
    for (const failing of ['requirements', 'designs', 'work', 'tests', 'feedback'] as const) {
      expect(await projectStages(env(failing), A, p, reader)).toEqual({ ...all, [failing]: { state: 'failed' } })
    }
  })
})

describe('time', () => {
  test('200 features, 2,000 items and 3,000 criteria: the home answers within 300 ms at the 95th percentile', async () => {
    const { projectId: p } = await seedLargeProject(w.t.db, { audit: w.deps.auditSink, now: () => w.clock.now, specs: sctx }, { orgId: A, projectKey: 'STLOAD', items: 2000, seed: 20_261_228 })
    for (let batch = 0; batch < 10; batch++) {
      await inA(async (tx) => {
        for (let i = 0; i < 20; i++) {
          const n = batch * 20 + i
          await createSpec(tx, sctx, by(), p, { name: `Load ${n}`, type: 'feature', flow: 'requirements-first', markdown: { requirements: requirements(`load ${n}`, 15), design: `# Design\n\nPart ${n}.\n` } } as never)
          await createProjectDoc(tx, sctx, by(), p, { kind: 'feature', name: `feature-${n}`, title: `Feature ${n}`, markdown: `# Feature ${n}\n\n## Overview\n\nWhat it does.\n` } as never)
        }
      })
    }
    // 1,500 cases, each for one criterion, and 3,000 pieces of feedback, a tenth of this week
    await w.t.admin`
      with made as (
        insert into test_cases (id, org_id, project_id, number, title, steps, status)
        select gen_random_uuid(), ${A}, ${p}, 100000 + g, 'Case ' || g, '[{"action": "Open", "expected": "Open"}]'::jsonb, 'active' from generate_series(1, 1500) g returning id, number)
      insert into test_case_criteria (org_id, case_id, spec_id, criterion_id)
      select ${A}, m.id, s.id, '1.' || (1 + (m.number % 15)) from made m join specs s on s.project_id = ${p} and s.slug = 'load-' || ((m.number - 100001) / 15 * 2 % 200)`
    await w.t.admin`
      insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter, created_at)
      select gen_random_uuid(), ${A}, ${p}, 100000 + g, 'Item ' || g, 'Text', 'member', '{"kind": "member"}'::jsonb, ${new Date(w.clock.now)}::timestamptz - make_interval(hours => g) from generate_series(1, 3000) g`
    const cold = performance.now()
    await stagesOf(owner, p)
    const coldMs = performance.now() - cold
    await w.t.admin`analyze`
    const stages = await stagesOf(owner, p)
    expect(stages.requirements).toEqual({ state: 'counted', total: 400, done: 400, waiting: 0 })
    expect(stages.tests).toMatchObject({ state: 'counted', total: 3000 })
    expect(stages.work).toMatchObject({ state: 'counted' })
    const times: number[] = []
    for (let i = 0; i < 40; i++) {
      const t0 = performance.now()
      await ok(w.call(i % 2 === 0 ? editor : owner, 'GET', at(p, '/home')))
      times.push(performance.now() - t0)
    }
    const sorted = times.sort((a, b) => a - b)
    const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]!
    console.log(`[shl2-stages] first answer with 600 texts read: ${coldMs.toFixed(0)} ms; 40 answers of the whole home: median ${sorted[20]!.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms`)
    expect(p95).toBeLessThan(300)
  }, 600_000)
})
