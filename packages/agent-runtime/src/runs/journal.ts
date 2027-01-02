/**
 * Writes how a run goes: its row, the rows of its steps and the events of its record, each time in one transaction, so that a page never
 * shows something else than the record says.
 *
 * Each function holds the row of the run first. So what is written about one run is written one after the other, and nothing is written once
 * the run is over. A step that is done again after a stop of the process writes nothing new: what is there counts.
 */
import { tellClasses } from '../classes/index.ts'
import { type Actor, type Clock, type Json, type JsonObject, type Problem, recordedProblem, type RunEvent, type RunScope } from '../contracts/index.ts'
import { eventOfFile, fileIdsIn } from '../files/index.ts'
import type { InnerRuns, Journal, RunEnding, RunResult, RunStart, StepEnding, StepName, TakenStep } from '../interpreter/index.ts'
import type { StoredRunRecord } from '../record/index.ts'
import {
  addRunReleases, addTakenSteps, type AreaTx, countCallsAtWork, deleteEventWaits, deleteStoppedRuns, endStep, FINAL_RUN_STATES, getRun, getRunEvent, getStep, type HeldRun, holdRun, holdTurnOfRun, type Kept, listFilesOfRuns, listOpenSteps, listRunReleases, madeSaveable, moveRun, moveStep, restsOfRun, type RunError, type OtherUse, type RunState, settleRunState, startStep, takeCallsAtWork, turnIsOver,
  type Store,
} from '../store/index.ts'

export interface JournalOptions {
  store: Store
  record: StoredRunRecord
  clock: Pick<Clock, 'now'>
  /** Calls of models that the end of a run has written into the record. Whoever waits for their place in a budget hears of it. */
  onCallsTold?(areaId: string, runId: string, callKeys: readonly string[]): void
  /** Whether the area has rules for classes of information, so that a case can get one. */
  hasClasses?(areaId: string): boolean
}

/** The run has ended, for example because a person canceled it: nothing begins any more. */
export class RunIsOver extends Error {
  override readonly name = 'RunIsOver'
}

const OPEN = ['queued', 'running', 'waiting', 'paused'] as const satisfies readonly RunState[]
const isOver = (state: RunState): state is RunResult['result'] => (FINAL_RUN_STATES as readonly RunState[]).includes(state)
const SYSTEM: Actor = { kind: 'system' }
/** So long the end of a run waits for a program to say what a call has used that was broken off. It says so in some milliseconds. */
const LONGEST_TELL_MS = 2_000
/** A program that has let one run wait in vain is not waited for again for so long. By then it is known whether it is gone. */
const SILENT_MS = 10_000
/** The attempt of a step in its row: 1, and one more for each time that a person let the run go on. */
const attemptOf = (retries: number): number => retries + 1

export class StoredJournal implements Journal {
  /** The programs that said nothing, and since when. */
  private readonly silent = new Map<string, number>()

  constructor(private readonly options: JournalOptions) {}

  async runBegins({ scope, workflow, startedBy, input, passOn, connections, uses, parentRunId }: RunStart): Promise<RunStart['uses']> {
    // the run above all others writes them down, for every run below it
    const chosen = parentRunId === null ? uses : undefined
    let stand = uses
    const actor: Actor = startedBy.kind === 'person' || startedBy.kind === 'schedule' || startedBy.kind === 'workflow' ? { kind: startedBy.kind, id: startedBy.id } : SYSTEM
    await this.write(scope, 'begin', async tx => {
      await moveRun(tx, scope.runId, { from: ['queued'], to: 'running', at: this.now() })
      if (chosen) {
        await addRunReleases(tx, scope.runId, chosen)
        stand = await listRunReleases(tx, scope.runId)
      }
      await this.tell(tx, scope, 'run.started', actor, { type: 'run.started', ...(connections ? { v: 3, connections: { ...connections } } : { v: 2 }), workflow, startedBy, input, headers: { ...passOn }, ...(chosen && stand && stand.length > 0 && { uses: stand.map(toldUse) }) })
      // most runs have none, and nobody asks the database for them
      const ids = fileIdsIn(input)
      const files = ids.length === 0 ? [] : await listFilesOfRuns(tx, [scope.runId])
      for (const file of files.toSorted((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))) {
        await this.tell(tx, scope, `file.given:${file.id}`, file.givenBy.kind === 'person' ? { kind: 'person', id: file.givenBy.id } : SYSTEM, eventOfFile(file))
      }
      await this.tellClasses(tx, scope)
    })
    return stand
  }

