/** The second depth of a run: every step with its state, its time and what its models cost, those inside of others below them. */
import { decimalOf, indexRun, type StepState } from './run-index.ts'
import type { RunEventView } from './types.ts'
import { placeOf, type Words } from './words.ts'

export interface StepLine {
  key: string
  title: string
  kind: string
  /** How deep it stands: 0 is the workflow itself. */
  depth: number
  /** Where it stands in its loops: `2` or `3.2`. Empty outside of loops. */
  place: string
  /** How often it had been done before. */
  again: number
  /** `back`: the run went back from here, to read again. `taken`: the run before has done it, and this one has its result. */
  state: 'open' | 'done' | 'failed' | 'skipped' | 'canceled' | 'back' | 'taken'
  startedAt: string
  endedAt: string | null
  retries: number
  modelCalls: number
  costUsd: string
  /** The number of its last event, else of its first. */
  number: number
}

/** Workers begin side by side, and any of them can be the first in the record. They stand by their numbers. */
function inOrder(steps: readonly StepState[], words: Words): readonly StepState[] {
  const numbers = new Map(steps.map((step) => [step, words.workerOf(step.key)]))
  return [...numbers.values()].includes(null) ? steps : steps.toSorted((a, b) => numbers.get(a)! - numbers.get(b)!)
}

export function stepLines(events: readonly RunEventView[], words: Words): StepLine[] {
  const index = indexRun(events, words.names)
  const inside = new Map<string | null, StepState[]>()
  for (const step of index.steps.values()) {
    const holder = step.holder !== null && index.steps.has(step.holder) ? step.holder : null
    const steps = inside.get(holder)
    if (steps) steps.push(step)
    else inside.set(holder, [step])
  }
  const lines: StepLine[] = []
  const add = (holder: string | null, depth: number): void => {
    for (const step of inOrder(inside.get(holder) ?? [], words)) {
      lines.push({
        key: step.key,
        title: words.stepTitle(step.key),
        kind: step.kind,
        depth,
        // the number of a worker is in its name
        place: words.workerOf(step.key) === null ? placeOf(step.key).places.join('.') : '',
        again: placeOf(step.key).again,
        // what was going on when the run ended did not end by itself
        state: step.isTaken && step.result === 'done' ? 'taken' : step.result === 'canceled' && step.isPast ? 'back' : (step.result ?? (index.finished ? 'canceled' : 'open')),
        startedAt: step.startedAt,
        endedAt: step.isTaken ? null : step.endedAt,
        retries: step.retries,
        modelCalls: step.modelCalls,
        costUsd: decimalOf(step.costUnits),
        number: step.last ?? step.first,
      })
      add(step.key, depth + 1)
    }
  }
  add(null, 0)
  return lines
}
