/** Limits, periods and plan files (PLT-11 steps 7 and 11). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadConfig, TEST_DUMMY_DATABASE_URL, TEST_MASTER_KEY, ConfigError } from '../../../config.ts'
import { billingFeatureOf, dailyPeriod, effectiveLimits, LIMIT_KEYS, monthlyPeriod, parseOverride, PlansFile, previousPeriod } from '../limits.ts'

const DEFAULTS = { membersMax: 50, workspacesMax: 20, runningMax: 3, storageBytesMax: 10_737_418_240 }
const d = (s: string) => new Date(s)

describe('effective limits', () => {
  test('the plan, then the deployment settings for default, then overrides; null is no limit', () => {
    const plan = { 'workspaces.max': 3, 'runner.seconds.monthly': 360_000, 'runner.resource_classes': ['small', 'medium'] }
    const team = effectiveLimits('team-test', plan, { 'workspaces.max': 5 }, DEFAULTS)
    expect(team['workspaces.max']).toBe(5)
    expect(team['runner.seconds.monthly']).toBe(360_000)
    expect(team['runner.resource_classes']).toEqual(['small', 'medium'])
    expect(team['members.max']).toBeNull()
    expect(team['quota.grace_percent']).toBe(10)
    const def = effectiveLimits('default', { 'workspaces.max': 20 }, {}, { ...DEFAULTS, workspacesMax: 100 })
    expect([def['workspaces.max'], def['members.max'], def['runners.running.max'], def['storage.bytes.max']]).toEqual([100, 50, 3, 10_737_418_240])
    expect(effectiveLimits('default', {}, { 'workspaces.max': null }, DEFAULTS)['workspaces.max']).toBeNull()
    expect(effectiveLimits('default', {}, { 'workspaces.max': 1 }, DEFAULTS)['workspaces.max']).toBe(1)
    // a broken stored value is ignored, not trusted
    expect(effectiveLimits('x', { 'workspaces.max': 'lots' }, {}, DEFAULTS)['workspaces.max']).toBeNull()
  })

  test('a release that was taken back: a limit and a size that only the later one knows are left out, and every other limit still holds', () => {
    const plan = { 'members.max': 5, 'ai.cost_estimate_microusd.monthly': 1_000_000, 'runner.resource_classes': ['small', 'quantum'], 'rockets.max': 3 }
    const limits = effectiveLimits('team-test', plan, { 'workspaces.max': 2, 'rockets.max': 1, 'guests.max': { people: 4 } }, DEFAULTS)
    expect(limits).toMatchObject({ 'members.max': 5, 'ai.cost_estimate_microusd.monthly': 1_000_000, 'workspaces.max': 2, 'guests.max': null, 'quota.grace_percent': 10 })
    expect(limits['runner.resource_classes']).toEqual(['small'])
    expect(limits).not.toHaveProperty('rockets.max')
    // Only sizes that this release does not know: none of its own is in the plan
    expect(effectiveLimits('team-test', { 'runner.resource_classes': ['quantum'] }, {}, DEFAULTS)['runner.resource_classes']).toEqual([])
    for (const nothing of [null, undefined, 'x', []]) expect(effectiveLimits('team-test', nothing, nothing, DEFAULTS)['members.max']).toBeNull()
  })

  test('a price keeps what this release knows of it', () => {
    const price = { priceRef: 'price_1', displayPrice: { amountMinor: 900, currency: 'EUR', interval: 'month' as const } }
    expect(billingFeatureOf({ billing: { ...price, displayPrice: { ...price.displayPrice, perSeat: true }, meteredMeters: ['runner.seconds', 'rockets'], trialDays: 14 } })).toEqual({ ...price, meteredMeters: ['runner.seconds'] })
    expect(billingFeatureOf({ billing: { ...price, meteredMeters: ['rockets'] } })).toEqual(price)
    for (const nothing of [{}, { billing: null }, { billing: {} }, null]) expect(billingFeatureOf(nothing)).toBeNull()
  })

  test('--override values are JSON and checked per key', () => {
    expect(parseOverride('workspaces.max=5')).toEqual({ key: 'workspaces.max', value: 5 })
    expect(parseOverride('workspaces.max=null')).toEqual({ key: 'workspaces.max', value: null })
    expect(parseOverride('runner.resource_classes=["small"]')).toEqual({ key: 'runner.resource_classes', value: ['small'] })
    expect(parseOverride('workspaces.max=abc')).toMatchObject({ problem: expect.stringContaining('not JSON') })
    expect(parseOverride('workspaces.max="5"')).toMatchObject({ problem: expect.stringContaining('not valid') })
    expect(parseOverride('runner.resource_classes=["xlarge"]')).toMatchObject({ problem: expect.stringContaining('not valid') })
    expect(parseOverride('unknown.key=1')).toEqual({ problem: 'unknown limit key "unknown.key"' })
    expect(parseOverride('noequals')).toMatchObject({ problem: expect.stringContaining('key=value') })
  })
})

describe('periods', () => {
  test('anchor 1: 23:59:59 on the last day is in that month, midnight is in the next; previous; resets at 00:00 UTC', () => {
    expect(monthlyPeriod(d('2026-10-31T23:59:59Z'), 1)).toEqual({ start: d('2026-10-01T00:00:00Z'), end: d('2026-11-01T00:00:00Z') })
    expect(monthlyPeriod(d('2026-11-01T00:00:00Z'), 1)).toEqual({ start: d('2026-11-01T00:00:00Z'), end: d('2026-12-01T00:00:00Z') })
    expect(previousPeriod(monthlyPeriod(d('2026-11-15T10:00:00Z'), 1))).toEqual({ start: d('2026-10-01T00:00:00Z'), end: d('2026-11-01T00:00:00Z') })
    expect(monthlyPeriod(d('2026-12-31T12:00:00Z'), 1).end).toEqual(d('2027-01-01T00:00:00Z'))
  })

  test('anchors 15 and 28, across February and a leap year', () => {
    expect(monthlyPeriod(d('2026-11-14T23:59:59Z'), 15)).toEqual({ start: d('2026-10-15T00:00:00Z'), end: d('2026-11-15T00:00:00Z') })
    expect(monthlyPeriod(d('2026-11-15T00:00:00Z'), 15).start).toEqual(d('2026-11-15T00:00:00Z'))
    expect(monthlyPeriod(d('2028-02-29T12:00:00Z'), 28)).toEqual({ start: d('2028-02-28T00:00:00Z'), end: d('2028-03-28T00:00:00Z') })
    expect(monthlyPeriod(d('2027-02-27T12:00:00Z'), 28)).toEqual({ start: d('2027-01-28T00:00:00Z'), end: d('2027-02-28T00:00:00Z') })
    expect(() => monthlyPeriod(d('2026-11-01T00:00:00Z'), 29)).toThrow(RangeError)
    expect(() => monthlyPeriod(d('2026-11-01T00:00:00Z'), 0)).toThrow(RangeError)
  })

  test('daily limits reset at 00:00 UTC', () => {
    expect(dailyPeriod(d('2026-11-30T23:59:59Z'))).toEqual({ start: d('2026-11-30T00:00:00Z'), end: d('2026-12-01T00:00:00Z') })
  })
})

describe('plans files', () => {
  test('the committed dev-plans.json is valid and holds team-test, and sso-test (PLT-18) with its limits and features.sso', () => {
    const file = PlansFile.parse(JSON.parse(readFileSync(resolve(import.meta.dir, '../../../../test/fixtures/plans/dev-plans.json'), 'utf8')))
    const team = file.find((p) => p.id === 'team-test')!
    expect(team.limits).toMatchObject({ 'members.max': 10, 'workspaces.max': 3, 'runners.running.max': 2, 'runner.resource_classes': ['small', 'medium'], 'runner.seconds.monthly': 360000 })
    const sso = file.find((p) => p.id === 'sso-test')!
    expect([sso.limits, sso.features]).toEqual([team.limits, { sso: true }])
  })

  test('refused: unknown limit keys, bad ids, duplicates, a string for a number, an unknown class, a non-boolean feature', () => {
    const ok = { id: 'p1', name: 'P', limits: {}, features: {} }
    for (const bad of [
      [{ ...ok, limits: { 'nope.max': 1 } }],
      [{ ...ok, id: 'Team_Test' }],
      [{ ...ok, id: 'x'.repeat(41) }],
      [{ ...ok, id: '../x' }],
      [ok, ok],
      [{ ...ok, limits: { 'workspaces.max': '5' } }],
      [{ ...ok, limits: { 'runner.resource_classes': ['xlarge'] } }],
      [{ ...ok, features: { sso: 'yes' } }],
      [],
    ]) {
      expect(PlansFile.safeParse(bad).success).toBe(false)
    }
    expect(PlansFile.safeParse([ok]).success).toBe(true)
    expect(LIMIT_KEYS).toContain('api_tokens.service.max')
  })
})

describe('PLATFORM_QUOTA_STOPS', () => {
  const base = { NEXGILE_ENV: 'test', DATABASE_URL: TEST_DUMMY_DATABASE_URL, PLATFORM_MASTER_KEY: TEST_MASTER_KEY }
  test('on by default; off; anything else stops startup naming the variable', () => {
    expect(loadConfig(base).usage.quotaStops).toBe(true)
    expect(loadConfig({ ...base, PLATFORM_QUOTA_STOPS: 'off' }).usage.quotaStops).toBe(false)
    let problems: readonly string[] = []
    try {
      loadConfig({ ...base, PLATFORM_QUOTA_STOPS: 'maybe' })
    } catch (e) {
      problems = (e as ConfigError).problems
    }
    expect(problems.join('\n')).toContain('PLATFORM_QUOTA_STOPS')
  })
})
