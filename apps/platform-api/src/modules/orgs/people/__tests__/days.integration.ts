/**
 * SEE-5 on PostgreSQL: on which day a member signed in last and was here last, for each way to come in, and that nothing is written when nobody shall see it. Each
 * sign-in goes through the routes that a browser uses. Run by `bun run test:platform orgs/people`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { startFakeOidcServer, type FakeOidcServer } from '../../../../../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
import devPlans from '../../../../../test/fixtures/plans/dev-plans.json'
import { mintToken } from '../../../../../test/helpers/api-tokens.ts'
import { issueTestGrant } from '../../../../../test/helpers/oauth.ts'
import { guardedValue } from '../../../../../test/helpers/secret-guard.ts'
import { authorize, callback, cookieHeader, me, setCookies, startSignIn } from '../../../../../test/helpers/sign-in.ts'
import { addMember, BASE, uniqueEmail, type Person } from '../../../../../test/helpers/two-orgs.ts'
import { PlansFile } from '../../../usage/limits.ts'
import { assignPlan, upsertPlans } from '../../../usage/plans.ts'
import { memberDays } from '../days.ts'
import { DAY, peopleWorld, type PeopleWorld } from './people-world.ts'

setDefaultTimeout(60_000)
let s: PeopleWorld
let olivia: Person, adam: Person
const NOTHING = { signed_in_on: null, signed_in_by: null, used_on: null, token_used_on: null }
const today = () => s.day()

beforeAll(async () => {
  s = await peopleWorld('days')
  ;({ owner: olivia, admin: adam } = s.c.members.A)
}, 180_000)
beforeEach(async () => {
  s.later()
  const { admin } = s.w.t
  await admin`update organizations set settings = settings - 'studio' - 'timeZone', member_days_since = null`
  await admin`update memberships set signed_in_on = null, signed_in_by = null, used_on = null, token_used_on = null`
})
afterAll(async () => { await s?.close() }, 60_000)

/** Somebody new, who is a member and was not here yet. `domain`: of their address. */
async function newcomer(name: string, domain?: string): Promise<Person> {
  const person = await s.app.signIn(uniqueEmail(name, domain))
  await addMember(s.w, s.A, person, 'editor')
  return person
}
async function byEmail(email: string): Promise<Person> {
  const headers = { 'content-type': 'application/json', origin: new URL(BASE).origin }
  const started = await s.app.fetch(`${BASE}/api/v1/auth/email/start`, { method: 'POST', headers, body: JSON.stringify({ email }) })
  expect(started.status).toBe(200)
  const code = /#code=([0-9]{8})\b/.exec(s.mail.to(email).at(-1)!.text)![1]!
  const binding = Object.fromEntries(Object.entries(setCookies(started)).filter(([name]) => name.endsWith('nexgile_signin')))
  const done = await s.app.fetch(`${BASE}/api/v1/auth/email/verify`, { method: 'POST', headers: { ...headers, cookie: cookieHeader(binding) }, body: JSON.stringify({ code }) })
  return personOf(done, email)
}
async function personOf(res: Response, email: string): Promise<Person> {
  const [name, token] = Object.entries(setCookies(res)).find(([one, value]) => one.endsWith('nexgile_session') && value !== '')!
  const cookie = `${name}=${token}`
  const { body } = await me(BASE, cookie, { fetch: s.app.fetch })
  return { cookie, token, csrfToken: body.csrfToken, userId: body.user.id, sessionId: body.session.id, email } as Person
}
/** They open a page of the organisation. */
const open = async (person: Person): Promise<void> => { expect((await s.ask(person, 'GET', '/members')).status).toBe(200) }

