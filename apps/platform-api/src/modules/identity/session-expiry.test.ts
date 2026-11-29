/** PLT-03 step 7: when a session ends (fake clock: plain numbers). */
import { describe, expect, test } from 'bun:test'
import { effectiveExpiry, newSessionLimits, nextIdleExpiry, SESSION_TOUCH_INTERVAL_MS, sessionState, shouldTouch, type SessionTimes } from './session-expiry.ts'

const DAY = 86_400_000
const T0 = Date.UTC(2026, 10, 1, 9)
const limits = { sessionIdleDays: 7, sessionMaxDays: 30 }

function session(overrides: Partial<SessionTimes> = {}): SessionTimes {
  const { idleExpiresAt, absoluteExpiresAt } = newSessionLimits(limits, T0)
  return { revokedAt: null, lastSeenAt: new Date(T0), idleExpiresAt, absoluteExpiresAt, userDisabledAt: null, userDeletedAt: null, ...overrides }
}

describe('new sessions', () => {
  test('idle limit 7 days and absolute limit 30 days after sign-in', () => {
    const l = newSessionLimits(limits, T0)
    expect(l.idleExpiresAt.getTime()).toBe(T0 + 7 * DAY)
    expect(l.absoluteExpiresAt.getTime()).toBe(T0 + 30 * DAY)
  })

  test('the idle limit never passes the absolute one (idle days equal to max days)', () => {
    const l = newSessionLimits({ sessionIdleDays: 30, sessionMaxDays: 30 }, T0)
    expect(l.idleExpiresAt.getTime()).toBe(l.absoluteExpiresAt.getTime())
  })
})

describe('sessionState', () => {
  test('active until the idle limit; idle_expired at and after it', () => {
    const s = session()
    expect(sessionState(s, T0)).toBe('active')
    expect(sessionState(s, T0 + 7 * DAY - 1)).toBe('active')
    expect(sessionState(s, T0 + 7 * DAY)).toBe('idle_expired')
  })

  test('a session used every hour still ends at the absolute limit', () => {
    let s = session()
    let now = T0
    while (now < T0 + 30 * DAY - 3_600_000) {
      now += 3_600_000
      expect(sessionState(s, now)).toBe('active')
      if (shouldTouch(s.lastSeenAt, now)) s = { ...s, lastSeenAt: new Date(now), idleExpiresAt: nextIdleExpiry(limits, s.absoluteExpiresAt, now) }
    }
    expect(s.idleExpiresAt.getTime()).toBe(s.absoluteExpiresAt.getTime())
    expect(sessionState(s, T0 + 30 * DAY)).toBe('expired')
    expect(sessionState(s, T0 + 30 * DAY + 1)).toBe('expired')
  })

  test('revoked and disabled or deleted people win over every time limit', () => {
    expect(sessionState(session({ revokedAt: new Date(T0) }), T0)).toBe('revoked')
    expect(sessionState(session({ userDisabledAt: new Date(T0) }), T0)).toBe('user_disabled')
    expect(sessionState(session({ userDeletedAt: new Date(T0) }), T0)).toBe('user_disabled')
    expect(sessionState(session({ revokedAt: new Date(T0), userDisabledAt: new Date(T0) }), T0 + 40 * DAY)).toBe('revoked')
  })
})

describe('touching', () => {
  test('at most once every 5 minutes', () => {
    expect(SESSION_TOUCH_INTERVAL_MS).toBe(300_000)
    expect(shouldTouch(new Date(T0), T0)).toBe(false)
    expect(shouldTouch(new Date(T0), T0 + 299_999)).toBe(false)
    expect(shouldTouch(new Date(T0), T0 + 300_000)).toBe(true)
  })

  test('moves the idle limit forward, never past the absolute limit', () => {
    const abs = new Date(T0 + 30 * DAY)
    expect(nextIdleExpiry(limits, abs, T0 + DAY).getTime()).toBe(T0 + 8 * DAY)
    expect(nextIdleExpiry(limits, abs, T0 + 25 * DAY).getTime()).toBe(abs.getTime())
  })

  test('effectiveExpiry is the earlier of the two limits', () => {
    expect(effectiveExpiry({ idleExpiresAt: new Date(T0 + DAY), absoluteExpiresAt: new Date(T0 + 2 * DAY) }).getTime()).toBe(T0 + DAY)
    expect(effectiveExpiry({ idleExpiresAt: new Date(T0 + 3 * DAY), absoluteExpiresAt: new Date(T0 + 2 * DAY) }).getTime()).toBe(T0 + 2 * DAY)
  })
})
