/**
 * Verified domains (PLT-18 step 3): the rules for a domain name, the verification token and its TXT record.
 *
 * - A domain is a DNS name an email address can end in: lower case, international names in punycode (`xn--…`), at
 *   most 253 characters, labels of 1 to 63 of `a-z 0-9 -` (no `-` first or last), at least two labels, and a top-level
 *   label that is not all digits. An IP address, a wildcard, a single label, a bare public suffix of the short list
 *   below and a special-use name (`localhost`, `.local`, `.invalid`, `.onion`, `.arpa`, `.internal`) are refused with
 *   400 `validation_failed`; a public email domain (`public-email-domains.ts`) with 400 `domain_not_allowed`. The
 *   short list is no public suffix list: what proves an organisation owns a name is the TXT record only it can publish.
 * - The token is 32 random bytes (base64url, 43 characters). Only its SHA-256 is compared, so a record matches when one
 *   of its values is `nexgile-domain-verification=<token>`; the token itself is kept encrypted so an owner can see the
 *   record again.
 * - A TXT record may hold several strings, which DNS clients join; Bun 1.3.10's `resolveTxt` answers each string as a
 *   record of its own (checked against a local DNS server for this issue), so both the joined record and each string
 *   are compared. The value fits in one string (71 characters), as owners publish it.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { domainToASCII } from 'node:url'
import { SSO_DOMAIN_RECORD_LABEL, SSO_DOMAIN_RECORD_PREFIX } from '@nexgile/platform-client'
import { isPublicEmailDomain } from './public-email-domains.ts'

/** Special-use names (RFC 6761, RFC 6762, RFC 7686, RFC 9476 and ICANN's `.internal`) that no organisation can own. */
const SPECIAL_USE_TLDS: ReadonlySet<string> = new Set(['localhost', 'local', 'invalid', 'onion', 'arpa', 'internal', 'alt'])

/** Common two-label public suffixes, refused on their own (`co.uk`); names under them are fine (`acme.co.uk`). */
const SHORT_PUBLIC_SUFFIXES: ReadonlySet<string> = new Set([
  'co.uk', 'org.uk', 'me.uk', 'ac.uk', 'gov.uk', 'ltd.uk', 'plc.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au',
  'co.nz', 'org.nz', 'co.jp', 'ne.jp', 'or.jp', 'co.in', 'net.in', 'org.in', 'firm.in', 'gen.in', 'ind.in',
  'com.br', 'net.br', 'org.br', 'com.cn', 'net.cn', 'org.cn', 'com.mx', 'org.mx', 'co.za', 'org.za',
  'com.sg', 'com.tr', 'com.hk', 'com.tw', 'co.kr', 'or.kr', 'com.ar', 'com.co', 'co.il', 'com.my', 'co.id',
  'github.io', 'gitlab.io', 'herokuapp.com', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev', 'web.app', 'firebaseapp.com', 'appspot.com',
])

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const IPV4ISH = /^[0-9.]+$/

export type DomainProblem =
  | { code: 'validation_failed'; message: string }
  | { code: 'domain_not_allowed'; message: string }

/** The domain as stored (lower case, punycode, no trailing dot), or why it cannot be used. */
export function normaliseDomain(input: string): { domain: string } | { problem: DomainProblem } {
  const invalid = (message: string) => ({ problem: { code: 'validation_failed' as const, message } })
  let raw = input.trim().toLowerCase()
  if (raw.endsWith('.')) raw = raw.slice(0, -1)
  if (raw.length === 0) return invalid('is empty')
  if (raw.includes('*')) return invalid('is a wildcard; add the domain itself (acme.com)')
  if (raw.includes('@')) return invalid('is an email address; add only the part after @')
  if (raw.includes(':') || raw.startsWith('[') || IPV4ISH.test(raw)) return invalid('is an IP address, not a domain')
  if (raw.includes('/') || /\s/.test(raw)) return invalid('is not a domain name (no scheme, path or spaces)')
  // international names in punycode; Bun leaves ASCII as it is and answers '' for a name it cannot convert
  const ascii = domainToASCII(raw).toLowerCase()
  if (ascii.length === 0) return invalid('is not a valid domain name')
  if (ascii.length > 253) return invalid('is longer than 253 characters')
  const labels = ascii.split('.')
  if (labels.length < 2) return invalid('needs at least two labels (acme.com)')
  for (const label of labels) {
    if (!LABEL.test(label)) return invalid(`has a label that is not 1 to 63 of a-z 0-9 - (no - first or last): "${label.slice(0, 63)}"`)
  }
  const tld = labels[labels.length - 1] as string
  if (/^[0-9]+$/.test(tld)) return invalid('ends in a numeric label')
  if (SPECIAL_USE_TLDS.has(tld)) return invalid(`is a special-use name (.${tld}) that cannot be verified`)
  if (SHORT_PUBLIC_SUFFIXES.has(ascii)) return invalid('is a public suffix; add your own domain under it')
  if (isPublicEmailDomain(ascii)) return { problem: { code: 'domain_not_allowed', message: 'is a public email domain; add a domain your organisation owns' } }
  return { domain: ascii }
}

/** A new verification token (32 random bytes, base64url) and its SHA-256. */
export function newDomainToken(): { token: string; hash: Uint8Array } {
  const token = randomBytes(32).toString('base64url')
  return { token, hash: tokenHash(token) }
}

export function tokenHash(token: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(token, 'utf8').digest())
}

/** Where the record goes and what it holds. */
export function domainRecord(domain: string, token: string): { type: 'TXT'; name: string; value: string } {
  return { type: 'TXT', name: `${SSO_DOMAIN_RECORD_LABEL}.${domain}`, value: `${SSO_DOMAIN_RECORD_PREFIX}${token}` }
}

/** True when one of the TXT records (each the strings `resolveTxt` answers) holds the value of the token with `hash`. */
export function recordsMatch(records: readonly (readonly string[])[], hash: Uint8Array): boolean {
  const want = Buffer.from(hash)
  const candidates = new Set<string>()
  for (const record of records.slice(0, 100)) {
    candidates.add(record.join(''))
    for (const part of record) candidates.add(part)
  }
  let found = false
  for (const candidate of candidates) {
    const value = candidate.trim()
    if (!value.startsWith(SSO_DOMAIN_RECORD_PREFIX) || value.length > 300) continue
    const got = Buffer.from(tokenHash(value.slice(SSO_DOMAIN_RECORD_PREFIX.length)))
    // every candidate is compared, so the time does not depend on which one matched
    if (got.length === want.length && timingSafeEqual(got, want)) found = true
  }
  return found
}
