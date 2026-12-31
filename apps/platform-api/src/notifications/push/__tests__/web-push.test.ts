import { describe, expect, test } from 'bun:test'
import { createECDH, randomBytes } from 'node:crypto'
import { calculateJwkThumbprint, decodeProtectedHeader, importJWK, jwtVerify } from 'jose'
import { decryptPush, encryptPush, pushService, PUSH_BODY_MAX, PUSH_TEXT_MAX, vapidAuthorization, VapidTokens, VAPID_KEPT_MS, type VapidKey } from '../web-push.ts'

const bytes = (text: string) => new Uint8Array(Buffer.from(text.replace(/\s+/g, ''), 'base64url'))
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64url')

function browser() {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const auth = new Uint8Array(randomBytes(16))
  return { keys: { p256dh: b64(ecdh.getPublicKey()), auth: b64(auth) }, privateKey: new Uint8Array(ecdh.getPrivateKey()), auth }
}

async function vapidKey(): Promise<VapidKey> {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const publicKey = new Uint8Array(ecdh.getPublicKey())
  const kid = await calculateJwkThumbprint({ kty: 'EC', crv: 'P-256', x: b64(publicKey.subarray(1, 33)), y: b64(publicKey.subarray(33)) })
  // the private key can come without its leading zeros
  return { kid, publicKey: b64(publicKey), privateKey: new Uint8Array(Buffer.concat([Buffer.alloc(32), ecdh.getPrivateKey()]).subarray(-32)) }
}

describe('encryptPush', () => {
  // RFC 8291, section 5 and appendix A
  const RFC = {
    text: 'When I grow up, I want to be a watermelon',
    p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    browserPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg', // gitleaks:allow: a test value, not a secret (OPS-05)
    salt: 'DGv6ra1nlYgDCS1FRnbzlw',
    serverPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
    body: `DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml
           mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT
           pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN`,
  }

  test("makes the RFC's own example byte for byte", () => {
    const body = encryptPush(new TextEncoder().encode(RFC.text), { p256dh: RFC.p256dh, auth: RFC.auth }, { salt: bytes(RFC.salt), privateKey: bytes(RFC.serverPrivate), pad: false })
    expect(b64(body)).toBe(RFC.body.replace(/\s+/g, ''))
    expect(new TextDecoder().decode(decryptPush(bytes(RFC.body), bytes(RFC.browserPrivate), bytes(RFC.auth)))).toBe(RFC.text)
  })

  test('only the browser it is for reads it, and each time it looks different', () => {
    const a = browser()
    const b = browser()
    const text = new TextEncoder().encode('Should old exports be made again? äöü €')
    const one = encryptPush(text, a.keys)
    const two = encryptPush(text, a.keys)
    expect(decryptPush(one, a.privateKey, a.auth)).toEqual(text)
    expect(b64(one)).not.toBe(b64(two))
    expect(Buffer.from(one).includes('exports')).toBe(false)
    expect(() => decryptPush(one, b.privateKey, b.auth)).toThrow()
    expect(() => decryptPush(one, a.privateKey, b.auth)).toThrow()
    const changed = one.slice()
    changed[changed.length - 20]! ^= 1
    expect(() => decryptPush(changed, a.privateKey, a.auth)).toThrow()
  })

  test('its length says little: a yes and a whole sentence are as long', () => {
    const { keys } = browser()
    const of = (n: number) => encryptPush(new Uint8Array(n).fill(65), keys).length
    expect(of(1)).toBe(of(200))
    expect(of(PUSH_TEXT_MAX)).toBe(PUSH_BODY_MAX)
    for (const n of [0, 255, 256, 257, PUSH_TEXT_MAX - 1, PUSH_TEXT_MAX]) expect(of(n)).toBeLessThanOrEqual(PUSH_BODY_MAX)
    expect(() => encryptPush(new Uint8Array(PUSH_TEXT_MAX + 1), keys)).toThrow(RangeError)
  })

  test('refuses keys that are none', () => {
    const { keys } = browser()
    const text = new TextEncoder().encode('x')
    expect(() => encryptPush(text, { ...keys, auth: 'short' })).toThrow(TypeError)
    expect(() => encryptPush(text, { ...keys, p256dh: 'A'.repeat(87) })).toThrow(TypeError)
    // the form of a point, but not on the curve
    expect(() => encryptPush(text, { ...keys, p256dh: b64(Uint8Array.of(4, ...new Uint8Array(64).fill(7))) })).toThrow()
  })
})

