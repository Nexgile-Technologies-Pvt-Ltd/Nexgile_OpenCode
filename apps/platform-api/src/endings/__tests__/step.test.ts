import { describe, expect, test } from 'bun:test'
import { stepDue } from '../tell.ts'

const at = (day: string) => new Date(`${day}T15:00:00Z`)

describe('which notice is due', () => {
  test('30, 7 and 1 day before the last day, the last one that is reached; over on the day after, and for three days', () => {
    const steps = (days: string[]) => days.map((today) => stepDue('2027-03-31', today, null))
    expect(steps(['2027-02-28', '2027-03-01', '2027-03-23', '2027-03-24', '2027-03-29', '2027-03-30', '2027-03-31'])).toEqual([null, 30, 30, 7, 7, 1, 1])
    expect(steps(['2027-04-01', '2027-04-03', '2027-04-04'])).toEqual([0, 0, null])
  })

  test('who entered the day is not told of what they know; the next step is', () => {
    const entered = at('2027-03-17')
    expect(['2027-03-18', '2027-03-24', '2027-03-30', '2027-04-01'].map((today) => stepDue('2027-03-31', today, entered))).toEqual([null, 7, 1, 0])
    // entered for a day: only that it is over
    expect(['2027-03-30', '2027-03-31', '2027-04-01'].map((today) => stepDue('2027-03-31', today, at('2027-03-30')))).toEqual([null, null, 0])
    expect(stepDue('2027-03-31', '2027-03-01', at('2027-02-28'))).toBe(30)
  })
})
