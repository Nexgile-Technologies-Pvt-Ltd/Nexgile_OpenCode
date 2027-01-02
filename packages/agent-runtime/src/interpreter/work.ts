/** What the parts of the interpreter hand to each other about one step, and how a step or a list of steps ends. */
import type { StepResult } from '@nexgile/agent-spec/expr'
import { listsInside, type Step } from '@nexgile/agent-spec/schema'
import { type Json, MOST_OBSERVATIONS, type Problem, type StepFailed } from '../contracts/index.ts'
import { problemOf, type StepProblem } from './problems.ts'
import type { StepName } from './services.ts'

/** Where a list of steps stands, and what its steps see. */
export interface Frame {
  /** The places in the loops around it, from the outside to the inside, counted from 1. */
  loops: readonly number[]
  /** Those of them that are places of an `each`. The rounds of a `repeat` come one after the other, so the later ones have seen what the earlier ones had. */
  items: readonly number[]
  /** What an expression can use. The steps of `choose` and `parallel` are seen outside too, those in a loop are not. */
  steps: Record<string, StepResult>
  item?: Json
  /** Counted from 0, as a package counts. */
  index?: number
  /** The observations that the result of a step rests on, by its id, and those of the item under `ITEM`. */
  rests: Map<string, readonly string[]>
  /** The observations for which this list is done at all: those of the conditions around it. */
  because: readonly string[]
  /** By a step that is over: the observations for which the run goes on after it, and did not end or fail there or before. */
  passed: Map<string, readonly string[]>
  /** When this list begins, and when each step that is over has ended. Steps side by side have a clock each, and the next one begins when those before it are over. */
  from: number
  endedAt: Map<string, number>
  /** How much its steps can use, when that is not the usual (`size.ts`). */
  room?: number
  /** When the time of the run is over. Null for the steps of the workflow's `on_failure`: they come after it. */
  deadline: Date | null
  stretch: Stretch
}

/**
 * A list that can go back to a step that read something, with the lists of its `choose` and `parallel` (KDL-4). It is the whole workflow, one
 * item or round of a loop, or the steps of an `on_failure`. Nothing goes back out of it.
 */
export interface Stretch {
  steps: readonly Step[]
  /** The stretch around it, and its step that holds this one. For the whole workflow, what the runs above have read. */
  outer: { stretch: Stretch; holder: string } | null
  /** By the number of an observation: the step in here that brought it. */
  readBy: Map<string, string>
  /** How each step ended that nothing has to be done for any more. */
  ended: Map<string, 'finished' | 'skipped'>
  /** The steps that have changed something outside, by themselves or by a step inside them. */
  acted: Set<string>
  /** What was done before the stretch went back and may still hold. */
  kept: Map<string, KeptStep>
  /** The steps that met data which has changed, and those that had read it. With one in here, the stretch goes back when nothing in it is at work any more. */
  back: Set<string>
  /** The steps that have changed something, and that a person lets the stretch go back over. */
  allowed: Set<string>
  /** How often a person had let the run go on when it was last sent back. A later one is about what was found since. */
  retries: number
}
/** A step, and the steps inside it that others can see. */
export interface KeptStep {
  end: 'finished' | 'skipped'
  /** The values that it had taken from the file. It holds only when they are the same again. Null: it takes nothing that is done again. */
  took: string | null
  steps: Array<{ id: string; result: StepResult; rests: readonly string[] | undefined; passed: readonly string[] | undefined; end: 'finished' | 'skipped' | undefined }>
}
export const newStretch = (steps: readonly Step[], outer: Stretch['outer'] = null): Stretch => ({
  steps, outer, readBy: new Map(), ended: new Map(), acted: new Set(), kept: new Map(), back: new Set(), allowed: new Set(), retries: 0,
})
/** Around a stretch whose steps can rest on this and never read it again. */
export const readBefore = (observations: Iterable<string>): NonNullable<Stretch['outer']> => ({ stretch: { ...newStretch([]), readBy: new Map([...observations].map(id => [id, ''])) }, holder: '' })
export const ITEM = ''
/** The code of a failure for the reason that data had changed since it was read. */
export const DATA_CHANGED = 'data_changed'

