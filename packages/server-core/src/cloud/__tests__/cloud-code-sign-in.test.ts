/**
 * The cloud account's sign-in with a code (CLI-1, RFC 8628) against a made-up authorization server on 127.0.0.1: what it asks for, how it goes on
 * asking, every end it can have, and that an earlier sign-in is lost only once the new one is there.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getCloudSettings, setCloudSettings } from '@nexgile/shared/config'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import type { StoredCredential } from '@nexgile/shared/credentials'
import { CloudTokenRefusedError, NexgileCloudAccount } from '../cloud-account'
import { CloudSpecsService } from '../cloud-specs-source'

type Step = 'authorization_pending' | 'slow_down' | 'access_denied' | 'expired_token' | 'invalid_grant' | 'unauthorized_client' | 'tokens' | 'away' | 503 | 429

const cloud = {
  isOffered: true,
  begun: [] as { form: URLSearchParams; agent: string | null }[],
  asked: [] as { form: URLSearchParams; at: number }[],
  revoked: [] as string[],
  /** What the next questions hear; the last one is said again and again */
  steps: [] as Step[],
  beginStatus: 200,
  refreshToken: 'ngrt_new',
  /** Says for its API that our programs may work with threads (CLI-2) */
  hasThreads: false,
  /** … and may ask the company map (USE-2) */
  hasMap: false,
  /** The scopes that the token gets in the end; an answer without them gives what was asked for */
  scope: 'specs:read' as string | undefined,
  /** What the first answer says differently */
  begins: {} as Record<string, unknown>,
}
let server: ReturnType<typeof Bun.serve>
let base = ''
const errorAnswer = (error: string, status = 400) => Response.json({ error, error_description: `because of ${error}` }, { status })

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const { pathname } = new URL(req.url)
      if (pathname === '/.well-known/oauth-authorization-server') {
        return Response.json({
          issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, revocation_endpoint: `${base}/revoke`,
          ...(cloud.isOffered ? { device_authorization_endpoint: `${base}/device_authorization` } : {}),
        })
      }
      if (pathname === '/.well-known/oauth-protected-resource/api') {
        return Response.json({ resource: `${base}/api`, scopes_supported: ['specs:read', ...(cloud.hasThreads ? ['cowork:read', 'cowork:write', 'cowork:approve'] : []), ...(cloud.hasMap ? ['data:read'] : [])] })
      }
      const form = new URLSearchParams(await req.text())
      if (pathname === '/device_authorization') {
        cloud.begun.push({ form, agent: req.headers.get('user-agent') })
        if (cloud.beginStatus !== 200) return errorAnswer('unauthorized_client', cloud.beginStatus)
        return Response.json({ device_code: `ngdc_${cloud.begun.length}`, user_code: 'WDJB-MJHT', verification_uri: `${base}/oauth/device`, verification_uri_complete: `${base}/oauth/device?code=WDJB-MJHT`, expires_in: 600, interval: 5, ...cloud.begins })
      }
      if (pathname === '/token') {
        cloud.asked.push({ form, at: performance.now() })
        const step = cloud.steps.length > 1 ? cloud.steps.shift()! : cloud.steps[0]!
        if (typeof step === 'number') return new Response('busy', { status: step })
        if (step !== 'tokens') return errorAnswer(step)
        return Response.json({ access_token: 'ngat_new', token_type: 'Bearer', expires_in: 3600, refresh_token: cloud.refreshToken, scope: cloud.scope })
      }
      if (pathname === '/revoke') { cloud.revoked.push(form.get('token')!); return new Response(null, { status: 200 }) }
      return new Response('not found', { status: 404 })
    },
  })
  base = `http://127.0.0.1:${server.port}`
})
afterAll(() => { void server.stop(true) })

let dir: string
let stored: StoredCredential | null
let clock: number
let changes: number
/** Signed out under Connected apps */
let isRefused: boolean

