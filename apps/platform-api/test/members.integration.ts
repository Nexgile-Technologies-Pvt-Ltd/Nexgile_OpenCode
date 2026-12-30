/**
 * Members against PostgreSQL (PLT-04): the member list (pages, emails only for owners and admins), role changes, the
 * last-owner rule under concurrent requests, what admins may not do to owners, removing and leaving, and a removed
 * member's next request. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { addMember, createOrg, orgsWorld, uniqueEmail, type OrgsWorld, type Person } from './helpers/two-orgs.ts'

let w: OrgsWorld
beforeAll(async () => {
  w = await orgsWorld()
})
afterAll(async () => {
  await w?.close()
})

let n = 0
const slug = () => `members-${++n}-${Date.now().toString(36)}`

async function org(roles: Array<'owner' | 'admin' | 'editor' | 'viewer'>) {
  const owner = await w.signIn(uniqueEmail('owner'))
  const o = await createOrg(w, owner, 'Members', slug())
  const people: Person[] = []
  for (const role of roles) {
    const p = await w.signIn(uniqueEmail(role))
    await addMember(w, o.id, p, role)
    people.push(p)
  }
  return { owner, org: o, people }
}

async function roleOf(orgId: string, userId: string): Promise<string | null> {
  const rows = await w.t.admin`select role from memberships where org_id = ${orgId} and user_id = ${userId}`
  return (rows[0] as { role: string } | undefined)?.role ?? null
}

async function audit(action: string, targetId: string) {
  return (await w.t.admin`select org_id, actor_id, details from audit_events where action = ${action} and target_id = ${targetId}`) as Array<{
    org_id: string
    actor_id: string
    details: Record<string, unknown>
  }>
}

describe('the member list', () => {
  test('as a viewer and as an editor the items have no email key; as an owner and an admin they do', async () => {
    const { owner, org: o, people } = await org(['admin', 'editor', 'viewer'])
    const [admin, editor, viewer] = people as [Person, Person, Person]
    for (const who of [viewer, editor]) {
      const res = await w.call(who, 'GET', `/api/v1/orgs/${o.id}/members`)
      expect(res.status).toBe(200)
      expect(res.body.items).toHaveLength(4)
      for (const item of res.body.items) expect(Object.keys(item).sort()).toEqual(['displayName', 'joinedAt', 'role', 'userId'])
      for (const p of [owner, admin, editor, viewer]) expect(res.text).not.toContain(p.email)
    }
    for (const who of [owner, admin]) {
      const res = await w.call(who, 'GET', `/api/v1/orgs/${o.id}/members`)
      expect(res.body.items.map((i: { email: string }) => i.email).sort()).toEqual([owner, admin, editor, viewer].map((p) => p.email).sort())
    }
    const first = (await w.call(owner, 'GET', `/api/v1/orgs/${o.id}/members`)).body.items[0]
    expect(first).toMatchObject({ userId: owner.userId, role: 'owner' })
  })

  test('with 250 members, limit=100 gives three pages with 250 distinct users and no repeats; limit=101 and a made-up cursor give 400', async () => {
    const { owner, org: o } = await org([])
    // 249 more people, inserted directly (signing each in is not what this test is about).
    const tag = o.id.slice(-12)
    await w.t.admin`
      insert into users (id, primary_email, email_verified, display_name)
      select gen_random_uuid(), 'bulk-' || g || '-' || ${tag} || '@bulk.test', true, 'Bulk ' || g from generate_series(1, 249) g`
    // Many share one joined time, so the order falls back to the user id.
    await w.t.admin`
      insert into memberships (org_id, user_id, role, created_at)
      select ${o.id}, id, 'viewer', now() - (row_number() over () % 7) * interval '1 second' from users where primary_email like ${`bulk-%-${tag}@bulk.test`}`
    const seen: string[] = []
    let cursor: string | null = null
    const sizes: number[] = []
    do {
      const q: string = cursor ? `?limit=100&cursor=${cursor}` : '?limit=100'
      const res = await w.call(owner, 'GET', `/api/v1/orgs/${o.id}/members${q}`)
      expect(res.status).toBe(200)
      sizes.push(res.body.items.length)
      seen.push(...res.body.items.map((i: { userId: string }) => i.userId))
      cursor = res.body.nextCursor
    } while (cursor)
    expect(sizes).toEqual([100, 100, 50])
    expect(new Set(seen).size).toBe(250)
    expect(seen).toHaveLength(250)
    expect((await w.call(owner, 'GET', `/api/v1/orgs/${o.id}/members?limit=101`)).status).toBe(400)
    expect((await w.call(owner, 'GET', `/api/v1/orgs/${o.id}/members?limit=0`)).status).toBe(400)
    for (const bad of ['nope', Buffer.from('1.x').toString('base64url'), 'a'.repeat(600)]) {
      const res = await w.call(owner, 'GET', `/api/v1/orgs/${o.id}/members?cursor=${bad}`)
      expect(res.status).toBe(400)
      expect(res.body.error.code).toBe('validation_failed')
    }
    expect((await w.call(owner, 'GET', `/api/v1/orgs/${o.id}/members`)).body.items).toHaveLength(50)
  })
})

describe('searching the member list', () => {
  test('finds a person by any part of their name, without case or accents, wherever they are in the list; by role; and in pages', async () => {
    const { owner, org: o } = await org([])
    const tag = o.id.slice(-12)
    const names = [...Array.from({ length: 120 }, (_, i) => `Person ${i + 1}`), 'Élodie Durand', 'Müller, Jörg', 'محمد علي', '李雷', '100% _sure_', 'Inês O’Connor', 'ELODIE Martin']
    await w.t.admin`
      insert into users (id, primary_email, email_verified, display_name)
      select gen_random_uuid(), 'find-' || n || '-' || ${tag} || '@Bulk.test', true, name
      from jsonb_array_elements_text((${{ names }}::jsonb) -> 'names') with ordinality x(name, n)`
    await w.t.admin`
      insert into memberships (org_id, user_id, role, created_at)
      select ${o.id}, id, case when display_name like '%lodie%' or display_name like 'ELODIE%' then 'admin' else 'viewer' end, now() + split_part(primary_email::text, '-', 2)::int * interval '1 second'
      from users where primary_email like ${`find-%-${tag}@bulk.test`}`
    const find = async (query: Record<string, string>, who = owner) => (await w.call(who, 'GET', `/api/v1/orgs/${o.id}/members?${new URLSearchParams(query)}`)).body
    const found = async (query: Record<string, string>, who = owner) => (await find(query, who)).items.map((i: { displayName: string }) => i.displayName)

    // The last to join: behind the first two pages of 50
    for (const q of ['elodie', 'ÉLODIE', ' lodie ']) expect(await found({ q })).toEqual(['Élodie Durand', 'ELODIE Martin'])
    expect(await found({ q: 'jorg' })).toEqual(['Müller, Jörg'])
    for (const q of ["o'connor", 'OConnor', 'O’CONNOR', 'ines o`c']) expect(await found({ q })).toEqual(['Inês O’Connor'])
    expect(await found({ q: 'محمد' })).toEqual(['محمد علي'])
    expect(await found({ q: '李' })).toEqual(['李雷'])
    // Not a pattern
    expect(await found({ q: '%' })).toEqual(['100% _sure_'])
    expect(await found({ q: '_' })).toEqual(['100% _sure_'])
    expect(await found({ q: "'; drop table users; --" })).toEqual([])
    expect((await found({ q: '   ' })).length).toBe(50)

    expect(await found({ role: 'admin' })).toEqual(['Élodie Durand', 'ELODIE Martin'])
    expect(await found({ role: 'owner', q: 'person' })).toEqual([])
    expect((await w.call(owner, 'GET', `/api/v1/orgs/${o.id}/members?role=boss`)).status).toBe(400)
    expect((await w.call(owner, 'GET', `/api/v1/orgs/${o.id}/members?q=${'a'.repeat(201)}`)).status).toBe(400)

    const first = await find({ q: 'person', limit: '100' })
    const second = await find({ q: 'person', limit: '100', cursor: first.nextCursor })
    expect([first.items.length, second.items.length, second.nextCursor]).toEqual([100, 20, null])

    // By email for an owner; somebody who may not see emails finds nobody by one
    expect(await found({ q: `find-7-${tag}@bulk.TEST` })).toEqual(['Person 7'])
    const editor = await w.signIn(uniqueEmail('editor'))
    await addMember(w, o.id, editor, 'editor')
    expect(await found({ q: 'elodie' }, editor)).toEqual(['Élodie Durand', 'ELODIE Martin'])
    expect(await found({ q: `find-7-${tag}` }, editor)).toEqual([])
    expect(await found({ q: 'bulk.test' }, editor)).toEqual([])
  })
})

describe('roles and the last owner', () => {
  test('the last owner cannot be demoted or removed or leave (409 last_owner); a second owner can be, by an owner', async () => {
    const { owner, org: o, people } = await org(['admin'])
    const [admin] = people as [Person]
    const demote = await w.call(owner, 'PATCH', `/api/v1/orgs/${o.id}/members/${owner.userId}`, { role: 'admin' })
    expect(demote.status).toBe(409)
    expect(demote.body.error.details.reason).toBe('last_owner')
    const leave = await w.call(owner, 'DELETE', `/api/v1/orgs/${o.id}/members/${owner.userId}`)
    expect(leave.status).toBe(409)
    expect(leave.body.error.details.reason).toBe('last_owner')
    expect(await roleOf(o.id, owner.userId)).toBe('owner')

    // An owner may make another owner; then either may step down.
    const promote = await w.call(owner, 'PATCH', `/api/v1/orgs/${o.id}/members/${admin.userId}`, { role: 'owner' })
    expect(promote.status).toBe(200)
    expect(promote.body).toMatchObject({ userId: admin.userId, role: 'owner', email: admin.email })
    expect((await audit('member.role_changed', admin.userId)).at(-1)).toMatchObject({ org_id: o.id, actor_id: owner.userId, details: { from: 'admin', to: 'owner' } })
    const stepDown = await w.call(owner, 'PATCH', `/api/v1/orgs/${o.id}/members/${owner.userId}`, { role: 'editor' })
    expect(stepDown.status).toBe(200)
    // An editor sees no emails, also in the answer about themselves.
    expect(Object.keys(stepDown.body)).not.toContain('email')
    expect(await roleOf(o.id, owner.userId)).toBe('editor')
  })

  test('an admin cannot demote, remove or create an owner (403, authz.denied owner_protected); an admin may change editors and viewers', async () => {
    const { owner, org: o, people } = await org(['admin', 'editor'])
    const [admin, editor] = people as [Person, Person]
    for (const [method, path, body] of [
      ['PATCH', `/api/v1/orgs/${o.id}/members/${owner.userId}`, { role: 'admin' }],
      ['DELETE', `/api/v1/orgs/${o.id}/members/${owner.userId}`, undefined],
      ['PATCH', `/api/v1/orgs/${o.id}/members/${editor.userId}`, { role: 'owner' }],
      ['PATCH', `/api/v1/orgs/${o.id}/members/${admin.userId}`, { role: 'owner' }],
    ] as const) {
      const res = await w.call(admin, method, path, body)
      expect(res.status).toBe(403)
      expect(res.body.error.code).toBe('forbidden')
      // the answer names the rule too (docs/cloud/organisations-and-roles.md), so a client can say why
      expect(res.body.error.details).toEqual({ reason: 'owner_protected' })
    }
    expect(await roleOf(o.id, owner.userId)).toBe('owner')
    expect(await roleOf(o.id, editor.userId)).toBe('editor')
    const denied = (await w.t.admin`select details from audit_events where action = 'authz.denied' and actor_id = ${admin.userId} and org_id = ${o.id}`) as Array<{ details: Record<string, unknown> }>
    expect(denied).toHaveLength(4)
    expect(denied.every((d) => d.details.reason === 'owner_protected')).toBe(true)
    expect(denied.map((d) => d.details.action).sort()).toEqual(['member.remove', 'member.role.update', 'member.role.update', 'member.role.update'])
    const ok = await w.call(admin, 'PATCH', `/api/v1/orgs/${o.id}/members/${editor.userId}`, { role: 'viewer' })
    expect(ok.status).toBe(200)
    expect(ok.body.role).toBe('viewer')
  })

  test('editors and viewers cannot change roles or remove others (403); unknown and other-organisation users give 404; a bad role gives 400', async () => {
    const { owner, org: o, people } = await org(['editor', 'viewer'])
    const [editor, viewer] = people as [Person, Person]
    for (const who of [editor, viewer]) {
      expect((await w.call(who, 'PATCH', `/api/v1/orgs/${o.id}/members/${owner.userId}`, { role: 'viewer' })).status).toBe(403)
      expect((await w.call(who, 'DELETE', `/api/v1/orgs/${o.id}/members/${owner.userId}`)).status).toBe(403)
    }
    const elsewhere = await org([])
    for (const id of [elsewhere.owner.userId, '00000000-0000-7000-8000-000000000000']) {
      expect((await w.call(owner, 'PATCH', `/api/v1/orgs/${o.id}/members/${id}`, { role: 'viewer' })).status).toBe(404)
      expect((await w.call(owner, 'DELETE', `/api/v1/orgs/${o.id}/members/${id}`)).status).toBe(404)
    }
    expect(await roleOf(elsewhere.org.id, elsewhere.owner.userId)).toBe('owner')
    expect((await w.call(owner, 'PATCH', `/api/v1/orgs/${o.id}/members/${editor.userId}`, { role: 'superuser' })).status).toBe(400)
    expect((await w.call(owner, 'PATCH', `/api/v1/orgs/${o.id}/members/${editor.userId}`, { role: 'viewer', extra: 1 })).status).toBe(400)
  })

  test('two owners demoting each other at the same moment end with exactly one owner: one 200, one 409 last_owner', async () => {
    // on a busy machine the second request can begin after the first is through: then its person is no Owner any more, and is told so.
    // That says nothing about two at once, so the rounds go on until five of them were
    let atOnce = 0
    for (let round = 0; atOnce < 5; round++) {
      expect({ round, atOnce, isEnough: round < 40 }).toEqual({ round, atOnce, isEnough: true })
      const { owner, org: o, people } = await org(['owner'])
      const [other] = people as [Person]
      const [x, y] = await Promise.all([
        w.call(owner, 'PATCH', `/api/v1/orgs/${o.id}/members/${other.userId}`, { role: 'admin' }),
        w.call(other, 'PATCH', `/api/v1/orgs/${o.id}/members/${owner.userId}`, { role: 'admin' }),
      ])
      const refused = x.status === 200 ? y : x
      expect([x.status, y.status].filter((s) => s === 200)).toHaveLength(1)
      const said = { status: refused.status, reason: refused.body.error.details?.reason }
      if (said.status === 409) atOnce++
      expect(said).toEqual(said.status === 409 ? { status: 409, reason: 'last_owner' } : { status: 403, reason: said.reason })
      const owners = await w.t.admin`select user_id from memberships where org_id = ${o.id} and role = 'owner'`
      expect(owners).toHaveLength(1)
    }
  })

  test('an owner removing the other owner while that one demotes them also ends with one owner', async () => {
    const { owner, org: o, people } = await org(['owner'])
    const [other] = people as [Person]
    await Promise.all([
      w.call(owner, 'DELETE', `/api/v1/orgs/${o.id}/members/${other.userId}`),
      w.call(other, 'PATCH', `/api/v1/orgs/${o.id}/members/${owner.userId}`, { role: 'viewer' }),
    ])
    const owners = await w.t.admin`select user_id from memberships where org_id = ${o.id} and role = 'owner'`
    expect(owners).toHaveLength(1)
  })
})

describe('removing and leaving', () => {
  test('a removed member gets 404 on the organisation on their next request (member.removed); /me and GET /api/v1/orgs no longer list it', async () => {
    const { owner, org: o, people } = await org(['editor'])
    const [editor] = people as [Person]
    expect((await w.call(editor, 'GET', `/api/v1/orgs/${o.id}`)).status).toBe(200)
    expect((await w.call(editor, 'PUT', '/api/v1/me/current-org', { orgId: o.id })).status).toBe(200)
    const removed = await w.call(owner, 'DELETE', `/api/v1/orgs/${o.id}/members/${editor.userId}`)
    expect(removed.status).toBe(204)
    for (const path of [`/api/v1/orgs/${o.id}`, `/api/v1/orgs/${o.id}/members`, `/api/v1/orgs/${o.id}/settings/egress`]) {
      expect((await w.call(editor, 'GET', path)).status).toBe(404)
    }
    expect((await w.call(editor, 'GET', '/api/v1/orgs')).body.items).toEqual([])
    const me = await w.call(editor, 'GET', '/api/v1/me')
    expect(me.body.memberships).toEqual([])
    expect(me.body.currentOrgId).toBeNull()
    expect((await audit('member.removed', editor.userId))[0]).toMatchObject({ org_id: o.id, actor_id: owner.userId, details: { role: 'editor' } })
  })

  test('a viewer leaves (member.left, no role needed); an admin removes a viewer; nobody can remove someone twice', async () => {
    const { org: o, people } = await org(['admin', 'viewer', 'viewer'])
    const [admin, viewer, other] = people as [Person, Person, Person]
    expect((await w.call(viewer, 'DELETE', `/api/v1/orgs/${o.id}/members/${viewer.userId}`)).status).toBe(204)
    expect((await audit('member.left', viewer.userId))[0]).toMatchObject({ org_id: o.id, actor_id: viewer.userId })
    expect((await w.call(viewer, 'DELETE', `/api/v1/orgs/${o.id}/members/${viewer.userId}`)).status).toBe(404)
    expect((await w.call(admin, 'DELETE', `/api/v1/orgs/${o.id}/members/${other.userId}`)).status).toBe(204)
    expect((await w.call(admin, 'DELETE', `/api/v1/orgs/${o.id}/members/${other.userId}`)).status).toBe(404)
    expect(await roleOf(o.id, other.userId)).toBeNull()
  })
})
