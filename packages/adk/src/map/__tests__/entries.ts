/** Entries for the tests of the types. Only their state is said here: how one gets into it is tested in `@nexgile/agent-ontology`. */
import type { BusinessMap, EntryContent, MapEntry } from '@nexgile/agent-ontology/entry'
import type { EntryKind } from '@nexgile/agent-ontology'
import type { EntryState } from '@nexgile/agent-spec/schema'

export const TODAY = '2026-12-25'
const TEXT = { type: 'string' }

export function entry(kind: EntryKind, id: string, more: Record<string, unknown> = {}, state: EntryState = 'approved', outdated?: string): MapEntry {
  const own = kind === 'object' ? { fields: { id: TEXT } } : kind === 'link' ? {} : { input: { type: 'object', properties: { id: TEXT }, required: ['id'] }, output: { type: 'object', properties: { id: TEXT }, required: ['id'] } }
  const content = { id, title: `Title of ${id}`, valid: { from: '2026-01-01', until: null }, ...own, ...more } as unknown as EntryContent
  return { kind, content, state, writtenBy: { kind: 'person', id: 'person:mia@acme.test', roles: [] }, writtenAt: '2026-12-01T00:00:00Z', ...(outdated ? { outdated: { at: '2026-12-24T00:00:00Z', by: { kind: 'program', name: 'watch' }, reason: outdated } } : {}) }
}
export const mapOf = (...entries: MapEntry[]): BusinessMap => ({ entries, removed: [] })
