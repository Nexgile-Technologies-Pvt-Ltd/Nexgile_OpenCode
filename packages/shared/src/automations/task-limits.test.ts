import { describe, expect, it } from 'bun:test'
import {
  chosenTaskLimitsSchema,
  dayWindow,
  decideStart,
  floorOf,
  hourWindow,
  limitWords,
  monthBefore,
  monthOf,
  monthWindow,
  raisedLimitsSchema,
  raiseOffered,
  scheduleRate,
  standardLimits,
  TASK_LIMIT_NAMES,
  TASK_LIMIT_STANDARDS,
  taskLimitsSchema,
  withRaised,
  type TaskLimits,
  type TaskUse,
} from './task-limits.ts'

const at = (iso: string) => Date.parse(iso)
const iso = (ms: number) => new Date(ms).toISOString()
const HOUR = 3_600_000

describe('windows of time', () => {
  it('an hour is the one of the clock, also where the clock is half an hour or 45 minutes off', () => {
    const now = at('2026-12-31T10:47:12.345Z')
    expect(iso(hourWindow(now, 'Europe/Berlin').from)).toBe('2026-12-31T10:00:00.000Z')
    // 16:17 in Kolkata, 16:32 in Kathmandu
    expect(iso(hourWindow(now, 'Asia/Kolkata').from)).toBe('2026-12-31T10:30:00.000Z')
    expect(iso(hourWindow(now, 'Asia/Kolkata').until)).toBe('2026-12-31T11:30:00.000Z')
    expect(iso(hourWindow(now, 'Asia/Kathmandu').from)).toBe('2026-12-31T10:15:00.000Z')
  })

  it('a day goes from midnight to midnight of the zone, and a full hour is the next one', () => {
    expect(dayWindow(at('2026-12-31T22:59:59.999Z'), 'Europe/Berlin')).toEqual({ from: at('2026-12-30T23:00:00Z'), until: at('2026-12-31T23:00:00Z') })
    expect(dayWindow(at('2026-12-31T23:00:00Z'), 'Europe/Berlin').from).toBe(at('2026-12-31T23:00:00Z'))
    expect(dayWindow(at('2026-12-31T10:59:59Z'), 'Pacific/Auckland').until).toBe(at('2026-12-31T11:00:00Z'))
    expect(hourWindow(at('2026-12-31T11:00:00Z'), 'UTC').from).toBe(at('2026-12-31T11:00:00Z'))
  })

  it('the clocks change: a day has 23 or 25 hours, and the hour that comes twice is two hours', () => {
    const spring = dayWindow(at('2026-03-29T12:00:00Z'), 'Europe/Berlin')
    expect(spring).toEqual({ from: at('2026-03-28T23:00:00Z'), until: at('2026-03-29T22:00:00Z') })
    const autumn = dayWindow(at('2026-10-25T12:00:00Z'), 'Europe/Berlin')
    expect((autumn.until - autumn.from) / HOUR).toBe(25)
    // 02:30 in summer time and 02:30 in winter time
    expect(hourWindow(at('2026-10-25T00:30:00Z'), 'Europe/Berlin').from).toBe(at('2026-10-25T00:00:00Z'))
    expect(hourWindow(at('2026-10-25T01:30:00Z'), 'Europe/Berlin').from).toBe(at('2026-10-25T01:00:00Z'))
  })

  it('a day that begins at one o\'clock, because midnight is left out, begins there', () => {
    // Havana: 00:00 becomes 01:00 on 8 March 2026
    const day = dayWindow(at('2026-03-08T15:00:00Z'), 'America/Havana')
    expect(iso(day.from)).toBe('2026-03-08T05:00:00.000Z')
    expect((day.until - day.from) / HOUR).toBe(23)
  })

  it('a month goes from its first midnight to the next one, over the end of a year and a leap day', () => {
    expect(monthWindow(at('2026-12-31T22:30:00Z'), 'Europe/Berlin')).toEqual({ from: at('2026-11-30T23:00:00Z'), until: at('2026-12-31T23:00:00Z') })
    expect(monthOf(at('2026-12-31T23:00:00Z'), 'Europe/Berlin')).toBe('2027-01')
    expect(monthOf(at('2026-12-31T23:00:00Z'), 'America/New_York')).toBe('2026-12')
    expect(monthWindow(at('2028-02-29T12:00:00Z'), 'UTC').until).toBe(at('2028-03-01T00:00:00Z'))
    expect(monthBefore('2027-01')).toBe('2026-12')
    expect(monthBefore('2026-12')).toBe('2026-11')
  })

  it('every moment lies in its own windows, and the windows follow each other', () => {
    for (const zone of ['Europe/Berlin', 'America/St_Johns', 'Australia/Lord_Howe', 'America/Havana', 'Asia/Kolkata', 'UTC', 'Africa/Casablanca']) {
      for (let n = 0; n < 60; n++) {
        const now = at('2026-01-01T00:00:00Z') + Math.floor(n * 6.137 * 24 * HOUR + n * 1234567)
        for (const windowOf of [hourWindow, dayWindow, monthWindow]) {
          const window = windowOf(now, zone)
          expect(now).toBeGreaterThanOrEqual(window.from)
          expect(now).toBeLessThan(window.until)
        }
        for (const windowOf of [dayWindow, monthWindow]) {
          const window = windowOf(now, zone)
          expect(windowOf(window.until, zone).from).toBe(window.until)
          expect(windowOf(window.until - 1, zone)).toEqual(window)
        }
      }
    }
  })
})

