/**
 * The runner access token contract (PLT-09 step 7), with a reference verifier: the checks RUN-01 makes before it
 * accepts a connection, written out once with `jose` so the schema and the checks can be read side by side.
 *
 * - the signature against the platform's JWKS, `alg` EdDSA only, header `typ` nexgile-runner-access+jwt;
 * - `iss` the platform's public URL; `aud` `nexgile-runner:<the runner's workspace>` and `ws` that workspace;
 * - `rid` the runner's own instance; the claims of `RunnerTokenClaims` exactly (so `role` is owner, editor or viewer);
 * - `exp` not passed (30 s leeway at most), `exp - iat` from 1 to 60, and `jti` not seen within its lifetime.
 *
 * The platform side (`signRunnerToken` and the JWKS route) is tested in apps/platform-api
 * (src/modules/keys/signing.test.ts, test/keys-rotation.integration.ts).
 */
import { describe, expect, test } from 'bun:test'
import { createLocalJWKSet, exportJWK, generateKeyPair, calculateJwkThumbprint, jwtVerify, SignJWT, type JSONWebKeySet, type JWTPayload } from 'jose'
import {
  RUNNER_ACCESS_TOKEN_TYP,
  RUNNER_TOKEN_CLOCK_TOLERANCE_SECONDS,
  RUNNER_TOKEN_MAX_LIFETIME_SECONDS,
  RunnerTokenClaims,
  runnerTokenAudience,
  type RunnerTokenClaims as Claims,
} from '../../src/internal/index.ts'

const ISSUER = 'https://app.nexgile.example'
const WS = '0190a000-0000-7000-8000-0000000000a3'
const RID = '0190a000-0000-7000-8000-0000000000a4'

interface VerifyOptions {
  jwks: JSONWebKeySet
  issuer: string
  workspaceId: string
  runnerId: string
  /** Seconds since the epoch. */
  now: number
  /** jti → exp of the tokens already accepted (the replay cache). */
  seen: Map<string, number>
}

/** The reference verifier: the claims when every check passes; throws otherwise. */
async function verifyRunnerToken(token: string, o: VerifyOptions): Promise<Claims> {
  const { payload } = await jwtVerify(token, createLocalJWKSet(o.jwks), {
    algorithms: ['EdDSA'],
    typ: RUNNER_ACCESS_TOKEN_TYP,
    issuer: o.issuer,
    audience: runnerTokenAudience(o.workspaceId),
    clockTolerance: RUNNER_TOKEN_CLOCK_TOLERANCE_SECONDS,
    currentDate: new Date(o.now * 1000),
    requiredClaims: ['exp', 'iat', 'jti', 'sub'],
  })
  const claims = RunnerTokenClaims.parse(payload)
  if (claims.ws !== o.workspaceId) throw new Error('ws is not this workspace')
  if (claims.rid !== o.runnerId) throw new Error('rid is not this runner')
  const lifetime = claims.exp - claims.iat
  if (lifetime < 1 || lifetime > RUNNER_TOKEN_MAX_LIFETIME_SECONDS) throw new Error(`exp - iat is ${lifetime}`)
  for (const [jti, exp] of o.seen) if (exp + RUNNER_TOKEN_CLOCK_TOLERANCE_SECONDS < o.now) o.seen.delete(jti)
  if (o.seen.has(claims.jti)) throw new Error('jti replayed')
  o.seen.set(claims.jti, claims.exp)
  return claims
}

async function platformKey() {
  const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true })
  const jwk = await exportJWK(publicKey)
  const kid = await calculateJwkThumbprint(jwk)
  return { privateKey, publicJwk: { ...jwk, kid, alg: 'EdDSA', use: 'sig' }, kid }
}

const b64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

function claims(now: number, overrides: Partial<Record<keyof Claims, unknown>> = {}): JWTPayload {
  return {
    iss: ISSUER,
    aud: runnerTokenAudience(WS),
    sub: '0190a000-0000-7000-8000-0000000000a1',
    org: '0190a000-0000-7000-8000-0000000000a2',
    ws: WS,
    rid: RID,
    role: 'editor',
    name: 'Dana Example',
    cid: 'gw-conn-1',
    scope: 'rpc',
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + 60,
    ...overrides,
  } as JWTPayload
}

