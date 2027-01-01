/**
 * Checking an access token (HND-06 step 10): the only way other modules read OAuth tokens. HND-01's `/mcp` and the
 * route binder (`oauth` principals) call `verifyAccessToken(raw, expectedResource)` from `deps.oauth`.
 *
 * Null when the string is not an access token, its hash is unknown, it is a refresh token, it expired or was revoked,
 * its grant was revoked, its client was turned off, its person is disabled, suspended or deleted (PLT-03, OPS-13), or
 * it is for another resource. Nothing is cached, so a revocation counts on the next request. The grant's
 * `last_used_at` (and its client's) is written at most once per 5 minutes. Each call counts in
 * `oauth_verify_total{outcome}`; `error` is a database failure (thrown to the caller), never a refusal.
 *
 * A token carries no organisation access: every route still calls PLT-04's `authorize()` with the person, so someone
 * removed from an organisation loses access on the next call.
 */
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js'
import { OAUTH_RESOURCE_PATHS, type OAuthResourcePath } from '@nexgile/platform-client'
import type { Db } from '@nexgile/db'
import type { OAuthPrincipal } from '../../http/context.ts'
import type { Logger } from '../../observability/logger.ts'
import type { OAuthMetrics, VerifyOutcome } from './metrics.ts'
import { resourcePathOf, resourceUrl } from './resources.ts'
import { lookupAccessToken, touchClient, touchGrant } from './store.ts'
import { hashCredential, isCredential } from './tokens.ts'

export type { OAuthPrincipal }

/** A grant's `last_used_at` is written at most this often. */
export const GRANT_TOUCH_EVERY_MS = 5 * 60_000

export interface OAuthVerifierDeps {
  db: Db
  /** Epoch milliseconds (a fake clock in tests). */
  now: () => number
  publicUrl: string
  metrics: OAuthMetrics
  log: Logger
}

export interface OAuthVerifier {
  /** The principal of `raw` for `expectedResource` (an identifier `<url>/mcp`, or a path `/mcp`), or null. */
  verifyAccessToken(raw: string, expectedResource: string): Promise<OAuthPrincipal | null>
  /** The same, with the reason of a refusal (for the authenticator's log and tests). */
  check(raw: string, expectedResource: string): Promise<{ principal: OAuthPrincipal | null; outcome: VerifyOutcome }>
}

/** `/mcp` or `/api` from an identifier of this server or a path; null for anything else. */
export function expectedPath(publicUrl: string, expected: string): OAuthResourcePath | null {
  if ((OAUTH_RESOURCE_PATHS as readonly string[]).includes(expected)) return expected as OAuthResourcePath
  return resourcePathOf(publicUrl, expected)
}

export function createOAuthVerifier(deps: OAuthVerifierDeps): OAuthVerifier {
  const verifier: OAuthVerifier = {
    async verifyAccessToken(raw, expectedResource) {
      return (await verifier.check(raw, expectedResource)).principal
    },
    async check(raw, expectedResource) {
      const done = (outcome: VerifyOutcome, principal: OAuthPrincipal | null = null) => {
        deps.metrics.verify.inc({ outcome })
        return { principal, outcome }
      }
      if (!isCredential(raw, 'access')) return done('malformed')
      const want = expectedPath(deps.publicUrl, expectedResource)
      let row: Awaited<ReturnType<typeof lookupAccessToken>>
      try {
        row = await lookupAccessToken(deps.db, hashCredential(raw))
      } catch (err) {
        done('error')
        deps.log.error('OAuth token check failed', { event: 'oauth_verify_failed', err })
        throw err
      }
      if (!row) return done('unknown')
      if (row.kind !== 'access') return done('not_access')
      const now = deps.now()
      if (row.expiresAt.getTime() <= now) return done('expired')
      if (row.revokedAt) return done('revoked')
      if (row.grantRevokedAt) return done('grant_revoked')
      if (row.clientDisabledAt) return done('client_disabled')
      if (row.userInactive) return done('user_inactive')
      if (want === null || row.resource !== want) return done('wrong_resource')
      if (!row.grantLastUsedAt || now - row.grantLastUsedAt.getTime() >= GRANT_TOUCH_EVERY_MS) {
        const at = new Date(now)
        await Promise.all([touchGrant(deps.db, row.grantId, at), touchClient(deps.db, row.clientId, at)]).catch((err) =>
          deps.log.warn('OAuth grant last-use update failed', { event: 'oauth_grant_touch_failed', grant_id: row.grantId, err }),
        )
      }
      return done('ok', {
        kind: 'oauth',
        userId: row.userId,
        clientId: row.clientId,
        clientName: row.clientName,
        grantId: row.grantId,
        familyId: row.familyId,
        scopes: Object.freeze([...row.scopes]),
        resource: resourceUrl(deps.publicUrl, want),
        expiresAt: Math.floor(row.expiresAt.getTime() / 1000),
        identityProviderId: row.identityProviderUntil && row.identityProviderUntil.getTime() > now ? row.identityProviderId : null,
      })
    },
  }
  return verifier
}

/** The SDK's `AuthInfo` of a verified token, for HND-01's MCP server (`extra` holds the person and grant). */
export function toMcpAuthInfo(p: OAuthPrincipal, raw: string): AuthInfo {
  return {
    token: raw,
    clientId: p.clientId,
    scopes: [...p.scopes],
    expiresAt: p.expiresAt,
    resource: new URL(p.resource),
    extra: { userId: p.userId, grantId: p.grantId, clientName: p.clientName },
  }
}
