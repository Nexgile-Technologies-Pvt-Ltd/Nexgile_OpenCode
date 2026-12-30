/**
 * SHL-4 on PostgreSQL: what the things that a browser remembers as opened last are now, for the one who asks: an approval, comments
 * and suggestions that wait for them, an item that is blocked or that an agent builds; and nothing of what is gone or hidden from them.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ProjectOpened } from '@nexgile/platform-client'
import { guestRows } from '../../../test/helpers/guests.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { aSpec, aWorkItem } from '../../handover/__tests__/world.ts'
import { aCloudRun, aWorkspace } from '../agents-at-work/__tests__/world.ts'
import { aBlockedItem, aComment, anApproval, aSuggestion, type WaitsFor } from '../home-waits/__tests__/world.ts'
import { ensurePrivateArea } from '../private-areas/store.ts'
import { createProjectDoc } from '../project-docs.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'editor' | 'mia' | 'viewer' | 'stranger' | 'outsider', Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'opened')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const who of ['mia', 'stranger'] as const) {
    P[who] = await w.signIn(uniqueEmail(who))
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
}, 120_000)
afterAll(async () => {
  await w?.close()
}, 60_000)
beforeEach(() => {
  w.clock.now += 61_000
})

const sql = () => w.t.admin
const by = () => ({ userId: P.owner.userId, source: 'person' as const })
const inA = <T>(fn: Parameters<OrgsWorld['t']['db']['withOrg']>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId }) as Promise<T>
let keys = 0
const newProject = () =>
  inA<string>(async (tx) => {
    const key = `OP${(++keys).toString(36).toUpperCase().padStart(2, '0')}`
    const project = await createProject(tx, sctx, by(), { name: key, key, visibility: 'private' })
    for (const [who, role] of [['editor', 'editor'], ['mia', 'editor'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, by(), project.id, P[who].userId, role)
    return project.id
  })
const forMia = (projectId: string): WaitsFor => ({ orgId: A, projectId, person: P.mia.userId, other: P.editor.userId, now: w.clock.now })
const ask = (who: Person | null, projectId: string, query: string, orgId = A) => w.call(who, 'GET', `/api/v1/orgs/${orgId}/spec-projects/${projectId}/opened${query}`)
async function opened(who: Person, projectId: string, documents: string[], workItems: string[] = [], files: string[] = []): Promise<ProjectOpened> {
  const res = await ask(who, projectId, `?documents=${documents.join(',')}&workItems=${workItems.join(',')}&files=${files.join(',')}`)
  expect([res.status, res.body?.error?.code]).toEqual([200, undefined])
  return ProjectOpened.parse(res.body)
}

/** A file that was read, in a project (null: the organisation's own). */
async function aFile(projectId: string | null, name: string): Promise<string> {
  const id = Bun.randomUUIDv7()
  await sql()`insert into knowledge_files (id, org_id, project_id, name, kind, status) values (${id}, ${A}, ${projectId}, ${name}, 'file', 'ready')`
  return id
}
/** What `who` keeps for themselves in the project. */
const areaOf = (who: Person, projectId: string) =>
  w.t.db.withOrg(A, async (tx) => (await ensurePrivateArea(tx, { projectId, userId: who.userId, now: new Date(w.clock.now) })).id, { userId: who.userId }) as Promise<string>