/** One step at work. */
export interface Work<S extends Step = Step> {
  step: S
  name: StepName
  frame: Frame
  /** The observations for which it fails when it fails now, beside those of what it takes from the file. */
  why?: readonly string[]
  /** The run that it has started. */
  innerRun?: string
}

/** A value that was worked out from the file and the finished steps, with the observations that it rests on. */
export type Read<T> = { value: T; rests: readonly string[] } | { problem: StepProblem }

/**
 * `step` is the one that failed first. `rests`: the observations for which it failed, with the conditions around it. Null: data had changed
 * since it was read, so what holds now is not known.
 */
export interface Failed { kind: 'failed'; problem: Problem; step: string; cause: Error; rests: readonly string[] | null }
/** A step `end` was reached. `rests`: the observations for which it was. */
export interface Ended { kind: 'ended'; state: 'done' | 'failed'; result: string; message: string | null; step: string; rests: readonly string[] }
export interface Overdue { kind: 'overdue' }
/** What the action rests on has changed, so the stretch goes back to the step that read it. */
export interface Back { kind: 'back'; problem: Problem; /** The name of the action. */ step: string }
export type ListEnd = { kind: 'finished' } | Failed | Ended | Overdue
export type StepEnd = ListEnd | Back | { kind: 'skipped' }

/** What a kind of step gives back when it did not fail. A failure is thrown. `passed`: the observations for which the run goes on after it. */
export type Done = { kind: 'done'; output: Json; rests: readonly string[]; passed?: readonly string[] } | Ended | Overdue | Back
export const OVERDUE: Overdue = { kind: 'overdue' }

/** A step failed because one inside it did. `own` is what is said about the outer step, `report` its output. */
export class InsideFailed extends Error {
  override readonly name = 'InsideFailed'
  constructor(
    readonly failed: Failed,
    readonly own: Problem,
    readonly report: Json = null,
  ) {
    super(own.message)
  }
}

export interface Tries {
  /** How often it is tried when a `StepProblem` says that another attempt may go better. */
  attempts?: number
  waitMs?: number
  timeoutMs?: number
}

/** All of them, each once. The gateway refuses an action that rests on a list of the full length. */
export const together = (...all: ReadonlyArray<readonly string[]>): string[] => [...new Set(all.flat())].slice(0, MOST_OBSERVATIONS)

/** The engine gave a step up. */
export function asFailed(step: string, cause: StepFailed, rests: readonly string[] = []): InsideFailed {
  const problem = problemOf(cause)
  return new InsideFailed({ kind: 'failed', problem, step, cause, rests: problem.code === DATA_CHANGED ? null : rests }, problem)
}

/** Steps that were not done, with those inside them: an expression that asks for one is told so. `rests`: the observations for which they were not. */
export function leftOut(steps: readonly Step[], frame: Frame, rests: readonly string[]): void {
  for (const step of steps) {
    // What was done before the failure keeps its result
    if (frame.steps[step.id] === undefined) {
      frame.steps[step.id] = { skipped: true }
      frame.rests.set(step.id, rests)
    }
    // and what was laid aside does not hold any more, because the run goes another way now
    frame.stretch.kept.delete(step.id)
    if (step.kind !== 'each' && step.kind !== 'repeat') for (const inside of listsInside(step)) leftOut(inside.steps, frame, rests)
  }
}

/** The observations for which the run goes on after these steps. */
export const passedIn = (steps: readonly Step[], { passed }: Frame): string[] => together(...steps.map(({ id }) => passed.get(id) ?? []))

// --- Going back ---------------------------------------------------------------------------------------------------------------------------

/** Remembers who brought an observation: the first step that rests on it, because everything else that does comes after that one. */
export function broughtBy(step: string, rests: readonly string[], stretch: Stretch): void {
  for (const id of rests) if (!isKnown(id, stretch)) stretch.readBy.set(id, step)
}
const isKnown = (observation: string, stretch: Stretch | undefined): boolean => stretch !== undefined && (stretch.readBy.has(observation) || isKnown(observation, stretch.outer?.stretch))

/** The steps to go back to. Null: one of these observations comes from outside of the stretch, and a loop cannot take another item in its middle. */
export function readersOf(changed: readonly string[], { readBy }: Stretch): string[] | null {
  const readers = changed.map(id => readBy.get(id))
  return readers.length === 0 || readers.includes(undefined) ? null : [...new Set(readers as string[])]
}

