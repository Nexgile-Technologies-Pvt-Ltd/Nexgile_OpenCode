/**
 * Lets starts begin: it gives each run to the engine, and lets those in that wait in line.
 *
 * `give` is the short way, for a run whose rows were written a moment ago. The rounds find everything else: a start whose process stopped
 * after the answer, one that another program took, lines that move because a run is over or an hour has passed, the messages of a conversation
 * that wait for the answer to an earlier one, and schedules. The engine takes a run
 * once, however often it hears of it, so several programs can do this at the same time.
 */
import type { BudgetDesk } from '../budgets/index.ts'
import { ByTurns, pause } from '../clock/index.ts'
import type { Clock, DurableEngine, Json, JsonObject } from '../contracts/index.ts'
import type { ContentNote } from '../content-checks/note.ts'
import { nameOfError } from '../error-name.ts'
import { PROGRAM, type RunStart } from '../interpreter/index.ts'
import { areasWithStarts, getRun, letStartsIn, letTurnsIn, listLines, listStartsToGive, listTriggers, markStartsGiven, startsForPlaces, type StartToGive, type Store, StoreError } from '../store/index.ts'
import type { RunPlaces } from './places.ts'
import { limitOf } from './rows.ts'
import { runStart } from './starts.ts'

const PAUSE_MS = 1_000
/** While starts wait in line: a run that is over makes room for the next one. */
const PAUSE_WITH_LINE_MS = 200
/** A run that was let in this long ago and is not with the engine yet: whoever took it does not do it any more. */
const LEFT_BEHIND_MS = 5_000
const PAGE = 100
/** Runs that are given to the engine at the same time. Each needs a connection. */
const AT_ONCE = 8
/** So many are given at the same time at the most, with those who have so few runs at work that they do not wait for the others. */
const MOST_AT_WORK = 50
/** Runs that wait in memory for the engine. What comes above it waits in the database, for the next round... */
const MOST_READY = 200
/** ...but of each workflow so many always find room: a thousand starts of one do not send a single one of another to the database. */
const MOST_BESIDE = 10
/** Whoever sends a start waits for its answer, and nobody waits for the first step. With more open answers than this, runs begin later... */
const MOST_ANSWERS = 4
/** ...but never by more than this, so that runs go on under any load. */
const LONGEST_REST_MS = 1_000
const NO_LIMIT = { atOnce: null, perHour: null } as const
/** So many runs of each workflow always have room in the memory, however many others are in it. */
const FEW_OF_ONE = 20
/** A look behind hundreds of runs for which there is no room goes through all of them. It takes at most this part of the time. */
const REST_AFTER_LOOK = 20
/** The runs of one workflow in one area share their turns. */
const whomOf = (areaId: string, workflow: string): string => `${areaId}/${workflow}`

/** The memory of this program, as its engine counts it. */
export interface RunRoom {
  /** So many runs may still begin. */
  readonly freeRoom: number
  /** So many are in it for this one. */
  runsFor(whom: string): number
}

export interface StartKeeperOptions {
  store: Store
  engine: Pick<DurableEngine, 'start' | 'cancel'>
  clock: Clock
  /** Ends a run that can never begin. */
  cancel(run: { areaId: string; runId: string; parentRunId: string | null; reason: string }): Promise<boolean>
  /** Every run that begins here counts as a test: a Runtime in development. Its agents do not wait for hours for a model that is away. */
  isTest?: boolean
  log: { warn(event: string, details: Record<string, string | number | null>): void }
  /** Starts what the schedules of an area have for now. */
  startSchedules(areaId: string): Promise<void>
  /** Tries runs again that failed, as their starts say (STP-5). Left out: none is. */
  tryAgain?(areaId: string): Promise<void>
  /** The budgets of the areas (ORG-2). Left out: no area has one. */
  budgets?: Pick<BudgetDesk, 'isOn' | 'letIn'>
  /** The places of the whole Runtime, over all areas. Left out: it works on as many runs at a time as there are. */
  places?: RunPlaces | undefined
  /** Without room in the memory, a run waits in the database. Left out: there is always some. */
  room?: RunRoom
  /** How many starts are asked for at this moment and have no answer yet. */
  openAnswers?(): number
  pauseMs?: number
}

export interface StartRound {
  letIn: number
  given: number
  /** Starts that still wait in line. */
  waiting: number
}

