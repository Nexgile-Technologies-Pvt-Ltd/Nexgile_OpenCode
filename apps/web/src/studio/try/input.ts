/**
 * What a person gives a try (STU-10): in fields, as JSON, or as a file for an input of several megabytes. It is compared with the form of
 * the package before anything is sent. The Runtime does the same again.
 */
import { parseJson } from '@nexgile/agent-spec/json-text'
import { checkData, withNulls, type DataProblem, type Json, type ObjectData, plainData } from '@nexgile/agent-spec/schema'
import { isGroup as isRecord, isText, isTyped } from '../unsent'
import { asTyped, fromPlaces, placesIn, typedValue, whyNotTyped, type Field, type Fields } from '../tests/values'
import { isGiven, isList, isMadeUp, problemsIn, takesInField, toSend, withFiles, withStandIns, withTexts, type FileProblem, type GivenFile } from '../given/given'
import type { StudioKeptFile, StudioTryFile } from '@nexgile/platform-client'

export type InputDraft =
  /** `files`: what stands in a field that takes files (FIL-1). A field has its text or its files, whichever was given last. */
  | { as: 'fields'; typed: Readonly<Record<string, string>>; files?: Readonly<Record<string, readonly GivenFile[]>> }
  | { as: 'json'; text: string }
  | { as: 'file'; name: string; bytes: number; value: unknown }

/**
 * How the area takes files: with those that Studio has, null while nobody knows them. `texts`: the area takes none, and a field for a file is one for
 * its text. Null: the switch is off, and nobody can have given a file.
 */
export type FilesHere = { kept: readonly StudioKeptFile[] | null } | 'texts' | null
const takesFiles = (here: FilesHere): here is { kept: readonly StudioKeptFile[] | null } => here !== null && here !== 'texts'

export type ReadInput =
  /** `files`: those of the input, whose places are empty in it. */
  | { ok: true; input: Fields; files: StudioTryFile[] }
  /** `fields`: what is wrong with each of them. `other`: what belongs to none, such as a mistake in the JSON. */
  | { ok: false; fields: ReadonlyMap<string, Wrong>; other: Wrong[] }
/** A sentence of the package, or the name of one of ours. */
export type Wrong = { text: string } | { why: 'missing' | 'kind' | 'not_json' | 'no_group' } | { file: FileProblem }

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

/** The files in a field. A text that was written there for an area without files is one, `letter.txt`. */
export function filesInField(draft: Extract<InputDraft, { as: 'fields' }>, id: string): readonly GivenFile[] {
  const files = draft.files && Object.hasOwn(draft.files, id) ? draft.files[id]! : undefined
  const text = draft.typed[id] ?? ''
  return files ?? (text.trim() === '' ? [] : [{ name: `${id.split('.').at(-1)}.txt`, text }])
}
/** The text in a field. Of a file that was made up it is the text of that. */
export const textInField = (draft: Extract<InputDraft, { as: 'fields' }>, id: string): string => {
  if (Object.hasOwn(draft.typed, id)) return draft.typed[id]!
  const [first] = draft.files && Object.hasOwn(draft.files, id) ? draft.files[id]! : []
  return first && isMadeUp(first) ? (first.text ?? '') : ''
}
/** The draft with something else in one field. */
export const withTyped = ({ typed, files }: Extract<InputDraft, { as: 'fields' }>, id: string, text: string): InputDraft => ({ as: 'fields', typed: { ...typed, [id]: text }, ...(files && { files: without(files, id) }) })
export const withFilesIn = ({ typed, files }: Extract<InputDraft, { as: 'fields' }>, id: string, given: readonly GivenFile[]): InputDraft => ({ as: 'fields', typed: without(typed, id), files: { ...files, [id]: given } })
const without = <T,>(all: Readonly<Record<string, T>>, id: string): Readonly<Record<string, T>> => Object.fromEntries(Object.entries(all).filter(([name]) => name !== id))

function valueOf(schema: ObjectData, fields: readonly Field[], draft: InputDraft, here: FilesHere): { value: unknown } | { ok: false; fields: Map<string, Wrong>; other: Wrong[] } {
  switch (draft.as) {
    case 'file': return { value: draft.value }
    case 'json':
      try {
        return { value: parseJson(draft.text) }
      } catch {
        return { ok: false, fields: new Map(), other: [{ why: 'not_json' }] }
      }
    case 'fields': {
      // A field that nobody filled in is not there, or null where it has to be there and may be null
      const filled = valuesIn(schema, fields, draft, here)
      const wrong = filled.filter(([, value]) => value === undefined)
      if (wrong.length > 0) return { ok: false, fields: new Map(wrong.map(([id]) => [id, wrongAbout(fields.find((field) => field.id === id)!, textInField(draft, id))])), other: [] }
      return { value: withNulls(schema, withGroups(schema, fromPlaces(filled)) as { [name: string]: Json }) }
    }
  }
}

/** What stands in each field that is filled in. Undefined for what does not fit into it. */
function valuesIn(schema: ObjectData, fields: readonly Field[], draft: Extract<InputDraft, { as: 'fields' }>, here: FilesHere): Array<readonly [id: string, value: unknown]> {
  return fields.flatMap((field): Array<readonly [string, unknown]> => {
    const { id } = field
    if (takesFiles(here) && takesInField(schema, id)) {
      const files = filesInField(draft, id)
      return files.length === 0 ? [] : [[id, isList(schema, id) ? files : files[0]]]
    }
    const text = textInField(draft, id)
    return text.trim() === '' ? [] : [[id, typedValue(field, text)]]
  })
}

