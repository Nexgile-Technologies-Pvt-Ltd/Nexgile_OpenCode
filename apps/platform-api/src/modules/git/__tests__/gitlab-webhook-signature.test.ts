/** GitLab's webhook signatures (PLT-06 step 9): the signed string, several signatures, the timestamp window, secret tokens. */
import { describe, expect, test } from 'bun:test'
import { createHmac, randomBytes } from 'node:crypto'
import { checkSecretToken, checkSignature, newSecretToken, parseSigningToken, secretTokenHash, signatureEntry, WEBHOOK_TOLERANCE_SECONDS } from '../gitlab-webhook-signature.ts'

/** The example key of the Standard Webhooks specification (a public test value), split so no scanner takes it for a secret. */
const KEY_B64 = ['MfKQ9r8G', 'KYqrTwjU', 'PD8ILPZI', 'o2LaLaSw'].join('')
const KEY = new Uint8Array(Buffer.from(KEY_B64, 'base64'))
const PREFIX = 'whsec_'
const BODY = new TextEncoder().encode('{"object_kind":"push","project":{"id":42}}')
const NOW = Date.UTC(2026, 10, 30, 12, 0, 0)
const TS = String(NOW / 1000)
const ID = 'msg_2KWPBgLlAfxdpx2AI54pPJ85f4W'

describe('signing tokens', () => {
  test('whsec_ and base64 of 16 to 128 bytes; anything else is not one', () => {
    expect(parseSigningToken(`${PREFIX}${KEY_B64}`)).toEqual(KEY)
    expect(parseSigningToken(` ${PREFIX}${KEY_B64} `)).toEqual(KEY)
    for (const bad of [KEY_B64, PREFIX, `${PREFIX}short==`, `${PREFIX}not base64`, `${PREFIX}${Buffer.from(randomBytes(200)).toString('base64')}`, `${PREFIX}${KEY_B64.slice(0, -1)}!`]) {
      expect(parseSigningToken(bad)).toBeNull()
    }
  })

  test('the entry is v1, and base64 of HMAC-SHA256 over "{id}.{timestamp}.{body}" with the decoded key', () => {
    const expected = createHmac('sha256', KEY).update(`${ID}.${TS}.`).update(BODY).digest('base64')
    expect(signatureEntry(KEY, ID, TS, BODY)).toBe(`v1,${expected}`)
  })
})

describe('checkSignature', () => {
  const check = (o: Partial<Parameters<typeof checkSignature>[0]>) => checkSignature({ key: KEY, webhookId: ID, timestamp: TS, signature: signatureEntry(KEY, ID, TS, BODY), body: BODY, nowMs: NOW, ...o })

  test('valid; one good entry among several (a key being rotated) is enough, in any position', () => {
    expect(check({})).toBe('valid')
    const other = signatureEntry(new Uint8Array(randomBytes(24)), ID, TS, BODY)
    expect(check({ signature: `${other} ${signatureEntry(KEY, ID, TS, BODY)}` })).toBe('valid')
    expect(check({ signature: `${signatureEntry(KEY, ID, TS, BODY)} ${other}` })).toBe('valid')
    expect(check({ signature: `v1a,abc ${signatureEntry(KEY, ID, TS, BODY)}` })).toBe('valid')
  })

  test('a changed body, id, timestamp or key, or a wrong version prefix, does not match', () => {
    expect(check({ body: new TextEncoder().encode('{"object_kind":"push","project":{"id":43}}') })).toBe('mismatch')
    expect(check({ webhookId: 'msg_other' })).toBe('mismatch')
    expect(check({ timestamp: String(NOW / 1000 + 1) })).toBe('mismatch')
    expect(check({ key: new Uint8Array(randomBytes(24)) })).toBe('mismatch')
    expect(check({ signature: signatureEntry(KEY, ID, TS, BODY).replace('v1,', 'v2,') })).toBe('mismatch')
    expect(check({ signature: 'garbage' })).toBe('mismatch')
    expect(check({ timestamp: '1e9' })).toBe('mismatch')
  })

  test('the window: 5 minutes either way passes, 6 minutes old or ahead is stale', () => {
    const at = (offsetS: number) => {
      const ts = String(NOW / 1000 + offsetS)
      return checkSignature({ key: KEY, webhookId: ID, timestamp: ts, signature: signatureEntry(KEY, ID, ts, BODY), body: BODY, nowMs: NOW })
    }
    expect(at(-WEBHOOK_TOLERANCE_SECONDS)).toBe('valid')
    expect(at(WEBHOOK_TOLERANCE_SECONDS)).toBe('valid')
    expect(at(-360)).toBe('stale')
    expect(at(360)).toBe('stale')
  })

  test('a missing id, timestamp or signature header is missing', () => {
    expect(check({ webhookId: null })).toBe('missing')
    expect(check({ timestamp: null })).toBe('missing')
    expect(check({ signature: null })).toBe('missing')
    expect(check({ signature: '' })).toBe('missing')
  })
})

describe('secret tokens', () => {
  test('a new one is 32 random bytes in base64url; its SHA-256 checks X-Gitlab-Token', () => {
    const token = newSecretToken()
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(newSecretToken()).not.toBe(token)
    const hash = secretTokenHash(token)
    expect(hash.length).toBe(32)
    expect(checkSecretToken(token, hash)).toBe('valid')
    expect(checkSecretToken(`${token}x`, hash)).toBe('mismatch')
    expect(checkSecretToken('', hash)).toBe('missing')
    expect(checkSecretToken(null, hash)).toBe('missing')
  })
})
