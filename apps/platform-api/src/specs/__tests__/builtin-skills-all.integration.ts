/**
 * QAL (#1865) on PostgreSQL: **Bring skills up to date** (`builtin-skills-all.ts`), with a test catalogue: last week's skills and today's.
 * A copy that nobody changed takes the new text, whether somebody ever opened it or not; one that the team changed, kept, or has a
 * suggestion for stays, as one that somebody was faster with; the asked skills are added, and one the team deleted is said to be one;
 * no room, a failure in the middle, two presses at once, a first opening at the same moment, rights and another organisation. Run by
 * `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createDb, type Db } from '@nexgile/db'
import { BuiltinSkillList, SkillList, UpdatedBuiltinSkills, type SkillSummary } from '@nexgile/platform-client'
import { yjsAdapter } from '@nexgile/spec-editor'
import { BUILTIN_SKILLS, type BuiltinSkill } from '@nexgile/spec-model/skills/builtin'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { useCatalogueForTests } from '../builtin-skills.ts'
import { readLiveDocument, startCollab, type CollabService } from '../collab/index.ts'
import { docOf, loadDocument } from '../collab/persistence.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
let collabDb: Db
let service: CollabService
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'viewer' | 'outsider', Person>
const sha = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

const skill = (name: string, version: number, body: string, title = 'The plan'): BuiltinSkill => ({
  source: `builtin/${name}`,
  name,
  title,
  description: 'Use when the team asks for it.',
  category: 'work_items',
  version,
  protected: false,
  markdown: `---\nname: ${name}\ndescription: "Use when the team asks for it."\ncategory: work_items\n---\n\n# ${title}\n\n${body}\n`,
})
/** What the release of last week shipped, and what today's does: a newer text of the plan and of the review, and one skill more. */
const RULES = BUILTIN_SKILLS.filter((s) => s.protected)
const LAST_WEEK = [...RULES, skill('t-plan', 1, 'Plan in steps.'), skill('t-review', 1, 'Read it again.', 'The review')]
const TODAY = [...RULES, skill('t-plan', 2, 'Plan in steps, each with an owner.', 'The phase plan'), skill('t-review', 3, 'Read it twice.', 'The review'), skill('t-new', 1, 'Say what is new.', 'The news')]
const [OLD_PLAN, PLAN, REVIEW] = [LAST_WEEK, TODAY, TODAY].map((list, i) => list.find((s) => s.name === (i === 2 ? 't-review' : 't-plan'))!) as [BuiltinSkill, BuiltinSkill, BuiltinSkill]

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'bsa')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`bsa-${who}-${Date.now().toString(36)}@a.test`)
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
  useCatalogueForTests(LAST_WEEK)
  w.clock.now += 3_601_000
})

