import { describe, expect, test } from 'bun:test'
import { dayIn, writtenDay, writtenMoment } from '../days.ts'

const read = (text: string): string | null => {
  const day = dayIn(text)
  if (!day) return null
  const [first, second] = [writtenDay(day, 'day_first'), writtenDay(day, 'month_first')]
  return `${day.order === null ? `${first} or ${second}` : first}${day.time === null ? '' : ` ${day.time}`}${day.offset ?? ''}`
}

describe('a day', () => {
  test.each([
    ['2026-03-14', '2026-03-14'], ['2026/3/4', '2026-03-04'], ['2026.03.14', '2026-03-14'], ['14.03.2026', '2026-03-14'], ['4.3.26', '2026-03-04'], ['4. 3. 2026', '2026-03-04'], ['31.12.69', '2069-12-31'], ['1.1.70', '1970-01-01'],
    ['14/03/2026', '2026-03-14'], ['3/14/2026', '2026-03-14'], ['03-14-2026', '2026-03-14'], ['14-03-2026', '2026-03-14'],
    ['14 March 2026', '2026-03-14'], ['14. März 2026', '2026-03-14'], ['14. Mär 2026', null], ['1. Mai 2026', '2026-05-01'], ['14-Mar-2026', '2026-03-14'], ['14-MAR-26', '2026-03-14'], ['14 Mrz 2026', '2026-03-14'], ['March 14, 2026', '2026-03-14'], ['Dec. 1, 2026', '2026-12-01'], ['5. Jänner 2026', '2026-01-05'],
    ['2026-03-14T09:30', '2026-03-14 09:30:00'], ['2026-03-14 09:30:15.123', '2026-03-14 09:30:15'], ['2026-03-14T09:30:15Z', '2026-03-14 09:30:15Z'], ['2026-03-14T09:30:15+0100', '2026-03-14 09:30:15+01:00'], ['14.03.2026, 9:30', '2026-03-14 09:30:00'], ['3/14/2026 2:05 PM', '2026-03-14 14:05:00'], ['3/14/2026 12:05 a.m.', '2026-03-14 00:05:00'], ['3/14/2026 12:05 PM', '2026-03-14 12:05:00'],
  ])('is read out of %s', (text, value) => expect(read(text)).toBe(value))

  test.each(['', '14', '2026', '2026-03', 'March 2026', '14.03.', '1.2.3', '14.03.202', '2026-3', '20260314', '14/03-2026', '14 Foo 2026', '14.03.2026 25:00', '3/14/2026 13:05 PM', '9:30', '192.168.1.1', '1.234.567', '12-34'])('is not %s', (text) => expect(read(text)).toBeNull())

  test('says what it is not sure of', () => {
    expect(read('03/04/2026')).toBe('2026-04-03 or 2026-03-04')
    expect(read('3-4-26')).toBe('2026-04-03 or 2026-03-04')
    expect(read('03.04.2026')).toBe('2026-04-03')
  })

  test('that no calendar has is none, and its form is one', () => {
    for (const text of ['31.02.2026', '2026-13-01', '0.1.2026', '29.02.2025']) expect([dayIn(text) === null, read(text)]).toEqual([false, 'null'])
  })
})

test('a time is a moment by the clock of the table, also on the two days on which the clocks change', () => {
  const at = (day: string, time: string | null, offset: string | null = null) => writtenMoment(day, time, offset, 'Europe/Berlin')
  expect(at('2026-03-14', '09:30:00')).toBe('2026-03-14T09:30:00+01:00')
  expect(at('2026-07-14', null)).toBe('2026-07-14T00:00:00+02:00')
  expect(at('2026-03-14', '09:30:00', 'Z')).toBe('2026-03-14T09:30:00Z')
  expect(at('2026-03-29', '01:59:00')).toBe('2026-03-29T01:59:00+01:00')
  // this hour is not there, and the next one is meant
  expect(at('2026-03-29', '02:30:00')).toBe('2026-03-29T03:30:00+02:00')
  // this one is there twice: the first of them
  expect(at('2026-10-25', '02:30:00')).toBe('2026-10-25T02:30:00+02:00')
  expect(at('2026-10-25', '03:00:00')).toBe('2026-10-25T03:00:00+01:00')
})
