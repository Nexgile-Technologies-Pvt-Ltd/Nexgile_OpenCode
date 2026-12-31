/**
 * The deleted documents of a project itself, brought back (deleted-documents.ts), through HTTP on PostgreSQL: with their text, comments,
 * versions and place, a feature in the tree with the sub-features that moved up; what somebody changed meanwhile stays; refused when it is
 * not deleted, when its place is taken, when the project is full, after 30 days and for who may not. Demands and links to a design
 * document that come back are in demand-links.integration.ts and design-docs.integration.ts. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { FeatureTree, ProjectDocumentSummary, RestoredDocument, SPECS_PROJECT_DOCS_ROUTES } from '@nexgile/platform-client'
import { MAX_FEATURES_PER_PROJECT } from '@nexgile/spec-model/features'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { createProjectDoc } from '../project-docs.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(30_000)

const DAY = 86_400_000
let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const by = () => ({ userId: P.owner.userId, source: 'person' as const })
const org = (path: string) => `/api/v1/orgs/${A}${path}`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'gone')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'viewer'] as const) {
    P[who] = await w.signIn(`gone-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await w?.close()
})

// Creates are 30 an hour for each person: every test starts in a new hour
beforeEach(() => {
  w.clock.now += 3_601_000
})

let keys = 0
async function aProject(): Promise<string> {
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, by(), { name: 'Shop', key: `GN${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: '', visibility: 'private' })
      for (const who of ['admin', 'editor', 'viewer'] as const) await putMember(tx, sctx, by(), project.id, P[who].userId, who)
      return project.id
    },
    { userId: P.owner.userId },
  )
}

async function aDocument(projectId: string, body: Record<string, unknown>): Promise<ProjectDocumentSummary> {
  const res = await w.call(P.editor, 'POST', org(`/spec-projects/${projectId}/documents`), body)
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  return ProjectDocumentSummary.parse(res.body)
}
const aFeature = (projectId: string, name: string) => aDocument(projectId, { kind: 'feature', name, title: name })
async function under(parentId: string | null, ...ids: string[]) {
  for (const id of ids) expect((await w.call(P.editor, 'PATCH', org(`/documents/${id}/position`), { parentId })).status).toBe(200)
}
/** The tree as `name@level` in its order. */
async function shape(projectId: string) {
  const res = await w.call(P.editor, 'GET', org(`/spec-projects/${projectId}/features/tree`))
  return FeatureTree.parse(res.body).items.map((f) => `${f.name}@${f.level}`)
}
async function remove(...ids: string[]) {
  for (const id of ids) {
    expect((await w.call(P.admin, 'DELETE', org(`/documents/${id}`))).status).toBe(204)
    w.clock.now += 1_000
  }
}
const bringBack = (projectId: string, id: string, who: Person | null = P.admin) => w.call(who, 'POST', org(`/spec-projects/${projectId}/deleted-documents/${id}/restore`))
async function broughtBack(projectId: string, id: string) {
  const res = await bringBack(projectId, id)
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  return RestoredDocument.parse(res.body)
}
const refusal = (res: { status: number; body: any }) => [res.status, res.body.error.code, res.body.error.details?.reason ?? null]
async function deleted(projectId: string, query = '') {
  const res = await w.call(P.admin, 'GET', org(`/spec-projects/${projectId}/deleted-documents${query}`))
  expect(res.status).toBe(200)
  return SPECS_PROJECT_DOCS_ROUTES['specs.projectDocs.listDeleted'].response.parse(res.body)
}

