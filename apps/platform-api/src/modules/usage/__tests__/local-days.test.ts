import { describe, expect, test } from 'bun:test'
import { forecast, localDayOf, QUARTER_MS, quarterOf, spanOf, startOfDay } from '../local-days.ts'

const iso = (at: Date) => at.toISOString()
const span = (period: 'day' | 'week' | 'month', at: string, zone: string) => {
  const { start, end } = spanOf(period, new Date(at), zone)
  return [iso(start), iso(end)]
}
const HOUR = 3_600_000

describe('days, weeks and months of a time zone', () => {
  test('a day begins at midnight where the organisation is', () => {
    expect(span('day', '2026-12-30T22:59:59Z', 'Europe/Berlin')).toEqual(['2026-12-29T23:00:00.000Z', '2026-12-30T23:00:00.000Z'])
    expect(span('day', '2026-12-30T23:00:00Z', 'Europe/Berlin')).toEqual(['2026-12-30T23:00:00.000Z', '2026-12-31T23:00:00.000Z'])
    expect(span('day', '2026-12-30T12:00:00Z', 'UTC')).toEqual(['2026-12-30T00:00:00.000Z', '2026-12-31T00:00:00.000Z'])
    // half an hour, three quarters of an hour, and the two ends of the world
    expect(span('day', '2026-06-10T18:29:00Z', 'Asia/Kolkata')[1]).toBe('2026-06-10T18:30:00.000Z')
    expect(span('day', '2026-06-10T18:14:00Z', 'Asia/Kathmandu')[1]).toBe('2026-06-10T18:15:00.000Z')
    expect(span('day', '2026-06-10T10:00:00Z', 'Pacific/Kiritimati')).toEqual(['2026-06-10T10:00:00.000Z', '2026-06-11T10:00:00.000Z'])
    expect(span('day', '2026-06-10T10:00:00Z', 'Pacific/Pago_Pago')).toEqual(['2026-06-09T11:00:00.000Z', '2026-06-10T11:00:00.000Z'])
  })

  test('the day the clocks change has 23 or 25 hours', () => {
    const hours = (at: string, zone: string) => {
      const { start, end } = spanOf('day', new Date(at), zone)
      return (end.getTime() - start.getTime()) / HOUR
    }
    expect(hours('2027-03-28T10:00:00Z', 'Europe/Berlin')).toBe(23)
    expect(hours('2027-10-31T10:00:00Z', 'Europe/Berlin')).toBe(25)
    expect(hours('2027-03-14T18:00:00Z', 'America/New_York')).toBe(23)
    expect(hours('2027-11-07T18:00:00Z', 'America/New_York')).toBe(25)
    // half an hour only
    expect(hours('2026-10-04T05:00:00Z', 'Australia/Lord_Howe')).toBe(23.5)
  })

  test('where the clocks change at midnight, the day begins with its first moment', () => {
    // Santiago goes from 24:00 on 5 September 2026 to 1:00 on 6 September
    const { start } = spanOf('day', new Date('2026-09-06T12:00:00Z'), 'America/Santiago')
    expect(iso(start)).toBe('2026-09-06T04:00:00.000Z')
    expect(localDayOf(new Date(start.getTime() - 1), 'America/Santiago').day).toBe(5)
    expect(localDayOf(start, 'America/Santiago').day).toBe(6)
  })

  test('a week begins on Monday, a month on its first day, also over the end of a year', () => {
    expect(span('week', '2026-12-30T12:00:00Z', 'Europe/Berlin')).toEqual(['2026-12-27T23:00:00.000Z', '2027-01-03T23:00:00.000Z'])
    expect(span('week', '2026-12-27T22:59:00Z', 'Europe/Berlin')[1]).toBe('2026-12-27T23:00:00.000Z')
    expect(span('month', '2026-12-31T23:30:00Z', 'Europe/Berlin')).toEqual(['2026-12-31T23:00:00.000Z', '2027-01-31T23:00:00.000Z'])
    expect(span('month', '2026-12-31T23:30:00Z', 'UTC')).toEqual(['2026-12-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z'])
    expect(span('month', '2028-02-29T12:00:00Z', 'UTC')).toEqual(['2028-02-01T00:00:00.000Z', '2028-03-01T00:00:00.000Z'])
  })

  test('periods follow each other without a gap, in every time zone, for two years', () => {
    for (const zone of ['UTC', 'Europe/Berlin', 'America/New_York', 'America/Santiago', 'Asia/Kolkata', 'Asia/Beirut', 'Africa/Cairo', 'Australia/Lord_Howe', 'Pacific/Chatham', 'Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
      let at = new Date('2026-01-01T12:00:00Z')
      for (let i = 0; i < 730; i++) {
        const { start, end } = spanOf('day', at, zone)
        expect(start.getTime() <= at.getTime() && at.getTime() < end.getTime()).toBe(true)
        expect(start.getTime() % QUARTER_MS).toBe(0)
        expect(iso(spanOf('day', end, zone).start)).toBe(iso(end))
        at = new Date(end.getTime() + 11 * HOUR)
      }
    }
  })

  test('a name that nobody knows is UTC', () => {
    expect(span('day', '2026-12-30T12:00:00Z', 'Mars/Olympus')).toEqual(['2026-12-30T00:00:00.000Z', '2026-12-31T00:00:00.000Z'])
    expect(iso(startOfDay({ year: 2026, month: 1, day: 1 }, 'Mars/Olympus'))).toBe('2026-01-01T00:00:00.000Z')
  })

  test('a quarter of an hour', () => {
    expect(iso(quarterOf(new Date('2026-12-30T12:14:59.999Z')))).toBe('2026-12-30T12:00:00.000Z')
    expect(iso(quarterOf(new Date('2026-12-30T12:15:00Z')))).toBe('2026-12-30T12:15:00.000Z')
  })
})

describe('the forecast', () => {
  const day = spanOf('day', new Date('2026-12-30T12:00:00Z'), 'UTC')
  const at = (time: string) => new Date(`2026-12-30T${time}Z`)
  test('goes on as it did', () => {
    expect(forecast(10_000_000, day, at('12:00:00'))).toBe(20_000_000)
    expect(forecast(10_000_000, day, at('18:00:00'))).toBe(13_333_333)
  })
  test('says nothing at the beginning, and nothing of nothing', () => {
    expect(forecast(1_000_000, day, at('01:00:00'))).toBeNull()
    expect(forecast(1_000_000, day, at('01:12:00'))).toBe(20_000_000)
    expect(forecast(0, day, at('12:00:00'))).toBeNull()
  })
  test('of a period that is over is what it cost', () => {
    expect(forecast(5, day, new Date('2027-01-02T00:00:00Z'))).toBe(5)
  })
})
