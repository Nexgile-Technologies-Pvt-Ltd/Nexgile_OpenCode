/**
 * SAG-04 step 4's schedule rules without a database (rules.ts): which crons and timezones are refused, and when a
 * schedule or once trigger fires next, across timezones and daylight saving changes, also when the answer is
 * remembered.
 */
import { describe, expect, test } from 'bun:test'
import { nextCronTime } from '@nexgile/shared/automations/cron-next'
import { isTimezone, NEXT_RUN_MEMO_SIZE, nextRunTime, scheduleProblem, shortestPause } from '../rules.ts'

const schedule = (cron: string, timezone = 'UTC') => ({ type: 'schedule' as const, cron, timezone })
const next = (cron: string, timezone: string, after: string) => nextRunTime(schedule(cron, timezone), new Date(after))?.toISOString() ?? null

describe('shortestPause', () => {
  const pause = (cron: string, timezone: string, from: string) => shortestPause(schedule(cron, timezone), new Date(from))! / 60_000

  test('the same in the days before the clock changes: no time counts twice', () => {
    for (const from of ['2027-03-24T12:00:00Z', '2027-03-28T00:20:00Z', '2027-10-31T00:20:00Z', '2027-06-01T00:00:00Z']) {
      expect(pause('0 * * * *', 'Europe/Berlin', from)).toBe(60)
      expect(pause('*/30 * * * *', 'Europe/Berlin', from)).toBe(30)
      expect(pause('0 1-4 * * *', 'Europe/Berlin', from)).toBe(60)
    }
    // 02:15 does not exist and runs at 03:15, with the other one
    expect(pause('15 2,3 * * *', 'Europe/Berlin', '2027-03-27T12:00:00Z')).toBe(60)
  })

  test('null for what starts once', () => {
    expect(shortestPause(schedule('0 0 30 2 *'), new Date('2027-01-01T00:00:00Z'))).toBeNull()
  })
})

describe('scheduleProblem', () => {
  test('a fine schedule has none', () => {
    for (const cron of ['0 9 * * 1-5', '*/15 * * * *', '0 0 1 * *', '30 2 * * 0', '0 9 L * *', '0 9 13 * 5']) expect(scheduleProblem(schedule(cron, 'Asia/Kolkata'))).toBeNull()
  })

  test('an unknown timezone, checked first', () => {
    expect(scheduleProblem(schedule('0 9 * * *', 'Mars/Olympus'))).toEqual({ path: 'timezone', message: 'is not a timezone name (IANA, such as Asia/Kolkata or UTC)' })
    expect(scheduleProblem(schedule('not a cron', 'Mars/Olympus'))?.path).toBe('timezone')
  })

  test('six fields (croner would read seconds), four fields and words', () => {
    for (const cron of ['0 0 0 1 * *', '0 9 * *', 'every day at nine']) expect(scheduleProblem(schedule(cron))).toEqual({ path: 'cron', message: 'must have 5 fields (minute hour day-of-month month day-of-week)' })
  })

  test('values croner refuses: the message names the field and is short', () => {
    const p = scheduleProblem(schedule('61 * * * *'))
    expect(p?.path).toBe('cron')
    expect(p?.message).toStartWith('is not a cron expression: ')
    expect(p?.message).toContain('minute')
    expect(p!.message.length).toBeLessThanOrEqual(26 + 120)
    expect(scheduleProblem(schedule('0 25 * * *'))?.path).toBe('cron')
    expect(scheduleProblem(schedule('0 9 * 13 *'))?.path).toBe('cron')
  })

  test('a cron that never fires (30 February)', () => {
    expect(scheduleProblem(schedule('0 0 30 2 *'))).toEqual({ path: 'cron', message: 'never fires' })
  })

  test('isTimezone: IANA names and UTC; not offsets of another form or nonsense', () => {
    expect(['UTC', 'Asia/Kolkata', 'America/New_York', 'Europe/London', 'Etc/GMT+5'].map(isTimezone)).toEqual([true, true, true, true, true])
    expect(['Mars/Olympus', 'Asia/Nowhere', ''].map(isTimezone)).toEqual([false, false, false])
  })
})

