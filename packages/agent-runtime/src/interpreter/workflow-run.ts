/**
 * One run of a workflow: its lists of steps, what happens when a step fails, and its end. What each kind of step does stands in `kinds.ts`.
 *
 * The engine runs this from the beginning after every restart and gives the kept results back. So everything here follows from the release,
 * the input of the run and what the engine has kept, and never from the clock, from chance or from which of two steps was faster. Whatever
 * touches the world outside, and every word in the record, is in a durable step.
 *
 * The names of the durable steps: `book` is the step itself, `book/3` its third item or round, and what comes after `@` is a part of it:
 * `book@end`, `book@failed`. No id of a package holds an `@`, and the parts of an agent step have names of their own after a `/`. When a run
 * goes back and does a step once more, that is a step of its own: `book/back-1`. So is one that was done because of a failure, when a person
 * lets the failed step go again and it fails once more.
 */
import { type AiWords, aiWordsIn, holdsAiText } from '@nexgile/agent-spec/ai-words'
import { addressesAt } from '@nexgile/agent-spec/mail-addresses'
import { evaluate, evaluateCondition, evaluateTemplate, evaluateValue, type ExprCode, type ExprValues, type RunPerson, writeInto } from '@nexgile/agent-spec/expr'
import { type AskStep, type DataSchema, type RememberStep, type Step, VALUE_LIMIT } from '@nexgile/agent-spec/schema'
import { contactsOfTexts, strayIn, textsOfInput } from '@nexgile/agent-spec/unfinished'
import { wordsForHarms } from '../content-checks/harm/held.ts'
import { withReason } from '../agent-step/content-step.ts'
import type { AgentStepResult } from '../agent-step/index.ts'
import { type ContentNote, noteEvent, saysSomething } from '../content-checks/note.ts'
import {
  type ActionRequest, type Actor, type CameAlong, type ContentAllowed, type DurableContext, type Json, type JsonObject, KINDS_FOR_WORK, NothingHappened, NotNow, type Problem, type SeenBy, StepFailed, type StepOptions, type StopQuestion, type UnfinishedText, type UnreadAddress,
} from '../contracts/index.ts'
import { timeLimit } from '../engine/time-limit.ts'
import { keptInAnswer } from '../files/in-answer.ts'
import { isKeyAway } from '../keys/not-here.ts'
import type { KeptPlace } from '../kept-values/index.ts'
import { phonesAt } from '../night-rest/reaches.ts'
import { type AskedWords, askedWords } from '../people/asked-words.ts'
import { addressesOfNever } from '../people/never.ts'
import { timesOfAnswer } from '../work-time/index.ts'
import { isDown } from '../store/index.ts'
import { untilContinued } from '../stops/index.ts'
import { type CheckedWorkflow, hasStop, type Part } from './checked.ts'
import { holdsSigns, type Known, knownValues } from './hidden.ts'
import { letIn } from './let-in.ts'
import { doStep } from './kinds.ts'
import { nextSteps, type Standing, stopThatCounts } from './next.ts'
import { notReadable, StepProblem } from './problems.ts'
import { HELD_LIMIT, heldBy, mustNotBeTooLarge, whyFull } from './size.ts'
import { WrittenEarlier } from './written-earlier.ts'
import { type DoneBefore, type InterpreterServices, type RunEnding, runSignal, type RunResult, type RunStart, type StepName, type TakenStep, type Trial } from './services.ts'
import {
  asFailed, type Back, broughtBy, DATA_CHANGED, type Done, type Failed, forget, type Frame, hasActed, InsideFailed, isLoop, ITEM, layAside, leftOut, type ListEnd, newStretch, OVERDUE, type Overdue, type Read, readBefore, readersOf, type StepEnd,
  endsIn, listsSeenFrom, passedIn, putBack, stepsInside, takeUp, together, type Tries, type Work,
} from './work.ts'

/** How often an action sends the run back to read again. Then a person decides (KDL-4). */
const MOST_BACK = 2
/** Attempts beside those of the package, for errors that are none of the step: the database was away in the middle of it. */
const SPARE_ATTEMPTS = 5

/**
 * The beginning and the end of a run are written, however long that takes. Until then the run is open, and an operator sees it among those with
 * a step that fails. If it gave up, the run would be over for the engine and open for the people for ever.
 */
export const WRITING: StepOptions = { timeoutMs: 60_000, attempts: Number.MAX_SAFE_INTEGER, backoffMs: 1_000, retryOn: 'any_error' }

/** How a run ended, as its program gives it back to the engine. */
export type RunOutcome = { result: RunResult['result']; end: { step: string; result: string; message: string | null } | null }

/** A step can write the same number in another way than the answer did: without its spaces. */
const phoneKey = (written: string): string => `phone ${written.replace(/\D/g, '')}`

export class WorkflowRun {
  readonly actor: Actor
  /** What an expression sees of it. One that repeats another run is still the same work: `run.id` and `today()` are those of the first run. */
  run: { readonly id: string; readonly caseId: string; readonly startedAt: string; readonly timeZone: string; /** Known after `findPerson`, and only when the workflow says something of them. */ readonly person?: RunPerson | null }
  /** How often each step was begun, by its name in the loops around it. */
  private readonly begun = new Map<string, number>()
  /** By the number of an observation: the step that brought it, with its place in the loops around it. */
  private readonly seenBy = new Map<string, string>()
  /** How often each action has sent the run back since a person decided about that. */
  private readonly sentBack = new Map<string, number>()
  /** What earlier runs have kept, as this one has found it when it began. */
  private kept: JsonObject | null = null
  /** Of a run that repeats another one: what that one has done, by the keys of the steps, and the values that a person gave the step with which it begins. */
  private before: ReadonlyMap<string, TakenStep> = new Map()
  private inputByPerson: { key: string; input: JsonObject } | null = null

  /** What a person let through before the first step. */
  allowed: readonly ContentAllowed[] = []

  constructor(
    readonly ctx: DurableContext,
    readonly start: RunStart,
    readonly checked: CheckedWorkflow,
    readonly services: InterpreterServices,
    /** A run that began before conditions knew what the area hides: it goes on as it has decided so far. */
    private readonly decidesOnSigns = false,
  ) {
    this.actor = { kind: 'workflow', id: start.workflow }
    // no step of this run has such a name
    for (const [id, who] of Object.entries(start.rests?.seenBy ?? {})) this.seenBy.set(id, `../${who}`)
    this.run = { id: start.repeats?.origin ?? start.scope.runId, caseId: start.scope.caseId, startedAt: start.startedAt, timeZone: checked.workflow.time_zone }
  }

  get scope() {
    return this.start.scope
  }

