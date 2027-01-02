import { type Json, recordedProblem, type RunScope } from '../contracts/index.ts'
import type { Journal, RunEnding, RunResult, RunStart, StepEnding, StepName, TakenStep } from '../interpreter/index.ts'
import { sum } from '../models/decimal.ts'
import { toldUse } from '../runs/journal.ts'
import type { MemoryRecord } from './memory-record.ts'

export interface MemoryRun {
  start: RunStart
  state: 'running' | RunResult['result']
  result: RunResult | null
  /** What the output rests on. */
  observationIds: string[]
}
export interface MemoryStep extends StepName {
  runId: string
  input: Json
  state: 'running' | 'waiting' | StepEnding['result']
  /** The time for which it waited, when it waited for one. */
  until?: Date
  output: Json
}

/** The journal of the interpreter in memory: the events in a `MemoryRecord`, and the rows of the runs and their steps. */
export class MemoryJournal implements Journal {
  readonly runs = new Map<string, MemoryRun>()
  readonly steps = new Map<string, MemoryStep>()

  constructor(private readonly record: MemoryRecord) {}

  async runBegins(start: RunStart): Promise<RunStart['uses']> {
    if (!this.runs.has(start.scope.runId)) this.runs.set(start.scope.runId, { start: structuredClone(start), state: 'running', result: null, observationIds: [] })
    const { scope, workflow, startedBy, input, passOn, connections, parentRunId } = start
    const { uses } = this.runs.get(scope.runId)!.start
    await this.record.append({ scope, eventKey: 'run.started', actor: actorOf(startedBy), event: { type: 'run.started', ...(connections ? { v: 3, connections: { ...connections } } : { v: 2 }), workflow, startedBy, input, headers: { ...passOn }, ...(parentRunId === null && uses && uses.length > 0 && { uses: uses.map(toldUse) }) } })
    return uses
  }

  async runGoesOn(scope: RunScope): Promise<void> {
    Object.assign(this.runs.get(scope.runId)!, { state: 'running', result: null })
  }

  async runEnds(scope: RunScope, { result, output, problem, observationIds, retries }: RunEnding): Promise<RunResult> {
    const run = this.runs.get(scope.runId)!
    if (run.result) return run.result
    await this.record.append({ scope, eventKey: `run.finished:${retries}`, actor: this.workflow(run), event: { type: 'run.finished', v: 2, result, output, problem: recordedProblem(problem), costUsd: this.costOf(scope.runId) } })
    Object.assign(run, { state: result, result: { result, output, problem }, observationIds })
    return run.result!
  }

  async runIsCanceled(_areaId: string, runId: string, reason: string): Promise<boolean> {
    const run = this.runs.get(runId)
    if (!run || run.result) return false
    const { scope } = run.start
    const problem = { code: 'canceled', message: reason }
    for (const step of this.steps.values()) {
      if (step.runId === runId && (step.state === 'running' || step.state === 'waiting')) await this.stepEnds(scope, { ...step, result: 'canceled', output: null, problem, observationIds: [] })
    }
    await this.record.append({ scope, eventKey: 'run.finished:canceled', actor: { kind: 'system' }, event: { type: 'run.finished', v: 2, result: 'canceled', output: null, problem: recordedProblem(problem), costUsd: this.costOf(runId) } })
    Object.assign(run, { state: 'canceled', result: { result: 'canceled', output: null, problem } })
    return true
  }

  async stepBegins(scope: RunScope, step: StepName & { input: Json }): Promise<void> {
    this.mustBeOpen(scope)
    const name = rowOf(scope, step)
    if (!this.steps.has(name)) this.steps.set(name, { runId: scope.runId, key: step.key, id: step.id, kind: step.kind, retries: step.retries, input: structuredClone(step.input), state: 'running', output: null })
    await this.record.append({ scope, eventKey: `step.started:${step.key}:${step.retries}`, actor: this.workflow(this.runs.get(scope.runId)!), event: { type: 'step.started', v: 1, step: step.key, kind: step.kind } })
  }

