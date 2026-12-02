/**
 * PLT-05 step 7: the webhook signature (`X-Hub-Signature-256`, HMAC-SHA256 of the raw body). A valid digest, a wrong
 * one, a missing or malformed header, the previous secret during a rotation, and bodies that are not text.
 * github-webhooks.integration.ts checks the route's 401 answers against the same function.
 */
import { describe, expect, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { checkSignature, signatureOf } from './signature.ts'

const SECRET = 'whsec-current-0123456789abcdef'
const PREVIOUS = 'whsec-previous-0123456789abcdef'
const enc = new TextEncoder()
const body = enc.encode('{"action":"created","installation":{"id":42}}')

describe('checkSignature', () => {
  test('a digest made with the secret is valid; signatureOf matches the documented HMAC', () => {
    const header = signatureOf(SECRET, body)
    expect(header).toBe(`sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`)
    expect(checkSignature(body, header, [SECRET])).toBe('valid')
  })

  test("GitHub's documented example: secret \"It's a Secret to Everybody\", body \"Hello, World!\"", () => {
    // GitHub Docs, "Validating webhook deliveries", "Testing the webhook payload validation".
    const header = 'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17'
    expect(checkSignature(enc.encode('Hello, World!'), header, ["It's a Secret to Everybody"])).toBe('valid')
  })

  test('a digest of another body, another secret or one changed hex digit is invalid', () => {
    const header = signatureOf(SECRET, body)
    expect(checkSignature(enc.encode('{"action":"deleted"}'), header, [SECRET])).toBe('invalid')
    expect(checkSignature(body, signatureOf('another-secret-value', body), [SECRET])).toBe('invalid')
    const last = header.at(-1) === '0' ? '1' : '0'
    expect(checkSignature(body, header.slice(0, -1) + last, [SECRET])).toBe('invalid')
    // one byte more in the body
    expect(checkSignature(enc.encode(`${new TextDecoder().decode(body)} `), header, [SECRET])).toBe('invalid')
  })

  test('a missing or empty header is missing; any other shape is malformed', () => {
    expect(checkSignature(body, null, [SECRET])).toBe('missing')
    expect(checkSignature(body, undefined, [SECRET])).toBe('missing')
    expect(checkSignature(body, '', [SECRET])).toBe('missing')
    const hex = signatureOf(SECRET, body).slice('sha256='.length)
    for (const bad of [hex, `sha1=${hex.slice(0, 40)}`, `sha256=${hex.slice(0, 63)}`, `sha256=${hex}00`, `sha256=${'z'.repeat(64)}`, 'sha256=', `sha256 = ${hex}`]) {
      expect(checkSignature(body, bad, [SECRET])).toBe('malformed')
    }
  })

  test('upper-case hex and surrounding spaces are accepted (the comparison is on bytes)', () => {
    const header = signatureOf(SECRET, body)
    expect(checkSignature(body, `  ${header.toUpperCase().replace('SHA256=', 'sha256=')}  `, [SECRET])).toBe('valid')
  })

  test('during a rotation the previous secret is accepted too; with it removed, its digests are invalid', () => {
    const old = signatureOf(PREVIOUS, body)
    expect(checkSignature(body, old, [SECRET, PREVIOUS])).toBe('valid')
    expect(checkSignature(body, signatureOf(SECRET, body), [SECRET, PREVIOUS])).toBe('valid')
    expect(checkSignature(body, old, [SECRET])).toBe('invalid')
  })

  test('empty secrets are skipped, so an empty secret never validates a digest made with ""', () => {
    expect(checkSignature(body, signatureOf('', body), ['', SECRET])).toBe('invalid')
    expect(checkSignature(body, signatureOf(SECRET, body), [])).toBe('invalid')
  })

  test('binary bodies (not UTF-8) are signed byte for byte', () => {
    const bin = new Uint8Array([0xff, 0xfe, 0x00, 0x80, 0x7f])
    expect(checkSignature(bin, signatureOf(SECRET, bin), [SECRET])).toBe('valid')
    expect(checkSignature(new Uint8Array([0xff, 0xfe, 0x00, 0x80]), signatureOf(SECRET, bin), [SECRET])).toBe('invalid')
  })

  test('the time a wrong digest takes does not depend on how many leading bytes match', () => {
    // A coarse check that the comparison is not a short-circuit string compare: a digest that matches in its first
    // 31 bytes and one that matches in none take about as long (both well under a millisecond each).
    const right = signatureOf(SECRET, body)
    const nearly = right.slice(0, -2) + (right.slice(-2) === '00' ? '01' : '00')
    const far = `sha256=${(right.slice(7, 8) === '0' ? '1' : '0').repeat(64)}`
    // The least of 20 short alternating rounds: a busy machine takes the CPU away from some rounds (one round of 2000
    // made a Windows runner measure 19 times, DSK-06), seldom from all of them
    const time = (header: string) => {
      const started = performance.now()
      for (let i = 0; i < 500; i++) checkSignature(body, header, [SECRET])
      return performance.now() - started
    }
    time(nearly)
    time(far)
    let a = Number.POSITIVE_INFINITY
    let b = Number.POSITIVE_INFINITY
    for (let round = 0; round < 20; round++) {
      a = Math.min(a, time(nearly))
      b = Math.min(b, time(far))
    }
    expect(Math.max(a, b) / Math.min(a, b)).toBeLessThan(3)
  })
})
