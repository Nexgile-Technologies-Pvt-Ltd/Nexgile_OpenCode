/** Sets stops and takes them away. Each one stands in the record of its area, with the person and the reason. */
import type { Clock, JsonObject, Stop } from '../contracts/index.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  type ActionsAtStop, addRuntimeStop, addStop, type AreaActor, type AreaTx, countActionsAtStop, countStoppedRuns, endCircles, endRuntimeStop, endStop, FINAL_RUN_STATES, keepForOldReleases, letTalksMoveOn, getAccessKey, getRelease, getStop, holdRun, KEEPS_ROUNDS, listAreas, listOpenStops, listRuntimeStops, lockStops, namesOfIds, putStopUntil, type RunState, type Store,
} from '../store/index.ts'
import { toStop } from './stored-stops.ts'

/** Who sets a stop: a person, a program with an access key, or whoever may use the command on the server. */
export type StoppedBy = { kind: 'person'; id: string } | { kind: 'access_key'; id: string } | { kind: 'server'; name: string }

const KEY = 'key:'
const SERVER = 'server:'
/** As `Stop.by` and the record hold it. An id of a person never begins like the others. */
export const nameOf = (who: StoppedBy): string => (who.kind === 'person' ? who.id : who.kind === 'access_key' ? `${KEY}${who.id}` : `${SERVER}${who.name}`)
export function readName(by: string): StoppedBy {
  if (by.startsWith(KEY)) return { kind: 'access_key', id: by.slice(KEY.length) }
  if (by.startsWith(SERVER)) return { kind: 'server', name: by.slice(SERVER.length) }
  return { kind: 'person', id: by }
}
const actorOf = (who: StoppedBy): AreaActor => (who.kind === 'server' ? { kind: 'system' } : who)

export interface NewStop {
  covers: Exclude<Stop['covers'], 'runtime'>
  /** Null for the area. */
  id: string | null
  form: Stop['form']
  allowsReserve?: boolean
  reason: string
  /** When it ends by itself. Null or left out: a person takes it away. */
  until?: Date | null
}

export type NoStop = { kind: 'refused'; code: 'no_such_run' | 'no_such_release' | 'run_is_over' | 'only_runs_end' | 'no_reserve' | 'bad_until'; message: string }
const refused = (code: NoStop['code'], message: string): NoStop => ({ kind: 'refused', code, message })

/** A stop that holds, with what it does at the moment. */
export interface OpenStop extends Stop {
  /** The name of the person, of the access key or of the login on the server that set it. Null: that person is not here any more. */
  byName: string | null
  /** Open runs that it covers. Null for an agent, a tool, a connection and a model: which runs come to them, nobody knows before. */
  openRuns: number | null
  /** Runs that wait at it. */
  waitingRuns: number
  /** The actions that were at a business system when it was set: a stop lets them come to their end. Null for a model. */
  actions: ActionsAtStop | null
  /** When its author was reminded, or null. */
  remindedAt: string | null
}

/** A pause whose end is further away is a mistake in the year, or has no end that somebody knows. */
const LONGEST_MS = 366 * 86_400_000
/** What is wrong with an end, or null. */
export const untilProblem = (until: Date, now: Date): string | null =>
  until <= now ? 'The end of a pause lies in the future. To end one now, take it away.' : until.getTime() - now.getTime() > LONGEST_MS ? 'A pause ends within a year. Without an end, it holds until somebody takes it away.' : null

/** A tool, a connection and a model are no runs, so there is nothing to end. */
const ONLY_PAUSE: ReadonlySet<Stop['covers']> = new Set(['tool', 'connection', 'model'])

/** `StopSwitches.set` for whoever has more to write in the same transaction. The keeper of each program sees it in its next round. */
export async function setStopIn(tx: AreaTx, clock: Pick<Clock, 'now'>, { covers, id, form, allowsReserve = false, reason, until = null }: NewStop, who: StoppedBy, { isAgain = false }: { /** After a restore the Runtime sets it again. It is still the stop of whoever set it. */ isAgain?: boolean } = {}): Promise<{ kind: 'set'; stop: Stop; isNew: boolean } | NoStop> {
  if ((covers === 'area') !== (id === null)) throw new TypeError('A stop of an area has no id, and every other one has')
  if (form === 'end' && ONLY_PAUSE.has(covers)) return refused('only_runs_end', `A ${covers} cannot be ended, only paused. To end runs, name the run, the workflow, the agent, the release or the whole area.`)
  if (allowsReserve && covers !== 'model' && covers !== 'connection') return refused('no_reserve', 'Only a stop of a model or of a connection can let the reserve model answer.')
  const wrongEnd = until === null ? null : form === 'end' ? 'Only a pause ends by itself. What is canceled stays canceled.' : untilProblem(until, clock.now())
  if (wrongEnd !== null) return refused('bad_until', wrongEnd)
  await lockStops(tx)
  if (covers === 'run') {
    // Held until the stop is there: a run that ends in this moment is over before, or ends under the stop
    const run = await holdRun(tx, id!)
    if (!run) return refused('no_such_run', 'There is no such run in this area.')
    if ((FINAL_RUN_STATES as readonly RunState[]).includes(run.state)) return refused('run_is_over', 'This run is over already.')
  }
  if (covers === 'release' && !(await getRelease(tx, id!))) return refused('no_such_release', 'There is no such release in this area.')
  const by = nameOf(who)
  const same = (await listOpenStops(tx)).map(toStop).find((one) => one.covers === covers && one.id === id && one.form === form && one.allowsReserve === allowsReserve && one.by === by && one.until === (until?.toISOString() ?? null))
  if (same) return { kind: 'set', stop: same, isNew: false }
  const at = clock.now()
  const stopId = Bun.randomUUIDv7()
  await addStop(tx, { id: stopId, form, allowsReserve, reason, by, at, until, ...(covers === 'area' ? { covers } : { covers, target: id! }) })
  const stop: Stop = { stopId, covers, id, form, allowsReserve, reason, by, at: at.toISOString(), until: until?.toISOString() ?? null, plan: null }
  if (isAgain) await addAreaEvent(tx, clock, { type: 'stop.set', v: 1, actor: { kind: 'system' }, details: { ...detailsOf(stop), by, isAgain } })
  else await writeStopEvent(tx, clock, 'stop.set', who, detailsOf(stop))
  return { kind: 'set', stop, isNew: true }
}

