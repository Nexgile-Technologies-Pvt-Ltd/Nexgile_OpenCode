/**
 * What is kept of the looks at the sources (CMP-8; migration 0788_company_map_watch.sql says what the columns mean): names of tables and columns with their types, and what changed about them.
 * Never a row of a source.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import type { Renamed, SourceChange, SourceTable } from '@nexgile/agent-ontology/evidence'
import type { FindingState } from '@nexgile/agent-ontology/watch'
import type { CompanyMapKey } from '@nexgile/platform-client'
import { textList } from '../../studio/lists.ts'

/** A table that was there at the last look, with the moment of the look that saw it first. 0: at the first look of all. */
export type KnownTable = readonly [schema: string, name: string, since: number]

export interface LookRow {
  sourceId: string
  wayId: string
  readAt: Date
  /** When any of its ways was read last (`newestRead`). */
  newestAt: Date
  contents: string
  tables: KnownTable[]
  changes: number
  nextAt: Date | null
  lookedAt: Date
}

export type WatchState = FindingState | 'back'
export interface Finding {
  state: WatchState
  seen: string
  until: Date | null
  foundAt: Date
  changes: SourceChange[]
}
/** A change of which somebody said that the entry is right all the same: the place, and how it is there. */
export type StillRight = Pick<SourceChange, 'place' | 'is'>
export interface Watched {
  key: CompanyMapKey
  source: string
  digest: string
  /** The prints of the tables that it needs, as they were when it was right last. */
  tables: string[]
  rightAt: Date | null
  finding: Finding | null
  /** What somebody has said already, while the entry waits for an answer about another change: that it is right all the same, and that something has another name now. */
  right: StillRight[]
  same: Renamed[]
  /** The changes of which somebody has a message. */
  told: string | null
}

// ── the looks ────────────────────────────────────────────────────────────────

/** One look at a source at a time, and nobody answers for its changes meanwhile. Taken before the map is held (`lockMap`). */
export const lockWatch = (tx: OrgTx) => tx.named('company_map.watch_lock')`select pg_advisory_xact_lock(hashtextextended(${`company-map-watch:${tx.orgId}`}, 0))`

const lookColumns = (tx: OrgTx) => tx.fragment`source_id as "sourceId", way_id as "wayId", read_at as "readAt", newest_at as "newestAt", contents, tables, changes::float8 as changes, next_at as "nextAt", looked_at as "lookedAt"`
export async function readLook(tx: OrgTx, sourceId: string): Promise<LookRow | null> {
  const [row] = await tx.named('company_map.look')<LookRow>`select ${lookColumns(tx)} from company_map_looks where org_id = ${tx.orgId} and source_id = ${sourceId}`
  return row ? { ...row } : null
}
/** The last look at each source, with the tables that were seen for the first time after `since`, and no others: a source can have thousands. */
export async function readLooks(tx: OrgTx, since: Date): Promise<Map<string, Pick<LookRow, 'sourceId' | 'wayId' | 'readAt'> & { newTables: KnownTable[] }>> {
  const rows = await tx.named('company_map.looks')<Pick<LookRow, 'sourceId' | 'wayId' | 'readAt'> & { newTables: KnownTable[] }>`
    select source_id as "sourceId", way_id as "wayId", read_at as "readAt",
      (select coalesce(json_agg(t order by t->>0, t->>1), '[]'::json) from json_array_elements(tables) t where (t->>2)::float8 > ${since.getTime()}) as "newTables"
    from company_map_looks where org_id = ${tx.orgId}`
  return new Map(rows.map((row) => [row.sourceId, { ...row }]))
}
export async function putLook(tx: OrgTx, { sourceId, wayId, readAt, newestAt, contents, tables, changes, nextAt, lookedAt }: LookRow): Promise<void> {
  await tx.named('company_map.put_look')`
    insert into company_map_looks (org_id, source_id, way_id, read_at, newest_at, contents, tables, changes, next_at, looked_at)
    values (${tx.orgId}, ${sourceId}, ${wayId}, ${readAt}, ${newestAt}, ${contents}, ${JSON.stringify(tables)}::text::json, ${changes}, ${nextAt}, ${lookedAt})
    on conflict (org_id, source_id) do update set way_id = excluded.way_id, read_at = excluded.read_at, newest_at = excluded.newest_at, contents = excluded.contents, tables = excluded.tables, changes = excluded.changes, next_at = excluded.next_at, looked_at = excluded.looked_at`
}
export const setNextLook = (tx: OrgTx, sourceId: string, at: Date | null) => tx.named('company_map.next_look')`update company_map_looks set next_at = ${at} where org_id = ${tx.orgId} and source_id = ${sourceId}`

