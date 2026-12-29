/** WEB-15 step 7: relative times, day groups and the bell's badge. */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { badgeText, dayKey, dayLabel, relativeTime } from '../format'

const NOW = new Date(2026, 11, 1, 12, 0, 0)

describe('format', () => {
  test('relative times in the language, "now" under a minute; a bad time gives null', () => {
    expect(relativeTime(new Date(NOW.getTime() - 5 * 60_000).toISOString(), NOW, 'en')).toBe('5 minutes ago')
    expect(relativeTime(new Date(NOW.getTime() - 86_400_000).toISOString(), NOW, 'en')).toBe('yesterday')
    expect(relativeTime(new Date(NOW.getTime() - 10_000).toISOString(), NOW, 'en')).toBe('now')
    expect(relativeTime('not a time', NOW, 'en')).toBeNull()
    expect(relativeTime(NOW.toISOString(), NOW, 'xx-invalid-@@')).toBe('now')
  })

  test('day groups: Today, Yesterday, else the date', () => {
    const labels = { today: 'Today', yesterday: 'Yesterday' }
    expect(dayLabel(NOW.toISOString(), NOW, 'en', labels)).toBe('Today')
    expect(dayLabel(new Date(2026, 10, 30, 23, 0).toISOString(), NOW, 'en', labels)).toBe('Yesterday')
    expect(dayLabel(new Date(2026, 10, 20, 9, 0).toISOString(), NOW, 'en', labels)).toBe('Friday, November 20, 2026')
    // the day before had 23 hours: half past midnight after the night in which the clocks went forward
    const script = `import { dayLabel } from ${JSON.stringify(join(import.meta.dir, '..', 'format.ts'))}; console.log(dayLabel('2026-03-29T12:00:00+02:00', new Date('2026-03-30T00:30:00+02:00'), 'en', { today: 'Today', yesterday: 'Yesterday' }))`
    expect(Bun.spawnSync([process.execPath, '-e', script], { env: { ...process.env, TZ: 'Europe/Berlin' } }).stdout.toString().trim()).toBe('Yesterday')
    expect(dayKey(new Date(2026, 10, 20, 9, 0).toISOString())).toBe('2026-11-20')
    expect(dayKey('nope')).toBe('unknown')
  })

  test('the badge: nothing at 0, the count, 99+ above 99', () => {
    expect([badgeText(null), badgeText(0), badgeText(1), badgeText(99), badgeText(100), badgeText(1000)]).toEqual([null, null, '1', '99', '99+', '99+'])
  })
})
