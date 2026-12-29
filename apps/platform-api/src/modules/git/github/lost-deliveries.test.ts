/** QAL-1: which of the webhooks that GitHub could not deliver it is asked for again, and when. */
import { describe, expect, test } from 'bun:test'
import { attemptOf, LOST_AT_ONCE, lostOf, type DeliveryAttempt } from './lost-deliveries.ts'

const NOW = Date.UTC(2026, 11, 29, 12, 0, 0)
const MINUTE = 60_000
let nextId = 1
const attempt = (guid: string, minutesAgo: number, o: Partial<DeliveryAttempt> = {}): DeliveryAttempt => {
  const status = o.status ?? 502
  return { id: String(nextId++), guid, at: NOW - minutesAgo * MINUTE, status, isOk: status >= 200 && status < 400, event: 'push', action: null, installation: '42', ...o }
}
const ok = { status: 202 }
const none = new Set<string>()
const guids = (asked: readonly DeliveryAttempt[]) => asked.map((a) => a.guid)

describe('what is asked for again', () => {
  test('what no attempt brought here, the oldest first; not what arrived, whatever GitHub heard as an answer', () => {
    const list = [attempt('newest', 1, ok), attempt('b', 20), attempt('late answer', 25, { status: 504 }), attempt('a', 30), attempt('sent again', 5, ok), attempt('sent again', 40)]
    const { ask, goesOn } = lostOf(list, new Set(['late answer']), NOW)
    expect(guids(ask)).toEqual(['a', 'b'])
    expect(goesOn).toBe(false)
  })

  test('one entry in both lists counts once, and the last attempt is the one that is sent again', () => {
    const first = attempt('a', 60)
    const second = attempt('a', 20)
    const { ask } = lostOf([attempt('newest', 1, ok), second, first, second, first], none, NOW)
    expect(ask.map((a) => a.id)).toEqual([second.id])
  })

  test('no answer at all has no status, and is lost too; a body that was refused would be refused again; a wrong signature may be put right', () => {
    const list = [attempt('newest', 1, ok), attempt('no answer', 9, { status: 0 }), attempt('no json', 8, { status: 400 }), attempt('too large', 7, { status: 413 }), attempt('signature', 6, { status: 401 })]
    expect(guids(lostOf(list, none, NOW).ask)).toEqual(['no answer', 'signature'])
  })

  test('while the newest failed too, one is asked for, to see whether the way is open; another look follows unless that one has just failed', () => {
    const down = [attempt('c', 1), attempt('b', 2), attempt('a', 3)]
    expect(lostOf(down, none, NOW)).toMatchObject({ goesOn: true })
    expect(guids(lostOf(down, none, NOW).ask)).toEqual(['a'])
    // the one that was asked for failed again: the next turn asks for another one, and nobody hurries
    const again = [attempt('a', 0), ...down]
    expect(guids(lostOf(again, none, NOW).ask)).toEqual(['b'])
    expect(lostOf(again, none, NOW).goesOn).toBe(false)
    // it arrived: the others follow
    const open = [attempt('a', 0, ok), ...down]
    expect(guids(lostOf(open, none, NOW).ask)).toEqual(['b', 'c'])
    // GitHub waited too long for the answer, and it is here
    expect(guids(lostOf(down, new Set(['c']), NOW).ask)).toEqual(['a', 'b'])
  })

  test('one that goes on failing waits longer each time, and is given up', () => {
    const failed = (times: number, minutesAgo: number) => [attempt('newest', 0, ok), ...Array.from({ length: times }, (_, i) => attempt('a', minutesAgo + i * 100))]
    const isAsked = (times: number, minutesAgo: number) => lostOf(failed(times, minutesAgo), none, NOW).ask.length === 1
    expect([isAsked(1, 1), isAsked(2, 14), isAsked(2, 15), isAsked(3, 29), isAsked(3, 30), isAsked(8, 719), isAsked(8, 720), isAsked(9, 720)]).toEqual([true, false, true, false, true, false, true, true])
    expect(isAsked(10, 3000)).toBe(false)
  })

  test('of the events of an installation only the last says how it is now, also when that one arrived', () => {
    const event = (guid: string, minutesAgo: number, action: string, o: Partial<DeliveryAttempt> = {}) => attempt(guid, minutesAgo, { event: 'installation', action, ...o })
    const newest = attempt('newest', 0, ok)
    expect(guids(lostOf([newest, event('back', 10, 'unsuspend'), event('off', 20, 'suspend'), event('other', 30, 'suspend', { installation: '7' })], none, NOW).ask)).toEqual(['other', 'back'])
    expect(guids(lostOf([newest, event('back', 10, 'unsuspend', ok), event('off', 20, 'suspend')], none, NOW).ask)).toEqual([])
  })

  test('so many at once, and the rest a minute later', () => {
    const list = [attempt('newest', 0, ok), ...Array.from({ length: LOST_AT_ONCE + 5 }, (_, i) => attempt(`g${i}`, 500 - i))]
    const { ask, goesOn } = lostOf(list, none, NOW)
    expect(ask.length).toBe(LOST_AT_ONCE)
    expect([ask[0]!.guid, goesOn]).toEqual(['g0', true])
  })

  test('nothing is lost', () => {
    expect(lostOf([], none, NOW)).toEqual({ ask: [], goesOn: false })
    expect(lostOf([attempt('a', 1, ok)], none, NOW)).toEqual({ ask: [], goesOn: false })
  })
})

test('an entry of GitHub’s list, and what is none', () => {
  const entry = { id: 12345678, guid: '0b989ba4-242f-11e5-81e1-c7b6966d2516', delivered_at: '2026-12-29T11:59:00Z', redelivery: false, duration: 0.27, status: 'timed out', status_code: 504, event: 'issues', action: 'opened', installation_id: 123, repository_id: 456, throttled_at: null }
  expect(attemptOf(entry)).toEqual({ id: '12345678', guid: entry.guid, at: NOW - MINUTE, status: 504, isOk: false, event: 'issues', action: 'opened', installation: '123' })
  expect(attemptOf({ ...entry, status: 'OK', status_code: 200, action: null, installation_id: null })).toMatchObject({ isOk: true, action: null, installation: null })
  expect(attemptOf({ ...entry, status_code: undefined })).toMatchObject({ status: 0, isOk: false })
  for (const bad of [null, 'x', {}, { ...entry, id: '1' }, { ...entry, guid: '' }, { ...entry, delivered_at: 'yesterday' }, { ...entry, event: undefined }]) expect(attemptOf(bad)).toBeNull()
})