// ── what is watched ──────────────────────────────────────────────────────────

interface WatchedRow extends Omit<Watched, 'key' | 'finding' | 'right' | 'same'> {
  kind: CompanyMapKey['kind']
  id: string
  state: WatchState | null
  seen: string | null
  until: Date | null
  foundAt: Date | null
  changes: SourceChange[] | null
  answers: Partial<Pick<Watched, 'right' | 'same'>> | null
}
const fromRow = ({ kind, id, source, digest, tables, rightAt, state, seen, until, foundAt, changes, answers, told }: WatchedRow): Watched => ({
  key: { kind, id }, source, digest, tables, rightAt, finding: state === null ? null : { state, seen: seen!, until, foundAt: foundAt!, changes: changes! }, right: answers?.right ?? [], same: answers?.same ?? [], told,
})
const watchedColumns = (tx: OrgTx) => tx.fragment`kind, entry_id as id, source, digest, to_jsonb(tables) as tables, right_at as "rightAt", state, seen, until, found_at as "foundAt", changes, answers, told`

/** All that is known of the entries that rest on one of these sources. Null: on any. */
export async function watchedOf(tx: OrgTx, sources: readonly string[] | null, { isFound = false }: { /** Only those of which something was found. */ isFound?: boolean } = {}): Promise<Watched[]> {
  const rows = await tx.named('company_map.watched')<WatchedRow>`
    select ${watchedColumns(tx)} from company_map_watched where org_id = ${tx.orgId} and ${sources === null ? tx.fragment`true` : tx.fragment`source = any(${textList(tx, sources)})`} and ${isFound ? tx.fragment`state is not null` : tx.fragment`true`} order by kind, entry_id, source`
  return rows.map(fromRow)
}

export async function putWatched(tx: OrgTx, rows: readonly Watched[]): Promise<void> {
  for (let from = 0; from < rows.length; from += 500) {
    const values = rows.slice(from, from + 500).map(({ key: { kind, id }, source, digest, tables, rightAt, finding, right, same, told }) => ({
      kind, entry_id: id, source, digest, tables, right_at: rightAt, state: finding?.state ?? null, seen: finding?.seen ?? null, until: finding?.until ?? null, found_at: finding?.foundAt ?? null, changes: finding?.changes ?? null,
      answers: right.length + same.length > 0 ? { right, same } : null, told,
    }))
    await tx.named('company_map.put_watched')`
      insert into company_map_watched (org_id, kind, entry_id, source, digest, tables, right_at, state, seen, until, found_at, changes, answers, told)
      select ${tx.orgId}, r.kind, r.entry_id, r.source, r.digest, array(select jsonb_array_elements_text(r.tables)), r.right_at, r.state, r.seen, r.until, r.found_at, nullif(r.changes::text, 'null')::json, nullif(r.answers::text, 'null')::json, r.told
      from jsonb_to_recordset(${JSON.stringify(values)}::text::jsonb) as r(kind text, entry_id text, source text, digest text, tables jsonb, right_at timestamptz, state text, seen text, until timestamptz, found_at timestamptz, changes jsonb, answers jsonb, told text)
      on conflict (org_id, kind, entry_id, source) do update set digest = excluded.digest, tables = excluded.tables, right_at = excluded.right_at, state = excluded.state, seen = excluded.seen, until = excluded.until,
        found_at = excluded.found_at, changes = excluded.changes, answers = excluded.answers, told = excluded.told`
  }
}

/** Entries that do not count any more, or that do not rest on this source any more. */
export async function forgetWatched(tx: OrgTx, rows: ReadonlyArray<Pick<Watched, 'key' | 'source'>>): Promise<void> {
  if (rows.length === 0) return
  const values = rows.map(({ key: { kind, id }, source }) => ({ kind, entry_id: id, source }))
  await tx.named('company_map.forget_watched')`
    delete from company_map_watched w using jsonb_to_recordset(${JSON.stringify(values)}::text::jsonb) as r(kind text, entry_id text, source text) where w.org_id = ${tx.orgId} and w.kind = r.kind and w.entry_id = r.entry_id and w.source = r.source`
}

