import { describe, expect, test } from 'bun:test'
import { ConnectionLimits, rateLimitedEnvelope, TokenBucket, UserBuckets } from './limits.ts'

const MiB = 1024 * 1024
const CONFIG = { messagesPerSecond: 50, bytesPerSecond: 8 * MiB, maxMessageBytes: 16 * MiB }

function clock(start = 0) {
  let t = start
  return { now: () => t, advance: (ms: number) => (t += ms) }
}

describe('TokenBucket', () => {
  test('starts full, refills at its rate, never above its capacity', () => {
    const b = new TokenBucket(200, 50, 0)
    for (let i = 0; i < 200; i++) expect(b.take(1, 0).ok).toBe(true)
    expect(b.take(1, 0)).toEqual({ ok: false, retryAfterSeconds: 1 })
    expect(b.take(1, 20).ok).toBe(true) // 20 ms at 50/s is one token
    expect(b.take(1, 20).ok).toBe(false)
    expect(b.take(200, 60_000).ok).toBe(true)
    expect(b.take(1, 60_000).ok).toBe(false)
  })

  test('retryAfterSeconds says when enough tokens are back (at least 1)', () => {
    const b = new TokenBucket(100, 10, 0)
    b.take(100, 0)
    expect(b.take(50, 0)).toEqual({ ok: false, retryAfterSeconds: 5 })
    expect(b.take(1000, 0)).toEqual({ ok: false, retryAfterSeconds: 10 })
  })

  test('a clock that goes back changes nothing', () => {
    const b = new TokenBucket(2, 1, 10_000)
    b.take(2, 10_000)
    expect(b.take(1, 5_000).ok).toBe(false)
  })
})

describe('ConnectionLimits', () => {
  test('300 messages in one second: the 201st (burst 200) is refused', () => {
    const c = clock()
    const users = new UserBuckets(200, c.now)
    const limits = new ConnectionLimits(CONFIG, users.acquire('u'), c.now)
    let refusedAt = -1
    for (let i = 1; i <= 300; i++) {
      c.advance(1000 / 300)
      if (!limits.admit(100).ok && refusedAt < 0) refusedAt = i
    }
    // 200 of burst plus 50 per second refilled across the second, so the first refusal comes before the 300th
    expect(refusedAt).toBeGreaterThan(200)
    expect(refusedAt).toBeLessThan(300)
  })

  test('50 messages per second for a minute is fine', () => {
    const c = clock()
    const limits = new ConnectionLimits(CONFIG, new UserBuckets(200, c.now).acquire('u'), c.now)
    for (let i = 0; i < 3000; i++) {
      c.advance(20)
      expect(limits.admit(1000).ok).toBe(true)
    }
  })

  test('bytes: one largest message passes, a second one at once does not, and is back after its share of a second', () => {
    const c = clock()
    const limits = new ConnectionLimits(CONFIG, new UserBuckets(200, c.now).acquire('u'), c.now)
    expect(limits.admit(16 * MiB).ok).toBe(true)
    expect(limits.admit(8 * MiB)).toEqual({ ok: false, limit: 'bytes', retryAfterSeconds: 1 })
    c.advance(1000)
    expect(limits.admit(8 * MiB).ok).toBe(true)
  })

  test("the person's 200 messages per second are shared by their connections on this instance", () => {
    const c = clock()
    const users = new UserBuckets(200, c.now)
    // five connections hold 5 x 200 of their own burst, more than the person's 800, so the person's bucket runs out first
    const mine = Array.from({ length: 5 }, () => new ConnectionLimits(CONFIG, users.acquire('u'), c.now))
    const other = new ConnectionLimits(CONFIG, users.acquire('someone else'), c.now)
    let refused: unknown = null
    let sent = 0
    for (let i = 0; i < 2000 && !refused; i++) {
      c.advance(1)
      const r = mine[i % mine.length]!.admit(10)
      if (r.ok) sent++
      else refused = r
    }
    expect(refused).toMatchObject({ ok: false, limit: 'user_messages' })
    // 800 of burst plus 200 per second over about a second
    expect(sent).toBeGreaterThan(800)
    expect(sent).toBeLessThan(1100)
    expect(other.admit(10).ok).toBe(true)
  })

  test("a person's bucket goes with their last connection", () => {
    const users = new UserBuckets()
    users.acquire('u')
    users.acquire('u')
    users.release('u')
    expect(users.size).toBe(1)
    users.release('u')
    users.release('u')
    expect(users.size).toBe(0)
  })
})

test('the final envelope before 4105 is an error with RATE_LIMITED and retryAfterSeconds', () => {
  expect(JSON.parse(rateLimitedEnvelope(3))).toEqual({ id: expect.any(String), type: 'error', error: { code: 'RATE_LIMITED', message: expect.any(String), data: { retryAfterSeconds: 3 } } })
})
