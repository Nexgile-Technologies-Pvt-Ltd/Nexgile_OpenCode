/** The steps of somebody who changes the map: what is in force of them, back and forward, and what they come to (GRF-2). Nothing here knows a page or a server. */
import { contentTextOrNull } from '../entry/canonical.ts'
import type { EntryContent } from '../entry/entry.ts'
import { type Change, isGroup, keyOf, type MapText, type MapTexts, type Step } from './types.ts'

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

/** The steps without one entry, for somebody who leaves it to the other person who changed it. A step that did nothing else is gone. */
export function without(work: Work, key: string): Work {
  const left = (steps: readonly Step[]): Step[] => steps.flatMap((step) => {
    const next = { ...step, put: step.put.filter((text) => keyOf(text) !== key), out: step.out.filter((one) => one !== key) }
    return next.put.length + next.out.length === 0 ? [] : [next]
  })
  const [before, after] = [left(inForce(work)), left(work.steps.slice(work.at))]
  return { steps: [...before, ...after], at: before.length }
}

const isText = (value: unknown): value is string => typeof value === 'string'
const isMapText = (value: unknown): boolean => isGroup(value) && isText(value.kind) && isText(value.id) && isGroup(value.content) && (value.area === null || isText(value.area)) && Array.isArray(value.sources) && value.sources.every(isText)
const isStep = (value: unknown): value is Step => isGroup(value) && isText(value.id) && isGroup(value.what) && isText(value.what.do) && Array.isArray(value.put) && value.put.every(isMapText) && Array.isArray(value.out) && value.out.every(isText)
/** Whether this is what a browser kept of it. */
export const isWork = (value: unknown): value is Work => isGroup(value) && Array.isArray(value.steps) && value.steps.every(isStep) && Number.isInteger(value.at) && (value.at as number) >= 0 && (value.at as number) <= value.steps.length
