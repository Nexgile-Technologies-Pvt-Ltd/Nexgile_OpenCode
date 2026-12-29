/** WEB-04 step 2: "last active" as relative time in the person's language. */
import { describe, expect, test } from 'bun:test'
import { relativeTime } from '../relative-time'

const NOW = Date.parse('2026-11-30T12:00:00.000Z')
const ago = (ms: number) => new Date(NOW - ms).toISOString()

describe('relativeTime', () => {
  test('English, each unit', () => {
    expect(relativeTime(ago(10_000), NOW, 'en')).toBe('now')
    expect(relativeTime(ago(5 * 60_000), NOW, 'en')).toBe('5 minutes ago')
    expect(relativeTime(ago(60_000), NOW, 'en')).toBe('1 minute ago')
    expect(relativeTime(ago(59_600), NOW, 'en')).toBe('1 minute ago')
    expect(relativeTime(ago(50_000), NOW, 'en')).toBe('1 minute ago')
    expect(relativeTime(ago(3 * 3600_000), NOW, 'en')).toBe('3 hours ago')
    expect(relativeTime(ago(24 * 3600_000), NOW, 'en')).toBe('yesterday')
    expect(relativeTime(ago(3 * 24 * 3600_000), NOW, 'en')).toBe('3 days ago')
    expect(relativeTime(ago(14 * 24 * 3600_000), NOW, 'en')).toBe('2 weeks ago')
    expect(relativeTime(ago(60 * 24 * 3600_000), NOW, 'en')).toBe('2 months ago')
    expect(relativeTime(ago(400 * 24 * 3600_000), NOW, 'en')).toBe('1 year ago')
  })

  test('a time ahead of this clock reads now', () => {
    expect(relativeTime(new Date(NOW + 3600_000).toISOString(), NOW, 'en')).toBe('now')
  })

  test("in the person's language, and English for a language tag Intl refuses", () => {
    expect(relativeTime(ago(5 * 60_000), NOW, 'de')).toBe('vor 5 Minuten')
    expect(relativeTime(ago(5 * 60_000), NOW, 'not a tag!')).toBe('5 minutes ago')
  })

  test('an unreadable time is null', () => {
    expect(relativeTime('yesterday-ish', NOW, 'en')).toBeNull()
    expect(relativeTime('', NOW, 'en')).toBeNull()
  })
})
