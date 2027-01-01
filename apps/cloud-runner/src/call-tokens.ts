/**
 * Tokens with which platform-api brings something for one purpose over the runner's own port: a visitor of an app (SHW-1, `previews.ts`), and a connection of a
 * person's own computer (CLI-4, `tunnels/`). Each is signed with PLT-09's keys and names its purpose, this workspace and this runner; none opens another way than its own.
 */
import { createHash } from 'node:crypto'
import { decodeProtectedHeader, jwtVerify, type JWTPayload } from 'jose'
import type { z } from 'zod'
import { CLOCK_TOLERANCE_SECONDS } from './auth.ts'
import type { JwksCache } from './jwks.ts'

const TOKENS_KEPT = 1_000
const MAX_TOKEN_CHARS = 8_192

export interface CallTokenOptions<Claims> {
  jwks: Pick<JwksCache, 'keySet' | 'refetchForUnknownKid'>
  issuer: string
  workspaceId: string
  runnerId: string
  typ: string
  claims: z.ZodType<Claims>
  /** What the token's header says besides: it is signed like the claims, and a runner of an older image does not refuse the token for it. */
  header?: (header: Readonly<Record<string, unknown>>) => Partial<Claims>
  maxLifetimeSeconds: number
  now?: () => number
}

/** A token is good for many requests until it ends, so what was checked is remembered for that long, by its digest. */
export function callTokenVerifier<Claims extends { ws: string; rid: string; iat: number; exp: number }>(options: CallTokenOptions<Claims>): (token: string) => Promise<Claims | null> {
  const now = options.now ?? Date.now
  const known = new Map<string, Claims>()
  return async (token) => {
    if (!token || token.length > MAX_TOKEN_CHARS) return null
    const digest = createHash('sha256').update(token).digest('base64')
    const before = known.get(digest)
    const seconds = Math.floor(now() / 1000)
    if (before) {
      if (before.exp + CLOCK_TOLERANCE_SECONDS > seconds) return before
      known.delete(digest)
      return null
    }
    let header: ReturnType<typeof decodeProtectedHeader>
    try {
      header = decodeProtectedHeader(token)
    } catch {
      return null
    }
    if (header.alg !== 'EdDSA' || header.typ !== options.typ) return null
    const check = async (keys: Awaited<ReturnType<JwksCache['keySet']>>): Promise<JWTPayload | 'no_key' | null> => {
      if (!keys) return null
      try {
        const { payload } = await jwtVerify(token, keys, {
          algorithms: ['EdDSA'],
          issuer: options.issuer,
          audience: `nexgile-runner:${options.workspaceId}`,
          typ: options.typ,
          clockTolerance: CLOCK_TOLERANCE_SECONDS,
          requiredClaims: ['exp', 'iat', 'jti'],
          currentDate: new Date(now()),
        })
        return payload
      } catch (error) {
        return (error as { code?: unknown }).code === 'ERR_JWKS_NO_MATCHING_KEY' ? 'no_key' : null
      }
    }
    let payload = await check(await options.jwks.keySet())
    // A key we do not know: the platform may have changed its key
    if (payload === 'no_key') payload = await check(await options.jwks.refetchForUnknownKid())
    if (!payload || payload === 'no_key') return null
    const parsed = options.claims.safeParse(payload)
    if (!parsed.success) return null
    const claims = { ...parsed.data, ...options.header?.(header) }
    if (claims.ws.toLowerCase() !== options.workspaceId || claims.rid.toLowerCase() !== options.runnerId) return null
    if (claims.exp - claims.iat > options.maxLifetimeSeconds || claims.iat > seconds + CLOCK_TOLERANCE_SECONDS) return null
    known.set(digest, claims)
    if (known.size > TOKENS_KEPT) known.delete(known.keys().next().value!)
    return claims
  }
}
