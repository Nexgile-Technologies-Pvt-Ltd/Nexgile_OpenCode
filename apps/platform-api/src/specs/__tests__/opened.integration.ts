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
