import { expect, test } from 'bun:test'
import { acrossOf, monthOf } from '../across.ts'

test('what packages used of each other is known by the name of the package, and only where there is something', () => {
  const across = (others: object[], calledBy: object[]) => ({ title: null, others, calledBy })
  const lines = [{ package: 'offers', across: across([{ package: 'credit' }], []) }, { package: 'credit', across: across([], [{ package: 'offers' }]) }, { package: 'refund', across: across([], []) }, { package: null }]
  expect(Object.keys(acrossOf({ lines } as never))).toEqual(['offers', 'credit'])
})

test('it is known of a month, whole or until today, and of no other days', () => {
  const today = '2026-12-30'
  const month = (time: Parameters<typeof monthOf>[0], from: string, to: string) => monthOf(time, { from, to }, today)
  expect(month({ month: '2026-11' }, '2026-11-01', '2026-11-30')).toBe('2026-11')
  expect([month({ name: 'this_month' }, '2026-12-01', today), month({ name: 'last_month' }, '2026-11-01', '2026-11-30'), month({ name: 'last_quarter' }, '2026-07-01', '2026-09-30')]).toEqual(['2026-12', '2026-11', null])
  expect([month({ from: '2026-11-01', to: '2026-11-30' }, '2026-11-01', '2026-11-30'), month({ from: '2026-12-01', to: today }, '2026-12-01', today)]).toEqual(['2026-11', '2026-12'])
  expect([month({ from: '2026-11-01', to: '2026-11-29' }, '2026-11-01', '2026-11-29'), month({ from: '2026-10-01', to: '2026-11-30' }, '2026-10-01', '2026-11-30'), month({ from: '2026-11-02', to: '2026-11-30' }, '2026-11-02', '2026-11-30')]).toEqual([null, null, null])
})
