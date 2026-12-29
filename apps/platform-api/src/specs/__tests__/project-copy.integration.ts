/**
 * SPJ-1 on PostgreSQL: **Copy project**. A project with 12 documents (product, steering and design, a category and an
 * export path of its own among them), 2 feature documents, 5 skills of the team beside its writing rules (one edited),
 * 2 automations, 8 labels, 3 phases with dates, its own statuses, settings and templates, and what is never copied (a
 * spec with a work item and a feature it changes, a member, a named version, a comment thread): the copy holds exactly the parts asked for, automations off and
 * run as the person copying, phases moved to start today, and nothing else; the parts not chosen stay out; rights
 * (organisation viewers, people outside the project and another organisation, signed out); an automation that names
 * the old project is left out; a part that fails stops the copy and the record says so. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ProjectCopy, PROJECT_COPY_PARTS } from '@nexgile/platform-client'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { arrangeContents } from '@nexgile/spec-model/spec-contents'
import { ApiError } from '../../http/errors.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { automationsEnvOf } from '../../automations/routes.ts'
import { addImportedImage } from '../attachments.ts'
import { createCategory } from '../design-docs/categories.ts'
import { createProjectDoc } from '../project-docs.ts'
import { readFolders, readItems } from '../folders/store.ts'
import { copyProject } from '../project-copy.ts'
import { DEFAULT_SPECS_LIMITS, type SpecsContext } from '../store.ts'
import { png } from './attachment-fixtures.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'orgViewer' | 'stranger' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'cpy')
  A = c.orgA.id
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
}, 120_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

beforeEach(() => {
  // the copy route's own limit (10 an hour a person) unused at the start of every test
  w.clock.now += 3_601_000
})

let keys = 0
const nextKey = () => `CP${(++keys).toString(36).toUpperCase().padStart(3, '0')}`
const call = (who: Person | null, method: string, path: string, body?: unknown) => w.call(who, method, path, body)
const one = async <T = Record<string, unknown>>(q: Promise<unknown>): Promise<T> => ((await q) as T[])[0] as T
const count = async (table: string, projectId: string): Promise<number> =>
  (await one<{ n: number }>(w.t.admin.unsafe(`select count(*)::int as n from ${table} where project_id = $1`, [projectId]))).n

const DESIGN_TEXT = '# Payments\n\nCOPY-MARKER design text, with a link to [the API rules](../steering/api-rules.md).\n'

interface Source {
  projectId: string
  key: string
  specId: string
  productIds: string[]
}

/** The project of the acceptance criterion, owned by A's owner, with an editor and a viewer (both organisation editors) and the view-only member. */
async function aSource(): Promise<Source> {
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

const copy = (source: Source, who: Person | null, parts: readonly string[] = PROJECT_COPY_PARTS, over: Record<string, unknown> = {}) =>
  call(who, 'POST', `${org()}/spec-projects/${source.projectId}/copy`, { name: 'From the template', key: nextKey(), description: 'A copy', visibility: 'organisation', parts, ...over })

interface DocRow {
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
const contentsOf = (projectId: string): Promise<string[]> =>
  w.t.db.withOrg(A, async (tx) => arrangeContents(await readFolders(tx, projectId), (await readItems(tx, projectId)).filter((i) => i.live)).filter((r) => r.number !== '').map((r) => `${r.number} ${r.folder ? r.folder.name + (r.folder.description ? `: ${r.folder.description}` : '') : r.item!.title}`), { userId: P.owner.userId })
const docsOf = async (projectId: string): Promise<DocRow[]> =>
  (await w.t.admin`
    select d.kind, d.name, d.title, d.markdown, d.design_scope as "designScope", c.name as category, d.export_path as "exportPath", d.skill_source as "skillSource", d.skill_source_version as "skillSourceVersion"
    from spec_documents d left join spec_design_categories c on c.id = d.design_category_id
    where d.project_id = ${projectId} and d.spec_id is null and d.deleted_at is null order by d.kind, d.name`) as DocRow[]

describe('Copy project', () => {
  test('the acceptance case: 12 documents, 5 skills, 2 automations, 8 labels and 3 phases give exactly those, automations off; nothing else comes along', async () => {
    const source = await aSource()
    const before = await docsOf(source.projectId)
    const res = await copy(source, P.editor)
    expect([res.status, res.body?.error?.code]).toEqual([201, undefined])
    const { project, copy: record } = res.body as { project: { id: string; key: string; name: string; description: string; visibility: string; myRole: string }; copy: ProjectCopy }
    expect(ProjectCopy.parse(record)).toMatchObject({ sourceProjectId: source.projectId, projectId: project.id, status: 'done', parts: [...PROJECT_COPY_PARTS], done: [...PROJECT_COPY_PARTS], failedPart: null, error: null, createdBy: P.editor.userId })
    expect(record.counts).toEqual([
      { part: 'product', copied: 4, skipped: 0 },
      { part: 'steering', copied: 4, skipped: 0 },
      { part: 'design', copied: 4, skipped: 0 },
      { part: 'folders', copied: 3, skipped: 0 },
      { part: 'features', copied: 2, skipped: 0 },
      // the team's 5 and the built-in skills (the writing rules among them)
      { part: 'skills', copied: 5 + BUILTIN_SKILLS.length, skipped: 0 },
      { part: 'templates', copied: 1, skipped: 0 },
      { part: 'terms', copied: 2, skipped: 0 },
      { part: 'labels', copied: 8, skipped: 0 },
      { part: 'phases', copied: 3, skipped: 0 },
      { part: 'settings', copied: 4, skipped: 0 },
      { part: 'automations', copied: 2, skipped: 0 },
    ])
    expect(project).toMatchObject({ name: 'From the template', description: 'A copy', visibility: 'organisation', myRole: 'owner' })

    // the documents and skills: the same kinds, names, titles and texts; the design category and export path; the edited writing rules
    const copied = await docsOf(project.id)
    expect(copied).toEqual(before)
    expect(copied.filter((d) => ['product', 'steering', 'system_design'].includes(d.kind))).toHaveLength(12)
    expect(copied.filter((d) => d.kind === 'skill')).toHaveLength(5 + BUILTIN_SKILLS.length)
    expect(copied.filter((d) => d.kind === 'feature').map((d) => d.title)).toEqual(['Feature checkout', 'Feature refunds'])
    expect(copied.find((d) => d.name === 'payments')).toMatchObject({ markdown: DESIGN_TEXT, exportPath: '.nexgile/steering/design/payments-service.md', designScope: 'service' })
    expect(copied.find((d) => d.name === 'stripe')).toMatchObject({ designScope: 'category', category: 'Integrations' })
    expect(copied.find((d) => d.skillSource === 'writing-rules/design')!.markdown).toContain('Every design names its owner.')
    // the writing rules still refuse a delete in the copy
    const rules = await one<{ id: string }>(w.t.admin`select id from spec_documents where project_id = ${project.id} and skill_source = 'writing-rules/design'`)
    expect((await call(P.editor, 'DELETE', `${org()}/spec-projects/${project.id}/skills/${rules.id}`)).body.error.code).toBe('skill_protected')
    // one version each, "Copied from <KEY>" by the person; the named version and the comment stay behind
    const versions = (await w.t.admin`
      select v.kind, v.name, v.created_by as "createdBy", count(*)::int as n from spec_document_versions v
      where v.project_id = ${project.id} group by v.kind, v.name, v.created_by`) as Array<{ kind: string; name: string; createdBy: string; n: number }>
    expect(versions).toEqual([{ kind: 'import', name: `Copied from ${source.key}`, createdBy: P.editor.userId, n: 12 + 2 + 5 + BUILTIN_SKILLS.length }])
    // links and search work in the new project
    expect(await count('spec_document_links', project.id)).toBeGreaterThan(0)
    expect(await count('spec_search_chunks', project.id)).toBeGreaterThan(0)

    // automations: off, run as the person copying, the same trigger and action
    const autos = (await w.t.admin`select name, enabled, run_as_user_id as "runAs", pending_run_as_user_id as pending, trigger, action, next_run_at as "next" from automations where project_id = ${project.id} order by name`) as Array<Record<string, unknown>>
    expect(autos).toEqual([
      { name: 'Morning refine', enabled: false, runAs: P.editor.userId, pending: null, trigger: { type: 'schedule', cron: '0 9 * * 1-5', timezone: 'UTC' }, action: expect.objectContaining({ type: 'agent_job', kind: 'refine' }), next: null },
      { name: 'Weekly digest', enabled: false, runAs: P.editor.userId, pending: null, trigger: { type: 'schedule', cron: '0 9 * * 1-5', timezone: 'UTC' }, action: expect.objectContaining({ type: 'agent_job', kind: 'refine' }), next: null },
    ])
    // labels, phases moved so the first starts today (gaps kept), statuses, settings, templates
    expect(((await w.t.admin`select name, colour from work_item_labels where project_id = ${project.id} order by name`) as Array<{ name: string }>).map((l) => l.name)).toEqual(['label-1', 'label-2', 'label-3', 'label-4', 'label-5', 'label-6', 'label-7', 'label-8'])
    const today = new Date(w.clock.now).toISOString().slice(0, 10)
    const day = (offset: number) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10)
    expect((await w.t.admin`select name, position, start_date::text as start, target_date::text as target from spec_project_phases where project_id = ${project.id} order by position`) as unknown[]).toEqual([
      { name: 'Alpha', position: 0, start: today, target: day(30) },
      { name: 'Beta', position: 1, start: day(31), target: day(75) },
      { name: 'Later', position: 2, start: null, target: null },
    ])
    expect((await w.t.admin`select category, name, position, is_default as "isDefault" from spec_work_item_statuses where project_id = ${project.id} order by position`) as unknown[]).toEqual([
      { category: 'backlog', name: 'Ideas', position: 0, isDefault: true },
      { category: 'in_progress', name: 'Building', position: 1, isDefault: false },
      { category: 'done', name: 'Shipped', position: 2, isDefault: false },
    ])
    expect(await one<Record<string, unknown>>(w.t.admin`select settings, drift_checks as "driftChecks", drift_comment as "driftComment" from spec_projects where id = ${project.id}`)).toEqual({
      settings: { prSync: { moveItems: false, doneOnMerge: true, commentOnPr: true } },
      driftChecks: 'off',
      driftComment: true,
    })
    const templates = (await w.t.admin`select template_type as type, markdown from spec_templates where project_id = ${project.id}`) as Array<{ type: string; markdown: string }>
    expect(templates).toEqual((await w.t.admin`select template_type as type, markdown from spec_templates where project_id = ${source.projectId}`) as unknown as typeof templates)
    expect(templates.find((t) => t.type === 'spec-requirements')!.markdown).toContain('OUR-TEMPLATE')
    const termsOf = (id: string) => w.t.admin`select term, term_key, language, meaning, allowed, avoid, exceptions, code_name, state, source, revision from spec_terms where project_id = ${id} order by term_key` as Promise<Array<{ term: string }>>
    expect((await termsOf(project.id)).map((t) => t.term)).toEqual(['Auftrag', 'customer'])
    expect(await termsOf(project.id)).toEqual(await termsOf(source.projectId))
    // without the person to ask, who need not be in the copy (docs/specs/terms.md)
    const asked = async (id: string) => (await one<{ n: number }>(w.t.admin`select count(owner_user_id)::int as n from spec_terms where project_id = ${id}`)).n
    expect([await asked(source.projectId), await asked(project.id)]).toEqual([1, 0])

    // DOC-7: the folders in their order with the copied documents in them; the place of the spec stays behind with it
    expect(await contentsOf(project.id)).toEqual(['1 Foundations: What everything rests on.', '1.1 Product roadmap', '1.2 Product product', '1.3 Steering tech', '2 Shop', '2.1 Money', '2.1.1 Design payments'])
    expect(await contentsOf(source.projectId)).toEqual(['1 Foundations: What everything rests on.', '1.1 Product roadmap', '1.2 Product product', '1.3 Steering tech', '2 Shop', '2.1 Login flow', '2.2 Money', '2.2.1 Design payments'])

    // never copied: specs, work items, comments, members (only the person), repositories, feedback
    for (const table of ['specs', 'work_items', 'spec_comment_threads', 'spec_project_repositories', 'feedback_items', 'spec_suggestions', 'spec_attachments', 'knowledge_files', 'spec_feature_links']) {
      expect({ table, n: await count(table, project.id) }).toEqual({ table, n: 0 })
    }
    expect((await w.t.admin`select user_id as "userId", role from spec_project_members where project_id = ${project.id}`) as unknown[]).toEqual([{ userId: P.editor.userId, role: 'owner' }])
    // the copy's events: its creation and the copy, by the person; the old project is unchanged
    const verbs = ((await w.t.admin`select verb from spec_activity where project_id = ${project.id} order by id`) as Array<{ verb: string }>).map((r) => r.verb)
    expect(verbs.at(-1)).toBe('specs.project.copied')
    expect(verbs).not.toContain('specs.project_document.created')
    expect(await one<Record<string, unknown>>(w.t.admin`select actor_id as "actor", details from audit_events where action = 'specs.project.copied' and target_id = ${project.id}`)).toEqual({
      actor: P.editor.userId,
      details: { project_id: project.id, source_project_id: source.projectId, parts: [...PROJECT_COPY_PARTS], status: 'done' },
    })
    expect(await docsOf(source.projectId)).toEqual(before)
    expect(await count('automations', source.projectId)).toBe(2)

    // the record: read on the new project by its members; the old project was not made as a copy
    const read = await call(P.editor, 'GET', `${org()}/spec-projects/${project.id}/copy`)
    expect(read.status).toBe(200)
    expect(read.body).toEqual(record)
    expect((await call(P.editor, 'GET', `${org()}/spec-projects/${source.projectId}/copy`)).status).toBe(404)
    expect((await call(P.outsider, 'GET', `${org()}/spec-projects/${project.id}/copy`)).status).toBe(404)
  })

  test('only the parts chosen: labels alone give a project with the labels, the writing rules and the organisation templates, and nothing of the rest', async () => {
    const source = await aSource()
    const res = await copy(source, P.owner, ['labels'], { visibility: 'private', description: null })
    expect(res.status).toBe(201)
    const projectId = res.body.project.id as string
    expect(res.body.copy).toMatchObject({ parts: ['labels'], done: ['labels'], status: 'done', counts: [{ part: 'labels', copied: 8, skipped: 0 }] })
    expect(res.body.project).toMatchObject({ visibility: 'private', description: null })
    const docs = await docsOf(projectId)
    // the new project's own built-in skills (made with it), by name
    expect(docs.map((d) => [d.kind, d.skillSource])).toEqual([...BUILTIN_SKILLS].sort((a, b) => a.name.localeCompare(b.name)).map((s) => ['skill', s.source]))
    // the new project's own writing rules, not the old project's edited ones
    expect(docs.find((d) => d.skillSource === 'writing-rules/design')!.markdown).not.toContain('Every design names its owner.')
    for (const table of ['automations', 'spec_project_phases', 'spec_work_item_statuses', 'spec_design_categories']) expect({ table, n: await count(table, projectId) }).toEqual({ table, n: 0 })
    expect(await count('work_item_labels', projectId)).toBe(8)
    expect(((await w.t.admin`select markdown from spec_templates where project_id = ${projectId}`) as Array<{ markdown: string }>).some((t) => t.markdown.includes('OUR-TEMPLATE'))).toBe(false)
    expect(await one<Record<string, unknown>>(w.t.admin`select settings, drift_checks as "driftChecks" from spec_projects where id = ${projectId}`)).toEqual({ settings: { prSync: { moveItems: true, doneOnMerge: true, commentOnPr: false } }, driftChecks: 'linked_prs' })
  })

  test("DOC-3: a mention of a component names the copy's component when the design is copied, else the old project's", async () => {
    const source = await aSource()
    const orgSlug = (await one<{ slug: string }>(w.t.admin`select slug from organizations where id = ${A}`)).slug
    const href = (key: string) => `https://app.a.test/o/${orgSlug}/specs/${key}/design/components/Ledger`
    const text = (key: string) => `# Checkout\n\nIt books in [#Ledger](${href(key)}).\n`
    await w.t.admin`update spec_documents set markdown = ${text(source.key)}, markdown_sha256 = encode(sha256(convert_to(${text(source.key)}, 'UTF8')), 'hex'), size_bytes = octet_length(${text(source.key)}) where project_id = ${source.projectId} and kind = 'feature' and name = 'checkout'`
    const mentions = async (projectId: string) =>
      ((await w.t.admin`select target_ref as ref, href from spec_document_mentions where project_id = ${projectId} and target_kind = 'component'`) as Array<{ ref: string; href: string }>).map((m) => ({ ...m }))
    const both = await copy(source, P.editor, ['design', 'features'])
    expect(both.status).toBe(201)
    expect((await docsOf(both.body.project.id)).find((d) => d.name === 'checkout')!.markdown).toBe(text(both.body.project.key))
    expect(await mentions(both.body.project.id)).toEqual([{ ref: 'ledger', href: href(both.body.project.key) }])
    const alone = await copy(source, P.editor, ['features'])
    expect((await docsOf(alone.body.project.id)).find((d) => d.name === 'checkout')!.markdown).toBe(text(source.key))
    expect(await mentions(alone.body.project.id)).toEqual([])
  })

  test('QAL: a link with the whole address of a page leads to the copy when the page is copied, by the name it has now; everything else keeps its address', async () => {
    const source = await aSource()
    const orgSlug = (await one<{ slug: string }>(w.t.admin`select slug from organizations where id = ${A}`)).slug
    const at = (key: string, rest: string) => `https://app.a.test/o/${orgSlug}/specs/${key}/${rest}`
    // the project had another key, which a third project has now, and one that nobody has; the feature had another name
    const [taken, free] = [nextKey(), nextKey()]
    expect((await call(P.owner, 'POST', `${org()}/spec-projects`, { name: 'Another one', key: taken, visibility: 'private' })).status).toBe(201)
    await w.t.admin`update spec_projects set former_keys = ${`{${taken},${free}}`}::text[] where id = ${source.projectId}`
    await w.t.admin`update spec_documents set former_names = '{pay-out}' where project_id = ${source.projectId} and name = 'refunds'`
    const text = (to: string, from: string, refunds: string) =>
      [
        '# Vision',
        `[Checkout](${at(to, 'features/checkout#rules')}), [Refunds](${at(to, `features/${refunds}`)}), [the roadmap](${at(to, 'product/roadmap')}), [the rules](${at(to, 'product/api-rules')}), [Payments](${at(to, 'design/payments')})`,
        `| Where | What |\n| --- | --- |\n| [${at(to, 'features')}](${at(to, 'features')}) | all of them |`,
        `Stay: [a spec](${at(from, 's/login-flow/requirements')}), [an item](${at(from, `items/${from}-1`)}), [a comment](${at(from, 'features/checkout?thread=01a2273d-97a2-7000-9e62-000000000001')}), [none](${at(from, 'features/nobody')}), [another](${at(taken, 'features/checkout')}), \`[code](${at(from, 'features/checkout')})\``,
      ].join('\n\n') + '\n'
    const before = text(source.key, source.key, 'pay-out').replace(at(source.key, 'design/payments'), at(free, 'design/payments'))
    await w.t.admin`update spec_documents set markdown = ${before}, markdown_sha256 = encode(sha256(convert_to(${before}, 'UTF8')), 'hex'), size_bytes = octet_length(${before}) where project_id = ${source.projectId} and name = 'product'`
    // a template and the starting text of a category say where to look as well
    const hint = (key: string) => `Read [the rules](${at(key, 'product/api-rules')}) first.\n`
    expect((await call(P.owner, 'PUT', `${org()}/spec-projects/${source.projectId}/templates/spec-requirements`, { markdown: hint(source.key) })).status).toBe(200)
    await w.t.admin`update spec_design_categories set starting_text = ${hint(source.key)} where project_id = ${source.projectId}`

    const whole = (await copy(source, P.editor)).body as { project: { id: string; key: string } }
    const product = await one<{ markdown: string; ok: boolean; size: boolean }>(w.t.admin`
      select markdown, markdown_sha256 = encode(sha256(convert_to(markdown, 'UTF8')), 'hex') as ok, size_bytes = octet_length(markdown) as size from spec_documents where project_id = ${whole.project.id} and name = 'product'`)
    expect(product).toEqual({ markdown: text(whole.project.key, source.key, 'refunds'), ok: true, size: true })
    expect(await one<Record<string, unknown>>(w.t.admin`select markdown, markdown_sha256 = encode(sha256(convert_to(markdown, 'UTF8')), 'hex') as ok from spec_templates where project_id = ${whole.project.id} and template_type = 'spec-requirements'`)).toEqual({ markdown: hint(whole.project.key), ok: true })
    expect(await one<Record<string, unknown>>(w.t.admin`select starting_text as text from spec_design_categories where project_id = ${whole.project.id}`)).toEqual({ text: hint(whole.project.key) })
    expect((await docsOf(source.projectId)).find((d) => d.name === 'product')!.markdown).toBe(before)

    // only the product documents: the features and designs are not in this copy, so their links still lead to the old project
    const part = (await copy(source, P.editor, ['product'])).body as { project: { id: string; key: string } }
    const markdown = (await docsOf(part.project.id)).find((d) => d.name === 'product')!.markdown
    expect(markdown).toContain(at(part.project.key, 'product/roadmap'))
    for (const rest of ['features/checkout#rules', 'features/pay-out', 'product/api-rules', 'features']) expect(markdown).toContain(at(source.key, rest))
    expect(markdown).toContain(at(free, 'design/payments'))
  })

  test('QAL: every column of a project: how it works comes along with the settings, and only with them; what it is and what happened to it stays', async () => {
    const source = await aSource()
    /** A value that no new project has, for each column that is copied. */
    const COPIED = {
      settings: { prSync: { moveItems: false, doneOnMerge: false, commentOnPr: true }, runVideos: { days: 9 }, requests: { allowed: true, personId: null }, urgentFixes: { workingDays: 3 } },
      speaker_names: false,
      time_zone: 'Asia/Kolkata',
      places_word: 'Country',
      drift_checks: 'off',
      drift_conclusion_on_difference: 'failure',
      drift_comment: true,
      drift_fork_prs: true,
      drift_second_after_days: 5,
      drift_admins_after_days: 9,
      release_policy: { pendingSuggestions: 'stop', openPoints: 'stop', unapprovedPhases: 'warn' },
      scope_settings: { days: { S: 2, M: 5, L: 9 }, mustShare: 40 },
      standards_kinds: ['payments'],
      figma_ready_only: true,
      new_code_weekly: false,
      new_code_alert_files: 7,
      new_code_alert_days: 14,
    }
    const STAYS = {
      ...{ id: 'its own', org_id: 'the same', created_at: 'its own', updated_at: 'its own', created_by: 'whoever copies', drift_settings_updated_by: 'whoever copies' },
      ...{ key: 'asked for', name: 'asked for', description: 'asked for', visibility: 'asked for', former_keys: 'addresses of before lead to the old project', kind: 'the same, made with it' },
      ...{ next_item_number: 'no work items yet', archived_at: 'lives', agent_workspace_id: 'the agent gets a workspace of its own' },
      ...{ code_drift_offer_hidden_at: 'an offer of its own', new_code_summary_at: 'nothing was told yet' },
      ...{ private_of: 'private pages are not copied', private_to: 'the same', private_left_at: 'the same' },
    }
    const columns = ((await w.t.admin`select column_name as name from information_schema.columns where table_schema = 'public' and table_name = 'spec_projects'`) as Array<{ name: string }>).map((r) => r.name)
    // a new column: say here whether it is a setting that the copy gets (and copy it in copySettings), or why it stays behind
    expect(columns.sort()).toEqual([...Object.keys(COPIED), ...Object.keys(STAYS)].sort())
    await w.t.admin`
      update spec_projects p set (settings, speaker_names, time_zone, places_word, drift_checks, drift_conclusion_on_difference, drift_comment, drift_fork_prs, drift_second_after_days, drift_admins_after_days,
          release_policy, scope_settings, standards_kinds, figma_ready_only, new_code_weekly, new_code_alert_files, new_code_alert_days)
        = (select n.settings, n.speaker_names, n.time_zone, n.places_word, n.drift_checks, n.drift_conclusion_on_difference, n.drift_comment, n.drift_fork_prs, n.drift_second_after_days, n.drift_admins_after_days,
          n.release_policy, n.scope_settings, n.standards_kinds, n.figma_ready_only, n.new_code_weekly, n.new_code_alert_files, n.new_code_alert_days
          from jsonb_populate_record(null::spec_projects, ${COPIED}::jsonb) n) where p.id = ${source.projectId}`
    const read = async (id: string) => {
      const { row } = await one<{ row: Record<string, unknown> }>(w.t.admin`select to_jsonb(p) as row from spec_projects p where id = ${id}`)
      return Object.fromEntries(Object.keys(COPIED).map((k) => [k, row[k]]))
    }
    expect(await read(source.projectId)).toEqual(COPIED)
    const all = (await copy(source, P.editor)).body.project as { id: string }
    expect(await read(all.id)).toEqual(COPIED)
    // without the part it is as every new project
    const fresh = (await call(P.editor, 'POST', `${org()}/spec-projects`, { name: 'A new one', key: nextKey(), visibility: 'private' })).body as { id: string }
    const rest = (await copy(source, P.editor, PROJECT_COPY_PARTS.filter((p) => p !== 'settings'))).body.project as { id: string }
    expect(await read(rest.id)).toEqual(await read(fresh.id))
  })

  test('QAL: the person who answers requests of other projects comes along only when they may do it in the copy', async () => {
    const source = await aSource()
    const personIn = async (projectId: string) => (await one<{ requests: unknown }>(w.t.admin`select settings -> 'requests' as requests from spec_projects where id = ${projectId}`)).requests
    const set = (who: Person) => w.t.admin`update spec_projects set settings = settings || jsonb_build_object('requests', jsonb_build_object('allowed', true, 'personId', ${who.userId}::text)) where id = ${source.projectId}`
    await set(P.editor)
    const copied = async (who: Person, visibility: string) => personIn(((await copy(source, who, ['settings'], { visibility })).body.project as { id: string }).id)
    // an Editor of the old project is nobody in the copy, or reads it when the whole organisation does
    expect(await copied(P.owner, 'private')).toEqual({ allowed: true })
    expect(await copied(P.owner, 'organisation')).toEqual({ allowed: true })
    // whoever copies is its Owner, and an Owner of the organisation may write in every project
    expect(await copied(P.editor, 'private')).toEqual({ allowed: true, personId: P.editor.userId })
    await set(P.owner)
    expect(await copied(P.editor, 'private')).toEqual({ allowed: true, personId: P.owner.userId })
    // the old project keeps its own
    expect(await personIn(source.projectId)).toEqual({ allowed: true, personId: P.owner.userId })
  })

  describe('#1287: the files a copied document shows', () => {
    interface FileRow {
      id: string
      name: string
      documentId: string
      objectId: string
      width: number
      wireframeId: string | null
      wireframeVersion: number | null
    }
    const filesOf = async (projectId: string) =>
      ((await w.t.admin`
        select a.id, a.name, a.document_id as "documentId", a.object_id as "objectId", a.width, a.wireframe_id as "wireframeId", a.wireframe_version as "wireframeVersion"
        from spec_attachments a where a.project_id = ${projectId} order by a.name, a.document_id`) as FileRow[]).map((r) => ({ ...r }))
    const storedObjects = async () => (await one<{ n: number }>(w.t.admin`select count(*)::int as n from objects where org_id = ${A} and class = 'spec_attachment' and state = 'ready'`)).n
    const addressOf = (id: string) => `/api/v1/orgs/${A}/attachments/${id}`
    const documentOf = async (projectId: string, name: string) => (await one<{ id: string }>(w.t.admin`select id from spec_documents where project_id = ${projectId} and name = ${name} and deleted_at is null`)).id

    /** A picture of the document `name`, as an upload leaves it. */
    async function picture(source: Source, name: string, file: string, width: number): Promise<string> {
      const id = Bun.randomUUIDv7()
      const documentId = await documentOf(source.projectId, name)
      const body = png(width, 40)
      await w.deps.objects.putFromServer({ orgId: A, class: 'spec_attachment', fileName: file, contentType: 'image/png', body, createdBy: P.owner.userId, ownerRef: `spec_attachment:${id}` }, (tx, object) =>
        addImportedImage(tx, w.deps.auditSink, { id, projectId: source.projectId, documentId, name: file, contentType: 'image/png', sizeBytes: body.byteLength, sha256: object.sha256!, objectId: object.id, width, height: 40 }, { userId: P.owner.userId, source: 'person' }),
      )
      return id
    }
    const write = async (projectId: string, name: string, text: string) =>
      void (await w.t.admin`update spec_documents set markdown = ${text}, markdown_sha256 = encode(sha256(convert_to(${text}, 'UTF8')), 'hex'), size_bytes = octet_length(${text}) where project_id = ${projectId} and name = ${name}`)

    test('the copy has files of its own: whoever is in it reads them, also once the old project is gone; a file it does not show stays behind', async () => {
      const source = await aSource()
      const flow = await picture(source, 'payments', 'flow.png', 320)
      const map = await picture(source, 'checkout', 'map.png', 200)
      await picture(source, 'checkout', 'unused.png', 100)
      await w.t.admin`update spec_attachments set wireframe_id = ${Bun.randomUUIDv7()}, wireframe_version = 4 where id = ${map}`
      const gone = Bun.randomUUIDv7()
      // one picture twice in a text, and shown by a second document of another part; an address that names no file stays as it is
      await write(source.projectId, 'payments', `# Payments\n\n![Flow](${addressOf(flow)})\n\nAgain: ![Flow](${addressOf(flow)}) ![Gone](${addressOf(gone)})\n`)
      await write(source.projectId, 'checkout', `# Checkout\n\n![Map](${addressOf(map)}) ![Flow](${addressOf(flow)})\n`)
      const before = await storedObjects()

      const made = await copy(source, P.editor, ['design', 'features'], { visibility: 'private' })
      expect([made.status, made.body.copy?.status]).toEqual([201, 'done'])
      const copied = made.body.project.id as string
      const files = await filesOf(copied)
      const [payments, checkout] = [await documentOf(copied, 'payments'), await documentOf(copied, 'checkout')]
      expect(files.map((f) => [f.name, f.documentId, f.width]).sort()).toEqual([['flow.png', checkout, 320], ['flow.png', payments, 320], ['map.png', checkout, 200]].sort())
      const id = (name: string, documentId: string) => files.find((f) => f.name === name && f.documentId === documentId)!
      const docs = await docsOf(copied)
      expect(docs.find((d) => d.name === 'payments')!.markdown).toBe(`# Payments\n\n![Flow](${addressOf(id('flow.png', payments).id)})\n\nAgain: ![Flow](${addressOf(id('flow.png', payments).id)}) ![Gone](${addressOf(gone)})\n`)
      expect(docs.find((d) => d.name === 'checkout')!.markdown).toBe(`# Checkout\n\n![Map](${addressOf(id('map.png', checkout).id)}) ![Flow](${addressOf(id('flow.png', checkout).id)})\n`)
      // the version "Copied from" has the copy's addresses too
      expect(await one<{ same: boolean }>(w.t.admin`select (v.markdown = d.markdown) as same from spec_document_versions v join spec_documents d on d.id = v.document_id where v.document_id = ${payments}`)).toMatchObject({ same: true })
      // a wireframe is one of its own, with one version
      expect([id('map.png', checkout).wireframeId, id('map.png', checkout).wireframeVersion, id('flow.png', checkout).wireframeId]).toEqual([id('map.png', checkout).id, 1, null])
      // bytes of its own, not the old project's
      expect(await storedObjects()).toBe(before + 3)
      expect(new Set([...files, ...(await filesOf(source.projectId))].map((f) => f.objectId)).size).toBe(6)

      // the stranger never was in the old project: added to the copy, they read its picture and not the old one
      expect((await call(P.editor, 'PUT', `${org()}/spec-projects/${copied}/members/${P.stranger.userId}`, { role: 'viewer' })).status).toBe(200)
      const reads = async (file: string) => (await call(P.stranger, 'GET', `${org()}/attachments/${file}/info`)).status
      expect([await reads(id('flow.png', payments).id), await reads(flow)]).toEqual([200, 404])
      await w.t.admin`delete from spec_projects where id = ${source.projectId}`
      expect(await reads(id('flow.png', payments).id)).toBe(200)
      const stream = await w.deps.objects.read(A, id('flow.png', payments).objectId)
      expect(new Uint8Array(await new Response(stream).arrayBuffer()) as Uint8Array).toEqual(png(320, 40))
    })

    test('no room for the files: 402 before anything is made; without the part that has them the copy works', async () => {
      const source = await aSource()
      const flow = await picture(source, 'payments', 'flow.png', 320)
      await write(source.projectId, 'payments', `# Payments\n\n![Flow](${addressOf(flow)})\n`)
      const projects = async () => (await one<{ n: number }>(w.t.admin`select count(*)::int as n from spec_projects where org_id = ${A}`)).n
      const [before, stored] = [await projects(), await storedObjects()]
      const full = { ...w.deps.objects, assertRoom: async () => Promise.reject(new ApiError('quota_exceeded')) }
      const specs: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
      const env = { db: w.t.db, objects: full, specs, automations: { ...automationsEnvOf(w.deps), log: w.deps.logger }, log: w.deps.logger }
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const refused = copyProject(env, actor, A, source.projectId, { name: 'No room', key: nextKey(), visibility: 'private', parts: ['design', 'labels'] })
      await expect(refused).rejects.toMatchObject({ code: 'quota_exceeded' })
      expect([await projects(), await storedObjects()]).toEqual([before, stored])
      const made = await copyProject(env, actor, A, source.projectId, { name: 'Labels alone', key: nextKey(), visibility: 'private', parts: ['labels'] })
      expect(await count('work_item_labels', made.projectId)).toBe(8)
    })

    test('a part that fails leaves none of its files stored', async () => {
      const source = await aSource()
      const flow = await picture(source, 'payments', 'flow.png', 320)
      await write(source.projectId, 'payments', `# Payments\n\n![Flow](${addressOf(flow)})\n`)
      const stored = await storedObjects()
      // no document fits beside the built-in skills
      const specs: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxDocumentsPerProject: BUILTIN_SKILLS.length }, now: () => w.clock.now }
      const env = { db: w.t.db, objects: w.deps.objects, specs, automations: { ...automationsEnvOf(w.deps), log: w.deps.logger }, log: w.deps.logger }
      const made = await copyProject(env, { userId: P.owner.userId, source: 'person' as const }, A, source.projectId, { name: 'Too small again', key: nextKey(), visibility: 'private', parts: ['design'] })
      expect((await call(P.owner, 'GET', `${org()}/spec-projects/${made.projectId}/copy`)).body).toMatchObject({ status: 'failed', failedPart: 'design', error: 'limit_reached' })
      expect(await storedObjects()).toBe(stored)
      expect(await filesOf(made.projectId)).toEqual([])
    })
  })

  test('DOC-2.1: the features part keeps the feature tree: each copy under the copy of its parent, in the same order', async () => {
    const source = await aSource()
    const featureOf = async (projectId: string, name: string) => one<{ id: string }>(w.t.admin`select id from spec_documents where project_id = ${projectId} and kind = 'feature' and name = ${name} and deleted_at is null`)
    const [checkout, refunds] = [await featureOf(source.projectId, 'checkout'), await featureOf(source.projectId, 'refunds')]
    const owner = { userId: P.owner.userId, source: 'person' as const }
    const saved = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, owner, source.projectId, { kind: 'feature', name: 'saved-cards', title: 'Saved cards' }), { userId: P.owner.userId })
    // Refunds and Saved cards under Checkout, Saved cards first
    expect((await call(P.owner, 'PATCH', `${org()}/documents/${refunds.id}/position`, { parentId: checkout.id })).status).toBe(200)
    expect((await call(P.owner, 'PATCH', `${org()}/documents/${saved.id}/position`, { parentId: checkout.id, before: refunds.id })).status).toBe(200)
    const tree = async (projectId: string) => ((await call(P.owner, 'GET', `${org()}/spec-projects/${projectId}/features/tree`)).body.items as Array<{ name: string; level: number }>).map((f) => `${f.name}@${f.level}`)
    expect(await tree(source.projectId)).toEqual(['checkout@1', 'saved-cards@2', 'refunds@2'])
    const res = await copy(source, P.owner, ['features'])
    expect([res.status, res.body.copy?.counts]).toEqual([201, [{ part: 'features', copied: 3, skipped: 0 }]])
    const projectId = res.body.project.id as string
    expect(await tree(projectId)).toEqual(['checkout@1', 'saved-cards@2', 'refunds@2'])
    // the copies' parents are the copies, never the source's features
    const parents = (await w.t.admin`select c.name, p.project_id as "parentProject" from spec_documents c join spec_documents p on p.id = c.parent_id where c.project_id = ${projectId}`) as Array<{ name: string; parentProject: string }>
    expect(parents.map((r) => [r.name, r.parentProject === projectId]).sort()).toEqual([['refunds', true], ['saved-cards', true]])
    // and the copy's tree moves on its own
    const copyCheckout = await featureOf(projectId, 'checkout')
    const copyRefunds = await featureOf(projectId, 'refunds')
    expect((await call(P.owner, 'PATCH', `${org()}/documents/${copyRefunds.id}/position`, { parentId: null, before: copyCheckout.id })).status).toBe(200)
    expect(await tree(projectId)).toEqual(['refunds@1', 'checkout@1', 'saved-cards@2'])
    expect(await tree(source.projectId)).toEqual(['checkout@1', 'saved-cards@2', 'refunds@2'])
  })

  test('rights: any member of the project who may create projects copies it; an organisation viewer 403, someone outside the project or the organisation 404, signed out 401; nothing is made', async () => {
    const source = await aSource()
    const projects = async () => (await one<{ n: number }>(w.t.admin`select count(*)::int as n from spec_projects where org_id = ${A}`)).n
    const start = await projects()
    // the project's Viewer is an organisation editor: allowed
    const asViewer = await copy(source, P.viewer, ['product'])
    expect(asViewer.status).toBe(201)
    expect(asViewer.body.project.myRole).toBe('owner')
    expect(await projects()).toBe(start + 1)
    expect((await copy(source, P.orgViewer, ['product'])).body.error.code).toBe('forbidden')
    expect((await copy(source, P.orgViewer, ['product'])).status).toBe(403)
    expect((await copy(source, P.stranger, ['product'])).status).toBe(404)
    expect((await copy(source, P.outsider, ['product'])).status).toBe(404)
    expect((await copy(source, null, ['product'])).status).toBe(401)
    expect(await projects()).toBe(start + 1)
    // another organisation's project by its own organisation's path is not found either
    expect((await call(P.outsider, 'POST', `${org(c.orgB.id)}/spec-projects/${source.projectId}/copy`, { name: 'X', key: nextKey(), visibility: 'private', parts: ['product'] })).status).toBe(404)
  })

  test('the name, key and parts are checked as for a new project, and a refused copy leaves nothing behind', async () => {
    const source = await aSource()
    const copies = async () => (await one<{ n: number }>(w.t.admin`select count(*)::int as n from spec_project_copies where source_project_id = ${source.projectId}`)).n
    expect((await copy(source, P.owner, ['product'], { key: source.key })).body.error.code).toBe('key_taken')
    expect((await copy(source, P.owner, ['product'], { key: 'bad key' })).body.error.code).toBe('invalid_key')
    expect((await copy(source, P.owner, [])).status).toBe(400)
    expect((await copy(source, P.owner, ['product', 'product'])).status).toBe(400)
    expect((await copy(source, P.owner, ['specs'])).status).toBe(400)
    expect((await copy(source, P.owner, ['product'], { name: '' })).status).toBe(400)
    expect((await copy(source, P.owner, ['product'], { name: 'x'.repeat(121) })).status).toBe(400)
    expect(await copies()).toBe(0)
    // a name of emoji and another script is kept as typed
    const res = await copy(source, P.owner, ['product'], { name: '🚀 プロジェクト コピー' })
    expect(res.status).toBe(201)
    expect(res.body.project.name).toBe('🚀 プロジェクト コピー')
    // a deleted (archived) project is not found
    expect((await call(P.owner, 'DELETE', `${org()}/spec-projects/${source.projectId}`)).status).toBe(202)
    expect((await copy(source, P.owner, ['product'])).status).toBe(404)
  })

  test('an automation whose trigger names something of the old project is left out and counted; the others are copied, a Recommended one still its entry\'s', async () => {
    const source = await aSource()
    const res = await call(P.owner, 'POST', `${org()}/spec-projects/${source.projectId}/automations`, {
      name: 'New items of the login spec',
      trigger: { type: 'work_item_created', specId: source.specId },
      action: { type: 'agent_job', kind: 'refine', target: 'steering-tech', instruction: 'Tighten the criteria' },
    })
    expect([res.status, res.body?.error?.code]).toEqual([201, undefined])
    // one was added from the Recommended catalogue (AUTO-2.1): its copy stays the entry's, at the same version
    await w.t.admin`update automations set recommended_id = 'review-design', recommended_version = 2 where project_id = ${source.projectId} and name = 'Morning refine'`
    const copied = await copy(source, P.editor, ['automations'])
    expect(copied.status).toBe(201)
    expect(copied.body.copy).toMatchObject({ status: 'done', counts: [{ part: 'automations', copied: 2, skipped: 1 }] })
    const rows = (await w.t.admin`select name, recommended_id as "entryId", recommended_version as "version", enabled from automations where project_id = ${copied.body.project.id} order by name`) as Array<Record<string, unknown>>
    expect(rows).toEqual([
      { name: 'Morning refine', entryId: 'review-design', version: 2, enabled: false },
      { name: 'Weekly digest', entryId: null, version: null, enabled: false },
    ])
  })

  test('a part that fails stops the copy: the parts before it stay, the record says which part and why, the rest is not copied', async () => {
    const source = await aSource()
    // a documents limit the 4 product documents do not fit in (the new project holds its built-in skills)
    const specs: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxDocumentsPerProject: BUILTIN_SKILLS.length + 3 }, now: () => w.clock.now }
    const automations = { ...automationsEnvOf(w.deps), log: w.deps.logger }
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const made = await copyProject({ db: w.t.db, objects: w.deps.objects, specs, automations, log: w.deps.logger }, actor, A, source.projectId, { name: 'Too small', key: nextKey(), visibility: 'private', parts: ['labels', 'product', 'phases'] })
    const res = await call(P.owner, 'GET', `${org()}/spec-projects/${made.projectId}/copy`)
    expect(res.status).toBe(200)
    // the parts go in the list's order: product first, which fails; labels and phases are not reached
    expect(res.body).toMatchObject({ parts: ['product', 'labels', 'phases'], done: [], status: 'failed', failedPart: 'product', error: 'limit_reached', counts: [] })
    expect(await count('spec_documents', made.projectId)).toBe(BUILTIN_SKILLS.length)
    expect(await count('work_item_labels', made.projectId)).toBe(0)
    expect(await one<Record<string, unknown>>(w.t.admin`select details from audit_events where action = 'specs.project.copied' and target_id = ${made.projectId}`)).toEqual({
      details: { project_id: made.projectId, source_project_id: source.projectId, parts: [], status: 'failed' },
    })
  })
})
