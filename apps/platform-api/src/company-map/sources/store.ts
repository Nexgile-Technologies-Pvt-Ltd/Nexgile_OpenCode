/**
 * CMP-3 (#2435): the sources of the company map in the database of the platform (migration 0777_company_sources.sql says what the rows mean).
 *
 * A source that somebody joined with another one is a part of it: its row, its key and its ways stay as they are and count for the other one (`root_id`). So
 * it goes back as it was. Every read here is about the sources that are a part of none, and is cut by right in the statement, before anything is counted.
 */
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import type { CompanySourceAudience } from '@nexgile/platform-client'
import { isOpenOrg } from '../../authz/halted.ts'
import { type Asker, isOpenFor } from '../../data-connections/store.ts'
import { textArray } from '../../modules/directory/store.ts'
import { holdsWords } from '../../text-search/looked-for.ts'

export type { Asker }

export interface SourceRow {
  id: string
  /** By what the list is ordered: the name in small letters as the database writes them. */
  sort: string
  key: string
  otherKeys: string[]
  name: string
  about: string
  system: string
  owner: { id: string; name: string | null } | null
  audience: CompanySourceAudience
  /** Cowork has a way there, or had one until the database was deleted. Then it is whoever may ask that database who sees it. */
  isOfCowork: boolean
  version: number
  createdAt: Date
  updatedAt: Date
}
export interface WayRow {
  id: string
  /** Of the source that it counts for at the end. */
  rootId: string
  sourceId: string
  kind: 'cowork' | 'runtime'
  name: string
  connectionId: string | null
  runtimeId: string | null
  area: string | null
  connection: string | null
  /** The source that it came with, when somebody joined that one with this. */
  part: { key: string; name: string } | null
}

/** Every way of a source `s`, also of the sources that are a part of it. */
const waysOfRoot = (tx: OrgTx): SqlFragment => tx.fragment`company_source_ways w join company_sources p on p.org_id = w.org_id and p.id = w.source_id where p.org_id = s.org_id and p.root_id = s.id`
const isOfCowork = (tx: OrgTx): SqlFragment => tx.fragment`exists (select 1 from ${waysOfRoot(tx)} and w.kind = 'cowork')`

/**
 * The condition that a source `s` is there for somebody. That they may ask databases at all is asked before (`data.ask`). Cowork's own rule decides wherever
 * Cowork has a way, also when its database was deleted: a Runtime that reaches the same system opens nothing.
 */
const isSourceOpen = (tx: OrgTx, asker: Asker): SqlFragment => {
  if (asker.manages && !asker.readers) return tx.fragment`true`
  const person = asker.userId === null || asker.readers ? tx.fragment`false` : tx.fragment`exists (select 1 from company_source_people o where o.org_id = s.org_id and o.source_id = s.id and o.user_id = ${asker.userId}::uuid)`
  return tx.fragment`case when ${isOfCowork(tx)}
    then exists (select 1 from data_connections c where c.org_id = s.org_id and c.id in (select w.connection_id from ${waysOfRoot(tx)}) and ${isOpenFor(tx, asker)})
    else s.audience = 'everyone' or (s.audience = 'people' and ${person}) end`
}
/**
 * The same for `f`, one of the sources that `s` is made of. Each one that has databases of Cowork of its own is there only for who may ask one of them, so that
 * joining two opens nothing: who may ask the one sees neither the name nor the entries of the other.
 */
const isPartOpen = (tx: OrgTx, asker: Asker): SqlFragment => {
  if (asker.manages && !asker.readers) return tx.fragment`true`
  const own = tx.fragment`company_source_ways w where w.org_id = f.org_id and w.source_id = f.id and w.kind = 'cowork'`
  return tx.fragment`case when exists (select 1 from ${own})
    then exists (select 1 from data_connections c where c.org_id = f.org_id and c.id in (select w.connection_id from ${own}) and ${isOpenFor(tx, asker)})
    else ${isSourceOpen(tx, asker)} end`
}
/** The sources of the list as somebody sees them: `f` is the one whose key and name stand for `s`, which is itself unless it is not for them. No `f`: it is not there for them. */
const seenSources = (tx: OrgTx, asker: Asker): SqlFragment => tx.fragment`
  company_sources s cross join lateral (
    select f.id, f.org_id, f.name, f.about, f.system, f.owner_id, f.created_at from company_sources f where f.org_id = s.org_id and f.root_id = s.id and ${isPartOpen(tx, asker)} order by f.id <> s.id, lower(f.name), f.id limit 1
  ) face`

