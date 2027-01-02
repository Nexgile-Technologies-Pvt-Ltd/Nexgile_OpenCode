/**
 * Signing in, with the development sign-in as the company's service, behind a reverse proxy with another host and a path in front. A test
 * browser goes the whole way: Runtime, sign-in service, back, and the page that was wanted.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { exportJWK, generateKeyPair, SignJWT, UnsecuredJWT } from 'jose'
import { deactivatePerson, findPeople, getPersonInArea, giveRole, listAreaEvents, listAreaPeople, listRoleTimes, takeRole } from '@nexgile/agent-runtime/store'
import { gate, ManualClock, until } from '@nexgile/agent-runtime/testing'
import { startFakeSignIn, type FakeSignIn } from '../../../../infra/dev/fake-sign-in.ts'
import { keysPart } from '../keys-part.ts'
import type { Part } from '../parts.ts'
import type { PartsBase, Program } from '../program.ts'
import { giveSettingsRoles } from '../sign-in/roles.ts'
import type { Fetch } from '../sign-in/service.ts'
import { TestBrowser, type Visit } from './browser.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

let service: FakeSignIn
let proxy: ReturnType<typeof Bun.serve>
let t: TestInstallation
let program: Program
let address: string
/** Where the proxy sends requests, and whether it cuts its own path off. */
let behind: { url: string; cuts: boolean }
let clock: ManualClock

/** What the service says about people, and how it fails. */
let groups: Record<string, string[]>
let claims: Record<string, unknown>
let broken: ((address: string, init?: RequestInit) => Promise<Response> | null) | null

const askService: Fetch = (address, init) => broken?.(address, init) ?? fetch(address, init)
const down = () => Promise.reject(new Error('connection refused'))

beforeAll(async () => {
  service = await startFakeSignIn({ clientId: 'agents', clientSecret: 'hidden-word', license: null, users: [{ email: 'lea@acme.test', name: 'Lea Lead' }] })
  proxy = Bun.serve({
    port: 0,
    hostname: 'localhost',
    async fetch(request) {
      const url = new URL(request.url)
      if (!url.pathname.startsWith('/tools/agents')) return new Response('another tool of the company', { status: 418 })
      const path = behind.cuts ? url.pathname.slice('/tools/agents'.length) || '/' : url.pathname
      const headers = new Headers(request.headers)
      headers.set('host', 'inside.example')
      return fetch(`${behind.url}${path}${url.search}`, { method: request.method, headers, body: await request.arrayBuffer().then((body) => (body.byteLength ? body : undefined)), redirect: 'manual', decompress: false })
    },
  })
  address = `http://localhost:${proxy.port}/tools/agents`
  t = await createInstallation((text) => text.replace('https://tools.example.com/agents', address).replace('https://sign-in.example.com', service.issuer).replace('administrator: { people: [owner@acme.test] }', 'administrator: { people: [Owner@acme.test] }'))
  clock = new ManualClock(new Date())
  program = await start()
})
afterAll(async () => {
  await t.drop()
  await proxy.stop(true)
  await service.close()
})
beforeEach(() => {
  groups = { 'lea@acme.test': ['finance-leads', 'everybody'], 'max@acme.test': ['sales-admins'] }
  claims = {}
  broken = null
  behind = { url: program.url, cuts: false }
  service.setDeny(false)
  // the tokens are as old as the clock of the program says
  service.tamperIdTokens((made) => {
    const iat = Math.floor(clock.now().getTime() / 1000)
    return { ...made, iat, exp: iat + 300, groups: groups[String(made.email)] ?? [], ...claims }
  })
})

/** Without the engine and the inbox: a process can have one engine only, and nothing else here waits for the clock. */
const start = (settings = t.settings(), parts: (base: PartsBase) => Part[] = () => []) => t.start({ clock, fetch: askService, parts }, settings)

/** A browser for which it is as late as for the program. */
const newBrowser = (headers: Record<string, string> = {}) => new TestBrowser(headers, () => clock.now().getTime())
/** Signs in as `email`: at the page of the service, the person picks who they are. */
async function signIn(browser: TestBrowser, email: string, to = ''): Promise<Visit> {
  const picked = (url: string) => url.startsWith(`${service.issuer}/authorize`)
  const { url } = await browser.open(`${address}/sign-in${to && `?to=${encodeURIComponent(to)}`}`, picked)
  if (!picked(url)) return browser.open(url)
  return browser.open(`${url}&login_hint=${encodeURIComponent(email)}`)
}
const me = async (browser: TestBrowser): Promise<{ status: number; name?: string; email?: string | null; roles: Record<string, string[]> }> => {
  const response = await browser.send(`${address}/api/v1/me`)
  const body = (await response.json()) as { name?: string; email?: string | null; areas?: Array<{ id: string; roles: string[] }> }
  return { status: response.status, name: body.name, email: body.email, roles: Object.fromEntries((body.areas ?? []).map((a) => [a.id, a.roles])) }
}
const sessions = async (): Promise<number> => (await t.owner`select count(*)::int as n from sign_ins where ended_at is null and ends_at > ${clock.now()}`)[0].n
/** Time goes by, half a minute at a time, and the programs do what they do in it: each asks for the sessions that are due, and waits again. */
async function pass(ms: number, programs = 1): Promise<void> {
  // for the sessions, and for the indexes of the search
  const wait = () => until('the programs wait again', () => clock.open >= programs * 2)
  await wait()
  for (let left = ms; left > 0; left -= 30_000) {
    await clock.advance(Math.min(left, 30_000))
    await wait()
  }
}

/** What a browser says when somebody opens a page. */
const HTML = { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' }
/** Where the link of a small page leads. */
const linkOf = (visit: Visit): string => new URL(/<a href="([^"]+)"/.exec(visit.text)![1]!.replaceAll('&#38;', '&'), address).href

