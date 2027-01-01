import { describe, expect, test } from 'bun:test'
import { ALL_TIME, answerUntil, MOST_CLOSED_DAYS, NOTHING_SAID, saysWhen, USUAL_TIMES, type WorkingTime, workingTimeSchema, workTimes } from '../index.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const at = (text: string) => new Date(text)
const reads = (value: unknown) => {
  const read = workingTimeSchema.safeParse(value)
  return read.success ? read.data : read.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
}
/** `berlin` has said when its people work, and `quiet` nothing. */
const said: Record<string, WorkingTime> = {
  berlin: { week: { mon: '08:00-16:00', tue: '08:00-16:00', wed: '08:00-16:00', thu: '08:00-16:00', fri: '08:00-14:00' }, holidays: 'de-be', closed: ['2027-12-24', '2027-12-31'] },
  quiet: NOTHING_SAID,
}
const times = workTimes((area) => ({ said: said[area]!, timeZone: 'Europe/Berlin' }))

describe('what an administrator says', () => {
  test('days with their hours, a place for the holidays, and own days', () => {
    expect(reads(said.berlin)).toEqual(said.berlin!)
    expect(reads({})).toEqual({})
    expect(reads({ week: { sun: '22:00-06:00' } })).toEqual({ week: { sun: '22:00-06:00' } })
    // a page sends the days that are free without a word
    expect(reads({ week: { mon: '00:00-24:00', tue: undefined } })).toEqual({ week: { mon: '00:00-24:00' } })
  })

  test('hears what is wrong, and where', () => {
    expect(reads({ week: { mon: '9-17' } })).toEqual([expect.stringMatching(/^week\.mon: are no hours: from and until/)])
    expect(reads({ week: { mon: '25:00-26:00' } })).toEqual([expect.stringMatching(/^week\.mon: are no hours/)])
    expect(reads({ week: { mon: '09:00-09:00' } })).toEqual([expect.stringMatching(/^week\.mon: are no hours/)])
    expect(reads({ week: {} })).toEqual(['week: names no day on which somebody works'])
    expect(JSON.stringify(reads({ week: { monday: '09:00-17:00' } }))).toContain('monday')
    expect(reads({ holidays: 'de' })).toEqual([expect.stringMatching(/^holidays: is no place whose public holidays are known here/)])
    expect(reads({ holidays: 'atlantis' })).toHaveLength(1)
    expect(reads({ closed: ['2027-02-30'] })).toHaveLength(1)
    expect(reads({ closed: ['24.12.2027'] })).toHaveLength(1)
    expect(reads({ closed: ['2027-12-24', '2027-12-24'] })).toEqual(['closed: names a day twice'])
    expect(reads({ closed: Array.from({ length: MOST_CLOSED_DAYS + 1 }, (_, n) => new Date(Date.UTC(2027, 0, 1 + n)).toISOString().slice(0, 10)) })).toHaveLength(1)
    expect(reads({ zone: 'Europe/Berlin' })).toHaveLength(1)
  })
})

describe('how the time runs in an area', () => {
  test('every hour, where nobody says anything else', () => {
    for (const area of ['berlin', 'quiet']) for (const clock of [null, undefined]) expect(times.times(area, clock).later(at('2027-03-25T15:00:00Z'), DAY)).toEqual(at('2027-03-26T15:00:00Z'))
  })

  test('public holidays are free: Good Friday and Easter Monday, and 1 May only where it is one', () => {
    // Thursday before Easter 2027, which is on 28 March
    expect(times.times('berlin', 'working_days').later(at('2027-03-25T15:00:00Z'), DAY)).toEqual(at('2027-03-30T14:00:00Z'))
    // without a place only the weekend is free: Friday
    expect(times.times('quiet', 'working_days').later(at('2027-03-25T15:00:00Z'), DAY)).toEqual(at('2027-03-26T15:00:00Z'))
  })

  test('the days on which the company is closed are free, and the year after has its holidays too', () => {
    // Thursday, 23 December 2027: Friday is closed, Monday 27 is a working day
    expect(times.times('berlin', 'working_days').later(at('2027-12-23T10:00:00Z'), DAY)).toEqual(at('2027-12-27T10:00:00Z'))
    // 30 December: 31 is closed, 1 January is a Saturday
    expect(times.times('berlin', 'working_days').later(at('2027-12-30T10:00:00Z'), DAY)).toEqual(at('2028-01-03T10:00:00Z'))
    // five years ahead, without a list from anywhere
    expect(times.times('berlin', 'working_days').later(at('2032-03-25T15:00:00Z'), DAY)).toEqual(at('2032-03-30T14:00:00Z'))
  })

  test('only the hours of each day, with a shorter Friday', () => {
    // Friday 13:00 in Berlin, 4 hours: one is left today, three on Monday
    expect(times.times('berlin', 'working_hours').later(at('2027-06-04T11:00:00Z'), 4 * HOUR)).toEqual(at('2027-06-07T09:00:00Z'))
  })

  test('a word of the area holds for the next question', () => {
    const own: Record<string, WorkingTime> = { a: NOTHING_SAID }
    const now = workTimes((area) => ({ said: own[area]!, timeZone: 'UTC' }))
    expect(now.times('a', 'working_days').later(at('2027-06-04T12:00:00Z'), DAY)).toEqual(at('2027-06-07T12:00:00Z'))
    own.a = { week: { mon: '09:00-17:00', fri: '09:00-17:00', sat: '09:00-17:00' } }
    expect(now.times('a', 'working_days').later(at('2027-06-04T12:00:00Z'), DAY)).toEqual(at('2027-06-05T12:00:00Z'))
  })

  test('what the Runtime asks by itself counts working days once somebody has said when people work', () => {
    expect([times.ours('berlin'), times.ours('quiet'), USUAL_TIMES.ours('anything')]).toEqual(['working_days', null, null])
    expect([saysWhen(NOTHING_SAID), saysWhen({ holidays: 'at' })]).toEqual([false, true])
  })
})

test('until when somebody can answer, for whoever asks: with the clock of the package, and as always where nobody knows an area', () => {
  const asks = { times: (area: string, clock: 'working_days' | 'working_hours' | undefined) => times.times(area, clock) }
  const now = at('2027-06-04T12:00:00Z')
  const lengths = { deadlineMs: DAY, endMs: 2 * DAY }
  expect(answerUntil(asks, 'berlin', now, lengths)).toEqual({ deadline: '2027-06-05T12:00:00.000Z', end: '2027-06-06T12:00:00.000Z' })
  expect(answerUntil(asks, 'berlin', now, { ...lengths, clock: 'working_days' })).toEqual({ deadline: '2027-06-07T12:00:00.000Z', end: '2027-06-08T12:00:00.000Z', clock: 'working_days' })
  expect(answerUntil({}, 'berlin', now, { ...lengths, clock: 'working_days' })).toEqual({ deadline: '2027-06-07T12:00:00.000Z', end: '2027-06-08T12:00:00.000Z', clock: 'working_days' })
  expect(USUAL_TIMES.times('x', null).later(now, DAY)).toEqual(ALL_TIME.later(now, DAY))
})
