/** "Use the number of the map" (USE-3): what stands in the dialog at first, and what of it a number has. */
import { describe, expect, test } from 'bun:test'
import type { DataPage } from '@nexgile/platform-client'
import { choiceOf, fitting } from '../UseNumberDialog'

const page = ({ title = 'Turnover', question = 'How much is it?', period = null, labels }: { title?: string; question?: string; period?: string | null; labels?: string[] } = {}) =>
  ({ title, look: { question, period }, kept: { points: labels ? { labels, series: [], isCut: false } : null } }) as unknown as DataPage

describe('what the page shows now', () => {
  test('the days that it names, wherever they stand', () => {
    expect(choiceOf(page({ title: 'Turnover last month' }))).toEqual({ during: 'last month', by: null })
    expect(choiceOf(page({ question: 'How much did we sell Last Quarter?' }))).toEqual({ during: 'last quarter', by: null })
    expect(choiceOf(page({ period: 'This year' }))).toEqual({ during: 'this year', by: null })
    expect(choiceOf({ ...page(), kept: null })).toEqual({ during: 'last month', by: null })
  })

  test('a line for each month, quarter, year or day, and none for anything else', () => {
    expect(choiceOf(page({ labels: ['2026-01', '2026-02'] }))).toEqual({ during: 'last 12 months', by: 'month' })
    expect(choiceOf(page({ labels: ['2026-Q1', '2026 Q2'] }))).toEqual({ during: 'last 12 months', by: 'quarter' })
    expect(choiceOf(page({ title: 'This year', labels: ['2025', '2026'] }))).toEqual({ during: 'this year', by: 'year' })
    expect(choiceOf(page({ labels: ['2026-12-01', '2026-12-02'] }))).toEqual({ during: 'last month', by: 'day' })
    for (const labels of [['North', 'South'], ['2026-01', 'later'], ['2026-01']]) expect(choiceOf(page({ labels })).by).toBeNull()
  })
})

describe('what a number has of it', () => {
  const splits = [{ by: 'customer.region', title: 'Region', way: [], isPrivate: false }, { by: 'customer.no', title: 'Number', way: [], isPrivate: true }]
  test('days and months only when it has days, and no field with a line for each single customer', () => {
    expect(fitting({ noDays: null, splits }, { during: 'last month', by: 'month' })).toEqual({ during: 'last month', by: 'month' })
    expect(fitting({ noDays: 'It has no day.', splits }, { during: 'last month', by: 'month' })).toEqual({ during: null, by: null })
    expect(fitting({ noDays: 'It has no day.', splits }, { during: 'last month', by: 'customer.region' })).toEqual({ during: null, by: 'customer.region' })
    expect(fitting({ noDays: null, splits }, { during: null, by: 'customer.no' })).toEqual({ during: null, by: null })
    expect(fitting({ noDays: null, splits: [] }, { during: null, by: 'customer.region' })).toEqual({ during: null, by: null })
  })
})