describe('how often a schedule starts its task', () => {
  it.each([
    ['0 9 * * *', 1, 1],
    ['*/5 * * * *', 12, 288],
    ['* * * * *', 60, 1440],
    ['0,30 8-17 * * 1-5', 2, 20],
    ['10-50/20 */6 * * *', 3, 12],
    ['5/20 * * * *', 3, 72],
    // what is not read here counts as often as can be
    ['@hourly', 60, 1440],
    ['0 L * * *', 1, 24],
    ['61 * * * *', 60, 1440],
  ])('%s: %d an hour, %d a day', (cron, perHour, perDay) => {
    expect(scheduleRate(cron)).toEqual({ perHour, perDay })
  })

  it('a task that runs once, and one without a time', () => {
    expect(scheduleRate('0 9 1 1 *', '2027-01-01T09:00:00Z')).toEqual({ perHour: 1, perDay: 1 })
    expect(scheduleRate(undefined)).toEqual({ perHour: 0, perDay: 0 })
  })
})

describe('the standards', () => {
  it('are stricter for a task that something from outside starts, in every value', () => {
    const { schedule, outside } = TASK_LIMIT_STANDARDS
    for (const key of ['runUsd', 'perHour', 'perDay', 'monthUsd', 'atOnce'] as const) expect(outside[key]!).toBeLessThan(schedule[key]!)
  })

  it('let every time of the task\'s own schedule through, with room for a start by hand', () => {
    const limits = standardLimits('schedule', scheduleRate('* * * * *'))
    expect(limits.perHour).toBe(90)
    expect(limits.perDay).toBe(2160)
    expect(standardLimits('outside', scheduleRate('*/10 * * * *')).perHour).toBe(9)
    expect(standardLimits('schedule', scheduleRate('0 9 * * *'))).toEqual(TASK_LIMIT_STANDARDS.schedule)
  })

  it('leave an automation that reacts to the workspace without a limit, as it was', () => {
    expect(standardLimits('event', { perHour: 0, perDay: 0 })).toMatchObject({ runUsd: null, perHour: null, perDay: null, monthUsd: null, atOnce: null, offAfter: null })
  })

  it('a task of before never gets less than three times what it used at its busiest', () => {
    const start = at('2026-12-01T10:00:00Z')
    // 40 runs in one hour, 6 US dollars each
    const runs = Array.from({ length: 40 }, (_, n) => ({ at: start + n * 60_000, usd: n === 7 ? 11.111 : 6 }))
    const floor = floorOf({ runs, outside: true })
    expect(floor).toEqual({ runUsd: 33.34, monthUsd: 735.34, perHour: 120, perDay: 150, atOnce: 10 })
    const limits = standardLimits('outside', { perHour: 1, perDay: 1 }, floor)
    expect(limits).toEqual({ runUsd: 33.34, perHour: 120, perDay: 150, monthUsd: 735.34, atOnce: 10, offAfter: null, whenFull: 'skip' })
  })

  it('one that did not run yet, or whose costs are not known, gets room for a large run', () => {
    expect(floorOf({ runs: [], outside: false })).toEqual({ runUsd: 20, monthUsd: 300, perHour: 0, perDay: 0, atOnce: 10 })
    expect(floorOf({ runs: [{ at: 1, usd: 0 }], outside: false })).toMatchObject({ runUsd: 20, monthUsd: 300, perHour: 3 })
    expect(floorOf({ runs: [{ at: 1, usd: 5_000 }], outside: false })).toMatchObject({ runUsd: 1_000, monthUsd: 15_000 })
  })
})

