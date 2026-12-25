import type { Source } from '@nexgile/agent-spec/schema'
import { approve, entryDigest, newEntry, recordChecks, type Actor, type EntryContent, type MapEntry } from '../index.ts'

export const AT = '2027-01-10T09:00:00Z'
export const LATER = '2027-01-11T09:00:00Z'
export const TODAY = '2027-01-10'
export const LENA: Actor = { kind: 'person', id: 'person:lena@acme.test', roles: ['role:finance-head'] }
export const TOM: Actor = { kind: 'person', id: 'person:tom@acme.test', roles: ['role:clerk'] }
export const FINDER = { kind: 'program', name: 'from-sql' } as const
export const CHECKS = { kind: 'program', name: 'ontology-checks' } as const

export const table = (name: string, ref = 'stockly', more: Partial<Source> = {}): Source => ({ kind: 'database', ref, place: name, found_by: { method: 'key' }, ...more })
export const content = (id: string, more: Record<string, unknown> = {}): EntryContent => ({ id, title: id, source: table(`public.${id}`), owner: 'role:finance-head', valid: { from: '2027-01-01', until: null }, fields: { id: { type: 'integer' } }, ...more })
export const draft = (id = 'invoice', more: Record<string, unknown> = {}): MapEntry => newEntry('object', content(id, more), FINDER, AT)

/** The entry of a change that has to work. */
export function done(changed: { ok: true; entry: MapEntry } | { ok: false; code: string; message: string }): MapEntry {
  if (!changed.ok) throw new Error(`${changed.code}: ${changed.message}`)
  return changed.entry
}
export const tested = async (entry: MapEntry, at = AT) => done(await recordChecks(entry, { digest: await entryDigest(entry), by: CHECKS, at, results: [{ name: 'key is unique', outcome: 'passed' }] }))
export const approved = async (entry: MapEntry, by: Actor = LENA) => done(await approve(entry, { by, at: AT, today: TODAY, seen: await entryDigest(entry) }))
