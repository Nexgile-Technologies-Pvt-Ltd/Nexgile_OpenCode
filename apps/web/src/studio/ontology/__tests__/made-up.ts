/** Entries of a made-up map for the tests of the review page (ONT-6): the ones of the examples of the package format, as the service sends them. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { valueOfFile } from '@nexgile/agent-spec/files'
import type { StudioMapEntry, StudioMapItem, StudioMapKind, StudioMapList } from '@nexgile/platform-client'

const FIXTURES = join(import.meta.dirname, '../../../../../../packages/agent-spec/fixtures/v1')
const FOLDERS: Readonly<Record<StudioMapKind, string>> = { object: 'objects', link: 'links', read: 'reads', rule: 'rules', action: 'actions', number: 'numbers', example: 'examples' }
const KINDS = Object.keys(FOLDERS) as StudioMapKind[]

export interface Example { from: string; kind: StudioMapKind; content: Record<string, unknown> }
/** Every entry of the larger examples: each kind, and each way in which the format lets one be written. */
export const EXAMPLES: readonly Example[] = ['everything', 'refund', 'complaints', 'sales'].flatMap((name) => KINDS.flatMap((kind) => {
  const folder = join(FIXTURES, name, 'ontology', FOLDERS[kind])
  const files = readdirSync(join(FIXTURES, name, 'ontology')).includes(FOLDERS[kind]) ? readdirSync(folder) : []
  return files.map((file) => {
    const { state: _state, source: _source, approved: _approved, outdated: _outdated, ...content } = valueOfFile(`ontology/${FOLDERS[kind]}/${file}`, new Uint8Array(readFileSync(join(folder, file)))) as Record<string, unknown>
    return { from: `${name}/${file}`, kind, content }
  })
}))
export const example = (from: string): Example => {
  const found = EXAMPLES.find((one) => one.from === from)
  if (!found) throw new Error(`There is no example ${from}.`)
  return structuredClone(found)
}

export const AT = '2026-12-20T08:00:00.000Z'
export const DIGEST = (letter: string) => `sha256:${letter.repeat(64)}`

export function item(id: string, over: Partial<StudioMapItem> = {}): StudioMapItem {
  return { kind: 'rule', id, title: `Rule ${id}`, state: 'draft', risk: 'low', alone: null, owner: 'role:shop-lead', sources: ['database shop'], inPackage: false, revision: 1, digest: DIGEST('a'), updatedAt: AT, ...over }
}

export function entry(over: Partial<StudioMapEntry> = {}, from = 'refund/refund-allowed.yaml'): StudioMapEntry {
  const { kind, content } = example(from)
  return {
    ...item(String(content.id)), kind, title: String(content.title), content,
    origins: [], file: `ontology/rules/${String(content.id)}.yaml`, names: [], open: [], problems: [], checks: null, outdated: null, approved: null, approvalNotKnown: false, proposals: [],
    approvals: { needed: 1, given: [] }, ownerPerson: null, blocks: [], rejectMeans: 'out', history: [], olderHistory: false, ...over,
  }
}

export function list(entries: readonly StudioMapItem[], over: Partial<StudioMapList> = {}): StudioMapList {
  const states = { draft: 0, tested: 0, approved: 0, outdated: 0, removed: 0 }
  for (const { state } of entries) states[state] += 1
  return { version: 1, entries: [...entries], next: null, total: entries.length, states, facets: { kinds: [], risks: [], owners: [], sources: [] }, settings: { peopleForFinal: 2, approvers: 2 }, mayDecide: true, approvedByYou: { total: 0, keys: [] }, ...over }
}