export class StartKeeper {
  private woken = new AbortController()
  private isWoken = false
  private readonly ready = new ByTurns<RunStart>()
  /** The runs of `ready`, and those that are being given: a round leaves them alone. */
  private readonly mine = new Set<string>()
  private readonly atWork = new Set<Promise<void>>()
  /** So many of `atWork` take one after the other from `ready`. */
  private givers = 0
  /** How many of each workflow are on their way to the engine beside them. */
  private readonly few = new Map<string, number>()
  /** Somewhere are more runs that nobody gave than the last round has given. */
  private hasMore = false

  /** In each area, the workflows of which something had to stay in the database. What comes after it goes there too until all of it has begun, so that nothing is overtaken for ever. */
  private readonly behind = new Map<string, Set<string>>()
  /** By the counter of the machine: this is about the load of the database. */
  private nextLookBehindAt = 0

  constructor(private readonly options: StartKeeperOptions) {}

  /** Works until `signal` is aborted. A round that fails is logged, and the next one begins after the pause. */
  async run(signal: AbortSignal): Promise<void> {
    const { clock, log, pauseMs = PAUSE_MS } = this.options
    while (!signal.aborted) {
      this.woken = new AbortController()
      this.isWoken = false
      let waiting = 0
      try {
        waiting = (await this.round(signal)).waiting
      } catch (error) {
        log.warn('starts.round_failed', { error: nameOfError(error) })
      }
      if (this.isWoken || this.hasMore) continue
      await pause(clock, waiting > 0 ? Math.min(PAUSE_WITH_LINE_MS, pauseMs) : pauseMs, AbortSignal.any([signal, this.woken.signal])).catch(() => {})
    }
  }

  /** Something waits in line: the next round begins now. */
  wake(): void {
    this.isWoken = true
    this.woken.abort()
  }

  /** Gives a run to the engine as soon as there is a place. Its rows are written, so nothing is lost when this fails. */
  give(start: RunStart): void {
    const { runId, areaId } = start.scope
    const whom = whomOf(areaId, start.workflow)
    const isFull = this.ready.length >= MOST_READY && this.ready.lengthOf(whom) >= MOST_BESIDE
    if (isFull || !this.hasRoomFor(areaId, start.workflow) || this.behind.get(areaId)?.has(start.workflow)) {
      if (!this.needsPlace(areaId)) this.isLeft(areaId, start.workflow)
      return
    }
    // without a place it waits in the database, behind those that came before it
    if (this.needsPlace(areaId) && !(this.options.places!.waiting === 0 && this.options.places!.take(runId))) return this.wake()
    this.mine.add(runId)
    // one of the few of its workflow does not wait until hundreds of others have their answers
    const few = this.few.get(whom) ?? 0
    if (this.options.room && this.atWork.size < MOST_AT_WORK && this.ready.lengthOf(whom) === 0 && this.options.room.runsFor(whom) + few < MOST_BESIDE) {
      this.few.set(whom, few + 1)
      const work = this.giveOne(start).then(() => {
        this.mine.delete(runId)
        const left = this.few.get(whom)! - 1
        if (left > 0) this.few.set(whom, left)
        else this.few.delete(whom)
        this.atWork.delete(work)
      })
      this.atWork.add(work)
      return
    }
    this.ready.push(whom, start)
    while (this.givers < AT_ONCE && this.ready.length > 0) {
      this.givers++
      const work = this.giveAll().finally(() => {
        this.givers--
        this.atWork.delete(work)
      })
      this.atWork.add(work)
    }
  }

  /** Until every run that `give` got is with the engine, or could not be given. */
  async idle(): Promise<void> {
    while (this.atWork.size > 0) await Promise.all(this.atWork)
  }

  async round(signal?: AbortSignal): Promise<StartRound> {
    const { store, clock, log } = this.options
    const done: StartRound = { letIn: 0, given: 0, waiting: 0 }
    this.hasMore = false
    for (const areaId of await store.asAdministrator((tx) => areasWithStarts(tx, clock.now()), 'starts.areas')) {
      if (signal?.aborted) return done
      // What goes wrong in one area does not stop the others
      try {
        await this.options.startSchedules(areaId)
        await this.options.tryAgain?.(areaId)
        const { letIn, waiting } = await this.moveLines(areaId)
        done.letIn += letIn.length
        done.waiting += waiting
        if (this.needsPlace(areaId)) continue
        if (letIn.length > 0) done.given += await this.giveRows(areaId, await store.inArea(areaId, (tx) => listStartsToGive(tx, { runIds: letIn }), 'starts.to_give'), signal)
        done.given += await this.giveLeftBehind(areaId, signal)
      } catch (error) {
        log.warn('starts.area_failed', { area: areaId, error: nameOfError(error) })
      }
    }
    if (this.options.places) {
      const { given, waiting } = await this.givePlaces(this.options.places, signal)
      done.given += given
      done.waiting += waiting
    }
    return done
  }

