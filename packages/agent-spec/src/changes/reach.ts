/**
 * What a step has to do with the actions of its workflow, although it changes nothing itself. A rule decides from what a read gave, a branch
 * with an `end` keeps the booking behind it from being done, and a wait gives somebody the time to object.
 */
import { finishedBefore, listsInside, walkSteps, type Step, type Workflow } from '../schema/workflows.ts'
import type { Weight } from './risk.ts'

export interface Reach {
  /** What the step gives is used by one that acts or decides, also through others. */
  feeds: ReadonlySet<string>
  /** It acts, decides or feeds one that does, or something inside it does. */
  matters: ReadonlySet<string>
}

/** The `end` steps and the waits behind which something is done. What an `end` says after a failure is no guard: the run stops there anyway. */
export function holdingSteps(workflow: Workflow, acts: (step: Step) => boolean): Set<string> {
  const holding = new Set<string>()
  const walk = (list: readonly Step[], isEndBefore: boolean, isWaitBefore: boolean) => {
    const before = finishedBefore(list)
    const acting = list.filter(acts)
    for (const step of list) {
      const others = acting.filter((other) => other !== step)
      // an `end` stops everything that is not done yet, a wait only what waits for it
      const [end, wait] = [isEndBefore || others.some(({ id }) => !before(step.id).has(id)), isWaitBefore || others.some(({ id }) => before(id).has(step.id))]
      if ((step.kind === 'end' && end) || (step.kind === 'wait' && wait)) holding.add(step.id)
      for (const { steps, path } of listsInside(step)) if (path[0] !== 'on_failure') walk(steps, end, wait)
    }
  }
  walk(workflow.steps, false, false)
  return holding
}

/** `isUsed`: another workflow starts this one and gets its output. */
export function reachOf(workflow: Workflow, weightOf: (step: Step) => Weight, isUsed: boolean): Reach {
  const [feeds, matters] = [new Set<string>(isUsed ? namesIn(workflow.output) : []), new Set<string>()]
  const steps: { id: string; uses: string[]; gives: string[]; inside: string[] }[] = []
  walkSteps(workflow, (step) => {
    const inside: string[] = []
    walkSteps({ steps: listsInside(step).flatMap((list) => list.steps) }, ({ id }) => void inside.push(id))
    const gives = step.kind === 'each' || step.kind === 'repeat' ? namesIn(step.output) : []
    steps.push({ id: step.id, uses: namesIn(ownOf(step)), gives, inside })
    if (weightOf(step) !== 'none') matters.add(step.id)
  })
  for (let known = -1; known !== feeds.size + matters.size; ) {
    known = feeds.size + matters.size
    for (const { id, uses, gives, inside } of steps) {
      if (feeds.has(id) || inside.some((one) => matters.has(one))) matters.add(id)
      if (matters.has(id)) uses.forEach((one) => feeds.add(one))
      if (feeds.has(id)) gives.forEach((one) => feeds.add(one))
    }
  }
  return { feeds, matters }
}

/** What decides about a step and what it gets: without the steps inside it, its texts for the reader and what a loop collects. */
function ownOf(step: Step): unknown {
  const { title: _title, description: _description, message: _message, output: _output, steps: _steps, otherwise: _otherwise, on_failure: _failure, branches, ...own } = step as Step & Record<string, unknown>
  return { ...own, branches: (branches as { when?: unknown }[] | undefined)?.map(({ when }) => when) }
}

const namesIn = (value: unknown): string[] => (value === undefined ? [] : [...JSON.stringify(value).matchAll(/\$\{steps\.([a-z0-9][a-z0-9-]*)(?=[.}])/g)].map((match) => match[1]!))
