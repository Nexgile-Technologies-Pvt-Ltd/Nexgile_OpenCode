/**
 * DOC-5 through HTTP on PostgreSQL: a project's document templates and the organisation's. The list and the built-in
 * text, save and reset with their rights (project admins and owners; organisation owners and admins for the
 * organisation's), another organisation, the size limit, the audit and activity rows (never the text), and the three
 * acceptance criteria: a saved requirements template is the next spec's text and not an existing spec's, Reset to
 * built-in gives the code's text back, and a project created after an organisation template copies it. The starter
 * product documents and system design documents start from their templates too. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { TemplateDetail, TemplateList, WORK_ITEM_LIMITS } from '@nexgile/platform-client'
import { newDesignDocMarkdown, starterProjectDoc } from '@nexgile/spec-model/project-docs'
import { buildStarterDocument } from '@nexgile/spec-model/starter-documents'
import { builtInTemplate, MAX_TEMPLATE_BYTES, renderTemplate, TEMPLATE_TYPES } from '@nexgile/spec-model/templates'
import { setFullDepth } from '../../../test/helpers/full-depth.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { createWorkItem } from '../work-items/service.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'orgAdmin' | 'orgEditor' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'tmpl')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.orgAdmin = c.members.A.admin
  P.orgEditor = c.members.A.editor
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'viewer'] as const) {
    P[who] = await w.signIn(`tmpl-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await w?.close()
})

// Spec creates are 30 an hour for each person: every test starts in a new hour
beforeEach(() => {
  w.clock.now += 3_601_000
})

let keys = 0
const nextKey = () => `TM${(++keys).toString(36).toUpperCase().padStart(3, '0')}`

/** A private project of A owned by `owner`, with a project admin, an editor and a viewer. */
async function aProject(): Promise<string> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Templates', key: nextKey(), description: 'DOC-5', visibility: 'private' })
      for (const who of ['admin', 'editor', 'viewer'] as const) await putMember(tx, sctx, owner, project.id, P[who].userId, who)
      return project.id
    },
    { userId: P.owner.userId },
  )
}

const templates = (projectId: string) => `${org()}/spec-projects/${projectId}/templates`
const orgTemplates = (orgId = A) => `${org(orgId)}/spec-templates`

async function newSpec(projectId: string, name: string, extra: Record<string, unknown> = {}): Promise<Record<string, string>> {
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name, type: 'feature', ...extra })
  expect(res.status).toBe(201)
  const rows = (await w.t.admin`select kind, markdown from spec_documents where spec_id = ${res.body.id}`) as Array<{ kind: string; markdown: string }>
  return Object.fromEntries(rows.map((r) => [r.kind, r.markdown]))
}

async function activity(projectId: string, verb: string) {
  return (await w.t.admin`select object_id as "objectId", actor_user_id as "actor", data from spec_activity where project_id = ${projectId} and verb = ${verb} order by id`) as Array<{
    objectId: string
    actor: string | null
    data: Record<string, unknown>
  }>
}

const REQUIREMENTS = '# Requirements: {{title}}\n\n## Overview\n\n{{description}}\n\n## Terminology\n\n## Requirements\n'