  async all(): Promise<RunOutcome> {
    const { workflow, deadlineMs } = this.checked
    const deadline = new Date(Date.parse(this.start.begunAt ?? this.start.startedAt) + deadlineMs)
    const frame: Frame = { loops: [], items: [], steps: {}, rests: new Map(), passed: new Map(), from: this.ctx.now().getTime(), endedAt: new Map(), because: this.start.rests?.because ?? [], deadline, stretch: newStretch(workflow.steps, readBefore(together(this.start.rests?.because ?? [], this.start.rests?.input ?? []))) }
    const notBegun = (await this.waitsForWord(deadline)) ?? (await this.findPerson()) ?? (await this.findKept()) ?? (this.start.trial?.from ? await this.takeOver(this.start.trial.from, frame) : await this.repeatBefore())
    if (!notBegun) await this.tellPins()
    let end = notBegun ?? (await this.stretch(frame))
    let output: Json = null
    let observationIds: string[] = []
    if (end.kind === 'finished' || (end.kind === 'ended' && end.state === 'done')) {
      const given = this.value(this.checked.output(), frame)
      if ('problem' in given) end = await this.failing('@output', given.problem, passedIn(workflow.steps, frame))
      else {
        output = given.value
        observationIds = together(given.rests, passedIn(workflow.steps, frame), end.kind === 'ended' ? end.rests : [])
      }
    }
    if (end.kind === 'failed' || (end.kind === 'ended' && end.state === 'failed')) observationIds = [...(end.rests ?? [])]
    if (end.kind === 'overdue') {
      await this.durable('@overdue', async () => {
        await this.withdraw('The time of the run was over.')
        return null
      })
    }
    let last = end.kind === 'ended' ? end : null
    if ((end.kind === 'overdue' || end.kind === 'failed') && !notBegun && workflow.on_failure) {
      // How these steps go stands in the record. The run stays what it was: failed, or overdue
      const after = await this.stretch({ ...frame, room: this.roomAfter(frame), deadline: null, stretch: newStretch(workflow.on_failure.steps, { stretch: frame.stretch, holder: '' }) })
      if (after.kind === 'ended') last = after
    }
    const result = end.kind === 'overdue' ? 'overdue' : end.kind === 'failed' || (end.kind === 'ended' && end.state === 'failed') ? 'failed' : 'done'
    await finish(this.ctx, this.start, this.services, { result, output, problem: problemOfRun(end), observationIds })
    // The engine offers this step to an operator, who can let it go again
    if (end.kind === 'failed') throw end.cause
    return { result, end: last && { step: last.step, result: last.result, message: last.message } }
  }

  /** The record says it before anything is done: what is pinned, nobody has asked. */
  private async tellPins(): Promise<void> {
    const { pins } = this.start.trial ?? {}
    if (!pins) return
    await this.durable('@pins', async () => {
      await this.services.journal.hasPins(this.scope, { steps: Object.keys(pins.steps), reads: Object.keys(pins.reads) })
      return null
    })
  }

  /** The text that began it can hurt somebody, and a person says whether it is worked on. Null: it is. */
  private async waitsForWord(deadline: Date): Promise<Failed | Overdue | null> {
    const word = await letIn(this.ctx, this.start, this.checked.workflow.title, this.services, deadline)
    if (word === 'overdue') return OVERDUE
    if ('problem' in word) return this.failing('@not-let-in', word.problem)
    this.allowed = word.allowed
    return null
  }

  /**
   * What the runs before have kept, when the package takes it by its name. The run holds on to it, however long it takes: a step that wants
   * to know what is there by now looks for itself. A run that repeats another one goes on with what that one has found, because that one may have
   * changed it since. Gives why the run cannot begin.
   */
  private async findKept(): Promise<Failed | null> {
    const { workflow, keptNames } = this.checked
    if (keptNames.size === 0) return null
    const { areaId, caseId } = this.scope
    try {
      this.kept = await this.durable('@kept', async signal => {
        const before = this.start.repeats && this.services.repeats ? await this.services.repeats.keptBefore(this.start) : null
        const values = [...keptNames].filter(name => !before?.names.includes(name)).map(name => {
          const key = this.keyOfKept(name)
          if ('problem' in key) throw key.problem
          return { name, is: workflow.kept![name]!, key: key.value }
        })
        const found = values.length === 0 ? { values: {}, found: [] } : await this.services.kept.find(this.keptPlace, values)
        if ('refused' in found) throw new StepProblem(found.refused, found.says)
        if (before) {
          for (const name of keptNames) if (before.names.includes(name) && Object.hasOwn(before.values, name)) found.values[name] = before.values[name]!
          found.found.push(...before.found.filter(name => keptNames.has(name)))
        }
        // the rules of the area can hide something by now that they let through when it was kept
        const { value, ...note } = await this.services.content.check({ areaId, caseId, place: 'from_outside', value: found.values }, signal)
        await writeNote(this.start, this.services, this.actor, null, 'from_outside', note)
        if (note.verdict === 'refuse') throw new StepProblem('content_refused', 'The rules of the area do not let this run use what earlier runs have kept.')
        await this.services.record.append({ scope: this.scope, actor: this.actor, eventKey: '@kept', event: { type: 'kept.found', v: 1, names: [...keptNames], found: found.found, values: value as JsonObject } })
        return value as JsonObject
      })
      return null
    } catch (error) {
      if (StepFailed.is(error)) return asFailed('@kept', error).failed
      throw error
    }
  }

  /**
   * Who the person is for whom the run works, when the workflow says something of them. The run holds on to it, so that all its steps speak of the
   * same. Somebody of whom nothing is known, and nobody, are both no reason to stop here: the expression that needs them says so.
   */
  private async findPerson(): Promise<Failed | null> {
    if (!this.checked.namesPerson) return null
    const { areaId, caseId } = this.scope
    try {
      const person = await this.durable('@person', async (signal) => {
        const found = (await this.services.people?.of(this.start)) ?? null
        if (found === null) return null
        // the number is ours, and says nothing by itself
        const { value, ...note } = await this.services.content.check({ areaId, caseId, place: 'from_outside', value: { name: found.name, email: found.email } }, signal)
        await writeNote(this.start, this.services, this.actor, null, 'from_outside', note)
        if (note.verdict === 'refuse') throw new StepProblem('content_refused', 'The rules of the area do not let this run use who its person is.')
        return { id: found.id, ...(value as { name: string | null; email: string | null }) }
      })
      this.run = { ...this.run, person }
      return null
    } catch (error) {
      if (StepFailed.is(error)) return asFailed('@person', error).failed
      throw error
    }
  }

  /** What a rule decides about: the true values, also of the person of the run. */
  async forRule(input: JsonObject): Promise<Known<JsonObject> & { run: NonNullable<ExprValues['run']> }> {
    const { person, ...run } = this.run
    const known = await knownValues<JsonObject>(this.services.content, this.scope, person ? { input, person: { ...person } } : { input }, KINDS_FOR_WORK)
    const { input: value, person: whole } = known.value
    return { ...known, value: value as JsonObject, run: { ...run, ...(whole !== undefined && { person: whole as unknown as RunPerson }) } }
  }

  get keptPlace(): KeptPlace {
    return { scope: this.scope, package: this.checked.pkg.manifest.name, workflow: this.start.workflow, startedAt: this.start.startedAt }
  }