  async runGoesOn(scope: RunScope): Promise<void> {
    // The record has the event: `recordRetry` wrote it before the engine let the run go on, and moved the row too
    await this.inArea(scope.areaId, 'goes-on', async tx => {
      await moveRun(tx, scope.runId, { from: ['failed'], to: 'running', at: this.now() })
    })
  }

  async runEnds(scope: RunScope, { result, output, problem, observationIds, retries }: RunEnding): Promise<RunResult> {
    const kept = await this.keep(scope, output)
    let told: string[] = []
    const isFirst = await this.inArea(scope.areaId, 'end', async tx => {
      // a conversation before its runs, as everywhere
      const turn = await holdTurnOfRun(tx, scope.runId)
      const run = await this.hold(tx, scope.runId)
      if (isOver(run.state)) return false
      told = await this.tellCalls(tx, scope)
      await this.tellClasses(tx, scope)
      await moveRun(tx, scope.runId, { from: OPEN, to: result, at: this.now(), observationIds, ...(result === 'done' && { output: kept }), ...(problem && { error: errorOf(problem) }) })
      await this.waitsNoMore(tx, scope.runId)
      if (turn) await turnIsOver(tx, turn, result, this.now())
      await this.tell(tx, scope, `run.finished:${retries}`, workflowOf(run), { type: 'run.finished', v: 2, result, output, problem: recordedProblem(problem), costUsd: await this.costOf(tx, scope.runId) })
      return true
    })
    if (told.length > 0) this.options.onCallsTold?.(scope.areaId, scope.runId, told)
    return isFirst ? { result, output, problem } : (await this.resultOf(scope.areaId, scope.runId))!
  }

  async runIsCanceled(areaId: string, runId: string, reason: string, atWork?: () => Promise<string | null>): Promise<boolean> {
    const began = performance.now()
    let isLast = !atWork
    for (let pauseMs = 10; ; pauseMs = Math.min(2 * pauseMs, 250)) {
      const ended = await this.endCanceled(areaId, runId, reason, isLast)
      if (ended !== 'waits') return ended
      const program = await atWork!()
      const isLate = performance.now() - began >= LONGEST_TELL_MS
      if (program !== null && isLate) this.silent.set(program, performance.now())
      isLast = program === null || isLate || performance.now() - (this.silent.get(program) ?? -Infinity) < SILENT_MS
      if (!isLast) await Bun.sleep(pauseMs)
    }
  }

  /** `waits`: a call of a model was broken off, and nobody has said yet what it used. With `isLast`, it counts with the most. */
  private async endCanceled(areaId: string, runId: string, reason: string, isLast: boolean): Promise<boolean | 'waits'> {
    let told: string[] = []
    const ended = await this.inArea(areaId, 'cancel', async tx => {
      const turn = await holdTurnOfRun(tx, runId)
      const run = await this.hold(tx, runId)
      if (isOver(run.state)) return false
      if (!isLast && (await countCallsAtWork(tx, runId)).unsaid > 0) return 'waits'
      const scope: RunScope = { areaId, runId, caseId: run.caseId, releaseDigest: run.releaseDigest }
      told = await this.tellCalls(tx, scope)
      await this.tellClasses(tx, scope)
      const problem: Problem = { code: 'canceled', message: reason }
      const at = this.now()
      for (const { key, attempt } of await listOpenSteps(tx, runId)) {
        await endStep(tx, { runId, key, attempt, state: 'canceled', error: errorOf(problem), at })
        await this.tell(tx, scope, `step.finished:${key}:${attempt - 1}`, workflowOf(run), { type: 'step.finished', v: 2, step: key, result: 'canceled', output: null, problem: recordedProblem(problem), observationIds: [] })
      }
      await moveRun(tx, runId, { from: OPEN, to: 'canceled', at, error: errorOf(problem) })
      await this.waitsNoMore(tx, runId)
      if (turn) await turnIsOver(tx, turn, 'canceled', at)
      await this.tell(tx, scope, 'run.finished:canceled', SYSTEM, { type: 'run.finished', v: 2, result: 'canceled', output: null, problem: recordedProblem(problem), costUsd: await this.costOf(tx, runId) })
      return true
    })
    if (told.length > 0) this.options.onCallsTold?.(areaId, runId, told)
    return ended
  }

