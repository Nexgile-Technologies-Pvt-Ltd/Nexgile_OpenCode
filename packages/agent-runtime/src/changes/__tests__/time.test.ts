import { describe, expect, test } from 'bun:test'
import { daysIn, stepsOf, timeBefore } from '../time.ts'

const at = (text: string): Date => new Date(text)

describe('the time of the overview', () => {
  test('every day of the time is in exactly one step, by day, by week from Monday to Sunday, or by month', () => {
    expect(stepsOf('2026-12-02', '2026-12-31')).toMatchObject({ step: 'day' })
    expect(stepsOf('2026-12-31', '2026-12-31')).toEqual({ step: 'day', steps: [{ from: '2026-12-31', to: '2026-12-31' }] })
    expect(stepsOf('2026-10-31', '2026-12-31').step).toBe('day')
    expect(stepsOf('2026-10-30', '2026-12-31').step).toBe('week')
    expect(stepsOf('2026-07-01', '2026-12-31').step).toBe('week')
    expect(stepsOf('2026-06-30', '2026-12-31').step).toBe('month')
    // 2 October 2026 is a Friday
    expect(stepsOf('2026-10-02', '2026-12-31').steps.slice(0, 2)).toEqual([{ from: '2026-10-02', to: '2026-10-04' }, { from: '2026-10-05', to: '2026-10-11' }])
    expect(stepsOf('2023-12-30', '2024-12-28').steps).toEqual([
      { from: '2023-12-30', to: '2023-12-31' }, { from: '2024-01-01', to: '2024-01-31' }, { from: '2024-02-01', to: '2024-02-29' }, ...stepsOf('2024-03-01', '2024-12-28').steps,
    ])
    for (const [from, to] of [['2026-12-02', '2026-12-31'], ['2026-08-09', '2026-12-31'], ['2020-02-29', '2026-12-31']] as const) {
      const { steps } = stepsOf(from, to)
      expect(steps.reduce((sum, one) => sum + daysIn(one.from, one.to), 0)).toBe(daysIn(from, to))
      expect([steps[0]!.from, steps.at(-1)!.to]).toEqual([from, to])
    }
  })

  test('a time that is not over is held against the same part of the time before', () => {
    // in Berlin it is half past ten in the morning, and between the two times the clocks went back
    expect(timeBefore({ from: '2026-10-22', to: '2026-10-28' }, 'Europe/Berlin', at('2026-10-28T09:30:00Z'))).toEqual({
      from: '2026-10-15', to: '2026-10-21', span: { from: at('2026-10-14T22:00:00Z'), to: at('2026-10-21T08:30:00Z') },
    })
    // a time that is over: whole days
    expect(timeBefore({ from: '2026-10-22', to: '2026-10-27' }, 'Europe/Berlin', at('2026-10-28T09:30:00Z')).span).toEqual({ from: at('2026-10-15T22:00:00Z'), to: at('2026-10-21T22:00:00Z') })
  })
})
