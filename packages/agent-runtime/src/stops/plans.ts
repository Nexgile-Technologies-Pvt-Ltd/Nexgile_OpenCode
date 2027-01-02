/**
 * Pauses that are planned: a system of the customer is down in hours that somebody knows before, once or each week. Plans are written here, and `PauseKeeper`
 * sets each pause when its time comes and takes it away when the time is over.
 *
 * Any number of programs look side by side, and each can be away for a while. So each time of a plan is one stop, by the beginning that the plan says:
 * whoever comes late sets it for what is left of it, and a pause that a person has taken away before its end stays away.
 */
import type { Clock, Json, JsonObject } from '../contracts/index.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  addPlannedPause, addStop, areasWithPausesDue, type AreaTx, deletePlannedPause, endRuntimeStop, endStop, getArea, listAreas, listOpenStops, listPlannedPauses, listRuntimeStops, lockStops, movePlannedPause, type PlannedPauseRow, type Store,
} from '../store/index.ts'
import { nextPauses, pauseAt, type PauseWindow, type PlannedTimes } from './planned-times.ts'
import { toStop } from './stored-stops.ts'
import { detailsOf, liftStopIn, nameOf, readName, type StoppedBy, wordFor, writeStopEvent } from './switches.ts'

export const MOST_PLANS = 200
const DAY_MS = 86_400_000
/** Longer is no work on a system that somebody waits for. */
export const LONGEST_PAUSE_DAYS = 31
/** Further away is a mistake in the year. */
export const FURTHEST_DAYS = 366
const SHOWN = 3
const SYSTEM = 'system'
const ITS_TIME_IS_OVER = 'The planned time is over.'

export interface NewPlan {
  covers: PlannedPauseRow['covers']
  /** Null for the area. */
  id: string | null
  allowsReserve?: boolean
  reason: string
  times: PlannedTimes
}

/** A pause that is planned, and when it holds next. */
export interface PlannedPause extends Omit<NewPlan, 'allowsReserve'> {
  planId: string
  allowsReserve: boolean
  by: string
  /** As `OpenStop.byName`. */
  byName: string | null
  at: string
  /** On whose clock the times of each week are. */
  timeZone: string
  /** The next times, the first of which can have begun. */
  next: PauseWindow[]
  /** The stop that holds because of it now. Null while the first of `next` has begun: see `endedEarly`. */
  stopId: string | null
  /** When that stop ends, which somebody can have changed. Null: nothing holds, or somebody takes it away. */
  stopUntil: string | null
  /** The first of `next` has begun, and somebody has ended it before its planned end. False with no stop: it begins within moments. */
  endedEarly: boolean
}

export type NoPlan = { kind: 'refused'; code: 'bad_times' | 'no_reserve' | 'too_many'; message: string }
const refused = (code: NoPlan['code'], message: string): NoPlan => ({ kind: 'refused', code, message })

/** What is wrong with the times, or null. Those of each week have their form already. */
function timesProblem(times: PlannedTimes, zone: string, now: Date): string | null {
  if ('once' in times) {
    const { from, to } = times.once
    if (to <= from) return 'The end has to come after the beginning.'
    if (to <= now) return 'This time is over already.'
    if (to.getTime() - from.getTime() > LONGEST_PAUSE_DAYS * DAY_MS) return `A planned pause lasts ${LONGEST_PAUSE_DAYS} days at most. For longer, set a stop without an end.`
    if (from.getTime() - now.getTime() > FURTHEST_DAYS * DAY_MS) return 'A pause can be planned for a year ahead at most.'
    return null
  }
  return nextPauses(times, zone, now, 1).length === 0 ? 'These times never come.' : null
}

const asJson = (times: PlannedTimes): Json =>
  'once' in times
    ? { once: { from: times.once.from.toISOString(), to: times.once.to.toISOString() } }
    : { eachWeek: { days: [...times.eachWeek.days], from: times.eachWeek.from, to: times.eachWeek.to, weeks: times.eachWeek.weeks && [...times.eachWeek.weeks] } }
/** Only `asJson` has written it. */
function readTimes(json: Json): PlannedTimes {
  const times = json as { once: { from: string; to: string } } | Extract<PlannedTimes, { eachWeek: unknown }>
  return 'once' in times ? { once: { from: new Date(times.once.from), to: new Date(times.once.to) } } : times
}
const targetOf = ({ covers, target }: Pick<PlannedPauseRow, 'covers' | 'target'>): string | null => (covers === 'area' ? null : target)
const planDetails = (row: PlannedPauseRow): JsonObject => ({ plan: row.id, covers: row.covers, id: targetOf(row), reason: row.reason, ...(row.allowsReserve && { allowsReserve: true }), times: row.times })
const zoneOf = async (tx: AreaTx): Promise<{ timeZone: string; isClosed: boolean }> => {
  const area = await getArea(tx)
  return { timeZone: area?.timeZone ?? 'UTC', isClosed: !area || area.closedAt !== null }
}

