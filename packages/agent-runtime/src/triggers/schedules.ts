/**
 * Starts the runs of schedules whose time has come. When a program was off, or a stop held the schedule, the times that were missed make one
 * run, or none, or as many as the area has said. Several programs can do this at the same moment: the planned time is the name of the
 * start, so each time has one run.
 *
 * Where an area looks after its schedules by itself (FLW-1), each time leaves a line behind: what was started, and what was not and why.
 */
import type { Clock } from '../contracts/index.ts'
import type { CallTrouble } from '../schedules/index.ts'
import { addScheduleStart, addTrouble, type AreaTx, deleteTrouble, getRun, getScheduleStart, listDueSchedules, moveSchedule, type NewTrouble, type ReadyTrigger, type ScheduleOutcome, type Store, workOfSchedule } from '../store/index.ts'
import { coveringStop, type StoredStops } from '../stops/index.ts'
import { nameOfError } from '../error-name.ts'
import { areaPartOf, NO_CONNECTION, noConnectionWords, scheduleOf } from './rows.ts'
import { lastTime, nextTime, timesUntil } from './schedule.ts'
import type { Starts } from './starts.ts'
import type { StartResult } from './types.ts'

/** A start that comes later than this is late. A program that is started anew needs some seconds. */
const LATE_MS = 60_000
/** So many lines of schedules are worked on at the same time. Many have the same minute, and each needs a connection. */
const AT_ONCE = 8

export interface SchedulesOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  starts: Pick<Starts, 'startBySchedule'>
  stops: Pick<StoredStops, 'open'>
  /** Whether people of the area look after its schedules on a page: then it is written down what became of each time. Left out: nowhere. */
  keepsHistory?(areaId: string): boolean
  /** Why a schedule cannot call over this connection now. Null: it can. Left out: nothing is asked. */
  whyNoCall?(areaId: string, connection: string): CallTrouble | null
  log: { warn(event: string, details: Record<string, string | number | null>): void }
}

/** One time of a schedule that has come, and what lies around it. */
interface Turn {
  plannedAt: Date
  nextAt: Date | null
  /** The times before it that nobody starts any more. */
  missed: { last: Date; times: number } | null
}

export class Schedules {
  /** Of these it was said already that their connection is away. */
  private readonly told = new Set<string>()

  constructor(private readonly options: SchedulesOptions) {}