const columns = (tx: OrgTx, asker: Asker): SqlFragment => tx.fragment`
  s.id, lower(face.name) as sort, (select k.key from company_source_keys k where k.org_id = s.org_id and k.source_id = face.id) as key,
  array(select k.key from company_source_keys k join company_sources f on f.org_id = k.org_id and f.id = k.source_id where f.org_id = s.org_id and f.root_id = s.id and f.id <> face.id and ${isPartOpen(tx, asker)} order by k.key) as "otherKeys",
  face.name, face.about, face.system, case when face.owner_id is null then null else jsonb_build_object('id', face.owner_id, 'name', (select u.display_name from users u where u.id = face.owner_id)) end as owner, s.audience, ${isOfCowork(tx)} as "isOfCowork",
  s.version, face.created_at as "createdAt", s.updated_at as "updatedAt"`

export interface SourcePage {
  query?: string
  after?: { name: string; id: string }
  limit: number
}
/** What a search looks at. Only names that stand in the list: one of a connection that somebody may not see would be found by it. */
const isFound = (tx: OrgTx, query: string | undefined): SqlFragment => holdsWords(tx, tx.fragment`concat_ws(' ', face.name, face.about, face.system)`, query)

export async function pageOfSources(tx: OrgTx, asker: Asker, { query, after, limit }: SourcePage): Promise<SourceRow[]> {
  const rows = await tx.named('company_sources.page')<SourceRow>`
    select ${columns(tx, asker)} from ${seenSources(tx, asker)} where s.org_id = ${tx.orgId} and s.into_id is null and ${isFound(tx, query)}
      and (${after?.name ?? null}::text is null or (lower(face.name), s.id) > (${after?.name ?? null}::text, ${after?.id ?? null}::uuid))
    order by lower(face.name), s.id limit ${limit}`
  return rows.map((row) => ({ ...row }))
}
export async function countSources(tx: OrgTx, asker: Asker, query?: string): Promise<number> {
  const [row] = await tx.named('company_sources.count')<{ n: number }>`
    select count(*)::int as n from ${seenSources(tx, asker)} where s.org_id = ${tx.orgId} and s.into_id is null and ${isFound(tx, query)}`
  return row!.n
}

/** By its own key or one of a source that was joined with it. Null: there is none, or it is not open for them, which is the same for them. */
export async function sourceByKey(tx: OrgTx, key: string, asker: Asker): Promise<SourceRow | null> {
  const [row] = await tx.named('company_sources.by_key')<SourceRow>`
    select ${columns(tx, asker)} from ${seenSources(tx, asker)} where s.org_id = ${tx.orgId}
      and s.id = (select f.root_id from company_source_keys k join company_sources f on f.org_id = k.org_id and f.id = k.source_id where k.org_id = ${tx.orgId} and k.key = ${key} and ${isPartOpen(tx, asker)})`
  return row ? { ...row } : null
}

export async function sourceById(tx: OrgTx, id: string, asker: Asker): Promise<SourceRow | null> {
  const [row] = await tx.named('company_sources.by_id')<SourceRow>`select ${columns(tx, asker)} from ${seenSources(tx, asker)} where s.org_id = ${tx.orgId} and s.id = ${id} and s.into_id is null`
  return row ? { ...row } : null
}

/** Each key that leads to a source which is open for somebody now: their own and those of the parts. In one question, however many there are. */
export async function openKeys(tx: OrgTx, asker: Asker): Promise<string[]> {
  const rows = await tx.named('company_sources.open_keys')<{ key: string }>`
    select k.key from company_source_keys k join company_sources f on f.org_id = k.org_id and f.id = k.source_id join company_sources s on s.org_id = f.org_id and s.id = f.root_id
    where k.org_id = ${tx.orgId} and ${isPartOpen(tx, asker)}`
  return rows.map(({ key }) => key)
}

/** Which source of the list each of these keys leads to for somebody, by the key and the name that it has there. A key that leads to nothing that is open for them is left out. */
export async function facesOfKeys(tx: OrgTx, asker: Asker, keys: readonly string[]): Promise<Array<{ key: string; source: string; name: string }>> {
  if (keys.length === 0) return []
  const rows = await tx.named('company_sources.faces')<{ key: string; source: string; name: string }>`
    select k.key, (select own.key from company_source_keys own where own.org_id = s.org_id and own.source_id = face.id) as source, face.name
    from ${seenSources(tx, asker)} join company_sources f on f.org_id = s.org_id and f.root_id = s.id join company_source_keys k on k.org_id = f.org_id and k.source_id = f.id
    where s.org_id = ${tx.orgId} and s.into_id is null and k.key = any(${textArray(keys)}::text[]) and ${isPartOpen(tx, asker)}`
  return rows.map((row) => ({ ...row }))
}