const account = () => new NexgileCloudAccount({
  configDir: () => dir,
  credentials: { get: async () => stored, set: async (credential) => { stored = credential }, delete: async () => { stored = null } },
  now: () => clock,
  onChanged: () => { changes += 1 },
  userAgent: 'nexgile/1.2.3 (test)',
  whoami: async () => {
    if (isRefused) throw new CloudTokenRefusedError()
    return { email: 'editor@acme.test', name: 'Eddie', organisations: [] }
  },
  codeSecondMs: 2,
  // A network that is away: nothing arrives at the server
  fetch: (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).endsWith('/token') && cloud.steps[0] === 'away') {
      cloud.steps.shift()
      cloud.asked.push({ form: new URLSearchParams(), at: performance.now() })
      throw new TypeError('fetch failed')
    }
    return fetch(input, init)
  }) as typeof fetch,
})
const SECOND_ADDRESS = 'https://other.example'

beforeEach(() => {
  Object.assign(cloud, { isOffered: true, begun: [], asked: [], revoked: [], steps: ['authorization_pending'], beginStatus: 200, begins: {}, hasThreads: false, hasMap: false, scope: 'specs:read', refreshToken: 'ngrt_new' })
  dir = mkdtempSync(join(tmpdir(), 'code-sign-in-'))
  stored = null
  clock = Date.now()
  changes = 0
  isRefused = false
  return () => rmSync(dir, { recursive: true, force: true })
})

