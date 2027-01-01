/**
 * Who may read a document in the system that it comes from (KBS-8). `search_documents.readers` names a reader of there as `there:<number>`, or a whole set of them as `there:s<digest>` where
 * somebody has to stand in several layers, such as a page below another one that is closed. Whoever asks gets the names of all in which they stand (`readersThere`), and the search compares
 * the two as it does for roles.
 *
 * An address stands here only as a digest with the source in it, and so does the id that somebody has there: with some systems it is their address. Nobody needs it back, because a system says
 * the ids again whenever it is asked. What nobody knows about a right counts as nobody: a group that was not read has no members.
 */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import { all, type AreaTx, one, partOf, sqlOf } from './internal.ts'
import type { BaseRow } from './knowledge-bases.ts'
import { words } from './knowledge-rows.ts'
import { sha256 } from './objects.ts'
import { ownIndexesAreBehind } from './outside-indexes.ts'

export interface ReaderThere {
  kind: 'person' | 'group'
  externalId: string
  /** Of a person: digests of their address and of the name with which they sign in there. Undefined, each for itself: nobody has asked for it now, and what is known stays. */
  address?: string | null
  signIn?: string | null
}
/** How such an id stands in the database. */
const digestOf = (source: string, { kind, externalId }: Pick<ReaderThere, 'kind' | 'externalId'>): string => sha256(`${source}\n${kind}\n${externalId}`)
/** These ids by their digests. */
const byDigest = (source: string, kind: ReaderThere['kind'], ids: readonly string[]): Map<string, string> => new Map(ids.map((externalId) => [digestOf(source, { kind, externalId }), externalId]))

/** The number of each of them, by its kind and its id. */
export async function saveReadersThere(tx: AreaTx, source: string, readers: readonly ReaderThere[], at: Date): Promise<(one: Pick<ReaderThere, 'kind' | 'externalId'>) => string> {
  // always in the same order, so that two that save the same people never wait for each other
  const unique = [...new Map(readers.map((reader) => [digestOf(source, reader), reader]))].toSorted(([a], [b]) => (a < b ? -1 : 1))
  if (unique.length === 0) return () => { throw new TypeError('nobody was saved') }
  const rows = JSON.stringify(unique.map(([id, { kind, address, signIn }]) => ({ kind, id, address: address ?? null, sign: signIn ?? null, hasAddress: address !== undefined })))
  const sql = sqlOf(tx)
  const given = partOf(tx)`jsonb_to_recordset(${rows}::text::jsonb) as g (kind text, id text, address text, sign text, "hasAddress" boolean)`
  await sql`
    insert into knowledge_readers (area_id, source_id, kind, external_id, address, sign_in, asked_at)
    select ${tx.area}, ${source}::uuid, g.kind, g.id, g.address, g.sign, case when g."hasAddress" then ${at}::timestamptz end from ${given}
    on conflict (area_id, source_id, kind, external_id) do nothing`
  // `asked_at` is about the address. A name for signing in comes along with some answers and is missing in others, so an answer without one takes none away
  await sql`
    update knowledge_readers r set address = case when g."hasAddress" then g.address else r.address end, sign_in = coalesce(g.sign, case when g."hasAddress" and g.address is distinct from r.address then null else r.sign_in end), asked_at = case when g."hasAddress" then ${at}::timestamptz else r.asked_at end
    from ${given} where r.area_id = ${tx.area} and r.source_id = ${source}::uuid and r.kind = g.kind and r.external_id = g.id and (g."hasAddress" or g.sign <> coalesce(r.sign_in, ''))`
  const known = all(await sqlOf(tx)<{ id: string; number: string }>`
    select r.external_id as id, r.number::text as number from knowledge_readers r join jsonb_to_recordset(${rows}::text::jsonb) as g (kind text, id text) on g.kind = r.kind and g.id = r.external_id
    where r.area_id = ${tx.area} and r.source_id = ${source}::uuid`)
  const numbers = new Map(known.map(({ id, number }) => [id, number]))
  return (reader) => numbers.get(digestOf(source, reader))!
}

