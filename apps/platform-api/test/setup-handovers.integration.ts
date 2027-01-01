/**
 * A step of the setup handed over to a colleague (docs/cloud/setup.md) on PostgreSQL: who may hand which step over, the
 * link and its email, what the colleague may do with it and what not, several colleagues at once, and how it ends (they are
 * done, 7 days, taken back) or goes on (7 more days). Which routes a step opens at all is in handover-routes.integration.ts. Run by `bun run test:platform handovers`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AiPolicyAnswer, CreatedSetupHandover, MySetupHandovers, OrgSetupResponse, SETUP_HANDOVER_COLLEAGUES, SETUP_HANDOVER_DAYS, type SetupHandoverStepName } from '@nexgile/platform-client'
import { startFakeOidcServer, type FakeOidcServer } from '../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { tellBeforeHandoversEnd } from '../src/modules/setup-handovers/ending.ts'
import type { DomainTxtResolver } from '../src/modules/sso/dns.ts'
import { createSsoMetrics } from '../src/modules/sso/metrics.ts'
import { PlansFile } from '../src/modules/usage/limits.ts'
import { assignPlan, upsertPlans } from '../src/modules/usage/plans.ts'
import { expireGuests, guestExpiryEnv } from '../src/specs/guests/expiry.ts'
import { createNotifier } from '../src/notifications/notify.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import devPlans from './fixtures/plans/dev-plans.json'
import { HOME, onlyFromOffice } from './helpers/address-list.ts'
import { guardedValue } from './helpers/secret-guard.ts'
import { addMember, createOrg, orgsWorld, uniqueEmail, type Answer, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

const DAY = 86_400_000
let w: OrgsWorld
let app: WorldApp
let idp: FakeOidcServer
const IDP_SECRET = guardedValue()
const zone = new Map<string, string[][]>()
const dns: DomainTxtResolver = { resolveTxt: async (name) => zone.get(name) ?? [] }

beforeAll(async () => {
  w = await orgsWorld()
  await upsertPlans(w.t.db, PlansFile.parse(devPlans))
  idp = await startFakeOidcServer({ clientId: 'handed-over', clientSecret: IDP_SECRET, users: [], license: null, now: () => w.clock.now })
  app = w.app({ deps: { sso: { dns, metrics: createSsoMetrics(new MetricsRegistry()), providers: new Map() } } })
})
afterAll(async () => {
  await idp?.close()
  await w?.close()
})

let n = 0
interface Company {
  org: OrgRef
  domain: string
  owner: Person
  admin: Person
  editor: Person
}
/** An organisation with an owner, an administrator and an editor, whose plan has the company sign-in unless `plan` is null. */
async function company(plan: string | null = 'sso-test'): Promise<Company> {
  const domain = `ho${++n}-${Date.now().toString(36)}.test`
  const [owner, admin, editor] = [await app.signIn(`owner@${domain}`), await app.signIn(`admin@${domain}`), await app.signIn(`editor@${domain}`)]
  const org = await createOrg(app, owner, `Handing ${n}`, domain.replace('.test', ''))
  await addMember(w, org.id, admin, 'admin')
  await addMember(w, org.id, editor, 'editor')
  if (plan) await assignPlan({ db: w.t.db, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) }, { org: org.id, planId: plan, overrides: {}, operator: 'handover-test' })
  return { org, domain, owner, admin, editor }
}

