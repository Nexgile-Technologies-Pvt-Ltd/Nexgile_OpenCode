/**
 * What a person gives a try (STU-10): in fields, as JSON, or as a file for an input of several megabytes. It is compared with the form of
 * the package before anything is sent. The Runtime does the same again.
 */
import { checkData, withNulls, type DataProblem, type Json, type ObjectData } from '@nexgile/agent-spec/schema'
import { isGroup as isRecord, isText, isTyped } from '../unsent'
import { asTyped, fromPlaces, placesIn, typedValue, whyNotTyped, type Field, type Fields } from '../tests/values'

export type InputDraft =
  | { as: 'fields'; typed: Readonly<Record<string, string>> }
  | { as: 'json'; text: string }
  | { as: 'file'; name: string; bytes: number; value: unknown }

export type ReadInput =
  | { ok: true; input: Fields }
  /** `fields`: what is wrong with each of them. `other`: what belongs to none, such as a mistake in the JSON. */
  | { ok: false; fields: ReadonlyMap<string, Wrong>; other: Wrong[] }
/** A sentence of the package, or the name of one of ours. */
export type Wrong = { text: string } | { why: 'missing' | 'kind' | 'not_json' | 'no_group' }

/** Bytes of an input, as the service takes them. */
export const LARGEST_INPUT = 8 * 1024 * 1024
/** A longer text makes the page slow while somebody types in it. */
export const LONGEST_TYPED = 200 * 1024

const isGroup = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A group that has to be there is there, also when nothing in it is filled in: then each field in it says for itself whether it is missing. */
function withGroups(schema: ObjectData, value: Fields): Fields {
  const all = { ...value }
  for (const [name, one] of Object.entries(schema.properties)) {
    if (one.type !== 'object') continue
    if (isGroup(all[name])) all[name] = withGroups(one, all[name])
    else if (all[name] === undefined && schema.required?.includes(name) && one.nullable !== true && Object.keys(one.properties).length > 0) all[name] = withGroups(one, {})
  }
  return all
}

/** Why a text is no value of its field: in the words of the package, when it has some. */
const wrongAbout = (field: Field, text: string): Wrong => {
  const said = whyNotTyped(field, text)
  return said === null ? { why: 'kind' } : { text: said }
}

/** Whether a person can leave the field at this place empty: it, or a group around it, may be missing or null. */
export function mayStayEmpty(schema: ObjectData, place: string): boolean {
  const [name, ...inner] = place.split('.') as [string, ...string[]]
  const one = Object.hasOwn(schema.properties, name) ? schema.properties[name]! : null
  if (one === null || one.nullable === true || !schema.required?.includes(name)) return true
  return one.type === 'object' && inner.length > 0 && mayStayEmpty(one, inner.join('.'))
}

function valueOf(schema: ObjectData, fields: readonly Field[], draft: InputDraft): { value: unknown } | { ok: false; fields: Map<string, Wrong>; other: Wrong[] } {
  switch (draft.as) {
    case 'file': return { value: draft.value }
    case 'json':
      try {
        return { value: JSON.parse(draft.text) }
      } catch {
        return { ok: false, fields: new Map(), other: [{ why: 'not_json' }] }
      }
    case 'fields': {
      // A field that nobody filled in is not there, or null where it has to be there and may be null
      const filled = fields.filter(({ id }) => (draft.typed[id] ?? '').trim() !== '').map((field) => [field.id, typedValue(field, draft.typed[field.id]!)] as const)
      const wrong = filled.filter(([, value]) => value === undefined)
      if (wrong.length > 0) return { ok: false, fields: new Map(wrong.map(([id]) => [id, wrongAbout(fields.find((field) => field.id === id)!, draft.typed[id]!)])), other: [] }
      return { value: withNulls(schema, withGroups(schema, fromPlaces(filled)) as { [name: string]: Json }) }
    }
  }
}

/** Where a problem is, as the fields name it: `customer.country`. */
const placeOf = ({ path }: DataProblem): string => path.join('.')

export function readInput(schema: ObjectData, fields: readonly Field[], draft: InputDraft): ReadInput {
  const read = valueOf(schema, fields, draft)
  if ('ok' in read) return read
  const { value } = read
  if (!isGroup(value)) return { ok: false, fields: new Map(), other: [{ why: 'no_group' }] }
  const problems = checkData(schema, value)
  if (problems.length === 0) return { ok: true, input: value }
  const found = new Map<string, Wrong>()
  const other: Wrong[] = []
  for (const problem of problems) {
    const place = placeOf(problem)
    const field = draft.as === 'fields' ? fields.find(({ id }) => id === place || place.startsWith(`${id}.`)) : undefined
    if (field) found.set(field.id, found.get(field.id) ?? (problem.code === 'missing' ? { why: 'missing' } : { text: problem.message }))
    else other.push({ text: place === '' ? problem.message : `${place}: ${problem.message}` })
  }
  return { ok: false, fields: found, other }
}

/** The input of an earlier try, for the person to change. As JSON when a field of the page could not hold all of it. */
export function draftOf(fields: readonly Field[], value: unknown, name: string): InputDraft {
  if (value === undefined || value === null) return { as: 'fields', typed: {} }
  const text = JSON.stringify(value, null, 2)
  if (text.length > LONGEST_TYPED) return { as: 'file', name, bytes: new Blob([text]).size, value }
  const known = new Set(fields.map(({ id }) => id))
  const places = isGroup(value) ? placesIn(value) : []
  const fits = isGroup(value) && places.every(([place, one]) => known.has(place) && asTyped(one).trim() !== '')
  return fits ? { as: 'fields', typed: Object.fromEntries(places.map(([place, one]) => [place, asTyped(one, fields.find(({ id }) => id === place)?.type)])) } : { as: 'json', text }
}

/** What stands in the fields, as JSON to go on with. What does not fit into its field stays out. */
export function asJson(fields: readonly Field[], draft: InputDraft): string {
  if (draft.as === 'json') return draft.text
  if (draft.as === 'file') return JSON.stringify(draft.value, null, 2)
  const filled = fields.filter(({ id }) => (draft.typed[id] ?? '').trim() !== '').map((field) => [field.id, typedValue(field, draft.typed[field.id]!)] as const)
  return JSON.stringify(fromPlaces(filled.filter(([, value]) => value !== undefined)), null, 2)
}

/** What stays of a draft that nobody has sent yet (`../unsent.ts`). A file of several megabytes finds no room there, and the person still has it. */
export type KeptInput = Exclude<InputDraft, { as: 'file' }>
export const isToKeep = (draft: InputDraft): draft is KeptInput => draft.as !== 'file'
export const isKeptInput = (kept: unknown): kept is KeptInput => isRecord(kept) && ((kept.as === 'fields' && isTyped(kept.typed)) || (kept.as === 'json' && isText(kept.text)))