describe('the way in', () => {
  test('behind a proxy with another host and a path: from the wanted page to it, with the name and the roles of the groups', async () => {
    for (const cuts of [false, true]) {
      behind.cuts = cuts
      const browser = newBrowser()
      expect(await me(browser)).toMatchObject({ status: 401 })
      const { url, way } = await signIn(browser, 'lea@acme.test', '/areas/finance?tab=runs#7')
      expect(url).toBe(`${address}/areas/finance?tab=runs#7`)
      expect(way.map((step) => new URL(step).origin + new URL(step).pathname)).toEqual([`${service.issuer}/authorize`, `${address}/sign-in/callback`, `${address}/areas/finance`])
      expect(await me(browser)).toEqual({ status: 200, name: 'Lea Lead', email: 'lea@acme.test', roles: { finance: ['approver', 'finance-lead'] } })
      // the proxy's other tools do not get the session
      expect(browser.cookiesFor(`http://localhost:${proxy.port}/other`)).toBe('')
      expect(browser.cookiesFor(`http://localhost:${proxy.port}/tools/agents-2`)).toBe('')
    }
  })

  test('the request to the service has PKCE, a state and a nonce that nobody can guess, and its own address to come back to', async () => {
    const asked = service.authorizeRequests.length
    await signIn(newBrowser(), 'lea@acme.test')
    await signIn(newBrowser(), 'lea@acme.test')
    const [first, second] = service.authorizeRequests.slice(asked) as [URLSearchParams, URLSearchParams]
    expect(Object.fromEntries(first)).toMatchObject({ response_type: 'code', client_id: 'agents', redirect_uri: `${address}/sign-in/callback`, scope: 'openid profile email offline_access', code_challenge_method: 'S256' })
    for (const name of ['state', 'nonce', 'code_challenge']) {
      expect(first.get(name)).toMatch(/^[A-Za-z0-9_-]{43}$/)
      expect(first.get(name)).not.toBe(second.get(name))
    }
  })

  test('a person with an address of the settings has its role, in any case of the letters, and only when the service says that it is verified', async () => {
    const owner = newBrowser()
    await signIn(owner, 'OWNER@acme.test')
    expect((await me(owner)).roles).toEqual({ finance: ['administrator'] })
    claims = { email_verified: false, sub: 'somebody-else' }
    const other = newBrowser()
    await signIn(other, 'OWNER@acme.test')
    expect(await me(other)).toMatchObject({ status: 200, email: null, roles: {} })
  })

  test('a new colleague with the address of somebody who has left does not get the roles that the settings give to it', async () => {
    const as = async (sub: string) => {
      claims = { sub, email: 'owner@acme.test' }
      const browser = newBrowser()
      await signIn(browser, 'OWNER@acme.test')
      return { browser, ...(await me(browser)) }
    }
    const before = await as('owner-before')
    expect(before.roles).toEqual({ finance: ['administrator'] })
    const [{ id }] = await t.owner`select id from people where subject = 'owner-before'`
    await t.owner`update people set deactivated_at = ${clock.now()}, closed_by_service = true where id = ${id}`
    try {
      await pass(MINUTE)
      const after = await as('owner-after')
      expect(after).toMatchObject({ status: 200, email: 'owner@acme.test', roles: {} })
      expect(t.lines.filter(({ event }) => event === 'address_of_who_left')).toEqual([expect.objectContaining({ area: 'finance', role: 'administrator', before: id })])
      // nor while they are signed in
      await pass(15 * MINUTE)
      expect((await me(after.browser)).roles).toEqual({})
      // the one before comes back: the address was theirs in the settings, and is
      expect((await as('owner-before')).roles).toEqual({ finance: ['administrator'] })
    } finally {
      await t.owner`update people set deactivated_at = null, closed_by_service = false where id = ${id}`
    }
  })

  test('signing in again makes no second person, ends the old session of the browser, and takes the new name', async () => {
    const browser = newBrowser()
    await signIn(browser, 'max@acme.test')
    const before = browser.cookiesFor(`${address}/`)
    const [{ people, open }] = await t.owner`select (select count(*)::int from people) as people, ${await sessions()}::int as open`
    claims = { name: 'Max Müller 最大' }
    await signIn(browser, 'max@acme.test')
    expect(await me(browser)).toMatchObject({ name: 'Max Müller 最大', roles: { sales: ['administrator'] } })
    expect((await t.owner`select count(*)::int as n from people`)[0].n).toBe(people)
    expect(await sessions()).toBe(open)
    expect((await fetch(`${address}/api/v1/me`, { headers: { cookie: before } })).status).toBe(401)
  })

  test('two tabs can sign in at the same time', async () => {
    const browser = newBrowser()
    const wait = (url: string) => url.startsWith(service.issuer)
    const [one, two] = [await browser.open(`${address}/sign-in?to=/one`, wait), await browser.open(`${address}/sign-in?to=/two`, wait)]
    expect((await browser.open(`${two.url}&login_hint=lea@acme.test`)).url).toBe(`${address}/two`)
    expect((await browser.open(`${one.url}&login_hint=lea@acme.test`)).url).toBe(`${address}/one`)
    expect((await me(browser)).status).toBe(200)
  })

  test('a browser that begins again and again keeps few cookies, and its last attempt works', async () => {
    const browser = newBrowser()
    const wait = (url: string) => url.startsWith(service.issuer)
    for (let n = 0; n < 23; n++) await browser.open(`${address}/sign-in`, wait)
    expect(browser.cookiesFor(`${address}/`).length).toBeLessThan(3700)
    await signIn(browser, 'lea@acme.test')
    expect((await me(browser)).status).toBe(200)
  })

  test('long addresses do not fill the cookies either: the oldest attempts are given up, and those that stay work', async () => {
    const browser = newBrowser()
    const wait = (url: string) => url.startsWith(service.issuer)
    const way = (n: number, signs: number) => `/areas/finance/runs?search=${String(n).padEnd(signs, 'x')}`
    let last = ''
    for (let n = 0; n < 12; n++) {
      last = (await browser.open(`${address}/sign-in?to=${encodeURIComponent(way(n, n % 2 ? 1800 : 300))}`, wait)).url
      const cookies = browser.cookiesFor(`${address}/`)
      expect([n, cookies.length > 0, cookies.length < 3700]).toEqual([n, true, true])
    }
    const short = (await browser.open(`${address}/sign-in?to=/short`, wait)).url
    expect((await browser.open(`${short}&login_hint=lea@acme.test`)).url).toBe(`${address}/short`)
    expect((await browser.open(`${last}&login_hint=lea@acme.test`)).url).toBe(`${address}${way(11, 1800)}`)
  })

  test('an address that is too long to remember is opened without its question, and never answers with an error', async () => {
    const page = '/areas/finance/runs'
    for (const [to, end] of [
      [`${page}?search=${'x'.repeat(1900)}`, `${page}?search=${'x'.repeat(1900)}`],
      [`${page}?search=${'x'.repeat(3000)}`, page],
      // nine signs for each letter, as the browser writes it
      [`${page}?search=${'票'.repeat(300)}`, page],
      [`${page}?search=${'票'.repeat(200)}`, `${page}?search=${encodeURIComponent('票'.repeat(200))}`],
      [`${page}#${'x'.repeat(3000)}`, page],
      [`/${'x'.repeat(3000)}`, '/'],
    ] as const) expect([to.length, (await signIn(newBrowser(), 'lea@acme.test', to)).url]).toEqual([to.length, `${address}${end}`])
  })

  test('a page that is opened without a session offers the sign-in, and it leads to the page', async () => {
    const browser = newBrowser(HTML)
    const page = `${address}/api/v1/areas/finance/runs?state=done&state_of=%22x%22`
    const visit = await browser.open(page)
    expect([visit.status, visit.headers.get('content-type'), /<h1>(.*?)<\/h1>/.exec(visit.text)?.[1]]).toEqual([401, 'text/html; charset=utf-8', 'Sign in to see this page'])
    const { url } = await browser.open(linkOf(visit), (to) => to.startsWith(service.issuer))
    expect((await browser.open(`${url}&login_hint=lea@acme.test`)).url).toBe(page)
  })

  test('signing out ends the session for everybody who has its cookie, and needs a page of this Runtime', async () => {
    const browser = newBrowser()
    await signIn(browser, 'lea@acme.test')
    const cookie = browser.cookiesFor(`${address}/`)
    for (const headers of [{}, { origin: 'https://evil.example' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }] as Array<Record<string, string>>) expect((await browser.send(`${address}/sign-out`, { method: 'POST', headers })).status).toBe(403)
    expect((await me(browser)).status).toBe(200)
    expect((await browser.send(`${address}/sign-out`, { method: 'POST', headers: { origin: new URL(address).origin } })).status).toBe(204)
    expect(browser.cookiesFor(`${address}/`)).toBe('')
    expect((await fetch(`${address}/api/v1/me`, { headers: { cookie } })).status).toBe(401)
  })

  test('somebody else signs in in a second window: for the page of the first one the session is over, and what is pressed there is not done in the name of the other', async () => {
    const browser = newBrowser()
    const idOf = async (headers: Record<string, string> = {}) => ((await (await browser.send(`${address}/api/v1/me`, { headers })).json()) as { id: string }).id
    await signIn(browser, 'lea@acme.test')
    const lea = await idOf()
    const drawnFor = { 'x-runtime-person': encodeURIComponent(lea) }
    const area = (headers: Record<string, string>, id = 'finance') => browser.send(`${address}/api/v1/areas/${id}`, { headers })
    expect((await area(drawnFor)).status).toBe(200)
    await signIn(browser, 'max@acme.test')
    // who is signed in is said to every page: this is how the old one learns it
    const max = await idOf(drawnFor)
    expect(max).not.toBe(lea)
    const out = await browser.send(`${address}/sign-out`, { method: 'POST', headers: { origin: new URL(address).origin, ...drawnFor } })
    for (const answer of [out, await area(drawnFor)]) {
      expect(answer.status).toBe(401)
      expect(await answer.json()).toMatchObject({ error: { code: 'not_signed_in', reason: 'other_person' } })
    }
    expect((await area({ 'x-runtime-person': encodeURIComponent(max) }, 'sales')).status).toBe(200)
  })

  test('nothing secret of the sign-in is in the database, in the log or in a page', async () => {
    const browser = newBrowser()
    const { way } = await signIn(browser, 'lea@acme.test')
    const code = new URL(way.find((url) => url.includes('/callback'))!).searchParams.get('code')!
    const cookie = browser.cookiesFor(`${address}/`).split('=')[1]!
    const [{ row }] = await t.owner`select string_agg(to_jsonb(s)::text, ' ') as row from sign_ins s`
    // a refresh token is what the browser of the service has after `refresh_token=`: ask with the one that the program would send
    const stored = await t.owner`select refresh_token from sign_ins where refresh_token is not null`
    expect(stored.length).toBeGreaterThan(0)
    for (const { refresh_token } of stored) expect(Buffer.from(refresh_token).toString()).toStartWith('key-1\0')
    for (const secret of [code, cookie, 'hidden-word']) {
      expect(row).not.toContain(secret)
      expect(JSON.stringify(t.lines)).not.toContain(secret)
    }
  })
})

