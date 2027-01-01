/** USE-6 (#2470): when a watched number is not as it should be, and when somebody is told. */
import { describe, expect, test } from 'bun:test'
import type { NumberWatchIs } from '@nexgile/platform-client'
import { type Before, changeOf, holds, judge } from '../judge.ts'
import { channelHears } from '../says.ts'
import { daysOf, nextLook } from '../store.ts'

const DAY = 86_400_000
const is = (rule: NumberWatchIs, limit: string | null, value: string | null, before: string | null = null) => holds({ is: rule, limit }, value, before)

describe('a value and its limit', () => {
  test('exactly the limit is neither under nor over it, however it was written', () => {
    for (const limit of ['95', '95.0', '95.000000']) for (const value of ['95', '95.0', '95.00']) expect([limit, value, is('under', limit, value), is('over', limit, value)]).toEqual([limit, value, false, false])
    expect([is('under', '95', '94.999999999999999999'), is('over', '95', '95.000000000000000001')]).toEqual([true, true])
    expect([is('under', '0', '-0.1'), is('over', '-5', '-4.9'), is('under', '-5', '-5')]).toEqual([true, true, false])
    // more digits than a number of JavaScript holds
    expect([is('over', '999999999999999999', '999999999999999999.01'), is('over', '999999999999999999', '999999999999999999')]).toEqual([true, false])
  })
  test('no value is no fall: only whoever asked for it hears of it', () => {
    expect([is('under', '95', null), is('over', '95', null), is('changes', '10', null, '5'), is('no_value', null, null), is('no_value', null, '0')]).toEqual([false, false, false, true, false])
  })
  test('a change is held against the value before, up and down, and exactly the percentage is none', () => {
    const changes = (value: string, before: string | null, limit = '10') => is('changes', limit, value, before)
    expect([changes('110', '100'), changes('110.01', '100'), changes('90', '100'), changes('89.99', '100')]).toEqual([false, true, false, true])
    // there is nothing to hold the first one against
    expect(changes('100', null)).toBeNull()
    // from nothing to something is more than any percentage, and from nothing to nothing is none
    expect([changes('1', '0', '10000'), changes('0', '0'), changes('0', '5')]).toEqual([true, false, true])
    expect([changes('-111', '-100'), changes('-105', '-100'), changes('5', '-100')]).toEqual([true, false, true])
    expect(is('changes', '0.1', '1000.9', '1000')).toBe(false)
  })
  test('the percentage that is said has one digit, and there is none from nothing or from a loss', () => {
    expect([changeOf('110', '100'), changeOf('66.6', '100'), changeOf('100.04', '100'), changeOf('2', '3')]).toEqual(['10', '-33.4', '0', '-33.3'])
    expect([changeOf('1', '0'), changeOf('1', '-3'), changeOf(null, '3'), changeOf('3', null)]).toEqual([null, null, null, null])
  })
  test('what is no number is never taken for one', () => {
    expect(() => is('under', '95', 'NaN')).toThrow()
    expect(() => is('under', '95', '')).toThrow()
  })
})

