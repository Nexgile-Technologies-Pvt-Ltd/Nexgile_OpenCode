/**
 * One run of a workflow: its lists of steps, what happens when a step fails, and its end. What each kind of step does stands in `kinds.ts`.
 *
 * The engine runs this from the beginning after every restart and gives the kept results back. So everything here follows from the release,
 * the input of the run and what the engine has kept, and never from the clock, from chance or from which of two steps was faster. Whatever
 * touches the world outside, and every word in the record, is in a durable step.
 *
 * The names of the durable steps: `book` is the step itself, `book/3` its third item or round, and what comes after `@` is a part of it:
 * `book@end`, `book@failed`. No id of a package holds an `@`, and the parts of an agent step have names of their own after a `/`.
 */
import { evaluate, evaluateCondition, evaluateTemplate, evaluateValue, writeInto } from '@nexgile/agent-spec/expr'
import type { DataSchema, Step } from '@nexgile/agent-spec/schema'
import { type ContentNote, saysSomething } from '../agent-step/content-step.ts'
import {
  type Actor, type DurableContext, type Json, type JsonObject, NothingHappened, type Problem, StepFailed, type StopQuestion,
} from '../contracts/index.ts'
import { untilContinued } from '../stops/index.ts'
import type { CheckedWorkflow, Part } from './checked.ts'
import { doStep } from './kinds.ts'
import { nextSteps, type Standing, stopThatCounts } from './next.ts'
import { StepProblem } from './problems.ts'
import { type InterpreterServices, runSignal, type RunResult, type RunStart, type StepName } from './services.ts'
import {
  asFailed, type Done, type Failed, type Frame, InsideFailed, ITEM, leftOut, type ListEnd, OVERDUE, type Overdue, type Read, type StepEnd, together, type Tries, type Work,
} from './work.ts'

/** Attempts beside those of the package, for errors that are none of the step: the database was away in the middle of it. */
const SPARE_ATTEMPTS = 5

/** How a run ended, as its program gives it back to the engine. */
export type RunOutcome = { result: RunResult['result']; end: { step: string; result: string; message: string | null } | null }

export class WorkflowRun {
  readonly actor: Actor
  private readonly run: { id: string; caseId: string; startedAt: string; timeZone: string }

  constructor(
    readonly ctx: DurableContext,
    readonly start: RunStart,
    readonly checked: CheckedWorkflow,
    readonly services: InterpreterServices,
  ) {
    this.actor = { kind: 'workflow', id: start.workflow }
    this.run = { id: start.scope.runId, caseId: start.scope.caseId, startedAt: start.startedAt, timeZone: checked.workflow.time_zone }
  }

  get scope() {
    return this.start.scope
  }

  async all(): Promise<RunOutcome> {
    const { workflow, deadlineMs } = this.checked
    const deadline = new Date(Date.parse(this.start.startedAt) + deadlineMs)
    const frame: Frame = { loops: [], steps: {}, rests: new Map(), because: [], deadline }
    let end = await this.list(workflow.steps, frame)
    let output: Json = null
    if (end.kind === 'finished' || (end.kind === 'ended' && end.state === 'done')) {
      const given = this.value(this.checked.output(), frame)
      if ('problem' in given) end = await this.failing('@output', given.problem)
      else output = given.value
    }
    if (end.kind === 'overdue') {
      await this.durable('@overdue', async () => {
        await this.withdraw('The time of the run was over.')
        return null
      })
    }
    let last = end.kind === 'ended' ? end : null
    if ((end.kind === 'overdue' || end.kind === 'failed') && workflow.on_failure) {
      // How these steps go stands in the record. The run stays what it was: failed, or overdue
      const after = await this.list(workflow.on_failure.steps, { ...frame, deadline: null })
      if (after.kind === 'ended') last = after
    }
    const result = end.kind === 'overdue' ? 'overdue' : end.kind === 'failed' || (end.kind === 'ended' && end.state === 'failed') ? 'failed' : 'done'
    await finish(this.ctx, this.start, this.services, { result, output, problem: problemOfRun(end) })
    // The engine offers this step to an operator, who can let it go again
    if (end.kind === 'failed') throw end.cause
    return { result, end: last && { step: last.step, result: last.result, message: last.message } }
  }

