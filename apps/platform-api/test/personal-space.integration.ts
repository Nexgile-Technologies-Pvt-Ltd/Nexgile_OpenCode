/**
 * A person's personal space against PostgreSQL (ADR 0014): made once by `POST /api/v1/me/personal-space`, theirs
 * alone, marked `personal` wherever their organisations are listed, outside the quota of organisations, and refusing
 * what a space of one person cannot have (other members, single sign-on, a new owner, a rename, its own deletion).
 * The database keeps "one member" and "one per person" whatever the service does. Run by `bun run test:platform`
 * with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { PERSONAL_SPACE_BLOCKED_ACTIONS } from '@nexgile/platform-client'
import { orgsWorld, uniqueEmail, type OrgsWorld, type Person } from './helpers/two-orgs.ts'

let w: OrgsWorld
beforeAll(async () => {
  w = await orgsWorld()
})
afterAll(async () => {
  await w?.close()
})

let slugCounter = 0
const slug = (name: string) => `${name}-${++slugCounter}-${Date.now().toString(36)}`

interface Space {
  id: string
  slug: string
  name: string
  createdAt: string
  personal?: true
}

async function personalSpace(person: Person): Promise<Space> {
  const res = await w.call(person, 'POST', '/api/v1/me/personal-space')
  if (res.status !== 200) throw new Error(`the personal space answered ${res.status} ${res.text}`)
  return res.body.org as Space
}

async function denials(orgId: string) {
  return (await w.t.admin`
    select details->>'action' as action, details->>'reason' as reason from audit_events
    where action = 'authz.denied' and org_id = ${orgId} order by occurred_at`) as Array<{ action: string; reason: string }>
}

describe('starting a personal space', () => {
  test('a signed-in person gets a space of their own, as its owner and only member; asking again answers the same one', async () => {
    const ada = await w.signIn(uniqueEmail('ada'))
    const made = await w.call(ada, 'POST', '/api/v1/me/personal-space')
    expect(made.status).toBe(200)
    const space = made.body.org as Space
    expect(space).toEqual({ id: space.id, slug: space.slug, name: 'Personal', createdAt: space.createdAt, personal: true })
    expect(space.slug).toMatch(/^personal-[a-z2-7]{12}$/)

    const again = await w.call(ada, 'POST', '/api/v1/me/personal-space')
    expect(again.status).toBe(200)
    expect(again.body.org).toEqual(space)

    const rows = await w.t.admin`select o.personal, o.created_by, m.user_id, m.role from organizations o join memberships m on m.org_id = o.id where o.id = ${space.id}`
    expect(rows).toEqual([{ personal: true, created_by: ada.userId, user_id: ada.userId, role: 'owner' }])
    const [reserved] = await w.t.admin`select org_id from org_slugs where slug = ${space.slug}`
    expect(reserved.org_id).toBe(space.id)

    // Made once, so audited once, and said to be personal
    const audit = await w.t.admin`select actor_id, details from audit_events where action = 'org.created' and target_id = ${space.id}`
    expect(audit).toEqual([{ actor_id: ada.userId, details: { slug: space.slug, personal: true } }])
  })

  test('two requests at once make one space', async () => {
    const p = await w.signIn(uniqueEmail('twice'))
    const [a, b] = await Promise.all([w.call(p, 'POST', '/api/v1/me/personal-space'), w.call(p, 'POST', '/api/v1/me/personal-space')])
    expect([a.status, b.status]).toEqual([200, 200])
    expect(a.body.org.id).toBe(b.body.org.id)
    const [n] = await w.t.admin`select count(*)::int as n from organizations where created_by = ${p.userId} and personal`
    expect(n.n).toBe(1)
  })

  test('it needs a session: 401 without one', async () => {
    expect((await w.call(null, 'POST', '/api/v1/me/personal-space')).status).toBe(401)
  })
})

describe('the person, their personal space and their organisations', () => {
  test('/me and GET /api/v1/orgs mark the personal space; an organisation has no such mark; another person does not find it', async () => {
    const dev = await w.signIn(uniqueEmail('both'))
    const space = await personalSpace(dev)
    const s = slug('team')
    const team = await w.call(dev, 'POST', '/api/v1/orgs', { name: 'Acme Team', slug: s })
    expect(team.status).toBe(201)
    expect(team.body.org).toEqual({ id: team.body.org.id, slug: s, name: 'Acme Team', createdAt: team.body.org.createdAt })
    const [row] = await w.t.admin`select personal from organizations where id = ${team.body.org.id}`
    expect(row.personal).toBe(false)

    const me = await w.call(dev, 'GET', '/api/v1/me')
    expect(me.body.memberships).toEqual([
      { orgId: team.body.org.id, slug: s, name: 'Acme Team', role: 'owner' },
      { orgId: space.id, slug: space.slug, name: 'Personal', role: 'owner', personal: true },
    ])
    const list = await w.call(dev, 'GET', '/api/v1/orgs')
    expect(list.body.items).toEqual([
      { id: team.body.org.id, slug: s, name: 'Acme Team', createdAt: team.body.org.createdAt, role: 'owner' },
      { id: space.id, slug: space.slug, name: 'Personal', createdAt: space.createdAt, role: 'owner', personal: true },
    ])
    const got = await w.call(dev, 'GET', `/api/v1/orgs/${space.id}`)
    expect(got.status).toBe(200)
    expect(got.body).toEqual({ org: space, myRole: 'owner', memberCount: 1 })

    // It can be the session's current space, like an organisation
    expect((await w.call(dev, 'PUT', '/api/v1/me/current-org', { orgId: space.id })).status).toBe(200)
    expect((await w.call(dev, 'GET', '/api/v1/me')).body.currentOrgId).toBe(space.id)

    const other = await w.signIn(uniqueEmail('stranger'))
    expect((await w.call(other, 'GET', `/api/v1/orgs/${space.id}`)).status).toBe(404)
    expect((await w.call(other, 'PUT', '/api/v1/me/current-org', { orgId: space.id })).status).toBe(404)
    expect((await w.call(other, 'GET', '/api/v1/me')).body.memberships).toEqual([])
  })

  test('the quota of organisations does not count the personal space, and a full quota does not stop one', async () => {
    const one = w.app({ config: { orgs: { maxOrgsPerUser: 1, defaultMaxMembers: 50 } } })
    const p = await one.signIn(uniqueEmail('quota'))
    const space = await one.call(p, 'POST', '/api/v1/me/personal-space')
    expect(space.status).toBe(200)
    expect((await one.call(p, 'POST', '/api/v1/orgs', { name: 'Only', slug: slug('only') })).status).toBe(201)
    const second = await one.call(p, 'POST', '/api/v1/orgs', { name: 'Second', slug: slug('second') })
    expect(second.status).toBe(402)
    expect(second.body.error).toMatchObject({ code: 'quota_exceeded', details: { limit: 'orgs_per_user', max: 1 } })

    const q = await one.signIn(uniqueEmail('quota-first'))
    expect((await one.call(q, 'POST', '/api/v1/orgs', { name: 'First', slug: slug('first') })).status).toBe(201)
    expect((await one.call(q, 'POST', '/api/v1/me/personal-space')).status).toBe(200)
  })
})

describe('what a space of one person cannot have', () => {
  test('nobody is invited, removed, made its owner or signed in through a domain, and it is not renamed or deleted: 403 personal_space, audited as a denial', async () => {
    const owner = await w.signIn(uniqueEmail('alone'))
    const other = await w.signIn(uniqueEmail('friend'))
    const space = await personalSpace(owner)
    const base = `/api/v1/orgs/${space.id}`
    // A sign-in just now, so nothing below is refused for an old one (deletion and transfer ask for it)
    const fresh = await w.signIn(owner.email, { prompt: 'login' })

    const refused: Array<[string, string, string, unknown?]> = [
      ['member.invite', 'POST', `${base}/invitations`, { email: other.email, role: 'editor' }],
      ['member.invite', 'GET', `${base}/invitations`],
      ['guest.manage', 'GET', `${base}/guests`],
      ['member.role.update', 'PATCH', `${base}/members/${owner.userId}`, { role: 'admin' }],
      ['member.remove', 'DELETE', `${base}/members/${other.userId}`],
      ['org.transfer', 'POST', `${base}/transfer`, { toUserId: other.userId }],
      ['org.delete', 'DELETE', base, { confirmSlug: space.slug }],
      ['org.sso.manage', 'GET', `${base}/domains`],
      ['studio.release.approve', 'POST', `${base}/studio/projects/${crypto.randomUUID()}/releases/${crypto.randomUUID()}/refuse`, { words: 'Not this one.' }],
      ['studio.project.share', 'PUT', `${base}/studio/projects/${crypto.randomUUID()}/access`, { access: 'people', was: 'everyone' }],
      ['studio.project.lock', 'POST', `${base}/studio/projects/${crypto.randomUUID()}/locks`, { reason: 'Nobody else is here.' }],
      ['studio.people.manage', 'GET', `${base}/studio/groups`],
      ['studio.unit.manage', 'POST', `${base}/studio/units`, { name: 'Europe', parentId: null }],
      ['role.manage', 'POST', `${base}/roles`, { name: 'Reviewer', rights: [] }],
      ['org.update', 'PATCH', base, { name: 'Mine' }],
      ['org.update', 'PATCH', base, { slug: slug('mine') }],
    ]
    for (const [action, method, path, body] of refused) {
      const res = await w.call(fresh, method, path, body)
      expect([action, method, path, res.status]).toEqual([action, method, path, 403])
      expect(res.body.error).toMatchObject({ code: 'forbidden', details: { reason: 'personal_space' } })
    }
    // Every action the list names was tried, but the one that only a directory's own token can do
    expect([...new Set(['directory.sync', ...refused.map(([action]) => action)])].filter((a) => a !== 'org.update').sort()).toEqual([...PERSONAL_SPACE_BLOCKED_ACTIONS].sort())

    const denied = await denials(space.id)
    expect(denied.map((d) => d.reason)).toEqual(refused.map(() => 'personal_space'))
    expect(denied.map((d) => d.action)).toEqual(refused.map(([action]) => action))

    // Its one member does not leave it either: the last owner stays
    const leave = await w.call(fresh, 'DELETE', `${base}/members/${owner.userId}`)
    expect(leave.status).toBe(409)
    expect(leave.body.error.details).toMatchObject({ reason: 'last_owner' })

    // Nothing changed
    const [row] = await w.t.admin`select name, slug, deleted_at, (select count(*)::int from memberships where org_id = o.id) as members,
      (select count(*)::int from invitations where org_id = o.id) as invitations from organizations o where o.id = ${space.id}`
    expect(row).toEqual({ name: 'Personal', slug: space.slug, deleted_at: null, members: 1, invitations: 0 })
  })

  test('everything else works as in an organisation: its settings are its owner\'s to change', async () => {
    const owner = await w.signIn(uniqueEmail('settings'))
    const space = await personalSpace(owner)
    const egress = await w.call(owner, 'PUT', `/api/v1/orgs/${space.id}/settings/egress`, { allowedHosts: ['example.com'] })
    expect(egress.status).toBe(200)
    expect(egress.body).toEqual({ allowedHosts: ['example.com'] })
    const members = await w.call(owner, 'GET', `/api/v1/orgs/${space.id}/members`)
    expect(members.status).toBe(200)
    expect(members.body.items.map((m: { userId: string; role: string }) => [m.userId, m.role])).toEqual([[owner.userId, 'owner']])
    // A rename to the name it has is no change, and is not refused
    expect((await w.call(owner, 'PATCH', `/api/v1/orgs/${space.id}`, { name: 'Personal' })).status).toBe(200)
  })

  test('the database keeps it to one member and one per person, and what is personal stays personal, whatever the code does', async () => {
    const owner = await w.signIn(uniqueEmail('guard'))
    const other = await w.signIn(uniqueEmail('intruder'))
    const space = await personalSpace(owner)
    const team = await w.call(owner, 'POST', '/api/v1/orgs', { name: 'Guard Team', slug: slug('guard') })
    expect(team.status).toBe(201)

    const failure = async (run: () => Promise<unknown>) => run().then(
      () => 'no error',
      (err: unknown) => String((err as { message?: unknown }).message ?? err),
    )
    expect(await failure(() => w.t.admin`insert into memberships (org_id, user_id, role) values (${space.id}, ${other.userId}, 'viewer')`)).toContain('a personal space has one member')
    expect(await failure(() => w.t.admin`update organizations set personal = false where id = ${space.id}`)).toContain('does not change')
    expect(await failure(() => w.t.admin`update organizations set personal = true where id = ${team.body.org.id}`)).toContain('does not change')
    expect(
      await failure(() => w.t.admin`insert into organizations (id, slug, name, created_by, personal) values (${crypto.randomUUID()}, ${slug('second-personal')}, 'Personal', ${owner.userId}, true)`),
    ).toContain('organizations_personal_owner_idx')
    // An organisation takes members as before
    await w.t.admin`insert into memberships (org_id, user_id, role) values (${team.body.org.id}, ${other.userId}, 'viewer')`
    const [n] = await w.t.admin`select count(*)::int as n from memberships where org_id = ${space.id}`
    expect(n.n).toBe(1)
  })

  test('a deleted personal space does not come back beside another: restore answers 409 personal_space_exists', async () => {
    const p = await w.signIn(uniqueEmail('restore'))
    const first = await personalSpace(p)
    // Deleted as an account's deletion would leave it; the person then starts another
    await w.t.admin`update organizations set deleted_at = now() where id = ${first.id}`
    const second = await personalSpace(p)
    expect(second.id).not.toBe(first.id)
    const fresh = await w.signIn(p.email, { prompt: 'login' })
    const restore = await w.call(fresh, 'POST', `/api/v1/orgs/${first.id}/restore`)
    expect(restore.status).toBe(409)
    expect(restore.body.error).toMatchObject({ code: 'conflict', details: { reason: 'personal_space_exists' } })
    const rows = await w.t.admin`select id, deleted_at is not null as deleted from organizations where created_by = ${p.userId} and personal order by created_at`
    expect(rows).toEqual([
      { id: first.id, deleted: true },
      { id: second.id, deleted: false },
    ])
  })

  test('it is deleted with its owner\'s account', async () => {
    const leaver = await w.signIn(uniqueEmail('leaver'))
    const space = await personalSpace(leaver)
    const fresh = await w.signIn(leaver.email, { prompt: 'login' })
    const gone = await w.call(fresh, 'DELETE', '/api/v1/me')
    expect(gone.status).toBe(202)
    const [row] = await w.t.admin`select deleted_at is not null as deleted from organizations where id = ${space.id}`
    expect(row.deleted).toBe(true)
  })
})
