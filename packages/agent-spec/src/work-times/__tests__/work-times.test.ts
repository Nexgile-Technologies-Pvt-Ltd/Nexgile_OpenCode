import { describe, expect, test } from 'bun:test'
import type { AnswerClock } from '../../schema/index.ts'
import { ALL_TIME, answerTimes, hoursOf, overWeekendMs, USUAL_WEEK, type WorkCalendar, type WorkWeek } from '../index.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const at = (text: string): Date => new Date(text)
const free = (...days: string[]) => (day: string) => days.includes(day)
const berlin = (more: Partial<WorkCalendar> = {}): WorkCalendar => ({ week: USUAL_WEEK, timeZone: 'Europe/Berlin', ...more })
const later = (clock: AnswerClock | null, from: string, hours: number, calendar = berlin()): string => answerTimes(clock, calendar).later(at(from), hours * HOUR).toISOString().replace(':00.000Z', 'Z')

describe('the hours of a day', () => {
  test('from and until, also over midnight and until its end', () => {
    expect(hoursOf('09:00-17:00')).toEqual({ from: 540, to: 1_020 })
    expect(hoursOf('22:00-06:30')).toEqual({ from: 1_320, to: 1_830 })
    expect(hoursOf('00:00-24:00')).toEqual({ from: 0, to: 1_440 })
    expect(hoursOf('08:15-24:00')).toEqual({ from: 495, to: 1_440 })
  })
  test.each(['', '9:00-17:00', '09:00', '09:00-25:00', '24:00-06:00', '09:60-17:00', '09:00 - 17:00', '09:00-09:00', '09:00-17:00 ', '09:00–17:00'])('%p is none', (text) => {
    expect(hoursOf(text)).toBeNull()
  })
})

describe('without a word every hour counts', () => {
  test('as before', () => {
    expect(answerTimes(undefined, berlin())).toBe(ALL_TIME)
    expect(answerTimes(null, berlin())).toBe(ALL_TIME)
    // a Friday at 16:00, and it is over on Saturday
    expect(later(null, '2027-01-08T15:00Z', 24)).toBe('2027-01-09T15:00Z')
    expect(ALL_TIME.middle(at('2027-01-08T15:00Z'), at('2027-01-09T15:00Z'))).toEqual(at('2027-01-09T03:00Z'))
    expect(ALL_TIME.between(at('2027-01-09T15:00Z'), at('2027-01-08T15:00Z'))).toBe(0)
  })
})

describe('working days', () => {
  test('a day from Friday on ends on Monday at the same time', () => {
    expect(later('working_days', '2027-01-08T15:00Z', 24)).toBe('2027-01-11T15:00Z')
    expect(later('working_days', '2027-01-08T15:00Z', 48)).toBe('2027-01-12T15:00Z')
    // from Monday to Thursday nothing is different
    expect(later('working_days', '2027-01-04T15:00Z', 48)).toBe('2027-01-06T15:00Z')
  })
  test('what is asked on a Saturday begins on Monday at midnight of the place', () => {
    expect(later('working_days', '2027-01-09T10:00Z', 12)).toBe('2027-01-11T11:00Z')
    expect(later('working_days', '2027-01-09T10:00Z', 24)).toBe('2027-01-11T23:00Z')
  })
  test('holidays, and days on which the company is closed', () => {
    // Good Friday and Easter Monday 2027: the 26th and the 29th of March. The clock goes forward on the 28th
    const easter = berlin({ isFree: free('2027-03-26', '2027-03-29') })
    expect(later('working_days', '2027-03-25T15:00Z', 24, easter)).toBe('2027-03-30T14:00Z')
  })
  test('a day on which the clock changes is as long as it is', () => {
    const everyDay: WorkWeek = { ...USUAL_WEEK, sat: '09:00-17:00', sun: '09:00-17:00' }
    // Sunday the 28th of March has 23 hours, and the 31st of October has 25
    const sunday = (from: string, to: string) => answerTimes('working_days', berlin({ week: { sun: '09:00-17:00' } })).between(at(from), at(to)) / HOUR
    expect(sunday('2027-03-27T00:00Z', '2027-03-30T00:00Z')).toBe(23)
    expect(sunday('2027-10-30T00:00Z', '2027-11-02T00:00Z')).toBe(25)
    expect(later('working_days', '2027-03-27T12:00Z', 24, berlin({ week: everyDay }))).toBe('2027-03-28T12:00Z')
  })
})

