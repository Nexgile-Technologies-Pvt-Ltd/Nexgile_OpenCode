/**
 * WEB-03, integration with the real platform client against a mocked `fetch`: every page's calls
 * use PLT-03's and PLT-04's route ids (their method and path), unsafe methods carry the
 * `X-CSRF-Token` from `GET /api/v1/me`, `orgs.create` sends its `Idempotency-Key`, a 401 tells the
 * session apart from a `reauth_required`, and no file of `apps/web/src` calls `fetch` itself.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { ROUTES } from '@nexgile/platform-client'
import { CreateOrgForm } from '../../pages/create-org'
import { InvitationAccept } from '../../pages/invite'
import { codeOf, isHandledBySession } from '../errors'
import { createWebPlatformClient, reauthSignInUrl, ssoSignInUrl } from '../platform'
import { SessionStore } from '../session'
import { errorAnswer, fakeFetch, IDS, meBody, type Answer, type RecordedRequest } from './fake-fetch'

const TOKEN = 'A'.repeat(43)
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** The answer of each route the pages call, by method and path. */
function platformAnswers(request: RecordedRequest): Answer {
  const key = `${request.method} ${request.path}`
  switch (key) {
    case 'GET /api/v1/me':
      return { status: 200, body: meBody() }
    case 'PUT /api/v1/me/current-org':
      return { status: 200, body: { currentOrgId: (request.body as { orgId: string }).orgId } }
    case 'POST /api/v1/orgs':
      return { status: 201, body: { org: { id: IDS.created, slug: 'example-team', name: 'Example Team', createdAt: '2026-11-30T01:00:00.000Z' } } }
    case 'POST /api/v1/invitations/lookup':
      return { status: 200, body: { orgName: 'Acme Dev', inviterName: 'Owner', role: 'editor', expiresAt: '2026-12-07T00:00:00.000Z', emailMatches: true } }
    case 'POST /api/v1/invitations/accept':
      return { status: 200, body: { orgId: IDS.acme, role: 'editor' } }
    case 'GET /api/v1/me/sessions':
      return {
        status: 200,
        body: {
          items: [
            { id: IDS.session, createdAt: '2026-11-30T00:00:00.000Z', lastSeenAt: '2026-11-30T00:05:00.000Z', userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', ipPrefix: '203.0.113.0/24', current: true },
            { id: IDS.otherSession, createdAt: '2026-11-29T00:00:00.000Z', lastSeenAt: '2026-11-29T00:05:00.000Z', userAgent: null, ipPrefix: null, current: false },
          ],
        },
      }
    case `DELETE /api/v1/me/sessions/${IDS.otherSession}`:
      return { status: 204 }
    case 'POST /api/v1/me/sessions/revoke-others':
      return { status: 200, body: { revoked: 1 } }
    case 'POST /api/v1/auth/sign-out':
      return { status: 200, body: { endSessionUrl: null } }
    default:
      return errorAnswer(404, 'not_found')
  }
}

function setUp() {
  const unauthorized: Array<string | null> = []
  const { fetch, requests } = fakeFetch(platformAnswers)
  const client = createWebPlatformClient({ onUnauthorized: url => void unauthorized.push(url), fetch })
  const assigned: string[] = []
  const store = new SessionStore({ client, channel: null, assign: url => void assigned.push(url), setTimeout: fn => fn() })
  return { client, store, requests, unauthorized, assigned }
}

/** The route of a recorded request, found in PLT-13's `ROUTES` by method and path pattern. */
function routeIdOf(request: RecordedRequest): string | undefined {
  const path = request.path.split('?')[0]!
  for (const route of Object.values(ROUTES) as Array<{ id: string; method: string; path: string }>) {
    const pattern = new RegExp(`^${route.path.replace(/:[A-Za-z]+/g, '[^/]+')}$`)
    if (route.method === request.method && pattern.test(path)) return route.id
  }
  return undefined
}

describe('the pages call PLT-03 and PLT-04 routes with the CSRF token', () => {
  test('session, switch, create, invitation, sessions and sign-out', async () => {
    const { client, store, requests } = setUp()
    await store.ensureLoaded()
    await store.setCurrentOrg(IDS.beta)
    const form = new CreateOrgForm({ client, setCurrentOrg: id => store.setCurrentOrg(id), newKey: () => 'key-1' })
    expect(await form.submit({ name: 'Example Team', slug: 'example-team' })).toEqual({ kind: 'created', slug: 'example-team', orgId: IDS.created })
    await client.call('invitations.lookup', { body: { token: TOKEN } })
    expect(await new InvitationAccept(client).accept(TOKEN)).toEqual({ kind: 'accepted', orgId: IDS.acme })
    await client.call('me.sessions.list', {})
    await client.call('me.sessions.revoke', { params: { sessionId: IDS.otherSession } })
    await client.call('me.sessions.revokeOthers', {})
    await store.signOut()

    const ids = requests.map(routeIdOf)
    expect(ids).toEqual([
      'me.get',
      'me.currentOrg.set', 'me.get',
      'orgs.create', 'me.currentOrg.set', 'me.get',
      'invitations.lookup',
      'invitations.accept',
      'me.sessions.list',
      'me.sessions.revoke',
      'me.sessions.revokeOthers',
      'auth.signOut',
    ])
    for (const request of requests) {
      if (UNSAFE.has(request.method)) expect({ route: routeIdOf(request), csrf: request.headers['x-csrf-token'] }).toEqual({ route: routeIdOf(request), csrf: 'csrf-token-1' })
      expect(request.headers['x-nexgile-client']).toBe('web')
    }
    const create = requests.find(r => routeIdOf(r) === 'orgs.create')!
    expect(create.headers['idempotency-key']).toBe('key-1')
    expect(create.body).toEqual({ name: 'Example Team', slug: 'example-team' })
    // The invitation token only ever travels in a POST body, never in a URL
    for (const request of requests) expect(request.path).not.toContain(TOKEN)
  })

  test('after sign-out the client forgets the CSRF token: the next unsafe call goes without it', async () => {
    const { client, store, requests } = setUp()
    await store.ensureLoaded()
    await store.signOut()
    await client.call('me.sessions.revokeOthers', {})
    const last = requests.at(-1)!
    expect(routeIdOf(last)).toBe('me.sessions.revokeOthers')
    expect(last.headers['x-csrf-token']).toBeUndefined()
  })
})

describe('a 401', () => {
  test('a plain 401 tells the session with no address; reauth_required with its sign-in address', async () => {
    const unauthorized: Array<string | null> = []
    const answers = [
      errorAnswer(401, 'unauthenticated'),
      errorAnswer(401, 'reauth_required', { signInUrl: '/api/v1/auth/sign-in?prompt=login&returnTo=%2Faccount' }),
      errorAnswer(401, 'reauth_required', { signInUrl: 'https://evil.example/api/v1/auth/sign-in' }),
      errorAnswer(401, 'reauth_required', { signInUrl: '/somewhere-else' }),
      { status: 401, body: 'not json' },
    ]
    const { fetch } = fakeFetch((_request, index) => answers[index]!)
    const client = createWebPlatformClient({ onUnauthorized: url => void unauthorized.push(url), fetch })
    for (let i = 0; i < answers.length; i++) await client.call('me.sessions.list', {}).catch(() => {})
    expect(unauthorized).toEqual([null, '/api/v1/auth/sign-in?prompt=login&returnTo=%2Faccount', null, null, null])
  })

  test('OPS-13: a 403 org_suspended tells the session once (it reads me.get again); another 403 does not; the page gets the error and leaves it to the session', async () => {
    let suspended = 0
    const answers = [errorAnswer(403, 'org_suspended'), errorAnswer(403, 'forbidden'), errorAnswer(403, 'workspace_suspended'), { status: 403, body: 'not json' }, errorAnswer(404, 'not_found')]
    const { fetch } = fakeFetch((_request, index) => answers[index]!)
    const client = createWebPlatformClient({ onUnauthorized: () => {}, onOrgSuspended: () => void suspended++, fetch })
    const codes: Array<string | undefined> = []
    for (let i = 0; i < answers.length; i++) await client.call('me.sessions.list', {}).catch((e: unknown) => void codes.push(codeOf(e)))
    expect(suspended).toBe(1)
    expect(codes[0]).toBe('org_suspended')
    expect(codes).toEqual(['org_suspended', 'forbidden', 'workspace_suspended', 'forbidden', 'not_found'])
    expect(isHandledBySession({ code: 'org_suspended' })).toBe(true)
    expect(isHandledBySession({ code: 'workspace_suspended' })).toBe(false)
    expect(isHandledBySession({ code: 'forbidden' })).toBe(false)
  })

  test('OPS-14: a 403 legal_not_accepted tells the session (the acceptance screen), on me.get and on any other call; the page leaves it to the session', async () => {
    let told = 0
    const details = { required: [{ document: 'terms', version: '2026-12-02', url: '/legal/terms' }] }
    const answers = [errorAnswer(403, 'legal_not_accepted', details), errorAnswer(403, 'legal_not_accepted', details), errorAnswer(403, 'forbidden')]
    const { fetch } = fakeFetch((_request, index) => answers[index]!)
    const client = createWebPlatformClient({ onUnauthorized: () => {}, onLegalNotAccepted: () => void told++, fetch })
    const codes: Array<string | undefined> = []
    await client.call('me.get', {}).catch((e: unknown) => void codes.push(codeOf(e)))
    await client.call('me.sessions.list', {}).catch((e: unknown) => void codes.push(codeOf(e)))
    await client.call('me.sessions.list', {}).catch((e: unknown) => void codes.push(codeOf(e)))
    expect([told, codes]).toEqual([2, ['legal_not_accepted', 'legal_not_accepted', 'forbidden']])
    expect(isHandledBySession({ code: 'legal_not_accepted' })).toBe(true)

    // The session store over the same client: state `legal`, then signed in once me.get answers
    const store = new SessionStore({ client: createWebPlatformClient({ onUnauthorized: () => {}, onLegalNotAccepted: () => store.legalNotAccepted(), fetch: fakeFetch((_request, index) => (index === 0 ? errorAnswer(403, 'legal_not_accepted', details) : { status: 200, body: meBody() })).fetch }), channel: null })
    await store.ensureLoaded()
    expect(store.snapshot().state).toBe('legal')
    await store.refresh()
    expect(store.snapshot().state).toBe('signed-in')
  })

  test('PLT-18: a 403 sso_required tells the session its sign-in address through the provider; an address elsewhere is dropped; the page leaves it to the session', async () => {
    const sso: string[] = []
    const answers = [
      errorAnswer(403, 'sso_required', { signInUrl: '/api/v1/auth/sso/acme-dev?returnTo=%2Fo%2Facme-dev%2Fagents' }),
      errorAnswer(403, 'sso_required', { signInUrl: 'https://evil.example/api/v1/auth/sso/acme-dev' }),
      errorAnswer(403, 'sso_required', { signInUrl: '/api/v1/auth/sign-in' }),
      errorAnswer(403, 'sso_required'),
      errorAnswer(403, 'forbidden'),
    ]
    const { fetch } = fakeFetch((_request, index) => answers[index]!)
    const client = createWebPlatformClient({ onUnauthorized: () => {}, onSsoRequired: url => void sso.push(url), fetch })
    const codes: Array<string | undefined> = []
    for (let i = 0; i < answers.length; i++) await client.call('me.sessions.list', {}).catch((e: unknown) => void codes.push(codeOf(e)))
    expect(sso).toEqual(['/api/v1/auth/sso/acme-dev?returnTo=%2Fo%2Facme-dev%2Fagents'])
    expect(codes).toEqual(['sso_required', 'sso_required', 'sso_required', 'sso_required', 'forbidden'])
    expect(isHandledBySession({ code: 'sso_required' })).toBe(true)
  })

  test('ssoSignInUrl accepts only the platform start of a sign-in through an organisation, on this origin', () => {
    expect(ssoSignInUrl({ signInUrl: '/api/v1/auth/sso/acme-dev?returnTo=%2Fo%2Facme-dev' })).toBe('/api/v1/auth/sso/acme-dev?returnTo=%2Fo%2Facme-dev')
    for (const signInUrl of ['/api/v1/auth/sso/', '//evil.example/api/v1/auth/sso/acme', '/api/v1/auth/sign-in', '/\\evil.example', 'javascript:alert(1)', 42, null]) {
      expect(ssoSignInUrl({ signInUrl })).toBeNull()
    }
    expect(ssoSignInUrl(undefined)).toBeNull()
  })

  test('reauthSignInUrl accepts every way to sign in again that the platform names, and only on this origin', () => {
    for (const signInUrl of ['/sign-in?returnTo=%2Faccount&again=1', '/api/v1/auth/sso/acme-dev?prompt=login&returnTo=%2Faccount']) {
      expect(reauthSignInUrl({ signInUrl })).toBe(signInUrl)
    }
    // the page sends somebody who is signed in back, unless it is asked to keep them
    expect(reauthSignInUrl({ signInUrl: '/sign-in?returnTo=%2Faccount' })).toBeNull()
    expect(reauthSignInUrl({ signInUrl: '/api/v1/auth/sign-in' })).toBe('/api/v1/auth/sign-in')
    expect(reauthSignInUrl({ signInUrl: '/api/v1/auth/sign-in?prompt=login&returnTo=%2Fo%2Facme%2Fagents' })).toBe('/api/v1/auth/sign-in?prompt=login&returnTo=%2Fo%2Facme%2Fagents')
    for (const signInUrl of ['//evil.example/sign-in?again=1', 'https://evil.example/sign-in?again=1', '//evil.example/api/v1/auth/sign-in', '/api/v1/auth/sign-inx', '/api/v1/auth/sign-in/../../x', '/\\evil.example', 'javascript:alert(1)', 42, null]) {
      expect(reauthSignInUrl({ signInUrl })).toBeNull()
    }
    expect(reauthSignInUrl(undefined)).toBeNull()
  })
})

describe('no hand-written fetch', () => {
  test('no file of apps/web/src (tests aside) calls fetch( itself: every call of the platform goes through its client', () => {
    const root = join(import.meta.dir, '..', '..')
    const offenders: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) {
          if (name !== '__tests__' && name !== 'node_modules') walk(path)
        } else if (/\.(ts|tsx)$/.test(name) && /\bfetch\(/.test(readFileSync(path, 'utf8'))) {
          offenders.push(relative(root, path))
        }
      }
    }
    walk(root)
    const calls = (path: string) => readFileSync(join(root, path), 'utf8').match(/\bfetch\([^,)]*/g)
    expect(offenders.toSorted()).toEqual([join('push', 'service-worker.ts'), join('shell', 'new-build.ts')])
    // the site's own page, which is no call of the platform: which build is served now (SHL-6)
    expect(calls(offenders.toSorted()[1]!)).toEqual(["fetch('/'"])
    // EVR-1: the service worker runs without a page, and with it without the client; what it asks are routes of the platform (push/__tests__/routes.test.ts)
    expect(calls(offenders.toSorted()[0]!)).toEqual(['fetch(path', 'fetch(event.request', 'fetch(path'])
  })
})
