/**
 * Metrics of the OAuth authorization server (HND-06 step 12; never a person, client, grant or token as a label):
 * - `oauth_registrations_total{result}`: dynamic registrations, by `created`, `refused` (invalid metadata or redirect
 *   URI), `rate_limited` (the 10 per hour of one address, or the 1,000 per day of everyone) and `disabled` (OPS-16's
 *   `specs.oauth_registration` is off). OPS-04's ticket fires above 1,000 created in a day.
 * - `oauth_resource_defaulted_total`: authorization requests without `resource`, given `/mcp`.
 * - `oauth_tokens_issued_total{grant_type,client_kind}`: token pairs issued by the token endpoint, by
 *   `authorization_code`, `refresh_token` or `device_code` (CLI-1) and the client's kind.
 * - `oauth_verify_total{outcome}`: `verifyAccessToken` calls, by `ok` or why the token was refused; `error` is a
 *   database failure, which OPS-04 pages on above 1 percent for 5 minutes (verify.ts lists the outcomes).
 * - `oauth_refresh_reuse_total`: rotated refresh tokens presented again more than 10 seconds later (the first such
 *   use revokes the grant, `oauth.refresh_reuse`); OPS-04's ticket fires above 10 in an hour.
 * Each is exported at 0 from the start for its known results, so `increase()` sees an instance's first.
 */
import { DEVICE_GRANT_TYPE, OAUTH_CLIENT_KINDS } from '@nexgile/platform-client'
import type { Counter, MetricsRegistry } from '../../observability/metrics.ts'

/** The grant types of the token endpoint. */
export const TOKEN_GRANT_TYPES = ['authorization_code', 'refresh_token', 'device_code'] as const
export type TokenGrantType = (typeof TOKEN_GRANT_TYPES)[number]
/** The short name of a `grant_type`, which for a sign-in with a code is a whole address. */
export const grantTypeLabel = (grantType: 'authorization_code' | 'refresh_token' | typeof DEVICE_GRANT_TYPE): TokenGrantType => (grantType === DEVICE_GRANT_TYPE ? 'device_code' : grantType)

/** `oauth_verify_total`'s outcomes (verify.ts says what each means). */
export const VERIFY_OUTCOMES = ['ok', 'malformed', 'unknown', 'not_access', 'expired', 'revoked', 'grant_revoked', 'client_disabled', 'user_inactive', 'wrong_resource', 'error'] as const
export type VerifyOutcome = (typeof VERIFY_OUTCOMES)[number]

export const REGISTRATION_RESULTS = ['created', 'refused', 'rate_limited', 'disabled'] as const
export type RegistrationResult = (typeof REGISTRATION_RESULTS)[number]

export interface OAuthMetrics {
  registrations: Counter
  resourceDefaulted: Counter
  tokensIssued: Counter
  verify: Counter
  refreshReuse: Counter
}

const byRegistry = new WeakMap<MetricsRegistry, OAuthMetrics>()

export function createOAuthMetrics(registry: MetricsRegistry): OAuthMetrics {
  let m = byRegistry.get(registry)
  if (!m) {
    m = {
      registrations: registry.counter('oauth_registrations_total', 'OAuth dynamic client registrations, by result (created, refused, rate_limited, disabled).', ['result']),
      resourceDefaulted: registry.counter('oauth_resource_defaulted_total', 'OAuth authorization requests without a resource parameter, given the MCP endpoint.', []),
      tokensIssued: registry.counter('oauth_tokens_issued_total', 'OAuth token pairs issued, by grant type and client kind.', ['grant_type', 'client_kind']),
      verify: registry.counter('oauth_verify_total', 'OAuth access token checks, by outcome (ok, a refusal reason, or error for a database failure).', ['outcome']),
      refreshReuse: registry.counter('oauth_refresh_reuse_total', 'Rotated OAuth refresh tokens presented again after the 10-second grace (possible theft; the grant is revoked).', []),
    }
    for (const result of REGISTRATION_RESULTS) m.registrations.inc({ result }, 0)
    m.resourceDefaulted.inc({}, 0)
    for (const grant_type of TOKEN_GRANT_TYPES) for (const client_kind of OAUTH_CLIENT_KINDS) m.tokensIssued.inc({ grant_type, client_kind }, 0)
    for (const outcome of VERIFY_OUTCOMES) m.verify.inc({ outcome }, 0)
    m.refreshReuse.inc({}, 0)
    byRegistry.set(registry, m)
  }
  return m
}
