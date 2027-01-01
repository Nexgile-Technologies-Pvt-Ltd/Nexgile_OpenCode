/** What is different between two maps: for the watch, which looks what a change touches, and for the page. */
import type { EntryState } from '@nexgile/agent-spec/schema'
import { contentTextOrNull } from './canonical.ts'
import { keyOf, type BusinessMap, type EntryContent, type MapEntry } from './entry.ts'

/** One field that changed. The path names a group's fields; a list is compared as a whole. `undefined` means: it is not there. */
export interface FieldChange {
  path: string[]
  before?: unknown
  after?: unknown
}

export type EntryChange =
  | { key: string; change: 'added'; after: MapEntry }
  | { key: string; change: 'removed'; before: MapEntry }
  | { key: string; change: 'changed'; fields: FieldChange[]; state?: { before: EntryState; after: EntryState } }

/** The changes from `before` to `after`, sorted by their key. Entries that are equal are not there. */
export function diffMaps(before: BusinessMap, after: BusinessMap): EntryChange[] {
  const old = new Map(before.entries.map((entry) => [keyOf(entry), entry]))
  const changes: EntryChange[] = []
  for (const entry of after.entries) {
    const key = keyOf(entry)
    const was = old.get(key)
    old.delete(key)
    if (!was) { changes.push({ key, change: 'added', after: entry }); continue }
    if (was === entry) continue
    const fields = was.content === entry.content ? [] : diffContents(was.content, entry.content)
    const state = was.state === entry.state ? {} : { state: { before: was.state, after: entry.state } }
    if (fields.length > 0 || 'state' in state) changes.push({ key, change: 'changed', fields, ...state })
  }
  for (const [key, entry] of old) changes.push({ key, change: 'removed', before: entry })
  return changes.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

/** The fields that differ, without what the program writes about a text: when its source was read, and since when it counts in the company map. Never throws, also not for a content that nobody could approve: the page shows the person what is in the file. */
export function diffContents(before: EntryContent, after: EntryContent): FieldChange[] {
  const text = contentTextOrNull(before)
  if (text !== null && text === contentTextOrNull(after)) return []
  const changes: FieldChange[] = []
  walk(before, after, [], changes)
  return changes.filter(({ path }) => path[0] !== 'company_map' && !(path[0] === 'source' && path.at(-1) === 'read_at'))
}

const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function walk(before: unknown, after: unknown, path: string[], changes: FieldChange[]): void {
  if (Object.is(before, after)) return
  if (isGroup(before) && isGroup(after)) {
    const names = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    for (const name of names) walk(Object.hasOwn(before, name) ? before[name] : undefined, Object.hasOwn(after, name) ? after[name] : undefined, [...path, name], changes)
    return
  }
  if (Array.isArray(before) && Array.isArray(after) && JSON.stringify(before) === JSON.stringify(after)) return
  changes.push({ path, ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }) })
}
