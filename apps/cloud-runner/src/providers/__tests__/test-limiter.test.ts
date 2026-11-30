/**
 * RUN-11 step 4: at most 2 connection tests at once on a runner, at most 20 per person in 10 minutes, and the
 * `runner_connection_tests_running` gauge.
 */
import { describe, expect, it } from 'bun:test'
import { CONNECTION_TEST_LIMITS, ConnectionTestLimiter, MAX_CALLERS_REMEMBERED, TOO_MANY_TESTS_MESSAGE } from '../test-limiter.ts'

describe('ConnectionTestLimiter', () => {
  it('has the issue\'s limits and words', () => {
    expect(CONNECTION_TEST_LIMITS).toEqual({ maxRunning: 2, perCaller: 20, windowMs: 600_000 })
    expect(Object.isFrozen(CONNECTION_TEST_LIMITS)).toBe(true)
    expect(TOO_MANY_TESTS_MESSAGE).toBe('Too many connection tests. Try again in a few minutes.')
  })

  it('runs at most 2 at once across callers, and frees a place when one ends (once)', () => {
    const gauge: number[] = []
    const limiter = new ConnectionTestLimiter(undefined, () => 0, running => gauge.push(running))
    const a = limiter.tryStart('person-a')
    const b = limiter.tryStart('person-b')
    expect('end' in a && 'end' in b).toBe(true)
    expect(limiter.tryStart('person-c')).toEqual({ refused: 'running' })
    expect(limiter.running()).toBe(2)
    if ('end' in a) { a.end(); a.end() }
    expect(limiter.running()).toBe(1)
    const c = limiter.tryStart('person-c')
    expect('end' in c).toBe(true)
    if ('end' in b) b.end()
    if ('end' in c) c.end()
    expect(limiter.running()).toBe(0)
    expect(gauge).toEqual([1, 2, 1, 2, 1, 0])
  })

  it('lets one caller start 20 in 10 minutes, counting refused ones as no start', () => {
    let now = 1_000_000
    const limiter = new ConnectionTestLimiter(undefined, () => now)
    for (let i = 0; i < 20; i++) {
      const started = limiter.tryStart('person-a')
      if (!('end' in started)) throw new Error(`start ${i} refused`)
      started.end()
      now += 1_000
    }
    expect(limiter.tryStart('person-a')).toEqual({ refused: 'caller' })
    expect(limiter.tryStart('person-a')).toEqual({ refused: 'caller' })
    // Another person is not held back by the first one's starts
    const other = limiter.tryStart('person-b')
    expect('end' in other).toBe(true)
    if ('end' in other) other.end()
    // The first start leaves the window 10 minutes after it was made, freeing one place
    now = 1_000_000 + 600_000
    const again = limiter.tryStart('person-a')
    expect('end' in again).toBe(true)
    if ('end' in again) again.end()
    expect(limiter.tryStart('person-a')).toEqual({ refused: 'caller' })
  })

  it('refuses on the running limit before counting a start for the caller', () => {
    const limiter = new ConnectionTestLimiter({ maxRunning: 1, perCaller: 2, windowMs: 60_000 }, () => 0)
    const first = limiter.tryStart('a')
    expect(limiter.tryStart('a')).toEqual({ refused: 'running' })
    expect(limiter.tryStart('a')).toEqual({ refused: 'running' })
    if ('end' in first) first.end()
    // Only one start was counted, so a second is still allowed
    const second = limiter.tryStart('a')
    expect('end' in second).toBe(true)
    if ('end' in second) second.end()
    expect(limiter.tryStart('a')).toEqual({ refused: 'caller' })
  })

  it('remembers a bounded number of callers, dropping the oldest', () => {
    const limiter = new ConnectionTestLimiter({ maxRunning: 2, perCaller: 1, windowMs: 60_000 }, () => 0)
    for (let i = 0; i <= MAX_CALLERS_REMEMBERED; i++) {
      const started = limiter.tryStart(`caller-${i}`)
      if ('end' in started) started.end()
    }
    expect(limiter.callersRemembered()).toBe(MAX_CALLERS_REMEMBERED)
    // caller-0 was dropped, so it may start again (which drops caller-1); caller-2 is still counted
    expect('end' in limiter.tryStart('caller-0')).toBe(true)
    expect(limiter.tryStart('caller-2')).toEqual({ refused: 'caller' })
  })
})
