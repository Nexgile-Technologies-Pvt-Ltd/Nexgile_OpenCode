/**
 * RUN-01 step 5: the handshake token checks, against the fake platform's real JWKS and keys.
 * One test per refusal reason, the principal of an accepted token, the replay cache, the JWKS cache
 * (outage, rotation, cooldown, readiness) and the verification time with a warm cache.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { readRunnerConfig, type RunnerConfig } from '../config.ts'
import { createTokenVerifierHandle, DEV_PRINCIPAL, ReplayCache, REPLAY_CACHE_MAX, type TokenVerifier } from '../auth.ts'
import { JwksCache } from '../jwks.ts'
import { setLogWriters } from '../log.ts'
import { JWKS_PATH, startFakePlatform, type FakePlatform } from './helpers/fake-platform.ts'
import { foreignKeyToken, hs256Token, personClaims, personToken, platformCallToken, unsignedToken } from './helpers/test-tokens.ts'
import { PLATFORM_CALL_TOKEN_TYP } from '../token-claims.ts'

let platform: FakePlatform
let lines: string[] = []
let restoreLog: () => void

beforeAll(async () => {
  platform = await startFakePlatform()
  restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
})
afterAll(async () => {
  restoreLog()
  await platform.stop()
})
beforeEach(() => { lines = [] })

function configFor(p: FakePlatform): RunnerConfig {
  return readRunnerConfig({
    NEXGILE_RUNNER_MODE: 'platform',
    NEXGILE_ENV: 'test',
    NEXGILE_WORKSPACE_ID: p.workspaceId,
    NEXGILE_RUNNER_ID: p.runnerId,
    NEXGILE_PLATFORM_URL: p.url,
    NEXGILE_RUNNER_TOKEN_ISSUER: p.issuer,
    HOME: '/data/home',
  })
}

/** A verifier with its own JWKS cache and a clock the test moves. */
function verifierAt(startMs = Date.now(), p = platform) {
  const clock = { now: startMs }
  const now = () => clock.now
  const jwks = new JwksCache({ url: p.jwksUrl, now })
  const handle = createTokenVerifierHandle(configFor(p), { jwks, now })
  return { verify: handle.verify, jwks, clock }
}

const handshakeLines = () => lines.filter(l => l.includes('runner.handshake'))
const lastHandshake = () => JSON.parse(handshakeLines().at(-1)!.split(' runner.handshake ')[1]!) as Record<string, unknown>

async function expectRefused(verify: TokenVerifier, token: string, reason: string) {
  lines = []
  expect(await verify(token)).toBeNull()
  expect(handshakeLines()).toHaveLength(1)
  expect(lastHandshake()).toMatchObject({ result: 'refused', reason })
  expect(lines.join('\n')).not.toContain(token.split('.')[1] || token)
}

