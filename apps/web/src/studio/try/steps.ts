/** What the page says about a step of a try, from its key and the package (STU-10). */
import type { PackageModel } from '@nexgile/agent-spec/files'
import { walkSteps, type ObjectData, type Step } from '@nexgile/agent-spec/schema'
import type { TryAsk, TryStep, TryTool } from '@nexgile/agent-spec/studio-link'
import { fieldPlaces } from '@nexgile/agent-spec/make-tests'
import type { StudioTryStart } from '@nexgile/platform-client'
import type { Field } from '../tests/values'
import { inputOfStep } from './start'

/**
 * `look/2/1`: the step "look", in the second round and there for the first item. `pay>look`: that of the workflow that the step "pay"
 * started. `assess/clerk/1`: the first call of the helper "clerk" by the agent of the step "assess".
 */
export interface StepName {
  title: string
  /** Which item or round it is, the outer one first. Empty outside of loops. */
  places: readonly number[]
  /** How often the run came back to it. */
  again: number
  /** How far it stands inside of others. 0: a step of the workflow itself. */
  depth: number
  /** Null for a helper, and when the package does not have it any more. */
  step: Step | null
}

const INSIDE = '>'
const AGAIN = /(?<=.)\/back-(\d+)$/
const NUMBER = /^\d+$/

interface Standing {
  step: Step
  depth: number
}

/** The names of all steps of a package. `start` is what was tried. */
export function namesOf(model: PackageModel, start: StudioTryStart): (step: Pick<TryStep, 'key' | 'id'>) => StepName {
  const steps = new Map<string, ReadonlyMap<string, Standing>>()
  const stepsIn = (id: string): ReadonlyMap<string, Standing> => {
    const known = steps.get(id)
    if (known) return known
    const found = new Map<string, Standing>()
    // the path of one inside of another: ['steps', 0, 'branches', 1, 'steps', 0]
    if (Object.hasOwn(model.workflows, id)) walkSteps(model.workflows[id]!, (step, path) => void found.set(step.id, { step, depth: path.filter((part) => part === 'steps').length - 1 }))
    steps.set(id, found)
    return found
  }
  const agentTitle = (id: string): string => (Object.hasOwn(model.agents, id) ? model.agents[id]!.title : id)
  const names = new Map<string, StepName>()
  const name = ({ key, id }: Pick<TryStep, 'key' | 'id'>): StepName => {
    const again = Number(AGAIN.exec(key)?.[1] ?? 0)
    let workflow = start.kind === 'workflow' ? start.id : null
    let depth = 0
    const runs = key.replace(AGAIN, '').split(INSIDE)
    for (const outer of runs.slice(0, -1)) {
      const standing = workflow === null ? undefined : stepsIn(workflow).get(outer.split('/')[0]!)
      depth += (standing?.depth ?? 0) + 1
      workflow = standing?.step.kind === 'workflow' ? standing.step.workflow : null
    }
    const parts = runs.at(-1)!.split('/')
    let end = parts.length
    while (end > 1 && NUMBER.test(parts[end - 1]!)) end--
    const places = parts.slice(end).map(Number)
    const standing = workflow === null ? undefined : stepsIn(workflow).get(parts[0]!)
    // a helper of an agent stands below its step. An agent that is tried alone is the step "agent"
    if (end > 1) return { title: agentTitle(id), places, again, depth: depth + (standing?.depth ?? 0) + 1, step: null }
    if (start.kind === 'agent') return { title: agentTitle(start.id), places, again, depth, step: null }
    return { title: standing?.step.title ?? id, places, again, depth: depth + (standing?.depth ?? 0), step: standing?.step ?? null }
  }
  return (one) => {
    const known = names.get(one.key)
    if (known) return known
    const made = name(one)
    names.set(one.key, made)
    return made
  }
}

const NO_FIELDS: readonly Field[] = []
const entry = <T,>(entries: Readonly<Record<string, T>>, id: string): T | undefined => (Object.hasOwn(entries, id) ? entries[id] : undefined)
const placesOf = (shape: ObjectData | null | undefined): readonly Field[] => (shape ? fieldPlaces(shape) : NO_FIELDS)

export interface ToolWords {
  title: string
  input: readonly Field[]
  output: readonly Field[]
}
/** The words of the package for a read or an action. */
export function wordsOfTool(model: PackageModel, { kind, id }: Pick<TryTool, 'kind' | 'id'>): ToolWords {
  const read = kind === 'read' ? entry(model.reads, id) : undefined
  const action = kind === 'action' ? entry(model.actions, id) : undefined
  const output = read?.output ?? action?.output
  return { title: read?.title ?? action?.title ?? id, input: placesOf(read?.input ?? action?.input), output: placesOf(output?.type === 'object' ? output : null) }
}
export function wordsOfRule(model: PackageModel, id: string): { title: string; output: readonly Field[] } {
  const rule = entry(model.rules, id)
  return { title: rule?.title ?? id, output: placesOf(rule?.output) }
}
/** The fields of what a step got and gave, when the package names them. */
export function fieldsOfStep(model: PackageModel, step: Step | null): { input: readonly Field[]; output: readonly Field[] } {
  if (!step) return { input: NO_FIELDS, output: NO_FIELDS }
  const input = placesOf(inputOfStep(model, step))
  switch (step.kind) {
    case 'read': return { input, output: wordsOfTool(model, { kind: 'read', id: step.read }).output }
    case 'action': return { input, output: wordsOfTool(model, { kind: 'action', id: step.action }).output }
    case 'rule': return { input, output: wordsOfRule(model, step.rule).output }
    case 'agent': return { input, output: placesOf(entry(model.agents, step.agent)?.output) }
    default: return { input, output: NO_FIELDS }
  }
}

export const isOpen = ({ state }: Pick<TryAsk, 'state'>): boolean => state === 'open'
/** A person has to do something before this step goes on. */
export const needsSomebody = (step: TryStep): boolean => step.waits !== null || step.asks.some(isOpen)
/** Shown open without a press: where somebody is asked, what goes on now, and what went wrong. */
export const isOfInterest = (step: TryStep): boolean => needsSomebody(step) || step.state === 'running' || step.state === 'failed'

/** The milliseconds that a step took. `now` for one that has no end yet. */
export function tookMs({ startedAt, endedAt }: { startedAt: string | null; endedAt: string | null }, now: number): number | null {
  if (startedAt === null) return null
  return Math.max(0, (endedAt === null ? now : Date.parse(endedAt)) - Date.parse(startedAt))
}
