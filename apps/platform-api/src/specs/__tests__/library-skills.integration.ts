/**
 * SSK-4 on PostgreSQL through platform-api's routes and PLT-17's storage (the world's in-memory store): a project
 * skill shared through the organisation Skills Library as a Specs agent skill.
 *
 * Covers: **Publish to organisation** (an Editor; Commenters, Viewers, an organisation Viewer who is a project Editor
 * and another organisation refused; front matter that would not work; the library's review; the copy linked to its
 * library skill; a renamed copy publishing under its library skill's name), what coding agents never get (the
 * library's list, `mine`, a runner's list, install and For everyone), one name across both kinds of skill, **Add from
 * library** (approved Specs agent skills only, the copy's source and version, once per project, a coding agent skill, a
 * pending one, a deprecated one and another organisation's refused), a newer approved version on the copy, **Keep
 * mine**, **Update from source** (a stale revision refused and nothing kept; the text before in the history), **Merge
 * with mine** (the library's change and the project's own as agent suggestions, a passage both changed with an agent
 * comment, nothing changed until a person accepts, the agent's suggestions turned off), the kill switch, and the audit
 * rows and activity (ids and versions, never the text). Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createDb, type Db } from '@nexgile/db'
import { LibrarySkillDetail, LibrarySkillList, LibrarySkillOffers, LibrarySkills, MergeLibrarySkillResult, PublishSkillResult, SkillList, SkillSummary } from '@nexgile/platform-client'
import { packLibraryBundle } from '@nexgile/shared/skills/library-bundle'
import { yjsAdapter } from '@nexgile/spec-editor'
import { readSkillFrontMatter } from '@nexgile/spec-model/skills'
import * as Y from 'yjs'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { publishVersion, versionSkillText, type LibraryEnv } from '../../skills-library/service.ts'
import { librarySkillList } from '../../skills-library/store.ts'
import { startCollab, type CollabService } from '../collab/index.ts'
import { docOf, loadDocumentInTx, storeUpdates } from '../collab/persistence.ts'
import { libraryVersionName } from '../library-skills.ts'
import { createProjectDoc } from '../project-docs.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let sctx: SpecsContext
let collabDb: Db
let service: CollabService
const P = {} as Record<'owner' | 'orgAdmin' | 'editor' | 'commenter' | 'viewer' | 'orgViewer' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const run = Date.now().toString(36)

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'lsk')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.orgAdmin = c.members.A.admin
  P.orgViewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`lsk-${who}-${run}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  collabDb = await createDb({ url: w.t.url, env: 'test', poolMax: 8, acquireTimeoutMs: 3000, statementTimeoutMs: 5000 })
  const app = w.app({ config: { port: 0, internalPort: 0 } })
  service = await startCollab({ db: collabDb, config: { ...app.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300 }, logger: app.deps.logger, authenticator: app.deps.authenticator, audit: app.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry(), flags: w.deps.flags })
}, 120_000)

afterAll(async () => {
  // no skill text in any audit row of the organisation
  const audit = ((await w.t.admin`select details::text as t from audit_events where org_id = ${A}`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  expect(audit.includes('Name the field')).toBe(false)
  await service?.close()
  await collabDb?.close()
  await w?.close()
}, 60_000)

beforeEach(() => {
  // the per-person limits (publishes 20 an hour, restores 10 a minute) unused at the start of every test
  w.clock.now += 3_601_000
})

// ---- helpers ----

let keys = 0
const nextKey = () => `LS${(++keys).toString(36).toUpperCase().padStart(3, '0')}`

/** A private project of `orgId` with an editor, a commenter and a viewer, and A's organisation Viewer as its Editor (in A). */
async function aProject(orgId = A): Promise<string> {
  const ownerPerson = orgId === A ? P.owner : P.outsider
  const owner = { userId: ownerPerson.userId, source: 'person' as const }
  return w.t.db.withOrg(
    orgId,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Library', key: nextKey(), description: 'SSK-4', visibility: 'private' })
      if (orgId === A) {
        for (const who of ['editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner, project.id, P[who].userId, who)
        await putMember(tx, sctx, owner, project.id, P.orgViewer.userId, 'editor')
      }
      return project.id
    },
    { userId: ownerPerson.userId },
  )
}

/** A skill's text: front matter, a title and the paragraphs. */
const skillText = (name: string, paragraphs: readonly string[], description = 'Use when wording API errors.') =>
  `---\nname: ${name}\ndescription: "${description}"\ncategory: design\n---\n\n# API errors\n\n${paragraphs.join('\n\n')}\n`
const V1 = ['Say what went wrong in one sentence.', 'Name the field that was wrong.', 'Keep the request id in every answer.', 'Never show a stack trace.']

/** The text of a live document set to `markdown` the way a person does it here: a version of it, restored by `who` (restoring is an Admin's). */
async function setText(documentId: string, markdown: string, who: Person = P.owner): Promise<void> {
  const [doc] = (await w.t.admin`select project_id as "projectId", revision::int as revision from spec_documents where id = ${documentId}`) as Array<{ projectId: string; revision: number }>
  const versionId = Bun.randomUUIDv7()
  const sha = new Bun.CryptoHasher('sha256').update(markdown).digest('hex')
  await w.t.admin`
    insert into spec_document_versions (id, org_id, document_id, project_id, kind, name, markdown, markdown_sha256, created_by, created_at)
    values (${versionId}, ${A}, ${documentId}, ${doc!.projectId}, 'import', 'Test text', ${markdown}, ${sha}, ${who.userId}, ${new Date(w.clock.now)})`
  const res = await w.call(who, 'POST', `${org()}/document-versions/${versionId}/restore`, { revision: doc!.revision })
  if (res.status !== 200) throw new Error(`restore answered ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`)
}

/** A skill of the project made by its owner, with `markdown` as its text. */
async function aSkill(projectId: string, name: string, markdown: string): Promise<string> {
  const doc = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, { kind: 'skill', name, title: 'API errors', description: 'Use when wording API errors.' }), { userId: P.owner.userId })
  await setText(doc.id, markdown)
  return doc.id
}

