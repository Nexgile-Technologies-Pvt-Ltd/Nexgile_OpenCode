/** Where the steps of a try stand (STU-10): in which run, inside of what, and for which item. All of it is in their keys and in the package. */
import type { PackageModel } from '@nexgile/agent-spec/files'
import { listsInside, type Step } from '@nexgile/agent-spec/schema'
import type { StudioTryStart } from '@nexgile/platform-client'

/**
 * `look/2/1`: the step "look", in the second round and there for the first item. `pay>look`: that of the workflow that the step "pay"
 * started. `assess/clerk/1`: the first call of the helper "clerk" by the agent of the step "assess", and `assess/attempt-2/clerk/1` after that
 * agent had begun anew. `look/2/back-1`: the run came back to it.
 */
export interface Standing {
  /** The key of the step that started the run it is in. Null for the run of the try itself. */
  startedBy: string | null
  /** The key of the step or the helper whose agent asked this helper. Null for a step. */
  askedBy: string | null
  /** Which item or round it is, the outer one first. Empty outside of loops. */
  places: readonly number[]
  /** How often the run came back to it, for a helper how often its agent had begun anew. */
  again: number
  /** How far it stands inside of others. 0: a step of the workflow itself. */
  depth: number
  /** Of its workflow, for a helper that of its agent. Null when the package does not have it any more. */
  step: Step | null
  /** The steps around it in its workflow, the outer one first. */
  around: readonly Step[]
}

const INSIDE = '>'
const AGAIN = /(?<=.)\/back-(\d+)$/
/** Behind it come the id of a helper and a number. A helper can have such an id too, and then only the number follows. */
const ATTEMPT = /\/attempt-(\d+)(?=\/[^/]+\/\d+$)/
const NUMBER = /^\d+$/
const firstTime = (key: string): string => key.replace(AGAIN, '')

/** The id of the step in its own workflow, for a helper that of its agent: it is what a test calls it. `one-letter/2>assess/clerk/1` is `assess`. */
export const stepIdOf = (key: string): string => key.split(INSIDE).at(-1)!.split('/')[0]!

type Known = Pick<Standing, 'around'> & { step: Step }

/** All steps of a workflow with the steps around them. */
export function stepsOf(model: PackageModel, workflow: string): ReadonlyMap<string, Known> {
  const found = new Map<string, Known>()
  const walk = (steps: readonly Step[], around: readonly Step[]) => {
    for (const step of steps) {
      found.set(step.id, { step, around })
      for (const { steps: inside } of listsInside(step)) walk(inside, [...around, step])
    }
  }
  if (!Object.hasOwn(model.workflows, workflow)) return found
  const { steps, on_failure } = model.workflows[workflow]!
  walk(steps, [])
  if (on_failure) walk(on_failure.steps, [])
  return found
}

/** `start` is what was tried. */
export function standingsIn(model: PackageModel, start: StudioTryStart): (key: string) => Standing {
  const workflows = new Map<string, ReadonlyMap<string, Known>>()
  const known = (workflow: string | null, id: string): Known | undefined => {
    if (workflow === null) return undefined
    const steps = workflows.get(workflow) ?? stepsOf(model, workflow)
    workflows.set(workflow, steps)
    return steps.get(id)
  }
  return (key) => {
    // An agent that is tried alone is in no workflow
    let workflow = start.kind === 'workflow' || start.kind === 'step' ? start.id : null
    let depth = 0
    const runs = firstTime(key).split(INSIDE)
    const outer = runs.slice(0, -1)
    const own = runs.at(-1)!
    for (const one of outer) {
      const at = known(workflow, one.split('/')[0]!)
      depth += (at?.around.length ?? 0) + 1
      workflow = at?.step.kind === 'workflow' ? at.step.workflow : null
    }
    const parts = own.replace(ATTEMPT, '').split('/')
    let end = parts.length
    while (end > 1 && NUMBER.test(parts[end - 1]!)) end--
    const at = known(workflow, parts[0]!)
    const isHelper = end > 1
    return {
      startedBy: outer.length === 0 ? null : outer.join(INSIDE), askedBy: isHelper ? [...outer, parts.slice(0, end - 1).join('/')].join(INSIDE) : null,
      places: parts.slice(end).map(Number), again: Number(AGAIN.exec(key)?.[1] ?? Number(ATTEMPT.exec(own)?.[1] ?? 1) - 1), depth: start.kind === 'step' ? 0 : depth + (at?.around.length ?? 0) + (isHelper ? 1 : 0), step: at?.step ?? null, around: at?.around ?? [],
    }
  }
}

const isLoop = ({ kind }: Step): boolean => kind === 'each' || kind === 'repeat'

interface Node<T> {
  step: T
  /** Of its item in the list, or of its round. */
  number: number
  below: Node<T>[]
}

/**
 * Steps in the order in which they began, put so that each stands below the one that holds it, has started its run or has asked it, and all of
 * one item together. Items that are worked on at the same time begin in any order, and their steps would stand below one another's.
 */
export function inPlace<T extends { key: string }>(steps: readonly T[], standingOf: (key: string) => Standing): T[] {
  const top: Node<T>[] = []
  const nodes = new Map<string, Node<T>>()
  const find = (key: string | null): Node<T> | undefined => (key === null ? undefined : (nodes.get(key) ?? nodes.get(firstTime(key))))
  for (const step of steps) {
    const { startedBy, askedBy, places, around } = standingOf(step.key)
    let holder = find(askedBy)
    let number = 0
    for (let at = around.length - 1; at >= 0 && askedBy === null && !holder; at--) {
      const loops = around.slice(0, at).filter(isLoop).length
      holder = find(`${startedBy === null ? '' : `${startedBy}${INSIDE}`}${[around[at]!.id, ...places.slice(0, loops)].join('/')}`)
      if (holder && isLoop(around[at]!)) number = places[loops] ?? 0
    }
    holder ??= find(startedBy)
    const node: Node<T> = { step, number, below: [] }
    if (holder) holder.below.push(node)
    else top.push(node)
    nodes.set(step.key, node)
    // what comes after the run came back belongs to the newest one
    nodes.set(firstTime(step.key), node)
  }
  const all: T[] = []
  const put = (some: Node<T>[]) => {
    for (const { step, below } of some.sort((a, b) => a.number - b.number)) {
      all.push(step)
      put(below)
    }
  }
  put(top)
  return all
}
