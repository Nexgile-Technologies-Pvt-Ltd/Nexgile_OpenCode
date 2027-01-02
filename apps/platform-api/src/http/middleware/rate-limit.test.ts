import { describe, expect, test } from 'bun:test'
import { defineRoute } from '@nexgile/platform-client'
import { z } from 'zod'
import { buildTestApp } from '../../../test/helpers/test-app.ts'
import { publicHandler } from '../../../test/helpers/routes.ts'
import type { Principal } from '../context.ts'
import { MemoryRateLimitStore, rateLimitMiddleware, rateLimitSubject, scaledRateLimitStore, sharedLast, type RateLimitRule } from './rate-limit.ts'

const limited = defineRoute({ id: 'things.limited', method: 'GET', path: '/api/v1/limited', response: z.strictObject({ ok: z.boolean() }), auth: 'public', scope: 'none' })

function app(options: { trustProxyHops?: number; rules?: unknown; rateLimitFactor?: number } = {}) {
  return buildTestApp({
    config: { trustProxyHops: options.trustProxyHops ?? 0, ...(options.rateLimitFactor ? { rateLimitFactor: options.rateLimitFactor } : {}) },
    routes: { 'things.limited': limited },
    handlers: { 'things.limited': publicHandler({ audit: null, rateLimit: (options.rules ?? { key: 'ip', limit: 10, windowSeconds: 60 }) as never, handle: async () => ({ ok: true }) }) },
  })
}

