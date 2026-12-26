/** The time a spec is restored to: a minute of the person's clock, up to its end, and never one that has not come yet. */
import { describe, expect, test } from 'bun:test'
import { localInputValue, restoreTimeOf } from '../SpecRestoreDialog'

const now = new Date(2026, 11, 26, 12, 40, 12)

describe('the time to restore to', () => {
  test('counts to the end of its minute, so the version the history shows at 12:37 is found by 12:37', () => {
    const version = new Date(2026, 11, 26, 12, 37, 41)
    const time = restoreTimeOf(localInputValue(version), now)
    expect(time).toEqual({ at: new Date(2026, 11, 26, 12, 37, 59, 999).toISOString() })
    expect(new Date((time as { at: string }).at).getTime()).toBeGreaterThan(version.getTime())
    // a browser that sends seconds means the same minute
    expect(restoreTimeOf('2026-12-26T12:37:05', now)).toEqual(time)
  })

  test('takes the minute that runs now, and refuses the next one and no time at all', () => {
    expect(restoreTimeOf(localInputValue(now), now)).toEqual({ at: new Date(2026, 11, 26, 12, 40, 59, 999).toISOString() })
    expect(restoreTimeOf('2026-12-26T12:41', now)).toBe('future')
    expect(restoreTimeOf('2027-05-01T10:00', now)).toBe('future')
    expect(restoreTimeOf('', now)).toBe('none')
    expect(restoreTimeOf('2026-02-30T', now)).toBe('none')
  })
})
