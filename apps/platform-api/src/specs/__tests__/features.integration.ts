/**
 * DOC-1.1 through HTTP on PostgreSQL: feature documents and the specs that change them. A feature is made, listed,
 * renamed and deleted through the project documents routes; New spec and PUT `/specs/:specId/features` link a spec to
 * features (per role, of the spec's project only, at most 20, replaced whole); a feature's changes list the specs that
 * are not deleted with where each stands (`specFinished`); a Viewer reads both; another organisation gets 404. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 *
 * The permission matrix of the three routes is in api.integration.ts (its MATRIX); their tenant isolation in
 * test/isolation-fixtures.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { FeatureChangeList, ProjectDocumentSummary, Spec, SpecFeatureList } from '@nexgile/platform-client'
import { builtInFeatureTemplate, renderFeatureTemplate } from '@nexgile/spec-model/feature-template'
import { MAX_FEATURES_PER_PROJECT, MAX_FEATURES_PER_SPEC } from '@nexgile/spec-model/features'
import { setFullDepth } from '../../../test/helpers/full-depth.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { archiveProject, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { cancelWorkItem, createWorkItem } from '../work-items/service.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'feat')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`feat-${who}-${Date.now().toString(36)}@a.test`)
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
const nextKey = () => `FT${(++keys).toString(36).toUpperCase().padStart(3, '0')}`

/** A private project of A owned by `owner`, with an admin, an editor, a commenter and a viewer. */
async function aProject(): Promise<string> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Shop', key: nextKey(), description: 'DOC-1', visibility: 'private' })
      for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner, project.id, P[who].userId, who)
      return project.id
    },
    { userId: P.owner.userId },
  )
}

const docs = (projectId: string) => `${org()}/spec-projects/${projectId}/documents`
const doc = (documentId: string) => `${org()}/documents/${documentId}`
const featuresOf = (specId: string) => `${org()}/specs/${specId}/features`
const changesOf = (documentId: string) => `${org()}/documents/${documentId}/changes`

async function aFeature(projectId: string, name: string, title = name, who: Person = P.editor): Promise<ProjectDocumentSummary> {
  const res = await w.call(who, 'POST', docs(projectId), { kind: 'feature', name, title })
  expect(res.status).toBe(201)
  return ProjectDocumentSummary.parse(res.body)
}

async function aSpec(projectId: string, name: string, extra: Record<string, unknown> = {}, who: Person = P.editor) {
  return w.call(who, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name, type: 'feature', ...extra })
}

const ids = (list: { items: Array<{ id: string }> }) => list.items.map((f) => f.id)

async function activity(projectId: string, verb: string) {
  return (await w.t.admin`select object_id as "objectId", data from spec_activity where project_id = ${projectId} and verb = ${verb} order by id`) as Array<{ objectId: string; data: Record<string, unknown> }>
}

async function audits(verb: string) {
  return (await w.t.admin`select details from audit_events where org_id = ${A} and action = ${verb} order by id`) as Array<{ details: Record<string, unknown> }>
}

