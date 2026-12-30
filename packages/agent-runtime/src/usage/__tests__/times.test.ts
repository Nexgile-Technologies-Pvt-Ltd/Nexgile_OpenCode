import { describe, expect, test } from 'bun:test'
import { dayAfter } from '../../ledger/window.ts'
import { type Days, daysBeside, daysIn, daysOf, daysOfMonth, monthsLater, USE_TIMES, type UseTime } from '../times.ts'

const said = ({ from, to }: Days): string => `${from} ${to}`
const on = (today: string) => ({
  days: (time: UseTime) => said(daysOf(time, today)),
  before: (time: UseTime) => said(daysBeside('before', time, daysOf(time, today), today)),
  yearAgo: (time: UseTime) => said(daysBeside('year_ago', time, daysOf(time, today), today)),
})

describe('a time with a name', () => {
  test('on a Wednesday at the end of a year with 53 weeks', () => {
    const { days, before, yearAgo } = on('2026-12-30')
    expect(Object.fromEntries(USE_TIMES.map((time) => [time, [days(time), before(time), yearAgo(time)]]))).toEqual({
      today: ['2026-12-30 2026-12-30', '2026-12-29 2026-12-29', '2025-12-30 2025-12-30'],
      yesterday: ['2026-12-29 2026-12-29', '2026-12-28 2026-12-28', '2025-12-29 2025-12-29'],
      // the 53rd week: it began on Monday, 28 December, and 52 weeks before it was the first one of 2026
      this_week: ['2026-12-28 2026-12-30', '2026-12-21 2026-12-23', '2025-12-29 2025-12-31'],
      last_week: ['2026-12-21 2026-12-27', '2026-12-14 2026-12-20', '2025-12-22 2025-12-28'],
      '7_days': ['2026-12-24 2026-12-30', '2026-12-17 2026-12-23', '2025-12-24 2025-12-30'],
      '30_days': ['2026-12-01 2026-12-30', '2026-11-01 2026-11-30', '2025-12-01 2025-12-30'],
      '90_days': ['2026-10-02 2026-12-30', '2026-07-04 2026-10-01', '2025-10-02 2025-12-30'],
      this_month: ['2026-12-01 2026-12-30', '2026-11-01 2026-11-30', '2025-12-01 2025-12-30'],
      last_month: ['2026-11-01 2026-11-30', '2026-10-01 2026-10-31', '2025-11-01 2025-11-30'],
      this_quarter: ['2026-10-01 2026-12-30', '2026-07-01 2026-09-30', '2025-10-01 2025-12-30'],
      last_quarter: ['2026-07-01 2026-09-30', '2026-04-01 2026-06-30', '2025-07-01 2025-09-30'],
      '6_months': ['2026-07-01 2026-12-30', '2026-01-01 2026-06-30', '2025-07-01 2025-12-30'],
      '12_months': ['2026-01-01 2026-12-30', '2025-01-01 2025-12-30', '2025-01-01 2025-12-30'],
    })
  })

  test('the week over New Year is one week', () => {
    const { days, before, yearAgo } = on('2027-01-02')
    expect([days('this_week'), before('this_week'), yearAgo('this_week')]).toEqual(['2026-12-28 2027-01-02', '2026-12-21 2026-12-26', '2025-12-29 2026-01-03'])
    expect(on('2027-01-04').days('last_week')).toBe('2026-12-28 2027-01-03')
    expect(on('2027-01-03').days('this_quarter')).toBe('2027-01-01 2027-01-03')
    expect(on('2027-01-03').before('this_quarter')).toBe('2026-10-01 2026-10-03')
  })

  test('on the first day of a month, a quarter and a week', () => {
    // Monday, 1 February 2027
    const { days, before } = on('2027-02-01')
    expect([days('this_month'), before('this_month')]).toEqual(['2027-02-01 2027-02-01', '2027-01-01 2027-01-01'])
    expect([days('this_week'), before('this_week')]).toEqual(['2027-02-01 2027-02-01', '2027-01-25 2027-01-25'])
    expect([on('2027-04-01').days('this_quarter'), on('2027-04-01').before('this_quarter')]).toEqual(['2027-04-01 2027-04-01', '2027-01-01 2027-01-01'])
    // seven days are seven days, also when they begin on the first of a month
    expect([on('2027-02-07').days('7_days'), on('2027-02-07').before('7_days')]).toEqual(['2027-02-01 2027-02-07', '2027-01-25 2027-01-31'])
  })

  test('months that have no 29th, 30th or 31st', () => {
    expect(on('2028-02-29').yearAgo('this_month')).toBe('2027-02-01 2027-02-28')
    expect(on('2028-03-31').before('this_month')).toBe('2028-02-01 2028-02-29')
    expect(on('2027-03-30').before('this_month')).toBe('2027-02-01 2027-02-28')
    // until the 28th, February is over, and the month before it is not cut there
    expect(on('2027-02-28').before('this_month')).toBe('2027-01-01 2027-01-31')
    expect(on('2027-03-01').days('12_months')).toBe('2026-04-01 2027-03-01')
    expect(on('2027-08-31').days('6_months')).toBe('2027-03-01 2027-08-31')
  })

  test('over eight years, each time ends today or before, has at least one day, and the one before it ends right before it or has as many days', () => {
    for (let day = '2024-01-01'; day < '2032-01-01'; day = dayAfter(day, 1)) {
      for (const time of USE_TIMES) {
        const days = daysOf(time, day)
        const before = daysBeside('before', time, days, day)
        if (days.to > day || daysIn(days) < 1 || daysIn(before) < 1 || before.to >= days.from) throw new Error(`${day} ${time}: ${said(days)} beside ${said(before)}`)
        const isWhole = !['this_month', 'last_month', 'this_quarter', 'last_quarter', '6_months', '12_months'].includes(time)
        if (isWhole && daysIn(before) !== daysIn(days)) throw new Error(`${day} ${time}: ${said(days)} beside ${said(before)}`)
        const yearAgo = daysBeside('year_ago', time, days, day)
        if (yearAgo.to >= days.from && !time.startsWith('12')) throw new Error(`${day} ${time}: ${said(days)} beside ${said(yearAgo)}`)
        if (time.endsWith('_week') && (new Date(yearAgo.from).getUTCDay() !== 1 || daysIn(yearAgo) !== daysIn(days))) throw new Error(`${day} ${time}: ${said(yearAgo)}`)
      }
    }
  })
})