  /** The calls of models that are in no record, because the step that tells them never came. Gives their keys. */
  private async tellCalls(tx: AreaTx, scope: RunScope): Promise<string[]> {
    const calls = await takeCallsAtWork(tx, scope.runId)
    for (const { actor, eventKey, most, said } of calls) for (const { key, event } of said ?? [{ key: eventKey, event: most }]) await this.tell(tx, scope, key, actor, event as unknown as RunEvent)
    return calls.map(({ key }) => key)
  }

  /** How a run ended, or null while it is open and when there is none. */
  async resultOf(areaId: string, runId: string): ReturnType<InnerRuns['resultOf']> {
    const [run, observationIds] = await this.inArea(areaId, 'result', tx => Promise.all([getRun(tx, runId), restsOfRun(tx, runId)]))
    if (!run || !isOver(run.state)) return null
    const { error } = run
    return {
      result: run.state,
      output: run.output === undefined ? null : await this.options.store.load(areaId, run.output),
      problem: error && { code: error.code, message: error.message, ...(error.step !== undefined && { details: { step: error.step } }) },
      observationIds,
    }
  }

  async stepBegins(scope: RunScope, { key, id, kind, retries, input }: StepName & { input: Json }): Promise<void> {
    const kept = input === null ? undefined : await this.keep(scope, input)
    await this.write(scope, 'step-begin', async (tx, run) => {
      const { runId } = scope
      await Promise.all([
        startStep(tx, { runId, key, attempt: attemptOf(retries), step: id, kind, ...(kept && { input: kept }), at: this.now() }),
        run.state !== 'running' && settleRunState(tx, runId),
        this.tell(tx, scope, `step.started:${key}:${retries}`, workflowOf(run), { type: 'step.started', v: 1, step: key, kind }),
      ])
    })
  }

  async stepWaits(scope: RunScope, { key, retries }: StepName, until?: Date, because?: string): Promise<void> {
    await this.write(scope, 'step-waits', async tx => {
      await Promise.all([moveStep(tx, { runId: scope.runId, key, attempt: attemptOf(retries), to: 'waiting', ...(until && { until }), ...(because !== undefined && { because }) }), settleRunState(tx, scope.runId)])
    })
  }

  async stepWorks(scope: RunScope, { key, retries }: StepName): Promise<void> {
    await this.write(scope, 'step-works', async tx => {
      await Promise.all([moveStep(tx, { runId: scope.runId, key, attempt: attemptOf(retries), to: 'running' }), settleRunState(tx, scope.runId)])
    })
  }

  async stepEnds(scope: RunScope, { key, id, kind, retries, result, output, problem, observationIds }: StepEnding): Promise<Pick<StepEnding, 'output' | 'observationIds'>> {
    const { runId, areaId } = scope
    const attempt = attemptOf(retries)
    const kept = await this.keep(scope, output)
    const there = await this.inArea(areaId, 'step-end', async tx => {
      const [run, before] = await Promise.all([this.hold(tx, runId), getStep(tx, runId, { key, attempt })])
      // It was written before a stop of the process, or the run was canceled in the middle of the step
      if (before?.endedAt) return { output: before.output, details: (await getRunEvent(tx, runId, `step.finished:${key}:${retries}`))?.details }
      if (isOver(run.state)) throw new RunIsOver(`The run is ${run.state}`)
      const at = this.now()
      await this.tellClasses(tx, scope)
      await Promise.all([
        // Without a start when it is skipped, and when a person let the run go on in the middle of the step
        !before && startStep(tx, { runId, key, attempt, step: id, kind, at }),
        // The time of the run was over while a stop held the step
        (result === 'canceled' || result === 'failed') && deleteStoppedRuns(tx, runId, key),
        endStep(tx, { runId, key, attempt, state: result, output: kept, ...(problem && { error: errorOf(problem) }), at }),
        settleRunState(tx, runId),
        this.tell(tx, scope, `step.finished:${key}:${retries}`, workflowOf(run), { type: 'step.finished', v: 2, step: key, result, output, problem: recordedProblem(problem), observationIds: [...observationIds] }),
      ])
      return null
    })
    if (there === null) return { output, observationIds }
    const { store } = this.options
    const details = there.details && ((await store.load(areaId, there.details)) as JsonObject)
    return { output: there.output === undefined ? null : await store.load(areaId, there.output), observationIds: (details?.observationIds ?? []) as string[] }
  }