export interface GroupThere {
  /** Its number. */
  group: string
  members: readonly string[]
  askedAt: Date
  /** Its members are not known (`unread`), or it lets nobody in. Null: all of them are here. */
  why: string | null
}
/** How many of those that were read before have other members now. */
export async function saveGroupsThere(tx: AreaTx, source: string, groups: readonly GroupThere[]): Promise<number> {
  const sql = sqlOf(tx)
  let changed = 0
  for (const { group, members, askedAt, why } of groups) {
    const list = words(tx, [...new Set(members)])
    const isKnown = one(await sql<{ is: boolean }>`select r.asked_at is not null as is from knowledge_readers r where r.area_id = ${tx.area} and r.source_id = ${source}::uuid and r.number = ${group}::bigint`)?.is ?? false
    await sql`update knowledge_readers set asked_at = ${askedAt}, why = ${why} where area_id = ${tx.area} and source_id = ${source}::uuid and number = ${group}::bigint`
    const left = await sql`delete from knowledge_reader_members m where m.area_id = ${tx.area} and m.source_id = ${source}::uuid and m.group_number = ${group}::bigint and not (m.member_number = any(${list}::bigint[])) returning m.member_number`
    const came = await sql`insert into knowledge_reader_members (area_id, source_id, group_number, member_number) select ${tx.area}, ${source}::uuid, ${group}::bigint, n::bigint from unnest(${list}) n on conflict do nothing returning member_number`
    if (isKnown && left.length + came.length > 0) changed++
  }
  return changed
}

/** Of these people, those for whom somebody has asked since then. */
export async function peopleKnownSince(tx: AreaTx, source: string, ids: readonly string[], since: Date): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const digests = byDigest(source, 'person', ids)
  const rows = all(await sqlOf(tx)<{ id: string }>`
    select r.external_id as id from knowledge_readers r where r.area_id = ${tx.area} and r.source_id = ${source}::uuid and r.kind = 'person' and r.asked_at >= ${since} and r.external_id = any(${words(tx, [...digests.keys()])})`)
  return new Set(rows.map(({ id }) => digests.get(id)!))
}

/** What is known of a group and of those that are in it, however deep. One that contains itself is no problem: each is looked at once. */
export interface GroupNow {
  /** When the oldest of them was read. Null: one of them never was. */
  asOf: Date | null
  /** Of those that were read. */
  oldest: Date | null
  problems: string[]
  /** Somebody is in it, whether or not they are here too. */
  hasPeople: boolean
}
export async function groupsNow(tx: AreaTx, source: string, ids: readonly string[]): Promise<Map<string, GroupNow>> {
  if (ids.length === 0) return new Map()
  const digests = byDigest(source, 'group', ids)
  const rows = all(await sqlOf(tx)<Omit<GroupNow, 'problems'> & { id: string; problems: string }>`
    with recursive inside as (
      select r.external_id as top, r.number from knowledge_readers r where r.area_id = ${tx.area} and r.source_id = ${source}::uuid and r.kind = 'group' and r.external_id = any(${words(tx, [...digests.keys()])})
      union
      select i.top, g.number from inside i join knowledge_reader_members m on m.area_id = ${tx.area} and m.source_id = ${source}::uuid and m.group_number = i.number join knowledge_readers g on g.area_id = ${tx.area} and g.source_id = ${source}::uuid and g.number = m.member_number and g.kind = 'group')
    select i.top as id, case when bool_and(r.asked_at is not null) then min(r.asked_at) end as "asOf", min(r.asked_at) as oldest, coalesce(jsonb_agg(distinct r.why) filter (where r.why is not null), '[]')::text as problems,
      bool_or(exists (select 1 from knowledge_reader_members m join knowledge_readers p on p.area_id = ${tx.area} and p.source_id = ${source}::uuid and p.number = m.member_number and p.kind = 'person' where m.area_id = ${tx.area} and m.source_id = ${source}::uuid and m.group_number = i.number)) as "hasPeople"
    from inside i join knowledge_readers r on r.area_id = ${tx.area} and r.source_id = ${source}::uuid and r.number = i.number group by i.top`)
  return new Map(rows.map(({ id, problems, ...group }) => [digests.get(id)!, { ...group, problems: JSON.parse(problems) as string[] }]))
}

/** Sets of readers with layers, by their names: `s` with a digest, so that none looks like a number. The same one stands here once. */
export async function saveReaderSets(tx: AreaTx, source: string, sets: ReadonlyMap<string, ReadonlyArray<readonly string[]>>): Promise<void> {
  const rows = [...sets].flatMap(([name, layers]) => layers.flatMap((numbers, layer) => numbers.map((number) => ({ name, layer, number }))))
  if (rows.length === 0) return
  await sqlOf(tx)`
    insert into knowledge_reader_sets (area_id, source_id, name, layer, number) select ${tx.area}, ${source}::uuid, g.name, g.layer, g.number from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as g (name text, layer int, number bigint)
    on conflict do nothing`
}

