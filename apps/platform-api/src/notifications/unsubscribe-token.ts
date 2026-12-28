/**
 * One-click unsubscribe tokens (PLT-12 step 10, RFC 8058). A token says who may turn which emails off, until when:
 *
 *   t = base64url("1|<user id>|<organisation id>|<scope>|<type or ->|<expiry, Unix seconds>") "." base64url(HMAC-SHA256)
 *
 * - scope `type`: email of that type in that organisation;
 * - scope `digest`: email of every batched type in that organisation (the List-Unsubscribe of a digest);
 * - scope `all`: email of every type that has a switch in that organisation;
 * - scope `feedback` (FDB-3): the message to somebody outside who wrote feedback. They have no account, so the second place
 *   holds the id of the message, and the token deletes what the organisation knows of who wrote it.
 *
 * Signed with `PLATFORM_UNSUBSCRIBE_KEY`; a token signed with a key of `PLATFORM_UNSUBSCRIBE_KEYS_PREVIOUS` still
 * verifies (rotation). Compared in constant time. A token is valid 90 days.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { isNotificationType, type NotificationType } from './catalogue.ts'

export const UNSUBSCRIBE_TOKEN_DAYS = 90
const VERSION = '1'
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const MAX_TOKEN = 600

export type UnsubscribeScope = 'type' | 'digest' | 'all' | 'feedback'

export interface UnsubscribeClaims {
  /** The person; for `feedback`, the message. */
  userId: string
  orgId: string
  scope: UnsubscribeScope
  /** The type of a `type` token; null for the others. */
  type: NotificationType | null
  /** Expiry, Unix seconds. */
  exp: number
}

const b64 = (b: Uint8Array | string) => Buffer.from(b).toString('base64url')
const mac = (key: Uint8Array, text: string) => new Uint8Array(createHmac('sha256', key).update(text, 'utf8').digest())

export function signUnsubscribeToken(key: Uint8Array, c: Omit<UnsubscribeClaims, 'exp'> & { exp?: number }, now: Date): string {
  if (!ID.test(c.userId) || !ID.test(c.orgId)) throw new TypeError('unsubscribe token: user and organisation must be ids')
  if ((c.scope === 'type') !== (c.type !== null)) throw new TypeError('unsubscribe token: a type token names its type, the others none')
  const exp = c.exp ?? Math.floor(now.getTime() / 1000) + UNSUBSCRIBE_TOKEN_DAYS * 86_400
  const text = [VERSION, c.userId, c.orgId, c.scope, c.type ?? '-', String(exp)].join('|')
  return `${b64(text)}.${b64(mac(key, text))}`
}

export type VerifyResult = { ok: true; claims: UnsubscribeClaims; expired: boolean } | { ok: false }

/** The claims of a token signed with one of `keys` (current first); `expired` when its 90 days are over. */
export function verifyUnsubscribeToken(keys: readonly Uint8Array[], token: unknown, now: Date): VerifyResult {
  if (typeof token !== 'string' || token.length > MAX_TOKEN) return { ok: false }
  const dot = token.indexOf('.')
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return { ok: false }
  const head = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  if (!/^[A-Za-z0-9_-]+$/.test(head) || !/^[A-Za-z0-9_-]{43}$/.test(sig)) return { ok: false }
  const text = Buffer.from(head, 'base64url').toString('utf8')
  // base64url has more than one spelling of the same bytes: only the canonical one is a token
  if (b64(text) !== head) return { ok: false }
  const given = new Uint8Array(Buffer.from(sig, 'base64url'))
  let signed = false
  for (const key of keys) {
    const expected = mac(key, text)
    if (expected.length === given.length && timingSafeEqual(expected, given)) signed = true
  }
  if (!signed) return { ok: false }
  const [version, userId, orgId, scope, type, exp, ...rest] = text.split('|')
  if (version !== VERSION || rest.length > 0 || !userId || !orgId || !ID.test(userId) || !ID.test(orgId)) return { ok: false }
  if (scope !== 'type' && scope !== 'digest' && scope !== 'all' && scope !== 'feedback') return { ok: false }
  if (!exp || !/^\d{1,12}$/.test(exp)) return { ok: false }
  let named: NotificationType | null = null
  if (scope === 'type') {
    if (!type || !isNotificationType(type)) return { ok: false }
    named = type
  } else if (type !== '-') return { ok: false }
  const expSeconds = Number(exp)
  return { ok: true, claims: { userId, orgId, scope, type: named, exp: expSeconds }, expired: now.getTime() / 1000 >= expSeconds }
}
