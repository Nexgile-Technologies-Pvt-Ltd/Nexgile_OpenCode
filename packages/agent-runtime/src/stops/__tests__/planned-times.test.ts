/** When a planned pause holds, also on the nights on which the clock changes. docs/agents/stops.md#a-pause-that-is-planned */
import { describe, expect, test } from 'bun:test'
import { type EachWeek, nextPauses, pauseAt, type PlannedTimes } from '../planned-times.ts'

const BERLIN = 'Europe/Berlin'
const each = (more: Partial<EachWeek>): PlannedTimes => ({ eachWeek: { days: [7], from: '02:00', to: '06:00', weeks: null, ...more } })
const said = (windows: ReturnType<typeof nextPauses>) => windows.map(({ from, to }) => `${from.toISOString().slice(0, 16)} ${to.toISOString().slice(0, 16)}`)
const next = (times: PlannedTimes, now: string, most = 1, zone = BERLIN) => said(nextPauses(times, zone, new Date(`${now}:00Z`), most))

test('each Sunday from two to six: it holds from the first second to the one before the last', () => {
  // 3 January 2027 is a Sunday, and Berlin is an hour ahead
  expect(next(each({}), '2027-01-01T12:00', 3)).toEqual(['2027-01-03T01:00 2027-01-03T05:00', '2027-01-10T01:00 2027-01-10T05:00', '2027-01-17T01:00 2027-01-17T05:00'])
  const at = (time: string) => pauseAt(each({}), BERLIN, new Date(time)) !== null
  expect([at('2027-01-03T00:59:59.999Z'), at('2027-01-03T01:00:00Z'), at('2027-01-03T04:59:59.999Z'), at('2027-01-03T05:00:00Z'), at('2027-01-02T02:00:00Z')]).toEqual([false, true, true, false, false])
})

test('over midnight it belongs to the day on which it begins, and a whole day is a day', () => {
  const night = each({ days: [6], from: '22:00', to: '04:00' })
  expect(next(night, '2027-01-03T02:00')).toEqual(['2027-01-02T21:00 2027-01-03T03:00'])
  expect(pauseAt(night, BERLIN, new Date('2027-01-03T02:59:00Z'))).not.toBeNull()
  expect(pauseAt(night, BERLIN, new Date('2027-01-03T22:30:00Z'))).toBeNull()
  // from Saturday to Sunday at the same time, and the whole weekend as two days that touch
  expect(next(each({ days: [6, 7], from: '00:00', to: '00:00' }), '2027-01-02T00:00', 2)).toEqual(['2027-01-01T23:00 2027-01-02T23:00', '2027-01-02T23:00 2027-01-03T23:00'])
})

test('only some weeks of a month: the second Tuesday, the last Sunday', () => {
  expect(next(each({ days: [2], weeks: ['second'], from: '20:00', to: '23:00' }), '2027-01-01T00:00', 3)).toEqual(['2027-01-12T19:00 2027-01-12T22:00', '2027-02-09T19:00 2027-02-09T22:00', '2027-03-09T19:00 2027-03-09T22:00'])
  expect(next(each({ weeks: ['last'] }), '2027-01-25T00:00', 2)).toEqual(['2027-01-31T01:00 2027-01-31T05:00', '2027-02-28T01:00 2027-02-28T05:00'])
  expect(next(each({ weeks: ['first', 'third'] }), '2027-05-01T00:00', 2)).toEqual(['2027-05-02T00:00 2027-05-02T04:00', '2027-05-16T00:00 2027-05-16T04:00'])
  // a day that is the fourth and the last one is there once
  expect(next(each({ weeks: ['fourth', 'last'] }), '2027-02-01T00:00', 2)).toEqual(['2027-02-28T01:00 2027-02-28T05:00', '2027-03-28T01:00 2027-03-28T04:00'])
})