describe('what was opened last', () => {
  test('a document: its kind and its names now, and what waits in it for the one who asks', async () => {
    const p = await newProject()
    const plain = await aSpec(sql(), { orgId: A, projectId: p, title: 'Basket merge' })
    const asked = await anApproval(sql(), forMia(p))
    await aComment(sql(), forMia(p), plain.documentId, { mentions: [P.mia.userId] })
    await aComment(sql(), forMia(p), plain.documentId, { mentions: [P.mia.userId] })
    await aSuggestion(sql(), forMia(p), plain.documentId)
    await aSuggestion(sql(), forMia(p), plain.documentId, { author: P.mia.userId })
    const mine = await opened(P.mia, p, [plain.documentId, asked.documentId])
    expect(mine.documents.length).toBe(2)
    // her own words are not hers to decide
    expect(mine.documents.find((d) => d.documentId === plain.documentId)).toMatchObject({ kind: 'requirements', specName: 'Basket merge', asksApproval: false, comments: 2, suggestions: 1 })
    // what an agent wrote in her name is
    await aSuggestion(sql(), forMia(p), plain.documentId, { author: P.mia.userId, source: 'agent' })
    expect((await opened(P.mia, p, [plain.documentId])).documents[0]!.suggestions).toBe(2)
    expect(mine.documents.find((d) => d.documentId === asked.documentId)).toMatchObject({ specName: 'Pay by card', asksApproval: true, comments: 0, suggestions: 0 })
    // nobody asked the Viewer for anything, and a Viewer decides no suggestions
    for (const d of (await opened(P.viewer, p, [plain.documentId, asked.documentId])).documents) expect(d).toMatchObject({ asksApproval: false, comments: 0, suggestions: 0 })
    await sql()`update specs set title = 'Baskets of two devices' where id = ${plain.id}`
    expect((await opened(P.mia, p, [plain.documentId])).documents[0]!.specName).toBe('Baskets of two devices')
  })

  test('a work item: its status, why it is blocked, and whether an agent builds it', async () => {
    const p = await newProject()
    const o = forMia(p)
    const blocked = await aBlockedItem(sql(), o, { title: 'Refunds', reason: `the card provider${' and more'.repeat(100)}` })
    const built = await aWorkItem(sql(), { orgId: A, projectId: p, assignee: null, title: 'Merge the older basket', status: 'in_progress' })
    const work = { ...o, person: P.mia.userId }
    const run = await aCloudRun(sql(), work, await aWorkspace(sql(), work), { item: built })
    const both = await opened(P.viewer, p, [], [blocked, built])
    expect(both.documents).toEqual([])
    expect(both.workItems.find((i) => i.workItemId === blocked)!.blockedReason!.length).toBe(300)
    expect(both.workItems.find((i) => i.workItemId === blocked)).toMatchObject({ title: 'Refunds', status: 'blocked', agentAtWork: false, blockedReason: expect.stringMatching(/^the card provider and more/) })
    expect(both.workItems.find((i) => i.workItemId === built)).toMatchObject({ key: expect.stringMatching(/^OP\w+-\d+$/), status: 'in_progress', blockedReason: null, agentAtWork: true })
    await sql()`update work_item_runs set status = 'finished', finished_at = now() where id = ${run}`
    expect((await opened(P.viewer, p, [], [built])).workItems[0]!.agentAtWork).toBe(false)
  })

  test('what is deleted, of another project or unknown is left out; nothing asked, nothing answered', async () => {
    const [p, other] = [await newProject(), await newProject()]
    const [gone, specGone, elsewhere] = [await aSpec(sql(), { orgId: A, projectId: p }), await aSpec(sql(), { orgId: A, projectId: p }), await aSpec(sql(), { orgId: A, projectId: other })]
    const item = await aWorkItem(sql(), { orgId: A, projectId: other, assignee: null })
    await sql()`update spec_documents set deleted_at = now() where id = ${gone.documentId}`
    await sql()`update specs set deleted_at = now() where id = ${specGone.id}`
    expect(await opened(P.mia, p, [gone.documentId, specGone.documentId, elsewhere.documentId, Bun.randomUUIDv7()], [item, Bun.randomUUIDv7()])).toEqual({ documents: [], workItems: [], files: [] })
    expect((await ask(P.mia, p, '')).body).toEqual({ documents: [], workItems: [], files: [] })
  })

  test('a file of Knowledge: its name now, of the project and of the organisation; not a deleted one, nor one of another project', async () => {
    const [p, other] = [await newProject(), await newProject()]
    const [talk, rules, gone, elsewhere] = [await aFile(p, 'Kick-off.md'), await aFile(null, 'House rules.pdf'), await aFile(p, 'Old.md'), await aFile(other, 'Elsewhere.md')]
    await sql()`update knowledge_files set status = 'deleted' where id = ${gone}`
    const names = async (who: Person) => (await opened(who, p, [], [], [talk, rules, gone, elsewhere, Bun.randomUUIDv7()])).files.map((f) => f.name).sort()
    expect(await names(P.mia)).toEqual(['House rules.pdf', 'Kick-off.md'])
    await sql()`update knowledge_files set name = 'First talk.md' where id = ${talk}`
    expect(await names(P.viewer)).toEqual(['First talk.md', 'House rules.pdf'])
  })

  test('what somebody keeps for themselves in the project is theirs to go on with, a file and a page, and nobody else is told of it', async () => {
    const [p, other] = [await newProject(), await newProject()]
    const area = await areaOf(P.mia, p)
    const file = await aFile(area, 'My notes.pdf')
    const page = await w.call(P.mia, 'POST', `/api/v1/orgs/${A}/spec-projects/${area}/knowledge/notes`, { name: 'My thoughts', markdown: 'Not yet for others.' })
    expect(page.status).toBe(201)
    const documentId = page.body.file.documentId as string
    expect(documentId).toBeString()
    expect(await opened(P.mia, p, [documentId], [], [file])).toMatchObject({ documents: [{ documentId, kind: 'knowledge', title: 'My thoughts' }], files: [{ fileId: file, name: 'My notes.pdf' }] })
    // not in another project of hers, and not for the project's Owner
    expect(await opened(P.mia, other, [documentId], [], [file])).toEqual({ documents: [], workItems: [], files: [] })
    expect(await opened(P.owner, p, [documentId], [], [file])).toEqual({ documents: [], workItems: [], files: [] })
  })

  test("a page of the organisation's own knowledge, opened in the project", async () => {
    const p = await newProject()
    const page = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/knowledge/notes`, { name: 'House style', markdown: 'Short words.' })
    expect(page.status).toBe(201)
    expect((await opened(P.mia, p, [page.body.file.documentId])).documents).toMatchObject([{ kind: 'knowledge', title: 'House style' }])
    expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/knowledge/${page.body.file.id}`)).status).toBeLessThan(300)
    expect((await opened(P.mia, p, [page.body.file.documentId])).documents).toEqual([])
  })

  test('a file and a page that stand on a list for named people are named to nobody else', async () => {
    const p = await newProject()
    const file = await aFile(p, 'Contract.pdf')
    const page = await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${p}/knowledge/notes`, { name: 'What it costs', markdown: 'Much.' })
    const { id: pageFile, documentId } = page.body.file
    const seen = async (who: Person) => {
      const { documents, files } = await opened(who, p, [documentId], [], [file])
      return [documents.length, files.length]
    }
    expect(await seen(P.mia)).toEqual([1, 1])
    const list = Bun.randomUUIDv7()
    await sql()`insert into demand_lists (id, org_id, project_id, name, kind, is_limited, file_ids) values (${list}, ${A}, ${p}, 'Contract', 'contract', true, ${`{${file},${pageFile}}`}::uuid[])`
    await sql()`insert into demand_list_members (org_id, list_id, user_id) values (${A}, ${list}, ${P.editor.userId})`
    expect(await seen(P.mia)).toEqual([0, 0])
    expect(await seen(P.editor)).toEqual([1, 1])
  })

  test('ids that are none, too many of them and a question of another kind answer 400', async () => {
    const p = await newProject()
    const ten = Array.from({ length: 10 }, () => Bun.randomUUIDv7())
    expect((await ask(P.mia, p, `?documents=${ten.join(',')}`)).status).toBe(200)
    for (const query of [`?documents=${[...ten, Bun.randomUUIDv7()].join(',')}`, '?documents=1', "?workItems=');--", '?ids=1', `?files=${[...ten, Bun.randomUUIDv7()].join(',')}`]) expect([query, (await ask(P.mia, p, query)).status]).toEqual([query, 400])
  })
})

describe('where to begin, for somebody who has opened next to nothing', () => {
  /** A document of the project itself with a text of its own, or the one that it starts with. */
  const aProductDoc = (projectId: string, name: string, markdown: string | null, kind: 'product' | 'steering' = 'product') =>
    inA<string>(async (tx) => {
      w.clock.now += 1_000
      return (await createProjectDoc(tx, sctx, by(), projectId, { kind, name, title: name, ...(markdown === null ? {} : { markdown }) } as never)).id
    })
  const aWrittenSpec = async (projectId: string, title: string, at: string) => {
    const spec = await aSpec(sql(), { orgId: A, projectId, title })
    await sql()`update spec_documents set is_written = true, facts_revision = revision where id = ${spec.documentId}`
    await sql()`update specs set updated_at = ${at}::timestamptz where id = ${spec.id}`
    return spec
  }
  const item = (projectId: string, status: string, assignee: string | null = null) => aWorkItem(sql(), { orgId: A, projectId, assignee, status })
  const begin = async (who: Person, projectId: string, documents: string[] = [], workItems: string[] = [], files: string[] = []) => (await opened(who, projectId, documents, workItems, files)).begin

  test('what it is about, what changed last, what nobody has and whom to ask', async () => {
    const p = await newProject()
    const product = await aProductDoc(p, 'product', '# The shop\n\nIt sells to nine countries.')
    await aProductDoc(p, 'measures', '# Measures\n\nTwo of three baskets are paid.')
    await aProductDoc(p, 'users', '# Users\n\nParents who buy in the evening.')
    await aProductDoc(p, 'our-shops', '# Our shops\n\nThey are in nine countries.')
    await aWrittenSpec(p, 'Oldest', '2025-01-01T00:00:00Z')
    const last = await aWrittenSpec(p, 'Changed last', '2025-03-01T00:00:00Z')
    await aWrittenSpec(p, 'Before it', '2025-02-01T00:00:00Z')
    await aSpec(sql(), { orgId: A, projectId: p, title: 'Nothing in it yet' })
    for (const status of ['backlog', 'ready', 'in_progress', 'in_review', 'done', 'canceled']) await item(p, status)
    await item(p, 'ready', P.editor.userId)
    const answer = (await begin(P.mia, p))!
    expect(answer.about.map((d) => d.name)).toEqual(['product', 'users'])
    expect(answer.about[0]).toEqual({ documentId: product, kind: 'product', name: 'product', title: 'product' })
    expect(answer.changed.map((d) => d.title)).toEqual(['Changed last', 'Before it'])
    expect(answer.changed[0]).toMatchObject({ documentId: last.documentId, kind: 'requirements', specSlug: expect.stringMatching(/^spec-/), at: '2025-03-01T00:00:00.000Z' })
    expect(answer.free).toBe(2)
    expect(answer.people).toHaveLength(1)
    // as many as the list says for the address that the page gives them
    const list = await w.call(P.mia, 'GET', `/api/v1/orgs/${A}/spec-projects/${p}/work-items?status=backlog,ready&assignee=none`)
    expect([list.status, list.body.items.length]).toEqual([200, 2])
    // a Viewer is offered no work, and the Owner is not told to ask themselves
    expect(await begin(P.viewer, p)).toEqual({ ...answer, free: 0 })
    expect((await begin(P.owner, p))!.people).toEqual([])
  })

  test('starter texts say nothing; the steering document about the product does, when there is no other', async () => {
    const p = await newProject()
    await aProductDoc(p, 'problem', null)
    await aProductDoc(p, 'tech', '# Tech\n\nBun and PostgreSQL.', 'steering')
    expect(await begin(P.mia, p)).toBeUndefined()
    await aProductDoc(p, 'product', '# Product\n\nA shop for nine countries.', 'steering')
    expect((await begin(P.mia, p))!.about).toMatchObject([{ kind: 'steering', name: 'product' }])
    await sql()`update spec_documents set deleted_at = now() where project_id = ${p} and kind = 'steering'`
    expect(await begin(P.mia, p)).toBeUndefined()
  })

  test('a bug report counts, an approval counts without a text; a deleted spec and its items do not', async () => {
    const p = await newProject()
    const [bug, approved, gone] = [await aWrittenSpec(p, 'Basket is empty', '2025-01-01T00:00:00Z'), await aSpec(sql(), { orgId: A, projectId: p, title: 'Approved' }), await aWrittenSpec(p, 'Gone', '2025-04-01T00:00:00Z')]
    await sql()`update specs set type = 'bugfix' where id = ${bug.id}`
    await sql()`update spec_documents set kind = 'bugfix' where id = ${bug.documentId}`
    await sql()`update specs set updated_at = '2025-02-01T00:00:00Z', workflow = jsonb_set(workflow, '{approvals}', '{"requirements": {"at": "2025-02-01T00:00:00.000Z"}}') where id = ${approved.id}`
    await sql()`update work_items set spec_id = ${gone.id} where id = ${await item(p, 'ready')}`
    expect(await begin(P.mia, p)).toMatchObject({ changed: [{ title: 'Gone' }, { title: 'Approved' }], free: 1 })
    await sql()`update specs set deleted_at = now() where id = ${gone.id}`
    expect(await begin(P.mia, p)).toMatchObject({ changed: [{ title: 'Approved', kind: 'requirements' }, { title: 'Basket is empty', kind: 'bugfix' }], free: 0 })
  })

  test('a spec that somebody wrote in a moment ago is there at once, and one with the starter text is not', async () => {
    const p = await newProject()
    const spec = await aSpec(sql(), { orgId: A, projectId: p, title: 'Just written' })
    await aSpec(sql(), { orgId: A, projectId: p, title: 'Empty' })
    expect(await begin(P.mia, p)).toBeUndefined()
    await sql()`update spec_documents set markdown = ${'# Requirements\n\n### Requirement 1: Keep it\n\n#### Acceptance Criteria\n\n1. WHEN it is used THE SYSTEM SHALL work\n'}, size_bytes = 90, revision = revision + 1 where id = ${spec.documentId}`
    expect((await begin(P.mia, p))!.changed.map((d) => d.title)).toEqual(['Just written'])
  })

  test('it stands beside one and two opened things, whatever they are, and not beside three', async () => {
    const p = await newProject()
    const spec = await aWrittenSpec(p, 'Basket', '2025-01-01T00:00:00Z')
    const [one, two] = [await item(p, 'ready'), await aFile(p, 'Kick-off.md')]
    expect(await begin(P.mia, p, [spec.documentId])).toBeDefined()
    expect(await begin(P.mia, p, [spec.documentId], [one])).toBeDefined()
    expect(await begin(P.mia, p, [spec.documentId], [one], [two])).toBeUndefined()
    expect(await begin(P.mia, p, [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()])).toBeUndefined()
  })

  test('the Owners of the project first, in the order they came; its Admins when the Owner asks; nobody who left, whose account is deleted or who may only look on', async () => {
    const p = await newProject()
    await item(p, 'ready')
    const people = await Promise.all(['Second', 'Left', 'Deleted', 'Onlooker', 'Admin'].map(async (name) => {
      const person = await w.signIn(uniqueEmail(name.toLowerCase()))
      await addMember(w, A, person, 'editor')
      await sql()`update users set display_name = ${name} where id = ${person.userId}`
      return person
    }))
    await sql()`update users set display_name = 'First' where id = ${P.owner.userId}`
    for (const [at, person] of people.entries()) {
      w.clock.now += 1_000
      await inA((tx) => putMember(tx, sctx, by(), p, person.userId, at === 4 ? 'admin' : 'owner'))
      await sql()`update spec_project_members set created_at = ${`2025-01-0${at + 2}T00:00:00Z`}::timestamptz where project_id = ${p} and user_id = ${person.userId}`
    }
    await sql()`update spec_project_members set created_at = '2025-01-01T00:00:00Z' where project_id = ${p} and user_id = ${P.owner.userId}`
    await sql()`update users set deleted_at = now() where id = ${people[2]!.userId}`
    await sql()`delete from memberships where org_id = ${A} and user_id = ${people[1]!.userId}`
    await sql()`update memberships set role = 'viewer' where org_id = ${A} and user_id = ${people[3]!.userId}`
    expect((await begin(P.mia, p))!.people).toEqual(['First', 'Second'])
    await sql()`update spec_project_members set role = 'editor' where project_id = ${p} and user_id = ${people[0]!.userId}`
    expect((await begin(P.owner, p))!.people).toEqual(['Admin'])
    // an Owner of the organisation without a role on the project is nobody to ask about it
    await sql()`update spec_project_members set role = 'editor' where project_id = ${p} and user_id = ${people[4]!.userId}`
    expect((await begin(P.owner, p))!.people).toEqual([])
  })

  test('somebody with a part of the project: what is in it; a guest: no names, and no work to take', async () => {
    const p = await newProject()
    await aProductDoc(p, 'product', '# The shop\n\nIt sells to nine countries.')
    await aWrittenSpec(p, 'Not theirs', '2025-01-01T00:00:00Z')
    await item(p, 'ready')
    const feature = await inA<string>(async (tx) => (await createProjectDoc(tx, sctx, by(), p, { kind: 'feature', name: 'theirs', title: 'Theirs' } as never)).id)
    const part = await w.signIn(uniqueEmail('begins'))
    await addMember(w, A, part, 'editor')
    expect((await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/spec-projects/${p}/area-members/${part.userId}`, { role: 'editor', documentIds: [feature] })).status).toBe(200)
    expect(JSON.stringify(await opened(part, p, []))).not.toContain('Not theirs')
    const guest = await w.signIn(uniqueEmail('begins-guest'))
    await guestRows(sql(), { orgId: A, projectId: p, by: P.owner.userId, userId: guest.userId, email: guest.email, role: 'editor', now: w.clock.now })
    expect(await begin(guest, p)).toMatchObject({ people: [], free: 0 })
  })
})