let keys = 0
/** A project of last week, with an editor, a commenter and a viewer; today's release is there afterwards. */
async function aProject(before?: (projectId: string) => Promise<void>): Promise<string> {
  useCatalogueForTests(LAST_WEEK)
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const { id } = await createProject(tx, sctx, owner, { name: 'Last week', key: `BA${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, visibility: 'private' })
      for (const who of ['editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner, id, P[who].userId, who)
      return id
    },
    { userId: P.owner.userId },
  )
  await before?.(projectId)
  useCatalogueForTests(TODAY)
  return projectId
}

interface Row { id: string; name: string; title: string; markdown: string; sha: string; revision: number; version: number; kept: number | null; isDeleted: boolean }
const rowsOf = async (projectId: string, name: string) =>
  (await w.t.admin`select id, name, title, markdown, markdown_sha256 as sha, revision::int as revision, skill_source_version as version, skill_kept_version as kept, deleted_at is not null as "isDeleted"
    from spec_documents where project_id = ${projectId} and skill_source = ${`builtin/${name}`} order by created_at, id`) as Row[]
const only = async (projectId: string, name: string): Promise<Row> => {
  const rows = await rowsOf(projectId, name)
  expect(rows).toHaveLength(1)
  return rows[0]!
}
const lines = async (projectId: string) =>
  (await w.t.admin`select verb, source, actor_user_id as actor, data from spec_activity where project_id = ${projectId} and verb not in ('specs.project.created', 'specs.member.added') order by id`) as Array<{ verb: string; source: string; actor: string | null; data: unknown }>
const versionsOf = async (documentId: string) =>
  (await w.t.admin`select kind, name, markdown, revision::int as revision, created_by as by from spec_document_versions where document_id = ${documentId} order by created_at, id`) as Array<{ kind: string; name: string | null; markdown: string; revision: number | null; by: string | null }>
const skillsPath = (projectId: string) => `/api/v1/orgs/${A}/spec-projects/${projectId}/skills`
const list = async (projectId: string): Promise<SkillSummary[]> => SkillList.parse((await w.call(P.owner, 'GET', skillsPath(projectId))).body).items
const missing = async (projectId: string) => BuiltinSkillList.parse((await w.call(P.viewer, 'GET', `${skillsPath(projectId)}/builtin`)).body).items.map((s) => [s.source, s.deleted ?? false])
/** What the page asks for: every copy with a newer version that nobody changed, as it is now. */
const asked = async (projectId: string) => (await list(projectId)).filter((s) => s.newerVersion !== null && s.changedHere === false).map((s) => ({ id: s.id, revision: s.revision }))
const bring = (projectId: string, body: { update?: Array<{ id: string; revision: number }>; add?: string[] }, who: Person = P.editor) => w.call(who, 'POST', `${skillsPath(projectId)}/builtin/update`, { update: [], add: [], ...body })
const done = (res: { status: number; body: unknown }) => {
  expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
  return UpdatedBuiltinSkills.parse(res.body)
}
const live = (documentId: string) => readLiveDocument(A, documentId, ({ doc, adapter, kind }) => adapter.toMarkdown(doc, kind))

describe('copies that nobody changed', () => {
  test('all take the text of the release in one press, never opened: text, title, version, a named version by the person, one line in the history', async () => {
    const projectId = await aProject()
    const before = await only(projectId, 't-plan')
    const update = await asked(projectId)
    expect(update).toHaveLength(2)
    expect(await missing(projectId)).toEqual([['builtin/t-new', false]])
    w.clock.now += 60_000
    expect(done(await bring(projectId, { update, add: ['builtin/t-new'] }))).toEqual({ updated: 2, added: 1, left: 0 })
    const plan = await only(projectId, 't-plan')
    expect(plan).toEqual({ id: before.id, name: 't-plan', title: 'The phase plan', markdown: PLAN.markdown, sha: sha(PLAN.markdown), revision: before.revision + 1, version: 2, kept: null, isDeleted: false })
    expect(await versionsOf(plan.id)).toEqual([
      { kind: 'auto', name: null, markdown: OLD_PLAN.markdown, revision: null, by: null },
      { kind: 'import', name: 'Built-in version 2', markdown: PLAN.markdown, revision: plan.revision, by: P.editor.userId },
    ])
    expect(await only(projectId, 't-review')).toMatchObject({ markdown: REVIEW.markdown, version: 3, title: 'The review' })
    const added = await only(projectId, 't-new')
    expect(added).toMatchObject({ name: 't-new', title: 'The news', version: 1 })
    expect((await versionsOf(added.id)).map((v) => [v.kind, v.by])).toEqual([['auto', P.editor.userId]])
    // one line for all of them, in the history and in the audit log
    const data = { project_id: projectId, updated: 2, added: 1 }
    expect(await lines(projectId)).toEqual([{ verb: 'specs.project.builtin_skills_updated', source: 'person', actor: P.editor.userId, data }])
    const audit = (await w.t.admin`select actor_type as "actorType", details from audit_events where org_id = ${A} and action = 'specs.project.builtin_skills_updated' and target_id = ${projectId}`) as Array<{ actorType: string; details: unknown }>
    expect(audit).toEqual([{ actorType: 'user', details: data }])
    // nothing is offered any more, and whoever opens the copy now finds the new text
    expect(await asked(projectId)).toEqual([])
    expect((await list(projectId)).filter((s) => s.newerVersion !== null || s.changedHere)).toEqual([])
    expect(await missing(projectId)).toEqual([])
    expect(await live(plan.id)).toBe(PLAN.markdown)
    // the same press again: nothing is left to do, and no second line
    expect(done(await bring(projectId, { update, add: ['builtin/t-new'] }))).toEqual({ updated: 0, added: 0, left: 3 })
    expect(await lines(projectId)).toHaveLength(1)
  })

  test('the same for one that somebody has open, who then sees it', async () => {
    const projectId = await aProject()
    const before = await only(projectId, 't-plan')
    expect(await live(before.id)).toBe(OLD_PLAN.markdown)
    const update = await asked(projectId)
    expect(done(await bring(projectId, { update }))).toEqual({ updated: 2, added: 0, left: 0 })
    expect(await live(before.id)).toBe(PLAN.markdown)
    expect(await only(projectId, 't-plan')).toMatchObject({ id: before.id, title: 'The phase plan', markdown: PLAN.markdown, version: 2, revision: before.revision + 1 })
    expect((await versionsOf(before.id)).find((v) => v.name !== null)).toMatchObject({ kind: 'import', name: 'Built-in version 2', markdown: PLAN.markdown, by: P.editor.userId })
    expect((await lines(projectId)).filter((l) => l.verb === 'specs.project.builtin_skills_updated').map((l) => l.data)).toEqual([{ project_id: projectId, updated: 2, added: 0 }])
    expect(await asked(projectId)).toEqual([])
  })

  test('the name and the title that the team gave stay, and the second copy of a skill is found again too', async () => {
    const projectId = await aProject(async (id) => {
      const plan = await only(id, 't-plan')
      expect((await w.call(P.editor, 'PATCH', `/api/v1/orgs/${A}/documents/${plan.id}`, { name: 'our-plan', title: 'Our plan' })).status).toBe(200)
      // deleted and added again: `t-review-2`, whose text says so
      const review = await only(id, 't-review')
      expect((await w.call(P.editor, 'DELETE', `${skillsPath(id)}/${review.id}`)).status).toBe(204)
      expect((await w.call(P.editor, 'POST', `${skillsPath(id)}/builtin`, { source: 'builtin/t-review' })).status).toBe(201)
    })
    expect(done(await bring(projectId, { update: await asked(projectId) }))).toEqual({ updated: 2, added: 0, left: 0 })
    const plan = await only(projectId, 't-plan')
    expect(plan).toMatchObject({ name: 'our-plan', title: 'Our plan', version: 2, markdown: PLAN.markdown.replace('name: t-plan', 'name: our-plan') })
    const second = (await rowsOf(projectId, 't-review')).find((r) => !r.isDeleted)!
    expect(second).toMatchObject({ name: 't-review-2', version: 3, markdown: REVIEW.markdown.replace('name: t-review', 'name: t-review-2') })
  })

  test('the text before is in the history and can be brought back; the copy then counts as changed', async () => {
    const projectId = await aProject()
    done(await bring(projectId, { update: await asked(projectId) }))
    const plan = await only(projectId, 't-plan')
    const [first] = (await w.t.admin`select id from spec_document_versions where document_id = ${plan.id} and kind = 'auto'`) as Array<{ id: string }>
    const res = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/document-versions/${first!.id}/restore`, { revision: plan.revision })
    expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null })
    expect((await only(projectId, 't-plan')).markdown).toBe(OLD_PLAN.markdown)
    expect((await list(projectId)).find((s) => s.name === 't-plan')).toMatchObject({ changedHere: true, newerVersion: null })
  })
})

