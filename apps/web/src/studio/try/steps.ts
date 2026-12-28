/** What the page says about a step of a try, from its key and the package (STU-10). */
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { ObjectData, Step } from '@nexgile/agent-spec/schema'
import type { TryAsk, TryStep, TryTool } from '@nexgile/agent-spec/studio-link'
import { fieldPlaces } from '@nexgile/agent-spec/make-tests'
import type { StudioTryStart } from '@nexgile/platform-client'
import type { Field } from '../tests/values'
import { standingsIn, type Standing } from './standing'
import { inputOfStep } from './start'

export interface StepName extends Pick<Standing, 'places' | 'again' | 'depth'> {
  title: string
  /** Null for a helper, for an agent that is tried alone, and when the package does not have it any more. */
  step: Step | null
  /** The agent, when that is a helper or is tried alone. */
  agent: string | null
}

/** The names of all steps of a package. `start` is what was tried. */
export function namesOf(model: PackageModel, start: StudioTryStart): (step: Pick<TryStep, 'key' | 'id'>) => StepName {
  const standingOf = standingsIn(model, start)
  const agentTitle = (id: string): string => (Object.hasOwn(model.agents, id) ? model.agents[id]!.title : id)
  const names = new Map<string, StepName>()
  const name = ({ key, id }: Pick<TryStep, 'key' | 'id'>): StepName => {
    const { places, again, depth, step, askedBy } = standingOf(key)
    // a helper of an agent stands below its step. An agent that is tried alone is the step "agent"
    if (askedBy !== null) return { title: agentTitle(id), places, again, depth, step: null, agent: id }
    const agent = start.kind === 'agent' ? start.id : null
    return { title: agent === null ? (step?.title ?? id) : agentTitle(agent), places, again, depth, step, agent }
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
export function fieldsOfStep(model: PackageModel, { step, agent }: Pick<StepName, 'step' | 'agent'>): { input: readonly Field[]; output: readonly Field[] } {
  if (!step) {
    const alone = agent === null ? undefined : entry(model.agents, agent)
    return { input: placesOf(alone?.input), output: placesOf(alone?.output) }
  }
  const input = placesOf(inputOfStep(model, step))
  switch (step.kind) {
    case 'read': return { input, output: wordsOfTool(model, { kind: 'read', id: step.read }).output }
    case 'action': return { input, output: wordsOfTool(model, { kind: 'action', id: step.action }).output }
    case 'rule': return { input, output: wordsOfRule(model, step.rule).output }
    // the answers of `improve` are the ones of its agent
    case 'agent':
    case 'improve': return { input, output: placesOf(entry(model.agents, step.agent)?.output) }
    case 'script': return { input, output: placesOf(step.output.type === 'object' ? step.output : null) }
    default: return { input, output: NO_FIELDS }
  }
}

export const isOpen = ({ state }: Pick<TryAsk, 'state'>): boolean => state === 'open'
/** A person has to do something before this step goes on. */
export const needsSomebody = (step: TryStep): boolean => step.waits !== null || step.asks.some(isOpen)
/** Shown open without a press: where somebody is asked, what goes on now, and what went wrong. */
export const isOfInterest = (step: TryStep): boolean => needsSomebody(step) || step.state === 'running' || step.state === 'failed'

/** A step that was open when the try was over: a person stopped it, or its Runtime was lost. Nobody tells its end any more, and nothing goes on in it. */
export const endedWith = (step: TryStep, endedAt: string | null): TryStep =>
  step.state !== 'running' && step.state !== 'waiting' ? step : { ...step, state: 'canceled', endedAt: endedAt ?? step.startedAt, waits: null, asks: step.asks.map((ask) => (isOpen(ask) ? { ...ask, state: 'withdrawn' } : ask)) }

/** The milliseconds that a step took. `now` for one that has no end yet. */
export function tookMs({ startedAt, endedAt }: { startedAt: string | null; endedAt: string | null }, now: number): number | null {
  if (startedAt === null) return null
  return Math.max(0, (endedAt === null ? now : Date.parse(endedAt)) - Date.parse(startedAt))
}
