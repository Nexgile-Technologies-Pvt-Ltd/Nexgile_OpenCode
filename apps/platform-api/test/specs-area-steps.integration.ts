/**
 * RPL-4 on PostgreSQL: the next steps of a product's areas on the project's home (`specs.projects.home`'s `areas`) and
 * `specs.projects.areaStep`, which dismisses one or takes that back.
 *
 * Covered: the three kinds of step for the right areas, the undecided ones named, in the run's order; who sees them
 * (people who may suggest) and who dismisses (people who may edit); a step done by what the project holds (a feature in
 * the folder, a design, a finished Reverse engineering run; a spec linked to the folder or a feature under it, or one of
 * the area's name; a parity plan with the area on its old side), and back when that is deleted; a dismissal kept through a new save of the run, and gone with a new
 * answer; two people at once; an area renamed or answered differently meanwhile; the switch off; another organisation,
 * signed out, an archived project; the activity and the audit log without the area's name; the checklist's first
 * feature, which such a run does not count as written.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ProjectHome } from '@nexgile/platform-client'
import type { GetStartedState, ProductArea } from '@nexgile/platform-client/schemas/specs-workflows'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { moveFeature } from '../src/specs/feature-tree.ts'
import { setSpecFeatures } from '../src/specs/features.ts'
import { createProjectDoc, deleteProjectDoc } from '../src/specs/project-docs.ts'
import { archiveProject, createProject, createSpec, DEFAULT_SPECS_LIMITS, deleteSpec, putMember, type SpecsContext } from '../src/specs/store.ts'
import { saveWorkflowRun } from '../src/specs/workflow-runs.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
let app: WorldApp
const flagRows = staticFlagSource()
let flags: FlagService
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'outsider', Person>

beforeAll(async () => {
  w = await orgsWorld()
  flags = new FlagService({ env: 'test', source: flagRows, logger: w.deps.logger, refreshMs: 60_000 })
  await flags.start()
  app = w.app({ deps: { flags } })
  c = await twoOrgs(w, 'ars')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`ars-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await flags?.stop()
  await w?.close()
})

beforeEach(() => {
  w.clock.now += 3_601_000
})

let keys = 0
const owner = () => ({ userId: P.owner.userId, source: 'person' as const })
const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })

/** The Corner shop's areas: two built, one being replaced, one new, one nobody knows about. */
const SHOP_AREAS: ProductArea[] = [
  { name: 'Catalogue', answer: 'stays', paths: ['src/catalog'], lastChanged: '2026-11-02', document: 'catalogue' },
  { name: 'Cart and checkout', answer: 'replaced', paths: ['src/checkout'], lastChanged: '2009-04-17', document: 'cart-and-checkout' },
  { name: 'Loyalty points', answer: 'new', document: 'loyalty-points' },
  { name: 'Accounts', answer: 'unknown', paths: ['src/accounts'] },
]
const mixed = (areas: ProductArea[] = SHOP_AREAS, step: GetStartedState['step'] = 'done'): GetStartedState => ({ step, product: 'mixed', areas })
const saveRun = (projectId: string, state: GetStartedState) => inA((tx) => saveWorkflowRun(tx, projectId, 'get_started', state, P.editor.userId))

