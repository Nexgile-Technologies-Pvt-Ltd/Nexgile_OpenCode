import { describe, expect, test } from 'bun:test'
import { CreateOrgBody, OrgSlug, RESERVED_SLUGS } from '@nexgile/platform-client'
import { isReservedSlug, personalSlug, reservationCutoff, SLUG_RESERVATION_DAYS, SLUG_RESERVATION_MS } from './slug.ts'

describe('organisation slugs', () => {
  test('the reserved words are refused, by the helper and by the request schema', () => {
    for (const s of RESERVED_SLUGS) {
      expect(isReservedSlug(s)).toBe(true)
      expect(CreateOrgBody.safeParse({ name: 'X', slug: s }).success).toBe(false)
    }
    for (const s of ['acme', 'api-team', 'admins', 'my-app', 'nexgile-labs']) {
      expect(isReservedSlug(s)).toBe(false)
      expect(CreateOrgBody.safeParse({ name: 'X', slug: s }).success).toBe(true)
    }
  })

  test('a released slug stays reserved for 30 days', () => {
    expect(SLUG_RESERVATION_DAYS).toBe(30)
    expect(SLUG_RESERVATION_MS).toBe(30 * 86_400_000)
    const now = Date.parse('2026-12-31T12:00:00Z')
    expect(reservationCutoff(now).toISOString()).toBe('2026-12-01T12:00:00.000Z')
    const releasedAt = Date.parse('2026-12-01T12:00:01Z')
    expect(releasedAt > reservationCutoff(now).getTime()).toBe(true)
  })

  test("a personal space's slug is a valid slug made of 60 random bits", () => {
    expect(personalSlug(() => new Uint8Array(12))).toBe('personal-aaaaaaaaaaaa')
    expect(personalSlug(() => new Uint8Array(12).fill(255))).toBe('personal-777777777777')
    const seen = new Set<string>()
    for (let i = 0; i < 200; i++) {
      const slug = personalSlug()
      expect(slug).toMatch(/^personal-[a-z2-7]{12}$/)
      expect(OrgSlug.safeParse(slug).success).toBe(true)
      seen.add(slug)
    }
    expect(seen.size).toBe(200)
  })
})
