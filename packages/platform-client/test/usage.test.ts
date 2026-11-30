/**
 * The usage query schemas (PLT-11): a day range of 1 to 400 days, both ends included, checked with the other fields.
 */
import { describe, expect, test } from 'bun:test'
import { USAGE_ROUTES } from '../src/schemas/usage.ts'

const daily = USAGE_ROUTES['usage.daily'].query
const exportQuery = USAGE_ROUTES['usage.export'].query

describe('usage day ranges (PLT-11)', () => {
  test('400 days, both ends included, pass; 401 do not', () => {
    expect(daily.safeParse({ meter: 'runner.seconds', from: '2025-11-01', to: '2026-12-05' }).success).toBe(true)
    expect(daily.safeParse({ meter: 'runner.seconds', from: '2025-11-01', to: '2026-12-06' }).success).toBe(false)
    expect(exportQuery.safeParse({ from: '2025-11-01', to: '2026-12-05' }).success).toBe(true)
    expect(exportQuery.safeParse({ from: '2025-11-01', to: '2026-12-06' }).success).toBe(false)
  })

  test('to before from is refused, the same day passes', () => {
    expect(daily.safeParse({ meter: 'members', from: '2026-11-30', to: '2026-11-29' }).success).toBe(false)
    expect(daily.safeParse({ meter: 'members', from: '2026-11-30', to: '2026-11-30' }).success).toBe(true)
    expect(exportQuery.safeParse({ from: '2026-11-30', to: '2026-11-29' }).success).toBe(false)
  })

  test('the range checks run alongside the other fields; unknown fields, bad days and datetimes are refused', () => {
    const r = daily.safeParse({ meter: 'runner.seconds', groupBy: 'workspace', from: '2026-11-30', to: '2026-11-01' })
    expect(r.success).toBe(false)
    expect(r.error?.issues.map((i) => i.path.join('.'))).toEqual(['to'])
    for (const bad of [
      { meter: 'runner.seconds', from: '2026-11-01', to: '2026-11-02', x: 1 },
      { meter: 'runner.seconds', from: '2026-13-01', to: '2026-13-02' },
      { meter: 'runner.seconds', from: '2026-11-01T00:00:00Z', to: '2026-11-02' },
      { meter: "runner.seconds' or 1=1", from: '2026-11-01', to: '2026-11-02' },
      { meter: 'runner.seconds', groupBy: '__proto__', from: '2026-11-01', to: '2026-11-02' },
      { meter: 'runner.seconds', from: '2026-11-01' },
    ])
      expect([bad, daily.safeParse(bad).success]).toEqual([bad, false])
    expect(exportQuery.safeParse({ from: '2026-11-01', to: '2026-11-02', meter: 'members' }).success).toBe(false)
  })
})