/** Where a problem is, as the fields name it: `customer.country`. */
const placeOf = ({ path }: DataProblem): string => path.join('.')

export function readInput(schema: ObjectData, fields: readonly Field[], draft: InputDraft, here: FilesHere = null): ReadInput {
  const read = valueOf(schema, fields, draft, here)
  if ('ok' in read) return read
  if (!isGroup(read.value)) return { ok: false, fields: new Map(), other: [{ why: 'no_group' }] }
  const given = plainData(schema, read.value as Json)
  const value = (takesFiles(here) ? withFiles(schema, given) : here === 'texts' ? withTexts(schema, given) : given) as Fields
  const problems = checkData(schema, takesFiles(here) ? withStandIns(schema, value as Json) : value)
  const ofFiles = takesFiles(here) ? problemsIn(schema, value as Json, here.kept) : []
  if (problems.length + ofFiles.length === 0) {
    const sent = takesFiles(here) ? toSend(schema, value as Json) : { value, files: [] }
    return { ok: true, input: sent.value, files: sent.files }
  }
  const found = new Map<string, Wrong>()
  const other: Wrong[] = []
  for (const problem of problems) {
    const place = placeOf(problem)
    const field = draft.as === 'fields' ? fields.find(({ id }) => id === place || place.startsWith(`${id}.`)) : undefined
    if (field) found.set(field.id, found.get(field.id) ?? (problem.code === 'missing' ? { why: 'missing' } : { text: problem.message }))
    else other.push({ text: place === '' ? problem.message : `${place}: ${problem.message}` })
  }
  for (const { path, problem } of ofFiles) {
    const place = path.join('.')
    const field = draft.as === 'fields' ? fields.find(({ id }) => id === place || place.startsWith(`${id}.`)) : undefined
    if (field) found.set(field.id, found.get(field.id) ?? { file: problem })
    else other.push('text' in problem ? { text: `${place}: ${problem.text}` } : { file: problem })
  }
  return { ok: false, fields: found, other }
}

/** The input of an earlier try, for the person to change. As JSON when a field of the page could not hold all of it. */
export function draftOf(schema: ObjectData, fields: readonly Field[], value: unknown, name: string): InputDraft {
  if (value === undefined || value === null) return { as: 'fields', typed: {} }
  const text = JSON.stringify(value, null, 2)
  // the text of a made-up file is a long one in a small field of its own
  const { rest, files } = isGroup(value) ? filesOutOf(schema, fields, value) : { rest: value, files: {} }
  if ((Object.keys(files).length === 0 ? text : JSON.stringify(rest)).length > LONGEST_TYPED) return { as: 'file', name, bytes: new Blob([text]).size, value }
  const known = new Set(fields.map(({ id }) => id))
  const places = isGroup(rest) ? placesIn(rest) : []
  const fits = isGroup(rest) && places.every(([place, one]) => known.has(place) && asTyped(one).trim() !== '')
  if (!fits) return { as: 'json', text }
  return { as: 'fields', typed: Object.fromEntries(places.map(([place, one]) => [place, asTyped(one, fields.find(({ id }) => id === place)?.type)])), ...(Object.keys(files).length > 0 && { files }) }
}

/** The files that stand in fields of their own, and the rest of the value. */
function filesOutOf(schema: ObjectData, fields: readonly Field[], value: Fields): { rest: Fields; files: Record<string, readonly GivenFile[]> } {
  const files: Record<string, readonly GivenFile[]> = {}
  let rest = value
  for (const { id } of fields) {
    if (!takesInField(schema, id)) continue
    const path = id.split('.')
    const at = path.reduce<unknown>((all, one) => (isGroup(all) && Object.hasOwn(all, one) ? all[one] : undefined), value)
    const given = isList(schema, id) ? at : [at]
    if (!Array.isArray(given) || given.length === 0 || !given.every(isGiven)) continue
    files[id] = given
    rest = withoutPlace(rest, path)
  }
  return { rest, files }
}
function withoutPlace(value: Fields, [name = '', ...inner]: readonly string[]): Fields {
  if (inner.length === 0) return without(value, name)
  const left = withoutPlace(value[name] as Fields, inner)
  // a group that held nothing but the file goes with it
  return Object.keys(left).length === 0 ? without(value, name) : { ...value, [name]: left }
}

/** What stands in the fields, as JSON to go on with. What does not fit into its field stays out. */
export function asJson(schema: ObjectData, fields: readonly Field[], draft: InputDraft, here: FilesHere = null): string {
  if (draft.as === 'json') return draft.text
  if (draft.as === 'file') return JSON.stringify(draft.value, null, 2)
  return JSON.stringify(fromPlaces(valuesIn(schema, fields, draft, here).filter(([, value]) => value !== undefined)), null, 2)
}

/** What stays of a draft that nobody has sent yet (`../unsent.ts`). A file of several megabytes finds no room there, and the person still has it. */
export type KeptInput = Exclude<InputDraft, { as: 'file' }>
export const isToKeep = (draft: InputDraft): draft is KeptInput => draft.as !== 'file'
const isFiles = (kept: unknown): boolean => kept === undefined || (isRecord(kept) && Object.values(kept).every((files) => Array.isArray(files) && files.every(isGiven)))
export const isKeptInput = (kept: unknown): kept is KeptInput => isRecord(kept) && ((kept.as === 'fields' && isTyped(kept.typed) && isFiles(kept.files)) || (kept.as === 'json' && isText(kept.text)))
