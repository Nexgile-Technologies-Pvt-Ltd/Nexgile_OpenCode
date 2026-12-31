/**
 * SPC-08 step 2 through HTTP on PostgreSQL: product and steering documents of a project. The starter set byte for
 * byte (once, and once when two people ask at the same moment), create, rename and delete with their refusals (a
 * taken name, a system design document's export file, an exported document's name, a bad name, a spec's document),
 * idempotency, the roles, another organisation, the per-project limits, the audit and activity rows, and the
 * co-editing write path's 256 KB limit and front matter event. Run by `bun run test:platform` with TEST_DATABASE_URL.
 *
 * The permission matrix and the `specs.enabled` kill switch of these routes are in api.integration.ts (its MATRIX).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ProjectDocumentList, ProjectDocumentSummary, STARTER_PROJECT_DOC_NAMES } from '@nexgile/platform-client'
import { MAX_PROJECT_DOC_BYTES, MAX_PROJECT_DOCS_PER_PROJECT, newProjectDocMarkdown, STARTER_PROJECT_DOCS, starterProjectDoc } from '@nexgile/spec-model/project-docs'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { materializeInTx } from '../collab/materialize.ts'
import { createProjectDoc, registerExportedDocumentCheck } from '../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'pdoc')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`pdoc-${who}-${Date.now().toString(36)}@a.test`)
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
const nextKey = () => `PD${(++keys).toString(36).toUpperCase().padStart(3, '0')}`

/** A private project of A owned by `owner`, with an admin, an editor, a commenter and a viewer. */
async function aProject(): Promise<string> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Product docs', key: nextKey(), description: 'SPC-08', visibility: 'private' })
      for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner, project.id, P[who].userId, who)
      return project.id
    },
    { userId: P.owner.userId },
  )
}

const docs = (projectId: string) => `${org()}/spec-projects/${projectId}/documents`
const doc = (documentId: string) => `${org()}/documents/${documentId}`
const create = (who: Person | null, projectId: string, body: unknown, headers?: Record<string, string>) => w.call(who, 'POST', docs(projectId), body, headers)

/** The project's documents, apart from the writing-rules skills every project has (SSK-2, writing-rules.integration.ts). */
async function rowsOf(projectId: string) {
  return (await w.t.admin`
    select id, kind, name, title, markdown, size_bytes as "sizeBytes", deleted_at as "deletedAt" from spec_documents
    where project_id = ${projectId} and spec_id is null and skill_source is null order by name`) as Array<{ id: string; kind: string; name: string; title: string; markdown: string; sizeBytes: number; deletedAt: Date | null }>
}

async function activity(projectId: string, verb: string) {
  return (await w.t.admin`select object_id as "objectId", actor_user_id as "actor", data from spec_activity where project_id = ${projectId} and verb = ${verb} order by id`) as Array<{
    objectId: string
    actor: string | null
    data: Record<string, unknown>
  }>
}

async function audits(objectIds: string[], action: string) {
  return (await w.t.admin`select target_id as "targetId", outcome, details from audit_events where org_id = ${A} and action = ${action} and target_id = any(${`{${objectIds.join(',')}}`}::text[])`) as Array<{
    targetId: string
    outcome: string
    details: Record<string, unknown>
  }>
}

