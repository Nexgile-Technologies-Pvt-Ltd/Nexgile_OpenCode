/**
 * SSK-1 steps 1 and 3 through HTTP on PostgreSQL: project skills of the Specs agent. Create (new and uploaded), list,
 * rename and delete per project role, a name unique among the project's skills only, the 200-skill and 256 KB limits,
 * the front matter of an upload, versions and events, search, and another organisation. Run by `bun run
 * test:platform` with TEST_DATABASE_URL.
 *
 * The permission matrix of `specs.skills.list` and `specs.skills.delete` is in api.integration.ts (its MATRIX).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ProjectDocumentSummary, SkillList, type SkillSummary } from '@nexgile/platform-client'
import { MAX_SKILL_BYTES, MAX_SKILLS_PER_PROJECT, newSkillMarkdown, readSkillFrontMatter } from '@nexgile/spec-model/skills'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { materializeInTx } from '../collab/materialize.ts'
import { createProjectDoc } from '../project-docs.ts'
import { indexDocument } from '../search/indexer.ts'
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
  c = await twoOrgs(w, 'pskl')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`pskl-${who}-${Date.now().toString(36)}@a.test`)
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
const nextKey = () => `SK${(++keys).toString(36).toUpperCase().padStart(3, '0')}`

/** A private project of A owned by `owner`, with an admin, an editor, a commenter and a viewer. */
async function aProject(): Promise<string> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Skills', key: nextKey(), description: 'SSK-1', visibility: 'private' })
      for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner, project.id, P[who].userId, who)
      return project.id
    },
    { userId: P.owner.userId },
  )
}

const docs = (projectId: string) => `${org()}/spec-projects/${projectId}/documents`
const skills = (projectId: string) => `${org()}/spec-projects/${projectId}/skills`
const doc = (documentId: string) => `${org()}/documents/${documentId}`
const create = (who: Person | null, projectId: string, body: Record<string, unknown>) => w.call(who, 'POST', docs(projectId), { kind: 'skill', ...body })
const deleteSkill = (who: Person | null, projectId: string, documentId: string) => w.call(who, 'DELETE', `${skills(projectId)}/${documentId}`)
/** The team's own skills of a list, without the built-in skills every project has (SSK-2's writing rules, SSK-3's catalogue). */
const own = (items: SkillSummary[]) => items.filter((s) => s.source === null)

/** The project's documents, apart from the writing-rules skills every project has (SSK-2, writing-rules.integration.ts). */
async function rowsOf(projectId: string) {
  return (await w.t.admin`
    select id, kind, name, title, markdown, size_bytes as "sizeBytes", deleted_at as "deletedAt" from spec_documents
    where project_id = ${projectId} and spec_id is null and skill_source is null order by kind, name`) as Array<{ id: string; kind: string; name: string; title: string; markdown: string; sizeBytes: number; deletedAt: Date | null }>
}

async function activity(projectId: string, verb: string) {
  return (await w.t.admin`select object_id as "objectId", actor_user_id as "actor", data from spec_activity where project_id = ${projectId} and verb = ${verb} order by id`) as Array<{
    objectId: string
    actor: string | null
    data: Record<string, unknown>
  }>
}

