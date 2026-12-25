/** The times of schedules (RTM-7), also on the days on which the clock changes. */
import { cronProblem } from '@nexgile/agent-spec/schema'
import { describe, expect, test } from 'bun:test'
import { lastTime, nextTime, type Schedule } from '../schedule.ts'

const berlin = (cron: string): Schedule => ({ cron, timeZone: 'Europe/Berlin' })
function times(schedule: Schedule, from: string, to: string): string[] {
  const found: string[] = []
  for (let at = nextTime(schedule, new Date(Date.parse(from) - 1)); at && at < new Date(to); at = nextTime(schedule, at)) found.push(at.toISOString().slice(0, 16))
  return found
}

describe('the days on which the clock changes', () => {
  test('every day at 02:30 in Europe/Berlin runs once on each of them', () => {
    // On 28 March 2027 the clock goes from 02:00 to 03:00: there is no 02:30, and it comes at 03:30
    expect(times(berlin('30 2 * * *'), '2027-03-27T00:00Z', '2027-03-30T00:00Z')).toEqual(['2027-03-27T01:30', '2027-03-28T01:30', '2027-03-29T00:30'])
    // On 31 October it goes from 03:00 back to 02:00: 02:30 comes twice, and the first one counts
    expect(times(berlin('30 2 * * *'), '2027-10-30T00:00Z', '2027-11-02T00:00Z')).toEqual(['2027-10-30T00:30', '2027-10-31T00:30', '2027-11-01T01:30'])
  })

  test('a daily schedule runs once on every day of a year, in zones that change their clock in other ways', () => {
    for (const timeZone of ['Europe/Berlin', 'America/New_York', 'Australia/Lord_Howe', 'America/Santiago', 'Africa/Cairo', 'Asia/Kolkata', 'UTC']) {
      const day = new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' })
      for (const cron of ['30 2 * * *', '0 0 * * *', '15 1 * * *', '59 23 * * *']) {
        const days = times({ cron, timeZone }, '2027-01-01T00:00Z', '2028-01-01T00:00Z').map((at) => day.format(new Date(`${at}Z`)))
        expect([timeZone, cron, days.length, new Set(days).size]).toEqual([timeZone, cron, 365, 365])
      }
    }
  })

  test('a schedule of every hour or of every few minutes has no gap and no time twice', () => {
    for (const [timeZone, from] of [['Europe/Berlin', '2027-03-27T12:00Z'], ['Europe/Berlin', '2027-10-30T12:00Z'], ['America/New_York', '2027-11-06T12:00Z'], ['Australia/Lord_Howe', '2027-04-03T00:00Z'], ['Australia/Lord_Howe', '2027-10-02T00:00Z']] as const) {
      const to = new Date(Date.parse(from) + 86_400_000).toISOString()
      const minute = new Intl.DateTimeFormat('en-GB', { timeZone, minute: 'numeric' })
      for (const [cron, fits] of [['*/20 * * * *', [0, 20, 40]], ['30 * * * *', [30]], ['5,10 0-23 * * *', [5, 10]], ['* * * * *', null]] as const) {
        // Every minute of the day whose wall clock shows one of these
        const wanted: string[] = []
        for (let at = Date.parse(from); at < Date.parse(to); at += 60_000) if (!fits || (fits as readonly number[]).includes(Number(minute.format(at)))) wanted.push(new Date(at).toISOString().slice(0, 16))
        expect([timeZone, from, cron, times({ cron, timeZone }, from, to)]).toEqual([timeZone, from, cron, wanted])
      }
    }
  })
})

test('whatever moment asks, the answer is after it, and nothing between the two is left out', () => {
  for (const cron of ['30 2 * * *', '*/20 * * * *', '0 */2 * * *', '0,30 1-3 * * *']) {
    for (const from of ['2027-03-27T23:00Z', '2027-10-30T23:00Z']) {
      const all = times(berlin(cron), from, new Date(Date.parse(from) + 3 * 86_400_000).toISOString()).map((at) => Date.parse(`${at}Z`))
      for (let at = Date.parse(from); at < Date.parse(from) + 6 * 3_600_000; at += 5 * 60_000 + 1) expect([cron, at, nextTime(berlin(cron), new Date(at))!.getTime()]).toEqual([cron, at, all.find((one) => one > at)!])
    }
  }
})

