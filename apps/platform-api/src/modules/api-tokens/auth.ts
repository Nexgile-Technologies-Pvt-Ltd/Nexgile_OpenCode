/**
 * Bearer authentication with API tokens (PLT-14 step 6).
 *
 * `authenticateApiToken(token, { ip })` checks one token. The format and checksum come first, with no database query,
 * so garbage and typos cost nothing. Then the row is found by the SHA-256 of the token, through the system task
 * `auth.api_token_lookup`. An expired or revoked token, a deleted organisation, or a personal token whose owner is
 * disabled are refused. HND-04's `/mcp` calls it directly; every route gets it through `withApiTokens`.
 *
 * `withApiTokens(inner)` wraps the session authenticator:
 * - `Authorization: Bearer …` together with the session cookie answers 400 `bad_request` (`ambiguous_credentials`);
 * - a bearer token on a route that is not `session_or_token` answers 401 (`session_only`), whatever the token is: the
 *   answer says that the route takes no token, so nobody makes a new one for it;
 * - after 30 different tokens from one address were refused in a minute, every bearer request from it answers 429,
 *   a valid token too (a program that repeats one dead token does not lock out its neighbours);
 * - unknown, expired, revoked and malformed tokens all answer the same 401 with
 *   `WWW-Authenticate: Bearer error="invalid_token"`; the reason goes only to the log (`api_token_auth_failed`, with
 *   `actor_id` the token's id when it is known) and to `api_token_auth_failures_total{reason}`;
 * - a known token that is expired or revoked is audited `auth.api_token_rejected`, at most once per token an hour;
 * - a valid token counts against 600 requests a minute for itself (1800 for the token of the company's directory, which
 *   sends every person and group of a large company one by one) and 3000 a minute for all of its organisation's tokens
 *   (429 with `Retry-After`).
 *
 * `last_used_at` and `last_used_ip` are written at most once every 5 minutes per token.
 */