describe('nextRunTime: schedules', () => {
  test('a weekday morning in Asia/Kolkata (UTC+5:30, no daylight saving)', () => {
    // Friday 4 December 2026, 15:30 in Kolkata: the next is Monday 09:00 (03:30 UTC)
    expect(next('0 9 * * 1-5', 'Asia/Kolkata', '2026-12-04T10:00:00Z')).toBe('2026-12-07T03:30:00.000Z')
    // a minute before Friday's: Friday's
    expect(next('0 9 * * 1-5', 'Asia/Kolkata', '2026-12-04T03:29:00Z')).toBe('2026-12-04T03:30:00.000Z')
    // exactly at Friday's: strictly after, so Monday's
    expect(next('0 9 * * 1-5', 'Asia/Kolkata', '2026-12-04T03:30:00Z')).toBe('2026-12-07T03:30:00.000Z')
  })

  test('every 15 minutes, from an odd second', () => {
    expect(next('*/15 * * * *', 'UTC', '2026-12-04T10:07:13Z')).toBe('2026-12-04T10:15:00.000Z')
  })

  test('New York, clocks forward (8 March 2026): 09:00 moves from 14:00 to 13:00 UTC; 02:30 that night does not exist and runs at 03:30', () => {
    expect(next('0 9 * * *', 'America/New_York', '2026-03-07T15:00:00Z')).toBe('2026-03-08T13:00:00.000Z')
    expect(next('0 9 * * *', 'America/New_York', '2026-03-06T15:00:00Z')).toBe('2026-03-07T14:00:00.000Z')
    expect(next('30 2 * * *', 'America/New_York', '2026-03-08T05:00:00Z')).toBe('2026-03-08T07:30:00.000Z')
    // and once only: the next is the next night's 02:30 EDT
    expect(next('30 2 * * *', 'America/New_York', '2026-03-08T07:30:00Z')).toBe('2026-03-09T06:30:00.000Z')
  })

  test('New York, clocks back (1 November 2026): 01:30 happens twice and runs once', () => {
    expect(next('30 1 * * *', 'America/New_York', '2026-11-01T04:00:00Z')).toBe('2026-11-01T05:30:00.000Z')
    expect(next('30 1 * * *', 'America/New_York', '2026-11-01T05:30:00Z')).toBe('2026-11-02T06:30:00.000Z')
    expect(next('0 9 * * *', 'America/New_York', '2026-11-01T00:00:00Z')).toBe('2026-11-01T14:00:00.000Z')
  })

  test('Berlin, clocks back (31 October 2027): a time asked for in the repeated hour is ahead, not in the hour that has passed', () => {
    // 01:05 UTC is 02:05 for the second time. A next run that had passed would be due at once, at every tick of that hour.
    expect(next('30 2 * * *', 'Europe/Berlin', '2027-10-31T01:05:00Z')).toBe('2027-11-01T01:30:00.000Z')
    expect(next('*/15 * * * *', 'Europe/Berlin', '2027-10-31T00:45:00Z')).toBe('2027-10-31T01:00:00.000Z')
    expect(next('*/15 * * * *', 'Europe/Berlin', '2027-10-31T01:05:00Z')).toBe('2027-10-31T01:15:00.000Z')
  })

  test('London, clocks forward (29 March 2026): 09:00 BST is 08:00 UTC', () => {
    expect(next('0 9 * * *', 'Europe/London', '2026-03-29T00:00:00Z')).toBe('2026-03-29T08:00:00.000Z')
    expect(next('0 9 * * *', 'Europe/London', '2026-03-27T10:00:00Z')).toBe('2026-03-28T09:00:00.000Z')
  })

  test('a day of the month and a weekday: either fires (the usual cron rule)', () => {
    // the 13th or a Friday, after Friday 4 December 10:00: Friday 11 December
    expect(next('0 9 13 * 5', 'UTC', '2026-12-04T10:00:00Z')).toBe('2026-12-11T09:00:00.000Z')
  })

  test('a broken stored schedule fires never rather than throwing', () => {
    expect(next('61 * * * *', 'UTC', '2026-12-04T10:00:00Z')).toBeNull()
    expect(next('0 9 * * *', 'Mars/Olympus', '2026-12-04T10:00:00Z')).toBeNull()
  })

  test("the remembered answer is the reckoned one for every moment of a minute, also on a boundary and across daylight saving", () => {
    const crons = ['* * * * *', '0 9 * * 1-5', '30 2 * * *', '*/15 * * * *', '0 0 1 * *', '59 23 * * 0']
    const zones = ['UTC', 'Asia/Kolkata', 'America/New_York', 'Europe/London', 'Australia/Lord_Howe']
    // a minute before a fire time, the fire time itself, and the spring-forward and fall-back nights in New York
    const minutes = ['2026-12-07T03:29:00Z', '2026-12-07T03:30:00Z', '2026-03-08T06:59:00Z', '2026-03-08T07:30:00Z', '2026-11-01T05:59:00Z', '2026-11-01T06:00:00Z']
    let checked = 0
    for (const cron of crons) {
      for (const timezone of zones) {
        for (const minute of minutes) {
          for (const offsetMs of [0, 1, 999, 1_000, 29_500, 59_000, 59_999]) {
            const after = new Date(new Date(minute).getTime() + offsetMs)
            const want = nextCronTime(cron, timezone, after)?.toISOString() ?? null
            expect([cron, timezone, after.toISOString(), nextRunTime(schedule(cron, timezone), after)?.toISOString() ?? null]).toEqual([cron, timezone, after.toISOString(), want])
            checked++
          }
        }
      }
    }
    expect(checked).toBe(crons.length * zones.length * minutes.length * 7)
  })

  test('each answer is a new Date, so a caller that changes it changes nothing remembered', () => {
    const at = new Date('2026-12-04T10:00:30Z')
    const first = nextRunTime(schedule('0 9 * * *', 'Asia/Kolkata'), at)!
    first.setTime(0)
    expect(nextRunTime(schedule('0 9 * * *', 'Asia/Kolkata'), at)?.toISOString()).toBe('2026-12-05T03:30:00.000Z')
  })

  test('more schedules than it remembers still answer right', () => {
    const at = new Date('2026-12-04T10:00:00Z')
    for (let i = 0; i < NEXT_RUN_MEMO_SIZE + 50; i++) nextRunTime(schedule(`${i % 60} ${Math.floor(i / 60) % 24} * * *`, i % 2 ? 'UTC' : 'Asia/Tokyo'), new Date(at.getTime() + i * 60_000))
    expect(next('0 9 * * 1-5', 'Asia/Kolkata', '2026-12-05T03:30:00Z')).toBe('2026-12-07T03:30:00.000Z')
  })
})

describe('nextRunTime: once and event triggers', () => {
  test('a once trigger fires at its time while it is ahead, with its offset', () => {
    const at = new Date('2026-12-04T00:00:00Z')
    expect(nextRunTime({ type: 'once', runAt: '2026-12-05T00:00:00+05:30' }, at)?.toISOString()).toBe('2026-12-04T18:30:00.000Z')
    expect(nextRunTime({ type: 'once', runAt: '2026-12-04T00:00:00Z' }, at)).toBeNull()
    expect(nextRunTime({ type: 'once', runAt: '2026-12-01T00:00:00Z' }, at)).toBeNull()
  })

  test('event triggers have no time', () => {
    const at = new Date('2026-12-04T00:00:00Z')
    expect(nextRunTime({ type: 'knowledge_file_added' }, at)).toBeNull()
    expect(nextRunTime({ type: 'code_push', repositoryId: '0190a1b2-0000-7000-8000-000000000001', branches: [] }, at)).toBeNull()
    expect(nextRunTime({ type: 'document_edited', quietMinutes: 10 }, at)).toBeNull()
  })
})