describe('working hours', () => {
  test('sixteen hours are two days', () => {
    expect(later('working_hours', '2027-01-04T08:00Z', 16)).toBe('2027-01-05T16:00Z')
    // Friday at 16:00 has one hour left
    expect(later('working_hours', '2027-01-08T15:00Z', 8)).toBe('2027-01-11T15:00Z')
    // at night it begins in the morning
    expect(later('working_hours', '2027-01-04T22:00Z', 2)).toBe('2027-01-05T10:00Z')
  })
  test('other hours on other days', () => {
    const week: WorkWeek = { mon: '08:00-16:30', fri: '08:00-12:00' }
    expect(later('working_hours', '2027-01-08T07:00Z', 5, berlin({ week }))).toBe('2027-01-11T08:00Z')
    expect(later('working_hours', '2027-01-08T07:00Z', 4, berlin({ week }))).toBe('2027-01-08T11:00Z')
  })
  test('a night shift belongs to the day on which it begins', () => {
    const nights = berlin({ week: { fri: '22:00-06:00', mon: '22:00-06:00' } })
    // Saturday at two in the morning is still the shift of Friday
    expect(later('working_hours', '2027-01-09T01:00Z', 3, nights)).toBe('2027-01-09T04:00Z')
    expect(later('working_hours', '2027-01-09T01:00Z', 5, nights)).toBe('2027-01-11T22:00Z')
    // it is as long as it really is: the night to the 28th of March has one hour less
    const saturdays = berlin({ week: { sat: '22:00-06:00' } })
    expect(answerTimes('working_hours', saturdays).between(at('2027-03-27T12:00Z'), at('2027-03-28T12:00Z'))).toBe(7 * HOUR)
    expect(answerTimes('working_hours', saturdays).between(at('2027-10-30T12:00Z'), at('2027-10-31T12:00Z'))).toBe(9 * HOUR)
    // and a holiday on Friday takes the whole shift away, and none on Saturday does
    expect(later('working_hours', '2027-01-08T20:00Z', 1, { ...nights, isFree: free('2027-01-08') })).toBe('2027-01-11T22:00Z')
    expect(later('working_hours', '2027-01-08T20:00Z', 4, { ...nights, isFree: free('2027-01-09') })).toBe('2027-01-09T01:00Z')
  })
  test('hours that two shifts share count once', () => {
    const both = berlin({ week: { mon: '20:00-10:00', tue: '08:00-12:00' } })
    expect(answerTimes('working_hours', both).between(at('2027-01-04T00:00Z'), at('2027-01-06T00:00Z'))).toBe(16 * HOUR)
    expect(later('working_hours', '2027-01-04T19:00Z', 16, both)).toBe('2027-01-05T11:00Z')
  })
  test('a begin that the clock leaves out is an hour later', () => {
    const early = berlin({ week: { sun: '02:30-06:30' } })
    expect(later('working_hours', '2027-03-27T12:00Z', 1, early)).toBe('2027-03-28T02:30Z')
    expect(answerTimes('working_hours', early).between(at('2027-03-27T12:00Z'), at('2027-03-29T12:00Z'))).toBe(3 * HOUR)
  })
  test('another place on the earth, where the day is another one', () => {
    const auckland: WorkCalendar = { week: USUAL_WEEK, timeZone: 'Pacific/Auckland' }
    // Sunday evening in Berlin is Monday morning there
    expect(later('working_hours', '2027-01-10T20:00Z', 1, auckland)).toBe('2027-01-10T21:00Z')
  })
})

