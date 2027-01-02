/**
 * Who may connect to the runner (RUN-01 step 5). Every WebSocket handshake carries one token, checked
 * once; the connection then lives until it closes.
 *
 * Platform mode accepts two kinds of platform-signed EdDSA JWT, both checked against PLT-09's JWKS:
 * - a person's runner access token (`typ: nexgile-runner-access+jwt`, minted per connection by the
 *   gateway, PLT-08): principal `kind: 'person'` with the token's role and name;
 * - a platform service's call token (`typ: nexgile-platform-call+jwt`, PLT-15's `callRunner`):
 *   principal `kind: 'platform'`, only for a service in `PLATFORM_SERVICES`.
 * Checks: `alg` EdDSA only, `typ`, signature, `iss`, `aud` = `nexgile-runner:<workspace>` and `ws` =
 * this workspace, `rid` = this runner, `exp` (30 s leeway), `exp - iat <= 60`, the claim schema, and
 * `jti` not seen before (kept 120 s, at most 10,000 entries).
 *
 * Dev mode compares the token with the dev token file's content (`timingSafeEqual`).
 *
 * Each attempt writes one `runner.handshake` line with the result and reason code, the subject, kind
 * and `jti`; never the token or the display name.
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import { decodeJwt, decodeProtectedHeader, jwtVerify, type JWTPayload } from 'jose'
import type { Principal } from '@nexgile/server-core/transport'
import { platformServiceEntry, readRunnerTokenRights } from '@nexgile/platform-client/internal'
import type { RunnerConfig } from './config.ts'
import { JwksCache } from './jwks.ts'
import { logEvent } from './log.ts'
import {
  MAX_TOKEN_LIFETIME_SECONDS,
  PLATFORM_CALL_TOKEN_TYP,
  PlatformCallClaims,
  RUNNER_ACCESS_TOKEN_TYP,
  RunnerTokenClaims,
} from './token-claims.ts'

export type HandshakeRefusal =
  | 'expired'
  | 'audience'
  | 'issuer'
  | 'signature'
  | 'lifetime'
  | 'malformed'
  | 'runner_id'
  | 'replay'
  | 'jwks_unavailable'
  | 'platform_service_unknown'
  | 'dev_token'

export type TokenVerifier = (token: string) => Promise<Principal | null>

/** Clock leeway on `exp` (and on an `iat` in the future), in seconds. */
export const CLOCK_TOLERANCE_SECONDS = 30
/** How long a seen `jti` is remembered: the 60 s lifetime plus the leeway on both ends, for a token of a clock that is ahead. */
export const REPLAY_TTL_MS = (MAX_TOKEN_LIFETIME_SECONDS + 2 * CLOCK_TOLERANCE_SECONDS) * 1000
export const REPLAY_CACHE_MAX = 10_000
/** A token longer than this is refused without parsing. */
const MAX_TOKEN_CHARS = 8_192

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Remembers `jti` values for their lifetime; the oldest is dropped when it is full. */
export class ReplayCache {
  private readonly seen = new Map<string, number>()
  constructor(private readonly ttlMs = REPLAY_TTL_MS, private readonly max = REPLAY_CACHE_MAX, private readonly now: () => number = Date.now) {}

  /** True the first time a `jti` is seen within its lifetime; false for a replay. Synchronous, so two handshakes at once cannot both pass. */
  firstUse(jti: string): boolean {
    const now = this.now()
    // Entries are added in time order with one TTL, so the expired ones are at the front.
    for (const [key, expires] of this.seen) {
      if (expires > now) break
      this.seen.delete(key)
    }
    const expires = this.seen.get(jti)
    if (expires !== undefined && expires > now) return false
    this.seen.set(jti, now + this.ttlMs)
    while (this.seen.size > this.max) {
      const oldest = this.seen.keys().next().value
      if (oldest === undefined) break
      this.seen.delete(oldest)
    }
    return true
  }

  get size(): number {
    return this.seen.size
  }
}

export interface TokenVerifierDeps {
  jwks?: JwksCache
  now?: () => number
  replay?: ReplayCache
  /** The dev token (dev mode), read once at start. */
  devToken?: string
}