/** A private project of A with an admin, an editor, a commenter and a viewer, and the run saved. */
async function aProject(state: GetStartedState | null = mixed()): Promise<string> {
  const id = await inA(async (tx) => {
    const project = await createProject(tx, sctx, owner(), { name: 'Corner shop', key: `AR${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: 'RPL-4', visibility: 'private' })
    for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner(), project.id, P[who].userId, who)
    return project.id
  })
  if (state) await saveRun(id, state)
  return id
}

const feature = (projectId: string, title: string, parentId?: string) =>
  inA(async (tx) => {
    const doc = await createProjectDoc(tx, sctx, owner(), projectId, { kind: 'feature', title, name: title.toLowerCase().replaceAll(' ', '-') } as never)
    if (parentId) await moveFeature(tx, sctx, owner(), doc.id, { parentId } as never)
    return doc.id
  })

const home = (who: Person | null, projectId: string, orgId = A) => app.call(who, 'GET', `/api/v1/orgs/${orgId}/spec-projects/${projectId}/home`)
async function areas(projectId: string, who: Person = P.editor) {
  const res = await home(who, projectId)
  expect(res.status).toBe(200)
  return ProjectHome.parse(res.body).areas
}
/** The areas with a next step, each with its answer. */
const steps = async (projectId: string) => ((await areas(projectId))?.steps ?? []).map((s) => `${s.name}: ${s.answer}`)
const dismiss = (who: Person | null, projectId: string, area: string, answer: string, dismissed: boolean = true, orgId = A) =>
  app.call(who, 'PUT', `/api/v1/orgs/${orgId}/spec-projects/${projectId}/area-steps`, { area, answer, dismissed })

const ALL = ['Catalogue: stays', 'Cart and checkout: replaced', 'Loyalty points: new']

describe("the home's areas", () => {
  test('the three kinds of next step for the right areas, in order; an area nobody decided about is named, without a step', async () => {
    const projectId = await aProject()
    await feature(projectId, 'Catalogue')
    expect(await areas(projectId)).toEqual({
      steps: [
        { name: 'Catalogue', answer: 'stays', paths: ['src/catalog'], folder: { name: 'catalogue', title: 'Catalogue' }, listed: false },
        { name: 'Cart and checkout', answer: 'replaced', paths: ['src/checkout'], folder: null, listed: false },
        { name: 'Loyalty points', answer: 'new', paths: [], folder: null, listed: false },
      ],
      undecided: ['Accounts'],
    })
  })

  test('people who may suggest see them, a viewer does not; a new or an existing product, a project without a run and one still asking about its areas', async () => {
    const projectId = await aProject()
    for (const who of ['owner', 'admin', 'editor', 'commenter'] as const) expect((await areas(projectId, P[who]))?.steps).toHaveLength(3)
    expect(await areas(projectId, P.viewer)).toBeNull()
    expect((await home(P.outsider, projectId)).status).toBe(404)
    expect((await home(null, projectId)).status).toBe(401)
    expect(await areas(await aProject(null))).toBeNull()
    expect(await areas(await aProject({ step: 'done', product: 'new' }))).toBeNull()
    expect(await areas(await aProject({ step: 'knowledge', product: 'existing' }))).toBeNull()
    expect(await areas(await aProject({ step: 'areas', product: 'mixed' }))).toBeNull()
    expect(await areas(await aProject(mixed([], 'areas')))).toBeNull()
    // the first card answered, the second still open: what is known shows
    expect(await areas(await aProject(mixed(SHOP_AREAS.slice(0, 1), 'areas')))).toMatchObject({ steps: [{ name: 'Catalogue' }] })
  })

  test('15 areas with 20 long folders in other scripts: all of them, five folders each; a state of a later release shows nothing', async () => {
    const many: ProductArea[] = Array.from({ length: 15 }, (_, i) => ({ name: `領域 ${i} 🧾`, answer: 'stays', paths: Array.from({ length: 6 }, (_, k) => `src/${i}/${k}/${'ä'.repeat(40)}`) }))
    const projectId = await aProject(mixed(many))
    const shown = (await areas(projectId))!
    expect(shown.steps.map((s) => s.name)).toEqual(many.map((a) => a.name))
    expect(shown.steps.every((s) => s.paths.length === 5 && s.folder === null)).toBe(true)
    await w.t.admin`update spec_workflow_runs set state = jsonb_set(state, '{areas,0,answer}', '"sold"') where project_id = ${projectId}`
    expect(await areas(projectId)).toBeNull()
  })

  test('an area that stays is done once its folder holds a feature, its design is there or a Reverse engineering run of it finished', async () => {
    const byFeature = await aProject()
    const folder = await feature(byFeature, 'Catalogue')
    expect(await steps(byFeature)).toEqual(ALL)
    const child = await feature(byFeature, 'Product search', folder)
    expect(await steps(byFeature)).toEqual(ALL.slice(1))
    await inA((tx) => deleteProjectDoc(tx, sctx, owner(), child))
    expect(await steps(byFeature)).toEqual(ALL)

    const byDesign = await aProject()
    await inA((tx) => createProjectDoc(tx, sctx, owner(), byDesign, { kind: 'system_design', title: 'Catalogue design', name: 'catalogue-design', scope: 'module' } as never))
    expect(await steps(byDesign)).toEqual(ALL.slice(1))

    const byRun = await aProject()
    const run = (step: 'features' | 'done') => ({ step, mode: 'cooperative' as const, scope: { areas: [{ name: 'CATALOGUE' }], confirmed: true }, featureTreeConfirmed: true })
    await inA((tx) => saveWorkflowRun(tx, byRun, 'reverse_engineering', run('features'), P.editor.userId))
    expect(await steps(byRun)).toEqual(ALL)
    await inA((tx) => saveWorkflowRun(tx, byRun, 'reverse_engineering', run('done'), P.editor.userId))
    expect(await steps(byRun)).toEqual(ALL.slice(1))
    // SCP-13: a finished run about a prototype wrote no document of what is there, so the area is still to do
    await inA((tx) => saveWorkflowRun(tx, byRun, 'reverse_engineering', { ...run('done'), mode: 'prototype' }, P.editor.userId))
    expect(await steps(byRun)).toEqual(ALL)
  })

  test('a new area is done once a spec is linked to its folder or a feature under it, or has its name; a deleted spec brings the step back', async () => {
    const linked = await aProject()
    const folder = await feature(linked, 'Loyalty points')
    const deep = await feature(linked, 'Vouchers', await feature(linked, 'Rewards', folder))
    const made = await inA((tx) => createSpec(tx, sctx, owner(), linked, { name: 'Redeem a voucher', type: 'feature' }))
    expect(await steps(linked)).toEqual(ALL)
    await inA((tx) => setSpecFeatures(tx, sctx, owner(), made.spec.id, [deep]))
    expect(await steps(linked)).toEqual(ALL.slice(0, 2))
    await inA((tx) => deleteSpec(tx, sctx, owner(), made.spec.id))
    expect(await steps(linked)).toEqual(ALL)

    const named = await aProject()
    await inA((tx) => createSpec(tx, sctx, owner(), named, { name: 'loyalty points', type: 'feature' }))
    expect(await steps(named)).toEqual(ALL.slice(0, 2))
    // an area with the name of another area's spec is not done by it
    const other = await aProject(mixed([{ name: 'Loyalty', answer: 'new' }]))
    await inA((tx) => createSpec(tx, sctx, owner(), other, { name: 'Loyalty points', type: 'feature' }))
    expect(await steps(other)).toEqual(['Loyalty: new'])
  })

  test('an area that is replaced: its old features listed, then done once a parity plan has it on its old side; back when the plan is deleted', async () => {
    const projectId = await aProject()
    const plan = async (who: Person, body: unknown) => {
      const res = await app.call(who, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/parity`, body)
      expect(res.status).toBe(201)
      return (res.body as { id: string }).id
    }
    const drop = async (id: string) => expect((await app.call(P.admin, 'DELETE', `/api/v1/orgs/${A}/spec-projects/${projectId}/parity/${id}`)).status).toBe(204)
    const replaced = async () => (await areas(projectId))?.steps.find((s) => s.answer === 'replaced')
    // listed once the folder holds a feature; the folder alone is not a list
    const old = await feature(projectId, 'Old shop')
    const folder = await feature(projectId, 'Cart and checkout', old)
    expect(await replaced()).toMatchObject({ listed: false, folder: { name: 'cart-and-checkout' } })
    const child = await feature(projectId, 'Pay by card', folder)
    expect(await replaced()).toMatchObject({ listed: true })
    const next = await feature(projectId, 'New shop')
    const other = await feature(projectId, 'Stock')
    // a plan of another folder, or of one feature under the area's, does not compare the area
    const elsewhere = await plan(P.editor, { name: 'Stock', old: { projectId, folderId: other }, new: { folderId: next } })
    const part = await plan(P.editor, { name: 'Only cards', old: { projectId, folderId: child }, new: { folderId: next } })
    expect(await steps(projectId)).toEqual(ALL)
    // its folder does, and so does one above it
    for (const folderId of [folder, old]) {
      const id = await plan(P.editor, { name: 'Checkout', old: { projectId, folderId }, new: { folderId: next } })
      expect(await steps(projectId)).toEqual(['Catalogue: stays', 'Loyalty points: new'])
      await drop(id)
      expect(await steps(projectId)).toEqual(ALL)
    }
    await drop(elsewhere)
    await drop(part)
    // the old system in a project of its own: whole, or its folder with the area's name
    const legacy = await aProject(null)
    const [theirs, unlike] = [await feature(legacy, 'Cart and checkout'), await feature(legacy, 'Accounts')]
    for (const [folderId, done] of [[null, true], [theirs, true], [unlike, false]] as const) {
      const id = await plan(P.editor, { name: 'Legacy', old: { projectId: legacy, folderId } })
      expect(await steps(projectId)).toEqual(done ? ['Catalogue: stays', 'Loyalty points: new'] : ALL)
      await drop(id)
    }
    // a plan whose old project is archived later still counts
    const kept = await plan(P.editor, { name: 'Legacy', old: { projectId: legacy } })
    await inA((tx) => archiveProject(tx, sctx, owner(), legacy))
    expect(await steps(projectId)).toEqual(['Catalogue: stays', 'Loyalty points: new'])
    await drop(kept)
  })

  test("such a run does not count as the checklist's first feature; a finished one of a new product does", async () => {
    const first = async (projectId: string) => ProjectHome.parse((await home(P.editor, projectId)).body).checklist.find((s) => s.step === 'first_feature')!.done
    expect(await first(await aProject())).toBe(false)
    expect(await first(await aProject({ step: 'done', product: 'new' }))).toBe(true)
    expect(await first(await aProject({ step: 'done' }))).toBe(true)
  })
})

