/**
 * DOC-2.1 through HTTP on PostgreSQL: the feature tree. New features go last at the top; a move nests, reorders and
 * lifts a feature (and a move to where it is changes nothing); cycles, more than five levels and a `before`/`after`
 * under another parent are 409 `tree_invalid`; two moves at once cannot make a cycle; a deleted feature's sub-features
 * move up; the tree lists each person's unread comment threads and the linked specs, open ones first; per role and
 * another organisation. Run by `bun run test:platform` with TEST_DATABASE_URL.
 *
 * The permission matrix of the two routes is in api.integration.ts (its MATRIX); their tenant isolation in
 * test/isolation-fixtures.ts; the pure parts (order, keys) in feature-tree.test.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { FeaturePlace, FeatureTree, ProjectDocumentSummary } from '@nexgile/platform-client'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'tree')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`tree-${who}-${Date.now().toString(36)}@a.test`)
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
const nextKey = () => `TR${(++keys).toString(36).toUpperCase().padStart(3, '0')}`

async function aProject(): Promise<string> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Shop', key: nextKey(), description: 'DOC-2', visibility: 'private' })
      for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner, project.id, P[who].userId, who)
      return project.id
    },
    { userId: P.owner.userId },
  )
}

const docs = (projectId: string) => `${org()}/spec-projects/${projectId}/documents`
const treePath = (projectId: string, orgId = A) => `${org(orgId)}/spec-projects/${projectId}/features/tree`
const positionOf = (documentId: string, orgId = A) => `${org(orgId)}/documents/${documentId}/position`

async function aFeature(projectId: string, name: string, title = name): Promise<ProjectDocumentSummary> {
  const res = await w.call(P.editor, 'POST', docs(projectId), { kind: 'feature', name, title })
  expect(res.status).toBe(201)
  return ProjectDocumentSummary.parse(res.body)
}

async function tree(projectId: string, who: Person = P.editor) {
  const res = await w.call(who, 'GET', treePath(projectId))
  expect(res.status).toBe(200)
  return FeatureTree.parse(res.body).items
}

/** The tree as `name@level` in its order. */
const shape = async (projectId: string, who: Person = P.editor) => (await tree(projectId, who)).map((f) => `${f.name}@${f.level}`)

async function move(id: string, body: Record<string, unknown>, who: Person = P.editor) {
  return w.call(who, 'PATCH', positionOf(id), body)
}

async function moved(id: string, body: Record<string, unknown>, who: Person = P.editor) {
  const res = await move(id, body, who)
  expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
  return FeaturePlace.parse(res.body)
}

const refusal = (res: { status: number; body: unknown }) => ({ status: res.status, ...((res.body as { error?: { code: string; details?: unknown } }).error ?? {}) })

async function activity(projectId: string, verb: string) {
  return (await w.t.admin`select object_id as "objectId", data from spec_activity where project_id = ${projectId} and verb = ${verb} order by id`) as Array<{ objectId: string; data: Record<string, unknown> }>
}

