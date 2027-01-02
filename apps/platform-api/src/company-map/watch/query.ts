/**
 * What a query needs that a person wrote by hand (CMP-8, docs/cloud/company-map-changes.md). The Runtime asks the database itself whether it still knows everything in it. Here there is only the list
 * of its tables, and no question is asked for it, so the names are read out of the statement (`data-connections/statement/reads.ts`).
 *
 * A name counts only when the source had it once: as a table and a column that were there when the read was right, or that are there now. Of everything else nobody can say here whether it was ever
 * one: `sysdate`, a view of the system, a table of another database. So nothing is stopped because of a name that somebody here did not understand.
 */
import { type SourceBefore, type SourceNow, type SourceTable, tablesFor } from '@nexgile/agent-ontology/evidence'
import type { DatabaseNeed, TableNeed } from '@nexgile/agent-ontology/evidence'
import type { DatabaseEngine } from '@nexgile/agent-ontology/from-sql'
import { readsOf } from '../../data-connections/statement/reads.ts'

/** A name in a need, in quotes when something in it has a meaning there. */
const written = (name: string): string => (/[".[\]]/.test(name) ? `"${name.replaceAll('"', '""')}"` : name)

export function withQuery(need: DatabaseNeed, statement: string | undefined, before: SourceBefore | null, now: SourceNow): DatabaseNeed {
  const reads = statement === undefined ? null : readsOf(now.engine, statement)
  if (reads === null) return need
  const tables = reads.tables.map((parts): { need: TableNeed; was: SourceTable | null; is: SourceTable | null } => {
    const one: TableNeed = { table: parts.slice(-2).map(written).join('.'), columns: [] }
    const at = (source: SourceNow | null): SourceTable | null => (source && tablesFor({ kind: 'database', ref: need.ref, query: null, tables: [one] }, source)[0]) ?? null
    return { need: one, was: at(before), is: at(now) }
  })
  const columns = [...reads.columns, ...(reads.whole.length > 0 ? fieldsOf(need).map((name) => ({ name, of: reads.whole })) : [])]
  for (const { name, of } of columns) {
    // the one that had it when the read was right: that another table beside it has one of the same name now makes it no less gone
    const at = of.find((table) => has(tables[table]!.was, name, now.engine)) ?? of.find((table) => has(tables[table]!.is, name, now.engine))
    const into = at === undefined ? undefined : tables[at]!.need.columns
    if (into && !into.some((one) => one.name === name)) into.push({ name })
  }
  return { ...need, tables: [...need.tables, ...tables.flatMap((one) => (one.was || one.is ? [one.need] : []))] }
}

/** What the read makes of a row: of `select *` these columns are needed, and of the others none is. */
function fieldsOf({ query }: DatabaseNeed): string[] {
  const row = query?.output.type === 'array' ? query.output.items : query?.output
  return row?.type === 'object' ? Object.keys(row.properties) : []
}

function has(table: SourceTable | null, column: string, engine: DatabaseEngine): boolean {
  if (!table) return false
  const isExact = engine === 'postgresql' || engine === 'redshift'
  return table.columns.some(({ name }) => name === column || (!isExact && name.toLowerCase() === column.toLowerCase()))
}
