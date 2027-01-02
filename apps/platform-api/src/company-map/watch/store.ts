/**
 * What is kept of the looks at the sources (CMP-8; the migrations 0800_company_map_watch.sql, 0817_company_map_key_counts.sql and 0860_company_map_words.sql say what the columns mean): names of tables and columns with their
 * types, what changed about them, how many keys find a partner, and how many rows have a word of the map. Never a row or a key of a source.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import type { Fit, Renamed, SourceChange, SourceTable } from '@nexgile/agent-ontology/evidence'
import type { FindingState } from '@nexgile/agent-ontology/watch'
import type { CompanyMapFitSign, CompanyMapKey } from '@nexgile/platform-client'
import { isOpenOrg } from '../../authz/halted.ts'
import { textArray } from '../../modules/directory/store.ts'
import { textList } from '../../studio/lists.ts'
import { nameOf } from '../needs.ts'
import type { PairCount, Shares } from './partners.ts'
import type { ObjectWords } from './words.ts'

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
/** A name that the agent found for what is gone, and why it is the one. */
export interface FoundName {
  from: Renamed['from']
  fit: Fit
  because: CompanyMapFitSign
}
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
  /** What had another name once and was said to be the same, the last one at the end: somebody can bring an older text back. */
  names: Renamed[]
  /** What the agent holds for the new name of something that is gone. It changes nothing until a person says that it is the same. */
  found: FoundName[]
  /** The changes of which somebody has a message. */
  told: string | null
  /** How many of its keys found a partner when it was right (partners.ts). Null: nobody has counted yet, or there is nothing to count. */
  shares: Shares | null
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

interface WatchedRow extends Omit<Watched, 'key' | 'finding' | 'right' | 'same' | 'names' | 'found'> {
  kind: CompanyMapKey['kind']
  id: string
  state: WatchState | null
  seen: string | null
  until: Date | null
  foundAt: Date | null
  changes: SourceChange[] | null
  answers: Partial<Pick<Watched, 'right' | 'same' | 'names' | 'found'>> | null
}
const fromRow = ({ kind, id, source, digest, tables, rightAt, state, seen, until, foundAt, changes, answers, told, shares }: WatchedRow): Watched => ({
  key: { kind, id }, source, digest, tables, rightAt, finding: state === null ? null : { state, seen: seen!, until, foundAt: foundAt!, changes: changes! }, right: answers?.right ?? [], same: answers?.same ?? [], names: answers?.names ?? [], found: answers?.found ?? [], told, shares,
})
const watchedColumns = (tx: OrgTx) => tx.fragment`kind, entry_id as id, source, digest, to_jsonb(tables) as tables, right_at as "rightAt", state, seen, until, found_at as "foundAt", changes, answers, told, partners as shares`

/** All that is known of the entries that rest on one of these sources. Null: on any. */
export async function watchedOf(tx: OrgTx, sources: readonly string[] | null, { isFound = false }: { /** Only those of which something was found. */ isFound?: boolean } = {}): Promise<Watched[]> {
  const rows = await tx.named('company_map.watched')<WatchedRow>`
    select ${watchedColumns(tx)} from company_map_watched where org_id = ${tx.orgId} and ${sources === null ? tx.fragment`true` : tx.fragment`source = any(${textList(tx, sources)})`} and ${isFound ? tx.fragment`state is not null` : tx.fragment`true`} order by kind, entry_id, source`
  return rows.map(fromRow)
}

