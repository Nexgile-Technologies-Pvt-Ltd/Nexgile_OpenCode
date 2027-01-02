/**
 * Carries out what a stop means for the runs: it cancels those that a stop of the form `end` covers, tells the waiting ones when their stop is
 * over, and reminds of a stop that somebody forgot. Next to it, `PauseKeeper` begins what is planned and ends what has an end.
 *
 * That nothing new begins does not depend on it: whoever begins something asks the database. So it does not matter how many programs run it,
 * or whether one stops in the middle, or whether the stop was set by another program: the next round goes on.
 */
import { pause } from '../clock/index.ts'
import { type Clock, type DurableEngine, type Stop, UnknownRun, continueSignal } from '../contracts/index.ts'
import { addAreaEvent, type StoredRunRecord } from '../record/index.ts'
import {
  addNotices, addNoticesAgain, areasWithStoppedRuns, areasWithStops, type AreaTx, type CoveredRun, deleteStoppedRuns, endStop, FINAL_RUN_STATES, getAccessKey, getPersonInArea, holdRun, listAreas, listCoveredRuns, listIdleStops, listOpenStops,
  listPeopleFor, listRuntimeStops, listUntoldRuns, lockStops, markToldRun, noteWarnedOfEnds, remindRuntimeStop, remindStop, type RunState, type StoppedPlace, type StopRow, type Store,
} from '../store/index.ts'
import type { HeldCases } from './moves.ts'
import { PauseKeeper, type PauseRound } from './plans.ts'
import { stoppedEvent, toStop } from './stored-stops.ts'
import { readName, type StoppedBy } from './switches.ts'

const PAUSE_MS = 2_000
const REMIND_AFTER_MS = 24 * 3_600_000
/** So long before the time of a case is over, and so often. */
const WARN_BEFORE_MS = 24 * 3_600_000
/** Nobody has to hear it to the second, and thousands can wait. */
const WARN_EACH_MS = 60_000
const PAGE = 200
/** Runs that are canceled at the same time. */
const AT_ONCE = 10
/** With so many failures in a row, the other side does not answer, and the next round tries again. */
const MOST_FAILURES = 3
const OPERATOR = 'operator'
const STOPPED: Record<StoppedBy['kind'], string> = { person: 'A person stopped it', access_key: 'A program stopped it', server: 'It was stopped on the server' }

export interface StopKeeperOptions {
  store: Store
  record: Pick<StoredRunRecord, 'appendIn'>
  engine: Pick<DurableEngine, 'signal'>
  clock: Clock
  /** Ends an open run with everything that belongs to it. */
  cancel(run: { areaId: string; runId: string; parentRunId: string | null; reason: string }): Promise<boolean>
  /** The cases that go on in another way than as they began. Left out: none do. */
  held?: Pick<HeldCases, 'round' | 'counts'>
  /** Somebody has stopped something in this area: the boxes of its workbenches end which do nothing now. Left out: there are none. */
  rest?(areaId: string): Promise<unknown>
  log: { warn(event: string, details: Record<string, string | number | null>): void }
  /** Between two rounds. A stop that this program has set is carried out at once. */
  pauseMs?: number
}

export interface StopRound extends PauseRound {
  /** Runs that were canceled. */
  ended: number
  /** Places of runs that heard that their stop is over. */
  told: number
  /** Cases that went on as somebody has said: before the others, or with the release of today. */
  moved: number
  reminded: number
}

export class StopKeeper {
  /** One for each of the two loops. */
  private readonly woken = new Set<AbortController>()
  private readonly pauses: PauseKeeper
  /** When this program looked last for cases at stops whose time is over soon. */
  private lookedAt = -Infinity

  constructor(private readonly options: StopKeeperOptions) {
    this.pauses = new PauseKeeper(options)
  }

  /** Works until `signal` is aborted. A round that fails is logged, and the next one begins after the pause. To end thousands of runs takes its time, and no planned pause begins later because of it. */
  async run(signal: AbortSignal): Promise<void> {
    await Promise.all([
      this.again(async () => {
        const { begun, over } = await this.pauses.round(signal)
        if (begun + over > 0) this.wake()
      }, signal),
      this.again(() => this.carryOut(signal), signal),
    ])
  }

  private async again(round: () => Promise<unknown>, signal: AbortSignal): Promise<void> {
    const { clock, log, pauseMs = PAUSE_MS } = this.options
    while (!signal.aborted) {
      const woken = new AbortController()
      this.woken.add(woken)
      try {
        await round()
      } catch (error) {
        log.warn('stops.round_failed', { error: nameOfError(error) })
      }
      await pause(clock, pauseMs, AbortSignal.any([signal, woken.signal])).catch(() => {})
      this.woken.delete(woken)
    }
  }

  /** Somebody set a stop, planned one or took one away: the next round begins now. */
  wake(): void {
    for (const one of this.woken) one.abort()
  }

