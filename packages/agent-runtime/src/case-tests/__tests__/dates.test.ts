import { describe, expect, test } from 'bun:test'
import { datesIn, dayNumber, daysToMove, movedBy, orderIn } from '../dates.ts'

const near = { y: 2026, m: 12, d: 28 }
const moved = (text: string, days = -364, order: 'day_first' | 'month_first' = 'day_first'): string => datesIn(text, { order, near }).reverse().reduce((out, { start, end, day, write }) => out.slice(0, start) + write(movedBy(day, days)) + out.slice(end), text)

describe('dates in texts', () => {
  test.each([
    ['2026-12-28', '2025-12-29'],
    ['2026-12-28T02:03:30Z and 2026/1/5', '2025-12-29T02:03:30Z and 2025/1/6'],
    ['28.12.2026, 28.12.26, 1. 12. 2026', '29.12.2025, 29.12.25, 2. 12. 2025'],
    ['20261228_Brief.pdf Brief_2026-12-28.pdf', '20251229_Brief.pdf Brief_2025-12-29.pdf'],
    ['28. Dezember 2026', '29. Dezember 2025'],
    ['December 28th, 2026', 'December 29th, 2025'],
    ['the 1st of January 2027', 'the 2nd of January 2026'],
    ['on Dec 28 we met', 'on Dec 29 we met'],
    ['im Dezember 2026', 'im Dezember 2025'],
    ['le 1er janvier 2027', 'le 2 janvier 2026'],
    ['3 de mayo de 2026', '4 de mayo de 2025'],
    ['28-Dec-2026', '29-Dec-2025'],
    ['DECEMBER 28, 2026', 'DECEMBER 29, 2025'],
    ['am 28.12. und', 'am 29.12. und'],
  ])('%s', (text, as) => expect(moved(text)).toBe(as))

  test.each(['Version 2026.12.28.1', 'chapter 2.1.3', '1.234.567,89 EUR', 'INV-2026-12-28-1', 'you may 5 times', '99.99.2026', '31.02.2026', '12:30', 'no date at all'])('no date: %s', (text) => expect(moved(text)).toBe(text))

  test('which number is the day says the case', () => {
    expect(orderIn(['05/06/2026', '12/28/2026'])).toBe('month_first')
    expect(orderIn(['05/06/2026', '28/12/2026'])).toBe('day_first')
    expect(orderIn(['05/06/2026'])).toBeNull()
    expect(moved('05/06/2026', 7, 'month_first')).toBe('05/13/2026')
    expect(moved('05/06/2026', 7, 'day_first')).toBe('12/06/2026')
  })
})

describe('by how many days they move', () => {
  const day = (text: string): number => Math.round(Date.parse(text) / 86_400_000)
  const moments = [new Date('2026-12-28T08:30:00Z'), new Date('2026-12-30T08:30:00Z')]
  const every = (fixed: string[], days = ['2026-11-03']): Array<number | null> => Array.from({ length: 300 }, (_, n) => daysToMove({ days: days.map(day), moments, timeZone: 'Europe/Berlin', fixed: fixed.map(day), random: () => (n + 0.5) / 300 }))

  test('whole weeks, about a year or more, and never by nothing', () => {
    for (const shift of every([])) {
      expect(Math.abs(shift!) % 7).toBe(0)
      expect(Math.abs(shift!)).toBeGreaterThan(300)
    }
    expect(new Set(every([])).size).toBeGreaterThan(20)
  })
  test('the clocks stand as they stood', () => {
    const offset = (at: number) => new Intl.DateTimeFormat('en', { timeZone: 'Europe/Berlin', timeZoneName: 'longOffset' }).formatToParts(at).at(-1)!.value
    for (const shift of every([])) for (const at of moments) expect(offset(at.getTime() + shift! * 86_400_000)).toBe(offset(at.getTime()))
  })
  test('no date comes to the other side of one that the package names', () => {
    const fixed = ['2026-01-01', '2026-12-31', '2027-07-01'].map(day)
    const side = (at: number) => fixed.filter((bound) => bound <= at).length
    for (const shift of every(['2026-01-01', '2026-12-31', '2027-07-01'])) for (const at of ['2026-11-03', '2026-12-28', '2026-12-30'].map(day)) expect(side(at + shift!)).toBe(side(at))
  })
  test('they stay where there is no room', () => expect(new Set(every(['2026-12-27', '2026-12-31']))).toEqual(new Set([null])))
  test('a day of the package itself does not move behind its last day', () => {
    for (const shift of every(['2026-12-28'])) expect(shift).toBeNull()
  })
  test('days count without a time zone', () => expect(movedBy({ y: 2028, m: 2, d: 28 }, 1)).toEqual({ y: 2028, m: 2, d: 29 }))
  test('the number of a day', () => expect(dayNumber({ y: 1970, m: 1, d: 2 })).toBe(1))
})
