/**
 * SHL-1 on PostgreSQL: the numbers in the side menu of a project. What each counts and what it leaves out, that the comments are those
 * the project's home lists, what somebody with a part of the project, a guest and another organisation get, and the time with 2,000
 * items, 3,000 pieces of feedback and 1,000 threads. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { commentMention, ProjectHome, ProjectMenuCounts, WORK_ITEM_STATUSES } from '@nexgile/platform-client'
import { guestRows } from '../../../test/helpers/guests.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { aRecoveryRun } from '../agents-at-work/__tests__/world.ts'
import { useFullDepthSwitch } from '../full-depth.ts'
import { createProjectDoc } from '../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { seedLargeProject } from '../work-items/seed-large.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
let owner: Person
let editor: Person
let viewer: Person
let outsider: Person

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'menu')
  A = c.orgA.id
  owner = c.members.A.owner
  editor = c.members.A.editor
  viewer = c.members.A.viewer
  outsider = c.members.B.owner
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxDocumentsPerProject: 5000 }, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

const by = () => ({ userId: owner.userId, source: 'person' as const })
const inA = <T>(fn: Parameters<OrgsWorld['t']['db']['withOrg']>[1]) => w.t.db.withOrg(A, fn, { userId: owner.userId }) as Promise<T>
const at = (projectId: string, rest = '') => `/api/v1/orgs/${A}/spec-projects/${projectId}${rest}`
const ok = async (call: Promise<{ status: number; body: any }>, status = 200) => {
  const res = await call
  expect([res.status, res.body?.error?.code]).toEqual([status, undefined])
  return res.body
}
const countsOf = async (who: Person, projectId: string): Promise<ProjectMenuCounts> => ProjectMenuCounts.parse(await ok(w.call(who, 'GET', at(projectId, '/menu-counts'))))
const homeComments = async (who: Person, projectId: string) =>
  ProjectHome.parse(await ok(w.call(who, 'GET', at(projectId, '/home')))).needsAttention.comments.items.reduce((sum, item) => sum + item.threads, 0)

let keys = 0
async function newProject(): Promise<string> {
  const key = `MN${(++keys).toString(36).toUpperCase().padStart(2, '0')}`
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, by(), { name: `Menu ${key}`, key, visibility: 'private' })
    await putMember(tx, sctx, by(), project.id, editor.userId, 'editor')
    await putMember(tx, sctx, by(), project.id, viewer.userId, 'viewer')
    return project.id
  })
}
const newSpec = (projectId: string, name: string, type: 'feature' | 'bugfix' = 'feature'): Promise<{ id: string; docs: Record<string, string> }> =>
  inA(async (tx) => {
    const made = await createSpec(tx, sctx, by(), projectId, { name, type, flow: type === 'bugfix' ? 'bugfix' : 'requirements-first' } as never)
    return { id: made.spec.id, docs: Object.fromEntries(made.documents.map((d) => [d.kind, d.id])) }
  })
const newDoc = (projectId: string, kind: string, name: string, more: { markdown?: string; scope?: string } = {}): Promise<string> =>
  inA(async (tx) => (await createProjectDoc(tx, sctx, by(), projectId, { kind, name, title: name, ...more } as never)).id)

/** A thread of `from` that mentions `to`; its id. */
async function thread(from: Person, documentId: string, to: Person): Promise<string> {
  w.clock.now += 1000
  const body = await ok(w.call(from, 'POST', `/api/v1/orgs/${A}/documents/${documentId}/comment-threads`, { anchor: { type: 'document' }, body: `What do you say, ${commentMention(to.userId, 'Somebody')}?` }), 201)
  return body.id
}
const reply = async (from: Person, threadId: string) => {
  w.clock.now += 1000
  return ok(w.call(from, 'POST', `/api/v1/orgs/${A}/comment-threads/${threadId}/comments`, { body: 'So be it.' }), 201)
}
const item = async (projectId: string, title: string, fields: Record<string, unknown> = {}): Promise<{ id: string }> => {
  const made = await ok(w.call(editor, 'POST', at(projectId, '/work-items'), { title }), 201)
  const { assignee = null, status = 'backlog', spec = null } = fields as { assignee?: Person | null; status?: string; spec?: string | null }
  await w.t.admin`update work_items set assignee_user_id = ${assignee?.userId ?? null}, status = ${status}, blocked_reason = ${status === 'blocked' ? 'Waits' : null}, spec_id = ${spec} where id = ${made.id}`
  return made
}

