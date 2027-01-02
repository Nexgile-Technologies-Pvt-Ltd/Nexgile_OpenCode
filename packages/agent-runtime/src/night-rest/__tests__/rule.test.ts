import { describe, expect, test } from 'bun:test'
import { clockThere, holidaysOf, type NightRest, nightRestSchema, notNowThere, type Place } from '../rule.ts'

const BERLIN: Place = { zones: ['Europe/Berlin'], holidays: holidaysOf('DE', undefined) }
const at = (rule: NightRest, place: Place | readonly Place[], now: string) => {
  const places = [place].flat() as Place[]
  const found = notNowThere(rule, places, new Date(now))
  const all = new Set(places.flatMap(({ zones }) => zones))
  return found && `${found.until.toISOString()} ${found.because}${found.zones.length === all.size ? '' : ` ${found.zones.join(' ')}`}`
}
const USUAL: NightRest = { hours: '08:00-20:00' }

describe('from when until when', () => {
  test.each([
    // Monday, 4 January 2027: Berlin is one hour ahead
    ['2027-01-04T06:59:59.999Z', '2027-01-04T07:00:00.000Z early'],
    ['2027-01-04T07:00:00Z', null],
    ['2027-01-04T18:59:59.999Z', null],
    ['2027-01-04T19:00:00Z', '2027-01-05T07:00:00.000Z late'],
    ['2027-01-04T22:30:00Z', '2027-01-05T07:00:00.000Z late'],
    // over there it is the day after already
    ['2027-01-04T23:30:00Z', '2027-01-05T07:00:00.000Z early'],
    // Saturday evening: Sunday is free, and so the next one is Monday
    ['2027-01-09T19:30:00Z', '2027-01-11T07:00:00.000Z late'],
    ['2027-01-10T12:00:00Z', '2027-01-11T07:00:00.000Z day'],
    // New Year's Day is a Friday, and Good Friday comes before a Saturday on which it may go out
    ['2027-01-01T12:00:00Z', '2027-01-02T07:00:00.000Z holiday'],
    ['2027-03-25T21:00:00Z', '2027-03-27T07:00:00.000Z late'],
    // Easter Sunday, Easter Monday and the hour that summer takes away
    ['2027-03-27T20:00:00Z', '2027-03-30T06:00:00.000Z late'],
  ])('%s', (now, expected) => expect(at(USUAL, BERLIN, now)).toBe(expected))

  test('the hours and the days are those of the area', () => {
    expect(at({ hours: '10:00-13:00', freeDays: ['sat', 'sun'] }, BERLIN, '2027-01-08T12:30:00Z')).toBe('2027-01-11T09:00:00.000Z late')
    expect(at({ hours: '00:00-24:00', freeDays: ['sun'] }, BERLIN, '2027-01-04T02:00:00Z')).toBeNull()
    expect(at({ hours: '00:00-24:00', freeDays: ['sun'] }, BERLIN, '2027-01-10T02:00:00Z')).toBe('2027-01-10T23:00:00.000Z day')
    expect(at({ hours: '08:00-20:00', freeDays: [] }, BERLIN, '2027-01-10T12:00:00Z')).toBeNull()
    expect(at({ hours: '08:00-20:00', freeDays: ['fri'] }, { zones: ['Asia/Riyadh'], holidays: [] }, '2027-01-08T12:00:00Z')).toBe('2027-01-09T05:00:00.000Z day')
  })

  test('on the night in which the clocks change it is still eight on the wall', () => {
    // 28 March 2027 and 31 October 2027 are Sundays
    const all: NightRest = { hours: '08:00-20:00', freeDays: [] }
    expect(at(all, BERLIN, '2027-03-27T23:30:00Z')).toBe('2027-03-28T06:00:00.000Z early')
    expect(at(all, BERLIN, '2027-10-30T22:30:00Z')).toBe('2027-10-31T07:00:00.000Z early')
    // an hour that is not there, and one that is there twice
    expect(at({ hours: '02:30-20:00', freeDays: [] }, BERLIN, '2027-03-28T00:30:00Z')).toBe('2027-03-28T01:30:00.000Z early')
    expect(at({ hours: '02:30-20:00', freeDays: [] }, BERLIN, '2027-10-31T00:10:00Z')).toBe('2027-10-31T00:30:00.000Z early')
  })
})

