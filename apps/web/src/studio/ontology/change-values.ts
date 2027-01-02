/** The single values of an entry, for a form that changes them one by one (ONT-6). Who wants to add or take out a part writes the entry as text. */
import { withoutStrange } from '@nexgile/agent-spec/signs'
import { isGroup, isText } from '../unsent'
import type { MapKind } from './map-entry'

export type ValuePath = readonly (string | number)[]
export interface EntryValue {
  path: ValuePath
  value: string | number | boolean | null
}
export interface ValueGroup {
  /** The field of the entry that holds them. */
  field: string
  values: EntryValue[]
}
type Content = Readonly<Record<string, unknown>>

/** Its id never changes, and another owner is a decision of its own. */
const NOT_HERE = new Set(['id', 'owner', 'title', 'description', 'valid'])
/** Which rule a variant belongs to and which field chooses it is said by the rule. */
const OF_THE_RULE = new Set(['rule', 'by', 'owner_of_rule'])
/** What decides comes first; how a program calls the system comes last. */
const FIRST: Readonly<Record<MapKind, readonly string[]>> = {
  object: ['questions', 'fields'],
  number: ['object', 'thing', 'formula', 'where', 'unit', 'day', 'known', 'also'],
  example: ['question', 'query', 'also'],
  link: ['from', 'to', 'many', 'when', 'inside', 'missing'],
  thing: ['in', 'leading', 'leads'],
  word: ['business_year', 'working_days', 'also', 'avoid', 'language', 'stands_for'],
  match: ['from', 'to', 'compare', 'sure', 'look'],
  read: ['object', 'use', 'needs_all'],
  rule: ['expressions', 'table', 'decided_by'],
  variant: ['values', 'cells', 'rows', 'without', 'otherwise', 'note'],
  action: ['object', 'effect', 'limit', 'approval', 'check'],
}

export function valueGroups(kind: MapKind, content: Content): ValueGroup[] {
  const names = Object.keys(content).filter((name) => !NOT_HERE.has(name) && !(kind === 'variant' && OF_THE_RULE.has(name)))
  const order = [...FIRST[kind].filter((name) => names.includes(name)), ...names.filter((name) => !FIRST[kind].includes(name))]
  return order.map((field) => ({ field, values: valuesIn(content[field], [field]) })).filter(({ values }) => values.length > 0)
}

function valuesIn(value: unknown, path: ValuePath): EntryValue[] {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return [{ path, value }]
  if (Array.isArray(value)) return value.flatMap((item, index) => valuesIn(item, [...path, index]))
  return typeof value === 'object' ? Object.entries(value as object).flatMap(([name, item]) => valuesIn(item, [...path, name])) : []
}

/** The place of a value inside its field: rows and steps by their id, and other items of a list by their number. */
export function placeWords(content: Content, path: ValuePath): string {
  const words: string[] = []
  let value: unknown = content
  for (const [index, name] of path.entries()) {
    value = (value as Record<string | number, unknown> | undefined)?.[name]
    if (index === 0) continue
    const id = typeof name === 'number' ? (value as { id?: unknown } | null | undefined)?.id : undefined
    words.push(typeof id === 'string' ? id : typeof name === 'number' ? String(name + 1) : name)
  }
  return words.join(', ')
}

const valueAt = (content: Content, path: ValuePath): unknown => path.reduce<unknown>((value, name) => (typeof value === 'object' && value !== null ? (value as Record<string | number, unknown>)[name] : undefined), content)

export function withValue(content: Content, path: ValuePath, value: unknown): Content {
  const [name, ...rest] = path
  if (name === undefined) return content
  const inside = (content as Record<string | number, unknown>)[name]
  const next = rest.length === 0 ? value : withValue((inside ?? {}) as Content, rest, value)
  if (Array.isArray(content)) return content.map((item, index) => (index === name ? next : (item as unknown))) as unknown as Content
  if (next === undefined) {
    const { [name]: _gone, ...others } = content as Record<string | number, unknown>
    return others
  }
  return { ...content, [name]: next }
}

/** What somebody typed, as the kind of value that stood there, and without signs that nobody sees. Null: it cannot be one. */
export function typedAs(before: EntryValue['value'], text: string): { value: string | number | boolean | null } | null {
  if (typeof before === 'number') {
    const digits = withoutStrange(text).trim()
    return /^-?\d+$/.test(digits) && Number.isSafeInteger(Number(digits)) ? { value: Number(digits) } : null
  }
  return { value: before === null && text === '' ? null : withoutStrange(text) }
}

/** One value that somebody wrote anew: as it was typed, or yes or no. */
export interface NewValue {
  path: ValuePath
  /** Its place in words. A row that another person took out leaves its number to the next one, and what was written for it must not get there. */
  place: string
  value: string | boolean
}
/** What a person made of an entry and did not save. */
export interface UnsavedChange {
  /** All of the entry, when they wrote it as text. Null: the entry as it is. */
  whole: Content | null
  values: readonly NewValue[]
  /** The text they are at. Null: they are at the form. */
  text: string | null
  /** What the entry said when they began. Only the page of a company map keeps it, which brings together what two people wrote. */
  from?: Content
}

/** `whole` with the new values. `wrong`: where something stands that cannot be a value there. */
export function withNewValues(whole: Content, values: readonly NewValue[]): { content: Content; wrong: readonly ValuePath[] } {
  const wrong: ValuePath[] = []
  let content = whole
  for (const { path, value } of values) {
    const before = valueAt(whole, path)
    const isNoEnd = value === '' && path.join('.') === 'valid.until'
    const read = isNoEnd ? { value: null } : typeof value === 'boolean' ? { value } : typedAs(before === undefined ? '' : (before as EntryValue['value']), value)
    if (read) content = withValue(content, path, read.value)
    else wrong.push(path)
  }
  // the form says that an empty last day means no end, so an entry that gets its first day here gets that too
  const days = content.valid as { from?: unknown; until?: unknown } | null | undefined
  if (values.length > 0 && isGroup(days) && isText(days.from) && days.from !== '' && days.until === undefined) content = withValue(content, ['valid', 'until'], null)
  return { content, wrong }
}

/** Fields that the form always has, also when the entry says nothing there yet. */
const ALWAYS = new Set(['title', 'description', 'valid'])
/** Whether what was written for an earlier form of the entry still has its place in this one. */
export const hasPlace = (content: Content, { path, place }: NewValue): boolean => ALWAYS.has(String(path[0])) || (valueAt(content, path) !== undefined && placeWords(content, path) === place)

const isPath = (kept: unknown): kept is ValuePath => Array.isArray(kept) && kept.every((name) => typeof name === 'string' || typeof name === 'number')
const isNewValue = (kept: unknown): kept is NewValue => isGroup(kept) && isPath(kept.path) && isText(kept.place) && (isText(kept.value) || typeof kept.value === 'boolean')
export const isUnsavedChange = (kept: unknown): kept is UnsavedChange =>
  isGroup(kept) && (kept.whole === null || isGroup(kept.whole)) && (kept.text === null || isText(kept.text)) && (kept.from === undefined || isGroup(kept.from)) && Array.isArray(kept.values) && kept.values.every(isNewValue)
