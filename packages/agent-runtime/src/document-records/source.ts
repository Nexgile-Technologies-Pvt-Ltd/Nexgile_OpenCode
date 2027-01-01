/**
 * Where the records lie that documents name (USE-11, #2475): the object of the leading part of a thing of the business map, in its source, with its key and the
 * fields by which a name is compared. Pure.
 *
 * Nothing of a record is ever kept. What is kept beside a part of a document is its common key, and two keys may only be compared when they come from the same
 * list with the same rule. That is what a `space` names.
 */
import { createHash } from 'node:crypto'
import { type AcrossSources, type CommonKey, keyOfPart, type MapEntries } from '@nexgile/agent-spec/asked'
import { rightsOf } from '@nexgile/agent-spec/meanings'
import { guessFields, type RecordField } from '@nexgile/agent-spec/record-fields'
import { type AgentPackage, type BusinessObject, type KeyReading, leadingPart, type SearchedThing, sourceOfPart } from '@nexgile/agent-spec/schema'
import type { ListHead } from '@nexgile/data-across/match'
import type { JsonObject } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'

export interface RecordSource extends SearchedThing {
  /** The title, the id and the other words for it: what stands in a document in front of its number. */
  called: string[]
  /** The title of its object: "Accounts of the CRM". */
  from: string
  table: BusinessObject
  rule: KeyReading
  isNumber: boolean
  /** The field with the new number of a row that got one. */
  moved: string | null
  /** The field by which of several rows with one key the first one counts. */
  firstBy: string | null
  /** Agents may say the key. Without it an answer has the name alone. */
  isKeyShown: boolean
  /** The fields that say its name, and that agents may show. */
  names: string[]
  /** The fields that say where it is, and that agents may show. Two customers of one name are told apart by them. */
  towns: string[]
  /** What a name in a document is compared by, in fields that agents may use. */
  compared: Partial<Record<RecordField, string[]>>
  /** Only the rows for which this holds, such as the orders of one kind. */
  only?: string
}

export type Maps = Pick<AgentPackage, 'things' | 'objects'> & Partial<Pick<AgentPackage, 'words' | 'links'>>
export const own = <T>(all: Readonly<Record<string, T>>, id: string): T | null => (Object.hasOwn(all, id) ? all[id]! : null)

/** Null: a document cannot name such a thing. Its key takes several fields, or agents may not use the field. */
export function sourceOf(thing: string, maps: Maps): RecordSource | null {
  const one = own(maps.things, thing)
  return one && partOf(thing, leadingPart(one), maps)
}
/** One part of a thing. Its rows are found by the key that all of its parts know. Null, too, for a part whose partners only a match finds. */
export function partOf(thing: string, name: string, maps: Maps): RecordSource | null {
  const part = own(own(maps.things, thing)?.in ?? {}, name)
  return part && part.match === undefined ? sourceIn(thing, { object: part.object, connection: sourceOfPart(name, part), ...keyOfPart(part) }, maps) : null
}
/** `fields`: the one field whose values are the key of the thing. */
export function sourceIn(thing: string, { object, connection, fields: [field, ...more], rule, moved, firstBy }: CommonKey & { object: string; connection: string }, { things, objects, words = {} }: Maps): RecordSource | null {
  const [one, table] = [own(things, thing), own(objects, object)]
  if (!one || !table || field === undefined || more.length > 0) return null
  const key = own(table.fields, field)
  if (key === null || rightsOf(key).length === 0) return null
  const may = (field: string, ...rights: readonly string[]): boolean => { const mine = own(table.fields, field); return mine !== null && rightsOf(mine).some((right) => rights.includes(right)) }
  const guessed = guessFields(table)
  const compared = Object.fromEntries(Object.entries(guessed).filter(([, fields]) => fields.every((field) => may(field, 'show', 'join'))))
  return {
    thing, title: one.title, object, connection, key: field, called: [...new Set([one.title, thing.replaceAll('-', ' '), ...wordsFor(thing, words)])], from: table.title,
    table, rule, isNumber: key.type === 'integer' || (key.type === 'string' && key.format === 'decimal'), moved: moved ?? null, firstBy: firstBy ?? null, isKeyShown: may(field, 'show'),
    names: (guessed.name ?? []).filter((field) => may(field, 'show')), towns: (guessed.town ?? []).filter((field) => may(field, 'show')), compared,
  }
}
/** What the company calls it beside its title: "client", "account". */
const wordsFor = (thing: string, words: AgentPackage['words']): string[] => Object.values(words).flatMap(({ title, also = [], stands_for }) => (stands_for?.thing === thing ? [title, ...also] : []))

export const sourcesOf = (things: readonly SearchedThing[], maps: Maps): RecordSource[] => things.flatMap(({ thing }) => sourceOf(thing, maps) ?? [])

/** Every thing of this map that a document can name. */
export const thingsToName = (maps: Maps): RecordSource[] => Object.keys(maps.things).flatMap((thing) => sourceOf(thing, maps) ?? [])

export const headOf = ({ called, key, rule, isNumber }: Pick<RecordSource, 'called' | 'key' | 'rule' | 'isNumber'>): ListHead => ({ called, parts: [{ field: key, rule, isNumber }] })

/** `account`: the connection of the area behind the name in the package. Two packages with the same list and the same rule find the same records. */
export function spaceOf({ table, key, rule, isNumber, moved }: Pick<RecordSource, 'table' | 'key' | 'rule' | 'isNumber' | 'moved'>, account: string): string {
  const { capitals, strip, strip_end, after, before, only, zeros, values, by_field } = rule
  const how = JSON.parse(JSON.stringify({ capitals, strip, strip_end, after, before, only, zeros, values, by_field })) as JsonObject
  return createHash('sha256').update(canonicalJson({ account, place: table.table ?? table.id, column: table.fields[key]?.column ?? key, how, isNumber, moved: moved === null ? null : (table.fields[moved]?.column ?? moved) })).digest('hex')
}

/** The object alone, as a question can be about it. The thing says only how its key is read. */
export const mapOf = ({ object, table }: Pick<RecordSource, 'object' | 'table'>): { map: MapEntries; ids: string[]; across?: AcrossSources } => ({ map: { objects: { [object]: table }, links: {}, numbers: {}, examples: {} }, ids: [object] })
