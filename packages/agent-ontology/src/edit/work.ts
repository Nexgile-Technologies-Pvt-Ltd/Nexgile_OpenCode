/** The steps of somebody who changes the map: what is in force of them, back and forward, and what they come to (GRF-2). Nothing here knows a page or a server. */
import { contentTextOrNull } from '../entry/canonical.ts'
import type { EntryContent } from '../entry/entry.ts'
import { withIds } from './follow.ts'
import { type Change, isGroup, keyOf, kindOf, type MapText, type MapTexts, type Step, type StepWhat, titleOf } from './types.ts'
import { usesIn } from './uses.ts'

/** The steps before `at` count. Those after it were taken back, and come again with "redo". */
export interface Work { steps: readonly Step[]; at: number }
export const NO_WORK: Work = { steps: [], at: 0 }
/** More steps than somebody takes back, and few enough that a browser keeps them. */
export const MOST_STEPS = 500

export function apply(map: MapTexts, changes: Iterable<Change>): MapTexts {
  const next = new Map(map)
  for (const { put, out } of changes) {
    for (const key of out) next.delete(key)
    for (const text of put) next.set(keyOf(text), text)
  }
  return next
}

export const inForce = ({ steps, at }: Work): readonly Step[] => steps.slice(0, at)
export const mapAfter = (base: MapTexts, work: Work): MapTexts => (work.at === 0 ? base : apply(base, inForce(work)))

/** One more step. What was taken back before is gone with it, as everywhere. */
export const done = (work: Work, step: Step): Work => ({ steps: [...inForce(work), step], at: work.at + 1 })
export const isFull = ({ at }: Work): boolean => at >= MOST_STEPS
export const undo = (work: Work): Work => (work.at === 0 ? work : { ...work, at: work.at - 1 })
export const redo = (work: Work): Work => (work.at === work.steps.length ? work : { ...work, at: work.at + 1 })
export const canUndo = ({ at }: Work): boolean => at > 0
export const canRedo = ({ steps, at }: Work): boolean => at < steps.length

/** The same words, in whatever order its fields stand. What no entry can hold is the same as itself alone. */
export function isSameText(one: MapText | undefined, other: MapText | undefined): boolean {
  if (one === undefined || other === undefined) return one === other
  if (one.area !== other.area) return false
  if (one.content === other.content) return true
  const text = contentTextOrNull(one.content as EntryContent)
  return text !== null && text === contentTextOrNull(other.content as EntryContent)
}

/** What all steps come to, for each entry: what it said before, and what it says now. Whoever changes a name there and back again has changed nothing. */
export interface Net { key: string; before: MapText | null; after: MapText | null }
export function netOf(base: MapTexts, work: Work): Net[] {
  const keys = new Set(inForce(work).flatMap(({ put, out }) => [...put.map(keyOf), ...out]))
  const now = mapAfter(base, work)
  return [...keys].flatMap((key) => (isSameText(base.get(key), now.get(key)) ? [] : [{ key, before: base.get(key) ?? null, after: now.get(key) ?? null }]))
}

const keysIn = ({ put, out }: Change): string[] => [...put.map(keyOf), ...out]
/**
 * The steps without those that wrote one entry, for somebody who leaves it to the other person who changed it. What was built on them goes too: a later step that wrote one of the same entries,
 * or that names one which only they have made. Half a step would be a map that nobody wanted, such as a thing that is out while the one into which it was joined says nothing of it.
 */
export function takenBack(base: MapTexts, work: Work, key: string): { work: Work; gone: readonly Step[] } {
  const written = new Set([key])
  const made = new Set<string>()
  const known: MapTexts = new Map([...base, ...work.steps.flatMap(({ put }) => put.map((text) => [keyOf(text), text] as const))])
  const gone = work.steps.filter((step) => {
    const keys = keysIn(step)
    if (!keys.some((one) => written.has(one)) && !step.put.some((text) => usesIn(text, known).some(({ to }) => made.has(to)))) return false
    for (const one of keys) { written.add(one); if (!base.has(one)) made.add(one) }
    return true
  })
  const without = new Set(gone)
  return { work: { steps: work.steps.filter((step) => !without.has(step)), at: inForce(work).filter((step) => !without.has(step)).length }, gone }
}

/**
 * What is left of somebody's steps when a part of them was saved. `sent`: the steps that were in force then, by their ids. `base`: what the map says since. `ids`: entries that got another id
 * there, from `object/order` to `order-2`. Somebody who went on meanwhile keeps their later steps; somebody who took one back has a step for each entry that says something else than what was saved.
 */
export function afterSave(before: MapTexts, work: Work, sent: readonly string[], base: MapTexts, ids: ReadonlyMap<string, string>): Work {
  const named = (text: MapText): MapText => ({ ...text, id: ids.get(keyOf(text)) ?? text.id, content: withIds(text, ids) })
  const keyNow = (key: string): string => { const id = ids.get(key); return id === undefined ? key : `${key.slice(0, key.indexOf('/'))}/${id}` }
  if (work.at >= sent.length && sent.every((id, at) => work.steps[at]?.id === id)) {
    return { steps: work.steps.slice(sent.length).map((step) => ({ ...step, put: step.put.map(named), out: step.out.map(keyNow) })), at: work.at - sent.length }
  }
  const now = new Map([...mapAfter(before, work).values()].map((text) => { const next = named(text); return [keyOf(next), next] as const }))
  const steps = [...new Set([...work.steps.flatMap(keysIn).map(keyNow)])].flatMap((key): Step[] => {
    const [was, is] = [base.get(key), now.get(key)]
    if (isSameText(was, is)) return []
    const what: StepWhat = { do: is ? (was ? 'change' : 'make') : 'take_out', kind: kindOf(key), title: titleOf((is ?? was)!), more: 0 }
    return [{ id: `after ${key}`, what, put: is ? [is] : [], out: is ? [] : [key] }]
  })
  return { steps, at: steps.length }
}

const isText = (value: unknown): value is string => typeof value === 'string'
const isMapText = (value: unknown): boolean => isGroup(value) && isText(value.kind) && isText(value.id) && isGroup(value.content) && (value.area === null || isText(value.area)) && Array.isArray(value.sources) && value.sources.every(isText)
const isStep = (value: unknown): value is Step => isGroup(value) && isText(value.id) && isGroup(value.what) && isText(value.what.do) && Array.isArray(value.put) && value.put.every(isMapText) && Array.isArray(value.out) && value.out.every(isText)
/** Whether this is what a browser kept of it. */
export const isWork = (value: unknown): value is Work => isGroup(value) && Array.isArray(value.steps) && value.steps.every(isStep) && Number.isInteger(value.at) && (value.at as number) >= 0 && (value.at as number) <= value.steps.length
