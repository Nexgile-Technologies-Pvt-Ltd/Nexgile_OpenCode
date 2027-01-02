/**
 * DBR-2 (#1009): configuration tables, their imports and rows, and the cells that sources rest on (`config_tables`,
 * `config_table_versions`, `config_table_rows`, `requirement_source_config_rows`; migration 0289).
 *
 * - **Each source is compared with the value it rests on**, not with that of the import before: a cell that was changed
 *   back is the same again, and a row that is back is no longer gone.
 * - **A source knows its row by the values of the key it was named with**, so it finds the row also after the table was
 *   taken off the project and imported anew with another choice of the key.
 * - Only the rows of the newest import are kept. A table that was taken off keeps none.
 *
 * Locks, always in this order: the table's row, the source's row.
 */
import type { OrgTx } from '@nexgile/db'
import { CONFIG_TABLE_LIMITS, REQUIREMENT_SOURCE_LIMITS, type ConfigTable, type ConfigTableKind, type ConfigTableChange, type ConfigTableImport, type RequirementSourceConfigRow } from '@nexgile/platform-client'
import { columnAt, rowKeyOf, sameValue, type TableContent, type TableDifference } from './compare.ts'
import { foldName } from './file.ts'
import { holdsWords } from '../../text-search/looked-for.ts'
import { nameOrder } from '../../text-search/name-order.ts'

const L = CONFIG_TABLE_LIMITS
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!UUID.test(id)) throw new TypeError('config_tables: not an id')
  return `{${ids.join(',')}}`
}
export const textArray = (values: readonly string[]) => `{${values.map((v) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`
const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

// ── tables ───────────────────────────────────────────────────────────────────

export interface TableRow {
  id: string
  kind: ConfigTableKind
  /** Of a list of flags: the environments that customers use. */
  live: string[]
  name: string
  system: string | null
  key: string[]
  version: number
  takenOn: string
  columns: string[]
  leftOut: string[]
  kept: string[]
  keepReason: string | null
  rowCount: number
  importedAt: Date
  importedBy: string | null
  importedByName: string | null
  removedAt: Date | null
  /** Of a plan of jobs: the map that was written of it (DBR-6). */
  documentId: string | null
  sources: number
  toCheck: number
}

/** A source of the table `t` that counts: at a place that is in a live document. */
const COUNTED = (tx: OrgTx) => tx.fragment`
  from requirement_source_config_rows s join requirement_sources r on r.id = s.source_id and r.org_id = s.org_id join spec_documents d on d.id = r.document_id and d.org_id = r.org_id
  where s.org_id = t.org_id and s.table_id = t.id and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null and d.deleted_at is null`

const TABLE_COLUMNS = (tx: OrgTx) => tx.fragment`
  t.id, t.kind, t.live_environments as live, t.name, t.system, t.key_columns as key, t.version, v.taken_on::text as "takenOn", v.columns, v.left_out as "leftOut", v.kept, v.keep_reason as "keepReason", v.row_count as "rowCount",
  v.imported_at as "importedAt", v.imported_by as "importedBy", u.display_name as "importedByName", t.removed_at as "removedAt", t.document_id as "documentId",
  (select count(distinct (r.document_id, r.anchor))::int ${COUNTED(tx)}) as sources, (select count(distinct (r.document_id, r.anchor))::int ${COUNTED(tx)} and s.state <> 'same') as "toCheck"`

/** The tables of a project; those that were taken off it are left out. */
export async function tablesOf(tx: OrgTx, projectId: string): Promise<TableRow[]> {
  return tx.named('specs.config_tables.list')<TableRow>`
    select ${TABLE_COLUMNS(tx)} from config_tables t join config_table_versions v on v.org_id = t.org_id and v.table_id = t.id and v.version = t.version left join users u on u.id = v.imported_by
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.removed_at is null order by ${nameOrder(tx, tx.fragment`t.name`)}, lower(coalesce(t.system, '')), t.id`
}