describe('a deleted document', () => {
  test('is listed for 30 days, the last one first, and is there again with its text, comments, versions and folder', async () => {
    const projectId = await aProject()
    const text = '# Checkout\n\n## Requirements\n\n- REQ-1: THE SYSTEM SHALL charge the card once.\n'
    const feature = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, by(), projectId, { kind: 'feature', name: 'checkout', title: 'Checkout', markdown: text }), { userId: P.owner.userId })
    const product = await aDocument(projectId, { kind: 'product', name: 'vision', title: 'Vision' })
    const steering = await aDocument(projectId, { kind: 'steering', name: 'tech', title: 'Tech' })
    const design = await aDocument(projectId, { kind: 'system_design', name: 'overview', title: 'Overview', scope: 'overview' })
    const skill = await aDocument(projectId, { kind: 'skill', name: 'write-errors', title: 'Write errors', category: 'design', description: 'Use when wording errors.' })
    const thread = await w.call(P.editor, 'POST', org(`/documents/${feature.id}/comment-threads`), { anchor: { type: 'document' }, body: 'Who signs this off?' })
    expect(thread.status).toBe(201)
    const folder = await w.call(P.editor, 'POST', org(`/spec-projects/${projectId}/contents/folders`), { name: 'Buying', entries: [{ kind: 'document', id: product.id }] })
    expect([folder.status, folder.body?.error ?? null]).toEqual([201, null])
    const place = async () => (await w.t.admin`select folder_id as "folderId", position from spec_folder_items where document_id = ${product.id}`)[0]
    const placed = await place()
    expect(placed).toBeDefined()

    expect((await deleted(projectId)).items).toEqual([])
    const since = w.clock.now
    await remove(feature.id, product.id, steering.id, design.id, skill.id)
    expect((await w.call(P.editor, 'GET', org(`/documents/${feature.id}`))).status).toBe(404)
    const { items } = await deleted(projectId)
    expect(items.map((d) => [d.kind, d.name, d.title])).toEqual([
      ['skill', 'write-errors', 'Write errors'],
      ['system_design', 'overview', 'Overview'],
      ['steering', 'tech', 'Tech'],
      ['product', 'vision', 'Vision'],
      ['feature', 'checkout', 'Checkout'],
    ])
    expect(items.at(-1)).toMatchObject({ id: feature.id, deletedAt: new Date(since).toISOString(), purgeAfter: new Date(since + 30 * DAY).toISOString() })
    // page by page, and nothing twice
    const first = await deleted(projectId, '?limit=2')
    const rest = await deleted(projectId, `?limit=10&cursor=${encodeURIComponent(first.nextCursor!)}`)
    expect([...first.items, ...rest.items].map((d) => d.id)).toEqual(items.map((d) => d.id))
    // another project has none of them
    expect((await deleted(await aProject())).items).toEqual([])

    for (const d of items) expect(await broughtBack(projectId, d.id)).toEqual({ id: d.id, name: d.name, kind: d.kind, title: d.title, subFeatures: 0 })
    expect((await deleted(projectId)).items).toEqual([])
    const doc = await w.call(P.viewer, 'GET', org(`/documents/${feature.id}`))
    expect([doc.status, doc.body.title, doc.body.markdown]).toEqual([200, 'Checkout', text])
    const threads = await w.call(P.viewer, 'GET', org(`/documents/${feature.id}/comment-threads`))
    expect(threads.body.items.map((t: { id: string }) => t.id)).toEqual([thread.body.id])
    expect(await place()).toEqual(placed)
    const verbs = (await w.t.admin`select verb, data from spec_activity where project_id = ${projectId} and verb like '%.restored' order by id`) as Array<{ verb: string; data: Record<string, unknown> }>
    expect(verbs.map((v) => [v.verb, v.data.kind ?? v.data.scope])).toEqual([
      ['specs.project_document.restored', 'skill'],
      ['specs.design_document.restored', 'overview'],
      ['specs.project_document.restored', 'steering'],
      ['specs.project_document.restored', 'product'],
      ['specs.project_document.restored', 'feature'],
    ])
  })

  test('after 30 days it is in no list and cannot be brought back, also before the purge has run', async () => {
    const projectId = await aProject()
    const [early, late] = [await aFeature(projectId, 'early'), await aFeature(projectId, 'late')]
    await remove(early.id, late.id)
    const daysAgo = (id: string, days: number) => w.t.admin`update spec_documents set deleted_at = ${new Date(w.clock.now - days * DAY)} where id = ${id}`
    await daysAgo(early.id, 30)
    await daysAgo(late.id, 29.9)
    expect((await deleted(projectId)).items.map((d) => d.name)).toEqual(['late'])
    expect(refusal(await bringBack(projectId, early.id))).toEqual([404, 'not_found', null])
    await broughtBack(projectId, late.id)
  })

  test('is brought back by who may delete one, and in its own project alone', async () => {
    const projectId = await aProject()
    const other = await aProject()
    const feature = await aFeature(projectId, 'checkout')
    await remove(feature.id)
    for (const who of [P.editor, P.viewer]) {
      expect((await bringBack(projectId, feature.id, who)).status).toBe(403)
      expect((await w.call(who, 'GET', org(`/spec-projects/${projectId}/deleted-documents`))).status).toBe(403)
    }
    expect((await bringBack(projectId, feature.id, P.outsider)).status).toBe(404)
    expect((await bringBack(projectId, feature.id, null)).status).toBe(401)
    expect(refusal(await bringBack(other, feature.id))).toEqual([404, 'not_found', null])
    expect(refusal(await bringBack(projectId, crypto.randomUUID()))).toEqual([404, 'not_found', null])
    // a document of a spec is no document of the project: its spec is brought back
    const spec = await w.call(P.editor, 'POST', org(`/spec-projects/${projectId}/specs`), { name: 'Refunds', type: 'bugfix' })
    expect((await w.call(P.admin, 'DELETE', org(`/specs/${spec.body.id}`))).status).toBe(204)
    expect(refusal(await bringBack(projectId, spec.body.documents[0].id))).toEqual([404, 'not_found', null])
    expect((await deleted(projectId)).items.map((d) => d.id)).toEqual([feature.id])
  })

  test('two people at the same moment: it comes back once, and the other one is told', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId, 'checkout')
    await remove(feature.id)
    const both = await Promise.all([bringBack(projectId, feature.id), bringBack(projectId, feature.id, P.owner)])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(refusal(both.find((r) => r.status === 409)!)).toEqual([409, 'conflict', 'not_deleted'])
    expect((await w.t.admin`select count(*)::int as n from spec_activity where project_id = ${projectId} and verb = 'specs.project_document.restored'`)[0].n).toBe(1)
  })

  test('its name and file stay taken meanwhile, so nothing is in its place; the design of a feature that got another one stays deleted', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId, 'checkout')
    const design = (name: string) => ({ kind: 'system_design', name, title: name, scope: 'feature', featureId: feature.id })
    const first = await aDocument(projectId, design('checkout-inside'))
    await remove(first.id)
    expect((await w.call(P.editor, 'POST', org(`/spec-projects/${projectId}/documents`), design('checkout-inside'))).body.error.code).toBe('export_path_taken')
    const second = await aDocument(projectId, design('checkout-again'))
    const refused = await bringBack(projectId, first.id)
    expect(refusal(refused)).toEqual([409, 'conflict', 'feature_has_design'])
    expect(refused.body.error.details.documentId).toBe(second.id)
    expect((await deleted(projectId)).items.map((d) => d.id)).toEqual([first.id])
    await remove(second.id)
    await broughtBack(projectId, first.id)
  })

  test('a full project says so', async () => {
    const projectId = await aProject()
    const doc = await aFeature(projectId, 'checkout')
    await remove(doc.id)
    await w.t.admin`
      insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes)
      select gen_random_uuid(), org_id, project_id, kind, 'f-' || n, 'F ' || n, markdown, markdown_sha256, size_bytes from spec_documents, generate_series(1, ${MAX_FEATURES_PER_PROJECT}::int) n where id = ${doc.id}`
    expect((await bringBack(projectId, doc.id)).body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'features_per_project' } })
    // a retired one takes no room and stays retired
    await w.t.admin`update spec_documents set retired_at = now() where id = ${doc.id}`
    await broughtBack(projectId, doc.id)
    expect((await w.t.admin`select retired_at is not null as retired from spec_documents where id = ${doc.id}`)[0].retired).toBe(true)
  })
})

