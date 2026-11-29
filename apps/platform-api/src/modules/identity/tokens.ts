/**
 * Random tokens of the sign-in (session, state, browser binding, nonce, PKCE verifier) and their hashes.
 *
 * Every token is 32 random bytes from `crypto.getRandomValues`, base64url without padding (43 characters). The
 * database keeps only SHA-256 hashes of the session, CSRF, state and binding tokens, so a copy of it holds nothing
 * usable. The CSRF token is derived from the session token (HMAC-SHA-256 with the session token as key), so the
 * server can give it again from the cookie (`GET /api/v1/me`) without storing it, and a new session means a new
 * CSRF token; knowing a CSRF token reveals nothing about the session token.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

/** 32 random bytes as base64url: 43 characters of [A-Za-z0-9_-]. */
export function randomToken(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return Buffer.from(bytes).toString('base64url')
}

/** The shape of a token made by `randomToken` (anything else is refused before any database lookup). */
export const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/

export function isTokenShape(value: string | null | undefined): value is string {
  return typeof value === 'string' && TOKEN_SHAPE.test(value)
}

/** SHA-256 of a token, as stored in `token_hash`, `csrf_token_hash`, `state_hash` and `browser_binding_hash`. */
export function sha256(value: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(value, 'utf8').digest())
}

/** The PKCE S256 challenge of a verifier (RFC 7636). */
export function pkceChallenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url')
}

/** The CSRF token of a session, derived from its session token. */
export function csrfTokenFor(sessionToken: string): string {
  return createHmac('sha256', sessionToken).update('nexgile-csrf-v1').digest('base64url')
}

/** Constant-time comparison of two hashes (false when the lengths differ). */
export function sameHash(a: Uint8Array, b: Uint8Array): boolean {
  return a.byteLength === b.byteLength && timingSafeEqual(a, b)
}