describe('several clocks', () => {
  const US: Place = { zones: ['America/New_York', 'America/Los_Angeles'], holidays: ['us'] }
  test('a time counts that is right by all of them', () => {
    // 9:00 in New York is 6:00 in Los Angeles
    expect(at(USUAL, US, '2027-01-05T14:00:00Z')).toBe('2027-01-05T16:00:00.000Z early')
    expect(at(USUAL, US, '2027-01-05T16:00:00Z')).toBeNull()
    // 20:30 in New York is 17:30 in Los Angeles
    expect(at(USUAL, US, '2027-01-06T01:30:00Z')).toBe('2027-01-06T16:00:00.000Z late')
  })

  test('where there is none, the clock of most people counts alone', () => {
    const russia: Place = { zones: ['Europe/Moscow', 'Europe/Kaliningrad', 'Asia/Kamchatka'], holidays: [] }
    // 9:00 in Kaliningrad is 19:00 in Kamchatka
    expect(at({ hours: '09:00-20:00' }, russia, '2027-01-05T03:00:00Z')).toBe('2027-01-05T07:00:00.000Z early')
    expect(at({ hours: '09:00-17:00' }, russia, '2027-01-05T03:00:00Z')).toBe('2027-01-05T06:00:00.000Z early Europe/Moscow')
    expect(at({ hours: '09:00-17:00' }, russia, '2027-01-05T09:00:00Z')).toBeNull()
  })

  test('one message to two countries: each has its own clock and its own holidays', () => {
    const japan: Place = { zones: ['Asia/Tokyo'], holidays: [] }
    // 15:00 in Los Angeles is 8:00 of the next day in Tokyo
    expect(at(USUAL, [US, japan], '2027-01-05T18:00:00Z')).toBe('2027-01-05T23:00:00.000Z early')
    // 9:00 in Berlin is 17:00 in Tokyo, and the 1st of May is free in Berlin alone
    expect(at({ ...USUAL, freeDays: ['holidays'] }, [BERLIN, japan], '2027-05-01T08:00:00Z')).toBe('2027-05-02T06:00:00.000Z holiday')
    expect(at({ ...USUAL, freeDays: ['holidays'] }, [japan], '2027-05-01T08:00:00Z')).toBeNull()
    // no hour is right in both, so the first one counts
    expect(at({ hours: '09:00-12:00' }, [BERLIN, japan], '2027-01-04T18:00:00Z')).toBe('2027-01-05T08:00:00.000Z late Europe/Berlin')
    expect(at(USUAL, [], '2027-01-04T18:00:00Z')).toBeNull()
  })
})

test('the public holidays of the country, and of the region that the area has named', () => {
  expect(holidaysOf('DE', 'de-be')).toEqual(['de-be'])
  expect(holidaysOf('AT', 'de-be')).toEqual(['at'])
  expect(holidaysOf('JP', 'de-be')).toEqual([])
  // each part of Germany has its own, so a day is free when it is free in all of them: Epiphany is free in three
  const germany = { zones: ['Europe/Berlin'], holidays: holidaysOf('DE', undefined) } as const
  expect(germany.holidays.length).toBeGreaterThan(15)
  expect(at(USUAL, germany, '2027-01-06T12:00:00Z')).toBeNull()
  expect(at(USUAL, { ...germany, holidays: holidaysOf('DE', 'de-by') }, '2027-01-06T12:00:00Z')).toBe('2027-01-07T07:00:00.000Z holiday')
  expect(at(USUAL, germany, '2028-10-03T12:00:00Z')).toBe('2028-10-04T06:00:00.000Z holiday')
})

test('what somebody can write into it', () => {
  const problem = (value: unknown) => {
    const read = nightRestSchema.safeParse(value)
    return read.success ? null : read.error.issues[0]!.message
  }
  expect(problem({})).toBeNull()
  expect(problem({ hours: '08:00-20:00', freeDays: ['sun'], emails: true, always: ['outage-warning', 'sign-in/send-code'], counts: ['billing/remind'], numbers: ['+49 170 1234567'] })).toBeNull()
  expect(problem({ hours: '00:00-24:00' })).toBeNull()
  expect(problem({ hours: '20:00-08:00' })).toContain('no hours of one day')
  expect(problem({ hours: '8-20' })).toContain('no hours of one day')
  expect(problem({ freeDays: ['sun'] })).toBe('say nothing without `hours`')
  expect(problem({ hours: '08:00-20:00', freeDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] })).toContain('leaves no day')
  expect(problem({ hours: '08:00-20:00', freeDays: ['sun', 'sun'] })).toContain('twice')
  expect(problem({ hours: '08:00-20:00', numbers: ['0170 1234567'] })).toContain('with its country')
  expect(problem({ hours: '08:00-20:00', always: ['a/b/c'] })).toContain('neither a package')
})

test('what the clock shows over there', () => {
  expect(clockThere(new Date('2027-01-04T18:12:59Z'), 'Asia/Tokyo')).toEqual({ time: '03:12', day: '2027-01-05', weekday: 'tue' })
  expect(clockThere(new Date('2027-01-04T00:00:00Z'), 'UTC')).toEqual({ time: '00:00', day: '2027-01-04', weekday: 'mon' })
})