describe('the starter set', () => {
  test('creates the seven documents byte for byte in the set order; a second call creates nothing', async () => {
    const projectId = await aProject()
    const first = await w.call(P.editor, 'POST', `${docs(projectId)}/starter-set`)
    expect(first.status).toBe(200)
    expect(first.body).toEqual({ created: [...STARTER_PROJECT_DOC_NAMES] })
    const rows = await rowsOf(projectId)
    expect(rows).toHaveLength(7)
    for (const d of STARTER_PROJECT_DOCS) {
      const r = rows.find((x) => x.name === d.name)!
      expect({ kind: r.kind, title: r.title, sizeBytes: r.sizeBytes }).toEqual({ kind: d.kind, title: d.title, sizeBytes: Buffer.byteLength(d.markdown) })
      expect(r.markdown).toBe(d.markdown)
    }
    // the list: steering first, then product, each by name; summaries only
    const list = await w.call(P.viewer, 'GET', docs(projectId))
    expect(list.status).toBe(200)
    expect(ProjectDocumentList.safeParse(list.body).success).toBe(true)
    expect(list.body.items.map((d: { name: string }) => d.name)).toEqual(['product', 'structure', 'tech', 'constraints', 'measures', 'problem', 'users'])
    expect(list.body.items.map((d: { frontMatter: { inclusion: string } }) => d.frontMatter.inclusion)).toEqual(['always', 'always', 'always', 'manual', 'manual', 'manual', 'manual'])
    expect(list.text).not.toContain('## ')
    expect((await w.call(P.viewer, 'GET', `${docs(projectId)}?kind=product`)).body.items.map((d: { name: string }) => d.name)).toEqual(['constraints', 'measures', 'problem', 'users'])
    expect((await w.call(P.viewer, 'GET', `${docs(projectId)}?kind=design`)).status).toBe(400)

    const again = await w.call(P.editor, 'POST', `${docs(projectId)}/starter-set`)
    expect({ status: again.status, body: again.body }).toEqual({ status: 200, body: { created: [] } })
    expect(await rowsOf(projectId)).toHaveLength(7)
    // one activity and one audit row per document, with ids and counts only
    const created = await activity(projectId, 'specs.project_document.created')
    expect(created).toHaveLength(7)
    expect(created.every((e) => e.actor === P.editor.userId && e.data.from_template === true && e.data.project_id === projectId)).toBe(true)
    expect(JSON.stringify(created)).not.toContain('Technology')
    const audited = await audits(
      created.map((e) => e.objectId),
      'specs.project_document.created',
    )
    expect(audited).toHaveLength(7)
    expect(audited.every((a) => a.outcome === 'success')).toBe(true)
  })

  test('two people asking at the same moment create each document once', async () => {
    const projectId = await aProject()
    const [a, b] = await Promise.all([w.call(P.editor, 'POST', `${docs(projectId)}/starter-set`), w.call(P.owner, 'POST', `${docs(projectId)}/starter-set`)])
    expect([a.status, b.status]).toEqual([200, 200])
    expect([...a.body.created, ...b.body.created].sort()).toEqual([...STARTER_PROJECT_DOC_NAMES].sort())
    expect(await rowsOf(projectId)).toHaveLength(7)
    expect(await activity(projectId, 'specs.project_document.created')).toHaveLength(7)
  })

  test('only the missing documents are added, and a deleted one keeps its name', async () => {
    const projectId = await aProject()
    expect((await create(P.editor, projectId, { kind: 'steering', name: 'tech', title: 'Our stack' })).status).toBe(201)
    const product = await create(P.editor, projectId, { kind: 'steering', name: 'product', title: 'Product' })
    expect((await w.call(P.admin, 'DELETE', doc(product.body.id))).status).toBe(204)
    const out = await w.call(P.editor, 'POST', `${docs(projectId)}/starter-set`)
    expect(out.body.created).toEqual(['structure', 'problem', 'users', 'measures', 'constraints'])
    const rows = await rowsOf(projectId)
    expect(rows.find((r) => r.name === 'tech')!.title).toBe('Our stack')
    expect(rows.find((r) => r.name === 'product')!.deletedAt).not.toBeNull()
  })
})

