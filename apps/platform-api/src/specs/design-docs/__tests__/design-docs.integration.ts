/**
 * SPC-09 through HTTP on PostgreSQL: system design documents (create with a scope's template, the export path rules
 * at create and at patch, the repository, the lock once exported, idempotency, roles, another organisation) and the
 * links of documents (stored after each new revision, their statuses before any check, "Linked from", the Design
 * page's list with its counts). Run by `bun run test:platform` with TEST_DATABASE_URL.
 *
 * The permission matrix and the `specs.enabled` kill switch of these routes are in api.integration.ts (its MATRIX).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { BacklinkList, DesignDocumentList, DocumentLinkList, ProjectDocumentSummary } from '@nexgile/platform-client'
import { newDesignDocMarkdown } from '@nexgile/spec-model/project-docs'
import { parseSteeringContent } from '@nexgile/spec-model/steering/front-matter'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { createLogger } from '../../../observability/logger.ts'
import { materializeInTx, runMaterializedHandlers } from '../../collab/materialize.ts'
import { registerExportedDocumentCheck } from '../../project-docs.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { startDesignDocs } from '../index.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
let stopLinks: () => void
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const quiet = createLogger({ env: 'test', version: 'test', level: 'fatal', format: 'json', write: () => {} })

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'sdoc')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'viewer'] as const) {
    P[who] = await w.signIn(`sdoc-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  stopLinks = startDesignDocs({ db: w.t.db, logger: quiet })
}, 120_000)

afterAll(async () => {
  stopLinks?.()
  await w?.close()
})

// Creates are 30 an hour for each person: every test starts in a new hour
beforeEach(() => {
  w.clock.now += 3_601_000
})

let n = 0

/** A row of PLT-05's sync: a GitHub repository of `orgId` (its id). */
async function aRepository(orgId: string, installedBy: string): Promise<string> {
  const i = ++n
  const now = new Date(w.clock.now)
  const installationId = Bun.randomUUIDv7()
  const id = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installationId}, ${orgId}, 'github', ${String(830_000 + i)}, ${`sdoc-${i}`}, 'organization', 'selected', ${{ contents: 'read' }}::jsonb, ${installedBy}, ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${id}, ${orgId}, ${installationId}, 'github', ${String(930_000 + i)}, ${`sdoc-${i}/app`}, 'main', true, ${`https://github.test/sdoc-${i}/app`}, ${`https://github.test/sdoc-${i}/app.git`}, ${now}, ${now})`
  return id
}

interface Made {
  projectId: string
  /** The connected repositories (`spec_project_repositories` ids), first connected first. */
  repositories: string[]
  specId: string
  designDocId: string
}

/** A private project of A with an editor and a viewer, a feature spec `demo`, and `repositories` connected repositories. */
async function aProject(repositories = 0): Promise<Made> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const gitIds: string[] = []
  for (let i = 0; i < repositories; i++) gitIds.push(await aRepository(A, P.owner.userId))
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Design docs', key: `SD${++n}`, description: 'SPC-09', visibility: 'private' })
      await putMember(tx, sctx, owner, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, project.id, P.viewer.userId, 'viewer')
      const { spec, documents } = await createSpec(tx, sctx, owner, project.id, { name: 'Demo', type: 'feature', flow: 'requirements-first' })
      const connected: string[] = []
      for (const gitRepositoryId of gitIds) {
        connected.push((await connectRepository(tx, sctx, owner, project.id, { gitRepositoryId })).id)
        w.clock.now += 1000
      }
      return { projectId: project.id, repositories: connected, specId: spec.id, designDocId: documents.find((d) => d.kind === 'design')!.id }
    },
    { userId: P.owner.userId },
  )
}

const docs = (projectId: string) => `${org()}/spec-projects/${projectId}/documents`
const doc = (documentId: string) => `${org()}/documents/${documentId}`
const create = (who: Person | null, projectId: string, body: unknown, headers?: Record<string, string>) => w.call(who, 'POST', docs(projectId), body, headers)
const design = (projectId: string, over: Record<string, unknown> = {}) => create(P.editor, projectId, { kind: 'system_design', name: 'billing', title: 'Billing', scope: 'service', ...over })

/** Writes a document's Markdown as the co-editing service does, then runs the materialization handlers (the links). */
async function write(documentId: string, markdown: string): Promise<void> {
  const out = await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId, markdown, actorUserId: P.editor.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), {
    userId: P.editor.userId,
  })
  if (out.status !== 'changed') throw new Error(`not written: ${out.status}`)
  await runMaterializedHandlers(out.event, quiet)
}

async function designRows(projectId: string) {
  return (await w.t.admin`
    select id, name, design_scope as scope, export_path as "exportPath", repository_id as "repositoryId", markdown, deleted_at as "deletedAt" from spec_documents
    where project_id = ${projectId} and kind = 'system_design' order by created_at`) as Array<{ id: string; name: string; scope: string; exportPath: string; repositoryId: string | null; markdown: string; deletedAt: Date | null }>
}

async function audits(targetId: string, action: string) {
  return (await w.t.admin`select details from audit_events where org_id = ${A} and action = ${action} and target_id = ${targetId}`) as Array<{ details: Record<string, unknown> }>
}

const links = async (documentId: string, who: Person = P.viewer) => {
  const out = await w.call(who, 'GET', `${doc(documentId)}/links`)
  expect(out.status).toBe(200)
  expect(DocumentLinkList.safeParse(out.body).success).toBe(true)
  return out.body as DocumentLinkList
}

describe('creating a system design document', () => {
  test('a service design named billing: the service template, exported to .nexgile/steering/design-billing.md, read by the desktop as manual', async () => {
    const m = await aProject()
    const made = await design(m.projectId)
    expect(made.status).toBe(201)
    expect(ProjectDocumentSummary.safeParse(made.body).success).toBe(true)
    expect(made.body).toMatchObject({ kind: 'system_design', name: 'billing', title: 'Billing', revision: 1, design: { scope: 'service', exportPath: '.nexgile/steering/design-billing.md', repositoryId: null } })
    expect(made.body.frontMatter.inclusion).toBe('manual')
    const [row] = await designRows(m.projectId)
    expect(row!.markdown).toBe(newDesignDocMarkdown('service', 'Billing'))
    expect(parseSteeringContent(row!.markdown).inclusion).toBe('manual')
    // audited with ids and the scope, never the name, title or path
    const [audit] = await audits(made.body.id, 'specs.design_document.created')
    expect(audit!.details).toEqual({ project_id: m.projectId, scope: 'service', repository_id: null, default_export_path: true, size_bytes: Buffer.byteLength(row!.markdown) })
    expect(JSON.stringify(audit)).not.toContain('design-billing')
    // the Product page's list leaves it out; the Design tab asks for its kind (a document page finds it by name)
    expect((await w.call(P.viewer, 'GET', docs(m.projectId))).body.items.map((d: { name: string }) => d.name)).not.toContain('billing')
    const listed = await w.call(P.viewer, 'GET', `${docs(m.projectId)}?kind=system_design`)
    expect([listed.status, listed.body.items.map((d: { name: string; kind: string }) => [d.name, d.kind])]).toEqual([200, [['billing', 'system_design']]])
  })

  test('the repository defaults to the first connected one; another of the project may be named; any other id is 404', async () => {
    const m = await aProject(2)
    const first = await design(m.projectId)
    expect(first.body.design).toEqual({ scope: 'service', exportPath: '.nexgile/steering/design-billing.md', repositoryId: m.repositories[0], categoryId: null })
    const second = await design(m.projectId, { name: 'billing-two', exportPath: '.nexgile/steering/design-billing.md', repositoryId: m.repositories[1] })
    expect({ status: second.status, design: second.body.design }).toEqual({ status: 201, design: { scope: 'service', exportPath: '.nexgile/steering/design-billing.md', repositoryId: m.repositories[1], categoryId: null } })
    // a repository of another project, another organisation, or no repository at all
    const other = await aProject(1)
    const gitB = await aRepository(B, P.outsider.userId)
    for (const repositoryId of [other.repositories[0], gitB, Bun.randomUUIDv7()]) {
      const out = await design(m.projectId, { name: `x${++n}`, repositoryId })
      expect({ status: out.status, code: out.body.error.code }).toEqual({ status: 404, code: 'not_found' })
    }
    expect(await designRows(m.projectId)).toHaveLength(2)
  })

  test('a second document on the same path of the same repository is 409 export_path_taken; so is a steering file', async () => {
    const m = await aProject(1)
    expect((await design(m.projectId)).status).toBe(201)
    const same = await design(m.projectId, { name: 'billing-copy', exportPath: '.nexgile/steering/design-billing.md' })
    expect({ status: same.status, code: same.body.error.code, path: same.body.error.details.path }).toEqual({ status: 409, code: 'export_path_taken', path: '.nexgile/steering/design-billing.md' })
    // a steering document's file, and the other way round: a steering document on a design document's file
    expect((await create(P.editor, m.projectId, { kind: 'steering', name: 'tech', title: 'Tech' })).status).toBe(201)
    expect((await design(m.projectId, { name: 'tech', exportPath: '.nexgile/steering/tech.md' })).body.error.code).toBe('export_path_taken')
    const named = await create(P.editor, m.projectId, { kind: 'steering', name: 'design-billing', title: 'Clash' })
    expect({ status: named.status, code: named.body.error.code }).toEqual({ status: 409, code: 'name_taken' })
    // capitals make no second file: Windows and macOS check both out as one
    expect((await design(m.projectId, { name: 'tech', exportPath: '.nexgile/Steering/TECH.md' })).body.error.code).toBe('export_path_taken')
    expect((await design(m.projectId, { name: 'api', exportPath: 'docs/API.md' })).status).toBe(201)
    expect((await design(m.projectId, { name: 'api-two', exportPath: 'docs/api.md' })).body.error.code).toBe('export_path_taken')
    expect((await design(m.projectId, { name: 'notes', exportPath: '.nexgile/steering/Notes.md' })).status).toBe(201)
    expect((await create(P.editor, m.projectId, { kind: 'product', name: 'notes', title: 'Notes' })).body.error).toMatchObject({ code: 'name_taken', details: { by: 'system_design' } })
    // a deleted one keeps its path for its 30 days
    const gone = await design(m.projectId, { name: 'gone', exportPath: 'docs/gone.md' })
    expect((await w.call(P.owner, 'DELETE', doc(gone.body.id))).status).toBe(204)
    expect((await design(m.projectId, { name: 'again', exportPath: 'docs/gone.md' })).body.error.code).toBe('export_path_taken')
    // a name is unique among system design documents
    expect((await design(m.projectId, { exportPath: 'docs/billing.md' })).body.error.code).toBe('name_taken')
  })

  test("the issue's paths are 422 path_not_allowed on create and on patch, and nothing is stored", async () => {
    const m = await aProject()
    const made = await design(m.projectId, { name: 'ok' })
    const bad = ['.github/workflows/ci.md', 'docs/../.github/x.md', '.git/x.md', '/abs.md', 'a\\b.md', 'notes.txt', '.nexgile/specs/x.md', '.nexgile/specs/demo/design.md']
    for (const exportPath of bad) {
      const out = await design(m.projectId, { name: `bad-${++n}`, exportPath })
      expect({ path: exportPath, status: out.status, code: out.body.error.code, detail: out.body.error.details.path }).toEqual({ path: exportPath, status: 422, code: 'path_not_allowed', detail: exportPath })
      const patched = await w.call(P.editor, 'PATCH', doc(made.body.id), { exportPath })
      expect({ path: exportPath, status: patched.status, code: patched.body.error.code }).toEqual({ path: exportPath, status: 422, code: 'path_not_allowed' })
    }
    const rows = await designRows(m.projectId)
    expect(rows.map((r) => [r.name, r.exportPath])).toEqual([['ok', '.nexgile/steering/design-ok.md']])
  })

  test('request rules: an unknown field or a missing scope is 400; one Idempotency-Key stores one document', async () => {
    const m = await aProject()
    expect((await design(m.projectId, { colour: 'blue' })).body.error.code).toBe('validation_failed')
    expect((await create(P.editor, m.projectId, { kind: 'system_design', name: 'x', title: 'X' })).body.error.code).toBe('validation_failed')
    expect((await create(P.editor, m.projectId, { kind: 'steering', name: 'x', title: 'X', scope: 'service' })).body.error.code).toBe('validation_failed')
    const key = { 'idempotency-key': `sdoc-${m.projectId}` }
    const body = { kind: 'system_design', name: 'once', title: 'Once', scope: 'overview' }
    const first = await create(P.editor, m.projectId, body, key)
    const again = await create(P.editor, m.projectId, body, key)
    expect([first.status, again.status, again.body.id]).toEqual([201, 201, first.body.id])
    expect(await designRows(m.projectId)).toHaveLength(1)
    expect((await w.call(null, 'POST', docs(m.projectId), body)).status).toBe(401)
  })

  test('a viewer reads the list and the links but gets 403 on create; another organisation gets 404', async () => {
    const m = await aProject()
    const made = await design(m.projectId)
    expect((await create(P.viewer, m.projectId, { kind: 'system_design', name: 'v', title: 'V', scope: 'module' })).status).toBe(403)
    expect((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/design-documents`)).status).toBe(200)
    expect((await links(made.body.id)).items).toEqual([])
    for (const path of [`${org()}/spec-projects/${m.projectId}/design-documents`, `${doc(made.body.id)}/links`, `${doc(made.body.id)}/backlinks`]) {
      expect((await w.call(P.outsider, 'GET', path)).status).toBe(404)
      expect((await w.call(P.outsider, 'GET', path.replace(org(), org(B)))).status).toBe(404)
    }
    expect((await w.call(P.outsider, 'POST', docs(m.projectId), { kind: 'system_design', name: 'b', title: 'B', scope: 'module' })).status).toBe(404)
  })
})

