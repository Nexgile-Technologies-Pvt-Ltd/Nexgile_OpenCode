/**
 * QAL-1: with whom somebody shares a document hears of it, on PostgreSQL through the routes: once for each time it is shared, with who
 * did it, what they can do there and whether they see its project anyhow; not of another access, of the end of it, or of what they did
 * themselves; and nothing is said of a call that was refused. Run by `bun run test:platform specs/__tests__/share-notice`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { SpecsShareRole } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { createProjectDoc } from '../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let made = 0

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'shared')
  A = c.orgA.id
  await w.t.admin`update users set display_name = 'Olivia Owner' where id = ${c.members.A.owner.userId}`
}, 120_000)
afterAll(async () => w?.close(), 60_000)

/** A private project with one spec: its key and its requirements. */
async function aSpec(member?: Person) {
  const n = ++made
  const ctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: c.members.A.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(A, async (tx) => {
    const project = await createProject(tx, ctx, actor, { name: `Shop ${n}`, key: `SN${n}`, visibility: 'private' })
    const { spec, documents } = await createSpec(tx, ctx, actor, project.id, { name: 'Keep the basket', type: 'feature' })
    if (member) await putMember(tx, ctx, actor, project.id, member.userId, 'viewer')
    return { projectId: project.id, key: project.key, slug: spec.slug, documentId: documents.find((d) => d.kind === 'requirements')!.id, designId: documents.find((d) => d.kind === 'design')!.id }
  }, { userId: actor.userId })
}
const put = (by: Person, documentId: string, who: Person, role: SpecsShareRole, org = A) => w.call(by, 'PUT', `/api/v1/orgs/${org}/documents/${documentId}/shares/${who.userId}`, { role })
const remove = (by: Person, documentId: string, who: Person) => w.call(by, 'DELETE', `/api/v1/orgs/${A}/documents/${documentId}/shares/${who.userId}`)
const told = async (documentId: string) =>
  [...((await w.t.admin`select user_id as "to", payload from notifications where type = 'specs.document.shared' and payload ->> 'documentId' = ${documentId} order by created_at, id`) as Array<{ to: string; payload: Record<string, unknown> }>)]
const emails = async (documentId: string) =>
  ((await w.t.admin`select e.user_id as "to" from email_outbox e where e.template = 'specs.document.shared' and exists (select 1 from notifications n where n.id = any(e.notification_ids) and n.payload ->> 'documentId' = ${documentId})`) as Array<{ to: string }>).map((e) => e.to)

test('somebody outside the project hears once who shared what and what they can do; the notice stands in their list', async () => {
  const { owner, editor } = c.members.A
  const s = await aSpec()
  expect((await put(owner, s.documentId, editor, 'commenter')).status).toBe(200)
  const payload = { projectKey: s.key, specSlug: s.slug, documentKind: 'requirements', documentId: s.documentId, title: 'Keep the basket: Requirements', role: 'commenter', actorName: 'Olivia Owner' }
  expect(await told(s.documentId)).toEqual([{ to: editor.userId, payload }])
  expect(await emails(s.documentId)).toEqual([editor.userId])
  const inInbox = async () => {
    const { items } = (await w.call(editor, 'GET', `/api/v1/me/notifications?orgId=${A}`)).body as { items: Array<{ type: string; payload: { documentId?: string; role?: string } }> }
    expect((await w.call(editor, 'GET', `/api/v1/me/notifications/unread-count?orgId=${A}`)).body).toEqual({ count: items.length })
    return items.filter((one) => one.payload.documentId === s.documentId || one.payload.documentId === s.designId)
  }
  expect((await inInbox()).map((one) => [one.type, one.payload])).toEqual([['specs.document.shared', payload]])
  // what is about this document is there, and what is about another one of the same project is not
  for (const documentId of [s.documentId, s.designId]) {
    await w.t.admin`insert into notifications (id, org_id, user_id, type, payload, resource_type, resource_id, created_at)
      values (${Bun.randomUUIDv7()}, ${A}, ${editor.userId}, 'specs.comment.mentioned', ${{ projectKey: s.key, specSlug: s.slug, documentKind: 'requirements', documentId }}::jsonb, 'spec_document', ${documentId}, ${new Date(w.clock.now + 500)})`
  }
  expect((await inInbox()).map((one) => [one.type, one.payload.documentId])).toEqual([['specs.comment.mentioned', s.documentId], ['specs.document.shared', s.documentId]])

  // the same again, another access, and none: nothing new
  for (const role of ['commenter', 'viewer'] as const) expect((await put(owner, s.documentId, editor, role)).status).toBe(200)
  expect((await remove(owner, s.documentId, editor)).status).toBe(204)
  expect(await told(s.documentId)).toHaveLength(1)
  // they cannot open it any more, so nothing in the inbox leads there
  expect(await inInbox()).toEqual([])

  // shared again: again
  w.clock.now += 1_000
  expect((await put(owner, s.documentId, editor, 'viewer')).status).toBe(200)
  expect((await told(s.documentId)).map((one) => one.payload.role)).toEqual(['commenter', 'viewer'])
  expect((await inInbox()).map((one) => one.type)).toEqual(['specs.document.shared', 'specs.comment.mentioned', 'specs.document.shared'])
})