/** Two people who have the same template open save it one after the other, and in the same moment. */
async function twoAtOnce(who: Person, path: string) {
  const put = (markdown: string, updatedAt?: string | null) => w.call(who, 'PUT', path, { markdown, ...(updatedAt === undefined ? {} : { updatedAt }) })
  const start = (await w.call(who, 'GET', path)).body.updatedAt
  const first = await put('# First {{title}}\n', start)
  expect(first.status).toBe(200)
  expect(await put('# Second {{title}}\n', start)).toMatchObject({ status: 409, body: { error: { code: 'conflict', details: { reason: 'settings_changed', current: { updatedAt: first.body.updatedAt } } } } })
  expect((await w.call(who, 'GET', path)).body.markdown).toBe('# First {{title}}\n')
  expect((await put('# Second {{title}}\n', first.body.updatedAt)).status).toBe(200)
  // reset meanwhile: the text that was changed is gone
  expect((await w.call(who, 'DELETE', path)).status).toBe(204)
  expect((await put('# Third {{title}}\n', first.body.updatedAt)).status).toBe(409)
  // both start from the built-in text
  const both = await Promise.all(['A', 'B'].map((name) => put(`# ${name} {{title}}\n`, null)))
  expect(both.map((r) => r.status).sort()).toEqual([200, 409])
  // a program that does not say what it read replaces it, as before
  w.clock.now += 1_000
  const fourth = await put('# Fourth {{title}}\n')
  expect(fourth.status).toBe(200)
  // taken back by somebody who saw an older text: the new one stays, and they are told
  const back = (seen: string) => w.call(who, 'DELETE', `${path}?updatedAt=${encodeURIComponent(seen)}`)
  expect(await back(first.body.updatedAt)).toMatchObject({ status: 409, body: { error: { code: 'conflict', details: { reason: 'settings_changed', current: { updatedAt: fourth.body.updatedAt } } } } })
  expect((await w.call(who, 'GET', path)).body.markdown).toBe('# Fourth {{title}}\n')
  expect((await back('yesterday')).status).toBe(400)
  expect((await back(fourth.body.updatedAt)).status).toBe(204)
  // it is back already, whoever took it
  expect((await back(fourth.body.updatedAt)).status).toBe(204)
  expect((await w.call(who, 'DELETE', path)).status).toBe(204)
}