const hour = { from: 0, until: 100 }
const day = { from: 0, until: 1_000 }
const month = { from: 0, until: 10_000 }
const windows = { hour, day, month }
const limits: TaskLimits = { runUsd: 2, perHour: 6, perDay: 20, monthUsd: 60, atOnce: 2, offAfter: 100, whenFull: 'skip' }
const none: TaskUse = { hour: 0, day: 0, monthUsd: 0, heldUsd: 0, working: 0 }

describe('whether one more run may start', () => {
  it('yes while there is room, for what one run may cost', () => {
    expect(decideStart(limits, none, windows)).toEqual({ ok: true, runUsd: 2 })
    expect(decideStart(limits, { ...none, hour: 5, day: 19, working: 1 }, windows)).toEqual({ ok: true, runUsd: 2 })
  })

  it.each([
    ['hour', { hour: 6 }, 100],
    ['day', { day: 20 }, 1_000],
    ['month', { monthUsd: 60 }, 10_000],
    ['month', { monthUsd: 59.995 }, 10_000],
  ] as const)('no when the %s is used up, until the next one', (by, use, until) => {
    expect(decideStart(limits, { ...none, ...use }, windows)).toEqual({ ok: false, by, until, waits: false })
  })

  it('an hour and a day may wait, the money of a month does not', () => {
    const wait: TaskLimits = { ...limits, whenFull: 'wait' }
    expect(decideStart(wait, { ...none, hour: 6 }, windows)).toMatchObject({ by: 'hour', waits: true })
    expect(decideStart(wait, { ...none, day: 20 }, windows)).toMatchObject({ by: 'day', waits: true })
    expect(decideStart(wait, { ...none, monthUsd: 60 }, windows)).toMatchObject({ by: 'month', waits: false })
  })

  it('the one that lasts longest is named', () => {
    expect(decideStart(limits, { ...none, hour: 6, day: 20, monthUsd: 60, working: 2 }, windows)).toMatchObject({ by: 'month' })
    expect(decideStart(limits, { ...none, hour: 6, day: 20, working: 2 }, windows)).toMatchObject({ by: 'day' })
  })

  it('waits for a run to end when as many work as may, unless it goes to a thread that is there', () => {
    expect(decideStart(limits, { ...none, working: 2 }, windows)).toEqual({ ok: false, by: 'at_once', until: null, waits: true })
    expect(decideStart(limits, { ...none, working: 2 }, windows, true)).toMatchObject({ ok: true })
  })

  it('a run gets no more than what is left of the month, with what the others may still cost taken off', () => {
    expect(decideStart(limits, { ...none, monthUsd: 59 }, windows)).toEqual({ ok: true, runUsd: 1 })
    expect(decideStart(limits, { ...none, monthUsd: 57, heldUsd: 1.5, working: 1 }, windows)).toEqual({ ok: true, runUsd: 1.5 })
    // the rest is held by one that works: it comes free when that one needs less
    expect(decideStart(limits, { ...none, monthUsd: 58, heldUsd: 2, working: 1 }, windows)).toEqual({ ok: false, by: 'month', until: null, waits: true })
    expect(decideStart({ ...limits, runUsd: null }, { ...none, monthUsd: 50 }, windows)).toEqual({ ok: true, runUsd: 10 })
    expect(decideStart({ ...limits, runUsd: null, monthUsd: null }, { ...none, monthUsd: 50 }, windows)).toEqual({ ok: true, runUsd: null })
  })

  it.each([['runUsd', 'run'], ['perHour', 'hour'], ['perDay', 'day'], ['monthUsd', 'month'], ['atOnce', 'at_once']] as const)('a limit of zero for %s: nothing starts, and no time changes that', (key, by) => {
    expect(decideStart({ ...limits, [key]: 0, whenFull: 'wait' }, none, windows)).toEqual({ ok: false, by, until: null, waits: false })
  })

  it('no limit at all lets everything through', () => {
    const open: TaskLimits = { runUsd: null, perHour: null, perDay: null, monthUsd: null, atOnce: null, offAfter: null, whenFull: 'skip' }
    expect(decideStart(open, { hour: 1e6, day: 1e6, monthUsd: 1e6, heldUsd: 0, working: 1e3 }, windows)).toEqual({ ok: true, runUsd: null })
  })
})