  /** Does the steps of a list in their order, side by side where nothing stands between them. */
  async list(steps: readonly Step[], frame: Frame): Promise<ListEnd> {
    if (steps.length === 0) return { kind: 'finished' }
    const order = this.checked.orderIn(steps)
    const standing = new Map<string, Standing>()
    const ends = new Map<string, StepEnd>()
    // Each step has a branch of the engine that waits here until the step may begin. So the engine always sees the same branches
    const gates = new Map(steps.map(({ id }) => [id, Promise.withResolvers<boolean>()]))
    for (const { promise } of gates.values()) promise.catch(() => {})
    const goOn = () => {
      const { begin, never } = nextSteps(order, standing)
      for (const id of begin) {
        standing.set(id, 'at_work')
        gates.get(id)!.resolve(true)
      }
      for (const id of never) gates.get(id)!.resolve(false)
    }
    goOn()
    await this.ctx.all(
      steps.map(step => async () => {
        if (!(await gates.get(step.id)!.promise)) return
        try {
          const end = await this.step(step, frame)
          ends.set(step.id, end)
          standing.set(step.id, end.kind === 'finished' || end.kind === 'skipped' ? end.kind : 'stopped')
          goOn()
        } catch (error) {
          // The run was canceled, or the engine gave up: nobody waits for this step any more
          for (const { reject } of gates.values()) reject(error)
          throw error
        }
      }),
      { atOnce: steps.length },
    )
    return stopThatCounts(steps.flatMap(({ id }) => ends.get(id) ?? [])) ?? { kind: 'finished' }
  }

  private async step(step: Step, around: Frame): Promise<StepEnd> {
    const key = [step.id, ...around.loops].join('/')
    const name: StepName = { key, id: step.id, kind: step.kind, retries: this.ctx.retries }
    const when = step.when === undefined ? ({ value: true, rests: [] } as const) : this.condition(step, around, 'when')
    const work: Work = { step, name, costUsd: '0', frame: 'value' in when && when.rests.length > 0 ? { ...around, because: together(around.because, when.rests) } : around }
    try {
      const done = 'problem' in when ? await this.refuse(work, when.problem) : when.value ? await doStep(this, work) : await this.skip(work)
      if (done.kind === 'skipped') return done
      if (done.kind === 'overdue') {
        const problem = { code: 'overdue', message: 'The time of the run was over.' }
        await this.durable(`${key}@canceled`, () => this.services.journal.stepEnds(this.scope, { ...name, result: 'canceled', output: null, problem, observationIds: [], costUsd: work.costUsd }))
        return done
      }
      if (done.kind === 'done') {
        around.steps[step.id] = { output: done.output }
        around.rests.set(step.id, done.rests)
        return { kind: 'finished' }
      }
      return done
    } catch (error) {
      const inside = error instanceof InsideFailed ? error : StepFailed.is(error) ? asFailed(key, error) : null
      if (inside === null) throw error
      const { failed, own: problem, report: output } = inside
      await this.durable(`${key}@failed`, () => this.services.journal.stepEnds(this.scope, { ...name, result: 'failed', output, problem, observationIds: [], costUsd: work.costUsd }))
      return await this.afterFailure(step, around, failed)
    }
  }

  private async skip(work: Work): Promise<{ kind: 'skipped' } | Overdue> {
    const kept = await this.durable(work.name.key, async () => {
      if (this.isOver(work.frame)) return { overdue: true }
      await this.services.journal.stepEnds(this.scope, { ...work.name, result: 'skipped', output: null, problem: null, observationIds: [], costUsd: '0' })
      return { overdue: false }
    })
    if (kept.overdue) return OVERDUE
    leftOut([work.step], work.frame)
    return { kind: 'skipped' }
  }

  private async afterFailure(step: Step, frame: Frame, failed: Failed): Promise<StepEnd> {
    const how = step.kind === 'end' ? 'stop' : (step.on_failure ?? 'stop')
    if (how === 'stop') return failed
    frame.steps[step.id] = { failed: true }
    leftOut([step], frame)
    if (how === 'continue') return { kind: 'finished' }
    const end = await this.list(how.steps, frame)
    // When these steps fail too, the first failure is the one that a person has to know
    if (end.kind === 'failed') return failed
    return end.kind === 'finished' && how.then === 'stop' ? failed : end
  }