import { ownRolesOn, type Db } from '@nexgile/db'
import { DIRECTORY_SCOPE } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { hashApiToken, parseApiToken } from '../../auth/api-token-format.ts'
import type { ApiTokenPrincipal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { bearerToken, type Authenticator } from '../../http/middleware/authenticate.ts'
import { failedTokens, type RateLimitResult, type RateLimitStore } from '../../http/middleware/rate-limit.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter, MetricsRegistry } from '../../observability/metrics.ts'
import { lookupToken, rightsOfToken, touchToken, TOUCH_EVERY_MS } from './store.ts'
import { networkOf } from '../../http/middleware/client-ip.ts'

export type ApiTokenFailure = 'malformed' | 'unknown' | 'expired' | 'revoked'
export type ApiTokenCheck = { ok: true; principal: ApiTokenPrincipal } | { ok: false; reason: ApiTokenFailure; tokenId?: string }

export const TOKEN_LIMIT_PER_MINUTE = 600
export const DIRECTORY_TOKEN_LIMIT_PER_MINUTE = 1800
export const ORG_TOKEN_LIMIT_PER_MINUTE = 3000
export const FAILED_AUTH_PER_IP_PER_MINUTE = 30

export interface ApiTokenMetrics {
  failures: Counter
  requests: Counter
}

const byRegistry = new WeakMap<MetricsRegistry, ApiTokenMetrics>()

/** One set per registry (several apps of a test may share one). */
export function createApiTokenMetrics(registry: MetricsRegistry): ApiTokenMetrics {
  let m = byRegistry.get(registry)
  if (!m) {
    m = {
      failures: registry.counter('api_token_auth_failures_total', 'Bearer authentications refused, by reason (malformed, unknown, expired, revoked).', ['reason']),
      requests: registry.counter('api_token_requests_total', 'Requests authenticated with an API token, by token kind.', ['kind']),
    }
    byRegistry.set(registry, m)
  }
  return m
}

export interface ApiTokenAuthDeps {
  db: Db
  now: () => number
  log: Logger
  metrics: ApiTokenMetrics
  rateLimitStore: RateLimitStore
  auditSink: AuditSink
  /** The session cookie's name, to refuse a request that carries both credentials. */
  sessionCookie: string
}

export interface ApiTokenAuth {
  authenticateApiToken(token: string, ctx: { ip: string }): Promise<ApiTokenCheck>
}

export function createApiTokenAuth(deps: ApiTokenAuthDeps): ApiTokenAuth {
  const rejected = async (tokenId: string, orgId: string, kind: 'personal' | 'service', reason: 'expired' | 'revoked') => {
    const hour = Math.floor(deps.now() / 3_600_000)
    const first = await deps.rateLimitStore.hit(`api_token_rejected|${tokenId}|${hour}`, 1, 3600).catch(() => ({ allowed: false }))
    if (!first.allowed) return
    await deps.auditSink
      .record({ action: 'auth.api_token_rejected', orgId, actor: { type: 'api_token', id: tokenId }, target: { type: 'api_token', id: tokenId }, outcome: 'denied', details: { kind, reason } })
      .catch((err) => deps.log.warn('Audit of a rejected API token failed', { event: 'api_token_rejected_audit_failed', token_id: tokenId, err }))
  }

  return {
    async authenticateApiToken(token, ctx) {
      if (parseApiToken(token) === null) return { ok: false, reason: 'malformed' }
      const row = await lookupToken(deps.db, hashApiToken(token))
      if (!row) return { ok: false, reason: 'unknown' }
      const now = deps.now()
      const kind = row.kind
      if (row.revokedAt || row.orgDeleted || (kind === 'personal' && row.ownerDisabled)) {
        await rejected(row.id, row.orgId, kind, 'revoked')
        return { ok: false, reason: 'revoked', tokenId: row.id }
      }
      if (row.expiresAt.getTime() <= now) {
        await rejected(row.id, row.orgId, kind, 'expired')
        return { ok: false, reason: 'expired', tokenId: row.id }
      }
      if (!row.lastUsedAt || now - row.lastUsedAt.getTime() >= TOUCH_EVERY_MS) {
        await touchToken(deps.db, row.orgId, row.id, new Date(now), ctx.ip).catch((err) =>
          deps.log.warn('API token last-use update failed', { event: 'api_token_touch_failed', token_id: row.id, err }),
        )
      }
      const serviceRights = kind === 'service' && ownRolesOn(row.orgId) ? await rightsOfToken(deps.db, row.orgId, row.id) : []
      return {
        ok: true,
        principal: {
          kind: 'api_token',
          tokenId: row.id,
          orgId: row.orgId,
          tokenKind: kind,
          userId: kind === 'personal' ? (row.userId as string) : row.createdBy,
          scopes: Object.freeze([...row.scopes]),
          serviceRole: kind === 'service' ? row.serviceRole : null,
          ...(serviceRights.length > 0 && { serviceRights }),
        },
      }
    },
  }
}

/**
 * What whoever sent a refused token reads: a program shows it to its person, who has no page to "sign in to continue" on
 * (#1865). The same for an unknown, an ended and a revoked one: the answer does not say which.
 */
export const TOKEN_REFUSED = 'This API token does not work: it has ended, was revoked, or was not copied whole. Make a new one in Nexgile, under API tokens.'

const invalidToken = () => new ApiError('unauthenticated', TOKEN_REFUSED, { headers: { 'WWW-Authenticate': 'Bearer error="invalid_token"' } })

const sessionOnly = () =>
  new ApiError('unauthenticated', 'This route takes a signed-in browser session, not an API token.', {
    headers: { 'WWW-Authenticate': 'Bearer' },
    details: { reason: 'session_only' },
  })

function limited(result: RateLimitResult, limit: number, now: number): ApiError {
  const retryAfter = Math.max(1, Math.ceil((result.resetAt - now) / 1000))
  return new ApiError('rate_limited', undefined, {
    headers: { 'Retry-After': String(retryAfter), 'RateLimit-Limit': String(limit), 'RateLimit-Remaining': '0', 'RateLimit-Reset': String(retryAfter) },
    details: { retryAfterSeconds: retryAfter },
  })
}

function hasCookie(header: string | null, name: string): boolean {
  if (!header) return false
  return header.split(';').some((part) => part.trim().startsWith(`${name}=`) && part.trim().length > name.length + 1)
}

/** The authenticator of every route: bearer tokens as above, everything else to `inner` (PLT-03's sessions). */
export function withApiTokens(inner: Authenticator, auth: ApiTokenAuth, deps: Pick<ApiTokenAuthDeps, 'rateLimitStore' | 'now' | 'metrics' | 'sessionCookie'>): Authenticator {
  return {
    async authenticate(input) {
      const header = input.request.headers.get('authorization')
      const route = input.route
      if (!header || route.auth === 'public' || route.auth === 'webhook' || route.auth === 'runner' || route.auth === 'operator') return inner.authenticate(input)
      if (!/^bearer\b/i.test(header)) return inner.authenticate(input)
      if (hasCookie(input.request.headers.get('cookie'), deps.sessionCookie)) {
        throw new ApiError('bad_request', 'Send a session cookie or a bearer token, not both.', { details: { reason: 'ambiguous_credentials' } })
      }
      // Token management, sign-out, secrets, billing and the gateway are session-only: a token cannot reach them.
      if (route.auth !== 'session_or_token') throw sessionOnly()
      const now = deps.now()
      const token = bearerToken(header)
      const failed = failedTokens(deps.rateLimitStore, `api_token_failed|ip:${networkOf(input.clientIp)}`, FAILED_AUTH_PER_IP_PER_MINUTE, token ?? '')
      const blocked = await failed.blocked()
      if (blocked) throw limited(blocked, FAILED_AUTH_PER_IP_PER_MINUTE, now)
      const check: ApiTokenCheck = token ? await auth.authenticateApiToken(token, { ip: input.clientIp }) : { ok: false, reason: 'malformed' }
      if (!check.ok) {
        deps.metrics.failures.inc({ reason: check.reason })
        // the known token's id goes out as actor_id: the log redacts every field whose name says token
        input.log.info('API token refused', { event: 'api_token_auth_failed', reason: check.reason, ...(check.tokenId ? { actor_type: 'api_token', actor_id: check.tokenId } : {}) })
        await failed.count()
        throw invalidToken()
      }
      const p = check.principal
      const perToken = p.scopes.includes(DIRECTORY_SCOPE) ? DIRECTORY_TOKEN_LIMIT_PER_MINUTE : TOKEN_LIMIT_PER_MINUTE
      const own = await deps.rateLimitStore.hit(`api_token|token:${p.tokenId}`, perToken, 60)
      if (!own.allowed) throw limited(own, perToken, now)
      const org = await deps.rateLimitStore.hit(`api_token|org:${p.orgId}`, ORG_TOKEN_LIMIT_PER_MINUTE, 60)
      if (!org.allowed) throw limited(org, ORG_TOKEN_LIMIT_PER_MINUTE, now)
      deps.metrics.requests.inc({ kind: p.tokenKind })
      return p
    },
  }
}
