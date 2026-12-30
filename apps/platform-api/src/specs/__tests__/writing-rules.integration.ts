/**
 * SSK-2.1 on PostgreSQL: the three writing-rules skills of every spec project. A new project has them (through HTTP and
 * the store alike); a project made before them gets them from the hourly backfill (`seedMissingWritingRules`), once,
 * with its edge cases (a name already taken, every name taken, no room, a project archived, an organisation deleted,
 * two runs at once, another organisation); their delete is refused with 409 `skill_protected` on both delete routes
 * while a rename and an edit work; and migrations 0108 and 0109 hold the rules the code relies on. Run by `bun run
 * test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { sqlState } from '@nexgile/db'
import { SkillList } from '@nexgile/platform-client'
import { WRITING_RULES } from '@nexgile/spec-model/skills/writing-rules'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { materializeInTx } from '../collab/materialize.ts'
import { createProjectDoc } from '../project-docs.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { seedMissingWritingRules, writingRulesNames, type WritingRulesSeedDeps } from '../writing-rules.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
let seedDeps: WritingRulesSeedDeps
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const quiet = { info: () => {} }
const SOURCES = WRITING_RULES.map((s) => s.source)
const NAMES = WRITING_RULES.map((s) => s.name)

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'wrr')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`wrr-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  seedDeps = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS }
}, 120_000)

afterAll(async () => {
  await w?.close()
})

beforeEach(() => {
  w.clock.now += 3_601_000
})

let keys = 0
const nextKey = () => `WR${(++keys).toString(36).toUpperCase().padStart(3, '0')}`

/** A private project of `orgId` owned by its owner, with an admin, an editor, a commenter and a viewer in A. */
async function aProject(orgId = A): Promise<string> {
  const ownerPerson = orgId === A ? P.owner : P.outsider
  const owner = { userId: ownerPerson.userId, source: 'person' as const }
  return w.t.db.withOrg(
    orgId,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Rules', key: nextKey(), description: 'SSK-2', visibility: 'private' })
      if (orgId === A) for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner, project.id, P[who].userId, who)
      return project.id
    },
    { userId: ownerPerson.userId },
  )
}

/** A project as it was before this release: its writing rules and their events gone. */
async function anOldProject(orgId = A): Promise<string> {
  const projectId = await aProject(orgId)
  await w.t.admin`delete from spec_documents where project_id = ${projectId} and skill_source is not null`
  await w.t.admin`delete from spec_activity where project_id = ${projectId} and verb = 'specs.project.writing_rules_added'`
  return projectId
}

interface Row {
  id: string
  name: string
  title: string
  markdown: string
  source: string | null
  deletedAt: Date | null
}
async function rulesOf(projectId: string): Promise<Row[]> {
  return (await w.t.admin`
    select id, name, title, markdown, skill_source as source, deleted_at as "deletedAt" from spec_documents
    where project_id = ${projectId} and kind = 'skill' and skill_source like 'writing-rules/%' order by skill_source`) as Row[]
}
const sourcesOf = async (projectId: string) => (await rulesOf(projectId)).filter((r) => r.deletedAt === null).map((r) => r.source).sort()

async function events(projectId: string, verb: string) {
  return (await w.t.admin`select source, actor_user_id as actor, data from spec_activity where project_id = ${projectId} and verb = ${verb} order by id`) as Array<{ source: string; actor: string | null; data: Record<string, unknown> }>
}

const skills = (projectId: string, orgId = A) => `${org(orgId)}/spec-projects/${projectId}/skills`
const rulesIn = async (projectId: string, who: Person = P.viewer) => (await w.call(who, 'GET', skills(projectId))).body.items.filter((s: { protected: boolean }) => s.protected)
const seed = () => seedMissingWritingRules(w.t.db, seedDeps, () => w.clock.now, quiet)