/** One table of a project, by its id or by its name and system; one that was taken off the project only with `removed`. */
export async function findTable(tx: OrgTx, projectId: string, by: { id: string } | { name: string; system: string | null }, opts: { removed?: boolean; lock?: boolean } = {}): Promise<TableRow | null> {
  const [id, name, system] = 'id' in by ? [by.id, null, ''] : [null, by.name, by.system ?? '']
  if (opts.lock) {
    await tx.named('specs.config_tables.lock')`
      select 1 from config_tables where org_id = ${tx.orgId} and project_id = ${projectId} and (id = ${id}::uuid or (lower(name) = lower(${name}::text) and lower(coalesce(system, '')) = lower(${system}::text))) for update`
  }
  const [row] = await tx.named('specs.config_tables.find')<TableRow>`
    select ${TABLE_COLUMNS(tx)} from config_tables t join config_table_versions v on v.org_id = t.org_id and v.table_id = t.id and v.version = t.version left join users u on u.id = v.imported_by
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and (t.id = ${id}::uuid or (lower(t.name) = lower(${name}::text) and lower(coalesce(t.system, '')) = lower(${system}::text)))
      and (${opts.removed ?? false} or t.removed_at is null)`
  return row ?? null
}

const personOf = (id: string | null, name: string | null) => (id ? { id, name: name?.slice(0, 200) ?? null } : null)

export const tableJson = (t: TableRow): ConfigTable => ({
  id: t.id,
  kind: t.kind,
  live: t.live,
  name: t.name,
  system: t.system,
  version: t.version,
  takenOn: t.takenOn,
  importedAt: t.importedAt.toISOString(),
  importedBy: personOf(t.importedBy, t.importedByName),
  columns: t.columns,
  key: t.key,
  leftOut: t.leftOut,
  rows: t.rowCount,
  sources: t.sources,
  toCheck: t.toCheck,
})

