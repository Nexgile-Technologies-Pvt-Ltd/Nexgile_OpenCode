/**
 * RUN-08 step 7: scheduled times that passed while the runner was stopped, or while OPS-16 switched
 * `cloud.tasks.start` off, are logged (`schedule.missed`) and counted (`runner_schedule_missed_total`). The latest one
 * of a stop runs late when that was a moment ago. `cloud-schedule-state.json` keeps the last minute the runner was up.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nextCronRun } from '@nexgile/shared/automations'
import { setLogWriters } from '../log.ts'
import { metricsSnapshot, resetMetrics } from '../runner-metrics.ts'
import { countMissedRuns, dueTimesIn, lateTimeOf, MINUTE_TICK_LAG_MS, readLastAliveAt, ScheduleWatch, scheduleStatePath, type LateRun, type ScheduledMatcher } from '../schedules.ts'

const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
let restore = () => {}
const capture = (line: string) => {
  const m = /^\S+ \S+\s+(\S+) (\{.*\})$/.exec(line)
  if (m) logs.push({ event: m[1]!, fields: JSON.parse(m[2]!) as Record<string, unknown> })
}
beforeAll(() => { restore = setLogWriters({ info: capture, warn: capture, error: capture }) })
afterAll(() => restore())
beforeEach(() => {
  resetMetrics()
  logs.length = 0
})

const dirs: string[] = []
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }) })
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'run08-sched-'))
  dirs.push(d)
  return d
}
const deps = { nextCronRun }
const T = (iso: string) => Date.parse(iso)

describe('RUN-08 due times', () => {
  it('counts each cron time in (after, until], in the task\'s own time zone', () => {
    // 09:00 Kolkata = 03:30 UTC; stopped from 03:00 to 03:45 UTC: one missed
    const kolkata: ScheduledMatcher = { id: 'k', cron: '0 9 * * *', timezone: 'Asia/Kolkata' }
    expect(dueTimesIn(kolkata, T('2026-11-30T03:00:00Z'), T('2026-11-30T03:45:00Z'), deps)).toEqual({ first: T('2026-11-30T03:30:00Z'), count: 1 })
    expect(dueTimesIn(kolkata, T('2026-11-30T03:31:00Z'), T('2026-11-30T04:00:00Z'), deps)).toBeNull()
    // Every 15 minutes for two hours: 8 times, the end included, the start not
    const quarter: ScheduledMatcher = { id: 'q', cron: '*/15 * * * *' }
    expect(dueTimesIn(quarter, T('2026-11-30T10:00:00Z'), T('2026-11-30T12:00:00Z'), deps)).toEqual({ first: T('2026-11-30T10:15:00Z'), count: 8 })
  })

  it('a Once task counts once if its time is in the window; switched-off, cron-less and broken tasks never', () => {
    const once: ScheduledMatcher = { id: 'o', cron: '30 10 30 11 *', runAt: '2026-11-30T10:30:00Z' }
    expect(dueTimesIn(once, T('2026-11-30T10:00:00Z'), T('2026-11-30T11:00:00Z'), deps)).toEqual({ first: T('2026-11-30T10:30:00Z'), count: 1 })
    expect(dueTimesIn(once, T('2026-11-30T10:31:00Z'), T('2026-11-30T11:00:00Z'), deps)).toBeNull()
    expect(dueTimesIn({ id: 'off', cron: '* * * * *', enabled: false }, 0, T('2026-11-30T11:00:00Z'), deps)).toBeNull()
    expect(dueTimesIn({ id: 'none' }, 0, T('2026-11-30T11:00:00Z'), deps)).toBeNull()
    expect(dueTimesIn({ id: 'bad', cron: 'every day' }, 0, T('2026-11-30T11:00:00Z'), deps)).toBeNull()
    expect(dueTimesIn({ id: 'q', cron: '* * * * *' }, 10, 10, deps)).toBeNull()
  })

  it('a runner stopped for months counts at most 10,000 times per task', () => {
    const due = dueTimesIn({ id: 'm', cron: '* * * * *' }, T('2026-01-01T00:00:00Z'), T('2026-03-01T00:00:00Z'), deps)
    expect(due?.count).toBe(10_000)
  })

  it('countMissedRuns logs one schedule.missed per task and adds each count to runner_schedule_missed_total', () => {
    const missed = countMissedRuns([
      { id: 'a', cron: '0 * * * *', timezone: 'UTC' },
      { name: 'Nightly audit', cron: '0 2 * * *', timezone: 'UTC' },
      { id: 'quiet', cron: '0 0 1 1 *' },
    ], T('2026-11-30T00:30:00Z'), T('2026-11-30T03:10:00Z'), 'stopped', deps)
    expect(missed).toEqual([
      { matcherId: 'a', due: '2026-11-30T01:00:00.000Z', count: 3 },
      { matcherId: 'Nightly audit', due: '2026-11-30T02:00:00.000Z', count: 1 },
    ])
    expect(metricsSnapshot().runner_schedule_missed_total).toBe(4)
    const lines = logs.filter(l => l.event === 'schedule.missed')
    expect(lines.map(l => [l.fields.matcherId, l.fields.count, l.fields.reason, l.fields.total])).toEqual([['a', 3, 'stopped', 3], ['Nightly audit', 1, 'stopped', 4]])
  })
})

