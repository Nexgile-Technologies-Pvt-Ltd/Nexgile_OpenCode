/** Which days, weeks or months have no line, although they were asked for. Each of them is worked out here by hand. Today is 2027-06-01. */
import { describe, expect, test } from 'bun:test'
import { type AnswerLine, timesWithoutLine } from '../index.ts'
import { nameOfUnit, periodOf } from '../periods.ts'
import { asked } from './world.ts'

const gone = (query: string, names: Array<string | null>, { isMore = false, today }: { isMore?: boolean; today?: string } = {}) => timesWithoutLine(asked(query, undefined, today), names.map((name): AnswerLine => [name, '1.00']), isMore)
const by = (unit: string, where: string) => `select date_trunc('${unit}', order_day), turnover from order${where && ` where ${where}`} group by 1`

describe('a time without a line', () => {
  test('is named: in the middle, and at both ends of what was asked for', () => {
    const DAYS = by('day', "during(order_day, '2026-11-28 to 2026-12-02')")
    expect(gone(DAYS, ['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-02'])).toEqual(['Nothing was found for "2026-12-01".'])
    expect(gone(DAYS, ['2026-11-30'])).toEqual(['Nothing was found for "2026-11-28", "2026-11-29", "2026-12-01", "2026-12-02".'])
    expect(gone(DAYS, ['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02'])).toEqual([])
    expect(gone(by('month', "during(order_day, '2026')"), ['2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-10', '2026-11', '2026-12'])).toEqual(['Nothing was found for "2026-01", "2026-09".'])
    expect(gone(by('quarter', "order_day >= '2026-01-01' and order_day < '2027-01-01'"), ['2026-Q4', '2026-Q1'])).toEqual(['Nothing was found for "2026-Q2", "2026-Q3".'])
    expect(gone('select year(order_day), turnover from order group by 1', ['2022', '2025'])).toEqual(['Nothing was found for "2023", "2024".'])
    // two weeks over the end of a year that has 53 of them
    expect(gone(by('week', ''), ['2026-W52', '2027-W02'])).toEqual(['Nothing was found for "2026-W53", "2027-W01".'])
    // the year, as many people write it
    expect(gone(by('month', 'year(order_day) = 2026'), ['2026-02', ...['03', '04', '05', '06', '07', '08', '09', '10', '11', '12'].map((one) => `2026-${one}`)])).toEqual(['Nothing was found for "2026-01".'])
  })
  test('is counted when there are many of them', () => {
    expect(gone(by('day', "during(order_day, '2026')"), ['2026-01-05', '2026-12-30'])).toEqual(['Nothing was found for 363 of 365 from "2026-01-01" to "2026-12-31", so they have no line.'])
  })
  test('is not one that is still to come, or that was asked for only in part', () => {
    // today is the first of June: of this month nothing is over, and of this year five months
    expect(gone(by('month', "during(order_day, 'this year')"), ['2027-01', '2027-02', '2027-04'])).toEqual(['Nothing was found for "2027-03", "2027-05".'])
    expect(gone(by('day', "during(order_day, '2027-05-30 to 2027-06-03')"), ['2027-05-30'])).toEqual(['Nothing was found for "2027-05-31".'])
    // what is there is there, also for a day that is still to come
    expect(gone(by('day', "during(order_day, '2027-05-31 to 2027-06-30')"), ['2027-05-31', '2027-06-03'])).toEqual(['Nothing was found for "2027-06-01", "2027-06-02".'])
    // November 2026 begins on a Sunday and ends on a Monday: of its first and last week it has one day each
    expect(gone(by('week', "during(order_day, '2026-11')"), ['2026-W45', '2026-W46', '2026-W48'])).toEqual(['Nothing was found for "2026-W47".'])
  })
  test('is none before the first line or behind the last one where the answer says already how far its source goes', () => {
    const DAYS = by('day', "during(order_day, '2026-11-26 to 2026-12-02')"), lines: AnswerLine[] = ['2026-11-28', '2026-11-30'].map((name) => [name, '1.00'])
    expect(timesWithoutLine(asked(DAYS), lines, false, { end: true })).toEqual(['Nothing was found for "2026-11-26", "2026-11-27", "2026-11-29".'])
    expect(timesWithoutLine(asked(DAYS), lines, false, { begin: true })).toEqual(['Nothing was found for "2026-11-29", "2026-12-01", "2026-12-02".'])
    expect(timesWithoutLine(asked(DAYS), lines, false, { begin: true, end: true })).toEqual(['Nothing was found for "2026-11-29".'])
  })
  test('is said of no answer that leaves lines out on purpose', () => {
    const [FIRST, LAST] = ['2026-11-27', '2026-11-30']
    for (const where of ["weekday(order_day) < 6 and during(order_day, '2026-11')", 'month(order_day) = 11', "during(order_day, '2026-11-27', '2026-11-30')", "order_day <> '2026-11-28'", "not during(order_day, '2026-11-28')"]) expect([where, gone(by('day', where), [FIRST, LAST])]).toEqual([where, []])
    expect(gone(`${by('day', '')} having turnover > 1000`, [FIRST, LAST])).toEqual([])
    expect(gone(by('day', ''), [FIRST, LAST], { isMore: true })).toEqual([])
    expect(gone(by('day', ''), [])).toEqual([])
    // a month of every year, and a list without any time
    expect(gone('select month(order_day), turnover from order group by 1', ['1', '3'])).toEqual([])
    expect(gone('select region, turnover from order group by 1', ['North', 'South'])).toEqual([])
    // two times beside each other: nobody can say which of them has no line
    expect(timesWithoutLine(asked("select date_trunc('month', order_day), date_trunc('day', order_day), turnover from order group by 1, 2"), [['2026-11', '2026-11-27', '1'], ['2026-11', '2026-11-30', '1']], false)).toEqual([])
  })
  test('goes by every line of a list with more than a time in it, and a row without a day is none of them', () => {
    const query = "select region, date_trunc('month', order_day), turnover from order where during(order_day, '2026-Q1') group by 1, 2"
    expect(timesWithoutLine(asked(query), [['North', '2026-01', '1'], ['South', '2026-03', '1'], ['South', null, '1']], false)).toEqual(['Nothing was found for "2026-02".'])
  })
  test('over a thousand years ends', () => {
    expect(gone(by('day', ''), ['1900-01-01', '9999-12-31'])).toEqual([])
    expect(gone(by('year', ''), ['0001', '9999'])).toEqual([])
  })
})

test('a unit has the name by which it is found again', () => {
  for (const [unit, from, name] of [['day', '2026-11-30', '2026-11-30'], ['week', '2026-12-28', '2026-W53'], ['week', '2024-12-30', '2025-W01'], ['week', '2027-01-04', '2027-W01'], ['month', '2026-02-01', '2026-02'], ['quarter', '2026-10-01', '2026-Q4'], ['year', '2026-01-01', '2026']] as const) {
    expect(nameOfUnit(from, unit)).toBe(name)
    expect(periodOf(name, '2027-06-01')?.from).toBe(from)
  }
})
