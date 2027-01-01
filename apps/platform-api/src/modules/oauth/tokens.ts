/**
 * The OAuth credentials platform-api issues (HND-06 step 8): opaque strings of 32 random bytes in base64url after a
 * prefix that says what they are, so a leaked one is recognised (PLT-01's log redaction knows the prefixes):
 *
 * - `ngat_`: an access token (OAUTH_ACCESS_TOKEN_TTL_SECONDS, one resource);
 * - `ngrt_`: a refresh token (rotated on each use; OAUTH_REFRESH_IDLE_DAYS idle, OAUTH_REFRESH_ABSOLUTE_DAYS in all);
 * - `ngac_`: an authorization code (60 seconds, single use);
 * - `ngdc_`: a device code, with which a program waits for a sign-in with a code (10 minutes, single use; device.ts).
 *
 * Only the SHA-256 of the whole string is stored (`token_hash`, `code_hash`, `device_hash`), so the database never holds one that
 * works. Pure.
 */
import { createHash, randomBytes } from 'node:crypto'

export const TOKEN_PREFIXES = { access: 'ngat_', refresh: 'ngrt_', code: 'ngac_', device: 'ngdc_' } as const
export type OAuthCredentialKind = keyof typeof TOKEN_PREFIXES

/** An authorization code works this long. */
export const CODE_TTL_SECONDS = 60
/** An authorization request waits this long for the person's decision. */
export const REQUEST_TTL_SECONDS = 600
/** A rotated refresh token presented again within this long is a race of the client's own requests, not a theft. */
export const REFRESH_REUSE_GRACE_SECONDS = 10

const BODY = /^[A-Za-z0-9_-]{43}$/

/** A new credential of `kind`: its prefix and 43 base64url characters. */
export function newCredential(kind: OAuthCredentialKind): string {
  return `${TOKEN_PREFIXES[kind]}${randomBytes(32).toString('base64url')}`
}

/** True when `raw` looks like a credential of `kind` (no database query for garbage). */
export function isCredential(raw: unknown, kind: OAuthCredentialKind): raw is string {
  return typeof raw === 'string' && raw.length === TOKEN_PREFIXES[kind].length + 43 && raw.startsWith(TOKEN_PREFIXES[kind]) && BODY.test(raw.slice(TOKEN_PREFIXES[kind].length))
}

/** The kind of a credential by its prefix, or null. */
export function credentialKind(raw: unknown): OAuthCredentialKind | null {
  for (const kind of Object.keys(TOKEN_PREFIXES) as OAuthCredentialKind[]) if (isCredential(raw, kind)) return kind
  return null
}

/** The stored form: SHA-256 of the whole string. */
export function hashCredential(raw: string): Buffer {
  return createHash('sha256').update(raw, 'utf8').digest()
}

export interface TokenLifetimes {
  accessTokenTtlSeconds: number
  refreshIdleDays: number
  refreshAbsoluteDays: number
}

const DAY_MS = 86_400_000

/** When a new access token expires. */
export function accessExpiry(now: Date, l: TokenLifetimes): Date {
  return new Date(now.getTime() + l.accessTokenTtlSeconds * 1000)
}

/** When a token family ends, counted from its code exchange. */
export function familyEnd(exchangedAt: Date, l: TokenLifetimes): Date {
  return new Date(exchangedAt.getTime() + l.refreshAbsoluteDays * DAY_MS)
}

/** When a new refresh token expires: unused for the idle days, and never past its family's end. */
export function refreshExpiry(now: Date, absoluteEnd: Date, l: TokenLifetimes): Date {
  return new Date(Math.min(now.getTime() + l.refreshIdleDays * DAY_MS, absoluteEnd.getTime()))
}
