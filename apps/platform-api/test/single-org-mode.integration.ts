/**
 * Single-organisation mode (CTL-10): an installation for one customer. With PLATFORM_SINGLE_ORG=1 no second
 * organisation and no personal space can be made (403 `single_org`), and a first sign-in makes an account only for
 * someone the organisation has invited; members with an account still sign in. With the setting off (the hosted
 * product) everything works exactly as before. Both apps run on the same database and clock, so one proves the other
 * is not changed. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { startFakeOidcServer } from '../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
import { authorize, callback, me, setCookies, startSignIn } from './helpers/sign-in.ts'
import { BASE, createOrg, orgsWorld, uniqueEmail, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

let w: OrgsWorld // the hosted product: PLATFORM_SINGLE_ORG off (the default)
let single: WorldApp // a one-customer installation: PLATFORM_SINGLE_ORG on, same database and clock
beforeAll(async () => {
  w = await orgsWorld()
  single = w.app({ config: { singleOrg: true } })
})
afterAll(async () => {
  await w?.close()
})

let n = 0
const aSlug = () => `sc-${++n}-${Date.now().toString(36)}`.replace(/[^a-z0-9-]/g, '-').slice(0, 40)

/** How many non-deleted organisations this person created. */
async function orgsCreatedBy(userId: string): Promise<number> {
  const rows = await w.t.admin<{ n: number }[]>`select count(*)::int as n from organizations where created_by = ${userId} and deleted_at is null`
  return rows[0]!.n
}

/** Run the browser sign-in flow on one app's fetch and return the final callback redirect and its cookies. */
async function signInOutcome(app: WorldApp, email: string): Promise<{ status: number; location: string; cookies: Record<string, string> }> {
  const started = await startSignIn(BASE, { loginHint: email }, { fetch: app.fetch })
  const callbackUrl = await authorize(started.authorizeUrl, BASE)
  const res = await callback(callbackUrl, started.binding, { fetch: app.fetch })
  return { status: res.status, location: res.headers.get('location') ?? '', cookies: setCookies(res) }
}

/** Invite an email into an organisation through the real API (as an admin or owner would). */
async function invite(who: Person, orgId: string, email: string, role = 'editor'): Promise<void> {
  const res = await w.call(who, 'POST', `/api/v1/orgs/${orgId}/invitations`, { email, role })
  expect([res.status, res.text]).toEqual([201, res.text])
}

describe('single-organisation mode: no second organisation', () => {
  test('a signed-in person cannot create another organisation (403 single_org), whatever the body, and none is written', async () => {
    const person = await w.signIn(uniqueEmail('owner'))
    const before = await orgsCreatedBy(person.userId)

    const ok = await single.call(person, 'POST', '/api/v1/orgs', { name: 'Second Co', slug: aSlug() })
    expect([ok.status, ok.body.error?.code]).toEqual([403, 'single_org'])

    // A malformed body is still refused (the route validates it first, so this is validation_failed), and either way
    // no organisation is created.
    const empty = await single.call(person, 'POST', '/api/v1/orgs', {})
    expect([empty.status, empty.body.error?.code]).toEqual([400, 'validation_failed'])

    expect(await orgsCreatedBy(person.userId)).toBe(before)
  })

  test('two create requests at once are both refused and create nothing', async () => {
    const person = await w.signIn(uniqueEmail('owner'))
    const before = await orgsCreatedBy(person.userId)
    const [a, b] = await Promise.all([single.call(person, 'POST', '/api/v1/orgs', { name: 'A', slug: aSlug() }), single.call(person, 'POST', '/api/v1/orgs', { name: 'B', slug: aSlug() })])
    expect([a.status, a.body.error?.code]).toEqual([403, 'single_org'])
    expect([b.status, b.body.error?.code]).toEqual([403, 'single_org'])
    expect(await orgsCreatedBy(person.userId)).toBe(before)
  })

  test('a signed-out request is unauthenticated, not single_org: the guard never answers before sign-in', async () => {
    const res = await single.call(null, 'POST', '/api/v1/orgs', { name: 'X', slug: aSlug() })
    expect([res.status, res.body.error?.code]).toEqual([401, 'unauthenticated'])
  })
})

