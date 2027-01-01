/**
 * What the entries of the company map need of their sources (CMP-8): which tables, and which columns of them. It is worked out by the functions with which the Runtime watches the map of an
 * agent (`packages/agent-ontology/src/evidence`), so both stop an entry for the same reasons.
 */
import { ActionSchema, LinkSchema, MapThingSchema, NumberSchema, ObjectSchema, ReadSchema, RuleSchema, type AgentPackage } from '@nexgile/agent-spec/schema'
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

type Written = Readonly<{ kind: CompanyMapKind; content: EntryContent }>

/** A number over a thing (ACR-7). It adds up in tables that it does not name, and that can lie in several sources. */
export const isOverThing = ({ kind, content }: Written): boolean => kind === 'number' && content.thing !== undefined

/**
 * The needs of these entries in these sources. A number and a link say which columns through the objects that they name, so those have to be among the entries. What a number over a thing needs
 * is known only with its thing, the links and the objects of all its sources: `around` holds those that are not among the entries. `unread`: entries that do not have the form of today any
 * more, so nobody can say what they need.
 */
export function needsOfEntries(entries: readonly Written[], sources: readonly string[], around: readonly Written[] = []): { needs: EntryNeed[]; unread: string[] } {
  const parts: Record<(typeof PARTS)[PartKind][0] | 'things', Record<string, unknown>> = { objects: {}, links: {}, numbers: {}, reads: {}, rules: {}, actions: {}, things: {} }
  const unread: string[] = []
  const take = ({ kind, content }: Written): boolean => {
    if (!isPart(kind) && kind !== 'thing') return true
    const [part, schema] = kind === 'thing' ? (['things', MapThingSchema] as const) : PARTS[kind]
    const read = schema.safeParse({ ...LEFT_OUT, ...content, state: 'draft' })
    if (read.success) parts[part][content.id] = read.data
    return read.success
  }
  for (const one of around) take(one)
  for (const one of entries) if (!take(one) && one.kind !== 'thing') unread.push(nameOf({ kind: one.kind, id: one.content.id }))
  const connections = { connections: Object.fromEntries(sources.map((key) => [key, { kind: 'sql' }])) }
  const needs = needsOf({ ...parts, connections } as unknown as AgentPackage).flatMap(({ part, id, of, needs: all }) => all.flatMap((need): EntryNeed[] => (need.kind === 'database' ? [{ key: { kind: KIND_OF[part], id: of ?? id }, source: need.ref, need, ...(part === 'reads' && need.query && statementOf(parts.reads[id])) }] : [])))
  const asked = new Set(entries.map(({ kind, content }) => nameOf({ kind, id: content.id })))
  return { needs: joined(around.length === 0 ? needs : needs.filter(({ key }) => asked.has(nameOf(key)))), unread }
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
