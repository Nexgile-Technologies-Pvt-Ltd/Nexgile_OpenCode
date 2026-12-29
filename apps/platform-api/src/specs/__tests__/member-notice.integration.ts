/**
 * QAL-1: who gets a role on a project hears of it, on PostgreSQL through the routes: once for each time they are added, with
 * who gave the role and what it comes to; not of a role that changes or goes, nor of one they took themselves; nobody else
 * hears of it, and nothing is said of a call that was refused. An invitation that brings a role says nothing beside itself:
 * `modules/home/__tests__/invited.integration.ts`. Run by `bun run test:platform specs/__tests__/member-notice`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { SpecsRole } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { createProject, DEFAULT_SPECS_LIMITS } from '../store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let made = 0

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'notice')
  A = c.orgA.id
  await w.t.admin`update users set display_name = 'Olivia Owner' where id = ${c.members.A.owner.userId}`
}, 120_000)
afterAll(async () => w?.close(), 60_000)

async function aProject(): Promise<{ id: string; key: string; name: string }> {
  const n = ++made
  return w.t.db.withOrg(A, (tx) => createProject(tx, { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }, { userId: c.members.A.owner.userId, source: 'person' }, { name: `Shop ${n}`, key: `MN${n}`, visibility: 'private' }), { userId: c.members.A.owner.userId })
}
const put = (by: Person, projectId: string, who: Person, role: SpecsRole, org = A) => w.call(by, 'PUT', `/api/v1/orgs/${org}/spec-projects/${projectId}/members/${who.userId}`, { role })
const remove = (by: Person, projectId: string, who: Person) => w.call(by, 'DELETE', `/api/v1/orgs/${A}/spec-projects/${projectId}/members/${who.userId}`)
type Told = { to: string; payload: Record<string, unknown> }
const told = async (projectId: string) => (await w.t.admin`select user_id as "to", payload from notifications where type = 'specs.member.added' and payload ->> 'projectId' = ${projectId} order by created_at, id`) as Told[]
const emails = async (projectId: string) =>
  ((await w.t.admin`select e.user_id as "to" from email_outbox e where e.template = 'specs.member.added' and exists (select 1 from notifications n where n.id = any(e.notification_ids) and n.payload ->> 'projectId' = ${projectId})`) as Array<{ to: string }>).map((e) => e.to)

test('who is added hears once who gave them which role, in the app and by email; nobody else does', async () => {
  const { owner, editor } = c.members.A
  const p = await aProject()
  expect((await put(owner, p.id, editor, 'commenter')).status).toBe(200)
  const one = { to: editor.userId, payload: { projectId: p.id, projectKey: p.key, projectName: p.name, role: 'commenter', actorName: 'Olivia Owner' } }
  expect(await told(p.id)).toEqual([one])
  expect(await emails(p.id)).toEqual([editor.userId])

  // the same again, another role, and one less: nothing new
  for (const role of ['commenter', 'admin', 'viewer'] as const) expect((await put(owner, p.id, editor, role)).status).toBe(200)
  expect(await told(p.id)).toHaveLength(1)
  expect((await remove(owner, p.id, editor)).status).toBe(204)
  expect(await told(p.id)).toHaveLength(1)

  // added again: again, with the role of now
  w.clock.now += 1_000
  expect((await put(owner, p.id, editor, 'editor')).status).toBe(200)
  expect((await told(p.id)).map(({ payload }) => payload.role)).toEqual(['commenter', 'editor'])
})

test('two who add the same person at the same moment tell them once', async () => {
  const { owner, admin, editor } = c.members.A
  const p = await aProject()
  const answers = await Promise.all([put(owner, p.id, editor, 'editor'), put(admin, p.id, editor, 'editor')])
  expect(answers.map(({ status }) => status)).toEqual([200, 200])
  expect(await told(p.id)).toHaveLength(1)
})

test('a role that somebody takes themselves is no news to them', async () => {
  const { admin } = c.members.A
  const p = await aProject()
  expect((await put(admin, p.id, admin, 'editor')).status).toBe(200)
  expect(await told(p.id)).toEqual([])
})

test('a Viewer of the organisation is told what they can do, not the role that was meant', async () => {
  const { owner, viewer } = c.members.A
  const p = await aProject()
  expect((await put(owner, p.id, viewer, 'editor')).status).toBe(200)
  expect((await told(p.id)).map(({ to, payload }) => [to, payload.role])).toEqual([[viewer.userId, 'viewer']])
})

test('a call that is refused says nothing: without the right, for somebody from elsewhere, from another organisation', async () => {
  const { owner, editor, viewer } = c.members.A
  const p = await aProject()
  expect((await put(editor, p.id, viewer, 'viewer')).status).toBe(404)
  expect((await put(owner, p.id, c.members.B.editor, 'viewer')).status).toBeGreaterThanOrEqual(400)
  expect((await put(c.members.B.owner, p.id, editor, 'viewer')).status).toBe(404)
  expect((await put(c.members.B.owner, p.id, editor, 'viewer', c.orgB.id)).status).toBe(404)
  expect(await told(p.id)).toEqual([])
  expect(await emails(p.id)).toEqual([])
})
