/**
 * Starts the runs of schedules whose time has come. When a program was off, or a stop held the schedule, all times that were missed make one
 * run, or none when the workflow never wants to be late. Several programs can do this at the same moment: the planned time is the name of the
 * start, so each time has one run.
 */
import type { Clock } from '../contracts/index.ts'
import { addTrouble, type AreaTx, getRun, listDueSchedules, moveSchedule, type NewTrouble, type ReadyTrigger, type Store } from '../store/index.ts'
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
    let startedAs: { runId: string; isNew: boolean } | null = null
    let trouble: NewTrouble | null = null
    if (isLate) log.warn('starts.schedule_late', { area: areaId, trigger: row.id, planned: plannedAt.toISOString(), starts: schedule.isNeverLate ? 'never' : 'once' })
    if (!isLate || !schedule.isNeverLate) {
      const started = await starts.startBySchedule({ areaId, trigger: row.id, due: from, plannedAt })
      if (started.result.kind === 'started') startedAs = started.result
      else if (started.result.reason === 'busy') return
      trouble = started.trouble
    }
    await store.inArea(areaId, async (tx) => {
      const isMoved = await moveSchedule(tx, row.id, { from, lastAt: startedAs && plannedAt, nextAt: nextTime(schedule, now) })
      // Several programs come to the same time, and the operators read about it once
      if (!isMoved) return
      if (trouble) await addTrouble(tx, trouble)
      if (startedAs && !startedAs.isNew) await this.lookAtOldRun(tx, row.id, startedAs.runId, plannedAt)
    }, 'starts.move_schedule')
  }

  /** When somebody else has started the case, all is well. When it was this schedule, days ago, its key is always the same. */
  private async lookAtOldRun(tx: AreaTx, trigger: string, runId: string, plannedAt: Date): Promise<void> {
    const run = await getRun(tx, runId)
    if (!run || run.startedBy.kind !== 'schedule' || run.startedBy.id !== trigger || run.createdAt >= plannedAt) return
    const message = `The schedule "${trigger}" came to its time and started nothing: the key of its case belongs to a run that it started before. Give it a key that changes each time: "case_key: today()" for a day, or "case_key: \${run.id}" for every start.`
    await addTrouble(tx, { code: 'schedule.same_case', about: { trigger }, message, at: this.options.clock.now() })
  }
}