describe('each way to sign in', () => {
  // first, while the made-up time is still about now: what the company's sign-in answers is held against the clock of the machine
  describe('with the sign-in of the company', () => {
    let idp: FakeOidcServer
    afterAll(async () => { await idp?.close() })
    test('the sign-in of the organisation counts, and the way says so', async () => {
      const secret = guardedValue()
      idp = await startFakeOidcServer({ clientId: 'acme-days', clientSecret: secret, users: [], license: null, now: () => s.w.clock.now })
      // it signs by the clock of the machine, and the service here looks at the one of the tests
      const seconds = () => Math.floor(s.w.clock.now / 1000)
      idp.tamperIdTokens((claims) => ({ ...claims, iat: seconds(), exp: seconds() + 3600 }))
      const domain = `days-${Date.now().toString(36)}.test`
      const mia = await newcomer('mia', domain)
      const at = new Date(s.w.clock.now)
      await s.w.t.admin`insert into org_domains (id, org_id, domain, state, token_hash, token_enc, verified_at, created_by) values (${Bun.randomUUIDv7()}, ${s.A}, ${domain}, 'verified', sha256('made up'::bytea), 'made up'::bytea, ${at}, ${adam.userId})`
      await upsertPlans(s.w.t.db, PlansFile.parse(devPlans))
      await assignPlan({ db: s.w.t.db, auditSink: s.app.deps.auditSink }, { org: s.A, planId: 'sso-test', overrides: {}, operator: 'days-test' })
      const base = `/sso/providers`
      // this needs a sign-in of the last minutes
      const olivia = await s.app.signIn(s.c.members.A.owner.email)
      const made = await s.ask(olivia, 'POST', base, { kind: 'oidc', displayName: 'Acme sign-in', oidcIssuer: idp.issuer, oidcClientId: idp.clientId, oidcClientSecret: secret, attributeMap: { email: 'email', name: 'name' } })
      expect([made.status, made.text]).toEqual([201, made.text])
      const tried = await s.ask(olivia, 'POST', `${base}/${made.body.id}/test`)
      const binding = Object.fromEntries(Object.entries(setCookies({ headers: tried.headers } as Response)).filter(([name]) => name.endsWith('nexgile_signin')))
      const back = await callback(await authorize(tried.body.url, BASE), binding, { fetch: s.app.fetch })
      expect(back.headers.get('location')).toEndWith('?test=succeeded')
      const active = await s.ask(olivia, 'POST', `${base}/${made.body.id}/activate`)
      expect([active.status, active.body.state]).toEqual([200, active.body.state ?? active.text])
      const started = await startSignIn(BASE, { loginHint: mia.email, returnTo: '/' }, { fetch: s.app.fetch })
      const again = await personOf(await callback(await authorize(started.authorizeUrl, BASE), started.binding, { fetch: s.app.fetch }), mia.email)
      await open(again)
      expect(await s.days(again)).toMatchObject({ signed_in_on: today(), signed_in_by: 'single_sign_on', used_on: today() })
    })
  })

  test('with the account: the day of the sign-in, and the day on which they were here, which goes on', async () => {
    const mia = await newcomer('mia')
    expect(await s.days(mia)).toEqual(NOTHING)
    const signedIn = today()
    await open(mia)
    expect(await s.days(mia)).toEqual({ signed_in_on: signedIn, signed_in_by: 'account', used_on: signedIn, token_used_on: null })
    s.later(3 * DAY)
    await open(mia)
    expect(await s.days(mia)).toEqual({ signed_in_on: signedIn, signed_in_by: 'account', used_on: today(), token_used_on: null })
  })

  test('with a code by email, on the same day as with the account: the last one stands, whichever of the two browsers asks later', async () => {
    const mia = await newcomer('mia')
    await open(mia)
    s.later()
    const again = await byEmail(mia.email)
    expect(again.userId).toBe(mia.userId)
    await open(again)
    expect(await s.days(mia)).toMatchObject({ signed_in_on: today(), signed_in_by: 'email_code' })
    s.later()
    await open(mia)
    expect(await s.days(mia)).toMatchObject({ signed_in_on: today(), signed_in_by: 'email_code' })
  })

  test('only with a token: the day of the token, and no sign-in', async () => {
    const mia = await newcomer('mia')
    const token = await mintToken(s.w, s.A, mia, ['org:read'])
    s.later(2 * DAY)
    expect((await s.ask(null, 'GET', '/members', undefined, token.headers)).status).toBe(200)
    expect(await s.days(mia)).toEqual({ ...NOTHING, token_used_on: today() })
    const [line] = (await s.list({ q: mia.email })).items
    expect(line!.signedIn).toEqual({ state: 'on', on: today(), by: 'token' })
    expect(line!.activeOn).toBe(today())
  })

  test('with an app that they let in: the day on which they let it in, until they sign in here themselves', async () => {
    const mia = await newcomer('mia')
    const letIn = today()
    const app = await issueTestGrant({ db: s.w.t.db, userId: mia.userId, scopes: ['workspaces:connect'], resources: ['/api'], now: new Date(s.w.clock.now) })
    s.later(20 * 60_000)
    expect((await s.ask(null, 'GET', '/workspaces', undefined, { authorization: `Bearer ${app.accessToken}` })).status).toBe(200)
    expect(await s.days(mia)).toEqual({ signed_in_on: letIn, signed_in_by: 'app', used_on: today(), token_used_on: null })
    s.later()
    await open(mia)
    expect(await s.days(mia)).toMatchObject({ signed_in_by: 'account' })
  })
})