/** Remembers that a step has changed something outside, or may have. */
export function hasActed(step: string, { acted, outer }: Stretch): void {
  acted.add(step)
  if (outer) hasActed(outer.holder, outer.stretch)
}

/**
 * Before the steps of a stretch are done once more: forgets their results, and lays those aside that may still hold for the moment when their
 * turn comes. `again`: what takes something from the steps that are done once more. `tookOf` says which values a step took; null for one that
 * is done once more in any case.
 */
export function layAside(again: ReadonlySet<string>, tookOf: (step: Step) => string | null, { steps, rests, passed, stretch }: Frame): void {
  const { ended, kept, acted } = stretch
  const before = new Map(kept)
  kept.clear()
  const all: Array<{ step: Step; end: 'finished' | 'skipped' | undefined; took: string | null }> = []
  const walk = (some: readonly Step[]): void => {
    for (const step of some) {
      const end = ended.get(step.id)
      all.push({ step, end, took: before.get(step.id)?.took ?? (again.has(step.id) && end !== undefined ? tookOf(step) : null) })
      if (again.has(step.id) || end === undefined) for (const inside of listsSeenFrom(step)) walk(inside)
    }
  }
  walk(stretch.steps)
  for (const { step, end, took } of all) {
    if (end === undefined) continue
    if (again.has(step.id) && took === null) {
      forget(step.id, stretch)
      acted.delete(step.id)
    } else {
      kept.set(step.id, { end, took, steps: [step.id, ...idsInside(step)].flatMap(id => (steps[id] === undefined ? [] : [{ id, result: steps[id], rests: rests.get(id), passed: passed.get(id), end: ended.get(id) }])) })
    }
  }
  for (const { step } of all) {
    for (const id of [step.id, ...idsInside(step)]) {
      ended.delete(id)
      rests.delete(id)
      passed.delete(id)
      delete steps[id]
    }
  }
}

/** Puts back what is laid aside, as it was, when the stretch goes back once more before its turn has come. */
export function putBack({ steps, rests, passed, stretch: { kept, ended } }: Frame): void {
  for (const { steps: all } of kept.values()) {
    for (const { id, result, rests: seen, passed: went, end } of all) {
      steps[id] = result
      if (seen) rests.set(id, seen)
      if (went) passed.set(id, went)
      if (end) ended.set(id, end)
    }
  }
}

/** The step is done once more, so what it had read does not count any more. */
export function forget(step: string, { readBy }: Stretch): void {
  for (const [observation, reader] of readBy) if (reader === step) readBy.delete(observation)
}

/**
 * Gives back what was laid aside. What it rests on was read again in the meantime, in part: `now` says what the step rests on today, because
 * it was done under conditions that were decided anew.
 */
export function takeUp({ end, steps: all }: KeptStep, now: readonly string[], { steps, rests, passed, stretch }: Frame): { kind: 'finished' | 'skipped' } {
  const today = (seen: readonly string[]) => (seen.every(one => isKnown(one, stretch)) ? seen : together(seen.filter(one => isKnown(one, stretch)), now))
  for (const { id, result, rests: seen, passed: went, end: ended } of all) {
    steps[id] = result
    if (seen) rests.set(id, today(seen))
    if (went) passed.set(id, today(went))
    if (ended) stretch.ended.set(id, ended)
  }
  return { kind: end }
}

/** The lists inside a step whose results can be seen outside: not that of a loop. */
export const listsSeenFrom = (step: Step): Array<readonly Step[]> => listsInside(step).flatMap(({ steps, path }) => (isLoop(step) && path[0] === 'steps' ? [] : [steps]))
export const isLoop = ({ kind }: Step): boolean => kind === 'each' || kind === 'repeat'
export const stepsInside = (step: Step): Step[] => listsSeenFrom(step).flatMap(list => list.flatMap(one => [one, ...stepsInside(one)]))
const idsInside = (step: Step): string[] => stepsInside(step).map(({ id }) => id)
/** Each `end` in a step, also in a loop, and the step itself when it is one. */
export const endsIn = (step: Step): string[] => [...(step.kind === 'end' ? [step.id] : []), ...listsInside(step).flatMap(({ steps }) => steps.flatMap(endsIn))]