async function skills(projectId: string, who: Person = P.editor): Promise<SkillSummary[]> {
  const res = await w.call(who, 'GET', `${org()}/spec-projects/${projectId}/skills`)
  expect(res.status).toBe(200)
  return SkillList.parse(res.body).items
}
const skillOf = async (projectId: string, documentId: string) => (await skills(projectId)).find((s) => s.id === documentId)
const publish = (projectId: string, documentId: string, who: Person = P.editor, revision?: number) =>
  w.call(who, 'POST', `${org()}/spec-projects/${projectId}/skills/${documentId}/publish`, revision === undefined ? undefined : { revision })
const published = async (projectId: string, documentId: string, who: Person = P.editor) => {
  const res = await publish(projectId, documentId, who)
  if (res.status !== 201) throw new Error(`publish answered ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`)
  return PublishSkillResult.parse(res.body)
}
const approve = async (skillId: string, version: number, who: Person = P.orgAdmin) => expect((await w.call(who, 'POST', `${org()}/skills/${skillId}/versions/${version}/approve`)).status).toBe(200)
const offers = async (projectId: string, who: Person = P.editor) => {
  const res = await w.call(who, 'GET', `${org()}/spec-projects/${projectId}/skills/library`)
  return { status: res.status, items: res.status === 200 ? LibrarySkillOffers.parse(res.body).items : [] }
}
const add = (projectId: string, skillId: string, who: Person = P.editor) => w.call(who, 'POST', `${org()}/spec-projects/${projectId}/skills/library`, { skillId })
const added = async (projectId: string, skillId: string) => {
  const res = await add(projectId, skillId)
  if (res.status !== 201) throw new Error(`add answered ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`)
  return SkillSummary.parse(res.body)
}
const update = (projectId: string, documentId: string, revision: number, who: Person = P.editor) => w.call(who, 'POST', `${org()}/spec-projects/${projectId}/skills/${documentId}/library/update`, { revision })
const merge = (projectId: string, documentId: string, version: number, who: Person = P.editor) => w.call(who, 'POST', `${org()}/spec-projects/${projectId}/skills/${documentId}/library/merge`, { version })
const keep = (projectId: string, documentId: string, version: number, who: Person = P.editor) => w.call(who, 'POST', `${org()}/spec-projects/${projectId}/skills/${documentId}/library/keep`, { version })
const textOf = async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown
const revisionOf = async (documentId: string) => ((await w.t.admin`select revision::int as r from spec_documents where id = ${documentId}`) as Array<{ r: number }>)[0]!.r
const verbsOf = async (projectId: string) => ((await w.t.admin`select verb from spec_activity where project_id = ${projectId} order by id`) as Array<{ verb: string }>).map((r) => r.verb)
const errorOf = (res: { status: number; body: any }) => [res.status, res.body?.error?.code]
/** The SKILL.md of a stored library version. */
async function libraryText(skillId: string, version: number): Promise<string> {
  const [v] = (await w.t.admin`select object_id as "objectId", sha256 from library_skill_versions where skill_id = ${skillId} and version = ${version}`) as Array<{ objectId: string; sha256: string }>
  return versionSkillText(w.deps.objects, A, v!)
}

/** A coding agent skill of A's library, published by A's editor from the desktop through the service (version 1, approved by the admin). */
async function aCodingSkill(name: string): Promise<string> {
  const env: LibraryEnv = {
    db: w.t.db,
    objects: w.deps.objects,
    audit: w.deps.auditSink,
    notifier: w.deps.notifier,
    metrics: { publish: w.deps.metrics.skillsLibraryPublish, bundleBytes: w.deps.metrics.skillsLibraryBundleBytes },
    log: w.deps.logger,
  }
  const actor = { userId: P.editor.userId, reviewer: false, auditActor: { type: 'user' as const, id: P.editor.userId }, meta: { requestId: null, ip: null, userAgent: null } }
  const tar = packLibraryBundle(name, [{ path: 'SKILL.md', bytes: new TextEncoder().encode(`---\nname: ${name}\ndescription: Writes the release notes\n---\n# ${name}\n\nWrite them.\n`) }])
  const out = await publishVersion(env, actor, { orgId: A, tar, from: { kind: 'desktop', source: 'workspace' } })
  await approve(out.skill.id, 1)
  return out.skill.id
}