describe('create', () => {
  test('a steering document: 201 with its summary, front matter and title as its text, one version', async () => {
    const projectId = await aProject()
    const out = await create(P.editor, projectId, { kind: 'steering', name: 'api-rules', title: '  API rules  ' })
    expect(out.status).toBe(201)
    expect(ProjectDocumentSummary.safeParse(out.body).success).toBe(true)
    expect(out.body).toMatchObject({ projectId, kind: 'steering', name: 'api-rules', title: 'API rules', revision: 1, lock: 'none', promptChars: '# API rules'.length })
    expect(out.body.frontMatter).toEqual({ inclusion: 'always', fileMatchPattern: null, description: null, name: null, complex: false })
    const [row] = await rowsOf(projectId)
    expect(row!.markdown).toBe(newProjectDocMarkdown('steering', 'API rules'))
    const versions = await w.t.admin`select kind, markdown from spec_document_versions where document_id = ${out.body.id}`
    expect(versions).toEqual([{ kind: 'auto', markdown: row!.markdown }])
    const [event] = await activity(projectId, 'specs.project_document.created')
    expect(event!.data).toEqual({ project_id: projectId, kind: 'steering', from_template: false, size_bytes: row!.sizeBytes })
  })

  test('a product document from a starter template takes the template text under its own name', async () => {
    const projectId = await aProject()
    const out = await create(P.editor, projectId, { kind: 'product', name: 'risks', title: 'Risks', template: 'constraints' })
    expect(out.status).toBe(201)
    expect((await rowsOf(projectId))[0]!.markdown).toBe(starterProjectDoc('constraints')!.markdown)
    expect(out.body.frontMatter.inclusion).toBe('manual')
  })

  test('a taken name is 409 name_taken, whatever the kind, and changes nothing', async () => {
    const projectId = await aProject()
    expect((await create(P.editor, projectId, { kind: 'steering', name: 'tech', title: 'Tech' })).status).toBe(201)
    for (const kind of ['steering', 'product']) {
      const out = await create(P.editor, projectId, { kind, name: 'tech', title: 'Again' })
      expect({ status: out.status, code: out.body.error.code, name: out.body.error.details?.name }).toEqual({ status: 409, code: 'name_taken', name: 'tech' })
    }
    expect(await rowsOf(projectId)).toHaveLength(1)
    expect(await activity(projectId, 'specs.project_document.created')).toHaveLength(1)
  })

  test('the export file of a system design document is taken: design-<name> is 409 name_taken', async () => {
    const projectId = await aProject()
    const at = new Date(w.clock.now)
    const md = '# Checkout design\n'
    await w.t.admin`
      insert into spec_documents (id, org_id, project_id, spec_id, kind, name, title, markdown, markdown_sha256, size_bytes, created_at, updated_at)
      values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, null, 'system_design', 'checkout', 'Checkout design', ${md}, ${new Bun.CryptoHasher('sha256').update(md).digest('hex')}, ${Buffer.byteLength(md)}, ${at}, ${at})`
    const taken = await create(P.editor, projectId, { kind: 'steering', name: 'design-checkout', title: 'Design' })
    // `by`: the list of product documents shows no such name, so the web app says which kind of document has the file
    expect({ status: taken.status, code: taken.body.error.code, details: taken.body.error.details }).toEqual({ status: 409, code: 'name_taken', details: { name: 'design-checkout', by: 'system_design' } })
    expect((await create(P.editor, projectId, { kind: 'steering', name: 'design-payments', title: 'Design' })).status).toBe(201)
    // the name alone is not taken: the system design document writes design-checkout.md
    expect((await create(P.editor, projectId, { kind: 'steering', name: 'checkout', title: 'Checkout' })).status).toBe(201)
    // nor by a rename
    const other = await create(P.editor, projectId, { kind: 'product', name: 'notes', title: 'Notes' })
    const renamed = await w.call(P.editor, 'PATCH', doc(other.body.id), { name: 'design-checkout' })
    expect({ status: renamed.status, code: renamed.body.error.code, by: renamed.body.error.details.by }).toEqual({ status: 409, code: 'name_taken', by: 'system_design' })
  })

  test('a bad name, an unknown field, a system design document without a scope or with a template, a spec kind, an unknown template and a long title are 400', async () => {
    const projectId = await aProject()
    const ok = { kind: 'steering', name: 'api-rules', title: 'API rules' }
    const bad: Array<[unknown, string]> = [
      [{ ...ok, name: '../tech' }, 'body.name'],
      [{ ...ok, name: 'Tech' }, 'body.name'],
      [{ ...ok, name: 'a'.repeat(65) }, 'body.name'],
      [{ ...ok, name: 'tech.md' }, 'body.name'],
      [{ ...ok, name: '' }, 'body.name'],
      [{ ...ok, markdown: '# x' }, 'body.markdown'],
      [{ ...ok, kind: 'system_design' }, 'body.scope'],
      [{ ...ok, kind: 'system_design', scope: 'overview', template: 'tech' }, 'body.template'],
      [{ ...ok, kind: 'requirements' }, 'body.kind'],
      [{ ...ok, template: 'design' }, 'body.template'],
      [{ ...ok, title: 'x'.repeat(201) }, 'body.title'],
      [{ ...ok, title: 'a\u0000b' }, 'body.title'],
    ]
    for (const [body, path] of bad) {
      const out = await create(P.editor, projectId, body)
      expect({ body, status: out.status, code: out.body.error?.code }).toEqual({ body, status: 400, code: 'validation_failed' })
      expect(out.text).toContain(path.replace('body.', ''))
    }
    expect(await rowsOf(projectId)).toHaveLength(0)
    // 64 characters is the longest name
    expect((await create(P.editor, projectId, { ...ok, name: 'a'.repeat(64) })).status).toBe(201)
  })

  test('the same Idempotency-Key and body create one document and replay the answer; another body is 409', async () => {
    const projectId = await aProject()
    const body = { kind: 'steering', name: 'replayed', title: 'Replayed' }
    const first = await create(P.editor, projectId, body, { 'idempotency-key': `pdoc-${projectId}` })
    const again = await create(P.editor, projectId, body, { 'idempotency-key': `pdoc-${projectId}` })
    expect([first.status, again.status]).toEqual([201, 201])
    expect(again.headers.get('idempotent-replayed')).toBe('true')
    expect(again.text).toBe(first.text)
    expect(await rowsOf(projectId)).toHaveLength(1)
    const other = await create(P.editor, projectId, { ...body, title: 'Other' }, { 'idempotency-key': `pdoc-${projectId}` })
    expect({ status: other.status, reason: other.body.error.details?.reason }).toEqual({ status: 409, reason: 'idempotency_key_reused' })
  })

  test('a title past the configured limit is 422 limit_reached', async () => {
    const small = w.app({ config: { specs: { ...DEFAULT_SPECS_LIMITS, maxTitleChars: 10 } } })
    const projectId = await aProject()
    const out = await small.call(P.editor, 'POST', docs(projectId), { kind: 'steering', name: 'long', title: 'Eleven char' })
    expect({ status: out.status, code: out.body.error.code, details: out.body.error.details }).toEqual({ status: 422, code: 'limit_reached', details: { limit: 'title_chars', max: 10 } })
  })
})

