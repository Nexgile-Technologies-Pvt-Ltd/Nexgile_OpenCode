/** How much the age of a document counts (KNW-9). */
import { describe, expect, test } from 'bun:test'
import { AGE_WORDS, ageAsked, askedAs, type AgeSetting, dayAt, dayOfField, USUAL_FLOOR, valuesOfField, weightAt } from '../age.ts'

const TODAY = '2026-12-31'
const HALF = { days: 90, floor: 0.3 }

describe('the weight', () => {
  test('half as much after so many days, and never less than the floor', () => {
    expect(weightAt(TODAY, TODAY, HALF)).toBe(1)
    expect(weightAt('2026-10-02', TODAY, HALF)).toBeCloseTo(0.5, 10)
    expect(weightAt('2026-11-16', TODAY, HALF)).toBeCloseTo(Math.SQRT1_2, 10)
    // 180 days would be 0.25
    expect(weightAt('2026-07-04', TODAY, HALF)).toBe(0.3)
    expect(weightAt('1970-01-01', TODAY, HALF)).toBe(0.3)
  })
  test('older is never more, for every number of days', () => {
    for (const days of [1, 90, 400, 36_500]) {
      const all = Array.from({ length: 800 }, (_, i) => weightAt(new Date(Date.parse(TODAY) - i * 5 * 86_400_000).toISOString().slice(0, 10), TODAY, { days, floor: 0.05 }))
      expect(all.every((one, i) => i === 0 || one <= all[i - 1]!)).toBe(true)
      expect(Math.min(...all)).toBeGreaterThanOrEqual(0.05)
    }
  })
  test('a document without a day lies in the middle, and one whose day is still to come counts as the oldest', () => {
    expect(weightAt(null, TODAY, HALF)).toBeCloseTo(0.65, 10)
    expect(weightAt('2027-01-01', TODAY, HALF)).toBe(0.3)
    expect(weightAt('2027-01-01', '2027-01-01', HALF)).toBe(1)
  })
  test('an hour of the clock that is put forward or back is no day', () => {
    expect(weightAt('2026-03-28', '2026-03-30', { days: 2, floor: 0.1 })).toBeCloseTo(0.5, 10)
  })
})

describe('the day of a field', () => {
  test('a day of the calendar, with or without a time', () => {
    expect(['2027-01-31', ' 2027-01-31 ', '2027-01-31T10:00:00Z', '2027-01-31 10:00', '２０２７-01-31'].map(dayAt)).toEqual(Array.from({ length: 5 }, () => '2027-01-31'))
    expect(['2024-02-29'].map(dayAt)).toEqual(['2024-02-29'])
  })
  test('no year, no such day and other words are no day', () => {
    expect(['31 January', '31.01.2027', '2027-02-29', '2027-13-01', '2027-01', '01-31', 'always', '', '2027-01-311', 'from 2027-01-31', '12027-01-31'].map(dayAt)).toEqual(Array.from({ length: 11 }, () => null))
  })
  test('of several days the newest that has come, else the next one', () => {
    expect(dayOfField(['2025-01-01', '2026-06-01', '2027-01-01'], TODAY)).toBe('2026-06-01')
    expect(dayOfField(['2028-01-01', '2027-01-01'], TODAY)).toBe('2027-01-01')
    expect(dayOfField([TODAY, '2026-01-01'], TODAY)).toBe(TODAY)
    expect([dayOfField([], TODAY), dayOfField(['soon'], TODAY)]).toEqual([null, null])
  })
  test('the name of a field is the same in small and capital letters', () => {
    expect(valuesOfField({ 'Valid From': ['2026-01-01'], 'valid from ': ['2025-01-01'], country: ['DE'] }, 'VALID FROM')).toEqual(['2026-01-01', '2025-01-01'])
    expect(valuesOfField({ country: ['DE'] }, 'valid from')).toEqual([])
  })
})

describe('what a read says for one search', () => {
  const BASE: AgeSetting = { days: 400, floor: 0.5, day: 'field', field: 'valid from' }
  test('nothing: as in the settings of the base', () => {
    expect([ageAsked(undefined, BASE), ageAsked(undefined, null)]).toEqual([BASE, null])
  })
  test('not at all wins over the settings', () => {
    expect(ageAsked({ counts: 'not_at_all' }, BASE)).toBeNull()
  })
  test('a word stands for two numbers, and the day stays the one of the base', () => {
    expect(ageAsked({ counts: 'much' }, BASE)).toEqual({ ...AGE_WORDS.much, day: 'field', field: 'valid from' })
    expect(ageAsked({ counts: 'a_little' }, null)).toEqual({ ...AGE_WORDS.a_little, day: 'changed', field: null })
  })
  test('the settings of a base, written as a read has them, mean the same', () => {
    for (const age of [BASE, { ...BASE, day: 'made' as const, field: null }, null]) expect(ageAsked(askedAs(age), { days: 1, floor: 0.1, day: 'changed', field: null })).toEqual(age)
  })
  test('own numbers and an own day', () => {
    expect(ageAsked({ half_after_days: 30, day: 'made' }, BASE)).toEqual({ days: 30, floor: USUAL_FLOOR, day: 'made', field: null })
    expect(ageAsked({ half_after_days: 30, never_below: 0.8, field: 'from' }, null)).toEqual({ days: 30, floor: 0.8, day: 'field', field: 'from' })
  })
})