describe('single-organisation mode: no personal space', () => {
  test('the web app hears it before it offers either: no space can be started, and the person stands in such an installation', async () => {
    const person = await w.signIn(uniqueEmail('offer'))
    const said = async (app: WorldApp) => [(await app.call(person, 'GET', '/api/v1/me/company')).body.mayStart, (await app.call(person, 'GET', '/api/v1/me')).body.isSingleOrg]
    expect([await said(single), await said(w.app())]).toEqual([[false, true], [true, undefined]])
  })

  test('a signed-in person cannot make a personal space (403 single_org)', async () => {
    const person = await w.signIn(uniqueEmail('member'))
    const res = await single.call(person, 'POST', '/api/v1/me/personal-space', undefined)
    expect([res.status, res.body.error?.code]).toEqual([403, 'single_org'])
  })
})

describe('single-organisation mode: a first sign-in needs an invitation', () => {
  test('an uninvited new email is refused at sign-in (signup_closed) and no account is made', async () => {
    const email = uniqueEmail('stranger')
    const out = await signInOutcome(single, email)
    expect(out.location).toContain('/sign-in?error=signup_closed')
    const rows = await w.t.admin<{ n: number }[]>`select count(*)::int as n from users where lower(primary_email::text) = ${email.toLowerCase()}`
    expect(rows[0]!.n).toBe(0)
  })

  test('an email invited into the organisation signs in and the account is made', async () => {
    const owner = await w.signIn(uniqueEmail('owner'))
    const org = await createOrg(w, owner, `Customer ${n}`, aSlug())
    const invited = uniqueEmail('newhire')
    await invite(owner, org.id, invited)

    const out = await signInOutcome(single, invited)
    expect(out.location).not.toContain('error=')
    // A session cookie means the account was made and the person is signed in.
    expect(Object.keys(out.cookies).some((name) => name.includes('session') && out.cookies[name])).toBe(true)
  })

  test('a person who already has an account still signs in, invited or not', async () => {
    const existing = await w.signIn(uniqueEmail('veteran')) // account made on the hosted app (shared database)
    const out = await signInOutcome(single, existing.email)
    expect(out.location).not.toContain('error=')
    expect(Object.keys(out.cookies).some((name) => name.includes('session') && out.cookies[name])).toBe(true)
  })
})

describe('single-organisation mode: the company takes another sign-in service', () => {
  test('whoever was here through the one of before is the same person, with their organisation, and nobody else gets in by an address', async () => {
    const identity = w.app().config.identity
    const before = w.app({ config: { singleOrg: true, identity: { ...identity, ownSignIn: { issuer: identity.issuer, clientId: identity.clientId! } } } })
    const [lena, max] = [uniqueEmail('lena'), uniqueEmail('max')]
    const next = await startFakeOidcServer({ clientId: identity.clientId!, clientSecret: identity.clientSecret!, users: [{ email: lena, sub: '4711' }], license: null, now: () => w.clock.now })
    try {
      const now = w.app({ config: { singleOrg: true, identity: { ...identity, issuer: next.issuer, ownSignIn: { issuer: next.issuer, clientId: identity.clientId! } } } })
      const owner = await w.signIn(uniqueEmail('owner'))
      const org = await createOrg(w.app(), owner, 'Acme', aSlug())
      await invite(owner, org.id, lena)
      const first = await signInOutcome(before, lena)
      const [row] = await w.t.admin`select id from users where primary_email = ${lena}`
      await w.t.admin`insert into memberships (org_id, user_id, role) values (${org.id}, ${row.id}, 'editor')`

      const second = await signInOutcome(now, lena)
      expect([first.location, second.location].map((to) => to.includes('error='))).toEqual([false, false])
      const seen = await me(BASE, Object.entries(second.cookies).map(([name, value]) => `${name}=${value}`).join('; '), { fetch: now.fetch })
      expect(seen.body).toMatchObject({ user: { id: row.id, email: lena }, memberships: [{ orgId: org.id, role: 'editor' }] })
      // somebody whom nobody has invited is refused as before
      expect((await signInOutcome(now, max)).location).toContain('error=signup_closed')
    } finally {
      await next.close()
    }
  })
})

describe('with the setting off (the hosted product) nothing is changed', () => {
  test('a person creates an organisation and a personal space as before', async () => {
    const owner = await w.signIn(uniqueEmail('owner'))
    const org = await createOrg(w, owner, `Hosted ${n}`, aSlug()) // 201 or it throws
    expect(org.id).toBeTruthy()

    const space = await w.call(owner, 'POST', '/api/v1/me/personal-space', undefined)
    expect(space.status).toBeLessThan(400)
    expect(space.body.org?.id).toBeTruthy()
  })

  test('a brand-new email signs up as before', async () => {
    const out = await signInOutcome(w, uniqueEmail('fresh'))
    expect(out.location).not.toContain('error=')
    expect(Object.keys(out.cookies).some((name) => name.includes('session') && out.cookies[name])).toBe(true)
  })
})