async function setLibraryFlag(on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    'specs.skills_library',
    (before) => {
      const { denyOrgs, ...rest } = before ?? { enabled: true }
      const deny = (denyOrgs ?? []).filter((id) => id !== A)
      if (!on) deny.push(A)
      return deny.length > 0 ? { ...rest, denyOrgs: deny } : rest
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: on ? 'SSK-4 test: library on' : 'SSK-4 test: library off' },
  )
  await w.deps.flags.refresh()
}

async function setDraftingFlag(on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    'specs.agent_drafting',
    (before) => {
      const { denyOrgs, ...rest } = before ?? { enabled: true }
      const deny = (denyOrgs ?? []).filter((id) => id !== A)
      if (!on) deny.push(A)
      return deny.length > 0 ? { ...rest, denyOrgs: deny } : rest
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: on ? 'SSK-4 test: drafting on' : 'SSK-4 test: drafting off' },
  )
  await w.deps.flags.refresh()
}

// ---- Publish to organisation ----

describe('Publish to organisation', () => {
  test("an Editor publishes the project's skill as a Specs agent skill: reviewed by the library, linked to the copy, audited without its text", async () => {
    const projectId = await aProject()
    const name = `api-errors-${run}-a`
    const docId = await aSkill(projectId, name, skillText(name, V1))

    // rights: Commenters, Viewers and an organisation Viewer (a project Editor, lowered to Viewer) cannot; another organisation gets 404
    for (const who of ['commenter', 'viewer', 'orgViewer'] as const) expect({ who, status: (await publish(projectId, docId, P[who])).status }).toEqual({ who, status: 403 })
    expect((await publish(projectId, docId, P.outsider)).status).toBe(404)
    expect((await w.call(P.outsider, 'POST', `${org(B)}/spec-projects/${projectId}/skills/${docId}/publish`)).status).toBe(404)
    expect((await w.call(null, 'POST', `${org()}/spec-projects/${projectId}/skills/${docId}/publish`)).status).toBe(401)
    // a document that is not a skill of this project
    const other = await aProject()
    expect((await publish(other, docId)).status).toBe(404)

    const out = await published(projectId, docId)
    expect(out.librarySkill).toMatchObject({ name, state: 'active', approvedVersion: null })
    expect(out.version).toMatchObject({ version: 1, review: 'pending', publishedBy: P.editor.userId, publishedFrom: { kind: 'specs_project', specsProjectId: projectId, source: 'project' } })
    expect(out.skill).toMatchObject({ id: docId, source: `library/${out.librarySkill.id}`, sourceVersion: 1, newerVersion: null, library: { skillId: out.librarySkill.id, name, state: 'active' } })
    // stored as one file, the skill's text
    expect(await libraryText(out.librarySkill.id, 1)).toBe(await textOf(docId))
    const [row] = (await w.t.admin`select target from library_skills where id = ${out.librarySkill.id}`) as Array<{ target: string }>
    expect(row!.target).toBe('specs_agent')

    // the library's own row, and the project's
    const lib = (await auditRows(w.t.admin, A, 'skills.version_published')).find((a) => a.target_id === out.librarySkill.id)
    expect(lib?.details).toMatchObject({ version: 1, review: 'pending', from: 'specs_project', source: 'project', target: 'specs_agent', fileCount: 1 })
    const mine = (await auditRows(w.t.admin, A, 'specs.skill.published')).filter((a) => a.target_id === docId)
    expect(mine.map((a) => [a.actor_id, a.details])).toEqual([[P.editor.userId, { project_id: projectId, library_skill_id: out.librarySkill.id, version: 1, review: 'pending' }]])
    expect((await verbsOf(projectId)).at(-1)).toBe('specs.skill.published')

    // the library's pages: an Admin sees the pending version, and the skill says it is for the Specs agent
    const detail = await w.call(P.orgAdmin, 'GET', `${org()}/skills/${out.librarySkill.id}`)
    expect(LibrarySkillDetail.parse(detail.body)).toMatchObject({ target: 'specs_agent', versions: [{ version: 1, review: 'pending' }] })

    // nobody approves their own; the Admin does, then a second publish of the edited text is version 2
    expect(errorOf(await w.call(P.editor, 'POST', `${org()}/skills/${out.librarySkill.id}/versions/1/approve`))).toEqual([403, 'forbidden'])
    await approve(out.librarySkill.id, 1)
    await setText(docId, skillText(name, [...V1, 'Answer in the language of the request.']))
    const v2 = await published(projectId, docId)
    expect([v2.librarySkill.id, v2.version.version, v2.skill.sourceVersion, v2.skill.newerVersion]).toEqual([out.librarySkill.id, 2, 2, null])
    expect(await libraryText(out.librarySkill.id, 2)).toContain('Answer in the language of the request.')
  })

  test('what goes out is the text that stood there when the person was asked: not what somebody else wrote since', async () => {
    const projectId = await aProject()
    const name = `read-first-${run}`
    const docId = await aSkill(projectId, name, skillText(name, V1))
    const asked = await revisionOf(docId)

    // somebody else changes it while the question stands open: nothing is published, and the answer names the text that stands there now
    await setText(docId, skillText(name, [...V1, 'Written by somebody else.']))
    const now = await revisionOf(docId)
    expect(now).toBeGreaterThan(asked)
    const refused = await publish(projectId, docId, P.editor, asked)
    expect(errorOf(refused)).toEqual([409, 'stale_revision'])
    expect(refused.body.error.details).toEqual({ revision: now })
    expect((await skillOf(projectId, docId))?.source).toBeNull()
    expect(((await w.t.admin`select count(*)::int as n from library_skills where name = ${name}`) as Array<{ n: number }>)[0]!.n).toBe(0)
    expect(await verbsOf(projectId)).not.toContain('specs.skill.published')
    // a text that is not there yet is none that anybody has read
    expect(errorOf(await publish(projectId, docId, P.editor, now + 1))).toEqual([409, 'stale_revision'])

    // the second press is about the text of now
    const res = await publish(projectId, docId, P.editor, now)
    expect(res.status).toBe(201)
    const out = PublishSkillResult.parse(res.body)
    expect(await libraryText(out.librarySkill.id, 1)).toContain('Written by somebody else.')

    // what the person wrote themself is no change of somebody else: it is stored a moment after they typed it
    await setText(docId, skillText(name, [...V1, 'Written by the one who publishes.']), P.owner)
    const own = await publish(projectId, docId, P.owner, now)
    expect(own.status).toBe(201)
    expect(await libraryText(out.librarySkill.id, 2)).toContain('Written by the one who publishes.')
    // but it is for everybody else
    expect(errorOf(await publish(projectId, docId, P.editor, now))).toEqual([409, 'stale_revision'])
  })

  test('what was typed a moment ago counts before the stored text follows: the own words go out, those of somebody else stop it', async () => {
    const projectId = await aProject()
    const name = `just-typed-${run}`
    const docId = await aSkill(projectId, name, skillText(name, V1))
    const asked = await revisionOf(docId)
    /** The text that stands there was written an hour before its revision: what was stored in the five seconds before one counts as after it. */
    const anHourLater = async () => {
      await w.t.admin`update spec_document_updates set created_at = created_at - interval '1 hour' where document_id = ${docId}`
      await w.t.admin`update spec_document_snapshots set created_at = created_at - interval '1 hour' where document_id = ${docId}`
    }
    await anHourLater()
    /** Words at the end of the text, stored as an open page stores them; the document's Markdown follows two seconds later. */
    const types = async (who: Person, words: string) => {
      const loaded = await w.t.db.withOrg(A, (tx) => loadDocumentInTx(tx, docId), { userId: who.userId })
      const doc = docOf(loaded!)
      const before = Y.encodeStateVector(doc)
      yjsAdapter.edit(doc, 'skill', (tr) => tr.insertText(words, tr.doc.content.size - 1), 'typing')
      expect(await storeUpdates(w.t.db, A, docId, [{ update: Y.encodeStateAsUpdate(doc, before), actorUserId: who.userId, source: 'person' }], [])).toMatchObject({ stored: true })
      expect(await textOf(docId)).not.toContain(words)
    }

    await types(P.editor, ' Typed by the one who publishes.')
    const mine = await publish(projectId, docId, P.editor, asked)
    expect(mine.status).toBe(201)
    const { librarySkill } = PublishSkillResult.parse(mine.body)
    expect(await libraryText(librarySkill.id, 1)).toContain('Typed by the one who publishes.')
    const now = await revisionOf(docId)
    expect(now).toBe(asked + 1)

    await anHourLater()
    await types(P.owner, ' Typed by somebody else.')
    expect(errorOf(await publish(projectId, docId, P.editor, now))).toEqual([409, 'stale_revision'])
    const versions = (await w.t.admin`select version from library_skill_versions where skill_id = ${librarySkill.id}`) as Array<{ version: number }>
    expect(versions.map((v) => Number(v.version))).toEqual([1])
  })

  test('front matter that would not work is refused, and a name a coding agent skill holds is taken (both ways)', async () => {
    const projectId = await aProject()
    const bad = await aSkill(projectId, `no-description-${run}`, `---\nname: no-description-${run}\ncategory: design\n---\n\n# No description\n`)
    const res = await publish(projectId, bad)
    expect(errorOf(res)).toEqual([422, 'skill_front_matter_invalid'])
    expect(res.body.error.details).toEqual({ issues: ['description_required'] })

    const shared = `release-notes-${run}`
    await aCodingSkill(shared)
    const same = await aSkill(projectId, shared, skillText(shared, V1))
    const taken = await publish(projectId, same)
    expect(errorOf(taken)).toEqual([409, 'name_taken'])
    expect(taken.body.error.details).toEqual({ name: shared, target: 'coding_agent' })
    expect((await skillOf(projectId, same))?.source).toBeNull()

    // and the desktop cannot publish under a Specs agent skill's name
    const specsName = `specs-only-${run}`
    const specsDoc = await aSkill(projectId, specsName, skillText(specsName, V1))
    await published(projectId, specsDoc)
    const env: LibraryEnv = { db: w.t.db, objects: w.deps.objects, audit: w.deps.auditSink, notifier: w.deps.notifier, metrics: { publish: w.deps.metrics.skillsLibraryPublish, bundleBytes: w.deps.metrics.skillsLibraryBundleBytes }, log: w.deps.logger }
    const actor = { userId: P.editor.userId, reviewer: false, auditActor: { type: 'user' as const, id: P.editor.userId }, meta: { requestId: null, ip: null, userAgent: null } }
    const tar = packLibraryBundle(specsName, [{ path: 'SKILL.md', bytes: new TextEncoder().encode(`---\nname: ${specsName}\ndescription: x\n---\n# x\n`) }])
    await expect(publishVersion(env, actor, { orgId: A, tar, from: { kind: 'desktop', source: 'workspace' } })).rejects.toMatchObject({ code: 'name_taken', details: { name: specsName, target: 'specs_agent' } })
  })

  test('coding agents never get a Specs agent skill: not in the library list, mine or a runner, never installed or For everyone', async () => {
    const projectId = await aProject()
    const name = `specs-hidden-${run}`
    const docId = await aSkill(projectId, name, skillText(name, V1))
    const out = await published(projectId, docId)
    await approve(out.librarySkill.id, 1)

    const list = async (query = '') => LibrarySkills.parse((await w.call(P.editor, 'GET', `${org()}/skills${query}`)).body).skills.map((s) => s.name)
    expect(await list(`?query=${name}`)).toEqual([])
    expect(await list(`?query=${name}&target=specs_agent`)).toEqual([name])
    expect(await list(`?target=coding_agent&query=${name}`)).toEqual([])

    expect(errorOf(await w.call(P.editor, 'POST', `${org()}/me/skills/${out.librarySkill.id}/install`))).toEqual([409, 'conflict'])
    const everyone = await w.call(P.orgAdmin, 'PATCH', `${org()}/skills/${out.librarySkill.id}`, { forEveryone: true })
    expect(errorOf(everyone)).toEqual([409, 'conflict'])
    expect(everyone.body.error.details).toEqual({ reason: 'specs_agent_skill' })
    // what the desktop and a workspace's runner load: never this skill, even if a row said it was For everyone
    await w.t.admin`update library_skills set for_everyone = true where id = ${out.librarySkill.id}`
    const mine = LibrarySkillList.parse((await w.call(P.editor, 'GET', `${org()}/me/library-skills`)).body)
    expect(mine.skills.map((s) => s.name)).not.toContain(name)
    const loaded = await w.t.db.withOrg(A, (tx) => librarySkillList(tx, { userId: P.editor.userId }), { userId: P.editor.userId })
    expect(loaded.skills.map((s) => s.name)).not.toContain(name)
    await w.t.admin`update library_skills set for_everyone = false where id = ${out.librarySkill.id}`
  })

  test('a renamed copy publishes under its library skill; a second copy of it in the project stays the team\'s own', async () => {
    const projectId = await aProject()
    const name = `renamed-${run}`
    const first = await aSkill(projectId, name, skillText(name, V1))
    const out = await published(projectId, first)
    await approve(out.librarySkill.id, 1)
    // the team renames its copy: a publish still versions the library skill, under the library's name
    expect((await w.call(P.editor, 'PATCH', `${org()}/documents/${first}`, { name: `our-${name}` })).status).toBe(200)
    const v2 = await published(projectId, first)
    expect([v2.librarySkill.id, v2.librarySkill.name, v2.version.version]).toEqual([out.librarySkill.id, name, 2])
    expect(readSkillFrontMatter(await libraryText(out.librarySkill.id, 2)).name).toBe(name)
    // another skill of the project with the library skill's name versions it too, and stays the team's own
    const second = await aSkill(projectId, name, skillText(name, [...V1, 'A second take.']))
    const v3 = await published(projectId, second)
    expect([v3.librarySkill.id, v3.version.version, v3.skill.source, v3.skill.library]).toEqual([out.librarySkill.id, 3, null, null])
  })
})

