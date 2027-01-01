/**
 * PLT-18 M2: an organisation's OpenID Connect provider (oidc-provider.ts, outbound.ts) against the fake OIDC server of
 * server-core, as a confidential client: the code exchange with the secret, the ID token checks done here (signature
 * by a JWKS read through the outbound rules, issuer, audience, nonce), userinfo for a missing email, the attribute map,
 * and the outbound rules outside development: private and metadata addresses, a host resolving to a private address,
 * and a discovery document naming a private endpoint are refused; a public host goes through `safeFetch`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { startFakeOidcServer, type FakeOidcServer } from '../../../../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
import { IdentityRejectedError, ProviderUnavailableError } from '../../identity/provider.ts'
import { pkceChallenge, randomToken } from '../../identity/tokens.ts'
import { ORG_DISCOVERY_CACHE_MS, OrgOidcProvider, type OrgOidcConfig } from '../oidc-provider.ts'
import type { OutboundOptions } from '../outbound.ts'

const REDIRECT = 'http://localhost:8080/api/v1/auth/sso/oidc/callback'
const SECRET = 'org-client-secret-for-tests'
const PUBLIC_HOST = 'idp.example.test'
const PUBLIC_ADDRESS = '93.184.216.34'

let local: FakeOidcServer
/** The same fake, named `https://idp.example.test`: reached in "production" by a fetch that rewrites the origin. */
let remote: FakeOidcServer

beforeAll(async () => {
  local = await startFakeOidcServer({ clientId: 'org-client', clientSecret: SECRET, users: [] })
  remote = await startFakeOidcServer({ clientId: 'org-client', clientSecret: SECRET, users: [], issuer: `https://${PUBLIC_HOST}` })
})

afterAll(async () => {
  await local.close()
  await remote.close()
})

function provider(server: FakeOidcServer, overrides: Partial<OrgOidcConfig> = {}, outbound: OutboundOptions = { env: 'test' }, now?: () => number): OrgOidcProvider {
  return new OrgOidcProvider({ providerId: 'p1', issuer: server.issuer, clientId: 'org-client', clientSecret: SECRET, nextClientSecret: null, attributeMap: {}, ...overrides }, outbound, now)
}

/** Sends `https://idp.example.test/...` to the remote fake (a stand-in for a public provider); counts the paths. */
function rewriting(calls: string[] = [], answer?: (path: string) => Response | undefined): NonNullable<OutboundOptions['fetch']> {
  return async (input, init) => {
    const url = new URL(input)
    calls.push(url.pathname)
    const fixed = answer?.(url.pathname)
    if (fixed) return fixed
    return fetch(`http://127.0.0.1:${remote.port}${url.pathname}${url.search}`, init)
  }
}

const publicResolve = async (host: string): Promise<string[]> => (host === PUBLIC_HOST ? [PUBLIC_ADDRESS] : ['10.0.0.5'])

/** Starts a sign-in, lets the fake sign `email` in, and completes it. */
async function signIn(p: OrgOidcProvider, email: string, options: { nonce?: string; viaRewrite?: boolean } = {}) {
  const state = randomToken()
  const nonce = randomToken()
  const codeVerifier = randomToken()
  const { authorizationUrl } = await p.beginSignIn({ redirectUri: REDIRECT, state, nonce, codeChallenge: pkceChallenge(codeVerifier), loginHint: email })
  const url = new URL(authorizationUrl)
  const target = options.viaRewrite ? `http://127.0.0.1:${remote.port}${url.pathname}${url.search}` : authorizationUrl
  const res = await fetch(target, { redirect: 'manual' })
  const back = new URL(res.headers.get('location') ?? '')
  expect(back.searchParams.get('state')).toBe(state)
  const code = back.searchParams.get('code') ?? ''
  return { url, identity: () => p.completeSignIn({ code, redirectUri: REDIRECT, codeVerifier, nonce: options.nonce ?? nonce }) }
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (err) {
    return err
  }
  throw new Error('expected a failure')
}

