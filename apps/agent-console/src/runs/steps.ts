/** The second depth of a run: every step with its state, its time and what its models cost, those inside of others below them. */
import { decimalOf, indexRun, type StepState } from './run-index.ts'
import type { RunEventView } from './types.ts'
import type { Words } from './words.ts'

export interface StepLine {
  key: string
  title: string
  kind: string
  /** How deep it stands: 0 is the workflow itself. */
  depth: number
  /** Where it stands in its loops: `2` or `3.2`. Empty outside of loops. */
  place: string
  state: 'open' | 'done' | 'failed' | 'skipped' | 'canceled'
  startedAt: string
  endedAt: string | null
  retries: number
  modelCalls: number
  costUsd: string
  /** The number of its last event, else of its first. */
  number: number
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
    for (const step of inside.get(holder) ?? []) {
      lines.push({
        key: step.key,
        title: words.stepTitle(step.key),
        kind: step.kind,
        depth,
        place: placesText(step.key),
        // what was going on when the run ended did not end by itself
        state: step.result ?? (index.finished ? 'canceled' : 'open'),
        startedAt: step.startedAt,
        endedAt: step.endedAt,
        retries: step.retries,
        modelCalls: step.modelCalls,
        costUsd: decimalOf(step.costMicros),
        number: step.last ?? step.first,
      })
      add(step.key, depth + 1)
    }
  }
  add(null, 0)
  return lines
}

const placesText = (key: string): string => /(?:\/\d+)+$/.exec(key)?.[0].slice(1).replaceAll('/', '.') ?? ''
