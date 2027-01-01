/** When something was changed, in a list. The days are those of the area, also on the two nights in which its clocks change. */
import { expect, test } from 'bun:test'
import { whenIn } from '../../alerts/words.ts'
import { momentOfDay } from '../../budgets/words.ts'
import { edgeIn } from '../../runs/find-words.ts'
import { spanIn, timesIn } from '../../runs/times.ts'
import { clockAt, dayTime } from '../../schedules/clock.ts'
import { agoIn, aheadIn, changedDayIn, clockIn, dayOf, endOfDay, momentIn, momentOfWall, nearDayIn, sinceIn } from '../time.ts'

const BERLIN = 'Europe/Berlin'
const since = (at: string, now: string, zone = BERLIN) => sinceIn('en', Date.parse(at), Date.parse(now), zone)

test('today has its time, yesterday its word, and every other day its date', () => {
  const now = '2027-06-16T10:00:00Z'
  expect(['2027-06-16T06:12:00Z', '2027-06-15T06:12:00Z', '2027-06-14T06:12:00Z', '2026-06-14T06:12:00Z'].map((at) => since(at, now))).toEqual(['Today, 08:12', 'Yesterday', '14 Jun', '14 Jun 2026'])
  expect(['2027-06-16T06:12:00Z', '2027-06-15T06:12:00Z', '2027-06-14T06:12:00Z'].map((at) => sinceIn('de', Date.parse(at), Date.parse(now), BERLIN))).toEqual(['Heute, 08:12', 'Gestern', '14. Juni'])
  // the clock of the Runtime is a little ahead of the one of this computer, over midnight
  expect(since('2027-06-16T22:00:01Z', '2027-06-16T21:59:59Z')).toBe('17 Jun')
})

test('a day ends at midnight in the area, wherever the reader sits', () => {
  // 23:30 and 00:30 in Berlin
  expect(since('2027-06-15T21:30:00Z', '2027-06-15T22:30:00Z')).toBe('Yesterday')
  expect(since('2027-06-15T21:30:00Z', '2027-06-15T22:30:00Z', 'UTC')).toBe('Today, 21:30')
  expect(since('2027-06-15T21:30:00Z', '2027-06-15T22:30:00Z', 'Pacific/Auckland')).toBe('Today, 09:30')
})

test('whoever travels with the page open sees the clock of where they are, and not of where they opened it', () => {
  const before = process.env.TZ
  const clockOf = (zone: string): string => {
    process.env.TZ = zone
    return clockIn('en', Date.parse('2027-06-15T06:12:00Z'))
  }
  try {
    expect([clockOf('Europe/Berlin'), clockOf('Asia/Tokyo'), clockOf('Europe/Berlin')]).toEqual(['08:12', '15:12', '08:12'])
  } finally {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  }
})

test('a day of 23 or 25 hours is one day', () => {
  // the clocks go forward in the night of 28 March 2027, and back in that of 31 October
  expect([since('2027-03-27T23:30:00Z', '2027-03-28T21:30:00Z'), since('2027-03-27T22:30:00Z', '2027-03-28T21:30:00Z'), since('2027-03-28T21:30:00Z', '2027-03-28T22:10:00Z')]).toEqual(['Today, 00:30', 'Yesterday', 'Yesterday'])
  expect([since('2027-10-30T22:30:00Z', '2027-10-31T22:30:00Z'), since('2027-10-30T21:30:00Z', '2027-10-31T22:30:00Z'), since('2027-10-31T01:30:00Z', '2027-10-31T22:30:00Z')]).toEqual(['Today, 00:30', 'Yesterday', 'Today, 02:30 (GMT+1)'])
})

