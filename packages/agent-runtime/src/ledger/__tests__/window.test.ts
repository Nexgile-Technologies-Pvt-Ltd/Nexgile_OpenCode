import { describe, expect, test } from 'bun:test'
import { dayAfter, dayOf, endOfDay, hourOfDay, isTimeZone, type LimitWindow, momentOf, sameClockBefore, windowOf } from '../window.ts'

const at = (iso: string) => new Date(iso)
const key = (per: LimitWindow, iso: string, zone: string) => windowOf(per, at(iso), zone, null).key
const span = (per: LimitWindow, iso: string, zone: string) => {
  const w = windowOf(per, at(iso), zone, null)
  return [w.key, w.start!.toISOString(), w.end!.toISOString()]
}

test('a moment as people of the area read it', () => {
  expect(momentOf(at('2027-03-28T00:59:59.999Z'), 'Europe/Berlin')).toBe('2027-03-28 at 01:59 (Europe/Berlin)')
  expect(momentOf(at('2027-03-28T01:00:00Z'), 'Europe/Berlin')).toBe('2027-03-28 at 03:00 (Europe/Berlin)')
  expect([momentOf(at('2027-12-31T18:15:00Z'), 'Asia/Kathmandu'), momentOf(at('2027-01-01T00:00:00Z'), 'America/New_York')]).toEqual(['2028-01-01 at 00:00 (Asia/Kathmandu)', '2026-12-31 at 19:00 (America/New_York)'])
})

test('the end of a day of the calendar is the first moment of the next one, however long the day is', () => {
  const end = (day: string, timeZone: string) => endOfDay(day, timeZone).toISOString()
  expect(end('2027-01-18', 'Europe/Berlin')).toBe('2027-01-18T23:00:00.000Z')
  // the clock goes forward and back in the night of these days, and at the end of a year, a month and a leap day
  expect([end('2027-03-28', 'Europe/Berlin'), end('2027-10-31', 'Europe/Berlin')]).toEqual(['2027-03-28T22:00:00.000Z', '2027-10-31T23:00:00.000Z'])
  expect([end('2027-12-31', 'Pacific/Auckland'), end('2028-02-28', 'UTC'), end('2028-02-29', 'America/Los_Angeles')]).toEqual(['2027-12-31T11:00:00.000Z', '2028-02-29T00:00:00.000Z', '2028-03-01T08:00:00.000Z'])
  // a day without a midnight: the next one begins at one
  expect(end('2027-04-24', 'Africa/Cairo')).toBe(new Date(Date.parse('2027-04-24T22:00:00Z')).toISOString())
  expect([dayAfter('2027-12-31', 1), dayAfter('2028-02-28', 1), dayAfter('2027-01-04', 14), dayAfter('2027-03-01', -1)]).toEqual(['2028-01-01', '2028-02-29', '2027-01-18', '2027-02-28'])
  for (const timeZone of ['Europe/Berlin', 'America/St_Johns', 'Asia/Kathmandu', 'Pacific/Apia', 'America/Santiago']) { // gitleaks:allow: a test value, not a secret (OPS-05)
    for (let day = '2027-01-01'; day < '2028-01-02'; day = dayAfter(day, 1)) {
      const at = endOfDay(day, timeZone)
      expect([dayOf(new Date(at.getTime() - 1), timeZone), dayOf(at, timeZone)]).toEqual([day, dayAfter(day, 1)])
    }
  }
})

