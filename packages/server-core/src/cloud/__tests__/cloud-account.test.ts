/**
 * HND-03 step 3: the desktop's Nexgile Cloud account against a fake HND-06 server on 127.0.0.1 (no fetch is mocked;
 * the browser and the loopback callback are simulated).
 *
 * - Sign in asks for `/api` and `/mcp` at once and exchanges the code once, for `/api`.
 * - A callback with another `state` or `iss` ends `cancelled`, exchanges no code (counted) and stores nothing.
 * - One access token per resource; refreshes run one at a time, each with the rotated refresh token (the fake refuses a
 *   used one, as HND-06 does).
 * - A refused refresh marks the account Needs sign-in, and so does a grant revoked on the Connected apps page: `whoami`
 *   refuses the token (401), its renewal is refused, and the status reads the account fresh once the workspace's
 *   source was refused.
 * - Through `CloudSpecsService`: sign-in makes the workspace's `nexgile-specs` source (none when the allow-list
 *   refuses it), and the account's sign-out revokes its own family and every workspace source's family of that
 *   address, deletes their credentials and turns the sources off.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import type { StoredCredential } from '@nexgile/shared/credentials'
import { getSourceCredentialManager, loadSource, loadSourceConfig, saveSourceConfig } from '@nexgile/shared/sources'
import { CLOUD_SIGN_IN_MISMATCH, CloudNotSignedInError, CloudTokenRefusedError, NexgileCloudAccount, type CloudCallbackServer, type CloudProfile } from '../cloud-account'
import { CloudSpecsService } from '../cloud-specs-source'

// ---------------------------------------------------------------- the fake cloud

const cloud = {
  authorizes: [] as URL[],
  exchanges: [] as URLSearchParams[],
  refreshes: [] as URLSearchParams[],
  revoked: [] as URLSearchParams[],
  /** The family's live refresh token: a used one is refused (rotation). */
  live: '',
  n: 0,
  inFlight: 0,
  maxInFlight: 0,
  refreshDelayMs: 0,
  refuseRefresh: false,
}

let server: ReturnType<typeof Bun.serve>
let base = ''

function resetCloud(): void {
  Object.assign(cloud, { authorizes: [], exchanges: [], refreshes: [], revoked: [], live: '', n: 0, inFlight: 0, maxInFlight: 0, refreshDelayMs: 0, refuseRefresh: false })
}

async function token(form: URLSearchParams): Promise<Response> {
  if (form.get('grant_type') === 'authorization_code') {
    cloud.exchanges.push(form)
    cloud.n += 1
    cloud.live = `ngrt_${cloud.n}`
    return Response.json({ access_token: `ngat_api_${cloud.n}`, token_type: 'Bearer', expires_in: 3600, refresh_token: cloud.live })
  }
  cloud.refreshes.push(form)
  cloud.inFlight += 1
  cloud.maxInFlight = Math.max(cloud.maxInFlight, cloud.inFlight)
  try {
    if (cloud.refreshDelayMs) await Bun.sleep(cloud.refreshDelayMs)
    if (cloud.refuseRefresh || form.get('refresh_token') !== cloud.live) {
      return Response.json({ error: 'invalid_grant', error_description: 'The refresh token is not valid.' }, { status: 400 })
    }
    cloud.n += 1
    cloud.live = `ngrt_${cloud.n}`
    const kind = form.get('resource')?.endsWith('/mcp') ? 'mcp' : 'api'
    return Response.json({ access_token: `ngat_${kind}_${cloud.n}`, token_type: 'Bearer', expires_in: 3600, refresh_token: cloud.live })
  } finally {
    cloud.inFlight -= 1
  }
}

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      if (url.pathname === '/.well-known/oauth-authorization-server') {
        return Response.json({
          issuer: base,
          authorization_endpoint: `${base}/api/v1/oauth/authorize`,
          token_endpoint: `${base}/api/v1/oauth/token`,
          revocation_endpoint: `${base}/api/v1/oauth/revoke`,
          authorization_response_iss_parameter_supported: true,
          code_challenge_methods_supported: ['S256'],
        })
      }
      if (url.pathname === '/api/v1/oauth/token' && req.method === 'POST') return token(new URLSearchParams(await req.text()))
      if (url.pathname === '/api/v1/oauth/revoke' && req.method === 'POST') {
        cloud.revoked.push(new URLSearchParams(await req.text()))
        return new Response(null, { status: 200 })
      }
      return new Response('not found', { status: 404 })
    },
  })
  base = `http://127.0.0.1:${server.port}`
})