const why = (a: Answer) => [a.status, a.body.error?.code, a.body.error?.details?.reason]
const give = (c: Company, who: Person, step: SetupHandoverStepName, email: string) => app.call(who, 'POST', `/api/v1/orgs/${c.org.id}/setup/handovers`, { step, email })
const given = async (c: Company, who: Person, step: SetupHandoverStepName, email: string) => {
  const res = await give(c, who, step, email)
  expect([res.status, res.text]).toEqual([201, res.text])
  return CreatedSetupHandover.parse(res.body)
}
const tokenOf = (url: string) => new URL(url).hash.replace('#token=', '')
const open = (who: Person, url: string) => app.call(who, 'POST', '/api/v1/setup-handovers/accept', { token: tokenOf(url) })
const lookup = (who: Person, url: string) => app.call(who, 'POST', '/api/v1/setup-handovers/lookup', { token: tokenOf(url) })
const mine = async (who: Person) => MySetupHandovers.parse((await app.call(who, 'GET', '/api/v1/me/setup-handovers')).body).items
const setup = async (c: Company, who = c.owner) => OrgSetupResponse.parse((await app.call(who, 'GET', `/api/v1/orgs/${c.org.id}/setup`)).body)
/** The policies as they are, in the form in which they are saved. */
const policyOf = async (c: Company, who: Person) => {
  const { policy: p } = AiPolicyAnswer.parse((await app.call(who, 'GET', `/api/v1/orgs/${c.org.id}/ai-policy`)).body)
  return { expectedVersion: p.version, allowedModels: p.allowedModels, allowedMcpServers: p.allowedMcpServers, defaultPermissionMode: p.defaultPermissionMode, allowWorkspaceConnections: p.allowWorkspaceConnections, defaultConnectionSlug: p.defaultConnectionSlug }
}
const audits = async (c: Company) =>
  (await w.t.admin`select action, actor_id, details from audit_events where org_id = ${c.org.id} and action like 'setup.%' order by occurred_at, id`) as Array<{ action: string; actor_id: string; details: Record<string, unknown> }>