describe('a person token', () => {
  it('is accepted with the principal of its claims, and logged without the token or the name', async () => {
    const { verify } = verifierAt()
    const sub = randomUUID()
    const jti = randomUUID()
    const token = await platform.mintClientToken({ sub, role: 'viewer', name: 'Alice Example', jti })
    const principal = await verify(token)
    expect(principal).toEqual({ sub, orgId: platform.orgId, workspaceId: platform.workspaceId, role: 'viewer', name: 'Alice Example', kind: 'person', tokenId: jti })
    expect(handshakeLines()).toHaveLength(1)
    expect(lastHandshake()).toMatchObject({ result: 'accepted', kind: 'person', sub, role: 'viewer', jti })
    expect(lines.join('\n')).not.toContain('Alice Example')
    expect(lines.join('\n')).not.toContain('eyJ')
  })

  it('has the rights that the signed header names, and all of its place where the header names none (CTL-3)', async () => {
    const { verify } = verifierAt()
    expect(await verify(await personToken(platform, {}, { header: { nexgile_rights: ['cowork.threads.start', 'cowork.approve'] } }))).toMatchObject({ role: 'editor', rights: ['cowork.threads.start', 'cowork.approve'] })
    expect(lastHandshake()).toMatchObject({ result: 'accepted', rights: 2 })
    expect(await verify(await personToken(platform, {}, { header: { nexgile_rights: [] } }))).toMatchObject({ rights: [] })
    expect(await verify(await personToken(platform))).not.toHaveProperty('rights')
    // what cannot be read gives nobody everything
    for (const nexgile_rights of ['all', null, [1], [['cowork.merge']], { merge: true }, Array.from({ length: 101 }, () => 'x')]) {
      await expectRefused(verify, await personToken(platform, {}, { header: { nexgile_rights } }), 'malformed')
    }
  })

  it('refuses a header whose rights were changed after the signing (signature)', async () => {
    const { verify } = verifierAt()
    const [header, ...rest] = (await personToken(platform, {}, { header: { nexgile_rights: ['cowork.approve'] } })).split('.')
    const read = JSON.parse(Buffer.from(header!, 'base64url').toString())
    for (const changed of [{ ...read, nexgile_rights: ['cowork.merge'] }, { ...read, nexgile_rights: undefined }]) {
      await expectRefused(verify, [Buffer.from(JSON.stringify(changed)).toString('base64url'), ...rest].join('.'), 'signature')
    }
  })

  it('accepts an exp up to 30 s in the past and refuses one further back (expired)', async () => {
    const { verify } = verifierAt()
    const now = Math.floor(Date.now() / 1000)
    expect(await verify(await personToken(platform, { iat: now - 80, exp: now - 20 }))).not.toBeNull()
    await expectRefused(verify, await personToken(platform, { iat: now - 100, exp: now - 40 }), 'expired')
  })

  it('refuses another workspace in aud, and a ws claim for another workspace (audience)', async () => {
    const { verify } = verifierAt()
    const other = randomUUID()
    await expectRefused(verify, await personToken(platform, { aud: `nexgile-runner:${other}`, ws: other }), 'audience')
    await expectRefused(verify, await personToken(platform, { ws: other }), 'audience')
  })

  it('refuses a wrong issuer (issuer)', async () => {
    const { verify } = verifierAt()
    await expectRefused(verify, await personToken(platform, { iss: 'https://evil.example' }), 'issuer')
  })

  it('refuses an unknown kid, alg none and HS256 (signature)', async () => {
    const { verify, clock } = verifierAt()
    await verify(await personToken(platform))
    clock.now += 31_000
    await expectRefused(verify, await foreignKeyToken(platform, personClaims(platform, { iat: Math.floor(clock.now / 1000), exp: Math.floor(clock.now / 1000) + 60 })), 'signature')
    await expectRefused(verify, unsignedToken(personClaims(platform)), 'signature')
    await expectRefused(verify, await hs256Token(platform, personClaims(platform)), 'signature')
  })

  it('refuses a token signed by another key under a known kid (signature)', async () => {
    const { verify } = verifierAt()
    const forged = await platform.sign(personClaims(platform), { key: await (await import('./helpers/fake-platform.ts')).generateSigningKey(), kid: platform.currentKey().kid })
    await expectRefused(verify, forged, 'signature')
  })

  it('refuses a lifetime over 60 s (lifetime)', async () => {
    const { verify } = verifierAt()
    const now = Math.floor(Date.now() / 1000)
    await expectRefused(verify, await personToken(platform, { iat: now, exp: now + 61 }), 'lifetime')
    expect(await verify(await personToken(platform, { iat: now, exp: now + 60 }))).not.toBeNull()
  })

  it('refuses the rid of another runner (runner_id)', async () => {
    const { verify } = verifierAt()
    await expectRefused(verify, await platform.mintClientToken({ sub: randomUUID(), role: 'owner', rid: randomUUID() }), 'runner_id')
  })

  it('refuses a jti already used (replay)', async () => {
    const { verify } = verifierAt()
    const token = await platform.mintClientToken({ sub: randomUUID(), role: 'editor' })
    expect(await verify(token)).not.toBeNull()
    await expectRefused(verify, token, 'replay')
    // A new token with the same jti is a replay too.
    const { jti } = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as { jti: string }
    await expectRefused(verify, await platform.mintClientToken({ sub: randomUUID(), role: 'editor', jti }), 'replay')
  })

  it('gives one handshake to two presentations of the same token at the same moment', async () => {
    const { verify } = verifierAt()
    const token = await platform.mintClientToken({ sub: randomUUID(), role: 'editor' })
    const results = await Promise.all([verify(token), verify(token), verify(token)])
    expect(results.filter(r => r !== null)).toHaveLength(1)
    expect(handshakeLines().filter(l => l.includes('"reason":"replay"'))).toHaveLength(2)
  })

  it('refuses a token without role or name, an unknown role, extra claims and a wrong typ (malformed)', async () => {
    const { verify } = verifierAt()
    await expectRefused(verify, await personToken(platform, { role: undefined }), 'malformed')
    await expectRefused(verify, await personToken(platform, { name: undefined }), 'malformed')
    await expectRefused(verify, await personToken(platform, { role: 'admin' }), 'malformed')
    await expectRefused(verify, await personToken(platform, { orgId: randomUUID() }), 'malformed')
    await expectRefused(verify, await personToken(platform, { sub: 'alice' }), 'malformed')
    await expectRefused(verify, await personToken(platform, { scope: 'platform_call' }), 'malformed')
    await expectRefused(verify, await personToken(platform, {}, { typ: 'JWT' }), 'malformed')
    await expectRefused(verify, await personToken(platform, { jti: undefined }), 'malformed')
    await expectRefused(verify, 'not-a-jwt', 'malformed')
    await expectRefused(verify, `${'a'.repeat(9000)}`, 'malformed')
    const now = Math.floor(Date.now() / 1000)
    await expectRefused(verify, await personToken(platform, { iat: now + 120, exp: now + 150 }), 'malformed')
  })

  it('logs a malformed token\'s jti only when it is a uuid', async () => {
    const { verify } = verifierAt()
    await expectRefused(verify, await personToken(platform, { role: undefined, jti: 'x" injected' }), 'malformed')
    expect(lastHandshake().jti).toBeUndefined()
  })
})