describe('rename', () => {
  test('a name and a title change, each recorded by field; the same values change nothing', async () => {
    const projectId = await aProject()
    const made = await create(P.editor, projectId, { kind: 'steering', name: 'tech', title: 'Tech' })
    const id = made.body.id
    const named = await w.call(P.editor, 'PATCH', doc(id), { name: 'stack' })
    expect({ status: named.status, name: named.body.name, title: named.body.title }).toEqual({ status: 200, name: 'stack', title: 'Tech' })
    const titled = await w.call(P.editor, 'PATCH', doc(id), { title: 'Our stack', name: 'stack' })
    expect({ status: titled.status, name: titled.body.name, title: titled.body.title }).toEqual({ status: 200, name: 'stack', title: 'Our stack' })
    expect((await w.call(P.editor, 'PATCH', doc(id), { title: 'Our stack' })).status).toBe(200)
    const events = await activity(projectId, 'specs.project_document.renamed')
    expect(events.map((e) => e.data.fields)).toEqual([['name'], ['title']])
    expect(JSON.stringify(events)).not.toContain('stack')
    expect(await audits([id], 'specs.project_document.renamed')).toHaveLength(2)
    // the old name is free again; the new one is taken
    expect((await create(P.editor, projectId, { kind: 'product', name: 'tech', title: 'Tech' })).status).toBe(201)
    const clash = await w.call(P.editor, 'PATCH', doc(id), { name: 'tech' })
    expect({ status: clash.status, code: clash.body.error.code }).toEqual({ status: 409, code: 'name_taken' })
    expect((await rowsOf(projectId)).map((r) => r.name)).toEqual(['stack', 'tech'])
  })

  test('QAL (#1865): the names of before stay with the document that had them last, until another one is called so; and at most twenty', async () => {
    const projectId = await aProject()
    const rename = async (id: string, name: string) => expect((await w.call(P.editor, 'PATCH', doc(id), { name })).status).toBe(200)
    const listed = async () => Object.fromEntries((await w.call(P.viewer, 'GET', docs(projectId))).body.items.map((d: { name: string; formerNames?: string[] }) => [d.name, d.formerNames]))
    const first = (await create(P.editor, projectId, { kind: 'steering', name: 'tech', title: 'Tech' })).body
    expect(first).not.toHaveProperty('formerNames')
    await rename(first.id, 'stack')
    await rename(first.id, 'our-stack')
    expect(await listed()).toEqual({ 'our-stack': ['tech', 'stack'] })
    // back to a name of before: it is the name of now, no longer one of before
    await rename(first.id, 'tech')
    expect(await listed()).toEqual({ tech: ['stack', 'our-stack'] })
    // another document takes a name of before and gives it up again: the address leads to the one that had it last
    const second = (await create(P.editor, projectId, { kind: 'product', name: 'stack', title: 'Stack' })).body
    expect(await listed()).toEqual({ tech: ['stack', 'our-stack'], stack: undefined })
    await rename(second.id, 'null')
    expect(await listed()).toEqual({ tech: ['our-stack'], null: ['stack'] })
    // a feature has an address of its own kind
    const feature = (await create(P.editor, projectId, { kind: 'feature', name: 'our-stack', title: 'Our stack' })).body
    await rename(feature.id, 'pay')
    expect(await listed()).toEqual({ tech: ['our-stack'], null: ['stack'] })
    for (let i = 0; i < 22; i++) await rename(first.id, `t-${i}`)
    const names = (await listed())['t-21']!
    expect([names.length, names[0], names.at(-1)]).toEqual([20, 't-1', 't-20'])
  })

  test('`called` asks for the one document of an address: by its name of now or one of before, and only what the person may read', async () => {
    const projectId = await aProject()
    const made = async (kind: string, name: string) => (await create(P.editor, projectId, { kind, name, title: name })).body.id as string
    const [tech, stack, pay] = [await made('steering', 'tech'), await made('product', 'stack'), await made('feature', 'pay')]
    const called = async (query: string, who = P.viewer) => {
      const answer = await w.call(who, 'GET', `${docs(projectId)}?${query}`)
      return answer.status === 200 ? answer.body.items.map((d: { id: string }) => d.id) : answer.status
    }
    expect([await called('called=tech'), await called('called=stack'), await called('called=te'), await called('called=TECH'), await called('called=%25')]).toEqual([[tech], [stack], [], [], []])
    // each kind has its addresses
    expect([await called('called=pay'), await called('kind=feature&called=pay'), await called('kind=feature&called=tech')]).toEqual([[], [pay], []])
    // the address of before leads to it, also while another one is called so now
    expect((await w.call(P.editor, 'PATCH', doc(pay), { name: 'checkout' })).status).toBe(200)
    expect([await called('kind=feature&called=pay'), await called('kind=feature&called=checkout')]).toEqual([[pay], [pay]])
    // a page that shows one follows it to any name, and gets the one that has its name now too
    const other = await made('feature', 'pay')
    expect([await called(`kind=feature&called=pay&shown=${pay}`), await called(`kind=feature&called=gone&shown=${pay}`)]).toEqual([[pay, other], [pay]])
    // but no document of another kind or project
    expect([await called(`kind=feature&called=gone&shown=${tech}`), await called(`called=gone&shown=${Bun.randomUUIDv7()}`), await called('called=gone&shown=pay')]).toEqual([[], [], 400])
    // one that is gone is not told; nor is anything to somebody who may not read it
    expect((await w.call(P.owner, 'DELETE', doc(stack))).status).toBe(204)
    expect([await called('called=stack'), await called(`called=stack&shown=${stack}`)]).toEqual([[], []])
    expect([await called('called=tech', P.outsider), await called('called='), await called(`called=${'a'.repeat(65)}`), await called('called=tech&called=stack')]).toEqual([404, 400, 400, 400])
  })

  test('an exported document keeps its name (409 name_locked) and can still change its title', async () => {
    const projectId = await aProject()
    const made = await create(P.editor, projectId, { kind: 'steering', name: 'tech', title: 'Tech' })
    const free = await create(P.editor, projectId, { kind: 'steering', name: 'free', title: 'Free' })
    const unregister = registerExportedDocumentCheck(async (_tx, documentId) => documentId === made.body.id)
    try {
      const locked = await w.call(P.editor, 'PATCH', doc(made.body.id), { name: 'stack' })
      expect({ status: locked.status, code: locked.body.error.code }).toEqual({ status: 409, code: 'name_locked' })
      expect((await w.call(P.editor, 'PATCH', doc(made.body.id), { title: 'Technology' })).body.title).toBe('Technology')
      expect((await w.call(P.editor, 'PATCH', doc(free.body.id), { name: 'freed' })).status).toBe(200)
      expect(() => registerExportedDocumentCheck(async () => false)).toThrow()
    } finally {
      unregister()
    }
    expect((await w.call(P.editor, 'PATCH', doc(made.body.id), { name: 'stack' })).status).toBe(200)
  })

  test("a spec's document is 409 conflict (not_project_document); an empty or bad body is 400", async () => {
    const projectId = await aProject()
    const owner = { userId: P.owner.userId, source: 'person' as const }
    const { documents } = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, owner, projectId, { name: 'Login flow', type: 'feature' }), { userId: P.owner.userId })
    const out = await w.call(P.editor, 'PATCH', doc(documents[0]!.id), { name: 'login' })
    expect({ status: out.status, code: out.body.error.code, reason: out.body.error.details?.reason }).toEqual({ status: 409, code: 'conflict', reason: 'not_project_document' })
    expect((await w.call(P.admin, 'DELETE', doc(documents[0]!.id))).body.error.details?.reason).toBe('not_project_document')
    const made = await create(P.editor, projectId, { kind: 'steering', name: 'tech', title: 'Tech' })
    for (const body of [{}, { name: 'Tech' }, { kind: 'product' }, { title: '' }]) expect((await w.call(P.editor, 'PATCH', doc(made.body.id), body)).status).toBe(400)
  })

  test('an approved document cannot be renamed: 403, as every edit of it', async () => {
    const projectId = await aProject()
    const made = await create(P.editor, projectId, { kind: 'steering', name: 'tech', title: 'Tech' })
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${made.body.id}`
    const out = await w.call(P.editor, 'PATCH', doc(made.body.id), { title: 'Changed' })
    expect({ status: out.status, code: out.body.error.code }).toEqual({ status: 403, code: 'forbidden' })
    expect((await rowsOf(projectId))[0]!.title).toBe('Tech')
  })
})

describe('delete', () => {
  test('204; the document then answers 404 everywhere, leaves the list, and its name stays taken', async () => {
    const projectId = await aProject()
    const made = await create(P.editor, projectId, { kind: 'steering', name: 'tech', title: 'Tech' })
    const id = made.body.id
    expect((await w.call(P.admin, 'DELETE', doc(id))).status).toBe(204)
    expect((await w.call(P.admin, 'DELETE', doc(id))).status).toBe(404)
    expect((await w.call(P.editor, 'PATCH', doc(id), { title: 'Gone' })).status).toBe(404)
    expect((await w.call(P.editor, 'GET', doc(id))).status).toBe(404)
    expect((await w.call(P.editor, 'GET', docs(projectId))).body.items).toEqual([])
    const again = await create(P.editor, projectId, { kind: 'steering', name: 'tech', title: 'Tech' })
    expect({ status: again.status, code: again.body.error.code }).toEqual({ status: 409, code: 'name_taken' })
    const [event] = await activity(projectId, 'specs.project_document.deleted')
    expect({ objectId: event!.objectId, data: event!.data }).toEqual({ objectId: id, data: { project_id: projectId, kind: 'steering' } })
    expect(await audits([id], 'specs.project_document.deleted')).toHaveLength(1)
  })
})

describe('who may do what', () => {
  test('a viewer and a commenter read; an editor creates and renames; deleting is for admins and owners', async () => {
    const projectId = await aProject()
    const made = await create(P.editor, projectId, { kind: 'steering', name: 'tech', title: 'Tech' })
    for (const who of [P.viewer, P.commenter]) {
      expect((await w.call(who, 'GET', docs(projectId))).status).toBe(200)
      expect((await create(who, projectId, { kind: 'steering', name: 'nope', title: 'Nope' })).status).toBe(403)
      expect((await w.call(who, 'POST', `${docs(projectId)}/starter-set`)).status).toBe(403)
      expect((await w.call(who, 'PATCH', doc(made.body.id), { title: 'Nope' })).status).toBe(403)
      expect((await w.call(who, 'DELETE', doc(made.body.id))).status).toBe(403)
    }
    expect((await w.call(P.editor, 'DELETE', doc(made.body.id))).status).toBe(403)
    expect((await rowsOf(projectId)).map((r) => [r.name, r.title, r.deletedAt])).toEqual([['tech', 'Tech', null]])
    expect((await w.call(P.owner, 'DELETE', doc(made.body.id))).status).toBe(204)
  })

  test('another organisation gets 404 and nobody signed in gets 401, and neither changes anything', async () => {
    const projectId = await aProject()
    const made = await create(P.editor, projectId, { kind: 'steering', name: 'tech', title: 'Tech' })
    const calls = (who: Person | null) => [
      w.call(who, 'GET', docs(projectId)),
      create(who, projectId, { kind: 'steering', name: 'other', title: 'Other' }),
      w.call(who, 'POST', `${docs(projectId)}/starter-set`),
      w.call(who, 'PATCH', doc(made.body.id), { name: 'renamed' }),
      w.call(who, 'DELETE', doc(made.body.id)),
    ]
    expect((await Promise.all(calls(P.outsider))).map((a) => a.status)).toEqual([404, 404, 404, 404, 404])
    // B's owner on B's own path: still nothing of A's
    expect((await w.call(P.outsider, 'GET', `${org(c.orgB.id)}/spec-projects/${projectId}/documents`)).status).toBe(404)
    const anonymous = await Promise.all(calls(null))
    expect(anonymous.map((a) => [a.status, a.body.error?.code])).toEqual(Array(5).fill([401, 'unauthenticated']))
    expect((await rowsOf(projectId)).map((r) => [r.name, r.deletedAt])).toEqual([['tech', null]])
  })
})

describe('limits', () => {
  test(`${MAX_PROJECT_DOCS_PER_PROJECT} product and steering documents a project; then 422 limit_reached, the starter set too`, async () => {
    const projectId = await aProject()
    const owner = { userId: P.owner.userId, source: 'person' as const }
    await w.t.db.withOrg(
      A,
      async (tx) => {
        for (let i = 0; i < MAX_PROJECT_DOCS_PER_PROJECT - 1; i++) await createProjectDoc(tx, sctx, owner, projectId, { kind: 'product', name: `doc-${i}`, title: `Doc ${i}` })
      },
      { userId: P.owner.userId },
    )
    expect((await create(P.editor, projectId, { kind: 'steering', name: 'last', title: 'Last' })).status).toBe(201)
    const over = await create(P.editor, projectId, { kind: 'steering', name: 'over', title: 'Over' })
    expect({ status: over.status, code: over.body.error.code, details: over.body.error.details }).toEqual({
      status: 422,
      code: 'limit_reached',
      details: { limit: 'project_documents_per_project', max: MAX_PROJECT_DOCS_PER_PROJECT },
    })
    const starter = await w.call(P.editor, 'POST', `${docs(projectId)}/starter-set`)
    expect({ status: starter.status, limit: starter.body.error.details?.limit }).toEqual({ status: 422, limit: 'project_documents_per_project' })
    // a deleted one makes room
    const [first] = await rowsOf(projectId)
    expect((await w.call(P.admin, 'DELETE', doc(first!.id))).status).toBe(204)
    expect((await create(P.editor, projectId, { kind: 'steering', name: 'over', title: 'Over' })).status).toBe(201)
    const list = await w.call(P.viewer, 'GET', docs(projectId))
    expect(list.body.items).toHaveLength(MAX_PROJECT_DOCS_PER_PROJECT)
  }, 60_000)

  test("the project's document limit counts these documents too", async () => {
    const small = w.app({ config: { specs: { ...DEFAULT_SPECS_LIMITS, maxDocumentsPerProject: 5 } } })
    const projectId = await aProject()
    const starter = await small.call(P.editor, 'POST', `${docs(projectId)}/starter-set`)
    expect({ status: starter.status, details: starter.body.error.details }).toEqual({ status: 422, details: { limit: 'documents_per_project', max: 5 } })
    expect(await rowsOf(projectId)).toHaveLength(0)
  })
})

describe('the co-editing write path (SPC-02)', () => {
  const write = (documentId: string, markdown: string) =>
    w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId, markdown, actorUserId: P.editor.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), { userId: P.editor.userId })

  test(`a product or steering document stops at ${MAX_PROJECT_DOC_BYTES / 1024} KB; a spec document at 512 KB`, async () => {
    const projectId = await aProject()
    const made = await create(P.editor, projectId, { kind: 'steering', name: 'tech', title: 'Tech' })
    const head = '---\ninclusion: always\n---\n\n# Tech\n\n'
    const fits = head + 'x'.repeat(MAX_PROJECT_DOC_BYTES - Buffer.byteLength(head))
    expect(await write(made.body.id, fits)).toMatchObject({ status: 'changed', sizeBytes: MAX_PROJECT_DOC_BYTES })
    expect(await write(made.body.id, `${fits}y`)).toEqual({ status: 'too_large', revision: 2, sizeBytes: MAX_PROJECT_DOC_BYTES + 1, maxBytes: MAX_PROJECT_DOC_BYTES })
    // a spec's design document takes the same text
    const owner = { userId: P.owner.userId, source: 'person' as const }
    const { documents } = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, owner, projectId, { name: 'Big', type: 'feature' }), { userId: P.owner.userId })
    const design = documents.find((d) => d.kind === 'design')!
    expect((await write(design.id, `# Design\n\n${'z'.repeat(300 * 1024)}`)).status).toBe('changed')
  })

  test('a front matter change records which fields changed, never their values; a body change records none', async () => {
    const projectId = await aProject()
    const made = await create(P.editor, projectId, { kind: 'steering', name: 'api', title: 'API' })
    const id = made.body.id
    await write(id, '---\ninclusion: fileMatch\nfileMatchPattern: "src/api/**"\nowner: secret-team\n---\n\n# API\n')
    await write(id, '---\ninclusion: fileMatch\nfileMatchPattern: "src/api/**"\nowner: secret-team\n---\n\n# API\n\nBody only.\n')
    await write(id, '---\ninclusion: auto\ndescription: The private API rules\nowner: secret-team\n---\n\n# API\n\nBody only.\n')
    const events = await activity(projectId, 'specs.steering.front_matter_changed')
    expect(events.map((e) => [e.data.fields, e.data.revision, e.data.kind])).toEqual([
      [['inclusion', 'fileMatchPattern', 'other'], 2, 'steering'],
      [['inclusion', 'fileMatchPattern', 'description'], 4, 'steering'],
    ])
    expect(events.every((e) => e.actor === P.editor.userId)).toBe(true)
    expect(JSON.stringify(events)).not.toMatch(/secret-team|private API|src\/api/)
    const audited = await audits([id], 'specs.steering.front_matter_changed')
    expect(audited).toHaveLength(2)
    expect(JSON.stringify(audited)).not.toMatch(/secret-team|private API|src\/api/)
    const list = await w.call(P.viewer, 'GET', docs(projectId))
    expect(list.body.items[0].frontMatter).toEqual({ inclusion: 'auto', fileMatchPattern: null, description: 'The private API rules', name: null, complex: false })
    expect(list.body.items[0].revision).toBe(4)
  })
})