describe('the windows of a limit', () => {
  test('a day begins and ends at midnight in the time zone of the area', () => {
    expect(key('day', '2027-01-04T22:59:59.999Z', 'Europe/Berlin')).toBe('day:2027-01-04')
    expect(key('day', '2027-01-04T23:00:00.000Z', 'Europe/Berlin')).toBe('day:2027-01-05')
    expect(key('day', '2027-01-04T23:00:00.000Z', 'UTC')).toBe('day:2027-01-04')
    expect(key('day', '2027-01-04T18:29:59Z', 'Asia/Kolkata')).toBe('day:2027-01-04')
    expect(key('day', '2027-01-04T18:30:00Z', 'Asia/Kolkata')).toBe('day:2027-01-05')
    expect(span('day', '2027-01-04T12:00:00Z', 'Europe/Berlin')).toEqual(['day:2027-01-04', '2027-01-03T23:00:00.000Z', '2027-01-04T23:00:00.000Z'])
  })

  test('the day of an entry of the business map is the same as that of a limit, also around midnight, a new year and a new clock', () => {
    for (const zone of ['Europe/Berlin', 'UTC', 'Asia/Kolkata', 'Pacific/Auckland', 'America/St_Johns', 'Pacific/Kiritimati'])
      for (const day of ['2027-12-31', '2028-02-29', '2027-03-28', '2027-10-31'])
        for (let hour = 0; hour < 24; hour++)
          for (const minute of ['00:00.000', '29:59.999', '30:00.000', '59:59.999']) {
            const iso = `${day}T${String(hour).padStart(2, '0')}:${minute}Z`
            expect(`day:${dayOf(at(iso), zone)}`).toBe(key('day', iso, zone))
          }
    expect([dayOf(at('2027-12-31T22:59:59.999Z'), 'Europe/Berlin'), dayOf(at('2027-12-31T23:00:00Z'), 'Europe/Berlin')]).toEqual(['2027-12-31', '2028-01-01'])
  })

  test('the day the clock goes forward has 23 hours, the day it goes back has 25', () => {
    expect(span('day', '2027-03-28T10:00:00Z', 'Europe/Berlin')).toEqual(['day:2027-03-28', '2027-03-27T23:00:00.000Z', '2027-03-28T22:00:00.000Z'])
    expect(span('day', '2027-10-31T10:00:00Z', 'Europe/Berlin')).toEqual(['day:2027-10-31', '2027-10-30T22:00:00.000Z', '2027-10-31T23:00:00.000Z'])
    expect(key('day', '2027-10-31T22:59:59Z', 'Europe/Berlin')).toBe('day:2027-10-31')
    expect(key('day', '2027-03-28T22:00:00Z', 'Europe/Berlin')).toBe('day:2027-03-29')
  })

  test('the hour that exists twice is two hours, and the one that is left out is none', () => {
    const first = span('hour', '2027-10-31T00:30:00Z', 'Europe/Berlin') // 02:30 in summer time
    const second = span('hour', '2027-10-31T01:30:00Z', 'Europe/Berlin') // 02:30 in winter time
    expect(first).toEqual(['hour:2027-10-31T00:00Z', '2027-10-31T00:00:00.000Z', '2027-10-31T01:00:00.000Z'])
    expect(second).toEqual(['hour:2027-10-31T01:00Z', '2027-10-31T01:00:00.000Z', '2027-10-31T02:00:00.000Z'])
    expect(key('hour', '2027-03-28T00:59:59Z', 'Europe/Berlin')).toBe('hour:2027-03-28T00:00Z')
    expect(key('hour', '2027-03-28T01:00:00Z', 'Europe/Berlin')).toBe('hour:2027-03-28T01:00Z')
  })

  test('an hour begins on the full hour of the wall clock, also half an hour beside UTC', () => {
    expect(span('hour', '2027-01-04T18:45:10Z', 'Asia/Kolkata')).toEqual(['hour:2027-01-04T18:30Z', '2027-01-04T18:30:00.000Z', '2027-01-04T19:30:00.000Z'])
  })

  test('a day without a midnight, and a day with two', () => {
    // Cairo puts the clock forward at midnight on the last Friday of April
    expect(span('day', '2027-04-30T10:00:00Z', 'Africa/Cairo')).toEqual(['day:2027-04-30', '2027-04-29T22:00:00.000Z', '2027-04-30T21:00:00.000Z'])
    // Havana puts it back from one to midnight on the first Sunday of November
    expect(span('day', '2027-11-07T04:30:00Z', 'America/Havana')).toEqual(['day:2027-11-07', '2027-11-07T04:00:00.000Z', '2027-11-08T05:00:00.000Z'])
    expect(key('day', '2027-11-07T05:30:00Z', 'America/Havana')).toBe('day:2027-11-07')
  })

  test('a week begins on Monday, also over the end of a year', () => {
    expect(key('week', '2027-01-03T22:59:59Z', 'Europe/Berlin')).toBe('week:2026-12-28')
    expect(key('week', '2027-01-03T23:00:00Z', 'Europe/Berlin')).toBe('week:2027-01-04')
    expect(span('week', '2027-03-28T10:00:00Z', 'Europe/Berlin')).toEqual(['week:2027-03-22', '2027-03-21T23:00:00.000Z', '2027-03-28T22:00:00.000Z'])
  })

  test('a month, with the 29th of February and over the end of a year', () => {
    expect(span('month', '2028-02-29T12:00:00Z', 'UTC')).toEqual(['month:2028-02-01', '2028-02-01T00:00:00.000Z', '2028-03-01T00:00:00.000Z'])
    expect(key('month', '2027-12-31T23:30:00Z', 'Europe/Berlin')).toBe('month:2028-01-01')
    expect(span('month', '2027-03-15T12:00:00Z', 'Europe/Berlin')).toEqual(['month:2027-03-01', '2027-02-28T23:00:00.000Z', '2027-03-31T22:00:00.000Z'])
  })

  test('over a whole year the windows follow each other without a gap, and none comes back', () => {
    for (const zone of ['Europe/Berlin', 'America/New_York', 'Australia/Lord_Howe', 'Africa/Cairo', 'America/Havana', 'Asia/Kathmandu']) {
      for (const per of ['day', 'week', 'month'] as const) {
        const seen = new Set<string>()
        let w = windowOf(per, at('2027-01-01T12:00:00Z'), zone, null)
        while (w.end!.getTime() < Date.UTC(2028, 0, 2)) {
          const [start, end] = [w.start!.getTime(), w.end!.getTime()]
          const inside = [start, start + 1, Math.floor((start + end) / 2), end - 1].map((ms) => windowOf(per, new Date(ms), zone, null).key)
          expect([zone, ...new Set(inside)]).toEqual([zone, w.key])
          expect(seen.has(w.key)).toBe(false)
          seen.add(w.key)
          const next = windowOf(per, new Date(end), zone, null)
          expect([zone, w.key, next.start!.getTime()]).toEqual([zone, w.key, end])
          w = next
        }
        expect(seen.size).toBeGreaterThan(per === 'day' ? 364 : per === 'week' ? 51 : 11)
      }
    }
  })

  test('the same time of the clock, days or months of the calendar before', () => {
    const before = (moment: string, back: { days?: number; months?: number }, zone = 'Europe/Berlin') => sameClockBefore(at(moment), back, zone).toISOString()
    // 10:14 in summer and in winter
    expect(before('2027-04-01T08:14:30.250Z', { days: 7 })).toBe('2027-03-25T09:14:30.250Z')
    expect(before('2027-11-03T09:14:00Z', { days: 7 })).toBe('2027-10-27T08:14:00.000Z')
    expect(before('2027-04-01T08:14:30Z', { days: 0 })).toBe('2027-04-01T08:14:30.000Z')
    expect(before('2027-01-10T09:14:00Z', { days: 30 })).toBe('2026-12-11T09:14:00.000Z')
    expect(before('2027-02-15T09:14:00Z', { months: 2 })).toBe('2026-12-15T09:14:00.000Z')
    expect(before('2027-07-01T08:14:00Z', { months: 12 })).toBe('2026-07-01T08:14:00.000Z')
    // a day that the month before does not have: that month is over then
    for (const day of ['29', '30', '31']) expect(before(`2027-03-${day}T12:00:00Z`, { months: 1 }, 'UTC')).toBe('2027-03-01T00:00:00.000Z')
    expect(before('2028-02-29T12:00:00Z', { months: 12 }, 'UTC')).toBe('2027-03-01T00:00:00.000Z')
    // half past two was left out on the 28th of March, and was there twice on the 31st of October
    for (const minute of ['00', '30', '59']) expect(before(`2027-03-29T00:${minute}:00Z`, { days: 1 })).toBe('2027-03-28T01:00:00.000Z')
    expect(before('2027-03-29T01:00:00Z', { days: 1 })).toBe('2027-03-28T01:00:00.000Z')
    expect(before('2027-11-01T01:30:00Z', { days: 1 })).toBe('2027-10-31T00:30:00.000Z')
    expect(before('2027-11-01T02:00:00Z', { days: 1 })).toBe('2027-10-31T02:00:00.000Z')
    // a later time is never an earlier moment, wherever the clocks change
    for (const zone of ['Europe/Berlin', 'Australia/Lord_Howe', 'Africa/Cairo', 'America/Havana', 'Asia/Kathmandu']) {
      let last = Number.NEGATIVE_INFINITY
      for (let hour = 0; hour < 366 * 24; hour++) {
        const now = sameClockBefore(new Date(Date.UTC(2027, 1, 1, hour, 20)), { days: 1 }, zone).getTime()
        expect(now).toBeGreaterThanOrEqual(last)
        last = now
      }
    }
  })

  test('the life of a case has no end, and needs a case', () => {
    expect(windowOf('case', at('2027-01-04T00:00:00Z'), 'UTC', 'REF-7')).toEqual({ key: 'case:REF-7', start: null, end: null })
    for (const none of [null, '']) expect(() => windowOf('case', new Date(), 'UTC', none)).toThrow('needs a case')
  })

  test('an unknown time zone and a time that is none are refused', () => {
    expect(isTimeZone('Europe/Berlin')).toBe(true)
    expect(isTimeZone('Europe/Atlantis')).toBe(false)
    expect(() => windowOf('day', new Date(), 'Europe/Atlantis', null)).toThrow()
    expect(() => windowOf('day', new Date(Number.NaN), 'UTC', null)).toThrow('not a time')
  })
})

test('an hour of a day is what the clock on the wall shows, also on the two days on which the clocks change', () => {
  const eight = (day: string, zone: string): string => hourOfDay(day, 8, zone).toISOString()
  // in Berlin the clocks go forward on 28 March 2027 and back on 31 October
  expect(['2027-03-27', '2027-03-28', '2027-03-29'].map((day) => eight(day, 'Europe/Berlin'))).toEqual(['2027-03-27T07:00:00.000Z', '2027-03-28T06:00:00.000Z', '2027-03-29T06:00:00.000Z'])
  expect(['2027-10-30', '2027-10-31', '2027-11-01'].map((day) => eight(day, 'Europe/Berlin'))).toEqual(['2027-10-30T06:00:00.000Z', '2027-10-31T07:00:00.000Z', '2027-11-01T07:00:00.000Z'])
  expect([eight('2027-03-28', 'Asia/Tokyo'), eight('2027-03-14', 'America/Los_Angeles'), eight('2027-07-01', 'Asia/Kathmandu')]).toEqual(['2027-03-27T23:00:00.000Z', '2027-03-14T15:00:00.000Z', '2027-07-01T02:15:00.000Z'])
})
