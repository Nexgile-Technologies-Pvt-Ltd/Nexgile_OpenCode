import { describe, expect, test } from 'bun:test'
import { fixedWindow } from '../rate-limit-store.ts'

describe('fixedWindow', () => {
  const t = Date.UTC(2026, 10, 29, 12, 34, 56, 789)

  test('1 s windows start on the second', () => {
    expect(fixedWindow(t, 1)).toEqual({ startMs: Date.UTC(2026, 10, 29, 12, 34, 56), resetAtMs: Date.UTC(2026, 10, 29, 12, 34, 57) })
  })

  test('60 s windows start on the minute', () => {
    expect(fixedWindow(t, 60)).toEqual({ startMs: Date.UTC(2026, 10, 29, 12, 34), resetAtMs: Date.UTC(2026, 10, 29, 12, 35) })
  })

  test('3600 s windows start on the hour', () => {
    expect(fixedWindow(t, 3600)).toEqual({ startMs: Date.UTC(2026, 10, 29, 12), resetAtMs: Date.UTC(2026, 10, 29, 13) })
  })

  test('a time exactly on a boundary opens the new window', () => {
    const b = Date.UTC(2026, 10, 29, 12, 35)
    expect(fixedWindow(b, 60).startMs).toBe(b)
    expect(fixedWindow(b - 1, 60).startMs).toBe(b - 60_000)
  })

  test('the window always contains the time and lasts windowSeconds', () => {
    for (const w of [1, 7, 60, 3600]) {
      for (let i = 0; i < 50; i++) {
        const now = t + Math.floor(Math.random() * 10_000_000)
        const { startMs, resetAtMs } = fixedWindow(now, w)
        expect(startMs).toBeLessThanOrEqual(now)
        expect(resetAtMs).toBeGreaterThan(now)
        expect(resetAtMs - startMs).toBe(w * 1000)
      }
    }
  })

  test.each([[0], [-1], [1.5], [Number.NaN]])('window %p is refused', (w) => {
    expect(() => fixedWindow(t, w)).toThrow('windowSeconds')
  })
})