export interface PausePlansOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  /** After a plan was written or deleted: its time can be now. */
  onChange?: () => void
}

export class PausePlans {
  constructor(private readonly options: PausePlansOptions) {}

  async add(areaId: string, { covers, id, allowsReserve = false, reason, times }: NewPlan, who: StoppedBy): Promise<{ kind: 'planned'; plan: PlannedPause; isNew: boolean } | NoPlan> {
    if ((covers === 'area') !== (id === null)) throw new TypeError('A plan for an area has no id, and every other one has')
    if (allowsReserve && covers !== 'model' && covers !== 'connection') return refused('no_reserve', 'Only a pause of a model or of a connection can let the reserve model answer.')
    const result = await this.options.store.inArea(
      areaId,
      async (tx) => {
        await lockStops(tx)
        const [{ timeZone }, now, plans] = [await zoneOf(tx), this.options.clock.now(), await listPlannedPauses(tx)]
        const wrong = timesProblem(times, timeZone, now)
        if (wrong !== null) return refused('bad_times', wrong)
        const row: PlannedPauseRow = { id: Bun.randomUUIDv7(), covers, target: id ?? '', allowsReserve, reason, times: asJson(times), timeZone, nextAt: nextPauses(times, timeZone, now, 1)[0]!.from, setBy: nameOf(who), setAt: now }
        const sameAs = JSON.stringify([covers, row.target, allowsReserve, row.setBy, row.times])
        // whoever presses twice has one plan
        const same = plans.find((one) => JSON.stringify([one.covers, one.target, one.allowsReserve, one.setBy, asJson(readTimes(one.times))]) === sameAs)
        if (same) return { kind: 'planned' as const, plan: await this.shown(tx, same, timeZone, now), isNew: false }
        if (plans.length >= MOST_PLANS) return refused('too_many', `The area has ${MOST_PLANS} planned pauses already. Delete those that nobody needs any more.`)
        await addPlannedPause(tx, row)
        await writeStopEvent(tx, this.options.clock, 'stop.planned', who, planDetails(row))
        return { kind: 'planned' as const, plan: await this.shown(tx, row, timeZone, now), isNew: true }
      },
      'stops.plan',
    )
    if (result.kind === 'planned') this.options.onChange?.()
    return result
  }

  /** It comes no more. What holds because of it now is over too. */
  async delete(areaId: string, planId: string, reason: string, who: StoppedBy): Promise<boolean> {
    const { store, clock } = this.options
    const isDeleted = await store.inArea(
      areaId,
      async (tx) => {
        await lockStops(tx)
        const row = await deletePlannedPause(tx, planId)
        if (!row) return false
        await writeStopEvent(tx, clock, 'stop.plan_deleted', who, { ...planDetails(row), why: reason })
        for (const stop of await listOpenStops(tx)) if (stop.plannedId === planId) await liftStopIn(tx, clock, stop.id, reason, who)
        return true
      },
      'stops.unplan',
    )
    if (isDeleted) this.options.onChange?.()
    return isDeleted
  }

  /** All of the area, the one that comes first first. */
  async list(areaId: string): Promise<{ timeZone: string; plans: PlannedPause[] }> {
    return await this.options.store.inArea(
      areaId,
      async (tx) => {
        const [{ timeZone }, now] = [await zoneOf(tx), this.options.clock.now()]
        const plans: PlannedPause[] = []
        for (const row of await listPlannedPauses(tx)) plans.push(await this.shown(tx, row, timeZone, now))
        // one that is over goes away in the next round
        const coming = plans.filter(({ next, stopId }) => next.length > 0 || stopId !== null).sort((a, b) => (a.next[0]?.from.getTime() ?? 0) - (b.next[0]?.from.getTime() ?? 0))
        return { timeZone, plans: coming }
      },
      'stops.plans',
    )
  }

  private async shown(tx: AreaTx, row: PlannedPauseRow, timeZone: string, now: Date): Promise<PlannedPause> {
    const times = readTimes(row.times)
    const holds = (await listOpenStops(tx)).find(({ plannedId }) => plannedId === row.id)
    const next = nextPauses(times, timeZone, now, SHOWN)
    // whoever begins it looks at it next when it ends: what is still to be looked at has not begun for anybody
    const wasBegun = row.timeZone === timeZone && row.nextAt > now && next[0] !== undefined && next[0].from <= now
    return {
      planId: row.id, covers: row.covers, id: targetOf(row), allowsReserve: row.allowsReserve, reason: row.reason, times, timeZone, by: row.setBy, byName: await wordFor(tx, readName(row.setBy)), at: row.setAt.toISOString(),
      next, stopId: holds?.id ?? null, stopUntil: holds?.until?.toISOString() ?? null, endedEarly: !holds && wasBegun,
    }
  }
}

