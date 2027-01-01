/**
 * Web push, the part between this server and a browser's push service (EVR-1, docs/cloud/on-the-phone.md):
 *
 * - `encryptPush`: the message as the push service carries it, readable only by the browser that made the subscription
 *   (RFC 8291 over RFC 8188, `aes128gcm`, one record). It is padded, so its length says little about its words.
 * - `vapidAuthorization`: who sends it (RFC 8292): a token of at most 12 hours for the origin of the push service, signed with
 *   the platform's key. The browser gave the subscription to this key alone. Apple asks that a token is not made anew more often
 *   than once an hour, so `VapidTokens` keeps each for 6 hours.
 * - `pushService`: the push services that a subscription may name, by the host in its address. The browser gives us an address
 *   that this server then calls: any other host is refused, or the server could be made to call one of its own network.
 *
 * https://www.rfc-editor.org/rfc/rfc8030 https://www.rfc-editor.org/rfc/rfc8291 https://www.rfc-editor.org/rfc/rfc8292
 */
import { createCipheriv, createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto'
import { importJWK, SignJWT } from 'jose'

/** The largest body that every push service takes (RFC 8030 section 7.2). */
export const PUSH_BODY_MAX = 4096
/** Header (salt 16, record size 4, key length 1, key 65), the authentication tag and the byte that ends the words. */
const OVERHEAD = 86 + 16 + 1
export const PUSH_TEXT_MAX = PUSH_BODY_MAX - OVERHEAD
/** Lengths are rounded up to a multiple of this. */
const PAD_TO = 256

const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url')
const unb64 = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'base64url'))

/** An uncompressed point of P-256 (65 bytes) in base64url. */
export const P256_POINT = /^B[A-Za-z0-9_-]{86}$/
/** The 16 bytes of `auth` in base64url. */
export const PUSH_AUTH = /^[A-Za-z0-9_-]{22}$/

export interface PushSubscriptionKeys {
  /** The browser's public key. */
  p256dh: string
  /** The secret it shares with whoever may write to it. */
  auth: string
}

const hkdf = (key: Uint8Array, salt: Uint8Array, info: Uint8Array | string, length: number): Uint8Array => new Uint8Array(hkdfSync('sha256', key, salt, info, length))

function contentKeys(shared: Uint8Array, auth: Uint8Array, salt: Uint8Array, browserKey: Uint8Array, serverKey: Uint8Array): { key: Uint8Array; nonce: Uint8Array } {
  const ikm = hkdf(shared, auth, Buffer.concat([Buffer.from('WebPush: info\0'), browserKey, serverKey]), 32)
  return { key: hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), nonce: hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12) }
}

/** The body of the request to the push service. `fixed`: the salt and key of the RFC's own example (tests). */
export function encryptPush(text: Uint8Array, to: PushSubscriptionKeys, fixed?: { salt: Uint8Array; privateKey: Uint8Array; pad: false }): Uint8Array {
  if (text.length > PUSH_TEXT_MAX) throw new RangeError(`a push message holds at most ${PUSH_TEXT_MAX} bytes, not ${text.length}`)
  if (!P256_POINT.test(to.p256dh) || !PUSH_AUTH.test(to.auth)) throw new TypeError('not the keys of a push subscription')
  const browserKey = unb64(to.p256dh)
  const ecdh = createECDH('prime256v1')
  if (fixed) ecdh.setPrivateKey(fixed.privateKey)
  else ecdh.generateKeys()
  const serverKey = new Uint8Array(ecdh.getPublicKey())
  const salt = fixed?.salt ?? new Uint8Array(randomBytes(16))
  // throws for a point that is not on the curve
  const { key, nonce } = contentKeys(new Uint8Array(ecdh.computeSecret(browserKey)), unb64(to.auth), salt, browserKey, serverKey)
  const padded = fixed ? text.length : Math.min(PUSH_TEXT_MAX, Math.ceil(text.length / PAD_TO) * PAD_TO)
  const record = new Uint8Array(padded + 1)
  record.set(text)
  record[text.length] = 2 // the last record; what follows is padding
  const cipher = createCipheriv('aes-128-gcm', key, nonce)
  const size = Buffer.alloc(4)
  size.writeUInt32BE(PUSH_BODY_MAX)
  return new Uint8Array(Buffer.concat([salt, size, Uint8Array.of(serverKey.length), serverKey, cipher.update(record), cipher.final(), cipher.getAuthTag()]))
}

