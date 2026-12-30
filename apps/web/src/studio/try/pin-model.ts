/** The pinned answers of a project, without React (FLW-10): what each is of, whether it still fits the draft, and which ones a new try can take. */
import type { TFunction } from 'i18next'
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { Json } from '@nexgile/agent-spec/schema'
import { placeOfKey, problemOfPin, type PinProblem, type TryStep, type TryTool, type TryValue } from '@nexgile/agent-spec/studio-link'
import type { StudioPinned, StudioTryPin, StudioTryStart } from '@nexgile/platform-client'
import type { PictureStep } from '@nexgile/agent-picture'
import { namesOf } from './steps'
import { stepTitle } from './words'

export const keyOfPinned = (what: StudioPinned): string => (what.kind === 'read' ? `read:${what.read}` : `step:${what.workflow}:${what.step}`)

const lastOf = (place: string): string => place.split('>').at(-1)!.split('/', 1)[0]!
/** "List invoices", or "Read the letter (2)" for the second round of a step. */
export function titleOfPinned(t: TFunction, model: PackageModel, what: StudioPinned): string {
  if (what.kind === 'read') return Object.hasOwn(model.reads, what.read) ? model.reads[what.read]!.title : what.read
  return stepTitle(t, namesOf(model, { kind: 'workflow', id: what.workflow })({ key: what.step, id: lastOf(what.step) }))
}

const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
/** Two values of JSON say the same, whatever the order of the fields. */
export function isSame(a: unknown, b: unknown): boolean {
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((one, index) => isSame(one, b[index]))
  if (!isGroup(a) || !isGroup(b)) return a === b
  const names = Object.keys(a)
  return names.length === Object.keys(b).length && names.every((name) => Object.hasOwn(b, name) && isSame(a[name], b[name]))
}

const problemOf = (model: PackageModel, what: StudioPinned, output: unknown): PinProblem | null =>
  what.kind === 'read' ? problemOfPin(model, null, { read: what.read, output: output as Json }) : problemOfPin(model, what.workflow, { step: what.step, output: output as Json })

export interface PinInDraft {
  pin: StudioTryPin
  key: string
  /** Why no try of this draft can take it. */
  problem: PinProblem['why'] | null
}
/** Each step and read once: what a person pinned for themselves goes before what the project has for the same. `behind`: the keys of those where both have one. */
export function pinsInDraft(model: PackageModel, pins: readonly StudioTryPin[]): { pins: PinInDraft[]; behind: ReadonlySet<string> } {
  const best = new Map<string, StudioTryPin>()
  const behind = new Set<string>()
  for (const pin of pins) {
    const key = keyOfPinned(pin.what)
    if (best.has(key)) behind.add(key)
    if (!best.has(key) || pin.for === 'me') best.set(key, pin)
  }
  return { pins: [...best].map(([key, pin]) => ({ pin, key, problem: problemOf(model, pin.what, pin.output)?.why ?? null })), behind }
}

/** What becomes of a pin in a try that begins with `start`, at the step `from` when it goes on from an earlier one. */
export type PlaceOfPin = 'takes' | 'elsewhere' | 'begins_here'
export function placeOfPin({ what }: StudioTryPin, start: StudioTryStart, from: string | null): PlaceOfPin {
  if (start.kind === 'step') return 'elsewhere'
  if (what.kind === 'read') return 'takes'
  if (start.kind !== 'workflow' || start.id !== what.workflow) return 'elsewhere'
  return from !== null && what.step.split(/[>/]/, 1)[0] === from ? 'begins_here' : 'takes'
}

export interface Pinnable {
  what: StudioPinned
  output: unknown
}
const HAS_ENDED: ReadonlySet<TryStep['state']> = new Set<TryStep['state']>(['done', 'taken_over', 'pinned'])
const wholeOf = (value: TryValue | null): { output: unknown } | null => (value !== null && 'value' in value ? { output: value.value } : null)

/** What can be pinned of a step of a try, or of a read in it. Null: nothing, because it changes something, gave nothing, or has a file in it. */
export function pinnableOf(model: PackageModel, start: StudioTryStart, step: TryStep, tool: TryTool | null): Pinnable | null {
  if (tool) {
    const whole = tool.kind === 'read' && tool.state === 'done' ? wholeOf(tool.output) : null
    const what: StudioPinned = { kind: 'read', read: tool.id }
    return whole && problemOf(model, what, whole.output) === null ? { what, ...whole } : null
  }
  if (start.kind !== 'workflow' || !HAS_ENDED.has(step.state)) return null
  const what: StudioPinned = { kind: 'step', workflow: start.id, step: placeOfKey(step.key) }
  const whole = wholeOf(step.output)
  return whole && problemOf(model, what, whole.output) === null ? { what, ...whole } : null
}

/** The pins that a try of this workflow meets at a step of its picture: first that of the step and of what it starts or repeats, then those of the reads that it asks. */
export function pinsAtStep(model: PackageModel, workflow: string, step: PictureStep, pins: readonly PinInDraft[]): PinInDraft[] {
  const agent = (step.known === 'agent' || step.known === 'improve' || step.known === 'plan' || step.known === 'computer' || step.known === 'workbench') && typeof step.value.agent === 'string' && Object.hasOwn(model.agents, step.value.agent) ? model.agents[step.value.agent]! : null
  const reads = new Set(step.known === 'read' ? [step.value.read] : agent ? [...agent.tools, ...(agent.team?.tools ?? [])].flatMap((tool) => (tool.startsWith('read:') ? [tool.slice('read:'.length)] : [])) : [])
  return pins.filter(({ pin: { what }, problem }) => problem === null && (what.kind === 'read' ? reads.has(what.read) : what.workflow === workflow && what.step.split(/[>/]/, 1)[0] === step.id))
    .toSorted((a, b) => Number(a.pin.what.kind === 'read') - Number(b.pin.what.kind === 'read'))
}
