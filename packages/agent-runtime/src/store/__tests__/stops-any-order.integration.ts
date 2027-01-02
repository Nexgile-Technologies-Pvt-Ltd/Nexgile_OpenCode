/**
 * The stops, the runs that they cover and the runs that wait at them, in any order, against a plain list in memory that says what each question
 * of the store has to answer. Two areas with runs of the same workflows live side by side, and a stop of the whole Runtime comes and goes.
 *
 * Each story has a number. To repeat one: `ANY_ORDER=17 bun run test:platform store/__tests__/stops-any-order`; to try more: `ANY_ORDER=1000-2000`.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { type Random, randomFrom } from '../../testing/random.ts'
import {
  addRun, addRuntimeStop, addStop, areasWithStops, type AreaTx, countStoppedRuns, deleteStoppedRuns, endRuntimeStop, endStop, getStop, getStoppedRun, listCoveredRuns, listEndedStopsOfRelease, listIdleStops,
  listOpenStops, listRunsAround, listUntoldRuns, markToldRun, moveRun, type NewStop, putArea, putStoppedRun, remindRuntimeStop, remindStop, setReleaseState, type StoppedPlace, type StopRow, takeCase,
} from '../index.ts'
import { addTestRelease, createTestStore, type TestStore } from '../testing/index.ts'

const [FIRST, LAST = FIRST] = (process.env.ANY_ORDER ?? '').split('-').filter(Boolean).map(Number)
const SEEDS = FIRST === undefined ? Array.from({ length: 25 }, (_, at) => at + 1) : Array.from({ length: LAST! - FIRST + 1 }, (_, at) => FIRST + at)
const MOVES = 60

interface Run {
  id: string
  area: string
  parent: Run | null
  workflow: string
  createdAt: Date
  releaseId: string
  isOver: boolean
}
interface Wait {
  run: Run
  step: string
  stopId: string
  isTold: boolean
}
type KnownStop = Pick<StopRow, 'id' | 'covers' | 'target' | 'form' | 'setAt' | 'remindedAt' | 'endedAt'> & { area: string | null }

const WORKFLOWS = ['refund', 'collect', 'month-end']
/** Two are parts of `a`, and one only begins with the same letter. */
const STEPS = ['a', 'a/0', 'a/0/b', 'ab', 'b']
/** What is stopped and is no run, workflow or release: only the runs that wait there are known. */
const OTHERS = ['agent', 'tool', 'connection', 'model'] as const

let t: TestStore
const seen: Record<string, number> = {}
const count = (what: string, times = 1) => (seen[what] = (seen[what] ?? 0) + times)
beforeAll(async () => {
  t = await createTestStore({ connections: 2 })
})
afterAll(() => t?.drop())

const byTimeAndId = (one: KnownStop, other: KnownStop) => one.setAt.getTime() - other.setAt.getTime() || (one.id < other.id ? -1 : 1)
const placeOf = ({ run, step, stopId }: Wait): StoppedPlace => ({ runId: run.id, step, stopId })
const inWords = ({ runId, step, stopId }: StoppedPlace) => `${runId} ${step} ${stopId}`

class Story {
  readonly areas: [string, string]
  readonly runs: Run[] = []
  readonly stops: KnownStop[] = []
  waits: Wait[] = []
  private readonly releases: Array<{ id: string; area: string; isRevoked: boolean }> = []
  private readonly random: Random
  private now = new Date('2026-12-05T09:00:00.000Z').getTime()

  constructor(readonly seed: number) {
    this.random = randomFrom(seed)
    this.areas = [`one-${seed}`, `two-${seed}`]
  }

  /** Two things often happen in the same millisecond. */
  private at(): Date {
    if (this.random.below(3) > 0) this.now += 1_000
    return new Date(this.now)
  }

  private inArea<T>(area: string, work: (tx: AreaTx) => Promise<T>): Promise<T> {
    return t.store.inArea(area, work)
  }