export async function putWatched(tx: OrgTx, rows: readonly Watched[]): Promise<void> {
  for (let from = 0; from < rows.length; from += 500) {
    const values = rows.slice(from, from + 500).map(({ key: { kind, id }, source, digest, tables, rightAt, finding, right, same, names, found, told, shares }) => ({
      kind, entry_id: id, source, digest, tables, right_at: rightAt, state: finding?.state ?? null, seen: finding?.seen ?? null, until: finding?.until ?? null, found_at: finding?.foundAt ?? null, changes: finding?.changes ?? null,
      answers: right.length + same.length + names.length + found.length > 0 ? { right, same, names, ...(found.length > 0 && { found }) } : null, told, partners: shares,
    }))
    await tx.named('company_map.put_watched')`
      insert into company_map_watched (org_id, kind, entry_id, source, digest, tables, right_at, state, seen, until, found_at, changes, answers, told, partners)
      select ${tx.orgId}, r.kind, r.entry_id, r.source, r.digest, array(select jsonb_array_elements_text(r.tables)), r.right_at, r.state, r.seen, r.until, r.found_at, nullif(r.changes::text, 'null')::json, nullif(r.answers::text, 'null')::json, r.told, nullif(r.partners::text, 'null')::json
      from jsonb_to_recordset(${JSON.stringify(values)}::text::jsonb) as r(kind text, entry_id text, source text, digest text, tables jsonb, right_at timestamptz, state text, seen text, until timestamptz, found_at timestamptz, changes jsonb, answers jsonb, told text, partners jsonb)
      on conflict (org_id, kind, entry_id, source) do update set digest = excluded.digest, tables = excluded.tables, right_at = excluded.right_at, state = excluded.state, seen = excluded.seen, until = excluded.until,
        found_at = excluded.found_at, changes = excluded.changes, answers = excluded.answers, told = excluded.told, partners = excluded.partners`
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

// ── how many keys find a partner ─────────────────────────────────────────────

/** `nobody`: who is responsible may not ask all of its sources. `runtime`: only a Runtime reaches one of them. `away`: a source did not answer. `nothing`: there was nothing to count. */
export type WhyNotCounted = 'nobody' | 'runtime' | 'away' | 'nothing'
export interface KeyCount {
  key: CompanyMapKey
  /** Of the text that it is about. */
  digest: string
  /** Null: nobody has counted yet, or it is an object. */
  pairs: PairCount[] | null
  /** Of an object: how many rows have the words by which numbers choose them (words.ts). */
  words: ObjectWords | null
  countedAt: Date | null
  why: WhyNotCounted | null
  /** So often in a row there was no number. */
  tries: number
  nextAt: Date
}

const inKeys = (keys: readonly CompanyMapKey[]) => JSON.stringify(keys.map(({ kind, id }) => ({ kind, entry_id: id })))
/** By the names of the entries (`thing/customer`). */
export async function countsOf(tx: OrgTx, keys: readonly CompanyMapKey[]): Promise<Map<string, KeyCount>> {
  if (keys.length === 0) return new Map()
  const rows = await tx.named('company_map.key_counts')<Omit<KeyCount, 'key'> & { kind: CompanyMapKey['kind']; id: string }>`
    select c.kind, c.entry_id as id, c.digest, c.pairs, c.words, c.counted_at as "countedAt", c.why, c.tries, c.next_at as "nextAt" from company_map_key_counts c
      join jsonb_to_recordset(${inKeys(keys)}::text::jsonb) as r(kind text, entry_id text) on c.kind = r.kind and c.entry_id = r.entry_id
    where c.org_id = ${tx.orgId}`
  return new Map(rows.map(({ kind, id, ...row }) => [nameOf({ kind, id }), { key: { kind, id }, ...row }]))
}
/**
 * Has these counted, each of them once. One that says something else since it was counted is counted anew, and what was counted before is about another text. The numbers about the fields of a thing
 * say themselves what they are about (../leads/count.ts), so they stay until somebody has looked.
 */
export async function wantCounts(tx: OrgTx, texts: ReadonlyArray<{ key: CompanyMapKey; digest: string; /** Of an object. */ words?: ObjectWords }>, at: Date): Promise<void> {
  if (texts.length === 0) return
  const values = texts.map(({ key: { kind, id }, digest, words }) => ({ kind, entry_id: id, digest, words: words ?? null }))
  await tx.named('company_map.want_counts')`
    insert into company_map_key_counts (org_id, kind, entry_id, digest, words, next_at, fields_next_at)
    select ${tx.orgId}, r.kind, r.entry_id, r.digest, nullif(r.words::text, 'null')::json, ${at}::timestamptz, case when r.kind = 'thing' then ${at}::timestamptz end
      from jsonb_to_recordset(${JSON.stringify(values)}::text::jsonb) as r(kind text, entry_id text, digest text, words jsonb)
    on conflict (org_id, kind, entry_id) do update set digest = excluded.digest, words = excluded.words, pairs = null, counted_at = null, why = null, tries = 0, next_at = excluded.next_at,
      fields_next_at = excluded.fields_next_at where company_map_key_counts.digest <> excluded.digest`
}
/** Somebody waits for the numbers of this source: its entries are counted before their night. */
export const wantCountsOf = (tx: OrgTx, sources: readonly string[], at: Date) => tx.named('company_map.want_counts_of')`
  update company_map_key_counts c set next_at = ${at} where c.org_id = ${tx.orgId} and c.next_at > ${at}
    and exists (select 1 from company_map_watched w where w.org_id = c.org_id and w.kind = c.kind and w.entry_id = c.entry_id and w.source = any(${textList(tx, sources)}) and (w.partners is not null or c.kind = 'object'))`
/** Objects of which no number looks for a word any more. */
export async function dropWords(tx: OrgTx, objects: readonly string[]): Promise<void> {
  if (objects.length > 0) await tx.named('company_map.drop_words')`delete from company_map_key_counts where org_id = ${tx.orgId} and kind = 'object' and entry_id = any(${textList(tx, objects)})`
}
/** One program at a time has the order to count an entry. It is due again after `until`, should that program be stopped. */
export async function takeCount(tx: OrgTx, { kind, id }: CompanyMapKey, at: Date, until: Date): Promise<boolean> {
  const [row] = await tx.named('company_map.take_count')`
    update company_map_key_counts set next_at = ${until} where org_id = ${tx.orgId} and kind = ${kind} and entry_id = ${id} and next_at <= ${at} returning 1`
  return row !== undefined
}
/** What came out, or why nothing did: then the numbers of before stay. Only for the text that was counted. Somebody who wanted it counted in the meantime (`next_at` is no time to come) still waits. */
export async function keepCount(tx: OrgTx, { key: { kind, id }, digest, pairs, words, countedAt, why, tries, nextAt }: KeyCount, at: Date): Promise<void> {
  await tx.named('company_map.keep_count')`
    update company_map_key_counts set pairs = ${pairs === null ? null : JSON.stringify(pairs)}::text::json, words = ${words === null ? null : JSON.stringify(words)}::text::json, counted_at = ${countedAt}, why = ${why}, tries = ${tries}, next_at = case when next_at <= ${at} then next_at else ${nextAt} end
    where org_id = ${tx.orgId} and kind = ${kind} and entry_id = ${id} and digest = ${digest}`
}
export const dropCount = (tx: OrgTx, { kind, id }: CompanyMapKey) => tx.named('company_map.drop_count')`delete from company_map_key_counts where org_id = ${tx.orgId} and kind = ${kind} and entry_id = ${id}`

// ── by the clock ─────────────────────────────────────────────────────────────

/** Organisations with a map in which something counts, or did. Those with the switch off are left out before anything else is asked: else theirs would be due for ever, and in the way of others. */
export const organisationsWithMaps = async (tx: Tx): Promise<string[]> => (await tx.named('company_map.watch_orgs')<{ id: string }>`select m.org_id as id from company_maps m where m.version > 0 and ${isOpenOrg(tx, tx.fragment`m.org_id`)}`).map(({ id }) => id)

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
export async function sourcesDue(tx: Tx, orgIds: readonly string[], { at, mapSince, most }: { at: Date; /** After a change of the map alone it is looked again only when the last look is older than this, or when somebody has written an entry anew about which a question is open: they want to see that it is over. */ mapSince: Date; most: number }): Promise<Array<{ orgId: string; sourceId: string }>> {
  const rows = await tx.named('company_map.watch_due')<{ orgId: string; sourceId: string }>`
    select s.org_id as "orgId", s.id as "sourceId" from company_sources s join company_maps m on m.org_id = s.org_id left join company_map_looks l on l.org_id = s.org_id and l.source_id = s.id
    ${newest(tx)}
    where s.into_id is null and m.version > 0 and newest.at is not null and s.org_id = any(${textArray(orgIds)}::uuid[])
      and (l.source_id is null or newest.at > l.newest_at or l.next_at <= ${at} or (m.changes > l.changes and (l.looked_at <= ${mapSince} or exists (
        select 1 from company_sources f join company_source_keys k on k.org_id = f.org_id and k.source_id = f.id join company_map_watched w on w.org_id = k.org_id and w.source = k.key
          join company_map_entries e on e.org_id = w.org_id and e.kind = w.kind and e.entry_id = w.entry_id
        where f.org_id = s.org_id and f.root_id = s.id and w.state = 'asked' and e.state = 'approved' and e.digest <> w.digest))))
    order by l.looked_at nulls first limit ${most}`
  return rows.map((row) => ({ ...row }))
}
/** Entries whose keys are to be counted now. */
export async function countsDue(tx: Tx, orgIds: readonly string[], { at, most }: { at: Date; most: number }): Promise<Array<{ orgId: string; key: CompanyMapKey }>> {
  const rows = await tx.named('company_map.counts_due')<{ orgId: string; kind: CompanyMapKey['kind']; id: string }>`
    select org_id as "orgId", kind, entry_id as id from company_map_key_counts where next_at <= ${at} and org_id = any(${textArray(orgIds)}::uuid[]) order by next_at, org_id, kind, entry_id limit ${most}`
  return rows.map(({ orgId, kind, id }) => ({ orgId, key: { kind, id } }))
}