describe('a new project', () => {
  test('has the three writing-rules skills: their text, names, categories, a version each by nobody; the creation stays one event', async () => {
    const projectId = await aProject()
    const rows = await rulesOf(projectId)
    expect(rows.map((r) => [r.source, r.name, r.title])).toEqual(
      [...WRITING_RULES].sort((a, b) => (a.source < b.source ? -1 : 1)).map((s) => [s.source, s.name, s.title]),
    )
    for (const row of rows) expect(row.markdown).toBe(WRITING_RULES.find((s) => s.source === row.source)!.markdown)
    const versions = (await w.t.admin`
      select v.document_id as "documentId", v.kind, v.created_by as "createdBy", v.markdown_sha256 = d.markdown_sha256 as same
      from spec_document_versions v join spec_documents d on d.id = v.document_id where d.project_id = ${projectId} and d.skill_source like 'writing-rules/%'`) as Array<{ kind: string; createdBy: string | null; same: boolean }>
    expect(versions).toHaveLength(3)
    for (const v of versions) expect(v).toMatchObject({ kind: 'auto', createdBy: null, same: true })
    // the creation is one change, one activity row; no "document created" for them, so no automation's trigger runs
    expect(await events(projectId, 'specs.project.writing_rules_added')).toEqual([])
    expect(await events(projectId, 'specs.project_document.created')).toEqual([])
    expect((await w.t.admin`select verb from spec_activity where project_id = ${projectId} order by id`).map((r: { verb: string }) => r.verb)).toEqual(['specs.project.created', 'specs.member.added', 'specs.member.added', 'specs.member.added', 'specs.member.added'])
  })

  test('the list shows them to a Viewer, by category, protected, with their source and no issue', async () => {
    const projectId = await aProject()
    const list = await w.call(P.viewer, 'GET', skills(projectId))
    expect(list.status).toBe(200)
    expect(SkillList.safeParse(list.body).success).toBe(true)
    // the other built-in skills (CAG-3's agent-operating-guide, …) are builtin-skills.integration.ts's
    const rules = list.body.items.filter((s: { source: string | null }) => s.source?.startsWith('writing-rules/'))
    expect(rules.map((s: Record<string, unknown>) => [s.name, s.category, s.source, s.protected, s.issues])).toEqual([
      ['requirements-writing-rules', 'requirements', 'writing-rules/requirements', true, []],
      ['design-writing-rules', 'design', 'writing-rules/design', true, []],
      ['work-item-writing-rules', 'work_items', 'writing-rules/work-items', true, []],
    ])
  })

  test('made through HTTP, a project has them too, and one activity row and one audit row for its creation', async () => {
    const out = await w.call(P.owner, 'POST', `${org()}/spec-projects`, { name: 'Over HTTP', key: nextKey(), visibility: 'private' })
    expect(out.status).toBe(201)
    expect(await sourcesOf(out.body.id)).toEqual([...SOURCES].sort())
    const activity = (await w.t.admin`select verb, actor_user_id as actor from spec_activity where project_id = ${out.body.id}`) as unknown[]
    expect(activity).toEqual([{ verb: 'specs.project.created', actor: P.owner.userId }])
    const audit = (await w.t.admin`select action from audit_events where org_id = ${A} and target_id = ${out.body.id}`) as unknown[]
    expect(audit).toEqual([{ action: 'specs.project.created' }])
  })

  test("another organisation's project has its own, and neither organisation sees the other's", async () => {
    const mine = await aProject()
    const theirs = await aProject(B)
    expect(await sourcesOf(theirs)).toEqual([...SOURCES].sort())
    const ids = new Set((await rulesOf(mine)).map((r) => r.id))
    for (const r of await rulesOf(theirs)) expect(ids.has(r.id)).toBe(false)
    expect((await w.call(P.outsider, 'GET', skills(mine))).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', skills(theirs, B))).body.items.filter((s: { protected: boolean }) => s.protected)).toHaveLength(3)
  })
})

describe('protected', () => {
  test('an Editor, an Admin and the Owner are refused the delete with 409 skill_protected on the skills route and the documents route; the skill stays', async () => {
    const projectId = await aProject()
    const rules = await rulesIn(projectId)
    for (const who of [P.editor, P.admin, P.owner]) {
      for (const r of rules) {
        const out = await w.call(who, 'DELETE', `${skills(projectId)}/${r.id}`)
        expect({ status: out.status, code: out.body.error?.code, details: out.body.error?.details }).toEqual({ status: 409, code: 'skill_protected', details: { source: r.source } })
      }
    }
    // SPC-08's delete of any project document (Admins and above)
    for (const who of [P.admin, P.owner]) {
      const out = await w.call(who, 'DELETE', `${org()}/documents/${rules[0].id}`)
      expect({ status: out.status, code: out.body.error?.code }).toEqual({ status: 409, code: 'skill_protected' })
    }
    expect(await sourcesOf(projectId)).toEqual([...SOURCES].sort())
    expect(await events(projectId, 'specs.project_document.deleted')).toEqual([])
  })

  test('a Commenter and a Viewer are refused before that (403), another organisation gets 404, signed out 401', async () => {
    const projectId = await aProject()
    const [r] = await rulesIn(projectId)
    for (const who of [P.commenter, P.viewer]) expect((await w.call(who, 'DELETE', `${skills(projectId)}/${r.id}`)).status).toBe(403)
    expect((await w.call(P.outsider, 'DELETE', `${skills(projectId)}/${r.id}`)).status).toBe(404)
    expect((await w.call(null, 'DELETE', `${skills(projectId)}/${r.id}`)).status).toBe(401)
    expect(await sourcesOf(projectId)).toEqual([...SOURCES].sort())
  })

  test('an Editor renames one and edits its text: it stays protected, and the next run adds nothing', async () => {
    const projectId = await aProject()
    const [r] = (await rulesIn(projectId)) as Array<{ id: string; source: string }>
    const renamed = await w.call(P.editor, 'PATCH', `${org()}/documents/${r!.id}`, { name: 'our-requirement-rules', title: 'Our requirement rules' })
    expect(renamed.status).toBe(200)
    expect(renamed.body).toMatchObject({ name: 'our-requirement-rules', title: 'Our requirement rules' })
    const edited = `${WRITING_RULES[0]!.markdown}\n## Terminology\n\nEvery requirements document has a Terminology section.\n`
    await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId: r!.id, markdown: edited, actorUserId: P.editor.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), { userId: P.editor.userId })
    const after = (await rulesIn(projectId)) as Array<{ id: string; name: string; protected: boolean; revision: number }>
    expect(after.find((s) => s.id === r!.id)).toMatchObject({ name: 'our-requirement-rules', protected: true, revision: 2 })
    expect((await rulesOf(projectId)).find((x) => x.id === r!.id)!.markdown).toBe(edited)
    expect((await w.call(P.editor, 'DELETE', `${skills(projectId)}/${r!.id}`)).body.error.code).toBe('skill_protected')
    await seed()
    expect((await rulesOf(projectId)).map((x) => x.id).sort()).toEqual((await rulesIn(projectId)).map((s: { id: string }) => s.id).sort())
    expect(await rulesOf(projectId)).toHaveLength(3)
  })

  test("the protection is the row's source, not the text: an upload of the same file is the team's own and can be deleted", async () => {
    const projectId = await aProject()
    const rules = WRITING_RULES[1]!
    const out = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'skill', name: 'copy-of-design-rules', title: 'Copy', markdown: rules.markdown })
    expect(out.status).toBe(201)
    const list = (await w.call(P.editor, 'GET', skills(projectId))).body.items.find((s: { id: string }) => s.id === out.body.id)
    expect(list).toMatchObject({ source: null, protected: false })
    expect((await w.call(P.editor, 'DELETE', `${skills(projectId)}/${out.body.id}`)).status).toBe(204)
  })
})

