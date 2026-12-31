/** What Instantly's functions work out without a call. What they do to an account is tried in packages/agent-runtime, against its made-up copy. */
import { expect, test } from 'bun:test'
import { INSTANTLY_ZONES } from '../../../../../infra/dev/fake-apps/instantly.ts'
import { zoneFor } from '../instantly.ts'

test('every zone of the world is either one whose clocks show the same for two years, or a clear no', () => {
  const now = new Date('2027-03-31T09:00:00Z')
  // every second day at two in the afternoon, so also the one day between two places that change their clocks one after the other
  const seen = new Map<string, string>()
  const clocks = (zone: string): string => {
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit' })
    const all = seen.get(zone) ?? Array.from({ length: 728 / 2 }, (_, day) => clock.format(Date.UTC(2027, 2, 31 + day * 2, 14))).join()
    seen.set(zone, all)
    return all
  }
  const wrong: string[] = []
  let none = 0
  for (const zone of Intl.supportedValuesOf('timeZone')) {
    let found: string
    try { found = zoneFor(zone, now) } catch (error) { expect((error as Error).message).toMatch(/Instantly has no time zone/); none++; continue }
    if (!INSTANTLY_ZONES.includes(found) || clocks(found) !== clocks(zone)) wrong.push(`${zone} → ${found}`)
  }
  expect(wrong).toEqual([])
  expect(none).toBeLessThan(40)
  // a name that Instantly has stays what it is, however many others have the same time
  expect(['Europe/Sarajevo', 'europe/helsinki', ' Asia/Kolkata '].map((zone) => zoneFor(zone, now))).toEqual(['Europe/Sarajevo', 'Europe/Helsinki', 'Asia/Kolkata'])
  expect(['Europe/Berlin', 'Europe/London', 'America/New_York'].map((zone) => zoneFor(zone, now))).toEqual(['Arctic/Longyearbyen', 'Europe/Isle_of_Man', 'America/Detroit'])
}, 30_000)