  /** What goes wrong with one schedule does not hold up the others: it is due again in the next round. */
  async startDue(areaId: string): Promise<void> {
    const { store, clock, stops } = this.options
    const now = clock.now()
    const due = await store.inArea(areaId, (tx) => listDueSchedules(tx, now), 'starts.due')
    if (due.length === 0) return
    const open = await stops.open(areaId)
    // Whoever lifts the stop after a weekend wants one run, and not one for each hour
    const free = (await this.withConnection(areaId, due, now)).filter(({ workflow, releaseId }) => !coveringStop(open, { areaId, workflowId: workflow }, [{ runId: '', workflow, releaseId }]))
    // Two schedules of a package can have the same case, and then the one whose time was first begins its run. Whoever makes schedules on a page has many of the same minute, each for something else
    const lines = [...Map.groupBy(free, ({ id, package: name, byArea }) => (byArea === null ? name : id)).values()]
    const work = async (): Promise<void> => {
      for (let line = lines.shift(); line; line = lines.shift()) for (const row of line) await this.startAll(areaId, row, now)
    }
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, lines.length) }, work))
  }

  /** Without the calls whose connection is gone. They stand still as under a stop: their time stays due, and when the connection is there again, they go on as after one. */
  private async withConnection(areaId: string, due: readonly ReadyTrigger[], now: Date): Promise<ReadyTrigger[]> {
    const { store, whyNoCall } = this.options
    const wrong = due.flatMap((row) => {
      const connection = areaPartOf(row)?.call?.connection
      const trouble = connection === undefined ? null : (whyNoCall?.(areaId, connection) ?? null)
      return trouble === null ? [] : [{ row, message: noConnectionWords(row, connection!, trouble) }]
    })
    const nameOf = (id: string): string => `${areaId} ${id}`
    const news = wrong.filter(({ row }) => !this.told.has(nameOf(row.id)))
    if (news.length > 0) {
      await store.inArea(areaId, async (tx) => {
        for (const { row, message } of news) await addTrouble(tx, { code: NO_CONNECTION, about: { trigger: row.id }, message, at: now })
      }, 'starts.no_connection')
      for (const { row } of news) this.told.add(nameOf(row.id))
    }
    if (wrong.length === 0) return [...due]
    const held = new Set(wrong.map(({ row }) => row.id))
    return due.filter(({ id }) => !held.has(id))
  }

  /** One start, or one after the other for a schedule that makes up for all that it has missed. */
  private async startAll(areaId: string, row: ReadyTrigger, now: Date): Promise<void> {
    try {
      for (let from: Date | null = row.nextAt; from && from <= now; ) from = await this.startOne(areaId, row, from, now)
    } catch (error) {
      this.options.log.warn('starts.schedule_failed', { area: areaId, trigger: row.id, error: nameOfError(error) })
    }
  }

  /** The time that comes next, or null when another program goes on with this schedule. */
  private async startOne(areaId: string, row: ReadyTrigger, from: Date, now: Date): Promise<Date | null> {
    const { store, starts, log, keepsHistory } = this.options
    const isKept = keepsHistory?.(areaId) ?? false
    const schedule = scheduleOf(row)
    const { plannedAt, nextAt, missed } = turnOf(schedule, from, now, isKept)
    const isLate = now.getTime() - plannedAt.getTime() > LATE_MS
    const isNeverLate = schedule.catchUp === 'none'
    let startedAs: { runId: string; isNew: boolean } | null = null
    let trouble: NewTrouble | null = null
    let became: { outcome: ScheduleOutcome; why: string | null } = { outcome: 'missed', why: 'late' }
    if (isLate) log.warn('starts.schedule_late', { area: areaId, trigger: row.id, planned: plannedAt.toISOString(), starts: isNeverLate ? 'never' : 'once' })
    if (!isLate || !isNeverLate) {
      const busy = await this.lastAtWork(areaId, row, plannedAt)
      if (busy) became = { outcome: 'left_out', why: busy }
      else {
        const { result, trouble: told } = await starts.startBySchedule({ areaId, trigger: row.id, due: from, plannedAt, ...(isKept && { alsoWrite: (tx: AreaTx, runId: string) => this.write(tx, row.id, plannedAt, now, { outcome: 'started', why: null, runId }) }) })
        if (result.kind === 'refused' && result.reason === 'busy') return null
        became = outcomeOf(result)
        if (result.kind === 'started') startedAs = result
        trouble = told
      }
    }
    const isMoved = await store.inArea(areaId, async (tx) => {
      const isFirst = await moveSchedule(tx, row.id, { from, lastAt: startedAs && plannedAt, nextAt })
      // Several programs come to the same time, and the operators read about it once
      if (!isFirst) return false
      if (row.callRelease !== null) {
        await deleteTrouble(tx, { code: NO_CONNECTION, about: { trigger: row.id } })
        this.told.delete(`${areaId} ${row.id}`)
      }
      if (trouble) await addTrouble(tx, trouble)
      if (startedAs && !startedAs.isNew) await this.lookAtOldRun(tx, row.id, startedAs.runId, plannedAt)
      if (isKept) {
        if (missed) await this.write(tx, row.id, missed.last, now, { outcome: 'missed', why: typeof schedule.catchUp === 'object' ? 'too_many' : 'late', times: missed.times })
        await this.write(tx, row.id, plannedAt, now, { ...became, runId: startedAs?.runId ?? null })
      }
      return true
    }, 'starts.move_schedule')
    return isMoved ? nextAt : null
  }

  /** Why the area wants this time left out: its last run works still, or one waits for that already. Null: it may start, or another program has started it. */
  private async lastAtWork(areaId: string, row: ReadyTrigger, plannedAt: Date): Promise<'running' | 'waits' | null> {
    const { whileRunning } = areaPartOf(row) ?? {}
    if (whileRunning !== 'wait' && whileRunning !== 'leave_out') return null
    return this.options.store.inArea(areaId, async (tx) => {
      const { isRunning, waiting } = await workOfSchedule(tx, row.id)
      const { catchUp } = scheduleOf(row)
      const isTooMuch = whileRunning === 'leave_out' ? isRunning || waiting > 0 : waiting >= (typeof catchUp === 'object' ? catchUp.all : 1)
      // the run at work can be the one of this time: its line was written together with it, so this look comes last
      if (!isTooMuch || (await getScheduleStart(tx, row.id, plannedAt))) return null
      return whileRunning === 'leave_out' ? 'running' : 'waits'
    }, 'starts.at_work')
  }

  private async write(tx: AreaTx, trigger: string, plannedAt: Date, at: Date, { outcome, why, times = 1, runId = null }: { outcome: ScheduleOutcome; why: string | null; times?: number; runId?: string | null }): Promise<void> {
    await addScheduleStart(tx, trigger, { id: Bun.randomUUIDv7(), plannedAt, at, outcome, why, times, runId, by: null })
  }

  /** When somebody else has started the case, all is well. When it was this schedule, days ago, its key is always the same. */
  private async lookAtOldRun(tx: AreaTx, trigger: string, runId: string, plannedAt: Date): Promise<void> {
    const run = await getRun(tx, runId)
    if (!run || run.startedBy.kind !== 'schedule' || run.startedBy.id !== trigger || run.createdAt >= plannedAt) return
    const message = `The schedule "${trigger}" came to its time and started nothing: the key of its case belongs to a run that it started before. Give it a key that changes each time: "case_key: today()" for a day, or "case_key: \${run.id}" for every start.`
    await addTrouble(tx, { code: 'schedule.same_case', about: { trigger }, message, at: this.options.clock.now() })
  }
}

/** `counts`: whoever keeps a history wants to know how many were missed. */
function turnOf(schedule: ReturnType<typeof scheduleOf>, from: Date, now: Date, counts: boolean): Turn {
  const { catchUp } = schedule
  if (typeof catchUp !== 'object') {
    const plannedAt = lastTime(schedule, from, now)
    const turn: Turn = { plannedAt, nextAt: nextTime(schedule, now), missed: null }
    if (!counts || plannedAt.getTime() === from.getTime()) return turn
    const { times, all } = timesUntil(schedule, from, now, 2)
    return { ...turn, missed: { last: times[0]!, times: all - 1 } }
  }
  const { times, all } = timesUntil(schedule, from, now, catchUp.all + 1)
  const gone = times.length > catchUp.all ? times.shift()! : null
  return { plannedAt: times[0]!, nextAt: times[1] ?? nextTime(schedule, now), missed: gone && { last: gone, times: all - times.length } }
}

function outcomeOf(result: StartResult): { outcome: ScheduleOutcome; why: string | null } {
  if (result.kind === 'refused') return { outcome: 'refused', why: result.reason }
  return { outcome: result.isNew ? 'started' : 'joined', why: null }
}
