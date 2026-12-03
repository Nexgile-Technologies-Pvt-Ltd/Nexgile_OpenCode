/**
 * SAG-05 step 10's limits on the public form: the UTC day the per-form count uses, the 429 the handler answers, the
 * counts it keeps in PLT-01's rate limit store, and the `Origin` check that runs before anything else.
 */
import { describe, expect, test } from 'bun:test'
import { ApiError } from '../../http/errors.ts'
import { MemoryRateLimitStore } from '../../http/middleware/rate-limit.ts'
import { FORM_ITEMS_PER_DAY, FORM_POST_FLOOD, FORM_POSTS_PER_IP, FORM_POSTS_PER_ORG, MEMBER_POSTS, secondsToNextUtcDay, startOfUtcDay, TOKEN_POSTS } from '../limits.ts'
import { hitLimit, rateLimited, sameOriginPost } from '../public-form.ts'

const at = (iso: string) => Date.parse(iso)
const headers = (h: Record<string, string>) => new Headers(h)

describe('the UTC day', () => {
  test('midnight UTC of the day, whatever the time', () => {
    expect(startOfUtcDay(at('2026-12-03T00:00:00.000Z')).toISOString()).toBe('2026-12-03T00:00:00.000Z')
    expect(startOfUtcDay(at('2026-12-03T23:59:59.999Z')).toISOString()).toBe('2026-12-03T00:00:00.000Z')
    expect(startOfUtcDay(at('2026-12-31T12:00:00.000Z')).toISOString()).toBe('2026-12-31T00:00:00.000Z')
  })

  test('seconds to the next midnight UTC, at least 1, across a month, a year and a leap day', () => {
    expect(secondsToNextUtcDay(at('2026-12-03T00:00:00.000Z'))).toBe(86_400)
    expect(secondsToNextUtcDay(at('2026-12-03T23:00:00.000Z'))).toBe(3600)
    expect(secondsToNextUtcDay(at('2026-12-03T23:59:59.999Z'))).toBe(1)
    expect(secondsToNextUtcDay(at('2026-12-03T23:59:59.000Z'))).toBe(1)
    expect(secondsToNextUtcDay(at('2026-12-31T23:30:00.000Z'))).toBe(1800)
    expect(secondsToNextUtcDay(at('2028-02-28T12:00:00.000Z'))).toBe(43_200)
    expect(secondsToNextUtcDay(at('2028-02-29T18:00:00.000Z'))).toBe(21_600)
  })
})

describe('the limits (Proposed defaults)', () => {
  test('as the issue states them', () => {
    expect(FORM_POSTS_PER_IP).toEqual({ key: 'ip', limit: 5, windowSeconds: 3600 })
    expect(FORM_POSTS_PER_ORG).toEqual({ key: 'org', limit: 2000, windowSeconds: 86_400 })
    expect(FORM_ITEMS_PER_DAY).toBe(500)
    expect(TOKEN_POSTS).toEqual({ key: 'token', limit: 120, windowSeconds: 3600 })
    expect(MEMBER_POSTS).toEqual({ key: 'user', limit: 60, windowSeconds: 3600 })
    // the route's own rule is wider than the per-address hour, so the handler's count (and its log line) answers first
    expect(FORM_POST_FLOOD.limit).toBeGreaterThan(FORM_POSTS_PER_IP.limit)
  })
})

