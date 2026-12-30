/** The signature of an event, as Standard Webhooks has it (RTM-7). */
import { describe, expect, test } from 'bun:test'
import { checkSignature, keyOfSecret, MOST_AGE_MS, signatureOf, type SignedEvent } from '../signature.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
/** The example that the libraries of Standard Webhooks test themselves with. */
const SECRET = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw' // gitleaks:allow: a test value, not a secret (OPS-05)
const EVENT = { id: 'msg_p5jXN8AQM9LWM0D4loKWxJek', timestamp: '1614265330', body: bytes('{"test": 2432232314}') }
const SIGNATURE = 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE='
const NOW = new Date(1_614_265_330_000)
const KEY = keyOfSecret(SECRET)!
const OTHER = keyOfSecret('another secret with enough bytes')!

const check = (change: Partial<SignedEvent> = {}, keys = [KEY], now = NOW) => checkSignature({ ...EVENT, signature: SIGNATURE, ...change }, keys, now)

test('is the one that the libraries of Standard Webhooks make', () => {
  expect(signatureOf(KEY, EVENT)).toBe(SIGNATURE)
  expect(check()).toBe('right')
})

test('does not hold for another id, another time, another body or another secret', () => {
  expect(check({ id: 'msg_other' })).toBe('wrong')
  expect(check({ timestamp: '1614265331' })).toBe('wrong')
  expect(check({ body: bytes('{"test": 2432232315}') })).toBe('wrong')
  expect(check({}, [OTHER])).toBe('wrong')
  expect(check({}, [])).toBe('wrong')
})

test('holds for five minutes to both sides, and not longer', () => {
  const at = (ms: number) => check({}, [KEY], new Date(NOW.getTime() + ms))
  expect([at(MOST_AGE_MS), at(-MOST_AGE_MS)]).toEqual(['right', 'right'])
  expect([at(MOST_AGE_MS + 1), at(-MOST_AGE_MS - 1)]).toEqual(['old', 'old'])
  // Whoever has no secret does not learn that the time is the problem
  expect(check({ signature: 'v1,AAAA' }, [KEY], new Date(0))).toBe('wrong')
})

test('one of several is enough, on both sides: so a secret can be changed', () => {
  const other = signatureOf(OTHER, EVENT)
  expect(check({ signature: `${other} ${SIGNATURE}` })).toBe('right')
  expect(check({ signature: other }, [KEY, OTHER])).toBe('right')
  expect(check({ signature: `v2a,${SIGNATURE.slice(3)} v1a,x` })).toBe('wrong')
  // Not without an end: each one costs time
  expect(check({ signature: `${`${other} `.repeat(10)}${SIGNATURE}` })).toBe('wrong')
})

test('what is no id, no time or no signature is wrong, and breaks nothing', () => {
  for (const id of ['', ' ', 'a b', 'ä', 'x'.repeat(256), '{"a":"1', 'a\u0000']) expect(check({ id })).toBe('wrong')
  for (const timestamp of ['', '-1', '1614265330.5', '1e9', ' 1614265330', '9'.repeat(12), 'now', '2021-02-25T15:02:10Z']) expect(check({ timestamp })).toBe('wrong')
  for (const signature of ['', 'v1', 'v1,', SIGNATURE.slice(3), SIGNATURE.replace('v1,', 'v1 '), 'v1,ü', `v1,${'A'.repeat(10_000)}`]) expect(check({ signature })).toBe('wrong')
})

test('nobody can move the border between the time and the body', () => {
  // The same signed text, cut at another place: "…}" belongs to an id then, and no id has such a sign
  const body = '{"a":"1.1614265330.{}"}'
  const signature = signatureOf(KEY, { ...EVENT, body: bytes(body) })
  expect(check({ body: bytes(body), signature })).toBe('right')
  expect(check({ id: `${EVENT.id}.${EVENT.timestamp}.{"a":"1`, body: bytes('{}"}'), signature })).toBe('wrong')
  // An id may have dots, and then the time in front of the body is still the one that was signed
  expect(check({ id: `${EVENT.id}.${EVENT.timestamp}`, signature: signatureOf(KEY, { ...EVENT, id: `${EVENT.id}.${EVENT.timestamp}` }) })).toBe('right')
})

describe('a secret', () => {
  test('is the bytes behind "whsec_", or any other text', () => {
    expect(KEY.byteLength).toBe(24)
    expect(keyOfSecret('any other text with enough bytes')).toEqual(Buffer.from('any other text with enough bytes'))
  })

  test('with fewer than 24 bytes is none', () => {
    expect(keyOfSecret('x'.repeat(23))).toBeNull()
    expect(keyOfSecret(`whsec_${Buffer.alloc(23, 1).toString('base64')}`)).toBeNull()
    expect(keyOfSecret('')).toBeNull()
  })
})
