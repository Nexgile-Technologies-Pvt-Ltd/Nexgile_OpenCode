/**
 * A step of the setup handed over to a colleague (docs/cloud/setup.md) on PostgreSQL: who may hand which step over, the
 * link and its email, what the colleague may do with it and what not, and how it ends (7 days, taken back, handed to
 * somebody else). Which routes a step opens at all is in handover-routes.integration.ts. Run by `bun run test:platform handovers`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AiPolicyAnswer, CreatedSetupHandover, MySetupHandovers, OrgSetupResponse, SETUP_HANDOVER_DAYS, type SetupHandoverStepName } from '@nexgile/platform-client'
import { startFakeOidcServer, type FakeOidcServer } from '../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import type { DomainTxtResolver } from '../src/modules/sso/dns.ts'
import { createSsoMetrics } from '../src/modules/sso/metrics.ts'
import { PlansFile } from '../src/modules/usage/limits.ts'
import { assignPlan, upsertPlans } from '../src/modules/usage/plans.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import devPlans from './fixtures/plans/dev-plans.json'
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
    await given(c, c.admin, 'git', uniqueEmail('other', c.domain))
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

  test('handed to somebody else, the first has it no more', async () => {
    const c = await company()
    const [first, second] = [await app.signIn(uniqueEmail('first', c.domain)), await app.signIn(uniqueEmail('second', c.domain))]
    await open(first, (await given(c, c.owner, 'git', first.email)).url)
    const { url, handover } = await given(c, c.admin, 'git', second.email)
    expect((await setup(c)).handovers).toEqual([{ ...handover, acceptedAt: null }])
    expect((await app.call(first, 'GET', `/api/v1/orgs/${c.org.id}/git/installations`)).status).toBe(404)
    await open(second, url)
    expect((await app.call(second, 'GET', `/api/v1/orgs/${c.org.id}/git/installations`)).status).toBe(200)
    expect((await setup(c)).handovers[0]?.acceptedAt).not.toBeNull()
  })

  test('two at once leave one', async () => {
    const c = await company()
    const made = await Promise.all(['a', 'b', 'c'].map((name) => give(c, c.owner, 'limits', uniqueEmail(name, c.domain))))
    expect(made.map((r) => r.status)).toEqual([201, 201, 201])
    expect((await setup(c)).handovers).toHaveLength(1)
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
    expect([await list(), (await mine(it)).length, (await setup(c)).handovers.length]).toEqual([404, 0, 0])
  })
})