  /** All that there is to do now. */
  async round(signal?: AbortSignal): Promise<StopRound> {
    return { ...(await this.pauses.round(signal)), ...(await this.carryOut(signal)) }
  }

  private async carryOut(signal?: AbortSignal): Promise<Omit<StopRound, keyof PauseRound>> {
    const { store, clock, log } = this.options
    const done = { ended: 0, told: 0, moved: 0, reminded: 0 }
    const remindBefore = new Date(clock.now().getTime() - REMIND_AFTER_MS)
    for (const areaId of await store.asAdministrator((tx) => areasWithStops(tx, remindBefore, clock.now()), 'stops.areas')) {
      if (signal?.aborted) return done
      // What goes wrong in one area does not stop the others
      try {
        done.ended += await this.end(areaId, signal)
        await this.options.rest?.(areaId)
        done.moved += (await this.options.held?.round(areaId, signal)) ?? 0
        done.told += await this.tell(areaId, signal)
        done.reminded += await this.remind(areaId, remindBefore)
      } catch (error) {
        log.warn('stops.area_failed', { area: areaId, error: nameOfError(error) })
      }
    }
    done.reminded += await this.remindOfRuntime(remindBefore)
    done.reminded += await this.warn(signal)
    return done
  }

  // --- Runs that end ----------------------------------------------------------------------------------------------------------------------

  private async end(areaId: string, signal?: AbortSignal): Promise<number> {
    const { store } = this.options
    const stops = await store.inArea(areaId, listOpenStops, 'stops.open')
    let ended = 0
    for (const row of stops) {
      if (row.form !== 'end') continue
      let failures = 0
      for (let after = ''; !signal?.aborted && failures < MOST_FAILURES; ) {
        const runs = await store.inArea(areaId, (tx) => listCoveredRuns(tx, row, { after, limit: PAGE }), 'stops.covered')
        for (let at = 0; at < runs.length && failures < MOST_FAILURES; at += AT_ONCE) {
          const results = await Promise.all(runs.slice(at, at + AT_ONCE).map((run) => this.endOne(areaId, run, toStop(row))))
          ended += results.filter((result) => result === 'ended').length
          failures = results.every((result) => result === 'failed') ? failures + 1 : 0
        }
        if (runs.length < PAGE) break
        after = runs.at(-1)!.runId
      }
    }
    if ((await store.inArea(areaId, listIdleStops, 'stops.idle')).length > 0) {
      await store.inArea(areaId, async (tx) => {
        // Asked once more: a run that was over can go on in this moment (`holdRunThatGoesOn`)
        await lockStops(tx)
        for (const stop of await listIdleStops(tx)) await this.close(tx, stop)
      }, 'stops.close')
    }
    return ended
  }

  private async endOne(areaId: string, { runId, parentRunId }: CoveredRun, stop: Stop): Promise<'ended' | 'over' | 'failed'> {
    const { store, record, cancel, log } = this.options
    try {
      await store.inArea(
        areaId,
        async (tx) => {
          const run = await holdRun(tx, runId)
          if (!run || (FINAL_RUN_STATES as readonly RunState[]).includes(run.state)) return
          await record.appendIn(tx, {
            scope: { areaId, runId, caseId: run.caseId, releaseDigest: run.releaseDigest }, eventKey: `run.stopped:${stop.stopId}`, actor: { kind: 'system' }, event: stoppedEvent(stop),
          })
        },
        'stops.run-ends',
      )
      return (await cancel({ areaId, runId, parentRunId, reason: `${STOPPED[readName(stop.by).kind]}: ${stop.reason}` })) ? 'ended' : 'over'
    } catch (error) {
      log.warn('stops.run_not_ended', { run: runId, stop: stop.stopId, error: nameOfError(error) })
      return 'failed'
    }
  }

  /** A stop of one run stops nothing any more when the run is over, and one of a release that was taken back when all its runs are. */
  private async close(tx: AreaTx, { id: stopId, covers, target: id }: Pick<StopRow, 'id' | 'covers' | 'target'>): Promise<void> {
    const { clock } = this.options
    const reason = covers === 'run' ? 'The run is over.' : 'Every run of it is over.'
    if (await endStop(tx, stopId, { by: 'system', reason, at: clock.now() })) await addAreaEvent(tx, clock, { type: 'stop.lifted', v: 1, actor: { kind: 'system' }, details: { stopId, covers, id, why: reason } })
  }

  // --- Runs that go on --------------------------------------------------------------------------------------------------------------------

  private async tell(areaId: string, signal?: AbortSignal): Promise<number> {
    const { store } = this.options
    let told = 0
    for (let after: StoppedPlace | undefined, failures = 0; !signal?.aborted && failures < MOST_FAILURES; ) {
      const places = await store.inArea(areaId, (tx) => listUntoldRuns(tx, { ...(after && { after }), limit: PAGE }), 'stops.untold')
      for (const place of places) {
        if (failures >= MOST_FAILURES) break
        const isTold = await this.tellOne(areaId, place)
        failures = isTold ? 0 : failures + 1
        if (isTold) told++
      }
      if (places.length < PAGE) break
      after = places.at(-1)
    }
    return told
  }