  // --- The places of the whole Runtime ----------------------------------------------------------------------------------------------------

  private needsPlace(areaId: string): boolean {
    return this.options.places !== undefined && !this.options.places.needsNone(areaId)
  }

  /** Those that may begin, as many as there are places. */
  private async givePlaces(places: RunPlaces, signal?: AbortSignal): Promise<{ given: number; waiting: number }> {
    const { store, clock } = this.options
    const free = Math.min(await places.free(), this.options.room?.freeRoom ?? Number.POSITIVE_INFINITY)
    // those that `give` got a moment ago have their place, and are on their way
    const { next, over, waiting } = await store.asAdministrator((tx) => startsForPlaces(tx, { free: free + this.mine.size, without: places.without, most: PAGE, now: clock.now() }), 'starts.places')
    const mine = next.filter(({ runId }) => this.mine.has(runId)).length
    const taken = next.filter(({ runId }) => !this.mine.has(runId) && places.take(runId))
    places.waiting = Math.max(0, waiting - mine - taken.length)
    const all = [...over.filter(({ runId }) => !this.mine.has(runId)), ...taken]
    let given = 0
    for (const areaId of new Set(all.map((one) => one.areaId))) {
      const runIds = all.filter((one) => one.areaId === areaId).map(({ runId }) => runId)
      given += await this.giveRows(areaId, await store.inArea(areaId, (tx) => listStartsToGive(tx, { runIds }), 'starts.to_give'), signal)
    }
    return { given, waiting: places.waiting }
  }

  // --- The line ---------------------------------------------------------------------------------------------------------------------------

  private async moveLines(areaId: string): Promise<{ letIn: string[]; waiting: number }> {
    const { store, clock, budgets } = this.options
    if (budgets?.isOn(areaId)) {
      // as below: a trigger that is gone limits nothing
      const limits = new Map((await store.inArea(areaId, (tx) => listTriggers(tx), 'starts.triggers')).map((row) => [row.id, limitOf(row)]))
      const moved = await budgets.letIn(areaId, { limitsOf: (id) => limits.get(id) ?? NO_LIMIT, most: PAGE })
      if (moved) return moved
    }
    const lines = await store.inArea(areaId, listLines, 'starts.lines')
    const turns = await store.inArea(areaId, (tx) => letTurnsIn(tx, { most: PAGE, now: clock.now() }), 'starts.turns')
    if (lines.length === 0) return turns
    const rows = new Map((await store.inArea(areaId, (tx) => listTriggers(tx), 'starts.triggers')).map((row) => [row.id, row]))
    const letIn = [...turns.letIn]
    let { waiting } = turns
    for (const line of lines) {
      // A trigger that the active release has no more limits nothing: what waits for it was accepted, and goes on
      const row = rows.get(line.triggerId)
      const limits = row ? limitOf(row) : NO_LIMIT
      const now = await store.inArea(areaId, (tx) => letStartsIn(tx, line.triggerId, { ...limits, most: PAGE, now: clock.now() }), 'starts.let_in')
      letIn.push(...now)
      waiting += Math.max(0, line.waiting - now.length)
    }
    return { letIn, waiting }
  }

  // --- To the engine ----------------------------------------------------------------------------------------------------------------------

  private hasRoomFor(areaId: string, workflow: string): boolean {
    const { room } = this.options
    if (!room || room.freeRoom > this.mine.size) return true
    const whom = whomOf(areaId, workflow)
    return room.runsFor(whom) + this.ready.lengthOf(whom) < FEW_OF_ONE
  }

  /** Something of it stays in the database. */
  private isLeft(areaId: string, workflow: string): void {
    const workflows = this.behind.get(areaId)
    if (workflows) workflows.add(workflow)
    else this.behind.set(areaId, new Set([workflow]))
  }