test('the end that somebody chooses is the last minute of that day in the area, also when its clocks change', () => {
  const end = (day: string, zone = BERLIN) => new Date(endOfDay(day, zone)!).toISOString().slice(0, 16)
  expect([end('2027-06-15'), end('2027-01-15'), end('2027-06-15', 'UTC'), end('2027-06-15', 'Pacific/Kiritimati'), end('2027-06-15', 'Asia/Kolkata')]).toEqual(['2027-06-15T21:59', '2027-01-15T22:59', '2027-06-15T23:59', '2027-06-15T09:59', '2027-06-15T18:29'])
  // the nights before and after the clocks change, forward in March and back in October
  expect(['2027-03-27', '2027-03-28', '2027-10-30', '2027-10-31'].map((day) => end(day))).toEqual(['2027-03-27T22:59', '2027-03-28T21:59', '2027-10-30T21:59', '2027-10-31T22:59'])
  // where they change at midnight itself
  for (const day of ['2027-03-27', '2027-03-28', '2027-10-30', '2027-10-31']) expect([day, dayOf(endOfDay(day, 'Asia/Beirut')!, 'Asia/Beirut')]).toEqual([day, day])
  // 23:59 is there twice on the third of April, and there is no midnight on the fifth of September
  expect([end('2027-04-03', 'America/Santiago'), end('2027-09-04', 'America/Santiago'), end('9999-12-31', 'UTC')]).toEqual(['2027-04-04T03:59', '2027-09-05T03:59', '9999-12-31T23:59'])
  expect(['', 'x', '2027-02-30', '2027-13-01', '15.06.2027'].map((day) => endOfDay(day, BERLIN))).toEqual([null, null, null, null, null])
})

test('a time that the clocks leave out comes as much later, and one that they show twice is the first, east and west of Greenwich', () => {
  const at = (wall: string, zone: string) => momentIn('en', momentOfWall(wall, zone)!, zone)
  expect([at('2027-03-28T02:30', BERLIN), at('2027-03-14T02:30', 'America/New_York'), at('2027-03-28T00:00', 'Atlantic/Azores'), at('2027-10-03T02:10', 'Australia/Lord_Howe')]).toEqual([
    '28 March 2027 at 03:30', '14 March 2027 at 03:30', '28 March 2027 at 01:00', '3 October 2027 at 02:40',
  ])
  expect([at('2027-10-31T02:30', BERLIN), at('2027-11-07T01:30', 'America/New_York')]).toEqual(['31 October 2027 at 02:30 (GMT+2)', '7 November 2027 at 01:30 (GMT-4)'])
  // the minutes before and after
  expect([at('2027-03-28T01:59', BERLIN), at('2027-03-28T03:00', BERLIN), at('2027-10-31T03:00', BERLIN), at('2027-03-14T01:59', 'America/New_York')]).toEqual(['28 March 2027 at 01:59', '28 March 2027 at 03:00', '31 October 2027 at 03:00', '14 March 2027 at 01:59'])
})

test('a moment in the hour that comes twice says which of the two it is, and no other does', () => {
  const moments = (zone: string, ...all: string[]) => all.map((at) => momentIn('en', Date.parse(at), zone).replace(/^.* at /, ''))
  expect(moments(BERLIN, '2026-10-24T23:59:59Z', '2026-10-25T00:00:00Z', '2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z', '2026-10-25T01:59:59Z', '2026-10-25T02:00:00Z')).toEqual(['01:59', '02:00 (GMT+2)', '02:30 (GMT+2)', '02:30 (GMT+1)', '02:59 (GMT+1)', '03:00'])
  // when they go forward, an hour is missing and none is there twice
  expect(moments(BERLIN, '2027-03-28T00:59:00Z', '2027-03-28T01:00:00Z')).toEqual(['01:59', '03:00'])
  // 02:00 becomes 01:30 there
  expect(moments('Australia/Lord_Howe', '2027-04-03T14:29:00Z', '2027-04-03T14:45:00Z', '2027-04-03T15:15:00Z', '2027-04-03T15:30:00Z')).toEqual(['01:29', '01:45 (GMT+11)', '01:45 (GMT+10:30)', '02:00'])
  expect(momentIn('de', Date.parse('2026-10-25T01:30:00Z'), BERLIN)).toBe('25. Oktober 2026 um 02:30 (GMT+1)')
  expect(moments('UTC', '2026-10-25T01:30:00Z')).toEqual(['01:30'])
})

test('the day of a moment is the one that the area has', () => {
  expect([dayOf(Date.parse('2027-06-15T22:30:00Z'), BERLIN), dayOf(Date.parse('2027-06-15T22:30:00Z'), 'UTC'), dayOf(Date.parse('2026-12-31T23:30:00Z'), BERLIN)]).toEqual(['2027-06-16', '2027-06-15', '2027-01-01'])
})

