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
    ['road at lindenweg 14 in 2026-11', 'road at lindenweg 14 in 2025-11'],
    ['2026-11 to 2026-12, 2026/11, 2026-11_report.csv', '2025-11 to 2025-12, 2025/11, 2025-11_report.csv'],
    ['11/2026, 1/2027, 11/2026-01/2027, Miete 11.2026', '11/2025, 1/2026, 11/2025-01/2026, Miete 11.2025'],
    // the keys that a package writes, so that something is done once in a month or on a day
    ['meter-2026-11, customer-104-2026-11', 'meter-2025-11, customer-104-2025-11'],
    ['meter-2026-12-28, customer-104-2026-12-28', 'meter-2025-12-29, customer-104-2025-12-29'],
    ['my leave of 2026, für das Jahr 2027, Q4 2026, customer since 2019', 'my leave of 2025, für das Jahr 2026, Q4 2025, customer since 2018'],
    ['2026-12-28-2026-12-30', '2025-12-29-2025-12-31'],
  ])('%s', (text, as) => expect(moved(text)).toBe(as))

  test.each([
    // `November` is English and German: what stands around it says which December follows
    ['bis zum 23. November 2026. Ihr Beschwerdeteam', 'bis zum 14. Dezember 2026. Ihr Beschwerdeteam', 21],
    ['We answer on 23 November 2026, and not later.', 'We answer on 14 December 2026, and not later.', 21],
    ['Wir antworten am 23 November 2026 und nicht später.', 'Wir antworten am 14 Dezember 2026 und nicht später.', 21],
    ['She writes: "bis zum 23. November 2026", and we have to answer it.', 'She writes: "bis zum 14. Dezember 2026", and we have to answer it.', 21],
    ['Wir haben im September 2026 und im August die Karte nicht.', 'Wir haben im Oktober 2026 und im August die Karte nicht.', 28],
    ['23 november 2026 bij het kantoor van de klant', '14 december 2026 bij het kantoor van de klant', 21],
    // `23` does not say how the 7th is written, `09` does
    ['23. November 2026, November 23, 2026, 09. November 2026', '7. Dezember 2026, December 7, 2026, 23. November 2026', 14],
    ['02. November 2026', '09. November 2026', 7],
  ] as const)('%s, in the language of the text', (text, as, days) => expect(moved(text, days)).toBe(as))

  test('a text that is too short to tell its language has the one of the case', () => {
    const [found] = datesIn('November 2026', { order: 'day_first', near, language: 'de' })
    expect(found!.write({ y: 2026, m: 12, d: 6 })).toBe('Dezember 2026')
    expect(moved('November 2026', 21)).toBe('December 2026')
  })

  test.each(['Version 2026.12.28.1', 'chapter 2.1.3', '1.234.567,89 EUR', 'INV-2026-12-28-1', 'you may 5 times', '99.99.2026', '31.02.2026', '12:30', 'no date at all', '11.2026', '2026-13', '2026-1104', 'Office 2026', 'ISO 9001:2015', 'a sum of 2026 euros', 'for 2026.50', '3f2a1b4c-2026-4111-9c11-2026111011aa'])('no date: %s', (text) => expect(moved(text)).toBe(text))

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
  test('and on every day that the case names, before and after the night in which they change, with more than one way still', () => {
    const offset = (at: number) => new Intl.DateTimeFormat('en', { timeZone: 'Europe/Berlin', timeZoneName: 'longOffset' }).formatToParts(at).at(-1)!.value
    // the clocks change on 28 March 2032
    const days = ['2032-03-15', '2032-03-26', '2032-04-06', '2032-04-13']
    const all = every([], days)
    for (const shift of all) for (const text of days) expect([shift, text, offset(Date.parse(`${text}T12:00:00Z`) + shift! * 86_400_000)]).toEqual([shift, text, offset(Date.parse(`${text}T12:00:00Z`))])
    expect(new Set(all).size).toBeGreaterThanOrEqual(4)
  })
  test('no date comes to the other side of one that the package names', () => {
    const fixed = ['2026-01-01', '2026-12-31', '2027-07-01'].map(day)
    const side = (at: number) => fixed.filter((bound) => bound <= at).length
    for (const shift of every(['2026-01-01', '2026-12-31', '2027-07-01'])) for (const at of ['2026-11-03', '2026-12-28', '2026-12-30'].map(day)) expect(side(at + shift!)).toBe(side(at))
  })
  test('a month alone comes to the same month as the days in it', () => {
    const monthsOf = (texts: string[]) => texts.map((text) => ({ text, day: day(text.length === 7 ? `${text}-15` : text) }))
    const all = (days: string[], months: string[]) => Array.from({ length: 50 }, (_, n) => {
      const shift = daysToMove({ days: days.map(day), months: monthsOf(months).map((one) => one.day), moments, timeZone: 'Europe/Berlin', fixed: [], random: () => n / 50 })!
      return { shift, month: (text: string) => new Date((day(text.length === 7 ? `${text}-15` : text) + shift) * 86_400_000).toISOString().slice(0, 7) }
    })
    for (const { month } of all(['2026-11-01'], ['2026-11'])) expect(month('2026-11')).toBe(month('2026-11-01'))
    for (const { month } of all(['2026-11-30', '2026-11-29'], ['2026-11'])) expect([month('2026-11-30'), month('2026-11-29')]).toEqual([month('2026-11'), month('2026-11')])
    // of the days of this case, the 28th and the 30th of December are its own
    for (const { month } of all(['2024-02-29'], ['2026-12'])) expect([month('2026-12-28'), month('2026-12-30')]).toEqual([month('2026-12'), month('2026-12')])
    // a last day that a package has counted three months ahead: its month alone stands there, and no day in it
    for (const { shift } of all(['2026-11-10'], ['2027-02'])) {
      const by = (text: string) => { const [from, to] = [new Date(text), new Date(Date.parse(text) + shift * 86_400_000)]; return (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + to.getUTCMonth() - from.getUTCMonth() }
      expect(by('2027-02-15')).toBe(by('2026-11-10'))
    }
    // and there is more than one way still
    expect(new Set(all(['2026-11-10'], ['2026-11']).map(({ shift }) => shift)).size).toBeGreaterThanOrEqual(4)
  })
  const later = (at: number, months: number): number => {
    const [from, to] = [new Date(at * 86_400_000), new Date(at * 86_400_000)]
    to.setUTCDate(1)
    to.setUTCMonth(from.getUTCMonth() + months)
    to.setUTCDate(Math.min(from.getUTCDate(), new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth() + 1, 0)).getUTCDate()))
    return to.getTime() / 86_400_000
  }
  test('where a package adds months to a date, it comes to the same date again', () => {
    const near2026 = [new Date('2026-12-14T08:30:00Z')]
    for (const [text, months] of [['2026-12-14', 1], ['2027-12-31', 12], ['2026-08-21', 1], ['2026-12-01', 3]] as const) {
      const days = [day(text), later(day(text), months)]
      const shifts = Array.from({ length: 50 }, (_, n) => daysToMove({ days, countsInMonths: true, moments: near2026, timeZone: 'Europe/Berlin', fixed: [], random: () => n / 50 })!)
      expect([text, shifts.filter((shift) => later(days[0]! + shift, months) !== days[1]! + shift)]).toEqual([text, []])
      expect(new Set(shifts).size).toBeGreaterThanOrEqual(4)
    }
  })
  test.each([
    ['a day too late', '2026-10-01', '2026-12-31', 3],
    ['on the last day that is in time', '2026-09-30', '2026-12-31', 3],
    ['a day before it', '2026-11-29', '2026-12-30', 1],
    ['a day too late for a month', '2026-11-16', '2026-12-15', 1],
    ['half a year before the end', '2026-06-30', '2026-12-31', 6],
    ['a day too late for half a year', '2026-07-01', '2026-12-31', 6],
  ] as const)('where the package leaves little room, a letter is still in time or too late: %s', (_, arrived, ends, months) => {
    const isInTime = (shift: number) => day(arrived) + shift <= later(day(ends) + shift, -months)
    for (const named of [[], ['2026-12-15']]) {
      const shifts = Array.from({ length: 100 }, (_, n) => daysToMove({ days: [day(arrived), day(ends)], months: named.map(day), countsInMonths: true, moments: [new Date('2026-12-29T08:30:00Z')], timeZone: 'Europe/Berlin', fixed: ['2026-01-01', '2027-03-31'].map(day), random: () => (n + 0.5) / 100 }))
      expect(shifts.filter((shift) => shift === null || isInTime(shift) !== isInTime(0))).toEqual([])
    }
  })
  test('they stay where there is no room', () => expect(new Set(every(['2026-12-27', '2026-12-31']))).toEqual(new Set([null])))
  test('a day of the package itself does not move behind its last day', () => {
    for (const shift of every(['2026-12-28'])) expect(shift).toBeNull()
  })
  test('days count without a time zone', () => expect(movedBy({ y: 2028, m: 2, d: 28 }, 1)).toEqual({ y: 2028, m: 2, d: 29 }))
  test('the number of a day', () => expect(dayNumber({ y: 1970, m: 1, d: 2 })).toBe(1))
})
