/**
 * Tries a run again that failed (STP-5, #2173). A series is a first run and its tries. It is written down with the first run, and what a start says about
 * tries holds for it as it was then. Several programs can look at the same moment: whoever holds the row decides, and a try is written down together
 * with it, so each one begins once. docs/agents/tries.md is the page.
 *
 * - A try is the same work as the first run (`../repeats`): the same release, input, person and key, and the keys of its actions. What was done outside
 *   is not done a second time, also when somebody was wrong about what is safe.
 * - When it is not known whether an action happened, no try begins, and a person is asked.
 */
import { type AgentPackage, type Step, walkSteps } from '@nexgile/agent-spec/schema'
import type { Clock, JsonObject } from '../contracts/index.ts'
import { placeOfKey } from '../interpreter/index.ts'
import { addAreaEvent } from '../record/index.ts'
import type { Repeats, RepeatRefusal, TryResult } from '../repeats/index.ts'
import { isCallId } from '../schedules/call.ts'
import { coveringStop, type StoredStops } from '../stops/index.ts'
import {
  addRunWebhook, addTrouble, addTry, type AreaActor, type AreaTx, countDoneOutside, deleteTrouble, endTry, findSeriesOf, findTriggers, getAccessKey, getArea, getRun, getRunFailure, holdSeries, listBelow, listRunWebhooks, listSameWork, listSeries, listSeriesToMove, moveSeries, rolesOf,
  type FailedPlace, type RunRow, type SeriesRow, type SeriesToSee, startOfRun, type Store,
} from '../store/index.ts'
import { type SeriesWhy, timesAfter, whatNext, whyNotSafe } from './next.ts'
import type { SeriesSetting } from './setting.ts'
import { worstOf } from './why.ts'
import { type SeriesName, TRIES_ASK, TRIES_OVER, wordsOfEnd } from './words.ts'

/** So many series of one area are looked at in one round. The others come in the next one. */
const PAGE = 100
/** So many tries of one area begin at the same time. Each needs a connection. */
const AT_ONCE = 8

export interface RunSeriesOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  repeats: Pick<Repeats, 'again'>
  releases: { load(areaId: string, releaseDigest: string): Promise<AgentPackage | null> }
  stops: Pick<StoredStops, 'open'>
  /** Whether the area tries runs again. Where it does no more, what waits stays as it is. */
  isOn(areaId: string): boolean
  log: { info(event: string, details: Record<string, string | number | null>): void; warn(event: string, details: Record<string, string | number | null>): void }
}

export type SeriesActor = { kind: 'person' | 'access_key'; id: string }
const nameOf = ({ kind, id }: SeriesActor): string => (kind === 'person' ? id : `key:${id}`)

/** A series for a page, with the times that come. */
export interface SeriesNow extends Omit<SeriesToSee, 'setting' | 'why'> {
  setting: SeriesSetting
  why: SeriesWhy | null
  /** When the tries after the next one would begin, if each failed at once. */
  then: Date[]
  /** So many pieces of work were done outside, and so many of which nobody knows it. Only while a person is asked. */
  outside: { done: number; unknown: number } | null
}

/** `not_waiting`: no try waits that could begin now or be stopped. `held`: a stop, or a pause of the schedule, holds it. */
export type SeriesChange = { kind: 'done'; runId: string | null } | { kind: 'no_series' } | { kind: 'not_waiting' } | { kind: 'held' } | { kind: 'asks'; why: 'unknown' | 'changed' } | { kind: 'refused'; reason: string; message: string }

/** Of an entry on the page Problems. A schedule that calls a web address every few minutes has one for all of its calls, and the next one that goes well takes it away. */
const aboutOf = ({ id, triggerId }: SeriesRow): Record<string, string> => (isCallId(triggerId) ? { trigger: triggerId } : { run: id, trigger: triggerId })
/**
 * An operator lets a run that failed go on at the step that failed, in the transaction that does it. The try that waits does not begin, nobody has to look at it
 * any more, and what becomes of the run now is what became of the series. Tries that somebody has stopped stay stopped.
 */
