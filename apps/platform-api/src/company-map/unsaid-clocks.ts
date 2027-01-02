/**
 * PRV-8 (#2521): times that say no time zone, in a source of which nobody has said by which clock it writes them. They count as times of UTC, and where the source writes the clock of its country,
 * what happens in the last hours of a month counts for the next one. No program can know it, so it is said where somebody describes the table, decides about it, or reads what an agent drafted.
 */
import type { OrgTx } from '@nexgile/db'
import type { EntryContent, OpenPoint } from '@nexgile/agent-ontology/entry'
import { writtenType } from '@nexgile/agent-ontology/from-sql'
import { QUESTION_SQL } from '@nexgile/agent-ontology/questions'
import type { CompanyMapKind, DataSystem } from '@nexgile/platform-client'
import { isGroup } from './needs.ts'

const MOST_NAMES = 4

/** Whether a column holds times and does not say by which clock. */
export function isWithoutClock(type: string, system: DataSystem): boolean {
  const { kind } = writtenType(type, system)
  return kind === 'moment' && QUESTION_SQL[system].timeSort({ kind, type }) === 'local'
}

/** Of these columns of a connection those with such times. One that says its clock has none. */
export async function unsaidColumns(tx: OrgTx, connectionId: string, columns: ReadonlyArray<{ name: string; type: string }>): Promise<string[]> {
  const [unsaid] = await tx.named('company_map.unsaid_clock_of')<{ system: DataSystem }>`
    select system from data_connections where org_id = ${tx.orgId} and id = ${connectionId} and settings->>'time_zone' is null`
  return unsaid ? columns.filter(({ type }) => isWithoutClock(type, unsaid.system)).map(({ name }) => name) : []
}

/** `table`: as an entry names it, `sales.orders` or `orders`. */
export interface TableThere {
  source: string
  table: string
}
/** Of these tables the columns with such times, and the clock that their connection says for them. Null: nobody has said it. */
export async function timesWithoutZone(tx: OrgTx, tables: readonly TableThere[]): Promise<Array<TableThere & { columns: string[]; clock: string | null }>> {
  if (tables.length === 0) return []
  const rows = await tx.named('company_map.times_without_zone')<{ at: number; system: DataSystem; clock: string | null; columns: Array<{ name: string; type: string }> }>`
    select a.at, c.system, c.settings->>'time_zone' as clock, t.columns
    from jsonb_to_recordset(${JSON.stringify(tables.map(({ source, table }, at) => ({ at, source, place: table.toLowerCase() })))}::text::jsonb) as a(at int, source text, place text)
      join company_source_keys k on k.org_id = ${tx.orgId} and k.key = a.source
      join company_sources f on f.org_id = k.org_id and f.id = k.source_id
      join company_sources p on p.org_id = f.org_id and p.root_id = f.root_id
      join company_source_ways w on w.org_id = p.org_id and w.source_id = p.id and w.kind = 'cowork'
      join data_connections c on c.org_id = w.org_id and c.id = w.connection_id
      join data_tables t on t.org_id = c.org_id and t.connection_id = c.id and a.place in (lower(t.name), lower(t.schema_name || '.' || t.name))
    order by a.at, t.schema_name, t.name`
  const found = new Map<string, TableThere & { columns: string[]; clock: string | null }>()
  for (const { at, system, clock, columns } of rows) {
    for (const { name, type } of columns) {
      if (!isWithoutClock(type, system)) continue
      const key = JSON.stringify([at, clock])
      const one = found.get(key) ?? { ...tables[at]!, columns: [], clock }
      if (!one.columns.includes(name)) one.columns.push(name)
      found.set(key, one)
    }
  }
  return [...found.values()]
}
/** Those of them of which nobody has said the clock. */
export const unsaidClocks = async (tx: OrgTx, tables: readonly TableThere[]): Promise<Array<TableThere & { columns: string[] }>> =>
  (await timesWithoutZone(tx, tables)).flatMap(({ clock, ...one }) => (clock === null ? [one] : []))

/**
 * By which clock the sources write the times of which a number is made: part of what it means. `text`: what decides its value (`valueText`), in which only the fields that it uses stand. Empty while
 * nobody has said one, so that nothing becomes another number by itself.
 */
export async function clocksBehind(tx: OrgTx, text: string): Promise<string> {
  const used = (JSON.parse(text) as Array<[CompanyMapKind, Record<string, unknown>, Array<[string, unknown]> | null]>).flatMap(([kind, { table, questions }, fields]) => {
    if (kind !== 'object' || typeof table !== 'string' || !isGroup(questions) || typeof questions.connection !== 'string') return []
    const columns = (fields ?? []).flatMap(([name, field]) => (isGroup(field) && field.format === 'date-time' ? [typeof field.column === 'string' ? field.column : name] : []))
    return columns.length > 0 ? [{ source: questions.connection, table, columns }] : []
  })
  const said = (await timesWithoutZone(tx, used)).flatMap(({ source, table, clock, columns }) =>
    clock !== null && used.some((one) => one.source === source && one.table === table && one.columns.some((column) => columns.includes(column))) ? [[source, table, clock]] : [])
  return said.length === 0 ? '' : JSON.stringify(said.map((one) => JSON.stringify(one)).sort())
}

/** Said once about a table that agents may ask, with the names of its fields. */
export async function unsaidClockOf(tx: OrgTx, { kind, content }: { kind: CompanyMapKind; content: EntryContent }): Promise<OpenPoint[]> {
  const { questions, table, fields } = content
  if (kind !== 'object' || !isGroup(questions) || typeof questions.connection !== 'string' || typeof table !== 'string' || !isGroup(fields)) return []
  const times = Object.entries(fields).filter(([, field]) => isGroup(field) && field.format === 'date-time')
  if (times.length === 0) return []
  const columns = new Set((await unsaidClocks(tx, [{ source: questions.connection, table }])).flatMap((one) => one.columns))
  const unsaid = times.filter(([name, field]) => columns.has(isGroup(field) && typeof field.column === 'string' ? field.column : name)).map(([name, field]) => `"${isGroup(field) && typeof field.title === 'string' ? field.title : name}"`)
  if (unsaid.length === 0) return []
  const isOne = unsaid.length === 1
  const names = unsaid.length > MOST_NAMES ? `${unsaid.slice(0, MOST_NAMES).join(', ')} and ${unsaid.length - MOST_NAMES} more` : unsaid.join(', ')
  return [{
    kind: 'warning', code: 'clock_unsaid', field: 'questions.time_zone', risk: 'middle',
    text: `${names} ${isOne ? 'has' : 'have'} no time zone, and nobody has said by which clock the source writes ${isOne ? 'it' : 'them'}. So ${isOne ? 'it counts' : 'they count'} as UTC. When the source writes the local time of its country, what happens in the last hours of a month counts for the next one. Whoever looks after the databases can say it: Settings, Databases, this source, Change, More settings, Time zone.`,
  }]
}
