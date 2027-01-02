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
import { setCloudSettings } from '@nexgile/shared/config'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import type { StoredCredential } from '@nexgile/shared/credentials'
import { getSourceCredentialManager, loadSource, loadSourceConfig, saveSourceConfig } from '@nexgile/shared/sources'
import { CLOUD_SIGN_IN_MISMATCH, CloudNotSignedInError, CloudTokenRefusedError, NexgileCloudAccount, type CloudCallbackServer, type CloudProfile } from '../cloud-account'
import { CloudOAuthError } from '../cloud-oauth'
import { CloudSpecsService } from '../cloud-specs-source'
import { cloudWorkspaceChoiceOf } from '../../handlers/rpc/cloud-specs'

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
  /** `GET /api/v1/orgs/:orgId/workspaces` (HND-05): the bearer tokens it saw, and an answer per organisation. */
  listed: [] as string[],
  workspaces: {} as Record<string, unknown[] | number>,
  /** `POST …/workspaces/:workspaceId/tunnels` (CLI-4): what came, and the answer. */
  tunnelsAsked: [] as Array<{ path: string; bearer: string; body: unknown }>,
  tunnels: null as Response | null,
}

let server: ReturnType<typeof Bun.serve>
let base = ''

function resetCloud(): void {
  Object.assign(cloud, { authorizes: [], exchanges: [], refreshes: [], revoked: [], live: '', n: 0, inFlight: 0, maxInFlight: 0, refreshDelayMs: 0, refuseRefresh: false, listed: [], workspaces: {}, tunnelsAsked: [], tunnels: null })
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
    const resource = form.get('resource') ?? ''
    const kind = resource.endsWith('/mcp') ? 'mcp' : resource.endsWith('/gateway') ? 'gateway' : 'api'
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
      const list = /^\/api\/v1\/orgs\/([^/]+)\/workspaces$/.exec(url.pathname)
      if (list && req.method === 'GET') {
        cloud.listed.push(req.headers.get('authorization') ?? '')
        const answer = cloud.workspaces[list[1]!] ?? []
        if (typeof answer === 'number') return Response.json({ error: { code: answer === 401 ? 'unauthenticated' : 'forbidden', message: 'Refused.', requestId: 'r-1' } }, { status: answer })
        // pages, as the platform has them
        const [from, limit] = [Number(url.searchParams.get('cursor') ?? 0), Number(url.searchParams.get('limit') ?? 50)]
        return Response.json({ items: answer.slice(from, from + limit), nextCursor: answer.length > from + limit ? String(from + limit) : null })
      }
      if (/^\/api\/v1\/orgs\/[^/]+\/workspaces\/[^/]+\/tunnels$/.test(url.pathname) && req.method === 'POST') {
        cloud.tunnelsAsked.push({ path: url.pathname, bearer: req.headers.get('authorization') ?? '', body: await req.json() })
        return cloud.tunnels!
      }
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
const ORG_A = '01936f3c-7a2b-7c4d-8e5f-60718293a4b1'
const ORG_B = '01936f3c-7a2b-7c4d-8e5f-60718293a4b2'
/** Whom `whoami` answers (EDITH unless a test says otherwise). */
let whoamiProfile: CloudProfile
/** The tokens `whoami` was called with; it refuses those in `refusedTokens` (401), as HND-06 does after a revoke. */
let whoamiTokens: string[]
let refusedTokens: (token: string) => boolean
/** Set: `whoami` cannot reach the cloud (a network failure). */
let whoamiDown: Error | null
/** Nothing that is asked about tunnels gets an answer. */
let tunnelsDown: boolean
const logged: string[] = []

function makeAccount(onSignOut?: (address: string) => Promise<void>): NexgileCloudAccount {
  let answer!: (value: { query: Record<string, string> }) => void
  let awaitedState: string | undefined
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
      expectState: (state) => { awaitedState = state },
      close: () => { callbacksClosed += 1 },
    }),
    openUrl: async (url) => {
      const authorize = new URL(url)
      cloud.authorizes.push(authorize)
      expect(awaitedState).toBe(authorize.searchParams.get('state')!)
      answer({ query: browser(authorize) })
    },
    whoami: async (_address, token) => {
      whoamiTokens.push(token)
      if (whoamiDown) throw whoamiDown
      if (refusedTokens(token)) throw new CloudTokenRefusedError()
      return whoamiProfile
    },
    now: () => clock,
    fetch: ((input: Request | string | URL, init?: RequestInit) => {
      if (tunnelsDown && String(input instanceof Request ? input.url : input).endsWith('/tunnels')) return Promise.reject(new TypeError('fetch failed'))
      return fetch(input, init)
    }) as typeof fetch,
    log: { info: (message) => void logged.push(message), warn: (message) => void logged.push(message) },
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
  whoamiDown = null
  tunnelsDown = false
  logged.length = 0
  whoamiProfile = EDITH
})

