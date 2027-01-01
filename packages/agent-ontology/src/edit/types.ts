/**
 * Changing the company map by hand (GRF-2, docs/cloud/company-map-graph.md): what an entry says, and what one step of a person does with several of them.
 *
 * Every step holds the whole texts that it leaves behind. So a map is what was there, and then one text after the other, and taking a step back is leaving it out.
 */
import { leadingPart, type MapThing, ownField, type ThingPart } from '@nexgile/agent-spec/schema'
import type { FileKind } from '../kinds.ts'

export type Content = Readonly<Record<string, unknown>>
/** Every kind of entry that the map of a company has. A match of two lists has no box, and goes out with one of them. */
export type MapKind = FileKind | 'match'
/** An entry as somebody writes it: without its state and without who approved it. */
export interface MapText {
  kind: MapKind
  id: string
  content: Content
  /** The part of the company that it belongs to. */
  area: string | null
  /** Where it comes from, as the list of entries says it: `database crm`, `document prices.pdf`. */
  sources: readonly string[]
}
/** By `object/order`. */
export type MapTexts = ReadonlyMap<string, MapText>

export const keyOf = ({ kind, id }: Pick<MapText, 'kind' | 'id'>): string => `${kind}/${id}`
export const kindOf = (key: string): MapKind => key.slice(0, key.indexOf('/')) as MapKind
export const idIn = (key: string): string => key.slice(key.indexOf('/') + 1)

/** What the list of somebody's changes says about a step. The page has the sentences. */
export type StepWhat =
  | { do: 'make'; kind: MapKind; title: string }
  | { do: 'rename'; kind: MapKind; title: string; was: string }
  | { do: 'change'; kind: MapKind; title: string }
  | { do: 'link'; title: string; from: string; to: string }
  | { do: 'join'; from: string; into: string }
  | { do: 'split'; from: string; title: string }
  /** `more`: so many others that hung on it. */
  | { do: 'take_out'; kind: MapKind; title: string; more: number }

/** The texts that a step leaves behind, and the keys of the entries that are not there after it. */
export interface Change { put: readonly MapText[]; out: readonly string[] }
export interface Step extends Change { id: string; what: StepWhat }

export const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
export const groupOf = (value: unknown): Content => (isGroup(value) ? value : {})
export const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')
export const textsOf = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).filter((one): one is string => typeof one === 'string' && one !== '')
export const titleOf = ({ content, id }: Pick<MapText, 'content' | 'id'>): string => textOf(content.title) || id

/** The content with another value there, or without the field. The same field stays in its place. */
export function withField(content: Content, name: string, value: unknown): Content {
  if (value !== undefined) return { ...content, [name]: value }
  if (!Object.hasOwn(content, name)) return content
  const { [name]: _gone, ...rest } = content
  return rest
}

/** The parts of a thing, as far as somebody has written them. */
export const partsOf = (thing: Content): [name: string, part: Content][] => Object.entries(groupOf(thing.in)).map(([name, part]) => [name, groupOf(part)])
/** The part that says which ones there are. */
export const leaderOf = (thing: Content): string | undefined => (textOf(thing.leading) || partsOf(thing).length > 0 ? leadingPart(thing as unknown as Pick<MapThing, 'in' | 'leading'>) : undefined)

/** The fields of an object, by their names, or null when nobody has read them. */
export function fieldsOfObject(map: MapTexts, id: string): Content | null {
  const object = map.get(`object/${id}`)
  return object && isGroup(object.content.fields) ? object.content.fields : null
}

/** What the thing calls this field of one of its parts. Null: the thing has this name for another field of the part. */
export function nameInThing(own: Content, field: string): string | null {
  const common = Object.entries(own).find(([, name]) => name === field)?.[0]
  return common ?? (Object.hasOwn(own, field) ? null : field)
}

/** Whether a part has a field of the thing. `unknown`: nobody has read its object. */
export function hasField(map: MapTexts, part: Content, field: string): boolean | 'unknown' {
  const names = groupOf(part.fields)
  const own = ownField({ fields: names as ThingPart['fields'] }, field)
  // the thing has this name for another field of this part, so this part has none of it
  if (!Object.hasOwn(names, field) && nameInThing(names, own) !== field) return false
  const fields = fieldsOfObject(map, textOf(part.object))
  return fields === null ? 'unknown' : Object.hasOwn(fields, own)
}