describe('rate limits', () => {
  test('the 11th request in 60 s to a route limited to 10 per minute per IP answers 429 with Retry-After; another IP is unaffected', async () => {
    const t = app()
    for (let i = 1; i <= 10; i++) {
      const res = await t.request('/api/v1/limited', { socketIp: '198.51.100.1' })
      expect(res.status).toBe(200)
      expect(res.headers.get('ratelimit-limit')).toBe('10')
      expect(res.headers.get('ratelimit-remaining')).toBe(String(10 - i))
      expect(Number(res.headers.get('ratelimit-reset'))).toBeGreaterThanOrEqual(0)
    }
    const refused = await t.request('/api/v1/limited', { socketIp: '198.51.100.1' })
    expect(refused.status).toBe(429)
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('rate_limited')
    const retryAfter = Number(refused.headers.get('retry-after'))
    expect(retryAfter).toBeGreaterThanOrEqual(1)
    // Sliding window: 10 hits in one window keep the estimate over the limit until 6 s (60 s / 10) into the next
    // one, so the wait is up to 66 s when the hits came right after a window started.
    expect(retryAfter).toBeLessThanOrEqual(66)
    expect(refused.headers.get('ratelimit-remaining')).toBe('0')
    expect((await t.request('/api/v1/limited', { socketIp: '198.51.100.2' })).status).toBe(200)
    expect(t.deps.metrics.rateLimitRefusals.get({ route: 'things.limited' })).toBe(1)
    expect(t.logs().some((l) => l.event === 'rate_limited' && l.route === 'things.limited')).toBe(true)
  })

  test('with PLATFORM_TRUST_PROXY_HOPS=0 a forged X-Forwarded-For does not change the key', async () => {
    const t = app()
    for (let i = 0; i < 10; i++) await t.request('/api/v1/limited', { socketIp: '198.51.100.1', headers: { 'X-Forwarded-For': `203.0.113.${i}` } })
    const res = await t.request('/api/v1/limited', { socketIp: '198.51.100.1', headers: { 'X-Forwarded-For': '203.0.113.200' } })
    expect(res.status).toBe(429)
  })

  test('with one trusted proxy the key is the client behind it', async () => {
    const t = app({ trustProxyHops: 1 })
    for (let i = 0; i < 10; i++) await t.request('/api/v1/limited', { socketIp: '10.0.0.1', headers: { 'X-Forwarded-For': '203.0.113.9' } })
    expect((await t.request('/api/v1/limited', { socketIp: '10.0.0.1', headers: { 'X-Forwarded-For': '203.0.113.9' } })).status).toBe(429)
    expect((await t.request('/api/v1/limited', { socketIp: '10.0.0.1', headers: { 'X-Forwarded-For': '203.0.113.10' } })).status).toBe(200)
  })

  test('several rules: the tightest one decides, and a global rule counts everyone together', async () => {
    const t = app({ rules: [{ key: 'ip', limit: 100, windowSeconds: 60 }, { key: 'global', limit: 3, windowSeconds: 60 }] })
    expect((await t.request('/api/v1/limited', { socketIp: '1.1.1.1' })).headers.get('ratelimit-limit')).toBe('3')
    await t.request('/api/v1/limited', { socketIp: '2.2.2.2' })
    await t.request('/api/v1/limited', { socketIp: '3.3.3.3' })
    expect((await t.request('/api/v1/limited', { socketIp: '4.4.4.4' })).status).toBe(429)
  })

  test('a computer that uses up what everyone shares takes nothing from what each address has for itself', async () => {
    const t = app({ rules: [{ key: 'global', limit: 10, windowSeconds: 60, eachAddress: 2 }] })
    const send = async (socketIp: string, times: number) => {
      const answers: number[] = []
      for (let i = 0; i < times; i++) answers.push((await t.request('/api/v1/limited', { socketIp })).status)
      return [answers.filter((status) => status === 200).length, answers.filter((status) => status === 429).length]
    }
    expect((await t.request('/api/v1/limited', { socketIp: '1.1.1.1' })).headers.get('ratelimit-limit')).toBe('2')
    expect(await send('1.1.1.1', 30)).toEqual([1 + 10, 19])
    expect(await send('2.2.2.2', 3)).toEqual([2, 1])
    // all networks of whoever rents one computer are one address, another company's are not
    expect(await send('2001:db8:1:1::1', 2)).toEqual([2, 0])
    expect(await send('2001:db8:1:2::1', 2)).toEqual([0, 2])
    expect(await send('2001:db8:2:1::1', 2)).toEqual([2, 0])
  })

  test('whoever is refused for a limit of their own takes nothing from what everyone shares', async () => {
    const t = app({ rules: [{ key: 'ip', limit: 2, windowSeconds: 60 }, { key: 'global', limit: 5, windowSeconds: 60 }] })
    for (let i = 0; i < 20; i++) await t.request('/api/v1/limited', { socketIp: '1.1.1.1' })
    for (const socketIp of ['2.2.2.2', '3.3.3.3', '4.4.4.4']) expect((await t.request('/api/v1/limited', { socketIp })).status).toBe(200)
    expect((await t.request('/api/v1/limited', { socketIp: '5.5.5.5' })).status).toBe(429)
    expect(sharedLast([{ key: 'global', limit: 1, windowSeconds: 1 }, { key: 'org', limit: 1, windowSeconds: 1 }, { key: 'user', limit: 1, windowSeconds: 1 }]).map(({ key }) => key)).toEqual(['user', 'org', 'global'])
  })

  test('the room of all addresses together has an end: ten times what everyone shares', async () => {
    const t = app({ rules: [{ key: 'global', limit: 3, windowSeconds: 60, eachAddress: 1 }] })
    const answers: number[] = []
    for (let i = 0; i < 40; i++) answers.push((await t.request('/api/v1/limited', { socketIp: `10.0.0.${i}` })).status)
    expect(answers.filter((status) => status === 200)).toHaveLength(30 + 3)
  })

  test("a rule for people in the app (callers: 'session') does not count another caller", async () => {
    const t = app({ rules: [{ key: 'ip', limit: 3, windowSeconds: 60 }, { key: 'ip', limit: 1, windowSeconds: 60, callers: 'session' }] })
    for (let i = 1; i <= 3; i++) {
      const res = await t.request('/api/v1/limited', { socketIp: '4.4.4.4' })
      expect([res.status, res.headers.get('ratelimit-limit'), res.headers.get('ratelimit-remaining')]).toEqual([200, '3', String(3 - i)])
    }
    expect((await t.request('/api/v1/limited', { socketIp: '4.4.4.4' })).status).toBe(429)
  })

  test("two rules for different callers count apart: the product's own agents ('agents') and everybody else ('apps')", async () => {
    const store = new MemoryRateLimitStore({ cleanupIntervalMs: 0 })
    const rules: RateLimitRule[] = [{ key: 'user', limit: 1, windowSeconds: 60, callers: 'apps' }, { key: 'user', limit: 2, windowSeconds: 60, callers: 'agents' }]
    const run = async (principal: Partial<Principal>) => {
      const held: Record<string, unknown> = { principal, clientIp: '4.4.4.4', log: { warn: () => {} } }
      const c = { get: (k: string) => held[k], res: new Response() }
      return rateLimitMiddleware(limited, rules, store, { inc: () => {} } as never)(c as never, async () => {}).then(() => c.res.headers.get('ratelimit-limit'), (e: { code: string }) => e.code)
    }
    const agent = { kind: 'oauth' as const, userId: 'u1', clientId: 'nexgile-specs-agent' }
    expect([await run(agent), await run(agent), await run(agent)]).toEqual(['2', '2', 'rate_limited'])
    for (const other of [{ ...agent, clientId: 'another-app' }, { kind: 'user' as const, userId: 'u2' }]) expect([await run(other), await run(other)]).toEqual(['1', 'rate_limited'])
    expect(await run({ ...agent, userId: 'u3' })).toBe('2')
  })

  test('a limit of 1 allows exactly one request', async () => {
    const t = app({ rules: { key: 'ip', limit: 1, windowSeconds: 1 } })
    expect((await t.request('/api/v1/limited')).status).toBe(200)
    expect((await t.request('/api/v1/limited')).status).toBe(429)
  })
})

