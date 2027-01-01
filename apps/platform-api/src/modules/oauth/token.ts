/**
 * The token endpoint and revocation (HND-06 steps 8 and 9), public, cookie-free and open to every origin; both take an
 * `application/x-www-form-urlencoded` body (RFC 6749 §3.2), each parameter at most once.
 *
 * `POST /api/v1/oauth/token`:
 * - `grant_type=authorization_code`: `code`, `client_id`, `redirect_uri` (the one of the authorization request),
 *   `code_verifier` (PKCE S256) and an optional `resource` (one of the request's; the first one without it);
 * - `grant_type=refresh_token`: `refresh_token`, `client_id`, an optional `resource` (one of the grant's: a
 *   first-party client switches between `/mcp` and `/api` this way) and an optional narrower `scope`.
 * - `grant_type=urn:ietf:params:oauth:grant-type:device_code` (CLI-1, device.ts): `device_code`, `client_id` and an optional `resource`; until the
 *   person has answered, `authorization_pending`.
 * The answer is `{ access_token, token_type: 'Bearer', expires_in, refresh_token, scope }` with `Cache-Control:
 * no-store`; a refusal is an OAuth error body with 400. 120 requests a minute per client id; a database failure
 * answers 503 `temporarily_unavailable` with `Retry-After: 5`.
 *
 * `POST /api/v1/oauth/revoke` (RFC 7009): `token` and `client_id`; 200 whatever the token was (unknown, another
 * client's, already revoked), 400 `invalid_request` without `token`.
 */
import { DEVICE_GRANT_TYPE, type OAuthResourcePath, type OAuthScope } from '@nexgile/platform-client'
import type { Db } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import { WithStatus } from '../../http/bind-routes.ts'
import type { Logger } from '../../observability/logger.ts'
import { exchangeDeviceCode, type DeviceError, type DeviceResult } from './device.ts'
import { grantTypeLabel, type OAuthMetrics } from './metrics.ts'
import { resolveScopes, resourcePathOf, scopeString } from './resources.ts'
import { exchangeCode, refreshTokens, revokeToken, touchClient, type TokenError, type TokenResult } from './store.ts'
import { credentialKind, isCredential, type TokenLifetimes } from './tokens.ts'

/** Token requests per client id and address per minute (counted by the handler, after the body is read). */
export const TOKEN_REQUESTS_PER_CLIENT_MINUTE = 120

export type FormRead = { ok: true; get(name: string): string | undefined; has(name: string): boolean; all(name: string): string[] } | { ok: false; description: string }

/** A form body where every parameter appears at most once (RFC 6749 §3.2), but those of `mayRepeat` (`resource`, RFC 8707); `resource` is also checked by the caller. */
export function readForm(text: string, mayRepeat: readonly string[] = []): FormRead {
  const params = new URLSearchParams(text)
  const seen = new Map<string, string>()
  for (const [name, value] of params) {
    if (seen.has(name) && !mayRepeat.includes(name)) return { ok: false, description: `The parameter ${name.slice(0, 40)} was sent more than once.` }
    seen.set(name, value)
  }
  return { ok: true, get: (name) => seen.get(name), has: (name) => seen.has(name), all: (name) => params.getAll(name) }
}

export interface TokenDeps {
  db: Db
  audit: AuditSink
  publicUrl: string
  lifetimes: TokenLifetimes
  metrics: OAuthMetrics
  log: Logger
  now: Date
  meta: { ip: string; userAgent: string | null; requestId: string }
  /** CLI-1: signing in with a code is turned on for somebody here. */
  deviceOpen: boolean
}

export type TokenAnswer =
  | { ok: true; body: { access_token: string; token_type: 'Bearer'; expires_in: number; refresh_token: string; scope: string }; clientId: string }
  | { ok: false; status: 400 | 503; error: TokenError | DeviceError | 'unsupported_grant_type' | 'unauthorized_client' | 'temporarily_unavailable'; description: string }

const bad = (error: Exclude<Extract<TokenAnswer, { ok: false }>['error'], 'temporarily_unavailable'>, description: string): TokenAnswer => ({ ok: false, status: 400, error, description })

/** The `resource` parameter (an absolute identifier, RFC 8707) as one of this server's paths; undefined when absent, null when it is not one. */
function resourceParam(publicUrl: string, raw: string | undefined): OAuthResourcePath | null | undefined {
  return raw === undefined ? undefined : resourcePathOf(publicUrl, raw)
}