  /** What whoever took it did not give to the engine, because its process stopped, the database was away or too many came at once. A page of each area, and then the next round begins at once. */
  private async giveLeftBehind(areaId: string, signal?: AbortSignal): Promise<number> {
    const { store, clock } = this.options
    const behind = this.behind.get(areaId) ?? []
    // What this program has left there goes on at once. Anything else may be on its way at another one
    const before = new Date(clock.now().getTime() - (this.behind.has(areaId) ? 0 : LEFT_BEHIND_MS))
    const list = (without: string[]) => store.inArea(areaId, (tx) => listStartsToGive(tx, { before, limit: PAGE, without }), 'starts.to_give')
    const give = (rows: readonly StartToGive[]) => this.giveRows(areaId, rows.filter(({ runId }) => !this.mine.has(runId)), signal)
    const found = await list([])
    const given = await give(found)
    const full = [...new Set([...behind, ...found.map(({ workflow }) => workflow)])].filter((workflow) => !this.hasRoomFor(areaId, workflow))
    if (found.length < PAGE) {
      if (full.length === 0) this.behind.delete(areaId)
      return given
    }
    if (full.length === 0) {
      if (given > 0) this.hasMore = true
      return given
    }
    // Somebody else may stand behind hundreds for which there is no room
    if (performance.now() < this.nextLookBehindAt) return given
    const from = performance.now()
    const others = await list(full)
    const now = performance.now()
    this.nextLookBehindAt = now + REST_AFTER_LOOK * (now - from)
    return given + (await give(others))
  }

  private async giveRows(areaId: string, rows: readonly StartToGive[], signal?: AbortSignal): Promise<number> {
    let given = 0
    for (let at = 0; at < rows.length && !signal?.aborted; at += AT_ONCE) {
      given += (await Promise.all(rows.slice(at, at + AT_ONCE).map((row) => this.giveRow(areaId, row)))).filter(Boolean).length
    }
    return given
  }

  private async giveRow(areaId: string, { input, content, ...start }: StartToGive): Promise<boolean> {
    const { store, clock, cancel, log } = this.options
    const { runId } = start
    if (!this.needsPlace(areaId) && !this.hasRoomFor(areaId, start.workflow)) {
      this.isLeft(areaId, start.workflow)
      return false
    }
    try {
      const value = (await store.load(areaId, input)) as JsonObject
      await this.answersFirst()
      return await this.giveOne(runStart({ areaId, ...start, input: value, content: content as unknown as ContentNote | null }))
    } catch (error) {
      this.options.places?.giveBack(runId)
      log.warn('starts.run_not_given', { area: areaId, run: runId, error: nameOfError(error) })
      if (!(error instanceof StoreError && error.code === 'value_lost')) return false
      await cancel({ areaId, runId, parentRunId: null, reason: 'Its input is not in the object store any more.' })
      await store.inArea(areaId, (tx) => markStartsGiven(tx, [runId], clock.now()), 'starts.given')
      return true
    }
  }

  private async giveAll(): Promise<void> {
    for (let start = this.ready.shift(); start; start = this.ready.shift()) {
      await this.answersFirst()
      await this.giveOne(start)
      this.mine.delete(start.scope.runId)
    }
  }

  private async answersFirst(): Promise<void> {
    const { openAnswers = () => 0 } = this.options
    // By the clock of the machine: this is about its load, and not about the time of the runs
    for (const end = performance.now() + LONGEST_REST_MS; openAnswers() > MOST_ANSWERS && performance.now() < end; ) await new Promise((resolve) => setTimeout(resolve, 10))
  }

  private async giveOne(start: RunStart): Promise<boolean> {
    const { store, engine, clock, log, isTest = false, places } = this.options
    const { areaId, runId } = start.scope
    try {
      await engine.start({ runId, program: PROGRAM, input: { ...start, ...(!isTest && { waitsForModels: true }) } as unknown as Json, forWhom: whomOf(areaId, start.workflow) })
      const row = await store.inArea(areaId, async (tx) => {
        await markStartsGiven(tx, [runId], clock.now())
        return getRun(tx, runId)
      }, 'starts.given')
      // Somebody canceled it while the engine did not know it yet
      if (row?.state === 'canceled') await engine.cancel(runId, 'The run was canceled before it began.')
      places?.hasBegun(runId)
      return true
    } catch (error) {
      places?.giveBack(runId)
      log.warn('starts.run_not_given', { area: areaId, run: runId, error: nameOfError(error) })
      return false
    }
  }
}
