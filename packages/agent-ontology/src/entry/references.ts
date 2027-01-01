/**
 * The fields of an entry that name another entry, and how they follow when that one gets another id. "customer" of a second system becomes
 * `customer-2` in the map, and what was found with it has to mean this one and not the customer of the first system.
 */
import type { EntryKind } from '../kinds.ts'
import type { EntryContent } from './entry.ts'
import { fieldOf, type OpenPoint } from './open.ts'

/** `*` is each part of a thing, whatever its name. */
export const REFERENCES: Readonly<Record<EntryKind, readonly (readonly [field: string, to: EntryKind])[]>> = {
  object: [],
  rule: [],
  variant: [['rule', 'rule']],
  link: [['from.object', 'object'], ['from.thing', 'thing'], ['to.object', 'object'], ['to.thing', 'thing']],
  thing: [['in.*.object', 'object'], ['in.*.match', 'match']],
  word: [['stands_for.thing', 'thing'], ['stands_for.number', 'number']],
  number: [['object', 'object'], ['thing', 'thing'], ['rates.object', 'object']],
  // its query names several of them, by their names in a query
  example: [],
  read: [['object', 'object']],
  action: [['object', 'object'], ['undo', 'action'], ['check.read', 'read']],
  match: [['from.object', 'object'], ['to.object', 'object']],
}

/** `idOf` gives the id in the map for the id in the list of finds, or `undefined` when the list has no such entry. */
export type IdOf = (kind: EntryKind, id: string) => string | undefined

function withField(value: Record<string, unknown>, [name, ...rest]: readonly string[], id: string): Record<string, unknown> {
  return { ...value, [name!]: rest.length === 0 ? id : withField(value[name!] as Record<string, unknown>, rest, id) }
}

/** The fields of this content that name another entry, each with the way to it. */
export function referencesIn(kind: EntryKind, content: Omit<EntryContent, 'id'>): (readonly [field: string, to: EntryKind])[] {
  return REFERENCES[kind].flatMap(([field, to]) => {
    const [group, inside] = field.split('.*.')
    if (inside === undefined) return [[field, to] as const]
    const parts = fieldOf(content as EntryContent, group!)
    return typeof parts === 'object' && parts !== null ? Object.keys(parts).map((name) => [`${group}.${name}.${inside}`, to] as const) : []
  })
}

/** The content with the ids that the map gave. The same object when nothing changed. */
export function followIds<Content extends Omit<EntryContent, 'id'>>(kind: EntryKind, content: Content, idOf: IdOf): Content {
  let result: Content = content
  for (const [field, to] of referencesIn(kind, content)) {
    const id = fieldOf(content as unknown as EntryContent, field)
    const next = typeof id === 'string' ? idOf(to, id) : undefined
    if (next !== undefined && next !== id) result = withField(result, field.split('.'), next) as Content
  }
  return result
}

/** A guess can name another entry too: "cancel-refund takes it back". */
export function followIdsInPoints(kind: EntryKind, points: readonly OpenPoint[], idOf: IdOf): OpenPoint[] {
  return points.map((point) => {
    const to = REFERENCES[kind].find(([field]) => field === point.field)?.[1]
    const next = to !== undefined && typeof point.value === 'string' ? idOf(to, point.value) : undefined
    return next === undefined || next === point.value ? point : { ...point, value: next }
  })
}