  async begin(): Promise<void> {
    await t.store.asAdministrator(async tx => {
      for (const id of this.areas) await putArea(tx, { id, name: id, timeZone: 'Europe/Berlin', at: new Date(this.now) })
    })
    for (const area of this.areas) for (const version of ['1.0.0', '2.0.0']) this.releases.push({ id: await addTestRelease(t.store, area, version), area, isRevoked: false })
    for (let made = 0; made < 6; made++) await this.startRun()
  }

  async move(): Promise<void> {
    const { random } = this
    const one = random.below(100)
    if (one < 14) await this.startRun()
    else if (one < 24) await this.endRun()
    else if (one < 46) await this.setStop()
    else if (one < 60) await this.liftStop()
    else if (one < 78) await this.wait()
    else if (one < 84) await this.goOn()
    else if (one < 90) await this.tell()
    else if (one < 95) await this.remind()
    else await this.moveRelease()
  }

  private async startRun(): Promise<void> {
    const { random } = this
    const area = random.pick(this.areas)
    const open = this.runs.filter(run => run.area === area && !run.isOver)
    const parent = open.length > 0 && random.below(3) > 0 ? random.pick(open) : null
    const at = this.at()
    const run: Run = { id: Bun.randomUUIDv7(), area, parent, workflow: random.pick(WORKFLOWS), createdAt: at, releaseId: random.pick(this.releases.filter(release => release.area === area)).id, isOver: false }
    await this.inArea(area, async tx => {
      const { caseId } = await takeCase(tx, { package: 'refunds', workflow: run.workflow, key: run.id, caseId: Bun.randomUUIDv7(), runId: run.id, until: new Date(at.getTime() + 1_000), at })
      await addRun(tx, { id: run.id, caseId, releaseId: run.releaseId, package: 'refunds', workflow: run.workflow, state: 'running', startedBy: { kind: 'person', id: 'mia' }, input: { inline: {} }, at, ...(parent && { parentRunId: parent.id }) })
    })
    this.runs.push(run)
  }

  /** Only this one: that its inner runs end with it, and that it waits nowhere any more, is said by others. */
  private async endRun(): Promise<void> {
    const open = this.runs.filter(run => !run.isOver)
    if (open.length === 0) return
    const run = this.random.pick(open)
    await this.inArea(run.area, tx => moveRun(tx, run.id, { from: ['running'], to: this.random.pick(['done', 'failed', 'canceled', 'overdue']), at: this.at() }))
    run.isOver = true
  }

  private async setStop(): Promise<void> {
    const { random } = this
    const area = random.pick(this.areas)
    const id = `stop-${this.seed}-${random.below(1_000_000)}-${this.stops.length}`
    const setAt = this.at()
    const rest = { id, form: 'pause' as KnownStop['form'], reason: 'Odd amounts.', by: 'otto', at: setAt }
    const covers = random.pick(['run', 'run', 'workflow', 'release', 'release', 'other', 'area', 'runtime'] as const)
    if (covers !== 'release' && covers !== 'other' && random.below(2) === 0) rest.form = 'end'
    if (covers === 'runtime') {
      await t.store.asAdministrator(tx => addRuntimeStop(tx, rest))
      this.stops.push({ id, area: null, covers, target: '', form: rest.form, setAt, remindedAt: null, endedAt: null })
      return
    }
    const what: { covers: 'area' } | { covers: Exclude<NewStop['covers'], 'area'>; target: string } =
      covers === 'area' ? { covers }
      : covers === 'run' ? { covers, target: random.pick(this.runs).id }
      : covers === 'workflow' ? { covers, target: random.pick(WORKFLOWS) }
      : covers === 'release' ? { covers, target: random.below(6) === 0 ? 'deleted' : random.pick(this.releases).id }
      : { covers: random.pick(OTHERS), target: 'refund' }
    await this.inArea(area, tx => addStop(tx, { ...rest, ...what }))
    this.stops.push({ id, area, covers: what.covers, target: 'target' in what ? what.target : '', form: rest.form, setAt, remindedAt: null, endedAt: null })
  }

