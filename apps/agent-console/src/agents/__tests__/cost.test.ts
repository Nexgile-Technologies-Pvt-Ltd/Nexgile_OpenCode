import { expect, test } from 'bun:test'
import { daysLater, daysOf, linesFor, MOST_DAYS, periodOf } from '../cost.ts'

const TODAY = '2026-12-25'
const period = (asked: string) => periodOf(new URLSearchParams(asked), TODAY)

test('the days in the address: a choice goes on with the calendar, and today is in it', () => {
  expect(period('')).toEqual({ from: '2026-12-19', to: TODAY, choice: 7 })
  expect(period('days=1')).toEqual({ from: TODAY, to: TODAY, choice: 1 })
  expect(period('days=30')).toEqual({ from: '2026-11-26', to: TODAY, choice: 30 })
  expect(period('days=90')).toMatchObject({ from: '2026-09-27', choice: 90 })
  for (const days of [7, 30, 90]) expect(daysOf(period(`days=${days}`) as { from: string; to: string })).toHaveLength(days)
})

test('days that a person writes: one alone, the same as a choice, and across the end of a year', () => {
  expect(period('from=2026-12-01&to=2026-12-03')).toEqual({ from: '2026-12-01', to: '2026-12-03', choice: null })
  expect(period('from=2026-12-24')).toEqual({ from: '2026-12-24', to: TODAY, choice: null })
  expect(period('to=2026-12-02')).toEqual({ from: '2026-12-02', to: '2026-12-02', choice: null })
  expect(period(`from=${TODAY}&to=${TODAY}`)).toMatchObject({ choice: 1 })
  expect(period('from=2026-12-19')).toMatchObject({ choice: 7 })
  expect(daysOf({ from: '2027-12-30', to: '2028-01-02' })).toEqual(['2027-12-30', '2027-12-31', '2028-01-01', '2028-01-02'])
  expect(daysOf({ from: '2028-02-28', to: '2028-03-01' })).toHaveLength(3)
})

test('days that the Runtime would refuse are said before it is asked', () => {
  expect(period('from=2026-12-03&to=2026-12-01')).toBe('order')
  expect(period('from=2027-01-01')).toBe('order')
  expect(period(`from=${daysLater(TODAY, 1 - MOST_DAYS)}`)).toMatchObject({ choice: null })
  expect(period(`from=${daysLater(TODAY, -MOST_DAYS)}`)).toBe('long')
})

test('what cannot be read in the address is as if it were not there', () => {
  for (const asked of ['days=2', 'days=x', 'from=2026-02-30', 'from=yesterday', 'to=', 'from=<b>&to=1']) expect(period(asked)).toMatchObject({ choice: 7 })
  expect(period('from=2026-02-30&to=2026-12-02')).toMatchObject({ from: '2026-12-02', to: '2026-12-02' })
})

test('the lines of the chart are round, begin at nothing and end above the dearest day', () => {
  expect(linesFor(0)).toEqual([0])
  expect(linesFor(1.3)).toEqual([0, 0.5, 1, 1.5])
  expect(linesFor(3)).toEqual([0, 1, 2, 3])
  expect(linesFor(0.0045)).toEqual([0, 0.002, 0.004, 0.006])
  expect(linesFor(0.3)).toEqual([0, 0.1, 0.2, 0.3])
  for (const most of [1e-6, 0.00007, 0.018, 0.99, 7, 12.34, 99.99, 1000, 123_456]) {
    const lines = linesFor(most)
    expect(lines.length).toBeWithin(3, 6)
    expect(lines.at(-1)!).toBeGreaterThanOrEqual(most)
    expect(lines.at(-2)!).toBeLessThan(most)
  }
})