  /** Which value of a name this run means. Null: all runs share one. */
  keyOfKept(name: string, step?: RememberStep, frame?: Frame): Read<string | null> {
    const own = step && frame && step.key !== undefined ? this.expression(step, frame, 'key') : null
    if (own) return 'problem' in own ? own : { value: textOf(own.value), rests: own.rests }
    const part = this.checked.keyOfKept(name)
    if (part === null) return { value: null, rests: [] }
    const result = evaluate(part.checked, { input: this.start.input, run: this.run })
    return result.ok ? { value: textOf(result.value), rests: this.start.rests?.input ?? [] } : { problem: notReadable(['kept', name, 'key'], result.problem) }
  }

  /**
   * A try that begins in the middle: the steps before the chosen one count as done, with the results of the earlier try, and stand in the
   * record as done without a begin. Whatever that one did not do to its end is done now. What it had read is not read again before an action,
   * because that belongs to the other run. Gives why the run cannot begin, when that try is gone.
   */
  private async takeOver({ runId, step }: NonNullable<Trial['from']>, { stretch }: Frame): Promise<Failed | null> {
    const { tries, journal } = this.services
    const order = this.checked.orderIn(this.checked.workflow.steps)
    const before = this.checked.notAfter(step) ?? []
    const inside = new Map(before.map(one => [one.id, [one, ...stepsInside(one)]]))
    const ends = new Map(before.map(one => [one.id, endsIn(one)]))
    const allBefore = this.checked.allBefore(step)
    const work = this.durable('@from', async () => {
      const found = tries ? await tries.stepsOf(this.scope, runId, [...new Set([...inside.values()].flat().map(({ id }) => id).concat(...ends.values()))]) : []
      const byId = new Map(found.map(one => [one.id, one]))
      // It ended there, so nothing behind it may be done. Whoever begins behind it wants to go past it
      const isOver = (id: string): boolean => !allBefore.has(id) && ends.get(id)!.some(one => 'output' in (byId.get(one)?.result ?? {}))
      // a step that comes after one that is done now is done now too. Each is looked at once: there are more ways through a workflow than time
      const seen = new Map<string, boolean>()
      const isTaken = (id: string): boolean => {
        if (!seen.has(id)) seen.set(id, byId.has(id) && !('failed' in byId.get(id)!.result) && !isOver(id) && order.get(id)!.every(isTaken))
        return seen.get(id)!
      }
      const all = before.filter(({ id }) => isTaken(id)).flatMap(({ id }) => inside.get(id)!)
      const taken = all.flatMap(({ id, kind }) => (byId.has(id) ? [{ ...byId.get(id)!, kind }] : []))
      if (taken.length > 0) await tries!.takeKept(this.scope, runId, all.map(({ id }) => id))
      for (const { id, kind, result } of taken) {
        const output = 'output' in result ? (result.output as Json) : null
        await journal.stepEnds(this.scope, { key: id, id, kind, retries: 0, result: 'output' in result ? 'done' : 'failed' in result ? 'failed' : 'skipped', output, problem: null, observationIds: [] })
      }
      return taken as unknown as Json[]
    })
    const done = await work.catch((error: unknown) => {
      if (StepFailed.is(error)) return asFailed('@from', error).failed
      throw error
    })
    if (!Array.isArray(done)) return done as Failed
    const byId = new Map((done as unknown as DoneBefore[]).map(one => [one.id, one]))
    for (const [id, all] of inside) {
      const own = byId.get(id)
      if (own) stretch.kept.set(id, { end: own.end, took: null, steps: all.map(({ id: one }) => ({ id: one, result: byId.get(one)?.result ?? { skipped: true }, rests: [], passed: [], end: byId.get(one)?.end })) })
    }
    return null
  }

  /** A run that repeats another one: what that one had done before the chosen step. Gives why the run cannot begin, when it is gone. */
  private async repeatBefore(): Promise<Failed | null> {
    const { start, scope, services: { repeats: support, journal, content } } = this
    const { repeats } = start
    if (!repeats?.from) return null
    try {
      const taken = await this.durable('@from', async signal => {
        if (!support) throw new StepProblem('cannot_run', 'No run repeats another one here.')
        const { steps, input } = await support.takenBy(start)
        // the rules of the area can hide something by now that they let through when it was done
        const { value, ...note } = await content.check({ areaId: scope.areaId, caseId: scope.caseId, place: 'from_outside', value: steps.map(({ output }) => output), about: { run: scope.runId, workflow: start.workflow } }, signal)
        await writeNote(start, this.services, this.actor, null, 'from_outside', note)
        if (note.verdict === 'refuse') throw new StepProblem('content_refused', 'The rules of the area do not let this run use what the run before has found.')
        const looked = steps.map((step, index) => ({ ...step, output: (value as Json[])[index]! }))
        await journal.takesOver(scope, repeats.runId, looked)
        return { steps: looked, input } as unknown as JsonObject
      })
      const { steps, input } = taken as unknown as { steps: TakenStep[]; input: JsonObject | null }
      this.before = new Map(steps.map(step => [step.key, step]))
      if (input && repeats.from.length === 1) this.inputByPerson = { key: repeats.from[0]!, input }
      return null
    } catch (error) {
      if (StepFailed.is(error)) return asFailed('@from', error).failed
      throw error
    }
  }

  /** The run before has done this step, and all that others can see of what is inside of it. It counts as done here, as if the run had done it itself. */
  private hasFromBefore(step: Step, frame: Frame): { kind: 'finished' | 'skipped' } {
    const { stretch } = frame
    // what is inside first, as when it was done: whoever comes first has read what the others only use
    for (const list of listsSeenFrom(step)) for (const one of list) this.hasFromBefore(one, frame)
    const key = placeInLoops(step, frame)
    const { result, output, observationIds } = this.before.get(key) ?? { result: 'skipped', output: null, observationIds: [] }
    const rests = together(frame.because, observationIds, result === 'failed' ? this.restsOfAll(step, frame) : [])
    frame.steps[step.id] = result === 'done' ? { output } : result === 'failed' ? { failed: true } : { skipped: true }
    frame.rests.set(step.id, rests)
    frame.passed.set(step.id, result !== 'skipped' && (this.checked.canStop(step) || this.checked.canStopOnFailure(step)) ? rests : [])
    broughtBy(step.id, rests, stretch)
    if (result === 'done') for (const id of observationIds) if (!this.seenBy.has(id)) this.seenBy.set(id, [step.id, ...frame.items].join('/'))
    if (result !== 'skipped' && this.checked.acts(step)) hasActed(step.id, stretch)
    this.begun.set(key, 1)
    const kind = result === 'skipped' ? 'skipped' : 'finished'
    stretch.ended.set(step.id, kind)
    return { kind }
  }

