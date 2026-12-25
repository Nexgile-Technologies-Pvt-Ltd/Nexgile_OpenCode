/** The single values of an entry, for a form that changes them one by one (ONT-6). Who wants to add or take out a part writes the entry as text. */
import type { StudioMapKind } from '@nexgile/platform-client'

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
/** What decides comes first; how a program calls the system comes last. */
const FIRST: Readonly<Record<StudioMapKind, readonly string[]>> = {
  object: ['fields'],
  link: ['from', 'to', 'many', 'when'],
  read: ['object', 'use'],
  rule: ['expressions', 'table', 'decided_by'],
  action: ['object', 'effect', 'limit', 'approval', 'check'],
}

export function valueGroups(kind: StudioMapKind, content: Content): ValueGroup[] {
  const names = Object.keys(content).filter((name) => !NOT_HERE.has(name))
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

/** What somebody typed, as the kind of value that stood there. Null: it cannot be one. */
export function typedAs(before: EntryValue['value'], text: string): { value: string | number | boolean | null } | null {
  if (typeof before === 'number') {
    const digits = text.trim()
    return /^-?\d+$/.test(digits) && Number.isSafeInteger(Number(digits)) ? { value: Number(digits) } : null
  }
  return { value: before === null && text === '' ? null : text }
}