  // --- Durable steps ----------------------------------------------------------------------------------------------------------------------

  /**
   * A durable step. A `StepProblem` ends it, unless it says that another attempt may go better and the package allows one. Every other error
   * is none of the step, such as a database that is away for a moment: it is tried again, because all that is done in here can be begun twice.
   */
  durable<T extends Json>(key: string, work: (signal: AbortSignal) => Promise<T>, { attempts = 1, waitMs = 1_000, timeoutMs = 60_000 }: Tries = {}): Promise<T> {
    let failures = 0
    return this.ctx.step(
      key,
      async (_attempt, signal) => {
        try {
          return await work(signal)
        } catch (error) {
          if (error instanceof StepProblem && !(error.again && ++failures < attempts)) throw error
          throw new NothingHappened(error instanceof Error ? error.message : String(error))
        }
      },
      { timeoutMs, attempts: attempts + SPARE_ATTEMPTS, backoffMs: waitMs, retryOn: 'before_effect' },
    )
  }

  /**
   * A durable step that lets something begin. While a person has stopped it, the run waits here and begins nothing; whoever lets it go on, lets
   * it go on from here (RTM-10). When the time of the run is over, nothing begins, and it gives null. The clock and the stops are asked in here
   * and nowhere else, so a restart finds the same answers.
   */
  async begin<T extends Json>(work: Work, key: string, act: (signal: AbortSignal) => Promise<T>, tries?: Tries): Promise<{ value: T } | null> {
    const { frame, name } = work
    for (let waited = 0; ; waited++) {
      const kept = await this.durable(
        waited === 0 ? key : `${key}@after-stop-${waited}`,
        async (signal): Promise<{ value: T } | { overdue: true } | { stopId: string }> => {
          if (this.isOver(frame)) return { overdue: true }
          const stop = await this.services.stops.covering(this.stopQuestion(work), { scope: this.scope, step: name.key, again: waited > 0 })
          return stop ? { stopId: stop.stopId } : { value: await act(signal) }
        },
        tries,
      )
      if ('value' in kept) return kept
      if ('overdue' in kept) return null
      await untilContinued(this.ctx, kept.stopId, name.key, frame.deadline)
    }
  }

  /** The first durable step of a step: it writes that the step begins, and does `act`. Null: the time of the run is over. */
  first<T extends Json>(work: Work, input: Read<Json>, act: (signal: AbortSignal) => Promise<T>, tries?: Tries): Promise<{ value: T } | null> {
    return this.begin(
      work,
      work.name.key,
      async signal => {
        await this.services.journal.stepBegins(this.scope, { ...work.name, input: 'value' in input ? input.value : null })
        if ('problem' in input) throw input.problem
        return act(signal)
      },
      tries,
    )
  }

  /** What a stop of this step can name. */
  private stopQuestion({ step }: Work): StopQuestion {
    const { pkg } = this.checked
    const { areaId, runId } = this.scope
    const question = { areaId, runId, workflowId: this.start.workflow }
    switch (step.kind) {
      case 'read':
        return { ...question, toolId: step.read, connection: pkg.reads[step.read]!.connection }
      case 'action':
        return { ...question, toolId: step.action, connection: pkg.actions[step.action]!.connection }
      case 'code':
        return { ...question, connection: step.connection }
      case 'agent':
        return { ...question, agentId: step.agent }
      default:
        return question
    }
  }

  /** The step begins and fails at once. */
  async refuse(work: Work, problem: StepProblem): Promise<Overdue> {
    await this.first(work, { problem }, async () => null)
    return OVERDUE
  }

  /** Writes that the step is done. What the record keeps is the output, also when the step was done twice because of a stop. */
  async writeDone(work: Work, output: Json, rests: readonly string[]): Promise<{ output: Json; rests: string[] }> {
    const kept = await this.services.journal.stepEnds(this.scope, { ...work.name, result: 'done', output, problem: null, observationIds: together(rests), costUsd: work.costUsd })
    return { output: kept.output, rests: kept.observationIds }
  }

