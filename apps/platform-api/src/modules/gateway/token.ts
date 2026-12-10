/**
 * Token connections of the runner gateway (HND-05): the desktop app opens a cloud workspace with an OAuth access token
 * (HND-06) for the resource `<PLATFORM_PUBLIC_URL>/gateway` with the scope `workspaces:connect`, instead of the web
 * app's session cookie. docs/cloud/runner-gateway.md, "Token connections", describes it for clients and operators.
 *
 * - The upgrade asks for it with `?auth=token`: no Origin rule (the browser never sends the token by itself, so a
 *   page of another site cannot use it), the upgrade rate limit by address only (the person is not known yet), and
 *   while `cloud.desktop_workspaces` is off for the organisation, 403 `feature_disabled`. An upgrade without a session
 *   cookie and without `?auth=token` stays PLT-08's 401, so the web app goes on showing its sign-in at once.
 * - Any upgrade with a `token` or `access_token` query parameter is refused with 400 before anything else: the token
 *   travels only in the `handshake` message, never in an address a proxy or a log could keep.
 * - The first message must be a `handshake` of at most TOKEN_HANDSHAKE_MAX_BYTES with the token in `token`, within the
 *   handshake time (5 s; else 4104). The token must pass `verifyAccessToken(token, '<url>/gateway')` with
 *   `workspaces:connect` (else 4106). PLT-08's checks 4 and 5 follow with the token's person (`workspace.connect`, the
 *   workspace's state, the connection limits), and the handshake is rewritten for the runner as for the web app.
 * - The connection closes with 4106 when its token expires (`tokenExpiresAtMs`), when its grant is revoked
 *   (`oauth_grant_revoked`, migration 0077) and at the 60 s re-check of the grant; with 4102 within 30 s once
 *   `cloud.desktop_workspaces` is off.
 *
 * This module holds the pure parts (index.ts runs them), so `token-handshake.test.ts` checks them without sockets.
 */
import { GATEWAY_OAUTH_SCOPE } from '@nexgile/platform-client'
import type { VerifyOutcome } from '../oauth/metrics.ts'
import { checkClientHandshake, type Envelope } from './handshake.ts'
import type { TokenHandshakeFailure } from './metrics.ts'

/** The query parameter value that asks for a token connection: `?auth=token`. */
export const TOKEN_AUTH_PARAM = 'auth'
export const TOKEN_AUTH_VALUE = 'token'
/** Query parameters that would put a token in the address: refused with 400. */
export const TOKEN_QUERY_PARAMS = ['token', 'access_token'] as const
/** The largest `handshake` a token connection may send (bytes, UTF-8). */
export const TOKEN_HANDSHAKE_MAX_BYTES = 8 * 1024
/** The flag that turns token connections off (OPS-16 kill switch). */
export const DESKTOP_WORKSPACES_FLAG = 'cloud.desktop_workspaces'
/** How often open token connections read the flag (the flag service reads its rules every 10 s): 4102 within 30 s. */
export const TOKEN_FLAG_CHECK_MS = 10_000

/** Whether the upgrade's address carries a token (refused with 400). */
export function hasTokenInQuery(url: URL): boolean {
  return TOKEN_QUERY_PARAMS.some((p) => url.searchParams.has(p))
}

/** Whether the upgrade asks for a token connection (`?auth=token`). */
export function wantsTokenConnection(url: URL): boolean {
  return url.searchParams.get(TOKEN_AUTH_PARAM) === TOKEN_AUTH_VALUE
}

export type TokenHandshakeRead =
  | { ok: true; token: string; envelope: Envelope }
  /** 4104: not a handshake the gateway can read. */
  | { ok: false; close: 'protocol'; reason: 'handshake_too_large' | 'not_json' | 'not_handshake' | 'protocol_version' }
  /** 4106: a handshake without a token. */
  | { ok: false; close: 'token'; reason: 'invalid_token' }

const byteLength = (message: string | Buffer | Uint8Array): number => (typeof message === 'string' ? Buffer.byteLength(message) : message.byteLength)

/** The first message of a token connection: its size, then PLT-08's handshake check, then a token in `token`. */
export function readTokenHandshake(message: string | Buffer | Uint8Array): TokenHandshakeRead {
  if (byteLength(message) > TOKEN_HANDSHAKE_MAX_BYTES) return { ok: false, close: 'protocol', reason: 'handshake_too_large' }
  const check = checkClientHandshake(message)
  if (!check.ok) return { ok: false, close: 'protocol', reason: check.reason }
  const token = check.envelope.token
  if (typeof token !== 'string' || token.length === 0 || token.length > 4096) return { ok: false, close: 'token', reason: 'invalid_token' }
  return { ok: true, token, envelope: check.envelope }
}

/**
 * Why a verified token may not connect, or null when it may: the verifier's outcome (`wrong_resource` for a token of
 * `/mcp` or `/api`; everything else that is not `ok` is `invalid_token`), then the scope.
 */
export function tokenFailure(outcome: VerifyOutcome, scopes: readonly string[] | null): TokenHandshakeFailure | null {
  if (outcome === 'wrong_resource') return 'wrong_resource'
  if (outcome !== 'ok' || scopes === null) return 'invalid_token'
  return scopes.includes(GATEWAY_OAUTH_SCOPE) ? null : 'missing_scope'
}

/** How long until a token connection closes for its token's expiry (`expiresAt` in seconds since the epoch), at least 0. */
export function msUntilExpiry(expiresAtSeconds: number, nowMs: number): number {
  return Math.max(0, expiresAtSeconds * 1000 - nowMs)
}
