/**
 * From an organisation provider's claims (OIDC) or attributes (SAML) to the person (PLT-18 step 4): the attribute map
 * names which claim holds the email address and which the name (`email` and `name` when not set). The email is
 * required: a sign-in without one is refused with `attribute_missing`, because routing, linking and just-in-time
 * membership all go by it.
 *
 * A test of a provider shows the owner what it sent: every claim as text, without the protocol claims (`iss`, `aud`,
 * `exp`, `nonce`, the hashes), at most 50 of them and 512 characters each, kept 10 minutes.
 */
import type { SsoAttributeMap } from '@nexgile/platform-client'

export interface MappedAttributes {
  email: string | null
  name: string | null
  /** The provider said the address is verified (`email_verified: true` beside the default `email` claim). */
  emailVerified: boolean
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,253}$/

function text(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null
  // SAML attributes may carry several values: the first one
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0].trim() || null
  return null
}

/** The email (lower case) and the name of the claims, by the map. */
export function mapAttributes(claims: Readonly<Record<string, unknown>>, map: SsoAttributeMap): MappedAttributes {
  const emailClaim = map.email ?? 'email'
  const raw = text(claims[emailClaim])
  const email = raw && EMAIL.test(raw) ? raw.toLowerCase() : null
  const name = text(claims[map.name ?? 'name'])
  return { email, name: name ? name.slice(0, 200) : null, emailVerified: emailClaim === 'email' && claims.email_verified === true }
}

/** Claims that say nothing about the person. */
const PROTOCOL_CLAIMS: ReadonlySet<string> = new Set(['iss', 'aud', 'exp', 'iat', 'nbf', 'nonce', 'at_hash', 'c_hash', 's_hash', 'azp', 'jti', 'sid', 'auth_time', 'acr', 'amr'])
const MAX_TEST_ATTRIBUTES = 50
const MAX_TEST_VALUE = 512

/** What a test shows: each claim as text. */
export function testAttributes(claims: Readonly<Record<string, unknown>>): Record<string, string> {
  const out: Record<string, string> = {}
  let n = 0
  for (const [key, value] of Object.entries(claims)) {
    if (PROTOCOL_CLAIMS.has(key) || key.length > 128) continue
    if (n >= MAX_TEST_ATTRIBUTES) break
    const shown = typeof value === 'string' ? value : JSON.stringify(value)
    if (shown === undefined) continue
    out[key] = shown.slice(0, MAX_TEST_VALUE)
    n++
  }
  return out
}