describe('feature documents', () => {
  test('an Editor creates "Checkout": the page of a feature, listed with ?kind=feature only, versioned; a Commenter and a Viewer may not', async () => {
    const projectId = await aProject()
    // the sections of before, with the switch off: feature-template.integration.ts
    await setFullDepth(w, true, A)
    const feature = await aFeature(projectId, 'checkout', 'Checkout')
    expect(feature).toMatchObject({ kind: 'feature', name: 'checkout', title: 'Checkout', design: null, revision: 1 })
    const [row] = (await w.t.admin`select markdown, spec_id as "specId" from spec_documents where id = ${feature.id}`) as Array<{ markdown: string; specId: string | null }>
    expect(row!.specId).toBeNull()
    const begun = renderFeatureTemplate(builtInFeatureTemplate('en'), { title: 'Checkout', prefix: 'CHK' })
    expect(row!.markdown).toBe(begun)
    // its first version, like every document's
    expect(((await w.t.admin`select count(*)::int as n from spec_document_versions where document_id = ${feature.id}`) as Array<{ n: number }>)[0]!.n).toBe(1)

    // ?kind=feature lists it; the Product area's default list does not
    const listed = await w.call(P.viewer, 'GET', `${docs(projectId)}?kind=feature`)
    expect(listed.status).toBe(200)
    expect((listed.body as { items: ProjectDocumentSummary[] }).items.map((d) => d.name)).toEqual(['checkout'])
    expect(((await w.call(P.viewer, 'GET', docs(projectId))).body as { items: unknown[] }).items).toEqual([])
    // the Viewer reads its text
    expect((await w.call(P.viewer, 'GET', doc(feature.id))).status).toBe(200)

    for (const who of [P.commenter, P.viewer]) expect((await w.call(who, 'POST', docs(projectId), { kind: 'feature', name: 'refunds', title: 'Refunds' })).status).toBe(403)
    expect((await w.call(P.outsider, 'POST', docs(projectId), { kind: 'feature', name: 'refunds', title: 'Refunds' })).status).toBe(404)
    expect((await w.call(null, 'POST', docs(projectId), { kind: 'feature', name: 'refunds', title: 'Refunds' })).status).toBe(401)
    const events = await activity(projectId, 'specs.project_document.created')
    expect(events.map((e) => e.data)).toEqual([{ project_id: projectId, kind: 'feature', from_template: false, size_bytes: Buffer.byteLength(begun, 'utf8') }])
  })

  test('names: unique among features only (a steering document and a skill may share it), a deleted one keeps it, rename and delete', async () => {
    const projectId = await aProject()
    const checkout = await aFeature(projectId, 'checkout')
    const taken = await w.call(P.editor, 'POST', docs(projectId), { kind: 'feature', name: 'checkout', title: 'Again' })
    expect(taken.status).toBe(409)
    expect((taken.body as { error: { code: string; message: string } }).error).toMatchObject({ code: 'name_taken', message: 'Another feature of the project has this name.' })
    // another folder: a steering file and a skill of the same name are not the feature's file
    expect((await w.call(P.editor, 'POST', docs(projectId), { kind: 'steering', name: 'checkout', title: 'Checkout rules' })).status).toBe(201)
    expect((await w.call(P.editor, 'POST', docs(projectId), { kind: 'skill', name: 'checkout', title: 'Checkout skill' })).status).toBe(201)
    // bad names and titles
    for (const name of ['', 'Checkout', 'check out', '-checkout', 'x'.repeat(65), 'paiement-é']) {
      expect({ name, status: (await w.call(P.editor, 'POST', docs(projectId), { kind: 'feature', name, title: 'T' })).status }).toEqual({ name, status: 400 })
    }
    expect((await w.call(P.editor, 'POST', docs(projectId), { kind: 'feature', name: 'long', title: 'x'.repeat(201) })).status).toBe(400)
    expect((await w.call(P.editor, 'POST', docs(projectId), { kind: 'feature', name: 'blank', title: '   ' })).status).toBe(400)
    const longest = await aFeature(projectId, 'x'.repeat(64), '𝒳'.repeat(200))
    expect(longest.title).toBe('𝒳'.repeat(200))
    // other scripts and emoji in a title
    const intl = await aFeature(projectId, 'paiement', 'Paiement sécurisé 🔒 決済')
    expect(intl.title).toBe('Paiement sécurisé 🔒 決済')

    const renamed = await w.call(P.editor, 'PATCH', doc(checkout.id), { name: 'checkout-flow', title: 'Checkout flow' })
    expect(renamed.status).toBe(200)
    expect(ProjectDocumentSummary.parse(renamed.body)).toMatchObject({ name: 'checkout-flow', title: 'Checkout flow', kind: 'feature' })
    // a feature has no scope
    // EAS-1: two people name it at the same moment; the second one is told what it is called now, and nothing changes
    const late = await w.call(P.admin, 'PATCH', doc(checkout.id), { title: 'Till', from: { title: 'Checkout', name: 'checkout' } })
    expect(late).toMatchObject({ status: 409, body: { error: { code: 'stale_revision', details: { title: 'Checkout flow', name: 'checkout-flow' } } } })
    expect(await w.call(P.admin, 'PATCH', doc(checkout.id), { title: 'Checkout flow', from: { title: 'Checkout' } })).toMatchObject({ status: 200, body: { title: 'Checkout flow' } })
    expect((await w.call(P.admin, 'PATCH', doc(checkout.id), { from: { title: 'Checkout flow' } })).status).toBe(400)
    expect(((await w.call(P.editor, 'PATCH', doc(checkout.id), { scope: 'service' })).body as { error: { details: { reason: string } } }).error.details.reason).toBe('not_system_design')
    // an Editor may not delete (a project Admin's right, as for every project document); an Admin may, and the name stays taken
    expect((await w.call(P.editor, 'DELETE', doc(checkout.id))).status).toBe(403)
    expect((await w.call(P.admin, 'DELETE', doc(checkout.id))).status).toBe(204)
    expect((await w.call(P.viewer, 'GET', doc(checkout.id))).status).toBe(404)
    expect((await w.call(P.editor, 'POST', docs(projectId), { kind: 'feature', name: 'checkout-flow', title: 'Again' })).status).toBe(409)
    expect((await activity(projectId, 'specs.project_document.renamed')).map((e) => e.data)).toEqual([{ project_id: projectId, kind: 'feature', fields: ['name', 'title'] }])
    expect((await activity(projectId, 'specs.project_document.deleted')).map((e) => e.data)).toEqual([{ project_id: projectId, kind: 'feature' }])
  })

  test(`at most ${MAX_FEATURES_PER_PROJECT} live features a project: the next is 422 limit_reached; a deleted one frees a place`, async () => {
    const projectId = await aProject()
    await w.t.admin`
      insert into spec_documents (id, org_id, project_id, spec_id, kind, name, title, markdown, markdown_sha256, size_bytes)
      select gen_random_uuid(), ${A}, ${projectId}, null, 'feature', 'f-' || n, 'Feature ' || n, '# F', repeat('0', 64), 3
      from generate_series(1, ${MAX_FEATURES_PER_PROJECT}) n`
    const over = await w.call(P.editor, 'POST', docs(projectId), { kind: 'feature', name: 'one-more', title: 'One more' })
    expect(over.status).toBe(422)
    expect((over.body as { error: { code: string; details: { limit: string; max: number } } }).error).toMatchObject({ code: 'limit_reached', details: { limit: 'features_per_project', max: MAX_FEATURES_PER_PROJECT } })
    await w.t.admin`update spec_documents set deleted_at = now() where project_id = ${projectId} and name = 'f-1'`
    expect((await w.call(P.editor, 'POST', docs(projectId), { kind: 'feature', name: 'one-more', title: 'One more' })).status).toBe(201)
  })
})

