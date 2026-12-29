/** The times that an area can give a schedule (FLW-1, #2062): several a day, the last day of the month, and days that are left out. */
import { describe, expect, test } from 'bun:test'
import { holidayOn, timesProblem } from '../../schedules/index.ts'
import { lastTime, nextTime, plannedTimes, type Schedule, timesUntil } from '../schedule.ts'

const MINUTE = 60_000
const DAY = 86_400_000
const iso = (at: Date): string => at.toISOString().slice(0, 16)
function between(schedule: Schedule, from: string, to: string): Date[] {
  const found: Date[] = []
  for (let at = nextTime(schedule, new Date(Date.parse(from) - 1)); at && at < new Date(to); at = nextTime(schedule, at)) found.push(at)
  return found
}

describe('ten made-up years in five time zones', () => {
  // the clock changes in spring and autumn, the other way round on the southern half, by half an hour, at midnight, and never
  const ZONES = ['Europe/Berlin', 'America/New_York', 'Australia/Lord_Howe', 'America/Santiago', 'Asia/Kolkata']
  const [FROM, TO] = ['2027-01-01T12:00Z', '2037-01-01T12:00Z']

  for (const timeZone of ZONES) {
    const format = new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    const wall = (at: number): [day: string, time: string] => format.format(at).split(', ') as [string, string]
    /** Whether a clock on the wall ever shows this on that day: asks each of its minutes. */
    const isShown = (day: string, time: string): boolean => {
      for (let at = Date.parse(`${day}T00:00Z`) - DAY; at < Date.parse(`${day}T00:00Z`) + 2 * DAY; at += MINUTE) if (wall(at).join(' ') === `${day} ${time}`) return true
      return false
    }

    test(`${timeZone}: each planned start comes once, on its day, and only later when the clock leaves its time out`, () => {
      for (const time of ['02:30', '00:00', '07:00', '23:45']) {
        const cron = `${Number(time.slice(3))} ${Number(time.slice(0, 2))} * * *`
        const all = between({ cron: [cron], timeZone }, FROM, TO)
        const seen = all.map((at) => wall(at.getTime()))
        // 3,653 days: 2028, 2032 and 2036 have one more
        expect([time, all.length, new Set(seen.map(([day]) => day)).size]).toEqual([time, 3653, 3653])
        const moved = seen.filter(([, shown]) => shown !== time)
        for (const [day, shown] of moved) expect([day, shown > time, isShown(day, time)]).toEqual([day, true, false])
        // no other day was moved without a reason, and none of them twice
        expect(moved.length).toBeLessThanOrEqual(10)
      }
    }, 30_000)

    test(`${timeZone}: whoever asks at any moment gets the same times, and a program that was off finds the last of them`, () => {
      const schedule: Schedule = { cron: ['30 2 * * *', '15 14 * * 1-5'], timeZone }
      const all = between(schedule, FROM, TO)
      for (let index = 1; index < all.length; index += 7) {
        const [before, at] = [all[index - 1]!, all[index]!]
        const halfway = new Date((before.getTime() + at.getTime()) / 2)
        expect(nextTime(schedule, halfway)).toEqual(at)
        expect(lastTime(schedule, all[Math.max(0, index - 20)]!, halfway)).toEqual(before)
      }
    }, 30_000)
  }
})

describe('the days of a month', () => {
  const berlin = (...cron: string[]): Schedule => ({ cron, timeZone: 'Europe/Berlin' })
  const days = (schedule: Schedule, from = '2027-12-31T00:00Z', to = '2028-12-31T00:00Z') => between(schedule, from, to).map((at) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(at).slice(5)).join(' ')

  test('the last one comes in each month, also in a leap year', () => {
    expect(days(berlin('0 18 L * *'), '2028-01-01T00:00Z', '2029-01-01T00:00Z')).toBe('01-31 02-29 03-31 04-30 05-31 06-30 07-31 08-31 09-30 10-31 11-30 12-31')
    expect(days(berlin('0 18 L 2 *'), '2027-01-01T00:00Z', '2030-01-01T00:00Z')).toBe('02-28 02-29 02-28')
    // the first and the last, and the last one that is no other day than the 31st
    expect(days(berlin('0 18 1,L 2,3 *'), '2028-01-01T00:00Z', '2028-06-01T00:00Z')).toBe('02-01 02-29 03-01 03-31')
    expect(days(berlin('0 18 31,L 1 *'), '2028-01-01T00:00Z', '2028-06-01T00:00Z')).toBe('01-31')
  })
  test('the 31st comes in seven months, and the 29 of February every four years', () => {
    expect(days(berlin('0 7 31 * *'), '2028-01-01T00:00Z', '2029-01-01T00:00Z')).toBe('01-31 03-31 05-31 07-31 08-31 10-31 12-31')
    expect(between(berlin('0 7 29 2 *'), '2027-01-01T00:00Z', '2037-01-01T00:00Z').map(iso)).toEqual(['2028-02-29T06:00', '2032-02-29T06:00', '2036-02-29T06:00'])
  })
  test('what is no day is refused, and "L" stands for a day of the month alone', () => {
    expect(['0 7 L * *', '0 7 1,15,L * 1-5', '* * * * *'].map(timesProblem)).toEqual([null, null, null])
    for (const wrong of ['L 7 * * *', '0 7 * L *', '0 7 * * L', '0 7 L-3 * *', '0 7 LW * *', '0 7 32 * *', '0 7 * *', '', '@daily']) expect([wrong, timesProblem(wrong) === null]).toEqual([wrong, false])
  })
})

