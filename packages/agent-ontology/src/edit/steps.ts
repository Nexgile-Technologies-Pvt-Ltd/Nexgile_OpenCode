/** One step of a person, out of what they did in the picture (GRF-2). Each gives the whole texts that it leaves behind, so that it can be taken back and sent as it is. */
import { freeId, idFrom, sharedIds } from '../entry/map.ts'
import type { FileKind } from '../kinds.ts'
import type { Join } from './join.ts'
import { join } from './join.ts'
import type { Plan } from './plan.ts'
import type { Split } from './split.ts'
import { split } from './split.ts'
import { takeOut } from './take-out.ts'
import { type Content, kindOf, type MapText, type MapTexts, type Step, type StepWhat, titleOf } from './types.ts'
import { endOf } from './uses.ts'

/** An id that no entry of this kind has, and none of one that shares its ids, from its name. The map gives it another one when somebody else has it there. */
export const newId = (map: MapTexts, kind: FileKind, title: string, also: Iterable<string> = []): string =>
  freeId(idFrom(title, kind), new Set([...[...map.values()].filter((text) => (sharedIds(kind) as readonly string[]).includes(text.kind)).map(({ id }) => id), ...also]))

const named = (map: MapTexts, key: string | null): string => { const text = key === null ? undefined : map.get(key); return text ? titleOf(text) : (key ?? '') }
const ofPlan = (id: string, what: StepWhat, { put, out }: Plan): Step => ({ id, what, put, out })

export function make(map: MapTexts, text: MapText, id: string): Step {
  const { kind, content } = text
  const what: StepWhat = kind === 'link' ? { do: 'link', title: titleOf(text), from: named(map, endOf(content, 'from')), to: named(map, endOf(content, 'to')) } : { do: 'make', kind, title: titleOf(text) }
  return { id, what, put: [text], out: [] }
}

export function change(map: MapTexts, key: string, next: { content: Content; area?: string | null }, id: string): Step {
  const before = map.get(key)!
  const text: MapText = { ...before, content: next.content, ...(next.area !== undefined && { area: next.area }) }
  const [was, title] = [titleOf(before), titleOf(text)]
  return { id, what: was !== title ? { do: 'rename', kind: before.kind, title, was } : { do: 'change', kind: before.kind, title }, put: [text], out: [] }
}
export const rename = (map: MapTexts, key: string, title: string, id: string): Step => change(map, key, { content: { ...map.get(key)!.content, title } }, id)

export const joinStep = (map: MapTexts, given: Join, id: string): Step => ofPlan(id, { do: 'join', from: named(map, given.from), into: titleOf(given.thing) }, join(map, given))
export const splitStep = (map: MapTexts, given: Split, id: string): Step => ofPlan(id, { do: 'split', from: named(map, given.thing), title: titleOf(given.goes) }, split(map, given))
export function takeOutStep(map: MapTexts, key: string, id: string): Step {
  const plan = takeOut(map, [key])
  return ofPlan(id, { do: 'take_out', kind: kindOf(key), title: named(map, key), more: plan.out.length - 1 }, plan)
}
