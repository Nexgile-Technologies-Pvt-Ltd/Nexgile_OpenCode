/**
 * The cases that wait at a stop (#2215). A stop holds for days while its work goes on coming, and then:
 *
 * - **The release of today.** A run keeps the release that it began with. So after the repair of an agent, what waited would go on with the agent that somebody has stopped.
 *   Whoever takes the stop away says so, or lets single cases go on with the release that new runs take: the run ends, and a new one goes on with its work from the step at which
 *   it waits (`Repeats.takeOver`).
 * - **Some go first.** The stop lets their cases pass, and holds all others.
 * - **Their time.** The deadline of a case goes on during a stop. The operators hear it before the first one ends, can give cases their whole time again, and can let those begin
 *   again that ended.
 *
 * What a person says is written down at once. Programs carry it out, whichever of them is there, also when one stops in the middle.
 */
import { type Clock, continueSignal, type DurableEngine, UnknownRun } from '../contracts/index.ts'
import { addAreaEvent, settleRun, settleRunIn, type StoredRunRecord } from '../record/index.ts'
import type { Repeats } from '../repeats/index.ts'
import {
  type AreaTx, countHeldCases, endHeldRun, endOldStops, endWorkOf, failHeldRun, getHeldRuns, getStop, hasDoneNothing, type HeldCase, holdRun, holdRunsBefore, type SaidOfCase, lastStepOf, letPass, type LateCase, listHeldCases, listHeldRunsDue, listHoldingStops, listLateCases,
  listPlacesOfCase, listRunsAround, listStagesOfWork, lockStops, markToldRun, moveAskedTask, putHeldRuns, type StoppedPlace, type StopRow, type Store,
} from '../store/index.ts'
import { isHeldForOld } from './covering.ts'
import { readName, type WaitingGoOn } from './switches.ts'

/** So many cases can wait at a stop that a person decides about together. */
export const MOST_HELD = 10_000
/** So many go on at the same time, and so many in one round: others of the area want to begin too. */
const AT_ONCE = 5
const PAGE = 200
/** What can be otherwise in a while, such as a budget of the day, is tried again after this time. */
const AGAIN_MS = 10 * 60_000
/** A moment without the database, or somebody else at the same run, is over soon: it waits as long as it has waited, and no longer than that. */
const SOON_MS = 5_000
const PASSES_BY_ITSELF: ReadonlySet<string> = new Set(['budget_over', 'runtime_full', 'release_changed', 'repeat_open', 'run_open'])

export interface HeldCasesOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  engine: Pick<DurableEngine, 'signal'>
  /** Left out: this program only reads. */
  repeats?: Pick<Repeats, 'takeOver'>
  /** Left out: what waits in conversations is answered by the release with which it was asked. */
  talks?: { answerAnew(areaId: string, runId: string, reason: string): Promise<'anew' | 'as_it_began' | 'later'> }
  cancel(run: { areaId: string; runId: string; parentRunId: string | null; reason: string; goesOn?: true }): Promise<boolean>
  record: Pick<StoredRunRecord, 'appendIn'>
  log: { warn(event: string, details: Record<string, string | number | null>): void }
  /** Somebody has said something: this program carries it out at once. */
  onChange?(): void
}

export type HeldList = 'waiting' | 'late'
export interface Counts { waiting: number; old: number; line: number; talks: number; oldTalks: number; talkPackages: string[]; firstEndsAt: Date | null; late: number }
/** Which cases: these, the oldest ones, or all of them. */
export type Which = { runs: readonly string[] } | { first: number } | 'all'

export class HeldCases {
  constructor(private readonly options: HeldCasesOptions) {}

  /** A stop with how many cases of the area wait at it. `holds`: everything that it covers, or only what began with an older release, or nothing any more. */
  async counts(areaId: string, stopId: string): Promise<{ stop: StopRow; holds: 'all' | 'old' | null; counts: Counts } | null> {
    return this.options.store.inArea(areaId, async (tx) => {
      const stop = await getStop(tx, stopId)
      if (!stop) return null
      const holding = (await listHoldingStops(tx)).find(({ id }) => id === stopId)
      return { stop, holds: holding ? (holding.oldReleases === null ? 'all' : 'old') : null, counts: await countHeldCases(tx, stop) }
    }, 'stops.cases')
  }

