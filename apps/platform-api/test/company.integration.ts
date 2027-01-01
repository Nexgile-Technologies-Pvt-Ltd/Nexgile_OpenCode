/**
 * The first page of a person against PostgreSQL: what their confirmed address lets them join (`GET /api/v1/me/company`),
 * joining an organisation that has confirmed the domain and lets its people join, or that invited them, and the setting
 * of the owner. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { CompanyResponse, JoinCompanyResponse } from '@nexgile/platform-client'
import { registerSeatsHook } from '../src/modules/orgs/hooks.ts'
import type { DomainTxtResolver } from '../src/modules/sso/dns.ts'
import { createSsoMetrics } from '../src/modules/sso/metrics.ts'
import { PlansFile } from '../src/modules/usage/limits.ts'
import { assignPlan, upsertPlans } from '../src/modules/usage/plans.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import devPlans from './fixtures/plans/dev-plans.json'
import { addMember, createOrg, orgsWorld, uniqueEmail, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

let w: OrgsWorld
let app: WorldApp
let auditSink: ReturnType<typeof createAuditSink>
const zone = new Map<string, string[][]>()
const dns: DomainTxtResolver = {
  async resolveTxt(name) {
    return zone.get(name) ?? []
  },
}

beforeAll(async () => {
  w = await orgsWorld()
  auditSink = createAuditSink({ db: w.t.db, env: 'test' })
  await upsertPlans(w.t.db, PlansFile.parse(devPlans))
  app = w.app({ deps: { sso: { dns, metrics: createSsoMetrics(new MetricsRegistry()), providers: new Map() } } })
})
afterAll(async () => {
  await w?.close()
})

interface Company {
  org: OrgRef
  owner: Person
  domain: string
}

let k = 0
/** An organisation with an owner and a confirmed domain; `role`: what joining by it gives, null when the owner has not switched it on. */
async function company(role: 'editor' | 'viewer' | null, overrides: Record<string, unknown> = {}): Promise<Company> {
  const tag = `company${++k}-${Date.now().toString(36)}`
  const owner = await app.signIn(uniqueEmail(`owner-${tag}`))
  const org = await createOrg(app, owner, `Company ${tag}`, tag)
  await assignPlan({ db: w.t.db, auditSink }, { org: org.id, planId: 'sso-test', overrides: overrides as never, operator: 'company-test' })
  const domain = `${tag}.test`
  const added = await app.call(owner, 'POST', `/api/v1/orgs/${org.id}/domains`, { domain })
  zone.set(added.body.record.name, [[added.body.record.value]])
  const verified = await app.call(owner, 'POST', `/api/v1/orgs/${org.id}/domains/${added.body.id}/verify`, undefined)
  expect(verified.body.domain?.state).toBe('verified')
  if (role) expect((await app.call(owner, 'PUT', `/api/v1/orgs/${org.id}/settings/domain-join`, { role })).body).toEqual({ role, onlyHere: false })
  return { org, owner, domain }
}

const mine = async (person: Person) => {
  const res = await app.call(person, 'GET', '/api/v1/me/company')
  expect([res.status, res.text]).toEqual([200, res.text])
  return CompanyResponse.parse(res.body)
}
const join = (person: Person, orgId: string) => app.call(person, 'POST', '/api/v1/me/company/join', { orgId })
const ask = (person: Person, note?: string) => app.call(person, 'POST', '/api/v1/me/company/ask', note === undefined ? {} : { note })
const requests = (person: Person, orgId: string, query = '') => app.call(person, 'GET', `/api/v1/orgs/${orgId}/join-requests${query}`)
const decide = (person: Person, orgId: string, id: string, role: string | null) =>
  role === null ? app.call(person, 'POST', `/api/v1/orgs/${orgId}/join-requests/${id}/decline`, undefined) : app.call(person, 'POST', `/api/v1/orgs/${orgId}/join-requests/${id}/accept`, { role })
const nameOf = (person: Person, displayName: string) => app.call(person, 'PATCH', '/api/v1/me', { displayName })