test('a Viewer of the project, who may open it anyhow, hears of it with the way to the page itself', async () => {
  const { owner, viewer } = c.members.A
  const s = await aSpec(viewer)
  expect((await put(owner, s.documentId, viewer, 'viewer')).status).toBe(200)
  expect(await told(s.documentId)).toMatchObject([{ to: viewer.userId, payload: { specSlug: s.slug, documentKind: 'requirements', role: null } }])
  expect(await emails(s.documentId)).toEqual([viewer.userId])
})

test('a page of the project itself is told by its name', async () => {
  const { owner, editor } = c.members.A
  const s = await aSpec()
  const ctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const doc = await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, ctx, { userId: owner.userId, source: 'person' }, s.projectId, { kind: 'product', name: 'returns-on-one-page', title: 'Returns on one page' }), { userId: owner.userId })
  expect((await put(owner, doc.id, editor, 'viewer')).status).toBe(200)
  expect(await told(doc.id)).toMatchObject([{ payload: { specSlug: null, docName: 'returns-on-one-page', title: 'Returns on one page' } }])
})

test('a Viewer of the organisation reads that they can read, whatever was chosen', async () => {
  const { owner, viewer } = c.members.A
  const s = await aSpec()
  expect((await put(owner, s.documentId, viewer, 'commenter')).status).toBe(200)
  expect((await told(s.documentId)).map((one) => one.payload.role)).toEqual(['viewer'])
})

test('two who share it with the same person at the same moment tell them once', async () => {
  const { owner, admin, editor } = c.members.A
  const s = await aSpec()
  const answers = await Promise.all([put(owner, s.documentId, editor, 'viewer'), put(admin, s.documentId, editor, 'viewer')])
  expect(answers.map(({ status }) => status)).toEqual([200, 200])
  expect(await told(s.documentId)).toHaveLength(1)
})

test('nothing is said of what somebody shares with themselves, nor of a call that is refused', async () => {
  const { owner, admin, editor, viewer } = c.members.A
  const s = await aSpec()
  expect((await put(admin, s.documentId, admin, 'viewer')).status).toBe(200)
  expect((await put(editor, s.documentId, viewer, 'viewer')).status).toBe(404)
  expect((await put(owner, s.documentId, c.members.B.editor, 'viewer')).status).toBeGreaterThanOrEqual(400)
  expect((await put(c.members.B.owner, s.documentId, editor, 'viewer')).status).toBe(404)
  expect(await told(s.documentId)).toEqual([])
  expect(await emails(s.documentId)).toEqual([])
})