const wayColumns = (tx: OrgTx): SqlFragment => tx.fragment`
  w.id, f.root_id as "rootId", w.source_id as "sourceId", w.kind, w.name, w.connection_id as "connectionId", w.runtime_id as "runtimeId", w.area, w.connection,
  case when f.into_id is null then null else jsonb_build_object('key', (select k.key from company_source_keys k where k.org_id = f.org_id and k.source_id = f.id), 'name', f.name) end as part`
/** Of these sources. A part of one that is not for somebody is left out with its ways; which databases of Cowork they may ask, ways.ts looks up with their states. */
export async function waysOf(tx: OrgTx, rootIds: readonly string[], asker: Asker): Promise<WayRow[]> {
  if (rootIds.length === 0) return []
  const rows = await tx.named('company_sources.ways')<WayRow>`
    select ${wayColumns(tx)} from company_source_ways w join company_sources f on f.org_id = w.org_id and f.id = w.source_id join company_sources s on s.org_id = f.org_id and s.id = f.root_id
    where w.org_id = ${tx.orgId} and f.root_id = any(${textArray(rootIds)}::uuid[]) and ${isPartOpen(tx, asker)} order by w.kind, lower(w.name), w.id`
  return rows.map((row) => ({ ...row }))
}
export async function allWays(tx: OrgTx): Promise<WayRow[]> {
  const rows = await tx.named('company_sources.ways_all')<WayRow>`select ${wayColumns(tx)} from company_source_ways w join company_sources f on f.org_id = w.org_id and f.id = w.source_id where w.org_id = ${tx.orgId}`
  return rows.map((row) => ({ ...row }))
}
/** The key and the name of every source in the list, for who looks after them. */
export async function namesOfSources(tx: OrgTx): Promise<Array<{ id: string; key: string; name: string; system: string }>> {
  const rows = await tx.named('company_sources.names')<{ id: string; key: string; name: string; system: string }>`
    select s.id, k.key, s.name, s.system from company_sources s join company_source_keys k on k.org_id = s.org_id and k.source_id = s.id where s.org_id = ${tx.orgId} and s.into_id is null`
  return rows.map((row) => ({ ...row }))
}

export async function peopleOfSources(tx: OrgTx, ids: readonly string[]): Promise<Map<string, Array<{ id: string; name: string | null }>>> {
  const rows = await tx.named('company_sources.people')<{ source: string; id: string; name: string | null }>`
    select o.source_id as source, o.user_id as id, u.display_name as name from company_source_people o join users u on u.id = o.user_id where o.org_id = ${tx.orgId} and o.source_id = any(${textArray(ids)}::uuid[]) order by lower(u.display_name), o.user_id`
  return Map.groupBy(rows.map((row) => ({ ...row })), ({ source }) => source)
}

// ── changes ─────────────────────────────────────────────────────────────────

/** One change of the list at a time in an organisation: two people who join the same sources, or make two with one name, come one after the other. */
export const lockSources = (tx: OrgTx) => tx.named('company_sources.lock')`select pg_advisory_xact_lock(hashtextextended(${`company-sources:${tx.orgId}`}, 0))`

export async function takenKeys(tx: OrgTx): Promise<Set<string>> {
  const rows = await tx.named('company_sources.keys')<{ key: string }>`select key from company_source_keys where org_id = ${tx.orgId}`
  return new Set(rows.map(({ key }) => key))
}
export async function sourceNamed(tx: OrgTx, name: string, but: string | null): Promise<boolean> {
  const rows = await tx.named('company_sources.name_taken')`select 1 from company_sources where org_id = ${tx.orgId} and into_id is null and lower(name) = lower(${name}) and id is distinct from ${but}::uuid`
  return rows.length > 0
}

export interface NewSource {
  id: string
  key: string
  name: string
  about: string
  system: string
  createdBy: string | null
  at: Date
}
export async function insertSource(tx: OrgTx, row: NewSource): Promise<void> {
  await tx.named('company_sources.insert')`
    insert into company_sources (org_id, id, root_id, name, about, system, created_by, created_at, updated_at) values (${tx.orgId}, ${row.id}, ${row.id}, ${row.name}, ${row.about}, ${row.system}, ${row.createdBy}, ${row.at}, ${row.at})`
  await tx.named('company_sources.insert_key')`insert into company_source_keys (org_id, key, source_id) values (${tx.orgId}, ${row.key}, ${row.id})`
}