describe('signing in with a code', () => {
  it('asks for what the sign-in in the browser asks for, waits until the person answered, and keeps the account', async () => {
    cloud.steps = ['authorization_pending', 'authorization_pending', 'tokens']
    const one = account()
    const waiting = await one.signInWithCode(base)
    expect(waiting).toEqual({ state: 'waiting', address: base, userCode: 'WDJB-MJHT', page: `${base}/oauth/device`, pageWithCode: `${base}/oauth/device?code=WDJB-MJHT`, expiresAt: clock + 600_000 })
    expect(one.status()).toMatchObject({ signedIn: false, signInPending: true })
    const [{ form, agent } = expect.unreachable()] = cloud.begun
    expect(form.get('client_id')).toBe('nexgile-desktop-cloud')
    expect(form.get('scope')).toBe('specs:read specs:write workspaces:connect skills:read skills:write')
    expect(form.getAll('resource')).toEqual([`${base}/api`, `${base}/mcp`, `${base}/gateway`])
    expect(agent).toBe('nexgile/1.2.3 (test)')

    expect(await one.codeSignIn(5000)).toEqual({ state: 'signed_in', address: base })
    expect(cloud.asked).toHaveLength(3)
    expect(Object.fromEntries(cloud.asked[0]!.form)).toEqual({ grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: 'ngdc_1', client_id: 'nexgile-desktop-cloud', resource: `${base}/api` })
    expect(stored).toMatchObject({ value: 'ngat_new', refreshToken: 'ngrt_new', clientId: 'nexgile-desktop-cloud' })
    expect(one.status()).toMatchObject({ address: base, signedIn: true, signInPending: false })
    expect(changes).toBe(1)
    expect(readFileSync(join(dir, 'cloud-account.json'), 'utf8')).not.toContain('ng')
    // Another one that reads the same files is signed in too, and nothing is asked again
    expect(await account().signInWithCode(base)).toEqual({ state: 'signed_in', address: base })
    expect(cloud.begun).toHaveLength(1)
  })

  it('one that was signed out under Connected apps meanwhile begins anew', async () => {
    cloud.steps = ['tokens']
    const one = account()
    await one.signInWithCode(base)
    expect(await one.codeSignIn(5000)).toMatchObject({ state: 'signed_in' })
    isRefused = true
    cloud.steps = ['invalid_grant']
    expect(await one.signInWithCode(base)).toMatchObject({ state: 'waiting' })
    isRefused = false
    cloud.steps = ['tokens']
    expect(await one.codeSignIn(5000)).toEqual({ state: 'signed_in', address: base })
    expect(one.status()).toMatchObject({ signedIn: true, needsSignIn: false })
  })

  it('answers after a while also when nobody has typed the code yet', async () => {
    const one = account()
    await one.signInWithCode(base)
    expect(await one.codeSignIn(20)).toMatchObject({ state: 'waiting', userCode: 'WDJB-MJHT' })
    one.cancelSignIn()
  })

  it('goes on while the network or the server is away for a moment, and asks more rarely then', async () => {
    cloud.steps = ['away', 503, 429, 'slow_down', 'tokens']
    const one = account()
    await one.signInWithCode(base)
    expect(await one.codeSignIn(5000)).toEqual({ state: 'signed_in', address: base })
    const gaps = cloud.asked.slice(1).map(({ at }, i) => at - cloud.asked[i]!.at)
    // 10, 15, 20 and 25 of the server's seconds, each of which is 2 ms here
    gaps.forEach((gap, i) => expect(gap).toBeGreaterThanOrEqual((10 + 5 * i) * 2 - 2))
  })

  it.each([
    ['access_denied', 'refused'], ['expired_token', 'expired'], ['invalid_grant', 'failed'], ['unauthorized_client', 'not_offered'],
  ] as const)('%s: the sign-in ends as %s, and nothing is kept', async (step, state) => {
    cloud.steps = ['authorization_pending', step]
    const one = account()
    await one.signInWithCode(base)
    expect(await one.codeSignIn(5000)).toMatchObject({ state, address: base })
    expect(one.status()).toMatchObject({ address: null, signedIn: false, signInPending: false })
    expect([stored, existsSync(join(dir, 'cloud-account.json'))]).toEqual([null, false])
  })

  it('ends by itself when the time is over and the server says nothing of it', async () => {
    const one = account()
    await one.signInWithCode(base)
    clock += 600_000
    expect(await one.codeSignIn(5000)).toEqual({ state: 'expired', address: base })
  })

  it('stopped: it asks no more, and a new one takes its place', async () => {
    const one = account()
    await one.signInWithCode(base)
    one.cancelSignIn()
    expect(await one.codeSignIn(5000)).toEqual({ state: 'cancelled', address: base })
    const { length } = cloud.asked
    await Bun.sleep(40)
    expect(cloud.asked).toHaveLength(length)
    cloud.steps = ['tokens']
    await one.signInWithCode(base)
    expect(await one.codeSignIn(5000)).toEqual({ state: 'signed_in', address: base })
    expect(cloud.asked.at(-1)!.form.get('device_code')).toBe('ngdc_2')
  })

  it('an address without it, and one that does not answer, say so', async () => {
    cloud.isOffered = false
    expect(await account().signInWithCode(base)).toEqual({ state: 'not_offered', address: base })
    cloud.isOffered = true
    cloud.beginStatus = 400
    expect(await account().signInWithCode(base)).toMatchObject({ state: 'not_offered' })
    expect(await account().signInWithCode('http://127.0.0.1:9')).toMatchObject({ state: 'unreachable', address: 'http://127.0.0.1:9' })
    expect(await account().codeSignIn()).toEqual({ state: 'cancelled', address: null })
  })

  it.each([
    { verification_uri: 'https://elsewhere.example/oauth/device' },
    { verification_uri_complete: 'file:///etc/passwd' },
    { user_code: '\u001b]0;x\u0007AB' },
    { user_code: '' },
  ])('an answer that would show a person something else is refused: %j', async (begins) => {
    cloud.begins = begins
    const one = account()
    expect(await one.signInWithCode(base)).toMatchObject({ state: 'failed' })
    expect(one.status().signInPending).toBe(false)
    expect(cloud.asked).toHaveLength(0)
  })
})

