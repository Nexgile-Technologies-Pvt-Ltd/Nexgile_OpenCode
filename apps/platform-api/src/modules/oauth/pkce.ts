/**
 * PKCE (RFC 7636) with S256 only, as OAuth 2.1 and the MCP authorization specification require (HND-06 step 6).
 * A verifier is 43 to 128 characters of `[A-Za-z0-9-._~]` (§4.1); a challenge is the base64url SHA-256 of the verifier
 * without padding, so it is exactly 43 characters (§4.2). Pure.
 */
import { createHash, timingSafeEqual } from 'node:crypto'

const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/

export function isCodeVerifier(value: unknown): value is string {
  return typeof value === 'string' && VERIFIER.test(value)
}

/** An S256 challenge as a client sends it at authorize. */
export function isCodeChallenge(value: unknown): value is string {
  return typeof value === 'string' && CHALLENGE.test(value)
}

/** `BASE64URL(SHA256(ASCII(verifier)))`. */
export function s256(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url')
}

/** True when `verifier` is well formed and its S256 equals `challenge` (compared in constant time). */
export function verifyPkce(verifier: unknown, challenge: string): boolean {
  if (!isCodeVerifier(verifier) || !isCodeChallenge(challenge)) return false
  const a = Buffer.from(s256(verifier))
  const b = Buffer.from(challenge)
  return a.length === b.length && timingSafeEqual(a, b)
}