  /** The stops that were taken away for the release of today, and at which cases still wait. `stuck`: so many of them go on only when a person says something else. */
  async leftOver(areaId: string): Promise<Array<{ stop: StopRow; waiting: number; stuck: number }>> {
    return this.options.store.inArea(areaId, async (tx) => {
      const left: Array<{ stop: StopRow; waiting: number; stuck: number }> = []
      for (const stop of (await listHoldingStops(tx)).filter(({ oldReleases }) => oldReleases !== null)) {
        const held = (await listHeldCases(tx, stop.id, { limit: MOST_HELD })).filter(({ isTalk }) => !isTalk)
        const said = await getHeldRuns(tx, stop.id, held.map(({ runId }) => runId))
        if (held.length > 0) left.push({ stop, waiting: held.length, stuck: said.filter(({ doneAt, nextAt }) => doneAt === null && nextAt === null).length })
      }
      return left
    }, 'stops.left-over')
  }

  /** A page of them, with what somebody has said about each. */
  async page(areaId: string, stop: StopRow, list: HeldList, page: { after?: { at: Date; runId: string }; limit: number }): Promise<Array<{ held: HeldCase | LateCase; said: SaidOfCase | null }>> {
    return this.options.store.inArea(areaId, async (tx) => {
      const cases: Array<HeldCase | LateCase> = list === 'waiting' ? await listHeldCases(tx, stop.id, page) : await listLateCases(tx, stop, page)
      const said = new Map((await getHeldRuns(tx, stop.id, cases.map(({ runId }) => runId))).map((one) => [one.runId, one]))
      return cases.map((held) => ({ held, said: said.get(held.runId) ?? null }))
    }, 'stops.cases')
  }

  /**
   * These cases go on. `passes`: the stop holds them no longer. Else they wait on, with their whole time again. What ended because its time was over (`late`) begins again at the step
   * at which it stood. Gives how many: one that is on its way already, or that waits no longer, is none of them.
   */
  async goOn(areaId: string, stopId: string, list: HeldList, which: Which, said: { release: WaitingGoOn; passes: boolean; reason: string; by: string }): Promise<{ asked: number } | 'not_found'> {
    const { store, clock, onChange } = this.options
    const asked = await store.inArea(areaId, async (tx) => {
      const stop = await getStop(tx, stopId)
      if (!stop) return null
      await lockStops(tx)
      const page = which === 'all' ? { limit: MOST_HELD } : 'first' in which ? { limit: which.first } : { runs: which.runs, limit: MOST_HELD }
      const cases = list === 'waiting' ? (await listHeldCases(tx, stopId, page)).filter(({ isTalk }) => !isTalk) : await listLateCases(tx, stop, page)
      const at = clock.now()
      const runs = await putHeldRuns(tx, stopId, cases.map(({ runId }) => runId), { ...said, at })
      if (runs.length > 0) {
        await addAreaEvent(tx, clock, { type: 'stop.cases_go_on', v: 1, actor: { kind: 'person', id: said.by }, details: { stopId, cases: runs.length, release: said.release, passes: said.passes, late: list === 'late', why: said.reason } })
      }
      return runs.length
    }, 'stops.cases-go-on')
    if (asked === null) return 'not_found'
    if (asked > 0) onChange?.()
    return { asked }
  }

  /** Somebody has done these cases by hand, so the agent does not do them a second time. Each one ends, and says why. Gives how many. */
  async byHand(areaId: string, stopId: string, runs: readonly string[], { by, reason }: { by: string; reason: string }): Promise<number | 'not_found'> {
    const { store, clock, cancel, record } = this.options
    const held = await store.inArea(areaId, async (tx) => ((await getStop(tx, stopId)) ? (await listHeldCases(tx, stopId, { runs, limit: MOST_HELD })).filter(({ isTalk }) => !isTalk) : null), 'stops.cases')
    if (held === null) return 'not_found'
    let ended = 0
    for (let at = 0; at < held.length; at += AT_ONCE) {
      const done = await Promise.all(held.slice(at, at + AT_ONCE).map(async ({ runId, isBetween }) => {
        // with `settle`, nobody has to look at what it has left in other systems
        const settle = { areaId, runId, by, reason }
        if (isBetween) {
          // its run has ended already: no new one begins, and those who wait for the work hear it now
          return store.inArea(areaId, async (tx) => {
            // whoever begins the new one holds the run first too
            await holdRunsBefore(tx, runId)
            await holdRun(tx, runId)
            if (!(await endWorkOf(tx, runId, clock.now()))) return false
            await settleRunIn(tx, record, settle)
            return true
          }, 'stops.by-hand')
        }
        const isEnded = await cancel({ areaId, runId, parentRunId: null, reason: `${DONE_BY_HAND}: ${reason}` })
        if (isEnded) await settleRun({ store, record }, settle)
        return isEnded
      }))
      ended += done.filter(Boolean).length
    }
    if (ended > 0) await store.inArea(areaId, (tx) => addAreaEvent(tx, clock, { type: 'stop.cases_by_hand', v: 1, actor: { kind: 'person', id: by }, details: { stopId, cases: ended, why: reason } }), 'stops.by-hand')
    return ended
  }