export interface RightsOfFile {
  address: string
  /** As the documents name them. Null: everybody who may search in the base. */
  readers: string[] | null
  /** Why nobody may read it for now. */
  why: string | null
  /** When that was so: the time of the oldest answer that it rests on. */
  at: Date
}

/** Who may read these documents from now on: in every version of the base, and in a change that waits to be read. How many of them others could read before. */
export async function saveRights(tx: AreaTx, base: Pick<BaseRow, 'id' | 'shelf'>, source: string, rights: readonly RightsOfFile[]): Promise<number> {
  if (rights.length === 0) return 0
  const sql = sqlOf(tx)
  const part = partOf(tx)
  const rows = part`jsonb_to_recordset(${JSON.stringify(rights)}::text::jsonb) as g (address text, readers jsonb, why text, at timestamptz)`
  const list = part`case when jsonb_typeof(g.readers) = 'array' then array(select jsonb_array_elements_text(g.readers)) end`
  // one for which the system had no answer is closed for a while, and nobody has changed it. One that is asked again because its folder was shared anew has a time of `epoch`, too
  const others = one(await sql<{ count: number }>`
    select count(*)::int as count from knowledge_source_pages p join ${rows} on g.address = p.address
    where p.area_id = ${tx.area} and p.source_id = ${source}::uuid and (p.readers_at > 'epoch' or (p.readers_at = 'epoch' and p.readers_why is distinct from 'no_answer')) and g.at > 'epoch' and p.readers is distinct from ${list}`)!.count
  await sql`update knowledge_source_pages p set readers = ${list}, readers_why = g.why, readers_at = g.at from ${rows} where p.area_id = ${tx.area} and p.source_id = ${source}::uuid and p.address = g.address`
  const changed = await sql`
    update search_documents d set readers = ${list} from ${rows} where d.area_id = ${tx.area} and d.shelf_id = ${base.shelf}::uuid and d.name = g.address and d.about->>'source' = ${source} and d.readers is distinct from ${list} returning d.id`
  if (changed.length > 0) await ownIndexesAreBehind(tx, base.shelf)
  await sql`
    update knowledge_items i set readers = ${list}, says_readers = true from ${rows}
    where i.area_id = ${tx.area} and i.base_id = ${base.id} and i.name = g.address and i.what = 'put' and i.source = ${source} and i.state in ('waiting', 'read', 'unreadable') and i.readers is distinct from ${list}`
  return others
}

export interface FileToAsk {
  address: string
  id: string
  attachedTo: string | null
}
/**
 * Files of this reading behind `after` for which somebody has to ask who may read them: those of which nobody knows it, and those that are new or that the system has named in a list of
 * changes. `isAll`: all of them. `from`: when this reading began, so none is asked for twice. One for which the system had no answer is asked for with those that are closed (`closedFiles`).
 */
export async function filesToAskRights(tx: AreaTx, source: string, number: number, { from, isAll, after, limit }: { from: Date; isAll: boolean; after: number; limit: number }): Promise<Array<FileToAsk & { place: number }>> {
  return all(await sqlOf(tx)<FileToAsk & { place: number }>`
    select p.address, p.there->>'id' as id, p.there->>'attachedTo' as "attachedTo", p.place::float8 as place from knowledge_source_pages p
      join knowledge_readings r on r.area_id = p.area_id and r.source_id = p.source_id and r.number = ${number}
    where p.area_id = ${tx.area} and p.source_id = ${source}::uuid and p.reading = ${number} and p.place > ${after} and p.there is not null
      and (p.readers_at is null or (p.readers_at < ${from} and (${isAll} or (p.readers_at = 'epoch' and p.readers_why is distinct from 'no_answer') or p.said is null or (not r.is_full and p.listed = r.listing))))
    order by p.place limit ${limit}`)
}

/**
 * One file of this reading for each group that nobody has read since then. Whoever asks about that file reads the group, too: so somebody who came into a group, or has left it, is known
 * after the next reading, and nobody has to ask about each file of the group. Those that nobody has read for the longest time come first, so that a reading which does not come to all of
 * them leaves others for the next one.
 */
