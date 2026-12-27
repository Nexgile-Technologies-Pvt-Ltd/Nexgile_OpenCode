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
  if (role) expect((await app.call(owner, 'PUT', `/api/v1/orgs/${org.id}/settings/domain-join`, { role })).body).toEqual({ role })
  return { org, owner, domain }
}

const mine = async (person: Person) => {
  const res = await app.call(person, 'GET', '/api/v1/me/company')
  expect([res.status, res.text]).toEqual([200, res.text])
  return CompanyResponse.parse(res.body)
}
const join = (person: Person, orgId: string) => app.call(person, 'POST', '/api/v1/me/company/join', { orgId })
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
    expect(await mine(free)).toEqual({ domain: null, suggestedName: null, isHere: false, organisations: [] })

    const mallory = await app.signIn(`mallory@${c.domain}`)
    await w.t.admin`update users set email_verified = false where id = ${mallory.userId}`
    expect(await mine(mallory)).toEqual({ domain: null, suggestedName: null, isHere: false, organisations: [] })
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
    expect((await app.call(c.owner, 'GET', path)).body).toEqual({ role: null })
    const admin = await app.signIn(uniqueEmail('admin'))
    await addMember(w, c.org.id, admin, 'admin')
    for (const res of [await app.call(admin, 'GET', path), await app.call(admin, 'PUT', path, { role: 'editor' })]) expect(res.status).toBe(403)
    expect((await app.call(c.owner, 'PUT', path, { role: 'admin' })).status).toBe(400)
    for (const role of ['editor', 'editor', 'viewer', null]) expect((await app.call(c.owner, 'PUT', path, { role })).body).toEqual({ role })
    const rows = await w.t.admin`select details from audit_events where org_id = ${c.org.id} and action = 'org.domain_join_changed' order by occurred_at, id`
    expect(rows.map((r: { details: unknown }) => r.details)).toEqual([{ from: null, to: 'editor' }, { from: 'editor', to: 'viewer' }, { from: 'viewer', to: null }])
  })
})

describe('the work area', () => {
  test('is said once, changed and taken back, on its own or with the name', async () => {
    const p = await app.signIn(uniqueEmail('area'))
    const user = async () => (await app.call(p, 'GET', '/api/v1/me')).body.user
    expect((await user()).workArea).toBeNull()
    expect((await app.call(p, 'PATCH', '/api/v1/me', { displayName: 'Ada', workArea: 'product' })).body).toEqual({ displayName: 'Ada', workArea: 'product' })
    expect((await app.call(p, 'PATCH', '/api/v1/me', { workArea: 'engineering' })).body).toEqual({ displayName: 'Ada', workArea: 'engineering' })
    expect((await app.call(p, 'PATCH', '/api/v1/me', { displayName: 'Ada L.' })).body).toEqual({ displayName: 'Ada L.', workArea: 'engineering' })
    expect((await app.call(p, 'PATCH', '/api/v1/me', { workArea: null })).body).toEqual({ displayName: 'Ada L.', workArea: null })
    for (const body of [{}, { workArea: 'cooking' }]) expect((await app.call(p, 'PATCH', '/api/v1/me', body)).status).toBe(400)
    // Only the two changes of the name leave an event
    const rows = await w.t.admin`select 1 from audit_events where actor_id = ${p.userId} and action = 'user.name_changed'`
    expect(rows).toHaveLength(2)
  })
})
