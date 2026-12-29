/** Entries of a small map for the tests, and what a look found for one of them. */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { placeOf, type ColumnDescription, type TableDescription } from '../../from-sql/describe.ts'
import { changesFor, databaseEvidence, needsOf, tablesNeeded, type Change, type DatabaseNeed, type DatabaseNow, type Evidence, type EvidenceOrNot, type Facts, type Need, type QueryAnswer } from '../index.ts'

/** What an entry says about itself, whatever it is. */
export const HEAD = { title: 'An entry', state: 'approved', owner: 'role:finance-head', valid: { from: '2026-01-01', until: null } }

export type Parts = Partial<Record<'objects' | 'links' | 'numbers' | 'rules' | 'reads' | 'actions', Record<string, object>>>

/** A package with these entries. `erp` is a database, `ledgerly` a service, `desk` a tool server, and `files` holds tables of the package. */
export function packageOf(parts: Parts): AgentPackage {
  const own = (entries: Record<string, object> = {}) => Object.fromEntries(Object.entries(entries).map(([id, entry]) => [id, { ...HEAD, id, source: { kind: 'person', ref: 'Mia' }, ...entry }]))
  return {
    objects: own(parts.objects), links: own(parts.links), numbers: own(parts.numbers), rules: own(parts.rules), reads: own(parts.reads), actions: own(parts.actions),
    connections: { connections: { erp: { kind: 'sql' }, erp2: { kind: 'sql' }, ledgerly: { kind: 'http' }, desk: { kind: 'mcp' }, files: { kind: 'tables' } } },
  } as unknown as AgentPackage
}

export function needsFor(parts: Parts, id?: string): Need[] {
  const all = needsOf(packageOf(parts))
  return (id === undefined ? all[0] : all.find((one) => one.id === id))?.needs ?? []
}

export const evidenceIn = (found: EvidenceOrNot): Evidence => {
  if (!found.ok) throw new Error(found.why)
  return found.evidence
}
export const say = (changes: readonly Change[]): string[] => changes.map(({ effect, text }) => `${effect}: ${text}`)

// --- A database ------------------------------------------------------------------------------------------------------------

export const column = (name: string, kind: ColumnDescription['kind'] = 'text', more: Partial<ColumnDescription> = {}): ColumnDescription => ({ name, kind, type: kind === 'decimal' ? 'numeric(12,2)' : kind, nullable: false, ...more })
export const table = (place: string, columns: ColumnDescription[], more: Partial<TableDescription> = {}): TableDescription => {
  const [schema, name] = place.split('.') as [string, string]
  return { schema, name, kind: 'table', columns, primaryKey: [columns[0]!.name], uniqueKeys: [], foreignKeys: [], rows: { count: 1, how: 'statistics' }, readable: true, ...more }
}

export const INVOICES = table('public.invoices', [column('id'), column('customer_id'), column('total', 'decimal'), column('status', 'text', { choices: ['open', 'paid'] }), column('note', 'text', { nullable: true, comment: 'What was sold' })], {
  comment: 'Bills to customers', foreignKeys: [{ name: 'fk', columns: ['customer_id'], to: { schema: 'public', name: 'customers' }, toColumns: ['id'] }],
})
export const CUSTOMERS = table('public.customers', [column('id'), column('name')])

export const databaseOf = (tables: readonly TableDescription[], engine: DatabaseNow['engine'] = 'postgresql'): DatabaseNow => ({ engine, tables, described: new Map(tables.filter(({ readable }) => readable).map((one) => [placeOf(one), one])) })

/** What a look at these tables finds for an entry of `erp`. */
export function lookAt(needs: readonly Need[], tables: readonly TableDescription[], query: QueryAnswer | null = null, engine?: DatabaseNow['engine']): Evidence {
  const need = needs.find((one): one is DatabaseNeed => one.kind === 'database')!
  const now = databaseOf(tables, engine)
  // a look describes only the tables that somebody needs
  const described = new Map(tablesNeeded([need], now).map((one) => [placeOf(one), now.described.get(placeOf(one))!]))
  return evidenceIn(databaseEvidence(need, { ...now, described }, 'read/x', query))
}

/** What the owner reads when the tables were `before` at the last look and are `after` now. Null for `before`: there was no look yet. */
export function told(needs: readonly Need[], before: readonly TableDescription[] | null, after: readonly TableDescription[], engine?: DatabaseNow['engine']): string[] {
  const facts: Facts | null = before && lookAt(needs, before, null, engine).facts
  return say(changesFor(facts, lookAt(needs, after, null, engine)))
}

/** The same table with another column in the place of one, or without it. */
export const withColumn = (from: TableDescription, name: string, change: Partial<ColumnDescription> | null): TableDescription => ({
  ...from,
  columns: from.columns.flatMap((one) => (one.name !== name ? [one] : change === null ? [] : [{ ...one, ...change }])),
})