  /** The last durable step of a step that is made of several. */
  async last(work: Work, act: (signal: AbortSignal) => Promise<{ output: Json; rests: readonly string[] }>, key = `${work.name.key}@end`): Promise<Done> {
    const kept = await this.durable(key, async signal => {
      const { output, rests } = await act(signal)
      return this.writeDone(work, output, rests)
    })
    return { kind: 'done', ...kept }
  }

  /**
   * The last durable step of a step that waited for an answer. The same answer would only fail again: so when it has failed and a person lets
   * the step go again, this gives null, and the step waits for another one. `retries`: how often a person had done that when it began to wait.
   */
  async lastOrAnew<T extends Json>(retries: number, key: string, act: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
    const kept = await this.durable(key, async (signal): Promise<{ value: T } | { anew: true }> => {
      try {
        return { value: await act(signal) }
      } catch (error) {
        if (error instanceof StepProblem && this.ctx.retries > retries) return { anew: true }
        throw error
      }
    })
    return 'value' in kept ? kept.value : null
  }

  /** Fails in a durable step, so that the engine knows where the run failed. */
  fails(key: string, problem: StepProblem): Promise<never> {
    return this.durable(key, () => Promise.reject(problem))
  }

  /** The same, for a place where others go on. */
  async failing(key: string, problem: StepProblem): Promise<Failed> {
    try {
      return await this.fails(key, problem)
    } catch (error) {
      if (StepFailed.is(error)) return asFailed(key, error).failed
      throw error
    }
  }

  /** Aborts `work` after the longest time of one attempt. `says`: what a person reads then. */
  async within<T>(timeoutMs: number, signal: AbortSignal, says: { message: string; again: boolean }, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const { clock } = this.services
    const [over, done] = [new AbortController(), new AbortController()]
    void clock.waitUntil(new Date(clock.now().getTime() + timeoutMs), done.signal).then(() => over.abort(new Error('It took too long')), () => {})
    try {
      return await work(AbortSignal.any([signal, over.signal]))
    } catch (error) {
      if (over.signal.aborted && !signal.aborted) throw new StepProblem('timeout', says.message, says.again)
      throw error
    } finally {
      done.abort(new Error('The work is done'))
    }
  }

  isOver({ deadline }: Frame): boolean {
    return deadline !== null && this.services.clock.now() >= deadline
  }

  /**
   * Looks at a value that a person or a system gave (SHP-3), and writes down what was found. Only what comes back goes on: what the area hides
   * is hidden in it.
   */
  async looked(work: Work, place: 'input' | 'from_outside', value: Json, signal: AbortSignal): Promise<Json> {
    const { areaId, caseId } = this.scope
    const { value: checked, refusedBy, ...note } = await this.services.content.check({ areaId, caseId, place, value }, signal)
    await writeNote(this.start, this.services, this.actor, work.name.key, place, note)
    if (note.verdict === 'refuse') throw new StepProblem('content_refused', refusedBy ? `The check "${refusedBy.name}" does not let this go on: ${refusedBy.reason}` : 'The rules of the area do not let this go on.')
    return checked
  }

  /** Takes back what the run waits for: approvals and questions of people, and runs that it started. */
  private async withdraw(reason: string): Promise<void> {
    const { areaId, runId } = this.scope
    await this.services.approvals.withdraw(areaId, runId, reason)
    await this.services.runs.cancelAll(areaId, runId, reason)
  }

  // --- Values of the file -----------------------------------------------------------------------------------------------------------------

  private values(frame: Frame) {
    const { steps, item, index } = frame
    return { input: this.start.input, steps, run: this.run, ...(index !== undefined && { item, index }) }
  }

  private restsOf(part: Pick<Part, 'steps' | 'item'>, frame: Frame): string[] {
    return together(frame.because, ...part.steps.map(id => frame.rests.get(id) ?? []), (part.item && frame.rests.get(ITEM)) || [])
  }