describe('changing a system design document', () => {
  test('scope, export path and repository; the path is fixed once exported (409 export_path_locked), as the name is', async () => {
    const m = await aProject(2)
    const made = await design(m.projectId)
    const moved = await w.call(P.editor, 'PATCH', doc(made.body.id), { scope: 'module', exportPath: 'docs/design/billing.md' })
    expect({ status: moved.status, design: moved.body.design }).toEqual({ status: 200, design: { scope: 'module', exportPath: 'docs/design/billing.md', repositoryId: m.repositories[0], categoryId: null } })
    expect((await audits(made.body.id, 'specs.design_document.updated'))[0]!.details).toEqual({ project_id: m.projectId, fields: ['scope', 'export_path'] })
    expect((await audits(made.body.id, 'specs.design_document.export_path_changed'))[0]!.details).toEqual({ project_id: m.projectId, repository_id: m.repositories[0], repository_changed: false })
    const other = await w.call(P.editor, 'PATCH', doc(made.body.id), { repositoryId: m.repositories[1] })
    expect(other.body.design.repositoryId).toBe(m.repositories[1])
    // design fields on a steering document are a conflict
    const tech = await create(P.editor, m.projectId, { kind: 'steering', name: 'tech', title: 'Tech' })
    const wrong = await w.call(P.editor, 'PATCH', doc(tech.body.id), { scope: 'module' })
    expect({ status: wrong.status, reason: wrong.body.error.details.reason }).toEqual({ status: 409, reason: 'not_system_design' })

    const unregister = registerExportedDocumentCheck(async (_tx, documentId) => documentId === made.body.id)
    try {
      for (const body of [{ exportPath: 'docs/elsewhere.md' }, { repositoryId: m.repositories[0] }]) {
        const locked = await w.call(P.editor, 'PATCH', doc(made.body.id), body)
        expect({ status: locked.status, code: locked.body.error.code }).toEqual({ status: 409, code: 'export_path_locked' })
      }
      expect((await w.call(P.editor, 'PATCH', doc(made.body.id), { name: 'invoices' })).body.error.code).toBe('name_locked')
      // the title and the scope still change
      expect((await w.call(P.editor, 'PATCH', doc(made.body.id), { title: 'Billing service', scope: 'service' })).status).toBe(200)
    } finally {
      unregister()
    }
    const [row] = await designRows(m.projectId)
    expect([row!.exportPath, row!.repositoryId]).toEqual(['docs/design/billing.md', m.repositories[1]])
  })
})