/**
 * How the cases go on that began before a stop was taken away: with the release that each began with, or with the one that new runs take today. A run keeps its release, so
 * after the repair of an agent only `today` keeps the old one from going on.
 */
export type WaitingGoOn = 'same' | 'today'

/** `StopSwitches.lift` for whoever has more to write in the same transaction. */
export async function liftStopIn(tx: AreaTx, clock: Pick<Clock, 'now'>, stopId: string, reason: string, who: StoppedBy, waiting: WaitingGoOn = 'same'): Promise<'lifted' | 'over' | 'not_found' | 'of_the_runtime'> {
  const row = await getStop(tx, stopId)
  if (!row) return 'not_found'
  if (row.covers === 'runtime') return row.endedAt === null ? 'of_the_runtime' : 'over'
  // as whoever sets one: a change of the keys ends several stops, and writes into the record of the area in between
  await lockStops(tx)
  if (!(await endStop(tx, stopId, { by: nameOf(who), reason, at: clock.now() }))) {
    // the same request once more, because its answer got lost
    const now = await getStop(tx, stopId)
    return now?.endedBy === nameOf(who) && now.endReason === reason ? 'lifted' : 'over'
  }
  if (row.setBy === KEEPS_ROUNDS) await endCircles(tx)
  const old = waiting === 'today' ? await keepForOldReleases(tx, stopId) : []
  const talks = waiting === 'today' ? await letTalksMoveOn(tx, row) : 0
  await writeStopEvent(tx, clock, 'stop.lifted', who, { ...detailsOf(toStop(row)), why: reason, ...((old.length > 0 || talks > 0) && { waiting }), ...(talks > 0 && { talks }) })
  return 'lifted'
}

/** `StopSwitches.changeUntil` for whoever has more to write in the same transaction. */
export async function changeUntilIn(tx: AreaTx, clock: Pick<Clock, 'now'>, stopId: string, until: Date | null, reason: string, who: StoppedBy): Promise<{ kind: 'changed'; stop: Stop } | 'over' | 'not_found' | 'of_the_runtime' | NoStop> {
  await lockStops(tx)
  const row = await getStop(tx, stopId)
  if (!row) return 'not_found'
  if (row.endedAt !== null) return 'over'
  if (row.covers === 'runtime') return 'of_the_runtime'
  const wrong = until === null ? null : row.form === 'end' ? 'Only a pause ends by itself. What is canceled stays canceled.' : untilProblem(until, clock.now())
  if (wrong !== null) return refused('bad_until', wrong)
  const stop = { ...toStop(row), until: until?.toISOString() ?? null }
  if (row.until?.getTime() === until?.getTime()) return { kind: 'changed', stop }
  await putStopUntil(tx, stopId, until)
  await writeStopEvent(tx, clock, 'stop.until_changed', who, { ...detailsOf(stop), until: stop.until, before: row.until?.toISOString() ?? null, why: reason })
  return { kind: 'changed', stop }
}

/** An event of the area about a stop, by whoever did it. */
export async function writeStopEvent(tx: AreaTx, clock: Pick<Clock, 'now'>, type: string, who: StoppedBy, details: JsonObject): Promise<void> {
  await addAreaEvent(tx, clock, { type, v: 1, actor: actorOf(who), details: who.kind === 'server' ? { ...details, by: who.name } : details })
}

export class StopSwitches {
  /** `onChange`: after a stop was set or taken away, so that this program carries it out at once. */
  constructor(private readonly options: { store: Store; clock: Pick<Clock, 'now'>; onChange?: () => void }) {}

  /** Holds from the moment at which this answers. The same person who presses twice gets the same stop. */
  async set(areaId: string, stop: NewStop, who: StoppedBy): Promise<{ kind: 'set'; stop: Stop; isNew: boolean } | NoStop> {
    const result = await this.options.store.inArea(areaId, (tx) => setStopIn(tx, this.options.clock, stop, who), 'stops.set')
    if (result.kind === 'set') this.options.onChange?.()
    return result
  }