  /**
   * Does the steps of a stretch, and goes back when an action met data that has changed since it was read (KDL-4): the step that read it is
   * done once more, with everything that took something else from it than now. The others keep their results, so no person is asked the same
   * thing again.
   */
  async stretch(frame: Frame): Promise<ListEnd> {
    const { steps, back, allowed } = frame.stretch
    for (;;) {
      const end = await this.list(steps, frame)
      if (end.kind !== 'back') return end
      putBack(frame)
      // something that stood beside the action was done since it looked
      const over = this.changedAfter(back, frame)
      if (over.length > 0) {
        try {
          await this.untilAllowed(`${end.step}@back-over`, end.problem, frame.stretch.retries, over)
        } catch (error) {
          if (StepFailed.is(error)) return asFailed(end.step, error).failed
          throw error
        }
      }
      layAside(this.again(back, frame).again, step => (back.has(step.id) ? null : this.tookOf(step, frame)), frame)
      back.clear()
      allowed.clear()
    }
  }

  /** All that takes something from these steps, and these steps. */
  private again(first: ReadonlySet<string>, { stretch, steps }: Frame): ReturnType<CheckedWorkflow['again']> {
    return this.checked.again(stretch.steps, first, id => 'failed' in (steps[id] ?? {}))
  }

  /** Which steps have changed something outside with what they took from these ones, or because of it. A run does not go back over that by itself. */
  private changedAfter(first: ReadonlySet<string>, frame: Frame): string[] {
    const { acted, allowed } = frame.stretch
    const { again, unsure } = this.again(first, frame)
    return [...new Set([...again, ...unsure])].filter(id => acted.has(id) && !allowed.has(id))
  }

  /** Every value that a step took from the file. Null: it is done once more in any case, because it holds others or has failed, because it reads, or because it only calculates. */
  private tookOf(step: Step, frame: Frame): string | null {
    if (isLoop(step) || ['choose', 'parallel', 'read', 'data'].includes(step.kind) || (step.kind === 'remember' && step.look !== undefined) || (step.kind === 'keep-in-knowledge' && (step.look !== undefined || step.items !== undefined)) || 'failed' in (frame.steps[step.id] ?? {})) return null
    const values = this.values(frame)
    return JSON.stringify(this.checked.ownParts(step).map(part => {
      const { form, checked } = part
      const result = form === 'expression' ? evaluate(checked as Part<'expression'>['checked'], values) : form === 'template' ? evaluateTemplate(checked as Part<'template'>['checked'], values) : evaluateValue(checked as Part<'value'>['checked'], values)
      // a condition about a sign says nothing about the value, and another value has another sign
      return result.ok ? [result.value, form === 'expression' && this.signsFor(part, frame)] : null
    }))
  }

  /**
   * An action met data that has changed. Where the run goes back to, and what was changed outside since. Null: the data was read outside of
   * this stretch. It is asked in a durable step, because what stands beside the action goes on meanwhile.
   */
  wayBack({ step, frame }: Work, changed: readonly string[]): { readAgain: string[]; over: string[]; retries: number } | null {
    const readAgain = readersOf(changed, frame.stretch)
    return readAgain && { readAgain, over: this.changedAfter(new Set([...readAgain, step.id]), frame), retries: this.ctx.retries }
  }

  /** Sends the run back. After two times, or when something was changed outside since the data was read, a person decides about that. */
  async sendBack({ step, name, frame }: Work, { readAgain, over, message, retries }: { readAgain: string[]; over: string[]; message: string; retries: number }): Promise<Back> {
    const place = placeInLoops(step, frame)
    const times = this.sentBack.get(place) ?? 0
    const problem = { code: DATA_CHANGED, message, details: { readAgain } }
    const isOften = times >= MOST_BACK
    const seen = isOften || over.length > 0 ? await this.untilAllowed(`${name.key}@back`, problem, retries, over) : retries
    this.sentBack.set(place, isOften ? 1 : times + 1)
    const { stretch } = frame
    stretch.retries = Math.max(stretch.retries, seen)
    for (const id of over) stretch.allowed.add(id)
    for (const id of [...readAgain, step.id]) stretch.back.add(id)
    return { kind: 'back', problem, step: name.key }
  }

  /** Fails, until a person lets the run go on from here. Tells how often one had let it go on by then. */
  private untilAllowed(key: string, problem: Problem, retries: number, over: readonly string[]): Promise<number> {
    return this.durable(key, async () => {
      if (this.ctx.retries > retries) return this.ctx.retries
      const why = over.length > 0 ? `Since then the run has changed something with it (${over.slice(0, 5).join(', ')}${over.length > 5 ? ', …' : ''}), so it does not read again by itself.` : `The run has read it again ${MOST_BACK} times already.`
      throw new StepProblem(DATA_CHANGED, `${problem.message} ${why}`)
    })
  }

  /** Does the steps of a list in their order, side by side where nothing stands between them. */
  async list(steps: readonly Step[], frame: Frame): Promise<ListEnd | Back> {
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
          const before = order.get(step.id)!
          const from = Math.max(frame.from, this.ctx.now().getTime(), ...before.map((id) => frame.endedAt.get(id) ?? 0))
          const end = await this.step(step, { ...frame, from }, before)
          frame.endedAt.set(step.id, Math.max(from, this.ctx.now().getTime()))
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
    return stopThatCounts<StepEnd>(steps.flatMap(({ id }) => ends.get(id) ?? [])) ?? { kind: 'finished' }
  }