describe('the feature tree', () => {
  test('new features go last at the top; moves nest, reorder and lift them; the order survives a new read; a move to where it is changes nothing', async () => {
    const projectId = await aProject()
    expect(await tree(projectId)).toEqual([])
    const checkout = await aFeature(projectId, 'checkout', 'Checkout')
    const saved = await aFeature(projectId, 'saved-cards', 'Saved cards')
    const payments = await aFeature(projectId, 'payments', 'Payments')
    const search = await aFeature(projectId, 'search', 'A search')
    // in the order they were made, not by title
    expect(await shape(projectId)).toEqual(['checkout@1', 'saved-cards@1', 'payments@1', 'search@1'])

    // "Saved cards" under "Checkout"
    expect(await moved(saved.id, { parentId: checkout.id })).toMatchObject({ id: saved.id, parentId: checkout.id, level: 2 })
    expect(await shape(projectId)).toEqual(['checkout@1', 'saved-cards@2', 'payments@1', 'search@1'])
    const nodes = await tree(projectId)
    expect(nodes.find((n) => n.id === saved.id)).toMatchObject({ parentId: checkout.id, level: 2, title: 'Saved cards' })
    // "A search" before "Payments" at the top; "Payments" under "Checkout", before "Saved cards"
    await moved(search.id, { parentId: null, before: payments.id })
    await moved(payments.id, { parentId: checkout.id, before: saved.id })
    expect(await shape(projectId)).toEqual(['checkout@1', 'payments@2', 'saved-cards@2', 'search@1'])
    // after a sibling; back to the top, last
    await moved(payments.id, { parentId: checkout.id, after: saved.id })
    expect(await shape(projectId)).toEqual(['checkout@1', 'saved-cards@2', 'payments@2', 'search@1'])
    await moved(saved.id, { parentId: null })
    expect(await shape(projectId)).toEqual(['checkout@1', 'payments@2', 'search@1', 'saved-cards@1'])
    // the same order for another person (a Viewer reads it)
    expect(await shape(projectId, P.viewer)).toEqual(['checkout@1', 'payments@2', 'search@1', 'saved-cards@1'])

    // where it already is: the same place, no event
    const before = (await activity(projectId, 'specs.project_document.moved')).length
    const same = await moved(payments.id, { parentId: checkout.id })
    expect(same.parentId).toBe(checkout.id)
    expect((await activity(projectId, 'specs.project_document.moved')).length).toBe(before)
    // each move is recorded with ids and numbers only
    const events = await activity(projectId, 'specs.project_document.moved')
    expect(events[0]).toEqual({ objectId: saved.id, data: { project_id: projectId, kind: 'feature', level: 2, top: false, spread: false } })
    expect(events.every((e) => !JSON.stringify(e.data).includes('Saved'))).toBe(true)
    // a move changes neither the text nor when it was last edited
    const [row] = (await w.t.admin`select updated_at as "updatedAt", revision from spec_documents where id = ${saved.id}`) as Array<{ updatedAt: Date; revision: number }>
    expect(row!.updatedAt.toISOString()).toBe(saved.updatedAt)
  })

  test('refused: under itself or a sub-feature (cycle), past five levels (too_deep), before/after under another parent (not_sibling), a parent that is not a live feature of the project', async () => {
    const projectId = await aProject()
    const [l1, l2, l3, l4, l5] = [await aFeature(projectId, 'l1'), await aFeature(projectId, 'l2'), await aFeature(projectId, 'l3'), await aFeature(projectId, 'l4'), await aFeature(projectId, 'l5')]
    await moved(l2!.id, { parentId: l1!.id })
    await moved(l3!.id, { parentId: l2!.id })
    await moved(l4!.id, { parentId: l3!.id })
    expect(await moved(l5!.id, { parentId: l4!.id })).toMatchObject({ level: 5 })
    expect(await shape(projectId)).toEqual(['l1@1', 'l2@2', 'l3@3', 'l4@4', 'l5@5'])

    // cycles
    expect(refusal(await move(l1!.id, { parentId: l1!.id }))).toMatchObject({ status: 409, code: 'tree_invalid', details: { reason: 'cycle' } })
    expect(refusal(await move(l1!.id, { parentId: l3!.id }))).toMatchObject({ status: 409, code: 'tree_invalid', details: { reason: 'cycle' } })
    // a sixth level
    const six = await aFeature(projectId, 'six')
    expect(refusal(await move(six.id, { parentId: l5!.id }))).toMatchObject({ status: 409, code: 'tree_invalid', details: { reason: 'too_deep', max: 5 } })
    // a feature with four levels under it goes under a top-level one (five in all), but that one cannot then go under another
    const t = await aFeature(projectId, 't')
    const u = await aFeature(projectId, 'u')
    expect(await moved(l2!.id, { parentId: t.id })).toMatchObject({ level: 2 })
    expect(refusal(await move(t.id, { parentId: u.id }))).toMatchObject({ status: 409, code: 'tree_invalid', details: { reason: 'too_deep' } })
    // before/after must be a sibling where it goes
    expect(refusal(await move(six.id, { parentId: null, before: l3!.id }))).toMatchObject({ status: 409, code: 'tree_invalid', details: { reason: 'not_sibling' } })
    expect(refusal(await move(six.id, { parentId: t.id, after: six.id }))).toMatchObject({ status: 409, code: 'tree_invalid', details: { reason: 'not_sibling' } })
    expect((await move(six.id, { parentId: null, before: l1!.id, after: t.id })).status).toBe(400)
    expect((await move(six.id, {})).status).toBe(400)
    // a parent that is not a live feature of this project
    const steering = await w.call(P.editor, 'POST', docs(projectId), { kind: 'steering', name: 'rules', title: 'Rules' })
    const steeringId = (steering.body as { id: string }).id
    expect(refusal(await move(six.id, { parentId: steeringId }))).toMatchObject({ status: 404, code: 'not_found' })
    expect(refusal(await move(six.id, { parentId: crypto.randomUUID() }))).toMatchObject({ status: 404, code: 'not_found' })
    const other = await aProject()
    const elsewhere = await aFeature(other, 'elsewhere')
    expect(refusal(await move(six.id, { parentId: elsewhere.id }))).toMatchObject({ status: 404, code: 'not_found' })
    // only a feature moves
    expect(refusal(await move(steeringId, { parentId: null }))).toMatchObject({ status: 409, code: 'conflict', details: { reason: 'not_feature' } })
    // nothing above changed the tree
    expect(await shape(projectId)).toEqual(['l1@1', 'six@1', 't@1', 'l2@2', 'l3@3', 'l4@4', 'l5@5', 'u@1'])
  })

  test('two moves at once that would make a cycle: one is made, the other refused', async () => {
    const projectId = await aProject()
    const a = await aFeature(projectId, 'a')
    const b = await aFeature(projectId, 'b')
    const [first, second] = await Promise.all([move(a.id, { parentId: b.id }), move(b.id, { parentId: a.id })])
    expect([first.status, second.status].sort()).toEqual([200, 409])
    const nodes = await tree(projectId)
    expect(nodes.map((n) => n.level).sort()).toEqual([1, 2])
  })

  test('a deleted feature: its sub-features move up to where it was, in their order, between its siblings; it can no longer be a parent', async () => {
    const projectId = await aProject()
    const top = await aFeature(projectId, 'top')
    const first = await aFeature(projectId, 'first')
    const checkout = await aFeature(projectId, 'checkout')
    const saved = await aFeature(projectId, 'saved-cards')
    const payments = await aFeature(projectId, 'payments')
    const last = await aFeature(projectId, 'last')
    const gone = await aFeature(projectId, 'gone-child')
    for (const f of [first, checkout, last]) await moved(f.id, { parentId: top.id })
    for (const f of [saved, payments, gone]) await moved(f.id, { parentId: checkout.id })
    // a sub-feature deleted earlier goes up too, and stays deleted
    expect((await w.call(P.admin, 'DELETE', `${org()}/documents/${gone.id}`)).status).toBe(204)
    expect(await shape(projectId)).toEqual(['top@1', 'first@2', 'checkout@2', 'saved-cards@3', 'payments@3', 'last@2'])
    expect((await w.call(P.admin, 'DELETE', `${org()}/documents/${checkout.id}`)).status).toBe(204)
    expect(await shape(projectId)).toEqual(['top@1', 'first@2', 'saved-cards@2', 'payments@2', 'last@2'])
    const [row] = (await w.t.admin`select parent_id as "parentId" from spec_documents where id = ${gone.id}`) as Array<{ parentId: string | null }>
    expect(row!.parentId).toBe(top.id)
    expect(refusal(await move(saved.id, { parentId: checkout.id }))).toMatchObject({ status: 404 })
    // at the top too: a top-level feature's sub-features take its place there
    const other = await aFeature(projectId, 'other')
    await moved(other.id, { parentId: null, before: top.id })
    expect((await w.call(P.owner, 'DELETE', `${org()}/documents/${top.id}`)).status).toBe(204)
    expect(await shape(projectId)).toEqual(['other@1', 'first@1', 'saved-cards@1', 'payments@1', 'last@1'])
  })

  test('a feature is deleted while the text of a sub-feature is stored: both are done, whoever comes first', async () => {
    const projectId = await aProject()
    const [parent, sub] = [await aFeature(projectId, 'pay'), await aFeature(projectId, 'card')]
    expect((await w.call(P.editor, 'PATCH', positionOf(sub.id), { parentId: parent.id })).status).toBe(200)
    // a version of the sub-feature writes its row twice in one transaction; the second time PostgreSQL looks whether its parent is there
    const rowOf = (tx: OrgTx) => tx.named('test.version')`update spec_documents set updated_at = now() where id = ${sub.id}`
    const waits = async () => {
      const [found] = await w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query like '%lifted_from%'`
      return (found as { n: number }).n > 0
    }
    let deleted: Promise<{ status: number }> | undefined
    await w.t.db.withOrg(A, async (tx) => {
      await rowOf(tx)
      deleted = w.call(P.owner, 'DELETE', `${org()}/documents/${parent.id}`)
      while (!(await waits())) await Bun.sleep(10)
      await rowOf(tx)
    }, { userId: P.owner.userId })
    expect((await deleted!).status).toBe(204)
    expect(await shape(projectId)).toEqual(['card@1'])
  })

  test('sub-features lifted into a place with no room between two keys: the keys there are spread again, in order', async () => {
    const projectId = await aProject()
    const a = await aFeature(projectId, 'a')
    const parent = await aFeature(projectId, 'parent')
    const b = await aFeature(projectId, 'b')
    const kids = [await aFeature(projectId, 'k1'), await aFeature(projectId, 'k2'), await aFeature(projectId, 'k3')]
    for (const k of kids) await moved(k.id, { parentId: parent.id })
    // the parent's key right after a's, and b's right after it: nothing short fits between them
    await w.t.admin`update spec_documents set position = 'i' where id = ${a.id}`
    await w.t.admin`update spec_documents set position = ${'i' + '0'.repeat(46) + '1'} where id = ${parent.id}`
    await w.t.admin`update spec_documents set position = ${'i' + '0'.repeat(46) + '2'} where id = ${b.id}`
    expect(await shape(projectId)).toEqual(['a@1', 'parent@1', 'k1@2', 'k2@2', 'k3@2', 'b@1'])
    expect((await w.call(P.admin, 'DELETE', `${org()}/documents/${parent.id}`)).status).toBe(204)
    expect(await shape(projectId)).toEqual(['a@1', 'k1@1', 'k2@1', 'k3@1', 'b@1'])
    const keys = (await tree(projectId)).map((n) => n.position)
    expect(keys.every((k) => k.length <= 3)).toBe(true)
  })

  test('a feature that is added after hundreds of others is the last one, and so is the one after it', async () => {
    const projectId = await aProject()
    const names = ['a', 'b', 'c', 'd']
    const made = [] as string[]
    for (const name of names) made.push((await aFeature(projectId, name)).id)
    // the keys as 240 features that were added one after the other leave them
    for (const [i, id] of made.entries()) await w.t.admin`update spec_documents set position = ${'z'.repeat(47) + 'wxyz'[i]!} where id = ${id}`
    expect(await shape(projectId)).toEqual(['a@1', 'b@1', 'c@1', 'd@1'])
    await aFeature(projectId, 'e')
    await aFeature(projectId, 'f')
    expect(await shape(projectId)).toEqual(['a@1', 'b@1', 'c@1', 'd@1', 'e@1', 'f@1'])
    expect((await tree(projectId)).every((n) => n.position.length <= 3)).toBe(true)
  })

  test("each person's unread comment threads on a feature and on its specs' documents; the specs under a feature, open ones first", async () => {
    const projectId = await aProject()
    const checkout = await aFeature(projectId, 'checkout', 'Checkout')
    // an open spec and a finished Quick spec, both linked to Checkout
    const open = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name: 'Zebra open', type: 'feature', features: [checkout.id] })
    const quick = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name: 'Apple quick', type: 'feature', flow: 'quick', features: [checkout.id] })
    expect([open.status, quick.status]).toEqual([201, 201])
    const quickId = (quick.body as { id: string }).id
    const item = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/work-items`, { title: 'Store the token', specId: quickId, status: 'done' })
    expect(item.status).toBe(201)
    let node = (await tree(projectId))[0]!
    expect(node.specs.map((s) => [s.title, s.state])).toEqual([['Zebra open', 'open'], ['Apple quick', 'finished']])
    expect(node.specCount).toBe(2)

    // the Editor opens a thread on Checkout: unread for the Viewer and the Owner, not for its author
    const thread = await w.call(P.editor, 'POST', `${org()}/documents/${checkout.id}/comment-threads`, { anchor: { type: 'document' }, body: 'Is the card stored?' })
    expect(thread.status).toBe(201)
    const threadId = (thread.body as { id: string }).id
    expect((await tree(projectId, P.viewer))[0]!.unreadThreads).toBe(1)
    expect((await tree(projectId, P.owner))[0]!.unreadThreads).toBe(1)
    expect((await tree(projectId, P.editor))[0]!.unreadThreads).toBe(0)
    // the Viewer opens it: no longer unread for them, still for the Owner
    expect((await w.call(P.viewer, 'POST', `${org()}/comment-threads/${threadId}/read`, {})).status).toBeLessThan(300)
    expect((await tree(projectId, P.viewer))[0]!.unreadThreads).toBe(0)
    expect((await tree(projectId, P.owner))[0]!.unreadThreads).toBe(1)
    // the Owner answers: unread again for the Viewer and now for the Editor
    w.clock.now += 1000
    expect((await w.call(P.owner, 'POST', `${org()}/comment-threads/${threadId}/comments`, { body: 'Only its token.' })).status).toBe(201)
    expect((await tree(projectId, P.viewer))[0]!.unreadThreads).toBe(1)
    expect((await tree(projectId, P.editor))[0]!.unreadThreads).toBe(1)
    // a resolved thread is not counted
    expect((await w.call(P.editor, 'POST', `${org()}/comment-threads/${threadId}/resolve`, {})).status).toBeLessThan(300)
    expect((await tree(projectId, P.viewer))[0]!.unreadThreads).toBe(0)

    // a thread on a spec's document counts for its spec under the feature
    const [specDoc] = (await w.t.admin`select id from spec_documents where spec_id = ${quickId} order by created_at limit 1`) as Array<{ id: string }>
    expect((await w.call(P.owner, 'POST', `${org()}/documents/${specDoc!.id}/comment-threads`, { anchor: { type: 'document' }, body: 'Done?' })).status).toBe(201)
    node = (await tree(projectId, P.viewer))[0]!
    expect(node.unreadThreads).toBe(0)
    expect(node.specs.find((s) => s.title === 'Apple quick')!.unreadThreads).toBe(1)
    expect((await tree(projectId, P.owner))[0]!.specs.find((s) => s.title === 'Apple quick')!.unreadThreads).toBe(0)

    // a deleted spec leaves the tree
    expect((await w.call(P.owner, 'DELETE', `${org()}/specs/${quickId}`)).status).toBe(204)
    expect((await tree(projectId))[0]!.specs.map((s) => s.title)).toEqual(['Zebra open'])
  })

  test('suggestions that wait in a feature: the same number for everybody who reads the tree, until each is decided', async () => {
    const projectId = await aProject()
    const [pay, ship, gone] = [await aFeature(projectId, 'pay'), await aFeature(projectId, 'ship'), await aFeature(projectId, 'gone')]
    const other = await aFeature(await aProject(), 'other')
    const suggest = (documentId: string, status = 'pending') => w.t.admin`
      insert into spec_suggestions (id, org_id, project_id, document_id, source, source_key, kind, anchor, status, decided_at)
      select gen_random_uuid(), org_id, project_id, id, 'agent', 'agent:x', 'replace', '{}'::jsonb, ${status}, ${status === 'pending' ? null : new Date(w.clock.now)} from spec_documents where id = ${documentId}`
    const waiting = async (who?: Person) => (await tree(projectId, who)).map((n) => [n.title, n.suggestions])
    expect(await waiting()).toEqual([['pay', 0], ['ship', 0], ['gone', 0]])
    for (const documentId of [pay.id, pay.id, gone.id, other.id, other.id]) await suggest(documentId)
    for (const over of ['accepted', 'rejected', 'withdrawn']) await suggest(ship.id, over)
    for (const who of [P.owner, P.editor, P.viewer]) expect(await waiting(who)).toEqual([['pay', 2], ['ship', 0], ['gone', 1]])
    expect((await w.call(P.admin, 'DELETE', `${org()}/documents/${gone.id}`)).status).toBe(204)
    await w.t.admin`update spec_suggestions set status = 'rejected', decided_at = now() where id = (select id from spec_suggestions where document_id = ${pay.id} limit 1)`
    expect(await waiting()).toEqual([['pay', 1], ['ship', 0]])
  })

  test('rights: a Viewer and a Commenter read the tree and may not move; signed out 401; another organisation 404', async () => {
    const projectId = await aProject()
    const a = await aFeature(projectId, 'a')
    const b = await aFeature(projectId, 'b')
    for (const who of [P.viewer, P.commenter]) {
      expect((await w.call(who, 'GET', treePath(projectId))).status).toBe(200)
      expect((await move(a.id, { parentId: b.id }, who)).status).toBe(403)
    }
    expect((await w.call(null, 'GET', treePath(projectId))).status).toBe(401)
    expect((await w.call(null, 'PATCH', positionOf(a.id), { parentId: null })).status).toBe(401)
    expect((await w.call(P.outsider, 'GET', treePath(projectId))).status).toBe(404)
    expect((await move(a.id, { parentId: b.id }, P.outsider)).status).toBe(404)
    // under another organisation's address too
    expect((await w.call(P.outsider, 'GET', treePath(projectId, c.orgB.id))).status).toBe(404)
    expect((await w.call(P.outsider, 'PATCH', positionOf(a.id, c.orgB.id), { parentId: null })).status).toBe(404)
    // an Admin and the Owner move
    expect((await move(a.id, { parentId: b.id }, P.admin)).status).toBe(200)
    expect((await move(a.id, { parentId: null }, P.owner)).status).toBe(200)
    expect(await shape(projectId)).toEqual(['b@1', 'a@1'])
  })
})
