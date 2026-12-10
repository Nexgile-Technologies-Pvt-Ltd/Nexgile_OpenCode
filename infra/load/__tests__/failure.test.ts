import { describe, expect, test } from 'bun:test'
import { afterClose, dropsBetween, Tab } from '../driver/tab.ts'
import { apiRecoveryMs, planL8, slowestReconnect, type Request } from '../scenarios/L8-failure.ts'

describe('L8 plan', () => {
  test('L1\'s rate and 80% of L2\'s tabs, so each workspace owner still has room', () => {
    expect(planL8(1)).toMatchObject({ ratePerSecond: 200, runners: 100, tabPeople: 200, tabs: 1600, threads: 100 })
    expect(planL8(0.05)).toMatchObject({ ratePerSecond: 10, runners: 5, tabPeople: 10, tabs: 80, threads: 5 })
    const p = planL8(1)
    expect(p.tabs / p.runners).toBeLessThanOrEqual(20 - 2)
  })
})

describe('API recovery', () => {
  const r = (start: number, end: number, failed: boolean): Request => ({ start, end, failed })
  test('from the kill to the end of the last failed request', () => {
    expect(apiRecoveryMs([r(0, 5, false), r(1_000, 1_200, true), r(4_000, 6_500, true), r(7_000, 7_010, false)], 1_000, 30_000)).toBe(5_500)
  })
  test('0 when nothing failed; failures well before the kill do not count', () => {
    expect(apiRecoveryMs([r(1_000, 1_010, false)], 1_000, 30_000)).toBe(0)
    expect(apiRecoveryMs([r(-5_000, -4_000, true)], 1_000, 30_000)).toBe(0)
  })
  test('null when failures go on into the last 10 s: not recovered', () => {
    expect(apiRecoveryMs([r(25_000, 25_100, true)], 1_000, 30_000)).toBeNull()
  })
})

describe('tabs', () => {
  test('reopen at once after 4103, after the retry for 4101 and an abnormal close, never after a protocol violation or a session end', () => {
    expect(afterClose({ code: 4103, reason: '' })).toBe('now')
    expect(afterClose({ code: 4101, reason: '' })).toBe('retry')
    expect(afterClose({ code: 1006, reason: '' })).toBe('retry')
    expect(afterClose({ code: 4102, reason: 'workspace_starting' })).toBe('retry')
    expect(afterClose({ code: 4104, reason: '' })).toBe('stop')
    expect(afterClose({ code: 4106, reason: '' })).toBe('stop')
  })

  test('the slowest reconnect of the drops in a window, null when one never came back', () => {
    const tab = new Tab({ base: 'http://x', orgId: 'o', workspaceId: 'w', cookie: '', label: 't' })
    tab.drops.push({ at: 100, close: '1006', back: 2_100, attempts: 2 }, { at: 5_000, close: '4103 runner_disconnected', back: 5_300, attempts: 1 }, { at: 9_000, close: '1006', back: null, attempts: 9 })
    expect(dropsBetween([tab], 0, 6_000).map((d) => d.ms)).toEqual([2_000, 300])
    expect(slowestReconnect(dropsBetween([tab], 0, 6_000))).toBe(2_000)
    expect(slowestReconnect(dropsBetween([tab], 0, 10_000))).toBeNull()
    expect(slowestReconnect([])).toBe(0)
  })
})