describe('RUN-08 ScheduleWatch', () => {
  it('a first start has no lastAliveAt and counts nothing; it writes one', () => {
    const configDir = tempDir()
    const now = T('2026-11-30T10:00:20Z')
    const w = new ScheduleWatch({ configDir, matchers: () => [{ id: 'm', cron: '* * * * *' }], nextCronRun, switchedOff: () => false, now: () => now, intervalMs: 1_000_000 })
    expect(w.start()).toEqual([])
    expect(readLastAliveAt(configDir)).toBe(now)
    expect(JSON.parse(readFileSync(scheduleStatePath(configDir), 'utf-8'))).toEqual({ version: 1, lastAliveAt: '2026-11-30T10:00:20.000Z' })
    w.stop()
  })

  it('at start, counts what was due while the runner was stopped, up to now (the scheduler\'s first tick is the next minute)', () => {
    const configDir = tempDir()
    let now = T('2026-11-30T10:00:20Z')
    const matchers = [{ id: 'every-10', cron: '*/10 * * * *', timezone: 'UTC' }]
    const first = new ScheduleWatch({ configDir, matchers: () => matchers, nextCronRun, switchedOff: () => false, now: () => now, intervalMs: 1_000_000 })
    first.start()
    first.stop()
    // Stopped at 10:00:20, started again at 10:30:00: 10:10, 10:20 and 10:30 did not run
    now = T('2026-11-30T10:30:00Z')
    const second = new ScheduleWatch({ configDir, matchers: () => matchers, nextCronRun, switchedOff: () => false, now: () => now, intervalMs: 1_000_000 })
    expect(second.start()).toEqual([{ matcherId: 'every-10', due: '2026-11-30T10:10:00.000Z', count: 3 }])
    expect(metricsSnapshot().runner_schedule_missed_total).toBe(3)
    second.stop()
  })

  it('a time already handled before the last write is not counted again', () => {
    const configDir = tempDir()
    // The state was written 1.5 s after 10:00, after the scheduler's tick ran the 10:00 task
    writeFileSync(scheduleStatePath(configDir), JSON.stringify({ version: 1, lastAliveAt: new Date(T('2026-11-30T10:00:00Z') + MINUTE_TICK_LAG_MS).toISOString() }))
    const w = new ScheduleWatch({ configDir, matchers: () => [{ id: 'h', cron: '0 * * * *', timezone: 'UTC' }], nextCronRun, switchedOff: () => false, now: () => T('2026-11-30T10:40:00Z'), intervalMs: 1_000_000 })
    expect(w.start()).toEqual([])
    w.stop()
  })

  it('while cloud.tasks.start is off, each tick counts the times due since the last one; once on, none', () => {
    const configDir = tempDir()
    let now = T('2026-11-30T10:00:30Z')
    let off = true
    const w = new ScheduleWatch({ configDir, matchers: () => [{ id: 'm', cron: '* * * * *' }], nextCronRun, switchedOff: () => off, now: () => now, intervalMs: 1_000_000 })
    w.start()
    now = T('2026-11-30T10:01:01.5Z')
    expect(w.tick()).toEqual([{ matcherId: 'm', due: '2026-11-30T10:01:00.000Z', count: 1 }])
    now = T('2026-11-30T10:03:01.5Z')
    expect(w.tick()).toEqual([{ matcherId: 'm', due: '2026-11-30T10:02:00.000Z', count: 2 }])
    off = false
    now = T('2026-11-30T10:04:01.5Z')
    expect(w.tick()).toEqual([])
    expect(metricsSnapshot().runner_schedule_missed_total).toBe(3)
    expect(logs.filter(l => l.event === 'schedule.missed').every(l => l.fields.reason === 'switched_off')).toBe(true)
    expect(readLastAliveAt(configDir)).toBe(now)
    w.stop()
  })

  it('unreadable state counts nothing; a matchers read that throws counts nothing and is logged', () => {
    const configDir = tempDir()
    writeFileSync(scheduleStatePath(configDir), '{"version":1,"lastAliveAt":"soon"}')
    expect(readLastAliveAt(configDir)).toBeNull()
    writeFileSync(scheduleStatePath(configDir), JSON.stringify({ version: 1, lastAliveAt: '2026-11-30T09:00:00Z' }))
    const w = new ScheduleWatch({ configDir, matchers: () => { throw new Error('automations.json broken') }, nextCronRun, switchedOff: () => false, now: () => T('2026-11-30T10:00:00Z'), intervalMs: 1_000_000 })
    expect(w.start()).toEqual([])
    expect(logs.some(l => l.event === 'schedule.missed' && l.fields.result === 'unreadable')).toBe(true)
    w.stop()
  })

  it('ticks on its own: by default 1.5 s after each minute; with intervalMs, at that interval', async () => {
    const configDir = tempDir()
    let ticks = 0
    const w = new ScheduleWatch({ configDir, matchers: () => { ticks++; return [] }, nextCronRun, switchedOff: () => true, intervalMs: 30 })
    w.start()
    const after = ticks
    // 30 ms apart: three within 200 ms, unless the machine is busy (a loaded runner gave 1 in 200 ms, DSK-06)
    const end = Date.now() + 3_000
    while (ticks - after < 3 && Date.now() < end) await Bun.sleep(10)
    expect(ticks - after).toBeGreaterThanOrEqual(3)
    w.stop()
    const stopped = ticks
    await Bun.sleep(100)
    expect(ticks).toBe(stopped)
  })
})