/** The tables with this name, of this system when one is named. Code may write the schema before the name (`erp.T_LIMITS`), and the person not, or the other way round. */
export function tablesNamed(all: readonly TableRow[], name: string, system?: string): TableRow[] {
  const ofSystem = system === undefined ? all : all.filter((t) => foldName(t.system ?? '') === foldName(system.trim()))
  const exact = ofSystem.filter((t) => foldName(t.name) === foldName(name.trim()))
  if (exact.length > 0) return exact
  const last = (s: string) => foldName(s.trim().split('.').at(-1)!.replace(/^["'`[]|["'`\]]$/g, ''))
  return ofSystem.filter((t) => last(t.name) === last(name))
}

// ── rows and imports ─────────────────────────────────────────────────────────

/** All rows of a table, in the order of the file. */
export async function contentOf(tx: OrgTx, table: Pick<TableRow, 'id' | 'columns' | 'key'>): Promise<TableContent> {
  const rows = await tx.named('specs.config_tables.rows')<{ cells: string[] }>`select cells from config_table_rows where org_id = ${tx.orgId} and table_id = ${table.id} order by position`
  return { columns: table.columns, key: table.key, rows: rows.map((r) => r.cells) }
}

/** The first export in a row in which each row says what it says now (DBR-5), by the row's key. */
export type SameSince = ReadonlyMap<string, string>

export interface NewImport {
  content: TableContent
  sameSince?: SameSince | undefined
  leftOut: string[]
  kept: string[]
  keepReason: string | null
  takenOn: string
  userId: string
}

/** Writes an import as the table's newest version, and its rows in the place of the old ones. */
export async function writeImport(tx: OrgTx, tableId: string, version: number, made: NewImport, difference: TableDifference | null, now: Date): Promise<void> {
  const { content } = made
  await tx.named('specs.config_tables.version_new')`
    insert into config_table_versions (table_id, version, org_id, taken_on, columns, left_out, kept, keep_reason, row_count, added, changed, gone, changes, imported_by, imported_at)
    values (${tableId}, ${version}, ${tx.orgId}, ${made.takenOn}::date, ${textArray(content.columns)}::text[], ${textArray(made.leftOut)}::text[], ${textArray(made.kept)}::text[], ${made.keepReason}, ${content.rows.length},
            ${difference?.added ?? null}, ${difference?.changed ?? null}, ${difference?.gone ?? null}, ${difference ? JSON.stringify(difference.changes) : null}::text::jsonb, ${made.userId}, ${now})`
  await tx.named('specs.config_tables.rows_drop')`delete from config_table_rows where org_id = ${tx.orgId} and table_id = ${tableId}`
  const key = content.key.map((name) => columnAt(content.columns, name))
  const rows = content.rows.map((cells, index) => {
    const k = rowKeyOf(key.map((at) => cells[at]!))
    return { k, p: index + 1, c: cells, s: made.sameSince?.get(k) ?? null }
  })
  for (let from = 0; from < rows.length; from += 1000) {
    await tx.named('specs.config_tables.rows_new')`
      insert into config_table_rows (table_id, row_key, org_id, position, cells, same_since)
      select ${tableId}, x.k, ${tx.orgId}, x.p, x.c, x.s from jsonb_to_recordset(${JSON.stringify(rows.slice(from, from + 1000))}::text::jsonb) as x(k text, p int, c jsonb, s date)`
  }
  // the values of old rows are not kept for longer than somebody looks at them
  await tx.named('specs.config_tables.changes_drop')`update config_table_versions set changes = null where org_id = ${tx.orgId} and table_id = ${tableId} and version <= ${version - L.importsWithChanges} and changes is not null`
  await tx.named('specs.config_tables.versions_drop')`delete from config_table_versions where org_id = ${tx.orgId} and table_id = ${tableId} and version <= ${version - L.imports}`
}

interface ImportRow extends Omit<ConfigTableImport, 'importedAt' | 'importedBy' | 'changes'> {
  importedAt: Date
  importedBy: string | null
  importedByName: string | null
  changes: ConfigTableChange[] | null
}

/** The imports of a table, the newest first. */
export async function importsOf(tx: OrgTx, tableId: string): Promise<ConfigTableImport[]> {
  const rows = await tx.named('specs.config_tables.imports')<ImportRow>`
    select v.version, v.taken_on::text as "takenOn", v.imported_at as "importedAt", v.imported_by as "importedBy", u.display_name as "importedByName", v.row_count as rows, v.added, v.changed, v.gone, v.changes, v.keep_reason as "keepReason"
    from config_table_versions v left join users u on u.id = v.imported_by where v.org_id = ${tx.orgId} and v.table_id = ${tableId} order by v.version desc limit ${L.imports}`
  return rows.map(({ importedByName, importedBy, importedAt, changes, ...r }) => ({ ...r, importedAt: importedAt.toISOString(), importedBy: personOf(importedBy, importedByName), changes: changes ?? [] }))
}

/** One page of the rows that hold `search` in a cell, and how many do. */
export async function rowsPage(tx: OrgTx, table: Pick<TableRow, 'id' | 'columns' | 'key'>, search: string, offset: number, limit: number): Promise<{ rows: Array<{ cells: string[]; sources: number }>; total: number }> {
  const found = await tx.named('specs.config_tables.rows_page')<{ cells: string[]; total: number }>`
    select w.cells, (count(*) over ())::int as total from config_table_rows w
    where w.org_id = ${tx.orgId} and w.table_id = ${table.id} and ${holdsWords(tx, tx.fragment`(select string_agg(c, ' ') from jsonb_array_elements_text(w.cells) c)`, search)}
    order by w.position limit ${limit} offset ${offset}`
  let total = found[0]?.total ?? 0
  if (found.length === 0 && offset > 0) total = (await rowsPage(tx, table, search, 0, 1)).total
  const named = await tx.named('specs.config_tables.named_rows')<{ key: Array<{ column: string; value: string }>; places: number }>`
    select s.key, count(distinct (r.document_id, r.anchor))::int as places from requirement_source_config_rows s join requirement_sources r on r.id = s.source_id and r.org_id = s.org_id
      join spec_documents d on d.id = r.document_id and d.org_id = r.org_id
    where s.org_id = ${tx.orgId} and s.table_id = ${table.id} and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null and d.deleted_at is null group by s.key`
  const isRow = (cells: readonly string[], key: ReadonlyArray<{ column: string; value: string }>) => key.every(({ column, value }) => cells[columnAt(table.columns, column)] === value)
  return { rows: found.map(({ cells }) => ({ cells, sources: named.reduce((n, s) => n + (isRow(cells, s.key) ? s.places : 0), 0) })), total }
}

// ── the sources that name a cell ─────────────────────────────────────────────

/** A cell as a source names it: its row by the values of the key. */
export interface NamedCell {
  tableId: string
  table: string
  key: Array<{ column: string; value: string }>
  column: string
  value: string
  takenOn: string
  version: number
}

export const cellOf = (table: TableRow, cells: readonly string[], column: string): NamedCell => {
  const at = columnAt(table.columns, column)
  return { tableId: table.id, table: table.name, key: table.key.map((name) => ({ column: name, value: cells[columnAt(table.columns, name)]! })), column: table.columns[at]!, value: cells[at]!, takenOn: table.takenOn, version: table.version }
}

const keyWords = (key: NamedCell['key']) => key.map((k) => `${k.column} = ${k.value}`).join(', ')
/** `T_LIMITS, CUSTOMER_TYPE = NEW: MAX_AMOUNT`: how a source calls its cell. */
export const cellLabel = (cell: Pick<NamedCell, 'table' | 'key' | 'column'>): string => Array.from(`${cell.table}, ${keyWords(cell.key)}: ${cell.column}`).slice(0, REQUIREMENT_SOURCE_LIMITS.labelChars).join('')
/** What makes two of them the same: the row, the column and the value; the table is the source's `ref_id`. */
export const cellIdentity = (cell: Pick<NamedCell, 'key' | 'column' | 'value'>): string => sha256Hex(JSON.stringify([cell.key.map((k) => [foldName(k.column), k.value]), foldName(cell.column), cell.value]))

export async function insertSourceCell(tx: OrgTx, sourceId: string, projectId: string, cell: NamedCell, now: Date): Promise<void> {
  // an import that runs now is waited for
  const [table] = await tx.named('specs.config_tables.to_rest_on')<{ version: number; removed: boolean }>`select version, removed_at is not null as removed from config_tables where org_id = ${tx.orgId} and id = ${cell.tableId} for share`
  if (!table) throw new Error('config_tables: the table of a new source is gone')
  await tx.named('specs.config_tables.source_new')`
    insert into requirement_source_config_rows (source_id, org_id, project_id, table_id, key, column_name, value, taken_on, version)
    values (${sourceId}, ${tx.orgId}, ${projectId}, ${cell.tableId}, ${JSON.stringify(cell.key)}::text::jsonb, ${cell.column}, ${cell.value}, ${cell.takenOn}::date, ${cell.version})`
  if (table.version === cell.version || table.removed) return
  const found = await findTable(tx, projectId, { id: cell.tableId })
  if (found) await followSources(tx, found, await contentOf(tx, found), now, sourceId)
}

/** These sources count again after a while in which an import may have passed them by: each is held against its table as it is now. */
export async function followCellsAgain(tx: OrgTx, projectId: string, sourceIds: readonly string[], now: Date): Promise<void> {
  // an import that runs now is waited for
  const rows = await tx.named('specs.config_tables.cells_again')<{ id: string; tableId: string }>`
    select s.source_id as id, t.id as "tableId" from requirement_source_config_rows s join config_tables t on t.org_id = s.org_id and t.id = s.table_id
    where s.org_id = ${tx.orgId} and s.source_id = any(${uuidArray(sourceIds)}::uuid[]) and t.removed_at is null and t.version <> coalesce(s.now_version, s.version) order by t.id, s.source_id for share of t`
  for (const [tableId, group] of Map.groupBy(rows, (r) => r.tableId)) {
    const table = await findTable(tx, projectId, { id: tableId })
    if (!table) continue
    const content = await contentOf(tx, table)
    for (const { id } of group) await followSources(tx, table, content, now, id)
  }
}

interface SourceState {
  id: string
  key: NamedCell['key']
  column: string
  value: string
  state: 'same' | 'changed' | 'gone'
  now: string | null
  /** At a place of a live document: not one of a suggestion that nobody accepted yet, or that was taken away. */
  counts: boolean
  /** The requirement: its document and its place there. One can rest on several cells. */
  place: string
}

/**
 * What an import came to for the sources that name a cell of the table: on how many requirements a cell that counts has
 * another value now, or none, that did not before. One that waits with its suggestion is followed too, and has its change once it is accepted.
 */
export async function followSources(tx: OrgTx, table: Pick<TableRow, 'id' | 'takenOn' | 'version'>, content: TableContent, now: Date, only: string | null = null): Promise<number> {
  const sources = await tx.named('specs.config_tables.sources')<SourceState>`
    select s.source_id as id, s.key, s.column_name as "column", s.value, s.state, s.now_value as now, r.document_id || ' ' || r.anchor as place, (r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null and d.deleted_at is null) as counts
    from requirement_source_config_rows s join requirement_sources r on r.id = s.source_id and r.org_id = s.org_id join spec_documents d on d.id = r.document_id and d.org_id = r.org_id
    where s.org_id = ${tx.orgId} and s.table_id = ${table.id} and (${only}::uuid is null or s.source_id = ${only}::uuid) order by s.source_id for update of s`
  const same: string[] = []
  const gone: string[] = []
  const changed = new Map<string, string[]>()
  const news = new Set<string>()
  // sources name a row by the same columns, but for those from before the key was chosen anew
  for (const group of Map.groupBy(sources, (s) => JSON.stringify(s.key.map((k) => foldName(k.column)))).values()) {
    const at = group[0]!.key.map((k) => columnAt(content.columns, k.column))
    const rows = new Map<string, string[] | null>()
    if (!at.includes(-1)) {
      for (const cells of content.rows) {
        const id = JSON.stringify(at.map((column) => cells[column]!))
        rows.set(id, rows.has(id) ? null : cells)
      }
    }
    for (const s of group) {
      const cells = rows.get(JSON.stringify(s.key.map((k) => k.value)))
      const value = cells?.[columnAt(content.columns, s.column)]
      if (value === undefined) {
        if (s.state === 'gone') continue
        gone.push(s.id)
        if (s.counts) news.add(s.place)
      } else if (sameValue(value, s.value)) {
        if (s.state !== 'same') same.push(s.id)
      } else if (s.state !== 'changed' || s.now !== value) {
        changed.set(value, [...(changed.get(value) ?? []), s.id])
        if (s.counts) news.add(s.place)
      }
    }
  }
  if (same.length > 0) {
    await tx.named('specs.config_tables.sources_same')`
      update requirement_source_config_rows set state = 'same', now_value = null, now_taken_on = null, now_version = null, changed_at = null, told_at = null where org_id = ${tx.orgId} and source_id = any(${uuidArray(same)}::uuid[])`
  }
  if (gone.length > 0) {
    await tx.named('specs.config_tables.sources_gone')`
      update requirement_source_config_rows set state = 'gone', now_value = null, now_taken_on = null, now_version = null, changed_at = ${now}, told_at = null where org_id = ${tx.orgId} and source_id = any(${uuidArray(gone)}::uuid[])`
  }
  for (const [value, ids] of changed) {
    await tx.named('specs.config_tables.sources_changed')`
      update requirement_source_config_rows set state = 'changed', now_value = ${value}, now_taken_on = ${table.takenOn}::date, now_version = ${table.version}, changed_at = ${now}, told_at = null
      where org_id = ${tx.orgId} and source_id = any(${uuidArray(ids)}::uuid[])`
  }
  return news.size
}

interface SourceCellRow extends Omit<RequirementSourceConfigRow, 'seen' | 'now' | 'changedAt'> {
  sourceId: string
  value: string
  takenOn: string
  version: number
  nowValue: string | null
  nowTakenOn: string | null
  nowVersion: number | null
  changedAt: Date | null
}

/** The cells that these sources name. With `shown` false (the kill switch) no change is said. */
export async function cellsOfSources(tx: OrgTx, sourceIds: readonly string[], shown: boolean): Promise<Map<string, RequirementSourceConfigRow>> {
  if (sourceIds.length === 0) return new Map()
  const rows = await tx.named('specs.config_tables.of_sources')<SourceCellRow>`
    select s.source_id as "sourceId", s.table_id as "tableId", t.name as "table", t.system, t.removed_at is not null as removed, s.key, s.column_name as "column", s.value, s.taken_on::text as "takenOn", s.version,
      s.state, s.now_value as "nowValue", s.now_taken_on::text as "nowTakenOn", s.now_version as "nowVersion", s.changed_at as "changedAt", v.taken_on::text as "lastTakenOn"
    from requirement_source_config_rows s join config_tables t on t.id = s.table_id and t.org_id = s.org_id join config_table_versions v on v.org_id = t.org_id and v.table_id = t.id and v.version = t.version
    where s.org_id = ${tx.orgId} and s.source_id = any(${uuidArray(sourceIds)}::uuid[])`
  return new Map(
    rows.map(({ sourceId, value, takenOn, version, nowValue, nowTakenOn, nowVersion, changedAt, state, ...r }) => {
      const isOpen = shown && state !== 'same'
      return [
        sourceId,
        {
          ...r,
          seen: { value, takenOn, version },
          state: isOpen ? state : 'same',
          now: isOpen && nowValue !== null ? { value: nowValue, takenOn: nowTakenOn!, version: nowVersion! } : null,
          changedAt: isOpen ? changedAt!.toISOString() : null,
        },
      ]
    }),
  )
}

/** The table of a source, before the source itself: an import has the table and then asks for the sources that name a cell of it. Whether it has one. */
export async function lockTableOf(tx: OrgTx, sourceId: string): Promise<boolean> {
  const [of] = await tx.named('specs.config_tables.source_table')<{ tableId: string }>`select table_id as "tableId" from requirement_source_config_rows where org_id = ${tx.orgId} and source_id = ${sourceId}`
  if (of) await tx.named('specs.config_tables.confirm_lock')`select 1 from config_tables where org_id = ${tx.orgId} and id = ${of.tableId} for no key update`
  return of !== undefined
}

/**
 * "Still right": the value of the last import takes the place of the one the source rested on. `again`: there was another
 * import since the person looked; `as_it_was`: there is nothing to say, or somebody said it already; `gone`: no such cell.
 */
export async function takeValueOfNow(tx: OrgTx, sourceId: string, changedAt: Date): Promise<'taken' | 'again' | 'as_it_was' | 'gone'> {
  if (!(await lockTableOf(tx, sourceId))) return 'as_it_was'
  const [row] = await tx.named('specs.config_tables.confirm')<{ state: SourceState['state']; key: NamedCell['key']; column: string; now: string | null; changedAt: Date | null }>`
    select state, key, column_name as "column", now_value as now, changed_at as "changedAt" from requirement_source_config_rows where org_id = ${tx.orgId} and source_id = ${sourceId} for update`
  if (!row || row.state === 'same') return 'as_it_was'
  if (row.changedAt!.getTime() !== changedAt.getTime()) return 'again'
  if (row.now === null) return 'gone'
  await tx.named('specs.config_tables.take_now')`
    update requirement_source_config_rows set value = now_value, taken_on = now_taken_on, version = now_version, state = 'same', now_value = null, now_taken_on = null, now_version = null, changed_at = null, told_at = null
    where org_id = ${tx.orgId} and source_id = ${sourceId}`
  await tx.named('specs.config_tables.take_now_quote')`
    update requirement_sources set quote = ${row.now.slice(0, REQUIREMENT_SOURCE_LIMITS.quoteChars)}, quote_sha256 = ${cellIdentity({ key: row.key, column: row.column, value: row.now })} where org_id = ${tx.orgId} and id = ${sourceId}`
  return 'taken'
}