  /** Now and then one that is over already, or one of the other area: nothing happens then. */
  private async liftStop(): Promise<void> {
    if (this.stops.length === 0) return
    const stop = this.random.pick(this.stops)
    const end = { by: 'mia', reason: 'Repaired.', at: this.at() }
    const area = this.random.pick(this.areas)
    const isLifted = stop.area === null ? await t.store.asAdministrator(tx => endRuntimeStop(tx, stop.id, end)) : await this.inArea(area, tx => endStop(tx, stop.id, end))
    const canBe = stop.endedAt === null && (stop.area === null || stop.area === area)
    expect(isLifted).toBe(canBe)
    if (canBe) stop.endedAt = end.at
  }

  private async remind(): Promise<void> {
    if (this.stops.length === 0) return
    const stop = this.random.pick(this.stops)
    const at = this.at()
    const area = this.random.pick(this.areas)
    const isReminded = stop.area === null ? await t.store.asAdministrator(tx => remindRuntimeStop(tx, stop.id, at)) : await this.inArea(area, tx => remindStop(tx, stop.id, at))
    const canBe = stop.endedAt === null && stop.remindedAt === null && (stop.area === null || stop.area === area)
    expect(isReminded).toBe(canBe)
    if (canBe) stop.remindedAt = at
  }

  private async wait(): Promise<void> {
    // often one that waits already, so that a run waits at one stop in several places
    const run = this.waits.length > 0 && this.random.below(2) === 0 ? this.random.pick(this.waits).run : this.random.pick(this.runs)
    const known = this.stops.filter(stop => stop.area === null || stop.area === run.area)
    if (known.length === 0) return
    const [step, { id: stopId }] = [this.random.pick(STEPS), this.random.pick(known.slice(-3))]
    await this.inArea(run.area, tx => putStoppedRun(tx, { runId: run.id, step, stopId, at: this.at() }))
    const before = this.waits.find(wait => wait.run === run && wait.step === step)
    if (!before) this.waits.push({ run, step, stopId, isTold: false })
    // The same stop once more: a run that has heard that it is over is not told again
    else if (before.stopId !== stopId) Object.assign(before, { stopId, isTold: false })
  }

  private async goOn(): Promise<void> {
    if (this.waits.length === 0) return
    const { run } = this.random.pick(this.waits)
    const step = this.random.below(4) === 0 ? undefined : this.random.pick(STEPS)
    await this.inArea(run.area, tx => deleteStoppedRuns(tx, run.id, step))
    const before = this.waits.length
    this.waits = this.waits.filter(wait => wait.run !== run || !(step === undefined || wait.step === step || wait.step.startsWith(`${step}/`)))
    count('went on', before - this.waits.length)
  }

  /** The run may wait at another stop by now than at the one whose end it was told. */
  private async tell(): Promise<void> {
    if (this.waits.length === 0) return
    const wait = this.random.pick(this.waits)
    const stopId = this.random.below(3) === 0 && this.stops.length > 0 ? this.random.pick(this.stops).id : wait.stopId
    await this.inArea(wait.run.area, tx => markToldRun(tx, { ...placeOf(wait), stopId }, this.at()))
    if (stopId === wait.stopId) wait.isTold = true
  }

  private async moveRelease(): Promise<void> {
    const release = this.random.pick(this.releases)
    const state = this.random.pick(['installed', 'retired', 'revoked', 'revoked'] as const)
    await this.inArea(release.area, tx => setReleaseState(tx, release.id, state, null))
    release.isRevoked = state === 'revoked'
  }

  // --- What has to be answered ------------------------------------------------------------------------------------------------------------

  private stopOf(wait: Wait): KnownStop {
    return this.stops.find(({ id }) => id === wait.stopId)!
  }