describe('what stays as it is', () => {
  test('a copy that the team changed, or kept with **Keep mine**; each keeps its own notice', async () => {
    const projectId = await aProject()
    const [plan, review] = [await only(projectId, 't-plan'), await only(projectId, 't-review')]
    const mine = OLD_PLAN.markdown.replace('Plan in steps.', 'Plan in steps of a week.')
    await w.t.admin`update spec_documents set markdown = ${mine}, markdown_sha256 = ${sha(mine)} where id = ${plan.id}`
    expect((await w.call(P.editor, 'POST', `${skillsPath(projectId)}/${review.id}/builtin/keep`, { version: 3 })).status).toBe(200)
    // the page asks for neither; who asks for them all the same gets them left
    expect(await asked(projectId)).toEqual([])
    const both = [plan, review].map((r) => ({ id: r.id, revision: r.revision }))
    expect(done(await bring(projectId, { update: both, add: ['builtin/t-new'] }))).toEqual({ updated: 0, added: 1, left: 2 })
    expect(await only(projectId, 't-plan')).toMatchObject({ markdown: mine, version: 1, title: 'The plan' })
    expect(await only(projectId, 't-review')).toMatchObject({ version: 1, kept: 3 })
    expect((await list(projectId)).find((s) => s.name === 't-plan')).toMatchObject({ newerVersion: 2, changedHere: true })
  })

  test('one that somebody changed after the list was read, one with a suggestion that waits, one of another project, one that is gone', async () => {
    const projectId = await aProject()
    const other = await aProject()
    const [plan, review] = [await only(projectId, 't-plan'), await only(projectId, 't-review')]
    await w.t.admin`insert into spec_suggestions (id, org_id, project_id, document_id, author_user_id, source, source_key, kind, anchor, before_text, after_text)
      values (${Bun.randomUUIDv7()}, ${A}, ${projectId}, ${review.id}, ${P.owner.userId}, 'agent', 'agent:test', 'insert', '{}'::jsonb, '', 'Ask first.')`
    const update = [
      { id: plan.id, revision: plan.revision + 1 },
      { id: review.id, revision: review.revision },
      { id: (await only(other, 't-plan')).id, revision: 1 },
      { id: Bun.randomUUIDv7(), revision: 1 },
    ]
    expect(done(await bring(projectId, { update }))).toEqual({ updated: 0, added: 0, left: 4 })
    for (const id of [projectId, other]) for (const name of ['t-plan', 't-review']) expect((await only(id, name)).version).toBe(1)
    expect(await lines(projectId)).toEqual([])
    // answered, it is taken along
    await w.t.admin`update spec_suggestions set status = 'rejected', decided_at = now() where document_id = ${review.id}`
    expect(done(await bring(projectId, { update: await asked(projectId) }))).toEqual({ updated: 2, added: 0, left: 0 })
  })

  test('one in which somebody writes at that moment: the live text is ahead of the stored one', async () => {
    const projectId = await aProject()
    const copy = await only(projectId, 't-plan')
    const mine = OLD_PLAN.markdown.replace('Plan in steps.', 'Plan with us.')
    await w.t.admin`update spec_documents set markdown = ${mine}, markdown_sha256 = ${sha(mine)} where id = ${copy.id}`
    expect(await live(copy.id)).toBe(mine)
    await w.t.admin`update spec_documents set markdown = ${OLD_PLAN.markdown}, markdown_sha256 = ${sha(OLD_PLAN.markdown)} where id = ${copy.id}`
    expect(done(await bring(projectId, { update: [{ id: copy.id, revision: copy.revision }] }))).toEqual({ updated: 0, added: 0, left: 1 })
    expect(await live(copy.id)).toBe(mine)
    expect(await only(projectId, 't-plan')).toMatchObject({ version: 1, title: 'The plan' })
  })
})

