/** What the parts of the interpreter hand to each other about one step, and how a step or a list of steps ends. */
import type { StepResult } from '@nexgile/agent-spec/expr'
import { listsInside, type Step } from '@nexgile/agent-spec/schema'
import type { Json, Problem, StepFailed } from '../contracts/index.ts'
import { sum } from '../models/decimal.ts'
import { problemOf, type StepProblem } from './problems.ts'
import type { StepName } from './services.ts'

/** Where a list of steps stands, and what its steps see. */
export interface Frame {
  /** The places in the loops around it, from the outside to the inside, counted from 1. */
  loops: readonly number[]
  /** What an expression can use. The steps of `choose` and `parallel` are seen outside too, those in a loop are not. */
  steps: Record<string, StepResult>
  item?: Json
  /** Counted from 0, as a package counts. */
  index?: number
  /** The observations that the result of a step rests on, by its id, and those of the item under `ITEM`. */
  rests: Map<string, readonly string[]>
  /** The observations for which this list is done at all: those of the conditions around it. */
  because: readonly string[]
  /** When the time of the run is over. Null for the steps of the workflow's `on_failure`: they come after it. */
  deadline: Date | null
}
export const ITEM = ''

/** One step at work. */
export interface Work<S extends Step = Step> {
  step: S
  name: StepName
  frame: Frame
  /** What its models cost so far. */
  costUsd: string
}

/** A value that was worked out from the file and the finished steps, with the observations that it rests on. */
export type Read<T> = { value: T; rests: readonly string[] } | { problem: StepProblem }

export interface Failed { kind: 'failed'; problem: Problem; /** The step that failed first. */ step: string; cause: Error }
/** A step `end` was reached. */
export interface Ended { kind: 'ended'; state: 'done' | 'failed'; result: string; message: string | null; step: string }
export interface Overdue { kind: 'overdue' }
export type ListEnd = { kind: 'finished' } | Failed | Ended | Overdue
export type StepEnd = ListEnd | { kind: 'skipped' }

/** What a kind of step gives back when it did not fail. A failure is thrown. */
export type Done = { kind: 'done'; output: Json; rests: readonly string[] } | Ended | Overdue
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

/** An event holds at most so many numbers of observations. */
const MOST_OBSERVATIONS = 10_000
export const together = (...all: ReadonlyArray<readonly string[]>): string[] => [...new Set(all.flat())].slice(0, MOST_OBSERVATIONS)

/** The engine gave a step up. */
export function asFailed(step: string, cause: StepFailed): InsideFailed {
  const problem = problemOf(cause)
  return new InsideFailed({ kind: 'failed', problem, step, cause }, problem)
}

/** Steps that were not done, with those inside them: an expression that asks for one is told so. */
export function leftOut(steps: readonly Step[], frame: Frame): void {
  for (const step of steps) {
    // What was done before the failure keeps its result
    frame.steps[step.id] ??= { skipped: true }
    if (step.kind !== 'each' && step.kind !== 'repeat') for (const inside of listsInside(step)) leftOut(inside.steps, frame)
  }
}

/** What an attempt of an agent cost, also when it failed. */
export const addCost = (work: Work, usd: string): void => {
  work.costUsd = sum([work.costUsd, usd])
}
