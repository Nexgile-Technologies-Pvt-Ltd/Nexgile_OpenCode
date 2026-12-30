/** The pause of notifications in one browser: how long, for whom, over tabs, reloads, and with a browser that keeps nothing. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { PAUSE_HOURS, PAUSED_KEY, pausedUntil, pauseNotifications, resumeNotifications } from '../paused'

const HOUR = 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 29, 14, 0)
const until = (person: string | null | undefined, now = NOW) => pausedUntil(person, now)
const world = globalThis as { window?: unknown }
const before = Object.getOwnPropertyDescriptor(world, 'window')
let kept: Map<string, string>
let isBlocked = false

beforeEach(() => {
  kept = new Map()
  isBlocked = false
  const page = {
    get localStorage() {
      if (isBlocked) throw new DOMException('blocked', 'SecurityError')
      return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
    },
  }
  Object.defineProperty(world, 'window', { value: page, configurable: true, writable: true })
})
afterEach(() => {
  resumeNotifications()
  if (before) Object.defineProperty(world, 'window', before)
  else delete world.window
})

describe('notifications that are paused in this browser', () => {
  test('from the press for one or four hours, and not a moment longer', () => {
    expect(PAUSE_HOURS).toEqual([1, 4])
    for (const hours of PAUSE_HOURS) {
      expect(pauseNotifications('ada', hours, NOW)).toBe(NOW + hours * HOUR)
      expect(until('ada')).toBe(NOW + hours * HOUR)
      expect(until('ada', NOW + hours * HOUR - 1)).toBe(NOW + hours * HOUR)
      expect(until('ada', NOW + hours * HOUR)).toBeNull()
    }
  })

  test('Resume ends it, a second press begins it again', () => {
    pauseNotifications('ada', 4, NOW)
    resumeNotifications()
    expect(until('ada')).toBeNull()
    pauseNotifications('ada', 1, NOW)
    expect(until('ada')).toBe(NOW + HOUR)
  })

  test('for whoever pressed it: the next person who signs in here is told, and nobody is', () => {
    pauseNotifications('ada', 4, NOW)
    expect(until('ben')).toBeNull()
    expect(until(null)).toBeNull()
    expect(until(undefined)).toBeNull()
  })

  test('a clock that was set back since does not make it last for days', () => {
    pauseNotifications('ada', 4, NOW)
    expect(until('ada', NOW - 1)).toBeNull()
    expect(until('ada', NOW - 40 * 24 * HOUR)).toBeNull()
  })

  test('what another tab wrote holds here, and what is no pause is none', () => {
    kept.set(PAUSED_KEY, JSON.stringify({ until: NOW + HOUR, userId: 'ada' }))
    expect(until('ada')).toBe(NOW + HOUR)
    for (const odd of ['null', '{}', '7', '"x"', '[]', '{"until":"soon","userId":"ada"}', '{"until":1e999,"userId":"ada"}', `{"until":${NOW + HOUR}}`, `{"until":"${NOW + HOUR}","userId":"ada"}`, '{not JSON']) {
      kept.set(PAUSED_KEY, odd)
      expect(until('ada'), odd).toBeNull()
    }
  })

  test('a browser that keeps nothing pauses this page', () => {
    isBlocked = true
    pauseNotifications('ada', 1, NOW)
    expect(until('ada')).toBe(NOW + HOUR)
    expect(until('ben')).toBeNull()
    resumeNotifications()
    expect(until('ada')).toBeNull()
  })
})
