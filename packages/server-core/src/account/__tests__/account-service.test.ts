import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateKeyPair, SignJWT } from 'jose'
import type { NexgileAccountStatus } from '@nexgile/shared/account/types'
import type { StoredCredential } from '@nexgile/shared/credentials'
import { NexgileAccountService, type AccountCredentialStore } from '../account-service'
import { assertSecureUrl, discover, parseLicense, profileFromClaims, resolveAccountServer, verifyIdToken } from '../oidc'
import { startFakeOidcServer, type FakeOidcOptions, type FakeOidcServer } from './fake-oidc-server'

class MemoryCredentials implements AccountCredentialStore {
  value: StoredCredential | null = null
  async get() { return this.value }
  async set(credential: StoredCredential) { this.value = credential }
  async delete() { this.value = null }
}

/** A browser that follows the authorize URL to the app's loopback callback. */
function fakeBrowser(transform?: (location: URL) => URL) {
  const opened: string[] = []
  const openUrl = async (url: string) => {
    opened.push(url)
    void (async () => {
      const res = await fetch(url, { redirect: 'manual' })
      let location = new URL(res.headers.get('location')!)
      if (transform) location = transform(location)
      await fetch(location)
    })()
  }
  return { opened, openUrl }
}

let dir: string
let provider: FakeOidcServer
let credentials: MemoryCredentials
let changes: NexgileAccountStatus[]
let now: number

async function setUp(options: FakeOidcOptions = {}) {
  provider = await startFakeOidcServer(options)
}

function service(extra: Partial<ConstructorParameters<typeof NexgileAccountService>[0]> = {}) {
  return new NexgileAccountService({
    configDir: () => dir,
    credentials,
    env: { NEXGILE_ACCOUNT_ISSUER: provider.issuer },
    now: () => now,
    onChange: status => changes.push(status),
    ...extra,
  })
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nexgile-account-'))
  credentials = new MemoryCredentials()
  changes = []
  now = Date.now()
})

