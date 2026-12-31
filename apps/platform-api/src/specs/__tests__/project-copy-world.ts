/**
 * The world of the tests of **Copy project** (project-copy.integration.ts, project-copy-rest.integration.ts): a project with 12 documents (product,
 * steering and design, a category and an export path of its own among them), 2 feature documents, 5 skills of the team beside its writing
 * rules (one edited), 2 automations, 8 labels, 3 phases with dates, its own statuses, settings, templates and folders, and what is never
 * copied (a spec with a work item and a feature it changes, a member, a named version, a comment thread).
 */
import { expect } from 'bun:test'
import { PROJECT_COPY_PARTS } from '@nexgile/platform-client'
import { arrangeContents } from '@nexgile/spec-model/spec-contents'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../test/helpers/two-orgs.ts'
import { addImportedImage } from '../attachments.ts'
import { createCategory } from '../design-docs/categories.ts'
import { readFolders, readItems } from '../folders/store.ts'
import { createProjectDoc } from '../project-docs.ts'
import { DEFAULT_SPECS_LIMITS, type SpecsContext } from '../store.ts'
import { png } from './attachment-fixtures.ts'

export let w: OrgsWorld
export let A = ''
export let B = ''
export let sctx: SpecsContext
export const P = {} as Record<'owner' | 'editor' | 'viewer' | 'orgViewer' | 'stranger' | 'outsider', Person>
export const org = (orgId = A) => `/api/v1/orgs/${orgId}`

