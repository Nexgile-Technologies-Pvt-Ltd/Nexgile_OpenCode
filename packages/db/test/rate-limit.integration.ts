/** The PostgreSQL rate-limit store: shared windows across instances, window roll-over, concurrency, cleanup. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createDb } from '../src/connect.ts'
import type { Db } from '../src/db.ts'
import { fixedWindow, PostgresRateLimitStore } from '../src/rate-limit-store.ts'
import { testDb } from './helpers.ts'

let t: Awaited<ReturnType<typeof testDb>>
let second: Db
beforeAll(async () => {
  t = await testDb()
  second = await createDb({ url: t.url, env: 'test', poolMax: 4 })
})
afterAll(async () => {
  await second?.close()
  await t?.drop()
})

describe('PostgresRateLimitStore', () => {
  test('two instances share one limit: the 11th hit across both is refused', async () => {
    const now = () => Date.UTC(2026, 10, 29, 12, 0, 30)
    const a = new PostgresRateLimitStore(t.db, { now })
    const b = new PostgresRateLimitStore(second, { now })
    const results = []
    for (let i = 0; i < 11; i++) results.push(await (i % 2 ? b : a).hit('route:ip:203.0.113.7', 10, 60))
    expect(results.slice(0, 10).every((r) => r.allowed)).toBe(true)
    expect(results.map((r) => r.remaining)).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 0])
    expect(results[10]).toEqual({ allowed: false, remaining: 0, resetAt: Date.UTC(2026, 10, 29, 12, 1, 0) })
  })

  test('peek tells what the next hit would get without counting one (PLT-03 lockout)', async () => {
    const now = () => Date.UTC(2026, 10, 29, 12, 5, 30)
    const a = new PostgresRateLimitStore(t.db, { now })
    const b = new PostgresRateLimitStore(second, { now })
    const key = 'auth.callback.failed:203.0.113.9'
    expect(await a.peek(key, 3, 600)).toEqual({ allowed: true, remaining: 3, resetAt: Date.UTC(2026, 10, 29, 12, 10, 0) })
    for (let i = 0; i < 5; i++) expect((await b.peek(key, 3, 600)).allowed).toBe(true)
    await a.hit(key, 3, 600)
    await b.hit(key, 3, 600)
    expect(await b.peek(key, 3, 600)).toEqual({ allowed: true, remaining: 1, resetAt: Date.UTC(2026, 10, 29, 12, 10, 0) })
    await a.hit(key, 3, 600)
    expect(await a.peek(key, 3, 600)).toEqual({ allowed: false, remaining: 0, resetAt: Date.UTC(2026, 10, 29, 12, 10, 0) })
    // Peeking counted nothing: the window holds the three hits only.
    expect((await a.hit(key, 3, 600)).remaining).toBe(0)
    const [row] = await t.admin`select hits from rate_limit_windows where key = ${`${key}|600s`}`
    expect(Number(row.hits)).toBe(4)
    // The next window starts fresh.
    const later = new PostgresRateLimitStore(t.db, { now: () => Date.UTC(2026, 10, 29, 12, 10, 1) })
    expect((await later.peek(key, 3, 600)).allowed).toBe(true)
  })

  test('50 concurrent hits from two instances let exactly the limit through', async () => {
    const now = () => Date.UTC(2026, 10, 29, 13, 0, 10)
    const a = new PostgresRateLimitStore(t.db, { now })
    const b = new PostgresRateLimitStore(second, { now })
    const results = await Promise.all(Array.from({ length: 50 }, (_, i) => (i % 2 ? a : b).hit('route:ip:198.51.100.1', 20, 60)))
    expect(results.filter((r) => r.allowed)).toHaveLength(20)
  })

  test('a new window starts fresh', async () => {
    let clock = Date.UTC(2026, 10, 29, 14, 0, 59, 900)
    const store = new PostgresRateLimitStore(t.db, { now: () => clock })
    for (let i = 0; i < 3; i++) await store.hit('route:roll', 3, 60)
    expect((await store.hit('route:roll', 3, 60)).allowed).toBe(false)
    clock += 200 // 14:01:00.100
    const next = await store.hit('route:roll', 3, 60)
    expect(next).toEqual({ allowed: true, remaining: 2, resetAt: Date.UTC(2026, 10, 29, 14, 2, 0) })
  })

  test('keys and window sizes are counted apart', async () => {
    const now = () => Date.UTC(2026, 10, 29, 15, 0, 0)
    const store = new PostgresRateLimitStore(t.db, { now })
    await store.hit('route:x', 1, 60)
    expect((await store.hit('route:y', 1, 60)).allowed).toBe(true)
    expect((await store.hit('route:x', 1, 3600)).allowed).toBe(true)
    expect((await store.hit('route:x', 1, 60)).allowed).toBe(false)
  })

  test('the window start written to the table is the fixed window', async () => {
    const clock = Date.UTC(2026, 10, 29, 16, 7, 42, 500)
    const store = new PostgresRateLimitStore(t.db, { now: () => clock })
    await store.hit('route:stored', 5, 3600)
    const [row] = await t.admin`select window_start, hits from rate_limit_windows where key = 'route:stored|3600s'`
    expect(new Date(row.window_start).getTime()).toBe(fixedWindow(clock, 3600).startMs)
    expect(row.hits).toBe(1)
  })

  test('deleteOld removes windows that ended before the cut-off and keeps the others (fake clock)', async () => {
    const at = (iso: string) => new PostgresRateLimitStore(t.db, { now: () => Date.parse(iso) })
    await at('2026-11-20T10:00:10Z').hit('clean:minute-old', 5, 60) // ended 10:01
    await at('2026-11-20T10:04:30Z').hit('clean:minute-open', 5, 60) // ends 10:05
    await at('2026-11-20T09:30:00Z').hit('clean:hour-open', 5, 3600) // 09:00 to 10:00... ended
    await at('2026-11-20T10:01:00Z').hit('clean:hour-current', 5, 3600) // 10:00 to 11:00, still open
    await t.admin`insert into rate_limit_windows (key, window_start, hits) values ('clean:nosuffix', '2026-11-20T09:00:00Z', 1)`
    const removed = await at('2026-11-20T10:04:40Z').deleteOld(new Date('2026-11-20T10:04:40Z'))
    expect(removed).toBe(2)
    const keys = (await t.admin`select key from rate_limit_windows where key like 'clean:%' order by key`).map((r: { key: string }) => r.key)
    expect(keys).toEqual(['clean:hour-current|3600s', 'clean:minute-open|60s', 'clean:nosuffix'])
  })
})
