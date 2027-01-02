/** When an appointment cannot be, and when it can be near to that (#2215, docs/agents/appointments.md). */
import { describe, expect, test } from 'bun:test'
import type { AppointmentTimes, Json } from '../../contracts/index.ts'
import { type AskedTime, calendarsOf, isHeardOf, oddTime, takenBy, tellOddTime, timeDetails, unreadOf } from '../appointments.ts'
import { timeWords } from '../../work-time/index.ts'

/** A Wednesday, and the clock of Berlin is an hour ahead until the Sunday after it. */
const at = (day: number, hour: string): string => new Date(`2027-03-${day}T${hour}:00${day < 28 ? '+01:00' : '+02:00'}`).toISOString()
const span = (day: number, from: string, until: string) => ({ from: at(day, from), until: at(day, until) })
const MIA = 'mia@acme.test'
const times = (more: Partial<AppointmentTimes> = {}, busy: Array<ReturnType<typeof span>> = []): AppointmentTimes => ({
  dates: [span(24, '10:00', '11:00')], zone: 'Europe/Berlin', invites: true, looked: { from: at(24, '00:00'), until: new Date('2027-04-01T00:00:00+02:00').toISOString() }, calendars: [{ of: null, kind: 'calendar', busy }], takes: [{ of: null, isGuest: false }], ...more,
})
const odd = (of: AppointmentTimes, more: Partial<AskedTime> = {}) => oddTime({ times: of, now: new Date('2027-03-22T09:00:00Z'), timeZone: 'Europe/Berlin', working: {}, others: [], ...more })
/** `24 11:00`, by the clock of Berlin. */
const free = (found: ReturnType<typeof oddTime>): string[] => found!.shown.free.map(({ from }) => new Date(Date.parse(from) + (from < '2027-03-28T01' ? 1 : 2) * 3_600_000).toISOString().slice(8, 16).replace('T', ' '))

