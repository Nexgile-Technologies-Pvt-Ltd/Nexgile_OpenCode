/** What can be tried, and where (STU-10): the workflows and agents of the package, and the areas for tests of the connected Runtimes. */
import type { PackageModel } from '@nexgile/agent-spec/files'
import { type ObjectData, type ScriptStep, type Step, walkSteps } from '@nexgile/agent-spec/schema'
import type { StudioRuntime, StudioRuntimeList, StudioTestRuntime, StudioTryStart } from '@nexgile/platform-client'

export type Thing = StudioTryStart & { title: string; input: ObjectData; /** The title of the workflow in which a step stands. */ of?: string }

export const NOTHING: ObjectData = { type: 'object', properties: {} }
const own = <T,>(entries: Readonly<Record<string, T>>, id: string): T | undefined => (Object.hasOwn(entries, id) ? entries[id] : undefined)

/** The steps with code of a workflow, also those inside of others. Each can be tried alone (SBX-2). */
function scriptsIn(model: PackageModel, workflow: string): ScriptStep[] {
  const found: ScriptStep[] = []
  const flow = own(model.workflows, workflow)
  if (flow) walkSteps(flow, (step) => { if (step.kind === 'script') found.push(step) })
  return found
}

/** Workflows first: an agent alone is only a part of the work, and so is a step. */
export const thingsOf = (model: PackageModel): Thing[] => [
  ...Object.entries(model.workflows).map(([id, { title, input }]): Thing => ({ kind: 'workflow', id, title, input })),
  ...Object.entries(model.agents).map(([id, { title, input = NOTHING }]): Thing => ({ kind: 'agent', id, title, input })),
  ...Object.entries(model.workflows).flatMap(([id, { title: of }]) => scriptsIn(model, id).map(({ id: step, title, input = NOTHING }): Thing => ({ kind: 'step', id, step, title, input, of }))),
]
/** One key for each thing: `step:refund:sums`. */
export const keyOfStart = (start: StudioTryStart): string => [start.kind, start.id, ...(start.kind === 'step' ? [start.step] : [])].join(':')
export const thingOf = (model: PackageModel, start: StudioTryStart): Thing | null => thingsOf(model).find((thing) => keyOfStart(thing) === keyOfStart(start)) ?? null
export const startOfThing = (thing: Thing): StudioTryStart => (thing.kind === 'step' ? { kind: thing.kind, id: thing.id, step: thing.step } : { kind: thing.kind, id: thing.id })

/** A step that a try can begin at: one of the workflow itself. One inside of another begins with that one. */
export const stepToBeginAt = (model: PackageModel, start: StudioTryStart, step: string): Step | null =>
  (start.kind === 'workflow' ? own(model.workflows, start.id)?.steps.find(({ id }) => id === step) : null) ?? null

/** What a step gets with `with`. Null for one that has no such input: then the try goes on from it as it was. */
export function inputOfStep(model: PackageModel, step: Step): ObjectData | null {
  switch (step.kind) {
    case 'agent': return own(model.agents, step.agent)?.input ?? NOTHING
    case 'read': return own(model.reads, step.read)?.input ?? null
    case 'action': return own(model.actions, step.action)?.input ?? null
    case 'rule': return own(model.rules, step.rule)?.input ?? null
    case 'workflow': return own(model.workflows, step.workflow)?.input ?? null
    case 'script': return step.input ?? NOTHING
    default: return null
  }
}

export interface TryArea {
  runtimeId: string
  runtime: string
  area: string
  models: StudioRuntime['areas'][number]['models']
  /** In our test Runtime, with made-up business systems. */
  isOurs: boolean
  /** A field for a file takes one (FIL-1). */
  takesFiles: boolean
  /** It is of a Runtime that is new enough for pinned answers (FLW-10). */
  takesPins: boolean
  /** People can talk with an agent there (CHT-6). */
  takesChat: boolean
  /** Whether code of the package runs there (SBX-2). */
  code: StudioRuntime['areas'][number]['code']
}
/** Why nobody can try something in a Runtime now. */
export type NotReady = Exclude<StudioRuntime['state'], 'connected'> | 'takes_no_tries' | 'no_test_area' | 'ours_is_away' | 'other_unit'

export interface OutOfUse {
  runtime: Pick<StudioRuntime, 'id' | 'name'>
  why: NotReady
}

/** `isApart`: whether a Runtime belongs to a unit in which nothing of this project runs. The own ones first. Ours is the last place, and out of use it is worth a word only to somebody who has nothing else. */
export function areasFor({ runtimes, ours }: Pick<StudioRuntimeList, 'runtimes' | 'ours'>, isApart: (runtime: StudioRuntime) => boolean = () => false): { ready: TryArea[]; notReady: OutOfUse[] } {
  const others = new Set(runtimes.filter(isApart))
  const own = placesOf(runtimes.filter((runtime) => !others.has(runtime)), false)
  own.notReady.push(...[...others].map((runtime): OutOfUse => ({ runtime, why: 'other_unit' })))
  const lent = placesOf(ours ? [ours] : [], true)
  return { ready: [...own.ready, ...lent.ready], notReady: own.ready.length > 0 ? own.notReady : [...own.notReady, ...lent.notReady.map(({ runtime }): OutOfUse => ({ runtime, why: 'ours_is_away' }))] }
}

function placesOf(runtimes: readonly (StudioRuntime | StudioTestRuntime)[], isOurs: boolean): { ready: TryArea[]; notReady: OutOfUse[] } {
  const ready: TryArea[] = []
  const notReady: OutOfUse[] = []
  for (const runtime of runtimes) {
    const areas = runtime.areas.filter(({ isTest }) => isTest)
    const why: NotReady | null = runtime.state !== 'connected' ? runtime.state : !runtime.takes.includes('try') ? 'takes_no_tries' : areas.length === 0 ? 'no_test_area' : null
    if (why) notReady.push({ runtime, why })
    else ready.push(...areas.map(({ id, models, files, chat, code, pins }): TryArea => ({ runtimeId: runtime.id, runtime: runtime.name, area: id, models, isOurs, takesFiles: files, takesChat: chat, takesPins: pins, code })))
  }
  return { ready, notReady }
}