describe('429 rate_limited', () => {
  test('Retry-After in whole seconds (at least 1), the RateLimit headers and the seconds in the details', () => {
    const err = rateLimited(12.2, 5)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(429)
    expect(err.code).toBe('rate_limited')
    expect(err.headers).toEqual({ 'Retry-After': '13', 'RateLimit-Limit': '5', 'RateLimit-Remaining': '0', 'RateLimit-Reset': '13' })
    expect(err.details).toEqual({ retryAfterSeconds: 13 })
    expect(rateLimited(0, 5).headers['Retry-After']).toBe('1')
    expect(rateLimited(-3, 5).headers['Retry-After']).toBe('1')
  })

  test('hitLimit: 5 posts from one address pass, the 6th is refused until the window frees, other addresses are not touched', async () => {
    let now = at('2026-12-03T10:00:00.000Z')
    const store = new MemoryRateLimitStore({ now: () => now, cleanupIntervalMs: 0 })
    const deps = { rateLimitStore: store, now: () => now }
    for (let i = 0; i < 5; i++) await hitLimit(deps, 'form_ip', FORM_POSTS_PER_IP, 'ip:203.0.113.7')
    const refused = await hitLimit(deps, 'form_ip', FORM_POSTS_PER_IP, 'ip:203.0.113.7').then(
      () => null,
      (err: unknown) => err as ApiError,
    )
    expect(refused?.status).toBe(429)
    const retry = Number(refused?.headers['Retry-After'])
    // a sliding window: the hour's 5 posts weigh on the next hour until enough of it has passed (here 72 minutes)
    expect(retry).toBe(72 * 60)
    await hitLimit(deps, 'form_ip', FORM_POSTS_PER_IP, 'ip:198.51.100.1')
    // the same name and subject under another rule is another count
    await hitLimit(deps, 'form_org', FORM_POSTS_PER_ORG, 'ip:203.0.113.7')
    // two windows later the address may post again
    now += 2 * 3600 * 1000
    await hitLimit(deps, 'form_ip', FORM_POSTS_PER_IP, 'ip:203.0.113.7')
  })

  test('hitLimit reports the limit as the store scales it (PLATFORM_RATE_LIMIT_FACTOR)', async () => {
    const now = at('2026-12-03T10:00:00.000Z')
    const inner = new MemoryRateLimitStore({ now: () => now, cleanupIntervalMs: 0 })
    const scaled = { factor: 2, hit: (k: string, l: number, w: number) => inner.hit(k, l * 2, w), peek: (k: string, l: number, w: number) => inner.peek(k, l * 2, w) }
    const deps = { rateLimitStore: scaled, now: () => now }
    for (let i = 0; i < 10; i++) await hitLimit(deps, 'form_ip', FORM_POSTS_PER_IP, 'ip:203.0.113.7')
    const refused = await hitLimit(deps, 'form_ip', FORM_POSTS_PER_IP, 'ip:203.0.113.7').then(
      () => null,
      (err: unknown) => err as ApiError,
    )
    expect(refused?.headers['RateLimit-Limit']).toBe('10')
  })
})

describe('Origin', () => {
  const allowed = ['https://app.example.com', 'http://localhost:5173']

  test('one of the allowed origins, exactly', () => {
    expect(sameOriginPost(headers({ origin: 'https://app.example.com' }), allowed)).toBe(true)
    expect(sameOriginPost(headers({ origin: 'http://localhost:5173' }), allowed)).toBe(true)
    expect(sameOriginPost(headers({ origin: 'https://evil.example' }), allowed)).toBe(false)
    expect(sameOriginPost(headers({ origin: 'https://app.example.com.evil.example' }), allowed)).toBe(false)
    expect(sameOriginPost(headers({ origin: 'https://app.example.com/' }), allowed)).toBe(false)
    expect(sameOriginPost(headers({ origin: 'null' }), allowed)).toBe(false)
    // an Origin that is not allowed is refused even with Sec-Fetch-Site same-origin
    expect(sameOriginPost(headers({ origin: 'https://evil.example', 'sec-fetch-site': 'same-origin' }), allowed)).toBe(false)
  })

  test('without an Origin, only Sec-Fetch-Site: same-origin; a script without either is refused', () => {
    expect(sameOriginPost(headers({ 'sec-fetch-site': 'same-origin' }), allowed)).toBe(true)
    expect(sameOriginPost(headers({ 'sec-fetch-site': 'same-site' }), allowed)).toBe(false)
    expect(sameOriginPost(headers({ 'sec-fetch-site': 'cross-site' }), allowed)).toBe(false)
    expect(sameOriginPost(headers({}), allowed)).toBe(false)
  })
})