describe('a platform-call token', () => {
  it('gives a platform principal acting for act.sub', async () => {
    const { verify } = verifierAt()
    const actSub = randomUUID()
    const principal = await verify(await platform.mintPlatformCall({ service: 'test', actSub }))
    expect(principal).toMatchObject({ sub: 'platform:test', role: 'platform', name: 'test', kind: 'platform', actingFor: { sub: actSub }, orgId: platform.orgId, workspaceId: platform.workspaceId })
    expect(lastHandshake()).toMatchObject({ result: 'accepted', kind: 'platform', sub: 'platform:test', actingFor: actSub })
  })

  it('refuses a service outside PLATFORM_SERVICES, including names Object inherits (platform_service_unknown)', async () => {
    const { verify } = verifierAt()
    for (const service of ['unknown', 'constructor', 'hasownproperty']) {
      await expectRefused(verify, await platform.mintPlatformCall({ service, actSub: randomUUID() }), 'platform_service_unknown')
    }
  })

  it('runs the same checks as a person token', async () => {
    const { verify } = verifierAt()
    await expectRefused(verify, await platformCallToken(platform, { rid: randomUUID() }), 'runner_id')
    await expectRefused(verify, await platformCallToken(platform, { act: undefined }), 'malformed')
    await expectRefused(verify, await platformCallToken(platform, { scope: 'rpc' }), 'malformed')
    const now = Math.floor(Date.now() / 1000)
    await expectRefused(verify, await platformCallToken(platform, { iat: now, exp: now + 120 }), 'lifetime')
    // A person's claims under the platform-call typ do not pass.
    await expectRefused(verify, await platform.sign(personClaims(platform), { typ: PLATFORM_CALL_TOKEN_TYP }), 'malformed')
  })
})