afterAll(() => {
  server.stop(true)
})

// ---------------------------------------------------------------- the account under test

let accountDir: string
let stored: StoredCredential | null
let clock: number
let callbacksClosed: number
let changes: number
/** What the simulated browser sends back to the callback for an authorize address. */
let browser: (authorize: URL) => Record<string, string>

const EDITH: CloudProfile = { email: 'editor@acme.test', name: 'Edith', organisations: [{ id: 'org_1', slug: 'acme-dev', name: 'Acme Dev' }] }
/** The tokens `whoami` was called with; it refuses those in `refusedTokens` (401), as HND-06 does after a revoke. */
let whoamiTokens: string[]
let refusedTokens: (token: string) => boolean

function makeAccount(onSignOut?: (address: string) => Promise<void>): NexgileCloudAccount {
  let answer!: (value: { query: Record<string, string> }) => void
  return new NexgileCloudAccount({
    configDir: () => accountDir,
    credentials: {
      get: async () => stored,
      set: async (credential) => { stored = credential },
      delete: async () => { stored = null },
    },
    createCallbackServer: async (): Promise<CloudCallbackServer> => ({
      url: 'http://localhost:6123',
      promise: new Promise(resolve => { answer = resolve }),
      close: () => { callbacksClosed += 1 },
    }),
    openUrl: async (url) => {
      const authorize = new URL(url)
      cloud.authorizes.push(authorize)
      answer({ query: browser(authorize) })
    },
    whoami: async (_address, token) => {
      whoamiTokens.push(token)
      if (refusedTokens(token)) throw new CloudTokenRefusedError()
      return EDITH
    },
    now: () => clock,
    onSignOut,
    onChanged: () => { changes += 1 },
  })
}

beforeEach(() => {
  resetCloud()
  accountDir = mkdtempSync(join(tmpdir(), 'hnd03-account-'))
  stored = null
  clock = Date.now()
  callbacksClosed = 0
  changes = 0
  browser = (authorize) => ({ code: 'ngac_1', state: authorize.searchParams.get('state')!, iss: base })
  whoamiTokens = []
  refusedTokens = () => false
})