/** The token endpoint for a form already read. */
export async function tokenRequest(deps: TokenDeps, form: Extract<FormRead, { ok: true }>): Promise<TokenAnswer> {
  const grantType = form.get('grant_type')
  if (!grantType) return bad('invalid_request', 'grant_type is required.')
  if (grantType !== 'authorization_code' && grantType !== 'refresh_token' && grantType !== DEVICE_GRANT_TYPE) return bad('unsupported_grant_type', 'Use authorization_code or refresh_token.')
  const clientId = form.get('client_id')
  if (!clientId || clientId.length > 200) return bad('invalid_request', 'client_id is required.')
  const resource = resourceParam(deps.publicUrl, form.get('resource'))
  if (resource === null) return bad('invalid_target', 'The resource is not one of this server.')

  let result: TokenResult | DeviceResult
  try {
    if (grantType === 'authorization_code') {
      const code = form.get('code')
      const redirectUri = form.get('redirect_uri')
      const verifier = form.get('code_verifier')
      if (!code || !redirectUri || !verifier) return bad('invalid_request', 'code, redirect_uri and code_verifier are required.')
      if (!isCredential(code, 'code')) return bad('invalid_grant', 'The code is not valid.')
      result = await exchangeCode(deps.db, { code, clientId, redirectUri, codeVerifier: verifier, resource: resource ?? null, now: deps.now, lifetimes: deps.lifetimes, userAgent: deps.meta.userAgent })
    } else if (grantType === DEVICE_GRANT_TYPE) {
      if (!deps.deviceOpen) return bad('unauthorized_client', 'Signing in with a code is turned off here.')
      const deviceCode = form.get('device_code')
      if (!deviceCode) return bad('invalid_request', 'device_code is required.')
      if (!isCredential(deviceCode, 'device')) return bad('invalid_grant', 'The device code is not valid.')
      result = await exchangeDeviceCode(deps.db, { deviceCode, clientId, resource: resource ?? null, now: deps.now, lifetimes: deps.lifetimes, userAgent: deps.meta.userAgent })
    } else {
      const refreshToken = form.get('refresh_token')
      if (!refreshToken) return bad('invalid_request', 'refresh_token is required.')
      if (!isCredential(refreshToken, 'refresh')) return bad('invalid_grant', 'The refresh token is not valid.')
      let scopes: OAuthScope[] | null = null
      const scope = form.get('scope')
      if (scope !== undefined && scope.trim().length > 0) {
        const resolved = resolveScopes(scope)
        if (!resolved.ok) return bad('invalid_scope', resolved.description)
        scopes = resolved.scopes
      }
      result = await refreshTokens(deps.db, { refreshToken, clientId, resource: resource ?? null, scopes, now: deps.now, lifetimes: deps.lifetimes, audit: deps.audit, meta: deps.meta })
    }
  } catch (err) {
    deps.log.error('OAuth token request failed', { event: 'oauth_token_failed', grant_type: grantType, client_id: clientId, err })
    return { ok: false, status: 503, error: 'temporarily_unavailable', description: 'Try again in a few seconds.' }
  }

  if (!result.ok) {
    // a program that waits asks every five seconds
    const level = result.reason === 'refresh_reused' || result.reason === 'code_reused' ? 'warn' : result.error === 'authorization_pending' ? 'debug' : 'info'
    if (result.reason === 'refresh_reused') deps.metrics.refreshReuse.inc()
    deps.log[level]('OAuth token request refused', { event: 'oauth_token_refused', grant_type: grantType, client_id: clientId, error: result.error, reason: result.reason })
    return bad(result.error, result.description)
  }
  const { pair } = result
  deps.metrics.tokensIssued.inc({ grant_type: grantTypeLabel(grantType), client_kind: result.clientKind })
  deps.log.info('OAuth tokens issued', { event: 'oauth_token_issued', grant_type: grantType, client_id: clientId, grant_id: result.grantId, resource: pair.resource })
  await touchClient(deps.db, clientId, deps.now).catch((err) => deps.log.warn('OAuth client last-use update failed', { event: 'oauth_client_touch_failed', client_id: clientId, err }))
  return {
    ok: true,
    clientId,
    body: { access_token: pair.accessToken, token_type: 'Bearer', expires_in: pair.expiresIn, refresh_token: pair.refreshToken, scope: scopeString(pair.scopes) },
  }
}

export interface RevokeDeps {
  db: Db
  log: Logger
  now: Date
}

/** RFC 7009 for a form already read: true when the answer is 200, false for a request without `token`. */
export async function revokeRequest(deps: RevokeDeps, form: Extract<FormRead, { ok: true }>): Promise<boolean> {
  const token = form.get('token')
  if (!token) return false
  const kind = credentialKind(token)
  // An authorization code or a string that is no token of ours: nothing to revoke (RFC 7009 §2.2 answers 200).
  if (kind !== 'access' && kind !== 'refresh') return true
  const clientId = form.get('client_id') ?? null
  const revoked = await revokeToken(deps.db, token, clientId, deps.now)
  deps.log.info('OAuth token revocation', { event: 'oauth_token_revoked', kind, client_id: clientId, revoked })
  return true
}

/** The OAuth error answer of the token endpoint, with the headers RFC 6749 §5.2 asks for. */
export function tokenError(status: 400 | 503, error: string, description: string): WithStatus<{ error: string; error_description: string }> {
  return new WithStatus(status, { error, error_description: description })
}