describe('PLATFORM_RATE_LIMIT_FACTOR (WEB-11, development and test only)', () => {
  test('factor 3: a route limited to 10 a minute allows 30, the headers say 30, and the 31st answers 429', async () => {
    const t = app({ rateLimitFactor: 3 })
    for (let i = 1; i <= 30; i++) {
      const res = await t.request('/api/v1/limited', { socketIp: '198.51.100.7' })
      expect(res.status).toBe(200)
      expect(res.headers.get('ratelimit-limit')).toBe('30')
      expect(res.headers.get('ratelimit-remaining')).toBe(String(30 - i))
    }
    const refused = await t.request('/api/v1/limited', { socketIp: '198.51.100.7' })
    expect(refused.status).toBe(429)
    expect(refused.headers.get('ratelimit-limit')).toBe('30')
  })

  test('the default factor 1 keeps the stated limit and the store itself', async () => {
    const t = app()
    expect(t.deps.rateLimitStore.factor ?? 1).toBe(1)
    expect(t.deps.rateLimitStore).toBeInstanceOf(MemoryRateLimitStore)
    const store = new MemoryRateLimitStore({ cleanupIntervalMs: 0 })
    expect(scaledRateLimitStore(store, 1)).toBe(store)
  })

  test('the scaled store multiplies hit and peek alike, so hand-counted limits grow too', async () => {
    const scaled = scaledRateLimitStore(new MemoryRateLimitStore({ cleanupIntervalMs: 0 }), 5)
    expect(scaled.factor).toBe(5)
    for (let i = 0; i < 5; i++) expect((await scaled.hit('k', 1, 60)).allowed).toBe(true)
    expect((await scaled.peek('k', 1, 60)).allowed).toBe(false)
    expect((await scaled.hit('k', 1, 60)).allowed).toBe(false)
  })

  test('a factor below 1 or not whole is refused', () => {
    const store = new MemoryRateLimitStore({ cleanupIntervalMs: 0 })
    expect(() => scaledRateLimitStore(store, 0)).toThrow('rate limit factor')
    expect(() => scaledRateLimitStore(store, 1.5)).toThrow('rate limit factor')
  })
})