describe('two days that somebody chooses', () => {
  const beside = (from: string, to: string, today = '2026-12-30') => [said(daysBeside('before', null, { from, to }, today)), said(daysBeside('year_ago', null, { from, to }, today))]
  test('as many days before, and whole months beside whole months', () => {
    expect(beside('2026-12-03', '2026-12-05')).toEqual(['2026-11-30 2026-12-02', '2025-12-03 2025-12-05'])
    expect(beside('2026-10-01', '2026-11-30')).toEqual(['2026-08-01 2026-09-30', '2025-10-01 2025-11-30'])
    expect(beside('2026-01-01', '2026-12-31', '2027-02-02')).toEqual(['2025-01-01 2025-12-31', '2025-01-01 2025-12-31'])
    // until today: the month that runs stands beside the same days of the one before
    expect(beside('2026-11-01', '2026-12-30')).toEqual(['2026-09-01 2026-10-30', '2025-11-01 2025-12-30'])
    // one day that is the first of a month is a day
    expect(beside('2026-12-01', '2026-12-01')).toEqual(['2026-11-30 2026-11-30', '2025-12-01 2025-12-01'])
    // a whole week, beside weeks
    expect(beside('2026-12-07', '2026-12-20')).toEqual(['2026-11-23 2026-12-06', '2025-12-08 2025-12-21'])
  })
})

test('a month of the calendar ends today while it runs, and beside it stands the month before', () => {
  expect(daysOfMonth('2026-12', '2026-12-30')).toEqual({ from: '2026-12-01', to: '2026-12-30' })
  expect(daysOfMonth('2026-02', '2026-12-30')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
  expect(daysBeside('before', null, daysOfMonth('2026-03', '2026-12-30'), '2026-12-30')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
  expect(monthsLater('2027-01-31', 1)).toBe('2027-02-28')
})
