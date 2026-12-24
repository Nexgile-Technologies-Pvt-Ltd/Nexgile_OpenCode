/**
 * PRJ-06: what a row of the Scheduled tasks tab says (last result, next run, a Once
 * task's Ran / Did not run) and the Once form's time conversions.
 */
import { describe, expect, it } from 'bun:test'
import {
  defaultOnceValue,
  foreignZone,
  fromLocalInputValue,
  nextRunAt,
  onceState,
  runNowNoticeKey,
  runResult,
  SCHEDULE_TEMPLATES,
  threadOfRun,
  toLocalInputValue,
  zoneToKeep,
  type ScheduleRun,
} from '../schedule-view'
import { describeSchedule } from '@nexgile/shared/automations/schedule-describe'

const run = (patch: Partial<ScheduleRun>): ScheduleRun => ({ id: 't', ts: 0, ok: true, ...patch })

describe('runResult', () => {
  it('reads the result from what happened', () => {
    expect(runResult(run({ sessionId: 's1' }), id => id === 's1')).toEqual({ kind: 'running' })
    expect(runResult(run({ sessionId: 's1' }), () => false)).toEqual({ kind: 'finished' })
    expect(runResult(run({ ok: false, error: 'boom' }), () => false)).toEqual({ kind: 'failed', error: 'boom' })
    expect(runResult(run({ ok: true, skipped: 'condition' }), () => false)).toEqual({ kind: 'skipped', reason: 'condition' })
  })

  it('THR-20: a run whose thread found nothing new reads Nothing new; a skipped one says why', () => {
    const threadOf = (state: 'finished' | 'resolved', nothingNew: boolean) => () => ({ state, outcome: 'finished' as const, nothingNew })
    expect(runResult(run({ threadId: 'th' }), () => false, threadOf('finished', true))).toEqual({ kind: 'nothing_new' })
    expect(runResult(run({ threadId: 'th' }), () => false, threadOf('resolved', true))).toEqual({ kind: 'nothing_new' })
    expect(runResult(run({ threadId: 'th' }), () => false, threadOf('finished', false))).toEqual({ kind: 'finished' })
    expect(runResult(run({ skipped: 'the previous run is still going' }), () => false)).toEqual({ kind: 'skipped', reason: 'the previous run is still going' })
  })
})

describe('the runs of a task that continues one thread', () => {
  const now = { state: 'finished', outcome: 'finished', nothingNew: true } as const
  const results = (runs: ScheduleRun[], live = () => now as ReturnType<Parameters<typeof threadOfRun>[1]>) =>
    runs.map(r => runResult(r, () => false, threadOfRun(runs, live)).kind)

  it('keep each its own result: what the next run found in the thread', () => {
    // Newest first: Wednesday found nothing new, Tuesday failed, Monday found something
    expect(results([
      run({ ts: 3, threadId: 'th', before: { state: 'failed', outcome: 'failed' } }),
      run({ ts: 2, threadId: 'th', before: { state: 'finished', outcome: 'finished' } }),
      run({ ts: 1, threadId: 'th' }),
    ])).toEqual(['nothing_new', 'failed', 'finished'])
  })

  it('read the thread itself where no later run says more', () => {
    // A script's run came while the first still worked; another thread and a skipped run say nothing about it
    expect(results([
      run({ ts: 4, threadId: 'other', before: { state: 'failed', outcome: 'failed' } }),
      run({ ts: 3, skipped: 'the previous run is still going' }),
      run({ ts: 2, threadId: 'th', before: { state: 'working' } }),
      run({ ts: 1, threadId: 'th' }),
    ])).toEqual(['nothing_new', 'skipped', 'nothing_new', 'nothing_new'])
  })
})