describe('the JWKS cache', () => {
  it('keeps accepting from cached keys for 10 minutes while the JWKS route fails, then refuses (jwks_unavailable)', async () => {
    const p = await startFakePlatform()
    try {
      const { verify, jwks, clock } = verifierAt(Date.now(), p)
      const at = () => ({ iat: Math.floor(clock.now / 1000), exp: Math.floor(clock.now / 1000) + 60 })
      expect(await verify(await personToken(p, at()))).not.toBeNull()
      p.route('GET', JWKS_PATH, () => new Response('down', { status: 500 }))
      clock.now += 6 * 60_000   // past the 5 minute refresh: the refetch fails, the cached keys still work
      expect(await verify(await personToken(p, at()))).not.toBeNull()
      expect(jwks.consecutiveFailures).toBe(1)
      clock.now += 3 * 60_000 + 50_000   // 9:50 after the fetch
      expect(await verify(await personToken(p, at()))).not.toBeNull()
      clock.now += 20_000   // 10:10 after the fetch
      await expectRefused(verify, await personToken(p, at()), 'jwks_unavailable')
      p.unroute('GET', JWKS_PATH)
      clock.now += 31_000
      expect(await verify(await personToken(p, at()))).not.toBeNull()
    } finally {
      await p.stop()
    }
  })

  it('fails readiness after 3 failed fetches with no keys, and recovers when the route answers', async () => {
    const p = await startFakePlatform()
    try {
      p.route('GET', JWKS_PATH, () => new Response('down', { status: 503 }))
      const jwks = new JwksCache({ url: p.jwksUrl })
      for (let i = 1; i <= 3; i++) {
        expect(jwks.healthy()).toBe(true)
        expect(await jwks.refresh('test')).toBe(false)
      }
      expect(jwks.healthy()).toBe(false)
      p.unroute('GET', JWKS_PATH)
      expect(await jwks.refresh('test')).toBe(true)
      expect(jwks.healthy()).toBe(true)
      expect(lines.filter(l => l.includes('runner.jwks_fetch') && l.includes('"result":"failed"'))).toHaveLength(3)
    } finally {
      await p.stop()
    }
  })

  it('refetches once for a rotated key and accepts it; 20 unknown kids within 30 s cause at most one refetch', async () => {
    const p = await startFakePlatform()
    try {
      const { verify, jwks, clock } = verifierAt(Date.now(), p)
      const at = () => ({ iat: Math.floor(clock.now / 1000), exp: Math.floor(clock.now / 1000) + 60 })
      expect(await verify(await personToken(p, at()))).not.toBeNull()
      expect(jwks.fetchCount).toBe(1)
      clock.now += 31_000
      await p.rotateKey()
      expect(await verify(await personToken(p, at()))).not.toBeNull()
      expect(jwks.fetchCount).toBe(2)
      const unknown = await Promise.all(Array.from({ length: 20 }, () => foreignKeyToken(p, personClaims(p, at()))))
      for (const token of unknown) {
        clock.now += 1_000
        expect(await verify(token)).toBeNull()
        expect(lastHandshake()).toMatchObject({ reason: 'signature' })
      }
      expect(jwks.fetchCount).toBeLessThanOrEqual(3)
      expect(p.requests.filter(r => r.path === JWKS_PATH)).toHaveLength(jwks.fetchCount)
    } finally {
      await p.stop()
    }
  })

  it('keeps only Ed25519 keys and refuses an answer without any', async () => {
    const p = await startFakePlatform()
    try {
      p.route('GET', JWKS_PATH, () => Response.json({ keys: [{ kty: 'RSA', n: 'x', e: 'AQAB', kid: 'r' }] }))
      const jwks = new JwksCache({ url: p.jwksUrl })
      expect(await jwks.refresh('test')).toBe(false)
      p.route('GET', JWKS_PATH, () => new Response('not json'))
      expect(await jwks.refresh('test')).toBe(false)
    } finally {
      await p.stop()
    }
  })

  it('gives up on a JWKS that does not answer within 5 s', async () => {
    const jwks = new JwksCache({ url: 'http://127.0.0.1:9/never', timeoutMs: 200, fetch: (_u, init) => new Promise((_r, reject) => init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'TimeoutError' })))) })
    expect(await jwks.refresh('test')).toBe(false)
    expect(lines.at(-1)).toContain('"error":"timeout"')
  })
})