// ---- Add from library ----

describe('Add from library', () => {
  test('offers approved Specs agent skills the project lacks; the copy records its source and version; once per project', async () => {
    const from = await aProject()
    const name = `shared-${run}`
    const docId = await aSkill(from, name, skillText(name, V1))
    const out = await published(from, docId)
    const skillId = out.librarySkill.id
    const coding = await aCodingSkill(`coding-${run}`)

    const projectId = await aProject()
    // pending: not offered, not added
    expect((await offers(projectId)).items.map((o) => o.skillId)).not.toContain(skillId)
    expect((await add(projectId, skillId)).status).toBe(404)
    await approve(skillId, 1)

    // every member reads the offers; the publishing project has its copy already
    for (const who of ['viewer', 'commenter', 'editor'] as const) expect((await offers(projectId, P[who])).items.find((o) => o.skillId === skillId)).toMatchObject({ name, version: 1, description: 'Use when wording API errors.' })
    expect((await offers(from)).items.map((o) => o.skillId)).not.toContain(skillId)
    expect((await offers(projectId)).items.map((o) => o.skillId)).not.toContain(coding)
    expect((await w.call(P.outsider, 'GET', `${org()}/spec-projects/${projectId}/skills/library`)).status).toBe(404)

    // rights: as making any project document
    for (const who of ['commenter', 'viewer', 'orgViewer'] as const) expect({ who, status: (await add(projectId, skillId, P[who])).status }).toEqual({ who, status: 403 })
    expect((await add(projectId, skillId, P.outsider)).status).toBe(404)
    // a coding agent skill, an unknown id and another organisation's skill: 404
    expect((await add(projectId, coding)).status).toBe(404)
    expect((await add(projectId, crypto.randomUUID())).status).toBe(404)
    const inB = await aProject(B)
    expect((await w.call(P.outsider, 'POST', `${org(B)}/spec-projects/${inB}/skills/library`, { skillId })).status).toBe(404)

    const copy = await added(projectId, skillId)
    expect(copy).toMatchObject({ name, source: `library/${skillId}`, sourceVersion: 1, newerVersion: null, library: { skillId, name, state: 'active' }, protected: false })
    expect(await textOf(copy.id)).toBe(await libraryText(skillId, 1))
    expect((await verbsOf(projectId)).at(-1)).toBe('specs.project_document.created')
    expect(errorOf(await add(projectId, skillId))).toEqual([409, 'skill_present'])
    expect((await offers(projectId)).items.map((o) => o.skillId)).not.toContain(skillId)

    // deleted, it is offered again, and added back as `-2` (the deleted copy keeps its name)
    expect((await w.call(P.editor, 'DELETE', `${org()}/spec-projects/${projectId}/skills/${copy.id}`)).status).toBe(204)
    expect((await offers(projectId)).items.map((o) => o.skillId)).toContain(skillId)
    const again = await added(projectId, skillId)
    expect(again.name).toBe(`${name}-2`)
    expect(readSkillFrontMatter(await textOf(again.id)).name).toBe(`${name}-2`)

    // deprecated: not offered, not added
    const third = await aProject()
    expect((await w.call(P.orgAdmin, 'POST', `${org()}/skills/${skillId}/deprecate`)).status).toBe(200)
    expect((await offers(third)).items.map((o) => o.skillId)).not.toContain(skillId)
    expect((await add(third, skillId)).status).toBe(404)
    // and the copies say so, with nothing newer
    expect(await skillOf(projectId, again.id)).toMatchObject({ library: { state: 'deprecated' }, newerVersion: null })
  })

  test('a library skill named with all 64 characters, added where its name is taken: the copy is cut to fit `-2`', async () => {
    const from = await aProject()
    const name = `long-${run}-`.padEnd(63, 'x') + 'y'
    expect(name.length).toBe(64)
    const skillId = (await published(from, await aSkill(from, name, skillText(name, V1)))).librarySkill.id
    await approve(skillId, 1)
    const projectId = await aProject()
    await aSkill(projectId, name, skillText(name, ['The team wrote this one.']))
    const copy = await added(projectId, skillId)
    expect(copy.name).toBe(`${name.slice(0, 62)}-2`)
    expect(copy.name.length).toBe(64)
    expect(copy.issues).toEqual([])
    expect(readSkillFrontMatter(await textOf(copy.id)).name).toBe(copy.name)
  })
})