test('every pattern that a package may have gives times, and means what the page says', () => {
  const week = (cron: string) => {
    expect(cronProblem(cron)).toBeNull()
    return times(berlin(cron), '2027-01-04T00:00Z', '2027-01-11T00:00Z').map((at) => at.slice(8)).join(' ')
  }
  expect(week('0 6 * * 1-5')).toBe('04T05:00 05T05:00 06T05:00 07T05:00 08T05:00')
  expect(week('0 6 * * mon,Thu')).toBe('04T05:00 07T05:00')
  for (const sunday of ['0', '7', 'SUN']) expect(week(`0 6 * * ${sunday}`)).toBe('10T05:00')
  expect(week('0 6 * * 5-7')).toBe('08T05:00 09T05:00 10T05:00')
  // From 5 on, every 25
  expect(week('5/25 6 4 1 *')).toBe('04T05:05 04T05:30 04T05:55')
  expect(week('0 6 * * MON/3')).toBe('04T05:00 07T05:00 10T05:00')
  expect(week('  0   6   5   1   *  ')).toBe('05T05:00')
  // A day of the month or a day of the week, when both stand there
  expect(week('0 6 6 * 5')).toBe('06T05:00 08T05:00')
  expect(times(berlin('0 0 29 2 *'), '2027-01-01T00:00Z', '2033-01-01T00:00Z')).toEqual(['2028-02-28T23:00', '2032-02-28T23:00'])
  expect(nextTime(berlin('0 0 31 2 *'), new Date('2027-01-04T00:00Z'))).toBeNull()
})

describe('the last time that was missed', () => {
  const last = (cron: string, due: string, now: string) => lastTime(berlin(cron), new Date(due), new Date(now)).toISOString()

  test('is the one before now, or the one that is due', () => {
    expect(last('30 2 * * *', '2027-01-05T01:30:00Z', '2027-01-08T12:00:00Z')).toBe('2027-01-08T01:30:00.000Z')
    expect(last('30 2 * * *', '2027-01-05T01:30:00Z', '2027-01-08T01:29:59Z')).toBe('2027-01-07T01:30:00.000Z')
    expect(last('30 2 * * *', '2027-01-05T01:30:00Z', '2027-01-08T01:30:00Z')).toBe('2027-01-08T01:30:00.000Z')
    expect(last('30 2 * * *', '2027-01-05T01:30:00Z', '2027-01-05T01:30:00.900Z')).toBe('2027-01-05T01:30:00.000Z')
    expect(last('0 0 29 2 *', '2028-02-28T23:00:00Z', '2030-01-01T00:00:00Z')).toBe('2028-02-28T23:00:00.000Z')
  })

  test('is what counting forward gives, and is found at once after two years of minutes', () => {
    for (const cron of ['*/7 * * * *', '* 3 * * 1-5', '0 6 1 * *', '30 2 * * *']) {
      const due = nextTime(berlin(cron), new Date('2027-10-01T00:00:00Z'))!
      for (const now of ['2027-10-31T00:47:11Z', '2027-10-31T01:47:11Z', '2027-11-02T03:00:00Z']) {
        const counted = times(berlin(cron), due.toISOString(), new Date(Date.parse(now) + 1).toISOString()).at(-1) ?? due.toISOString().slice(0, 16)
        expect([cron, now, last(cron, due.toISOString(), now).slice(0, 16)]).toEqual([cron, now, counted])
      }
    }
    const began = performance.now()
    expect(last('* * * * *', '2027-01-01T00:00:00Z', '2029-01-01T00:00:30Z')).toBe('2029-01-01T00:00:00.000Z')
    expect(performance.now() - began).toBeLessThan(200)
  })
})
