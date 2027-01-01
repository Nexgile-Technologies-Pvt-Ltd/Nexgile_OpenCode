/**
 * CMP-3 (#2435): what the Runtimes of an organisation told of the databases that their areas reach (migration 0777_company_sources.sql). A Runtime says names,
 * whether a database answers, and digests. All of it is text from elsewhere: it is shown as such, and it is a proposal until a person takes it in.
 */
import type { OrgTx } from '@nexgile/db'
import type { CompanySourceReference } from '@nexgile/platform-client'
import { textArray } from '../../modules/directory/store.ts'
import { like } from '../../data-connections/store.ts'

/** A connection of an area of a Runtime. */
export interface ToldAt {
  runtimeId: string
  area: string
  connection: string
}
export interface ToldRow extends ToldAt {
  system: string
  state: 'ready' | 'failing' | 'checking' | 'paused'
  exact: string[]
  short: string[]
  isOnlyHere: boolean
  /** So many questions each program of the Runtime asks it at the same time. Null: an older one that does not say it. */
  atOnce: number | null
  contentsAt: Date | null
  tables: number | null
}
export interface RuntimeOf {
  id: string
  name: string
  /** It has a key, so it is one that we know. */
  isPaired: boolean
  lastSeenAt: Date | null
  /** Those that tell of their databases now. */
  areas: string[]
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  r.runtime_id as "runtimeId", r.area, r.name as connection, r.system, r.state, to_jsonb(r.marks_exact) as exact, to_jsonb(r.marks_short) as short, r.is_only_here as "isOnlyHere", r.at_once as "atOnce", r.contents_at as "contentsAt",
  case when r.contents_at is null then null else (select count(*)::int from studio_runtime_source_tables t where t.org_id = r.org_id and t.runtime_id = r.runtime_id and t.area = r.area and t.connection = r.name and t.contents = r.contents_digest) end as tables`

/** All of them, or those of these Runtimes. */
export async function toldSources(tx: OrgTx, runtimeIds?: readonly string[]): Promise<ToldRow[]> {
  if (runtimeIds?.length === 0) return []
  const rows = await tx.named('company_sources.told')<ToldRow>`
    select ${COLUMNS(tx)} from studio_runtime_sources r where r.org_id = ${tx.orgId} and (${runtimeIds === undefined} or r.runtime_id = any(${textArray(runtimeIds ?? [])}::uuid[])) order by r.runtime_id, r.area, r.name`
  return rows.map((row) => ({ ...row }))
}
export async function runtimesOf(tx: OrgTx, ids: readonly string[]): Promise<Map<string, RuntimeOf>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('company_sources.runtimes')<RuntimeOf>`
    select r.id, r.name, r.public_key is not null as "isPaired", coalesce(r.last_seen_at, r.paired_at) as "lastSeenAt",
      coalesce((select jsonb_agg(a.area) from studio_runtime_source_areas a where a.org_id = r.org_id and a.runtime_id = r.id), '[]') as areas
    from studio_runtimes r where r.org_id = ${tx.orgId} and r.id = any(${textArray(ids)}::uuid[])`
  return new Map(rows.map((row) => [row.id, { ...row }]))
}

// ── its tables ──────────────────────────────────────────────────────────────

export interface ToldTable {
  schema: string
  name: string
  kind: 'table' | 'view'
  about: string | null
  rows: number | null
  columns: Array<{ name: string; type: string; about: string | null }>
  primaryKey: string[] | null
  references: CompanySourceReference[] | null
}
const ofWay = (tx: OrgTx, { runtimeId, area, connection }: ToldAt) => tx.fragment`
  studio_runtime_source_tables t join studio_runtime_sources r on r.org_id = t.org_id and r.runtime_id = t.runtime_id and r.area = t.area and r.name = t.connection and r.contents_digest = t.contents
  where t.org_id = ${tx.orgId} and t.runtime_id = ${runtimeId} and t.area = ${area} and t.connection = ${connection}`

export async function pageOfToldTables(tx: OrgTx, at: ToldAt, { query, schema, after, limit }: { query?: string; schema?: string; after?: { schema: string; name: string }; limit: number }): Promise<Array<Omit<ToldTable, 'columns' | 'primaryKey' | 'references'> & { columns: number }>> {
  const words = (query ?? '').split(/\s+/).filter(Boolean).slice(0, 10).map(like)
  const rows = await tx.named('company_sources.told_tables')<Omit<ToldTable, 'columns' | 'primaryKey' | 'references'> & { columns: number }>`
    select t.schema_name as schema, t.name, t.kind, t.about, t.row_count as rows, jsonb_array_length(t.columns) as columns from ${ofWay(tx, at)}
      and (${schema ?? null}::text is null or t.schema_name = ${schema ?? null}::text) and (t.schema_name || '.' || t.name || ' ' || coalesce(t.about, '')) ilike all (${textArray(words)}::text[])
      and (${after?.schema ?? null}::text is null or (t.schema_name, t.name) > (${after?.schema ?? null}::text, ${after?.name ?? null}::text))
    order by t.schema_name, t.name limit ${limit}`
  return rows.map((row) => ({ ...row }))
}
export async function toldSchemas(tx: OrgTx, at: ToldAt): Promise<Array<{ name: string; tables: number }>> {
  const rows = await tx.named('company_sources.told_schemas')<{ name: string; tables: number }>`select t.schema_name as name, count(*)::int as tables from ${ofWay(tx, at)} group by 1 order by 1 limit 500`
  return rows.map((row) => ({ ...row }))
}
/** The tables of these names, or all of them when none is said. */
export async function toldTables(tx: OrgTx, at: ToldAt, names: ReadonlyArray<{ schema: string; name: string }> | null): Promise<ToldTable[]> {
  const columns = tx.fragment`t.schema_name as schema, t.name, t.kind, t.about, t.row_count as rows, t.columns, t.primary_key as "primaryKey", t.refs as "references"`
  const rows = names === null
    ? await tx.named('company_sources.told_all')<ToldTable>`select ${columns} from ${ofWay(tx, at)} order by t.schema_name, t.name`
    // from the names to the rows, each over the key of the table
    : await tx.named('company_sources.told_table')<ToldTable>`
        select ${columns} from (select distinct x.schema, x.name from jsonb_to_recordset(${JSON.stringify(names)}::text::jsonb) as x(schema text, name text)) w
          cross join lateral (select t.* from ${ofWay(tx, at)} and t.schema_name = w.schema and t.name = w.name) t order by t.schema_name, t.name`
  return rows.map((row) => ({ ...row }))
}
/** Those with one of these names, in small letters, whatever their case is there. */
export async function toldTablesWithNames(tx: OrgTx, at: ToldAt, names: readonly string[], limit: number): Promise<ToldTable[]> {
  if (names.length === 0) return []
  const rows = await tx.named('company_sources.told_with_names')<ToldTable>`
    select t.schema_name as schema, t.name, t.kind, t.about, t.row_count as rows, t.columns, t.primary_key as "primaryKey", t.refs as "references" from ${ofWay(tx, at)} and lower(t.name) = any(${textArray(names)}::text[])
    order by t.schema_name, t.name limit ${limit}`
  return rows.map((row) => ({ ...row }))
}