  // --- What a program does ----------------------------------------------------------------------------------------------------------------

  /** One round in an area: what waits at a stop that was taken away for the release of today, and everything that somebody has said. Gives how many cases went on. */
  async round(areaId: string, signal?: AbortSignal): Promise<number> {
    const { store, clock } = this.options
    await this.sort(areaId)
    let gone = 0
    const due = await store.inArea(areaId, (tx) => listHeldRunsDue(tx, clock.now(), PAGE), 'stops.held-due')
    for (let at = 0; at < due.length && !signal?.aborted; at += AT_ONCE) gone += (await Promise.all(due.slice(at, at + AT_ONCE).map((one) => this.carryOut(areaId, one)))).filter(Boolean).length
    await store.inArea(areaId, async (tx) => {
      if ((await listHoldingStops(tx)).every(({ oldReleases }) => oldReleases === null)) return
      // as whoever takes one away: nobody writes another line about it in this moment
      await lockStops(tx)
      await endOldStops(tx)
    }, 'stops.end-old')
    return gone
  }

  /** At a stop that was taken away for the release of today: what began with an older one goes on with that of today, and all others hear that it is over. */
  private async sort(areaId: string): Promise<void> {
    const { store, clock } = this.options
    for (const stop of (await store.inArea(areaId, listHoldingStops, 'stops.holding')).filter(({ oldReleases }) => oldReleases !== null)) {
      const tell = await store.inArea(areaId, async (tx) => {
        const places: StoppedPlace[] = []
        const old: string[] = []
        const talks: string[] = []
        const waiting = await listHeldCases(tx, stop.id, { limit: MOST_HELD })
        const known = new Set((await getHeldRuns(tx, stop.id, waiting.map(({ runId }) => runId))).map(({ runId }) => runId))
        for (const held of waiting.filter(({ runId }) => !known.has(runId))) {
          const isOld = isHeldForOld({ oldReleases: stop.oldReleases!, endedAt: stop.endedAt }, await listRunsAround(tx, held.runId))
          if (isOld) (held.isTalk ? talks : old).push(held.runId)
          else places.push(...(await listPlacesOfCase(tx, stop.id, held.runId)))
        }
        await putHeldRuns(tx, stop.id, old, { release: 'today', passes: true, by: whoOf(stop), reason: stop.endReason!, at: clock.now() })
        return { places, talks }
      }, 'stops.sort')
      for (const place of tell.places) await this.tell(areaId, place)
      for (let at = 0; at < tell.talks.length; at += AT_ONCE) await Promise.all(tell.talks.slice(at, at + AT_ONCE).map((runId) => this.answerAnew(areaId, stop, runId)))
    }
  }

  /** Nobody asks a second time what somebody has written in a conversation: the release of today answers it, or that with which it was asked. What a budget does not let begin now waits for the next round. */
  private async answerAnew(areaId: string, stop: Pick<StopRow, 'id' | 'endedBy' | 'endReason'>, runId: string): Promise<void> {
    const { store, clock, talks, log } = this.options
    try {
      if (talks && (await talks.answerAnew(areaId, runId, stop.endReason!)) !== 'as_it_began') return
      // the stop holds everything that began with an older release: this one has to be let through
      await store.inArea(areaId, (tx) => putHeldRuns(tx, stop.id, [runId], { release: 'same', passes: true, by: whoOf(stop), reason: stop.endReason!, at: clock.now() }), 'stops.passes')
    } catch (error) {
      log.warn('stops.case_not_moved', { run: runId, stop: stop.id, error: error instanceof Error ? error.name : 'unknown' })
    }
  }

