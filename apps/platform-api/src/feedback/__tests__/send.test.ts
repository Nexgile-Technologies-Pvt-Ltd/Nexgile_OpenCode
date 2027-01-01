/**
 * BTN-1 without a database: the shape of a sender's keys, the signature of a message, and what is kept of what an application
 * says besides a person's words (cut, on one line, without credentials and without what stands behind `?`).
 */
import { describe, expect, test } from 'bun:test'
import { FEEDBACK_KEY_OF_SENDER, FEEDBACK_SENDER_SECRET } from '@nexgile/platform-client'
import { errorsOf, metadataOf, submitterOf, withoutQueries } from '../send.ts'
import { newSenderKey, newSenderSecret, orgOfSenderKey, signMessage, validSignature } from '../senders.ts'

const ORG = '019a1b2c-3d4e-7f50-8a6b-0123456789ab'
const NOW = new Date('2026-12-28T10:00:00.000Z')
/** A made-up AWS key (written in parts so the repository's own secret scan does not stop at it). */
const AWS_KEY = ['AKIA', 'Q4WE7RTY', 'ZXCV2BNM'].join('')
const bytes = (s: string) => new TextEncoder().encode(s)

describe('the keys', () => {
  test('a public key holds its organisation, and two are never the same', () => {
    const keys = Array.from({ length: 200 }, () => newSenderKey(ORG))
    for (const key of keys) expect([FEEDBACK_KEY_OF_SENDER.test(key), orgOfSenderKey(key)]).toEqual([true, ORG])
    expect(new Set(keys).size).toBe(200)
  })

  test('anything else has no organisation', () => {
    const key = newSenderKey(ORG)
    for (const no of ['', 'nfb_', key.slice(0, -1), `${key}A`, ` ${key}`, `${key}\n`, key.replace('nfb_', 'nfs_'), key.replace('nfb_', 'NFB_'), `${key.slice(0, -1)}+`, `${key.slice(0, -1)}/`, 'constructor']) expect([no, orgOfSenderKey(no)]).toEqual([no, null])
  })

  test('a secret key is 32 random bytes', () => {
    expect(newSenderSecret()).toMatch(FEEDBACK_SENDER_SECRET)
    expect(newSenderSecret()).not.toBe(newSenderSecret())
  })
})

describe('a signature', () => {
  const secret = newSenderSecret()
  const body = '{"text":"Grüße 🎉"}'
  const t = Math.floor(NOW.getTime() / 1000)
  const header = (at = t, s = secret, b = body) => `t=${at},v1=${signMessage(s, at, b)}`
  const valid = (h: string, b = body, now = NOW.getTime()) => validSignature(secret, h, bytes(b), now)

  test('is good for exactly this body, this key and five minutes in both directions', () => {
    expect(valid(header())).toBe(true)
    expect([valid(header(t - 300)), valid(header(t - 301)), valid(header(t + 300)), valid(header(t + 301))]).toEqual([true, false, true, false])
    expect(valid(header(), `${body} `)).toBe(false)
    expect(valid(header(t, newSenderSecret()))).toBe(false)
    // as lists in headers may be written
    expect(valid(header().replace(',', ', '))).toBe(true)
    // the time is signed too
    expect(valid(header().replace(`t=${t}`, `t=${t + 1}`))).toBe(false)
  })

  test('the same as any HMAC-SHA256 of a customer\'s own server', () => {
    // made with: printf '1766916000.{"text":"x"}' | openssl dgst -sha256 -hmac nfs_test
    expect(signMessage('nfs_test', 1766916000, '{"text":"x"}')).toBe('d032e7fbbc42871d6fecb370f0c243eaf346df9a91210dcd3b001d4aee75e8af')
  })

  test('of another shape is none, and never an error', () => {
    const good = header()
    for (const h of ['', 't=', 'v1=', good.slice(3), good.replace(',', ';'), good.slice(0, -2), `${good}00`, `t=1e9,v1=${'0'.repeat(64)}`, `t=-1,v1=${'0'.repeat(64)}`, `t=${'9'.repeat(400)},v1=${'0'.repeat(64)}`, `t=${t},v1=${'zz'.repeat(32)}`, `t=${t},t=${t},v1=${'0'.repeat(64)}`]) expect([h.slice(0, 90), valid(h)]).toEqual([h.slice(0, 90), false])
  })
})

describe('what an application says', () => {
  test('addresses lose their query and their fragment, and keep the line and the column', () => {
    const cases: Array<[string, string]> = [
      ['at https://shop.example/app.js?v=7:10:3', 'at https://shop.example/app.js:10:3'],
      ['Failed: https://api.example/pay?token=abc&x=https://b.example/?y=1 (500)', 'Failed: https://api.example/pay (500)'],
      ['(https://shop.example/a.js#x:1:2)', '(https://shop.example/a.js:1:2)'],
      ['wss://live.example/socket?ticket=abc', 'wss://live.example/socket'],
      ['https://shop.example/basket', 'https://shop.example/basket'],
      ['https://old.example/https://shop.example/pay?token=abc now', 'https://old.example/https://shop.example/pay now'],
      ['Is it broken? Yes: 5', 'Is it broken? Yes: 5'],
      ['', ''],
    ]
    for (const [from, to] of cases) expect([from, withoutQueries(from)]).toEqual([from, to])
  })

  test('errors: credentials hidden, control characters out, the lines of a stack kept, empty ones left out, cut by characters', () => {
    expect(errorsOf(undefined)).toBeNull()
    expect(errorsOf([])).toBeNull()
    expect(errorsOf([{ message: ' \n ' }, { message: '\u0000' }])).toBeNull()
    const [e] = errorsOf([{ message: `TypeError: x\u0007\n  at pay (app.js:1:2)`, place: ' /app.js\n:1:2 ' }])!
    expect(e).toEqual({ message: 'TypeError: x \n  at pay (app.js:1:2)', place: '/app.js :1:2' })
    expect(JSON.stringify(errorsOf([{ message: `key ${AWS_KEY}`, place: AWS_KEY }]))).not.toContain(AWS_KEY)
    const long = errorsOf([{ message: '🎉'.repeat(900) }])![0]!.message
    expect([[...long].length, long.isWellFormed()]).toEqual([500, true])
  })

  test('the rest: only what is there, on one line and cut', () => {
    expect(metadataOf({})).toEqual({})
    expect(metadataOf({ page: ' ', version: '', device: '\n', language: '' })).toEqual({})
    expect(metadataOf({ page: 'https://user:pw@shop.example/a?b#c', version: ' 4.12\n', device: 'Safari\ton iPhone', language: 'pt-BR' })).toEqual({ page: 'https://shop.example/a', version: '4.12', device: 'Safari on iPhone', language: 'pt-BR' })
    for (const language of ['x', 'english please', '<b>', 'de_DE', '*']) expect([language, metadataOf({ language })]).toEqual([language, {}])
    expect(metadataOf({ version: `v ${AWS_KEY}` }).version).not.toContain(AWS_KEY)
  })

  test('a person: the application\'s word, with when they agreed only where there is somebody to answer', () => {
    expect(submitterOf({}, NOW)).toEqual({ kind: 'external' })
    expect(submitterOf({ person: ' c-1 ' }, NOW)).toEqual({ kind: 'external', personId: 'c-1' })
    expect(submitterOf({ name: ' Ann\nShopper ', email: ' ann@shop.test ', person: ' ' }, NOW)).toEqual({ kind: 'external', name: 'Ann Shopper', email: 'ann@shop.test', agreedAt: NOW.toISOString() })
  })
})