describe('runner access token', () => {
  const now = 1_800_000_000

  async function world() {
    const active = await platformKey()
    const retired = await platformKey()
    const jwks: JSONWebKeySet = { keys: [active.publicJwk] }
    const sign = (payload: JWTPayload, key = active, header: Record<string, unknown> = {}) =>
      new SignJWT(payload).setProtectedHeader({ alg: 'EdDSA', kid: key.kid, typ: RUNNER_ACCESS_TOKEN_TYP, ...header }).sign(key.privateKey)
    const opts = (): VerifyOptions => ({ jwks, issuer: ISSUER, workspaceId: WS, runnerId: RID, now, seen: new Map() })
    return { active, retired, jwks, sign, opts }
  }

  test('a token with the contract claims verifies; it carries no wid', async () => {
    const w = await world()
    const c = await verifyRunnerToken(await w.sign(claims(now)), w.opts())
    expect(c).toMatchObject({ ws: WS, rid: RID, role: 'editor', scope: 'rpc' })
    expect(Object.keys(c).sort()).toEqual(['aud', 'cid', 'exp', 'iat', 'iss', 'jti', 'name', 'org', 'rid', 'role', 'scope', 'sub', 'ws'])
    for (const role of ['owner', 'viewer']) await verifyRunnerToken(await w.sign(claims(now, { role })), w.opts())
  })

  test('the claim schema is strict and the constants match the contract', () => {
    expect(RUNNER_ACCESS_TOKEN_TYP).toBe('nexgile-runner-access+jwt')
    expect(RUNNER_TOKEN_MAX_LIFETIME_SECONDS).toBe(60)
    expect(RUNNER_TOKEN_CLOCK_TOLERANCE_SECONDS).toBe(30)
    expect(runnerTokenAudience(WS)).toBe(`nexgile-runner:${WS}`)
    expect(RunnerTokenClaims.safeParse(claims(now)).success).toBe(true)
    expect(RunnerTokenClaims.safeParse({ ...claims(now), wid: WS }).success).toBe(false)
    expect(RunnerTokenClaims.safeParse({ ...claims(now), name: 'x'.repeat(201) }).success).toBe(false)
    expect(RunnerTokenClaims.safeParse({ ...claims(now), cid: 'x'.repeat(65) }).success).toBe(false)
    expect(RunnerTokenClaims.safeParse({ ...claims(now), scope: 'platform_call' }).success).toBe(false)
  })

  test('a token without role, or with role admin, is refused', async () => {
    const w = await world()
    const noRole = claims(now)
    delete noRole.role
    await expect(verifyRunnerToken(await w.sign(noRole), w.opts())).rejects.toThrow()
    await expect(verifyRunnerToken(await w.sign(claims(now, { role: 'admin' })), w.opts())).rejects.toThrow()
  })

  test('exp - iat = 120 is refused (and 0 or negative lifetimes too)', async () => {
    const w = await world()
    await expect(verifyRunnerToken(await w.sign(claims(now, { exp: now + 120 })), w.opts())).rejects.toThrow('exp - iat is 120')
    await expect(verifyRunnerToken(await w.sign(claims(now, { exp: now })), w.opts())).rejects.toThrow()
  })

  test('a wrong aud, a ws that is not the runner workspace, a wrong rid, iss or typ is refused', async () => {
    const w = await world()
    const other = '0190a000-0000-7000-8000-0000000000ff'
    await expect(verifyRunnerToken(await w.sign(claims(now, { aud: runnerTokenAudience(other) })), w.opts())).rejects.toThrow()
    await expect(verifyRunnerToken(await w.sign(claims(now, { ws: other })), w.opts())).rejects.toThrow('ws is not this workspace')
    await expect(verifyRunnerToken(await w.sign(claims(now, { rid: other })), w.opts())).rejects.toThrow('rid is not this runner')
    await expect(verifyRunnerToken(await w.sign(claims(now, { iss: 'https://evil.example' })), w.opts())).rejects.toThrow()
    await expect(verifyRunnerToken(await w.sign(claims(now), w.active, { typ: 'nexgile-platform-call+jwt' }), w.opts())).rejects.toThrow()
    await expect(verifyRunnerToken(await w.sign(claims(now), w.active, { typ: undefined }), w.opts())).rejects.toThrow()
  })

  test('alg none and HS256 are refused', async () => {
    const w = await world()
    const none = `${b64url({ alg: 'none', typ: RUNNER_ACCESS_TOKEN_TYP, kid: w.active.kid })}.${b64url(claims(now))}.`
    await expect(verifyRunnerToken(none, w.opts())).rejects.toThrow()
    // HMAC with the public key's bytes as the secret: the classic key-confusion forgery
    const secret = new Uint8Array(Buffer.from(String(w.active.publicJwk.x), 'base64url'))
    const hs = await new SignJWT(claims(now)).setProtectedHeader({ alg: 'HS256', kid: w.active.kid, typ: RUNNER_ACCESS_TOKEN_TYP }).sign(secret)
    await expect(verifyRunnerToken(hs, w.opts())).rejects.toThrow()
  })

  test('a token signed by a retired key (no longer in the JWKS) is refused, and a changed signature too', async () => {
    const w = await world()
    await expect(verifyRunnerToken(await w.sign(claims(now), w.retired), w.opts())).rejects.toThrow()
    // the retired key's kid with the active key's signature
    await expect(verifyRunnerToken(await w.sign(claims(now), w.active, { kid: w.retired.kid }), w.opts())).rejects.toThrow()
    const good = await w.sign(claims(now))
    const [h, p, s] = good.split('.') as [string, string, string]
    // Change one bit of the signature's bytes (editing its last base64url characters may only touch padding bits).
    const sig = Buffer.from(s, 'base64url')
    sig[10] = sig[10]! ^ 0x01
    const flipped = `${h}.${p}.${sig.toString('base64url')}`
    await expect(verifyRunnerToken(flipped, w.opts())).rejects.toThrow()
  })

  test('exp has 30 seconds of leeway at most', async () => {
    const w = await world()
    const token = await w.sign(claims(now - 80))
    // expired 20 s ago: accepted within the leeway
    await verifyRunnerToken(token, w.opts())
    // expired 31 s ago: refused
    await expect(verifyRunnerToken(await w.sign(claims(now - 91)), w.opts())).rejects.toThrow()
  })

  test('a jti is accepted once within its lifetime (replay)', async () => {
    const w = await world()
    const o = w.opts()
    const token = await w.sign(claims(now))
    await verifyRunnerToken(token, o)
    await expect(verifyRunnerToken(token, o)).rejects.toThrow('jti replayed')
    // a new token with its own jti is fine
    await verifyRunnerToken(await w.sign(claims(now)), o)
  })
})
