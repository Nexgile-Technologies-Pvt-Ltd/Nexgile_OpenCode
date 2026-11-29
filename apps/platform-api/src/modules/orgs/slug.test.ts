import { describe, expect, test } from 'bun:test'
import { CreateOrgBody, RESERVED_SLUGS } from '@nexgile/platform-client'
import { isReservedSlug, reservationCutoff, SLUG_RESERVATION_DAYS, SLUG_RESERVATION_MS } from './slug.ts'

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
})