describe('threads in the cloud (CLI-2)', () => {
  const signedIn = async (one = account()) => {
    cloud.steps = ['tokens']
    await one.signInWithCode(base)
    expect(await one.codeSignIn(5000)).toEqual({ state: 'signed_in', address: base })
    return one
  }
  const scopes = () => cloud.begun.at(-1)!.form.get('scope')!

  it('are asked for where the cloud has them, and then once', async () => {
    cloud.hasThreads = true
    const one = await signedIn()
    expect(scopes()).toBe('specs:read specs:write workspaces:connect skills:read skills:write cowork:read cowork:write cowork:approve')
    expect(one.hasThreads(base)).toBe(true)
    expect(await one.getThreadsToken(base)).toBe('ngat_new')
    expect(await one.signInWithCode(base)).toEqual({ state: 'signed_in', address: base })
    expect(cloud.begun).toHaveLength(1)
    // for this address, not for another one
    expect(one.hasThreads(SECOND_ADDRESS)).toBe(false)
    await expect(one.getThreadsToken(SECOND_ADDRESS)).rejects.toThrow('Sign in')
  })

  it('a sign-in from before them is good for everything else, and the next one brings them and gives the older one back', async () => {
    const one = await signedIn()
    expect(scopes()).not.toContain('cowork')
    expect(one.hasThreads(base)).toBe(false)
    await expect(one.getThreadsToken(base)).rejects.toThrow('Sign in to Nexgile Cloud again')
    expect(await one.getApiToken(base)).toBe('ngat_new')

    cloud.hasThreads = true
    // the first answer is for the question who is signed in
    cloud.steps = ['tokens', 'access_denied']
    expect(await one.signInWithCode(base)).toMatchObject({ state: 'waiting' })
    expect(await one.codeSignIn(5000)).toMatchObject({ state: 'refused' })
    // nobody allowed the new one: the older one stays
    expect([one.status().signedIn, one.hasThreads(base), cloud.revoked, stored?.refreshToken]).toEqual([true, false, [], 'ngrt_new'])

    cloud.refreshToken = 'ngrt_newer'
    await signedIn(one)
    expect([one.hasThreads(base), cloud.revoked, stored?.refreshToken]).toEqual([true, ['ngrt_new'], 'ngrt_newer'])
  })

  it('a token that the cloud refuses is renewed, not taken again from what is kept', async () => {
    cloud.hasThreads = true
    const one = await signedIn()
    expect(await one.getThreadsToken(base)).toBe('ngat_new')
    const { length } = cloud.asked
    expect(await one.getThreadsToken(base)).toBe('ngat_new')
    expect(cloud.asked).toHaveLength(length)
    one.forgetApiToken(base)
    await one.getThreadsToken(base)
    expect(cloud.asked).toHaveLength(length + 1)
    expect(Object.fromEntries(cloud.asked.at(-1)!.form)).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'ngrt_new' })
  })

  it('a cloud that cannot say whether it has them gets the usual sign-in', async () => {
    const one = new NexgileCloudAccount({
      configDir: () => dir, credentials: { get: async () => stored, set: async (credential) => { stored = credential }, delete: async () => { stored = null } }, codeSecondMs: 2,
      fetch: (async (input: string | URL | Request, init?: RequestInit) => String(input).includes('protected-resource') ? new Response('busy', { status: 503 }) : fetch(input, init)) as typeof fetch,
    })
    await signedIn(one)
    expect(scopes()).not.toContain('cowork')
    await expect(one.offersThreads(base)).rejects.toThrow('503')
  })
})

describe('questions to the company map (USE-2)', () => {
  const signedIn = async (one = account()) => {
    cloud.steps = ['tokens']
    await one.signInWithCode(base)
    expect(await one.codeSignIn(5000)).toEqual({ state: 'signed_in', address: base })
    return one
  }
  const scopes = () => cloud.begun.at(-1)!.form.get('scope')!

  it('are asked for where the cloud has them, and then once', async () => {
    Object.assign(cloud, { hasMap: true, scope: 'specs:read data:read' })
    const one = await signedIn()
    expect(scopes()).toBe('specs:read specs:write workspaces:connect skills:read skills:write data:read')
    expect([one.hasMap(base), one.hasThreads(base), await one.getMapToken(base)]).toEqual([true, false, 'ngat_new'])
    expect(await one.signInWithCode(base)).toEqual({ state: 'signed_in', address: base })
    expect(cloud.begun).toHaveLength(1)
    expect(one.hasMap(SECOND_ADDRESS)).toBe(false)
    await expect(one.getMapToken(SECOND_ADDRESS)).rejects.toThrow('Sign in')
  })

  it('an answer that names no scopes gave what was asked for', async () => {
    Object.assign(cloud, { hasMap: true, scope: undefined })
    expect((await signedIn()).hasMap(base)).toBe(true)
  })

  it('a sign-in from before them stays good, and the next one brings them', async () => {
    cloud.hasThreads = true
    const one = await signedIn()
    expect([one.hasThreads(base), one.hasMap(base), await one.offersMap(base)]).toEqual([true, false, false])
    await expect(one.getMapToken(base)).rejects.toThrow('ask the company map')
    Object.assign(cloud, { hasMap: true, scope: 'cowork:read data:read' })
    expect(await one.offersMap(base)).toBe(true)
    await signedIn(one)
    expect([one.hasThreads(base), one.hasMap(base), cloud.begun.length]).toEqual([true, true, 2])
  })

  it('where no organisation of the person has the map, the sign-in does not get them: nobody is asked twice, until somebody wants to ask it', async () => {
    cloud.hasMap = true
    const one = await signedIn()
    expect(scopes()).toContain('data:read')
    expect(one.hasMap(base)).toBe(false)
    expect(await one.signInWithCode(base)).toEqual({ state: 'signed_in', address: base })
    expect(cloud.begun).toHaveLength(1)

    one.wantsMap(SECOND_ADDRESS)
    expect(await one.signInWithCode(base)).toEqual({ state: 'signed_in', address: base })
    one.wantsMap(base)
    cloud.scope = 'specs:read data:read'
    await signedIn(one)
    expect([cloud.begun.length, one.hasMap(base)]).toEqual([2, true])
    // nothing to take back from one that has them
    one.wantsMap(base)
    expect(one.hasMap(base)).toBe(true)
  })
})