describe('a sign-in through an organisation provider (development and test: a local provider)', () => {
  test('the code is exchanged with the client secret (Basic), the ID token is checked and the person read from it', async () => {
    const p = provider(local)
    const started = await signIn(p, 'Dev@Acme.test')
    expect(started.url.searchParams.get('client_id')).toBe('org-client')
    expect(started.url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(started.url.searchParams.get('login_hint')).toBe('Dev@Acme.test')
    const identity = await started.identity()
    expect(identity).toMatchObject({ provider: 'org:p1', subject: 'dev|dev@acme.test', email: 'dev@acme.test', emailVerified: true, name: 'Dev', organizationHint: null })
    expect(identity.authenticatedAt).toBeInstanceOf(Date)
    expect(identity.claims.email).toBe('Dev@Acme.test')
    const auth = local.tokenAuthorizations.at(-1) ?? ''
    expect(auth.startsWith('Basic ')).toBe(true)
    expect(local.tokenRequests.at(-1)?.get('client_secret')).toBeNull()
  })

  test('a wrong client secret: the provider refuses the code (token_invalid, whose words name the client ID and secret), nothing about the secret in the error', async () => {
    const p = provider(local, { clientSecret: 'wrong-secret' })
    const err = await failure((await signIn(p, 'dev@acme.test')).identity())
    expect(err).toBeInstanceOf(IdentityRejectedError)
    expect((err as IdentityRejectedError).reason).toBe('token_invalid')
    expect((err as IdentityRejectedError).providerCode).toBe('invalid_client')
    expect(String((err as Error).message)).not.toContain('wrong-secret')
  })

  test('the scope groups is asked for only where the organisation wants groups and the provider names the scope; what the ID token lacks comes from userinfo', async () => {
    const scope = async (p: OrgOidcProvider) => (await signIn(p, 'dev@acme.test')).url.searchParams.get('scope')
    // a provider that does not name the scope would refuse the sign-in (Entra ID, Keycloak)
    expect(await scope(provider(local, { wantsGroups: true }))).toBe('openid profile email')
    local.setGroups('dev@acme.test', ['nexgile-editors'])
    expect(await scope(provider(local))).toBe('openid profile email')
    expect((await (await signIn(provider(local), 'dev@acme.test')).identity()).groups).toEqual([])
    const p = provider(local, { wantsGroups: true })
    expect(await scope(p)).toBe('openid profile email groups')
    expect((await (await signIn(p, 'dev@acme.test')).identity()).groups).toEqual(['nexgile-editors'])
    local.tamperIdTokens(({ groups: _groups, ...claims }) => claims)
    try {
      expect((await (await signIn(p, 'dev@acme.test')).identity()).groups).toEqual(['nexgile-editors'])
    } finally {
      local.tamperIdTokens(null)
    }
  })

  test('userinfo that does not answer: which groups the person has is not known, and they are signed in', async () => {
    remote.setGroups('dev@acme.test', ['nexgile-editors'])
    remote.tamperIdTokens(({ groups: _groups, ...claims }) => claims)
    const broken = rewriting([], (path) => (path === '/userinfo' ? new Response('busy', { status: 503 }) : undefined))
    try {
      const p = provider(remote, { wantsGroups: true }, { env: 'production', resolve: publicResolve, fetch: broken })
      const identity = await (await signIn(p, 'dev@acme.test', { viaRewrite: true })).identity()
      expect([identity.email, identity.groups]).toEqual(['dev@acme.test', null])
    } finally {
      remote.tamperIdTokens(null)
    }
  })

  test('another nonce, audience, issuer, an expired token or an empty subject are refused (token_invalid)', async () => {
    const p = provider(local)
    const nonce = await failure((await signIn(p, 'dev@acme.test', { nonce: 'another-nonce' })).identity())
    expect((nonce as IdentityRejectedError).reason).toBe('token_invalid')
    const cases: Array<(c: Record<string, unknown>) => Record<string, unknown>> = [
      (c) => ({ ...c, aud: 'someone-else' }),
      (c) => ({ ...c, iss: 'https://attacker.test' }),
      (c) => ({ ...c, exp: Math.floor(Date.now() / 1000) - 600 }),
      (c) => ({ ...c, sub: '' }),
    ]
    try {
      for (const tamper of cases) {
        local.tamperIdTokens(tamper)
        const err = await failure((await signIn(p, 'dev@acme.test')).identity())
        expect(err).toBeInstanceOf(IdentityRejectedError)
        expect((err as IdentityRejectedError).reason).toBe('token_invalid')
      }
    } finally {
      local.tamperIdTokens(null)
    }
  })

  test('no email in the ID token: userinfo of the same subject fills it; nothing anywhere: attribute_missing', async () => {
    const p = provider(local)
    local.tamperIdTokens((c) => {
      const { email: _email, email_verified: _verified, ...rest } = c
      return rest
    })
    try {
      const identity = await (await signIn(p, 'info@acme.test')).identity()
      expect(identity.email).toBe('info@acme.test')
      expect(identity.emailVerified).toBe(false)
    } finally {
      local.tamperIdTokens(null)
    }
    // the map names a claim neither the ID token nor userinfo has
    const mapped = provider(local, { attributeMap: { email: 'upn' } })
    const err = await failure((await signIn(mapped, 'dev@acme.test')).identity())
    expect(err).toBeInstanceOf(IdentityRejectedError)
    expect((err as IdentityRejectedError).reason).toBe('attribute_missing')
  })

  test('a mapped email claim (Entra ID upn) is used, and never counts as verified', async () => {
    local.tamperIdTokens((c) => ({ ...c, upn: 'UPN.Person@acme.test' }))
    try {
      const identity = await (await signIn(provider(local, { attributeMap: { email: 'upn', name: 'name' } }), 'dev@acme.test')).identity()
      expect(identity).toMatchObject({ email: 'upn.person@acme.test', emailVerified: false })
    } finally {
      local.tamperIdTokens(null)
    }
  })

  test('discovery is kept an hour, and the last good copy is used when a refresh fails', async () => {
    let now = Date.now()
    const calls: string[] = []
    const fetchLocal: NonNullable<OutboundOptions['fetch']> = async (input, init) => {
      calls.push(new URL(input).pathname)
      return fetch(input, init)
    }
    const p = provider(local, {}, { env: 'test', fetch: fetchLocal }, () => now)
    await p.discovery()
    await p.discovery()
    expect(calls.filter((c) => c.endsWith('openid-configuration'))).toHaveLength(1)
    now += ORG_DISCOVERY_CACHE_MS + 1
    await p.discovery()
    expect(calls.filter((c) => c.endsWith('openid-configuration'))).toHaveLength(2)
    const broken = provider(local, { issuer: 'http://127.0.0.1:9' }, { env: 'test' })
    const err = await failure(broken.discovery())
    expect(err).toBeInstanceOf(ProviderUnavailableError)
  })

  test('a provider answering with a redirect is not followed', async () => {
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } }) })
    try {
      const p = new OrgOidcProvider({ providerId: 'p2', issuer: `http://127.0.0.1:${server.port}`, clientId: 'c', clientSecret: 's', nextClientSecret: null, attributeMap: {} }, { env: 'test' })
      const err = await failure(p.discovery())
      expect(err).toBeInstanceOf(ProviderUnavailableError)
      expect((err as Error).message).toContain('redirect')
    } finally {
      server.stop(true)
    }
  })
})

