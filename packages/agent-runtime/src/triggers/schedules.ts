/**
 * Starts the runs of schedules whose time has come. When a program was off, or a stop held the schedule, all times that were missed make one
 * run, or none when the workflow never wants to be late. Several programs can do this at the same moment: the planned time is the name of the
 * start, so each time has one run.
 */
import type { Clock } from '../contracts/index.ts'
import { addTrouble, getRun, listDueSchedules, moveSchedule, type ReadyTrigger, type Store } from '../store/index.ts'
import { coveringStop, type StoredStops } from '../stops/index.ts'
import { nameOfError } from './keeper.ts'
import { scheduleOf } from './rows.ts'
import { lastTime, nextTime } from './schedule.ts'
import type { Starts } from './starts.ts'

/** A start that comes later than this is late. A program that is started anew needs some seconds. */
const LATE_MS = 60_000

export interface SchedulesOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  starts: Pick<Starts, 'startBySchedule'>
  stops: Pick<StoredStops, 'open'>
  log: { warn(event: string, details: Record<string, string | number | null>): void }
}

export class Schedules {
  constructor(private readonly options: SchedulesOptions) {}

  /** What goes wrong with one schedule does not hold up the others: it is due again in the next round. */
  async startDue(areaId: string): Promise<void> {
    const { store, clock, stops, log } = this.options
    const now = clock.now()
    const due = await store.inArea(areaId, (tx) => listDueSchedules(tx, now), 'starts.due')
    if (due.length === 0) return
    const open = await stops.open(areaId)
    for (const row of due) {
      // Whoever lifts the stop after a weekend wants one run, and not one for each hour
      const { workflow, releaseId } = row
      if (coveringStop(open, { areaId, workflowId: workflow }, [{ runId: '', workflow, releaseId }])) continue
      try {
        await this.startOne(areaId, row, row.nextAt!, now)
      } catch (error) {
        log.warn('starts.schedule_failed', { area: areaId, trigger: row.id, error: nameOfError(error) })
      }
    }
  }

  private async startOne(areaId: string, row: ReadyTrigger, from: Date, now: Date): Promise<void> {
    const { store, starts, log } = this.options
    const schedule = scheduleOf(row)
    const plannedAt = lastTime(schedule, from, now)
    const isLate = now.getTime() - plannedAt.getTime() > LATE_MS
    let lastAt: Date | null = null
    if (isLate) log.warn('starts.schedule_late', { area: areaId, trigger: row.id, planned: plannedAt.toISOString(), starts: schedule.isNeverLate ? 'never' : 'once' })
    if (!isLate || !schedule.isNeverLate) {
      const result = await starts.startBySchedule({ areaId, trigger: row.id, plannedAt })
      if (result.kind === 'refused' && result.reason === 'busy') return
      if (result.kind === 'started') lastAt = plannedAt
      if (result.kind === 'started' && !result.isNew) await this.lookAtOldRun(areaId, row.id, result.runId, plannedAt)
    }
    await store.inArea(areaId, (tx) => moveSchedule(tx, row.id, { from, lastAt, nextAt: nextTime(schedule, now) }), 'starts.move_schedule')
  }

  /** When somebody else has started the case, all is well. When it was this schedule, days ago, its key is always the same. */
  private async lookAtOldRun(areaId: string, trigger: string, runId: string, plannedAt: Date): Promise<void> {
    const { store, clock } = this.options
    await store.inArea(areaId, async (tx) => {
      const run = await getRun(tx, runId)
      if (!run || run.startedBy.kind !== 'schedule' || run.startedBy.id !== trigger || run.createdAt >= plannedAt) return
      const message = `The schedule "${trigger}" came to its time and started nothing: the key of its case belongs to a run that it started before. Give it a key that changes each time: "case_key: today()" for a day, or "case_key: \${run.id}" for every start.`
      await addTrouble(tx, { code: 'schedule.same_case', about: { trigger }, message, at: clock.now() })
    }, 'starts.old_run')
  }
}