describe('a project\'s templates', () => {
  test('every type is listed in order, built-in until saved; each reads with its built-in text', async () => {
    const projectId = await aProject()
    const listed = () => w.call(P.viewer, 'GET', templates(projectId))
    // DPH-2: the page of a feature stands behind `specs.full_depth` (feature-template.integration.ts)
    await setFullDepth(w, false, A)
    expect((await listed()).body.items.map((t: { type: string }) => t.type)).toEqual(TEMPLATE_TYPES.filter((type) => type !== 'feature'))
    await setFullDepth(w, true, A)
    const list = await listed()
    expect(list.status).toBe(200)
    expect(TemplateList.safeParse(list.body).success).toBe(true)
    expect(list.body.items.map((t: { type: string }) => t.type)).toEqual([...TEMPLATE_TYPES])
    expect(list.body.items.every((t: { customised: boolean; updatedAt: unknown }) => !t.customised && t.updatedAt === null)).toBe(true)
    for (const type of ['spec-requirements', 'product-measures', 'system-design-service', 'work-item'] as const) {
      const one = await w.call(P.viewer, 'GET', `${templates(projectId)}/${type}`)
      expect(one.status).toBe(200)
      expect(TemplateDetail.safeParse(one.body).success).toBe(true)
      expect(one.body).toMatchObject({ type, customised: false, markdown: builtInTemplate(type), builtIn: builtInTemplate(type) })
    }
    expect((await w.call(P.viewer, 'GET', `${templates(projectId)}/nothing`)).status).toBe(400)
  })

  test('saving the requirements template changes the next spec, not an existing one (criterion 1)', async () => {
    const projectId = await aProject()
    const before = await newSpec(projectId, 'Before template', { description: 'Made first.' })
    expect(before.requirements).toBe(buildStarterDocument('requirements', 'Before template', 'Made first.'))

    const saved = await w.call(P.admin, 'PUT', `${templates(projectId)}/spec-requirements`, { markdown: REQUIREMENTS })
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({ type: 'spec-requirements', group: 'spec', customised: true, markdown: REQUIREMENTS, builtIn: builtInTemplate('spec-requirements'), updatedBy: P.admin.userId })

    const after = await newSpec(projectId, 'Checkout', { description: '  Pay in one step. ' })
    expect(after.requirements).toBe('# Requirements: Checkout\n\n## Overview\n\nPay in one step.\n\n## Terminology\n\n## Requirements\n')
    // the other documents keep the built-in text, and the existing spec is unchanged
    expect(after.design).toBe(buildStarterDocument('design', 'Checkout', undefined))
    expect(after.tasks).toBe(buildStarterDocument('tasks', 'Checkout', undefined))
    const old = (await w.t.admin`select d.markdown from spec_documents d join specs s on s.id = d.spec_id where s.title = 'Before template' and d.project_id = ${projectId} and d.kind = 'requirements'`) as Array<{ markdown: string }>
    expect(old[0]!.markdown).toBe(before.requirements)

    // the list says so; a design level's template is its own type
    const list = await w.call(P.viewer, 'GET', templates(projectId))
    expect(list.body.items.filter((t: { customised: boolean }) => t.customised).map((t: { type: string }) => t.type)).toEqual(['spec-requirements'])
    await w.call(P.admin, 'PUT', `${templates(projectId)}/spec-design-low-level`, { markdown: '# LLD {{title}}\n' })
    const designFirst = await newSpec(projectId, 'Ledger', { flow: 'design-first', designLevel: 'low-level' })
    expect(designFirst.design).toBe('# LLD Ledger\n')
    const bugfix = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name: 'Crash', type: 'bugfix' })
    const bugDocs = (await w.t.admin`select kind, markdown from spec_documents where spec_id = ${bugfix.body.id} order by kind`) as Array<{ kind: string; markdown: string }>
    expect(bugDocs.find((d) => d.kind === 'design')!.markdown).toBe(buildStarterDocument('design', 'Crash', undefined, 'bugfix'))

    // ids, the type and the size only, never the text
    const updated = await activity(projectId, 'specs.template.updated')
    expect(updated[0]).toMatchObject({ actor: P.admin.userId, data: { project_id: projectId, template_type: 'spec-requirements', size_bytes: Buffer.byteLength(REQUIREMENTS) } })
    expect(JSON.stringify(updated)).not.toContain('Terminology')
    const audit = (await w.t.admin`select action, details from audit_events where org_id = ${A} and action = 'specs.template.updated' and details->>'project_id' = ${projectId}`) as Array<{ details: Record<string, unknown> }>
    expect(audit).toHaveLength(2)
    expect(JSON.stringify(audit)).not.toContain('Terminology')
  })

  test('Reset to built-in gives the code\'s text back (criterion 2)', async () => {
    const projectId = await aProject()
    await w.call(P.admin, 'PUT', `${templates(projectId)}/spec-requirements`, { markdown: REQUIREMENTS })
    const reset = await w.call(P.owner, 'DELETE', `${templates(projectId)}/spec-requirements`)
    expect(reset.status).toBe(204)
    const one = await w.call(P.viewer, 'GET', `${templates(projectId)}/spec-requirements`)
    expect(one.body).toMatchObject({ customised: false, markdown: builtInTemplate('spec-requirements'), updatedAt: null, updatedBy: null })
    const spec = await newSpec(projectId, 'After reset')
    expect(spec.requirements).toBe(buildStarterDocument('requirements', 'After reset', undefined))
    // a second reset changes nothing and records nothing
    expect((await w.call(P.owner, 'DELETE', `${templates(projectId)}/spec-requirements`)).status).toBe(204)
    expect(await activity(projectId, 'specs.template.reset')).toHaveLength(1)
  })

  test('starter product documents and system design documents start from their templates', async () => {
    const projectId = await aProject()
    await w.call(P.admin, 'PUT', `${templates(projectId)}/product-measures`, { markdown: '---\ninclusion: manual\n---\n\n# {{title}}\n\n| KPI | Target |\n| --- | --- |\n' })
    await w.call(P.admin, 'PUT', `${templates(projectId)}/system-design-service`, { markdown: '# Service: {{title}}\n\n## Owner\n' })
    expect((await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/documents/starter-set`)).status).toBe(200)
    const rows = (await w.t.admin`select name, markdown from spec_documents where project_id = ${projectId} and spec_id is null`) as Array<{ name: string; markdown: string }>
    expect(rows.find((r) => r.name === 'measures')!.markdown).toBe('---\ninclusion: manual\n---\n\n# Measures of success\n\n| KPI | Target |\n| --- | --- |\n')
    expect(rows.find((r) => r.name === 'users')!.markdown).toBe(starterProjectDoc('users')!.markdown)
    const service = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'system_design', name: 'billing', title: 'Billing', scope: 'service' })
    expect(service.status).toBe(201)
    const module = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'system_design', name: 'ledger', title: 'Ledger', scope: 'module' })
    const designRows = (await w.t.admin`select name, markdown from spec_documents where id = any(${`{${service.body.id},${module.body.id}}`}::uuid[])`) as Array<{ name: string; markdown: string }>
    expect(designRows.find((r) => r.name === 'billing')!.markdown).toBe('# Service: Billing\n\n## Owner\n')
    expect(designRows.find((r) => r.name === 'ledger')!.markdown).toBe(newDesignDocMarkdown('module', 'Ledger'))
  })

  test('only project admins and owners change templates; everyone in the project reads them; another organisation gets 404', async () => {
    const projectId = await aProject()
    const put = (who: Person) => w.call(who, 'PUT', `${templates(projectId)}/work-item`, { markdown: '## Context\n' })
    expect((await put(P.editor)).status).toBe(403)
    expect((await put(P.viewer)).status).toBe(403)
    expect((await w.call(P.editor, 'DELETE', `${templates(projectId)}/work-item`)).status).toBe(403)
    expect((await put(P.admin)).status).toBe(200)
    expect((await put(P.owner)).status).toBe(200)
    // an organisation admin acts as the project's admin
    expect((await put(P.orgAdmin)).status).toBe(200)
    // an organisation editor who is not in the private project does not see it
    expect((await w.call(P.orgEditor, 'GET', templates(projectId))).status).toBe(404)
    expect((await w.call(P.viewer, 'GET', `${templates(projectId)}/work-item`)).body.markdown).toBe('## Context\n')
    // another organisation, with A's ids under its own or A's organisation
    expect((await w.call(P.outsider, 'GET', templates(projectId))).status).toBe(404)
    expect((await w.call(P.outsider, 'PUT', `${templates(projectId)}/work-item`, { markdown: 'x' })).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', `${org(c.orgB.id)}/spec-projects/${projectId}/templates`)).status).toBe(404)
  })

  test('two people at once: the second one is told, and no text is lost (#1148)', async () => {
    await twoAtOnce(P.admin, `${templates(await aProject())}/spec-design-low-level`)
  })

  test('a template holds at most 256 KB', async () => {
    const projectId = await aProject()
    const fits = 'a'.repeat(MAX_TEMPLATE_BYTES - 2) + 'é'
    expect((await w.call(P.admin, 'PUT', `${templates(projectId)}/spec-tasks`, { markdown: fits })).status).toBe(200)
    const over = await w.call(P.admin, 'PUT', `${templates(projectId)}/spec-tasks`, { markdown: 'a'.repeat(MAX_TEMPLATE_BYTES - 1) + 'é' })
    expect(over.status).toBe(422)
    expect(over.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'template_bytes', max: MAX_TEMPLATE_BYTES } })
    // an empty template is allowed (a document that starts empty)
    expect((await w.call(P.admin, 'PUT', `${templates(projectId)}/spec-tasks`, { markdown: '' })).body).toMatchObject({ customised: true, markdown: '' })
    expect((await newSpec(projectId, 'Empty tasks')).tasks).toBe('')
  })

  test('a document a template would make over its limit is refused before it is built, and nothing is created', async () => {
    const projectId = await aProject()
    // 17,476 description placeholders and a 100-character description: about 1.7 MB, past a spec document's 512 KB
    const manyDescriptions = '{{description}}'.repeat(Math.floor(MAX_TEMPLATE_BYTES / 15))
    expect((await w.call(P.admin, 'PUT', `${templates(projectId)}/spec-requirements`, { markdown: manyDescriptions })).status).toBe(200)
    const spec = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/specs`, { name: 'Too big', type: 'feature', description: 'd'.repeat(100) })
    expect(spec.status).toBe(422)
    expect(spec.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'document_bytes' } })
    expect(await w.t.admin`select id from specs where project_id = ${projectId}`).toHaveLength(0)
    // without a description the same template makes an empty document, which fits
    expect((await newSpec(projectId, 'No description')).requirements).toBe('')

    // 29,127 title placeholders and a 20-character title: about 570 KB, past a design document's 256 KB
    const manyTitles = '{{title}}'.repeat(Math.floor(MAX_TEMPLATE_BYTES / 9))
    expect((await w.call(P.admin, 'PUT', `${templates(projectId)}/system-design-module`, { markdown: manyTitles })).status).toBe(200)
    const design = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'system_design', name: 'ledger', title: 'L'.repeat(20), scope: 'module' })
    expect(design.status).toBe(422)
    expect(design.body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'document_bytes' } })
    expect(await w.t.admin`select id from spec_documents where project_id = ${projectId} and spec_id is null and skill_source is null`).toHaveLength(0)
    // a short title fits (29,127 × 'Ab' is 58 KB)
    const fits = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'system_design', name: 'ledger', title: 'Ab', scope: 'module' })
    expect(fits.status).toBe(201)
    expect(((await w.t.admin`select markdown from spec_documents where id = ${fits.body.id}`) as Array<{ markdown: string }>)[0]!.markdown).toBe('Ab'.repeat(Math.floor(MAX_TEMPLATE_BYTES / 9)))
  })
})