/** What the browser does with the body (the made-up push service of the tests). Throws when it is not for these keys. */
export function decryptPush(body: Uint8Array, privateKey: Uint8Array, auth: Uint8Array): Uint8Array {
  const salt = body.subarray(0, 16)
  const keyLength = body[20]!
  if (keyLength !== 65) throw new Error('push: the sender key must be 65 bytes')
  const serverKey = body.subarray(21, 21 + keyLength)
  const ecdh = createECDH('prime256v1')
  ecdh.setPrivateKey(privateKey)
  const { key, nonce } = contentKeys(new Uint8Array(ecdh.computeSecret(serverKey)), auth, salt, new Uint8Array(ecdh.getPublicKey()), serverKey)
  const sealed = body.subarray(21 + keyLength)
  const decipher = createDecipheriv('aes-128-gcm', key, nonce, { authTagLength: 16 })
  decipher.setAuthTag(sealed.subarray(sealed.length - 16))
  const record = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()])
  let end = record.length - 1
  while (end >= 0 && record[end] === 0) end--
  if (record[end] !== 2) throw new Error('push: the last record does not end with 2')
  return new Uint8Array(record.subarray(0, end))
}

// ─── Who sends it (VAPID) ───────────────────────────────────────────────────

export const VAPID_LIFETIME_SECONDS = 12 * 3600
/** A token is used this long, then made anew. */
export const VAPID_KEPT_MS = 6 * 3_600_000

export interface VapidKey {
  kid: string
  /** The uncompressed point, base64url: what the browser subscribes with (`applicationServerKey`). */
  publicKey: string
  /** The 32 bytes of the private key. */
  privateKey: Uint8Array
}

export async function vapidAuthorization(key: VapidKey, audience: string, contact: string, nowMs: number): Promise<string> {
  const point = unb64(key.publicKey)
  const jwk = { kty: 'EC', crv: 'P-256', x: b64(point.subarray(1, 33)), y: b64(point.subarray(33, 65)), d: b64(key.privateKey) }
  const token = await new SignJWT({ aud: audience, exp: Math.floor(nowMs / 1000) + VAPID_LIFETIME_SECONDS, sub: contact }).setProtectedHeader({ typ: 'JWT', alg: 'ES256' }).sign(await importJWK(jwk, 'ES256'))
  return `vapid t=${token}, k=${key.publicKey}`
}

/** The tokens of this process, one for each key and push service. */
export class VapidTokens {
  private readonly kept = new Map<string, { value: Promise<string>; until: number }>()
  constructor(
    private readonly contact: string,
    private readonly now: () => number,
  ) {}

  for(key: VapidKey, endpoint: string): Promise<string> {
    const { origin } = new URL(endpoint)
    const name = `${key.kid} ${origin}`
    const nowMs = this.now()
    const before = this.kept.get(name)
    if (before && before.until > nowMs) return before.value
    // Microsoft names a host for each datacenter: old ones are not kept for ever
    if (this.kept.size >= 200) this.kept.clear()
    const value = vapidAuthorization(key, origin, this.contact, nowMs)
    this.kept.set(name, { value, until: nowMs + VAPID_KEPT_MS })
    value.catch(() => this.kept.delete(name))
    return value
  }
}

// ─── The push services ──────────────────────────────────────────────────────

export type PushService = 'google' | 'mozilla' | 'microsoft' | 'apple' | 'test'

/**
 * The hosts of the browsers' push services, on 30 December 2026:
 * - Google, for Chrome, Edge on Android, Samsung Internet, Opera and others:
 *   https://chromium.googlesource.com/chromium/src/+/HEAD/components/push_messaging/push_messaging_constants.cc (the second one: Chrome's early versions)
 * - Mozilla, for Firefox: https://mozilla-services.github.io/autopush-rs/http.html
 * - Microsoft, for Edge on Windows and macOS (one host for each datacenter): https://learn.microsoft.com/en-us/microsoft-edge/progressive-web-apps/how-to/push
 * - Apple, for Safari and for apps on the Home Screen: https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers
 */
function serviceOf(host: string): Exclude<PushService, 'test'> | null {
  if (host === 'fcm.googleapis.com' || host === 'jmt17.google.com') return 'google'
  if (host === 'updates.push.services.mozilla.com') return 'mozilla'
  if (/^[a-z0-9-]{1,63}\.notify\.windows\.com$/.test(host)) return 'microsoft'
  if (/^[a-z0-9-]{1,63}\.push\.apple\.com$/.test(host)) return 'apple'
  return null
}

export const PUSH_ENDPOINT_MAX = 2048

/**
 * The push service that an address names, and the address as it is called; null for every other one. The host is read as the
 * request reads it (from the parsed address, never by a pattern over its text). `testOrigin`: the made-up push service of a
 * developer's machine or a test, for its exact origin only.
 */
export function pushService(endpoint: string, testOrigin?: string | null): { service: PushService; endpoint: string } | null {
  if (endpoint.length > PUSH_ENDPOINT_MAX) return null
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return null
  }
  if (url.username || url.password || url.hash) return null
  if (testOrigin && url.origin === testOrigin) return { service: 'test', endpoint: url.href }
  if (url.protocol !== 'https:' || url.port !== '') return null
  const service = serviceOf(url.hostname)
  return service && url.pathname.length > 1 ? { service, endpoint: url.href } : null
}

/** The `Topic` of a message, which is also its tag in the browser: a newer one takes the place of one that waits at the push service. At most 32 characters. */
export const TOPIC = /^[A-Za-z0-9_-]{1,32}$/