describe('who gets what', () => {
  test('somebody with a part of the project and a guest: only what they may open, whatever ids they ask with, and no word of a run', async () => {
    const p = await newProject()
    const feature = (title: string) => inA<string>(async (tx) => (await createProjectDoc(tx, sctx, by(), p, { kind: 'feature', name: title.toLowerCase(), title } as never)).id)
    const [theirs, hidden] = [await feature('Theirs'), await feature('Hidden')]
    const item = await aBlockedItem(sql(), forMia(p))
    const part = await w.signIn(uniqueEmail('part'))
    await addMember(w, A, part, 'editor')
    expect((await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/spec-projects/${p}/area-members/${part.userId}`, { role: 'editor', documentIds: [theirs] })).status).toBe(200)
    expect(await opened(part, p, [theirs, hidden], [item])).toMatchObject({ documents: [{ documentId: theirs, title: 'Theirs', specName: null, kind: 'feature' }], workItems: [] })
    const guest = await w.signIn(uniqueEmail('guest'))
    await guestRows(sql(), { orgId: A, projectId: p, by: P.owner.userId, userId: guest.userId, email: guest.email, role: 'editor', now: w.clock.now })
    // a guest reads the documents and the work items of the project, and nothing about its runs
    const work = { orgId: A, projectId: p, person: P.mia.userId, now: w.clock.now }
    await aCloudRun(sql(), work, await aWorkspace(sql(), work), { item })
    expect((await opened(P.mia, p, [], [item])).workItems).toMatchObject([{ agentAtWork: true }])
    expect((await opened(guest, p, [], [item])).workItems).toMatchObject([{ status: 'blocked', agentAtWork: false }])
  })

  test('another organisation, a stranger to a private project and signed out get nothing', async () => {
    const p = await newProject()
    const spec = await aSpec(sql(), { orgId: A, projectId: p, title: 'Private plan' })
    const query = `?documents=${spec.documentId}&files=${await aFile(p, 'Private plan.md')}`
    expect((await ask(null, p, query)).status).toBe(401)
    for (const [who, orgId] of [[P.outsider, A], [P.stranger, A], [P.outsider, c.orgB.id]] as const) {
      const res = await ask(who, p, query, orgId)
      expect([res.status, res.text.includes('Private plan')]).toEqual([404, false])
    }
  })
})