describe('create', () => {
  test('an Editor creates "Write API errors" in Design: 201, its starter text and front matter, one version, an event without its words', async () => {
    const projectId = await aProject()
    const out = await create(P.editor, projectId, { name: 'write-api-errors', title: 'Write API errors', description: 'How we word API errors.', category: 'design' })
    expect(out.status).toBe(201)
    expect(ProjectDocumentSummary.safeParse(out.body).success).toBe(true)
    expect(out.body).toMatchObject({ projectId, kind: 'skill', name: 'write-api-errors', title: 'Write API errors', revision: 1, lock: 'none', design: null })
    const [row] = await rowsOf(projectId)
    expect(row!.markdown).toBe(newSkillMarkdown({ name: 'write-api-errors', description: 'How we word API errors.', category: 'design' }, 'Write API errors'))
    const versions = await w.t.admin`select kind, markdown from spec_document_versions where document_id = ${out.body.id}`
    expect(versions).toEqual([{ kind: 'auto', markdown: row!.markdown }])
    const [event] = await activity(projectId, 'specs.project_document.created')
    expect(event!.data).toEqual({ project_id: projectId, kind: 'skill', from_template: false, size_bytes: row!.sizeBytes, uploaded: false })
    expect(JSON.stringify(event)).not.toMatch(/API errors|write-api-errors/)
    const [audit] = (await w.t.admin`select outcome, details from audit_events where org_id = ${A} and action = 'specs.project_document.created' and target_id = ${out.body.id}`) as Array<{ outcome: string; details: Record<string, unknown> }>
    expect(audit).toEqual({ outcome: 'success', details: event!.data })
  })

  test('the list: by category in the tab order, then title, with front matter fields and issues, never the text; the project documents list keeps them out', async () => {
    const projectId = await aProject()
    for (const [name, title, category, description] of [
      ['triage', 'Triage feedback', 'feedback', 'Sort feedback'],
      ['review-b', 'Review B', 'requirements', 'B'],
      ['review-a', 'Review A', 'requirements', 'A'],
      ['house-style', 'House style', 'general', undefined],
    ] as const) {
      expect((await create(P.editor, projectId, { name, title, category, ...(description ? { description } : {}) })).status).toBe(201)
    }
    const list = await w.call(P.viewer, 'GET', skills(projectId))
    expect(list.status).toBe(200)
    expect(SkillList.safeParse(list.body).success).toBe(true)
    expect(own(list.body.items).map((s: { name: string; category: string; issues: string[] }) => [s.name, s.category, s.issues])).toEqual([
      ['house-style', 'general', ['description_required']],
      ['review-a', 'requirements', []],
      ['review-b', 'requirements', []],
      ['triage', 'feedback', []],
    ])
    expect(list.text).not.toContain('## Instructions')
    // SPC-08's list: product and steering documents by default, skills when asked for
    expect((await w.call(P.viewer, 'GET', docs(projectId))).body.items).toEqual([])
    expect((await w.call(P.viewer, 'GET', `${docs(projectId)}?kind=skill`)).body.items.map((d: { name: string }) => d.name)).toEqual([
      'agent-operating-guide',
      // SYNC-3's design skill
      'check-design-references',
      'decision-log',
      // UX-3's design system skill
      'design-system',
      'design-writing-rules',
      'detect-code-drift',
      'draft-test-cases',
      // WI-1's and WI-2's work item skills
      'duplicate-check',
      'extract-work-items',
      'fix-design-from-drift',
      'get-started',
      // FB-3's feedback skills
      'groom-themes',
      'house-style',
      'import-from-jira',
      'link-design-to-code',
      'meeting-notes',
      'organise-features',
      'phase-planning',
      'plan',
      'product-research',
      'quick-design-qa',
      'quick-requirements-qa',
      'release-notes',
      'requirements-and-design-in-step',
      'requirements-writing-rules',
      'reverse-engineering',
      'review-a',
      'review-b',
      'review-current-phase',
      'review-design',
      'review-requirements',
      'run-tests',
      'theme-work-item',
      'triage',
      'triage-feedback',
      'what-is-left-to-build',
      // UX-1's wireframe skill
      'wireframe-requirement',
      'work-item-writing-rules',
    ])
  })

  test('uploads: three files make three skills named after them; front matter is kept; over 256 KB and front matter that is not YAML are refused', async () => {
    const projectId = await aProject()
    const files = [
      ['write-api-errors', 'Write API errors', '# Write API errors\n\nUse the one error shape.\n'],
      ['triage', 'Triage', '---\ndescription: Sort feedback into themes\ncategory: feedback\nlicense: MIT\n---\n# Triage\n'],
      ['notes', 'Notes', 'Plain text notes.\n'],
    ] as const
    for (const [name, title, markdown] of files) expect((await create(P.editor, projectId, { name, title, category: name === 'triage' ? undefined : 'knowledge', markdown })).status).toBe(201)
    const rows = await rowsOf(projectId)
    expect(rows.map((r) => r.name)).toEqual(['notes', 'triage', 'write-api-errors'])
    const triage = rows.find((r) => r.name === 'triage')!
    expect(readSkillFrontMatter(triage.markdown)).toEqual({ name: 'triage', description: 'Sort feedback into themes', category: 'feedback', rules: null, problem: null })
    expect(triage.markdown).toContain('license: MIT')
    expect(rows.find((r) => r.name === 'write-api-errors')!.markdown).toBe('---\nname: write-api-errors\ndescription: ""\ncategory: knowledge\n---\n\n# Write API errors\n\nUse the one error shape.\n')
    const events = await activity(projectId, 'specs.project_document.created')
    expect(events.map((e) => e.data.uploaded)).toEqual([true, true, true])

    const big = await create(P.editor, projectId, { name: 'big', title: 'Big', markdown: `# Big\n\n${'x'.repeat(MAX_SKILL_BYTES)}` })
    expect({ status: big.status, code: big.body.error.code, details: big.body.error.details }).toEqual({ status: 422, code: 'limit_reached', details: { limit: 'document_bytes', max: MAX_SKILL_BYTES } })
    const yaml = await create(P.editor, projectId, { name: 'globs', title: 'Globs', markdown: '---\nfileMatchPattern: **/*.ts\n---\n# Globs\n' })
    expect({ status: yaml.status, code: yaml.body.error.code, details: yaml.body.error.details }).toEqual({ status: 422, code: 'skill_front_matter_invalid', details: { problem: 'invalid' } })
    expect(await rowsOf(projectId)).toHaveLength(3)
  })

  test('a bad body is 400: an unknown category, a description over 1,024 characters, a bad name', async () => {
    const projectId = await aProject()
    for (const body of [
      { name: 'x', title: 'X', category: 'blueprints' },
      { name: 'x', title: 'X', description: 'd'.repeat(1025) },
      { name: 'X Y', title: 'X' },
      { name: 'x', title: 'X', template: 'tech' },
    ]) {
      const out = await create(P.editor, projectId, body)
      expect({ status: out.status, code: out.body.error.code }).toEqual({ status: 400, code: 'validation_failed' })
    }
    expect(await rowsOf(projectId)).toHaveLength(0)
  })
})