describe('a time at which something else stands', () => {
  test('is odd, and one that only touches it is not', () => {
    expect(odd(times({}, [span(24, '09:00', '10:00'), span(24, '11:00', '12:00')]))).toBeNull()
    expect(odd(times({}, [span(24, '10:59', '11:30')]))).toMatchObject({ what: ['taken'], asks: true, shown: { isSeries: false, isPast: false, more: 0, timeZone: 'Europe/Berlin', taken: [{ of: null, kind: 'calendar', ...span(24, '10:59', '11:30') }] } })
  })
  test('has the nearest free times beside it: some of the day, and one of each day after it', () => {
    expect(free(odd(times({}, [span(24, '10:00', '11:00')])))).toEqual(['24 09:00', '24 11:00', '24 12:00', '25 10:00', '26 10:00'])
    // none of them lies over another one, and the weekend is left out
    expect(free(odd(times({}, [span(24, '08:00', '20:00')])))).toEqual(['25 10:00', '26 10:00', '29 10:00', '30 10:00', '31 10:00'])
    expect(free(odd(times({}, [span(24, '08:00', '10:30'), span(25, '00:00', '23:59')])))).toEqual(['24 10:30', '24 11:30', '24 12:30', '26 10:00', '29 10:00'])
  })
  test('is free only when all of them are', () => {
    const calendars: AppointmentTimes['calendars'] = [{ of: null, kind: 'calendar', busy: [span(24, '10:00', '12:00')] }, { of: MIA, kind: 'guest', busy: [span(24, '08:00', '10:00'), span(24, '12:30', '14:00')] }]
    expect(free(odd(times({ calendars })))).toEqual(['24 14:00', '24 15:00', '24 16:00', '25 10:00', '26 10:00'])
  })
  test('goes by what the area says of its days, and by its holidays', () => {
    const busy = [span(24, '08:00', '20:00')]
    expect(free(odd(times({}, busy), { working: { week: { wed: '09:00-17:00', thu: '13:00-15:00', sat: '09:00-12:00' } } }))).toEqual(['25 13:00', '27 10:00', '31 10:00'])
    // Good Friday is the 26th, and Easter Monday the 29th
    expect(free(odd(times({}, busy), { working: { holidays: 'de-be', closed: ['2027-03-25'] } }))).toEqual(['30 10:00', '31 10:00'])
  })
  test('an hour that the company does not know is no mistake: at seven in the evening, or on a Saturday', () => {
    const evening = times({ dates: [span(24, '19:00', '20:30')] }, [span(24, '19:00', '20:00')])
    expect(free(odd(evening))).toEqual(['24 14:30', '24 16:00', '24 17:30', '25 19:00', '26 19:00'])
    expect(free(odd(times({ dates: [span(27, '10:00', '11:00')] }, [span(27, '10:00', '11:00')])))).toEqual(['27 09:00', '27 11:00', '27 12:00', '29 10:00', '30 10:00'])
  })
  test('nothing that is over by now, and nothing where nobody has looked', () => {
    expect(free(odd(times({}, [span(24, '10:00', '11:00')]), { now: new Date(at(24, '09:30')) }))).toEqual(['24 11:00', '24 12:00', '24 13:00', '25 10:00', '26 10:00'])
    expect(free(odd(times({ looked: { from: at(24, '00:00'), until: at(24, '12:00') } }, [span(24, '10:00', '11:00')])))).toEqual(['24 08:00', '24 09:00', '24 11:00'])
  })
  test('of a series: all its dates have to be free, and it stays on its days', () => {
    const dates = [span(24, '10:00', '11:00'), span(31, '10:00', '11:00')]
    const found = odd(times({ dates }, [span(31, '10:30', '11:30'), span(24, '09:00', '10:00')]))
    expect(found!.shown).toMatchObject({ isSeries: true, ...span(24, '10:00', '11:00'), taken: [span(31, '10:30', '11:30')] })
    expect(free(found)).toEqual(['24 08:00', '24 11:30', '24 12:30'])
  })
  test('a quarter past is no reason to offer only full hours', () => {
    expect(free(odd(times({ dates: [span(24, '10:15', '10:45')] }, [span(24, '10:00', '10:45')])))).toEqual(['24 09:30', '24 10:45', '24 11:15', '25 10:15', '26 10:15'])
  })
  test('more than ten are counted', () => {
    const many = Array.from({ length: 12 }, (_, n) => span(24, '10:00', `10:${20 + n}`))
    expect(odd(times({}, many))!.shown).toMatchObject({ more: 2, taken: { length: 10 } })
  })
  test('another action that takes it in this moment stands beside what the calendar shows', () => {
    const others = takenBy([{ attemptId: '7', name: 'office/', ...span(24, '10:30', '11:30') }, { attemptId: '8', name: MIA, ...span(24, '10:00', '11:00') }], times(), 'office/')
    expect(odd(times(), { others })!.shown.taken).toEqual([{ of: MIA, kind: 'guest', ...span(24, '10:00', '11:00'), isOurs: true }, { of: null, kind: 'calendar', ...span(24, '10:30', '11:30'), isOurs: true }])
    expect(calendarsOf(times({ takes: [{ of: null, isGuest: false }, { of: MIA, isGuest: true }] }), 'office/')).toEqual([{ name: 'office/', isGuest: false }, { name: MIA, isGuest: true }])
  })
})

describe('a time that is odd by itself', () => {
  test('one that is over: whoever is invited would stand there in vain, and a note for oneself bothers nobody', () => {
    const now = new Date(at(24, '12:00'))
    expect(odd(times(), { now })).toMatchObject({ what: ['past'], asks: true, shown: { isPast: true, taken: [] } })
    expect(odd(times({ invites: false }), { now })).toMatchObject({ what: ['past'], asks: false })
    // it has begun
    expect(odd(times(), { now: new Date(at(24, '10:05')) })).toMatchObject({ what: ['past'] })
    expect(odd(times({ invites: false }), { now: new Date(at(24, '10:05')) })).toBeNull()
    // a series that began last week goes on
    expect(odd(times({ dates: [span(24, '10:00', '11:00'), span(31, '10:00', '11:00')] }), { now })).toBeNull()
  })
  test('at night, and on a day on which nobody works: only when somebody is invited, and no person is asked', () => {
    const night = times({ dates: [span(24, '03:00', '04:00')] })
    expect(odd(night)).toMatchObject({ what: ['night'], asks: false })
    expect(odd({ ...night, invites: false })).toBeNull()
    expect(odd(times({ dates: [span(24, '21:30', '23:00')] }))).toBeNull()
    expect(odd(times({ dates: [span(27, '10:00', '11:00')] }))).toBeNull()
    expect(odd(times({ dates: [span(27, '10:00', '11:00')] }), { working: { week: { mon: '09:00-17:00' } } })).toMatchObject({ what: ['closed'], asks: false })
    expect(odd(times({ dates: [span(26, '10:00', '11:00')] }), { working: { holidays: 'de-be' } })).toMatchObject({ what: ['closed'] })
    // that it is taken as well comes first
    expect(odd(times({ dates: night.dates }, [span(24, '03:00', '04:00')]))).toMatchObject({ what: ['taken', 'night'], asks: true })
  })
  test('a system that is asked without a zone answers by the clock of UTC, and people read that of their workflow', () => {
    const found = odd(times({ zone: 'UTC' }, [span(24, '10:00', '11:00')]))!
    expect(found.shown.timeZone).toBe('Europe/Berlin')
    expect(free(found)).toEqual(['24 09:00', '24 11:00', '24 12:00', '25 10:00', '26 10:00'])
  })
})