describe('somebody is told', () => {
  const START: Before = { inARow: 0, toldDue: null, isTold: false }
  const at = (day: number, hour = 7): Date => new Date(Date.parse('2027-01-01T00:00:00Z') + day * DAY + hour * 3_600_000)
  /** Looks with these answers, one after the other. */
  const through = (answers: ReadonlyArray<boolean | null>, o: { twice?: boolean; quietDays?: number; every?: number } = {}) => {
    let now = START
    return answers.map((isSo, index) => {
      const due = new Date(at(0).getTime() + index * (o.every ?? DAY))
      const said = judge(isSo, now, { twice: o.twice ?? false, quietDays: o.quietDays ?? 3, hourly: o.every !== undefined }, due)
      now = { inARow: said.inARow, isTold: said.isTold, toldDue: said.state === 'told' ? due : now.toldDue }
      return said.state
    })
  }
  test('at once, then not for the days of silence, and once more when it is still so', () => {
    expect(through([false, true, true, true, true, true])).toEqual(['fine', 'told', 'quiet', 'quiet', 'told', 'quiet'])
  })
  test('only after two looks in a row when somebody wants that', () => {
    expect(through([true, false, true, true, true], { twice: true })).toEqual(['first', 'fine', 'first', 'told', 'quiet'])
    // a look without an answer is not one of them
    expect(through([true, null, true], { twice: true })).toEqual(['first', 'fine', 'first'])
  })
  test('a value that goes up and down over the limit each hour is told once in the days of silence', () => {
    const answers = Array.from({ length: 24 * 3 }, (_, hour) => hour % 2 === 0)
    expect(through(answers, { every: 3_600_000, quietDays: 1 }).filter((one) => one === 'told')).toHaveLength(3)
    // and never with "twice in a row"
    expect(through(answers, { every: 3_600_000, twice: true })).not.toContain('told')
  })
  test('a day of 23 hours is a day: the clocks change, and the look after a day of silence still tells', () => {
    const told = new Date('2027-03-27T06:00:00Z')
    const next = nextLook({ hourly: false, weekDays: [1, 2, 3, 4, 5, 6, 7], monthDay: null, minute: 7 * 60, timeZone: 'Europe/Berlin' }, told)
    expect(next.getTime() - told.getTime()).toBe(23 * 3_600_000)
    expect(judge(true, { inARow: 1, toldDue: told, isTold: true }, { twice: false, quietDays: 1, hourly: false }, next).state).toBe('told')
  })
  test('it is "still" so only while it never was well again', () => {
    expect(judge(true, { inARow: 4, toldDue: at(0), isTold: true }, { twice: false, quietDays: 3, hourly: false }, at(3)).isTold).toBe(true)
    expect(judge(false, { inARow: 4, toldDue: at(0), isTold: true }, { twice: false, quietDays: 3, hourly: false }, at(1))).toEqual({ state: 'fine', inARow: 0, isTold: false })
    // it fell again in the days of silence: that is a new fall, which nobody has heard of
    expect(judge(true, { inARow: 0, toldDue: at(0), isTold: false }, { twice: false, quietDays: 3, hourly: false }, at(2))).toEqual({ state: 'quiet', inARow: 1, isTold: false })
  })
})

describe('the days', () => {
  const daily = { days: 7, hourly: false, timeZone: 'Europe/Berlin' }
  test('go until yesterday in the time zone of the watch, and with today when it is asked each hour', () => {
    expect(daysOf(daily, new Date('2027-01-08T06:00:00Z'))).toEqual({ from: '2027-01-01', to: '2027-01-07' })
    // half past eleven in the evening in London is the next day in Berlin
    expect(daysOf(daily, new Date('2027-01-08T23:30:00Z'))).toEqual({ from: '2027-01-02', to: '2027-01-08' })
    expect(daysOf({ ...daily, days: 1, hourly: true }, new Date('2027-01-08T06:00:00Z'))).toEqual({ from: '2027-01-08', to: '2027-01-08' })
    expect(daysOf({ ...daily, days: 1 }, new Date('2027-03-01T06:00:00Z'))).toEqual({ from: '2027-02-28', to: '2027-02-28' })
    expect(daysOf({ ...daily, days: null }, new Date())).toBeNull()
  })
  test('the next look is the next time by the clock', () => {
    const week = { hourly: false, weekDays: [1], monthDay: null, minute: 7 * 60 + 5, timeZone: 'Europe/Berlin' }
    expect(nextLook(week, new Date('2027-01-01T12:00:00Z')).toISOString()).toBe('2027-01-04T06:05:00.000Z')
    // exactly at its time it is the one after that
    expect(nextLook(week, new Date('2027-01-04T06:05:00Z')).toISOString()).toBe('2027-01-11T06:05:00.000Z')
    expect(nextLook({ ...week, hourly: true, weekDays: null }, new Date('2027-01-01T12:04:00Z')).toISOString()).toBe('2027-01-01T12:05:00.000Z')
    expect(nextLook({ ...week, weekDays: null, monthDay: 28 }, new Date('2027-01-29T12:00:00Z')).toISOString()).toBe('2027-02-28T06:05:00.000Z')
    // 2:30 is not there in the night of the change, and is there twice half a year later: one look each
    const night = { ...week, weekDays: [7], minute: 150 }
    const spring = nextLook(night, new Date('2027-03-27T12:00:00Z'))
    expect(nextLook(night, spring).getTime() - spring.getTime()).toBeGreaterThan(6 * DAY)
    const autumn = nextLook(night, new Date('2027-10-30T12:00:00Z'))
    expect(nextLook(night, autumn).getTime() - autumn.getTime()).toBeGreaterThan(6 * DAY)
  })
})

test('a channel hears the name and who watches it, and neither the value nor the limit; what stands in the names is no format', () => {
  const said = channelHears('Paid *on* time <!channel>', 'under', 'Eddie _Editor_', false)
  expect(said).toContain('is under its limit')
  expect(said).not.toMatch(/<!channel>|\*on\*|_Editor_/)
  expect(channelHears('Turnover', 'changes', '', true)).toContain('has changed a lot again')
  expect(channelHears('Turnover', 'no_value', '', false)).toContain('has no value')
})