describe('names', () => {
  test("a skill's name is unique among the project's skills, deleted ones included; a steering document may share it", async () => {
    const projectId = await aProject()
    const first = await create(P.editor, projectId, { name: 'review', title: 'Review' })
    expect(first.status).toBe(201)
    const again = await create(P.admin, projectId, { name: 'review', title: 'Review again' })
    expect({ status: again.status, code: again.body.error.code, name: again.body.error.details?.name }).toEqual({ status: 409, code: 'name_taken', name: 'review' })
    // its own folder in the repository: no clash with the steering folder's files
    expect((await w.call(P.editor, 'POST', docs(projectId), { kind: 'steering', name: 'review', title: 'Review rules' })).status).toBe(201)
    expect((await create(P.editor, projectId, { name: 'tech', title: 'Tech' })).status).toBe(201)
    // a rename onto another skill's name
    const other = await create(P.editor, projectId, { name: 'other', title: 'Other' })
    const clash = await w.call(P.editor, 'PATCH', doc(other.body.id), { name: 'review' })
    expect({ status: clash.status, code: clash.body.error.code }).toEqual({ status: 409, code: 'name_taken' })
    // a deleted skill keeps its name for its 30 days
    expect((await deleteSkill(P.editor, projectId, first.body.id)).status).toBe(204)
    expect((await create(P.editor, projectId, { name: 'review', title: 'Review' })).status).toBe(409)
  })
})

