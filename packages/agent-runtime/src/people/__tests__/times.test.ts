import { describe, expect, test } from 'bun:test'
import { dueNow, nextStep, planAskedLate, planHandedOver, planOf, stepsOf } from '../index.ts'

const HOUR = 3_600_000
const asked = new Date('2027-01-04T09:00:00Z')
const after = (hours: number) => new Date(asked.getTime() + hours * HOUR)

describe('a deadline of 48 hours', () => {
  const plan = planOf(asked, 48 * HOUR, true)

  test('reminder after 24, stand-in after 48, their reminder after 72, the last end after 96', () => {
    expect(stepsOf(plan)).toEqual([
      { step: 'remind', at: after(24) },
      { step: 'stand_in', at: after(48) },
      { step: 'remind_stand_in', at: after(72) },
      { step: 'end', at: after(96) },
    ])
  })

  test('without a stand-in the deadline is the last end', () => {
    expect(stepsOf(planOf(asked, 48 * HOUR, false))).toEqual([
      { step: 'remind', at: after(24) },
      { step: 'end', at: after(48) },
    ])
  })

  test('each step is due at its moment and not a millisecond before', () => {
    const before = (at: Date) => new Date(at.getTime() - 1)
    let last: Parameters<typeof dueNow>[1] = null
    for (const { step, at } of stepsOf(plan)) {
      expect(dueNow(plan, last, before(at))).toBeNull()
      expect(dueNow(plan, last, at)).toBe(step)
      last = step
    }
    expect(nextStep(plan, 'end')).toBeNull()
    expect(dueNow(plan, 'end', after(1000))).toBeNull()
  })

  test('given to the stand-in after 10 hours: asked now, reminded in the middle of what is left, the same last end', () => {
    const early = planHandedOver(plan, after(10))
    expect(early).toEqual({ ...plan, deadlineAt: after(10), remindStandInAt: after(53) })
    expect(planHandedOver(plan, after(60))).toEqual(plan)
  })
})

describe('the program was off', () => {
  const plan = planOf(asked, 48 * HOUR, true)

  test('a reminder that was missed is not sent when the stand-in is due', () => {
    expect(dueNow(plan, null, after(50))).toBe('stand_in')
  })

  test('the stand-in is asked although the last end went by, and has the full time', () => {
    expect(dueNow(plan, 'remind', after(120))).toBe('stand_in')
    const late = planAskedLate(plan, after(120))
    expect(late).toEqual({ ...plan, remindStandInAt: after(144), endsAt: after(168) })
    expect(dueNow(late, 'stand_in', after(120))).toBeNull()
  })

  test('asked a little late, nothing moves', () => {
    expect(planAskedLate(plan, after(49))).toEqual(plan)
  })

  test('without a stand-in it ends', () => {
    expect(dueNow(planOf(asked, 48 * HOUR, false), null, after(120))).toBe('end')
  })
})

test.each([0, -1, 59_999, 366 * 24 * HOUR + 1, 60_000.5, Number.NaN])('a deadline of %p milliseconds is refused', ms => {
  expect(() => planOf(asked, ms, false)).toThrow(RangeError)
})