describe('signing in', () => {
  it('asks for both resources once, exchanges the code for /api and keeps the refresh token', async () => {
    const account = makeAccount()
    expect(await account.signIn(base)).toEqual({ state: 'signed_in' })

    expect(cloud.authorizes).toHaveLength(1)
    expect(cloud.authorizes[0]!.searchParams.getAll('resource')).toEqual([`${base}/api`, `${base}/mcp`])
    expect(cloud.authorizes[0]!.searchParams.get('client_id')).toBe('nexgile-desktop-cloud')
    expect(cloud.exchanges).toHaveLength(1)
    expect(cloud.exchanges[0]!.get('resource')).toBe(`${base}/api`)
    expect(cloud.exchanges[0]!.get('redirect_uri')).toBe('http://localhost:6123/callback')
    expect(cloud.exchanges[0]!.get('code_verifier')).toBeTruthy()
    expect(stored).toMatchObject({ value: 'ngat_api_1', refreshToken: 'ngrt_1', clientId: 'nexgile-desktop-cloud' })
    expect(account.status()).toMatchObject({ address: base, signedIn: true, needsSignIn: false, signInPending: false })
    expect(callbacksClosed).toBe(1)
    expect(changes).toBe(1)

    // No secret in the saved file; owner-only on Linux and macOS
    const file = join(accountDir, 'cloud-account.json')
    const saved = readFileSync(file, 'utf-8')
    expect(saved).not.toContain('ngrt_')
    expect(saved).not.toContain('ngat_')
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)

    // Signed in already: nothing opens again
    expect(await account.signIn(base)).toEqual({ state: 'signed_in' })
    expect(cloud.authorizes).toHaveLength(1)
  })

  it('refuses an answer with another state: cancelled, no code exchanged, nothing stored', async () => {
    browser = () => ({ code: 'ngac_1', state: 'someone-elses-state', iss: base })
    const account = makeAccount()
    expect(await account.signIn(base)).toEqual({ state: 'cancelled', message: CLOUD_SIGN_IN_MISMATCH })
    expect(cloud.exchanges).toHaveLength(0)
    expect(stored).toBeNull()
    expect(account.status().signedIn).toBe(false)
    expect(existsSync(join(accountDir, 'cloud-account.json'))).toBe(false)
    expect(callbacksClosed).toBe(1)
  })

  it('refuses an answer from another issuer, or without the issuer the server promised', async () => {
    const account = makeAccount()
    browser = (authorize) => ({ code: 'ngac_1', state: authorize.searchParams.get('state')!, iss: 'https://evil.example' })
    expect(await account.signIn(base)).toEqual({ state: 'cancelled', message: CLOUD_SIGN_IN_MISMATCH })
    browser = (authorize) => ({ code: 'ngac_1', state: authorize.searchParams.get('state')! })
    expect(await account.signIn(base)).toEqual({ state: 'cancelled', message: CLOUD_SIGN_IN_MISMATCH })
    expect(cloud.exchanges).toHaveLength(0)
    expect(stored).toBeNull()
  })

  it('ends cancelled when the person denies, and unreachable when the cloud does not answer', async () => {
    browser = (authorize) => ({ error: 'access_denied', state: authorize.searchParams.get('state')!, iss: base })
    expect(await makeAccount().signIn(base)).toEqual({ state: 'cancelled' })
    const down = await makeAccount().signIn('http://127.0.0.1:9')
    expect(down.state).toBe('unreachable')
    expect(cloud.exchanges).toHaveLength(0)
  })
})

