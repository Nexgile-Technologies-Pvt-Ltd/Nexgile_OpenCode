/**
 * What the entries of the company map need of their sources (CMP-8): which tables, and which columns of them. It is worked out by the functions with which the Runtime watches the map of an
 * agent (`packages/agent-ontology/src/evidence`), so both stop an entry for the same reasons.
 */
import { ActionSchema, LinkSchema, NumberSchema, ObjectSchema, ReadSchema, RuleSchema, type AgentPackage } from '@nexgile/agent-spec/schema'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { needsOf, type DatabaseNeed, type EntryNeeds } from '@nexgile/agent-ontology/evidence'
import type { CompanyMapKey, CompanyMapKind } from '@nexgile/platform-client'
import { nameOf } from '../needs.ts'

/** The kinds that can name a place in a source, with the folder of a package in which such an entry would stand. A thing, a word and an example rest on these. */
const PARTS = {
  object: ['objects', ObjectSchema], link: ['links', LinkSchema], number: ['numbers', NumberSchema], read: ['reads', ReadSchema], rule: ['rules', RuleSchema], action: ['actions', ActionSchema],
} as const
type PartKind = keyof typeof PARTS
const isPart = (kind: CompanyMapKind): kind is PartKind => Object.hasOwn(PARTS, kind)
const KIND_OF: Readonly<Record<EntryNeeds['part'], PartKind>> = { objects: 'object', links: 'link', numbers: 'number', reads: 'read', rules: 'rule', actions: 'action' }

/** An entry may leave these out. They say nothing about what it needs. */
const LEFT_OUT = { source: { kind: 'person', ref: 'nobody' }, owner: 'role:nobody', valid: { from: '2000-01-01', until: null }, state: 'draft' }

export interface EntryNeed {
  key: CompanyMapKey
  /** The key of the source, as the entry names it. */
  source: string
  need: DatabaseNeed
  /** The query of a read that a person wrote by hand. What it needs depends on the tables that are there (query.ts). */
  statement?: string
}

/**
 * The needs of these entries in these sources. A number and a link say which columns through the objects that they name, so those have to be among the entries. `unread`: entries that do not
 * have the form of today any more, so nobody can say what they need.
 */
export function needsOfEntries(entries: ReadonlyArray<{ kind: CompanyMapKind; content: EntryContent }>, sources: readonly string[]): { needs: EntryNeed[]; unread: string[] } {
  const parts: Record<(typeof PARTS)[PartKind][0], Record<string, unknown>> = { objects: {}, links: {}, numbers: {}, reads: {}, rules: {}, actions: {} }
  const unread: string[] = []
  for (const { kind, content } of entries) {
    if (!isPart(kind)) continue
    const [part, schema] = PARTS[kind]
    const read = schema.safeParse({ ...LEFT_OUT, ...content, state: 'draft' })
    if (read.success) parts[part][content.id] = read.data
    else unread.push(nameOf({ kind, id: content.id }))
  }
  const connections = { connections: Object.fromEntries(sources.map((key) => [key, { kind: 'sql' }])) }
  const needs = needsOf({ ...parts, connections } as unknown as AgentPackage).flatMap(({ part, id, of, needs: all }) => all.flatMap((need): EntryNeed[] => (need.kind === 'database' ? [{ key: { kind: KIND_OF[part], id: of ?? id }, source: need.ref, need, ...(part === 'reads' && need.query && statementOf(parts.reads[id])) }] : [])))
  return { needs: joined(needs), unread }
}

const statementOf = (read: unknown): { statement: string } => ({ statement: (read as { call: { query: string } }).call.query })

/** A rule whose variants rest on a source each is one entry. */
function joined(needs: readonly EntryNeed[]): EntryNeed[] {
  const all = new Map<string, EntryNeed>()
  for (const one of needs) {
    const name = `${nameOf(one.key)} ${one.source}`
    const known = all.get(name)
    all.set(name, known ? { ...known, need: { ...known.need, tables: [...known.need.tables, ...one.need.tables] } } : one)
  }
  return [...all.values()]
}
