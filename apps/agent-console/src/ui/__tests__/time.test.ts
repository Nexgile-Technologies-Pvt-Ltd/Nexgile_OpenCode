/** When something was changed, in a list. The days are those of the area, also on the two nights in which its clocks change. */
import { expect, test } from 'bun:test'
import { timesIn } from '../../runs/times.ts'
import { agoIn, aheadIn, changedDayIn, dayOf, endOfDay, momentIn, nearDayIn, sinceIn } from '../time.ts'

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

test('a day of 23 or 25 hours is one day', () => {
  // the clocks go forward in the night of 28 March 2027, and back in that of 31 October
  expect([since('2027-03-27T23:30:00Z', '2027-03-28T21:30:00Z'), since('2027-03-27T22:30:00Z', '2027-03-28T21:30:00Z'), since('2027-03-28T21:30:00Z', '2027-03-28T22:10:00Z')]).toEqual(['Today, 00:30', 'Yesterday', 'Yesterday'])
  expect([since('2027-10-30T22:30:00Z', '2027-10-31T22:30:00Z'), since('2027-10-30T21:30:00Z', '2027-10-31T22:30:00Z'), since('2027-10-31T01:30:00Z', '2027-10-31T22:30:00Z')]).toEqual(['Today, 00:30', 'Yesterday', 'Today, 02:30'])
})

test('the end that somebody chooses is the last minute of that day in the area, also when its clocks change', () => {
  const end = (day: string, zone = BERLIN) => new Date(endOfDay(day, zone)!).toISOString().slice(0, 16)
  expect([end('2027-06-15'), end('2027-01-15'), end('2027-06-15', 'UTC'), end('2027-06-15', 'Pacific/Kiritimati'), end('2027-06-15', 'Asia/Kolkata')]).toEqual(['2027-06-15T21:59', '2027-01-15T22:59', '2027-06-15T23:59', '2027-06-15T09:59', '2027-06-15T18:29'])
  // the nights before and after the clocks change, forward in March and back in October
  expect(['2027-03-27', '2027-03-28', '2027-10-30', '2027-10-31'].map((day) => end(day))).toEqual(['2027-03-27T22:59', '2027-03-28T21:59', '2027-10-30T21:59', '2027-10-31T22:59'])
  // where they change at midnight itself
  for (const day of ['2027-03-27', '2027-03-28', '2027-10-30', '2027-10-31']) expect([day, dayOf(endOfDay(day, 'Asia/Beirut')!, 'Asia/Beirut')]).toEqual([day, day])
  expect(['', 'x', '2027-02-30', '2027-13-01', '15.06.2027'].map((day) => endOfDay(day, BERLIN))).toEqual([null, null, null, null, null])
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
