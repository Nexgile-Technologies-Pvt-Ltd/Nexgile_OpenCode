/** A page names the time zone of its area only to somebody whose own clock shows something else, in winter or in summer. */
import { expect, test } from 'bun:test'
import { isSameClock } from '../AreaClock.tsx'

const [WINTER, SUMMER] = [Date.parse('2026-12-29T15:00:00Z'), Date.parse('2027-07-01T15:00:00Z')]

test('two names of the same clock are one clock, and two that differ for half a year are not', () => {
  for (const at of [WINTER, SUMMER]) {
    expect(isSameClock(at, 'Europe/Berlin', 'Europe/Paris')).toBe(true)
    expect(isSameClock(at, 'Europe/Berlin', 'America/Los_Angeles')).toBe(false)
    // the same in winter alone: Lagos has no summer time
    expect(isSameClock(at, 'Europe/Berlin', 'Africa/Lagos')).toBe(false)
    // half an hour, and a whole day at the same time of it
    expect(isSameClock(at, 'Asia/Kolkata', 'Asia/Karachi')).toBe(false)
    expect(isSameClock(at, 'Pacific/Kiritimati', 'Pacific/Honolulu')).toBe(false)
  }
})