test('when a system says that something was changed there, midnight in UTC is a day and no moment', () => {
  const changed = (moment: string, zone = BERLIN) => changedDayIn('en', moment, zone)
  expect([changed('2027-06-15T00:00:00.000Z', 'America/New_York'), changed('2027-06-15T00:00:00Z'), changed('2027-06-15')]).toEqual(['15 Jun 2027', '15 Jun 2027', '15 Jun 2027'])
  expect([changed('2027-06-15T22:30:00.000Z'), changed('2027-06-15T22:30:00.000Z', 'UTC'), changed('2027-06-15T02:30:00Z', 'America/New_York')]).toEqual(['16 Jun 2027', '15 Jun 2027', '14 Jun 2027'])
  // the nights in which the clocks change
  expect([changed('2027-03-28T22:30:00Z'), changed('2027-10-31T22:30:00Z')]).toEqual(['29 Mar 2027', '31 Oct 2027'])
})

test('beside a source the time stands only where the system knows it', () => {
  const times = timesIn('en', 'America/New_York', '2027-06-15T10:00:00Z', '2027-06-15T10:00:00Z')
  expect([times.asOf('2027-06-15T00:00:00.000Z'), times.asOf('2027-06-15T14:02:00.000Z')]).toEqual(['15 Jun 2027', '15 Jun 2027, 10:02'])
})

test('what happened this moment was a second ago, and never "0 seconds ago"', () => {
  expect([-3000, 0, 400, 1600, 59_000, 61_000].map((ms) => agoIn('en', ms))).toEqual(['1 second ago', '1 second ago', '1 second ago', '2 seconds ago', '59 seconds ago', '1 minute ago'])
  expect(agoIn('de', 0)).toBe('vor 1 Sekunde')
  expect(aheadIn('en', 0)).toBe('in 1 second')
})

test('a day of another year has its year, before and after this one', () => {
  const near = (day: string, today: string) => [nearDayIn('en', day, today), nearDayIn('de', day, today)]
  expect(near('2026-12-31', '2026-12-31T23:59:59.999Z')).toEqual(['31 Dec', '31. Dez.'])
  expect(near('2026-12-31', '2027-01-01')).toEqual(['31 Dec 2026', '31.12.2026'])
  expect(near('2027-01-01', '2026-12-31')).toEqual(['1 Jan 2027', '01.01.2027'])
  // without a day, it is the one of now
  expect(nearDayIn('en', new Date().toISOString().slice(0, 10))).not.toMatch(/\d{4}/)
})

test('so do the short forms of a list, of a run, of an alert, of a budget and of a filter', () => {
  const [first, second, after] = ['2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z', '2026-10-25T02:30:00Z'] as const
  const now = Date.parse('2026-12-24T12:00:00Z')
  const each: Array<(at: string) => string> = [
    (at) => clockIn('en', Date.parse(at), BERLIN), (at) => clockAt({ language: 'en' }, at, BERLIN, true), (at) => dayTime({ language: 'en' }, at, now, BERLIN), (at) => whenIn({ language: 'en' }, at, now, BERLIN),
    (at) => momentOfDay({ language: 'en' }, at, BERLIN), (at) => edgeIn('en', BERLIN, at), (at) => timesIn('en', BERLIN, at, at).moment(at), (at) => timesIn('en', BERLIN, at, at).time(at),
  ]
  for (const shown of each) expect([shown(first), shown(second), shown(after)]).toEqual([expect.stringMatching(/02:30(:00)? \(GMT\+2\)$/), expect.stringMatching(/02:30(:00)? \(GMT\+1\)$/), expect.stringMatching(/03:30(:00)?$/)])
  // a part of a day, from one half past two to the other
  expect(spanIn('en', BERLIN, first, second)).toBe('25 Oct 2026, 02:30 (GMT+2) – 25 Oct 2026, 02:30 (GMT+1)')
  expect(spanIn('en', BERLIN, after, '2026-10-25T03:30:00Z')).toMatch(/^25 Oct 2026, 03:30\s?–\s?04:30$/)
  // what goes on over the change says it at every time, as before
  const over = timesIn('en', BERLIN, '2026-10-24T20:00:00Z', after)
  expect([over.time('2026-10-24T20:00:00Z'), over.time(second), over.time(after)]).toEqual(['22:00 (GMT+2)', '02:30 (GMT+1)', '03:30 (GMT+1)'])
})