describe('what is counted', () => {
  test('a new project: nothing waits', async () => {
    const p = await newProject()
    for (const who of [owner, editor, viewer]) expect(await countsOf(who, p)).toEqual({ requirements: 0, work: 0, feedback: 0 })
  })

  test('requirements: threads that wait for the person, in the documents of a spec, the features and the product documents, as the home lists them', async () => {
    const p = await newProject()
    const spec = await newSpec(p, 'Basket')
    const bug = await newSpec(p, 'Basket is lost', 'bugfix')
    const places = [spec.docs.requirements!, spec.docs.design!, spec.docs.tasks!, bug.docs.bugfix!, await newDoc(p, 'feature', 'shipping'), await newDoc(p, 'product', 'glossary'), await newDoc(p, 'steering', 'tech-choices')]
    for (const [i, document] of places.entries()) {
      await thread(owner, document, editor)
      expect((await countsOf(editor, p)).requirements).toBe(i + 1)
    }
    // a second one of the same document is one more
    const second = await thread(owner, places[0]!, editor)
    expect((await countsOf(editor, p)).requirements).toBe(places.length + 1)
    expect(await homeComments(editor, p)).toBe(places.length + 1)
    // nobody else waits for anything: the owner wrote them, the viewer is in none
    expect([(await countsOf(owner, p)).requirements, (await countsOf(viewer, p)).requirements]).toEqual([0, 0])

    // those of the system's design and of a skill are found under Designs and Skills
    const elsewhere = [await newDoc(p, 'system_design', 'how-it-is-built', { scope: 'service' }), await newDoc(p, 'skill', 'plan-it', { markdown: '---\nname: plan-it\ndescription: What it is for.\n---\n\nDo it.\n' })]
    for (const document of elsewhere) await thread(owner, document, editor)
    expect((await countsOf(editor, p)).requirements).toBe(places.length + 1)
    expect(await homeComments(editor, p)).toBe(places.length + 3)

    // read, answered, resolved, deleted: each takes one away
    let left = places.length + 1
    expect((await w.call(editor, 'POST', `/api/v1/orgs/${A}/comment-threads/${second}/read`)).status).toBe(204)
    expect((await countsOf(editor, p)).requirements).toBe(--left)
    await reply(owner, second)
    expect((await countsOf(editor, p)).requirements).toBe(++left)
    await reply(editor, second)
    expect((await countsOf(editor, p)).requirements).toBe(--left)
    // and the owner has an answer to read now
    expect((await countsOf(owner, p)).requirements).toBe(1)
    await w.t.admin`update spec_comment_threads set status = 'resolved', resolved_at = now(), resolved_by = ${owner.userId} where org_id = ${A} and document_id = ${places[4]!}`
    expect((await countsOf(editor, p)).requirements).toBe(--left)
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${places[5]!}`
    expect((await countsOf(editor, p)).requirements).toBe(--left)
    await w.t.admin`update specs set deleted_at = now() where id = ${bug.id}`
    expect((await countsOf(editor, p)).requirements).toBe(--left)
  })

  test('work: what is mine and in progress, not that of others, not another status, not of a deleted spec', async () => {
    const p = await newProject()
    const spec = await newSpec(p, 'Basket')
    const gone = await newSpec(p, 'Given up')
    await item(p, 'Mine', { assignee: editor, status: 'in_progress' })
    await item(p, 'Mine, of a spec', { assignee: editor, status: 'in_progress', spec: spec.id })
    await item(p, 'Mine, of a deleted spec', { assignee: editor, status: 'in_progress', spec: gone.id })
    for (const status of WORK_ITEM_STATUSES) if (status !== 'in_progress') await item(p, `Mine, ${status}`, { assignee: editor, status })
    await item(p, 'Of the owner', { assignee: owner, status: 'in_progress' })
    await item(p, 'Of nobody', { status: 'in_progress' })
    expect((await countsOf(editor, p)).work).toBe(3)
    await w.t.admin`update specs set deleted_at = now() where id = ${gone.id}`
    expect([(await countsOf(editor, p)).work, (await countsOf(owner, p)).work, (await countsOf(viewer, p)).work]).toEqual([2, 1, 0])
  })

  test('feedback: what nobody sorted yet, however old, the same for everybody', async () => {
    const p = await newProject()
    const ids: string[] = []
    for (const title of ['One', 'Two', 'Three', 'Four']) ids.push((await ok(w.call(viewer, 'POST', at(p, '/feedback'), { title, body: 'It would help.' }), 201)).item.id)
    await w.t.admin`update feedback_items set created_at = ${new Date(w.clock.now - 90 * 86_400_000)} where id = ${ids[0]!}`
    expect((await countsOf(viewer, p)).feedback).toBe(4)
    for (const [i, status] of ['triaged', 'planned', 'declined'].entries()) {
      await w.t.admin`update feedback_items set status = ${status} where id = ${ids[i + 1]!}`
      expect([(await countsOf(viewer, p)).feedback, (await countsOf(owner, p)).feedback]).toEqual([3 - i, 3 - i])
    }
  })

  test('the numbers are of one project only', async () => {
    const [p, other] = [await newProject(), await newProject()]
    const spec = await newSpec(other, 'Basket')
    await thread(owner, spec.docs.requirements!, editor)
    await item(other, 'Mine', { assignee: editor, status: 'in_progress' })
    await ok(w.call(viewer, 'POST', at(other, '/feedback'), { title: 'Hello', body: 'There.' }), 201)
    expect(await countsOf(editor, other)).toEqual({ requirements: 1, work: 1, feedback: 1 })
    expect(await countsOf(editor, p)).toEqual({ requirements: 0, work: 0, feedback: 0 })
  })
})

describe('who gets which numbers', () => {
  test('somebody with a part of the project: what waits in that part, and no feedback', async () => {
    const p = await newProject()
    const part = await newDoc(p, 'feature', 'shipping')
    const [theirs, hidden] = [await newSpec(p, 'Parcels'), await newSpec(p, 'Secret')]
    await w.t.admin`insert into spec_feature_links (org_id, project_id, spec_id, document_id) values (${A}, ${p}, ${theirs.id}, ${part})`
    const supplier = await w.signIn(uniqueEmail('menu-supplier'))
    await addMember(w, A, supplier, 'editor')
    await inA(async (tx) => putMember(tx, sctx, by(), p, supplier.userId, 'editor'))
    await thread(owner, theirs.docs.requirements!, supplier)
    await thread(owner, hidden.docs.requirements!, supplier)
    await item(p, 'Theirs', { assignee: supplier, status: 'in_progress', spec: theirs.id })
    await item(p, 'Not theirs any more', { assignee: supplier, status: 'in_progress', spec: hidden.id })
    await ok(w.call(viewer, 'POST', at(p, '/feedback'), { title: 'Hello', body: 'Not for them.' }), 201)
    expect(await countsOf(supplier, p)).toEqual({ requirements: 2, work: 2, feedback: 1 })
    // from the whole project to a part of it
    await w.t.admin`delete from spec_project_members where org_id = ${A} and project_id = ${p} and user_id = ${supplier.userId}`
    await w.t.admin`insert into spec_project_area_members (org_id, project_id, user_id, role, created_at, updated_at) values (${A}, ${p}, ${supplier.userId}, 'editor', now(), now())`
    await w.t.admin`insert into spec_project_area_features (org_id, project_id, user_id, document_id) values (${A}, ${p}, ${supplier.userId}, ${part})`
    expect(await countsOf(supplier, p)).toEqual({ requirements: 1, work: 1, feedback: null })
  })

  test('a guest gets no feedback, and nothing of a comment that only members read', async () => {
    const p = await newProject()
    const spec = await newSpec(p, 'For the guest')
    const guest = await w.signIn(uniqueEmail('menu-guest'))
    await guestRows(w.t.admin, { orgId: A, projectId: p, by: owner.userId, userId: guest.userId, email: guest.email, role: 'commenter', now: w.clock.now } as never)
    expect(await countsOf(guest, p)).toEqual({ requirements: 0, work: 0, feedback: null })
    const theirs = (await ok(w.call(guest, 'POST', `/api/v1/orgs/${A}/documents/${spec.docs.requirements}/comment-threads`, { anchor: { type: 'document' }, body: 'How long?' }), 201)).id
    await reply(owner, theirs)
    expect((await countsOf(guest, p)).requirements).toBe(1)
    await w.t.admin`update spec_comment_threads set members_only = true where id = ${theirs}`
    expect((await countsOf(guest, p)).requirements).toBe(0)
  })

  test('WHL-4: that agents write the specification is for whoever has the whole project, not for a part of it, nor for a guest', async () => {
    const p = await newProject()
    const part = await newDoc(p, 'feature', 'shipping')
    const guest = await w.signIn(uniqueEmail('menu-watcher'))
    await guestRows(w.t.admin, { orgId: A, projectId: p, by: owner.userId, userId: guest.userId, email: guest.email, role: 'viewer', now: w.clock.now } as never)
    const supplier = await w.signIn(uniqueEmail('menu-partly'))
    await addMember(w, A, supplier, 'editor')
    await w.t.admin`insert into spec_project_area_members (org_id, project_id, user_id, role, created_at, updated_at) values (${A}, ${p}, ${supplier.userId}, 'editor', now(), now())`
    await w.t.admin`insert into spec_project_area_features (org_id, project_id, user_id, document_id) values (${A}, ${p}, ${supplier.userId}, ${part})`
    await aRecoveryRun(w.t.admin, { orgId: A, projectId: p, person: owner.userId, now: w.clock.now } as never, { areas: ['running'] })
    useFullDepthSwitch((orgId) => orgId === A)
    try {
      expect(await Promise.all([owner, viewer, supplier, guest].map(async (who) => (await countsOf(who, p)).writing))).toEqual([{ written: 0, all: null, helpers: 0 }, { written: 0, all: null, helpers: 0 }, undefined, undefined])
    } finally {
      useFullDepthSwitch(() => false)
    }
    expect(await countsOf(owner, p)).not.toHaveProperty('writing')
  })

  test('another organisation, a member who is not on the project, a deleted project and somebody signed out get nothing', async () => {
    const p = await newProject()
    const stranger = await w.signIn(uniqueEmail('menu-stranger'))
    await addMember(w, A, stranger, 'editor')
    for (const who of [outsider, stranger]) {
      const res = await w.call(who, 'GET', at(p, '/menu-counts'))
      expect([res.status, res.body.error.code]).toEqual([404, 'not_found'])
    }
    expect((await w.call(null, 'GET', at(p, '/menu-counts'))).status).toBe(401)
    expect((await w.call(owner, 'GET', at(Bun.randomUUIDv7(), '/menu-counts'))).status).toBe(404)
    expect((await w.call(owner, 'GET', at('not-an-id', '/menu-counts'))).status).toBe(400)
    await w.t.admin`update spec_projects set archived_at = now() where id = ${p}`
    expect((await w.call(owner, 'GET', at(p, '/menu-counts'))).status).toBe(404)
  })
})

describe('time', () => {
  test('2,000 items, 3,000 pieces of feedback and 1,000 threads: an answer within 100 ms at the 95th percentile', async () => {
    const { projectId: p } = await seedLargeProject(w.t.db, { audit: w.deps.auditSink, now: () => w.clock.now, specs: sctx }, { orgId: A, projectKey: 'MNLOAD', items: 2000, seed: 20_261_228 })
    const specs = await Promise.all(Array.from({ length: 20 }, (_, i) => newSpec(p, `Load ${i}`)))
    await w.t.admin`
      insert into feedback_items (id, org_id, project_id, number, title, body, source, submitter, created_at)
      select gen_random_uuid(), ${A}, ${p}, 100000 + g, 'Item ' || g, 'Text', 'member', '{"kind": "member"}'::jsonb, now() from generate_series(1, 3000) g`
    await w.t.admin`
      with made as (
        insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, created_by, created_at, updated_at)
        select gen_random_uuid(), ${A}, ${p}, (${`{${specs.map((s) => s.docs.requirements).join(',')}}`}::uuid[])[1 + g % 20], '{"type": "document"}'::jsonb, ${owner.userId}, now(), now() from generate_series(1, 1000) g returning id)
      insert into spec_comments (id, org_id, thread_id, author_user_id, source, body, mentions, created_at)
      select gen_random_uuid(), ${A}, made.id, ${owner.userId}, 'person', 'Words', ${`{${editor.userId}}`}::uuid[], now() - make_interval(secs => n) from made, generate_series(1, 5) n`
    await w.t.admin`analyze`
    expect(await countsOf(editor, p)).toMatchObject({ requirements: 1000, feedback: 3000 })
    const times: number[] = []
    for (let i = 0; i < 40; i++) {
      const t0 = performance.now()
      await ok(w.call(i % 2 === 0 ? editor : owner, 'GET', at(p, '/menu-counts')))
      times.push(performance.now() - t0)
    }
    const sorted = times.sort((a, b) => a - b)
    console.log(`[shl1-menu-counts] 40 answers: median ${sorted[20]!.toFixed(1)} ms, p95 ${sorted[37]!.toFixed(1)} ms`)
    expect(sorted[37]!).toBeLessThan(100)
  }, 300_000)
})