  async stepWaits(scope: RunScope, step: StepName, until?: Date, because?: string): Promise<void> {
    const row = this.steps.get(rowOf(scope, step))
    if (row?.state === 'running') Object.assign(row, { state: 'waiting', ...(until && { until }), ...(because !== undefined && { because }) })
  }

  async stepWorks(scope: RunScope, step: StepName): Promise<void> {
    const row = this.steps.get(rowOf(scope, step))
    if (row?.state === 'waiting') Object.assign(row, { state: 'running', until: undefined, because: undefined })
  }

  async stepEnds(scope: RunScope, { result, output, problem, observationIds, ...step }: StepEnding): Promise<Pick<StepEnding, 'output' | 'observationIds'>> {
    const name = rowOf(scope, step)
    const before = this.steps.get(name)
    if (!before || before.state === 'running' || before.state === 'waiting') this.mustBeOpen(scope)
    const { event } = await this.record.append({
      scope, eventKey: `step.finished:${step.key}:${step.retries}`, actor: this.workflow(this.runs.get(scope.runId)!),
      event: { type: 'step.finished', v: 2, step: step.key, result, output, problem: recordedProblem(problem), observationIds },
    })
    const kept = event as Extract<typeof event, { type: 'step.finished' }>
    const { key, id, kind, retries } = step
    const row = before ?? { runId: scope.runId, key, id, kind, retries, input: null, state: 'running' as const, output: null }
    if (row.state === 'running' || row.state === 'waiting') this.steps.set(name, { ...row, state: kept.result, output: kept.output })
    return { output: kept.output, observationIds: kept.observationIds }
  }

  async takesOver(scope: RunScope, from: string, steps: readonly TakenStep[]): Promise<void> {
    if (steps.length === 0) return
    for (const { key, id, kind, result, output } of steps) this.steps.set(rowOf(scope, { key, retries: 0 }), { runId: scope.runId, key, id, kind, retries: 0, input: null, state: result, output: structuredClone(output) })
    await this.record.append({ scope, eventKey: 'steps.taken', actor: this.workflow(this.runs.get(scope.runId)!), event: { type: 'steps.taken', v: 1, run: from, steps: steps.map(({ key, kind, result, observationIds }) => ({ step: key, kind, result, observationIds })) } })
  }

  async hasPins(scope: RunScope, pins: { steps: string[]; reads: string[] }): Promise<void> {
    await this.record.append({ scope, eventKey: 'answers.pinned', actor: this.workflow(this.runs.get(scope.runId)!), event: { type: 'answers.pinned', v: 1, ...pins } })
  }

  /** The steps of a run by their key, as the last of them stands. */
  stepsOf(runId: string): Record<string, MemoryStep['state']> {
    return Object.fromEntries([...this.steps.values()].filter(step => step.runId === runId).map(({ key, state }) => [key, state]))
  }

  /** Nothing begins or ends in a run that is over, for example because a person canceled it in the middle of a step. */
  private mustBeOpen({ runId }: RunScope): void {
    if (this.runs.get(runId)?.result) throw new Error(`The run ${runId} is over`)
  }

  private costOf(runId: string): string {
    return sum(this.record.of(runId, 'model.called').map(({ costUsd }) => costUsd ?? '0'))
  }

  private workflow(run: MemoryRun) {
    return { kind: 'workflow', id: run.start.workflow } as const
  }
}

const rowOf = ({ runId }: RunScope, { key, retries }: Pick<StepName, 'key' | 'retries'>): string => `${runId} ${key} ${retries}`

const actorOf = ({ kind, id }: RunStart['startedBy']) => (kind === 'person' || kind === 'schedule' || kind === 'workflow' ? { kind, id } : ({ kind: 'system' } as const))