// ---- a newer version: Keep mine, Update from source, Merge with mine ----

/** A library skill published from a project of its own and approved at version 1, with a copy in a second project. */
async function sharedWithCopy(stem: string) {
  const from = await aProject()
  const name = `${stem}-${run}`
  const sourceDoc = await aSkill(from, name, skillText(name, V1))
  const skillId = (await published(from, sourceDoc)).librarySkill.id
  await approve(skillId, 1)
  const projectId = await aProject()
  const copy = await added(projectId, skillId)
  /** The source project's next version, pending review. */
  const pending = async (paragraphs: readonly string[]) => {
    await setText(sourceDoc, skillText(name, paragraphs))
    return (await published(from, sourceDoc)).version.version
  }
  /** The source project's next version, approved. */
  const next = async (paragraphs: readonly string[]) => {
    const version = await pending(paragraphs)
    await approve(skillId, version)
    return version
  }
  return { name, skillId, projectId, copy, next, pending }
}

describe('a newer version', () => {
  test('shows on the copy; Keep mine hides it until the next one; rights', async () => {
    const s = await sharedWithCopy('keep')
    expect(errorOf(await keep(s.projectId, s.copy.id, 1))).toEqual([409, 'skill_up_to_date'])
    expect(await s.next([...V1, 'Version two.'])).toBe(2)
    expect(await skillOf(s.projectId, s.copy.id)).toMatchObject({ sourceVersion: 1, newerVersion: 2 })
    for (const who of ['commenter', 'viewer', 'orgViewer'] as const) expect({ who, status: (await keep(s.projectId, s.copy.id, 2, P[who])).status }).toEqual({ who, status: 403 })
    expect((await keep(s.projectId, s.copy.id, 2, P.outsider)).status).toBe(404)
    const kept = await keep(s.projectId, s.copy.id, 2)
    expect(kept.status).toBe(200)
    expect(SkillSummary.parse(kept.body)).toMatchObject({ sourceVersion: 1, newerVersion: null })
    expect((await verbsOf(s.projectId)).at(-1)).toBe('specs.skill.library_kept')
    expect((await auditRows(w.t.admin, A, 'specs.skill.library_kept')).filter((a) => a.target_id === s.copy.id).map((a) => a.details)).toEqual([{ project_id: s.projectId, library_skill_id: s.skillId, version: 2 }])
    expect(errorOf(await keep(s.projectId, s.copy.id, 2))).toEqual([409, 'skill_up_to_date'])
    // the next approved version shows again; a pending one does not
    expect(await s.pending([...V1, 'Version three.'])).toBe(3)
    expect(await skillOf(s.projectId, s.copy.id)).toMatchObject({ newerVersion: null })
    expect(await s.next([...V1, 'Version four.'])).toBe(4)
    expect(await skillOf(s.projectId, s.copy.id)).toMatchObject({ sourceVersion: 1, newerVersion: 4 })
    // a version that is not the copy's own library skill's, or a document that is no copy: 404
    const own = await aSkill(s.projectId, `own-${run}`, skillText(`own-${run}`, V1))
    expect((await keep(s.projectId, own, 2)).status).toBe(404)
  })

  test('Update from source: the newest approved text as a version of the person, the text before in the history; a stale revision changes nothing', async () => {
    const s = await sharedWithCopy('update')
    expect(errorOf(await update(s.projectId, s.copy.id, await revisionOf(s.copy.id)))).toEqual([409, 'skill_up_to_date'])
    await s.next(['Say what went wrong in one sentence.', 'Name the field that was wrong, in backticks.', 'Keep the request id in every answer.', 'Never show a stack trace.'])
    for (const who of ['commenter', 'viewer'] as const) expect({ who, status: (await update(s.projectId, s.copy.id, await revisionOf(s.copy.id), P[who])).status }).toEqual({ who, status: 403 })
    const before = await textOf(s.copy.id)
    const versionsBefore = Number(((await w.t.admin`select count(*)::int as n from spec_document_versions where document_id = ${s.copy.id}`) as Array<{ n: number }>)[0]!.n)
    expect(errorOf(await update(s.projectId, s.copy.id, (await revisionOf(s.copy.id)) + 1))).toEqual([409, 'stale_revision'])
    expect(await textOf(s.copy.id)).toBe(before)
    expect(Number(((await w.t.admin`select count(*)::int as n from spec_document_versions where document_id = ${s.copy.id}`) as Array<{ n: number }>)[0]!.n)).toBe(versionsBefore)

    const res = await update(s.projectId, s.copy.id, await revisionOf(s.copy.id))
    expect(res.status).toBe(200)
    expect(SkillSummary.parse(res.body)).toMatchObject({ sourceVersion: 2, newerVersion: null, library: { skillId: s.skillId } })
    expect(await textOf(s.copy.id)).toBe(await libraryText(s.skillId, 2))
    const names = ((await w.t.admin`select name from spec_document_versions where document_id = ${s.copy.id} and name is not null order by created_at, id`) as Array<{ name: string }>).map((r) => r.name)
    expect(names).toEqual(expect.arrayContaining([libraryVersionName(2), 'Before restore']))
    expect(await verbsOf(s.projectId)).toContain('specs.skill.library_updated')
    expect((await auditRows(w.t.admin, A, 'specs.skill.library_updated')).filter((a) => a.target_id === s.copy.id).map((a) => [a.actor_id, a.details])).toEqual([[P.editor.userId, { project_id: s.projectId, library_skill_id: s.skillId, version: 2 }]])
  })

  test("Merge with mine: the library's changes as agent suggestions, a passage both changed with an agent comment, nothing changed until accepted", async () => {
    const s = await sharedWithCopy('merge')
    // the team changes the second paragraph; the library then changes it too, and the last one
    const ours = ['Say what went wrong in one sentence.', 'Name the field and the value that were wrong.', 'Keep the request id in every answer.', 'Never show a stack trace.']
    await setText(s.copy.id, skillText(s.name, ours))
    const mineText = await textOf(s.copy.id)
    expect(errorOf(await merge(s.projectId, s.copy.id, 2))).toEqual([409, 'skill_up_to_date'])
    await s.next(['Say what went wrong in one sentence.', 'Name the field that was wrong, in backticks.', 'Keep the request id in every answer.', 'Never show a stack trace or a query.'])
    for (const who of ['commenter', 'viewer'] as const) expect({ who, status: (await merge(s.projectId, s.copy.id, 2, P[who])).status }).toEqual({ who, status: 403 })
    expect((await merge(s.projectId, s.copy.id, 2, P.outsider)).status).toBe(404)

    // the agent's suggestions turned off: refused, and the copy still holds version 1
    await setDraftingFlag(false)
    try {
      expect(errorOf(await merge(s.projectId, s.copy.id, 2))).toEqual([403, 'feature_disabled'])
    } finally {
      await setDraftingFlag(true)
    }
    expect(await skillOf(s.projectId, s.copy.id)).toMatchObject({ sourceVersion: 1, newerVersion: 2 })

    const res = await merge(s.projectId, s.copy.id, 2)
    expect(res.status).toBe(200)
    const out = MergeLibrarySkillResult.parse(res.body)
    expect(out).toMatchObject({ version: 2, suggestions: 2, conflicts: 1, skipped: 0, skill: { sourceVersion: 2, newerVersion: null } })
    expect(await textOf(s.copy.id)).toBe(mineText)

    const suggestions = (await w.t.admin`select id, source, source_key as "sourceKey", author_user_id as "author", status, note from spec_suggestions where document_id = ${s.copy.id} order by created_at, id`) as Array<{ id: string; source: string; sourceKey: string; author: string; status: string; note: string | null }>
    expect(suggestions.map((x) => [x.source, x.status, x.author])).toEqual([
      ['agent', 'pending', P.editor.userId],
      ['agent', 'pending', P.editor.userId],
    ])
    expect(suggestions.every((x) => x.sourceKey.includes(`library:${s.skillId}:2`))).toBe(true)
    expect(suggestions.filter((x) => x.note?.includes('changed this passage while this project changed it too')).length).toBe(1)
    const threads = (await w.t.admin`
      select t.anchor, c.source, c.body from spec_comment_threads t join spec_comments c on c.thread_id = t.id
      where t.document_id = ${s.copy.id}`) as Array<{ anchor: { type: string }; source: string; body: string }>
    expect(threads.length).toBe(1)
    expect(threads[0]).toMatchObject({ source: 'agent', anchor: { type: 'range' } })
    expect(threads[0]!.body).toContain('Name the field that was wrong, in backticks.')
    expect((await auditRows(w.t.admin, A, 'specs.skill.library_merged')).filter((a) => a.target_id === s.copy.id).map((a) => a.details)).toEqual([
      { project_id: s.projectId, library_skill_id: s.skillId, version: 2, suggestions: 2, conflicts: 1, skipped: 0 },
    ])
    expect(errorOf(await merge(s.projectId, s.copy.id, 2))).toEqual([409, 'skill_up_to_date'])

    // a person accepts both: the copy has the library's text, the front matter its own
    for (const x of suggestions) expect((await w.call(P.editor, 'POST', `${org()}/suggestions/${x.id}/accept`)).status).toBe(200)
    const merged = await textOf(s.copy.id)
    expect(merged).toContain('Name the field that was wrong, in backticks.')
    expect(merged).toContain('Never show a stack trace or a query.')
    expect(merged).not.toContain('Name the field and the value that were wrong.')
    expect(readSkillFrontMatter(merged).name).toBe(s.name)
  })

  test("an unedited copy's merge offers the library's change without a conflict", async () => {
    const s = await sharedWithCopy('merge-clean')
    await s.next([...V1.slice(0, 3), 'Never show a stack trace or a query.'])
    const out = MergeLibrarySkillResult.parse((await merge(s.projectId, s.copy.id, 2)).body)
    expect(out).toMatchObject({ suggestions: 1, conflicts: 0, skipped: 0 })
    expect(Number(((await w.t.admin`select count(*)::int as n from spec_comment_threads where document_id = ${s.copy.id}`) as Array<{ n: number }>)[0]!.n)).toBe(0)
  })
})

