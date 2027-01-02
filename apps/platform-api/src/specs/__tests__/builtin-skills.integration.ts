/**
 * SSK-3.1 on PostgreSQL: the built-in skills of every spec project, with a test catalogue (the shipped skills and a
 * skill `builtin/test-phase-plan` of the tests' own, whose version they raise). A new project has a copy of each, with
 * its version; **Add built-in skill** adds the ones a project lacks and adds back one a team deleted; a higher shipped
 * version shows on the copy until **Update** (the shipped text as a new version, the old text in the history, the
 * copy's own name kept) or **Keep mine**; rights, another organisation, limits and a stale revision. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createDb, type Db } from '@nexgile/db'
import { BuiltinSkillList, SkillList, SkillSummary } from '@nexgile/platform-client'
import { readSkillFrontMatter } from '@nexgile/spec-model/skills'
import { BUILTIN_SKILLS, type BuiltinSkill } from '@nexgile/spec-model/skills/builtin'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { addBuiltinSkills, builtinVersionName, copyNames, useCatalogueForTests } from '../builtin-skills.ts'
import { startCollab, type CollabService } from '../collab/index.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
let collabDb: Db
let service: CollabService
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`

/** The test catalogue's own skill, at `version`. */
const phasePlan = (version: number, body = 'Plan the next phase in steps.'): BuiltinSkill => ({
  source: 'builtin/test-phase-plan',
  name: 'test-phase-plan',
  title: 'Test phase plan',
  description: 'Use when the team asks for a plan of the next phase.',
  category: 'work_items',
  version,
  protected: false,
  markdown: `---\nname: test-phase-plan\ndescription: "Use when the team asks for a plan of the next phase."\ncategory: work_items\n---\n\n# Test phase plan\n\n${body}\n`,
})
const catalogue = (version: number, body?: string, rules: readonly BuiltinSkill[] = BUILTIN_SKILLS) => useCatalogueForTests([...rules, phasePlan(version, body)])

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'bis')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`bis-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  collabDb = await createDb({ url: w.t.url, env: 'test', poolMax: 8, acquireTimeoutMs: 3000, statementTimeoutMs: 5000 })
  const app = w.app({ config: { port: 0, internalPort: 0 } })
  service = await startCollab({ db: collabDb, config: { ...app.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300 }, logger: app.deps.logger, authenticator: app.deps.authenticator, audit: app.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry(), flags: w.deps.flags })
}, 120_000)

afterAll(async () => {
  useCatalogueForTests(null)
  await service?.close()
  await collabDb?.close()
  await w?.close()
}, 60_000)

beforeEach(() => {
  catalogue(1)
  // the restore's per-person limit (10 a minute) unused at the start of every test
  w.clock.now += 3_601_000
})

let keys = 0
const nextKey = () => `BI${(++keys).toString(36).toUpperCase().padStart(3, '0')}`

/** A private project of `orgId` with an admin, an editor, a commenter and a viewer (in A). */
async function aProject(orgId = A): Promise<string> {
  const ownerPerson = orgId === A ? P.owner : P.outsider
  const owner = { userId: ownerPerson.userId, source: 'person' as const }
  return w.t.db.withOrg(
    orgId,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Built-in', key: nextKey(), description: 'SSK-3.1', visibility: 'private' })
      if (orgId === A) for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner, project.id, P[who].userId, who)
      return project.id
    },
    { userId: ownerPerson.userId },
  )
}

async function skills(projectId: string, who: Person = P.owner, orgId = A): Promise<SkillSummary[]> {
  const res = await w.call(who, 'GET', `${org(orgId)}/spec-projects/${projectId}/skills`)
  expect(res.status).toBe(200)
  return SkillList.parse(res.body).items
}
const phasePlanOf = async (projectId: string) => (await skills(projectId)).find((s) => s.source === 'builtin/test-phase-plan')
const missing = async (projectId: string, who: Person = P.owner) => {
  const res = await w.call(who, 'GET', `${org()}/spec-projects/${projectId}/skills/builtin`)
  return { status: res.status, items: res.status === 200 ? BuiltinSkillList.parse(res.body).items.map((s) => s.source) : [] }
}
const add = (projectId: string, source: string, who: Person = P.editor) => w.call(who, 'POST', `${org()}/spec-projects/${projectId}/skills/builtin`, { source })
const update = (projectId: string, documentId: string, revision: number, who: Person = P.editor) => w.call(who, 'POST', `${org()}/spec-projects/${projectId}/skills/${documentId}/builtin/update`, { revision })
const keep = (projectId: string, documentId: string, version: number, who: Person = P.editor) => w.call(who, 'POST', `${org()}/spec-projects/${projectId}/skills/${documentId}/builtin/keep`, { version })
const textOf = async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown
const versionsOf = async (documentId: string) =>
  (await w.t.admin`select kind, name, markdown, created_by as "createdBy" from spec_document_versions where document_id = ${documentId} order by created_at, id`) as Array<{ kind: string; name: string | null; markdown: string; createdBy: string | null }>
const verbsOf = async (projectId: string) => ((await w.t.admin`select verb from spec_activity where project_id = ${projectId} order by id`) as Array<{ verb: string }>).map((r) => r.verb)

describe('copies', () => {
  test('a new project has a copy of every built-in skill with its version, nothing newer, and lacks none', async () => {
    const projectId = await aProject()
    const list = await skills(projectId)
    expect(list.filter((s) => s.source !== null).map((s) => [s.source, s.name, s.sourceVersion, s.newerVersion, s.protected]).sort()).toEqual(
      [...BUILTIN_SKILLS.map((s) => [s.source, s.name, s.version, null, s.protected]), ['builtin/test-phase-plan', 'test-phase-plan', 1, null, false]].sort(),
    )
    const rows = (await w.t.admin`select skill_source as source, skill_source_version as v, skill_kept_version as k from spec_documents where project_id = ${projectId} and skill_source is not null`) as Array<{ source: string; v: number; k: number | null }>
    expect(rows.every((r) => r.v >= 1 && r.k === null)).toBe(true)
    expect(await missing(projectId)).toEqual({ status: 200, items: [] })
    // the copy's text is the file's without its version line, its first version by the system
    const copy = (await phasePlanOf(projectId))!
    expect(await textOf(copy.id)).toBe(phasePlan(1).markdown)
    expect((await versionsOf(copy.id)).map((v) => [v.kind, v.createdBy])).toEqual([['auto', null]])
    // the project's creation is one change: no event of its own for the copies
    expect(await verbsOf(projectId)).toEqual(['specs.project.created', 'specs.member.added', 'specs.member.added', 'specs.member.added', 'specs.member.added'])
  })

  test('a project that has documents under their names gets the others as they are, those under the next free name, and none where all names are taken; each text and its version are the same', async () => {
    const projectId = await aProject()
    const [first, second, third] = [...BUILTIN_SKILLS].map((s) => s.source).sort()
    // a team's own skills, and the copies away, as in a project from before them
    await w.t.admin`delete from spec_document_versions where project_id = ${projectId}`
    await w.t.admin`delete from spec_documents where project_id = ${projectId} and skill_source <> ${third!}`
    const nameOf = (source: string) => BUILTIN_SKILLS.find((s) => s.source === source)!.name
    const own = (name: string) => w.t.admin`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, created_at, updated_at) values (gen_random_uuid(), ${A}, ${projectId}, 'skill', ${name}, 'Ours', 'Ours', ${'0'.repeat(64)}, 4, now(), now())`
    await own(nameOf(first!))
    for (const name of copyNames(nameOf(second!))) await own(name)
    const out = await w.t.db.withOrg(A, (tx) => addBuiltinSkills(tx, sctx, projectId), { userId: P.owner.userId })
    expect(out.skipped).toEqual([{ source: second!, reason: 'no_name' }])
    expect(out.added).toEqual([...BUILTIN_SKILLS.map((s) => s.source), 'builtin/test-phase-plan'].filter((s) => s !== second && s !== third))
    const rows = (await w.t.admin`
      select d.skill_source as source, d.name, d.title, d.markdown, d.size_bytes as bytes, v.markdown = d.markdown and v.markdown_sha256 = d.markdown_sha256 and v.kind = 'auto' and v.created_by is null as same
      from spec_documents d join spec_document_versions v on v.document_id = d.id where d.project_id = ${projectId} and d.skill_source is not null`) as Array<{ source: string; name: string; title: string; markdown: string; bytes: number; same: boolean }>
    expect(rows.map((r) => r.source).sort()).toEqual([...out.added].sort())
    expect(rows.every((r) => r.same && r.bytes === Buffer.byteLength(r.markdown) && readSkillFrontMatter(r.markdown).name === r.name)).toBe(true)
    expect(rows.filter((r) => r.source !== 'builtin/test-phase-plan' && r.name !== nameOf(r.source)).map((r) => [r.source, r.name])).toEqual([[first!, `${nameOf(first!)}-2`]])
  })
})

describe('Add built-in skill', () => {
  test('an older project lacks one; an Editor adds it as a document they created; a second add is 409; deleted, it comes back under -2', async () => {
    useCatalogueForTests(BUILTIN_SKILLS)
    const projectId = await aProject()
    catalogue(1)
    expect(await missing(projectId)).toEqual({ status: 200, items: ['builtin/test-phase-plan'] })
    expect(await missing(projectId, P.viewer)).toEqual({ status: 200, items: ['builtin/test-phase-plan'] })
    const res = await add(projectId, 'builtin/test-phase-plan')
    expect(res.status).toBe(201)
    const made = SkillSummary.parse(res.body)
    expect(made).toMatchObject({ name: 'test-phase-plan', source: 'builtin/test-phase-plan', sourceVersion: 1, newerVersion: null, protected: false, category: 'work_items' })
    expect((await versionsOf(made.id)).map((v) => [v.kind, v.createdBy])).toEqual([['auto', P.editor.userId]])
    expect((await verbsOf(projectId)).at(-1)).toBe('specs.project_document.created')
    expect(await missing(projectId)).toEqual({ status: 200, items: [] })
    expect((await add(projectId, 'builtin/test-phase-plan')).body).toMatchObject({ error: { code: 'skill_present' } })
    // deleted (the name stays taken 30 days), it is offered again and comes back as test-phase-plan-2
    expect((await w.call(P.editor, 'DELETE', `${org()}/spec-projects/${projectId}/skills/${made.id}`)).status).toBe(204)
    expect(await missing(projectId)).toEqual({ status: 200, items: ['builtin/test-phase-plan'] })
    const again = await add(projectId, 'builtin/test-phase-plan')
    expect(again.status).toBe(201)
    expect(SkillSummary.parse(again.body)).toMatchObject({ name: 'test-phase-plan-2', source: 'builtin/test-phase-plan', sourceVersion: 1 })
    expect(readSkillFrontMatter(await textOf((again.body as SkillSummary).id)).name).toBe('test-phase-plan-2')
  })

  test('a writing rule cannot be deleted, so it is never missing; an unknown source is 404; rights and another organisation', async () => {
    useCatalogueForTests(BUILTIN_SKILLS)
    const projectId = await aProject()
    catalogue(1)
    expect((await add(projectId, 'writing-rules/design')).body).toMatchObject({ error: { code: 'skill_present' } })
    expect((await add(projectId, 'builtin/no-such-skill')).status).toBe(404)
    expect((await add(projectId, '')).status).toBe(400)
    for (const who of ['commenter', 'viewer'] as const) expect({ who, status: (await add(projectId, 'builtin/test-phase-plan', P[who])).status }).toEqual({ who, status: 403 })
    expect((await add(projectId, 'builtin/test-phase-plan', P.outsider)).status).toBe(404)
    expect((await w.call(P.outsider, 'GET', `${org()}/spec-projects/${projectId}/skills/builtin`)).status).toBe(404)
    expect((await w.call(null, 'GET', `${org()}/spec-projects/${projectId}/skills/builtin`)).status).toBe(401)
    // B's own project: B's owner sees B's, never A's
    const inB = await aProject(B)
    expect((await w.call(P.outsider, 'GET', `${org(B)}/spec-projects/${inB}/skills/builtin`)).status).toBe(200)
    expect((await phasePlanOf(projectId))).toBeUndefined()
    expect((await add(projectId, 'builtin/test-phase-plan', P.admin)).status).toBe(201)
  })

  test('no room: the document limit refuses the add with limit_reached and adds nothing', async () => {
    useCatalogueForTests(BUILTIN_SKILLS)
    const projectId = await aProject()
    catalogue(1)
    const live = Number(((await w.t.admin`select count(*)::int as n from spec_documents where project_id = ${projectId} and deleted_at is null`) as Array<{ n: number }>)[0]!.n)
    const limited = w.app({ config: { specs: { ...w.deps.config.specs, maxDocumentsPerProject: live } } })
    const res = await limited.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/skills/builtin`, { source: 'builtin/test-phase-plan' })
    expect(res.status).toBe(422)
    expect(res.body).toMatchObject({ error: { code: 'limit_reached' } })
    expect(await phasePlanOf(projectId)).toBeUndefined()
  })
})