describe('vapidAuthorization', () => {
  test('a token for the origin of the push service, signed with the key it names', async () => {
    const key = await vapidKey()
    const now = Date.UTC(2026, 11, 30, 12)
    const header = await vapidAuthorization(key, 'https://fcm.googleapis.com', 'https://app.example.com', now)
    const [, token, k] = /^vapid t=([^,]+), k=(\S+)$/.exec(header)!
    expect(k).toBe(key.publicKey)
    const point = bytes(k!)
    const publicKey = await importJWK({ kty: 'EC', crv: 'P-256', x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)) }, 'ES256')
    const { payload } = await jwtVerify(token!, publicKey, { audience: 'https://fcm.googleapis.com', currentDate: new Date(now) })
    expect(payload.sub).toBe('https://app.example.com')
    // more than a day ahead is refused by every push service
    expect((payload.exp as number) * 1000 - now).toBeLessThanOrEqual(24 * 3_600_000)
    expect(decodeProtectedHeader(token!)).toEqual({ typ: 'JWT', alg: 'ES256' })
  })

  test('is kept for its push service, and made anew in time', async () => {
    const key = await vapidKey()
    let now = Date.UTC(2026, 11, 30)
    const tokens = new VapidTokens('https://app.example.com', () => now)
    const first = await tokens.for(key, 'https://fcm.googleapis.com/fcm/send/a')
    expect(await tokens.for(key, 'https://fcm.googleapis.com/fcm/send/b')).toBe(first)
    expect(await tokens.for(key, 'https://web.push.apple.com/a')).not.toBe(first)
    now += VAPID_KEPT_MS
    expect(await tokens.for(key, 'https://fcm.googleapis.com/fcm/send/a')).not.toBe(first)
  })
})

describe('pushService', () => {
  test('knows the push services of the browsers', () => {
    const of = (endpoint: string) => pushService(endpoint)?.service ?? null
    expect(of('https://fcm.googleapis.com/fcm/send/abc:DEF')).toBe('google')
    expect(of('https://fcm.googleapis.com/wp/abc')).toBe('google')
    expect(of('https://updates.push.services.mozilla.com/wpush/v2/gAAAA')).toBe('mozilla')
    expect(of('https://wns2-by3p.notify.windows.com/w/?token=BQYA%3d')).toBe('microsoft')
    expect(of('https://web.push.apple.com/QGuQyavXutnMH')).toBe('apple')
  })

  const REFUSED = [
    'http://fcm.googleapis.com/fcm/send/a',
    'https://fcm.googleapis.com',
    'https://fcm.googleapis.com:8443/fcm/send/a',
    'https://user:pass@fcm.googleapis.com/fcm/send/a',
    'https://fcm.googleapis.com@10.0.0.1/fcm/send/a',
    'https://fcm.googleapis.com.example.com/a',
    'https://example.com/fcm.googleapis.com/a',
    // the ways around a pattern over the text: https://www.vulncheck.com/advisories/ntfy-before-2.38.3-ssrf-via-web-push-endpoint-allow-list-bypass
    'https://example.com#.notify.windows.com/w',
    'https://example.com?.notify.windows.com/w',
    'https://example.com\\.notify.windows.com/w',
    'https://10.0.0.1/a',
    'https://127.0.0.1/a',
    'https://[::1]/a',
    'https://169.254.169.254/latest/meta-data',
    'https://localhost/a',
    'https://notify.windows.com/w',
    'https://a.b.notify.windows.com/w',
    'https://evilnotify.windows.com/w',
    'https://push.apple.com/a',
    'https://fcm.googleapis.com/a#b',
    'ftp://fcm.googleapis.com/a',
    'javascript:alert(1)',
    'fcm.googleapis.com/a',
    '',
    `https://fcm.googleapis.com/${'a'.repeat(2048)}`,
  ]
  for (const endpoint of REFUSED) test(`refuses ${endpoint.slice(0, 70) || 'nothing'}`, () => expect(pushService(endpoint)).toBeNull())

  test('the made-up push service only where one is set, and only its own origin', () => {
    expect(pushService('http://127.0.0.1:4999/p/1')).toBeNull()
    expect(pushService('http://127.0.0.1:4999/p/1', 'http://127.0.0.1:4999')?.service).toBe('test')
    expect(pushService('http://127.0.0.1:4998/p/1', 'http://127.0.0.1:4999')).toBeNull()
    expect(pushService('https://fcm.googleapis.com/fcm/send/a', 'http://127.0.0.1:4999')?.service).toBe('google')
  })
})