  /** `before`: the steps that this one waits for. */
  private async step(step: Step, list: Frame, before: readonly string[]): Promise<StepEnd> {
    const { stretch, passed } = list
    // It is done at all because the run did not end or fail in one of them
    const went = together(...before.map(id => passed.get(id) ?? []))
    const around: Frame = went.length === 0 ? list : { ...list, because: together(list.because, went) }
    const goesOn = (own: readonly string[]) => passed.set(step.id, together(went, own))
    const kept = stretch.kept.get(step.id)
    if (kept) {
      stretch.kept.delete(step.id)
      if (kept.took === null || kept.took === this.tookOf(step, around)) {
        const end = takeUp(kept, this.restsOfAll(step, around), around)
        goesOn(passed.get(step.id) ?? [])
        return end
      }
      forget(step.id, stretch)
    }
    const place = placeInLoops(step, around)
    if (this.before.has(place) && !this.begun.has(place)) {
      const end = this.hasFromBefore(step, around)
      goesOn(passed.get(step.id) ?? [])
      return end
    }
    const keyOf = (time: number) => (time === 0 ? place : `${place}/back-${time}`)
    let times = this.begun.get(place) ?? 0
    // Done because of a failure that does not count any more: whom it asked and what it started then was for that failure
    while (this.ctx.isUndone(keyOf(times))) times++
    this.begun.set(place, times + 1)
    const key = keyOf(times)
    const name: StepName = { key, id: step.id, kind: step.kind, retries: this.ctx.retries }
    const when = step.when === undefined ? ({ value: true, rests: [] } as const) : await this.condition(`${key}@when`, step, around, 'when')
    const work: Work = { step, name, frame: 'value' in when && when.rests.length > 0 ? { ...around, because: together(around.because, when.rests) } : around }
    try {
      const done = 'problem' in when ? await this.refuse(work, when.problem) : when.value ? ((await this.pinned(work, place)) ?? (await doStep(this, work))) : await this.skip(work)
      if (done.kind === 'skipped') {
        goesOn(this.checked.canStop(step) ? work.frame.because : [])
        stretch.ended.set(step.id, 'skipped')
        return done
      }
      if (done.kind === 'overdue' || done.kind === 'back') {
        const problem = done.kind === 'back' ? done.problem : { code: 'overdue', message: 'The time of the run was over.' }
        await this.durable(`${key}@canceled`, () => this.services.journal.stepEnds(this.scope, { ...name, result: 'canceled', output: null, problem, observationIds: [] }))
        return done
      }
      if (done.kind === 'done') {
        around.steps[step.id] = { output: done.output }
        if (step.kind === 'agent' || step.kind === 'ask') this.written.add(done.output, this.ctx.now())
        around.rests.set(step.id, done.rests)
        // it could have failed with this input, and then the run would have ended
        const cameBy = together(done.passed ?? [], this.checked.canStopOnFailure(step) ? this.restsOfAll(step, work.frame) : [])
        goesOn(cameBy)
        // Also what it read and does not hand on: what comes after rests on that too, when the run could have stopped in it
        broughtBy(step.id, together(done.rests, cameBy), stretch)
        for (const id of done.rests) if (!this.seenBy.has(id)) this.seenBy.set(id, [step.id, ...around.items].join('/'))
        stretch.ended.set(step.id, 'finished')
        return { kind: 'finished' }
      }
      return done
    } catch (error) {
      const inside = error instanceof InsideFailed ? error : StepFailed.is(error) ? asFailed(key, error) : null
      if (inside === null) throw error
      const { own: problem, report: output } = inside
      if (step.kind === 'action' && problem.code === 'action_unknown') hasActed(step.id, stretch)
      const ofInner = await this.durable(`${key}@failed`, async () => {
        await this.services.journal.stepEnds(this.scope, { ...name, result: 'failed', output, problem, observationIds: [] })
        return work.innerRun === undefined ? [] : this.whyItFailed(work.innerRun)
      })
      const own = together(this.restsOfAll(step, work.frame), work.why ?? [])
      const { failed } = inside
      const rests = failed.rests && ofInner && together(own, failed.rests, ofInner)
      const end = await this.afterFailure(work, around, { ...failed, rests })
      // it may have failed before it came to an `end` or a `wait` in it
      if (end.kind === 'finished') goesOn(together(passedIn(listsSeenFrom(step).flat(), around), hasStop(step) ? (rests ?? own) : []))
      return end
    }
  }

  /** The observations for which a run that this one started has failed. Null: data had changed since it was read. */
  private async whyItFailed(runId: string): Promise<string[] | null> {
    const end = await this.services.runs.resultOf(this.scope.areaId, runId)
    return end?.problem?.code === DATA_CHANGED ? null : (end?.observationIds ?? [])
  }

  /** The answer of this step is pinned in this try: it stands there, and the step is not done. Null: it is not pinned. */
  private async pinned(work: Work, place: string): Promise<Done | null> {
    const steps = this.start.trial?.pins?.steps
    if (!steps || !Object.hasOwn(steps, place)) return null
    const kept = await this.durable<{ overdue: true } | { output: Json; rests: string[] }>(work.name.key, async signal => {
      if (this.isOver(work.frame)) return { overdue: true }
      return this.writeDone(work, await this.looked(work, 'from_outside', steps[place]!, signal), [])
    })
    return 'overdue' in kept ? OVERDUE : { kind: 'done', ...kept }
  }

  private async skip(work: Work): Promise<{ kind: 'skipped' } | Overdue> {
    const kept = await this.durable(work.name.key, async () => {
      if (this.isOver(work.frame)) return { overdue: true }
      await this.services.journal.stepEnds(this.scope, { ...work.name, result: 'skipped', output: null, problem: null, observationIds: [] })
      return { overdue: false }
    })
    if (kept.overdue) return OVERDUE
    leftOut([work.step], work.frame, work.frame.because)
    return { kind: 'skipped' }
  }

  /** What answers a failure can use as much as one value more, also when the run has failed because it holds too much. */
  private roomAfter(frame: Frame): number {
    return Math.max(HELD_LIMIT, heldBy(frame, this.start.input)) + VALUE_LIMIT
  }

  private async afterFailure({ step }: Work, frame: Frame, failed: Failed): Promise<StepEnd> {
    const how = step.kind === 'end' ? 'stop' : (step.on_failure ?? 'stop')
    if (how === 'stop') return failed
    // What is done now is done because the step was begun, and failed with this input. When data had changed, an action that rests on it too
    // would only meet the same change again
    const rests = failed.rests ?? frame.because
    frame.steps[step.id] = { failed: true }
    frame.rests.set(step.id, rests)
    leftOut([step], frame, rests)
    const { stretch } = frame
    // It may have read something itself before it failed, and nothing that comes after can read that again
    broughtBy(step.id, rests, stretch)
    const goesOn = (): StepEnd => {
      stretch.ended.set(step.id, 'finished')
      return { kind: 'finished' }
    }
    if (how === 'continue') return goesOn()
    const own = newStretch(how.steps, { stretch, holder: step.id })
    const end = await this.stretch({ ...frame, room: this.roomAfter(frame), because: rests, stretch: own })
    // for the steps that come after, what these ones read came from here
    broughtBy(step.id, [...own.readBy.keys()], stretch)
    // When these steps fail too, the first failure is the one that a person has to know
    if (end.kind === 'failed') return { ...failed, rests: failed.rests && end.rests && together(failed.rests, end.rests) }
    if (end.kind !== 'finished') return end
    return how.then === 'stop' ? { ...failed, rests: failed.rests && together(failed.rests, passedIn(how.steps, frame)) } : goesOn()
  }

  // --- Durable steps ----------------------------------------------------------------------------------------------------------------------

  /**
   * A durable step. A `StepProblem` ends it, unless it says that another attempt may go better and the package allows one. Every other error
   * is none of the step: it is tried again a few times, because all that is done in here can be begun twice. While the database or the object
   * store is away, it waits. `nth`: which of its attempts this is, from 1.
   */
  durable<T extends Json>(key: string, work: (signal: AbortSignal, nth: number) => Promise<T>, { attempts = 1, waitMs = 1_000, timeoutMs = 60_000 }: Tries = {}): Promise<T> {
    let failures = 0
    return this.ctx.step(
      key,
      async (_attempt, signal) => {
        try {
          return await work(signal, failures + 1)
        } catch (error) {
          if (error instanceof StepProblem && !(error.again && ++failures < attempts)) throw error
          if (NotNow.is(error)) throw error
          const message = error instanceof Error ? error.message : String(error)
          throw isDown(error) || isKeyAway(error) ? new NotNow(message) : new NothingHappened(message)
        }
      },
      { timeoutMs, attempts: attempts + SPARE_ATTEMPTS, backoffMs: waitMs, retryOn: 'before_effect' },
    )
  }