export async function seriesGoesOn(tx: AreaTx, runId: string, at: Date): Promise<void> {
  const id = await findSeriesOf(tx, runId)
  const series = id === null ? null : await holdSeries(tx, id)
  if (!series || series.runId !== runId || series.state === 'runs' || series.state === 'stopped') return
  await moveSeries(tx, series.id, { state: 'runs', at })
  for (const code of [TRIES_ASK, TRIES_OVER]) await deleteTrouble(tx, { code, about: aboutOf(series) })
}

const ACTIVE_KEY = ({ revokedAt, endsAt }: { revokedAt: Date | null; endsAt: Date }, now: Date): boolean => revokedAt === null && endsAt > now

export class RunSeries {
  constructor(private readonly options: RunSeriesOptions) {}

  /** What has ended is looked at, and what is due begins. What goes wrong with one series does not hold up the others: it is there again in the next round. */
  async round(areaId: string): Promise<void> {
    const { store, clock, isOn, log } = this.options
    if (!isOn(areaId)) return
    const { ended, due } = await store.inArea(areaId, (tx) => listSeriesToMove(tx, clock.now(), PAGE), 'series.to_move')
    const each = async (ids: readonly string[], what: string, work: (id: string) => Promise<unknown>): Promise<void> => {
      const left = [...ids]
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, left.length) }, async () => {
        for (let id = left.shift(); id !== undefined; id = left.shift()) await work(id).catch((error: unknown) => log.warn('series.failed', { area: areaId, run: id!, what, error: error instanceof Error ? error.name : 'unknown' }))
      }))
    }
    await each(ended, 'look', (id) => this.look(areaId, id))
    await each(due, 'begin', (id) => this.begin(areaId, id, null))
  }

  // --- What a person sees and does ----------------------------------------------------------------------------------------------------------

  /** The series of these first runs, for the history of a schedule. */
  async those(areaId: string, ids: readonly string[]): Promise<Map<string, SeriesNow>> {
    return new Map((await this.read(areaId, (tx) => listSeries(tx, { ids }))).map((one) => [one.id, one]))
  }

  /** What a start tries again now. */
  open(areaId: string, triggerId: string): Promise<SeriesNow[]> {
    return this.read(areaId, (tx) => listSeries(tx, { open: { triggerId }, limit: 20 }))
  }

  /** The series that this run belongs to, whichever of its tries it is. */
  async ofRun(areaId: string, runId: string): Promise<SeriesNow | null> {
    const [one] = await this.read(areaId, async (tx) => {
      const id = await findSeriesOf(tx, runId)
      return id === null ? [] : listSeries(tx, { ids: [id] })
    })
    return one ?? null
  }

  /** The next try begins now and not at its time. `runId`: any run of the series. */
  async tryNow(areaId: string, runId: string, by: SeriesActor): Promise<SeriesChange> {
    const id = await this.options.store.inArea(areaId, (tx) => findSeriesOf(tx, runId), 'series.find')
    return id === null ? { kind: 'no_series' } : this.begin(areaId, id, by)
  }

  /** No try comes any more. A run that is at work goes on: whoever does not want it cancels it. */
  async stop(areaId: string, runId: string, by: SeriesActor, reason: string): Promise<SeriesChange> {
    const { store, clock } = this.options
    return store.inArea(areaId, async (tx): Promise<SeriesChange> => {
      const id = await findSeriesOf(tx, runId)
      const series = id === null ? null : await holdSeries(tx, id)
      if (!series) return { kind: 'no_series' }
      if (series.state !== 'runs' && series.state !== 'waits' && series.state !== 'asks') return series.state === 'stopped' && series.why === 'by_person' ? { kind: 'done', runId: null } : { kind: 'not_waiting' }
      await moveSeries(tx, series.id, { state: 'stopped', why: 'by_person', by: nameOf(by), at: clock.now() })
      await deleteTrouble(tx, { code: TRIES_ASK, about: aboutOf(series) })
      await this.note(tx, 'tries.stopped', by, { run: series.id, number: series.number, reason })
      return { kind: 'done', runId: null }
    }, 'series.stop')
  }

  /** A person repeats a run by hand, in the transaction that writes the new one down: from now on they look after it. */
  async repeated(tx: AreaTx, { from, to, by }: { from: string; to: string; by: string }): Promise<void> {
    const id = await findSeriesOf(tx, from)
    const series = id === null ? null : await holdSeries(tx, id)
    if (!series) return
    const at = this.options.clock.now()
    await addTry(tx, series.id, { number: series.number + 1, runId: to, plannedAt: at, beganAt: at, how: 'by_hand', by })
    await moveSeries(tx, series.id, { state: 'runs', at, next: { number: series.number + 1, runId: to } })
    for (const code of [TRIES_ASK, TRIES_OVER]) await deleteTrouble(tx, { code, about: aboutOf(series) })
  }

  // --- After a try --------------------------------------------------------------------------------------------------------------------------

  /** The last try has ended: what comes now. */
  async look(areaId: string, id: string): Promise<void> {
    const { store, clock } = this.options
    const found = await store.inArea(areaId, async (tx) => {
      const [series] = await listSeries(tx, { ids: [id] })
      return series && { series, failure: (await getRunFailure(tx, series.runId))! }
    }, 'series.look')
    if (!found) return
    const failure = worstOf(found.failure.places)
    const system = await this.systemOf(areaId, failure)
    await store.inArea(areaId, async (tx) => {
      const series = await holdSeries(tx, id)
      if (!series || series.state !== 'runs' || series.runId !== found.series.runId) return
      const run = (await getRun(tx, series.runId))!
      // an operator has let it go on meanwhile
      if (run.endedAt === null) return
      const at = clock.now()
      const last = found.series.tries.at(-1)!
      const isByHand = last.how === 'by_hand'
      const how = { failedAs: null, code: null, step: null, system: null, endedAt: run.endedAt }
      if (run.state === 'done') {
        await endTry(tx, id, series.number, how)
        await moveSeries(tx, id, { state: 'done', at })
        return
      }
      const { step } = found.failure
      const { code } = failure
      const as = run.state === 'canceled' ? 'canceled' : failure.as
      const outside = await this.outside(tx, series.runId)
      const setting = series.setting as unknown as SeriesSetting
      const next = isByHand && as !== 'canceled' && outside.unknown === 0 ? { state: 'over' as const, why: 'by_hand' as const } : whatNext({ setting, number: series.number, endedAt: run.endedAt, notAfter: series.notAfter, as, step, outside })
      if (next.state === 'runs') return
      await endTry(tx, id, series.number, { ...how, failedAs: as, code, step, system })
      if (next.state === 'waits') return await moveSeries(tx, id, { state: 'waits', nextAt: next.nextAt, at })
      await this.end(tx, series, next, at)
    }, 'series.after')
  }

  /** What stands in the way of a try is known now, or it was the last one. */
  private async end(tx: AreaTx, series: SeriesRow, { state, why }: { state: 'over' | 'asks' | 'stopped'; why: SeriesWhy }, at: Date): Promise<void> {
    await moveSeries(tx, series.id, { state, why, at })
    // whoever has repeated it by hand or canceled it knows of it
    if (state === 'stopped' || why === 'by_hand') return
    const [now] = await listSeries(tx, { ids: [series.id] })
    const outside = state === 'asks' ? await this.outside(tx, series.runId) : null
    await addTrouble(tx, { code: state === 'asks' ? TRIES_ASK : TRIES_OVER, about: aboutOf(series), message: wordsOfEnd(await this.nameOf(tx, series), now!, why, outside, (await getArea(tx))!.timeZone), at })
  }

  private async nameOf(tx: AreaTx, { triggerId, plannedAt, id, setting }: SeriesRow): Promise<SeriesName> {
    const [trigger] = await findTriggers(tx, { id: triggerId })
    const run = (await getRun(tx, id))!
    const title = trigger?.byArea?.title ?? trigger?.settings.title ?? setting.called
    return { title: typeof title === 'string' ? title : `${run.package}.${run.workflow}`, plannedAt, isSchedule: run.startedBy.kind === 'schedule' }
  }

  /** The connection that the step uses at which it failed. Null: it uses none by itself, or its release cannot be read. */
  private async systemOf(areaId: string, { step: key, workflow: name, releaseDigest }: FailedPlace): Promise<string | null> {
    if (key === null) return null
    const pkg = await this.options.releases.load(areaId, releaseDigest).catch(() => null)
    const id = placeOfKey(key)?.id
    const workflow = pkg && Object.hasOwn(pkg.workflows, name) ? pkg.workflows[name]! : null
    if (!workflow || id === undefined) return null
    let step: Step | null = null
    walkSteps(workflow, (one) => void (one.id === id && (step = one)))
    return step && connectionOf(pkg!, step)
  }

  private async outside(tx: AreaTx, runId: string): ReturnType<typeof countDoneOutside> {
    return countDoneOutside(tx, await listBelow(tx, await listSameWork(tx, runId)))
  }

  // --- The next try -------------------------------------------------------------------------------------------------------------------------

  /** `by`: a person does not want to wait. Null: its time has come. */
  private async begin(areaId: string, id: string, by: SeriesActor | null): Promise<SeriesChange> {
    const { store, clock, stops, repeats, log } = this.options
    const now = clock.now()
    const found = await store.inArea(areaId, async (tx) => {
      const [series] = await listSeries(tx, { ids: [id] })
      if (series?.state !== 'waits') return null
      const [run, start, [trigger]] = [(await getRun(tx, series.runId))!, await startOfRun(tx, series.runId), await findTriggers(tx, { id: series.triggerId })]
      return { series, run, isPaused: trigger?.pausedAt != null, hasStarter: await this.hasStarter(tx, run, start, now) }
    }, 'series.begin')
    if (!found) return { kind: 'not_waiting' }
    const { series, run, isPaused, hasStarter } = found
    const { workflow, releaseId } = run
    // whoever lifts the stop wants the try, when it is not too late then
    if ((by === null && isPaused) || coveringStop(await stops.open(areaId), { areaId, workflowId: workflow }, [{ runId: run.id, workflow, releaseId }])) {
      if (series.notAfter !== null && now > series.notAfter) return this.give(areaId, series, 'over', 'too_late')
      return { kind: 'held' }
    }
    if (by === null && series.notAfter !== null && now > series.notAfter) return this.give(areaId, series, 'over', 'too_late')
    if (!hasStarter) return this.give(areaId, series, 'over', 'starter_gone')
    const setting = series.setting as unknown as SeriesSetting
    const { step } = series.tries.at(-1)!
    let unsafe: 'unknown' | 'changed' | null = null
    /** `at`: the step with which it goes on. Null: it begins at the beginning. */
    const again = (at: string | null): Promise<TryResult> => repeats.again({
      areaId, runId: series.runId, step: at, number: series.number + 1, by,
      alsoWrite: async (tx, runId) => {
        const held = await holdSeries(tx, id)
        if (held?.state !== 'waits' || held.runId !== series.runId) return false
        // an answer came late since then: what was not done when it was looked at last is done now
        const outside = await this.outside(tx, series.runId)
        unsafe = outside.open > 0 ? 'unknown' : whyNotSafe({ begins: at === null && setting.begins === 'from_failed_step' ? 'unchanged' : setting.begins }, at, outside)
        if (unsafe) return false
        const number = held.number + 1
        // whoever asked to be called for the first run is called for each try
        for (const one of await listRunWebhooks(tx, [series.runId])) await addRunWebhook(tx, { ...one, runId })
        await addTry(tx, id, { number, runId, plannedAt: held.nextAt!, beganAt: now, how: by ? 'now' : 'clock', by: by && nameOf(by) })
        await moveSeries(tx, id, { state: 'runs', at: now, next: { number, runId } })
        if (by) await this.note(tx, 'tries.begun', by, { run: id, as: runId, number })
        return true
      },
    })
    let result = await again(setting.begins === 'from_failed_step' ? step : null)
    // it cannot go on from there: only a run that has changed nothing can begin at the beginning
    if (result.kind === 'refused' && NO_PLACE.has(result.reason)) result = await again(null)
    if (result.kind === 'started') {
      log.info('series.tried_again', { area: areaId, first: id, run: result.runId, number: series.number + 1, late_ms: Math.max(0, now.getTime() - series.nextAt!.getTime()) })
      return { kind: 'done', runId: result.runId }
    }
    if (result.kind === 'taken') {
      if (!unsafe) return { kind: 'not_waiting' }
      await this.give(areaId, series, 'asks', unsafe)
      return { kind: 'asks', why: unsafe }
    }
    // an operator has let the run itself go on, or a colleague repeats it at this moment
    if (result.reason === 'run_open') {
      await this.change(areaId, series, (tx) => moveSeries(tx, id, { state: 'runs', at: now }))
      return { kind: 'not_waiting' }
    }
    if (result.reason === 'repeat_open') return { kind: 'not_waiting' }
    // its time has come, and it begins as soon as the Runtime has room again
    if (result.reason === 'runtime_full') return { kind: 'refused', reason: result.reason, message: result.message }
    await this.give(areaId, series, 'over', WHY_REFUSED[result.reason] ?? 'release_gone')
    return { kind: 'refused', reason: result.reason, message: result.message }
  }

  /** A try has the rights of the first run: when the key was taken back or the person has left, it has none. */
  private async hasStarter(tx: AreaTx, { startedBy }: RunRow, start: Awaited<ReturnType<typeof startOfRun>>, now: Date): Promise<boolean> {
    const keyId = start?.accessKey ?? null
    if (keyId !== null) {
      const key = await getAccessKey(tx, keyId)
      if (!key || !ACTIVE_KEY(key, now)) return false
    }
    const personId = start?.forPerson ?? (startedBy.kind === 'person' ? startedBy.id : null)
    return personId === null || (await rolesOf(tx, personId)).length > 0
  }

  private async give(areaId: string, series: SeriesRow, state: 'over' | 'asks', why: SeriesWhy): Promise<SeriesChange> {
    await this.change(areaId, series, (tx, held) => this.end(tx, held, { state, why }, this.options.clock.now()))
    return { kind: 'not_waiting' }
  }

  /** Unless another program was faster. */
  private async change(areaId: string, { id, runId }: SeriesRow, act: (tx: AreaTx, held: SeriesRow) => Promise<void>): Promise<void> {
    await this.options.store.inArea(areaId, async (tx) => {
      const held = await holdSeries(tx, id)
      if (held?.state === 'waits' && held.runId === runId) await act(tx, held)
    }, 'series.change')
  }

  // --- Small parts --------------------------------------------------------------------------------------------------------------------------

  private async read(areaId: string, find: (tx: AreaTx) => Promise<SeriesToSee[]>): Promise<SeriesNow[]> {
    return this.options.store.inArea(areaId, async (tx) => {
      const found: SeriesNow[] = []
      for (const { setting, why, ...one } of await find(tx)) {
        const goesBy = setting as unknown as SeriesSetting
        found.push({
          ...one, setting: goesBy, why: why as SeriesWhy | null, then: one.nextAt === null ? [] : timesAfter(goesBy, { number: one.number + 1, nextAt: one.nextAt, notAfter: one.notAfter }), outside: one.state === 'asks' ? await this.outside(tx, one.runId) : null,
        })
      }
      return found
    }, 'series.read')
  }

  private async note(tx: AreaTx, type: string, actor: AreaActor, details: JsonObject): Promise<void> {
    await addAreaEvent(tx, this.options.clock, { type, v: 1, actor, details })
  }
}

/** The run is there, and the step from which it should go on cannot be found or be the first one, or what the steps before it have found left the record (`../record/leaving.ts`). */
const NO_PLACE: ReadonlySet<RepeatRefusal> = new Set(['no_such_step', 'begins_unknown', 'done_anew', 'results_left'])
const WHY_REFUSED: Partial<Record<RepeatRefusal, SeriesWhy>> = {
  release_retired: 'release_gone', release_revoked: 'release_gone', release_unusable: 'release_gone', release_changed: 'release_gone', data_deleted: 'input_gone', input_wrong: 'input_gone', content_refused: 'input_gone', budget_over: 'budget_over',
}

/** The system of a step that reads or acts by itself. */
function connectionOf(pkg: AgentPackage, step: Step): string | null {
  const call = step.kind === 'read' ? pkg.reads[step.read] : step.kind === 'action' ? pkg.actions[step.action] : step.kind === 'code' ? step : undefined
  return call?.connection ?? null
}