  /** Whether the stop names this run, its workflow, its release or everything. Of the others only the run itself knows whether it comes there. */
  private names({ covers, target }: KnownStop, run: Run): boolean {
    if (covers === 'run') return run.id === target
    if (covers === 'workflow') return run.workflow === target
    if (covers === 'release') return run.releaseId === target
    return covers === 'area' || covers === 'runtime'
  }

  private covered(area: string, stop: KnownStop): Array<{ runId: string; parentRunId: string | null }> {
    const isHit = (run: Run) => !run.isOver && ((OTHERS as readonly string[]).includes(stop.covers) ? this.waits.some(wait => wait.run === run && wait.stopId === stop.id) : this.names(stop, run))
    // An inner run ends with the one around it. A stop of one run has only that one, and at an agent each has come by itself.
    const endsWithOuter = (run: Run) => ['workflow', 'release', 'area', 'runtime'].includes(stop.covers) && run.parent !== null && isHit(run.parent)
    return this.runs.filter(run => run.area === area && isHit(run) && !endsWithOuter(run)).map(run => ({ runId: run.id, parentRunId: run.parent?.id ?? null })).sort((one, other) => (one.runId < other.runId ? -1 : 1))
  }

  private isIdle(area: string, { covers, target }: KnownStop): boolean {
    const runs = this.runs.filter(run => run.area === area)
    if (covers === 'run') return runs.some(({ id, isOver }) => id === target && isOver)
    return covers === 'release' && !this.releases.some(release => release.area === area && release.id === target && !release.isRevoked) && !runs.some(({ releaseId, isOver }) => releaseId === target && !isOver)
  }

  /** Every page, and nothing twice. */
  private async pages<T>(ask: (after: T | undefined, limit: number) => Promise<T[]>): Promise<T[]> {
    const limit = 1 + this.random.below(3)
    const all: T[] = []
    for (let page: T[]; (page = await ask(all.at(-1), limit)).length > 0 && all.length < 1_000; ) {
      expect(page.length).toBeLessThanOrEqual(limit)
      all.push(...page)
    }
    return all
  }

