/** A rule such as "a lesson in the last 90 days" looks back from the day that somebody asks for, and not from today alone (DRF-2). The company here is a music school. */
import { describe, expect, test } from 'bun:test'
import { backFrom } from '@nexgile/agent-spec/meanings'
import { daysBack, lookingBack, whereToday } from '../index.ts'

const active = { thing: 'lesson', formula: 'count_different(pupil.pupil_no)' }
const back = (where: string, more: object = {}) => { const { day, looks_back: length, where: left } = lookingBack({ ...active, where, ...more }); return { day, back: length, where: left } }

describe('a condition that counts from today', () => {
  test.each([
    ['days_between(held_on, today()) < 90', '90 days', undefined],
    ['days_between(held_on, today()) <= 90', '91 days', undefined],
    ['90 > days_between(held_on, today())', '90 days', undefined],
    ['days_between(held_on, today()) < 1', '1 day', undefined],
    ['state != "C" and days_between(held_on, today()) < 90 and not pupil.guest', '90 days', 'state != "C" and not pupil.guest'],
    ['(state == "A" or state == "B") and days_between(held_on, today()) < 30', '30 days', '(state == "A" or state == "B")'],
    // that there is a day, and that it is not to come, is said by looking back
    ['not is_missing(held_on) and held_on <= today() and days_between(held_on, today()) >= 0 and days_between(held_on, today()) < 90', '90 days', undefined],
  ])('%s looks back %s', (where, length, left) => {
    expect(back(where)).toEqual({ day: 'held_on', back: length, where: left })
    expect(back(where, { day: 'held_on' })).toEqual({ day: 'held_on', back: length, where: left })
  })

  test.each([
    ['another day is the one of the number', 'days_between(held_on, today()) < 90', { day: 'paid_on' }],
    ['it goes over one table alone', 'days_between(held_on, today()) < 90', { thing: undefined, object: 'ustd' }],
    ['what is open longer than that', 'days_between(held_on, today()) > 90', {}],
    ['what ends soon', 'days_between(today(), ends_on) < 90', {}],
    ['one of two conditions', 'days_between(held_on, today()) < 90 or pupil.guest', {}],
    ['two spans', 'days_between(held_on, today()) < 90 and days_between(asked_on, today()) < 30', {}],
    ['something else of today', 'days_between(held_on, today()) < 90 and ends_on >= today()', {}],
    ['a formula that speaks of today', 'days_between(held_on, today()) < 90', { formula: 'count(ends_on < today())' }],
    ['the time between two columns', 'days_between(held_on, paid_on) < 90', {}],
    ['no day at all', 'days_between(held_on, today()) < 0', {}],
    ['longer than the map takes', 'days_between(held_on, today()) < 10000', {}],
  ])('stays as it is: %s', (_why, where, more) => {
    const said = { ...active, where, ...more }
    expect(lookingBack(said)).toEqual(said)
  })

  test('both say the same of today', () => {
    const now = lookingBack({ ...active, where: 'state != "C" and days_between(held_on, today()) < 90' })
    expect(whereToday(now)).toBe('state != "C" and days_between(held_on, today()) < 90')
    expect(whereToday({ where: 'a == "1" or b == "2"', day: 'held_on', looks_back: '2 weeks' })).toBe('(a == "1" or b == "2") and days_between(held_on, today()) < 14')
    // the first of 90 days that end on December 31 is October 3, and that is less than 90 days ago on that day
    expect(backFrom(now.looks_back!, '2026-12-31')).toEqual({ from: '2026-10-03', to: '2026-12-31' })
  })
  test('months are not all as long, so nobody writes them as days', () => {
    expect([daysBack('90 days'), daysBack('4 weeks'), daysBack('3 months')]).toEqual([90, 28, null])
    expect(whereToday({ where: 'not guest', day: 'held_on', looks_back: '3 months' })).toBe('not guest')
  })
})