  async takesOver(scope: RunScope, from: string, steps: readonly TakenStep[]): Promise<void> {
    if (steps.length === 0) return
    const kept = await Promise.all(steps.map(async ({ key, id, kind, result, output, problem }) => ({ key, step: id, kind, state: result, output: await this.keep(scope, output), ...(problem && { error: errorOf(problem) }) })))
    await this.write(scope, 'takes-over', async (tx, run) => {
      await addTakenSteps(tx, { runId: scope.runId, from, steps: kept, at: this.now() })
      await this.tell(tx, scope, 'steps.taken', workflowOf(run), { type: 'steps.taken', v: 1, run: from, steps: steps.map(({ key, kind, result, observationIds }) => ({ step: key, kind, result, observationIds: [...observationIds] })) })
    })
  }

  async hasPins(scope: RunScope, pins: { steps: string[]; reads: string[] }): Promise<void> {
    await this.write(scope, 'pins', (tx, run) => this.tell(tx, scope, 'answers.pinned', workflowOf(run), { type: 'answers.pinned', v: 1, ...pins }))
  }

  /** The classes that the case has got since the last time. Each stands in the record of a run once, and before what the step has brought. */
  private async tellClasses(tx: AreaTx, scope: RunScope): Promise<void> {
    if (this.options.hasClasses?.(scope.areaId)) await tellClasses(tx, this.options.record, scope)
  }

  // --- Small parts --------------------------------------------------------------------------------------------------------------------------

  private now(): Date {
    return this.options.clock.now()
  }

  private inArea<T>(areaId: string, name: string, work: (tx: AreaTx) => Promise<T>): Promise<T> {
    return this.options.store.inArea(areaId, work, `journal.${name}`)
  }

  private async waitsNoMore(tx: AreaTx, runId: string): Promise<void> {
    await deleteEventWaits(tx, runId)
    await deleteStoppedRuns(tx, runId)
  }

  /** One transaction about an open run. */
  private write(scope: RunScope, name: string, work: (tx: AreaTx, run: HeldRun) => Promise<void>): Promise<void> {
    return this.inArea(scope.areaId, name, async tx => {
      const run = await this.hold(tx, scope.runId)
      if (isOver(run.state)) throw new RunIsOver(`The run is ${run.state}`)
      await work(tx, run)
    })
  }

  private async hold(tx: AreaTx, runId: string): Promise<HeldRun> {
    const run = await holdRun(tx, runId)
    if (!run) throw new Error(`There is no run ${JSON.stringify(runId)} in the area ${JSON.stringify(tx.area)}`)
    return run
  }

  /** Before the transaction: a large value goes to the object store. */
  private keep({ areaId, runId }: RunScope, value: Json): Promise<Kept> {
    return this.options.store.keep(areaId, `runs/${runId}`, value)
  }

  private async tell(tx: AreaTx, scope: RunScope, eventKey: string, actor: Actor, event: RunEvent): Promise<void> {
    await this.options.record.appendIn(tx, { scope, eventKey, actor, event })
  }

  private async costOf(tx: AreaTx, runId: string): Promise<string> {
    return (await getRun(tx, runId))!.costUsd
  }
}

/** In the record: which release a run uses of another package, or why it has none. */
export const toldUse = ({ package: name, range, release, problem }: OtherUse): NonNullable<Extract<RunEvent, { type: 'run.started'; v: 2 }>['uses']>[number] => ({ package: name, range, ...(release ? { version: release.version, digest: release.digest } : { problem: problem! }) })

const workflowOf = ({ workflow }: HeldRun): Actor => ({ kind: 'workflow', id: workflow })

function errorOf({ code, message, details }: Problem): RunError {
  const step = (details as JsonObject | undefined)?.step
  // It can have words of a vendor or of a business system in it
  return { code, message: madeSaveable(message), ...(typeof step === 'string' && { step }) }
}
