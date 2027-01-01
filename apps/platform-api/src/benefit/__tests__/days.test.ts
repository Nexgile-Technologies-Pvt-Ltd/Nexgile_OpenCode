import { expect, test } from 'bun:test'
import { daysLater, firstOfMonth, mondayOf, monthsLater } from '../count.ts'
import { weekNumber } from '../report.ts'

test('days, weeks and months', () => {
  expect([daysLater('2026-12-31', 1), daysLater('2028-02-28', 1), firstOfMonth('2026-12-31'), monthsLater('2026-12-31', -2), monthsLater('2026-01-15', -1), monthsLater('2026-12-31', 1)]).toEqual(['2027-01-01', '2028-02-29', '2026-12-01', '2026-10-01', '2025-12-01', '2027-01-01'])
  expect([mondayOf('2026-12-28'), mondayOf('2026-12-31'), mondayOf('2027-01-03'), mondayOf('2027-01-04')]).toEqual(['2026-12-28', '2026-12-28', '2026-12-28', '2027-01-04'])
})
test('the number of a week, also where the year changes', () => {
  expect(['2026-12-28', '2027-01-04', '2025-12-29', '2026-01-05', '2026-10-12', '2020-12-28', '2021-01-04'].map(weekNumber)).toEqual([53, 1, 1, 2, 42, 53, 1])
})