describe('what is nobody\'s visit', () => {
  test('a service token is nobody, whoever made it', async () => {
    const mia = await newcomer('mia')
    const token = await mintToken(s.w, s.A, mia, ['org:read'], { service: 'viewer' as never })
    await s.ask(null, 'GET', '/members', undefined, token.headers)
    expect(await s.days(mia)).toEqual(NOTHING)
  })

  test('what the service does for somebody is no visit', async () => {
    const mia = await newcomer('mia')
    const done = await s.app.deps.authorizer.inOrg({ kind: 'user', userId: mia.userId, sessionId: crypto.randomUUID() }, 'member.list', { orgId: s.A }, async () => 'done')
    expect(done).toEqual({ allowed: true, value: 'done' })
    expect(await s.days(mia)).toEqual(NOTHING)
  })

  test('somebody of two organisations is only here where they are: neither learns anything of the other', async () => {
    const mia = await newcomer('mia')
    await addMember(s.w, s.B, mia, 'viewer')
    await open(mia)
    expect(await s.days(mia, s.B)).toEqual(NOTHING)
    expect(await s.since(s.B)).toBeNull()
    // Grace asks for the first time: the days begin there, and still nobody says that Mia is somewhere else
    s.w.clock.now += 1_000
    const seen = await s.app.call(s.c.members.B.owner, 'GET', `/api/v1/orgs/${s.B}/people?q=${encodeURIComponent(mia.email)}`)
    await s.app.deps.memberDays.settled()
    expect(seen.body.items.map(({ signedIn, activeOn }: any) => [signedIn, activeOn])).toEqual([[{ state: 'unknown' }, null]])
    expect(seen.text).not.toContain(s.A)
  })
})

test('a day is a day where the organisation is', async () => {
  await s.w.t.admin`update organizations set settings = jsonb_set(settings, '{timeZone}', '"Pacific/Kiritimati"') where id = ${s.A}`
  const mia = await newcomer('mia')
  await open(mia)
  const there = new Date(s.w.clock.now + 14 * 3_600_000).toISOString().slice(0, 10)
  expect(await s.days(mia)).toMatchObject({ signed_in_on: there, used_on: there })
})

test('ten requests at once, and one after the other, are written once', async () => {
  const mia = await newcomer('mia')
  await Promise.all(Array.from({ length: 10 }, () => open(mia)))
  const written = async (): Promise<string> => ((await s.w.t.admin`select xmin::text as id from memberships where org_id = ${s.A} and user_id = ${mia.userId}`) as [{ id: string }])[0].id
  const was = await written()
  await open(mia)
  s.later()
  await open(mia)
  expect(await written()).toBe(was)
})

test('the first day brings along what the audit log and the tokens say of the days before, and nothing about a sign-in', async () => {
  const [mia, theo, nobody] = [await newcomer('mia'), await newcomer('theo'), await newcomer('nobody')]
  await s.w.t.admin`
    insert into audit_day_actors (org_id, day, actor_type, actor_id, action, target_type, outcome, events)
    values (${s.A}, ${s.day(-40)}, 'user', ${mia.userId}, 'org.updated', 'organization', 'success', 1), (${s.A}, ${s.day(-90)}, 'user', ${mia.userId}, 'org.updated', 'organization', 'success', 2)`
  const token = await mintToken(s.w, s.A, theo, ['org:read'])
  await s.w.t.admin`update api_tokens set last_used_at = ${new Date(s.w.clock.now - 5 * DAY)} where id = ${token.id}`
  await open(olivia)
  expect(await s.since()).toBe(today())
  expect(await s.days(mia)).toEqual({ ...NOTHING, used_on: s.day(-40) })
  expect(await s.days(theo)).toEqual({ ...NOTHING, token_used_on: s.day(-5) })
  const states = Object.fromEntries((await s.list()).items.map(({ id, signedIn }) => [id, signedIn!.state]))
  expect([states[mia.userId], states[theo.userId], states[nobody.userId]]).toEqual(['unknown', 'on', 'unknown'])
})