export async function filesOfOldGroups(tx: AreaTx, source: string, number: number, from: Date, limit: number): Promise<FileToAsk[]> {
  const sql = sqlOf(tx)
  const ofSource = partOf(tx)`area_id = ${tx.area} and source_id = ${source}::uuid`
  return all(await sql<FileToAsk>`
    with named as (
      select substring(r.reader from 7) as reader, min(p.place) as place from (select place, readers from knowledge_source_pages where ${ofSource} and reading = ${number} and there is not null) p cross join unnest(p.readers) as r (reader)
      where starts_with(r.reader, 'there:') group by r.reader),
    of_group as (
      select g.number, g.asked_at, min(n.place) as place from named n left join (select name, number from knowledge_reader_sets where ${ofSource}) s on s.name = n.reader
        join (select number, asked_at from knowledge_readers where ${ofSource} and kind = 'group') g on g.number = coalesce(s.number, case when n.reader ~ '^[0-9]+$' then n.reader::bigint end)
      where g.asked_at is null or g.asked_at < ${from} group by g.number, g.asked_at)
    select p.address, p.there->>'id' as id, p.there->>'attachedTo' as "attachedTo" from (select place, min(coalesce(asked_at, 'epoch')) as asked_at from of_group group by place order by 2, 1 limit ${limit}) o
      join (select place, address, there from knowledge_source_pages where ${ofSource} and reading = ${number}) p on p.place = o.place order by o.asked_at, o.place`)
}

/** Of these files, those of which nobody has ever known who may read them. */
export async function filesWithoutRights(tx: AreaTx, source: string, names: readonly string[]): Promise<string[]> {
  if (names.length === 0) return []
  return all(await sqlOf(tx)<{ address: string }>`select p.address from knowledge_source_pages p where p.area_id = ${tx.area} and p.source_id = ${source}::uuid and p.address = any(${words(tx, names)}) and p.readers_at is null`).map(({ address }) => address)
}

/** Files of this reading that nobody may read here for now, those first of which nobody has asked for the longest time. What closes them is often no matter of the file: a group was empty. Those for which the system had no answer come last. */
export async function closedFiles(tx: AreaTx, source: string, number: number, before: Date, limit: number): Promise<FileToAsk[]> {
  return all(await sqlOf(tx)<FileToAsk>`
    select p.address, p.there->>'id' as id, p.there->>'attachedTo' as "attachedTo" from knowledge_source_pages p
    where p.area_id = ${tx.area} and p.source_id = ${source}::uuid and p.reading = ${number} and p.there is not null and p.readers_why is not null and p.readers_at < ${before} order by p.readers_why = 'no_answer', p.readers_at, p.place limit ${limit}`)
}

/** Files of which nobody has asked since then who may read them, the oldest first. Whoever got a right there meanwhile finds nothing here before somebody asks. */
export async function filesWithOldRights(tx: AreaTx, source: string, before: Date, limit: number): Promise<FileToAsk[]> {
  return all(await sqlOf(tx)<FileToAsk>`
    select p.address, p.there->>'id' as id, p.there->>'attachedTo' as "attachedTo" from knowledge_source_pages p
    where p.area_id = ${tx.area} and p.source_id = ${source}::uuid and p.there is not null and p.left_out_by is null and p.readers_at < ${before} order by p.readers_at limit ${limit}`)
}

/** One source whose old rights nobody looks at now. It is not given again before `again`. */
export async function takeOldRights(tx: AreaTx, now: Date, again: Date): Promise<string | null> {
  return one(await sqlOf(tx)<{ id: string }>`
    update knowledge_sources s set rights_next_at = ${again} where s.area_id = ${tx.area} and s.id = (
      select n.id from knowledge_sources n where n.area_id = ${tx.area} and n.settings->>'rights' = 'there' and n.paused_at is null and n.rights_from is not null and (n.rights_next_at is null or n.rights_next_at <= ${now})
      order by n.rights_next_at nulls first, n.id limit 1 for no key update skip locked)
    returning s.id::text as id`)?.id ?? null
}
/** Nothing there is too old before that. */
export async function setOldRights(tx: AreaTx, source: string, at: Date): Promise<void> {
  await sqlOf(tx)`update knowledge_sources set rights_next_at = ${at} where area_id = ${tx.area} and id = ${source}::uuid`
}