describe('tokens', () => {
  it('keeps one access token per resource from the same family', async () => {
    const account = makeAccount()
    await account.signIn(base)

    expect(await account.getApiToken(base)).toBe('ngat_api_1')
    expect(cloud.refreshes).toHaveLength(0)

    expect(await account.getMcpToken(base)).toBe('ngat_mcp_2')
    expect(cloud.refreshes.map(form => form.get('resource'))).toEqual([`${base}/mcp`])
    expect(cloud.refreshes[0]!.get('refresh_token')).toBe('ngrt_1')

    // Each resource keeps its own token
    expect(await account.getMcpToken(base)).toBe('ngat_mcp_2')
    expect(await account.getApiToken(base)).toBe('ngat_api_1')
    expect(cloud.refreshes).toHaveLength(1)
    // The rotated refresh token is kept; the stored access token stays the /api one
    expect(stored).toMatchObject({ value: 'ngat_api_1', refreshToken: 'ngrt_2' })

    // A token for another address is refused
    await expect(account.getApiToken('https://cloud.example.com')).rejects.toBeInstanceOf(CloudNotSignedInError)
  })

  it('refreshes one request at a time, each with the rotated refresh token', async () => {
    const account = makeAccount()
    await account.signIn(base)
    clock += 2 * 3600_000
    cloud.refreshDelayMs = 25

    const [mcp1, api1, mcp2, api2] = await Promise.all([
      account.getMcpToken(base),
      account.getApiToken(base),
      account.getMcpToken(base),
      account.getApiToken(base),
    ])
    expect(cloud.maxInFlight).toBe(1)
    // One refresh per resource: the waiting calls find the token the one before them got
    expect(cloud.refreshes).toHaveLength(2)
    expect(cloud.refreshes.map(form => form.get('refresh_token'))).toEqual(['ngrt_1', 'ngrt_2'])
    expect(mcp1).toBe(mcp2)
    expect(api1).toBe(api2)
    expect(mcp1).toStartWith('ngat_mcp_')
    expect(api1).toStartWith('ngat_api_')
    expect(stored).toMatchObject({ value: api1, refreshToken: 'ngrt_3' })
  })

  it('marks the account Needs sign-in when the server refuses the refresh', async () => {
    const account = makeAccount()
    await account.signIn(base)
    clock += 2 * 3600_000
    cloud.refuseRefresh = true
    changes = 0

    await expect(account.getApiToken(base)).rejects.toBeInstanceOf(CloudNotSignedInError)
    expect(account.status()).toMatchObject({ address: base, signedIn: false, needsSignIn: true })
    expect(changes).toBe(1)
    expect(await account.getProfile(base)).toBeNull()
  })

  it('reads the profile with a /mcp token and keeps it 10 minutes', async () => {
    const account = makeAccount()
    await account.signIn(base)
    const me = await account.getProfile(base)
    expect(me).toEqual({ email: 'editor@acme.test', name: 'Edith', organisations: [{ id: 'org_1', slug: 'acme-dev', name: 'Acme Dev' }] })
    expect(cloud.refreshes.map(form => form.get('resource'))).toEqual([`${base}/mcp`])
    expect(account.status().profile).toEqual(me!)
  })

  it('renews a token whoami refuses, and needs a sign-in when the grant was revoked', async () => {
    const account = makeAccount()
    await account.signIn(base)
    expect(await account.getProfile(base)).toEqual(EDITH)

    // This token alone ended: renewed once, then read with the new one
    refusedTokens = token => token === 'ngat_mcp_2'
    expect(await account.getProfile(base, { fresh: true })).toEqual(EDITH)
    expect(whoamiTokens).toEqual(['ngat_mcp_2', 'ngat_mcp_2', 'ngat_mcp_3'])
    expect(account.status()).toMatchObject({ signedIn: true, needsSignIn: false })

    // Revoked on the Connected apps page: every token of the grant and its refresh token are refused
    refusedTokens = () => true
    cloud.refuseRefresh = true
    changes = 0
    // The profile kept 10 minutes still answers; a fresh read finds out
    expect(await account.getProfile(base)).toEqual(EDITH)
    expect(await account.getProfile(base, { fresh: true })).toBeNull()
    expect(account.status()).toMatchObject({ address: base, signedIn: false, needsSignIn: true })
    expect(changes).toBe(1)
  })

  it('needs a sign-in when a renewed token is refused too', async () => {
    const account = makeAccount()
    await account.signIn(base)
    refusedTokens = () => true
    expect(await account.getProfile(base)).toBeNull()
    expect(whoamiTokens).toEqual(['ngat_mcp_2', 'ngat_mcp_3'])
    expect(account.status()).toMatchObject({ signedIn: false, needsSignIn: true })
  })
})

// ---------------------------------------------------------------- workspaces

const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null
let roots: { a: string; b: string; c: string }

