import { describe, expect, test } from 'bun:test'
import type { StudioTrendReport } from '@nexgile/platform-client'
import { judgesOf, linesOf, namesThatFit, percentOfScale, piecesOf, pointsOf, scaleOf } from '../values'

type Numbers = NonNullable<StudioTrendReport['read']>['numbers']
const report = (version: number, numbers: Partial<Numbers> | null = {}, more: Partial<StudioTrendReport> = {}): StudioTrendReport => ({
  id: `00000000-0000-7000-8000-${String(version).padStart(12, '0')}`, version, source: 'file', addedAt: '2026-12-01T10:00:00.000Z', counts: true, isKept: true, release: null,
  read: numbers && { testedAt: '2026-12-01T09:00:00.000Z', result: 'passed', numbers: { tests: 10, right: 10, runs: 30, rightRuns: 30, costUsd: 0.01, ms: 1500, judges: [], ...numbers }, changes: null }, ...more,
})
const judge = (title: string, average: number | null, more: Partial<Numbers['judges'][number]> = {}): Numbers['judges'][number] => ({ file: title, title, least: 1, most: 5, judged: 3, good: 2, average, ...more })

describe('the points', () => {
  test('one for each version, the first version first, and the report that counts', () => {
    const reports = [report(3), report(3, { right: 1 }, { counts: false }), report(2), report(1)]
    expect(pointsOf(reports, null).map(({ version }) => version)).toEqual([1, 2, 3])
    expect(pointsOf(reports, 12).at(-1)!.read!.numbers.right).toBe(10)
    expect(pointsOf(Array.from({ length: 30 }, (_, index) => report(30 - index)), 12).map(({ version }) => version)).toEqual([19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30])
  })
  test('each value is the number of its report, and what cannot be read or has no price is a gap', () => {
    const points = [report(1, { tests: 8, right: 6 }), report(2, null), report(3, { costUsd: null, ms: null }), report(4, { tests: 0, right: 0 })]
    expect(linesOf(points, 'right')[0]!.values).toEqual([75, null, 100, null])
    expect(linesOf(points, 'cost')[0]!.values).toEqual([0.01, null, null, 0.01])
    expect(linesOf(points, 'time')[0]!.values).toEqual([1.5, null, null, 1.5])
  })
  test('a judge is one line over its versions, on its own scale, with the title that it has now', () => {
    const points = [report(1, { judges: [judge('Old title', 3, { file: 'tone' })] }), report(2, { judges: [judge('Words', 1, { file: null, least: 0, most: 1 })] }), report(3, { judges: [judge('Tone', 5, { file: 'tone' }), judge('Words', null, { file: null, least: 0, most: 1 })] })]
    expect(judgesOf(points)).toEqual([{ key: 'file tone', title: 'Tone' }, { key: 'title Words', title: 'Words' }])
    expect(linesOf(points, 'judges', ['file tone', 'title Words'])).toEqual([{ key: 'file tone', title: 'Tone', values: [50, null, 100] }, { key: 'title Words', title: 'Words', values: [null, 100, null] }])
    expect(linesOf(points, 'judges', ['title Words']).map(({ key }) => key)).toEqual(['title Words'])
    expect(percentOfScale({ average: 3, least: 3, most: 3 })).toBeNull()
  })
})

describe('the scale', () => {
  const of = (measure: 'right' | 'cost' | 'time', ...values: Array<number | null>) => scaleOf([{ key: 'a', title: null, values }], measure)
  test('percent ends at 100, and begins where a small fall can be seen', () => {
    expect(of('right', 98, 87, null)).toEqual({ from: 80, to: 100, ticks: [80, 90, 100] })
    expect(of('right', 100)).toEqual({ from: 80, to: 100, ticks: [80, 90, 100] })
    expect(of('right', 60)).toEqual({ from: 50, to: 100, ticks: [50, 75, 100] })
    expect(of('right', 10)).toEqual({ from: 0, to: 100, ticks: [0, 50, 100] })
    expect(of('right', null)).toEqual({ from: 80, to: 100, ticks: [80, 90, 100] })
  })
  test('an amount begins at 0, with round lines, and no value is above the highest', () => {
    expect(of('cost', 0.013, 0.021)).toEqual({ from: 0, to: 0.03, ticks: [0, 0.01, 0.02, 0.03] })
    expect(of('time', 7)).toEqual({ from: 0, to: 7.5, ticks: [0, 2.5, 5, 7.5] })
    expect(of('time', 0, null)).toEqual({ from: 0, to: 1, ticks: [0, 1] })
    for (let power = -6; power < 5; power++) {
      for (const times of [1, 1.7, 2.4, 3, 4.9, 6, 9.99]) {
        const value = times * 10 ** power
        const { to, ticks } = of('time', value)
        expect([value, to >= value * (1 - 1e-9), to <= value * 2.01, ticks.length >= 3 && ticks.length <= 5, ticks.at(-1)! - to < 1e-9]).toEqual([value, true, true, true, true])
      }
    }
  })
})

describe('the drawing', () => {
  test('a line stops at a gap and is dashed into a version with other tests', () => {
    expect(piecesOf([1, 2, null, 3, 4, 5, 6], (index) => index === 5)).toEqual([{ from: 0, to: 1, dashed: false }, { from: 3, to: 4, dashed: false }, { from: 4, to: 5, dashed: true }, { from: 5, to: 6, dashed: false }])
    expect(piecesOf([1], () => false)).toEqual([])
    expect(piecesOf([null, 1, null], () => false)).toEqual([])
  })
  test('names that would touch are left out, the last one is always there', () => {
    expect([...namesThatFit([{ at: 0, room: 30 }, { at: 20, room: 30 }, { at: 40, room: 30 }])].sort()).toEqual([0, 2])
    expect([...namesThatFit([{ at: 0, room: 10 }])]).toEqual([0])
    expect(namesThatFit([]).size).toBe(0)
  })
})