  private async carryOut(areaId: string, one: SaidOfCase): Promise<boolean> {
    const { store, clock, repeats, cancel, log } = this.options
    const { stopId, runId, release, passes, by, reason } = one
    try {
      // the run itself passes: nothing has changed for it but the stop
      if (release === 'same' && passes) {
        const places = await store.inArea(areaId, (tx) => listPlacesOfCase(tx, stopId, runId), 'stops.places')
        if (places.length > 0) {
          for (const place of places) await this.tell(areaId, place)
          await store.inArea(areaId, (tx) => endHeldRun(tx, one, { at: clock.now(), asRunId: null }), 'stops.goes-on')
          return true
        }
      }
      if (!repeats) return false
      const [waiting, late] = await store.inArea(areaId, async (tx) => {
        const stop = (await getStop(tx, stopId))!
        return [(await listHeldCases(tx, stopId, { runs: [runId] }))[0], (await listLateCases(tx, stop, { runs: [runId] }))[0]] as const
      }, 'stops.held')
      // somebody has repeated it from its own page meanwhile: its work is done once
      const next = waiting?.isBetween === false || late ? undefined : (await store.inArea(areaId, (tx) => listStagesOfWork(tx, runId), 'stops.goes-on')).at(1)
      if (next) return await store.inArea(areaId, (tx) => endHeldRun(tx, one, { at: clock.now(), asRunId: next.id }), 'stops.goes-on')
      const at = await store.inArea(areaId, async (tx) => {
        const place = waiting && !waiting.isBetween ? { runId: waiting.waits.runId, step: stepOf(waiting.waits.step) } : { runId, step: late?.step ?? (await lastStepOf(tx, runId)) }
        // nothing was done yet: it begins at the beginning, whatever the release of today does there
        return (await hasDoneNothing(tx, runId)) ? { runId, step: null } : place
      }, 'stops.stands-at')
      const result = await repeats.takeOver({
        areaId, ...at, release, by, reason,
        end: ({ runId: outer }) => cancel({ areaId, runId: outer, parentRunId: null, reason: `${AS_NEW}: ${reason}`, goesOn: true }),
        alsoWrite: async (tx, { from, to }) => {
          if (!(await endHeldRun(tx, one, { at: clock.now(), asRunId: to }))) return false
          // whoever asked for it over A2A goes on with the same task. What had ended stays so for them: their program may have done something else since
          if (!late) await moveAskedTask(tx, { from, to })
          if (passes) await letPass(tx, { stopId, by, reason }, to, clock.now())
          return true
        },
      })
      if (result.kind !== 'refused') return result.kind === 'started'
      await this.fails(areaId, one, { problem: result.reason, step: result.step ?? null, isForNow: PASSES_BY_ITSELF.has(result.reason) })
      return false
    } catch (error) {
      log.warn('stops.case_not_moved', { run: runId, stop: stopId, error: error instanceof Error ? error.name : 'unknown' })
      await this.fails(areaId, one, { problem: 'failed', step: null, isForNow: true }).catch(() => {})
      return false
    }
  }

  private async fails(areaId: string, one: SaidOfCase, { problem, step, isForNow }: { problem: string; step: string | null; isForNow: boolean }): Promise<void> {
    const { store, clock } = this.options
    const now = clock.now().getTime()
    const pause = problem === 'budget_over' ? AGAIN_MS : Math.min(Math.max(now - one.askedAt.getTime(), SOON_MS), AGAIN_MS)
    await store.inArea(areaId, (tx) => failHeldRun(tx, one, { problem, step, nextAt: isForNow ? new Date(now + pause) : null }), 'stops.not-moved')
  }

  private async tell(areaId: string, { runId, step, stopId }: StoppedPlace): Promise<void> {
    const { store, engine, clock } = this.options
    const name = continueSignal(stopId, step)
    try {
      await engine.signal({ runId, name, signalId: `${name}:${clock.now().getTime()}`, value: null })
    } catch (error) {
      // it is over, or nobody knows it
      if (!(error instanceof UnknownRun)) throw error
    }
    await store.inArea(areaId, (tx) => markToldRun(tx, { runId, step, stopId }, clock.now()), 'stops.told')
  }
}

/** The key of the step of which this is a part: `book/3` of `book/3/attempt-2/call-4`. */
function stepOf(part: string): string {
  const [id = '', ...rest] = part.split('/')
  const end = rest.findIndex((one) => !/^\d+$/.test(one))
  return [id, ...(end < 0 ? rest : rest.slice(0, end))].join('/')
}

/** Who has taken it away. */
function whoOf({ endedBy }: Pick<StopRow, 'endedBy'>): string {
  const by = readName(endedBy!)
  return by.kind === 'person' ? by.id : endedBy!
}

/** What stands in the run that ended. People read it, and a program that waits for the run. */
const DONE_BY_HAND = 'Somebody has done this by hand'
const AS_NEW = 'It goes on as a new run'