  /**
   * A durable step that lets something begin. While a person has stopped it, the run waits here and begins nothing; whoever lets it go on, lets
   * it go on from here (RTM-10). When the time of the run is over, nothing begins, and it gives null. The clock and the stops are asked in here
   * and nowhere else, so a restart finds the same answers.
   *
   * `place`: where it waits at a stop. Parts of a step that begin side by side have a place each, because only one can wait at a place.
   */
  async begin<T extends Json>(work: Work, key: string, act: (signal: AbortSignal, nth: number) => Promise<T>, tries?: Tries, place = work.name.key): Promise<{ value: T } | null> {
    const { frame, name } = work
    let step = place
    for (let waited = 0; ; waited++) {
      const kept = await this.durable(
        waited === 0 ? key : `${key}@after-stop-${waited}`,
        async (signal, nth): Promise<{ value: T } | { overdue: true } | { stopId: string; place?: string }> => {
          if (this.isOver(frame)) return { overdue: true }
          const stop = await this.services.stops.covering(this.stopQuestion(work), { scope: this.scope, step, again: waited > 0 })
          return stop ? { stopId: stop.stopId, ...(step !== name.key && { place: step }) } : { value: await act(signal, nth) }
        },
        tries,
      )
      if ('value' in kept) return kept
      if ('overdue' in kept) return null
      // a run that waits since an older version of the Runtime, which knew only one place, is told there
      step = kept.place ?? name.key
      await untilContinued(this.ctx, kept.stopId, step, frame.deadline)
    }
  }

