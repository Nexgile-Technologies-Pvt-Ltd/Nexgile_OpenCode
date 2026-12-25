import { describe, expect, test } from 'bun:test'
import { dueNow, nextStep, planAskedLate, planHandedOver, planOf, stepsOf } from '../index.ts'

const HOUR = 3_600_000
const asked = new Date('2027-01-04T09:00:00Z')
const after = (hours: number) => new Date(asked.getTime() + hours * HOUR)
/** As the gateway and a question ask: twice the deadline, unless the package names another end. */
const planFor = (hours: number, hasStandIn: boolean, giveUp = 2 * hours) => planOf(asked, { deadline: after(hours), end: after(giveUp), hasStandIn })

describe('a deadline of 48 hours', () => {
  const plan = planFor(48, true)

  test('reminder after 24, stand-in after 48, their reminder after 72, the last end after 96', () => {
    expect(stepsOf(plan)).toEqual([
      { step: 'remind', at: after(24) },
      { step: 'stand_in', at: after(48) },
      { step: 'remind_stand_in', at: after(72) },
      { step: 'end', at: after(96) },
    ])
  })

  test('without a stand-in whoever was asked has all the time until the end, and is reminded once', () => {
    expect(stepsOf(planFor(48, false))).toEqual([
      { step: 'remind', at: after(48) },
      { step: 'end', at: after(96) },
    ])
    expect(stepsOf(planFor(48, false, 60)).map(({ step, at }) => [step, at])).toEqual([['remind', after(30)], ['end', after(60)]])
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
    expect(planHandedOver(planFor(48, false), after(10))).toEqual(planFor(48, false))
  })
})

describe('the program was off', () => {
  const plan = planFor(48, true)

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
    expect(dueNow(planFor(48, false), null, after(120))).toBe('end')
  })
})

test('another part may name a last end of its own', () => {
  expect(stepsOf(planOf(asked, { deadline: after(10), end: after(12), hasStandIn: true })).map(s => s.at)).toEqual([after(5), after(10), after(11), after(12)])
  expect(() => planOf(asked, { deadline: after(10), end: after(9), hasStandIn: true })).toThrow('comes before the deadline')
  expect(() => planOf(asked, { deadline: new Date('tomorrow'), end: after(9), hasStandIn: true })).toThrow('not a time')
})