export interface TokenVerifierHandle {
  verify: TokenVerifier
  /** Platform mode: the JWKS cache (readiness check `jwks`). */
  jwks?: JwksCache
}

/**
 * The handshake check for this runner's mode. In platform mode the JWKS cache is created (not started:
 * the caller starts it) unless one is given.
 */
export function createTokenVerifier(cfg: RunnerConfig, deps: TokenVerifierDeps = {}): TokenVerifier {
  return createTokenVerifierHandle(cfg, deps).verify
}

export function createTokenVerifierHandle(cfg: RunnerConfig, deps: TokenVerifierDeps = {}): TokenVerifierHandle {
  if (cfg.mode === 'dev') {
    if (!deps.devToken) throw new Error('dev mode needs the dev token')
    return { verify: devVerifier(deps.devToken) }
  }
  if (!cfg.jwksUrl || !cfg.tokenIssuer) throw new Error('platform mode needs NEXGILE_RUNNER_JWKS_URL and NEXGILE_RUNNER_TOKEN_ISSUER')
  const now = deps.now ?? Date.now
  const jwks = deps.jwks ?? new JwksCache({ url: cfg.jwksUrl, now })
  const replay = deps.replay ?? new ReplayCache(REPLAY_TTL_MS, REPLAY_CACHE_MAX, now)
  const issuer = cfg.tokenIssuer
  const audience = `nexgile-runner:${cfg.workspaceId}`

  const verify: TokenVerifier = async (token) => {
    const started = performance.now()
    let jti: string | undefined
    const refuse = (reason: HandshakeRefusal, extra: Record<string, unknown> = {}): null => {
      logEvent('runner.handshake', { result: 'refused', reason, ...(jti ? { jti } : {}), ...extra, ms: round(performance.now() - started) }, 'warn')
      return null
    }
    if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_CHARS) return refuse('malformed')

    let header: ReturnType<typeof decodeProtectedHeader>
    try {
      header = decodeProtectedHeader(token)
      // The jti is logged only when it is a uuid (it is not verified yet, so never echo other text).
      const claimed = decodeJwt(token).jti
      if (typeof claimed === 'string' && UUID.test(claimed)) jti = claimed.toLowerCase()
    } catch {
      return refuse('malformed')
    }
    if (header.alg !== 'EdDSA') return refuse('signature', { alg: typeof header.alg === 'string' ? header.alg.slice(0, 16) : 'missing' })
    const kind = header.typ === RUNNER_ACCESS_TOKEN_TYP ? 'person' : header.typ === PLATFORM_CALL_TOKEN_TYP ? 'platform' : null
    if (!kind) return refuse('malformed', { typ: 'unexpected' })

    let keys = await jwks.keySet()
    if (!keys) return refuse('jwks_unavailable')
    const options = {
      algorithms: ['EdDSA'],
      issuer,
      audience,
      typ: header.typ,
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
      requiredClaims: ['exp', 'iat', 'jti'],
      currentDate: new Date(now()),
    }
    let payload: JWTPayload
    try {
      payload = (await jwtVerify(token, keys, options)).payload
    } catch (error) {
      if (codeOf(error) === 'ERR_JWKS_NO_MATCHING_KEY') {
        // A kid we do not know: the platform may have rotated its key. One refetch per cooldown.
        keys = await jwks.refetchForUnknownKid()
        if (!keys) return refuse('signature', { kid: 'unknown' })
        try {
          payload = (await jwtVerify(token, keys, { ...options, currentDate: new Date(now()) })).payload
        } catch (retryError) {
          return refuse(reasonOf(retryError))
        }
      } else {
        return refuse(reasonOf(error))
      }
    }

    const nowSeconds = Math.floor(now() / 1000)
    if (kind === 'person') {
      const parsed = RunnerTokenClaims.safeParse(payload)
      if (!parsed.success) return refuse('malformed', { fields: fieldsOf(parsed.error) })
      const c = parsed.data
      const check = commonChecks(c)
      if (check) return refuse(check)
      // the header was read before; the signature that was checked since covers it too
      const rights = readRunnerTokenRights(header)
      if (rights === null) return refuse('malformed', { fields: 'rights' })
      if (!replay.firstUse(c.jti.toLowerCase())) return refuse('replay')
      const principal: Principal = {
        sub: c.sub,
        orgId: c.org,
        workspaceId: c.ws,
        role: c.role,
        ...(rights ? { rights } : {}),
        name: c.name,
        kind: 'person',
        tokenId: c.jti,
      }
      logEvent('runner.handshake', { result: 'accepted', kind: 'person', sub: c.sub, role: c.role, ...(rights ? { rights: rights.length } : {}), jti: c.jti, cid: c.cid, ms: round(performance.now() - started) })
      return principal
    }

    const parsed = PlatformCallClaims.safeParse(payload)
    if (!parsed.success) return refuse('malformed', { fields: fieldsOf(parsed.error) })
    const c = parsed.data
    const check = commonChecks(c)
    if (check) return refuse(check)
    const service = c.sub.slice('platform:'.length)
    if (!platformServiceEntry(service)) return refuse('platform_service_unknown', { service: service.slice(0, 64) })
    if (!replay.firstUse(c.jti.toLowerCase())) return refuse('replay')
    const principal: Principal = {
      sub: c.sub,
      orgId: c.org,
      workspaceId: c.ws,
      role: 'platform',
      name: service,
      kind: 'platform',
      tokenId: c.jti,
      actingFor: { sub: c.act.sub, ...(c.act.chat !== undefined && { chat: c.act.chat }) },
    }
    logEvent('runner.handshake', { result: 'accepted', kind: 'platform', sub: c.sub, actingFor: c.act.sub, jti: c.jti, ms: round(performance.now() - started) })
    return principal

    function commonChecks(c: { ws: string; rid: string; iat: number; exp: number }): HandshakeRefusal | null {
      if (c.ws.toLowerCase() !== cfg.workspaceId) return 'audience'
      if (c.rid.toLowerCase() !== cfg.runnerId) return 'runner_id'
      if (c.exp - c.iat > MAX_TOKEN_LIFETIME_SECONDS) return 'lifetime'
      if (c.iat > nowSeconds + CLOCK_TOLERANCE_SECONDS) return 'malformed'
      return null
    }
  }

  return { verify, jwks }
}