  /** The first durable step of a step: it writes that the step begins, and does `act`. Null: the time of the run is over. */
  first<T extends Json>(work: Work, input: Read<Json>, act: (signal: AbortSignal, nth: number) => Promise<T>, tries?: Tries): Promise<{ value: T } | null> {
    return this.begin(
      work,
      work.name.key,
      async (signal, nth) => {
        await this.services.journal.stepBegins(this.scope, { ...work.name, input: 'value' in input ? input.value : null })
        if ('problem' in input) throw input.problem
        // the case is decided at an `end`, whatever the run holds
        const full = work.step.kind === 'end' ? null : whyFull(work.frame, this.start.input)
        if (full) throw full
        return act(signal, nth)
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
      case 'keep-in-knowledge':
        return { ...question, connection: step.connection }
      case 'agent':
      case 'improve':
      case 'plan':
      case 'computer':
      case 'workbench':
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
    // an action has happened, and a failure would say that it has not
    if (work.step.kind !== 'action') mustNotBeTooLarge(output)
    const kept = await this.services.journal.stepEnds(this.scope, { ...work.name, result: 'done', output, problem: null, observationIds: together(work.frame.because, rests) })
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
  async failing(key: string, problem: StepProblem, rests?: readonly string[]): Promise<Failed> {
    try {
      return await this.fails(key, problem)
    } catch (error) {
      if (StepFailed.is(error)) return asFailed(key, error, rests).failed
      throw error
    }
  }

  /** Aborts `work` after the longest time of one attempt. `says`: what a person reads then. */
  async within<T>(timeoutMs: number, signal: AbortSignal, says: { message: string; again: boolean }, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const { clock } = this.services
    const [over, done] = [new AbortController(), new AbortController()]
    void timeLimit(clock, timeoutMs, done.signal).then(() => over.abort(new Error('It took too long')), () => {})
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
   * Looks at a value that a person or a system gave, or that goes to a system (SHP-3), and writes down what was found. Only what comes back
   * goes on: what the area hides is hidden in it. `sent`: what the system was given before it said this, with its signs.
   */
  async looked(work: Work, place: 'input' | 'from_outside' | 'to_system', value: Json, signal: AbortSignal, sent?: Json): Promise<Json> {
    const { areaId, caseId } = this.scope
    const { value: checked, ...note } = await this.services.content.check({ areaId, caseId, place, value, about: { run: this.scope.runId, workflow: this.start.workflow }, ...(sent !== undefined && { sent }) }, signal)
    return this.noted(work, place, checked, note)
  }

  /** An answer whose files belong to the run now. The answer is that of a function of the customer, so one that nobody can keep is a failure that they hear of. */
  async keptFiles({ step, name }: Work, connection: string, { output, files }: { output: Json; files?: CameAlong[] }, signal: AbortSignal): Promise<Json> {
    if (!files || !('output' in step) || !step.output) return output
    const { cameAlong, clock } = this.services
    const from = { key: JSON.stringify([connection, name.key, this.ctx.retries]), requestKey: name.key, connection }
    const kept = await keptInAnswer({ cameAlong, clock }, { scope: this.scope, tool: step.id, schema: step.output as DataSchema, from, signal }, { output, files, notes: [] })
    if (kept.notes.length > 0) throw new StepProblem('file_not_kept', `The function has made a file that cannot be kept. ${kept.notes.join(' ')}`)
    return kept.output ?? null
  }

  /** The second part, for a value that was looked at where it came in. */
  async noted(work: Work, place: 'input' | 'from_outside' | 'to_system', checked: Json, note: ContentNote): Promise<Json> {
    const { refusedBy } = note
    await writeNote(this.start, this.services, this.actor, work.name.key, place, note)
    const harmful = (note.harms ?? []).filter(({ rule }) => rule === 'refuse')
    if (note.verdict === 'ask' && place === 'to_system') throw new StepProblem('content_refused', 'A person has to allow that this leaves, and nobody is asked for it here.')
    if (note.verdict === 'refuse') throw new StepProblem('content_refused', refusedBy ? `The check "${refusedBy.name}" does not let this go on${withReason(refusedBy)}` : `The rules of the area do not let this go on${harmful.length > 0 ? `, because it has ${wordsForHarms(harmful)}` : ''}.`)
    return checked
  }

  /** Takes back what the run waits for: approvals and questions of people, and runs that it started. */
  private async withdraw(reason: string): Promise<void> {
    const { areaId, runId } = this.scope
    await this.services.approvals.withdraw(areaId, runId, reason)
    await this.services.runs.cancelAll(areaId, runId, reason)
  }

  // --- Values of the file -----------------------------------------------------------------------------------------------------------------

  /** What the expressions of a step can use. */
  values(frame: Frame) {
    const { steps, item, index } = frame
    return { input: this.start.input, steps, run: this.run, kept: this.kept ?? {}, ...(index !== undefined && { item, index }) }
  }

  /** What a later action is done with, once this step has given `output`, and on what that rests. Null: it needs something else that nobody has yet. */
  inputWith(action: Step, frame: Frame, id: string, output: Json): { value: JsonObject; rests: string[] } | null {
    const part = this.checked.partOf('value', action, 'with')
    if (!part) return null
    const before = this.values(frame)
    const result = evaluateValue(part.checked, { ...before, steps: { ...before.steps, [id]: { output } } })
    return result.ok ? { value: result.value as JsonObject, rests: this.restsOf(part, frame) } : null
  }

  private restsOf(part: Pick<Part, 'steps' | 'item' | 'input'>, frame: Frame): string[] {
    return together(frame.because, ...part.steps.map(id => frame.rests.get(id) ?? []), (part.item && frame.rests.get(ITEM)) || [], (part.input && this.start.rests?.input) || [])
  }

  /** What a request says about who has seen these. Nothing, when one step brought them all. */
  seen(rests: readonly string[]): { seenBy?: SeenBy } {
    const known = rests.flatMap(id => (this.seenBy.has(id) ? [[id, this.seenBy.get(id)!] as const] : []))
    return new Set(known.map(([, who]) => who)).size > 1 ? { seenBy: Object.fromEntries(known) } : {}
  }

  /** What a step rests on with everything that it takes. */
  restsOfAll(step: Step, frame: Frame): string[] {
    return together(frame.because, ...this.checked.ownParts(step).map(part => this.restsOf(part, frame)))
  }

  expression(step: Step, frame: Frame, ...path: Array<string | number>): Read<Json> & { type?: string } {
    const part = this.checked.partOf('expression', step, ...path)!
    const result = evaluate(part.checked, this.values(frame))
    return result.ok ? { value: result.value, rests: this.restsOf(part, frame), type: result.type.kind } : { problem: notReadable(path, result.problem) }
  }

  /** What this part of the file takes from the run, when the area hides something of it. Null: it hides nothing. */
  private signsFor(part: Pick<Part, 'steps' | 'item' | 'input' | 'kept' | 'person'>, { steps, item }: Frame): JsonObject | null {
    const taken = { ...(part.person && this.run.person && { run: this.run }), ...(part.kept && this.kept && { kept: this.kept }), ...(part.input && { input: this.start.input }), ...(part.item && { item }), steps: Object.fromEntries(part.steps.flatMap(id => (steps[id] ? [[id, steps[id]]] : []))) }
    return [taken.input, taken.item, taken.kept, taken.run, ...Object.values(taken.steps)].some(holdsSigns) ? (taken as unknown as JsonObject) : null
  }

  /** What a step that calculates takes from the run with all these expressions together. `signs`: what is needed to know the hidden values in it, or null. */
  taken(step: Step, frame: Frame, places: ReadonlyArray<ReadonlyArray<string | number>>): { values: ExprValues; signs: JsonObject | null; rests: string[] } {
    const parts = places.map(path => this.checked.partOf('expression', step, ...path)!)
    const all = { steps: [...new Set(parts.flatMap(({ steps }) => steps))], item: parts.some(({ item }) => item), input: parts.some(({ input }) => input), kept: parts.some(({ kept }) => kept), person: parts.some(({ person }) => person) }
    return { values: this.values(frame), signs: this.signsFor(all, frame), rests: this.restsOf(all, frame) }
  }

  /** What the area hides is known to a condition, and only yes or no comes out of it. `key` names the durable step in which that happens. */
  async condition(key: string, step: Step, frame: Frame, ...path: Array<string | number>): Promise<Read<boolean>> {
    const part = this.checked.partOf('expression', step, ...path)!
    const all = this.values(frame)
    // the words of a problem hold no value (`expr/values.ts`)
    const decide = (values: ExprValues): { is: boolean } | { message: string } => {
      const result = evaluateCondition(part.checked, values)
      return result.ok ? { is: result.value } : { message: result.problem.message }
    }
    const signs = this.decidesOnSigns ? null : this.signsFor(part, frame)
    const decided = signs === null
      ? decide(all)
      : await this.durable(key, async () => {
          const { value } = await knownValues(this.services.content, this.scope, signs, KINDS_FOR_WORK)
          return decide({ ...all, ...value })
        })
    return 'is' in decided ? { value: decided.is, rests: this.restsOf(part, frame) } : { problem: notReadable(path, decided) }
  }

  text(step: Step, frame: Frame, ...path: Array<string | number>): Read<string> {
    const read = this.words(step, frame, ...path)
    return 'value' in read && read.value === null ? { ...read, value: 'null' } : (read as Read<string>)
  }

  /** A value that the text can be as a whole, such as a list of names. Null: a text that may be left out, and the run has nothing for it. */
  named(step: Step, frame: Frame, ...path: Array<string | number>): Read<Json> {
    const part = this.checked.partOf('template', step, ...path)!
    const result = evaluateTemplate(part.checked, this.values(frame))
    if (result.ok) return { value: result.value, rests: this.restsOf(part, frame) }
    return result.problem.code === 'missing' && path.at(-1) !== 'repository' ? { value: null, rests: this.restsOf(part, frame) } : { problem: notReadable(path, result.problem) }
  }

  /** Who must not answer a question, by their addresses. */
  never(step: AskStep, frame: Frame): Read<string[]> {
    const read = (step.never_by ?? []).map((template, index) => ({ template, ...this.named(step, frame, 'never_by', index) }))
    const broken = read.find((one) => 'problem' in one)
    if (broken && 'problem' in broken) return { problem: broken.problem }
    const all = read as Array<{ template: string; value: Json; rests: string[] }>
    const found = addressesOfNever(all)
    return 'says' in found ? { problem: new StepProblem('not_readable', found.says) } : { value: found.addresses, rests: together(...all.map(({ rests }) => rests)) }
  }

  /** The same, and null when the whole text is one value that is not there. */
  words(step: Step, frame: Frame, ...path: Array<string | number>): Read<string | null> {
    const part = this.checked.partOf('template', step, ...path)!
    const result = evaluateTemplate(part.checked, this.values(frame))
    return result.ok ? { value: typeof result.value === 'string' || result.value === null ? result.value : JSON.stringify(result.value), rests: this.restsOf(part, frame) } : { problem: notReadable(path, result.problem) }
  }

  /** The email and the people outside of a question, as they are when it is asked. `page`: the question itself, for whoever has no words of their own. */
  asking(step: AskStep, frame: Frame, page: string): Read<(askedAt: Date) => AskedWords> {
    if (!step.mail) return { value: () => ({}), rests: [] }
    const { pkg, workflow } = this.checked
    const times = timesOfAnswer(this.services.questions, this.scope.areaId, step.clock)
    const filled = (askedAt: Date) =>
      askedWords({ asks: step, at: (path) => this.checked.partOf('template', step, path)!.checked, values: this.values(frame), askedAt, times, timeZone: workflow.time_zone, page, from: pkg.manifest.title })
    // what is wrong with a value is wrong at every hour
    const now = filled(this.services.clock.now())
    if (!now.ok) return { problem: notReadable([now.path], now.problem) }
    return {
      value: (askedAt) => {
        const later = filled(askedAt)
        if (!later.ok) throw notReadable([later.path], later.problem)
        return later.words
      },
      rests: this.restsOfAll(step, frame),
    }
  }

  /** The value of `with` or `output`. Without one in the file, it is empty. */
  value(part: Part<'value'> | null, frame: Frame, into?: DataSchema, field: 'with' | 'output' | 'fields' = 'output'): Read<JsonObject> {
    if (part === null) return { value: {}, rests: together(frame.because) }
    const result = evaluateValue(part.checked, this.values(frame))
    if (!result.ok) return { problem: notReadable([field, ...result.problem.path], result.problem) }
    return { value: (into ? writeInto(result.value, into) : result.value) as JsonObject, rests: this.restsOf(part, frame) }
  }

  /**
   * Whether words of a model stand in this value of the step, so that what goes out with it says so (docs/agents/written-by-ai.md). `field`: one of a
   * `with` alone. A text that nobody can read yet is none: the step fails at it anyway.
   */
  holdsAiText(step: Step, frame: Frame, form: 'value' | 'expression', field: string, name?: string): boolean {
    const part = this.checked.partOf(form, step, field)
    if (!part) return false
    const words = this.wordsOfAi()
    const checked = name === undefined || !('kind' in part.checked) || part.checked.kind !== 'object' ? part.checked : part.checked.fields.find(([one]) => one === name)?.[1]
    return checked !== undefined && holdsAiText(checked, this.values(frame), (text) => words.expression(step, text))
  }
  /** The fields of a `with` in which something stands that a model has given: a whole letter, or only the number of the customer whom an agent has chosen. */
  fieldsByAi(step: Extract<Step, { with?: unknown }>): string[] {
    const words = this.wordsOfAi()
    return Object.entries((step.with ?? {}) as JsonObject).flatMap(([name, value]) => (words.value(step, value) ? [name] : []))
  }
  private wordsOfAi(): AiWords {
    return (this.aiWords ??= aiWordsIn(this.checked.workflow, this.checked.pkg.workflows, (input) => (input === undefined ? this.wordsAbove.length > 0 : this.wordsAbove.includes(input))))
  }
  private aiWords: AiWords | null = null
  private get wordsAbove(): readonly string[] {
    return this.start.rests?.words ?? []
  }

  /** What its agents have written in their answers, and were given nowhere. An agent comes to the same again after a restart, so nothing of it is kept. */
  private readonly nowhere = new Set<string>()
  private readonly unread = new Map<string, UnreadAddress>()
  private readonly salutations = new Map<string, NonNullable<AgentStepResult['salutations']>[number]>()
  hasWritten({ nowhere, unread = [], salutations = [] }: Pick<AgentStepResult, 'nowhere' | 'unread' | 'salutations'>): void {
    for (const one of nowhere) this.nowhere.add(one)
    for (const one of salutations) this.salutations.set(`${one.kind} ${one.written}`, one)
    for (const one of unread) this.unread.set(one.phone ? phoneKey(one.address) : one.address, one)
  }
  /** When each text was written that a later step can send. */
  readonly written = new WrittenEarlier()
  /** What of it goes out with this action, in its texts. */
  nowhereIn(id: string, input: JsonObject): Pick<ActionRequest, 'nowhere'> {
    if (this.nowhere.size + this.salutations.size === 0) return {}
    const { title, description, input: schema } = this.checked.pkg.actions[id]!
    const { texts } = textsOfInput({ id, title, description }, schema, input)
    const nowhere: UnfinishedText[] = [...contactsOfTexts(texts, (written) => this.nowhere.has(written)), ...strayIn(texts, { texts: [] }).filter(({ written }) => this.nowhere.has(written))]
    for (const { path, text } of texts) for (const { kind = 'salutation', written, read, is, inField } of this.salutations.values()) if (text.includes(written.replace(/…$/u, ''))) nowhere.push({ kind, path, written, ...(read !== undefined && { read }), ...(is !== undefined && { is }), ...(inField && { inField }) })
    return nowhere.length === 0 ? {} : { nowhere }
  }

  /** To which of them it goes. Whoever sends something there asks a person first. */
  unreadIn(input: JsonObject): Pick<ActionRequest, 'unread' | 'insists'> {
    if (this.unread.size === 0) return {}
    const at = (key: string, path: string): UnreadAddress[] => (this.unread.has(key) ? [{ ...this.unread.get(key)!, path }] : [])
    const unread = [...addressesAt(input).flatMap(({ path, address }) => at(address, path)), ...phonesAt(input).flatMap(({ path, written }) => at(phoneKey(written), path))]
    return unread.length === 0 ? {} : { unread, insists: true }
  }

  /** One value of a step that is no `with`, such as the new value of what is kept. Null: nothing is there. */
  given(step: Step, frame: Frame, field: string, into?: DataSchema): Read<Json> {
    const part = this.checked.partOf('value', step, field)!
    const result = evaluateValue(part.checked, this.values(frame))
    if (result.ok) return { value: into ? writeInto(result.value, into) : result.value, rests: this.restsOf(part, frame) }
    const isMissing = field === 'only_if' && result.problem.code === 'missing' && result.problem.path.length === 0
    return isMissing ? { value: null, rests: this.restsOf(part, frame) } : { problem: notReadable([field, ...result.problem.path], result.problem) }
  }

  input(work: Work, into?: DataSchema): Read<JsonObject> {
    // whoever tries a draft wrote another input for this step, and `../tries` has looked at it
    if (this.inputByPerson?.key === placeInLoops(work.step, work.frame)) return { value: this.inputByPerson.input, rests: together(work.frame.because) }
    const { from } = this.start.trial ?? {}
    if (from?.input && from.step === work.step.id && work.frame.loops.length === 0) return { value: from.input, rests: together(work.frame.because) }
    return this.value(this.checked.partOf('value', work.step, 'with'), work.frame, into, 'with')
  }
}

const textOf = (value: Json): string => (typeof value === 'string' ? value : value === null ? '' : JSON.stringify(value))

/** `book/3`: a step by its id and its places in the loops around it. */
export const placeInLoops = ({ id }: Step, { loops }: Frame): string => [id, ...loops].join('/')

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
export async function finish(ctx: DurableContext, start: RunStart, services: InterpreterServices, ending: Omit<RunEnding, 'retries'>): Promise<void> {
  const { scope, parentRunId } = start
  await ctx.step(
    '@end',
    async () => {
      if (ending.result !== 'done') await services.approvals.withdraw(scope.areaId, scope.runId, 'The run is over.')
      await services.journal.runEnds(scope, { ...ending, retries: ctx.retries })
      if (parentRunId !== null) await tellParent(services, parentRunId, scope.runId, ctx.retries)
      return null
    },
    WRITING,
  )
}

/** The parent hears that the run is over, and reads by itself how. */
export async function tellParent(services: Pick<InterpreterServices, 'engine'>, parentRunId: string, runId: string, retries: number): Promise<void> {
  await services.engine.signal({ runId: parentRunId, name: runSignal(runId), signalId: `${runSignal(runId)}:${retries}`, value: null })
}

/** Writes down what a check of the content found. Without a finding there is no event. */
export async function writeNote({ scope }: RunStart, { record }: Pick<InterpreterServices, 'record'>, actor: Actor, step: string | null, place: 'input' | 'from_outside' | 'to_system', note: ContentNote): Promise<void> {
  if (!saysSomething(note)) return
  await record.append({ scope, actor, ...noteEvent(step, place, note) })
}