describe('what an agent hears', () => {
  test('when it is taken, who is busy, when it is free with the offset of that day, and that it must not choose for somebody', () => {
    const found = odd(times({ calendars: [{ of: null, kind: 'calendar', busy: [span(24, '10:00', '11:00')] }, { of: MIA, kind: 'guest', busy: [span(24, '10:30', '12:00')] }] }, []))!
    const text = tellOddTime(found)
    expect(text).toStartWith('The calendar was asked once more, and the time of this appointment (Wednesday 2027-03-24, 10:00 to 11:00, by the clock of Europe/Berlin) is taken already. Busy is this calendar: Wednesday 2027-03-24, 10:00 to 11:00; mia@acme.test: Wednesday 2027-03-24, 10:30 to 12:00. Nothing has happened.')
    expect(text).toContain('Wednesday 2027-03-24, 12:00 to 13:00 (from "2027-03-24T12:00:00+01:00")')
    expect(text).toContain('Take another time only when whoever it is for has left that to you.')
    expect(text).toEndWith('ask for it once more as it is, and a person decides.')
    expect(tellOddTime(odd(times({ dates: [span(24, '03:00', '04:00')] }))!)).toContain('That is at night. Most often the hour was meant by another clock: write it with the offset of that place, such as "2027-03-24T03:00:00+01:00" for this one. Nothing has happened. ')
    expect(tellOddTime(odd(times(), { now: new Date('2028-01-01T00:00:00Z') })!)).toContain('and that is over. Look at the year, the month and the hour once more. Nothing has happened. If it has to be')
  })
  test('a time over midnight is written with both days', () => {
    expect(timeWords({ from: at(24, '23:00'), until: at(25, '01:00') }, 'Europe/Berlin')).toBe('Wednesday 2027-03-24, 23:00 to 2027-03-25, 01:00')
    expect(timeWords({ from: at(24, '23:00'), until: at(25, '00:00') }, 'Europe/Berlin')).toBe('Wednesday 2027-03-24, 23:00 to 24:00')
  })
  test('once for the same time and the same reason', () => {
    const found = odd(times({}, [span(24, '10:00', '11:00')]))!
    const heard = timeDetails(found)
    expect(isHeardOf(found, [])).toBe(false)
    expect(isHeardOf(found, [undefined, heard])).toBe(true)
    expect(isHeardOf(odd(times({ dates: [span(24, '12:00', '13:00')] }, [span(24, '12:00', '13:00')]))!, [heard])).toBe(false)
    // it was at night then, and is taken now
    expect(isHeardOf(found, [{ ...heard, what: ['night'] } as Json])).toBe(false)
    // and not for ever
    expect(isHeardOf(found, Array.from({ length: 4 }, () => null))).toBe(true)
  })
})

describe('whoever has decided', () => {
  test('has the last word about what they have read, and about nothing else', () => {
    const [first, second] = [odd(times({}, [span(24, '10:00', '11:00')]))!, odd(times({}, [span(24, '10:00', '11:00'), span(24, '10:30', '11:30')]))!]
    expect([unreadOf(null, null), unreadOf(null, first.shown), unreadOf(first, first.shown), unreadOf(first, second.shown)]).toEqual([false, false, false, false])
    expect([unreadOf(first, null), unreadOf(second, first.shown)]).toEqual([true, true])
    const later = odd(times(), { now: new Date(at(24, '12:00')) })!
    expect([unreadOf(later, first.shown), unreadOf(later, later.shown)]).toEqual([true, false])
    // nobody is asked because of the night, so nobody has to read it
    expect(unreadOf(odd(times({ dates: [span(24, '03:00', '04:00')] })), null)).toBe(false)
  })
})