describe('the zone of a repeating task', () => {
  it('stays the one it has when somebody in another zone changes the task', () => {
    expect(zoneToKeep({ cron: '0 9 * * *', timezone: 'Asia/Kolkata' }, 'America/New_York')).toBe('Asia/Kolkata')
  })

  it('is this computer\'s for a new task, one without a zone, and a Once task that now repeats', () => {
    expect(zoneToKeep(null, 'America/New_York')).toBe('America/New_York')
    expect(zoneToKeep({ cron: '0 9 * * *' }, 'America/New_York')).toBe('America/New_York')
    expect(zoneToKeep({ timezone: 'Asia/Kolkata' }, 'America/New_York')).toBe('America/New_York')
  })

  it('is named beside the times only where it is not this computer\'s', () => {
    expect(foreignZone({ cron: '0 9 * * *', timezone: 'Asia/Kolkata' }, 'America/New_York')).toBe('Asia/Kolkata')
    expect(foreignZone({ cron: '0 9 * * *', timezone: 'Asia/Calcutta' }, 'Asia/Kolkata')).toBeNull()
    expect(foreignZone({ cron: '0 9 * * *' }, 'Asia/Kolkata')).toBeNull()
    expect(foreignZone({ runAt: '2026-12-25T09:00:00Z', timezone: 'Asia/Kolkata' }, 'America/New_York')).toBeNull()
  })
})

describe('onceState', () => {
  const at = '2026-11-10T12:00:00.000Z'
  const t = Date.parse(at)
  it('is pending before and during its minute, Ran once a run is recorded, Did not run after', () => {
    expect(onceState({ enabled: true }, [])).toBeNull()
    expect(onceState({ runAt: at, enabled: true }, [], t - 60_000)).toBe('pending')
    expect(onceState({ runAt: at, enabled: false }, [], t + 20_000)).toBe('pending')
    expect(onceState({ runAt: at, enabled: false }, [run({ ts: t + 300 })], t + 20_000)).toBe('ran')
    expect(onceState({ runAt: at, enabled: false }, [run({ ts: t + 300 })], t + 3_600_000)).toBe('ran')
    expect(onceState({ runAt: at, enabled: false }, [run({ ts: t - 86_400_000 })], t + 3_600_000)).toBe('missed')
    expect(onceState({ runAt: at, enabled: false }, [run({ ts: t + 300, skipped: 'x' })], t + 3_600_000)).toBe('missed')
  })
})

describe('runNowNoticeKey', () => {
  const run = (threadId?: string): ScheduleRun => ({ id: 'r', ts: 1, ok: true, threadId })
  it('says a new thread only when no earlier run was in it', () => {
    expect(runNowNoticeKey('thr-1', [])).toBe('projectSchedules.runStartedThread')
    expect(runNowNoticeKey('thr-2', [run('thr-1'), run()])).toBe('projectSchedules.runStartedThread')
    expect(runNowNoticeKey('thr-1', [run('thr-2'), run('thr-1')])).toBe('projectSchedules.runContinuedThread')
  })
})

describe('nextRunAt', () => {
  const next = (cron: string) => (cron === '0 9 * * *' ? [new Date(1000)] : [])
  it('uses the cron, the Once time, or nothing when off or past', () => {
    expect(nextRunAt({ cron: '0 9 * * *', enabled: true }, next)).toBe(1000)
    expect(nextRunAt({ cron: '0 9 * * *', enabled: false }, next)).toBeNull()
    expect(nextRunAt({ runAt: '2026-11-10T12:00:00.000Z', enabled: true }, next, 0)).toBe(Date.parse('2026-11-10T12:00:00.000Z'))
    expect(nextRunAt({ runAt: '2026-11-10T12:00:00.000Z', enabled: true }, next, Date.parse('2026-11-11T00:00:00Z'))).toBeNull()
  })
})

describe('templates and Once form values', () => {
  it('offers three templates with readable schedules', () => {
    expect(SCHEDULE_TEMPLATES.map(t => describeSchedule(t.cron).kind)).toEqual(['daily', 'weekly', 'weekdays'])
  })

  it('converts between the date-time field and ISO in local time', () => {
    const iso = fromLocalInputValue('2026-12-25T09:30')!
    expect(new Date(iso).getHours()).toBe(9)
    expect(toLocalInputValue(iso)).toBe('2026-12-25T09:30')
    expect(fromLocalInputValue('25/12/2026')).toBeNull()
    expect(defaultOnceValue(new Date(2026, 10, 10, 15, 0))).toBe('2026-11-11T09:00')
  })
})