  private async tellOne(areaId: string, place: StoppedPlace): Promise<boolean> {
    const { store, engine, clock, log } = this.options
    const { runId, step, stopId } = place
    const name = continueSignal(stopId, step)
    try {
      await engine.signal({ runId, name, signalId: name, value: null })
      await store.inArea(areaId, (tx) => markToldRun(tx, place, clock.now()), 'stops.told')
      return true
    } catch (error) {
      if (error instanceof UnknownRun) {
        await store.inArea(areaId, (tx) => deleteStoppedRuns(tx, runId), 'stops.forget')
        return true
      }
      log.warn('stops.run_not_told', { run: runId, stop: stopId, error: nameOfError(error) })
      return false
    }
  }

  // --- A stop that somebody forgot ---------------------------------------------------------------------------------------------------------

  private async remind(areaId: string, before: Date): Promise<number> {
    const { store, clock } = this.options
    return await store.inArea(
      areaId,
      async (tx) => {
        await lockStops(tx)
        let reminded = 0
        for (const stop of await listOpenStops(tx)) {
          if (stop.covers === 'runtime' || stop.remindedAt !== null || stop.until !== null || stop.setAt > before) continue
          if (!(await remindStop(tx, stop.id, clock.now()))) continue
          await addNotices(tx, { about: 'stop', id: stop.id }, 'still_stopped', await whoIsReminded(tx, stop), clock.now())
          reminded++
        }
        return reminded
      },
      'stops.remind',
    )
  }

  /** The time of cases goes on while they wait at a stop. All operators hear it a day before the first one ends, and once a day while others do:
   * whoever has set the stop can be away, and these cases would be lost. */
  private async warn(signal?: AbortSignal): Promise<number> {
    const { store, clock, held, log } = this.options
    const now = clock.now()
    if (!held || (now.getTime() >= this.lookedAt && now.getTime() - this.lookedAt < WARN_EACH_MS)) return 0
    this.lookedAt = now.getTime()
    let warned = 0
    for (const areaId of await store.asAdministrator(areasWithStoppedRuns, 'stops.areas')) {
      if (signal?.aborted) break
      try {
        for (const stop of await store.inArea(areaId, listOpenStops, 'stops.open')) {
          if (stop.form !== 'pause' || stop.covers === 'runtime') continue
          const ends = (await held.counts(areaId, stop.id))?.counts.firstEndsAt ?? null
          if (ends === null || ends.getTime() - now.getTime() > WARN_BEFORE_MS || (stop.until !== null && stop.until <= ends)) continue
          await store.inArea(areaId, async (tx) => {
            if (!(await noteWarnedOfEnds(tx, stop.id, now, new Date(now.getTime() - WARN_BEFORE_MS)))) return
            await addNoticesAgain(tx, { about: 'stop', id: stop.id }, 'cases_end', await operatorsOf(tx), now)
            warned++
          }, 'stops.warn')
        }
      } catch (error) {
        log.warn('stops.area_failed', { area: areaId, error: nameOfError(error) })
      }
    }
    return warned
  }

  private async remindOfRuntime(before: Date): Promise<number> {
    const { store, clock } = this.options
    const due = (await store.asAdministrator(listRuntimeStops, 'stops.runtime')).filter((stop) => stop.remindedAt === null && stop.until === null && stop.setAt <= before)
    if (due.length === 0) return 0
    for (const { id, closedAt } of await store.asAdministrator(listAreas, 'stops.areas')) {
      if (closedAt !== null) continue
      await store.inArea(id, async (tx) => {
        for (const stop of due) await addNotices(tx, { about: 'stop', id: stop.id }, 'still_stopped', await whoIsReminded(tx, stop), clock.now())
      }, 'stops.remind')
    }
    for (const stop of due) await store.asAdministrator((tx) => remindRuntimeStop(tx, stop.id, clock.now()), 'stops.reminded')
    return due.length
  }
}

/** The author, or whoever made the access key. When they can do nothing about it any more, or it came from the server, all operators. */
async function whoIsReminded(tx: AreaTx, { setBy }: Pick<StopRow, 'setBy'>): Promise<string[]> {
  const who = readName(setBy)
  const author = who.kind === 'person' ? who.id : who.kind === 'access_key' ? (await getAccessKey(tx, who.id))?.createdBy : undefined
  const person = author === undefined ? null : await getPersonInArea(tx, author)
  if (person?.active && person.email !== null && person.roles.includes(OPERATOR)) return [person.id]
  return operatorsOf(tx)
}

const operatorsOf = async (tx: AreaTx): Promise<string[]> => (await listPeopleFor(tx, { roles: [OPERATOR], people: [] })).map(({ id }) => id)

/** Never the text of an error: it can hold anything. */
const nameOfError = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^\w{1,60}$/.test(code) ? code : error instanceof Error ? error.name : 'unknown'
}