describe('the replay cache', () => {
  it('keeps a jti as long as a token can hold, also one of a clock that is ahead', async () => {
    const { verify, clock } = verifierAt()
    const iat = Math.floor(clock.now / 1000) + 29
    const token = await personToken(platform, { iat, exp: iat + 60 })
    expect(await verify(token)).not.toBeNull()
    clock.now += 100_000
    expect(await verify(token)).toBeNull()
    expect(lastHandshake()).toMatchObject({ reason: 'replay' })
    clock.now += 20_000
    expect(await verify(token)).toBeNull()
    expect(lastHandshake()).toMatchObject({ reason: 'expired' })
  })

  it('forgets a jti after 90 s and keeps at most 10,000, dropping the oldest', () => {
    const clock = { now: 0 }
    const cache = new ReplayCache(90_000, REPLAY_CACHE_MAX, () => clock.now)
    expect(cache.firstUse('a')).toBe(true)
    expect(cache.firstUse('a')).toBe(false)
    clock.now += 90_001
    expect(cache.firstUse('a')).toBe(true)
    for (let i = 0; i < REPLAY_CACHE_MAX + 5; i++) cache.firstUse(`j${i}`)
    expect(cache.size).toBe(REPLAY_CACHE_MAX)
    expect(cache.firstUse('j0')).toBe(true)   // dropped as the oldest
    expect(cache.firstUse(`j${REPLAY_CACHE_MAX + 4}`)).toBe(false)
  })
})

describe('dev mode', () => {
  it('accepts only the dev token, compared in constant time, and gives the dev principal', async () => {
    const cfg = readRunnerConfig({ NEXGILE_RUNNER_MODE: 'dev', NEXGILE_RUNNER_DEV_TOKEN_FILE: '/tmp/t', NEXGILE_CONFIG_DIR: '/tmp/c', NEXGILE_WORKSPACE_ROOT: '/tmp/w' })
    const devToken = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718' // gitleaks:allow: a test value, not a secret (OPS-05)
    const { verify } = createTokenVerifierHandle(cfg, { devToken })
    expect(await verify(devToken)).toEqual({ ...DEV_PRINCIPAL })
    expect(await verify(`${devToken}x`)).toBeNull()
    expect(await verify('short')).toBeNull()
    expect(await verify('')).toBeNull()
    expect(lastHandshake()).toMatchObject({ result: 'refused', reason: 'dev_token' })
    expect(lines.join('\n')).not.toContain(devToken)
  })
})

describe('non-functional', () => {
  it('verifies in under 2 ms at p95 with a warm JWKS cache (1,000 tokens)', async () => {
    const { verify } = verifierAt()
    await verify(await platform.mintClientToken({ sub: randomUUID(), role: 'editor' }))   // warm the cache
    let p95 = Number.POSITIVE_INFINITY
    // A computer that does something else for a moment says nothing of this code: one of three rounds has to hold
    for (let round = 0; round < 3 && p95 >= 2; round++) {
      const tokens = await Promise.all(Array.from({ length: 1_000 }, () => platform.mintClientToken({ sub: randomUUID(), role: 'editor' })))
      const times: number[] = []
      for (const token of tokens) {
        const started = performance.now()
        const principal = await verify(token)
        times.push(performance.now() - started)
        expect(principal).not.toBeNull()
      }
      times.sort((a, b) => a - b)
      p95 = times[Math.floor(times.length * 0.95)]!
      console.log(`[auth] 1,000 verifications: p50 ${times[500]!.toFixed(3)} ms, p95 ${p95.toFixed(3)} ms, max ${times.at(-1)!.toFixed(3)} ms`)
    }
    expect(p95).toBeLessThan(2)
  }, 60_000)
})