describe('skills that the project has no copy of', () => {
  test('one that the team deleted is said to be one, and comes back only when it is asked for', async () => {
    const projectId = await aProject(async (id) => {
      expect((await w.call(P.editor, 'DELETE', `${skillsPath(id)}/${(await only(id, 't-review')).id}`)).status).toBe(204)
    })
    expect(await missing(projectId)).toEqual([['builtin/t-review', true], ['builtin/t-new', false]])
    expect(done(await bring(projectId, { update: await asked(projectId), add: ['builtin/t-new'] }))).toEqual({ updated: 1, added: 1, left: 0 })
    expect(await missing(projectId)).toEqual([['builtin/t-review', true]])
    expect(done(await bring(projectId, { add: ['builtin/t-review'] }))).toEqual({ updated: 0, added: 1, left: 0 })
    expect((await rowsOf(projectId, 't-review')).map((r) => [r.name, r.isDeleted])).toEqual([['t-review', true], ['t-review-2', false]])
    // somebody else added it meanwhile
    expect(done(await bring(projectId, { add: ['builtin/t-review', 'builtin/t-review'] }))).toEqual({ updated: 0, added: 0, left: 2 })
  })

  test('without room, or with a skill that this release does not ship, nothing is changed at all', async () => {
    const projectId = await aProject()
    await live((await only(projectId, 't-plan')).id)
    const update = await asked(projectId)
    const limited = w.app({ config: { specs: { ...w.deps.config.specs, maxDocumentsPerProject: LAST_WEEK.length } } })
    const full = await limited.call(P.editor, 'POST', `${skillsPath(projectId)}/builtin/update`, { update, add: ['builtin/t-new'] })
    expect([full.status, full.body]).toMatchObject([422, { error: { code: 'limit_reached' } }])
    const unknown = await bring(projectId, { update, add: ['builtin/no-such-skill'] })
    expect([unknown.status, unknown.body]).toMatchObject([404, { error: { code: 'not_found' } }])
    for (const name of ['t-plan', 't-review']) expect((await only(projectId, name)).version).toBe(1)
    expect(await lines(projectId)).toEqual([])
    // without the new one there is room
    const res = await limited.call(P.editor, 'POST', `${skillsPath(projectId)}/builtin/update`, { update, add: [] })
    expect(res.body).toEqual({ updated: 2, added: 0, left: 0 })
  })
})