describe('signing in', () => {
  it('asks for the three resources and scopes once, exchanges the code for /api and keeps the refresh token', async () => {
    const account = makeAccount()
    expect(await account.signIn(base)).toEqual({ state: 'signed_in' })

    expect(cloud.authorizes).toHaveLength(1)
    expect(cloud.authorizes[0]!.searchParams.getAll('resource')).toEqual([`${base}/api`, `${base}/mcp`, `${base}/gateway`])
    expect(cloud.authorizes[0]!.searchParams.get('scope')).toBe('specs:read specs:write workspaces:connect skills:read skills:write')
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

  it('once more at the same address (USE-2): the one before ends only when the new one is there, and one that nobody finishes takes nothing away', async () => {
    const account = makeAccount()
    await account.signIn(base)
    browser = (authorize) => ({ error: 'access_denied', state: authorize.searchParams.get('state')!, iss: base })
    expect(await account.signIn(base, { again: true })).toEqual({ state: 'cancelled' })
    expect(cloud.authorizes).toHaveLength(2)
    expect(cloud.revoked).toEqual([])
    expect(stored).toMatchObject({ refreshToken: 'ngrt_1' })
    expect(account.status()).toMatchObject({ address: base, signedIn: true, needsSignIn: false, signInPending: false })

    browser = (authorize) => ({ code: 'ngac_2', state: authorize.searchParams.get('state')!, iss: base })
    expect(await account.signIn(base, { again: true })).toEqual({ state: 'signed_in' })
    expect(stored).toMatchObject({ value: 'ngat_api_2', refreshToken: 'ngrt_2' })
    expect(cloud.revoked.map((form) => form.get('token'))).toEqual(['ngrt_1'])
    // what was asked with the sign-in of before is not used any more
    expect(await account.getApiToken(base)).toBe('ngat_api_2')
  })

  it('once more where the sign-in had ended: there is nothing to give back', async () => {
    const account = makeAccount()
    await account.signIn(base)
    cloud.refuseRefresh = true
    clock += 2 * 60 * 60_000
    await account.getApiToken(base).catch(() => undefined)
    expect(account.status().needsSignIn).toBe(true)
    expect(await account.signIn(base, { again: true })).toEqual({ state: 'signed_in' })
    expect(account.status()).toMatchObject({ signedIn: true, needsSignIn: false })
    expect(cloud.revoked).toEqual([])
  })
})

describe('tokens', () => {
  it('renews the /mcp token that the platform refused, and leaves the others and a newer one (CWK-1)', async () => {
    const account = makeAccount()
    await account.signIn(base)
    const first = await account.getMcpToken(base)
    const api = await account.getApiToken(base)
    account.mcpTokenRefused(first)
    const second = await account.getMcpToken(base)
    expect(second).not.toBe(first)
    // A late refusal of the old one does not throw the new one away
    account.mcpTokenRefused(first)
    expect([await account.getMcpToken(base), await account.getApiToken(base)]).toEqual([second, api])
  })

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

  it('lists the cloud workspaces at the address in force (HND-05): none without an address, a sign-in first, then the list', async () => {
    const account = makeAccount()
    const specs = service(account)
    expect(await specs.listWorkspaces()).toEqual({ state: 'no_address', address: null })
    setCloudSettings({ address: base })
    expect(await specs.listWorkspaces()).toEqual({ state: 'needs_sign_in', address: base })
    expect(cloud.listed).toEqual([])
    await account.signIn(base)
    whoamiProfile = { ...EDITH, organisations: [{ id: ORG_A, slug: 'acme-dev', name: 'Acme Dev' }] }
    cloud.workspaces[ORG_A] = [workspaceJson('01936f3c-7a2b-7c4d-8e5f-60718293a4c1', 'hello-world', 'owner')]
    expect(await specs.listWorkspaces()).toEqual({
      state: 'ok',
      address: base,
      organisations: [{ id: ORG_A, slug: 'acme-dev', name: 'Acme Dev', workspaces: [{ id: '01936f3c-7a2b-7c4d-8e5f-60718293a4c1', name: 'hello-world', state: 'running', role: 'owner' }] }],
    })
  })

  it('no gateway token while the cloud is away: the error says so, and only a sign-in that is missing or refused asks for one (#2305)', async () => {
    setCloudSettings({ address: base })
    const said = (error: unknown) => new CloudSpecsService({ account: { getGatewayToken: async () => { throw error } } as unknown as NexgileCloudAccount, env: {}, notAllowed: () => null })
      .gatewayToken(base).then(() => null, (e: Error & { data?: unknown }) => [e.message, e.data])
    for (const away of [new TypeError('fetch failed'), new DOMException('The operation timed out.', 'TimeoutError'), new CloudOAuthError('Renewing failed: HTTP 503', undefined, 503), new CloudOAuthError('Renewing failed', undefined, 429)]) {
      expect(await said(away)).toEqual([`Could not reach Nexgile Cloud at ${base}.`, { isAway: true }])
    }
    for (const missing of [new CloudNotSignedInError(), new CloudOAuthError('Renewing failed', 'invalid_target', 400)]) expect(await said(missing)).toEqual([missing.message, undefined])
  })

  it('opening a cloud workspace (HND-05): the account signs in alone, a gateway token only for the address in force, and one local entry per cloud workspace', async () => {
    const account = makeAccount()
    const lines: string[] = []
    const specs = new CloudSpecsService({ account, env: {}, notAllowed: () => null, log: { info: (m: string) => { lines.push(m) }, warn: (m: string) => { lines.push(m) } } })
    expect(await specs.signInAccount()).toEqual({ state: 'no_address' })
    setCloudSettings({ address: base })
    expect(await specs.signInAccount()).toEqual({ state: 'signed_in' })
    expect(cloud.authorizes).toHaveLength(1)
    // No workspace source was made: the account alone
    for (const root of Object.values(roots)) expect(loadSourceConfig(root, 'nexgile-specs')).toBeNull()

    const token = await specs.gatewayToken(base)
    expect(token.token).toMatch(/^ngat_gateway_/)
    expect((await specs.gatewayToken(base)).token).toBe(token.token)
    // fresh: the gateway refused it, so it is not handed out again
    expect((await specs.gatewayToken(base, { fresh: true })).token).not.toBe(token.token)
    await expect(specs.gatewayToken('https://other.example')).rejects.toBeInstanceOf(CloudNotSignedInError)
    // Each one is logged under [cloud-workspace], the renewal after 4106 too, and never with its token
    const tokenLines = lines.filter(line => line.startsWith('[cloud-workspace]'))
    expect(tokenLines).toHaveLength(4)
    expect(tokenLines[2]).toContain('renewed after 4106')
    expect(tokenLines.join('\n')).not.toContain('ngat_')

    const choice = { orgId: ORG_A, orgName: 'Acme Dev', workspaceId: '01936f3c-7a2b-7c4d-8e5f-60718293a4c1', name: 'Hello World' }
    // A folder of that name is already there (a removed workspace's): the new one gets its own
    const parent = join(CONFIG_DIR, 'workspaces')
    mkdirSync(join(parent, 'hello-world'), { recursive: true })
    const added = specs.addCloudWorkspace(choice)
    expect(added).toMatchObject({ name: 'Hello World', cloud: { apiUrl: base, orgId: ORG_A, orgName: 'Acme Dev', workspaceId: choice.workspaceId } })
    expect(added.rootPath).toBe(join(parent, 'hello-world-2', '.nexgile'))
    expect(statSync(added.rootPath).isDirectory()).toBe(true)
    expect(specs.addCloudWorkspace(choice).id).toBe(added.id)
    const saved = JSON.parse(readFileSync(configFile, 'utf-8')).workspaces.filter((w: { cloud?: unknown }) => w.cloud)
    expect(saved).toHaveLength(1)
    rmSync(join(parent, 'hello-world'), { recursive: true, force: true })
    rmSync(join(parent, 'hello-world-2'), { recursive: true, force: true })
  })

  it('the Add workspace step\'s choice is checked before anything is written', () => {
    const ok = { orgId: ORG_A.toUpperCase(), orgName: ' Acme Dev ', workspaceId: '01936f3c-7a2b-7c4d-8e5f-60718293a4c1', name: 'hello-world' }
    expect(cloudWorkspaceChoiceOf(ok)).toEqual({ orgId: ORG_A, orgName: 'Acme Dev', workspaceId: ok.workspaceId, name: 'hello-world' })
    expect(() => cloudWorkspaceChoiceOf({ ...ok, workspaceId: '../x' })).toThrow('not an id')
    expect(() => cloudWorkspaceChoiceOf({ ...ok, name: '' })).toThrow('missing')
    expect(() => cloudWorkspaceChoiceOf({ ...ok, name: 'n'.repeat(201) })).toThrow('too long')
    expect(() => cloudWorkspaceChoiceOf(null)).toThrow()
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

  it("the chats' own specs (CWK-1): only while signed in to the address in force and allowed; a workspace's source is on or off there, and off keeps its sign-in", async () => {
    let refusal: string | null = null
    const account = makeAccount()
    const specs = service(account, () => refusal)
    expect(specs.connectedAddress()).toBeNull()
    await specs.signIn('ws-a', base)
    await sourceSignedIn(roots.a, 'src-rt-a')
    expect(specs.connectedAddress()).toBe(base)
    refusal = 'Your organisation does not allow this MCP server.'
    expect(specs.connectedAddress()).toBeNull()
    refusal = null

    expect([specs.isSourceOn('ws-a', base), specs.isSourceOn('ws-b', base), specs.isSourceOn('ws-a', 'https://cloud.example.com'), specs.isSourceOn('gone', base)]).toEqual([true, false, false, false])
    specs.turnSourceOff('ws-a')
    expect(specs.isSourceOn('ws-a', base)).toBe(false)
    expect(loadSourceConfig(roots.a, 'nexgile-specs')).toMatchObject({ enabled: false, isAuthenticated: true })
    // A workspace without one has nothing to turn off
    specs.turnSourceOff('ws-b')
    expect(cloud.revoked).toHaveLength(0)

    // Another address in Settings than the one signed in to
    setCloudSettings({ address: 'https://cloud.example.com' })
    expect(specs.connectedAddress()).toBeNull()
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

/** A workspace as `workspaces.list` answers it (packages/platform-client's strict schema). */
function workspaceJson(id: string, name: string, myAccess: 'owner' | 'editor' | 'viewer' | 'manage', state = 'running') {
  return {
    id, name, kind: 'interactive', state, stateReason: null, desiredState: 'running', stateChangedAt: '2026-12-01T10:00:00.000Z',
    resourceClass: 'small', idleStopMinutes: 60, timeZone: 'UTC', owner: { userId: ORG_A, displayName: 'Owen', left: false },
    repositories: [], lastActiveAt: null, createdAt: '2026-12-01T10:00:00.000Z', myAccess,
  }
}

describe('cloud workspaces (HND-05)', () => {
  it('getGatewayToken: a /gateway token of the same family with its expiry, renewed when less than 5 minutes are left', async () => {
    const account = makeAccount()
    await account.signIn(base)
    const first = await account.getGatewayToken(base)
    expect(first.token).toMatch(/^ngat_gateway_/)
    expect(first.expiresAt).toBe(clock + 3600_000)
    expect(cloud.refreshes.at(-1)!.get('resource')).toBe(`${base}/gateway`)
    expect((await account.getGatewayToken(base)).token).toBe(first.token)
    // 56 minutes later 4 minutes are left: the routed client's next connection gets a fresh token, not the ending one
    clock += 56 * 60_000
    const next = await account.getGatewayToken(base)
    expect(next.token).not.toBe(first.token)
    expect(next.expiresAt).toBe(clock + 3600_000)
    // the /api token is still the one of the sign-in: renewing the gateway token does not disturb it
    expect(stored!.value).toBe('ngat_api_1')
  })

  it('an account signed in before HND-05 (its grant lacks /gateway) needs a sign-in once; after it, gateway tokens work', async () => {
    const account = makeAccount()
    await account.signIn(base)
    const file = join(accountDir, 'cloud-account.json')
    const saved = JSON.parse(readFileSync(file, 'utf-8'))
    delete saved.gateway
    writeFileSync(file, JSON.stringify(saved))
    const old = makeAccount()
    const before = cloud.refreshes.length
    await expect(old.getGatewayToken(base)).rejects.toBeInstanceOf(CloudNotSignedInError)
    expect(cloud.refreshes.length).toBe(before)
    expect(old.status()).toMatchObject({ signedIn: false, needsSignIn: true })
    expect(await old.listWorkspaces(base)).toEqual({ state: 'needs_sign_in', address: base })
    expect(await old.signIn(base)).toEqual({ state: 'signed_in' })
    expect((await old.getGatewayToken(base)).token).toMatch(/^ngat_gateway_/)
    expect(JSON.parse(readFileSync(file, 'utf-8')).gateway).toBe(true)
  })

  it('an account signed in before SAG-03 (its sign-in asked for no skills scope) needs a sign-in once; after it, skills tokens work', async () => {
    const account = makeAccount()
    await account.signIn(base)
    const file = join(accountDir, 'cloud-account.json')
    expect(JSON.parse(readFileSync(file, 'utf-8')).skills).toBe(true)
    expect(await account.getSkillsToken(base)).toBe('ngat_api_1')
    const saved = JSON.parse(readFileSync(file, 'utf-8'))
    delete saved.skills
    writeFileSync(file, JSON.stringify(saved))
    const old = makeAccount()
    const before = cloud.refreshes.length
    await expect(old.getSkillsToken(base)).rejects.toThrow('Sign in to Nexgile Cloud again to load your organisation\'s Skills Library.')
    expect(cloud.refreshes.length).toBe(before)
    expect(old.status()).toMatchObject({ signedIn: false, needsSignIn: true })
    expect(await old.signIn(base)).toEqual({ state: 'signed_in' })
    expect(await old.getSkillsToken(base)).toMatch(/^ngat_api_/)
    expect(JSON.parse(readFileSync(file, 'utf-8')).skills).toBe(true)
    await expect(old.getSkillsToken('https://other.example')).rejects.toBeInstanceOf(CloudNotSignedInError)
  })

  it('listWorkspaces: per organisation of the profile, the workspaces the person may open, read with the /api token', async () => {
    whoamiProfile = { email: 'editor@acme.test', name: 'Edith', organisations: [{ id: ORG_A, slug: 'acme-dev', name: 'Acme Dev' }, { id: ORG_B, slug: 'acme-ops', name: 'Acme Ops' }] }
    cloud.workspaces[ORG_A] = [workspaceJson('01936f3c-7a2b-7c4d-8e5f-60718293a4c1', 'hello-world', 'editor'), workspaceJson('01936f3c-7a2b-7c4d-8e5f-60718293a4c2', 'admin-only', 'manage', 'stopped')]
    cloud.workspaces[ORG_B] = 403
    const account = makeAccount()
    await account.signIn(base)
    const list = await account.listWorkspaces(base)
    expect(list).toEqual({
      state: 'ok',
      address: base,
      organisations: [
        { id: ORG_A, slug: 'acme-dev', name: 'Acme Dev', workspaces: [{ id: '01936f3c-7a2b-7c4d-8e5f-60718293a4c1', name: 'hello-world', state: 'running', role: 'editor' }] },
        { id: ORG_B, slug: 'acme-ops', name: 'Acme Ops', workspaces: [], error: 'workspaces.list: Refused.' },
      ],
    })
    expect(cloud.listed).toEqual(['Bearer ngat_api_1', 'Bearer ngat_api_1'])
  })

  it('listWorkspaces: a 401 marks the account Needs sign-in; another address needs a sign-in; a cloud that does not answer is unreachable', async () => {
    whoamiProfile = { email: 'editor@acme.test', name: 'Edith', organisations: [{ id: ORG_A, slug: 'acme-dev', name: 'Acme Dev' }] }
    cloud.workspaces[ORG_A] = 401
    const account = makeAccount()
    await account.signIn(base)
    expect(await account.listWorkspaces(base)).toEqual({ state: 'needs_sign_in', address: base })
    expect(account.status().needsSignIn).toBe(true)
    expect((await makeAccount().listWorkspaces('http://127.0.0.1:9')).state).toBe('needs_sign_in')

    const again = makeAccount()
    await again.signIn(base)
    whoamiDown = new TypeError('fetch failed')
    expect(await again.listWorkspaces(base)).toEqual({ state: 'unreachable', address: base, message: `Could not reach Nexgile Cloud at ${base}.` })
    expect(again.status()).toMatchObject({ signedIn: true, needsSignIn: false })
  })

  it('listWorkspaces: all pages, and the repositories that are still there', async () => {
    whoamiProfile = { email: 'editor@acme.test', name: 'Edith', organisations: [{ id: ORG_A, slug: 'acme-dev', name: 'Acme Dev' }] }
    const many = Array.from({ length: 230 }, (_, i) => workspaceJson(`01936f3c-7a2b-7c4d-8e5f-${String(i).padStart(12, '0')}`, `shop-${i}`, 'editor'))
    const repository = (id: string, fullName: string, removed: boolean) => ({ id: `01936f3c-7a2b-7c4d-8e5f-60718293a4${id}`, fullName, removed })
    cloud.workspaces[ORG_A] = [...many, { ...workspaceJson('01936f3c-7a2b-7c4d-8e5f-60718293a4c3', 'last', 'owner'), repositories: [repository('d1', 'acme/shop', false), repository('d2', 'acme/gone', true)] }]
    const account = makeAccount()
    await account.signIn(base)
    const list = await account.listWorkspaces(base)
    const workspaces = list.state === 'ok' ? list.organisations[0]!.workspaces : []
    expect(workspaces.map(({ name }) => name)).toEqual([...many.map(({ name }) => name), 'last'])
    expect([workspaces[0], workspaces.at(-1)]).toEqual([
      { id: many[0]!.id, name: 'shop-0', state: 'running', role: 'editor' }, { id: '01936f3c-7a2b-7c4d-8e5f-60718293a4c3', name: 'last', state: 'running', role: 'owner', repositories: ['acme/shop'] },
    ])
    expect(cloud.listed).toHaveLength(3)
  })

  it('openTunnel (CLI-4): a ticket in the name of the person, and for each refusal why', async () => {
    const at = { orgId: ORG_A, workspaceId: '01936f3c-7a2b-7c4d-8e5f-60718293a4c1' }
    const port = { kind: 'port' as const, port: 5432 }
    expect(await makeAccount().openTunnel(base, at, port)).toMatchObject({ state: 'needs_sign_in', address: base })
    const account = makeAccount()
    await account.signIn(base)
    const given = { ticket: 'made-up-ticket-'.repeat(8), seconds: 900, workspace: { id: at.workspaceId, name: 'Shop Demo' } }
    cloud.tunnels = Response.json(given)
    expect(await account.openTunnel(base, at, port)).toEqual({ state: 'open', address: base, ...given })
    expect(cloud.tunnelsAsked).toEqual([{ path: `/api/v1/orgs/${ORG_A}/workspaces/${at.workspaceId}/tunnels`, bearer: 'Bearer ngat_api_1', body: { to: port } }])

    const refused = (status: number, code: string, message: string, details?: unknown) => Response.json({ error: { code, message, requestId: 'r-1', ...(details !== undefined && { details }) } }, { status })
    cloud.tunnels = refused(403, 'forbidden', 'This organisation lets nobody reach its workspaces with SSH.', { reason: 'rules' })
    expect(await account.openTunnel(base, at, port)).toMatchObject({ state: 'refused', address: base, code: 'forbidden', message: 'This organisation lets nobody reach its workspaces with SSH.', reason: 'rules' })
    cloud.tunnels = refused(404, 'not_found', 'Not found.')
    const gone = await account.openTunnel(base, at, port)
    expect([gone.state, 'reason' in gone]).toEqual(['refused', false])
    // nothing of it is written down
    expect(logged.join('\n')).not.toContain('made-up-ticket')

    cloud.tunnels = refused(401, 'unauthenticated', 'Sign in.')
    expect(await account.openTunnel(base, at, port)).toEqual({ state: 'needs_sign_in', address: base })
    expect(account.status()).toMatchObject({ needsSignIn: true })
  })

  it('openTunnel: a cloud that does not answer is unreachable, and the sign-in stays', async () => {
    const account = makeAccount()
    await account.signIn(base)
    tunnelsDown = true
    const answer = await account.openTunnel(base, { orgId: ORG_A, workspaceId: '01936f3c-7a2b-7c4d-8e5f-60718293a4c1' }, { kind: 'port', port: 5432 })
    expect(answer).toEqual({ state: 'unreachable', address: base, message: `Could not reach Nexgile Cloud at ${base}.` })
    expect(account.status()).toMatchObject({ signedIn: true, needsSignIn: false })
  })
  it('while the cloud is replaced the renewal of the token is answered 502 or 503: the workspaces and the way into one say that it cannot be reached (#2305)', async () => {
    whoamiProfile = { email: 'editor@acme.test', name: 'Edith', organisations: [{ id: ORG_A, slug: 'acme-dev', name: 'Acme Dev' }] }
    const account = makeAccount()
    await account.signIn(base)
    const gone = { state: 'unreachable', address: base, message: `Could not reach Nexgile Cloud at ${base}.` }
    for (const status of [502, 503]) {
      account.getApiToken = async () => { throw new CloudOAuthError(`Renewing failed: HTTP ${status}`, undefined, status) }
      expect(await account.listWorkspaces(base)).toEqual(gone as never)
      expect(await account.openTunnel(base, { orgId: ORG_A, workspaceId: '01936f3c-7a2b-7c4d-8e5f-60718293a4c1' }, { kind: 'port', port: 5432 })).toEqual(gone as never)
    }
    expect(account.status()).toMatchObject({ signedIn: true, needsSignIn: false })
  })
})