describe('nobody shall see what single people do', () => {
  test('what was written goes, nothing more is written, and it begins again when it is switched on', async () => {
    const mia = await newcomer('mia')
    await open(mia)
    expect((await s.days(mia)).used_on).toBe(today())
    expect((await s.ask(olivia, 'PUT', '/people/shown', { shown: false })).body).toEqual({ shown: false })
    expect(await s.days(mia)).toEqual(NOTHING)
    expect(await s.since()).toBeNull()
    s.later()
    for (const who of [mia, olivia, adam]) await open(who)
    expect(await s.w.t.admin`select 1 from memberships where org_id = ${s.A} and (signed_in_on is not null or signed_in_by is not null or used_on is not null or token_used_on is not null)`).toHaveLength(0)
    expect(await s.since()).toBeNull()
    await s.ask(olivia, 'PUT', '/people/shown', { shown: true })
    s.later()
    await open(mia)
    expect(await s.days(mia)).toMatchObject({ signed_in_on: today(), used_on: today() })
    expect(await s.since()).toBe(today())
  })

  test('with the switch of these parts off nothing is written', async () => {
    const mia = await newcomer('mia')
    const isEnabled = s.app.deps.flags.isEnabled.bind(s.app.deps.flags)
    s.app.deps.flags.isEnabled = ((key: string, who: never) => key !== 'studio.gaps.org' && isEnabled(key as never, who)) as never
    try {
      await open(mia)
      expect(await s.days(mia)).toEqual(NOTHING)
      expect(await s.since()).toBeNull()
    } finally {
      s.app.deps.flags.isEnabled = isEnabled as never
    }
  })

  test('somebody who changes the organisation or the person is not waited for, and it is written with one of the next requests', async () => {
    const mia = await newcomer('mia')
    await s.w.t.admin.begin(async (tx) => {
      await tx`select 1 from memberships where org_id = ${s.A} and user_id = ${mia.userId} for update`
      await open(mia)
      expect(await s.days(mia)).toEqual(NOTHING)
    })
    await open(mia)
    expect((await s.days(mia)).used_on).toBe(today())
  })
})

test('who signs in nowhere has never been here', async () => {
  const id = Bun.randomUUIDv7()
  await s.w.t.admin`insert into users (id, primary_email, display_name) values (${id}, ${uniqueEmail('ready')}, 'Ready Made')`
  await s.w.t.admin`insert into memberships (org_id, user_id, role) values (${s.A}, ${id}, 'viewer')`
  const { items: [line] } = await s.list({ q: 'Ready Made' })
  expect([line!.signedIn, line!.activeOn]).toEqual([{ state: 'never' }, null])
})

// last, because it needs two days, after which the sign-ins of the others are over
test('their own sign-in says more than an app: the one of before stands, and an app that they let in later changes nothing about it', async () => {
  const mia = await newcomer('mia')
  const signedIn = today()
  const use = async () => {
    const app = await issueTestGrant({ db: s.w.t.db, userId: mia.userId, scopes: ['workspaces:connect'], resources: ['/api'], now: new Date(s.w.clock.now) })
    expect((await s.ask(null, 'GET', '/workspaces', undefined, { authorization: `Bearer ${app.accessToken}` })).status).toBe(200)
  }
  s.later(DAY)
  await use()
  expect(await s.days(mia)).toMatchObject({ signed_in_on: today(), signed_in_by: 'app' })
  await open(mia)
  expect(await s.days(mia)).toMatchObject({ signed_in_on: signedIn, signed_in_by: 'account', used_on: today() })
  s.later(DAY)
  await use()
  expect(await s.days(mia)).toMatchObject({ signed_in_on: signedIn, signed_in_by: 'account', used_on: today() })
})

test('ten requests at once ask the database once; after ten minutes, and when it could not be written, it is asked again', async () => {
  let [asked, now, fails] = [0, 0, false]
  const db = { withOrg: async () => { asked += 1; if (fails) throw new Error('away'); return true } }
  const days = memberDays({ db: db as never, now: () => now, logger: { warn: () => {} } as never, isOn: () => true })
  const token = { kind: 'api_token', tokenKind: 'personal', tokenId: 'one' } as never
  const see = async (times: number): Promise<number> => {
    for (let i = 0; i < times; i++) days.see(token, 'org', 'mia')
    await days.settled()
    return asked
  }
  expect([await see(10), await see(5)]).toEqual([1, 1])
  now += 10 * 60_000
  fails = true
  expect([await see(5), await see(1)]).toEqual([2, 3])
  fails = false
  expect([await see(1), await see(5)]).toEqual([4, 4])
})
