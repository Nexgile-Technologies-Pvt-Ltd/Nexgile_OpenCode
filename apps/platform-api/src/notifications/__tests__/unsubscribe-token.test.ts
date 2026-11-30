/** Unsubscribe tokens (PLT-12 step 10): HMAC-SHA256 over user, organisation, scope, type and expiry; rotation. */
import { describe, expect, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { signUnsubscribeToken, UNSUBSCRIBE_TOKEN_DAYS, verifyUnsubscribeToken } from '../unsubscribe-token.ts'

const KEY = new Uint8Array(32).fill(7)
const OLD = new Uint8Array(32).fill(9)
const OTHER = new Uint8Array(32).fill(11)
const U = '0195d8a4-6c1e-7a00-8000-0000000000aa'
const O = '0195d8a4-6c1e-7a00-8000-00000000000a'
const NOW = new Date('2026-11-30T12:00:00.000Z')
const later = (ms: number) => new Date(NOW.getTime() + ms)
const DAY = 86_400_000

describe('unsubscribe tokens', () => {
  test('a token verifies with its key for 90 days, then reads as expired; the claims are what was signed', () => {
    const t = signUnsubscribeToken(KEY, { userId: U, orgId: O, scope: 'type', type: 'thread.finished' }, NOW)
    expect(t).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/)
    const v = verifyUnsubscribeToken([KEY], t, NOW)
    expect(v).toEqual({ ok: true, expired: false, claims: { userId: U, orgId: O, scope: 'type', type: 'thread.finished', exp: NOW.getTime() / 1000 + UNSUBSCRIBE_TOKEN_DAYS * 86_400 } })
    expect(verifyUnsubscribeToken([KEY], t, later(90 * DAY - 1000))).toMatchObject({ ok: true, expired: false })
    expect(verifyUnsubscribeToken([KEY], t, later(90 * DAY))).toMatchObject({ ok: true, expired: true })
    expect(verifyUnsubscribeToken([KEY], t, later(91 * DAY))).toMatchObject({ ok: true, expired: true })
  })

  test('a token signed with a previous key still verifies; another key does not', () => {
    const t = signUnsubscribeToken(OLD, { userId: U, orgId: O, scope: 'all', type: null }, NOW)
    expect(verifyUnsubscribeToken([KEY, OLD], t, NOW)).toMatchObject({ ok: true, claims: { scope: 'all', type: null } })
    expect(verifyUnsubscribeToken([KEY], t, NOW)).toEqual({ ok: false })
    expect(verifyUnsubscribeToken([OTHER], signUnsubscribeToken(KEY, { userId: U, orgId: O, scope: 'digest', type: null }, NOW), NOW)).toEqual({ ok: false })
  })

  test('changing any field, the signature or one character makes it invalid', () => {
    const t = signUnsubscribeToken(KEY, { userId: U, orgId: O, scope: 'type', type: 'thread.needs_you' }, NOW)
    const [head, sig] = t.split('.') as [string, string]
    const text = Buffer.from(head, 'base64url').toString('utf8')
    const swaps: Array<[string, string]> = [
      [U, '0195d8a4-6c1e-7a00-8000-0000000000bb'],
      [O, '0195d8a4-6c1e-7a00-8000-00000000000b'],
      ['|type|', '|all|'],
      ['thread.needs_you', 'thread.finished'],
      [String(NOW.getTime() / 1000 + 90 * 86_400), String(NOW.getTime() / 1000 + 900 * 86_400)],
    ]
    for (const [from, to] of swaps) {
      const forged = `${Buffer.from(text.replace(from, to)).toString('base64url')}.${sig}`
      expect([from, verifyUnsubscribeToken([KEY], forged, NOW)]).toEqual([from, { ok: false }])
    }
    const flipped = t.slice(0, -1) + (t.endsWith('A') ? 'B' : 'A')
    expect(verifyUnsubscribeToken([KEY], flipped, NOW)).toEqual({ ok: false })
    for (const bad of ['', 'x', `${head}`, `${head}.`, `${head}.${sig}.x`, `${head}=.${sig}`, 'a'.repeat(700), 42, null, undefined]) {
      expect(verifyUnsubscribeToken([KEY], bad, NOW)).toEqual({ ok: false })
    }
  })

  test('the scope rules: a type token names a known type; digest and all name none; ids only', () => {
    expect(() => signUnsubscribeToken(KEY, { userId: U, orgId: O, scope: 'type', type: null }, NOW)).toThrow()
    expect(() => signUnsubscribeToken(KEY, { userId: U, orgId: O, scope: 'all', type: 'thread.finished' }, NOW)).toThrow()
    expect(() => signUnsubscribeToken(KEY, { userId: 'me', orgId: O, scope: 'all', type: null }, NOW)).toThrow()
    // a well-signed token for a type the catalogue does not know (removed since) is refused
    const text = `1|${U}|${O}|type|no.such_type|${NOW.getTime() / 1000 + 1000}`
    const forged = `${Buffer.from(text).toString('base64url')}.${createHmac('sha256', KEY).update(text).digest('base64url')}`
    expect(verifyUnsubscribeToken([KEY], forged, NOW)).toEqual({ ok: false })
    const digest = signUnsubscribeToken(KEY, { userId: U, orgId: O, scope: 'digest', type: null }, NOW)
    expect(verifyUnsubscribeToken([KEY], digest, NOW)).toMatchObject({ ok: true, claims: { scope: 'digest', type: null } })
  })
})