describe('a newer version', () => {
  test('shows on the copy; Keep mine hides it until the next one; keeping what is not offered is 409', async () => {
    const projectId = await aProject()
    const copy = (await phasePlanOf(projectId))!
    expect((await keep(projectId, copy.id, 1)).body).toMatchObject({ error: { code: 'skill_up_to_date' } })
    catalogue(2)
    expect(await phasePlanOf(projectId)).toMatchObject({ sourceVersion: 1, newerVersion: 2 })
    for (const who of ['commenter', 'viewer'] as const) expect({ who, status: (await keep(projectId, copy.id, 2, P[who])).status }).toEqual({ who, status: 403 })
    expect((await keep(projectId, copy.id, 2, P.outsider)).status).toBe(404)
    const kept = await keep(projectId, copy.id, 2)
    expect(kept.status).toBe(200)
    expect(SkillSummary.parse(kept.body)).toMatchObject({ sourceVersion: 1, newerVersion: null })
    expect(await phasePlanOf(projectId)).toMatchObject({ newerVersion: null })
    expect((await verbsOf(projectId)).at(-1)).toBe('specs.skill.builtin_kept')
    expect((await keep(projectId, copy.id, 2)).body).toMatchObject({ error: { code: 'skill_up_to_date' } })
    // the text is the team's as it was
    expect(await textOf(copy.id)).toBe(phasePlan(1).markdown)
    catalogue(3)
    expect(await phasePlanOf(projectId)).toMatchObject({ newerVersion: 3 })
    // a tab that still showed version 2 keeps what is shown now
    expect(SkillSummary.parse((await keep(projectId, copy.id, 2)).body)).toMatchObject({ newerVersion: null })
    expect((await keep(projectId, copy.id, 4)).body).toMatchObject({ error: { code: 'skill_up_to_date' } })
  })

  test('Update: the shipped text with the copy own name, as a new version by the person; the old text stays in the history', async () => {
    const projectId = await aProject()
    const copy = (await phasePlanOf(projectId))!
    // the team renamed it and added a line of its own
    expect((await w.call(P.editor, 'PATCH', `${org()}/documents/${copy.id}`, { name: 'our-plan', title: 'Our plan' })).status).toBe(200)
    expect((await update(projectId, copy.id, copy.revision)).body).toMatchObject({ error: { code: 'skill_up_to_date' } })
    catalogue(2, 'Plan the next phase in steps, each with an owner.')
    const before = (await phasePlanOf(projectId))!
    expect(before).toMatchObject({ name: 'our-plan', newerVersion: 2 })
    const oldText = await textOf(copy.id)
    for (const who of ['commenter', 'viewer'] as const) expect({ who, status: (await update(projectId, copy.id, before.revision, P[who])).status }).toEqual({ who, status: 403 })
    expect((await update(projectId, copy.id, before.revision, P.outsider)).status).toBe(404)
    // a stale revision: refused, and the shipped text's version is not left behind
    const stale = await update(projectId, copy.id, before.revision + 5)
    expect(stale.status).toBe(409)
    expect(stale.body).toMatchObject({ error: { code: 'stale_revision' } })
    expect((await versionsOf(copy.id)).some((v) => v.name === builtinVersionName(2))).toBe(false)
    const res = await update(projectId, copy.id, before.revision)
    expect(res.status).toBe(200)
    expect(SkillSummary.parse(res.body)).toMatchObject({ name: 'our-plan', sourceVersion: 2, newerVersion: null })
    const text = await textOf(copy.id)
    expect(text).toContain('each with an owner.')
    expect(readSkillFrontMatter(text)).toMatchObject({ name: 'our-plan', category: 'work_items', problem: null })
    const versions = await versionsOf(copy.id)
    expect(versions.find((v) => v.name === builtinVersionName(2))).toMatchObject({ kind: 'import', createdBy: P.editor.userId })
    expect(versions.find((v) => v.name === 'Before restore')?.markdown).toBe(oldText)
    expect(await verbsOf(projectId)).toEqual(expect.arrayContaining(['specs.version.restored', 'specs.skill.builtin_updated']))
    expect((await update(projectId, copy.id, (await phasePlanOf(projectId))!.revision)).body).toMatchObject({ error: { code: 'skill_up_to_date' } })
  })

  test('RUL-1.3: a copy of Reverse engineering from before evidence, edited by its team, is offered the version that asks for it', async () => {
    const shipped = BUILTIN_SKILLS.find((s) => s.source === 'builtin/reverse-engineering')!
    // the text as version 10 had it: step 7 without its three paragraphs on ids and evidence
    const before = shipped.markdown.replace(/^version: \d+$/m, 'version: 10').replace(/^ {3}- \*\*(?:An id for each rule|The code behind each rule|A rule without evidence)\.\*\*.*\n/gm, '')
    expect([shipped.version > 10, shipped.markdown.includes('Name in `evidence`'), before.includes('Name in `evidence`')]).toEqual([true, true, false])
    useCatalogueForTests([...BUILTIN_SKILLS.filter((s) => s !== shipped), { ...shipped, version: 10, markdown: before }])
    const projectId = await aProject()
    const copyOf = async () => (await skills(projectId)).find((s) => s.source === shipped.source)!
    expect(await copyOf()).toMatchObject({ sourceVersion: 10, newerVersion: null })
    useCatalogueForTests(BUILTIN_SKILLS)
    const offered = await copyOf()
    expect(offered).toMatchObject({ sourceVersion: 10, newerVersion: shipped.version })
    expect(await textOf(offered.id)).not.toContain('Name in `evidence`')
    const res = await update(projectId, offered.id, offered.revision)
    expect([res.status, SkillSummary.parse(res.body)]).toMatchObject([200, { sourceVersion: shipped.version, newerVersion: null }])
    const text = await textOf(offered.id)
    expect(text).toContain('Name in `evidence`')
    expect(text).toContain('**Rules without evidence**')
    expect(await verbsOf(projectId)).toContain('specs.skill.builtin_updated')
  })

  test('a writing rule: a newer version offers Update too, and the copy stays protected', async () => {
    const projectId = await aProject()
    const design = (await skills(projectId)).find((s) => s.source === 'writing-rules/design')!
    const rules = BUILTIN_SKILLS.map((s) => (s.source === 'writing-rules/design' ? { ...s, version: s.version + 1, markdown: `${s.markdown}\nA rule added in the next version.\n` } : s))
    catalogue(1, undefined, rules)
    expect((await skills(projectId)).find((s) => s.id === design.id)).toMatchObject({ newerVersion: design.sourceVersion! + 1, protected: true })
    const res = await update(projectId, design.id, design.revision)
    expect(res.status).toBe(200)
    expect(SkillSummary.parse(res.body)).toMatchObject({ protected: true, newerVersion: null, sourceVersion: design.sourceVersion! + 1 })
    expect(await textOf(design.id)).toContain('A rule added in the next version.')
    expect((await w.call(P.owner, 'DELETE', `${org()}/spec-projects/${projectId}/skills/${design.id}`)).body).toMatchObject({ error: { code: 'skill_protected' } })
  })
})
