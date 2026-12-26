import { describe, expect, test } from 'bun:test'
import { clockOf } from '../record.ts'

const at = (iso: string) => Date.parse(iso)

describe('the times of a plan and of a record', () => {
  test('within a few days the weekday says which day it is', () => {
    const clock = clockOf('Europe/Berlin', [at('2027-04-02T20:00:00Z'), at('2027-04-04T04:00:00Z')])
    expect([clock.short(at('2027-04-02T20:00:00Z')), clock.full(at('2027-04-02T20:00:00Z'))]).toEqual(['Fri 22:00', 'Fri, 2 Apr 2027, 22:00'])
  })

  test('a run a week after its plan does not read as if it was on time', () => {
    const [planned, real] = [at('2027-04-02T20:00:00Z'), at('2027-04-09T20:05:00Z')]
    const clock = clockOf('Europe/Berlin', [planned, real])
    expect([clock.short(planned), clock.short(real)]).toEqual(['Fri 2 Apr, 22:00', 'Fri 9 Apr, 22:05'])
  })

  test('with the distance to UTC when the clock is changed in between', () => {
    const clock = clockOf('Europe/Berlin', [at('2027-03-27T21:00:00Z'), at('2027-04-03T21:00:00Z')])
    expect([clock.short(at('2027-03-27T21:00:00Z')), clock.short(at('2027-04-03T21:00:00Z'))]).toEqual(['Sat 27 Mar, 22:00 GMT+1', 'Sat 3 Apr, 23:00 GMT+2'])
  })
})