describe('the clock is changed', () => {
  // 28 March 2027, 02:00 becomes 03:00; 31 October 2027, 03:00 becomes 02:00 once more
  test.each([
    ['from two to six is an hour shorter', { from: '02:00', to: '06:00' }, '2027-03-28T01:00 2027-03-28T04:00'],
    ['what begins at a time that is not there begins an hour later', { from: '02:30', to: '05:00' }, '2027-03-28T01:30 2027-03-28T03:00'],
    ['what ends at one ends an hour later', { from: '01:00', to: '02:30' }, '2027-03-28T00:00 2027-03-28T01:30'],
    ['what lies in the hour that is not there has its length', { from: '02:00', to: '03:00' }, '2027-03-28T01:00 2027-03-28T02:00'],
    ['also the half of it', { from: '02:15', to: '02:45' }, '2027-03-28T01:15 2027-03-28T01:45'],
  ])('in spring %s', (_, times, window) => expect(next(each(times), '2027-03-27T00:00')).toEqual([window]))

  test.each([
    ['from two to six is an hour longer', { from: '02:00', to: '06:00' }, '2027-10-31T00:00 2027-10-31T05:00'],
    ['it begins with the first 02:30', { from: '02:30', to: '05:00' }, '2027-10-31T00:30 2027-10-31T04:00'],
    ['and ends with the second one', { from: '01:00', to: '02:30' }, '2027-10-30T23:00 2027-10-31T01:30'],
    ['so the hour that comes twice is held twice', { from: '02:00', to: '03:00' }, '2027-10-31T00:00 2027-10-31T02:00'],
  ])('in autumn %s', (_, times, window) => expect(next(each(times), '2027-10-30T12:00')).toEqual([window]))

  test('by half an hour on Lord Howe Island, and where a day was left out', () => {
    // 4 April 2027, 02:00 becomes 01:30 once more
    expect(next(each({ from: '01:00', to: '01:45' }), '2027-04-03T00:00', 1, 'Australia/Lord_Howe')).toEqual(['2027-04-03T14:00 2027-04-03T15:15'])
    // Samoa had no 30 December 2011, which was a Friday
    expect(next(each({ days: [4, 5, 6], from: '10:00', to: '11:00' }), '2011-12-29T00:00', 2, 'Pacific/Apia')[0]).toBe('2011-12-29T20:00 2011-12-29T21:00')
  })
})

test('once: until its end, and never again', () => {
  const once: PlannedTimes = { once: { from: new Date('2027-01-05T21:00:00Z'), to: new Date('2027-01-05T22:30:00Z') } }
  expect(next(once, '2027-01-01T00:00', 5)).toEqual(['2027-01-05T21:00 2027-01-05T22:30'])
  expect([pauseAt(once, BERLIN, new Date('2027-01-05T20:59:00Z')), pauseAt(once, BERLIN, new Date('2027-01-05T22:30:00Z')), next(once, '2027-01-05T22:30')]).toEqual([null, null, []])
  expect(pauseAt(once, BERLIN, new Date('2027-01-05T21:00:00Z'))).toEqual(once.once)
})

test('every minute of two years: it holds when the clock of the area says so, for each weekday and in four zones', () => {
  const wall = new Map(['Europe/Berlin', 'America/New_York', 'Asia/Kolkata', 'UTC'].map((zone) => [zone, new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })]))
  const plan: EachWeek = { days: [1, 3, 6], from: '22:10', to: '01:20', weeks: null }
  const [evening, morning] = [['Mon', 'Wed', 'Sat'], ['Tue', 'Thu', 'Sun']]
  for (const [zone, format] of wall) {
    const wrong: string[] = []
    for (let at = Date.parse('2027-01-01T00:07:00Z'); at < Date.parse('2029-01-01T00:00:00Z'); at += 31 * 60_000) {
      const [day, time] = format.format(at).replace(',', '').split(' ') as [string, string]
      const shows = (evening!.includes(day) && time >= '22:10') || (morning!.includes(day) && time < '01:20')
      if ((pauseAt({ eachWeek: plan }, zone, new Date(at)) !== null) !== shows) wrong.push(`${zone} ${new Date(at).toISOString()}`)
    }
    // 01:48 of the first of the two hours from one to two: the second 01:20 is still to come
    expect(wrong).toEqual(zone === 'America/New_York' ? [`${zone} 2027-11-07T05:48:00.000Z`, `${zone} 2028-11-05T05:36:00.000Z`] : [])
  }
})