describe('the address', () => {
  const configFile = join(CONFIG_DIR, 'config.json')
  const before = existsSync(configFile) ? readFileSync(configFile, 'utf8') : null

  beforeEach(() => {
    // The settings of the run, never those of a developer
    if (!process.env.NEXGILE_CONFIG_DIR) throw new Error('Run from the repository root so the test preload sets NEXGILE_CONFIG_DIR')
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configFile, JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null }))
  })
  afterAll(() => {
    if (before === null) rmSync(configFile, { force: true })
    else writeFileSync(configFile, before)
  })

  const service = (one: NexgileCloudAccount) => new CloudSpecsService({ account: one, env: {}, notAllowed: () => null })

  it('is the one in force once the sign-in is there, and not before', async () => {
    setCloudSettings({ address: SECOND_ADDRESS })
    const one = account()
    const cloudOf = service(one)
    expect(await cloudOf.signInWithCode(`${base}/some/page`)).toMatchObject({ state: 'waiting', address: base })
    expect(getCloudSettings().address).toBe(SECOND_ADDRESS)
    cloud.steps = ['access_denied']
    expect(await cloudOf.codeSignIn(5000)).toMatchObject({ state: 'refused' })
    expect(getCloudSettings().address).toBe(SECOND_ADDRESS)
    cloud.steps = ['tokens']
    await cloudOf.signInWithCode(base)
    expect(await cloudOf.codeSignIn(5000)).toMatchObject({ state: 'signed_in' })
    expect(getCloudSettings().address).toBe(base)
    expect(await cloudOf.signInWithCode()).toEqual({ state: 'signed_in', address: base })
  })

  it('must be one, and none is taken when there is none', async () => {
    const cloudOf = service(account())
    expect(await cloudOf.signInWithCode()).toMatchObject({ state: 'no_address' })
    expect(await cloudOf.signInWithCode('ftp://x')).toMatchObject({ state: 'no_address', message: expect.any(String) })
    expect(await cloudOf.signInWithCode('http://cloud.example.com')).toMatchObject({ state: 'no_address' })
    expect(cloud.begun).toHaveLength(0)
  })

  it('a sign-in elsewhere stays until the new one is there, and then it ends', async () => {
    cloud.steps = ['tokens']
    const one = account()
    await one.signInWithCode(base)
    await one.codeSignIn(5000)
    const kept = structuredClone(stored)
    // The same server under its other name is another address
    const other = base.replace('127.0.0.1', 'localhost')
    const real = base
    base = other
    cloud.steps = ['access_denied']
    await one.signInWithCode(other)
    expect(await one.codeSignIn(5000)).toMatchObject({ state: 'refused' })
    expect(one.status()).toMatchObject({ address: real, signedIn: true })
    expect(stored).toEqual(kept)
    cloud.steps = ['tokens']
    await one.signInWithCode(other)
    expect(await one.codeSignIn(5000)).toMatchObject({ state: 'signed_in' })
    expect(one.status()).toMatchObject({ address: other, signedIn: true, signInPending: false })
    base = real
  })
})