describe('the backfill of projects made before', () => {
  test('a project without them gets all three, once, as the backfill; a second run adds nothing', async () => {
    const projectId = await anOldProject()
    expect(await sourcesOf(projectId)).toEqual([])
    const first = await seed()
    expect(first.skills).toBeGreaterThanOrEqual(3)
    expect(await sourcesOf(projectId)).toEqual([...SOURCES].sort())
    expect(await events(projectId, 'specs.project.writing_rules_added')).toEqual([{ source: 'system', actor: null, data: { project_id: projectId, count: 3 } }])
    const audit = await w.t.admin`select actor_type as "actorType", actor_id as "actorId", details from audit_events where org_id = ${A} and action = 'specs.project.writing_rules_added' and target_id = ${projectId}`
    expect(audit).toEqual([{ actorType: 'system', actorId: 'specs', details: { project_id: projectId, count: 3 } }])
    expect(await seed()).toEqual({ projects: 0, skills: 0, noRoom: 0 })
    expect(await rulesOf(projectId)).toHaveLength(3)
    expect(await events(projectId, 'specs.project.writing_rules_added')).toHaveLength(1)
  })

  test('a project missing one gets only that one', async () => {
    const projectId = await aProject()
    await w.t.admin`delete from spec_documents where project_id = ${projectId} and skill_source = 'writing-rules/design'`
    await seed()
    expect(await sourcesOf(projectId)).toEqual([...SOURCES].sort())
    expect((await events(projectId, 'specs.project.writing_rules_added')).at(-1)!.data).toEqual({ project_id: projectId, count: 1 })
  })

  test("a skill of the project already has a writing-rules name: the copy takes the next free name, and the team's skill is kept", async () => {
    const projectId = await anOldProject()
    const owner = { userId: P.owner.userId, source: 'person' as const }
    await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, owner, projectId, { kind: 'skill', name: 'requirements-writing-rules', title: 'Ours' }), { userId: P.owner.userId })
    // a deleted skill keeps its name for 30 days: it counts too
    const deleted = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, owner, projectId, { kind: 'skill', name: 'design-writing-rules', title: 'Gone' }), { userId: P.owner.userId })
    await w.call(P.editor, 'DELETE', `${skills(projectId)}/${deleted.id}`)
    await seed()
    const rows = await rulesOf(projectId)
    expect(rows.map((r) => [r.source, r.name])).toEqual([
      ['writing-rules/design', 'design-writing-rules-2'],
      ['writing-rules/requirements', 'requirements-writing-rules-2'],
      ['writing-rules/work-items', 'work-item-writing-rules'],
    ])
    const ours = (await w.t.admin`select title, skill_source as source from spec_documents where project_id = ${projectId} and name = 'requirements-writing-rules'`) as Array<{ title: string; source: string | null }>
    expect(ours).toEqual([{ title: 'Ours', source: null }])
  })

  test('every name tried is taken: that skill is skipped and the others are added', async () => {
    const projectId = await anOldProject()
    const owner = { userId: P.owner.userId, source: 'person' as const }
    await w.t.db.withOrg(
      A,
      async (tx) => {
        for (const name of writingRulesNames('work-item-writing-rules')) await createProjectDoc(tx, sctx, owner, projectId, { kind: 'skill', name, title: name })
      },
      { userId: P.owner.userId },
    )
    const logged: Array<Record<string, unknown>> = []
    await seedMissingWritingRules(w.t.db, seedDeps, () => w.clock.now, { info: (_m: string, f?: Record<string, unknown>) => void logged.push(f ?? {}) })
    expect(await sourcesOf(projectId)).toEqual(['writing-rules/design', 'writing-rules/requirements'])
    expect(logged).toContainEqual({ event: 'specs.writing_rules.skipped', org_id: A, project_id: projectId, reasons: ['no_name'] })
    // the log says ids and reasons, never a name or text
    expect(JSON.stringify(logged)).not.toContain('writing-rules')
  })

  test('no room under the document limit: none is added, and once there is room the next run adds them', async () => {
    const projectId = await anOldProject()
    const [{ count }] = (await w.t.admin`select count(*)::int as count from spec_documents where project_id = ${projectId} and deleted_at is null`) as [{ count: number }]
    const tight = { ...seedDeps, limits: { ...DEFAULT_SPECS_LIMITS, maxDocumentsPerProject: count + 2 } }
    const out = await seedMissingWritingRules(w.t.db, tight, () => w.clock.now, quiet)
    expect(out.noRoom).toBeGreaterThanOrEqual(1)
    expect(await sourcesOf(projectId)).toEqual([])
    await seed()
    expect(await sourcesOf(projectId)).toEqual([...SOURCES].sort())
  })

  test('an archived project and a deleted organisation get none; another organisation gets its own in its own rows', async () => {
    const archived = await anOldProject()
    await w.t.admin`update spec_projects set archived_at = now() where id = ${archived}`
    const other = await twoOrgs(w, 'wrr-gone')
    const goneProject = await w.t.db.withOrg(other.orgA.id, async (tx) => (await createProject(tx, sctx, { userId: other.members.A.owner.userId, source: 'person' }, { name: 'Gone', key: nextKey(), visibility: 'private' })).id, {
      userId: other.members.A.owner.userId,
    })
    await w.t.admin`delete from spec_documents where project_id = ${goneProject} and skill_source is not null`
    await w.t.admin`update organizations set deleted_at = now() where id = ${other.orgA.id}`
    const bOld = await anOldProject(B)
    await seed()
    expect(await sourcesOf(archived)).toEqual([])
    expect(await sourcesOf(goneProject)).toEqual([])
    expect(await sourcesOf(bOld)).toEqual([...SOURCES].sort())
    const orgsOf = (await w.t.admin`select distinct org_id as "orgId" from spec_documents where project_id = ${bOld}`) as Array<{ orgId: string }>
    expect(orgsOf).toEqual([{ orgId: B }])
  })

  test('two runs at once add each skill once', async () => {
    const projects = [await anOldProject(), await anOldProject(), await anOldProject(B)]
    await Promise.all([seed(), seed(), seed()])
    for (const p of projects) {
      expect(await rulesOf(p)).toHaveLength(3)
      expect(await events(p, 'specs.project.writing_rules_added')).toHaveLength(1)
    }
  })

  test('more projects than one batch: every one gets them', async () => {
    const projects: string[] = []
    for (let i = 0; i < 5; i++) projects.push(await anOldProject())
    await seedMissingWritingRules(w.t.db, seedDeps, () => w.clock.now, quiet, { batch: 2 })
    for (const p of projects) expect(await sourcesOf(p)).toEqual([...SOURCES].sort())
  })
})

describe('migrations 0108 and 0109', () => {
  test('one live copy of a source per project; a deleted copy does not count; a source only on a skill of a project', async () => {
    const projectId = await aProject()
    const [r] = await rulesOf(projectId)
    const insert = (kind: string, name: string, source: string) => w.t.admin`
      insert into spec_documents (id, org_id, project_id, spec_id, kind, name, title, markdown, markdown_sha256, size_bytes, skill_source)
      values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, null, ${kind}, ${name}, 'x', '', ${'0'.repeat(64)}, 0, ${source})`
    const err = async (p: Promise<unknown>) => {
      try {
        await p
        return null
      } catch (e) {
        return sqlState(e) ?? 'error'
      }
    }
    expect(await err(insert('skill', 'another-name', r!.source!))).toBe('23505')
    expect(await err(insert('steering', 'steer-x', 'writing-rules/design'))).toBe('23514')
    expect(await err(insert('skill', 'bad-source', 'Writing Rules/x'))).toBe('23514')
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${r!.id}`
    expect(await err(insert('skill', 'replacement', r!.source!))).toBeNull()
  })
})