describe('several times', () => {
  test('come in their order, and one that two lines have comes once', () => {
    const schedule: Schedule = { cron: ['30 13 * * *', '0 7 * * *', '0 7 * * 1'], timeZone: 'Europe/Berlin' }
    expect(between(schedule, '2027-01-04T00:00Z', '2027-01-06T00:00Z').map(iso)).toEqual(['2027-01-04T06:00', '2027-01-04T12:30', '2027-01-05T06:00', '2027-01-05T12:30'])
    expect(iso(lastTime(schedule, new Date('2027-01-04T06:00Z'), new Date('2027-01-05T07:00Z')))).toBe('2027-01-05T06:00')
  })
  test('that were missed are counted, and the last ones of them are there', () => {
    const schedule: Schedule = { cron: ['0 7 * * *'], timeZone: 'Europe/Berlin' }
    const { times, all } = timesUntil(schedule, new Date('2027-01-04T06:00Z'), new Date('2027-01-08T05:59Z'), 2)
    expect([times.map(iso), all]).toEqual([['2027-01-06T06:00', '2027-01-07T06:00'], 4])
    // a schedule of every minute that was off for a year takes no time to speak of
    const began = performance.now()
    expect(timesUntil({ cron: '* * * * *', timeZone: 'Europe/Berlin' }, new Date('2027-01-01T00:00Z'), new Date('2028-01-01T00:00Z'), 1).all).toBe(10_080)
    expect(performance.now() - began).toBeLessThan(1_000)
  })
})

describe('days that are left out', () => {
  const schedule: Schedule = { cron: ['0 7 * * 1-5'], timeZone: 'Europe/Berlin', leaveOut: { holidays: 'de-be', days: ['2027-01-05'] } }

  test('the next five show them between the days that start', () => {
    expect(plannedTimes(schedule, new Date('2026-12-28T05:00Z'), 5).map(({ at, leftOut }) => [iso(at), leftOut])).toEqual([
      ['2026-12-28T06:00', null], ['2026-12-29T06:00', null], ['2026-12-30T06:00', null], ['2026-12-31T06:00', null],
      ['2027-01-01T06:00', { holiday: { en: 'New Year’s Day', de: 'Neujahr' } }], ['2027-01-04T06:00', null],
    ])
    expect(plannedTimes(schedule, new Date('2027-01-04T12:00Z'), 1).map(({ leftOut }) => leftOut)).toEqual(['own_day', null])
  })
  test('nothing starts on any of them in ten years, and every other working day does', () => {
    const started = new Set(between(schedule, '2027-01-01T00:00Z', '2037-01-01T00:00Z').map((at) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(at)))
    let holidays = 0
    for (let day = Date.parse('2027-01-01T00:00Z'); day < Date.parse('2037-01-01T00:00Z'); day += DAY) {
      const text = new Date(day).toISOString().slice(0, 10)
      const isWorking = ![0, 6].includes(new Date(day).getUTCDay())
      const isOut = holidayOn('de-be', day) !== null || text === '2027-01-05'
      if (isWorking && isOut) holidays++
      expect([text, started.has(text)]).toEqual([text, isWorking && !isOut])
    }
    expect(holidays).toBeGreaterThan(70)
  })
  test('the day is the one of the zone, and not that of UTC', () => {
    // midnight in Tokyo is the evening before in UTC
    const tokyo: Schedule = { cron: '0 0 * * *', timeZone: 'Asia/Tokyo', leaveOut: { days: ['2027-05-03'] } }
    expect(between(tokyo, '2027-05-01T00:00Z', '2027-05-04T00:00Z').map(iso)).toEqual(['2027-05-01T15:00', '2027-05-03T15:00'])
  })
  test('where the clock leaves out the last hour of a day, its start belongs to that day', () => {
    // in Nuuk 23:00 becomes 00:00 on Saturday, 27 March 2027, so 23:30 comes at 00:30 on Sunday
    const nuuk = (day: string): Schedule => ({ cron: '30 23 * * *', timeZone: 'America/Nuuk', leaveOut: { days: [day] } })
    const plan = (day: string) => plannedTimes(nuuk(day), new Date('2027-03-27T12:00Z'), 2).map(({ at, leftOut }) => [iso(at), leftOut])
    expect(plan('2027-03-27')).toEqual([['2027-03-28T01:30', 'own_day'], ['2027-03-29T00:30', null], ['2027-03-30T00:30', null]])
    expect(plan('2027-03-28')).toEqual([['2027-03-28T01:30', null], ['2027-03-29T00:30', 'own_day'], ['2027-03-30T00:30', null]])
  })
  test('a schedule whose every day is left out ends, also for whoever asks for five', () => {
    const never: Schedule = { cron: '0 7 25 12 *', timeZone: 'Europe/Berlin', leaveOut: { holidays: 'at' } }
    expect(nextTime(never, new Date('2027-01-01T00:00Z'))).toBeNull()
    expect(plannedTimes(never, new Date('2027-01-01T00:00Z'), 5).every(({ leftOut }) => leftOut !== null)).toBe(true)
  })
})