describe('the workspaces of the account', () => {
  beforeAll(() => {
    // config.json and the credential store must be the run's throwaway ones, never a developer's
    if (!process.env.NEXGILE_CONFIG_DIR) throw new Error('Run from the repository root so the test preload sets NEXGILE_CONFIG_DIR')
    savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
    mkdirSync(CONFIG_DIR, { recursive: true })
  })

  afterAll(() => {
    if (savedConfig === null) rmSync(configFile, { force: true })
    else writeFileSync(configFile, savedConfig)
  })

  beforeEach(() => {
    roots = {
      a: mkdtempSync(join(tmpdir(), 'hnd03-ws-a-')),
      b: mkdtempSync(join(tmpdir(), 'hnd03-ws-b-')),
      c: mkdtempSync(join(tmpdir(), 'hnd03-ws-c-')),
    }
    writeFileSync(configFile, JSON.stringify({
      workspaces: [
        { id: 'ws-a', name: 'Alpha', slug: 'alpha', rootPath: roots.a, createdAt: 1 },
        { id: 'ws-b', name: 'Beta', slug: 'beta', rootPath: roots.b, createdAt: 2 },
        { id: 'ws-c', name: 'Gamma', slug: 'gamma', rootPath: roots.c, createdAt: 3 },
      ],
      activeWorkspaceId: 'ws-a',
    }))
  })

  function service(account: NexgileCloudAccount, notAllowed: () => string | null = () => null) {
    return new CloudSpecsService({ account, env: {}, notAllowed })
  }

  /** What `performOAuth` leaves after the source's own sign-in. */
  async function sourceSignedIn(root: string, refreshToken: string): Promise<void> {
    const source = loadSource(root, 'nexgile-specs')!
    await getSourceCredentialManager().save(source, { value: `at-${refreshToken}`, refreshToken, clientId: 'nexgile-desktop-cloud', tokenType: 'Bearer', expiresAt: Date.now() + 3600_000 })
    saveSourceConfig(root, { ...loadSourceConfig(root, 'nexgile-specs')!, isAuthenticated: true, connectionStatus: 'connected' })
  }

  it('signs a workspace in: the account first, then an enabled nexgile-specs source with the known client', async () => {
    const specs = service(makeAccount())
    expect(await specs.signIn('ws-a', `${base}/`)).toEqual({ state: 'source_ready', sourceSlug: 'nexgile-specs' })
    const config = loadSourceConfig(roots.a, 'nexgile-specs')!
    expect(config).toMatchObject({
      name: 'Nexgile Specs',
      type: 'mcp',
      enabled: true,
      mcp: { transport: 'http', url: `${base}/mcp`, authType: 'oauth', scopes: ['specs:read', 'specs:write'], oauthClientId: 'nexgile-desktop-cloud' },
    })
    expect(cloud.authorizes).toHaveLength(1)

    await sourceSignedIn(roots.a, 'src-rt-a')
    const status = await specs.getStatus('ws-a')
    expect(status).toMatchObject({
      address: base,
      addressFrom: 'settings',
      account: { address: base, signedIn: true },
      source: { slug: 'nexgile-specs', state: 'signed_in', enabled: true },
      me: { email: 'editor@acme.test' },
      workspaces: [{ id: 'ws-a', name: 'Alpha', signedIn: true, current: true }],
    })

    // A second workspace reuses the account: no second consent page
    expect(await specs.signIn('ws-b', base)).toEqual({ state: 'source_ready', sourceSlug: 'nexgile-specs' })
    expect(cloud.authorizes).toHaveLength(1)
  })

  it('makes no source and opens no browser when the organisation blocks the cloud', async () => {
    const specs = service(makeAccount(), () => 'Your organisation does not allow this MCP server.')
    expect(await specs.signIn('ws-a', base)).toEqual({ state: 'blocked', message: 'Your organisation does not allow this MCP server.' })
    expect(loadSourceConfig(roots.a, 'nexgile-specs')).toBeNull()
    expect(cloud.authorizes).toHaveLength(0)
  })

  it("signing out of the account revokes its family and every workspace source's family of that address", async () => {
    let specs!: CloudSpecsService
    const account = makeAccount(address => specs.signOutWorkspacesOf(address))
    specs = service(account)
    await specs.signIn('ws-a', base)
    await sourceSignedIn(roots.a, 'src-rt-a')
    await specs.signIn('ws-b', base)
    await sourceSignedIn(roots.b, 'src-rt-b')
    // Gamma's Specs source is another cloud's: it stays
    saveSourceConfig(roots.c, { id: 'nexgile-specs_c', name: 'Nexgile Specs', slug: 'nexgile-specs', enabled: true, provider: 'nexgile', type: 'mcp', mcp: { transport: 'http', url: 'http://127.0.0.1:9/mcp', authType: 'oauth', oauthClientId: 'nexgile-desktop-cloud' }, isAuthenticated: true, createdAt: 1, updatedAt: 1 })
    await getSourceCredentialManager().save(loadSource(roots.c, 'nexgile-specs')!, { value: 'at-c', refreshToken: 'src-rt-c', clientId: 'nexgile-desktop-cloud' })
    const accountRefresh = stored!.refreshToken

    const after = await specs.signOutAccount('ws-a')

    const revoked = cloud.revoked.map(form => ({ token: form.get('token'), hint: form.get('token_type_hint'), client: form.get('client_id') }))
    expect(revoked).toContainEqual({ token: accountRefresh!, hint: 'refresh_token', client: 'nexgile-desktop-cloud' })
    expect(revoked).toContainEqual({ token: 'src-rt-a', hint: 'refresh_token', client: 'nexgile-desktop-cloud' })
    expect(revoked).toContainEqual({ token: 'src-rt-b', hint: 'refresh_token', client: 'nexgile-desktop-cloud' })
    expect(revoked.map(r => r.token)).not.toContain('src-rt-c')

    for (const root of [roots.a, roots.b]) {
      expect(loadSourceConfig(root, 'nexgile-specs')).toMatchObject({ enabled: false, isAuthenticated: false })
      expect(await getSourceCredentialManager().load(loadSource(root, 'nexgile-specs')!)).toBeNull()
    }
    expect(loadSourceConfig(roots.c, 'nexgile-specs')).toMatchObject({ enabled: true })
    expect(await getSourceCredentialManager().load(loadSource(roots.c, 'nexgile-specs')!)).toMatchObject({ refreshToken: 'src-rt-c' })

    expect(stored).toBeNull()
    expect(existsSync(join(accountDir, 'cloud-account.json'))).toBe(false)
    expect(after).toMatchObject({ account: { signedIn: false }, source: { enabled: false } })
  })

  it("signing one workspace out keeps the account and the other workspace's source", async () => {
    const specs = service(makeAccount())
    await specs.signIn('ws-a', base)
    await sourceSignedIn(roots.a, 'src-rt-a')
    await specs.signIn('ws-b', base)
    await sourceSignedIn(roots.b, 'src-rt-b')

    const status = await specs.signOut('ws-a')
    expect(cloud.revoked.map(form => form.get('token'))).toEqual(['src-rt-a'])
    // A workspace signed out was not refused: the profile kept 10 minutes answers
    expect(whoamiTokens).toHaveLength(1)
    expect(status).toMatchObject({ account: { signedIn: true }, source: { state: 'needs_sign_in', enabled: false } })
    expect(status.workspaces).toEqual([
      { id: 'ws-a', name: 'Alpha', signedIn: false, current: true },
      { id: 'ws-b', name: 'Beta', signedIn: true, current: false },
    ])
  })

  it('the status reads the account again once the cloud refused the workspace source (grant revoked on the web)', async () => {
    const account = makeAccount()
    const specs = service(account)
    await specs.signIn('ws-a', base)
    await sourceSignedIn(roots.a, 'src-rt-a')
    expect(await specs.getStatus('ws-a')).toMatchObject({ account: { signedIn: true }, source: { state: 'signed_in' }, me: { email: 'editor@acme.test' } })
    expect(whoamiTokens).toHaveLength(1)

    // Revoked on the Connected apps page; the Work items view's next call got 401 and marked the source
    refusedTokens = () => true
    cloud.refuseRefresh = true
    getSourceCredentialManager().markSourceNeedsReauth(loadSource(roots.a, 'nexgile-specs')!, 'Nexgile Cloud refused the sign-in. Sign in again.')

    const status = await specs.getStatus('ws-a')
    expect(status).toMatchObject({ account: { address: base, signedIn: false, needsSignIn: true }, source: { state: 'needs_sign_in', enabled: true } })
    expect(status.me).toBeUndefined()
  })
})