test('the log says how many groups the service has named, also none, and whether it names them at all', async () => {
  const signedIn = async (email: string) => {
    const before = t.lines.length
    await signIn(newBrowser(), email)
    return t.lines.slice(before).filter(({ event }) => event === 'signed_in').map(({ groups }) => groups)
  }
  expect(await signedIn('lea@acme.test')).toEqual([2])
  groups['lea@acme.test'] = []
  expect(await signedIn('lea@acme.test')).toEqual([0])
  // Keycloak writes the roles of the realm only into the token that this program does not read, until somebody changes that
  claims = { groups: undefined }
  expect(await signedIn('lea@acme.test')).toEqual([null])
  expect(JSON.stringify(t.lines)).not.toContain('finance-leads')
})

describe('what does not get in', () => {
  const back = (url: string) => url.includes('/sign-in/callback')
  /** The address that the service sends the browser back to. */
  async function answerFor(browser: TestBrowser, email = 'lea@acme.test'): Promise<string> {
    const { url } = await browser.open(`${address}/sign-in`, (to) => to.startsWith(service.issuer))
    return (await browser.open(`${url}&login_hint=${email}`, back)).url
  }
  /** A page that says it, with no session. */
  async function refused(browser: TestBrowser, visit: Visit, status: number, title: string): Promise<void> {
    expect({ status: visit.status, title: /<title>(.*)<\/title>/.exec(visit.text)?.[1] }).toEqual({ status, title })
    expect(visit.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(await me(browser)).toMatchObject({ status: 401 })
  }
  const OVER = 'This sign-in is over'
  const WRONG = 'The sign-in is not set up correctly'

  test('an answer of the service in another browser, a second time, too late, or with another state', async () => {
    const asked = () => service.tokenRequests.length
    const mine = newBrowser()
    const url = await answerFor(mine)
    const before = asked()
    const victim = newBrowser()
    await refused(victim, await victim.open(url), 400, OVER)
    const other = new URL(url)
    other.searchParams.set('state', 'A'.repeat(43))
    await refused(mine, await mine.open(other.toString()), 400, OVER)
    // the same first letters, so the same cookie
    other.searchParams.set('state', `${new URL(url).searchParams.get('state')!.slice(0, 12)}${'A'.repeat(31)}`)
    await refused(mine, await mine.open(other.toString()), 400, OVER)
    // none of these has cost the code
    expect(asked()).toBe(before)

    const again = newBrowser()
    const good = await answerFor(again)
    expect((await again.open(good)).url).toBe(`${address}/`)
    const twice = await again.open(good)
    expect(twice.status).toBe(400)
    expect(twice.text).toContain(OVER)

    const late = newBrowser()
    const old = await answerFor(late)
    await pass(15 * MINUTE + 1000)
    await refused(late, await late.open(old), 400, OVER)
  })

  test('whoever was too slow, or was refused, comes by "Sign in again" to the page that they wanted', async () => {
    const wanted = '/areas/finance/inbox/7?tab=mine&of=%22x%22'
    const begin = (browser: TestBrowser) => browser.open(`${address}/sign-in?to=${encodeURIComponent(wanted)}`, (to) => to.startsWith(service.issuer))
    const again = async (browser: TestBrowser, visit: Visit) => {
      const { url } = await browser.open(linkOf(visit), (to) => to.startsWith(service.issuer))
      expect((await browser.open(`${url}&login_hint=lea@acme.test`)).url).toBe(`${address}${wanted}`)
    }
    for (const minutes of [16, 95]) {
      const late = newBrowser()
      const { url } = await begin(late)
      await pass(minutes * MINUTE)
      const visit = await late.open(`${url}&login_hint=lea@acme.test`)
      await refused(late, visit, 400, OVER)
      await again(late, visit)
    }
    const canceled = newBrowser()
    const { url } = await begin(canceled)
    service.setDeny(true)
    const visit = await canceled.open(`${url}&login_hint=lea@acme.test`)
    service.setDeny(false)
    await refused(canceled, visit, 403, 'You were not signed in')
    await again(canceled, visit)
    // it does not stay for ever
    const old = newBrowser()
    await begin(old)
    expect(old.lines.at(-1)).toContain('Max-Age=86400')
  })

  test('a cookie that somebody else has written or changed', async () => {
    const browser = newBrowser()
    const url = await answerFor(browser)
    const [name, value] = browser.cookiesFor(url).split('=') as [string, string]
    const bytes = Buffer.from(value, 'base64url')
    bytes[bytes.length - 1]! ^= 1
    for (const changed of ['', 'x', bytes.toString('base64url'), Buffer.from('key-1\0{}').toString('base64url'), Buffer.from('key-9\0').toString('base64url')]) {
      const response = await fetch(url, { headers: { cookie: `${name}=${changed}` }, redirect: 'manual' })
      expect({ changed, status: response.status }).toEqual({ changed, status: 400 })
    }
  })

  test('a token for another sign-in, another program, from another service, that has ended, or that says nobody', async () => {
    for (const wrong of [{ nonce: 'another' }, { nonce: undefined }, { aud: 'another-client' }, { aud: ['agents', 'another-client'] }, { aud: ['agents', 'another-client'], azp: 'another-client' }, { iss: 'https://evil.example' }, { exp: Math.floor(clock.now().getTime() / 1000) - 61 }, { exp: undefined }, { sub: '' }, { sub: 'x'.repeat(256) }] as Array<Record<string, unknown>>) {
      claims = wrong
      const browser = newBrowser()
      const visit = await signIn(browser, 'lea@acme.test')
      expect({ wrong, status: visit.status }).toEqual({ wrong, status: 502 })
      await refused(browser, visit, 502, WRONG)
    }
    claims = { aud: ['agents', 'another-client'], azp: 'agents' }
    const browser = newBrowser()
    await signIn(browser, 'lea@acme.test')
    expect((await me(browser)).status).toBe(200)
  })

  test('a token that somebody else has signed, with their key, with the secret that we share, or not at all', async () => {
    const evil = await generateKeyPair('RS256')
    const [known] = ((await (await fetch(`${service.issuer}/jwks`)).json()) as { keys: [{ kid: string; n: string }] }).keys
    const make = {
      'another key': (made: SignJWT) => made.setProtectedHeader({ alg: 'RS256', kid: known.kid }).sign(evil.privateKey),
      'a key in the token': async (made: SignJWT) => made.setProtectedHeader({ alg: 'RS256', jwk: await exportJWK(evil.publicKey) }).sign(evil.privateKey),
      'the shared secret': (made: SignJWT) => made.setProtectedHeader({ alg: 'HS256', kid: known.kid }).sign(new TextEncoder().encode('hidden-word'.repeat(4))),
      'the public key as a secret': (made: SignJWT) => made.setProtectedHeader({ alg: 'HS256', kid: known.kid }).sign(Buffer.from(known.n, 'base64url')),
    }
    const iat = Math.floor(clock.now().getTime() / 1000)
    for (const [how, sign] of [...Object.entries(make), ['no signature', null] as const]) {
      const browser = newBrowser()
      const url = await answerFor(browser)
      const nonce = service.authorizeRequests.at(-1)!.get('nonce')!
      const said = { nonce, email: 'owner@acme.test', email_verified: true, groups: ['finance-leads'] }
      const all = { ...said, iss: service.issuer, aud: 'agents', sub: 'evil', iat, exp: iat + 300 }
      const id_token = sign ? await sign(new SignJWT(all)) : new UnsecuredJWT(all).encode()
      broken = (to) => (to.endsWith('/token') ? Promise.resolve(Response.json({ id_token, access_token: 'x', token_type: 'Bearer' })) : null)
      const visit = await browser.open(url)
      expect({ how, status: visit.status }).toEqual({ how, status: 502 })
      await refused(browser, visit, 502, WRONG)
      broken = null
    }
  })

  test('a person who says no at the service', async () => {
    service.setDeny(true)
    const browser = newBrowser()
    await refused(browser, await signIn(browser, 'lea@acme.test'), 403, 'You were not signed in')
  })

  test('a person who was turned off here, although the service knows them; and the session that they have ends', async () => {
    const browser = newBrowser()
    await signIn(browser, 'gone@acme.test')
    expect((await me(browser)).status).toBe(200)
    await program.runtime.store.asAdministrator(async (tx) => deactivatePerson(tx, (await findPeople(tx, 'gone@acme.test'))[0]!.id, clock.now()))
    expect((await me(browser)).status).toBe(401)
    await refused(browser, await signIn(browser, 'gone@acme.test'), 403, 'Your access was turned off')
  })

  test('nobody is sent to another site after the sign-in', async () => {
    for (const to of ['https://evil.example', '//evil.example', '/\\evil.example', '\\\\evil.example', '/../other', '/%2e%2e/%2e%2e/other', '/..\\..\\other', 'javascript:alert(1)', '/\t/evil.example', '@evil.example', '.evil.example', '']) {
      const { url } = await signIn(newBrowser(), 'lea@acme.test', to)
      expect({ to, url: url.startsWith(`${address}/`) }).toEqual({ to, url: true })
    }
  })

  test('the page is in the language of the browser, has no script, and leads back to the page that was wanted', async () => {
    const german = newBrowser({ 'accept-language': 'fr;q=0.9, de-AT;q=0.8, en;q=0.5' })
    broken = down
    service.setDeny(true)
    const visit = await signIn(german, 'lea@acme.test', '/x?a="><script>&b=ü')
    // the service was known from before, so the browser comes there; the answer is a no
    expect(visit.text).toContain('<html lang="de">')
    expect(visit.text).not.toContain('<script')
    expect(visit.headers.get('content-security-policy')).toMatch(/^default-src 'none'; style-src 'sha256-/)
    const again = /href="([^"]+)"/.exec(visit.text)![1]!.replace(/&#38;/g, '&')
    expect(new URL(again, address).searchParams.get('to')).toBe('/x?a=%22%3E%3Cscript%3E&b=%C3%BC')
  })
})

