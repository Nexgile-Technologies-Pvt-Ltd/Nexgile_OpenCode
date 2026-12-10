import { describe, expect, test } from 'bun:test'
import { accessExpiry, credentialKind, familyEnd, hashCredential, isCredential, newCredential, refreshExpiry, TOKEN_PREFIXES } from '../tokens.ts'

describe('OAuth credentials', () => {
  test('each kind has its prefix and 43 base64url characters, and no two are the same', () => {
    for (const kind of ['access', 'refresh', 'code'] as const) {
      const a = newCredential(kind)
      expect(a).toMatch(new RegExp(`^${TOKEN_PREFIXES[kind]}[A-Za-z0-9_-]{43}$`))
      expect(isCredential(a, kind)).toBe(true)
      expect(credentialKind(a)).toBe(kind)
      expect(newCredential(kind)).not.toBe(a)
    }
    expect(isCredential(newCredential('access'), 'refresh')).toBe(false)
    expect(credentialKind(`ngat_${'x'.repeat(42)}`)).toBeNull()
    expect(credentialKind(`ngat_${'x'.repeat(42)}+`)).toBeNull()
    expect(credentialKind(`ngpt_${'x'.repeat(43)}`)).toBeNull()
    expect(credentialKind(42)).toBeNull()
  })

  test('the stored form is the SHA-256 of the whole string', () => {
    const t = newCredential('access')
    expect(hashCredential(t)).toHaveLength(32)
    expect(hashCredential(t).equals(hashCredential(t))).toBe(true)
    expect(hashCredential(t).equals(hashCredential(`${t.slice(0, -1)}x`))).toBe(false)
  })

  test('lifetimes: access TTL, refresh idle days never past the family end', () => {
    const l = { accessTokenTtlSeconds: 3600, refreshIdleDays: 30, refreshAbsoluteDays: 90 }
    const now = new Date('2026-12-02T00:00:00Z')
    expect(accessExpiry(now, l).toISOString()).toBe('2026-12-02T01:00:00.000Z')
    const end = familyEnd(now, l)
    expect(end.toISOString()).toBe('2027-03-02T00:00:00.000Z')
    expect(refreshExpiry(now, end, l).toISOString()).toBe('2027-01-01T00:00:00.000Z')
    const late = new Date('2027-02-20T00:00:00Z')
    expect(refreshExpiry(late, end, l).toISOString()).toBe(end.toISOString())
  })
})