describe('MemoryRateLimitStore', () => {
  test('sliding window: the previous window counts in proportion to its overlap', async () => {
    let now = 60_000 * 1000
    const store = new MemoryRateLimitStore({ now: () => now, cleanupIntervalMs: 0 })
    for (let i = 0; i < 10; i++) expect((await store.hit('k', 10, 60)).allowed).toBe(true)
    expect((await store.hit('k', 10, 60)).allowed).toBe(false)
    now += 60_000 // next window starts: the previous 10 still count fully
    const refused = await store.hit('k', 10, 60)
    expect(refused.allowed).toBe(false)
    expect(refused.resetAt).toBeGreaterThan(now)
    now += 30_000 // half-way: 10 * 0.5 = 5 counted, so 5 more fit
    let allowed = 0
    while ((await store.hit('k', 10, 60)).allowed) allowed++
    expect(allowed).toBe(5)
    now += 120_000 // both windows over
    expect((await store.hit('k', 10, 60)).allowed).toBe(true)
  })

  test('peek tells what the next hit would get without counting one', async () => {
    let now = 600_000
    const store = new MemoryRateLimitStore({ now: () => now, cleanupIntervalMs: 0 })
    expect(await store.peek('k', 3, 60)).toEqual({ allowed: true, remaining: 3, resetAt: 660_000 })
    for (let i = 0; i < 5; i++) expect((await store.peek('k', 3, 60)).allowed).toBe(true)
    await store.hit('k', 3, 60)
    await store.hit('k', 3, 60)
    expect(await store.peek('k', 3, 60)).toMatchObject({ allowed: true, remaining: 1 })
    await store.hit('k', 3, 60)
    const locked = await store.peek('k', 3, 60)
    expect(locked.allowed).toBe(false)
    expect(locked.resetAt).toBeGreaterThan(now)
    // Peeking counted nothing: the next hit is the fourth.
    expect((await store.hit('k', 3, 60)).allowed).toBe(false)
    // Two windows later nothing is left.
    now += 120_000
    expect(await store.peek('k', 3, 60)).toMatchObject({ allowed: true, remaining: 3 })
    // A key used with another window length is a different counter.
    expect((await store.peek('k', 3, 600)).allowed).toBe(true)
  })

  test('Retry-After points at a time when a request is allowed again', async () => {
    let now = 1_000_000_000
    const store = new MemoryRateLimitStore({ now: () => now, cleanupIntervalMs: 0 })
    for (let i = 0; i < 5; i++) await store.hit('k', 5, 10)
    const refused = await store.hit('k', 5, 10)
    expect(refused.allowed).toBe(false)
    now = refused.resetAt
    expect((await store.hit('k', 5, 10)).allowed).toBe(true)
  })

  test('fed 100,001 distinct keys it holds at most 100,000, dropping the oldest window first', async () => {
    let now = 0
    const store = new MemoryRateLimitStore({ now: () => now, cleanupIntervalMs: 0 })
    await store.hit('first', 5, 60)
    now = 1
    for (let i = 0; i < 100_000; i++) await store.hit(`key-${i}`, 5, 60)
    expect(store.size).toBe(100_000)
    expect(store.has('first')).toBe(false)
    expect(store.has('key-0')).toBe(true)
    expect(store.has('key-99999')).toBe(true)
  })

  test('clean-up drops keys whose windows ended', async () => {
    let now = 0
    const store = new MemoryRateLimitStore({ now: () => now, cleanupIntervalMs: 0 })
    await store.hit('a', 5, 60)
    now = 119_999
    store.cleanup()
    expect(store.has('a')).toBe(true)
    now = 120_000
    store.cleanup()
    expect(store.size).toBe(0)
    store.close()
  })

  test('subjects: identity keys fall back to the address for anonymous callers', () => {
    const anon = { kind: 'anonymous' } as const
    const userP = { kind: 'user', userId: 'u1', sessionId: 's' } as never
    expect(rateLimitSubject({ key: 'user', limit: 1, windowSeconds: 1 }, anon, '1.2.3.4')).toBe('ip:1.2.3.4')
    expect(rateLimitSubject({ key: 'user', limit: 1, windowSeconds: 1 }, userP, '1.2.3.4')).toBe('user:u1')
    expect(rateLimitSubject({ key: 'org', limit: 1, windowSeconds: 1 }, anon, '1.2.3.4')).toBe('ip:1.2.3.4')
    expect(rateLimitSubject({ key: 'global', limit: 1, windowSeconds: 1 }, userP, '1.2.3.4')).toBe('global')
  })

  test('a token of the organisation counts for itself where the rule says `caller`, and else for whoever made it', () => {
    const token = (tokenKind: 'personal' | 'service', tokenId: string) => ({ kind: 'api_token', tokenKind, tokenId, orgId: 'o1', userId: 'u1' }) as never
    const of = (key: 'caller' | 'user', principal: never) => rateLimitSubject({ key, limit: 1, windowSeconds: 1 }, principal, '1.2.3.4')
    const person = { kind: 'user', userId: 'u1', sessionId: 's' } as never
    expect([of('caller', token('service', 't1')), of('caller', token('service', 't2')), of('caller', token('personal', 't3')), of('caller', person), of('caller', { kind: 'anonymous' } as never)]).toEqual(['token:t1', 'token:t2', 'user:u1', 'user:u1', 'ip:1.2.3.4'])
    expect([of('user', token('service', 't1')), of('user', token('personal', 't3'))]).toEqual(['user:u1', 'user:u1'])
  })
})
