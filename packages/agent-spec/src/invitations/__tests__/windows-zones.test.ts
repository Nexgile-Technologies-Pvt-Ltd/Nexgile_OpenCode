import { describe, expect, test } from 'bun:test'
import { clockAt } from '../../expr/index.ts'
import { placeOf, windowsOf } from '../windows-zones.ts'

const [SUMMER, YEAR] = [Date.parse('2027-07-01T00:00:00Z'), Date.parse('2027-01-01T00:00:00Z')]
const HOUR = 3_600_000

describe('the names that Exchange has for a clock', () => {
  test('a place has the name of Windows that its own list says', () => {
    for (const [place, windows] of [['Europe/Berlin', 'W. Europe Standard Time'], ['America/New_York', 'Eastern Standard Time'], ['America/Chicago', 'Central Standard Time'], ['Europe/London', 'GMT Standard Time'], ['Asia/Tokyo', 'Tokyo Standard Time'], ['Etc/UTC', 'UTC']]) expect([place, windowsOf(place!, SUMMER)]).toEqual([place, windows])
  })
  test('another place has the name of one with the same clock, on its own continent when there is one', () => {
    for (const [place, windows] of [['Europe/Vienna', 'W. Europe Standard Time'], ['Asia/Kolkata', 'India Standard Time'], ['UTC', 'UTC'], ['America/Toronto', 'Eastern Standard Time']]) expect([place, windowsOf(place!, SUMMER)]).toEqual([place, windows])
  })
  test('whatever name a place gets shows the same time there, all the year', () => {
    const wrong: string[] = []
    let without = 0
    for (const place of Intl.supportedValuesOf('timeZone')) {
      const windows = windowsOf(place, SUMMER)
      if (windows === null) without++
      else {
        const other = placeOf(windows)!
        // every five days, at another hour of the day each time
        for (let at = YEAR; at < YEAR + 365 * 24 * HOUR; at += 125 * HOUR) {
          const [own, theirs] = [place, other].map((zone) => clockAt(BigInt(at) * 1_000_000n, zone))
          if (own!.day !== theirs!.day || own!.time !== theirs!.time) wrong.push(`${place} is not ${windows} on ${new Date(at).toISOString()}`)
        }
      }
    }
    expect(wrong).toEqual([])
    // a few places have a clock of their own, such as Antarctica/Troll
    expect(without).toBeLessThan(12)
  }, 60_000)
  test('a name of Windows or of a place says the place, however it is written, and a name that a person made up says none', () => {
    for (const [name, place] of [['W. Europe Standard Time', 'Europe/Berlin'], [' eastern standard time', 'America/New_York'], ['Europe/Berlin', 'Europe/Berlin'], ['UTC', 'Etc/UTC']]) expect(placeOf(name)).toBe(place!)
    for (const name of ['Customized Time Zone', 'tzone://Microsoft/Custom', '', null, undefined, 5]) expect(placeOf(name)).toBeNull()
  })
})
