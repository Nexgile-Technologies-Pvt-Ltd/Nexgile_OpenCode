/** The time that a person names with a yes: in the time zone of their clock, before the last one, and never one that is over. */
import { expect, test } from 'bun:test'
import { AT_ONCE, isSaid, readWhen, tomorrowAt, type When } from '../when.ts'

const NOW = Date.parse('2027-01-21T21:30:00Z')
const LATEST = '2027-04-01T00:00:00.000Z'
const read = (how: When['how'], wall = '', latest: string | null = LATEST, zone = 'Europe/Berlin', now = NOW) => readWhen({ how, wall }, { latest }, now, zone)

test('at once is no time, also where nothing can be put off', () => {
  expect(readWhen(AT_ONCE, { latest: LATEST }, NOW, 'Europe/Berlin')).toEqual({ goesAt: null })
  // the page has heard meanwhile that it cannot wait: the Runtime takes a yes for now alone
  expect(read('at', '2027-01-25T09:00', null)).toEqual({ goesAt: null })
})

test('tomorrow at nine is the next day of the person and not of UTC, also when the clocks change in that night', () => {
  expect(read('tomorrow')).toEqual({ goesAt: '2027-01-22T08:00:00.000Z' })
  expect(read('tomorrow', '', LATEST, 'Asia/Tokyo')).toEqual({ goesAt: '2027-01-23T00:00:00.000Z' })
  expect(read('tomorrow', '', LATEST, 'America/Los_Angeles')).toEqual({ goesAt: '2027-01-22T17:00:00.000Z' })
  // the night to 28 March has 23 hours in Berlin
  expect(new Date(tomorrowAt(Date.parse('2027-03-27T20:00:00Z'), 'Europe/Berlin', LATEST)!).toISOString()).toBe('2027-03-28T07:00:00.000Z')
  expect(new Date(tomorrowAt(Date.parse('2026-12-31T20:00:00Z'), 'Europe/Berlin', LATEST)!).toISOString()).toBe('2027-01-01T08:00:00.000Z')
  expect(tomorrowAt(NOW, 'Europe/Berlin', '2027-01-22T08:00:00.000Z')).toBeNull()
  expect(read('tomorrow', '', '2027-01-22T07:00:00.000Z')).toEqual({ wrong: 'inbox.problem.time_too_late' })
})

test('a day with its time counts as the clock of the person shows it, and what cannot be says why', () => {
  expect(read('at', '2027-01-25T09:15')).toEqual({ goesAt: '2027-01-25T08:15:00.000Z' })
  expect(read('at', '2027-03-29T09:15')).toEqual({ goesAt: '2027-03-29T07:15:00.000Z' })
  for (const wall of ['', '2027-02-30T09:00', 'tomorrow']) expect(read('at', wall)).toEqual({ wrong: 'inbox.problem.time_wrong' })
  expect(read('at', '2027-01-21T22:30')).toEqual({ wrong: 'inbox.problem.time_over' })
  expect(read('at', '2027-04-01T02:00')).toEqual({ wrong: 'inbox.problem.time_too_late' })
})

test('an answer that got lost is there when exactly this was said', () => {
  const said = (answer: 'yes' | 'no', goesAt: string | null, isMine = true, takenBackAt: string | null = null) => ({ decisions: [{ person: 'Ben', isMine, answer, goesAt, takenBackAt, reason: null, wanted: null, role: 'finance-lead', at: LATEST, channel: null, isAboutThem: false, saw: '' }] })
  expect(isSaid(said('yes', null), { answer: 'yes', goesAt: null })).toBe(true)
  expect(isSaid(said('yes', '2027-01-22T08:00:00Z'), { answer: 'yes', goesAt: '2027-01-22T08:00:00.000Z' })).toBe(true)
  // the yes of before, with the time that the person wanted to change
  expect(isSaid(said('yes', '2027-01-22T08:00:00.000Z'), { answer: 'yes', goesAt: '2027-01-23T08:00:00.000Z' })).toBe(false)
  expect(isSaid(said('yes', '2027-01-22T08:00:00.000Z'), { answer: 'yes', goesAt: null })).toBe(false)
  expect(isSaid(said('yes', '2027-01-22T08:00:00.000Z'), { answer: 'no', goesAt: null })).toBe(false)
  expect(isSaid(said('no', null), { answer: 'no', goesAt: null })).toBe(true)
  expect(isSaid(said('yes', null, false), { answer: 'yes', goesAt: null })).toBe(false)
  expect(isSaid(said('yes', null, true, LATEST), { answer: 'yes', goesAt: null })).toBe(false)
})