describe('rights', () => {
  test('Editors and above create, rename and delete; a Commenter and a Viewer are refused (403) and read them', async () => {
    const projectId = await aProject()
    for (const who of ['owner', 'admin', 'editor'] as const) expect((await create(P[who], projectId, { name: `by-${who}`, title: `By ${who}` })).status).toBe(201)
    for (const who of ['commenter', 'viewer'] as const) {
      const out = await create(P[who], projectId, { name: `by-${who}`, title: 'No' })
      expect({ who, status: out.status, code: out.body.error.code }).toEqual({ who, status: 403, code: 'forbidden' })
    }
    const ids = Object.fromEntries((await rowsOf(projectId)).map((r) => [r.name, r.id]))
    // rename
    for (const who of ['commenter', 'viewer'] as const) expect((await w.call(P[who], 'PATCH', doc(ids['by-editor']!), { title: 'Taken over' })).status).toBe(403)
    const renamed = await w.call(P.editor, 'PATCH', doc(ids['by-editor']!), { title: 'Write API errors', name: 'write-api-errors' })
    expect(renamed.status).toBe(200)
    expect(renamed.body).toMatchObject({ kind: 'skill', name: 'write-api-errors', title: 'Write API errors' })
    expect((await activity(projectId, 'specs.project_document.renamed')).map((e) => e.data)).toEqual([{ project_id: projectId, kind: 'skill', fields: ['name', 'title'] }])
    // delete: an Editor through the skills route; SPC-08's delete stays an Admin's
    for (const who of ['commenter', 'viewer'] as const) expect((await deleteSkill(P[who], projectId, ids['by-owner']!)).status).toBe(403)
    expect((await w.call(P.editor, 'DELETE', doc(ids['by-owner']!))).status).toBe(403)
    expect((await deleteSkill(P.editor, projectId, ids['by-owner']!)).status).toBe(204)
    expect((await w.call(P.admin, 'DELETE', doc(ids['by-admin']!))).status).toBe(204)
    expect((await activity(projectId, 'specs.project_document.deleted')).map((e) => e.data)).toEqual([
      { project_id: projectId, kind: 'skill' },
      { project_id: projectId, kind: 'skill' },
    ])
    // everyone on the project reads the rest
    for (const who of ['commenter', 'viewer'] as const) {
      const list = await w.call(P[who], 'GET', skills(projectId))
      expect(own(list.body.items).map((s: { name: string }) => s.name)).toEqual(['write-api-errors'])
    }
    expect((await w.call(P.viewer, 'GET', `${doc(ids['by-editor']!)}/markdown`)).status).toBe(200)
  })

  test('the skills delete route deletes only skills of its project: a steering document or another project answers 404', async () => {
    const projectId = await aProject()
    const otherProject = await aProject()
    const steering = await w.call(P.editor, 'POST', docs(projectId), { kind: 'steering', name: 'tech', title: 'Tech' })
    const elsewhere = await create(P.editor, otherProject, { name: 'review', title: 'Review' })
    const a = await deleteSkill(P.admin, projectId, steering.body.id)
    const b = await deleteSkill(P.admin, projectId, elsewhere.body.id)
    expect([a.status, a.body.error.code, b.status, b.body.error.code]).toEqual([404, 'not_found', 404, 'not_found'])
    expect((await rowsOf(projectId)).every((r) => r.deletedAt === null)).toBe(true)
    expect((await rowsOf(otherProject)).every((r) => r.deletedAt === null)).toBe(true)
  })

  test("another organisation's person gets 404 for the list, a create, a rename and a delete", async () => {
    const projectId = await aProject()
    const made = await create(P.editor, projectId, { name: 'secret', title: 'Secret' })
    const answers = await Promise.all([
      w.call(P.outsider, 'GET', skills(projectId)),
      create(P.outsider, projectId, { name: 'mine', title: 'Mine' }),
      w.call(P.outsider, 'PATCH', doc(made.body.id), { title: 'Mine' }),
      deleteSkill(P.outsider, projectId, made.body.id),
    ])
    expect(answers.map((a) => a.status)).toEqual([404, 404, 404, 404])
    expect(answers.map((a) => a.text).join('')).not.toContain('secret')
    const anonymous = await w.call(null, 'GET', skills(projectId))
    expect(anonymous.status).toBe(401)
  })
})

