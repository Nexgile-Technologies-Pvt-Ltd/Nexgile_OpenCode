/** SGN-8: the days of a deputy as moments, in the person's time zone. */
import { describe, expect, test } from 'bun:test'
import { dayAfter, periodOf, startOfDay } from '../days.ts'

const iso = (d: Date) => d.toISOString()

describe('startOfDay', () => {
  test('is midnight where the person is', () => {
    expect(iso(startOfDay('2027-01-05', 'UTC'))).toBe('2027-01-05T00:00:00.000Z')
    expect(iso(startOfDay('2027-01-05', 'Europe/Berlin'))).toBe('2027-01-04T23:00:00.000Z')
    expect(iso(startOfDay('2027-07-05', 'Europe/Berlin'))).toBe('2027-07-04T22:00:00.000Z')
    expect(iso(startOfDay('2027-01-05', 'Asia/Kolkata'))).toBe('2027-01-04T18:30:00.000Z')
    // the farthest from UTC on either side, a quarter of an hour, and a day that is a day earlier in UTC
    expect(iso(startOfDay('2027-01-05', 'Pacific/Kiritimati'))).toBe('2027-01-04T10:00:00.000Z')
    expect(iso(startOfDay('2027-01-05', 'Pacific/Pago_Pago'))).toBe('2027-01-05T11:00:00.000Z')
    expect(iso(startOfDay('2027-01-05', 'Asia/Kathmandu'))).toBe('2027-01-04T18:15:00.000Z')
  })

  test('is the first moment of a day whose midnight the clocks skip', () => {
    // Beirut goes from 00:00 to 01:00 on the last Sunday of March
    expect(iso(startOfDay('2027-03-28', 'Asia/Beirut'))).toBe('2027-03-27T22:00:00.000Z')
  })
})

describe('periodOf', () => {
  test('ends as the day after the last one begins, also over a change of the clocks', () => {
    const p = periodOf('2027-03-27', '2027-03-28', 'Europe/Berlin')
    expect([iso(p.startsAt), iso(p.endsAt)]).toEqual(['2027-03-26T23:00:00.000Z', '2027-03-28T22:00:00.000Z'])
    const one = periodOf('2027-12-31', '2027-12-31', 'America/New_York')
    expect([iso(one.startsAt), iso(one.endsAt)]).toEqual(['2027-12-31T05:00:00.000Z', '2028-01-01T05:00:00.000Z'])
  })

  test('days are counted over months, years and 29 February', () => {
    expect([dayAfter('2027-02-28'), dayAfter('2028-02-28'), dayAfter('2027-12-31'), dayAfter('2027-01-01', 366)]).toEqual(['2027-03-01', '2028-02-29', '2028-01-01', '2028-01-02'])
  })
})
