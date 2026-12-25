import { describe, expect, test } from 'bun:test'
import { dayIn, parseDay, parseMoment, writeDay } from '../dates.ts'

const DAY_MS = 86_400_000

describe('days', () => {
  test('every day of 800 years is the one that the calendar has, and comes back as it was written', () => {
    for (let day = Date.UTC(1700, 0, 1) / DAY_MS; day < Date.UTC(2500, 0, 1) / DAY_MS; day += 1) {
      const text = new Date(day * DAY_MS).toISOString().slice(0, 10)
      if (parseDay(text) !== day || writeDay(day) !== text) throw new Error(text)
    }
  })

  test.each(['2027-02-29', '2100-02-29', '2027-04-31', '2027-13-01', '2027-00-10', '2027-01-00', '2027-01-32', '0000-01-01', '2027-1-1', '27-01-01', '2027-01-01 ', ' 2027-01-01', '2027/01/01', '2027-01-01T00:00:00Z', '+002027-01-01', '２０２７-01-01', ''])('%p is no day', (text) => {
    expect(parseDay(text)).toBeNull()
  })

  test('the first and the last year, and the first century, which is not the last one', () => {
    expect(writeDay(parseDay('0001-01-01')!)).toBe('0001-01-01')
    expect(writeDay(parseDay('9999-12-31')!)).toBe('9999-12-31')
    expect(parseDay('0099-03-01')! - parseDay('0098-03-01')!).toBe(365)
    expect(writeDay(parseDay('0050-06-15')!)).toBe('0050-06-15')
  })
})

describe('moments', () => {
  const ms = (text: string) => Number(parseMoment(text)! / 1_000_000n)

  test('are the ones of JavaScript, whatever zone they are written in', () => {
    for (const text of ['2027-03-31T09:30:00Z', '2027-03-31T09:30:15.250Z', '2027-03-31T09:30:00+02:00', '2027-03-31T09:30:00-05:30', '2027-01-01T00:00:00+14:00', '1969-12-31T23:59:59.999Z', '2027-12-31T23:59:59-11:00']) expect([text, ms(text)]).toEqual([text, Date.parse(text)])
    expect(parseMoment('2027-03-31T09:30Z')).toBe(parseMoment('2027-03-31T09:30:00.000Z'))
    expect(parseMoment('2027-03-31T09:30:00.1Z')! - parseMoment('2027-03-31T09:30:00Z')!).toBe(100_000_000n)
    expect(parseMoment('2027-03-31T09:30:00.000000001Z')! - parseMoment('2027-03-31T09:30:00Z')!).toBe(1n)
  })

  test('the last hour, minute, second and zone are possible, the next one of each is not', () => {
    for (const text of ['2027-03-31T23:59:59Z', '2027-03-31T00:00:00+18:59', '2027-03-31T00:00:00-18:00']) expect([text, parseMoment(text) === null]).toEqual([text, false])
    for (const text of [
      '2027-02-30T09:30:00Z', '2027-03-31T24:00:00Z', '2027-03-31T09:60:00Z', '2027-03-31T09:30:60Z', '2027-03-31T09:30:00+19:00', '2027-03-31T09:30:00+02:60', '2027-03-31T09:30:00', '2027-03-31T9:30:00Z', '2027-03-31 09:30:00Z', '2027-03-31T09:30:00z',
      '2027-03-31T09:30:00.Z', '2027-03-31T09:30:00.1234567890Z', '2027-03-31T09:30:00+0200', '2027-03-31T09:30:00+02:00Z', '2027-03-31',
    ]) expect([text, parseMoment(text)]).toEqual([text, null])
  })
})

describe('the day of a moment in a place', () => {
  const at = (text: string, zone: string) => {
    const day = dayIn(parseMoment(text)!, zone)
    return day === null ? null : writeDay(day)
  }

  test('changes at midnight there, to the billionth of a second, also before 1970', () => {
    expect([at('2027-03-31T21:59:59.999999999Z', 'Europe/Berlin'), at('2027-03-31T22:00:00Z', 'Europe/Berlin')]).toEqual(['2027-03-31', '2027-04-01'])
    expect([at('1969-12-31T23:59:59.999999999Z', 'UTC'), at('1970-01-01T00:00:00Z', 'UTC')]).toEqual(['1969-12-31', '1970-01-01'])
    expect([at('1960-05-01T03:59:59.9999Z', 'America/New_York'), at('1960-05-01T04:00:00Z', 'America/New_York')]).toEqual(['1960-04-30', '1960-05-01'])
    expect([at('2027-01-01T10:00:00Z', 'Pacific/Kiritimati'), at('2027-01-01T10:59:59Z', 'Pacific/Pago_Pago')]).toEqual(['2027-01-02', '2026-12-31'])
  })

  test('a place that nobody knows and a year before the first one have no day', () => {
    for (const zone of ['Mars/Olympus', '', 'Berlin']) expect([zone, at('2027-01-01T10:00:00Z', zone)]).toEqual([zone, null])
    expect(at('0001-01-01T00:00:00Z', 'UTC')).toBe('0001-01-01')
    expect(at('0001-01-01T00:00:00Z', 'America/New_York')).toBeNull()
    expect(at('9999-12-31T23:30:00Z', 'Europe/Berlin')).toBeNull()
  })
})