export interface NewWay {
  kind: 'cowork' | 'runtime'
  name: string
  connectionId: string | null
  runtimeId: string | null
  area: string | null
  connection: string | null
}
/** False: it belongs to a source already. */
export async function insertWay(tx: OrgTx, sourceId: string, way: NewWay, by: string | null, at: Date): Promise<boolean> {
  const rows = await tx.named('company_sources.insert_way')`
    insert into company_source_ways (org_id, id, source_id, kind, connection_id, runtime_id, area, connection, name, created_by, created_at)
    values (${tx.orgId}, ${Bun.randomUUIDv7()}, ${sourceId}, ${way.kind}, ${way.connectionId}, ${way.runtimeId}, ${way.area}, ${way.connection}, ${way.name}, ${by}, ${at}) on conflict do nothing returning 1`
  return rows.length > 0
}
export const deleteWay = (tx: OrgTx, id: string) => tx.named('company_sources.delete_way')`delete from company_source_ways where org_id = ${tx.orgId} and id = ${id}`
/** What it was called at the end, before its database goes. */
export const nameWay = (tx: OrgTx, connectionId: string, name: string) => tx.named('company_sources.name_way')`update company_source_ways set name = ${name} where org_id = ${tx.orgId} and connection_id = ${connectionId} and name <> ${name}`