describe('dismissing a step', () => {
  test('for everyone in the project, kept when the run is saved again; taken back; both recorded without the name', async () => {
    const projectId = await aProject()
    const res = await dismiss(P.editor, projectId, 'cart AND checkout', 'replaced')
    expect(res.status).toBe(200)
    expect(res.body.steps.map((s: { name: string }) => s.name)).toEqual(['Catalogue', 'Loyalty points'])
    expect((await areas(projectId, P.owner))?.steps.map((s) => s.name)).toEqual(['Catalogue', 'Loyalty points'])
    // the agent's chat replaces the state whole: the dismissal stays
    await saveRun(projectId, mixed([...SHOP_AREAS].reverse()))
    expect(await steps(projectId)).toEqual(['Loyalty points: new', 'Catalogue: stays'])
    // twice is the same as once, and recorded once
    expect((await dismiss(P.admin, projectId, 'Cart and checkout', 'replaced')).status).toBe(200)
    expect((await dismiss(P.editor, projectId, 'Cart and checkout', 'replaced', false)).body.steps).toHaveLength(3)
    expect((await dismiss(P.editor, projectId, 'Cart and checkout', 'replaced', false)).body.steps).toHaveLength(3)
    const seen = await w.t.admin`select verb, data, object_type as "objectType" from spec_activity where project_id = ${projectId} and verb like 'specs.area_step.%' order by at, id`
    expect(seen.map((r: Record<string, unknown>) => [r.verb, r.data, r.objectType])).toEqual([
      ['specs.area_step.dismissed', { answer: 'replaced' }, 'spec_project'],
      ['specs.area_step.restored', { answer: 'replaced' }, 'spec_project'],
    ])
    const audited = await w.t.admin`select details from audit_events where target_id = ${projectId} and action like 'specs.area_step.%'`
    expect(audited).toHaveLength(2)
    expect(JSON.stringify(audited)).not.toContain('checkout')
  })

  test('an area that got another answer shows its new step; one dismissed before it was answered again stays away', async () => {
    const projectId = await aProject()
    await dismiss(P.editor, projectId, 'Catalogue', 'stays')
    const answered = (answer: ProductArea['answer']) => mixed(SHOP_AREAS.map((a) => (a.name === 'Catalogue' ? { ...a, answer } : a)))
    await saveRun(projectId, answered('replaced'))
    expect(await steps(projectId)).toEqual(['Catalogue: replaced', ...ALL.slice(1)])
    await saveRun(projectId, answered('stays'))
    expect(await steps(projectId)).toEqual(ALL.slice(1))
  })

  test('two people at once dismiss two steps: both are gone', async () => {
    const projectId = await aProject()
    const done = await Promise.all([dismiss(P.editor, projectId, 'Catalogue', 'stays'), dismiss(P.admin, projectId, 'Loyalty points', 'new'), dismiss(P.owner, projectId, 'Catalogue', 'stays')])
    expect(done.map((r) => r.status)).toEqual([200, 200, 200])
    expect(await steps(projectId)).toEqual(['Cart and checkout: replaced'])
    const [row] = await w.t.admin`select jsonb_array_length(dismissed) as n from spec_workflow_runs where project_id = ${projectId}`
    expect(row!.n).toBe(2)
  })

  test('refused: a commenter and a viewer (403), another organisation (404), signed out (401), an area that is gone or has another answer (404), an answer without a step (400)', async () => {
    const projectId = await aProject()
    expect((await dismiss(P.commenter, projectId, 'Catalogue', 'stays')).status).toBe(403)
    expect((await dismiss(P.viewer, projectId, 'Catalogue', 'stays')).status).toBe(403)
    expect((await dismiss(P.outsider, projectId, 'Catalogue', 'stays')).status).toBe(404)
    expect((await dismiss(P.outsider, projectId, 'Catalogue', 'stays', true, c.orgB.id)).status).toBe(404)
    expect((await dismiss(null, projectId, 'Catalogue', 'stays')).status).toBe(401)
    expect((await dismiss(P.editor, projectId, 'Warehouse', 'stays')).status).toBe(404)
    expect((await dismiss(P.editor, projectId, 'Catalogue', 'new')).status).toBe(404)
    expect((await dismiss(P.editor, projectId, 'Accounts', 'unknown')).status).toBe(400)
    expect((await dismiss(P.editor, projectId, '', 'stays')).status).toBe(400)
    expect((await dismiss(P.editor, projectId, 'x'.repeat(201), 'stays')).status).toBe(400)
    expect((await dismiss(P.editor, await aProject(null), 'Catalogue', 'stays')).status).toBe(404)
    expect(await steps(projectId)).toEqual(ALL)
  })

  test('the switch off: no areas and no dismissing, everything kept for when it is on again; an archived project is not found', async () => {
    const projectId = await aProject()
    await dismiss(P.editor, projectId, 'Catalogue', 'stays')
    flagRows.rows.set('specs.agent_workflows', { enabled: false })
    await flags.refresh()
    try {
      expect(await areas(projectId)).toBeNull()
      expect((await dismiss(P.editor, projectId, 'Loyalty points', 'new')).status).toBe(404)
    } finally {
      flagRows.rows.delete('specs.agent_workflows')
      await flags.refresh()
    }
    expect(await steps(projectId)).toEqual(ALL.slice(1))
    await inA((tx) => archiveProject(tx, sctx, owner(), projectId))
    expect((await dismiss(P.editor, projectId, 'Loyalty points', 'new')).status).toBe(404)
  })
})