/** Whoever may search in the base may read everything of this source, but for what a person has said here of one document. */
export const openToAll = (tx: AreaTx, base: Pick<BaseRow, 'id' | 'shelf'>, source: string): Promise<void> => setReadersOfSource(tx, base, source, null)
/** For all documents of a source at once: nobody knows any more who may read them, or it is no question any more. */
export async function setReadersOfSource(tx: AreaTx, base: Pick<BaseRow, 'id' | 'shelf'>, source: string, readers: readonly string[] | null): Promise<void> {
  const sql = sqlOf(tx)
  const list = readers === null ? null : words(tx, readers)
  await sql`update knowledge_source_pages p set readers = ${list}, readers_why = null, readers_at = null where p.area_id = ${tx.area} and p.source_id = ${source}::uuid and (p.readers is distinct from ${list} or p.readers_at is not null)`
  const changed = await sql`
    update search_documents d set readers = ${list} where d.area_id = ${tx.area} and d.shelf_id = ${base.shelf}::uuid and d.about->>'source' = ${source} and d.readers is distinct from ${list} and (${readers !== null} or d.readers[1] like ${THERE}) returning d.id`
  if (changed.length > 0) await ownIndexesAreBehind(tx, base.shelf)
  await sql`
    update knowledge_items i set readers = ${list}, says_readers = true
    where i.area_id = ${tx.area} and i.base_id = ${base.id} and i.what = 'put' and i.source = ${source} and i.state in ('waiting', 'read', 'unreadable') and i.readers is distinct from ${list} and (${readers !== null} or i.readers[1] like ${THERE})`
}

/** People, groups and sets that no document names any more. */
export async function dropUnusedReaders(tx: AreaTx, source: string): Promise<void> {
  const sql = sqlOf(tx)
  await sql`
    delete from knowledge_reader_sets s where s.area_id = ${tx.area} and s.source_id = ${source}::uuid
      and not exists (select 1 from knowledge_source_pages p where p.area_id = s.area_id and p.source_id = s.source_id and p.readers @> array['there:' || s.name])`
  await sql`
    with recursive used as (
      select substr(n, 7)::bigint as number from knowledge_source_pages p cross join lateral unnest(p.readers) n where p.area_id = ${tx.area} and p.source_id = ${source}::uuid and n ~ '^there:[0-9]+$'
      union select s.number from knowledge_reader_sets s where s.area_id = ${tx.area} and s.source_id = ${source}::uuid
      union select m.member_number from used u join knowledge_reader_members m on m.area_id = ${tx.area} and m.source_id = ${source}::uuid and m.group_number = u.number)
    delete from knowledge_readers r where r.area_id = ${tx.area} and r.source_id = ${source}::uuid and not exists (select 1 from used u where u.number = r.number)`
}

/** Sources of a base that take the rights of their documents along. */
export async function sourcesWithRights(tx: AreaTx, base: string): Promise<Array<{ id: string; title: string }>> {
  return all(await sqlOf(tx)<{ id: string; title: string }>`select s.id::text as id, s.title from knowledge_sources s where s.area_id = ${tx.area} and s.base_id = ${base} and s.settings->>'rights' = 'there' order by s.title, s.id`)
}

/**
 * What somebody is in these sources, as the documents name it: they themselves, the groups in which they stand, however deep, and the sets that have one of these in each layer.
 * `digests`: of their address, for each source. A group that was not read since `since` has no members.
 */
export async function readersThere(tx: AreaTx, digests: ReadonlyArray<{ source: string; digest: string }>, since: Date): Promise<string[]> {
  if (digests.length === 0) return []
  const row = one(await sqlOf(tx)<{ names: string }>`
    with recursive mine as (
      select r.source_id, r.number from jsonb_to_recordset(${JSON.stringify(digests)}::text::jsonb) as g (source uuid, digest text)
        join knowledge_readers r on r.area_id = ${tx.area} and r.source_id = g.source and r.kind = 'person' and (r.address = g.digest or r.sign_in = g.digest)
      union
      select m.source_id, m.group_number from mine join knowledge_reader_members m on m.area_id = ${tx.area} and m.source_id = mine.source_id and m.member_number = mine.number
        join knowledge_readers g on g.area_id = m.area_id and g.source_id = m.source_id and g.number = m.group_number and g.why is null and g.asked_at >= ${since})
    select coalesce(jsonb_agg('there:' || x.name), '[]')::text as names from (
      select number::text as name from mine
      union all
      select s.name from (select t.source_id, t.name, count(distinct t.layer) as open from mine join knowledge_reader_sets t on t.area_id = ${tx.area} and t.source_id = mine.source_id and t.number = mine.number group by 1, 2) s
      where s.open = (select count(distinct a.layer) from knowledge_reader_sets a where a.area_id = ${tx.area} and a.source_id = s.source_id and a.name = s.name)) x`)
  return JSON.parse(row!.names) as string[]
}

