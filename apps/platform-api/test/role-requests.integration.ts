/**
 * A viewer asks for the role Editor against PostgreSQL (docs/cloud/organisations-and-roles.md#asking-for-the-role-editor).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { RoleAskResponse } from '@nexgile/platform-client'
import { addMember, createOrg, orgsWorld, uniqueEmail, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

const DAY = 86_400_000
let w: OrgsWorld
let app: WorldApp

beforeAll(async () => {
  w = await orgsWorld()
  app = w.app()
})
afterAll(async () => {
  await w?.close()
})

let k = 0
async function team(): Promise<{ org: OrgRef; owner: Person; admin: Person; viewer: Person }> {
  const tag = `roles${++k}-${Date.now().toString(36)}`
  const [owner, admin, viewer] = [await app.signIn(uniqueEmail(`owner-${tag}`)), await app.signIn(uniqueEmail(`admin-${tag}`)), await app.signIn(`viewer@${tag}.test`)]
  await nameOf(owner, 'Olivia Owner')
  await nameOf(admin, 'Adam Admin')
  await nameOf(viewer, 'Victor Viewer')
  const org = await createOrg(app, owner, `Team ${tag}`, tag)
  await addMember(w, org.id, admin, 'admin')
  await addMember(w, org.id, viewer, 'viewer')
  return { org, owner, admin, viewer }
}
const nameOf = (person: Person, displayName: string) => app.call(person, 'PATCH', '/api/v1/me', { displayName })
const mine = async (person: Person, org: OrgRef) => {
  const res = await app.call(person, 'GET', `/api/v1/orgs/${org.id}/role-request`)
  expect([res.status, res.text]).toEqual([200, res.text])
  return RoleAskResponse.parse(res.body)
}
const ask = (person: Person, org: OrgRef, note?: string) => app.call(person, 'POST', `/api/v1/orgs/${org.id}/role-request`, note === undefined ? {} : { note })
const requests = (person: Person, org: OrgRef, query = '') => app.call(person, 'GET', `/api/v1/orgs/${org.id}/role-requests${query}`)
const decide = (person: Person, org: OrgRef, id: string, how: 'accept' | 'decline') => app.call(person, 'POST', `/api/v1/orgs/${org.id}/role-requests/${id}/${how}`, undefined)
const roleOf = async (person: Person, org: OrgRef) => (await w.t.admin`select role from memberships where org_id = ${org.id} and user_id = ${person.userId}`)[0]?.role

describe('asking for the role Editor', () => {
  test('a viewer asks; the owner and the admins hear of it; one of them gives the role, and the person is told', async () => {
    const { org, owner, admin, viewer } = await team()
    expect(await mine(viewer, org)).toEqual({ ask: { state: 'open' }, administrators: ['Olivia Owner', 'Adam Admin'] })
    const asked = await ask(viewer, org, '  I write the specs of billing  ')
    const waiting = { state: 'waiting', at: new Date(w.clock.now).toISOString() }
    expect([asked.status, asked.body]).toEqual([200, { ask: waiting, administrators: ['Olivia Owner', 'Adam Admin'] }])
    // asked twice (another tab): the first one stays, and nobody hears of it again
    w.clock.now += 1000
    expect((await ask(viewer, org, 'Hello?')).body).toEqual(asked.body)

    const list = await requests(admin, org)
    expect(list.body).toEqual({
      items: [{ id: expect.any(String), userId: viewer.userId, email: viewer.email, name: 'Victor Viewer', note: 'I write the specs of billing', createdAt: waiting.at, expiresAt: new Date(Date.parse(waiting.at) + 30 * DAY).toISOString() }],
      nextCursor: null,
    })
    const [{ id }] = list.body.items
    const heard = await w.t.admin`select user_id, payload from notifications where org_id = ${org.id} and type = 'role_request.made'`
    expect(heard.map((r: { user_id: string }) => r.user_id).sort()).toEqual([owner.userId, admin.userId].sort())
    expect(heard[0]!.payload).toEqual({ requestId: id, personName: 'Victor Viewer' })
    for (const person of [owner, admin]) {
      expect((await app.call(person, 'GET', `/api/v1/orgs/${org.id}/home`)).body.waiting).toEqual([{ kind: 'role_requests', at: waiting.at, people: 1, name: 'Victor Viewer', email: viewer.email }])
    }
    expect((await app.call(viewer, 'GET', `/api/v1/orgs/${org.id}/home`)).body.waiting).toEqual([])

    expect((await decide(admin, org, id, 'accept')).status).toBe(204)
    expect(await roleOf(viewer, org)).toBe('editor')
    expect((await mine(viewer, org)).ask).toEqual({ state: 'none' })
    expect((await w.t.admin`select user_id, payload from notifications where org_id = ${org.id} and type = 'role_request.accepted'`) as unknown[]).toEqual([{ user_id: viewer.userId, payload: { requestId: id, role: 'editor' } }])
    expect((await w.t.admin`select template from email_outbox where org_id = ${org.id} and user_id = ${viewer.userId}`) as unknown[]).toEqual([{ template: 'role_request.accepted' }])

    // decided once
    for (const how of ['accept', 'decline'] as const) expect((await decide(owner, org, id, how)).status).toBe(404)
    expect((await requests(owner, org)).body.items).toEqual([])
    expect((await app.call(owner, 'GET', `/api/v1/orgs/${org.id}/home`)).body.waiting).toEqual([])
    const again = await ask(viewer, org)
    expect([again.status, again.body.error.details]).toEqual([409, { reason: 'not_needed' }])
    const rows = await w.t.admin`
      select action, actor_id, target_type, target_id, details from audit_events
      where org_id = ${org.id} and (action like 'role_request.%' or action = 'member.role_changed') order by occurred_at, id`
    expect(rows).toHaveLength(3)
    expect(rows).toEqual(
      expect.arrayContaining([
        { action: 'role_request.made', actor_id: viewer.userId, target_type: 'role_request', target_id: id, details: { role: 'editor' } },
        { action: 'member.role_changed', actor_id: admin.userId, target_type: 'user', target_id: viewer.userId, details: { from: 'viewer', to: 'editor' } },
        { action: 'role_request.accepted', actor_id: admin.userId, target_type: 'user', target_id: viewer.userId, details: { request_id: id, role: 'editor' } },
      ]),
    )
  })

  test('a declined request shows when, and the person can ask again after 7 days; one nobody decides on runs out after 30', async () => {
    const { org, owner, viewer } = await team()
    await ask(viewer, org)
    const [{ id }] = (await requests(owner, org)).body.items
    expect((await decide(owner, org, id, 'decline')).status).toBe(204)
    expect(await roleOf(viewer, org)).toBe('viewer')
    const at = w.clock.now
    const declined = { state: 'declined', at: new Date(at).toISOString(), from: new Date(at + 7 * DAY).toISOString() }
    expect((await mine(viewer, org)).ask).toEqual(declined as never)
    const again = await ask(viewer, org)
    expect([again.status, again.body.error.details]).toEqual([409, { reason: 'declined', from: declined.from }])
    expect((await w.t.admin`select details from audit_events where org_id = ${org.id} and action = 'role_request.declined'`) as unknown[]).toEqual([{ details: { user_id: viewer.userId } }])

    await w.t.admin`update role_requests set created_at = created_at - interval '8 days', decided_at = decided_at - interval '8 days' where id = ${id}`
    expect((await ask(viewer, org)).body.ask.state).toBe('waiting')
    await w.t.admin`update role_requests set created_at = created_at - interval '31 days', expires_at = expires_at - interval '31 days' where org_id = ${org.id} and decided_at is null`
    expect((await requests(owner, org)).body.items).toEqual([])
    expect((await mine(viewer, org)).ask).toEqual({ state: 'open' })
    expect((await ask(viewer, org)).body.ask.state).toBe('waiting')
  })

  test('a role that a group of the directory gives is asked for there; a role changed by hand meanwhile ends the request', async () => {
    const { org, owner, viewer } = await team()
    await ask(viewer, org)
    const [{ id }] = (await requests(owner, org)).body.items
    await w.t.admin`update memberships set role_group = 'Nexgile readers' where org_id = ${org.id} and user_id = ${viewer.userId}`
    expect((await mine(viewer, org)).ask).toEqual({ state: 'group', group: 'Nexgile readers' })
    const refused = await ask(viewer, org)
    expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'role_from_group' }])
    expect((await requests(owner, org)).body.items).toEqual([])
    const late = await decide(owner, org, id, 'accept')
    expect([late.status, late.body.error.details]).toEqual([409, { reason: 'role_from_group' }])
    expect(await roleOf(viewer, org)).toBe('viewer')

    await w.t.admin`update memberships set role_group = null where org_id = ${org.id} and user_id = ${viewer.userId}`
    expect((await requests(owner, org)).body.items).toHaveLength(1)
    await app.call(owner, 'PATCH', `/api/v1/orgs/${org.id}/members/${viewer.userId}`, { role: 'admin' })
    expect((await requests(owner, org)).body.items).toEqual([])
    // giving "editor" now would take rights away
    expect((await decide(owner, org, id, 'accept')).status).toBe(404)
    expect(await roleOf(viewer, org)).toBe('admin')
  })

  test('is decided by whoever may change roles; pages follow each other; it goes with the membership', async () => {
    const { org, owner, viewer } = await team()
    const editor = await app.signIn(uniqueEmail('role-editor'))
    await addMember(w, org.id, editor, 'editor')
    const others = []
    for (const n of [1, 2]) {
      const person = await app.signIn(uniqueEmail(`role-viewer${n}`))
      await addMember(w, org.id, person, 'viewer')
      others.push(person)
    }
    for (const person of [viewer, ...others]) {
      w.clock.now += 1000
      expect((await ask(person, org)).status).toBe(200)
    }
    const first = await requests(owner, org, '?limit=2')
    expect(first.body.items.map((r: { userId: string }) => r.userId)).toEqual([viewer.userId, others[0]!.userId])
    const second = await requests(owner, org, `?limit=2&cursor=${encodeURIComponent(first.body.nextCursor)}`)
    expect([second.body.items.map((r: { userId: string }) => r.userId), second.body.nextCursor]).toEqual([[others[1]!.userId], null])
    expect((await app.call(owner, 'GET', `/api/v1/orgs/${org.id}/home`)).body.waiting).toMatchObject([{ kind: 'role_requests', people: 3, name: 'Victor Viewer' }])

    const { id } = first.body.items[0]
    for (const person of [editor, viewer]) {
      expect((await requests(person, org)).status).toBe(403)
      for (const how of ['accept', 'decline'] as const) expect((await decide(person, org, id, how)).status).toBe(403)
    }
    expect((await app.call(owner, 'DELETE', `/api/v1/orgs/${org.id}/members/${viewer.userId}`, undefined)).status).toBe(204)
    expect((await requests(owner, org)).body.items).toHaveLength(2)
    expect((await w.t.admin`select 1 from role_requests where user_id = ${viewer.userId}`)).toHaveLength(0)
  })
})