describe('limits', () => {
  test(`${MAX_SKILLS_PER_PROJECT} skills a project, apart from its other documents; then 422 limit_reached skills_per_project`, async () => {
    const projectId = await aProject()
    const owner = { userId: P.owner.userId, source: 'person' as const }
    await w.t.db.withOrg(
      A,
      async (tx) => {
        // the project's built-in skills (SSK-2's three writing rules and SSK-3's catalogue) count too
        for (let i = 0; i < MAX_SKILLS_PER_PROJECT - 1 - BUILTIN_SKILLS.length; i++) await createProjectDoc(tx, sctx, owner, projectId, { kind: 'skill', name: `skill-${i}`, title: `Skill ${i}` })
      },
      { userId: P.owner.userId },
    )
    expect((await create(P.editor, projectId, { name: 'last', title: 'Last' })).status).toBe(201)
    const over = await create(P.editor, projectId, { name: 'over', title: 'Over' })
    expect({ status: over.status, code: over.body.error.code, details: over.body.error.details }).toEqual({ status: 422, code: 'limit_reached', details: { limit: 'skills_per_project', max: MAX_SKILLS_PER_PROJECT } })
    // product and steering documents have their own 200
    expect((await w.call(P.editor, 'POST', docs(projectId), { kind: 'steering', name: 'tech', title: 'Tech' })).status).toBe(201)
    const list = await w.call(P.viewer, 'GET', skills(projectId))
    expect(list.body.items).toHaveLength(MAX_SKILLS_PER_PROJECT)
    // a deleted one makes room
    expect((await deleteSkill(P.editor, projectId, own(list.body.items)[0]!.id)).status).toBe(204)
    expect((await create(P.editor, projectId, { name: 'over', title: 'Over' })).status).toBe(201)
  }, 90_000)
})

describe('editing, versions and search', () => {
  const write = (documentId: string, markdown: string) =>
    w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId, markdown, actorUserId: P.editor.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), { userId: P.editor.userId })

  test('a save is a new revision the list reads; the co-editing path stops at 256 KB; search finds the skill by name and by text', async () => {
    const projectId = await aProject()
    const made = await create(P.editor, projectId, { name: 'write-api-errors', title: 'Write API errors', category: 'design' })
    const id = made.body.id
    const head = '---\nname: write-api-errors\ndescription: Every error has a code and a sentence\ncategory: design\n---\n\n# Write API errors\n\nUse the zebracorn error shape.\n'
    expect(await write(id, head)).toMatchObject({ status: 'changed', revision: 2 })
    const listed = own((await w.call(P.viewer, 'GET', skills(projectId))).body.items)[0]
    expect(listed).toMatchObject({ description: 'Every error has a code and a sentence', revision: 2, issues: [] })
    const fits = head + 'x'.repeat(MAX_SKILL_BYTES - Buffer.byteLength(head))
    expect(await write(id, fits)).toMatchObject({ status: 'changed', sizeBytes: MAX_SKILL_BYTES })
    expect(await write(id, `${fits}y`)).toMatchObject({ status: 'too_large', maxBytes: MAX_SKILL_BYTES })
    await write(id, head)

    await w.t.db.withOrg(A, (tx) => indexDocument(tx, id), { userId: P.owner.userId })
    for (const q of ['zebracorn', 'write-api-errors']) {
      const found = await w.call(P.viewer, 'GET', `${org()}/specs-search?${new URLSearchParams({ q })}`)
      expect(found.status).toBe(200)
      const hit = found.body.items.find((r: { documentId?: string }) => r.documentId === id)
      expect({ q, kind: hit?.documentKind, name: hit?.documentName, url: hit?.url }).toEqual({ q, kind: 'skill', name: 'write-api-errors', url: expect.stringMatching(/\/specs\/SK[0-9A-Z]+\/skills\/write-api-errors(\?|$)/) })
    }
    const onlySkills = await w.call(P.viewer, 'GET', `${org()}/specs-search?${new URLSearchParams({ q: 'zebracorn kind:skill' })}`)
    expect(onlySkills.body.items.map((r: { documentId?: string }) => r.documentId)).toContain(id)
  })
})
