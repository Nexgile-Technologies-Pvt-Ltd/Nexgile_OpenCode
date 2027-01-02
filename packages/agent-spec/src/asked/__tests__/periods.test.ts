import { expect, test } from 'bun:test'
import { dayMoved, periodOf, unitAround } from '../periods.ts'

const days = (words: string, today = '2027-06-01') => { const found = periodOf(words, today); return found && `${found.from} ${found.to}` }

test('the days that people name, on a day in the middle of a year', () => {
  for (const [words, wanted] of [
    ['today', '2027-06-01 2027-06-01'], ['yesterday', '2027-05-31 2027-05-31'], ['tomorrow', '2027-06-02 2027-06-02'], ['this week', '2027-05-31 2027-06-06'], ['last week', '2027-05-24 2027-05-30'], ['next week', '2027-06-07 2027-06-13'],
    ['this month', '2027-06-01 2027-06-30'], ['last month', '2027-05-01 2027-05-31'], ['last 3 months', '2027-03-01 2027-05-31'], ['next 2 months', '2027-07-01 2027-08-31'], ['this quarter', '2027-04-01 2027-06-30'], ['last quarter', '2027-01-01 2027-03-31'],
    ['this year', '2027-01-01 2027-12-31'], ['last year', '2026-01-01 2026-12-31'], ['last 2 years', '2025-01-01 2026-12-31'], ['last 30 days', '2027-05-02 2027-05-31'], ['last 2 weeks', '2027-05-17 2027-05-30'],
    ['this year to date', '2027-01-01 2027-06-01'], ['last year to date', '2026-01-01 2026-06-01'], ['this month to date', '2027-06-01 2027-06-01'], ['last month to date', '2027-05-01 2027-05-01'], ['this quarter to date', '2027-04-01 2027-06-01'], ['last quarter to date', '2027-01-01 2027-03-01'],
    ['last month, a year before', '2026-05-01 2026-05-31'], ['last quarter, 2 years before', '2025-01-01 2025-03-31'], ['this week, one week earlier', '2027-05-24 2027-05-30'], ['LAST_Month', '2027-05-01 2027-05-31'], ['  previous   month ', '2027-05-01 2027-05-31'],
    ['2026', '2026-01-01 2026-12-31'], ['2026-02', '2026-02-01 2026-02-28'], ['2028-02', '2028-02-01 2028-02-29'], ['2026-Q3', '2026-07-01 2026-09-30'], ['2026-W01', '2025-12-29 2026-01-04'], ['2026-W53', '2026-12-28 2027-01-03'], ['2026-03-31', '2026-03-31 2026-03-31'],
    ['2026-01 to 2026-03', '2026-01-01 2026-03-31'], ['2026-01-05..2026-01-09', '2026-01-05 2026-01-09'], ['2026-11 to last month', '2026-11-01 2027-05-31'],
  ] as const) expect([words, days(words)]).toEqual([words, wanted])
})

test('the first of January, the last day of a long month, and the 29th of February', () => {
  for (const [today, words, wanted] of [
    ['2027-01-01', 'last month', '2026-12-01 2026-12-31'], ['2027-01-01', 'last week', '2026-12-21 2026-12-27'], ['2027-01-01', 'this week', '2026-12-28 2027-01-03'], ['2027-01-01', 'last quarter', '2026-10-01 2026-12-31'], ['2027-01-01', 'last year to date', '2026-01-01 2026-01-01'], ['2027-01-01', 'yesterday', '2026-12-31 2026-12-31'],
    ['2028-02-29', 'last month', '2028-01-01 2028-01-31'], ['2028-02-29', 'this month', '2028-02-01 2028-02-29'], ['2028-02-29', 'this month, a year before', '2027-02-01 2027-02-28'], ['2028-02-29', 'today, a year before', '2027-02-28 2027-02-28'], ['2028-02-29', 'last year to date', '2027-01-01 2027-02-28'],
    ['2027-03-31', 'last month to date', '2027-02-01 2027-02-28'], ['2027-03-31', 'last month', '2027-02-01 2027-02-28'], ['2027-02-28', 'this month, 1 year before', '2026-02-01 2026-02-28'], ['2029-02-28', 'this month, a year before', '2028-02-01 2028-02-29'],
  ] as const) expect([today, words, days(words, today)]).toEqual([today, words, wanted])
})

test('so many days, weeks or months of which today is the last', () => {
  for (const [today, words, days] of [
    ['2026-12-31', 'last 90 days to date', '2026-10-03 2026-12-31'], ['2026-12-31', 'last 1 day to date', '2026-12-31 2026-12-31'], ['2026-12-31', 'last 2 weeks to date', '2026-12-18 2026-12-31'],
    // a month up to the last day of a short one is that month, and the 31st of May has no day twice
    ['2027-02-28', 'last 1 month to date', '2027-02-01 2027-02-28'], ['2027-05-31', 'last 3 months to date', '2027-03-01 2027-05-31'], ['2027-02-28', 'past 1 year to date', '2026-03-01 2027-02-28'],
    ['2026-12-31', 'last 90 days to date, a year before', '2025-10-03 2025-12-31'],
  ] as const) expect([today, words, Object.values(periodOf(words, today) ?? {}).join(' ')]).toEqual([today, words, days])
  // without it they end before today, as ever
  expect(periodOf('last 90 days', '2026-12-31')).toEqual({ from: '2026-10-02', to: '2026-12-30' })
  expect(periodOf('last 9999 years to date', '2026-12-31')).toBeNull()
})

test('words that name no days', () => {
  for (const words of ['', 'soon', 'last', 'last 0 months', 'this 2 months', 'next year to date', 'next 2 years to date', 'this 2 years to date', 'last 0 days to date', '2026-13', '2026-02-30', '2026-Q5', '2026-W00', '2027-W53', '0000', '0000-01-01', '26', '2026-03 to 2026-01', '2026 to', 'a year before', 'last month, 2000 years before', 'last 9999 years', "last month' or 1=1", '31.12.2026', 'Q3 2026']) expect([words, days(words)]).toEqual([words, null])
})

test('a day so much later, and the unit around a day', () => {
  expect([dayMoved('2027-01-31', 'month', 1), dayMoved('2028-02-29', 'year', -1), dayMoved('2027-05-31', 'quarter', -1), dayMoved('2027-05-31', 'week', 2), dayMoved('9999-12-31', 'day', 1)]).toEqual(['2027-02-28', '2027-02-28', '2027-02-28', '2027-06-14', null])
  expect([unitAround('2026-01-01', 'week'), unitAround('2027-06-01', 'quarter')]).toEqual([{ from: '2025-12-29', to: '2026-01-04' }, { from: '2027-04-01', to: '2027-06-30' }])
})
