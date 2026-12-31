/**
 * The fields of an entry that name another entry, and how they follow when that one gets another id. "customer" of a second system becomes
 * `customer-2` in the map, and what was found with it has to mean this one and not the customer of the first system.
 */
import type { EntryKind } from '../kinds.ts'
import type { EntryContent } from './entry.ts'
import { fieldOf, type OpenPoint } from './open.ts'

export const REFERENCES: Readonly<Record<EntryKind, readonly (readonly [field: string, to: EntryKind])[]>> = {
  object: [],
  rule: [],
  variant: [['rule', 'rule']],
  link: [['from.object', 'object'], ['to.object', 'object']],
  number: [['object', 'object']],
  // its query names several of them, by their names in a query
  example: [],
  read: [['object', 'object']],
  action: [['object', 'object'], ['undo', 'action'], ['check.read', 'read']],
}

/** `idOf` gives the id in the map for the id in the list of finds, or `undefined` when the list has no such entry. */
export type IdOf = (kind: EntryKind, id: string) => string | undefined

function withField(value: Record<string, unknown>, [name, ...rest]: readonly string[], id: string): Record<string, unknown> {
  return { ...value, [name!]: rest.length === 0 ? id : withField(value[name!] as Record<string, unknown>, rest, id) }
}

/** The content with the ids that the map gave. The same object when nothing changed. */
export function followIds<Content extends Omit<EntryContent, 'id'>>(kind: EntryKind, content: Content, idOf: IdOf): Content {
  let result: Content = content
  for (const [field, to] of REFERENCES[kind]) {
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
