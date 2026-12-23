/** SRC-10 (#913): whether a request is the one that the relay with this key signed. */
import { describe, expect, test } from 'bun:test'
import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto'
import { RELAY_HEADERS, RELAY_LIMITS, relaySignedText } from '@nexgile/platform-client'
import { digestOf, isBody, isPublicKey, signatureProblem, signedHeaders } from '../signatures.ts'

/** RFC 8032, 7.1, test 1: a key that everybody knows. */
const SEED = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60'
const PUBLIC = Buffer.from('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a', 'hex').toString('base64url')
const key = createPrivateKey({ key: Buffer.from(`302e020100300506032b657004220420${SEED}`, 'hex'), format: 'der', type: 'pkcs8' })

const now = 1_800_000_000_000
const BODY = '{"version":"1.0.0"}'
const request = { relayId: '01934f5e-7a1b-7c3d-8e9f-0000000000c3', method: 'POST', path: '/api/v1/relay/work', time: String(now), nonce: 'abcdefghijklmnop', digest: digestOf(BODY) }
const signature = sign(null, Buffer.from(relaySignedText(request)), key).toString('base64url')
const problem = (over: object = {}) => signatureProblem({ ...request, signature, publicKey: PUBLIC, now, ...over })

describe('a signature', () => {
  test('holds for what was signed', () => {
    expect(problem()).toBeNull()
    expect(relaySignedText(request)).toBe(`nexgile-relay-1\nPOST\n/api/v1/relay/work\n1800000000000\nabcdefghijklmnop\n${request.digest}`)
  })
  test.each<[string, object]>([
    ['another method', { method: 'PUT' }], ['another path', { path: '/api/v1/relay/orders/x/answer' }], ['another time', { time: String(now + 1) }], ['another word', { nonce: 'abcdefghijklmnoq' }],
    ['another body', { digest: digestOf('{}') }], ['another key', { publicKey: generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url') }],
    ['one letter changed', { signature: `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}` }], ['no key at all', { publicKey: 'x' }], ['no signature', { signature: '' }],
  ])('does not for %s', (_, over) => expect(problem(over)).toBe('signature_invalid'))
  test('that is right and too old, or from a clock that is ahead, says so; a wrong one never does', () => {
    for (const far of [RELAY_LIMITS.clockMs, -RELAY_LIMITS.clockMs]) expect(problem({ now: now + far })).toBeNull()
    for (const far of [RELAY_LIMITS.clockMs + 1, -RELAY_LIMITS.clockMs - 1]) {
      expect(problem({ now: now + far })).toBe('clock')
      expect(problem({ now: now + far, nonce: 'x'.repeat(16) })).toBe('signature_invalid')
    }
  })
})

describe('what a request says of itself', () => {
  const headers = { [RELAY_HEADERS.relay]: request.relayId, [RELAY_HEADERS.time]: request.time, [RELAY_HEADERS.nonce]: request.nonce, [RELAY_HEADERS.digest]: request.digest, [RELAY_HEADERS.signature]: signature }
  test('is taken when all of it is there and has its form', () => {
    const { method: _, path: __, ...said } = request
    expect(signedHeaders(new Headers(headers))).toEqual({ ...said, signature })
  })
  test.each(Object.entries(RELAY_HEADERS))('is not without its %s, or with another form of it', (_, name) => {
    const without = new Headers(headers)
    without.delete(name)
    expect(signedHeaders(without)).toBeNull()
    for (const wrong of ['', 'x', `${without.get(name)}x`, "' or 1=1 --", 'x'.repeat(5000)]) expect(signedHeaders(new Headers({ ...headers, [name]: wrong }))).toBeNull()
  })
})

test('a key is 32 bytes, and a body is what its SHA-256 says', () => {
  expect(isPublicKey(PUBLIC)).toBe(true)
  for (const no of ['', 'x', PUBLIC.slice(0, 40)]) expect(isPublicKey(no)).toBe(false)
  expect(isBody(Buffer.from(BODY), digestOf(BODY))).toBe(true)
  expect(isBody(Buffer.from(`${BODY} `), digestOf(BODY))).toBe(false)
})