describe('half of the time', () => {
  const half = (clock: AnswerClock, from: string, to: string, calendar = berlin()) => answerTimes(clock, calendar).middle(at(from), at(to)).toISOString().replace(':00.000Z', 'Z')
  test('goes by what counts', () => {
    expect(half('working_days', '2027-01-08T15:00Z', '2027-01-11T15:00Z')).toBe('2027-01-11T03:00Z')
    expect(half('working_hours', '2027-01-08T15:00Z', '2027-01-11T15:00Z')).toBe('2027-01-11T11:00Z')
  })
  test('nobody is reminded as they go home', () => {
    expect(half('working_hours', '2027-01-04T08:00Z', '2027-01-05T16:00Z')).toBe('2027-01-05T08:00Z')
    expect(half('working_hours', '2027-01-08T08:00Z', '2027-01-11T16:00Z')).toBe('2027-01-11T08:00Z')
  })
  test('never comes behind the end, also where nothing counts in between', () => {
    expect(half('working_hours', '2027-01-09T08:00Z', '2027-01-09T16:00Z')).toBe('2027-01-09T16:00Z')
    expect(half('working_hours', '2027-01-09T08:00Z', '2027-01-09T08:00Z')).toBe('2027-01-09T08:00Z')
    const long = answerTimes('working_hours', berlin())
    for (let hour = 1; hour < 60; hour++) {
      const from = new Date(at('2027-01-07T04:30Z').getTime() + hour * 1_700_000)
      const to = long.later(from, hour * 1_000_003)
      const middle = long.middle(from, to)
      expect(middle >= from && middle <= to).toBe(true)
      expect(long.between(from, middle)).toBe(Math.floor((hour * 1_000_003) / 2))
    }
  })
})

test('later and between go together, for each clock, zone and week', () => {
  let seed = 7
  const next = (most: number): number => (seed = (seed * 48_271) % 2_147_483_647) % most
  const weeks: WorkWeek[] = [USUAL_WEEK, { sat: '22:00-06:00', sun: '22:00-06:00' }, { mon: '00:00-24:00', wed: '12:00-11:59' }, { thu: '07:30-07:45' }]
  for (let i = 0; i < 2_000; i++) {
    const calendar: WorkCalendar = { week: weeks[i % 4]!, timeZone: ['Europe/Berlin', 'America/St_Johns', 'Asia/Kathmandu', 'Australia/Lord_Howe', 'Africa/Cairo'][i % 5]!, isFree: (day) => day.endsWith('5') }
    const times = answerTimes(i % 3 === 0 ? 'working_days' : 'working_hours', calendar)
    const from = new Date(Date.UTC(2027, 0, 1) + next(730 * 86_400) * 1_000)
    const ms = 1 + next(40 * HOUR)
    const end = times.later(from, ms)
    expect([i, times.between(from, end), times.between(from, new Date(end.getTime() - 1))]).toEqual([i, ms, ms - 1])
  }
})

test('a calendar without any work ends all the same, and soon', () => {
  const began = performance.now()
  for (const calendar of [berlin({ week: {} }), berlin({ isFree: () => true })]) {
    expect(answerTimes('working_hours', calendar).later(at('2027-01-04T08:00Z'), HOUR)).toEqual(at('2027-01-04T09:00Z'))
    expect(answerTimes('working_days', calendar).middle(at('2027-01-04T08:00Z'), at('2027-01-05T08:00Z'))).toEqual(at('2027-01-05T08:00Z'))
  }
  // a year of work, one hour a week
  expect(answerTimes('working_hours', berlin({ week: { fri: '12:00-13:00' } })).later(at('2027-01-04T08:00Z'), 900 * HOUR).getUTCFullYear()).toBe(2044)
  expect(performance.now() - began).toBeLessThan(2_000)
})

test('over a weekend', () => {
  expect(overWeekendMs(5 * DAY, null)).toBe(5 * DAY)
  expect([1, 4, 5, 6, 10].map((days) => overWeekendMs(days * DAY, 'working_days') / DAY)).toEqual([3, 6, 7, 10, 14])
  expect(overWeekendMs(DAY / 2, 'working_days') / DAY).toBe(2.5)
  // from Friday at 17:00 to Monday at 17:00
  expect([8, 16, 40, 48].map((hours) => overWeekendMs(hours * HOUR, 'working_hours') / DAY)).toEqual([3, 4, 7, 10])
})
