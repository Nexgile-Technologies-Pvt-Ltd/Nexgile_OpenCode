import { describe, expect, test } from 'bun:test'
import { DOOR_REQUESTS_PER_MINUTE, DoorLimit } from '../door-limit.ts'

/** A clock that a test sets by hand. */
function clockAt(start: string): { now(): Date; to(time: string): void } {
  let at = new Date(start)
  return { now: () => new Date(at), to: (time) => void (at = new Date(time)) }
}

describe('the most requests of one access key through the open door in a minute', () => {
  test('so many requests go on, the next ones are sent back with the seconds that are left of the minute, and they do not count', () => {
    const clock = clockAt('2027-03-01T10:00:10.000Z')
    const limit = new DoorLimit(clock)
    expect([1, 2, 3].map(() => limit.take('key-1', 3))).toEqual([null, null, null])
    expect(limit.take('key-1', 3)).toEqual({ seconds: 50, first: true })
    clock.to('2027-03-01T10:00:40.500Z')
    // a part of a second counts as a whole one: who comes again after so many seconds is in the next minute
    expect(limit.take('key-1', 3)).toEqual({ seconds: 20, first: false })
    for (let n = 0; n < 1000; n += 1) limit.take('key-1', 3)
    clock.to('2027-03-01T10:01:00.000Z')
    expect([1, 2, 3, 4].map(() => limit.take('key-1', 3))).toEqual([null, null, null, { seconds: 60, first: true }])
  })

  test('at the last moment of a minute the answer is one second and never none', () => {
    const clock = clockAt('2027-03-01T10:00:59.999Z')
    const limit = new DoorLimit(clock)
    expect([limit.take('key-1', 1), limit.take('key-1', 1)]).toEqual([null, { seconds: 1, first: true }])
    clock.to('2027-03-01T10:00:59.000Z')
    expect(limit.take('key-1', 1)).toEqual({ seconds: 1, first: false })
    clock.to('2027-03-01T10:00:58.999Z')
    expect(limit.take('key-1', 1)).toEqual({ seconds: 2, first: false })
  })

  test('each key has its own count, also the second key of the same agent', () => {
    const limit = new DoorLimit(clockAt('2027-03-01T10:00:00.000Z'))
    expect([limit.take('key-1', 1), limit.take('key-1', 1)?.first, limit.take('key-2', 1), limit.take('key-2', 1)?.first, limit.take('key-1', 1)?.first]).toEqual([null, true, null, true, false])
  })

  test('the first request that is sent back is marked once for each key and minute, so the log gets one line and not a thousand', () => {
    const clock = clockAt('2027-03-01T10:00:00.000Z')
    const limit = new DoorLimit(clock)
    const firsts = (): number => Array.from({ length: 500 }, () => limit.take('key-1', 2)).filter((full) => full?.first).length
    expect(firsts()).toBe(1)
    expect(firsts()).toBe(0)
    clock.to('2027-03-01T10:01:30.000Z')
    expect(firsts()).toBe(1)
  })

  test('the most of an area can differ from call to call: a smaller one holds from the next request on', () => {
    const limit = new DoorLimit(clockAt('2027-03-01T10:00:00.000Z'))
    expect([limit.take('key-1', 5), limit.take('key-1', 5), limit.take('key-1', 2)?.seconds, limit.take('key-1', 5)]).toEqual([null, null, 60, null])
    // what was sent back did not count: after ten of them the key still has the two that are left of five
    for (let n = 0; n < 10; n += 1) expect(limit.take('key-1', 3)?.seconds).toBe(60)
    expect([limit.take('key-1', 5), limit.take('key-1', 5), limit.take('key-1', 5)?.seconds]).toEqual([null, null, 60])
  })

  test('a clock that is set back begins a count of its own and sends nobody away for longer than a minute', () => {
    const clock = clockAt('2027-03-01T10:05:00.000Z')
    const limit = new DoorLimit(clock)
    expect([limit.take('key-1', 1), limit.take('key-1', 1)?.seconds]).toEqual([null, 60])
    clock.to('2027-03-01T09:00:30.000Z')
    expect([limit.take('key-1', 1), limit.take('key-1', 1)]).toEqual([null, { seconds: 30, first: true }])
  })

  test('the memory holds the keys of this minute alone', () => {
    const clock = clockAt('2027-03-01T10:00:00.000Z')
    const limit = new DoorLimit(clock)
    for (let n = 0; n < 5000; n += 1) limit.take(`key-${n}`, 1)
    const counts = (limit as unknown as { counts: Map<string, unknown> }).counts
    expect(counts.size).toBe(5000)
    clock.to('2027-03-01T10:01:00.000Z')
    limit.take('key-1', 1)
    expect(counts.size).toBe(1)
  })

  test('without a setting a key has five requests in a second for a whole minute', () => {
    expect(DOOR_REQUESTS_PER_MINUTE).toBe(300)
  })
})