export interface RightsToLookAt extends Omit<FileToAsk, 'id'> {
  source: string
  /** Null: the system does not have it any more, so nobody can ask for it. */
  id: string | null
}

/** Its first reader says it: whoever reads a document by a right of another system is never beside a role of here. */
const THERE = 'there:%'
/** Of a list of readers in a query: true for everybody who looks after the base, but for a document with the rights of another system only when `reader` has one of them. */
export const isSeenBy = (tx: AreaTx, readers: SqlFragment, reader: readonly string[]): SqlFragment => partOf(tx)`(${readers} is null or coalesce((${readers})[1], '') not like ${THERE} or ${readers} && ${words(tx, reader)})`

/**
 * Of these documents, those whose rights are a matter of another system and were asked before `before`, or before the last reading of their source, and those that are gone there. One that
 * no source of the base knows any more is gone, too.
 */
export async function rightsToLookAt(tx: AreaTx, base: string, names: readonly string[], before: Date): Promise<RightsToLookAt[]> {
  if (names.length === 0) return []
  const list = words(tx, names)
  return all(await sqlOf(tx)<RightsToLookAt>`
    select p.address, p.source_id::text as source, p.there->>'id' as id, p.there->>'attachedTo' as "attachedTo" from knowledge_sources s join knowledge_source_pages p on p.area_id = s.area_id and p.source_id = s.id
    where s.area_id = ${tx.area} and s.base_id = ${base} and s.settings->>'rights' = 'there' and p.address = any(${list}) and (p.there is null or p.readers_at is null or p.readers_at < greatest(${before}, s.rights_from))
    union all
    select distinct d.name, d.about->>'source', null, null from knowledge_bases b join search_documents d on d.area_id = b.area_id and d.shelf_id = b.shelf_id
    where b.area_id = ${tx.area} and b.id = ${base} and d.name = any(${list}) and d.readers[1] like ${THERE}
      and not exists (select 1 from knowledge_sources s join knowledge_source_pages p on p.area_id = s.area_id and p.source_id = s.id where s.area_id = d.area_id and s.id::text = d.about->>'source' and p.address = d.name)
    order by 1`)
}

/** A document of a source is called so: its system, and its id there. A person can call one of theirs like this, too, and then this says nothing about it. */
export const FROM_SYSTEM = /^(?:sharepoint|google_drive|confluence|confluence_data_center|notion):/
/**
 * Of these documents, those that this reader does not see: they have the rights of another system, and this one has none of them. What was said last counts for one that is gone there, and
 * of one that is gone here too nobody knows who might read it.
 */
export async function hiddenThere(tx: AreaTx, { id, shelf }: Pick<BaseRow, 'id' | 'shelf'>, names: readonly string[], reader: readonly string[]): Promise<Set<string>> {
  const some = [...new Set(names)].filter((name) => FROM_SYSTEM.test(name))
  if (some.length === 0) return new Set()
  const part = partOf(tx)
  const rows = all(await sqlOf(tx)<{ name: string }>`
    select n.name from jsonb_array_elements_text(${JSON.stringify(some)}::text::jsonb) n (name) where
      exists (select 1 from knowledge_sources s join knowledge_source_pages p on p.area_id = s.area_id and p.source_id = s.id
        where s.area_id = ${tx.area} and s.base_id = ${id} and s.settings->>'rights' = 'there' and p.address = n.name and (p.readers_at is null or not ${isSeenBy(tx, part`p.readers`, reader)}))
      or exists (select 1 from search_documents d where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.name = n.name and not ${isSeenBy(tx, part`d.readers`, reader)})
      or exists (select 1 from knowledge_items i where i.area_id = ${tx.area} and i.base_id = ${id} and i.name = n.name and not ${isSeenBy(tx, part`i.readers`, reader)})
      or not (exists (select 1 from knowledge_sources s join knowledge_source_pages p on p.area_id = s.area_id and p.source_id = s.id where s.area_id = ${tx.area} and s.base_id = ${id} and p.address = n.name)
        or exists (select 1 from search_documents d where d.area_id = ${tx.area} and d.shelf_id = ${shelf}::uuid and d.name = n.name)
        or exists (select 1 from knowledge_items i where i.area_id = ${tx.area} and i.base_id = ${id} and i.name = n.name))`)
  return new Set(rows.map(({ name }) => name))
}
