/** Entries of a made-up map for the tests of the review page (ONT-6): the ones of the examples of the package format, as the service sends them. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { valueOfFile } from '@nexgile/agent-spec/files'
import { entriesInFile, type EntryContent } from '@nexgile/agent-ontology/entry'
import type { StudioMapEntry, StudioMapItem, StudioMapKind, StudioMapList } from '@nexgile/platform-client'

const FIXTURES = join(import.meta.dirname, '../../../../../../packages/agent-spec/fixtures/v1')
/** The kinds that have a file of their own. A variant stands in the one of its rule. */
type StudioMapFileKind = Exclude<StudioMapKind, 'variant'>
const FOLDERS: Readonly<Record<StudioMapFileKind, string>> = { object: 'objects', link: 'links', thing: 'things', match: 'matches', word: 'words', read: 'reads', rule: 'rules', action: 'actions', number: 'numbers', example: 'examples' }
const KINDS = Object.keys(FOLDERS) as StudioMapFileKind[]

/** `rule`: of a variant, its rule as the page gets it. */
export interface Example { from: string; kind: StudioMapKind; content: Record<string, unknown>; rule: Record<string, unknown> | null }
/** Every entry of the larger examples: each kind, and each way in which the format lets one be written. */
export const EXAMPLES: readonly Example[] = ['everything', 'refund', 'complaints', 'sales', 'countries', 'one-customer'].flatMap((name) => KINDS.flatMap((kind) => {
  const folder = join(FIXTURES, name, 'ontology', FOLDERS[kind])
  const files = readdirSync(join(FIXTURES, name, 'ontology')).includes(FOLDERS[kind]) ? readdirSync(folder) : []
  return files.flatMap((file) => {
    const { state: _state, source: _source, approved: _approved, outdated: _outdated, ...content } = valueOfFile(`ontology/${FOLDERS[kind]}/${file}`, new Uint8Array(readFileSync(join(folder, file)))) as Record<string, unknown>
    // a table with variants is several entries: `countries/refund-by-country.yaml`, and `countries/refund-by-country.yaml#austria`
    const [own, ...variants] = entriesInFile(kind, content as EntryContent & Record<string, unknown>).map((one) => { const { source: _of, ...said } = one.content; return { ...one, content: said } })
    return [
      { from: `${name}/${file}`, kind, content: own!.content, rule: null },
      ...variants.map((one) => ({ from: `${name}/${file}#${one.content.id.split('.')[1]}`, kind: one.kind, content: one.content as Record<string, unknown>, rule: own!.content as Record<string, unknown> })),
    ]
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
  const { kind, content, rule } = example(from)
  return {
    ...item(String(content.id)), kind, title: String(content.title), content, rule, decides: 'all',
    origins: [], file: `ontology/rules/${String(content.id).split('.')[0]}.yaml`, names: [], open: [], problems: [], checks: null, outdated: null, approved: null, approvalNotKnown: false, proposals: [],
    approvals: { needed: 1, given: [] }, ownerPerson: null, blocks: [], rejectMeans: 'out', history: [], olderHistory: false, ...over,
  }
}

export function list(entries: readonly StudioMapItem[], over: Partial<StudioMapList> = {}): StudioMapList {
  const states = { draft: 0, tested: 0, approved: 0, outdated: 0, removed: 0 }
  for (const { state } of entries) states[state] += 1
  return { version: 1, entries: [...entries], next: null, total: entries.length, states, facets: { kinds: [], risks: [], owners: [], sources: [] }, settings: { peopleForFinal: 2, approvers: 2 }, mayDecide: true, approvedByYou: { total: 0, keys: [] }, ...over }
}
