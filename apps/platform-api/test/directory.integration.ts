/**
 * The company's directory over SCIM against PostgreSQL (modules/directory/, docs/cloud/directory.md): the token that an owner makes and
 * what it may do; the calls of Okta and of Microsoft Entra ID one after the other; somebody who is switched off (membership, API tokens,
 * guest access, invitations, sessions of the company's sign-in) and on again; the last owner; roles from groups at the moment a group
 * changes; the first sign-in of somebody whom the directory announced; whom an administrator removed; a full organisation; what the owners
 * see; and disconnecting it. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { DirectorySettings } from '@nexgile/platform-client'
import { startFakeOidcServer, type FakeOidcServer } from '../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { registerDirectoryHooks } from '../src/modules/directory/service.ts'
import { cleanupIdentity } from '../src/modules/identity/store.ts'
import { registerApiTokenHooks } from '../src/modules/api-tokens/hooks.ts'
import { runTokenExpiry } from '../src/modules/api-tokens/jobs.ts'
import { orgDeletedHooks, registerSeatsHook } from '../src/modules/orgs/hooks.ts'
import type { DomainTxtResolver } from '../src/modules/sso/dns.ts'
import { createSsoMetrics } from '../src/modules/sso/metrics.ts'
import { PlansFile } from '../src/modules/usage/limits.ts'
import { assignPlan, upsertPlans } from '../src/modules/usage/plans.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import devPlans from './fixtures/plans/dev-plans.json'
import { guestInvitationRows, guestRows } from './helpers/guests.ts'
import { guardedValue } from './helpers/secret-guard.ts'
import { authorize, callback, me, setCookies, startSignIn } from './helpers/sign-in.ts'
import { addMember, BASE, createOrg, orgsWorld, uniqueEmail, type Answer, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

let w: OrgsWorld
let app: WorldApp
let idp: FakeOidcServer
let auditSink: ReturnType<typeof createAuditSink>
const IDP_SECRET = guardedValue()
const zone = new Map<string, string[][]>()
const dns: DomainTxtResolver = { resolveTxt: async (name) => zone.get(name) ?? [] }
const hooks: Array<() => void> = []

beforeAll(async () => {
  w = await orgsWorld()
  auditSink = createAuditSink({ db: w.t.db, env: 'test' })
  await upsertPlans(w.t.db, PlansFile.parse(devPlans))
  idp = await startFakeOidcServer({ clientId: 'acme-sso', clientSecret: IDP_SECRET, users: [], license: null, now: () => w.clock.now })
  // from the first group on it says that it can be asked for them
  idp.setGroups('somebody@acme.test', [])
  app = w.app({ deps: { sso: { dns, metrics: createSsoMetrics(new MetricsRegistry()), providers: new Map() } } })
  hooks.push(registerDirectoryHooks(), registerApiTokenHooks({ auditSink, logger: createCapturingLogger().logger }))
})
afterAll(async () => {
  for (const remove of hooks) remove()
  await idp?.close()
  await w?.close()
})

interface Company {
  org: OrgRef
  owner: Person
  admin: Person
  domain: string
  providerId: string
  token: string
}

let k = 0
/** An organisation with a confirmed domain, a provider that is on, and a directory that is connected. */
async function company(opts: { jitEnabled?: boolean; groupRoles?: Array<{ group: string; role: string }>; overrides?: Record<string, unknown> } = {}): Promise<Company> {
  const tag = `dir${++k}-${Date.now().toString(36)}`
  const [owner, admin] = await Promise.all(['owner', 'admin'].map((r) => app.signIn(uniqueEmail(`${r}-${tag}`))))
  const org = await createOrg(app, owner!, `Directory ${tag}`, tag)
  await addMember(w, org.id, admin!, 'admin')
  await assignPlan({ db: w.t.db, auditSink }, { org: org.id, planId: 'sso-test', overrides: (opts.overrides ?? {}) as never, operator: 'directory-test' })
  const domain = `${tag}.test`
  const added = await app.call(owner!, 'POST', `/api/v1/orgs/${org.id}/domains`, { domain })
  zone.set(added.body.record.name, [[added.body.record.value]])
  const verified = await app.call(owner!, 'POST', `/api/v1/orgs/${org.id}/domains/${added.body.id}/verify`, undefined)
  expect([verified.body.domain?.state, verified.text]).toEqual(['verified', verified.text])
  const provider = await app.call(owner!, 'POST', `/api/v1/orgs/${org.id}/sso/providers`, {
    kind: 'oidc', displayName: 'Acme', oidcIssuer: idp.issuer, oidcClientId: idp.clientId, oidcClientSecret: IDP_SECRET, attributeMap: { email: 'email', name: 'name' }, jitEnabled: opts.jitEnabled ?? false, defaultRole: 'viewer', groupRoles: opts.groupRoles ?? [],
  })
  expect([provider.status, provider.text]).toEqual([201, provider.text])
  await w.t.admin`update org_identity_providers set state = 'tested' where id = ${provider.body.id}`
  expect((await app.call(owner!, 'POST', `/api/v1/orgs/${org.id}/sso/providers/${provider.body.id}/activate`, undefined)).status).toBe(200)
  const made = await app.call(owner!, 'POST', `/api/v1/orgs/${org.id}/directory/tokens`, { name: 'Entra ID' })
  expect([made.status, made.body.apiToken?.scopes]).toEqual([201, ['directory:sync']])
  return { org, owner: owner!, admin: admin!, domain, providerId: provider.body.id, token: made.body.token }
}

