/** The values that go with the time of a start (FLW-1, STP-6), by the calendar of the schedule's zone. */
import { describe, expect, test } from 'bun:test'
import { TIME_VALUES, valuesOfTime } from '../index.ts'

const at = (time: string, zone = 'Europe/Berlin') => valuesOfTime(new Date(time), zone)

describe('the values of the time', () => {
  test('are days and months of the zone, and the moment is the one of the clock', () => {
    // half past one in the night of a Monday in Berlin, and Sunday still in London
    expect(at('2027-03-07T23:30:00Z', 'Europe/London')).toMatchObject({ day: '2027-03-07', day_before: '2027-03-06' })
    expect(at('2027-03-07T23:30:00Z')).toEqual({
      day: '2027-03-08', day_before: '2027-03-07', week_start: '2027-03-08', last_week_start: '2027-03-01', last_week_end: '2027-03-07', month: '2027-03', last_month: '2027-02',
      month_start: '2027-03-01', last_month_start: '2027-02-01', last_month_end: '2027-02-28', year: '2027', moment: '2027-03-07T23:30:00.000Z',
    })
    expect(Object.keys(at('2027-03-07T23:30:00Z')).toSorted()).toEqual([...TIME_VALUES].toSorted())
  })

  // the day before is the day before, however long it was
  for (const [zone, days] of [
    ['Europe/Berlin', ['2027-03-28', '2027-10-31']], ['America/New_York', ['2027-03-14', '2027-11-07']], ['Australia/Lord_Howe', ['2027-04-04', '2027-10-03']], ['Africa/Casablanca', ['2027-02-07', '2027-03-14']],
  ] as const) {
    for (const day of days) {
      test(`go on by one day around ${day}, when the clocks of ${zone} change`, () => {
        const seen: string[] = []
        for (let hour = -36; hour <= 48; hour++) {
          const { day: now, day_before: before } = valuesOfTime(new Date(Date.parse(`${day}T00:00:00Z`) + hour * 3_600_000), zone)
          expect(Date.parse(now) - Date.parse(before)).toBe(86_400_000)
          if (seen.at(-1) !== now) seen.push(now)
        }
        expect(seen).toContain(day)
        for (const [n, one] of seen.entries()) if (n > 0) expect(Date.parse(one) - Date.parse(seen[n - 1]!)).toBe(86_400_000)
      })
    }
  }

  test('know the ends of a month, of a leap year and of a year', () => {
    expect(at('2027-03-31T10:00:00Z')).toMatchObject({ last_month: '2027-02', last_month_start: '2027-02-01', last_month_end: '2027-02-28', month_start: '2027-03-01' })
    expect(at('2028-03-01T10:00:00Z')).toMatchObject({ day_before: '2028-02-29', last_month_end: '2028-02-29' })
    // the last evening of the year in UTC is the new year in Berlin
    expect(at('2026-12-31T23:30:00Z')).toMatchObject({ day: '2027-01-01', day_before: '2026-12-31', week_start: '2026-12-28', month: '2027-01', last_month: '2026-12', last_month_start: '2026-12-01', last_month_end: '2026-12-31', year: '2027' })
    expect(at('2027-01-03T12:00:00Z')).toMatchObject({ week_start: '2026-12-28', last_week_start: '2026-12-21', last_week_end: '2026-12-27' })
  })

  test('are there in a zone where a day was left out', () => {
    // Samoa went from the 29th to the 31st of December 2011
    expect(at('2011-12-30T09:30:00Z', 'Pacific/Apia')).toMatchObject({ day: '2011-12-29' })
    expect(at('2011-12-30T10:30:00Z', 'Pacific/Apia')).toMatchObject({ day: '2011-12-31' })
  })
})