/** When something happens with it next: its end when it holds, or else its beginning. Null: never more. */
const nextLook = (times: PlannedTimes, zone: string, now: Date): Date | null => pauseAt(times, zone, now)?.to ?? nextPauses(times, zone, now, 1)[0]?.from ?? null

export interface PauseRound {
  begun: number
  over: number
}

/** Begins what is planned and ends what has an end. Each program does it: of two that come at the same time, the second one finds it done. */
export class PauseKeeper {
  constructor(private readonly options: { store: Store; clock: Pick<Clock, 'now'>; log: { warn(event: string, details: Record<string, string | number | null>): void } }) {}

  async round(signal?: AbortSignal): Promise<PauseRound> {
    const { store, clock, log } = this.options
    const done: PauseRound = { begun: 0, over: 0 }
    for (const areaId of await store.asAdministrator((tx) => areasWithPausesDue(tx, clock.now()), 'stops.pauses-due')) {
      if (signal?.aborted) return done
      // What goes wrong in one area does not stop the others
      try {
        const { begun, over } = await store.inArea(areaId, (tx) => this.inArea(tx), 'stops.pauses')
        done.begun += begun
        done.over += over
      } catch (error) {
        log.warn('stops.pauses_failed', { area: areaId, error: error instanceof Error ? error.name : 'unknown' })
      }
    }
    done.over += await this.endForAll()
    return done
  }

  private async inArea(tx: AreaTx): Promise<PauseRound> {
    const { clock } = this.options
    const done: PauseRound = { begun: 0, over: 0 }
    await lockStops(tx)
    const now = clock.now()
    for (const stop of await listOpenStops(tx)) {
      if (stop.covers === 'runtime' || stop.until === null || stop.until > now || !(await endStop(tx, stop.id, { by: SYSTEM, reason: ITS_TIME_IS_OVER, at: now }))) continue
      await addAreaEvent(tx, clock, { type: 'stop.lifted', v: 1, actor: { kind: 'system' }, details: { ...detailsOf(toStop(stop)), why: ITS_TIME_IS_OVER } })
      done.over++
    }
    const { timeZone, isClosed } = await zoneOf(tx)
    if (isClosed) return done
    for (const plan of await listPlannedPauses(tx)) {
      if (plan.nextAt > now && plan.timeZone === timeZone) continue
      const times = readTimes(plan.times)
      const window = pauseAt(times, timeZone, now)
      if (window && (await this.begin(tx, plan, window, now))) done.begun++
      const nextAt = nextLook(times, timeZone, now)
      if (nextAt !== null) await movePlannedPause(tx, plan.id, { timeZone, nextAt })
      else {
        await deletePlannedPause(tx, plan.id)
        await addAreaEvent(tx, clock, { type: 'stop.plan_over', v: 1, actor: { kind: 'system' }, details: planDetails(plan) })
      }
    }
    return done
  }

  private async begin(tx: AreaTx, plan: PlannedPauseRow, { from, to }: PauseWindow, now: Date): Promise<boolean> {
    const { covers, target, allowsReserve, reason, setBy } = plan
    const stop = { id: Bun.randomUUIDv7(), form: 'pause' as const, allowsReserve, reason, by: setBy, at: now, until: to, planned: { id: plan.id, from }, ...(covers === 'area' ? { covers } : { covers, target }) }
    if (!(await addStop(tx, stop))) return false
    await addAreaEvent(tx, this.options.clock, { type: 'stop.set', v: 1, actor: { kind: 'system' }, details: { stopId: stop.id, covers, id: targetOf(plan), form: 'pause', reason, by: setBy, ...(allowsReserve && { allowsReserve }), until: to.toISOString(), plan: plan.id } })
    return true
  }

  /** A stop of the whole Runtime with an end. As in `StopSwitches.liftForAll`, the record of each area comes after it. */
  private async endForAll(): Promise<number> {
    const { store, clock } = this.options
    const now = clock.now()
    const over = (await store.asAdministrator(listRuntimeStops, 'stops.runtime')).filter(({ until }) => until !== null && until <= now)
    let ended = 0
    for (const stop of over) {
      if (!(await store.asAdministrator((tx) => endRuntimeStop(tx, stop.id, { by: SYSTEM, reason: ITS_TIME_IS_OVER, at: now }), 'stops.lift-for-all'))) continue
      ended++
      for (const { id, closedAt } of await store.asAdministrator(listAreas, 'stops.areas')) {
        if (closedAt === null) await store.inArea(id, (tx) => addAreaEvent(tx, clock, { type: 'stop.lifted', v: 1, actor: { kind: 'system' }, details: { ...detailsOf(toStop(stop)), why: ITS_TIME_IS_OVER } }), 'stops.write')
      }
    }
    return ended
  }
}