describe('a work item template', () => {
  test('an item made without a purpose starts from it; one with a purpose, or made from a task line, does not', async () => {
    const projectId = await aProject()
    const items = `${org()}/spec-projects/${projectId}/work-items`
    // without a template an item starts empty, as before
    const plain = await w.call(P.editor, 'POST', items, { title: 'Plain' })
    expect(plain.status).toBe(201)
    expect(plain.body.description.purpose).toBe('')
    expect((await w.call(P.admin, 'PUT', `${templates(projectId)}/work-item`, { markdown: '## Why {{title}}\n\n## Notes\n' })).status).toBe(200)
    const made = await w.call(P.editor, 'POST', items, { title: 'Export CSV' })
    expect(made.body.description).toEqual({ purpose: '## Why Export CSV\n\n## Notes\n', acceptance: [], outOfScope: '' })
    const own = await w.call(P.editor, 'POST', items, { title: 'Own', description: { purpose: 'Mine.', acceptance: [], outOfScope: '' } })
    expect(own.body.description.purpose).toBe('Mine.')
    const emptyOwn = await w.call(P.editor, 'POST', items, { title: 'Empty on purpose', description: { purpose: '', acceptance: [], outOfScope: '' } })
    expect(emptyOwn.body.description.purpose).toBe('')

    // an item made from a spec's task line (generation passes the line) keeps the task's own text
    const owner = { userId: P.owner.userId, source: 'person' as const }
    const fromLine = await w.t.db.withOrg(
      A,
      async (tx) => {
        const { spec, documents } = await createSpec(tx, sctx, owner, projectId, { name: 'Lines', type: 'feature' })
        const tasksDoc = documents.find((d) => d.kind === 'tasks')!
        return createWorkItem(tx, { audit: sctx.audit, now: sctx.now }, owner, projectId, { title: 'Build the export', specId: spec.id }, { taskRef: { specId: spec.id, documentId: tasksDoc.id, taskId: '1', mark: ' ' }, pendingLink: true, source: 'tasks_md' })
      },
      { userId: P.owner.userId },
    )
    expect(fromLine.purpose).toBe('')

    // a work item template holds at most a description section's 16 KB
    const over = await w.call(P.admin, 'PUT', `${templates(projectId)}/work-item`, { markdown: 'a'.repeat(WORK_ITEM_LIMITS.sectionBytes + 1) })
    expect(over.status).toBe(422)
    expect(over.body.error.details).toEqual({ limit: 'template_bytes', max: WORK_ITEM_LIMITS.sectionBytes })
    // a template that would overflow once the title is in is left out rather than refused
    expect((await w.call(P.admin, 'PUT', `${templates(projectId)}/work-item`, { markdown: '{{title}}' + 'a'.repeat(WORK_ITEM_LIMITS.sectionBytes - 9) })).status).toBe(200)
    const long = await w.call(P.editor, 'POST', items, { title: 'A long title' })
    expect(long.status).toBe(201)
    expect(long.body.description.purpose).toBe('')
  })
})