describe('while somebody is signed in', () => {
  const role = async (browser: TestBrowser) => (await me(browser)).roles

  test('a group that is lost takes its role within 15 minutes, and one that is new gives its role', async () => {
    const lea = newBrowser()
    await signIn(lea, 'lea@acme.test')
    expect(await role(lea)).toEqual({ finance: ['approver', 'finance-lead'] })
    groups['lea@acme.test'] = ['sales-admins']
    // nobody sends a request in the meantime: the program asks by itself
    await pass(15 * MINUTE)
    const asked = service.tokenRequests.length
    expect(await role(lea)).toEqual({ sales: ['administrator'] })
    expect(service.tokenRequests.length).toBe(asked)
    // roles given by hand are not the service's to take
    const { store } = program.runtime
    const id = (await store.asAdministrator((tx) => findPeople(tx, 'lea@acme.test')))[0]!.id
    await store.inArea('finance', (tx) => giveRole(tx, { personId: id, role: 'auditor', by: 'test', at: clock.now() }))
    groups['lea@acme.test'] = []
    await pass(15 * MINUTE)
    expect(await role(lea)).toEqual({ finance: ['auditor'] })
    await store.inArea('finance', (tx) => takeRole(tx, { personId: id, role: 'auditor' }))
    // the record of each area has what the groups gave and took, and through what
    const noted = async (area: string) => (await store.inArea(area, (tx) => listRoleTimes(tx, { personId: id }))).map(({ role: one, source, through, givenBy, end }) => [one, source, through, givenBy, end])
    expect((await noted('finance')).slice(0, 2)).toEqual([['finance-lead', 'group', 'group:finance-leads', null, 'settings'], ['approver', 'group', 'group:finance-leads', null, 'settings']])
    expect((await noted('sales'))[0]).toEqual(['administrator', 'group', 'group:sales-admins', null, 'settings'])
    const last = (await store.inArea('sales', (tx) => listAreaEvents(tx, { types: ['role.given', 'role.taken'], limit: 1000 }))).filter((event) => event.details.person === id).slice(0, 2)
    expect(last.map(({ type, actor, details }) => [type, actor, details.role, details.through])).toEqual([['role.taken', { kind: 'system' }, 'administrator', 'group:sales-admins'], ['role.given', { kind: 'system' }, 'administrator', 'group:sales-admins']])
  })

  describe('an administrator says that somebody has left, before their account is closed', () => {
    const idOf = async (email: string) => (await program.runtime.store.asAdministrator((tx) => findPeople(tx, email)))[0]!.id
    const at = (path: string, area = 'finance') => `/api/v1/areas/${area}${path}`
    const leavers = async (who: TestCaller, search = '') => (await call(program, who, 'GET', at(`/people-who-left${search && `?search=${encodeURIComponent(search)}`}`))).body as { people: Array<{ id: string; seenSince: string | null; saidBy: { id: string } | null }>; next: number | null }
    let dana: TestCaller
    beforeAll(async () => void (dana = await addPerson(program, 'Dana', { finance: ['administrator'] })))

    test('their groups give nothing back: not while they are signed in, not with a new sign-in, and only in this area', async () => {
      const lea = newBrowser()
      groups['lea@acme.test'] = ['finance-leads', 'sales-admins']
      await signIn(lea, 'lea@acme.test')
      const id = await idOf('lea@acme.test')
      expect((await call(program, dana, 'DELETE', at(`/people/${id}`))).status).toBe(204)
      // they work in another area too: so they stay signed in, and the service is asked every ten minutes who they are
      expect(await role(lea)).toEqual({ sales: ['administrator'] })
      await pass(31 * MINUTE)
      expect(await role(lea)).toEqual({ sales: ['administrator'] })
      await signIn(newBrowser(), 'lea@acme.test')
      expect(await role(lea)).toEqual({ sales: ['administrator'] })
      // without a role anywhere they are signed out, in every browser
      groups['lea@acme.test'] = ['finance-leads']
      await pass(15 * MINUTE)
      expect(await role(lea)).toEqual({})
      const noted = (await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['role.given', 'role.taken'], limit: 1000 }))).filter((event) => event.details.person === id)
      expect(noted[0]).toMatchObject({ type: 'role.taken', details: { hasLeft: true } })
      expect((await leavers(dana)).people.find((one) => one.id === id)).toMatchObject({ saidBy: { id: dana.id }, seenSince: expect.any(String) })
      for (const [typed, isFound] of [['LEA@', true], ['Léa@acme', true], ['nobody', false]] as const)
        expect([typed, (await leavers(dana, typed)).people.some((one) => one.id === id)]).toEqual([typed, isFound])
    })

    test('"Is here again" lets the groups count from the next sign-in on, once, and only an administrator says it', async () => {
      const id = await idOf('lea@acme.test')
      const back = (who: TestCaller, area = 'finance') => call(program, who, 'POST', at(`/people/${id}/back`, area))
      expect((await back(await addPerson(program, 'Otto', { finance: ['operator', 'auditor'] }))).status).toBe(403)
      // nobody of another area can say it here, and in the other area they have not left
      expect((await back(await addPerson(program, 'Sally', { sales: ['administrator'] }), 'sales')).status).toBe(404)
      const both = await Promise.all([back(dana), back(dana)])
      expect(both.map(({ status }) => status).sort()).toEqual([204, 404])
      expect((await leavers(dana)).people.map((one) => one.id)).not.toContain(id)
      const lea = newBrowser()
      await signIn(lea, 'lea@acme.test')
      expect(await role(lea)).toEqual({ finance: ['approver', 'finance-lead'] })
      const said = (await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['person.back'], limit: 10 })))
      expect(said.map(({ actor, details }) => [actor, details])).toEqual([[{ kind: 'person', id: dana.id }, { person: id }]])
    })

    test('a role that somebody gives by hand says it too; and whoever has no role anywhere else is signed out at once', async () => {
      const lea = newBrowser()
      await signIn(lea, 'lea@acme.test')
      const id = await idOf('lea@acme.test')
      expect((await call(program, dana, 'DELETE', at(`/people/${id}`))).status).toBe(204)
      expect((await me(lea)).status).toBe(401)
      await signIn(lea, 'lea@acme.test')
      expect(await role(lea)).toEqual({})
      expect((await call(program, dana, 'POST', at(`/people/${id}/roles`), { role: 'auditor', do: 'give', reason: 'Helps with the yearly accounts.' })).status).toBe(200)
      await pass(15 * MINUTE)
      expect(await role(lea)).toEqual({ finance: ['approver', 'auditor', 'finance-lead'] })
      await call(program, dana, 'POST', at(`/people/${id}/roles`), { role: 'auditor', do: 'take', reason: 'It is done.' })
    })

    test('said in the moment in which their groups are written, it holds', async () => {
      const { store } = program.runtime
      const id = await idOf('lea@acme.test')
      const roles = [{ area: 'finance', role: 'approver', through: 'group:finance-leads' }, { area: 'sales', role: 'administrator', through: 'group:sales-admins' }]
      for (let round = 0; round < 12; round++) {
        await store.asAdministrator((tx) => giveSettingsRoles(tx, clock, id, round % 2 === 0 ? roles.slice(1) : roles, clock.now()))
        await Promise.all([
          call(program, dana, 'DELETE', at(`/people/${id}`)).then(({ status }) => expect([204, 404]).toContain(status)),
          ...[0, 1].map(() => store.asAdministrator((tx) => giveSettingsRoles(tx, clock, id, roles, clock.now()))),
        ])
        const has = await store.inArea('finance', (tx) => listAreaPeople(tx))
        const isLeaver = (await leavers(dana)).people.some((one) => one.id === id)
        // either it came before they had any role here, and was refused, or they have none now
        expect([round, has.some((one) => one.id === id)]).toEqual([round, !isLeaver])
        if (isLeaver) expect((await call(program, dana, 'POST', at(`/people/${id}/back`))).status).toBe(204)
      }
      await store.asAdministrator((tx) => giveSettingsRoles(tx, clock, id, [], clock.now()))
    })
  })

  test('when the service ends the sign-in, the session ends within 15 minutes', async () => {
    const lea = newBrowser()
    await signIn(lea, 'lea@acme.test')
    service.invalidateRefreshTokens()
    expect((await me(lea)).status).toBe(200)
    await pass(15 * MINUTE)
    expect((await me(lea)).status).toBe(401)
  })

  test('when the service says that the account is closed, the person counts as gone, with every session and role; the next sign-in brings them back', async () => {
    const { store } = program.runtime
    const lea = newBrowser()
    await signIn(lea, 'lea@acme.test')
    const id = (await store.asAdministrator((tx) => findPeople(tx, 'lea@acme.test')))[0]!.id
    const here = () => store.inArea('finance', async (tx) => [(await listAreaPeople(tx)).some((one) => one.id === id), (await getPersonInArea(tx, id))?.active])
    await store.inArea('finance', (tx) => giveRole(tx, { personId: id, role: 'auditor', by: 'test', at: clock.now() }))
    const refusals = [
      // as a real Keycloak 26.4 says it
      { error: 'invalid_grant', error_description: 'User disabled' },
      // as Microsoft writes it for Entra ID
      { error: 'invalid_grant', error_description: 'AADSTS50057: The user account is disabled. Trace ID: 0', error_codes: [50057] },
    ]
    for (const refusal of refusals) {
      const other = newBrowser()
      await signIn(lea, 'lea@acme.test')
      await signIn(other, 'lea@acme.test')
      expect([await here(), await role(lea)]).toEqual([[true, true], { finance: ['approver', 'auditor', 'finance-lead'] }])
      broken = (to) => (to.endsWith('/token') ? Promise.resolve(Response.json(refusal, { status: 400 })) : null)
      await pass(15 * MINUTE)
      expect([(await me(lea)).status, (await me(other)).status, await here()]).toEqual([401, 401, [false, false]])
      broken = null
    }
    // the account is open again
    await signIn(lea, 'lea@acme.test')
    expect([await here(), await role(lea)]).toEqual([[true, true], { finance: ['approver', 'auditor', 'finance-lead'] }])
    await store.inArea('finance', (tx) => takeRole(tx, { personId: id, role: 'auditor' }))
  })

  test('when the service says only that the sign-in has ended, the roles stay: they hear what waits for them although they are not signed in', async () => {
    const { store } = program.runtime
    const lea = newBrowser()
    for (const refusal of [{ error: 'invalid_grant', error_description: 'Session not active' }, { error: 'invalid_grant', error_codes: [700082] }, { error: 'invalid_grant', error_description: 7, error_codes: 'x' }]) {
      await signIn(lea, 'lea@acme.test')
      broken = (to) => (to.endsWith('/token') ? Promise.resolve(Response.json(refusal, { status: 400 })) : null)
      await pass(15 * MINUTE)
      broken = null
      expect((await me(lea)).status).toBe(401)
      expect((await store.inArea('finance', (tx) => listAreaPeople(tx))).find((one) => one.email === 'lea@acme.test')?.roles.map((one) => one.role)).toEqual(['approver', 'finance-lead'])
    }
  })

  test('the program asks for more by now than the person agreed to, as Keycloak says it: the session ends, and it does not go on with old roles', async () => {
    const lea = newBrowser()
    await signIn(lea, 'lea@acme.test')
    broken = (to) => (to.endsWith('/token') ? Promise.resolve(Response.json({ error: 'invalid_scope', error_description: 'Client no longer has requested consent from user' }, { status: 400 })) : null)
    await pass(15 * MINUTE)
    expect((await me(lea)).status).toBe(401)
    // for somebody who has just signed in, the same word is a mistake of the settings
    expect((await signIn(newBrowser(), 'lea@acme.test')).text).toContain('The sign-in is not set up correctly')
  })

  test('the service is down: who is signed in goes on until the session ends, new people get a clear page, keys work; then it is asked again', async () => {
    const lea = newBrowser()
    await signIn(lea, 'lea@acme.test')
    const key = await addKey(program, 'finance', 'operator')
    // a new program: this one has never heard from the service
    broken = down
    const fresh = await start()
    behind.url = fresh.url
    groups['lea@acme.test'] = ['everybody']
    await pass(2 * HOUR, 2)
    expect(await role(lea)).toEqual({ finance: ['approver', 'finance-lead'] })
    expect((await call(fresh, key, 'GET', '/api/v1/areas/finance')).status).toBe(200)
    const visit = await signIn(newBrowser(), 'max@acme.test')
    expect(visit.status).toBe(503)
    expect(visit.text).toContain('The sign-in service does not answer')
    expect(visit.headers.get('retry-after')).toBe('60')
    // being without the sign-in service is no reason for a load balancer to take the program away
    expect((await fetch(`${fresh.url}/health/ready`)).status).toBe(200)
    broken = (to) => (to.endsWith('/token') ? Promise.resolve(new Response('<h1>Bad gateway</h1>', { status: 502 })) : null)
    await pass(3 * MINUTE, 2)
    expect(await role(lea)).toEqual({ finance: ['approver', 'finance-lead'] })
    broken = null
    await pass(3 * MINUTE, 2)
    expect(await role(lea)).toEqual({})
    broken = down
    await pass(10 * HOUR, 2)
    expect((await me(lea)).status).toBe(401)
    await fresh.stop()
  }, 60_000)

  test('the service takes only a new secret of this Runtime: who is signed in goes on, new people read that it is not set up, and with the new secret all is as before', async () => {
    await t.owner`update sign_ins set ended_at = ${clock.now()} where ended_at is null`
    const lea = newBrowser()
    await signIn(lea, 'lea@acme.test')
    groups['lea@acme.test'] = ['everybody']
    const basic = (secret: string) => `Basic ${Buffer.from(`agents:${secret}`).toString('base64')}`
    broken = (to, init) => {
      if (!to.endsWith('/token')) return null
      const headers = new Headers(init?.headers)
      if (headers.get('authorization') !== basic('newer-word')) return Promise.resolve(Response.json({ error: 'invalid_client' }, { status: 401 }))
      headers.set('authorization', basic('hidden-word'))
      return fetch(to, { ...init, headers })
    }
    const before = t.lines.length
    await pass(3 * HOUR)
    // nobody could be asked who Lea is, and that is not Lea's mistake
    expect(await role(lea)).toEqual({ finance: ['approver', 'finance-lead'] })
    const visit = await signIn(newBrowser(), 'max@acme.test')
    expect(visit).toMatchObject({ status: 502, text: expect.stringContaining('The sign-in is not set up correctly') })
    const said = t.lines.slice(before)
    expect(said.filter(({ event }) => event === 'sign_in_service_down')).not.toEqual([])
    expect(said.filter(({ event, code }) => event === 'sign_in_service_down' && code !== 'wrong_client')).toEqual([])
    expect(said.filter(({ event }) => event === 'sign_in_failed')).toMatchObject([{ kind: 'wrong', reason: 'The sign-in service does not know this Runtime by its client id and secret. The secret may have ended there.' }])
    // Microsoft Entra ID says why in a number: the time of the secret is over (AADSTS7000222)
    const [newerWord, later] = [broken, t.lines.length]
    broken = (to) => (to.endsWith('/token') ? Promise.resolve(Response.json({ error: 'invalid_client', error_codes: [7000222] }, { status: 401 })) : null)
    expect(await signIn(newBrowser(), 'max@acme.test')).toMatchObject({ status: 502, text: expect.stringContaining('The sign-in is not set up correctly') })
    expect(t.lines.slice(later).filter(({ event }) => event === 'sign_in_failed')).toMatchObject([{ kind: 'wrong', reason: 'The client secret of this Runtime has ended at the sign-in service. Make a new one there, and put it in the place of signIn.clientSecret.' }])
    broken = newerWord

    await program.stop()
    t.env.CLIENT_SECRET = 'newer-word'
    program = await start()
    behind.url = program.url
    await pass(3 * MINUTE)
    expect(await role(lea)).toEqual({})
    const max = newBrowser()
    await signIn(max, 'max@acme.test')
    expect(await role(max)).toEqual({ sales: ['administrator'] })
    await program.stop()
    t.env.CLIENT_SECRET = 'hidden-word'
    program = await start()
    behind.url = program.url
  }, 60_000)

  test('after a pause of the program each request waits for the service, which is asked once', async () => {
    await t.owner`update sign_ins set ended_at = ${clock.now()} where ended_at is null`
    const lea = newBrowser()
    await signIn(lea, 'lea@acme.test')
    groups['lea@acme.test'] = ['everybody']
    const { open, opened } = gate()
    let asked = 0
    broken = (to, init) => (to.endsWith('/token') ? (asked++, opened.then(() => fetch(to, init))) : null)
    const woke = clock.jump(new Date(clock.now().getTime() + 8 * HOUR))
    let answered = 0
    // these come at the moment when the program itself begins to look
    const answers = [role(lea), role(lea), role(lea)].map((answer) => answer.finally(() => answered++))
    await until('the service is asked', () => asked > 0)
    // a request that needs no answer of the service has had the time to come back; the others have not come back
    expect((await fetch(`${address}/api/v1/me`)).status).toBe(401)
    expect(answered).toBe(0)
    open()
    expect(await Promise.all(answers)).toEqual([{}, {}, {}])
    expect(asked).toBe(1)
    await woke
  })

  describe('after a pause, when several things happen to a session in one moment', () => {
    /** As after a pause of eight hours: nobody has asked for the people who are signed in. The clock stands, so that the program's own round does not come in between. Gives the sessions by the address of their person. */
    const notAskedFor = async (): Promise<Record<string, string>> => {
      const old = await t.owner`update sign_ins s set checked_at = ${new Date(clock.now().getTime() - 8 * HOUR)} from people p where p.id = s.person_id and s.ended_at is null returning p.email, s.id`
      return Object.fromEntries(old.map(({ email, id }: { email: string; id: string }) => [email, id]))
    }
    /** Writes to the row of a session and does not end, as a request does that notes when the person was last here. Gives what ends it. */
    const write = async (id: string): Promise<() => Promise<void>> => {
      const [wrote, ended] = [gate(), gate()]
      const writing = t.owner.begin(async (tx) => {
        await tx`update sign_ins set last_seen_at = last_seen_at where id = ${id}`
        wrote.open()
        await ended.opened
      })
      await wrote.opened
      return async () => {
        ended.open()
        await writing
      }
    }
    /** How many connections wait for a row that another one has. */
    const waitForRows = async (): Promise<number> => (await t.owner`select count(distinct l.pid)::int as n from pg_locks l join pg_stat_activity a on a.pid = l.pid where not l.granted and a.datname = current_database()`)[0].n
    /** The service answers when the test says so. */
    const slowService = () => {
      const { open, opened } = gate()
      const service = { asked: 0, answer: open }
      broken = (to, init) => (to.endsWith('/token') ? (service.asked++, opened.then(() => fetch(to, init))) : null)
      return service
    }
    /** Somebody who has just signed in: their requests need no answer of the service, and show that there was time to answer. */
    const passes = async (other: TestBrowser) => {
      for (let i = 0; i < 5; i++) expect(await role(other)).toEqual({ sales: ['administrator'] })
    }

    test('a request that comes while something writes to its session waits for the service, and so do the others of that moment', async () => {
      await t.owner`update sign_ins set ended_at = ${clock.now()} where ended_at is null`
      const [lea, other] = [newBrowser(), newBrowser()]
      await signIn(lea, 'lea@acme.test')
      const sessions = await notAskedFor()
      await signIn(other, 'max@acme.test')
      groups['lea@acme.test'] = ['everybody']
      const service = slowService()
      const end = await write(sessions['lea@acme.test']!)
      let answered = 0
      const answers = [role(lea), role(lea), role(lea)].map((answer) => answer.finally(() => answered++))
      try {
        // a row that is written is not a session that is not due: the program waits for the row, and the requests wait for the program
        await until('the program waits for the row, or a request is answered', async () => answered > 0 || (await waitForRows()) > 0)
        await passes(other)
        expect([service.asked, answered]).toEqual([0, 0])
        await end()
        await until('the service is asked', () => service.asked > 0)
        await passes(other)
        expect(answered).toBe(0)
        service.answer()
        expect(await Promise.all(answers)).toEqual([{}, {}, {}])
        expect(service.asked).toBe(1)
      } finally {
        // a failure here does not hold up the tests after it
        service.answer()
        await end()
        await Promise.allSettled(answers)
      }
    })

    test('requests of one person that begin to look in the same moment all wait for the one answer of the service', async () => {
      await t.owner`update sign_ins set ended_at = ${clock.now()} where ended_at is null`
      const [lea, max, other] = [newBrowser(), newBrowser(), newBrowser()]
      await signIn(lea, 'lea@acme.test')
      await signIn(max, 'max@acme.test')
      const sessions = await notAskedFor()
      await signIn(other, 'max@acme.test')
      groups['lea@acme.test'] = ['everybody']
      const service = slowService()
      // The program is held while it takes the session of max. The three requests of lea wait until it has taken that, and go on in the same moment
      const end = await write(sessions['max@acme.test']!)
      let answered = 0
      let maxAnswered = false
      const ofMax = role(max).finally(() => (maxAnswered = true))
      const answers: Array<Promise<Record<string, string[]>>> = []
      try {
        await until('the program waits for the row of max, or max is answered', async () => maxAnswered || (await waitForRows()) > 0)
        expect(maxAnswered).toBe(false)
        answers.push(...[role(lea), role(lea), role(lea)].map((answer) => answer.finally(() => answered++)))
        await passes(other)
        expect([service.asked, answered]).toEqual([0, 0])
        await end()
        // one of the three takes the session of lea and asks. The other two get nothing: they wait for that answer, and are not answered with the roles from before
        await until('the service is asked for both', () => service.asked >= 2)
        await until('nobody waits for a row, or a request is answered', async () => answered > 0 || (await waitForRows()) === 0)
        await passes(other)
        expect(answered).toBe(0)
        service.answer()
        expect(await Promise.all(answers)).toEqual([{}, {}, {}])
        expect(await ofMax).toEqual({ sales: ['administrator'] })
        expect(service.asked).toBe(2)
      } finally {
        service.answer()
        await end()
        await Promise.allSettled([...answers, ofMax])
      }
    })
  })

  test('two programs on one database: a session holds in both, and one of them asks for it', async () => {
    const second = await start()
    const lea = newBrowser()
    await signIn(lea, 'lea@acme.test')
    // what one program has begun, the other ends
    const browser = newBrowser()
    const { url } = await browser.open(`${address}/sign-in`, (to) => to.startsWith(service.issuer))
    behind.url = second.url
    expect((await browser.open(`${url}&login_hint=max@acme.test`)).url).toBe(`${address}/`)
    expect(await role(browser)).toEqual({ sales: ['administrator'] })
    expect(await role(lea)).toEqual({ finance: ['approver', 'finance-lead'] })
    const open = await sessions()
    const asked = service.tokenRequests.length
    groups['lea@acme.test'] = []
    await pass(15 * MINUTE, 2)
    expect(service.tokenRequests.length - asked).toBe(open)
    expect(await role(lea)).toEqual({})
    // one of the two stops: nobody is signed out
    await second.stop()
    behind.url = program.url
    expect(await role(browser)).toEqual({ sales: ['administrator'] })
  })

  test('without a refresh token a session is short, because nobody can be asked for again', async () => {
    broken = (to, init) => (to.endsWith('/token') ? fetch(to, init).then(async (response) => Response.json({ ...((await response.json()) as object), refresh_token: undefined })) : null)
    const browser = newBrowser()
    await signIn(browser, 'lea@acme.test')
    await pass(13 * MINUTE)
    expect((await me(browser)).status).toBe(200)
    await pass(2 * MINUTE)
    expect((await me(browser)).status).toBe(401)
  })

  test('a service that leaves the token about the person out of a second answer is asked for its page', async () => {
    const page = { sub: '', groups: ['sales-admins'] as string[] }
    broken = (to, init) => {
      if (to.endsWith('/userinfo')) return Promise.resolve(Response.json(page))
      return to.endsWith('/token') && String(init?.body).includes('grant_type=refresh_token') ? fetch(to, init).then(async (response) => Response.json({ ...((await response.json()) as object), id_token: undefined })) : null
    }
    const lea = newBrowser()
    await signIn(lea, 'lea@acme.test')
    page.sub = 'dev|lea@acme.test'
    await pass(11 * MINUTE)
    expect(await role(lea)).toEqual({ sales: ['administrator'] })
    // a page about somebody else says nothing about this person
    page.sub = 'dev|max@acme.test'
    await pass(11 * MINUTE)
    expect((await me(lea)).status).toBe(401)
  })

  test('a new encryption key opens what the old one has closed, while the old one is in the settings', async () => {
    const lea = newBrowser()
    await signIn(lea, 'lea@acme.test')
    await program.stop()
    t.env.NEW_KEY = Buffer.alloc(32, 9).toString('base64')
    const both = t.settings((text) => text.replace('encryptionKeys:\n', 'encryptionKeys:\n  - { id: key-2, key: { env: NEW_KEY } }\n'))
    program = await start(both, (base) => [keysPart(base)])
    behind.url = program.url
    groups['lea@acme.test'] = ['sales-admins']
    await pass(11 * MINUTE)
    expect(await role(lea)).toEqual({ sales: ['administrator'] })
    const [{ refresh_token }] = await t.owner`select s.refresh_token from sign_ins s join people p on p.id = s.person_id where p.email = 'lea@acme.test' and s.ended_at is null order by s.started_at desc limit 1`
    expect(Buffer.from(refresh_token).toString('latin1')).toStartWith('key-2\0')
  })
})