// ---- the kill switch ----

describe('the library turned off', () => {
  test('publish, the offers, add, update and merge answer feature_disabled; no newer version is offered; Keep mine works', async () => {
    const s = await sharedWithCopy('off')
    await s.next([...V1, 'Version two.'])
    const projectId = await aProject()
    const name = `off-own-${run}`
    const own = await aSkill(projectId, name, skillText(name, V1))
    await setLibraryFlag(false)
    try {
      expect(errorOf(await publish(projectId, own))).toEqual([403, 'feature_disabled'])
      expect(errorOf(await w.call(P.editor, 'GET', `${org()}/spec-projects/${projectId}/skills/library`))).toEqual([403, 'feature_disabled'])
      expect(errorOf(await add(projectId, s.skillId))).toEqual([403, 'feature_disabled'])
      expect(errorOf(await update(s.projectId, s.copy.id, await revisionOf(s.copy.id)))).toEqual([403, 'feature_disabled'])
      expect(errorOf(await merge(s.projectId, s.copy.id, 2))).toEqual([403, 'feature_disabled'])
      expect(await skillOf(s.projectId, s.copy.id)).toMatchObject({ sourceVersion: 1, newerVersion: null, library: { skillId: s.skillId } })
      expect((await keep(s.projectId, s.copy.id, 2)).status).toBe(200)
    } finally {
      await setLibraryFlag(true)
    }
    expect(await skillOf(s.projectId, s.copy.id)).toMatchObject({ newerVersion: null })
    expect((await publish(projectId, own)).status).toBe(201)
  })
})