  expression(step: Step, frame: Frame, ...path: Array<string | number>): Read<Json> & { type?: string } {
    const part = this.checked.partOf('expression', step, ...path)!
    const result = evaluate(part.checked, this.values(frame))
    return result.ok ? { value: result.value, rests: this.restsOf(part, frame), type: result.type.kind } : { problem: notReadable(path, result.problem.message) }
  }

  condition(step: Step, frame: Frame, ...path: Array<string | number>): Read<boolean> {
    const part = this.checked.partOf('expression', step, ...path)!
    const result = evaluateCondition(part.checked, this.values(frame))
    return result.ok ? { value: result.value, rests: this.restsOf(part, frame) } : { problem: notReadable(path, result.problem.message) }
  }

  text(step: Step, frame: Frame, ...path: Array<string | number>): Read<string> {
    const part = this.checked.partOf('template', step, ...path)!
    const result = evaluateTemplate(part.checked, this.values(frame))
    return result.ok ? { value: typeof result.value === 'string' ? result.value : JSON.stringify(result.value), rests: this.restsOf(part, frame) } : { problem: notReadable(path, result.problem.message) }
  }

  /** The value of `with` or `output`. Without one in the file, it is empty. */
  value(part: Part<'value'> | null, frame: Frame, into?: DataSchema): Read<JsonObject> {
    if (part === null) return { value: {}, rests: together(frame.because) }
    const result = evaluateValue(part.checked, this.values(frame))
    if (!result.ok) return { problem: notReadable(['with', ...result.problem.path], result.problem.message) }
    return { value: (into ? writeInto(result.value, into) : result.value) as JsonObject, rests: this.restsOf(part, frame) }
  }

  input(work: Work, into?: DataSchema): Read<JsonObject> {
    return this.value(this.checked.partOf('value', work.step, 'with'), work.frame, into)
  }
}

const notReadable = (path: ReadonlyArray<string | number>, message: string) => new StepProblem('expression', `${path.join('.')}: ${message}`)

function problemOfRun(end: ListEnd): Problem | null {
  switch (end.kind) {
    case 'finished':
      return null
    case 'overdue':
      return { code: 'overdue', message: 'The run was not finished in the time that its workflow allows.' }
    case 'failed':
      return { ...end.problem, details: { step: end.step } }
    case 'ended':
      return end.state === 'done' ? null : { code: end.result, message: end.message ?? `The workflow ended with "${end.result}".`, details: { step: end.step } }
  }
}

/** The last durable step of a run: how it ended, for the record, for the rows and for the run that started it. */
export async function finish(ctx: DurableContext, start: RunStart, services: InterpreterServices, ending: Omit<RunResult, 'result'> & { result: 'done' | 'failed' | 'overdue' }): Promise<void> {
  const { scope, parentRunId } = start
  await ctx.step(
    '@end',
    async () => {
      if (ending.result !== 'done') await services.approvals.withdraw(scope.areaId, scope.runId, 'The run is over.')
      await services.journal.runEnds(scope, { ...ending, retries: ctx.retries })
      if (parentRunId !== null) await tellParent(services, parentRunId, scope.runId, ctx.retries)
      return null
    },
    { timeoutMs: 60_000, attempts: 10, backoffMs: 1_000, retryOn: 'any_error' },
  )
}

/** The parent hears that the run is over, and reads by itself how. */
export async function tellParent(services: Pick<InterpreterServices, 'engine'>, parentRunId: string, runId: string, retries: number): Promise<void> {
  await services.engine.signal({ runId: parentRunId, name: runSignal(runId), signalId: `${runSignal(runId)}:${retries}`, value: null })
}

/** Writes down what a check of the content found. Without a finding there is no event. */
export async function writeNote({ scope }: RunStart, { record }: Pick<InterpreterServices, 'record'>, actor: Actor, step: string | null, place: 'input' | 'from_outside', note: ContentNote): Promise<void> {
  if (!saysSomething(note)) return
  const { verdict, found, marks, gaps, raisesApproval } = note
  await record.append({
    scope, eventKey: `content.checked:${step ?? ''}`, actor,
    event: { type: 'content.checked', v: 1, step, requestKey: null, place, verdict, found, marks, gaps, raisesApproval },
  })
}
