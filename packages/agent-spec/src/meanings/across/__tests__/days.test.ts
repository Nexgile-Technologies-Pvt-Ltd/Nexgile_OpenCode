/** Numbers that look back from a day: which days count, and which lines a split by time has. */
import { describe, expect, test } from 'bun:test'
import { NumberSchema, readPart } from '../../../schema/index.ts'
import { backFrom, checkAcross, daysOfPart, linesBack } from '../index.ts'
import { company, number } from './company.ts'

const TODAY = '2026-12-31'

describe('the days up to one', () => {
  test('are so many, and the last one is the day itself', () => {
    for (const [length, to, from] of [
      ['90 days', '2026-12-31', '2026-10-03'], ['1 day', '2026-12-31', '2026-12-31'], ['2 weeks', '2026-12-31', '2026-12-18'], ['12 months', '2026-12-31', '2026-01-01'], ['1 year', '2024-02-28', '2023-03-01'],
      // a month up to the 28th of February of a year without a 29th is the whole February
      ['1 month', '2026-02-28', '2026-02-01'], ['1 month', '2026-03-30', '2026-03-01'], ['1 month', '2026-04-30', '2026-04-01'], ['1 year', '2024-02-29', '2023-03-01'], ['1 quarter', '2026-03-31', '2026-01-01'], ['9999 years', '2026-12-31', '0001-01-01'],
    ] as const) expect([length, to, backFrom(length, to)]).toEqual([length, to, { from, to }])
  })
  test('end today where the time is not over yet, and are untouched for a number that does not look back', () => {
    expect(daysOfPart({ looksBack: '90 days' }, [{ from: '2026-01-01', to: '2027-12-31' }], TODAY)).toEqual([{ from: '2026-10-03', to: TODAY }])
    expect(daysOfPart({ looksBack: '90 days' }, null, TODAY)).toEqual([{ from: '2026-10-03', to: TODAY }])
    // a day that is still to come stays the day that somebody asked for
    expect(daysOfPart({ looksBack: '1 day' }, [{ from: '2027-01-05', to: '2027-01-05' }], TODAY)).toEqual([{ from: '2027-01-05', to: '2027-01-05' }])
    for (const days of [null, [{ from: '2026-01-01', to: '2027-12-31' }]]) expect(daysOfPart({}, days, TODAY)).toEqual(days)
  })
})

describe('its lines by time', () => {
  const lines = (day: 'day' | 'week' | 'month' | 'quarter' | 'year', ...days: [string, string][]) => linesBack({ looksBack: '90 days' }, { day, days: days.map(([from, to]) => ({ from, to })) }, TODAY)?.map(({ word, to }) => `${word} ${to}`)
  test('have the last day of each span', () => {
    expect(lines('month', ['2026-10-15', '2027-03-31'])).toEqual(['2026-10 2026-10-31', '2026-11 2026-11-30', '2026-12 2026-12-31'])
    expect(lines('month', ['2026-10-15', '2026-11-10'])).toEqual(['2026-10 2026-10-31', '2026-11 2026-11-10'])
    expect(lines('quarter', ['2025-11-01', '2026-06-30'])).toEqual(['2025-Q4 2025-12-31', '2026-Q1 2026-03-31', '2026-Q2 2026-06-30'])
    expect(lines('year', ['2024-01-01', '2026-12-31'])).toEqual(['2024 2024-12-31', '2025 2025-12-31', '2026 2026-12-31'])
    expect(lines('day', ['2026-12-31', '2026-12-31'], ['2025-12-31', '2025-12-31'])).toEqual(['2026-12-31 2026-12-31', '2025-12-31 2025-12-31'])
    // the first days of 2027 lie in the last week of 2026, and the last ones of 2024 in the first week of 2025
    expect(linesBack({ looksBack: '1 day' }, { day: 'week', days: [{ from: '2026-12-28', to: '2027-01-05' }] }, '2027-02-01')).toEqual([{ word: '2026-W53', to: '2027-01-03' }, { word: '2027-W01', to: '2027-01-05' }])
    expect(lines('week', ['2024-12-30', '2025-01-05'])).toEqual(['2025-W01 2025-01-05'])
  })
  test('come to an end, also for many days', () => {
    expect(lines('day', ['0001-01-01', '2026-12-31'])).toHaveLength(13)
    expect(linesBack({}, { day: 'month', days: null }, TODAY)).toBeNull()
    expect(linesBack({ looksBack: '90 days' }, { day: null, days: null }, TODAY)).toBeNull()
  })
})

describe('in its file', () => {
  const says = (more: Record<string, unknown>): string[] => { const read = readPart(NumberSchema, { ...number('active', {}), object: undefined, thing: 'order', formula: 'count()', day: 'ordered_on', looks_back: '90 days', ...more }); return read.ok ? [] : read.problems.map(({ message }) => message) }
  test('stands a length of time, a thing and a day, and the known answer has one too', () => {
    expect(says({})).toEqual([])
    expect(says({ looks_back: '12 months', known: { from: '2026-12-31', to: '2026-12-31', is: '4' } })).toEqual([])
    for (const wrong of ['90', '0 days', 'ninety days', '90 days ago', 90]) expect(says({ looks_back: wrong })).toHaveLength(1)
    expect(says({ day: undefined }).join()).toContain('Name the field with "day".')
    expect(says({ thing: undefined, object: 'order' }).join()).toContain('Only a number over a thing can look back.')
    expect(says({ known: { is: '4' } }).join()).toContain('so its known answer has one')
  })
  test('is refused for a number that is made of other ones alone, because it would change nothing', () => {
    const map = company()
    map.numbers['claims-per-thousand'] = number('claims-per-thousand', { title: 'Claims for each 1,000 orders', thing: 'customer', formula: '1000 * claims / orders', day: 'claim.written_at', looks_back: '90 days' })
    expect(checkAcross('claims-per-thousand', map).problems.map(({ path, message }) => `${path.join('.')}: ${message}`)).toEqual(['looks_back: It is made of other numbers alone, and each of them looks back as its own file says. Take "looks_back" out here, and write it there.'])
  })
})