afterEach(async () => {
  await provider?.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('sign in', () => {
  it('signs in through the browser with PKCE and a loopback redirect, and reads the license', async () => {
    await setUp()
    const browser = fakeBrowser()
    const account = service({ openUrl: browser.openUrl })

    const result = await account.signIn()
    expect(result.error).toBeUndefined()
    expect(result.ok).toBe(true)
    expect(result.status.signedIn).toBe(true)
    expect(result.status.account).toEqual({
      id: 'user-123', email: 'dev@example.com', emailVerified: true, name: 'Dev User',
      organization: { id: 'org-1', name: 'Example Org' },
    })
    expect(result.status.license).toEqual({
      status: 'active', plan: 'Pro', expiresAt: '2099-01-01T00:00:00.000Z', seats: 5, features: ['agents'], source: 'license_endpoint',
    })

    // The authorize request: code flow, PKCE S256, nonce, loopback redirect, offline access
    expect(browser.opened).toHaveLength(1)
    const authorize = provider.authorizeRequests[0]!
    expect(authorize.get('response_type')).toBe('code')
    expect(authorize.get('client_id')).toBe('nexgile-desktop')
    expect(authorize.get('code_challenge_method')).toBe('S256')
    expect(authorize.get('nonce')).toBeTruthy()
    expect(authorize.get('scope')).toBe('openid profile email offline_access')
    expect(authorize.get('redirect_uri')).toMatch(/^http:\/\/localhost:\d+\/callback$/)
    expect(provider.tokenRequests[0]!.get('code_verifier')).toBeTruthy()

    // Tokens are in the credential store; account.json holds no secrets
    expect(credentials.value?.value).toBeTruthy()
    expect(credentials.value?.refreshToken).toBeTruthy()
    expect(credentials.value?.idToken).toBeTruthy()
    const saved = readFileSync(join(dir, 'account.json'), 'utf-8')
    expect(saved).not.toContain(credentials.value!.value)
    expect(saved).not.toContain(credentials.value!.refreshToken!)
    expect(JSON.parse(saved).profile.id).toBe('user-123')

    expect(account.signedInAccount()).toEqual({ id: 'user-123', email: 'dev@example.com' })
    expect(changes.at(-1)?.signedIn).toBe(true)
  })

  it('reads the license from the ID token when there is no license endpoint', async () => {
    await setUp({ license: null, idTokenLicense: { status: 'trial', plan: 'Team', expiresAt: '2099-06-01T00:00:00Z' } })
    const result = await service({ openUrl: fakeBrowser().openUrl }).signIn()
    expect(result.status.license).toEqual({ status: 'trial', plan: 'Team', expiresAt: '2099-06-01T00:00:00.000Z', source: 'id_token' })
  })

  it('reports no license when the server has none', async () => {
    await setUp({ license: null })
    const result = await service({ openUrl: fakeBrowser().openUrl }).signIn()
    expect(result.ok).toBe(true)
    expect(result.status.license).toEqual({ status: 'none', source: 'id_token' })
  })

  it('treats "access denied" in the browser as a canceled sign-in', async () => {
    await setUp({ deny: true })
    const result = await service({ openUrl: fakeBrowser().openUrl }).signIn()
    expect(result).toEqual(expect.objectContaining({ ok: false, canceled: true }))
    expect(result.status.signedIn).toBe(false)
    expect(credentials.value).toBeNull()
  })

  it('rejects a callback whose state does not match', async () => {
    await setUp()
    const browser = fakeBrowser(location => {
      location.searchParams.set('state', 'forged')
      return location
    })
    const result = await service({ openUrl: browser.openUrl, signInTimeoutMs: 300 }).signIn()
    expect(result.ok).toBe(false)
    expect(result.error).toContain('timed out')
    expect(credentials.value).toBeNull()
    expect(provider.tokenRequests).toHaveLength(0)
  })

  it('goes on waiting for its own answer when another page opens the address first', async () => {
    await setUp()
    const answers: number[] = []
    const browser = fakeBrowser()
    const result = await service({
      openUrl: async (url) => {
        const address = new URL(new URL(url).searchParams.get('redirect_uri')!)
        for (const query of ['code=theirs&state=forged', 'code=theirs', 'error=access_denied&state=forged']) {
          address.search = query
          answers.push((await fetch(address)).status)
        }
        await browser.openUrl(url)
      },
    }).signIn()
    expect(answers).toEqual([400, 400, 400])
    expect(result.ok).toBe(true)
    expect(provider.tokenRequests).toHaveLength(1)
  })

  it('can be canceled while the browser is open', async () => {
    await setUp()
    const account = service({ openUrl: async () => {} })
    const pending = account.signIn()
    await Bun.sleep(50)
    expect(account.status().signInPending).toBe(true)
    account.cancelSignIn()
    const result = await pending
    expect(result.canceled).toBe(true)
    expect(account.status().signInPending).toBe(false)
  })

  it('times out when the browser never comes back', async () => {
    await setUp()
    const result = await service({ openUrl: async () => {}, signInTimeoutMs: 100 }).signIn()
    expect(result.ok).toBe(false)
    expect(result.error).toContain('timed out')
  })

  it('startSignIn returns once the browser is open and finishes in the background', async () => {
    await setUp()
    const account = service({ openUrl: fakeBrowser().openUrl })
    const started = await account.startSignIn()
    expect(started.ok).toBe(true)
    for (let i = 0; i < 100 && account.status().signInPending; i++) await Bun.sleep(20)
    expect(account.status().signedIn).toBe(true)
  })

  it('startSignIn returns the error when the account server cannot be reached', async () => {
    await setUp()
    await provider.close()
    const result = await service({ openUrl: fakeBrowser().openUrl }).startSignIn()
    expect(result.ok).toBe(false)
    expect(result.error).toBeTruthy()
    expect(result.status.signInPending).toBe(false)
  })
})

describe('license checks', () => {
  it('refreshes an expired access token and reads the new license', async () => {
    await setUp({ accessTokenTtl: 120 })
    const account = service({ openUrl: fakeBrowser().openUrl })
    await account.signIn()
    const firstRefresh = credentials.value!.refreshToken

    provider.setLicense({ status: 'active', plan: 'Enterprise' })
    now += 10 * 60_000
    const status = await account.refresh()
    expect(status.error).toBeUndefined()
    expect(status.license?.plan).toBe('Enterprise')
    expect(provider.tokenRequests.map(r => r.get('grant_type'))).toEqual(['authorization_code', 'refresh_token'])
    expect(credentials.value!.refreshToken).not.toBe(firstRefresh)
    expect(status.licenseCheckedAt).toBe(new Date(now).toISOString())
  })

  it('renews and retries once when the license endpoint rejects the access token', async () => {
    await setUp()
    const account = service({ openUrl: fakeBrowser().openUrl })
    await account.signIn()
    provider.invalidateAccessTokens()
    const status = await account.refresh()
    expect(status.error).toBeUndefined()
    expect(status.license?.status).toBe('active')
    expect(provider.tokenRequests.at(-1)!.get('grant_type')).toBe('refresh_token')
  })

  it('asks to sign in again when the refresh token is no longer accepted', async () => {
    await setUp({ accessTokenTtl: 120 })
    const account = service({ openUrl: fakeBrowser().openUrl })
    await account.signIn()
    provider.invalidateRefreshTokens()
    now += 10 * 60_000
    const status = await account.refresh()
    expect(status.needsSignIn).toBe(true)
    expect(status.signedIn).toBe(true)
    expect(status.license?.plan).toBe('Pro')
  })

  it('keeps the saved license when the account server is unreachable', async () => {
    await setUp()
    const account = service({ openUrl: fakeBrowser().openUrl })
    await account.signIn()
    const checkedAt = account.status().licenseCheckedAt

    // A new app start (discovery not cached), with the server down
    await provider.close()
    const restarted = service()
    const status = await restarted.refresh()
    expect(status.signedIn).toBe(true)
    expect(status.offline).toBe(true)
    expect(status.license?.plan).toBe('Pro')
    expect(status.licenseCheckedAt).toBe(checkedAt)
    expect(status.error).toContain('Could not reach')
  })

  it('reports an expired license as expired', async () => {
    await setUp({ license: { status: 'active', plan: 'Pro', expires_at: '2020-01-01T00:00:00Z' } })
    const result = await service({ openUrl: fakeBrowser().openUrl }).signIn()
    expect(result.status.license?.status).toBe('expired')
  })
})

describe('saved sign-in and sign out', () => {
  it('is restored on the next start, and ignored for another account server', async () => {
    await setUp()
    await service({ openUrl: fakeBrowser().openUrl }).signIn()

    const restarted = service()
    expect((await restarted.getStatus()).account?.id).toBe('user-123')

    const other = service({ env: { NEXGILE_ACCOUNT_ISSUER: 'https://accounts.example.org' } })
    const status = await other.getStatus()
    expect(status.signedIn).toBe(false)
    expect(status.issuer).toBe('https://accounts.example.org')
    expect(status.issuerFromEnvironment).toBe(true)
  })

  it('is signed out when the token was removed from the credential store', async () => {
    await setUp()
    await service({ openUrl: fakeBrowser().openUrl }).signIn()
    credentials.value = null
    expect((await service().getStatus()).signedIn).toBe(false)
  })

  it('signs out: revokes the tokens and deletes them and the saved profile', async () => {
    await setUp()
    const account = service({ openUrl: fakeBrowser().openUrl })
    await account.signIn()
    const { value: access, refreshToken } = credentials.value!

    const status = await account.signOut()
    expect(status.signedIn).toBe(false)
    expect(status.account).toBeUndefined()
    expect(credentials.value).toBeNull()
    expect(existsSync(join(dir, 'account.json'))).toBe(false)
    expect(provider.revoked).toEqual([
      { token: refreshToken!, hint: 'refresh_token' },
      { token: access, hint: 'access_token' },
    ])
    expect(account.signedInAccount()).toBeUndefined()
    expect(changes.at(-1)?.signedIn).toBe(false)
  })

  it('signs out offline too', async () => {
    await setUp()
    const account = service({ openUrl: fakeBrowser().openUrl })
    await account.signIn()
    await provider.close()
    const status = await service().signOut()
    expect(status.signedIn).toBe(false)
    expect(credentials.value).toBeNull()
  })
})

describe('OIDC checks', () => {
  it('rejects an ID token not signed by the issuer, or with another nonce', async () => {
    await setUp()
    const discovery = await discover(provider.issuer)
    const { privateKey } = await generateKeyPair('RS256')
    const forged = await new SignJWT({ nonce: 'n' })
      .setProtectedHeader({ alg: 'RS256', kid: 'fake-key-1' })
      .setIssuer(provider.issuer).setAudience('nexgile-desktop').setSubject('attacker')
      .setIssuedAt().setExpirationTime('1h').sign(privateKey)
    await expect(verifyIdToken(forged, { discovery, clientId: 'nexgile-desktop', nonce: 'n' })).rejects.toThrow('not valid')

    // A genuine token for another sign-in (different nonce) is rejected too
    const account = service({ openUrl: fakeBrowser().openUrl })
    await account.signIn()
    await expect(verifyIdToken(credentials.value!.idToken!, { discovery, clientId: 'nexgile-desktop', nonce: 'other' })).rejects.toThrow('nonce')
    await expect(verifyIdToken(credentials.value!.idToken!, { discovery, clientId: 'another-client' })).rejects.toThrow('not valid')
  })

  it('requires https except on this machine, and a matching issuer in discovery', async () => {
    expect(() => assertSecureUrl('http://accounts.example.com', 'x')).toThrow('https')
    expect(() => assertSecureUrl('http://127.0.0.1:8080', 'x')).not.toThrow()
    await setUp()
    await expect(discover(`${provider.issuer.replace('127.0.0.1', 'localhost')}`)).rejects.toThrow('different issuer')
  })

  it('resolves the account server from the environment', () => {
    expect(resolveAccountServer({})).toEqual({ issuer: 'https://accounts.nexgile.com', clientId: 'nexgile-desktop', issuerFromEnvironment: false })
    expect(resolveAccountServer({ NEXGILE_ACCOUNT_ISSUER: 'https://sso.example.com/', NEXGILE_ACCOUNT_CLIENT_ID: 'custom' }))
      .toEqual({ issuer: 'https://sso.example.com', clientId: 'custom', issuerFromEnvironment: true })
  })

  it('parses licenses and profiles', () => {
    const now = Date.parse('2030-01-01T00:00:00Z')
    expect(parseLicense({ status: 'TRIAL', expiresAt: 1893456000 }, 'license_endpoint', now)).toEqual({ status: 'trial', expiresAt: '2030-01-01T00:00:00.000Z', source: 'license_endpoint' })
    expect(parseLicense({ status: 'active', expires_at: '2029-12-31T00:00:00Z' }, 'license_endpoint', now)?.status).toBe('expired')
    expect(parseLicense({ status: 'weird' }, 'id_token', now)?.status).toBe('none')
    expect(parseLicense('nope', 'id_token', now)).toBeUndefined()
    // userinfo for another subject is ignored
    expect(profileFromClaims({ sub: 'a' }, { sub: 'b', email: 'b@example.com' })).toEqual({ id: 'a' })
    expect(profileFromClaims({ sub: 'a', nexgile_org: { id: 'o', name: 'Org' } })).toEqual({ id: 'a', organization: { id: 'o', name: 'Org' } })
  })
})