/** Dev mode: the one static token of `NEXGILE_RUNNER_DEV_TOKEN_FILE`. */
function devVerifier(devToken: string): TokenVerifier {
  const expected = digest(devToken)
  return async (token) => {
    const ok = typeof token === 'string' && token.length > 0 && timingSafeEqual(digest(token), expected)
    if (!ok) {
      logEvent('runner.handshake', { result: 'refused', reason: 'dev_token' satisfies HandshakeRefusal }, 'warn')
      return null
    }
    logEvent('runner.handshake', { result: 'accepted', kind: 'person', sub: 'dev', role: 'owner', jti: 'dev' })
    return { ...DEV_PRINCIPAL }
  }
}

export const DEV_PRINCIPAL: Readonly<Principal> = Object.freeze({
  sub: 'dev',
  orgId: 'dev',
  workspaceId: 'dev',
  role: 'owner',
  name: 'Developer',
  kind: 'person',
  tokenId: 'dev',
})

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest()
}

function codeOf(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : undefined
}

/** Maps a jose error to a reason code. */
function reasonOf(error: unknown): HandshakeRefusal {
  switch (codeOf(error)) {
    case 'ERR_JWT_EXPIRED':
      return 'expired'
    case 'ERR_JWT_CLAIM_VALIDATION_FAILED': {
      const claim = (error as { claim?: string }).claim
      if (claim === 'iss') return 'issuer'
      if (claim === 'aud') return 'audience'
      return 'malformed'
    }
    case 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED':
    case 'ERR_JOSE_ALG_NOT_ALLOWED':
    case 'ERR_JWKS_NO_MATCHING_KEY':
    case 'ERR_JWKS_MULTIPLE_MATCHING_KEYS':
      return 'signature'
    default:
      return 'malformed'
  }
}

function fieldsOf(error: { issues: Array<{ path: PropertyKey[] }> }): string[] {
  return [...new Set(error.issues.map(i => String(i.path[0] ?? '(root)')))].slice(0, 10)
}

function round(ms: number): number {
  return Math.round(ms * 100) / 100
}