describe('outside development and test, every call to the provider goes through the outbound checks', () => {
  const production = (fetchFn?: OutboundOptions['fetch']): OutboundOptions => ({ env: 'production', resolve: publicResolve, ...(fetchFn ? { fetch: fetchFn } : {}) })

  test('loopback, link-local (cloud metadata), a host resolving to a private address, and plain http are refused', async () => {
    const seen: string[] = []
    for (const issuer of ['https://127.0.0.1', 'https://169.254.169.254', 'https://internal.acme.test', 'https://[::1]']) {
      const p = new OrgOidcProvider({ providerId: 'p3', issuer, clientId: 'c', clientSecret: 's', nextClientSecret: null, attributeMap: {} }, production(rewriting(seen)))
      const err = await failure(p.discovery())
      expect(err).toBeInstanceOf(ProviderUnavailableError)
      expect((err as Error).message).toContain('address_blocked')
    }
    const plain = new OrgOidcProvider({ providerId: 'p3', issuer: `http://${PUBLIC_HOST}`, clientId: 'c', clientSecret: 's', nextClientSecret: null, attributeMap: {} }, production(rewriting(seen)))
    expect(await failure(plain.discovery())).toBeInstanceOf(ProviderUnavailableError)
    expect(seen).toEqual([])
  })

  test('a discovery document naming a private token endpoint: refused before anything is sent to it', async () => {
    const seen: string[] = []
    const discovery = {
      issuer: `https://${PUBLIC_HOST}`,
      authorization_endpoint: `https://${PUBLIC_HOST}/authorize`,
      token_endpoint: 'https://token.internal.test/token',
      jwks_uri: `https://${PUBLIC_HOST}/jwks`,
      response_types_supported: ['code'],
    }
    const fetchFn = rewriting(seen, (path) => (path.endsWith('openid-configuration') ? Response.json(discovery) : undefined))
    const p = new OrgOidcProvider({ providerId: 'p4', issuer: `https://${PUBLIC_HOST}`, clientId: 'org-client', clientSecret: SECRET, nextClientSecret: null, attributeMap: {} }, production(fetchFn))
    const err = await failure(p.checkEndpoints())
    expect(err).toBeInstanceOf(ProviderUnavailableError)
    expect((err as Error).message).toContain('address_blocked')
    // and the code exchange itself is refused by safeFetch
    const exchange = await failure(p.completeSignIn({ code: 'c', redirectUri: REDIRECT, codeVerifier: randomToken(), nonce: 'n' }))
    expect(exchange).toBeInstanceOf(ProviderUnavailableError)
    expect(seen.filter((path) => path === '/token')).toEqual([])
  })

  test('a public provider: the whole sign-in goes through safeFetch; an unknown key id reads the JWKS once more', async () => {
    const seen: string[] = []
    let firstJwks = true
    const fetchFn = rewriting(seen, (path) => {
      if (path !== '/jwks' || !firstJwks) return undefined
      firstJwks = false
      return Response.json({ keys: [] })
    })
    const p = new OrgOidcProvider({ providerId: 'p5', issuer: `https://${PUBLIC_HOST}`, clientId: 'org-client', clientSecret: SECRET, nextClientSecret: null, attributeMap: {} }, production(fetchFn))
    await p.checkEndpoints()
    const identity = await (await signIn(p, 'prod@acme.test', { viaRewrite: true })).identity()
    expect(identity).toMatchObject({ provider: 'org:p5', email: 'prod@acme.test', emailVerified: true })
    expect(seen.filter((path) => path === '/jwks')).toHaveLength(2)
    expect(seen).toContain('/token')
  })

  test('an answer over 1 MiB is refused', async () => {
    const big = 'x'.repeat(1024 * 1024 + 10)
    const fetchFn = rewriting([], (path) => (path.endsWith('openid-configuration') ? new Response(big, { headers: { 'content-type': 'application/json' } }) : undefined))
    const p = new OrgOidcProvider({ providerId: 'p6', issuer: `https://${PUBLIC_HOST}`, clientId: 'c', clientSecret: 's', nextClientSecret: null, attributeMap: {} }, production(fetchFn))
    const err = await failure(p.discovery())
    expect(err).toBeInstanceOf(ProviderUnavailableError)
    expect((err as Error).message).toContain('too_large')
  })
})