describe('the features of a spec', () => {
  test('two people choose the features of a spec at once: the second one is told what the first one chose (#1148)', async () => {
    const projectId = await aProject()
    const [checkout, refunds, search] = [await aFeature(projectId, 'checkout'), await aFeature(projectId, 'refunds'), await aFeature(projectId, 'search')]
    const spec = (await aSpec(projectId, 'Pay later', { features: [checkout.id] })).body as { id: string }
    const put = (documentIds: string[], expected?: string[]) => w.call(P.editor, 'PUT', featuresOf(spec.id), { documentIds, ...(expected && { expected }) })
    expect(ids((await put([checkout.id, refunds.id], [checkout.id])).body)).toEqual([checkout.id, refunds.id])
    expect(await put([checkout.id, search.id], [checkout.id])).toMatchObject({ status: 409, body: { error: { code: 'conflict', details: { reason: 'settings_changed', current: [checkout.id, refunds.id] } } } })
    expect(ids((await w.call(P.editor, 'GET', featuresOf(spec.id))).body)).toEqual([checkout.id, refunds.id])
    // the order says nothing, and a program that says nothing about what it read replaces the list, as before
    expect(ids((await put([checkout.id, refunds.id, search.id], [refunds.id, checkout.id])).body)).toEqual([checkout.id, refunds.id, search.id])
    expect(ids((await put([search.id])).body)).toEqual([search.id])
  })

  test('New spec links "Saved cards" to "Checkout"; the spec lists it, the feature lists the spec; a Viewer reads both', async () => {
    const projectId = await aProject()
    const checkout = await aFeature(projectId, 'checkout', 'Checkout')
    const made = await aSpec(projectId, 'Saved cards', { features: [checkout.id] })
    expect(made.status).toBe(201)
    const spec = Spec.parse(made.body)

    for (const who of [P.editor, P.viewer]) {
      const features = await w.call(who, 'GET', featuresOf(spec.id))
      expect(features.status).toBe(200)
      expect(SpecFeatureList.parse(features.body).items).toEqual([{ id: checkout.id, name: 'checkout', title: 'Checkout', linkedAt: expect.any(String), linkedBy: P.editor.userId }])
      const changes = await w.call(who, 'GET', changesOf(checkout.id))
      expect(changes.status).toBe(200)
      expect(FeatureChangeList.parse(changes.body).items).toEqual([
        {
          specId: spec.id,
          slug: 'saved-cards',
          title: 'Saved cards',
          type: 'feature',
          workflow: spec.workflow,
          workItems: { total: 0, done: 0, canceled: 0 },
          state: 'open',
          finishedAt: null,
          update: { state: 'none', reason: null, jobId: null, suggestionCount: null, at: null },
          linkedAt: expect.any(String),
          linkedBy: P.editor.userId,
        },
      ])
    }
    // the Viewer cannot change them
    expect((await w.call(P.viewer, 'PUT', featuresOf(spec.id), { documentIds: [] })).status).toBe(403)
    expect((await w.call(P.commenter, 'PUT', featuresOf(spec.id), { documentIds: [] })).status).toBe(403)
    // recorded once, with counts only
    expect((await activity(projectId, 'specs.spec.features_changed')).map((e) => ({ objectId: e.objectId, data: e.data }))).toEqual([
      { objectId: spec.id, data: { project_id: projectId, added: 1, removed: 0, features: 1 } },
    ])
    expect((await audits('specs.spec.features_changed')).at(-1)!.details).toEqual({ project_id: projectId, added: 1, removed: 0, features: 1 })
  })

  test('New spec for a feature whose text is being saved at that moment: it waits, and is made', async () => {
    const projectId = await aProject()
    const feature = await aFeature(projectId, 'checkout')
    // as a save does it: the document's row is locked, then a version is added, whose foreign key asks for the project's row
    const creating = await w.t.db.withOrg(A, async (tx) => {
      await tx.named('tests.save_lock')`select 1 from spec_documents where org_id = ${tx.orgId} and id = ${feature.id} for update`
      const answer = w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name: 'Saved cards', type: 'feature', features: [feature.id] })
      const waits = async () => ((await w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query like '%spec_feature_links%'`) as Array<{ n: number }>)[0]!.n > 0
      for (let i = 0; i < 200 && !(await waits()); i++) await Bun.sleep(25)
      expect(await waits()).toBe(true)
      await tx.named('tests.save_version')`select 1 from spec_projects where org_id = ${tx.orgId} and id = ${projectId} for key share`
      return { answer }
    })
    const res = await creating.answer
    expect([res.status, res.body.error ?? null]).toEqual([201, null])
  })

  test('New spec with a feature that is not one: nothing is made (another project, a steering document, a deleted feature, a spec document); over 20 is 422', async () => {
    const projectId = await aProject()
    const other = await aProject()
    const theirs = await aFeature(other, 'checkout')
    const steering = (await w.call(P.editor, 'POST', docs(projectId), { kind: 'steering', name: 'rules', title: 'Rules' })).body as { id: string }
    const gone = await aFeature(projectId, 'gone')
    expect((await w.call(P.admin, 'DELETE', doc(gone.id))).status).toBe(204)
    const first = Spec.parse((await aSpec(projectId, 'First')).body)
    const specDoc = first.documents[0]!.id
    for (const [why, id] of [['another project', theirs.id], ['a steering document', steering.id], ['a deleted feature', gone.id], ['a spec document', specDoc], ['nothing', crypto.randomUUID()]] as const) {
      const res = await aSpec(projectId, 'Saved cards', { features: [id] })
      expect({ why, status: res.status }).toEqual({ why, status: 404 })
    }
    // no spec was made by them
    expect(((await w.t.admin`select count(*)::int as n from specs where project_id = ${projectId}`) as Array<{ n: number }>)[0]!.n).toBe(1)

    const many = []
    for (let i = 0; i <= MAX_FEATURES_PER_SPEC; i++) many.push((await w.t.admin`
      insert into spec_documents (id, org_id, project_id, spec_id, kind, name, title, markdown, markdown_sha256, size_bytes)
      values (gen_random_uuid(), ${A}, ${projectId}, null, 'feature', ${`m-${i}`}, ${`M ${i}`}, '# M', ${'0'.repeat(64)}, 3) returning id` as Array<{ id: string }>)[0]!.id)
    const over = await aSpec(projectId, 'Too many', { features: many })
    expect(over.status).toBe(422)
    expect((over.body as { error: { details: { limit: string } } }).error.details.limit).toBe('features_per_spec')
    // 20, and the same id twice counting once
    const twenty = await aSpec(projectId, 'Twenty', { features: [...many.slice(0, MAX_FEATURES_PER_SPEC), many[0]!] })
    expect(twenty.status).toBe(201)
    expect(SpecFeatureList.parse((await w.call(P.viewer, 'GET', featuresOf(Spec.parse(twenty.body).id))).body).items).toHaveLength(MAX_FEATURES_PER_SPEC)
    // a body over 40 ids is refused by its shape
    expect((await aSpec(projectId, 'Shape', { features: Array.from({ length: 41 }, () => crypto.randomUUID()) })).status).toBe(400)
  })

  test('PUT replaces the set as an Editor and an Admin; unchanged records nothing; [] removes all; a deleted feature drops out of both lists', async () => {
    const projectId = await aProject()
    const [a, b, cc] = [await aFeature(projectId, 'a', 'Alpha'), await aFeature(projectId, 'b', 'Beta'), await aFeature(projectId, 'c', 'Gamma 🚀')]
    const spec = Spec.parse((await aSpec(projectId, 'Wallets')).body)
    const put = (who: Person, documentIds: string[]) => w.call(who, 'PUT', featuresOf(spec.id), { documentIds })

    const one = await put(P.editor, [a.id, b.id])
    expect(one.status).toBe(200)
    expect(ids(SpecFeatureList.parse(one.body))).toEqual([a.id, b.id])
    const two = await put(P.admin, [b.id, cc.id])
    expect(ids(SpecFeatureList.parse(two.body))).toEqual([b.id, cc.id])
    // the same set again: no event
    expect((await put(P.owner, [cc.id, b.id, b.id])).status).toBe(200)
    expect((await activity(projectId, 'specs.spec.features_changed')).map((e) => e.data)).toEqual([
      { project_id: projectId, added: 2, removed: 0, features: 2 },
      { project_id: projectId, added: 1, removed: 1, features: 2 },
    ])
    // the changes of each feature follow
    expect(FeatureChangeList.parse((await w.call(P.viewer, 'GET', changesOf(a.id))).body).items).toEqual([])
    expect(FeatureChangeList.parse((await w.call(P.viewer, 'GET', changesOf(cc.id))).body).items.map((i) => i.specId)).toEqual([spec.id])

    // a feature deleted meanwhile: not listed, and naming it is 404
    expect((await w.call(P.admin, 'DELETE', doc(cc.id))).status).toBe(204)
    expect(ids(SpecFeatureList.parse((await w.call(P.viewer, 'GET', featuresOf(spec.id))).body))).toEqual([b.id])
    expect((await w.call(P.viewer, 'GET', changesOf(cc.id))).status).toBe(404)
    expect((await put(P.editor, [b.id, cc.id])).status).toBe(404)
    // the set is kept as it was
    expect(ids(SpecFeatureList.parse((await w.call(P.viewer, 'GET', featuresOf(spec.id))).body))).toEqual([b.id])

    const none = await put(P.editor, [])
    expect(SpecFeatureList.parse(none.body).items).toEqual([])
    expect(((await w.t.admin`select count(*)::int as n from spec_feature_links where spec_id = ${spec.id}`) as Array<{ n: number }>)[0]!.n).toBe(0)
  })

  test('two changes at once leave one of the two sets, never a mix', async () => {
    const projectId = await aProject()
    const [a, b, cc, d] = [await aFeature(projectId, 'a'), await aFeature(projectId, 'b'), await aFeature(projectId, 'c'), await aFeature(projectId, 'd')]
    const spec = Spec.parse((await aSpec(projectId, 'Race')).body)
    const answers = await Promise.all([
      w.call(P.editor, 'PUT', featuresOf(spec.id), { documentIds: [a.id, b.id] }),
      w.call(P.admin, 'PUT', featuresOf(spec.id), { documentIds: [cc.id, d.id] }),
    ])
    expect(answers.map((r) => r.status)).toEqual([200, 200])
    const final = ids(SpecFeatureList.parse((await w.call(P.viewer, 'GET', featuresOf(spec.id))).body)).sort()
    expect([[a.id, b.id].sort(), [cc.id, d.id].sort()]).toContainEqual(final)
  })

  test("a spec's features and a feature's changes: deleted specs are not listed; 404 for a deleted spec, another organisation and an archived project; 409 for a document that is not a feature", async () => {
    const projectId = await aProject()
    const checkout = await aFeature(projectId, 'checkout')
    const kept = Spec.parse((await aSpec(projectId, 'Kept', { features: [checkout.id] })).body)
    const dropped = Spec.parse((await aSpec(projectId, 'Dropped', { features: [checkout.id] })).body)
    expect((await w.call(P.admin, 'DELETE', `${org()}/specs/${dropped.id}`)).status).toBe(204)
    expect(FeatureChangeList.parse((await w.call(P.viewer, 'GET', changesOf(checkout.id))).body).items.map((i) => i.specId)).toEqual([kept.id])
    expect((await w.call(P.viewer, 'GET', featuresOf(dropped.id))).status).toBe(404)
    expect((await w.call(P.editor, 'PUT', featuresOf(dropped.id), { documentIds: [] })).status).toBe(404)
    // restored: listed again, with its link
    expect((await w.call(P.admin, 'POST', `${org()}/specs/${dropped.id}/restore`)).status).toBe(200)
    expect(FeatureChangeList.parse((await w.call(P.viewer, 'GET', changesOf(checkout.id))).body).items.map((i) => i.specId).sort()).toEqual([kept.id, dropped.id].sort())

    // not a feature
    const steering = (await w.call(P.editor, 'POST', docs(projectId), { kind: 'steering', name: 'rules', title: 'Rules' })).body as { id: string }
    for (const id of [steering.id, kept.documents[0]!.id]) {
      const res = await w.call(P.viewer, 'GET', changesOf(id))
      expect(res.status).toBe(409)
      expect((res.body as { error: { details: { reason: string } } }).error.details.reason).toBe('not_feature')
    }

    // another organisation and signed out
    for (const url of [featuresOf(kept.id), changesOf(checkout.id)]) {
      expect((await w.call(P.outsider, 'GET', url)).status).toBe(404)
      expect((await w.call(P.outsider, 'GET', url.replace(org(), org(c.orgB.id)))).status).toBe(404)
      expect((await w.call(null, 'GET', url)).status).toBe(401)
    }
    expect((await w.call(P.outsider, 'PUT', featuresOf(kept.id), { documentIds: [] })).status).toBe(404)
    // B's own feature on A's spec, through B's organisation: 404, and A's links are unchanged
    const bProject = await w.t.db.withOrg(c.orgB.id, (tx) => createProject(tx, sctx, { userId: P.outsider.userId, source: 'person' }, { name: 'B', key: nextKey(), visibility: 'private' }), { userId: P.outsider.userId })
    const bFeature = ProjectDocumentSummary.parse((await w.call(P.outsider, 'POST', `${org(c.orgB.id)}/spec-projects/${bProject.id}/documents`, { kind: 'feature', name: 'checkout', title: 'B checkout' })).body)
    expect((await w.call(P.owner, 'PUT', featuresOf(kept.id), { documentIds: [bFeature.id] })).status).toBe(404)
    expect(ids(SpecFeatureList.parse((await w.call(P.viewer, 'GET', featuresOf(kept.id))).body))).toEqual([checkout.id])

    // an archived project answers 404 to all three
    await w.t.db.withOrg(A, (tx) => archiveProject(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId), { userId: P.owner.userId })
    expect((await w.call(P.owner, 'GET', featuresOf(kept.id))).status).toBe(404)
    expect((await w.call(P.owner, 'PUT', featuresOf(kept.id), { documentIds: [] })).status).toBe(404)
    expect((await w.call(P.owner, 'GET', changesOf(checkout.id))).status).toBe(404)
  })
})

describe('where a linked spec stands', () => {
  test('open until every phase is approved and every work item is Done or Canceled (one Done at least); a Quick spec without items is open', async () => {
    const projectId = await aProject()
    const checkout = await aFeature(projectId, 'checkout')
    const gated = Spec.parse((await aSpec(projectId, 'Saved cards', { features: [checkout.id] })).body)
    const quick = Spec.parse((await aSpec(projectId, 'Quick fix', { flow: 'quick', features: [checkout.id] })).body)
    const state = async () =>
      Object.fromEntries(FeatureChangeList.parse((await w.call(P.viewer, 'GET', changesOf(checkout.id))).body).items.map((i) => [i.slug, { state: i.state, items: i.workItems }]))
    expect(await state()).toEqual({ 'saved-cards': { state: 'open', items: { total: 0, done: 0, canceled: 0 } }, 'quick-fix': { state: 'open', items: { total: 0, done: 0, canceled: 0 } } })

    const owner = { userId: P.owner.userId, source: 'person' as const }
    const wctx = { audit: w.deps.auditSink, now: () => w.clock.now }
    const made = await w.t.db.withOrg(
      A,
      async (tx) => {
        const done = await createWorkItem(tx, wctx, owner, projectId, { title: 'Store the card', specId: gated.id, status: 'done' })
        const later = await createWorkItem(tx, wctx, owner, projectId, { title: 'Show the card', specId: gated.id, status: 'in_review' })
        const quickDone = await createWorkItem(tx, wctx, owner, projectId, { title: 'Fix it', specId: quick.id, status: 'done' })
        const quickCanceled = await createWorkItem(tx, wctx, owner, projectId, { title: 'Not needed', specId: quick.id })
        await cancelWorkItem(tx, wctx, owner, quickCanceled.id)
        return { done: done.id, later: later.id, quickDone: quickDone.id }
      },
      { userId: P.owner.userId },
    )
    expect(made.done).toBeTruthy()
    // the Quick spec: one Done, one Canceled
    expect((await state())['quick-fix']).toEqual({ state: 'finished', items: { total: 2, done: 1, canceled: 1 } })
    // the gated spec: an item in review, and no phase approved
    expect((await state())['saved-cards']).toEqual({ state: 'open', items: { total: 2, done: 1, canceled: 0 } })
    await w.t.admin`update work_items set status = 'done' where id = ${made.later}`
    expect((await state())['saved-cards'].state).toBe('open')
    const at = new Date(w.clock.now).toISOString()
    await w.t.admin`update specs set workflow = jsonb_set(workflow, '{approvals}', ${{ requirements: { approvedAt: at }, design: { approvedAt: at } }}::jsonb) where id = ${gated.id}`
    expect((await state())['saved-cards'].state).toBe('open')
    await w.t.admin`update specs set workflow = jsonb_set(workflow, '{approvals}', ${{ requirements: { approvedAt: at }, design: { approvedAt: at }, tasks: { approvedAt: at } }}::jsonb) where id = ${gated.id}`
    expect((await state())['saved-cards']).toEqual({ state: 'finished', items: { total: 2, done: 2, canceled: 0 } })
    // a phase reopened: open again
    await w.t.admin`update specs set workflow = jsonb_set(workflow, '{approvals}', ${{ requirements: { approvedAt: at }, design: { approvedAt: at } }}::jsonb) where id = ${gated.id}`
    expect((await state())['saved-cards'].state).toBe('open')
  })
})