describe('raise for today', () => {
  it('only what is more than the limit counts', () => {
    expect(withRaised(limits, { perHour: 12, perDay: 10, monthUsd: null })).toMatchObject({ perHour: 12, perDay: 20, monthUsd: null })
    expect(withRaised({ ...limits, perHour: null }, { perHour: 3 }).perHour).toBeNull()
    expect(withRaised(limits, undefined)).toBe(limits)
  })

  it('offers twice the runs, and money for a run on top of what is spent', () => {
    expect(raiseOffered(limits, 10)).toEqual({ perHour: 12, perDay: 40, monthUsd: 90 })
    expect(raiseOffered(limits, 100)).toMatchObject({ monthUsd: 102 })
    expect(raiseOffered({ ...limits, perHour: 0, perDay: null, monthUsd: null }, 0)).toEqual({ perHour: 1, perDay: null, monthUsd: null })
  })
})

describe('what a person may send', () => {
  it('has every field, and each inside its bounds', () => {
    expect(taskLimitsSchema.safeParse(limits).success).toBe(true)
    const { whenFull: _, ...missing } = limits
    expect(taskLimitsSchema.safeParse(missing).success).toBe(false)
    for (const wrong of [{ perHour: -1 }, { perHour: 1.5 }, { perHour: '6' }, { perHour: 10_001 }, { runUsd: Number.NaN }, { runUsd: Infinity }, { monthUsd: 100_001 }, { offAfter: 0 }, { atOnce: 101 }, { whenFull: 'later' }, { other: 1 }]) {
      expect(taskLimitsSchema.safeParse({ ...limits, ...wrong }).success).toBe(false)
    }
    expect(chosenTaskLimitsSchema.parse({ perHour: 3 })).toEqual({ perHour: 3 })
    expect(raisedLimitsSchema.safeParse({ runUsd: 100 }).success).toBe(false)
  })

  it('every reason has its own sentence', () => {
    expect(new Set(TASK_LIMIT_NAMES.map((name) => limitWords(name))).size).toBe(TASK_LIMIT_NAMES.length)
    expect(limitWords('hour', true)).toContain('set to 0 (runs in an hour)')
    expect(limitWords('run', true)).toBe(limitWords('run'))
  })
})
