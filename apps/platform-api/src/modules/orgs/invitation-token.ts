/**
 * Invitation tokens and links (PLT-04 step 5). A token is 32 random bytes, base64url (43 characters); only its
 * SHA-256 is stored. The link puts it after `#` (`<PLATFORM_PUBLIC_URL>/invite#token=<token>`), so browsers never
 * send it to a server: it is not in access logs or in a `Referer` header. An invitation expires 7 days after it is
 * made or resent.
 */
import { createHash } from 'node:crypto'
import { isTokenShape, randomToken, sha256 } from '../identity/tokens.ts'

export const INVITATION_DAYS = 7
export const INVITATION_TTL_MS = INVITATION_DAYS * 86_400_000

export interface NewInvitationToken {
  token: string
  hash: Uint8Array
}

export function newInvitationToken(): NewInvitationToken {
  const token = randomToken()
  return { token, hash: sha256(token) }
}

/** The stored hash of a token, or null for anything that is not a token's shape (refused before any lookup). */
export function invitationTokenHash(token: string): Uint8Array | null {
  return isTokenShape(token) ? sha256(token) : null
}

/** The link the inviter gives the invited person. */
export function acceptUrl(publicUrl: string, token: string): string {
  return `${publicUrl.replace(/\/+$/, '')}/invite#token=${token}`
}

/** SHA-256 of the lower-cased address, hex: what audit rows hold instead of the email (step 8). */
export function emailHash(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase(), 'utf8').digest('hex')
}

/**
 * The invited address partly masked, for the page that explains an `email_mismatch`: the first character of the
 * local part and of the domain, the top-level domain, and stars (`b***@e******.com`).
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@')
  if (at <= 0) return '***'
  const local = email.slice(0, at)
  const domain = email.slice(at + 1)
  const dot = domain.lastIndexOf('.')
  const host = dot > 0 ? domain.slice(0, dot) : domain
  const tld = dot > 0 ? domain.slice(dot) : ''
  const stars = (s: string) => '*'.repeat(Math.min(Math.max(s.length - 1, 1), 8))
  return `${local[0]}${stars(local)}@${host[0] ?? ''}${stars(host)}${tld}`
}