/** A call of the directory: the bearer token and SCIM's own content type. */
async function scim(c: Pick<Company, 'org' | 'token'>, method: string, path: string, body?: unknown, token = c.token): Promise<Answer> {
  const res = await app.fetch(`${BASE}/api/v1/orgs/${c.org.id}/scim/v2${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: 'application/scim+json', ...(body === undefined ? {} : { 'content-type': 'application/scim+json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await res.text()
  return { status: res.status, headers: res.headers, text, body: text ? JSON.parse(text) : {} } as Answer
}

const PATCH = { schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'] }
const patch = (...Operations: unknown[]) => ({ ...PATCH, Operations })
const off = patch({ op: 'Replace', path: 'active', value: 'False' })
const on = patch({ op: 'Replace', path: 'active', value: 'True' })

/** Somebody of the directory, with the address `<name>@<domain>`. */
async function person(c: Company, name: string, more: Record<string, unknown> = {}): Promise<string> {
  const email = `${name}@${c.domain}`
  const made = await scim(c, 'POST', '/Users', { schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], externalId: `oid-${name}-${c.org.slug}`, userName: email, active: true, emails: [{ primary: true, type: 'work', value: email }], displayName: name, ...more })
  expect([made.status, made.text]).toEqual([201, made.text])
  return made.body.id
}

/** A browser's sign-in through the company. */
async function ssoSignIn(email: string): Promise<Person | null> {
  const started = await startSignIn(BASE, { loginHint: email, returnTo: '/' }, { fetch: app.fetch })
  expect(started.authorizeUrl.startsWith(`${idp.issuer}/authorize?`)).toBe(true)
  const res = await callback(await authorize(started.authorizeUrl, BASE), started.binding, { fetch: app.fetch })
  const session = Object.entries(setCookies(res)).find(([name, value]) => name.endsWith('nexgile_session') && value !== '')
  if (!session) return null
  const cookie = `${session[0]}=${session[1]}`
  const who = await me(BASE, cookie, { fetch: app.fetch })
  return { cookie, token: session[1], csrfToken: who.body.csrfToken, userId: who.body.user.id, sessionId: who.body.session.id, email }
}

/** A session that the company's sign-in did not open, as one from before its domain was confirmed. */
async function otherSignIn(c: Company, name: string): Promise<Person> {
  const session = await app.signIn(`${name}@${c.domain}`)
  await w.t.admin`update user_sessions set identity_provider_id = null where id = ${session.sessionId}`
  return session
}

const roleOf = async (c: Company, userId: string) => {
  const [row] = (await w.t.admin`select role, role_group from memberships where org_id = ${c.org.id} and user_id = ${userId}`) as Array<{ role: string; role_group: string | null }>
  return row ? [row.role, row.role_group] : null
}
const orgAudit = async (c: Company, action: string) =>
  (await w.t.admin`select actor_type, actor_id, target_type, target_id, outcome, details from audit_events where org_id = ${c.org.id} and action = ${action} order by occurred_at, id`) as Array<Record<string, any>>
const settingsOf = async (c: Company) => DirectorySettings.parse((await app.call(c.owner, 'GET', `/api/v1/orgs/${c.org.id}/directory`)).body)
const signedIn = async (p: Person) => (await app.call(p, 'GET', '/api/v1/me')).status === 200

describe('the token of the directory', () => {
  test('an owner makes it on a plan with single sign-on; it works for the directory only, and nothing else works there', async () => {
    const c = await company()
    const path = `/api/v1/orgs/${c.org.id}/directory`
    // an admin may not: with this token one could take the owners out
    expect((await app.call(c.admin, 'GET', path)).status).toBe(403)
    expect((await app.call(c.admin, 'POST', `${path}/tokens`, { name: 'mine' })).status).toBe(403)
    const other = await app.call(c.owner, 'POST', `/api/v1/orgs/${c.org.id}/api-tokens`, { name: 'around', role: 'admin', scopes: ['directory:sync'] })
    expect(other.status).toBe(400)

    const settings = await settingsOf(c)
    expect(settings).toMatchObject({ url: `${BASE}/api/v1/orgs/${c.org.id}/scim/v2`, signInOn: true, people: { member: 0, waiting: 0, off: 0, removed: 0 }, unknownMembers: 0, groups: { total: 0, items: [] } })
    expect(settings.tokens.map((t) => [t.name, t.state])).toEqual([['Entra ID', 'active']])
    expect(JSON.stringify(settings)).not.toContain(c.token)

    const config = await scim(c, 'GET', '/ServiceProviderConfig')
    expect([config.status, config.headers.get('content-type'), config.body.patch]).toEqual([200, 'application/scim+json; charset=utf-8', { supported: true }])
    expect((await scim(c, 'GET', '/ResourceTypes')).body.totalResults).toBe(2)
    expect((await scim(c, 'GET', '/Schemas')).body.Resources.map((s: { id: string }) => s.id)).toEqual(['urn:ietf:params:scim:schemas:core:2.0:User', 'urn:ietf:params:scim:schemas:core:2.0:Group'])

    // the token reads nothing else of the organisation
    for (const rest of ['', '/members', '/audit-events']) {
      const res = await app.fetch(`${BASE}/api/v1/orgs/${c.org.id}${rest}`, { headers: { authorization: `Bearer ${c.token}` } })
      expect([rest, res.status === 401 || res.status === 403]).toEqual([rest, true])
    }
    // another service token, a wrong one, another organisation, and an owner with their browser: refused in SCIM's own form
    const service = await app.call(c.owner, 'POST', `/api/v1/orgs/${c.org.id}/api-tokens`, { name: 'ci', role: 'admin', scopes: ['org:read', 'members:write'] })
    expect([service.status, service.text]).toEqual([201, service.text])
    expect(await scim(c, 'GET', '/Users', undefined, service.body.token)).toMatchObject({ status: 403, body: { schemas: ['urn:ietf:params:scim:api:messages:2.0:Error'], status: '403' } })
    expect(await scim(c, 'GET', '/Users', undefined, 'ngs_wrong')).toMatchObject({ status: 401, body: { status: '401' } })
    const elsewhere = await company()
    expect(await scim({ org: elsewhere.org, token: c.token }, 'GET', '/Users')).toMatchObject({ status: 404, body: { status: '404' } })
    expect(await app.call(c.owner, 'GET', `/api/v1/orgs/${c.org.id}/scim/v2/Users`)).toMatchObject({ status: 403, body: { status: '403', detail: expect.stringContaining('Single sign-on') } })
    expect(await scim(c, 'GET', '/Nothing')).toMatchObject({ status: 404, body: { status: '404' } })
    expect(await scim(c, 'DELETE', '/Users')).toMatchObject({ status: 405, body: { status: '405' } })

    // removed under Settings, API tokens: the directory is refused from then on
    expect((await app.call(c.owner, 'DELETE', `/api/v1/orgs/${c.org.id}/api-tokens/${settings.tokens[0]!.id}`, undefined)).status).toBe(204)
    expect((await scim(c, 'GET', '/Users')).status).toBe(401)
    expect((await settingsOf(c)).tokens).toEqual([])
  })

  test('seven days before it ends the owners are told, and nobody else: only they can make the next one', async () => {
    const c = await company()
    const [{ id }] = (await w.t.admin`select id from api_tokens where org_id = ${c.org.id}`) as [{ id: string }]
    await w.t.admin`update api_tokens set expires_at = ${new Date(w.clock.now + 5 * 86_400_000)} where id = ${id}`
    await runTokenExpiry({ db: w.t.db, notifier: w.deps.notifier, auditSink }, new Date(w.clock.now))
    const told = (await w.t.admin`select user_id::text as who, payload from notifications where org_id = ${c.org.id} and type = 'api_token.expiring'`) as Array<{ who: string; payload: Record<string, unknown> }>
    expect(told).toEqual([{ who: c.owner.userId, payload: { id, name: 'Entra ID', kind: 'service', directory: true, expiresAt: expect.any(String) } }])
  })

  test('without the plan nothing new is connected, and what is connected goes on', async () => {
    const c = await company()
    await assignPlan({ db: w.t.db, auditSink }, { org: c.org.id, planId: 'team-test', overrides: {}, operator: 'directory-test' })
    expect((await app.call(c.owner, 'GET', `/api/v1/orgs/${c.org.id}/directory`)).body.error.code).toBe('quota_exceeded')
    // what is connected goes on: people who leave still lose their access
    expect((await scim(c, 'GET', '/Users')).status).toBe(200)
  })
})

describe('the calls of a directory', () => {
  test('Okta: looks somebody up, creates, reads, replaces and switches off; pages through people', async () => {
    const c = await company()
    const email = `test.user@${c.domain}`
    expect((await scim(c, 'GET', `/Users?filter=${encodeURIComponent(`userName eq "${email}"`)}&startIndex=1&count=100`)).body).toEqual({ schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'], totalResults: 0, startIndex: 1, itemsPerPage: 0, Resources: [] })
    const body = { schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName: email, name: { givenName: 'Test', familyName: 'User' }, emails: [{ primary: true, value: email, type: 'work' }], displayName: 'Test User', locale: 'en-US', externalId: '00ujl29u0le5T6Aj10h7', groups: [], active: true }
    const made = await scim(c, 'POST', '/Users', body)
    expect([made.status, made.headers.get('location')]).toEqual([201, `${BASE}/api/v1/orgs/${c.org.id}/scim/v2/Users/${made.body.id}`])
    expect(made.body).toMatchObject({ userName: email, name: { formatted: 'Test User' }, active: true, externalId: '00ujl29u0le5T6Aj10h7' })
    // the same person again, also with other capitals
    expect(await scim(c, 'POST', '/Users', { ...body, userName: email.toUpperCase() })).toMatchObject({ status: 409, body: { status: '409', scimType: 'uniqueness' } })
    expect((await scim(c, 'GET', `/Users?filter=${encodeURIComponent(`userName eq "${email.toUpperCase()}"`)}`)).body.Resources.map((r: { id: string }) => r.id)).toEqual([made.body.id])
    expect((await scim(c, 'GET', `/Users/${made.body.id}`)).body).toEqual(made.body)
    const replaced = await scim(c, 'PUT', `/Users/${made.body.id}`, { ...body, id: made.body.id, name: { givenName: 'Another', familyName: 'User' }, displayName: undefined })
    expect([replaced.status, replaced.body.name.formatted, replaced.body.displayName]).toEqual([200, 'Another User', undefined])
    const switched = await scim(c, 'PATCH', `/Users/${made.body.id}`, patch({ op: 'replace', value: { active: false } }))
    expect([switched.status, switched.body.active]).toEqual([200, false])

    for (let i = 0; i < 4; i++) await person(c, `p${i}`)
    const page = await scim(c, 'GET', '/Users?startIndex=2&count=2')
    expect([page.body.totalResults, page.body.startIndex, page.body.itemsPerPage, page.body.Resources.map((r: { displayName: string }) => r.displayName)]).toEqual([5, 2, 2, ['p0', 'p1']])
    expect((await scim(c, 'GET', '/Users?filter=active%20eq%20false')).body.totalResults).toBe(1)
    expect((await scim(c, 'GET', '/Users?count=0')).body).toMatchObject({ totalResults: 5, Resources: [] })
    // the changes are in the log without a name or an address
    const written = await orgAudit(c, 'directory.person_changed')
    expect(written.slice(0, 3).map((r) => [r.actor_type, r.target_type, r.details])).toEqual([
      ['api_token', 'directory_person', { change: 'added', fields: [], user_id: null }],
      ['api_token', 'directory_person', { change: 'changed', fields: ['display_name', 'given_name'], user_id: null }],
      ['api_token', 'directory_person', { change: 'switched_off', fields: ['active'], user_id: null }],
    ])
  })

  test('Entra ID: the connection test, groups without their members, members in and out, delete', async () => {
    const c = await company()
    expect(await scim(c, 'GET', '/Users?filter=userName%20eq%20%22e5b7b0d4-7e4f-4ad6-9c7a-2f8f7c4f2f0e%22&aadOptscim062020')).toMatchObject({ status: 200, body: { totalResults: 0, Resources: [] } })
    const [ann, ben] = [await person(c, 'ann'), await person(c, 'ben')]
    const group = await scim(c, 'POST', '/Groups', { schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'], externalId: '8aa1a0c0-c4c3-4bc0-b4a5-2ef676900159', displayName: 'Engineering', meta: { resourceType: 'Group' } })
    expect([group.status, group.body.members]).toEqual([201, []])
    expect(await scim(c, 'POST', '/Groups', { displayName: 'engineering' })).toMatchObject({ status: 409, body: { scimType: 'uniqueness' } })
    const at = `/Groups/${group.body.id}`
    const added = await scim(c, 'PATCH', at, patch({ op: 'Add', path: 'members', value: [{ $ref: null, value: ann }, { $ref: null, value: ben }] }))
    expect([added.status, added.text]).toEqual([204, ''])
    const listed = await scim(c, 'GET', `/Groups?excludedAttributes=members&filter=${encodeURIComponent('displayName eq "Engineering"')}`)
    expect(listed.body.Resources).toHaveLength(1)
    expect(listed.body.Resources[0]).not.toHaveProperty('members')
    expect((await scim(c, 'GET', `/Groups?filter=${encodeURIComponent(`id eq "${group.body.id}" and members eq "${ann}"`)}`)).body.totalResults).toBe(1)
    expect((await scim(c, 'GET', at)).body.members.map((m: { value: string; display: string }) => [m.value, m.display])).toEqual([[ann, 'ann'], [ben, 'ben']])
    expect((await scim(c, 'PATCH', at, patch({ op: 'Remove', path: 'members', value: [{ $ref: null, value: ann }] }))).status).toBe(204)
    expect((await scim(c, 'PATCH', at, patch({ op: 'Replace', path: 'displayName', value: 'Engineers' }))).status).toBe(204)
    expect((await scim(c, 'GET', at)).body).toMatchObject({ displayName: 'Engineers', members: [{ value: ben }] })
    // the same again changes nothing and writes nothing
    const rows = (await orgAudit(c, 'directory.group_changed')).length
    expect((await scim(c, 'PATCH', at, patch({ op: 'Remove', path: 'members', value: [{ value: ann }] }))).status).toBe(204)
    expect((await orgAudit(c, 'directory.group_changed')).map((r) => r.details)).toEqual([
      { change: 'added', group: 'Engineering', joined: 0, left: 0 },
      { change: 'changed', group: 'Engineering', joined: 2, left: 0 },
      { change: 'changed', group: 'Engineering', joined: 0, left: 1 },
      { change: 'changed', group: 'Engineers', joined: 0, left: 0 },
    ])
    expect(rows).toBe(4)
    expect((await scim(c, 'DELETE', at)).status).toBe(204)
    expect((await scim(c, 'DELETE', at)).status).toBe(404)
    expect((await scim(c, 'DELETE', `/Users/${ann}`)).status).toBe(204)
    expect((await scim(c, 'GET', `/Users/${ann}`)).status).toBe(404)
    expect((await scim(c, 'GET', '/Users/what-is-this')).status).toBe(404)
  })

  test('what cannot be read is refused with a sentence, and nothing changes', async () => {
    const c = await company()
    const id = await person(c, 'ann')
    expect(await scim(c, 'GET', '/Users?filter=userName%20co%20%22a%22')).toMatchObject({ status: 400, body: { status: '400', scimType: 'invalidFilter' } })
    expect(await scim(c, 'PATCH', `/Users/${id}`, patch({ op: 'replace', path: 'active', value: 'perhaps' }))).toMatchObject({ status: 400, body: { scimType: 'invalidValue', detail: 'active must be true or false.' } })
    expect(await scim(c, 'POST', '/Users', { displayName: 'nobody' })).toMatchObject({ status: 400, body: { detail: 'userName is missing.' } })
    const broken = await app.fetch(`${BASE}/api/v1/orgs/${c.org.id}/scim/v2/Users`, { method: 'POST', headers: { authorization: `Bearer ${c.token}`, 'content-type': 'application/scim+json' }, body: '{' })
    expect([broken.status, ((await broken.json()) as { scimType: string }).scimType]).toEqual([400, 'invalidSyntax'])
    const ben = await person(c, 'ben')
    expect(await scim(c, 'PATCH', `/Users/${ben}`, patch({ op: 'replace', path: 'userName', value: `ann@${c.domain}` }))).toMatchObject({ status: 409, body: { scimType: 'uniqueness' } })
    expect((await scim(c, 'GET', `/Users/${ben}`)).body.userName).toBe(`ben@${c.domain}`)
  })
})

describe('somebody who leaves the company', () => {
  test('is out at once: the membership, their API tokens, the sessions of the company sign-in; and is back with the role they had', async () => {
    const c = await company()
    const kim = (await ssoSignIn(`kim@${c.domain}`))!
    await addMember(w, c.org.id, kim, 'editor')
    const personal = await app.call(kim, 'POST', `/api/v1/orgs/${c.org.id}/me/api-tokens`, { name: 'laptop', scopes: ['org:read'] })
    expect([personal.status, personal.text]).toEqual([201, personal.text])
    const read = () => app.fetch(`${BASE}/api/v1/orgs/${c.org.id}`, { headers: { authorization: `Bearer ${personal.body.token}` } }).then((r) => r.status)
    expect(await read()).toBe(200)
    // a session of another sign-in stays: it is not the company's, and says nothing of the organisation any more
    const own = await otherSignIn(c, 'kim')

    const id = await person(c, 'kim')
    // already a member: nothing changes, and their account is known now
    expect(await roleOf(c, kim.userId)).toEqual(['editor', null])
    expect((await orgAudit(c, 'directory.member_added')).length).toBe(0)

    expect(await scim(c, 'PATCH', `/Users/${id}`, off)).toMatchObject({ status: 200, body: { active: false } })
    expect(await roleOf(c, kim.userId)).toBeNull()
    expect([await signedIn(kim), await signedIn(own), await read()]).toEqual([false, true, 401])
    expect((await app.call(own, 'GET', `/api/v1/orgs/${c.org.id}`)).status).toBe(404)
    const [removed] = await orgAudit(c, 'member.removed')
    expect([removed!.actor_type, removed!.target_id, removed!.details]).toEqual(['api_token', kim.userId, { role: 'editor', reason: 'directory' }])
    const [session] = (await w.t.admin`select revoked_reason from user_sessions where id = ${kim.sessionId}`) as Array<{ revoked_reason: string }>
    expect(session!.revoked_reason).toBe('directory_off')

    // the same word again changes nothing
    expect((await scim(c, 'PATCH', `/Users/${id}`, off)).status).toBe(200)
    expect((await orgAudit(c, 'member.removed')).length).toBe(1)
    // a sign-in, should the provider still allow one, does not bring them back
    expect((await ssoSignIn(`kim@${c.domain}`))?.userId).toBe(kim.userId)
    expect(await roleOf(c, kim.userId)).toBeNull()

    expect((await scim(c, 'PATCH', `/Users/${id}`, on)).status).toBe(200)
    expect(await roleOf(c, kim.userId)).toEqual(['editor', null])
    expect((await orgAudit(c, 'directory.member_added')).map((r) => [r.actor_type, r.target_id, r.details])).toEqual([['api_token', kim.userId, { role: 'editor' }]])
  })

  test('deleted from the directory they are out as well; an owner who comes back is an admin; the last owner stays, and the directory hears why', async () => {
    const c = await company()
    const second = await app.signIn(`second@${c.domain}`)
    await addMember(w, c.org.id, second, 'owner')
    const id = await person(c, 'second')
    const ownerEntry = await scim(c, 'POST', '/Users', { userName: c.owner.email, active: true })
    expect(ownerEntry.status).toBe(201)
    expect((await scim(c, 'PATCH', `/Users/${id}`, off)).status).toBe(200)
    expect(await roleOf(c, second.userId)).toBeNull()
    expect((await scim(c, 'PATCH', `/Users/${id}`, on)).status).toBe(200)
    expect(await roleOf(c, second.userId)).toEqual(['admin', null])

    const refused = await scim(c, 'PATCH', `/Users/${ownerEntry.body.id}`, off)
    expect(refused).toMatchObject({ status: 409, body: { status: '409', detail: expect.stringContaining('only owner') } })
    expect(await scim(c, 'DELETE', `/Users/${ownerEntry.body.id}`)).toMatchObject({ status: 409 })
    // nothing is half done: the directory's next attempt says the same
    expect((await scim(c, 'GET', `/Users/${ownerEntry.body.id}`)).body.active).toBe(true)
    expect(await roleOf(c, c.owner.userId)).toEqual(['owner', null])
    expect((await orgAudit(c, 'directory.refused')).map((r) => [r.outcome, r.details])).toEqual(Array.from({ length: 2 }, () => ['failure', { reason: 'last_owner', user_id: c.owner.userId }]))

    expect((await scim(c, 'DELETE', `/Users/${id}`)).status).toBe(204)
    expect(await roleOf(c, second.userId)).toBeNull()
    // announced again under the same address: a member again
    await person(c, 'second')
    expect(await roleOf(c, second.userId)).toEqual(['viewer', null])
  })

  test('their access as a guest ends, open invitations are withdrawn, and joining by the domain is no way back', async () => {
    const c = await company()
    const project = await app.call(c.owner, 'POST', `/api/v1/orgs/${c.org.id}/spec-projects`, { name: 'Payments', key: 'PAY', visibility: 'organisation' })
    expect([project.status, project.text]).toEqual([201, project.text])
    const gil = await otherSignIn(c, 'gil')
    const email = `gil@${c.domain}`
    await guestRows(w.t.admin, { orgId: c.org.id, projectId: project.body.id, by: c.owner.userId, userId: gil.userId, email, role: 'editor', now: w.clock.now })
    await guestInvitationRows(w.t.admin, { orgId: c.org.id, projectId: project.body.id, by: c.owner.userId, email: `later@${c.domain}`, role: 'editor', now: w.clock.now })
    expect((await app.call(c.owner, 'POST', `/api/v1/orgs/${c.org.id}/invitations`, { email, role: 'editor' })).status).toBe(201)
    const [guest, later] = [await person(c, 'gil', { active: false }), await person(c, 'later', { active: false })]
    const left = async (query: Promise<unknown>) => ((await query) as Array<{ n: number }>)[0]!.n
    expect(await left(w.t.admin`select count(*)::int as n from org_guest_grants where org_id = ${c.org.id} and ended_at is null`)).toBe(0)
    expect(await left(w.t.admin`select count(*)::int as n from invitations where org_id = ${c.org.id} and accepted_at is null and revoked_at is null`)).toBe(0)
    expect(await left(w.t.admin`select count(*)::int as n from guest_invitations where org_id = ${c.org.id} and accepted_at is null and revoked_at is null`)).toBe(0)
    expect([guest, later].every(Boolean)).toBe(true)

    expect((await app.call(c.owner, 'PUT', `/api/v1/orgs/${c.org.id}/settings/domain-join`, { role: 'editor' })).status).toBeLessThan(300)
    const offered = await app.call(gil, 'GET', '/api/v1/me/company')
    expect([offered.status, offered.body.organisations]).toEqual([200, []])
    expect((await app.call(gil, 'POST', '/api/v1/me/company/join', { orgId: c.org.id })).status).toBe(404)
    // an administrator who invites them now means it
    expect((await app.call(c.owner, 'POST', `/api/v1/orgs/${c.org.id}/invitations`, { email, role: 'viewer' })).status).toBe(201)
    expect((await app.call(gil, 'POST', '/api/v1/me/company/join', { orgId: c.org.id })).status).toBeLessThan(300)
    expect(await roleOf(c, gil.userId)).toEqual(['viewer', null])
    expect((await scim(c, 'PATCH', `/Users/${guest}`, patch({ op: 'replace', path: 'displayName', value: 'Gil G.' }))).status).toBe(200)
    expect(await roleOf(c, gil.userId)).toEqual(['viewer', null])
  })
})

describe('somebody who joins the company', () => {
  test('with an account they are a member at once; without one with their first sign-in, although adding people at the first sign-in is off', async () => {
    const c = await company()
    const ann = await app.signIn(`ann@${c.domain}`)
    await person(c, 'ann')
    expect(await roleOf(c, ann.userId)).toEqual(['viewer', null])
    // an account at an address of no confirmed domain is not taken by the directory's word
    const outside = await app.signIn(uniqueEmail('outside', 'elsewhere.test'))
    expect((await scim(c, 'POST', '/Users', { userName: outside.email, active: true })).status).toBe(201)
    expect(await roleOf(c, outside.userId)).toBeNull()

    await person(c, 'new')
    await person(c, 'old', { active: false })
    expect((await settingsOf(c)).people).toEqual({ member: 1, waiting: 2, off: 1, removed: 0 })
    const fresh = (await ssoSignIn(`new@${c.domain}`))!
    expect(await roleOf(c, fresh.userId)).toEqual(['viewer', null])
    expect(await roleOf(c, (await ssoSignIn(`old@${c.domain}`))!.userId)).toBeNull()
    // whom the directory never announced stays out, as before
    expect(await roleOf(c, (await ssoSignIn(`nobody@${c.domain}`))!.userId)).toBeNull()
    expect((await settingsOf(c)).people).toEqual({ member: 2, waiting: 1, off: 1, removed: 0 })
  })

  test('an account that somebody opened elsewhere with an address of ours, which nobody proved, never comes in by the word of the directory', async () => {
    const c = await company()
    const stranger = await app.signIn(`boss@${c.domain}`)
    await w.t.admin`update users set email_verified = false where id = ${stranger.userId}`
    await w.t.admin`update user_identities set provider = 'nexgile' where user_id = ${stranger.userId}`
    const id = await person(c, 'boss')
    expect(await roleOf(c, stranger.userId)).toBeNull()
    for (const change of [off, on]) expect((await scim(c, 'PATCH', `/Users/${id}`, change)).status).toBe(200)
    expect(await roleOf(c, stranger.userId)).toBeNull()

    const boss = (await ssoSignIn(`boss@${c.domain}`))!
    expect(boss.userId).not.toBe(stranger.userId)
    expect([await roleOf(c, boss.userId), await roleOf(c, stranger.userId)]).toEqual([['viewer', null], null])
  })

  test('a guest of another company whose provider gives them an address of ours gets neither the place nor the role of that person', async () => {
    const c = await company({ groupRoles: [{ group: 'admins', role: 'admin' }] })
    const guest = await app.signIn(uniqueEmail('guest', 'partner.test'))
    await addMember(w, c.org.id, guest, 'viewer')
    await w.t.admin`update users set primary_email = ${`chief@${c.domain}`}, email_verified = false where id = ${guest.userId}`
    const id = await person(c, 'chief')
    expect((await scim(c, 'POST', '/Groups', { displayName: 'admins', externalId: `g-${c.org.slug}`, members: [{ value: id }] })).status).toBe(201)
    expect(await roleOf(c, guest.userId)).toEqual(['viewer', null])
    const chief = (await ssoSignIn(`chief@${c.domain}`))!
    expect(chief.userId).not.toBe(guest.userId)
    expect([await roleOf(c, chief.userId), await roleOf(c, guest.userId)]).toEqual([['admin', 'admins'], ['viewer', null]])
  })

  test('whom an administrator removed stays out until the directory switches them off and on again', async () => {
    const c = await company({ jitEnabled: true })
    const kim = (await ssoSignIn(`kim@${c.domain}`))!
    const id = await person(c, 'kim')
    expect((await app.call(c.owner, 'DELETE', `/api/v1/orgs/${c.org.id}/members/${kim.userId}`, undefined)).status).toBeLessThan(300)
    expect((await settingsOf(c)).people.removed).toBe(1)
    await ssoSignIn(`kim@${c.domain}`)
    expect((await scim(c, 'PATCH', `/Users/${id}`, patch({ op: 'replace', path: 'displayName', value: 'Kim K.' }))).status).toBe(200)
    expect(await roleOf(c, kim.userId)).toBeNull()
    await scim(c, 'PATCH', `/Users/${id}`, off)
    await scim(c, 'PATCH', `/Users/${id}`, on)
    expect(await roleOf(c, kim.userId)).toEqual(['viewer', null])

    // back with the role they had last, not with the one of the first time the directory switched them off
    const role = (to: string) => app.call(c.owner, 'PATCH', `/api/v1/orgs/${c.org.id}/members/${kim.userId}`, { role: to })
    expect((await role('admin')).status).toBe(200)
    await scim(c, 'PATCH', `/Users/${id}`, off)
    await scim(c, 'PATCH', `/Users/${id}`, on)
    expect(await roleOf(c, kim.userId)).toEqual(['admin', null])
    expect((await role('viewer')).status).toBe(200)
    expect((await app.call(c.owner, 'DELETE', `/api/v1/orgs/${c.org.id}/members/${kim.userId}`, undefined)).status).toBeLessThan(300)
    await scim(c, 'PATCH', `/Users/${id}`, off)
    await scim(c, 'PATCH', `/Users/${id}`, on)
    expect(await roleOf(c, kim.userId)).toEqual(['viewer', null])

    // removed before the directory was connected: its first list does not bring them back
    const lee = (await ssoSignIn(`lee@${c.domain}`))!
    expect((await app.call(c.owner, 'DELETE', `/api/v1/orgs/${c.org.id}/members/${lee.userId}`, undefined)).status).toBeLessThan(300)
    await person(c, 'lee')
    await ssoSignIn(`lee@${c.domain}`)
    expect(await roleOf(c, lee.userId)).toBeNull()
  })

  test('without a free seat they wait, and come in with their next sign-in once there is one', async () => {
    const c = await company({ overrides: { 'members.max': 2, 'quota.grace_percent': 0 } })
    hooks.push(registerSeatsHook(app.deps.usage.seatsHook))
    const ann = await app.signIn(`ann@${c.domain}`)
    expect((await scim(c, 'GET', '/Users')).status).toBe(200)
    await person(c, 'ann')
    expect([await roleOf(c, ann.userId), (await settingsOf(c)).people.waiting]).toEqual([null, 1])
    await assignPlan({ db: w.t.db, auditSink }, { org: c.org.id, planId: 'sso-test', overrides: {}, operator: 'directory-test' })
    await ssoSignIn(`ann@${c.domain}`)
    expect(await roleOf(c, ann.userId)).toEqual(['viewer', null])
  })
})

describe('an address that goes to somebody else (END-5)', () => {
  /** Signs somebody in through the company who has this number there, and this address today. */
  async function comes(c: Company, name: string, sub: string): Promise<Person> {
    idp.tamperIdTokens((claims) => ({ ...claims, sub }))
    try {
      return (await ssoSignIn(`${name}@${c.domain}`))!
    } finally {
      idp.tamperIdTokens(null)
    }
  }
  const accountIn = async (id: string) => ((await w.t.admin`select user_id::text as id, kept_out from org_directory_people where id = ${id}`) as Array<{ id: string | null; kept_out: boolean }>)[0]

  test('a new colleague is not taken for the one who has left, whether the directory switched that one off or deleted them long ago', async () => {
    for (const gone of ['off', 'deleted'] as const) {
      const c = await company()
      const first = await person(c, 'lena')
      const before = await comes(c, 'lena', 'number-1')
      await w.t.admin`update memberships set role = 'admin' where org_id = ${c.org.id} and user_id = ${before.userId}`
      if (gone === 'off') {
        expect((await scim(c, 'PATCH', `/Users/${first}`, off)).status).toBe(200)
        // a directory has one person for one name, so the one before gets another one there
        expect((await scim(c, 'PATCH', `/Users/${first}`, patch({ op: 'Replace', path: 'userName', value: `lena.left@${c.domain}` }, { op: 'Replace', path: 'emails[type eq "work"].value', value: `lena.left@${c.domain}` }))).status).toBe(200)
      } else expect((await scim(c, 'DELETE', `/Users/${first}`)).status).toBe(204)
      expect(await roleOf(c, before.userId)).toBeNull()

      const second = await person(c, 'lena', { externalId: 'the next Lena' })
      // nobody is a member because of the address alone
      expect([gone, await roleOf(c, before.userId), (await accountIn(second))!.id]).toEqual([gone, null, null])
      const next = await comes(c, 'lena', 'number-2')
      expect([gone, next.userId === before.userId, await roleOf(c, next.userId), await roleOf(c, before.userId)]).toEqual([gone, false, ['viewer', null], null])
      expect((await accountIn(second))!.id).toBe(next.userId)
      // the directory takes the right one out
      expect((await scim(c, 'PATCH', `/Users/${second}`, off)).status).toBe(200)
      expect(await roleOf(c, next.userId)).toBeNull()
    }
  })

  test('a member who has left before the directory was connected: the entry of the new colleague goes to them with their first sign-in', async () => {
    const c = await company({ jitEnabled: true })
    const before = await comes(c, 'lena', 'number-1')
    w.clock.now += 60_000
    const entry = await person(c, 'lena', { externalId: 'the next Lena' })
    await w.t.admin`update org_directory_people set created_at = ${new Date(w.clock.now)} where id = ${entry}`
    expect((await accountIn(entry))!.id).toBe(before.userId)
    const next = await comes(c, 'lena', 'number-2')
    expect(next.userId).not.toBe(before.userId)
    expect([(await accountIn(entry))!.id, await roleOf(c, next.userId)]).toEqual([next.userId, ['viewer', null]])
  })

  test('somebody gets another name, and the next one comes before the directory has sent it: nobody gets the entry of the other', async () => {
    const c = await company()
    const entry = await person(c, 'lena')
    const bride = await comes(c, 'lena', 'number-1')
    const next = await comes(c, 'lena', 'number-2')
    expect([(await accountIn(entry))!.id, await roleOf(c, bride.userId), await roleOf(c, next.userId)]).toEqual([bride.userId, ['viewer', null], null])
    // now it sends both
    expect((await scim(c, 'PATCH', `/Users/${entry}`, patch({ op: 'Replace', path: 'userName', value: `berg@${c.domain}` }, { op: 'Replace', path: 'emails[type eq "work"].value', value: `berg@${c.domain}` }))).status).toBe(200)
    const second = await person(c, 'lena', { externalId: 'the next Lena' })
    expect((await comes(c, 'lena', 'number-2')).userId).toBe(next.userId)
    expect((await comes(c, 'berg', 'number-1')).userId).toBe(bride.userId)
    expect([(await accountIn(entry))!.id, (await accountIn(second))!.id, await roleOf(c, next.userId)]).toEqual([bride.userId, next.userId, ['viewer', null]])
  })

  test('deleted and added again, the same person is back at once, also with another address; the numbers go when the directory is disconnected', async () => {
    const c = await company()
    const numbers = async () => ((await w.t.admin`select subject from user_identities where provider = ${`directory:${c.org.id}`} order by subject`) as Array<{ subject: string }>).map((r) => r.subject)
    const clean = () => cleanupIdentity(w.t.db, w.clock.now)
    const number = `oid-lena-${c.org.slug}`
    const first = await person(c, 'lena')
    const lena = await comes(c, 'lena', 'number-1')
    expect((await scim(c, 'DELETE', `/Users/${first}`)).status).toBe(204)
    await clean()
    expect([await roleOf(c, lena.userId), await numbers()]).toEqual([null, [number]])
    const second = await person(c, 'berg', { externalId: number })
    expect([await roleOf(c, lena.userId), (await accountIn(second))!.id]).toEqual([['viewer', null], lena.userId])
    expect((await comes(c, 'berg', 'number-1')).userId).toBe(lena.userId)

    expect((await app.call(c.owner, 'DELETE', `/api/v1/orgs/${c.org.id}/directory`, undefined)).status).toBe(204)
    await clean()
    expect([await numbers(), await roleOf(c, lena.userId)]).toEqual([[], ['viewer', null]])
  })
})

describe('roles from the groups of the directory', () => {
  const table = [
    { group: 'nexgile-admins', role: 'admin' },
    { group: 'nexgile-editors', role: 'editor' },
  ]

  test('follow at the moment a group changes, its name, or the table; owners stay owners', async () => {
    const c = await company({ groupRoles: table })
    const [ann, ben] = [await app.signIn(`ann@${c.domain}`), await app.signIn(`ben@${c.domain}`)]
    const [annId, benId] = [await person(c, 'ann'), await person(c, 'ben')]
    const editors = await scim(c, 'POST', '/Groups', { displayName: 'nexgile-editors', members: [{ value: annId }] })
    expect(editors.status).toBe(201)
    expect(await roleOf(c, ann.userId)).toEqual(['editor', 'nexgile-editors'])
    const admins = await scim(c, 'POST', '/Groups', { displayName: 'nexgile-admins' })
    await scim(c, 'PATCH', `/Groups/${admins.body.id}`, patch({ op: 'Add', path: 'members', value: [{ value: annId }, { value: benId }] }))
    expect([await roleOf(c, ann.userId), await roleOf(c, ben.userId)]).toEqual([['admin', 'nexgile-admins'], ['admin', 'nexgile-admins']])
    // out of the higher group: the lower one counts; out of every group: the role for new members
    await scim(c, 'PATCH', `/Groups/${admins.body.id}`, patch({ op: 'remove', path: `members[value eq "${annId}"]` }))
    expect(await roleOf(c, ann.userId)).toEqual(['editor', 'nexgile-editors'])
    await scim(c, 'PUT', `/Groups/${editors.body.id}`, { displayName: 'nexgile-editors', members: [] })
    expect(await roleOf(c, ann.userId)).toEqual(['viewer', null])
    // a new name of the group, and a group that goes
    await scim(c, 'PATCH', `/Groups/${admins.body.id}`, patch({ op: 'replace', path: 'displayName', value: 'other' }))
    expect(await roleOf(c, ben.userId)).toEqual(['viewer', null])
    await scim(c, 'PATCH', `/Groups/${admins.body.id}`, patch({ op: 'replace', path: 'displayName', value: 'nexgile-admins' }))
    expect(await roleOf(c, ben.userId)).toEqual(['admin', 'nexgile-admins'])
    await scim(c, 'DELETE', `/Groups/${admins.body.id}`)
    expect(await roleOf(c, ben.userId)).toEqual(['viewer', null])
    // the table changes: at once too, and the page says which role a group gives
    const team = await scim(c, 'POST', '/Groups', { displayName: 'Team', externalId: 'group-7', members: [{ value: benId }] })
    expect(team.status).toBe(201)
    expect((await app.call(c.owner, 'PATCH', `/api/v1/orgs/${c.org.id}/sso/settings`, { groupRoles: [{ group: 'group-7', role: 'editor' }] })).status).toBe(200)
    expect(await roleOf(c, ben.userId)).toEqual(['editor', 'group-7'])
    expect((await settingsOf(c)).groups).toEqual({ total: 2, items: [{ id: editors.body.id, name: 'nexgile-editors', people: 0, role: null }, { id: team.body.id, name: 'Team', people: 1, role: 'editor' }] })

    // an owner is one whatever their groups say
    await scim(c, 'POST', '/Users', { userName: c.owner.email }).then((o) => scim(c, 'PATCH', `/Groups/${team.body.id}`, patch({ op: 'add', path: 'members', value: [{ value: o.body.id }] })))
    expect(await roleOf(c, c.owner.userId)).toEqual(['owner', null])
  })

  test('the first sign-in gives the role of the group the directory sent, also when the provider sends none; one that only the sign-in knows stays', async () => {
    const c = await company({ groupRoles: table })
    const annId = await person(c, 'ann')
    const editors = await scim(c, 'POST', '/Groups', { displayName: 'nexgile-editors', members: [{ value: annId }] })
    const ann = (await ssoSignIn(`ann@${c.domain}`))!
    expect(await roleOf(c, ann.userId)).toEqual(['editor', 'nexgile-editors'])
    idp.setGroups(`ann@${c.domain}`, ['nexgile-admins'])
    await ssoSignIn(`ann@${c.domain}`)
    expect(await roleOf(c, ann.userId)).toEqual(['admin', 'nexgile-admins'])
    // the directory never sent that group: a change of another one does not take the role away
    await scim(c, 'PATCH', `/Groups/${editors.body.id}`, patch({ op: 'remove', path: 'members' }))
    expect(await roleOf(c, ann.userId)).toEqual(['admin', 'nexgile-admins'])
  })
})

describe('what the owners see', () => {
  test('people by where they stand, found by name; members whom the directory does not know; and disconnecting it', async () => {
    const c = await company()
    const [ann, zoe] = [await app.signIn(`ann@${c.domain}`), await app.signIn(`zoe@${c.domain}`)]
    await addMember(w, c.org.id, zoe, 'editor')
    for (const name of ['ann', 'ben', 'cem']) await person(c, name)
    const gone = await person(c, 'dan', { active: false })
    const settings = await settingsOf(c)
    expect([settings.people, settings.unknownMembers]).toEqual([{ member: 1, waiting: 2, off: 1, removed: 0 }, 1])
    const people = (query: string) => app.call(c.owner, 'GET', `/api/v1/orgs/${c.org.id}/directory/people${query}`)
    const first = await people('?limit=2')
    expect(first.body.items.map((p: { displayName: string; state: string; role: string | null }) => [p.displayName, p.state, p.role])).toEqual([['ann', 'member', 'viewer'], ['ben', 'waiting', null]])
    const second = await people(`?limit=2&cursor=${first.body.nextCursor}`)
    expect([second.body.items.map((p: { displayName: string }) => p.displayName), second.body.nextCursor]).toEqual([['cem', 'dan'], null])
    expect((await people('?state=off')).body.items.map((p: { id: string }) => p.id)).toEqual([gone])
    expect((await people('?q=BEN')).body.items).toHaveLength(1)
    // whom the directory never sent has a list too: somebody has to assign them there, or end their membership
    expect((await people('?state=unknown')).body.items).toEqual([{ id: zoe.userId, userName: `zoe@${c.domain}`, email: `zoe@${c.domain}`, displayName: expect.any(String), state: 'unknown', role: 'editor', since: expect.any(String) }])
    expect((await people('?state=unknown&q=ann')).body.items).toEqual([])
    expect((await people('?q=%25')).body.items).toEqual([])
    expect((await app.call(c.admin, 'GET', `/api/v1/orgs/${c.org.id}/directory/people`)).status).toBe(403)

    // pressed twice at the same moment: it is written down once
    expect((await Promise.all([0, 1].map(() => app.call(c.owner, 'DELETE', `/api/v1/orgs/${c.org.id}/directory`, undefined)))).map((r) => r.status)).toEqual([204, 204])
    expect(await settingsOf(c)).toMatchObject({ tokens: [], people: { member: 0, waiting: 0, off: 0, removed: 0 }, groups: { total: 0 } })
    expect((await scim(c, 'GET', '/Users')).status).toBe(401)
    // whoever is a member stays one
    expect(await roleOf(c, ann.userId)).toEqual(['viewer', null])
    expect((await orgAudit(c, 'directory.forgotten')).map((r) => r.details)).toEqual([{ people: 4, groups: 0, connections: 1 }])
  })

  test('a deleted organisation forgets the people of its directory', async () => {
    const c = await company()
    await person(c, 'ann')
    const hook = orgDeletedHooks().find(([name]) => name === 'directory.forget')![1]
    await hook(c.org.id, { db: w.t.db, log: createCapturingLogger().logger } as never)
    expect(((await w.t.admin`select count(*)::int as n from org_directory_people where org_id = ${c.org.id}`) as Array<{ n: number }>)[0]!.n).toBe(0)
  })
})