  /** Takes a stop of the area away: what waited goes on, after every check was made again. A stop that covers the same stays. */
  async lift(areaId: string, stopId: string, reason: string, who: StoppedBy, waiting?: WaitingGoOn): Promise<'lifted' | 'over' | 'not_found' | 'of_the_runtime'> {
    const result = await this.options.store.inArea(areaId, (tx) => liftStopIn(tx, this.options.clock, stopId, reason, who, waiting), 'stops.lift')
    if (result === 'lifted') this.options.onChange?.()
    return result
  }

  /** A pause of the area ends at another time than it said: later, because the work over there takes longer, or earlier. Null: it has no end any more, and a person takes it away. */
  async changeUntil(areaId: string, stopId: string, until: Date | null, reason: string, who: StoppedBy): Promise<{ kind: 'changed'; stop: Stop } | 'over' | 'not_found' | 'of_the_runtime' | NoStop> {
    return await this.options.store.inArea(areaId, (tx) => changeUntilIn(tx, this.options.clock, stopId, until, reason, who), 'stops.change-until')
  }

  /** Stops every area. Only the command on the server does it: no role of an area reaches so far. */
  async setForAll({ form, reason, until = null }: Pick<NewStop, 'form' | 'reason' | 'until'>, name: string): Promise<Stop> {
    const who: StoppedBy = { kind: 'server', name }
    const at = this.options.clock.now()
    const stop: Stop = { stopId: Bun.randomUUIDv7(), covers: 'runtime', id: null, form, allowsReserve: false, reason, by: nameOf(who), at: at.toISOString(), until: until?.toISOString() ?? null, plan: null }
    await this.options.store.asAdministrator((tx) => addRuntimeStop(tx, { id: stop.stopId, form, reason, by: stop.by, at, until }), 'stops.set-for-all')
    this.options.onChange?.()
    // After it and not with it: nothing may stand in the way of the stop itself
    await this.writeInAll('stop.set', who, detailsOf(stop))
    return stop
  }

  /** After a restore: a stop of the whole Runtime that the copy does not know. False: it holds already. */
  async setForAllAgain({ stopId, form, reason, by, until }: Pick<Stop, 'stopId' | 'form' | 'reason' | 'by'> & { until: Date | null }): Promise<boolean> {
    const { store, clock } = this.options
    const isNew = await store.asAdministrator(async (tx) => {
      if ((await listRuntimeStops(tx)).some(({ id }) => id === stopId)) return false
      await addRuntimeStop(tx, { id: stopId, form, reason, by, at: clock.now(), until })
      return true
    }, 'stops.set-for-all')
    if (isNew) this.options.onChange?.()
    return isNew
  }

  async liftForAll(stopId: string, reason: string, name: string): Promise<boolean> {
    const who: StoppedBy = { kind: 'server', name }
    const isLifted = await this.options.store.asAdministrator((tx) => endRuntimeStop(tx, stopId, { by: nameOf(who), reason, at: this.options.clock.now() }), 'stops.lift-for-all')
    if (isLifted) this.options.onChange?.()
    if (isLifted) await this.writeInAll('stop.lifted', who, { stopId, covers: 'runtime', id: null, why: reason })
    return isLifted
  }

  /** What holds in this area now, the oldest first. */
  async list(areaId: string): Promise<OpenStop[]> {
    return await this.options.store.inArea(
      areaId,
      async (tx) => {
        const stops: OpenStop[] = []
        for (const row of await listOpenStops(tx)) {
          const { open, waiting } = await countStoppedRuns(tx, row)
          stops.push({ ...toStop(row), byName: await wordFor(tx, readName(row.setBy)), openRuns: open, waitingRuns: waiting, actions: await countActionsAtStop(tx, row), remindedAt: row.remindedAt?.toISOString() ?? null })
        }
        return stops
      },
      'stops.list',
    )
  }

  private async writeInAll(type: string, who: StoppedBy, details: JsonObject): Promise<void> {
    const areas = await this.options.store.asAdministrator(listAreas, 'stops.areas')
    for (const { id, closedAt } of areas) if (closedAt === null) await this.options.store.inArea(id, (tx) => writeStopEvent(tx, this.options.clock, type, who, details), 'stops.write')
  }
}

/** The name of who set a stop, for people. */
export async function wordFor(tx: AreaTx, who: StoppedBy): Promise<string | null> {
  switch (who.kind) {
    case 'server':
      return who.name
    case 'person':
      return (await namesOfIds(tx, { people: [who.id] })).people[who.id] ?? null
    case 'access_key':
      return (await getAccessKey(tx, who.id))?.name ?? null
  }
}

/** What the record of the area holds of a stop. */
export const detailsOf = ({ stopId, covers, id, form, allowsReserve, reason, until, plan }: Stop): JsonObject => ({ stopId, covers, id, form, reason, ...(allowsReserve && { allowsReserve }), ...(until != null && { until }), ...(plan != null && { plan }) })