describe('organisation templates', () => {
  test('a project created afterwards copies them; one created before does not (criterion 3)', async () => {
    const before = await aProject()
    const saved = await w.call(P.orgAdmin, 'PUT', `${orgTemplates()}/spec-requirements`, { markdown: REQUIREMENTS })
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({ type: 'spec-requirements', customised: true, markdown: REQUIREMENTS })
    expect((await w.call(P.owner, 'PUT', `${orgTemplates()}/work-item`, { markdown: '## Acceptance criteria\n\n- [ ] \n' })).status).toBe(200)
    const list = await w.call(P.orgEditor, 'GET', orgTemplates())
    expect(list.status).toBe(200)
    expect(list.body.items.filter((t: { customised: boolean }) => t.customised).map((t: { type: string }) => t.type)).toEqual(['spec-requirements', 'work-item'])

    const after = await aProject()
    const copied = await w.call(P.viewer, 'GET', templates(after))
    expect(copied.body.items.filter((t: { customised: boolean }) => t.customised).map((t: { type: string }) => t.type)).toEqual(['spec-requirements', 'work-item'])
    expect((await w.call(P.viewer, 'GET', `${templates(after)}/work-item`)).body.markdown).toBe('## Acceptance criteria\n\n- [ ] \n')
    expect((await newSpec(after, 'Copied')).requirements).toBe(renderTemplate(REQUIREMENTS, { title: 'Copied' }))
    expect((await activity(after, 'specs.template.copied'))[0]).toMatchObject({ data: { project_id: after, count: 2 } })
    // the project made before keeps the built-in text
    expect((await w.call(P.viewer, 'GET', templates(before))).body.items.some((t: { customised: boolean }) => t.customised)).toBe(false)
    expect((await newSpec(before, 'Not copied')).requirements).toBe(buildStarterDocument('requirements', 'Not copied', undefined))

    // resetting the organisation's leaves the project's copy; the copy is the project's own to change
    expect((await w.call(P.orgAdmin, 'DELETE', `${orgTemplates()}/spec-requirements`)).status).toBe(204)
    expect((await w.call(P.viewer, 'GET', `${templates(after)}/spec-requirements`)).body.markdown).toBe(REQUIREMENTS)
    expect((await w.call(P.orgEditor, 'GET', `${orgTemplates()}/spec-requirements`)).body).toMatchObject({ customised: false, markdown: builtInTemplate('spec-requirements') })
    const audits = (await w.t.admin`select action, details from audit_events where org_id = ${A} and action like 'specs.org_template.%' order by occurred_at`) as Array<{ action: string; details: Record<string, unknown> }>
    expect(audits.map((a) => a.action)).toEqual(['specs.org_template.updated', 'specs.org_template.updated', 'specs.org_template.reset'])
    expect(audits[0]!.details).toEqual({ template_type: 'spec-requirements', size_bytes: Buffer.byteLength(REQUIREMENTS) })
    // tidy up for the other tests: the organisation's work item template
    await w.call(P.owner, 'DELETE', `${orgTemplates()}/work-item`)
  })

  test('two people at once: the second one is told, and no text is lost (#1148)', async () => {
    await twoAtOnce(P.owner, `${orgTemplates()}/spec-design-low-level`)
  })

  test('only organisation owners and admins change them; another organisation gets 404', async () => {
    const put = (who: Person, orgId = A) => w.call(who, 'PUT', `${orgTemplates(orgId)}/spec-tasks`, { markdown: '# {{title}}\n' })
    expect((await put(P.orgEditor)).status).toBe(403)
    expect((await put(c.members.A.viewer)).status).toBe(403)
    expect((await w.call(P.orgEditor, 'DELETE', `${orgTemplates()}/spec-tasks`)).status).toBe(403)
    expect((await put(P.outsider)).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', orgTemplates())).status).toBe(404)
    // B's own organisation templates are B's: A's are not among them
    expect((await put(P.outsider, c.orgB.id)).status).toBe(200)
    expect((await w.call(P.orgEditor, 'GET', `${orgTemplates()}/spec-tasks`)).body.customised).toBe(false)
    const rows = (await w.t.admin`select org_id as "orgId" from spec_templates where project_id is null and template_type = 'spec-tasks'`) as Array<{ orgId: string }>
    expect(rows.map((r) => r.orgId)).toEqual([c.orgB.id])
    await w.call(P.outsider, 'DELETE', `${orgTemplates(c.orgB.id)}/spec-tasks`)
  })
})