export async function updateSource(tx: OrgTx, id: string, row: Pick<SourceRow, 'name' | 'about' | 'audience'> & { ownerId: string | null; at: Date }): Promise<void> {
  await tx.named('company_sources.update')`
    update company_sources set name = ${row.name}, about = ${row.about}, audience = ${row.audience}, owner_id = ${row.ownerId}, version = version + 1, updated_at = ${row.at} where org_id = ${tx.orgId} and id = ${id}`
}
/** Something about its ways changed. */
export const touchSource = (tx: OrgTx, id: string, at: Date) => tx.named('company_sources.touch')`update company_sources set version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
/** Nobody but those who look after it sees it, until they open it again. */
export async function closeSources(tx: OrgTx, ids: readonly string[]): Promise<void> {
  await tx.named('company_sources.close')`update company_sources set audience = 'managers' where org_id = ${tx.orgId} and id = any(${textArray(ids)}::uuid[]) and audience <> 'managers'`
  await tx.named('company_sources.close_people')`delete from company_source_people where org_id = ${tx.orgId} and source_id = any(${textArray(ids)}::uuid[])`
}
/** What stood with another source is open for the same people as that one was, and for no others. */
export async function openAs(tx: OrgTx, id: string, like: string): Promise<void> {
  await tx.named('company_sources.open_as')`update company_sources s set audience = o.audience from company_sources o where s.org_id = ${tx.orgId} and s.id = ${id} and o.org_id = s.org_id and o.id = ${like}`
  await tx.named('company_sources.open_as_out')`delete from company_source_people where org_id = ${tx.orgId} and source_id = ${id}`
  await tx.named('company_sources.open_as_in')`insert into company_source_people (org_id, source_id, user_id) select org_id, ${id}, user_id from company_source_people where org_id = ${tx.orgId} and source_id = ${like}`
}
export async function putSourcePeople(tx: OrgTx, id: string, people: readonly string[]): Promise<void> {
  await tx.named('company_sources.people_out')`delete from company_source_people where org_id = ${tx.orgId} and source_id = ${id} and not (user_id = any(${textArray(people)}::uuid[]))`
  await tx.named('company_sources.people_in')`
    insert into company_source_people (org_id, source_id, user_id) select m.org_id, ${id}, m.user_id from memberships m where m.org_id = ${tx.orgId} and m.user_id = any(${textArray(people)}::uuid[]) on conflict do nothing`
}

/** `id` with all that is a part of it becomes a part of `into`. */
export async function joinInto(tx: OrgTx, id: string, into: string, at: Date): Promise<void> {
  await tx.named('company_sources.join')`
    update company_sources set into_id = case when id = ${id} then ${into}::uuid else into_id end, root_id = ${into}, version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and root_id = ${id}`
}
/** The part that a way came with, just below the source that stands in the list: that one goes back with all that had joined it before. */
export async function partOfWay(tx: OrgTx, rootId: string, sourceId: string): Promise<{ id: string; name: string } | null> {
  const [row] = await tx.named('company_sources.part')<{ id: string; name: string }>`
    with recursive up as (
      select id, name, into_id from company_sources where org_id = ${tx.orgId} and id = ${sourceId}
      union all select s.id, s.name, s.into_id from company_sources s join up on s.id = up.into_id where s.org_id = ${tx.orgId}
    ) select id, name from up where into_id = ${rootId}`
  return row ? { ...row } : null
}
export async function separatePart(tx: OrgTx, id: string, name: string, at: Date): Promise<void> {
  // the source itself first: a row below it may only name a root that is one
  await tx.named('company_sources.separate')`
    with recursive below as (
      select id from company_sources where org_id = ${tx.orgId} and id = ${id}
      union all select s.id from company_sources s join below on s.into_id = below.id where s.org_id = ${tx.orgId}
    ) update company_sources s set into_id = case when s.id = ${id} then null else s.into_id end, root_id = ${id}, name = case when s.id = ${id} then ${name} else s.name end, version = s.version + 1, updated_at = ${at}
      from below where s.org_id = ${tx.orgId} and s.id = below.id`
}
/** Its parts go with it. Their keys stay, and lead nowhere from now on. */
export const deleteSource = (tx: OrgTx, id: string) => tx.named('company_sources.delete')`delete from company_sources where org_id = ${tx.orgId} and id = ${id}`

/** Each side of a pair in the words of the table, in the order of the texts. */
export async function saidApart(tx: OrgTx): Promise<Set<string>> {
  const rows = await tx.named('company_sources.apart')<{ one: string; other: string }>`select one, other from company_sources_apart where org_id = ${tx.orgId}`
  return new Set(rows.map(({ one, other }) => `${one}\n${other}`))
}
export async function sayApart(tx: OrgTx, pairs: ReadonlyArray<readonly [string, string]>, by: string, at: Date): Promise<void> {
  const ordered = pairs.map(([one, other]) => (one < other ? { one, other } : { one: other, other: one }))
  await tx.named('company_sources.say_apart')`
    insert into company_sources_apart (org_id, one, other, said_by, said_at) select ${tx.orgId}, x.one, x.other, ${by}, ${at} from jsonb_to_recordset(${JSON.stringify(ordered)}::text::jsonb) as x(one text, other text) where x.one <> x.other on conflict do nothing`
}
/** Somebody joins them, so the word of before does not count any more. */
export async function forgetApart(tx: OrgTx, pairs: ReadonlyArray<readonly [string, string]>): Promise<void> {
  const ordered = pairs.map(([one, other]) => (one < other ? { one, other } : { one: other, other: one }))
  await tx.named('company_sources.forget_apart')`delete from company_sources_apart a using jsonb_to_recordset(${JSON.stringify(ordered)}::text::jsonb) as x(one text, other text) where a.org_id = ${tx.orgId} and a.one = x.one and a.other = x.other`
}

/** Databases of Cowork that are in no source. */
export async function connectionsWithoutSource(tx: OrgTx): Promise<string[]> {
  const rows = await tx.named('company_sources.without')<{ id: string }>`
    select c.id from data_connections c where c.org_id = ${tx.orgId} and not exists (select 1 from company_source_ways w where w.org_id = c.org_id and w.connection_id = c.id) order by c.created_at, c.id limit 200`
  return rows.map(({ id }) => id)
}

/** Those with a database of Cowork that is in no source: new ones, and ones that wait for somebody's word. */
export const organisationsWithNewDatabases = async (tx: Tx): Promise<string[]> => (await tx.named('company_sources.orgs')<{ id: string }>`
  select distinct c.org_id as id from data_connections c where not exists (select 1 from company_source_ways w where w.org_id = c.org_id and w.connection_id = c.id) and ${isOpenOrg(tx, tx.fragment`c.org_id`)}`).map(({ id }) => id)

// ── the secret of the marks ─────────────────────────────────────────────────

export async function secretOfMarks(tx: OrgTx): Promise<Uint8Array | null> {
  const [row] = await tx.named('company_sources.secret')<{ value: Uint8Array }>`select secret_encrypted as value from company_source_secrets where org_id = ${tx.orgId}`
  return row ? new Uint8Array(row.value) : null
}
/** The one that was there first holds. */
export const keepSecretOfMarks = (tx: OrgTx, sealed: Uint8Array, at: Date) => tx.named('company_sources.keep_secret')`insert into company_source_secrets (org_id, secret_encrypted, created_at) values (${tx.orgId}, ${sealed}, ${at}) on conflict do nothing`