describe('who, and when', () => {
  test('an Editor; not a Commenter, a Viewer, somebody of another organisation or nobody; an empty or endless ask is refused', async () => {
    const projectId = await aProject()
    const update = await asked(projectId)
    for (const who of ['commenter', 'viewer'] as const) expect({ who, status: (await bring(projectId, { update }, P[who])).status }).toEqual({ who, status: 403 })
    expect((await bring(projectId, { update }, P.outsider)).status).toBe(404)
    expect((await w.call(null, 'POST', `${skillsPath(projectId)}/builtin/update`, { update, add: [] })).status).toBe(401)
    expect((await bring(projectId, {})).status).toBe(400)
    expect((await bring(projectId, { add: Array.from({ length: 201 }, () => 'builtin/t-new') })).status).toBe(400)
    expect((await only(projectId, 't-plan')).version).toBe(1)
    await w.t.admin`update spec_projects set archived_at = now() where id = ${projectId}`
    expect((await bring(projectId, { update })).status).toBe(404)
  })

  test('two people press at once: each skill is updated and added once', async () => {
    const projectId = await aProject()
    await live((await only(projectId, 't-review')).id)
    const body = { update: await asked(projectId), add: ['builtin/t-new'] }
    const both = (await Promise.all([bring(projectId, body), bring(projectId, body, P.owner)])).map(done)
    expect([both[0]!.updated + both[1]!.updated, both[0]!.added + both[1]!.added, both[0]!.left + both[1]!.left]).toEqual([2, 1, 3])
    for (const name of ['t-plan', 't-review']) expect((await versionsOf((await only(projectId, name)).id)).filter((v) => v.name !== null)).toHaveLength(1)
    expect(await rowsOf(projectId, 't-new')).toHaveLength(1)
  })

  test('whoever opens a copy for the first time while its text is written gets the new text', async () => {
    const projectId = await aProject()
    const copy = await only(projectId, 't-plan')
    let opening: ReturnType<typeof loadDocument> | null = null
    await w.t.db.withOrg(A, async (tx) => {
      await tx.named('test.lock')`select 1 from spec_documents where id = ${copy.id} and org_id = ${tx.orgId} for update`
      opening = loadDocument(collabDb, A, copy.id)
      // it has read the old text by now, and waits for the row
      for (let i = 0; i < 100; i++) {
        const [waits] = (await w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as Array<{ n: number }>
        if (waits!.n > 0) break
        await Bun.sleep(20)
      }
      await tx.named('test.write')`update spec_documents set markdown = ${PLAN.markdown}, markdown_sha256 = ${sha(PLAN.markdown)}, revision = revision + 1 where id = ${copy.id} and org_id = ${tx.orgId}`
    })
    const loaded = (await opening)!
    expect(loaded).toMatchObject({ seeded: true, revision: copy.revision + 1 })
    expect(yjsAdapter.toMarkdown(docOf(loaded), 'skill')).toBe(PLAN.markdown)
  })
})
