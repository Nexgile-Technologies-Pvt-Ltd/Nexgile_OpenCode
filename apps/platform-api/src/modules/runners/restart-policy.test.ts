/** PLT-07 step 6: crash restarts (RUNNER_MAX_RESTARTS within 10 minutes, then crash_loop) and the provider error backoff. */
import { describe, expect, test } from 'bun:test'
import { afterCrash, CRASH_WINDOW_MS, providerBackoffSeconds, STOP_FORCE_MS } from './lifecycle.ts'

/** Crashes at these minutes; the decision of each with the 10-minute window, as the reconciler counts them. */
function simulate(crashMinutes: number[], maxRestarts: number): Array<'restart' | 'crash_loop'> {
  const restarts: number[] = []
  const out: Array<'restart' | 'crash_loop'> = []
  for (const m of crashMinutes) {
    const at = m * 60_000
    const inWindow = restarts.filter((r) => r >= at - CRASH_WINDOW_MS).length
    const d = afterCrash(inWindow, maxRestarts)
    out.push(d)
    if (d === 'crash_loop') break
    restarts.push(at)
  }
  return out
}

describe('crash restarts', () => {
  test('the default of 3: three crashes in 10 minutes restart, the fourth ends crash_loop', () => {
    expect(simulate([0, 1, 2, 3], 3)).toEqual(['restart', 'restart', 'restart', 'crash_loop'])
  })

  test('crashes spread over more than 10 minutes keep restarting', () => {
    expect(simulate([0, 4, 8, 12, 16, 20, 24], 3)).toEqual(Array(7).fill('restart'))
  })

  test('the window is exactly 10 minutes: a restart 10 minutes old still counts, one older does not', () => {
    expect(simulate([0, 5, 9, 10], 3)).toEqual(['restart', 'restart', 'restart', 'crash_loop'])
    expect(simulate([0, 5, 9, 10.01], 3)).toEqual(['restart', 'restart', 'restart', 'restart'])
  })

  test('RUNNER_MAX_RESTARTS=0 gives up at the first crash; a larger value allows more', () => {
    expect(afterCrash(0, 0)).toBe('crash_loop')
    expect(simulate([0, 1, 2, 3, 4, 5], 5)).toEqual(['restart', 'restart', 'restart', 'restart', 'restart', 'crash_loop'])
  })
})

describe('provider error backoff', () => {
  test('15 s, 30 s, 60 s, then every 5 minutes', () => {
    expect([1, 2, 3, 4, 5, 50].map(providerBackoffSeconds)).toEqual([15, 30, 60, 300, 300, 300])
  })
  test('a stuck stop is forced after 5 minutes', () => {
    expect(STOP_FORCE_MS).toBe(300_000)
  })
})