describe('links', () => {
  const BILLING = [
    '---',
    'inclusion: manual',
    'kind: system-design',
    'scope: service',
    '---',
    '',
    '# Billing',
    '',
    'Invoices: [invoice.ts](../../src/billing/invoice.ts) and [lines](../../src/billing/invoice.ts#L900).',
    'Secrets: [passwd](../../../../etc/passwd). Docs: [GitHub](https://docs.github.com/en/rest).',
    'Unsafe: [a](javascript:alert(1)) and [b](data:text/html,x). Same page: [decisions](#decisions).',
    'Rules: #[[file:docs/rules.md]].',
    '',
  ].join('\n')

  test('stored after each revision, with what is known before any check; a feature design linking it is in "Linked from"', async () => {
    const m = await aProject()
    const billing = await design(m.projectId)
    await write(billing.body.id, BILLING)
    const out = await links(billing.body.id)
    expect(out.items.map((l) => [l.kind, l.href, l.targetPath, l.lineFrom, l.status])).toEqual([
      ['code', '../../src/billing/invoice.ts', 'src/billing/invoice.ts', null, 'unchecked'],
      ['code', '../../src/billing/invoice.ts#L900', 'src/billing/invoice.ts', 900, 'unchecked'],
      ['code', '../../../../etc/passwd', null, null, 'outside_repo'],
      ['external', 'https://docs.github.com/en/rest', null, null, 'unchecked'],
      ['external', 'javascript:alert(1)', null, null, 'unchecked'],
      ['external', 'data:text/html,x', null, null, 'unchecked'],
      ['code', '#[[file:docs/rules.md]]', 'docs/rules.md', null, 'unchecked'],
    ])
    // no check yet: one is queued for the end of the revision's minute
    expect(out.check).toEqual({ repositoryId: null, checkedAt: null, commitSha: null, attemptedAt: null, nextCheckAt: expect.stringMatching(/:00\.000Z$/), error: null, paused: false })
    // the stored Markdown keeps the unsafe links as written
    expect((await designRows(m.projectId))[0]!.markdown).toContain('[a](javascript:alert(1)) and [b](data:text/html,x)')

    // the spec's feature design links the billing document: a document link, and billing's "Linked from"
    await write(m.designDocId, '# Design Document\n\n## Overview\n\nCharges through [billing](../../steering/design-billing.md).\n')
    expect((await links(m.designDocId)).items.map((l) => [l.kind, l.targetDocumentId, l.status])).toEqual([['document', billing.body.id, 'ok']])
    const back = await w.call(P.viewer, 'GET', `${doc(billing.body.id)}/backlinks`)
    expect(BacklinkList.safeParse(back.body).success).toBe(true)
    expect(back.body.items).toEqual([
      { documentId: m.designDocId, kind: 'design', title: expect.any(String), name: null, specId: m.specId, specSlug: 'demo', specTitle: 'Demo', links: [{ href: '../../steering/design-billing.md', lineFrom: null, lineTo: null }] },
    ])
    // the Design page's list: its counts
    const list = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/design-documents`)
    expect(DesignDocumentList.safeParse(list.body).success).toBe(true)
    expect(list.body.items.map((d: { name: string; links: unknown }) => [d.name, d.links])).toEqual([['billing', { code: 4, document: 0, external: 3, ok: 0, missing: 0, outsideRepo: 1, unchecked: 3 }]])
  })

  test('a link that stays keeps its status; a link made before its target exists is listed, and becomes a document link when it is made', async () => {
    const m = await aProject()
    await write(m.designDocId, '# Design\n\nSee [auth](../../steering/design-auth.md) and [x](../../../src/x.ts).\n')
    expect((await links(m.designDocId)).items.map((l) => [l.kind, l.status])).toEqual([
      ['code', 'unchecked'],
      ['code', 'unchecked'],
    ])
    await w.t.admin`update spec_document_links set status = 'ok', checked_at = now() where document_id = ${m.designDocId} and href = '../../../src/x.ts'`
    const auth = await design(m.projectId, { name: 'auth', title: 'Auth', scope: 'overview' })
    // the earlier link is now to the new document; the other kept its status through the next revision
    await write(m.designDocId, '# Design\n\nSee [auth](../../steering/design-auth.md) and [x](../../../src/x.ts). More text.\n')
    expect((await links(m.designDocId)).items.map((l) => [l.kind, l.targetDocumentId, l.status])).toEqual([
      ['document', auth.body.id, 'ok'],
      ['code', null, 'ok'],
    ])
    expect((await w.call(P.viewer, 'GET', `${doc(auth.body.id)}/backlinks`)).body.items.map((b: { documentId: string }) => b.documentId)).toEqual([m.designDocId])
    // moving the design document's file: links to the old path are code links again; its own links follow its new folder
    await write(auth.body.id, '# Auth\n\nCode in [auth.ts](../../src/auth.ts).\n')
    expect((await links(auth.body.id)).items.map((l) => l.targetPath)).toEqual(['src/auth.ts'])
    expect((await w.call(P.editor, 'PATCH', doc(auth.body.id), { exportPath: 'docs/design/auth/index.md' })).status).toBe(200)
    expect((await links(auth.body.id)).items.map((l) => l.targetPath)).toEqual(['docs/src/auth.ts'])
    expect((await links(m.designDocId)).items.map((l) => [l.kind, l.targetDocumentId])).toEqual([
      ['code', null],
      ['code', null],
    ])
    expect((await w.call(P.viewer, 'GET', `${doc(auth.body.id)}/backlinks`)).body.items).toEqual([])
    // deleting a document: links to it are code links again, and it answers 404
    await write(m.designDocId, '# Design\n\nSee [auth](../../../docs/design/auth/index.md).\n')
    expect((await links(m.designDocId)).items.map((l) => [l.kind, l.targetDocumentId])).toEqual([['document', auth.body.id]])
    expect((await w.call(P.owner, 'DELETE', doc(auth.body.id))).status).toBe(204)
    expect((await links(m.designDocId)).items.map((l) => [l.kind, l.targetDocumentId, l.status])).toEqual([['code', null, 'unchecked']])
    expect((await w.call(P.viewer, 'GET', `${doc(auth.body.id)}/backlinks`)).status).toBe(404)
    // brought back: they lead to it again
    expect((await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${m.projectId}/deleted-documents/${auth.body.id}/restore`)).status).toBe(200)
    expect((await links(m.designDocId)).items.map((l) => [l.kind, l.targetDocumentId, l.status])).toEqual([['document', auth.body.id, 'ok']])
    expect((await w.call(P.viewer, 'GET', `${doc(auth.body.id)}/backlinks`)).body.items).toHaveLength(1)
  })

  test('edits that keep the same links write nothing', async () => {
    const m = await aProject()
    await write(m.designDocId, '# Design\n\n[a](../../../a.ts)\n')
    const [before] = (await w.t.admin`select id from spec_document_links where document_id = ${m.designDocId}`) as Array<{ id: string }>
    await write(m.designDocId, '# Design\n\n[a](../../../a.ts) and more words.\n')
    const [after] = (await w.t.admin`select id from spec_document_links where document_id = ${m.designDocId}`) as Array<{ id: string }>
    expect(after!.id).toBe(before!.id)
  })
})
