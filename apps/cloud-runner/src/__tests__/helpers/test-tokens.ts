/**
 * Test tokens for the runner's handshake checks: a thin wrapper over the fake platform's signing code
 * (`fake-platform.ts`), plus the tokens a platform never issues (`alg: none`, HS256, a key outside the
 * JWKS) for the refusal tests.
 */
import { randomUUID } from 'node:crypto'
import { SignJWT, type JWTPayload } from 'jose'
import { PLATFORM_CALL_TOKEN_TYP, RUNNER_ACCESS_TOKEN_TYP } from '../../token-claims.ts'
import { generateSigningKey, type FakePlatform, type SignOptions } from './fake-platform.ts'

export type ClaimOverrides = Record<string, unknown>

/** A valid person token's claims for this fake platform, with overrides (`undefined` removes a claim). */
export function personClaims(platform: FakePlatform, overrides: ClaimOverrides = {}): JWTPayload {
  const iat = Math.floor(Date.now() / 1000)
  return apply({
    iss: platform.issuer,
    aud: `nexgile-runner:${platform.workspaceId}`,
    sub: randomUUID(),
    org: platform.orgId,
    ws: platform.workspaceId,
    rid: platform.runnerId,
    role: 'editor',
    name: 'Test Person',
    cid: `cid-${randomUUID().slice(0, 8)}`,
    scope: 'rpc',
    jti: randomUUID(),
    iat,
    exp: iat + 60,
  }, overrides)
}

/** A valid platform-call token's claims, with overrides. */
export function platformCallClaims(platform: FakePlatform, overrides: ClaimOverrides = {}): JWTPayload {
  const iat = Math.floor(Date.now() / 1000)
  return apply({
    iss: platform.issuer,
    aud: `nexgile-runner:${platform.workspaceId}`,
    sub: 'platform:test',
    act: { sub: randomUUID() },
    org: platform.orgId,
    ws: platform.workspaceId,
    rid: platform.runnerId,
    scope: 'platform_call',
    jti: randomUUID(),
    iat,
    exp: iat + 60,
  }, overrides)
}

export function personToken(platform: FakePlatform, overrides: ClaimOverrides = {}, opts: SignOptions = {}): Promise<string> {
  return platform.sign(personClaims(platform, overrides), { typ: RUNNER_ACCESS_TOKEN_TYP, ...opts })
}

export function platformCallToken(platform: FakePlatform, overrides: ClaimOverrides = {}, opts: SignOptions = {}): Promise<string> {
  return platform.sign(platformCallClaims(platform, overrides), { typ: PLATFORM_CALL_TOKEN_TYP, ...opts })
}

/** `alg: none`, no signature. */
export function unsignedToken(claims: JWTPayload, typ = RUNNER_ACCESS_TOKEN_TYP): string {
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
  return `${enc({ alg: 'none', typ })}.${enc(claims)}.`
}

/** HS256 with the platform's public key bytes as the secret (the classic algorithm confusion). */
export async function hs256Token(platform: FakePlatform, claims: JWTPayload, typ = RUNNER_ACCESS_TOKEN_TYP): Promise<string> {
  const secret = new TextEncoder().encode(JSON.stringify(platform.currentKey().publicJwk))
  return new SignJWT(claims).setProtectedHeader({ alg: 'HS256', typ, kid: platform.currentKey().kid }).sign(secret)
}

/** Signed with a key the platform never published (kid unknown to the JWKS). */
export async function foreignKeyToken(platform: FakePlatform, claims: JWTPayload, typ = RUNNER_ACCESS_TOKEN_TYP): Promise<string> {
  return platform.sign(claims, { typ, key: await generateSigningKey() })
}

function apply(base: JWTPayload, overrides: ClaimOverrides): JWTPayload {
  const out: Record<string, unknown> = { ...base }
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) delete out[k]
    else out[k] = v
  }
  return out as JWTPayload
}