// ── how the tables were ──────────────────────────────────────────────────────

export async function readPrints(tx: OrgTx, prints: readonly string[]): Promise<Map<string, SourceTable>> {
  if (prints.length === 0) return new Map()
  const rows = await tx.named('company_map.prints')<{ print: string; contents: SourceTable }>`select print, contents from company_map_table_prints where org_id = ${tx.orgId} and print = any(${textList(tx, prints)})`
  return new Map(rows.map(({ print, contents }) => [print, contents]))
}
export async function keepPrints(tx: OrgTx, tables: ReadonlyMap<string, SourceTable>): Promise<void> {
  const all = [...tables].map(([print, contents]) => ({ print, contents: JSON.stringify(contents) }))
  for (let from = 0; from < all.length; from += 200) {
    await tx.named('company_map.keep_prints')`
      insert into company_map_table_prints (org_id, print, contents) select ${tx.orgId}, r.print, r.contents::json from jsonb_to_recordset(${JSON.stringify(all.slice(from, from + 200))}::text::jsonb) as r(print text, contents text) on conflict do nothing`
  }
}
/** Prints that no entry names any more. */
export const dropPrints = (tx: OrgTx) => tx.named('company_map.drop_prints')`
  delete from company_map_table_prints p where p.org_id = ${tx.orgId} and not exists (select 1 from company_map_watched w where w.org_id = p.org_id and p.print = any(w.tables))`

// ── by the clock ─────────────────────────────────────────────────────────────

/** When one of the ways of each source `s` was read last, whoever may use it: `newest.at`. */
const newest = (tx: Pick<Tx, 'fragment'>) => tx.fragment`cross join lateral (
      select max(coalesce(c.catalogue_at, r.contents_at)) as at from company_sources p join company_source_ways w on w.org_id = p.org_id and w.source_id = p.id
        left join data_connections c on w.kind = 'cowork' and c.org_id = w.org_id and c.id = w.connection_id
        left join studio_runtime_sources r on w.kind = 'runtime' and r.org_id = w.org_id and r.runtime_id = w.runtime_id and r.area = w.area and r.name = w.connection
      where p.org_id = s.org_id and p.root_id = s.id
    ) newest`
/** Read before the tables are: whatever is written meanwhile is a reason for another look. */
export async function newestRead(tx: OrgTx, sourceId: string): Promise<Date | null> {
  const [row] = await tx.named('company_map.newest_read')<{ at: Date | null }>`select newest.at from company_sources s ${newest(tx)} where s.org_id = ${tx.orgId} and s.id = ${sourceId}`
  return row?.at ?? null
}

/** The source that this database is a way to. Null: none yet, or nothing in the map counts that could rest on it. */
export async function sourceOfConnection(tx: OrgTx, connectionId: string): Promise<string | null> {
  const [found] = await tx.named('company_map.watch_source_of')<{ id: string }>`
    select s.root_id as id from company_source_ways w join company_sources s on s.org_id = w.org_id and s.id = w.source_id join company_maps m on m.org_id = w.org_id
    where w.org_id = ${tx.orgId} and w.connection_id = ${connectionId} and m.version > 0`
  return found?.id ?? null
}

/** Sources of all organisations that somebody has to look at: one that was read since the last look, one whose entries changed, and one that waits for a second look. */
export async function sourcesDue(tx: Tx, { at, mapSince, most }: { at: Date; /** After a change of the map alone it is looked again only when the last look is older than this. */ mapSince: Date; most: number }): Promise<Array<{ orgId: string; sourceId: string }>> {
  const rows = await tx.named('company_map.watch_due')<{ orgId: string; sourceId: string }>`
    select s.org_id as "orgId", s.id as "sourceId" from company_sources s join company_maps m on m.org_id = s.org_id left join company_map_looks l on l.org_id = s.org_id and l.source_id = s.id
    ${newest(tx)}
    where s.into_id is null and m.version > 0 and newest.at is not null
      and (l.source_id is null or newest.at > l.newest_at or l.next_at <= ${at} or (m.changes > l.changes and l.looked_at <= ${mapSince}))
    order by l.looked_at nulls first limit ${most}`
  return rows.map((row) => ({ ...row }))
}