describe('a start that took longer than the minute it was woken before the task', () => {
  const nightly: ScheduledMatcher = { id: 'nightly', cron: '0 2 * * *', timezone: 'Europe/London' }
  /** The runner ran until `stopped`; what the next one does at `started`. */
  const nextStart = (stopped: string, started: string, matchers: ScheduledMatcher[], o: { off?: boolean; isEnding?: boolean } = {}) => {
    const configDir = tempDir()
    writeFileSync(scheduleStatePath(configDir), JSON.stringify({ version: 1, lastAliveAt: new Date(T(stopped)).toISOString() }))
    const late: LateRun[] = []
    const caredFor: number[] = []
    const watch = new ScheduleWatch({
      configDir, matchers: () => matchers, nextCronRun, switchedOff: () => o.off ?? false, isEnding: () => o.isEnding ?? false,
      runLate: runs => late.push(...runs), caredForUntil: at => caredFor.push(at), now: () => T(started), intervalMs: 1_000_000,
    })
    const missed = watch.start()
    watch.stop()
    return { late: late.map(({ matcherId, due }) => `${matcherId} ${new Date(due).toISOString().slice(0, 16)}`), missed, caredFor, alive: readLastAliveAt(configDir) }
  }

  it('runs the task all the same, and nothing counts as missed', () => {
    const { late, missed, caredFor } = nextStart('2027-01-02T20:00:01Z', '2027-01-03T02:00:40Z', [nightly])
    expect(late).toEqual(['nightly 2027-01-03T02:00'])
    expect(missed).toEqual([])
    expect(logs.find(l => l.event === 'schedule.late')?.fields).toEqual({ matcherId: 'nightly', due: '2027-01-03T02:00:00.000Z', lateMs: 40_000 })
    // The scheduler leaves that minute alone
    expect(caredFor).toEqual([T('2027-01-03T02:00:40Z')])
  })

  it('up to an hour after its time, as after a wait for a free place; then it is missed', () => {
    expect(nextStart('2027-01-02T20:00:01Z', '2027-01-03T03:00:00Z', [nightly]).late).toEqual(['nightly 2027-01-03T02:00'])
    const { late, missed } = nextStart('2027-01-02T20:00:01Z', '2027-01-03T03:00:01Z', [nightly])
    expect(late).toEqual([])
    expect(missed).toEqual([{ matcherId: 'nightly', due: '2027-01-03T02:00:00.000Z', count: 1 }])
  })

  it('a stop of a week ends in one run of each task, and the others are counted', () => {
    const hourly: ScheduledMatcher = { id: 'hourly', cron: '0 * * * *', timezone: 'UTC' }
    const { late, missed } = nextStart('2026-12-27T02:10:00Z', '2027-01-03T02:10:00Z', [nightly, hourly])
    expect(late).toEqual(['nightly 2027-01-03T02:00', 'hourly 2027-01-03T02:00'])
    expect(missed.map(({ matcherId, count }) => [matcherId, count])).toEqual([['nightly', 6], ['hourly', 167]])
  })

  it('what comes again sooner than its last time was ago waits for that', () => {
    const quarter: ScheduledMatcher = { id: 'quarter', cron: '*/15 * * * *', timezone: 'UTC' }
    expect(nextStart('2027-01-03T01:50:00Z', '2027-01-03T02:07:00Z', [quarter]).late).toEqual(['quarter 2027-01-03T02:00'])
    expect(nextStart('2027-01-03T01:50:00Z', '2027-01-03T02:08:00Z', [quarter])).toMatchObject({ late: [], missed: [{ matcherId: 'quarter', count: 1 }] })
  })

  it('a task with a date runs late too, and one that was switched off does not', () => {
    const once: ScheduledMatcher = { id: 'once', cron: '0 2 3 1 *', runAt: '2027-01-03T02:00:00.000Z' }
    expect(nextStart('2027-01-02T20:00:01Z', '2027-01-03T02:20:00Z', [once, { ...nightly, enabled: false }]).late).toEqual(['once 2027-01-03T02:00'])
  })

  it('in the hour that comes twice, the time of a task is the first one', () => {
    const night: ScheduledMatcher = { id: 'night', cron: '30 1 * * *', timezone: 'Europe/London' }
    // 31 October 2027: 01:30 is at 00:30 UTC, and again at 01:30 UTC
    expect(nextStart('2027-10-30T20:00:01Z', '2027-10-31T00:31:00Z', [night]).late).toEqual(['night 2027-10-31T00:30'])
    expect(nextStart('2027-10-31T00:31:00Z', '2027-10-31T01:31:00Z', [night])).toMatchObject({ late: [], missed: [] })
  })

  it('a page that refreshes by the clock is brought up to date at the next start, whenever that is, and counts for no miss', () => {
    const page = (id: string, cron: string): ScheduledMatcher => ({ id, cron, timezone: 'UTC', isMadeGood: true })
    const pages = [page('page:minutes', '* * * * *'), page('page:hours', '0 * * * *'), page('page:week', '0 6 * * 1'), page('page:year', '0 6 1 2 *')]
    const { late, missed } = nextStart('2026-12-20T20:00:01Z', '2027-01-03T02:20:40Z', pages)
    expect(late).toEqual(['page:minutes 2027-01-03T02:20', 'page:hours 2027-01-03T02:00', 'page:week 2026-12-28T06:00'])
    expect(missed).toEqual([])
    // Nothing of it passed in ten seconds
    expect(nextStart('2027-01-03T02:20:30Z', '2027-01-03T02:20:40Z', pages).late).toEqual([])
  })

  it('nothing starts late while an administrator has switched tasks off', () => {
    expect(nextStart('2027-01-02T20:00:01Z', '2027-01-03T02:00:40Z', [nightly], { off: true })).toMatchObject({ late: [], missed: [{ matcherId: 'nightly', count: 1 }] })
  })

  it('a runner that is about to end leaves what comes due to the next one', () => {
    const configDir = tempDir()
    let now = T('2027-01-03T01:58:01.500Z')
    let isEnding = false
    const late: LateRun[] = []
    const watchOf = () => new ScheduleWatch({ configDir, matchers: () => [nightly], nextCronRun, switchedOff: () => false, isEnding: () => isEnding, runLate: runs => late.push(...runs), now: () => now, intervalMs: 1_000_000 })
    const first = watchOf()
    first.start()
    // A release: the runner takes nothing new from 01:59 on, and its last thread ends at 02:03
    isEnding = true
    for (const time of ['01:59', '02:00', '02:01', '02:02']) {
      now = T(`2027-01-03T${time}:01.500Z`)
      first.tick()
    }
    first.stop()
    isEnding = false
    now = T('2027-01-03T02:04:10Z')
    expect(watchOf().start()).toEqual([])
    expect(late).toEqual([{ matcherId: 'nightly', due: T('2027-01-03T02:00:00Z') }])
  })

  it('a year begins: the task of 31 December and the one of 1 January each have their time', () => {
    const yearly = (id: string, cron: string): ScheduledMatcher => ({ id, cron, timezone: 'Pacific/Auckland' })
    const tasks = [yearly('last', '30 23 31 12 *'), yearly('first', '0 0 1 1 *')]
    // Midnight in Auckland is 11:00 UTC on the day before
    expect(nextStart('2026-12-31T10:00:00Z', '2026-12-31T11:05:00Z', tasks).late).toEqual(['last 2026-12-31T10:30', 'first 2026-12-31T11:00'])
    expect(lateTimeOf(yearly('leap', '0 9 29 2 *'), T('2027-02-28T00:00:00Z'), T('2027-03-02T00:00:00Z'), deps)).toBeNull()
  })
})
