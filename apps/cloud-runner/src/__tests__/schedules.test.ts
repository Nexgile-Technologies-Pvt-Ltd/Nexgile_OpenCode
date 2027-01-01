/**
 * RUN-08 step 7: scheduled times that passed while the runner was stopped, or while OPS-16 switched
 * `cloud.tasks.start` off, are never run late: each is logged (`schedule.missed`) and counted
 * (`runner_schedule_missed_total`). `cloud-schedule-state.json` keeps the last minute the runner was up.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nextCronRun } from '@nexgile/shared/automations'
import { setLogWriters } from '../log.ts'
import { metricsSnapshot, resetMetrics } from '../runner-metrics.ts'
import { countMissedRuns, dueTimesIn, MINUTE_TICK_LAG_MS, readLastAliveAt, ScheduleWatch, scheduleStatePath, type ScheduledMatcher } from '../schedules.ts'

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
