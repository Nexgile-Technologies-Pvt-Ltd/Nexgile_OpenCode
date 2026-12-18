/**
 * The API token format (PLT-14 step 1): `ngp_` (personal) or `ngs_` (service), 43 base64url characters of 32 random
 * bytes, then a 6-character checksum (the first 6 base64url characters of the SHA-256 of prefix and body). 53
 * characters in all, `^ng[ps]_[A-Za-z0-9_-]{49}$`. The checksum is checked before any database query, so typos and
 * garbage cost nothing; the database holds only the SHA-256 of the whole token and its first 8 characters.
 */
import { createHash, timingSafeEqual } from 'node:crypto'

export type ApiTokenKind = 'personal' | 'service'

export const API_TOKEN_PREFIX: Record<ApiTokenKind, 'ngp_' | 'ngs_'> = { personal: 'ngp_', service: 'ngs_' }
export const API_TOKEN_PATTERN = /^ng[ps]_[A-Za-z0-9_-]{49}$/
export const API_TOKEN_LENGTH = 53
const BODY_LENGTH = 43
const CHECKSUM_LENGTH = 6
/** What lists show: `ngp_AbCd`. */
export const DISPLAY_PREFIX_LENGTH = 8

const base64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url')

function checksumOf(prefixAndBody: string): string {
  return createHash('sha256').update(prefixAndBody).digest('base64url').slice(0, CHECKSUM_LENGTH)
}

export interface NewApiToken {
  /** The secret: shown once, never stored. */
  token: string
  /** SHA-256 of the token, the only thing stored. */
  hash: Buffer
  displayPrefix: string
}

/** A new token of `kind` from 32 bytes of `crypto.getRandomValues`. */
export function generateApiToken(kind: ApiTokenKind): NewApiToken {
  return apiTokenOfBytes(kind, crypto.getRandomValues(new Uint8Array(32)))
}

/**
 * The token of `kind` whose body is these 32 bytes. `generateApiToken` gives it random ones; the development
 * seed (`modules/api-tokens/dev-token.ts`) gives it bytes derived from a person's address, so the same token comes
 * out on every machine.
 */
export function apiTokenOfBytes(kind: ApiTokenKind, bytes: Uint8Array): NewApiToken {
  if (bytes.length !== 32) throw new Error('a token body is 32 bytes')
  const body = base64url(bytes)
  if (body.length !== BODY_LENGTH) throw new Error('unexpected token body length')
  const head = `${API_TOKEN_PREFIX[kind]}${body}`
  const token = `${head}${checksumOf(head)}`
  return { token, hash: hashApiToken(token), displayPrefix: token.slice(0, DISPLAY_PREFIX_LENGTH) }
}

export function hashApiToken(token: string): Buffer {
  return createHash('sha256').update(token).digest()
}

/**
 * The kind of a well-formed token whose checksum matches, or null (malformed: wrong prefix, length, characters or
 * checksum). No database is involved.
 */
export function parseApiToken(token: string): ApiTokenKind | null {
  if (typeof token !== 'string' || token.length !== API_TOKEN_LENGTH || !API_TOKEN_PATTERN.test(token)) return null
  const head = token.slice(0, API_TOKEN_LENGTH - CHECKSUM_LENGTH)
  const given = Buffer.from(token.slice(API_TOKEN_LENGTH - CHECKSUM_LENGTH))
  const expected = Buffer.from(checksumOf(head))
  if (!timingSafeEqual(given, expected)) return null
  return token.startsWith('ngp_') ? 'personal' : 'service'
}