describe('joining by the domain of an address', () => {
  test('somebody of a confirmed domain sees the organisation, joins it with the role of the setting, and it is their current one', async () => {
    const c = await company('editor')
    await nameOf(c.owner, 'Olivia Owner')
    const grace = await app.signIn(`grace@${c.domain}`)
    expect(await mine(grace)).toEqual({
      domain: c.domain,
      suggestedName: c.domain.replace('.test', '').split('-').map((s) => s.charAt(0).toUpperCase() + s.slice(1)).join(' '),
      isHere: true,
      ask: null,
      mayStart: true,
      organisations: [
        { orgId: c.org.id, name: c.org.name, by: 'domain', invitedBy: null, role: 'editor', members: 1, colleagues: [], administrators: ['Olivia Owner'], products: { specs: true, studio: true }, seatFree: true },
      ],
    })

    const joined = await join(grace, c.org.id)
    expect([joined.status, JoinCompanyResponse.parse(joined.body)]).toEqual([200, { orgId: c.org.id, slug: c.org.slug, role: 'editor' }])
    const me = await app.call(grace, 'GET', '/api/v1/me')
    expect(me.body.currentOrgId).toBe(c.org.id)
    expect(me.body.memberships.map((m: { orgId: string; role: string }) => [m.orgId, m.role])).toEqual([[c.org.id, 'editor']])

    // It is written down, and the owner hears of it
    expect((await w.t.admin`select actor_id, target_id, details from audit_events where org_id = ${c.org.id} and action = 'member.domain_joined'`) as unknown[]).toEqual([{ actor_id: grace.userId, target_id: grace.userId, details: { role: 'editor' } }])
    const heard = await w.t.admin`select user_id from notifications where org_id = ${c.org.id} and type = 'member.joined'`
    expect(heard).toEqual([{ user_id: c.owner.userId }])

    // A member is offered nothing, and joining again says so
    expect(await mine(grace)).toMatchObject({ domain: c.domain, isHere: false, organisations: [] })
    const again = await join(grace, c.org.id)
    expect([again.status, again.body.error.code, again.body.error.details]).toEqual([409, 'conflict', { reason: 'already_member', orgId: c.org.id }])
  })

  test('two colleagues see each other by name, once they have one', async () => {
    const c = await company('viewer')
    const first = await app.signIn(`first@${c.domain}`)
    await nameOf(first, 'Priya First')
    expect((await join(first, c.org.id)).status).toBe(200)
    const second = await app.signIn(`second@${c.domain}`)
    expect((await mine(second)).organisations[0]).toMatchObject({ role: 'viewer', members: 2, colleagues: ['Priya First'] })
  })

  test('with the setting off the person learns that their domain is here, not where; joining answers 404', async () => {
    const c = await company(null)
    const eve = await app.signIn(`eve@${c.domain}`)
    expect(await mine(eve)).toMatchObject({ domain: c.domain, isHere: true, organisations: [] })
    expect((await join(eve, c.org.id)).status).toBe(404)
  })

  test('another domain, a public one and an address that is not confirmed: nothing is offered', async () => {
    const c = await company('editor')
    const stranger = await app.signIn(uniqueEmail('stranger'))
    expect((await mine(stranger)).organisations).toEqual([])
    expect((await join(stranger, c.org.id)).status).toBe(404)
    // a domain below the confirmed one is another domain
    const below = await app.signIn(`someone@mail.${c.domain}`)
    expect(await mine(below)).toMatchObject({ isHere: false, organisations: [] })
    expect((await join(below, c.org.id)).status).toBe(404)

    const free = await app.signIn(`somebody-${Date.now().toString(36)}@gmail.com`)
    expect(await mine(free)).toEqual({ domain: null, suggestedName: null, isHere: false, ask: null, mayStart: true, organisations: [] })

    const mallory = await app.signIn(`mallory@${c.domain}`)
    await w.t.admin`update users set email_verified = false where id = ${mallory.userId}`
    expect(await mine(mallory)).toEqual({ domain: null, suggestedName: null, isHere: false, ask: null, mayStart: true, organisations: [] })
    expect((await join(mallory, c.org.id)).status).toBe(404)
  })

  test('somebody the owner removed is not let back in; somebody who left is', async () => {
    const c = await company('editor')
    const gone = await app.signIn(`gone@${c.domain}`)
    const left = await app.signIn(`left@${c.domain}`)
    for (const person of [gone, left]) expect((await join(person, c.org.id)).status).toBe(200)
    w.clock.now += 1000
    expect((await app.call(c.owner, 'DELETE', `/api/v1/orgs/${c.org.id}/members/${gone.userId}`)).status).toBeLessThan(300)
    expect((await app.call(left, 'DELETE', `/api/v1/orgs/${c.org.id}/members/${left.userId}`)).status).toBeLessThan(300)
    expect(await mine(gone)).toMatchObject({ isHere: true, organisations: [] })
    expect((await join(gone, c.org.id)).status).toBe(404)
    expect((await mine(left)).organisations.map((o) => o.orgId)).toEqual([c.org.id])
    expect((await join(left, c.org.id)).status).toBe(200)
  })

  test('without a free seat the organisation says so, and joining answers 402', async () => {
    const c = await company('editor', { 'members.max': 1 })
    const late = await app.signIn(`late@${c.domain}`)
    const remove = registerSeatsHook(app.deps.usage.seatsHook)
    try {
      expect((await mine(late)).organisations[0]).toMatchObject({ orgId: c.org.id, seatFree: false })
      const res = await join(late, c.org.id)
      expect([res.status, res.body.error.code]).toEqual([402, 'quota_exceeded'])
    } finally {
      remove()
    }
    expect((await w.t.admin`select 1 from memberships where org_id = ${c.org.id} and user_id = ${late.userId}`) as unknown[]).toEqual([])
  })

  test('a domain that lapsed, a suspended and a deleted organisation let nobody in', async () => {
    const lapsed = await company('editor')
    await w.t.admin`update org_domains set state = 'lapsed', lapsed_since = now() where org_id = ${lapsed.org.id}`
    const a = await app.signIn(`a@${lapsed.domain}`)
    expect(await mine(a)).toMatchObject({ isHere: false, organisations: [] })
    expect((await join(a, lapsed.org.id)).status).toBe(404)

    const suspended = await company('editor')
    await w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'test', suspended_by = 'test' where id = ${suspended.org.id}`
    const b = await app.signIn(`b@${suspended.domain}`)
    expect(await mine(b)).toMatchObject({ isHere: false, organisations: [] })
    expect((await join(b, suspended.org.id)).status).toBe(404)

    const deleted = await company('editor')
    await w.t.admin`update organizations set deleted_at = now() where id = ${deleted.org.id}`
    const d = await app.signIn(`d@${deleted.domain}`)
    expect(await mine(d)).toMatchObject({ isHere: false, organisations: [] })
    expect((await join(d, deleted.org.id)).status).toBe(404)
  })
})

describe('asking to be let in', () => {
  const DAY = 86_400_000

  test('somebody whose company takes nobody in by the domain asks; the owner hears of it, lets them in, and they are a member', async () => {
    const c = await company(null)
    const priya = await app.signIn(`priya@${c.domain}`)
    await nameOf(priya, 'Priya Rao')
    expect(await mine(priya)).toMatchObject({ isHere: true, ask: { state: 'open' }, organisations: [] })
    const asked = await ask(priya, '  I am in the billing team  ')
    expect([asked.status, asked.body]).toEqual([200, { state: 'waiting', at: new Date(w.clock.now).toISOString() }])
    // asked twice (another tab): the first one stays, and nobody hears of it again
    w.clock.now += 1000
    expect((await ask(priya, 'Hello?')).body).toEqual(asked.body)
    expect((await mine(priya)).ask).toEqual(asked.body)

    const list = await requests(c.owner, c.org.id)
    expect(list.body).toEqual({
      items: [{ id: expect.any(String), email: `priya@${c.domain}`, name: 'Priya Rao', note: 'I am in the billing team', createdAt: asked.body.at, expiresAt: new Date(Date.parse(asked.body.at) + 30 * DAY).toISOString() }],
      nextCursor: null,
    })
    const [{ id }] = list.body.items
    const heard = await w.t.admin`select user_id, payload from notifications where org_id = ${c.org.id} and type = 'join_request.made'`
    expect(heard).toEqual([{ user_id: c.owner.userId, payload: { requestId: id, personName: 'Priya Rao', domain: c.domain } }])
    const home = await app.call(c.owner, 'GET', `/api/v1/orgs/${c.org.id}/home`)
    expect(home.body.waiting).toEqual([{ kind: 'join_requests', at: asked.body.at, people: 1, name: 'Priya Rao', email: `priya@${c.domain}` }])

    expect((await decide(c.owner, c.org.id, id, 'editor')).status).toBe(204)
    const me = await app.call(priya, 'GET', '/api/v1/me')
    expect(me.body.memberships.map((m: { orgId: string; role: string }) => [m.orgId, m.role])).toEqual([[c.org.id, 'editor']])
    expect(await mine(priya)).toMatchObject({ isHere: false, ask: null })
    const told = await w.t.admin`select user_id, payload from notifications where org_id = ${c.org.id} and type = 'join_request.accepted'`
    expect(told).toEqual([{ user_id: priya.userId, payload: { requestId: id, role: 'editor' } }])
    expect((await w.t.admin`select template from email_outbox where org_id = ${c.org.id} and user_id = ${priya.userId}`) as unknown[]).toEqual([{ template: 'join_request.accepted' }])

    // decided once
    for (const role of ['viewer', null]) expect((await decide(c.owner, c.org.id, id, role)).status).toBe(404)
    expect((await requests(c.owner, c.org.id)).body.items).toEqual([])
    expect((await app.call(c.owner, 'GET', `/api/v1/orgs/${c.org.id}/home`)).body.waiting).toEqual([])
    const rows = await w.t.admin`select action, actor_id, target_type, target_id, details from audit_events where org_id = ${c.org.id} and action like 'join_request.%' order by occurred_at, id`
    expect(rows).toEqual([
      { action: 'join_request.made', actor_id: priya.userId, target_type: 'join_request', target_id: id, details: { email_sha256: expect.stringMatching(/^[0-9a-f]{64}$/) } },
      { action: 'join_request.accepted', actor_id: c.owner.userId, target_type: 'user', target_id: priya.userId, details: { request_id: id, role: 'editor' } },
    ])
    const feed = await app.call(c.owner, 'GET', `/api/v1/orgs/${c.org.id}/activity`)
    expect(feed.body.items.find((i: { verb: string }) => i.verb === 'member.let_in')).toMatchObject({ actor: { id: c.owner.userId }, object: { displayName: 'Priya Rao' }, summary: { role: 'editor' } })
  })

  test('a declined request shows when, and the person can ask again after 7 days, once the row is gone or not', async () => {
    const c = await company(null)
    const p = await app.signIn(`declined@${c.domain}`)
    await ask(p)
    const [{ id }] = (await requests(c.owner, c.org.id)).body.items
    expect((await decide(c.owner, c.org.id, id, null)).status).toBe(204)
    const at = w.clock.now
    const declined = { state: 'declined', at: new Date(at).toISOString(), from: new Date(at + 7 * DAY).toISOString() }
    expect((await mine(p)).ask).toEqual(declined as never)
    const again = await ask(p)
    expect([again.status, again.body.error.details]).toEqual([409, { reason: 'declined', from: declined.from }])
    expect((await app.call(p, 'GET', '/api/v1/me')).body.memberships).toEqual([])
    // the times of the row move back instead of the clock, which the session lives by too
    await w.t.admin`update join_requests set created_at = created_at - interval '8 days', decided_at = decided_at - interval '8 days' where id = ${id}`
    expect((await mine(p)).ask).toEqual({ state: 'open' })
    expect((await ask(p)).body.state).toBe('waiting')
  })

  test('a request nobody decides on runs out after 30 days, and one of somebody who joined another way is not listed', async () => {
    const c = await company(null)
    const slow = await app.signIn(`slow@${c.domain}`)
    await ask(slow)
    await w.t.admin`update join_requests set created_at = created_at - interval '31 days', expires_at = expires_at - interval '31 days' where org_id = ${c.org.id}`
    expect((await requests(c.owner, c.org.id)).body.items).toEqual([])
    expect((await mine(slow)).ask).toEqual({ state: 'open' })
    expect((await ask(slow)).body.state).toBe('waiting')
    expect((await requests(c.owner, c.org.id)).body.items).toHaveLength(1)

    await app.call(c.owner, 'POST', `/api/v1/orgs/${c.org.id}/invitations`, { email: `slow@${c.domain}`, role: 'viewer' })
    // the invitation lets them in now: nothing to ask for
    expect(await mine(slow)).toMatchObject({ ask: null, organisations: [{ by: 'invitation' }] })
    expect((await join(slow, c.org.id)).status).toBe(200)
    expect((await requests(c.owner, c.org.id)).body.items).toEqual([])
  })

  test('nobody to ask: a stranger, a person who can join by the domain, an unconfirmed address, a member', async () => {
    const closed = await company(null)
    const open = await company('editor')
    const stranger = await app.signIn(uniqueEmail('asker'))
    expect((await mine(stranger)).ask).toBeNull()
    const free = await app.signIn(`free@${open.domain}`)
    expect((await mine(free)).ask).toBeNull()
    const mallory = await app.signIn(`mallory-asks@${closed.domain}`)
    await w.t.admin`update users set email_verified = false where id = ${mallory.userId}`
    const member = await app.signIn(`member@${closed.domain}`)
    await addMember(w, closed.org.id, member, 'viewer')
    for (const p of [stranger, free, mallory, member]) expect((await ask(p)).status).toBe(404)
    expect((await ask(await app.signIn(`long@${closed.domain}`), 'x'.repeat(501))).status).toBe(400)
  })

  test('without a free seat the person can ask, and letting them in says that the seats are taken', async () => {
    const c = await company('editor', { 'members.max': 1 })
    const late = await app.signIn(`late-asks@${c.domain}`)
    const remove = registerSeatsHook(app.deps.usage.seatsHook)
    try {
      expect(await mine(late)).toMatchObject({ ask: { state: 'open' }, organisations: [{ seatFree: false }] })
      expect((await ask(late)).status).toBe(200)
      const [{ id }] = (await requests(c.owner, c.org.id)).body.items
      const res = await decide(c.owner, c.org.id, id, 'editor')
      expect([res.status, res.body.error.code]).toEqual([402, 'quota_exceeded'])
    } finally {
      remove()
    }
    // a refused one stays open
    expect((await requests(c.owner, c.org.id)).body.items).toHaveLength(1)
  })

  test('somebody the owner removed can ask, and after being let in counts as let in', async () => {
    const c = await company('editor')
    const back = await app.signIn(`back@${c.domain}`)
    expect((await join(back, c.org.id)).status).toBe(200)
    w.clock.now += 1000
    await app.call(c.owner, 'DELETE', `/api/v1/orgs/${c.org.id}/members/${back.userId}`)
    expect((await mine(back)).ask).toEqual({ state: 'open' })
    await ask(back)
    w.clock.now += 1000
    const [{ id }] = (await requests(c.owner, c.org.id)).body.items
    expect((await decide(c.owner, c.org.id, id, 'viewer')).status).toBe(204)
    w.clock.now += 1000
    await app.call(back, 'DELETE', `/api/v1/orgs/${c.org.id}/members/${back.userId}`)
    expect((await mine(back)).organisations).toMatchObject([{ orgId: c.org.id, by: 'domain' }])
  })

  test('an address that is not theirs any more lets nobody in', async () => {
    const c = await company(null)
    const moved = await app.signIn(`moved@${c.domain}`)
    await ask(moved)
    await w.t.admin`update users set primary_email = ${uniqueEmail('elsewhere')} where id = ${moved.userId}`
    const [{ id }] = (await requests(c.owner, c.org.id)).body.items
    const res = await decide(c.owner, c.org.id, id, 'editor')
    expect([res.status, res.body.error.details]).toEqual([409, { reason: 'address_changed' }])
    expect((await w.t.admin`select 1 from memberships where org_id = ${c.org.id} and user_id = ${moved.userId}`) as unknown[]).toEqual([])
  })

  test('is for whoever may invite: a member reads and decides nothing; pages follow each other', async () => {
    const c = await company(null)
    const editor = await app.signIn(uniqueEmail('request-editor'))
    await addMember(w, c.org.id, editor, 'editor')
    const people = [] as Person[]
    for (const name of ['one', 'two', 'three']) {
      const p = await app.signIn(`${name}@${c.domain}`)
      people.push(p)
      w.clock.now += 1000
      expect((await ask(p)).status).toBe(200)
    }
    const first = await requests(c.owner, c.org.id, '?limit=2')
    expect(first.body.items.map((r: { email: string }) => r.email)).toEqual([`one@${c.domain}`, `two@${c.domain}`])
    const next = await requests(c.owner, c.org.id, `?limit=2&cursor=${first.body.nextCursor}`)
    expect([next.body.items.map((r: { email: string }) => r.email), next.body.nextCursor]).toEqual([[`three@${c.domain}`], null])
    const { id } = first.body.items[0]
    for (const res of [await requests(editor, c.org.id), await decide(editor, c.org.id, id, 'editor'), await decide(editor, c.org.id, id, null)]) expect(res.status).toBe(403)
    expect((await app.call(editor, 'GET', `/api/v1/orgs/${c.org.id}/home`)).body.waiting).toEqual([])
    expect((await app.call(c.owner, 'GET', `/api/v1/orgs/${c.org.id}/home`)).body).toMatchObject({ waitingTotal: 1, waiting: [{ people: 3, email: `one@${c.domain}` }] })
    // another organisation's owner reaches none of it
    const other = await company(null)
    expect((await decide(other.owner, other.org.id, id, 'editor')).status).toBe(404)
  })
})

describe('joining by an invitation', () => {
  test('an invited address sees who invited it and joins with the role of the invitation, without the email', async () => {
    const owner = await app.signIn(uniqueEmail('inviter'))
    await nameOf(owner, 'Ingrid Inviter')
    const org = await createOrg(app, owner, 'Invites', `invites-${Date.now().toString(36)}`)
    const email = uniqueEmail('invited')
    const sent = await app.call(owner, 'POST', `/api/v1/orgs/${org.id}/invitations`, { email, role: 'admin' })
    expect(sent.status).toBe(201)
    const guest = await app.signIn(email)
    expect((await mine(guest)).organisations).toMatchObject([{ orgId: org.id, by: 'invitation', invitedBy: 'Ingrid Inviter', role: 'admin' }])
    expect((await join(guest, org.id)).body).toEqual({ orgId: org.id, slug: org.slug, role: 'admin' })
    const [row] = await w.t.admin`select accepted_by from invitations where id = ${sent.body.invitation.id}`
    expect(row.accepted_by).toBe(guest.userId)
  })

  test('an invitation goes before the domain, and one that was withdrawn is not shown', async () => {
    const c = await company('viewer')
    const email = `both@${c.domain}`
    const sent = await app.call(c.owner, 'POST', `/api/v1/orgs/${c.org.id}/invitations`, { email, role: 'editor' })
    const both = await app.signIn(email)
    expect((await mine(both)).organisations).toMatchObject([{ orgId: c.org.id, by: 'invitation', role: 'editor' }])
    await app.call(c.owner, 'DELETE', `/api/v1/orgs/${c.org.id}/invitations/${sent.body.invitation.id}`)
    expect((await mine(both)).organisations).toMatchObject([{ orgId: c.org.id, by: 'domain', role: 'viewer' }])
  })
})

describe('the setting', () => {
  test('is off at the start, is the owner’s alone, and each change is written down', async () => {
    const c = await company(null)
    const path = `/api/v1/orgs/${c.org.id}/settings/domain-join`
    expect((await app.call(c.owner, 'GET', path)).body).toEqual({ role: null, onlyHere: false })
    const admin = await app.signIn(uniqueEmail('admin'))
    await addMember(w, c.org.id, admin, 'admin')
    for (const res of [await app.call(admin, 'GET', path), await app.call(admin, 'PUT', path, { role: 'editor' })]) expect(res.status).toBe(403)
    expect((await app.call(c.owner, 'PUT', path, { role: 'admin' })).status).toBe(400)
    for (const role of ['editor', 'editor', 'viewer', null]) expect((await app.call(c.owner, 'PUT', path, { role })).body).toEqual({ role, onlyHere: false })
    const rows = await w.t.admin`select details from audit_events where org_id = ${c.org.id} and action = 'org.domain_join_changed' order by occurred_at, id`
    expect(rows.map((r: { details: unknown }) => r.details)).toEqual([{ from: null, to: 'editor' }, { from: 'editor', to: 'viewer' }, { from: 'viewer', to: null }])
  })
})

describe('keeping the people of a domain in the organisation', () => {
  const create = (person: Person, tag: string) => app.call(person, 'POST', '/api/v1/orgs', { name: `Own ${tag}`, slug: tag })
  const space = (person: Person) => app.call(person, 'POST', '/api/v1/me/personal-space', undefined)
  const keep = async (c: Company, onlyHere: boolean, role: string | null = null) =>
    expect((await app.call(c.owner, 'PUT', `/api/v1/orgs/${c.org.id}/settings/domain-join`, { role, onlyHere })).body).toEqual({ role, onlyHere })
  const refused = { code: 'forbidden', details: { reason: 'company_only' } }

  test('nobody of the domain makes an organisation or a personal space, but owners and administrators; others are not touched', async () => {
    const c = await company(null)
    const tag = c.domain.replace('.test', '')
    // Made before the company decided: it stays, and asking for it again answers it
    const early = await app.signIn(`early@${c.domain}`)
    const hers = await space(early)
    expect(hers.status).toBeLessThan(300)
    await keep(c, true)
    expect((await space(early)).body.org.id).toBe(hers.body.org.id)

    const eve = await app.signIn(`eve@${c.domain}`)
    expect(await mine(eve)).toMatchObject({ isHere: true, ask: { state: 'open' }, mayStart: false })
    for (const res of [await create(eve, `${tag}-eve`), await space(eve)]) expect([res.status, res.body.error]).toMatchObject([403, refused])
    // Nor by an address that nobody has confirmed, or as a member; the page says nothing about the company to the first
    const loose = await app.signIn(`loose@${c.domain}`)
    await w.t.admin`update users set email_verified = false where id = ${loose.userId}`
    expect(await mine(loose)).toEqual({ domain: null, suggestedName: null, isHere: false, ask: null, mayStart: false, organisations: [] })
    expect((await create(loose, `${tag}-loose`)).status).toBe(403)
    await addMember(w, c.org.id, eve, 'editor')
    expect((await create(eve, `${tag}-eve`)).status).toBe(403)

    // An administrator there does, and so does everybody of another domain, as one below this one is
    const admin = await app.signIn(`admin@${c.domain}`)
    await addMember(w, c.org.id, admin, 'admin')
    expect(await mine(admin)).toMatchObject({ mayStart: true })
    expect((await create(admin, `${tag}-second`)).status).toBeLessThan(300)
    for (const address of [`below@mail.${c.domain}`, uniqueEmail('elsewhere')]) expect((await space(await app.signIn(address))).status).toBeLessThan(300)

    // Not while the organisation is suspended, and no longer once the owner takes it back
    await w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'test', suspended_by = 'test' where id = ${c.org.id}`
    expect(await mine(await app.signIn(`meanwhile@${c.domain}`))).toMatchObject({ mayStart: true })
    await w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${c.org.id}`
    await keep(c, false)
    expect((await space(eve)).status).toBeLessThan(300)
    const rows = await w.t.admin`select details from audit_events where org_id = ${c.org.id} and action = 'org.domain_only_here_changed' order by occurred_at, id`
    expect(rows.map((r: { details: unknown }) => r.details)).toEqual([{ enabled: true }, { enabled: false }])
  })

  test('a change of the role alone leaves it as it is, and a domain that is not confirmed any more holds nobody', async () => {
    const c = await company(null)
    await keep(c, true)
    expect((await app.call(c.owner, 'PUT', `/api/v1/orgs/${c.org.id}/settings/domain-join`, { role: 'viewer' })).body).toEqual({ role: 'viewer', onlyHere: true })
    await w.t.admin`update org_domains set state = 'lapsed', lapsed_since = now() where org_id = ${c.org.id}`
    expect(await mine(await app.signIn(`later@${c.domain}`))).toMatchObject({ mayStart: true })
  })
})

describe('the people of the domains who are not in the organisation', () => {
  const people = (person: Person, orgId: string, query = '') => app.call(person, 'GET', `/api/v1/orgs/${orgId}/domain-people${query}`)

  test('are listed with what they have elsewhere, the newest first, until they are in it', async () => {
    const c = await company(null)
    const tag = c.domain.replace('.test', '')
    const first = await app.signIn(`first@${c.domain}`)
    await nameOf(first, 'Priya First')
    await app.call(first, 'POST', '/api/v1/orgs', { name: 'Shadow', slug: `${tag}-shadow` })
    await app.call(first, 'POST', '/api/v1/me/personal-space', undefined)
    const second = await app.signIn(`second@${c.domain}`)
    const third = await app.signIn(`third@${c.domain}`)
    // Not among them: a member, another domain, one below, an address nobody has confirmed, an account that is gone
    await addMember(w, c.org.id, await app.signIn(`inside@${c.domain}`), 'editor')
    for (const address of [uniqueEmail('elsewhere'), `below@mail.${c.domain}`]) await app.signIn(address)
    const [loose, gone] = [await app.signIn(`loose@${c.domain}`), await app.signIn(`gone@${c.domain}`)]
    await w.t.admin`update users set email_verified = false where id = ${loose.userId}`
    await w.t.admin`update users set disabled_at = now() where id = ${gone.userId}`

    expect((await ask(second)).status).toBeLessThan(300)
    expect((await app.call(c.owner, 'POST', `/api/v1/orgs/${c.org.id}/invitations`, { email: `Third@${c.domain}`, role: 'viewer' })).status).toBeLessThan(300)
    const all = await people(c.owner, c.org.id)
    expect([all.status, all.body.nextCursor]).toEqual([200, null])
    expect(all.body.items.map(({ since, ...one }: { since: string }) => one)).toEqual([
      { email: `third@${c.domain}`, name: 'third', organisations: 0, personalSpace: false, open: 'invited' },
      { email: `second@${c.domain}`, name: 'second', organisations: 0, personalSpace: false, open: 'asks' },
      { email: `first@${c.domain}`, name: 'Priya First', organisations: 1, personalSpace: true, open: null },
    ])

    // Page by page, each once
    const one = await people(c.owner, c.org.id, '?limit=2')
    const two = await people(c.owner, c.org.id, `?limit=2&cursor=${one.body.nextCursor}`)
    expect([...one.body.items, ...two.body.items]).toEqual(all.body.items)
    expect(two.body.nextCursor).toBeNull()

    expect((await join(third, c.org.id)).status).toBe(200)
    expect((await people(c.owner, c.org.id)).body.items.map((p: { email: string }) => p.email)).toEqual([`second@${c.domain}`, `first@${c.domain}`])
  })

  test('are the owner’s to see; an organisation without a confirmed domain sees nobody', async () => {
    const c = await company(null)
    const outside = await app.signIn(`outside@${c.domain}`)
    const admin = await app.signIn(uniqueEmail('admin'))
    await addMember(w, c.org.id, admin, 'admin')
    expect((await people(admin, c.org.id)).status).toBe(403)
    expect((await people(outside, c.org.id)).status).toBe(404)
    await w.t.admin`update org_domains set state = 'pending' where org_id = ${c.org.id}`
    expect((await people(c.owner, c.org.id)).body).toEqual({ items: [], nextCursor: null })
  })
})

describe('the work area', () => {
  test('is said once, changed and taken back, on its own or with the name', async () => {
    const p = await app.signIn(uniqueEmail('area'))
    const user = async () => (await app.call(p, 'GET', '/api/v1/me')).body.user
    expect((await user()).workArea).toBeNull()
    expect((await app.call(p, 'PATCH', '/api/v1/me', { displayName: 'Ada', workArea: 'product' })).body).toEqual({ displayName: 'Ada', workArea: 'product', acceptsAtOnce: false, quietUseSign: false })
    expect((await app.call(p, 'PATCH', '/api/v1/me', { workArea: 'engineering' })).body).toEqual({ displayName: 'Ada', workArea: 'engineering', acceptsAtOnce: false, quietUseSign: false })
    expect((await app.call(p, 'PATCH', '/api/v1/me', { displayName: 'Ada L.' })).body).toEqual({ displayName: 'Ada L.', workArea: 'engineering', acceptsAtOnce: false, quietUseSign: false })
    expect((await app.call(p, 'PATCH', '/api/v1/me', { workArea: null })).body).toEqual({ displayName: 'Ada L.', workArea: null, acceptsAtOnce: false, quietUseSign: false })
    for (const body of [{}, { workArea: 'cooking' }]) expect((await app.call(p, 'PATCH', '/api/v1/me', body)).status).toBe(400)
    // Only the two changes of the name leave an event
    const rows = await w.t.admin`select 1 from audit_events where actor_id = ${p.userId} and action = 'user.name_changed'`
    expect(rows).toHaveLength(2)
  })
})