describe('handing a step over', () => {
  test('an owner hands over each step and an administrator all but the company sign-in; an editor none, and nobody outside', async () => {
    const c = await company()
    for (const step of ['sign_in', 'git', 'limits'] as const) await given(c, c.owner, step, uniqueEmail(`it-${step}`, c.domain))
    expect((await setup(c)).handovers.map((h) => h.step)).toEqual(['git', 'limits', 'sign_in'])
    expect(why(await give(c, c.admin, 'sign_in', uniqueEmail('it', c.domain))).slice(0, 2)).toEqual([403, 'forbidden'])
    expect((await give(c, c.editor, 'git', uniqueEmail('it', c.domain))).status).toBe(403)
    const elsewhere = await company()
    expect((await give(c, elsewhere.owner, 'git', uniqueEmail('it', c.domain))).status).toBe(404)
    expect((await give(c, c.owner, 'git', 'not an address')).status).toBe(400)
  })

  test('the company sign-in needs a plan that has it, and a recent sign-in, as every change of it', async () => {
    const without = await company(null)
    expect((await give(without, without.owner, 'sign_in', uniqueEmail('it', without.domain))).status).toBe(402)
    const c = await company()
    w.clock.now += 6 * 60_000
    expect(why(await give(c, c.owner, 'sign_in', uniqueEmail('it', c.domain))).slice(0, 2)).toEqual([401, 'reauth_required'])
    // the others do not
    await given(c, c.owner, 'limits', uniqueEmail('it', c.domain))
  })

  test('a personal space has nobody to hand anything to', async () => {
    const alone = await app.signIn(uniqueEmail('alone', 'alone.test'))
    const { body } = await app.call(alone, 'POST', '/api/v1/me/personal-space', {})
    const res = await app.call(alone, 'POST', `/api/v1/orgs/${body.org.id}/setup/handovers`, { step: 'git', email: uniqueEmail('it', 'alone.test') })
    expect(why(res)).toEqual([403, 'forbidden', 'personal_space'])
  })

  test('one email goes out with the link, which is stored nowhere in the clear; the audit rows have no address', async () => {
    const c = await company()
    const email = uniqueEmail('mails', c.domain)
    const made = await given(c, c.owner, 'git', email)
    expect(made.emailed).toBe(true)
    expect(made.url).toMatch(/^https?:\/\/[^/]+\/setup-step#token=[A-Za-z0-9_-]{43}$/)
    expect(Date.parse(made.handover.expiresAt) - Date.parse(made.handover.createdAt)).toBe(SETUP_HANDOVER_DAYS * DAY)
    const mails = (await w.t.admin`select template, row_to_json(e)::text as text from email_outbox e where org_id = ${c.org.id} and to_address = ${email}`) as Array<{ template: string; text: string }>
    expect(mails.map((m) => m.template)).toEqual(['setup.step_received'])
    const [row] = (await w.t.admin`select row_to_json(h)::text as text from setup_handovers h where id = ${made.handover.id}`) as Array<{ text: string }>
    for (const text of [mails[0]!.text, row!.text, JSON.stringify(await audits(c))]) expect(text).not.toContain(tokenOf(made.url))
    expect(JSON.stringify(await audits(c))).not.toContain(email)
  })
})

describe('what the colleague gets', () => {
  test('somebody outside connects the company sign-in up to its test, and nothing else of the organisation', async () => {
    const c = await company()
    const it = await app.signIn(uniqueEmail('it', c.domain))
    const orgPath = `/api/v1/orgs/${c.org.id}`
    expect((await app.call(it, 'GET', `${orgPath}/domains`)).status).toBe(404)
    const { url } = await given(c, c.owner, 'sign_in', it.email)

    // the link alone opens nothing: they accept it, signed in with that address
    expect((await app.call(it, 'GET', `${orgPath}/domains`)).status).toBe(404)
    expect((await lookup(it, url)).body).toMatchObject({ orgName: c.org.name, step: 'sign_in', emailMatches: true })
    const accepted = await open(it, url)
    expect([accepted.status, accepted.body]).toMatchObject([200, { orgId: c.org.id, slug: c.org.slug, orgName: c.org.name, step: 'sign_in' }])
    expect(await mine(it)).toMatchObject([{ orgId: c.org.id, step: 'sign_in' }])

    // the domain and its record
    const added = await app.call(it, 'POST', `${orgPath}/domains`, { domain: c.domain })
    expect([added.status, added.text]).toEqual([201, added.text])
    zone.set(added.body.record.name, [[added.body.record.value]])
    expect((await app.call(it, 'POST', `${orgPath}/domains/${added.body.id}/verify`, undefined)).body.domain?.state).toBe('verified')
    // the provider, up to its test; who may join through it is not theirs to say
    const provider = { kind: 'oidc', displayName: 'Company account', oidcIssuer: idp.issuer, oidcClientId: idp.clientId, oidcClientSecret: IDP_SECRET }
    for (const more of [{ jitEnabled: true }, { defaultRole: 'editor' }, { groupRoles: [{ group: 'it', role: 'admin' }] }]) {
      expect(why(await app.call(it, 'POST', `${orgPath}/sso/providers`, { ...provider, ...more }))).toEqual([403, 'forbidden', 'handover'])
    }
    const made = await app.call(it, 'POST', `${orgPath}/sso/providers`, provider)
    expect([made.status, made.text]).toEqual([201, made.text])
    const one = `${orgPath}/sso/providers/${made.body.id}`
    expect((await app.call(it, 'POST', `${one}/test`, undefined)).body.url).toStartWith(`${idp.issuer}/authorize?`)

    // turning it on, its roles, enforcing it and taking things away stay with the owners
    expect((await app.call(it, 'POST', `${one}/activate`, undefined)).status).toBe(404)
    expect((await app.call(it, 'PATCH', one, { groupRoles: [{ group: 'it', role: 'admin' }] })).status).toBe(404)
    expect((await app.call(it, 'DELETE', one)).status).toBe(404)
    expect((await app.call(it, 'DELETE', `${orgPath}/domains/${added.body.id}`)).status).toBe(404)
    expect((await app.call(it, 'PATCH', `${orgPath}/sso/settings`, { enforced: true })).status).toBe(404)
    // another step, its people, and the organisation itself
    for (const path of ['', '/members', '/invitations', '/git/installations', '/ai-policy', '/setup', '/home']) expect([path, (await app.call(it, 'GET', `${orgPath}${path}`)).status]).toEqual([path, 404])
    // they are no member
    expect((await app.call(it, 'GET', '/api/v1/me')).body.memberships.filter((m: { orgId: string }) => m.orgId === c.org.id)).toEqual([])
    expect((await setup(c)).people.members).toBe(3)

    expect((await audits(c)).map((a) => [a.action, a.actor_id, a.details.step])).toEqual([
      ['setup.handed_over', c.owner.userId, 'sign_in'],
      ['setup.handover_accepted', it.userId, 'sign_in'],
    ])
    // what they changed is in the log with their name
    expect((await w.t.admin`select actor_id from audit_events where org_id = ${c.org.id} and action = 'sso.domain.verified'`).map((r: { actor_id: string }) => r.actor_id)).toEqual([it.userId])
  })

  test('the limits and policies: they read and save them; the Git host: they see its connections and start one', async () => {
    const c = await company()
    const [lee, kim] = [await app.signIn(uniqueEmail('lee', 'elsewhere.test')), await app.signIn(uniqueEmail('kim', 'elsewhere.test'))]
    await open(lee, (await given(c, c.admin, 'limits', lee.email)).url)
    await open(kim, (await given(c, c.admin, 'git', kim.email)).url)
    const policyPath = `/api/v1/orgs/${c.org.id}/ai-policy`
    const policy = await policyOf(c, lee)
    expect((await setup(c)).limits.policySaved).toBe(false)
    const saved = await app.call(lee, 'PUT', policyPath, policy)
    expect([saved.status, saved.text]).toEqual([200, saved.text])
    expect((await setup(c)).limits.policySaved).toBe(true)
    expect((await app.call(lee, 'GET', `/api/v1/orgs/${c.org.id}/git/installations`)).status).toBe(404)
    expect((await app.call(kim, 'GET', `/api/v1/orgs/${c.org.id}/git/installations`)).body.items).toEqual([])
    expect((await app.call(kim, 'GET', policyPath)).status).toBe(404)
    expect((await app.call(kim, 'GET', `/api/v1/orgs/${c.org.id}/repositories`)).status).toBe(404)
  })

  test('a member whose role is not enough gets the step beside what their role gives', async () => {
    const c = await company()
    const policyPath = `/api/v1/orgs/${c.org.id}/ai-policy`
    const policy = await policyOf(c, c.editor)
    expect((await app.call(c.editor, 'PUT', policyPath, policy)).status).toBe(403)
    await open(c.editor, (await given(c, c.owner, 'limits', c.editor.email)).url)
    expect((await app.call(c.editor, 'PUT', policyPath, policy)).status).toBe(200)
    expect((await app.call(c.editor, 'PATCH', `/api/v1/orgs/${c.org.id}`, { name: 'Mine now' })).status).toBe(403)
    expect((await app.call(c.editor, 'GET', `/api/v1/orgs/${c.org.id}/setup`)).status).toBe(403)
  })

  test('only the address it was sent to opens it, and only a link that is one', async () => {
    const c = await company()
    const [it, other] = [await app.signIn(uniqueEmail('it', c.domain)), await app.signIn(uniqueEmail('other', c.domain))]
    const { url } = await given(c, c.owner, 'git', it.email.toUpperCase())
    expect((await lookup(other, url)).body.emailMatches).toBe(false)
    expect(why(await open(other, url))).toEqual([403, 'forbidden', 'email_mismatch'])
    expect(await mine(other)).toEqual([])
    expect((await open(it, url)).status).toBe(200)
    // the same link again, for all of its days
    expect((await open(it, url)).status).toBe(200)
    expect((await audits(c)).filter((a) => a.action === 'setup.handover_accepted')).toHaveLength(1)
    for (const token of ['A'.repeat(43), 'short']) expect((await app.call(it, 'POST', '/api/v1/setup-handovers/accept', { token })).status).toBe(404)
  })

  test('before a sign-in, whoever holds a link learns who sent it and nothing else, as long as it can be used (QAL-1)', async () => {
    const c = await company()
    const sender = (token: string) => app.call(null, 'POST', '/api/v1/invitations/sender', { token })
    const [named] = (await w.t.admin`select o.name as "orgName", u.display_name as "inviterName" from organizations o, users u where o.id = ${c.org.id} and u.id = ${c.owner.userId}`) as Array<Record<string, string>>
    const step = await given(c, c.owner, 'git', uniqueEmail('it', c.domain))
    const said = await sender(tokenOf(step.url))
    expect([said.status, said.body, said.headers.get('cache-control')]).toEqual([200, named, 'no-store'])

    const invite = async (email: string) => tokenOf((await app.call(c.owner, 'POST', `/api/v1/orgs/${c.org.id}/invitations`, { email, role: 'viewer' })).body.acceptUrl)
    const mara = await app.signIn(uniqueEmail('mara'))
    const [first, second] = [await invite(mara.email), await invite(mara.email)]
    // the second one took the place of the first
    expect([(await sender(first)).status, (await sender(second)).body]).toEqual([404, named])
    expect((await app.call(mara, 'POST', '/api/v1/invitations/accept', { token: second })).status).toBe(200)
    const late = await invite(uniqueEmail('late'))
    // used, too old, made up, and no token at all
    const before = w.clock.now
    w.clock.now += 8 * DAY
    const statuses = [(await sender(late)).status, (await sender(tokenOf(step.url))).status]
    w.clock.now = before
    expect([(await sender(second)).status, ...statuses, (await sender('A'.repeat(43))).status, (await sender('')).status]).toEqual([404, 404, 404, 404, 400])
    expect(await audits(c)).toHaveLength(1)
  })
})

describe('how it ends', () => {
  test('taken back, it stops at once, link and all', async () => {
    const c = await company()
    const it = await app.signIn(uniqueEmail('it', c.domain))
    const made = await given(c, c.owner, 'sign_in', it.email)
    await open(it, made.url)
    const one = `/api/v1/orgs/${c.org.id}/setup/handovers/${made.handover.id}`
    // an administrator may not decide about the company sign-in, neither way
    expect((await app.call(c.admin, 'DELETE', one)).status).toBe(403)
    expect((await app.call(c.owner, 'DELETE', one)).status).toBe(204)
    expect((await app.call(it, 'GET', `/api/v1/orgs/${c.org.id}/domains`)).status).toBe(404)
    expect(await mine(it)).toEqual([])
    expect((await open(it, made.url)).status).toBe(404)
    expect((await app.call(c.owner, 'DELETE', one)).status).toBe(404)
    expect((await setup(c)).handovers).toEqual([])
  })

  test('after 7 days, or when the organisation is suspended or deleted, nothing is open', async () => {
    const c = await company()
    const it = await app.signIn(uniqueEmail('it', c.domain))
    const made = await given(c, c.owner, 'git', it.email)
    await open(it, made.url)
    const list = async () => (await app.call(it, 'GET', `/api/v1/orgs/${c.org.id}/git/installations`)).status
    expect(await list()).toBe(200)
    await w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'abuse', suspended_by = 'handover-test' where id = ${c.org.id}`
    expect([await list(), (await mine(it)).length]).toEqual([404, 0])
    await w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${c.org.id}`
    expect(await list()).toBe(200)
    await w.t.admin`update setup_handovers set expires_at = now() - interval '1 second' where id = ${made.handover.id}`
    expect([await list(), (await mine(it)).length]).toEqual([404, 0])
    // whoever handed it over still sees it, for 7 days
    expect((await setup(c)).handovers.map((h) => h.id)).toEqual([made.handover.id])
    await w.t.admin`update setup_handovers set expires_at = now() - interval '7 days' where id = ${made.handover.id}`
    expect((await setup(c)).handovers).toEqual([])
  })
})

describe('several colleagues, more time, and "I am done"', () => {
  const git = async (c: Company, who: Person) => (await app.call(who, 'GET', `/api/v1/orgs/${c.org.id}/git/installations`)).status
  const extend = (c: Company, who: Person, id: string) => app.call(who, 'POST', `/api/v1/orgs/${c.org.id}/setup/handovers/${id}/extend`, undefined)
  const finish = (who: Person, id: string, note: string | null = null) => app.call(who, 'POST', `/api/v1/me/setup-handovers/${id}/finish`, { note })
  const notices = async (c: Company, type: string) =>
    ((await w.t.admin`select user_id, payload from notifications where org_id = ${c.org.id} and type = ${type} order by created_at, user_id`) as Array<{ user_id: string; payload: Record<string, unknown> }>).map((n) => ({ to: n.user_id, ...n.payload }))
  const mails = async (c: Company, to: string) => ((await w.t.admin`select template from email_outbox where org_id = ${c.org.id} and to_address = ${to} order by created_at, id`) as Array<{ template: string }>).map((m) => m.template)

  test('two teams have one step side by side; taken back from one, the other goes on', async () => {
    const c = await company()
    const [dnsTeam, idpTeam] = [await app.signIn(uniqueEmail('dns', c.domain)), await app.signIn(uniqueEmail('idp', c.domain))]
    const first = await given(c, c.owner, 'git', dnsTeam.email)
    await open(dnsTeam, first.url)
    const second = await given(c, c.admin, 'git', idpTeam.email)
    await open(idpTeam, second.url)
    expect([await git(c, dnsTeam), await git(c, idpTeam)]).toEqual([200, 200])
    expect((await setup(c)).handovers.map((h) => [h.email, h.acceptedAt !== null])).toEqual([[dnsTeam.email, true], [idpTeam.email, true]])
    expect((await app.call(c.owner, 'DELETE', `/api/v1/orgs/${c.org.id}/setup/handovers/${first.handover.id}`)).status).toBe(204)
    expect([await git(c, dnsTeam), await git(c, idpTeam)]).toEqual([404, 200])
  })

  test('the same address again gets a new link instead of its old one', async () => {
    const c = await company()
    const it = await app.signIn(uniqueEmail('it', c.domain))
    const old = await given(c, c.owner, 'git', it.email)
    const fresh = await given(c, c.owner, 'git', it.email.toUpperCase())
    expect((await setup(c)).handovers.map((h) => h.id)).toEqual([fresh.handover.id])
    expect([(await open(it, old.url)).status, (await open(it, fresh.url)).status]).toEqual([404, 200])
  })

  test('at most five at the same time, also of those handed over at once', async () => {
    const c = await company()
    const made = await Promise.all(Array.from({ length: SETUP_HANDOVER_COLLEAGUES + 2 }, (_, i) => give(c, c.owner, 'limits', uniqueEmail(`c${i}`, c.domain))))
    expect(made.map((r) => r.status).sort()).toEqual([...Array<number>(SETUP_HANDOVER_COLLEAGUES).fill(201), 409, 409])
    expect(why(made.find((r) => r.status === 409)!)).toEqual([409, 'conflict', 'too_many_colleagues'])
    // another step has room of its own, and one that ended makes room
    await given(c, c.owner, 'git', uniqueEmail('other', c.domain))
    const one = (await setup(c)).handovers.find((h) => h.step === 'limits')!
    await w.t.admin`update setup_handovers set expires_at = ${new Date(w.clock.now - 1000)} where id = ${one.id}`
    await given(c, c.owner, 'limits', uniqueEmail('late', c.domain))
    expect(why(await extend(c, c.owner, one.id))).toEqual([409, 'conflict', 'too_many_colleagues'])
  })

  test('done: the step closes to them at once, and whoever handed it over hears it and reads the note', async () => {
    const c = await company()
    const [it, other] = [await app.signIn(uniqueEmail('it', c.domain)), await app.signIn(uniqueEmail('other', c.domain))]
    const { url, handover } = await given(c, c.admin, 'git', it.email)
    // not before they opened it, and nobody else
    expect((await finish(it, handover.id)).status).toBe(404)
    await open(it, url)
    expect([(await finish(other, handover.id)).status, (await finish(c.owner, handover.id)).status, await git(c, it)]).toEqual([404, 404, 200])
    expect((await finish(it, handover.id, 'x'.repeat(501))).status).toBe(400)
    // CTL-4: not from an address that the organisation did not list, and nobody else hears of a list
    await onlyFromOffice(w, c.org.id, 'on', [app])
    try {
      const away = (who: Person) => app.call(who, 'POST', `/api/v1/me/setup-handovers/${handover.id}/finish`, { note: null }, { 'x-test-ip': HOME })
      expect([(await away(it)).body.error.code, (await away(other)).body.error.code]).toEqual(['address_refused', 'not_found'])
    } finally {
      await onlyFromOffice(w, c.org.id, null, [app])
    }
    const done = await finish(it, handover.id, '  The staging host is still missing.  ')
    expect([done.status, done.text]).toEqual([204, ''])
    expect([await git(c, it), (await mine(it)).length, (await open(it, url)).status, (await finish(it, handover.id)).status]).toEqual([404, 0, 404, 404])
    expect((await setup(c)).handovers).toMatchObject([{ id: handover.id, note: 'The staging host is still missing.', finishedAt: expect.any(String) }])
    // the administrator who asked, not every administrator; what the colleague wrote stays on the page
    expect(await notices(c, 'setup.handover_finished')).toMatchObject([{ to: c.admin.userId, handoverId: handover.id, step: 'git', hasNote: true }])
    expect(await mails(c, c.admin.email)).toContain('setup.handover_finished')
    const log = await audits(c)
    expect(log.map((a) => [a.action, a.details])).toContainEqual(['setup.handover_finished', { step: 'git', with_note: true }])
    for (const place of [log, await notices(c, 'setup.handover_finished')]) expect(JSON.stringify(place)).not.toContain('staging host')
  })

  test('whoever handed it over may not decide about it any more: those who may hear it, for the company sign-in the owners', async () => {
    const c = await company()
    const it = await app.signIn(uniqueEmail('it', c.domain))
    const { url, handover } = await given(c, c.owner, 'sign_in', it.email)
    await open(it, url)
    const next = await app.signIn(uniqueEmail('next', c.domain))
    await addMember(w, c.org.id, next, 'owner')
    await w.t.admin`update memberships set role = 'editor' where org_id = ${c.org.id} and user_id = ${c.owner.userId}`
    expect((await finish(it, handover.id)).status).toBe(204)
    expect((await notices(c, 'setup.handover_finished')).map((n) => n.to)).toEqual([next.userId])
  })

  test('7 more days: a new link and a new email, and what they had open goes on, also after the end or an early "done"', async () => {
    const c = await company()
    const it = await app.signIn(uniqueEmail('it', c.domain))
    const { url, handover } = await given(c, c.owner, 'git', it.email)
    await open(it, url)
    w.clock.now += 60_000
    const more = await extend(c, c.admin, handover.id)
    expect([more.status, more.text]).toEqual([200, more.text])
    const again = CreatedSetupHandover.parse(more.body)
    expect(again.handover).toMatchObject({ id: handover.id, email: handover.email, acceptedAt: expect.any(String) })
    expect(Date.parse(again.handover.expiresAt)).toBe(w.clock.now + SETUP_HANDOVER_DAYS * DAY)
    expect([await git(c, it), (await open(it, url)).status, (await open(it, again.url)).status]).toEqual([200, 404, 200])
    expect(await mails(c, it.email)).toEqual(['setup.step_received', 'setup.step_received'])

    // over
    await w.t.admin`update setup_handovers set expires_at = now() - interval '1 hour' where id = ${handover.id}`
    expect(await git(c, it)).toBe(404)
    expect((await extend(c, c.owner, handover.id)).status).toBe(200)
    expect(await git(c, it)).toBe(200)
    // done too early
    await finish(it, handover.id, 'Ready.')
    expect(await git(c, it)).toBe(404)
    const back = CreatedSetupHandover.parse((await extend(c, c.owner, handover.id)).body).handover
    expect([await git(c, it), back.finishedAt, back.note]).toEqual([200, null, null])
    expect((await audits(c)).filter((a) => a.action === 'setup.handover_extended').map((a) => a.actor_id)).toEqual([c.admin.userId, c.owner.userId, c.owner.userId])

    // by nobody who may not do the step, in no other organisation, and not once it was taken back
    expect((await extend(c, c.editor, handover.id)).status).toBe(403)
    const elsewhere = await company()
    expect((await extend(elsewhere, elsewhere.owner, handover.id)).status).toBe(404)
    await app.call(c.owner, 'DELETE', `/api/v1/orgs/${c.org.id}/setup/handovers/${handover.id}`)
    expect((await extend(c, c.owner, handover.id)).status).toBe(404)
  })

  test('7 more days of the company sign-in take an owner and a recent sign-in, as handing it over does', async () => {
    const c = await company()
    const { handover } = await given(c, c.owner, 'sign_in', uniqueEmail('it', c.domain))
    expect((await extend(c, c.admin, handover.id)).status).toBe(403)
    w.clock.now += 6 * 60_000
    expect(why(await extend(c, c.owner, handover.id)).slice(0, 2)).toEqual([401, 'reauth_required'])
  })

  test('two days before the end both are told, once for each 7 days, and nobody about a step that is done', async () => {
    const c = await company()
    const it = await app.signIn(uniqueEmail('it', c.domain))
    const opened = await given(c, c.owner, 'git', it.email)
    await open(it, opened.url)
    const unopened = await given(c, c.admin, 'git', uniqueEmail('late', c.domain))
    const limits = await given(c, c.owner, 'limits', uniqueEmail('lee', c.domain))
    expect((await app.call(c.owner, 'PUT', `/api/v1/orgs/${c.org.id}/ai-policy`, await policyOf(c, c.owner))).status).toBe(200)
    const nobody = async () => ({ allow: false }) as never
    const notifier = createNotifier({ authorizer: { check: nobody, checkGuest: nobody }, encryptForOrg: async () => { throw new Error('nothing secret is sent') }, now: () => w.clock.now })
    const env = { ...guestExpiryEnv(w.deps), notifier, now: () => w.clock.now + 5.5 * DAY }
    const tell = (days: number) => w.t.db.withOrg(c.org.id, (tx) => tellBeforeHandoversEnd({ notifier }, tx, new Date(w.clock.now + days * DAY)), { name: 'handover-test' })

    expect(await tell(4)).toBe(0)
    // the job of every minute finds the organisation, and does it once
    expect(await expireGuests(env)).toMatchObject({ failed: 0, steps: expect.any(Number) })
    expect(await tell(5.6)).toBe(0)
    expect((await notices(c, 'setup.handover_ending')).sort((a, b) => Number('opened' in b && b.opened) - Number('opened' in a && a.opened))).toMatchObject([
      { to: c.owner.userId, handoverId: opened.handover.id, step: 'git', opened: true, expiresAt: opened.handover.expiresAt },
      { to: c.admin.userId, handoverId: unopened.handover.id, step: 'git', personName: null, opened: false, expiresAt: unopened.handover.expiresAt },
    ])
    expect(await mails(c, it.email)).toEqual(['setup.step_received', 'setup.step_ending'])
    expect(await mails(c, unopened.handover.email)).toEqual(['setup.step_received', 'setup.step_ending'])
    expect(await mails(c, limits.handover.email)).toEqual(['setup.step_received'])
    // 7 more days are told of again
    w.clock.now += 1000
    expect((await extend(c, c.owner, opened.handover.id)).status).toBe(200)
    expect([await tell(4), await tell(5.5)]).toEqual([0, 1])
    // done, there is nothing to tell
    w.clock.now += 1000
    await extend(c, c.owner, opened.handover.id)
    await finish(it, opened.handover.id)
    expect(await tell(5.5)).toBe(0)
  })
})