describe('a Runtime that has places for so many people', () => {
  const DAY = 24 * HOUR
  const people = 2
  let own: TestInstallation
  let small: Program
  const text = (value: string) => value.replace('https://tools.example.com/agents', address).replace('https://sign-in.example.com', service.issuer)
  beforeAll(async () => {
    own = await createInstallation(text)
    const none = async () => 0
    small = await own.start({ clock, fetch: askService, parts: () => [], whole: { limits: { runs: 1, bytes: 1_000, people, callsInAMinute: 100 }, without: [], measure: { database: none, files: none } } })
  })
  afterAll(() => own?.drop())
  beforeEach(() => void (behind.url = small.url))
  const later = (ms: number) => new Date(clock.now().getTime() + ms)
  const rows = async () => (await own.owner`select email from people where issuer = ${service.issuer} order by email`).map(({ email }: { email: string }) => email)
  const used = async () => (await small.runtime.whole!.used(service.issuer)).people

  test('the next one reads that there is no place, whoever was here comes in again, and an administrator always does', async () => {
    const [ann, ben, cem] = [newBrowser(), newBrowser(), newBrowser({ 'accept-language': 'de' })]
    await signIn(ann, 'ann@acme.test')
    await signIn(ben, 'ben@acme.test')
    expect(await used()).toEqual({ now: 2, limit: people })
    const visit = await signIn(cem, 'cem@acme.test')
    expect([visit.status, visit.text]).toEqual([403, expect.stringContaining('Für eine weitere Person ist kein Platz')])
    expect((await signIn(newBrowser(), 'cem@acme.test')).text).toContain('There is no place for another person')
    expect((await me(cem)).status).toBe(401)
    // nothing of them stays, not even that they came
    expect(await rows()).toEqual(['ann@acme.test', 'ben@acme.test'])
    expect(own.lines.filter(({ event }) => event === 'whole_no_place_for_person')).toEqual([expect.not.objectContaining({ person: expect.anything() }), expect.not.objectContaining({ email: expect.anything() })])
    await signIn(ann, 'ann@acme.test')
    expect((await me(ann)).status).toBe(200)
    const owner = newBrowser()
    await signIn(owner, 'owner@acme.test')
    expect((await me(owner)).roles).toEqual({ finance: ['administrator'] })
    expect(await used()).toEqual({ now: 3, limit: people })
  })

  test('a place is free again thirty days after the last visit, and at once when somebody was turned off', async () => {
    const [ann] = await small.runtime.store.asAdministrator((tx) => findPeople(tx, 'ann@acme.test'))
    await clock.jump(later(20 * DAY))
    const ben = newBrowser()
    await signIn(ben, 'ben@acme.test')
    expect((await signIn(newBrowser(), 'cem@acme.test')).status).toBe(403)
    await clock.jump(later(10 * DAY + HOUR))
    expect(await used()).toEqual({ now: 1, limit: people })
    const dan = newBrowser()
    await signIn(dan, 'dan@acme.test')
    expect((await me(dan)).status).toBe(200)
    expect((await signIn(newBrowser(), 'cem@acme.test')).status).toBe(403)
    const [row] = await small.runtime.store.asAdministrator((tx) => findPeople(tx, 'dan@acme.test'))
    await small.runtime.store.asAdministrator((tx) => deactivatePerson(tx, row!.id, clock.now()))
    expect(ann).toBeDefined()
    // of two who come at the same moment, one gets the place
    const both = await Promise.all(['eva@acme.test', 'fay@acme.test'].map((email) => signIn(newBrowser(), email)))
    expect(both.map(({ status }) => status === 403).sort()).toEqual([false, true])
    expect(await used()).toEqual({ now: 2, limit: people })
  })
})