describe('a deleted feature in the tree', () => {
  test('stands where it was, and its sub-features are below it again, in their order', async () => {
    const projectId = await aProject()
    await aFeature(projectId, 'a')
    const [buy, pay, ship] = [await aFeature(projectId, 'buy'), await aFeature(projectId, 'pay'), await aFeature(projectId, 'ship')]
    await aFeature(projectId, 'z')
    const card = await aFeature(projectId, 'card')
    await under(buy.id, pay.id, ship.id)
    await under(pay.id, card.id)
    const before = await shape(projectId)
    expect(before).toEqual(['a@1', 'buy@1', 'pay@2', 'card@3', 'ship@2', 'z@1'])
    await remove(buy.id)
    expect(await shape(projectId)).toEqual(['a@1', 'pay@1', 'card@2', 'ship@1', 'z@1'])
    expect((await broughtBack(projectId, buy.id)).subFeatures).toBe(2)
    expect(await shape(projectId)).toEqual(before)
    // once more: nothing is left over from the first time
    await under(null, ship.id)
    await remove(buy.id)
    expect((await broughtBack(projectId, buy.id)).subFeatures).toBe(1)
    expect(await shape(projectId)).toEqual(['a@1', 'buy@1', 'pay@2', 'card@3', 'z@1', 'ship@1'])
  })

  test('what somebody put elsewhere since stays there', async () => {
    const projectId = await aProject()
    const [buy, pay, ship, other] = [await aFeature(projectId, 'buy'), await aFeature(projectId, 'pay'), await aFeature(projectId, 'ship'), await aFeature(projectId, 'other')]
    await under(buy.id, pay.id, ship.id)
    await remove(buy.id)
    await under(other.id, ship.id)
    expect((await broughtBack(projectId, buy.id)).subFeatures).toBe(1)
    expect(await shape(projectId)).toEqual(['buy@1', 'pay@2', 'other@1', 'ship@2'])
  })

  test('its parent was deleted too: each comes back to the other, whichever is first', async () => {
    for (const parentFirst of [true, false]) {
      const projectId = await aProject()
      const [top, buy, pay] = [await aFeature(projectId, 'top'), await aFeature(projectId, 'buy'), await aFeature(projectId, 'pay')]
      await under(top.id, buy.id)
      await under(buy.id, pay.id)
      await remove(pay.id, buy.id)
      expect(await shape(projectId)).toEqual(['top@1'])
      for (const id of parentFirst ? [buy.id, pay.id] : [pay.id, buy.id]) await broughtBack(projectId, id)
      expect(await shape(projectId)).toEqual(['top@1', 'buy@2', 'pay@3'])
    }
  })

  test('no room below its parent any more: it goes to the top; a sub-feature that would be too deep stays', async () => {
    const projectId = await aProject()
    const [l1, l2, l3, l4, l5] = [await aFeature(projectId, 'l1'), await aFeature(projectId, 'l2'), await aFeature(projectId, 'l3'), await aFeature(projectId, 'l4'), await aFeature(projectId, 'l5')]
    const [buy, pay] = [await aFeature(projectId, 'buy'), await aFeature(projectId, 'pay')]
    await aFeature(projectId, 'deep')
    await under(l5.id, buy.id)
    await under(buy.id, pay.id)
    await remove(buy.id)
    expect(await shape(projectId)).toEqual(['l1@1', 'l2@1', 'l3@1', 'l4@1', 'l5@1', 'pay@2', 'deep@1'])
    // its parent went down to the fourth level, and what was below it got something below it
    await under(l1.id, l2.id)
    await under(l2.id, l3.id)
    await under(l3.id, l5.id)
    expect((await broughtBack(projectId, buy.id)).subFeatures).toBe(0)
    expect(await shape(projectId)).toEqual(['l1@1', 'l2@2', 'l3@3', 'l5@4', 'buy@5', 'pay@5', 'l4@1', 'deep@1'])
    // the fifth: nothing goes below it
    await remove(buy.id)
    await under(null, pay.id)
    await under(l3.id, l4.id)
    await under(l4.id, l5.id)
    await broughtBack(projectId, buy.id)
    expect(await shape(projectId)).toEqual(['l1@1', 'l2@2', 'l3@3', 'l4@4', 'l5@5', 'deep@1', 'pay@1', 'buy@1'])
  })
})