  async check(): Promise<void> {
    const { random } = this
    for (const area of this.areas) {
      await this.inArea(area, async tx => {
        const mine = this.stops.filter(stop => stop.area === area || stop.area === null).sort(byTimeAndId)
        const open = mine.filter(({ endedAt }) => endedAt === null)
        expect((await listOpenStops(tx)).map(({ id, form, remindedAt }) => ({ id, form, remindedAt }))).toEqual(open.map(({ id, form, remindedAt }) => ({ id, form, remindedAt })))

        const idle = mine.filter(stop => stop.area === area && stop.endedAt === null && this.isIdle(area, stop))
        expect(await listIdleStops(tx)).toEqual(idle.map(({ id, covers, target }) => ({ id, covers, target })))
        count('nothing left to stop', idle.length)

        const untold = this.waits.filter(wait => wait.run.area === area && !wait.isTold && this.stopOf(wait).endedAt !== null).map(placeOf)
        expect((await this.pages<StoppedPlace>((after, limit) => listUntoldRuns(tx, { ...(after && { after }), limit }))).map(inWords).sort()).toEqual(untold.map(inWords).sort())
        count('has to hear that a stop is over', untold.length)

        if (this.stops.length > 0) {
          const any = random.pick(this.stops)
          const found = await getStop(tx, any.id)
          expect(found && { ...found, setAt: found.setAt.getTime() }).toEqual(mine.includes(any) ? expect.objectContaining({ id: any.id, covers: any.covers, target: any.target, setAt: any.setAt.getTime(), endedAt: any.endedAt, endReason: any.endedAt && 'Repaired.' }) : null)
        }
        if (mine.length > 0) {
          const stop = random.pick(mine)
          const covered = this.covered(area, stop)
          expect(await this.pages<{ runId: string; parentRunId: string | null }>((after, limit) => listCoveredRuns(tx, stop, { ...(after && { after: after.runId }), limit }))).toEqual(covered)
          const isCounted = !(OTHERS as readonly string[]).includes(stop.covers)
          count(`${isCounted ? stop.covers : 'something else'} covers`, covered.length)
          expect(await countStoppedRuns(tx, stop)).toEqual({
            open: isCounted ? this.runs.filter(run => run.area === area && !run.isOver && this.names(stop, run)).length : null,
            waiting: new Set(this.waits.filter(wait => wait.run.area === area && wait.stopId === stop.id).map(({ run }) => run)).size,
          })
        }
        const release = random.pick(this.releases)
        const since = random.pick([new Date(0), ...mine.map(({ setAt }) => setAt)])
        const over = this.stops.filter(stop => stop.area === area && stop.covers === 'release' && stop.target === release.id && stop.endedAt !== null && stop.setAt >= since)
        expect((await listEndedStopsOfRelease(tx, release.id, since)).map(({ id }) => id)).toEqual(over.sort((one, other) => other.endedAt!.getTime() - one.endedAt!.getTime() || (one.id < other.id ? 1 : -1)).map(({ id }) => id))
        count('was held by a stop that is over', over.length)

        const run = random.pick(this.runs)
        const around: Run[] = []
        for (let next: Run | null = run.area === area ? run : null; next; next = next.parent) around.push(next)
        expect(await listRunsAround(tx, run.id)).toEqual(around.map(({ id, workflow, releaseId, createdAt }) => ({ runId: id, workflow, releaseId, askedBy: [], createdAt })))
        const step = random.pick(STEPS)
        expect(await getStoppedRun(tx, run.id, step)).toBe(this.waits.find(wait => wait.run === run && run.area === area && wait.step === step)?.stopId ?? null)
      })
    }
    const remindBefore = random.pick([new Date(0), new Date(this.now), ...this.stops.map(({ setAt }) => setAt)])
    const hasWork = (area: string) =>
      this.stops.some(stop => (stop.area === area || stop.area === null) && stop.endedAt === null && (stop.form === 'end' || stop.covers === 'run' || stop.covers === 'release' || (stop.remindedAt === null && stop.setAt <= remindBefore)))
      || this.waits.some(wait => wait.run.area === area && !wait.isTold && this.stopOf(wait).endedAt !== null)
    const busy = await t.store.asAdministrator(tx => areasWithStops(tx, remindBefore, new Date(this.now)))
    expect(busy.filter(area => this.areas.includes(area))).toEqual(this.areas.filter(hasWork))
    count('area without work', this.areas.filter(area => !hasWork(area)).length)
  }

  /** What holds for the whole Runtime would hold in the next story too. */
  async end(): Promise<void> {
    await t.store.asAdministrator(async tx => {
      for (const { id, area, endedAt } of this.stops) if (area === null && endedAt === null) await endRuntimeStop(tx, id, { by: 'mia', reason: 'The story is over.', at: new Date(this.now) })
    })
  }
}

test('every question about stops and the runs at them is answered as a plain list answers it', async () => {
  for (const seed of SEEDS) {
    const story = new Story(seed)
    await story.begin()
    for (let move = 0; move < MOVES; move++) {
      try {
        await story.move()
        await story.check()
      } catch (error) {
        throw new Error(`Story ${seed}, move ${move}: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
      }
    }
    await story.end()
  }
  if (FIRST !== undefined) return console.log(seen)
  // Or the stories say nothing
  const worth = ['run covers', 'something else covers', 'workflow covers', 'release covers', 'area covers', 'runtime covers', 'nothing left to stop', 'has to hear that a stop is over', 'was held by a stop that is over', 'went on', 'area without work']
  expect(worth.filter(what => (seen[what] ?? 0) < 20)).toEqual([])
}, FIRST === undefined ? 120_000 : 3 * 3_600_000)
