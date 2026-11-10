import { describe, it, expect } from 'bun:test'

import {
  addDays,
  addMonths,
  dateAllowed,
  dateTimeAllowed,
  dateTimeDayAllowed,
  dayNumber,
  daysInMonth,
  formatDate,
  formatDateTime,
  formatMonth,
  formatTime,
  formatWeek,
  fromDayNumber,
  isoWeekOf,
  mondayOfWeek,
  monthAllowed,
  monthGrid,
  normalizeColor,
  parseDate,
  parseDateTime,
  parseMonth,
  parseTime,
  parseWeek,
  shiftMonths,
  stepOf,
  timeAllowed,
  timeColumns,
  weekAllowed,
  weekday,
  weeksInYear,
} from '../browser-picker-values'

const date = (text: string) => parseDate(text)!
const time = (text: string) => parseTime(text)!

/** The values a field's picker card reads and sets, in HTML's own formats, and the rules min, max and step put on them. */
describe('field picker values', () => {
  it('counts days as HTML does, across leap years, month ends and before 1970', () => {
    expect(dayNumber({ year: 1970, month: 1, day: 1 })).toBe(0)
    expect(dayNumber({ year: 1969, month: 12, day: 31 })).toBe(-1)
    expect(fromDayNumber(dayNumber({ year: 2024, month: 2, day: 29 }))).toEqual({ year: 2024, month: 2, day: 29 })
    expect(daysInMonth(2024, 2)).toBe(29)
    expect(daysInMonth(2026, 2)).toBe(28)
    expect(daysInMonth(1900, 2)).toBe(28)
    expect(daysInMonth(2000, 2)).toBe(29)
    expect(addDays({ year: 2026, month: 12, day: 31 }, 1)).toEqual({ year: 2027, month: 1, day: 1 })
    expect(addDays({ year: 2026, month: 3, day: 1 }, -1)).toEqual({ year: 2026, month: 2, day: 28 })
    // Years before 100 are years, not 19xx.
    expect(formatDate(addDays({ year: 50, month: 1, day: 1 }, 0))).toBe('0050-01-01')
    expect(weekday({ year: 2026, month: 10, day: 24 })).toBe(6) // a Saturday
    expect(weekday({ year: 1969, month: 12, day: 31 })).toBe(3) // a Wednesday
  })

  it('moves by months keeping the day where the month has it', () => {
    expect(addMonths({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 })
    expect(addMonths({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 })
    expect(addMonths({ year: 2026, month: 5 }, -29)).toEqual({ year: 2023, month: 12 })
    expect(shiftMonths({ year: 2026, month: 1, day: 31 }, 1)).toEqual({ year: 2026, month: 2, day: 28 })
    expect(shiftMonths({ year: 2024, month: 2, day: 29 }, 12)).toEqual({ year: 2025, month: 2, day: 28 })
  })

  it('reads only the values a field holds, and writes them back the same', () => {
    expect(parseDate('2026-10-24')).toEqual({ year: 2026, month: 10, day: 24 })
    for (const bad of ['', '24/10/2026', '2026-13-01', '2026-02-29', '2026-1-5', '2026-10-24T10:00', undefined]) {
      expect(parseDate(bad), String(bad)).toBeUndefined()
    }
    expect(formatDate(date('2026-01-05'))).toBe('2026-01-05')
    expect(formatDate(date('12345-06-07'))).toBe('12345-06-07')

    expect(parseMonth('2026-12')).toEqual({ year: 2026, month: 12 })
    expect(parseMonth('2026-00')).toBeUndefined()
    expect(formatMonth({ year: 987, month: 3 })).toBe('0987-03')

    expect(parseWeek('2026-W43')).toEqual({ year: 2026, week: 43 })
    expect(parseWeek('2025-W53')).toBeUndefined() // 2025 has 52 weeks
    expect(parseWeek('2026-W53')).toEqual({ year: 2026, week: 53 })
    expect(parseWeek('2026-W00')).toBeUndefined()
    expect(formatWeek({ year: 2026, week: 5 })).toBe('2026-W05')

    expect(parseTime('09:05')).toEqual({ hour: 9, minute: 5, second: 0, millisecond: 0 })
    expect(parseTime('23:59:59.5')).toEqual({ hour: 23, minute: 59, second: 59, millisecond: 500 })
    for (const bad of ['24:00', '9:05', '12:60', '12:00:60', 'noon']) {
      expect(parseTime(bad), bad).toBeUndefined()
    }
    expect(formatTime(time('09:05'), false)).toBe('09:05')
    expect(formatTime(time('09:05'), true)).toBe('09:05:00')
    // Seconds a value has are never dropped.
    expect(formatTime(time('09:05:30'), false)).toBe('09:05:30')
    expect(formatTime(time('09:05:30.25'), false)).toBe('09:05:30.250')

    expect(parseDateTime('2026-10-24T20:15')).toEqual({ date: date('2026-10-24'), time: time('20:15') })
    expect(parseDateTime('2026-10-24')).toBeUndefined()
    expect(formatDateTime(date('2026-10-24'), time('20:15'), false)).toBe('2026-10-24T20:15')
  })

  it("numbers weeks as ISO does: Monday first, week 1 holds the year's first Thursday", () => {
    expect(weeksInYear(2025)).toBe(52) // starts on Wednesday, not a leap year
    expect(weeksInYear(2026)).toBe(53) // starts on Thursday
    expect(weeksInYear(2020)).toBe(53) // a leap year starting on Wednesday
    expect(isoWeekOf(date('2026-10-24'))).toEqual({ year: 2026, week: 43 })
    // 1 January 2027 is a Friday: still in 2026's last week, its 53rd.
    expect(isoWeekOf(date('2027-01-01'))).toEqual({ year: 2026, week: 53 })
    expect(isoWeekOf(date('2027-01-04'))).toEqual({ year: 2027, week: 1 })
    // 29 December 2025 is a Monday: week 1 of 2026.
    expect(isoWeekOf(date('2025-12-29'))).toEqual({ year: 2026, week: 1 })
    expect(mondayOfWeek({ year: 2026, week: 1 })).toEqual(date('2025-12-29'))
    expect(mondayOfWeek({ year: 2026, week: 43 })).toEqual(date('2026-10-19'))

    for (let day = 0; day < 800; day += 3) {
      const at = addDays(date('2024-11-01'), day)
      const week = isoWeekOf(at)
      const monday = mondayOfWeek(week)
      expect(weekday(monday)).toBe(1)
      expect(dayNumber(at) - dayNumber(monday)).toBeGreaterThanOrEqual(0)
      expect(dayNumber(at) - dayNumber(monday)).toBeLessThan(7)
    }
  })

  it("reads a step as a positive number or any; anything else is the field's default", () => {
    expect(stepOf(undefined)).toBeUndefined()
    expect(stepOf('any')).toBe('any')
    expect(stepOf(' ANY ')).toBe('any')
    expect(stepOf('900')).toBe(900)
    expect(stepOf('0.5')).toBe(0.5)
    expect(stepOf('0')).toBeUndefined()
    expect(stepOf('-7')).toBeUndefined()
    expect(stepOf('seven')).toBeUndefined()
  })

  it("offers the days within min and max, and on a date field's step counted from min", () => {
    const limits = { min: '2026-10-01', max: '2026-12-31' }
    expect(dateAllowed(date('2026-10-01'), limits)).toBe(true)
    expect(dateAllowed(date('2026-12-31'), limits)).toBe(true)
    expect(dateAllowed(date('2026-09-30'), limits)).toBe(false)
    expect(dateAllowed(date('2027-01-01'), limits)).toBe(false)
    // A limit that is not a date is no limit, as in the field.
    expect(dateAllowed(date('1999-01-01'), { min: 'soon' })).toBe(true)

    // Every seventh day from the 1st.
    const weekly = { min: '2026-10-01', step: '7' }
    expect(dateAllowed(date('2026-10-08'), weekly)).toBe(true)
    expect(dateAllowed(date('2026-10-09'), weekly)).toBe(false)
    // No min: counted from 1970-01-01, a Thursday.
    expect(dateAllowed(date('2026-10-22'), { step: '7' })).toBe(true)
    expect(dateAllowed(date('2026-10-24'), { step: '7' })).toBe(false)
    expect(dateAllowed(date('2026-10-24'), { step: 'any' })).toBe(true)
  })

  it("offers a date-and-time's days that any of their times reach, and checks the time to the second", () => {
    const limits = { min: '2026-10-24T10:00', max: '2026-10-26T18:30' }
    expect(dateTimeDayAllowed(date('2026-10-24'), limits)).toBe(true)
    expect(dateTimeDayAllowed(date('2026-10-26'), limits)).toBe(true)
    expect(dateTimeDayAllowed(date('2026-10-23'), limits)).toBe(false)
    expect(dateTimeAllowed(date('2026-10-24'), time('09:59'), limits)).toBe(false)
    expect(dateTimeAllowed(date('2026-10-24'), time('10:00'), limits)).toBe(true)
    expect(dateTimeAllowed(date('2026-10-26'), time('18:30'), limits)).toBe(true)
    expect(dateTimeAllowed(date('2026-10-26'), time('18:30:01'), limits)).toBe(false)
    expect(dateTimeAllowed(date('1900-01-01'), time('00:00'), {})).toBe(true)
  })

  it('offers months and weeks within min and max, and on their step', () => {
    expect(monthAllowed({ year: 2026, month: 12 }, { min: '2026-11', max: '2027-02' })).toBe(true)
    expect(monthAllowed({ year: 2026, month: 10 }, { min: '2026-11' })).toBe(false)
    expect(monthAllowed({ year: 2027, month: 3 }, { max: '2027-02' })).toBe(false)
    // Quarterly from January.
    expect(monthAllowed({ year: 2026, month: 4 }, { min: '2026-01', step: '3' })).toBe(true)
    expect(monthAllowed({ year: 2026, month: 5 }, { min: '2026-01', step: '3' })).toBe(false)

    expect(weekAllowed({ year: 2026, week: 43 }, { min: '2026-W40', max: '2026-W45' })).toBe(true)
    expect(weekAllowed({ year: 2026, week: 46 }, { max: '2026-W45' })).toBe(false)
    // Across a year end: 2026-W52, 2026-W53, then 2027-W01.
    expect(weekAllowed({ year: 2027, week: 1 }, { min: '2026-W53', step: '1' })).toBe(true)
    expect(weekAllowed({ year: 2027, week: 1 }, { min: '2026-W52', step: '2' })).toBe(true)
    expect(weekAllowed({ year: 2026, week: 53 }, { min: '2026-W52', step: '2' })).toBe(false)
  })

  it('reads a time range whose min is after its max as one across midnight, as HTML does', () => {
    const day = { min: '09:00', max: '17:30' }
    expect(timeAllowed(time('09:00'), day)).toBe(true)
    expect(timeAllowed(time('17:31'), day)).toBe(false)
    const night = { min: '22:00', max: '06:00' }
    expect(timeAllowed(time('23:15'), night)).toBe(true)
    expect(timeAllowed(time('05:59'), night)).toBe(true)
    expect(timeAllowed(time('12:00'), night)).toBe(false)
    expect(timeAllowed(time('12:00'), {})).toBe(true)
  })

  it('shows minutes by a step of whole minutes, and seconds when the step or the value has them', () => {
    expect(timeColumns(undefined, undefined)).toEqual({ minuteStep: 1, showSeconds: false, secondStep: 1 })
    expect(timeColumns('900', undefined)).toEqual({ minuteStep: 15, showSeconds: false, secondStep: 1 })
    expect(timeColumns('3600', undefined)).toEqual({ minuteStep: 60, showSeconds: false, secondStep: 1 })
    // Seven minutes does not divide an hour: every minute, as the field accepts what it accepts.
    expect(timeColumns('420', undefined)).toEqual({ minuteStep: 1, showSeconds: false, secondStep: 1 })
    expect(timeColumns('30', undefined)).toEqual({ minuteStep: 1, showSeconds: true, secondStep: 30 })
    expect(timeColumns('1', undefined)).toEqual({ minuteStep: 1, showSeconds: true, secondStep: 1 })
    expect(timeColumns('90', undefined)).toEqual({ minuteStep: 1, showSeconds: true, secondStep: 1 })
    expect(timeColumns('any', undefined)).toEqual({ minuteStep: 1, showSeconds: false, secondStep: 1 })
    // A value with seconds keeps them on screen.
    expect(timeColumns(undefined, time('10:00:15')).showSeconds).toBe(true)
  })

  it("lays out a month as six weeks from the week's first day", () => {
    // October 2026 starts on a Thursday.
    const sunday = monthGrid({ year: 2026, month: 10 }, 0)
    expect(sunday).toHaveLength(42)
    expect(formatDate(sunday[0]!)).toBe('2026-09-27')
    expect(formatDate(sunday[41]!)).toBe('2026-11-07')
    const monday = monthGrid({ year: 2026, month: 10 }, 1)
    expect(formatDate(monday[0]!)).toBe('2026-09-28')
    // A month starting on the week's first day starts the grid.
    expect(formatDate(monthGrid({ year: 2026, month: 2 }, 0)[0]!)).toBe('2026-02-01')
  })

  it('writes a colour as the field holds it, lower case and six digits', () => {
    expect(normalizeColor('#1E90FF')).toBe('#1e90ff')
    expect(normalizeColor('abc')).toBe('#aabbcc')
    expect(normalizeColor(' #ABC ')).toBe('#aabbcc')
    for (const bad of ['', '#12345', '#ggg', 'red', 'rgb(0,0,0)', '#1e90ff80', undefined]) {
      expect(normalizeColor(bad), String(bad)).toBeUndefined()
    }
  })
})