/** The two organisations and their people, on a database of their own. */
export async function openCopyWorld(): Promise<void> {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'cpy')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  const stamp = Date.now().toString(36)
  // organisation editors (who may create projects), one of them outside the project; an organisation viewer
  for (const who of ['editor', 'viewer', 'stranger'] as const) {
    P[who] = await w.signIn(`cpy-${who}-${stamp}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  P.orgViewer = await w.signIn(`cpy-orgviewer-${stamp}@a.test`)
  await addMember(w, A, P.orgViewer, 'viewer')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
}

export const closeCopyWorld = async (): Promise<void> => void (await w?.close())

/** The copy route's own limit (10 an hour a person) unused: for the start of every test. */
export const anotherHour = (): void => void (w.clock.now += 3_601_000)

let keys = 0
export const nextKey = () => `CP${(++keys).toString(36).toUpperCase().padStart(3, '0')}`
export const call = (who: Person | null, method: string, path: string, body?: unknown) => w.call(who, method, path, body)
export const one = async <T = Record<string, unknown>>(q: Promise<unknown>): Promise<T> => ((await q) as T[])[0] as T
export const count = async (table: string, projectId: string): Promise<number> =>
  (await one<{ n: number }>(w.t.admin.unsafe(`select count(*)::int as n from ${table} where project_id = $1`, [projectId]))).n

export const DESIGN_TEXT = '# Payments\n\nCOPY-MARKER design text, with a link to [the API rules](../steering/api-rules.md).\n'

export interface Source {
  projectId: string
  key: string
  specId: string
  productIds: string[]
}

/** The project of the acceptance criterion, owned by A's owner, with an editor and a viewer (both organisation editors) and the view-only member. */
export async function aSource(): Promise<Source> {
  const key = nextKey()
  const made = await call(P.owner, 'POST', `${org()}/spec-projects`, { name: 'Template project', key, description: 'Our best project', visibility: 'private' })
  expect(made.status).toBe(201)
  const projectId = made.body.id as string
  for (const [who, role] of [['editor', 'editor'], ['viewer', 'viewer'], ['orgViewer', 'viewer']] as const) {
    expect((await call(P.owner, 'PUT', `${org()}/spec-projects/${projectId}/members/${P[who].userId}`, { role })).status).toBe(200)
  }
  // 12 documents: 4 product, 4 steering, 4 design (one of a category, one with an export path of its own), 2 features
  // and 5 skills of the team, made through the store (the route's 30 documents an hour a person would stop the tests)
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const productIds = await w.t.db.withOrg(
    A,
    async (tx) => {
      const ids: string[] = []
      for (const name of ['product', 'personas', 'glossary', 'roadmap']) ids.push((await createProjectDoc(tx, sctx, owner, projectId, { kind: 'product', name, title: `Product ${name}` })).id)
      for (const name of ['tech', 'structure', 'api-rules', 'testing']) await createProjectDoc(tx, sctx, owner, projectId, { kind: 'steering', name, title: `Steering ${name}` })
      const category = await createCategory(tx, sctx, owner, projectId, { name: 'Integrations', startingText: '## Systems' })
      await createProjectDoc(tx, sctx, owner, projectId, { kind: 'system_design', name: 'overview', title: 'Design overview', scope: 'overview' })
      await createProjectDoc(tx, sctx, owner, projectId, { kind: 'system_design', name: 'payments', title: 'Design payments', scope: 'service', exportPath: '.nexgile/steering/design/payments-service.md' })
      await createProjectDoc(tx, sctx, owner, projectId, { kind: 'system_design', name: 'ledger', title: 'Design ledger', scope: 'module' })
      await createProjectDoc(tx, sctx, owner, projectId, { kind: 'system_design', name: 'stripe', title: 'Design stripe', scope: 'category', categoryId: category.id })
      // DOC-1: two feature documents
      for (const name of ['checkout', 'refunds']) await createProjectDoc(tx, sctx, owner, projectId, { kind: 'feature', name, title: `Feature ${name}` })
      for (const name of ['write-api-errors', 'triage', 'review-checklist', 'house-style', 'ship-checklist']) {
        await createProjectDoc(tx, sctx, owner, projectId, { kind: 'skill', name, title: name, category: 'general', description: `Use when ${name}.` })
      }
      return ids
    },
    { userId: P.owner.userId },
  )
  const payments = await one<{ id: string }>(w.t.admin`select id from spec_documents where project_id = ${projectId} and name = 'payments'`)
  await w.t.admin`update spec_documents set markdown = ${DESIGN_TEXT}, markdown_sha256 = encode(sha256(convert_to(${DESIGN_TEXT}, 'UTF8')), 'hex'), size_bytes = octet_length(${DESIGN_TEXT}) where id = ${payments.id}`
  // the design writing rules get a house rule
  await w.t.admin`update spec_documents set markdown = markdown || ${'\nEvery design names its owner.\n'} where project_id = ${projectId} and skill_source = 'writing-rules/design'`
  // 2 automations, on
  for (const name of ['Morning refine', 'Weekly digest']) {
    const res = await call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/automations`, { name, trigger: { type: 'schedule', cron: '0 9 * * 1-5', timezone: 'UTC' }, action: { type: 'agent_job', kind: 'refine', target: 'steering-tech', instruction: 'Tighten the criteria' } })
    expect([name, res.status, res.body?.error?.code]).toEqual([name, 201, undefined])
  }
  // 8 labels, 3 phases (dated in 2025), statuses, settings, a template of its own
  for (let i = 1; i <= 8; i++) await w.t.admin`insert into work_item_labels (id, org_id, project_id, name, colour) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${`label-${i}`}, ${`#00000${i}`})`
  const phases: Array<[string, number, string | null, string | null]> = [
    ['Alpha', 0, '2025-03-01', '2025-03-31'],
    ['Beta', 1, '2025-04-01', '2025-05-15'],
    ['Later', 2, null, null],
  ]
  for (const [name, position, start, target] of phases) {
    await w.t.admin`insert into spec_project_phases (id, org_id, project_id, name, position, start_date, target_date) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${name}, ${position}, ${start}::date, ${target}::date)`
  }
  for (const [category, name, position, isDefault] of [['backlog', 'Ideas', 0, true], ['in_progress', 'Building', 1, false], ['done', 'Shipped', 2, false]] as const) {
    await w.t.admin`insert into spec_work_item_statuses (id, org_id, project_id, category, name, position, is_default) values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${category}, ${name}, ${position}, ${isDefault})`
  }
  await w.t.admin`update spec_projects set settings = '{"prSync": {"moveItems": false, "doneOnMerge": true, "commentOnPr": true}}', drift_checks = 'off', drift_comment = true where id = ${projectId}`
  expect((await call(P.owner, 'PUT', `${org()}/spec-projects/${projectId}/templates/spec-requirements`, { markdown: '# Our requirements\n\nOUR-TEMPLATE\n' })).status).toBe(200)
  // DSI-4: two terms of the project, one of them only proposed
  for (const body of [{ term: 'customer', meaning: 'Someone who buys.', allowed: ['buyer'], avoid: ['client'], exceptions: ['HTTP client'], codeName: 'Customer' }, { term: 'Auftrag', language: 'de', state: 'proposed', ownerUserId: P.viewer.userId }]) {
    expect((await call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/terms`, body)).status).toBe(201)
  }
  // never copied: a spec and its work item, a named version, a comment thread (and the members above)
  const spec = await call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name: 'Login flow', type: 'feature' })
  expect(spec.status).toBe(201)
  expect((await call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/work-items`, { title: 'Reset a password', specId: spec.body.id })).status).toBe(201)
  // the spec changes a feature (DOC-1's link, which goes with the spec)
  const checkout = await one<{ id: string }>(w.t.admin`select id from spec_documents where project_id = ${projectId} and kind = 'feature' and name = 'checkout'`)
  expect((await call(P.owner, 'PUT', `${org()}/specs/${spec.body.id}/features`, { documentIds: [checkout.id] })).status).toBe(200)
  expect((await call(P.owner, 'POST', `${org()}/documents/${productIds[0]}/versions`, { name: 'Before review' })).status).toBe(201)
  expect((await call(P.owner, 'POST', `${org()}/documents/${productIds[0]}/comment-threads`, { anchor: { type: 'document' }, body: 'Who signs this off?' })).status).toBe(201)
  // DOC-7: folders with a spec, documents and a folder in them; one document in none
  const documents = await w.t.admin`select id, name from spec_documents where project_id = ${projectId} and kind in ('product', 'steering', 'system_design')` as Array<{ id: string; name: string }>
  const document = (name: string) => ({ kind: 'document', id: documents.find((d) => d.name === name)!.id })
  const arranged = await call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/contents/arrange`, {
    to: null,
    folders: [
      { name: 'Foundations', description: 'What everything rests on.', parent: null, entries: [document('roadmap'), document('product'), document('tech')], specs: [] },
      { name: 'Shop', parent: null, entries: [{ kind: 'spec', id: spec.body.id }], specs: [] },
      { name: 'Money', parent: 1, entries: [document('payments')], specs: [] },
    ],
  })
  expect([arranged.status, arranged.body?.error]).toEqual([200, undefined])
  return { projectId, key, specId: spec.body.id, productIds }
}

export const copy = (source: Source, who: Person | null, parts: readonly string[] = PROJECT_COPY_PARTS, over: Record<string, unknown> = {}) =>
  call(who, 'POST', `${org()}/spec-projects/${source.projectId}/copy`, { name: 'From the template', key: nextKey(), description: 'A copy', visibility: 'organisation', parts, ...over })

export interface DocRow {
  kind: string
  name: string
  title: string
  markdown: string
  designScope: string | null
  category: string | null
  exportPath: string | null
  skillSource: string | null
  skillSourceVersion: number | null
}
/** What is in the folders of a project, as its index numbers it. */
export const contentsOf = (projectId: string): Promise<string[]> =>
  w.t.db.withOrg(A, async (tx) => arrangeContents(await readFolders(tx, projectId), (await readItems(tx, projectId)).filter((i) => i.live)).filter((r) => r.number !== '').map((r) => `${r.number} ${r.folder ? r.folder.name + (r.folder.description ? `: ${r.folder.description}` : '') : r.item!.title}`), { userId: P.owner.userId })
export const docsOf = async (projectId: string): Promise<DocRow[]> =>
  (await w.t.admin`
    select d.kind, d.name, d.title, d.markdown, d.design_scope as "designScope", c.name as category, d.export_path as "exportPath", d.skill_source as "skillSource", d.skill_source_version as "skillSourceVersion"
    from spec_documents d left join spec_design_categories c on c.id = d.design_category_id
    where d.project_id = ${projectId} and d.spec_id is null and d.deleted_at is null order by d.kind, d.name`) as DocRow[]

export interface FileRow {
  id: string
  name: string
  documentId: string
  objectId: string
  width: number
  wireframeId: string | null
  wireframeVersion: number | null
}
export const filesOf = async (projectId: string) =>
  ((await w.t.admin`
    select a.id, a.name, a.document_id as "documentId", a.object_id as "objectId", a.width, a.wireframe_id as "wireframeId", a.wireframe_version as "wireframeVersion"
    from spec_attachments a where a.project_id = ${projectId} order by a.name, a.document_id`) as FileRow[]).map((r) => ({ ...r }))
export const storedObjects = async () => (await one<{ n: number }>(w.t.admin`select count(*)::int as n from objects where org_id = ${A} and class = 'spec_attachment' and state = 'ready'`)).n
export const addressOf = (id: string) => `/api/v1/orgs/${A}/attachments/${id}`
export const documentOf = async (projectId: string, name: string) => (await one<{ id: string }>(w.t.admin`select id from spec_documents where project_id = ${projectId} and name = ${name} and deleted_at is null`)).id

/** A picture of the document `name`, as an upload leaves it. */
export async function picture(source: Source, name: string, file: string, width: number): Promise<string> {
  const id = Bun.randomUUIDv7()
  const documentId = await documentOf(source.projectId, name)
  const body = png(width, 40)
  await w.deps.objects.putFromServer({ orgId: A, class: 'spec_attachment', fileName: file, contentType: 'image/png', body, createdBy: P.owner.userId, ownerRef: `spec_attachment:${id}` }, (tx, object) =>
    addImportedImage(tx, w.deps.auditSink, { id, projectId: source.projectId, documentId, name: file, contentType: 'image/png', sizeBytes: body.byteLength, sha256: object.sha256!, objectId: object.id, width, height: 40 }, { userId: P.owner.userId, source: 'person' }),
  )
  return id
}
export const write = async (projectId: string, name: string, text: string) =>
  void (await w.t.admin`update spec_documents set markdown = ${text}, markdown_sha256 = encode(sha256(convert_to(${text}, 'UTF8')), 'hex'), size_bytes = octet_length(${text}) where project_id = ${projectId} and name = ${name}`)
