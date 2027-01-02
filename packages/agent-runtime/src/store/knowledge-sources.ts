/**
 * Sources that keep the documents of a knowledge base up to date by themselves (KBS-6): their settings, their readings, and what the last one has found at each address.
 *
 * One program holds a reading and saves each page by itself, so another one goes on where it has ended. Nothing of a reading stands in the base before its end: then everything
 * that is new comes with one change (`addChange`), in the transaction that ends the reading.
 */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import type { JsonObject } from '../contracts/json.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import type { BaseRow, MadeBy } from './knowledge-bases.ts'
import { words } from './knowledge-rows.ts'
import { saveableJson } from './saveable.ts'

export interface SourceRow {
  id: string
  base: string
  /** Such as `website`. */
  kind: string
  title: string
  /** Of its kind. */
  settings: JsonObject
  /** Five fields of a schedule, in the time zone of the area. Null: only when somebody asks for it. */
  repeats: string | null
  /** Of the area, when `nextAt` was reckoned. */
  timeZone: string
  /** Null: it is paused, or does not repeat. */
  nextAt: Date | null
  pausedAt: Date | null
  pausedBy: string | null
  /** The number of its last reading. */
  readings: number
  /** The next one takes every page again, also those that say that nothing has changed. */
  fromNew: boolean
  /** So many readings in a row that came to no good end. */
  failures: number
  /** The email that has told its owner so. Null: there is nothing to tell. */
  messageId: string | null
  madeBy: MadeBy
  madeAt: Date
  /** Its settings. */
  changedAt: Date
  /** Of a document system: what changes there is taken over within minutes (`source-news.ts`). False: only when it is read by its schedule. */
  atOnce: boolean
  /** Of a document system: when the last whole reading began. A right that was asked for before that is asked for again. */
  rightsFrom: Date | null
}

/** Only this kind has its time where programs of the release before this one look: they take every source for a website. */
const WEBSITE = 'website'

export interface RawSource extends Omit<SourceRow, 'settings' | 'madeBy'> {
  settings: string
  madeAs: MadeBy['kind']
  maker: string
}
export const toSource = ({ settings, madeAs, maker, ...row }: RawSource): SourceRow => ({ ...row, settings: JSON.parse(settings) as JsonObject, madeBy: { kind: madeAs, id: maker } })
export const sourceColumns = (tx: AreaTx) => partOf(tx)`
  s.id::text as id, s.base_id as base, s.kind, s.title, s.settings::text as settings, s.repeats, s.time_zone as "timeZone", coalesce(s.next_at, s.there_next_at) as "nextAt", s.paused_at as "pausedAt", s.paused_by as "pausedBy", s.readings,
  s.from_new as "fromNew", s.failures, s.message_id::text as "messageId", s.made_as as "madeAs", s.made_by as maker, s.made_at as "madeAt", s.changed_at as "changedAt", s.at_once as "atOnce", s.rights_from as "rightsFrom"`

export type NewSource = Pick<SourceRow, 'id' | 'base' | 'kind' | 'title' | 'settings' | 'repeats' | 'timeZone' | 'nextAt' | 'madeBy'> & Partial<Pick<SourceRow, 'atOnce'>>

export async function addSource(tx: AreaTx, source: NewSource, at: Date): Promise<void> {
  await sqlOf(tx)`
    insert into knowledge_sources (area_id, id, base_id, kind, title, settings, repeats, time_zone, next_at, there_next_at, made_as, made_by, made_at, changed_at, at_once)
    values (${tx.area}, ${source.id}::uuid, ${source.base}, ${source.kind}, ${source.title}, ${saveableJson(source.settings)}::text::jsonb, ${source.repeats}, ${source.timeZone}, ${source.kind === WEBSITE ? source.nextAt : null}, ${source.kind === WEBSITE ? null : source.nextAt},
      ${source.madeBy.kind}, ${source.madeBy.id}, ${at}, ${at}, ${source.atOnce ?? true})`
}

/**
 * `holds`: it stays as it is until the transaction ends. Everybody holds the base first, then the source, then its open reading, and then its pages and files. Whoever saves a page has
 * only the reading, and PostgreSQL asks for the key of the source with each new page: `for update` would let that one wait while it waits for the reading itself.
 */
export async function getSource(tx: AreaTx, id: string, { holds = false }: { holds?: boolean } = {}): Promise<SourceRow | null> {
  const row = one(await sqlOf(tx)<RawSource>`select ${sourceColumns(tx)} from knowledge_sources s where s.area_id = ${tx.area} and s.id::text = ${id} ${holds ? partOf(tx)`for no key update` : partOf(tx)``}`)
  return row && toSource(row)
}

/** Of those that are still there. */
export async function titlesOfSources(tx: AreaTx, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<{ id: string; title: string }>`select s.id::text as id, s.title from knowledge_sources s where s.area_id = ${tx.area} and s.id::text = any(${words(tx, [...new Set(ids)])})`)
  return new Map(rows.map(({ id, title }) => [id, title]))
}

export interface SourceOfDocument {
  id: string
  /** `website`, or the document system. */
  kind: string
  title: string
  /** Of a document system: the names of its folders there. */
  folder: string | null
}
/** Where these documents of bases come from, by their names. One whose source is deleted is not among them. */
export async function whereDocumentsComeFrom(tx: AreaTx, documents: ReadonlyArray<{ name: string; source: string }>): Promise<Map<string, SourceOfDocument>> {
  if (documents.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<SourceOfDocument & { name: string }>`
    select o.name, s.id::text as id, s.kind, s.title, p.folder from jsonb_to_recordset(${JSON.stringify(documents.map(({ name, source }) => ({ name, source })))}::text::jsonb) as o (name text, source text)
      join knowledge_sources s on s.area_id = ${tx.area} and s.id::text = o.source left join knowledge_source_pages p on p.area_id = s.area_id and p.source_id = s.id and p.address = o.name`)
  return new Map(rows.map(({ name, ...source }) => [name, source]))
}

/** Those of a base, the oldest first. */
export async function listSources(tx: AreaTx, base: string): Promise<SourceRow[]> {
  return all(await sqlOf(tx)<RawSource>`select ${sourceColumns(tx)} from knowledge_sources s where s.area_id = ${tx.area} and s.base_id = ${base} order by s.made_at, s.id`).map(toSource)
}

/** Other settings. Its next reading takes every page again: with other patterns, a page that has not changed can still lead to new ones. */
export async function setSource(tx: AreaTx, id: string, source: Pick<SourceRow, 'title' | 'settings' | 'repeats' | 'timeZone' | 'nextAt' | 'atOnce'>, { isOtherContent }: { isOtherContent: boolean }, at: Date): Promise<void> {
  await sqlOf(tx)`
    update knowledge_sources set title = ${source.title}, settings = ${saveableJson(source.settings)}::text::jsonb, repeats = ${source.repeats}, time_zone = ${source.timeZone}, next_at = case when kind = ${WEBSITE} then ${source.nextAt}::timestamptz end, there_next_at = case when kind <> ${WEBSITE} then ${source.nextAt}::timestamptz end,
      from_new = from_new or ${isOtherContent}, changed_at = ${at}, at_once = ${source.atOnce}
    where area_id = ${tx.area} and id = ${id}::uuid`
}

/** `by` null: it goes on. */
export async function pauseSource(tx: AreaTx, id: string, by: string | null, nextAt: Date | null, at: Date): Promise<void> {
  await sqlOf(tx)`update knowledge_sources set paused_at = ${by === null ? null : at}, paused_by = ${by}, next_at = case when kind = ${WEBSITE} then ${nextAt}::timestamptz end, there_next_at = case when kind <> ${WEBSITE} then ${nextAt}::timestamptz end where area_id = ${tx.area} and id = ${id}::uuid`
}

/** With its readings and its report. Its documents stay, unless a change takes them out. */
export async function deleteSource(tx: AreaTx, id: string): Promise<void> {
  // the source before its reading, as whoever saves the last part of a list
  await sqlOf(tx)`select 1 from knowledge_sources where area_id = ${tx.area} and id = ${id}::uuid for no key update`
  // whoever saves a page has this row first, and its new pages need the source
  await sqlOf(tx)`select 1 from knowledge_readings where area_id = ${tx.area} and source_id = ${id}::uuid and state = 'open' for update`
  await dropReadFiles(tx, id)
  // its notices can be for nobody any more: somebody ends them over there
  await sqlOf(tx)`update knowledge_source_watches set next_at = '-infinity' where area_id = ${tx.area} and id = (select n.watch_id from knowledge_source_news n where n.area_id = ${tx.area} and n.source_id = ${id}::uuid)`
  await sqlOf(tx)`delete from knowledge_sources where area_id = ${tx.area} and id = ${id}::uuid`
}

/** When it comes again, after a reading or after the time zone of the area has changed. */
export async function setNextReading(tx: AreaTx, id: string, { nextAt, timeZone }: Pick<SourceRow, 'nextAt' | 'timeZone'>): Promise<void> {
  await sqlOf(tx)`update knowledge_sources set next_at = case when kind = ${WEBSITE} then ${nextAt}::timestamptz end, there_next_at = case when kind <> ${WEBSITE} then ${nextAt}::timestamptz end, time_zone = ${timeZone} where area_id = ${tx.area} and id = ${id}::uuid`
}

/**
 * The sources whose time has come, each of them held until the transaction ends. One that another program begins now is not among them, and neither is one whose
 * base somebody changes now: who changes a base holds it before its sources, and PostgreSQL asks for the base when a source is written a second time.
 */
export async function takeDueSources(tx: AreaTx, now: Date, limit = 20): Promise<SourceRow[]> {
  const isDue = partOf(tx)`s.area_id = ${tx.area} and (s.next_at <= ${now} or s.there_next_at <= ${now})`
  return all(await sqlOf(tx)<RawSource>`
    with free as materialized (select b.id from knowledge_bases b where b.area_id = ${tx.area} and b.id in (select s.base_id from knowledge_sources s where ${isDue}) order by b.id for key share skip locked)
    select ${sourceColumns(tx)} from knowledge_sources s where ${isDue} and s.base_id in (select id from free) order by coalesce(s.next_at, s.there_next_at) limit ${limit} for no key update of s skip locked`).map(toSource)
}

/** Those that repeat, with the time zone in which their next time was reckoned. */
export async function listOtherTimeZones(tx: AreaTx, timeZone: string): Promise<SourceRow[]> {
  return all(await sqlOf(tx)<RawSource>`select ${sourceColumns(tx)} from knowledge_sources s where s.area_id = ${tx.area} and (s.next_at is not null or s.there_next_at is not null) and s.time_zone <> ${timeZone} for no key update skip locked`).map(toSource)
}

/** Its owner hears of its failures in the emails with this number. */
export async function noteSourceTold(tx: AreaTx, id: string, messageId: string): Promise<void> {
  await sqlOf(tx)`update knowledge_sources set message_id = ${messageId}::uuid where area_id = ${tx.area} and id = ${id}::uuid`
}

/** The source that an email is about, as long as it is true. */
export async function getSourceOfMessage(tx: AreaTx, messageId: string): Promise<SourceRow | null> {
  const row = one(await sqlOf(tx)<RawSource>`select ${sourceColumns(tx)} from knowledge_sources s where s.area_id = ${tx.area} and s.message_id = ${messageId}::uuid`)
  return row && toSource(row)
}

export interface BaseOfConnection {
  connection: string
  id: string
  title: string
}
/** The bases with a source that is read with this connection, or with any: nobody takes one away without a word about them. */
export async function basesOfConnection(tx: AreaTx, connection: string | null): Promise<BaseOfConnection[]> {
  return all(await sqlOf(tx)<BaseOfConnection>`
    select distinct s.settings->>'connection' as connection, b.id, b.title from knowledge_sources s join knowledge_bases b on b.area_id = s.area_id and b.id = s.base_id
    where s.area_id = ${tx.area} and s.settings->>'connection' is not null and (${connection}::text is null or s.settings->>'connection' = ${connection}) order by b.title, b.id`)
}

// --- Readings ---------------------------------------------------------------------------------------------------------------

export interface ReadingRow {
  source: string
  /** Of its source. */
  kind: string
  number: number
  /** `in_part`: the site has ended it in the middle. What was read is in the base, and nothing was taken out. `stopped`: a person has paused the source. */
  state: 'open' | 'done' | 'in_part' | 'failed' | 'stopped'
  fromNew: boolean
  /** `system`: by its schedule. */
  askedBy: MadeBy
  begunAt: Date
  /** Null: no program has taken it yet. */
  startedAt: Date | null
  endedAt: Date | null
  /** Why it came to no good end. */
  why: string | null
  aboutWhy: string | null
  /** There were more pages than it may take. */
  isCut: boolean
  /** How many pages are in each group of the report. */
  counts: Record<string, number> | null
  /** Of the base, with everything that is new. Null: nothing was. */
  change: number | null
  /** So often in a row the site had to be left alone for a while. */
  rests: number
  /** While the site is left alone: until then nobody goes on. */
  restsUntil: Date | null
  /** Something was new there: a notice said so, or somebody has asked. Null: it was its time, or a person wanted it. */
  because: 'notice' | 'look' | null
  /** So many notices came since the last one began, and when the first of them did. */
  heard: number
  heardAt: Date | null
  /** So many documents others may read since then, and so many groups have other people in them. */
  rights: number
  groups: number
}

interface RawReading extends Omit<ReadingRow, 'askedBy' | 'counts'> {
  askedAs: MadeBy['kind']
  asker: string
  counts: string | null
}
const toReading = ({ askedAs, asker, counts, ...row }: RawReading): ReadingRow => ({ ...row, askedBy: { kind: askedAs, id: asker }, counts: counts === null ? null : (JSON.parse(counts) as Record<string, number>) })
const readingColumns = (tx: AreaTx) => partOf(tx)`
  r.source_id::text as source, r.kind, r.number, r.state, r.from_new as "fromNew", r.asked_as as "askedAs", r.asked_by as asker, r.begun_at as "begunAt", r.started_at as "startedAt", r.ended_at as "endedAt", r.why, r.about_why as "aboutWhy",
  r.is_cut as "isCut", r.counts::text as counts, r.change, r.rests, case when r.state = 'open' and r.held_by is null then r.held_until end as "restsUntil", r.because, r.heard, r.heard_at as "heardAt", r.rights, r.groups`

/** The number of the new reading. Null: one is open, or there is no such source. The source has to be held. */
export async function openReading(tx: AreaTx, source: Pick<SourceRow, 'id' | 'kind' | 'fromNew'>, { askedBy, hosts, because = null }: { askedBy: MadeBy; hosts: readonly string[]; because?: ReadingRow['because'] }, at: Date): Promise<number | null> {
  const sql = sqlOf(tx)
  if ((await getOpenReading(tx, source.id)) !== null) return null
  const begun = one(await sql<{ number: number }>`update knowledge_sources set readings = readings + 1, from_new = false where area_id = ${tx.area} and id = ${source.id}::uuid returning readings as number`)
  if (!begun) return null
  const { number } = begun
  // it sees whatever the notices of before were about. One that comes from now on wants a question of its own
  const heard = one(await sql<{ heard: number; heardAt: Date | null }>`select n.heard, n.heard_at as "heardAt" from knowledge_source_news n where n.area_id = ${tx.area} and n.source_id = ${source.id}::uuid for update`)
  if (heard) await sql`update knowledge_source_news set heard = 0, heard_at = null, looked_at = ${at}, look_at = null where area_id = ${tx.area} and source_id = ${source.id}::uuid`
  await sql`
    insert into knowledge_readings (area_id, source_id, kind, number, state, from_new, asked_as, asked_by, begun_at, hosts, because, heard, heard_at)
    values (${tx.area}, ${source.id}::uuid, ${source.kind}, ${number}, 'open', ${source.fromNew}, ${askedBy.kind}, ${askedBy.id}, ${at}, ${words(tx, hosts)}, ${because}, ${heard?.heard ?? 0}, ${heard?.heardAt ?? null})`
  return number
}

export async function getOpenReading(tx: AreaTx, source: string): Promise<ReadingRow | null> {
  const row = one(await sqlOf(tx)<RawReading>`select ${readingColumns(tx)} from knowledge_readings r where r.area_id = ${tx.area} and r.source_id = ${source}::uuid and r.state = 'open'`)
  return row && toReading(row)
}

/** The newest first, below `before`. `isNews`: only those that have brought something, or have seen other rights. What the first one brings was there before, and is none. */
export async function listReadings(tx: AreaTx, source: string, { before = null, limit, isNews = false }: { before?: number | null; limit?: number; isNews?: boolean } = {}): Promise<ReadingRow[]> {
  return all(await sqlOf(tx)<RawReading>`
    select ${readingColumns(tx)} from knowledge_readings r where r.area_id = ${tx.area} and r.source_id = ${source}::uuid and (${before}::int is null or r.number < ${before}::int) and (not ${isNews}::boolean or r.is_news) order by r.number desc limit ${pageSize(limit, 100, 30)}`).map(toReading)
}

/** When the reading before this one was begun. Null: there was none. */
export async function begunBefore(tx: AreaTx, source: string, number: number): Promise<Date | null> {
  return one(await sqlOf(tx)<{ at: Date | null }>`select max(begun_at) as at from knowledge_readings where area_id = ${tx.area} and source_id = ${source}::uuid and number < ${number}`)?.at ?? null
}

export interface SourceNow {
  source: string
  /** Of the last reading that came to an end. */
  last: ReadingRow | null
  open: ReadingRow | null
  /** Pages of the open one: those that it has asked for, and those that it knows of. */
  asked: number
  known: number
  /** Documents of the newest version that it keeps up to date. */
  documents: number
  /** Of those, the ones that nobody may read for now, by the reason. Only a document system says who may read one. */
  closed: Record<string, number>
}

/** How the sources of a base are. */
export async function sourcesNow(tx: AreaTx, base: Pick<BaseRow, 'id' | 'shelf' | 'latest'>): Promise<SourceNow[]> {
  const sql = sqlOf(tx)
  const rows = all(await sql<RawReading>`
    select ${readingColumns(tx)} from knowledge_sources s
      cross join lateral (
        (select * from knowledge_readings x where x.area_id = s.area_id and x.source_id = s.id and x.state <> 'open' order by x.number desc limit 1)
        union all (select * from knowledge_readings x where x.area_id = s.area_id and x.source_id = s.id and x.state = 'open')) r
    where s.area_id = ${tx.area} and s.base_id = ${base.id}`).map(toReading)
  const counts = all(await sql<{ source: string; asked: number; known: number; documents: number; closed: string }>`
    select s.id::text as source,
      (select count(*)::int from knowledge_source_pages p where p.area_id = s.area_id and p.source_id = s.id and p.reading = o.number and p.asked = o.number) as asked,
      (select count(*)::int from knowledge_source_pages p where p.area_id = s.area_id and p.source_id = s.id and p.reading = o.number) as known,
      coalesce(d.documents, 0) as documents,
      (select coalesce(jsonb_object_agg(c.why, c.count), '{}') from (
        select p.readers_why as why, count(*)::int as count from knowledge_source_pages p where p.area_id = s.area_id and p.source_id = s.id and p.readers_why is not null and p.there is not null and p.result in ('new', 'changed', 'same', 'missing') group by 1) c)::text as closed
    from knowledge_sources s
      left join knowledge_readings o on o.area_id = s.area_id and o.source_id = s.id and o.state = 'open'
      left join (
        select d.about->>'source' as source, count(*)::int as documents from search_documents d
        where d.area_id = ${tx.area} and d.shelf_id = ${base.shelf}::uuid and d.about->>'source' is not null
          -- the newest version of this moment: the reading that ended just now has made one, and the caller may have read the base before it
          and d.editions @> (select b.latest from knowledge_bases b where b.area_id = ${tx.area} and b.id = ${base.id}) group by 1) d on d.source = s.id::text
    where s.area_id = ${tx.area} and s.base_id = ${base.id}`)
  return counts.map(({ closed, ...count }) => {
    const own = rows.filter(({ source }) => source === count.source)
    return { ...count, closed: JSON.parse(closed) as Record<string, number>, last: own.find(({ state }) => state !== 'open') ?? null, open: own.find(({ state }) => state === 'open') ?? null }
  })
}

/** The next open reading that nobody holds, for `holder` until `until`. None whose site another program of the area reads just now, or has to leave alone. */
export async function takeReading(tx: AreaTx, holder: string, now: Date, until: Date): Promise<ReadingRow | null> {
  const sql = sqlOf(tx)
  // two programs that look at the same moment would each see that nobody reads the site
  await sql`select pg_advisory_xact_lock(hashtextextended(${`knowledge_readings:${tx.area}`}, 0))`
  const row = one(await sql<RawReading>`
    update knowledge_readings r set held_by = ${holder}, held_until = ${until}, started_at = coalesce(started_at, ${now})
    where r.area_id = ${tx.area} and (r.source_id, r.number) = (
      select n.source_id, n.number from knowledge_readings n
      where n.area_id = ${tx.area} and n.state = 'open' and (n.held_until is null or n.held_until <= ${now})
        and not exists (select 1 from knowledge_readings o where o.area_id = n.area_id and o.state = 'open' and o.held_until > ${now} and o.hosts && n.hosts)
      order by n.begun_at, n.source_id limit 1)
    returning ${readingColumns(tx)}`)
  return row && toReading(row)
}

/** So often in a row the source had to be left alone. Null: another program has the reading now, or it is over. */
export async function restsOf(tx: AreaTx, { source, number, holder }: HeldReading): Promise<number | null> {
  return one(await sqlOf(tx)<{ rests: number }>`select r.rests from knowledge_readings r where r.area_id = ${tx.area} and r.source_id = ${source}::uuid and r.number = ${number} and r.held_by = ${holder} and r.state = 'open'`)?.rests ?? null
}

/** Its beginning says from which program it is: those of the release before cannot hold a reading of a document system. */
export const newHolder = (): string => `there:${Bun.randomUUIDv7()}`

export type HeldReading = Pick<ReadingRow, 'source' | 'number'> & { holder: string }

/** False: another program has it now, or it is over. Then nothing of it may be written. */
export async function holdReading(tx: AreaTx, { source, number, holder }: HeldReading, until: Date): Promise<boolean> {
  return (await sqlOf(tx)`
    update knowledge_readings set held_until = ${until} where area_id = ${tx.area} and source_id = ${source}::uuid and number = ${number} and held_by = ${holder} and state = 'open' returning number`).length > 0
}

/** Gives back what this program holds: one of them, or all. */
export async function letGoReadings(tx: AreaTx, holder: string, one: Pick<HeldReading, 'source' | 'number'> | null = null): Promise<void> {
  await sqlOf(tx)`
    update knowledge_readings set held_by = null, held_until = null where area_id = ${tx.area} and held_by = ${holder} and state = 'open'
      and (${one === null} or (source_id = ${one?.source ?? null}::uuid and number = ${one?.number ?? null}::int))`
}

/** The site is left alone until then, and these pages are asked for once more: nobody knows whether they are gone, or only the line. `isCounted`: after some of these the reading is given up. */
export async function restReading(tx: AreaTx, { source, number, holder }: HeldReading, until: Date, again: readonly string[], isCounted = true): Promise<void> {
  const sql = sqlOf(tx)
  const rests = await sql`update knowledge_readings set held_by = null, held_until = ${until}, rests = rests + ${isCounted ? 1 : 0} where area_id = ${tx.area} and source_id = ${source}::uuid and number = ${number} and held_by = ${holder} and state = 'open' returning number`
  if (rests.length > 0) await sql`update knowledge_source_pages set asked = null, said = null where area_id = ${tx.area} and source_id = ${source}::uuid and asked = ${number} and address = any(${words(tx, again)})`
}

export interface EndOfReading {
  state: Exclude<ReadingRow['state'], 'open'>
  why?: string | null
  aboutWhy?: string | null
  counts?: Record<string, number> | null
  change?: number | null
  /** One of its documents, and when the first of them was changed there. */
  one?: { name: string; what: 'put' | 'remove'; changedAt: Date | null } | null
}
/** So many of them stay in the list, and of those that have brought something so many, however long ago that was. */
const [READINGS_KEPT, NEWS_KEPT] = [30, 20]

/** Ends the open one. `failures` counts those in a row, and one that somebody has stopped says nothing about the site. What was read and is not in a change goes. */
export async function endReading(tx: AreaTx, source: string, number: number, { state, why = null, aboutWhy = null, counts = null, change = null, one: brought = null }: EndOfReading, at: Date): Promise<boolean> {
  const sql = sqlOf(tx)
  const ended = await sql`
    update knowledge_readings set state = ${state}, ended_at = ${at}, why = ${why}, about_why = ${aboutWhy}, counts = ${counts === null ? null : JSON.stringify(counts)}::text::jsonb, change = ${change},
      one_name = ${brought?.name ?? null}, one_what = ${brought?.what ?? null}, changed_at = ${brought?.changedAt ?? null}, marker = null,
      is_news = (${change}::int is not null or rights > 0 or groups > 0) and exists (select 1 from knowledge_readings b where b.area_id = ${tx.area} and b.source_id = ${source}::uuid and b.number < ${number} and b.state in ('done', 'in_part')),
      marker_key = null, held_by = null, held_until = null
    where area_id = ${tx.area} and source_id = ${source}::uuid and number = ${number} and state = 'open' returning number`
  if (ended.length === 0) return false
  await dropReadFiles(tx, source)
  await sql`
    delete from knowledge_readings r where r.area_id = ${tx.area} and r.source_id = ${source}::uuid and r.number <= ${number - READINGS_KEPT}
      and not (r.is_news and (select count(*) from knowledge_readings n where n.area_id = ${tx.area} and n.source_id = ${source}::uuid and n.is_news and n.number > r.number) < ${NEWS_KEPT})`
  if (state !== 'stopped')
    await sql`
      update knowledge_sources set failures = case when ${state === 'done'} then 0 else failures + 1 end, message_id = case when ${state === 'done'} then null else message_id end
      where area_id = ${tx.area} and id = ${source}::uuid`
  return true
}

/** Files with texts that no change has taken. */
async function dropReadFiles(tx: AreaTx, source: string): Promise<void> {
  const sql = sqlOf(tx)
  await sql`
    update files set state = 'gone', name = '[deleted]', digest = null, data_key = null, key_id = null, finding = null
    where area_id = ${tx.area} and run_id is null and base_id is null and state <> 'gone' and id in (select file_id from knowledge_source_pages where area_id = ${tx.area} and source_id = ${source}::uuid and file_id is not null)`
  await sql`update knowledge_source_pages set file_id = null where area_id = ${tx.area} and source_id = ${source}::uuid and file_id is not null`
}

/** A reading can take longer than a file waits for whoever has brought it. */
export async function keepReadFiles(tx: AreaTx, source: string, until: Date): Promise<void> {
  await sqlOf(tx)`
    update files set until = ${until} where area_id = ${tx.area} and run_id is null and base_id is null and until < ${until}
      and id in (select file_id from knowledge_source_pages where area_id = ${tx.area} and source_id = ${source}::uuid and file_id is not null)`
}

// --- Pages ------------------------------------------------------------------------------------------------------------------

/** What the base has of an address now. */
export interface Standing {
  address: string
  /** The mark of its text, or of the one that its owner has refused, or that nobody could read. Null: nothing. */
  stands: string | null
  stoppedBy: 'refused' | 'unreadable' | null
  stoppedWhy: string | null
  hasDocument: boolean
  /** The document with this address belongs to somebody else. */
  isOfOthers: boolean
}

export interface KnownPage extends Standing {
  depth: number
  place: number
  reading: number
  linked: number
  asked: number | null
  said: string | null
  why: string | null
  leadsTo: string | null
  canonical: string | null
  title: string | null
  digest: string | null
  mark: string | null
  changedOn: Date | null
  marks: string[]
  about: JsonObject | null
  /** The document system has it now. */
  isThere: boolean
  /** Where a person opens it, for a document whose name is no address. */
  url: string | null
  /** Who may read it, as documents name them. Null: everybody who may search in the base. */
  readers: string[] | null
  readersAt: Date | null
  /** Its new text, when the area may take it: `refused` has a reason, such as a virus. */
  file: { id: string; state: string; why: string | null } | null
  result: string | null
  missed: number
  change: number | null
  isLeftOut: boolean
  /** It is known which pages it leads to. */
  hasLinks: boolean
}

/**
 * Every address of a source beside what the base has of it: in the newest version, in a change that is still being read, and what its owner has refused since the settings of the
 * source are as they are. `isLast` false is for the beginning of a reading, which does not need what the last one has said.
 */
export async function pagesBesideBase(tx: AreaTx, base: Pick<BaseRow, 'id' | 'shelf' | 'latest'>, source: Pick<SourceRow, 'id' | 'changedAt'>): Promise<KnownPage[]> {
  const rows = all(await sqlOf(tx)<Omit<KnownPage, 'about' | 'marks' | 'file' | 'readers'> & { about: string | null; marks: string; readers: string | null; fileId: string | null; fileState: string | null; fileWhy: string | null }>`
    select p.address, p.depth, p.place::float8 as place, p.reading, p.linked, p.asked, p.said, p.why, p.leads_to as "leadsTo", p.canonical, p.title, p.digest, p.mark, p.changed_on as "changedOn", to_jsonb(p.marks)::text as marks,
      p.about::text as about, f.id as "fileId", f.state as "fileState", f.why as "fileWhy", p.result, p.missed, p.change, p.left_out_by is not null as "isLeftOut", p.links is not null as "hasLinks", p.there is not null as "isThere", p.url,
      to_jsonb(p.readers)::text as readers, p.readers_at as "readersAt",
      coalesce(h.source = ${source.id}, false) as "hasDocument",
      -- one whose source was deleted belongs to nobody, and this one can go on with it
      h.name is not null and (h.source is null or (h.source <> ${source.id} and exists (select 1 from knowledge_sources o where o.area_id = p.area_id and o.id::text = h.source))) as "isOfOthers",
      case when no.number is not null or u.name is not null then p.brought when h.source = ${source.id} then h.mark end as stands,
      case when no.number is not null then 'refused' when u.name is not null then 'unreadable' end as "stoppedBy", u.why as "stoppedWhy"
    from knowledge_source_pages p
      -- a change that waits to be read or to end comes before what stands in the newest version
      left join lateral (
        select i.name, i.what, i.source, i.about->>'mark' as mark from knowledge_items i
        where i.area_id = p.area_id and i.base_id = ${base.id} and i.name = p.address and i.state in ('waiting', 'read', 'remove') order by i.change desc limit 1) w on true
      left join lateral (
        select w.name, w.source, w.mark where w.what = 'put'
        union all (select d.name, d.about->>'source', d.about#>>'{page,mark}' from search_documents d
          where w.name is null and d.area_id = p.area_id and d.shelf_id = ${base.shelf}::uuid and d.name = p.address and d.editions @> ${base.latest}::int limit 1)) h on true
      left join lateral (
        select i.name, i.why from knowledge_items i
        where i.area_id = p.area_id and i.base_id = ${base.id} and i.name = p.address and i.state = 'unreadable' and i.change = p.change and i.about->>'mark' = p.brought limit 1) u on true
      left join lateral (
        select v.number from knowledge_changes c join knowledge_versions v on v.area_id = c.area_id and v.base_id = c.base_id and v.number = c.version
        where c.area_id = p.area_id and c.base_id = ${base.id} and c.number = p.change and v.refused_at >= ${source.changedAt} limit 1) no on true
      left join files f on f.area_id = p.area_id and f.id = p.file_id
    where p.area_id = ${tx.area} and p.source_id = ${source.id}::uuid order by p.place`)
  return rows.map(({ about, marks, readers, fileId, fileState, fileWhy, ...row }) => ({
    ...row, readers: readers === null ? null : (JSON.parse(readers) as string[]), about: about === null ? null : (JSON.parse(about) as JsonObject), marks: JSON.parse(marks) as string[], file: fileId === null || fileState === null ? null : { id: fileId, state: fileState, why: fileWhy },
  }))
}

/** The first pages of a reading and those of before that it asks for again. `isKnown`: the base has the text that stands in this row. */
export async function beginPages(tx: AreaTx, source: string, number: number, { starts, again }: { starts: ReadonlyArray<{ address: string; isKnown: boolean }>; again: ReadonlyArray<{ address: string; isKnown: boolean }> }): Promise<void> {
  const sql = sqlOf(tx)
  await sql`
    update knowledge_source_pages p set reading = ${number}, turn = 1, is_known = a."isKnown" from jsonb_to_recordset(${JSON.stringify(again)}::text::jsonb) as a (address text, "isKnown" boolean)
    where p.area_id = ${tx.area} and p.source_id = ${source}::uuid and p.address = a.address`
  await sql`
    insert into knowledge_source_pages (area_id, source_id, address, depth, reading, turn, linked, is_known)
    select ${tx.area}, ${source}::uuid, s.address, 0, ${number}, 0, ${number}, s."isKnown"
    from rows from (jsonb_to_recordset(${JSON.stringify(starts)}::text::jsonb) as (address text, "isKnown" boolean)) with ordinality as s (address, "isKnown", n) order by s.n
    on conflict (area_id, source_id, address) do update set depth = 0, found_on = null, reading = ${number}, turn = 0, linked = ${number}, is_known = excluded.is_known`
}

export interface NextPage {
  address: string
  depth: number
  turn: number
  /** What the site has said about the text that the base has. Null: it has none. */
  before: { etag: string | null; modified: string | null; mark: string | null } | null
  isLeftOut: boolean
  /** The way in which it was read the last time. */
  way: PageWay | null
}
/** As the website gives it, or in a browser that has run its scripts. */
export type PageWay = 'plain' | 'browser'
/** How a page was read, for whoever looks at the report. */
export interface HowRead {
  way: PageWay
  /** From the first word to the site to the text. */
  ms: number
  /** Why it was opened in a browser, or would have been. */
  why?: string
  /** So many words the page has without its scripts. */
  words?: number
  /** Hosts from which it wanted something and which the source does not name. */
  refused?: string[]
  /** False: it still changed when it was read. */
  isWhole?: boolean
}

/** The next pages of the same turn that nobody has asked for. Empty: that was all of them. */
export async function nextPages(tx: AreaTx, source: string, number: number, limit: number): Promise<NextPage[]> {
  const rows = all(await sqlOf(tx)<Omit<NextPage, 'before'> & { isKnown: boolean; etag: string | null; modified: string | null; mark: string | null }>`
    select p.address, p.depth, p.turn, p.is_known as "isKnown", p.etag, p.modified, p.mark, p.left_out_by is not null as "isLeftOut", p.how->>'way' as way from knowledge_source_pages p
    where p.area_id = ${tx.area} and p.source_id = ${source}::uuid and p.reading = ${number} and p.asked is distinct from ${number} order by p.turn, p.place limit ${limit}`)
  return rows.filter(({ turn }) => turn === rows[0]!.turn).map(({ isKnown, etag, modified, mark, ...page }) => ({ ...page, before: isKnown ? { etag, modified, mark } : null }))
}

export interface SavedPage {
  said: string
  why?: string | null
  status?: number | null
  leadsTo?: string | null
  how?: HowRead | null
  /** Only with a text. Left out: the site has said that it is the one of before. */
  text?: { title: string | null; canonical: string | null; digest: string; mark: string; etag: string | null; modified: string | null; changedOn: Date | null; file: string | null; marks: readonly string[]; about: JsonObject }
}
export interface FoundLink {
  address: string
  depth: number
}

/** What stands on a page. A person can have erased it since its address was taken, and then nothing is kept that says it. */
export const unlessLeftOut = (tx: AreaTx, value: SqlFragment, without: SqlFragment = partOf(tx)`null`): SqlFragment => partOf(tx)`case when left_out_by is null then ${value} else ${without} end`

/**
 * What came of one page, with the addresses that it leads to. No more than `most` pages are asked for, and the reading says so when there were more. False: another program has
 * the reading now, or it is over.
 *
 * A page of which the site says that it is the one of before leads to the same pages as before: also to one that was away and is there again, or that was never there.
 * `isAll` false: there are links that nobody wants to know now, because they are too many clicks away.
 */
export async function savePage(tx: AreaTx, held: HeldReading, address: string, page: SavedPage, { links: found, isAll = true, most, deepest, until }: { links: readonly FoundLink[]; isAll?: boolean; most: number; deepest: number; until: Date }): Promise<boolean> {
  const sql = sqlOf(tx)
  const { source, number } = held
  // holds the row: two pages of one reading that are saved at the same moment would each count without the other
  if (!(await holdReading(tx, held, until))) return false
  const { said, why = null, status = null, leadsTo = null, how = null, text } = page
  const which = partOf(tx)`area_id = ${tx.area} and source_id = ${source}::uuid and address = ${address}`
  await sql`update knowledge_source_pages set asked = ${number}, said = ${said}, why = ${why}, status = ${status}, leads_to = ${leadsTo}, how = ${how === null ? null : saveableJson(how as unknown as JsonObject)}::text::jsonb where ${which}`
  if (text)
    await sql`
      update knowledge_source_pages set title = ${unlessLeftOut(tx, partOf(tx)`${text.title}::text`)}, canonical = ${text.canonical}, digest = ${text.digest}, mark = ${text.mark}, etag = ${text.etag}, modified = ${text.modified}, changed_on = ${text.changedOn}, file_id = ${text.file},
        marks = ${unlessLeftOut(tx, words(tx, text.marks), partOf(tx)`'{}'`)}, about = ${unlessLeftOut(tx, partOf(tx)`${saveableJson(text.about)}::text::jsonb`)}
      where ${which}`
  // an answer of the site ends the row of those that it did not give
  if (said !== 'broken') await sql`update knowledge_readings set rests = 0 where area_id = ${tx.area} and source_id = ${source}::uuid and number = ${number} and rests > 0`
  const links = said !== 'same' ? found : all(await sql<FoundLink>`
    select q.address, l.depth + 1 as depth from knowledge_source_pages q join (
      select p.depth, unnest(p.links) as place from knowledge_source_pages p where p.area_id = ${tx.area} and p.source_id = ${source}::uuid and p.address = ${address} and p.depth < ${deepest}) l
      -- "+ 0": one look at all pages of the source, and not one for each link
      on l.place = q.place + 0
    where q.area_id = ${tx.area} and q.source_id = ${source}::uuid order by q.place`)
  const isCut = links.length > 0 && !(await askFor(tx, held, address, links, { most, deepest }))
  if (isCut) await sql`update knowledge_readings set is_cut = true where area_id = ${tx.area} and source_id = ${source}::uuid and number = ${number} and not is_cut`
  if (text || isCut)
    await sql`
      update knowledge_source_pages p set links = ${isAll && !isCut ? partOf(tx)`array(
        select q.place from knowledge_source_pages q join jsonb_to_recordset(${JSON.stringify(links)}::text::jsonb) as l (address text) on l.address = q.address
        where q.area_id = p.area_id and q.source_id = p.source_id order by q.place)` : partOf(tx)`null`}
      where ${which}`
  return true
}

/** Adds the pages to which one leads to those that the reading asks for. False: there are more than it may take. */
async function askFor(tx: AreaTx, { source, number }: HeldReading, address: string, links: readonly FoundLink[], { most, deepest }: { most: number; deepest: number }): Promise<boolean> {
  const sql = sqlOf(tx)
  await sql`
    update knowledge_source_pages p set linked = ${number}, depth = l.depth, found_on = ${address}, turn = case when p.turn > 1 then least(p.turn, l.depth + 2) else p.turn end,
      -- it has come nearer, and nobody knows yet what is behind it
      is_known = p.is_known and (p.links is not null or l.depth >= ${deepest})
    from jsonb_to_recordset(${JSON.stringify(links)}::text::jsonb) as l (address text, depth int)
    where p.area_id = ${tx.area} and p.source_id = ${source}::uuid and p.address = l.address and p.reading = ${number} and (p.linked < ${number} or p.depth > l.depth)`
  const { known } = one(await sql<{ known: number }>`select count(*)::int as known from knowledge_source_pages where area_id = ${tx.area} and source_id = ${source}::uuid and reading = ${number}`)!
  const fresh = all(await sql<{ address: string; depth: number }>`
    select l.address, l.depth from rows from (jsonb_to_recordset(${JSON.stringify(links)}::text::jsonb) as (address text, depth int)) with ordinality as l (address, depth, n)
    where not exists (select 1 from knowledge_source_pages p where p.area_id = ${tx.area} and p.source_id = ${source}::uuid and p.address = l.address and p.reading = ${number}) order by l.n`)
  const room = Math.max(0, most - known)
  if (fresh.length === 0 || room === 0) return fresh.length === 0
  await sql`
    insert into knowledge_source_pages (area_id, source_id, address, depth, found_on, reading, turn, linked)
    select ${tx.area}, ${source}::uuid, l.address, l.depth, ${address}, ${number}, l.depth + 2, ${number}
    from rows from (jsonb_to_recordset(${JSON.stringify(fresh.slice(0, room))}::text::jsonb) as (address text, depth int)) with ordinality as l (address, depth, n) order by l.n
    on conflict (area_id, source_id, address) do update set depth = excluded.depth, found_on = excluded.found_on, reading = excluded.reading, turn = excluded.turn, linked = excluded.linked, is_known = false`
  return fresh.length <= room
}

export interface PageResult {
  address: string
  group: string
  why: string | null
  sameAs: string | null
  missed: number
  /** Its text comes or goes with this change. */
  change: number | null
  isBrought: boolean
}

/** Writes the report. What nobody has to know any more is not in it. */
export async function reportPages(tx: AreaTx, source: string, results: readonly PageResult[], forgotten: readonly string[]): Promise<void> {
  const sql = sqlOf(tx)
  await sql`
    update knowledge_source_pages p set result = r."group", result_why = r.why, same_as = r."sameAs", missed = r.missed, change = coalesce(r.change, p.change), brought = case when r."isBrought" then p.mark else p.brought end
    from jsonb_to_recordset(${saveableJson(results)}::text::jsonb) as r (address text, "group" text, why text, "sameAs" text, missed int, change int, "isBrought" boolean)
    where p.area_id = ${tx.area} and p.source_id = ${source}::uuid and p.address = r.address`
  if (forgotten.length > 0) await sql`delete from knowledge_source_pages where area_id = ${tx.area} and source_id = ${source}::uuid and address = any(${words(tx, forgotten)})`
}

/** One line of the report. */
export interface ReportedPage {
  address: string
  title: string | null
  group: string
  why: string | null
  /** The one that has the same text, or to which it leads. */
  sameAs: string | null
  /** Where a page leads that is not on this site. */
  leadsTo: string | null
  status: number | null
  foundOn: string | null
  depth: number
  missed: number
  marks: string[]
  change: number | null
  leftOutBy: string | null
  /** Of a document system: where a person opens it, and the names of its folders. */
  url: string | null
  folder: string | null
  /** Of a website. Null: nobody has written it down. */
  how: HowRead | null
}

export interface PageFilter {
  groups?: readonly string[] | null
  /** A part of the address or of the title. */
  words?: string | null
  /** Only those with a sign of an order to a model. */
  isMarked?: boolean
  /** Only this one. */
  address?: string | null
  /** Only those that this one may read there. Null, or left out: all of them. */
  reader?: readonly string[] | null
}
const whichPages = (tx: AreaTx, source: string, { groups = null, words: some = null, isMarked = false, address = null, reader = null }: PageFilter) => {
  const part = partOf(tx)
  return part`p.area_id = ${tx.area} and p.source_id = ${source}::uuid and p.result is not null
    ${groups === null ? part`` : part`and p.result = any(${words(tx, groups)})`} ${isMarked ? part`and cardinality(p.marks) > 0` : part``}
    ${some === null ? part`` : part`and (p.address ~ ${lookedForIn(some)} or p.title ~ ${lookedForIn(some)} or p.folder ~ ${lookedForIn(some)})`}
    ${address === null ? part`` : part`and p.address = ${address}`}
    ${reader === null ? part`` : part`and (p.readers_at is not null and p.readers is null or p.readers && ${words(tx, reader)})`}`
}

/** The report of the last reading that came to an end, by its addresses. */
export async function listPages(tx: AreaTx, source: string, { after = null, limit, ...filter }: PageFilter & { after?: string | null; limit?: number } = {}): Promise<ReportedPage[]> {
  return all(await sqlOf(tx)<Omit<ReportedPage, 'marks' | 'how'> & { marks: string; how: string | null }>`
    select p.address, p.title, p.result as "group", p.result_why as why, p.same_as as "sameAs", p.leads_to as "leadsTo", p.status, p.found_on as "foundOn", p.depth, p.missed, to_jsonb(p.marks)::text as marks, p.change, p.left_out_by as "leftOutBy", p.url, p.folder, p.how::text as how
    from knowledge_source_pages p where ${whichPages(tx, source, filter)} and (${after}::text is null or p.address > ${after}::text) order by p.address limit ${pageSize(limit, 201, 50)}`).map(({ marks, how, ...page }) => ({ ...page, marks: JSON.parse(marks) as string[], how: how === null ? null : (JSON.parse(how) as HowRead) }))
}

export async function countPages(tx: AreaTx, source: string, filter: PageFilter = {}): Promise<{ groups: Record<string, number>; marked: number }> {
  const rows = all(await sqlOf(tx)<{ group: string; count: number; marked: number }>`
    select p.result as "group", count(*)::int as count, (count(*) filter (where cardinality(p.marks) > 0))::int as marked from knowledge_source_pages p where ${whichPages(tx, source, filter)} group by 1`)
  return { groups: Object.fromEntries(rows.map(({ group, count }) => [group, count])), marked: rows.reduce((sum, { marked }) => sum + marked, 0) }
}

/** Whoever saves a page changes the rows of those to which it leads too, in the order of its links. So everybody else who changes pages has the open readings first. */
export async function holdOpenReadings(tx: AreaTx, base: string): Promise<void> {
  await sqlOf(tx)`
    select 1 from knowledge_readings r where r.area_id = ${tx.area} and r.state = 'open' and r.source_id = any(array(select s.id from knowledge_sources s where s.area_id = ${tx.area} and s.base_id = ${base}))
    order by r.source_id for update`
}

/** A person has taken out these documents with this change, and none of them comes back by itself. */
export async function leaveRemovedOut(tx: AreaTx, base: string, change: number, by: string, at: Date): Promise<void> {
  await holdOpenReadings(tx, base)
  await sqlOf(tx)`
    update knowledge_source_pages p set left_out_by = ${by}, left_out_at = ${at}, result = 'left_out', result_why = 'person', change = ${change}
    from knowledge_items i, knowledge_sources s
    where i.area_id = ${tx.area} and i.base_id = ${base} and i.change = ${change} and i.what = 'remove' and s.area_id = ${tx.area} and s.base_id = ${base}
      and p.area_id = ${tx.area} and p.source_id = s.id and p.address = i.name`
}

/** Nothing names what stood on this page any more, and it does not come back. */
export async function erasePage(tx: AreaTx, base: string, address: string, by: string, at: Date): Promise<void> {
  await holdOpenReadings(tx, base)
  await sqlOf(tx)`
    update knowledge_source_pages p set left_out_by = ${by}, left_out_at = ${at}, result = 'left_out', result_why = 'person', title = null, about = null, marks = '{}', is_known = false
    from knowledge_sources s where s.area_id = ${tx.area} and s.base_id = ${base} and p.area_id = ${tx.area} and p.source_id = s.id and p.address = ${address}`
}

/** Pages that a person had left out come with the next reading again. The addresses for which that is new. */
export async function takePagesAgain(tx: AreaTx, source: string, addresses: readonly string[]): Promise<string[]> {
  return all(await sqlOf(tx)<{ address: string }>`
    update knowledge_source_pages set left_out_by = null, left_out_at = null, is_known = false, result_why = null where area_id = ${tx.area} and source_id = ${source}::uuid and address = any(${words(tx, addresses)}) and left_out_by is not null
    returning address`).map(({ address }) => address)
}

/** Of these documents in the newest version, those that a source keeps up to date, with its number. */
export async function sourcesOfDocuments(tx: AreaTx, base: Pick<BaseRow, 'id' | 'shelf' | 'latest'>, names: readonly string[]): Promise<Map<string, string>> {
  const rows = all(await sqlOf(tx)<{ name: string; source: string }>`
    select d.name, s.id::text as source from jsonb_array_elements_text(${JSON.stringify(names)}::text::jsonb) n (name)
      cross join lateral (select d.name, d.about->>'source' as source from search_documents d where d.area_id = ${tx.area} and d.shelf_id = ${base.shelf}::uuid and d.name = n.name and d.editions @> ${base.latest}::int limit 1) d
      join knowledge_sources s on s.area_id = ${tx.area} and s.base_id = ${base.id} and s.id::text = d.source`)
  return new Map(rows.map(({ name, source }) => [name, source]))
}

/** The documents of the newest version that this source has brought. */
export async function namesOfSource(tx: AreaTx, base: Pick<BaseRow, 'shelf' | 'latest'>, source: string): Promise<string[]> {
  return all(await sqlOf(tx)<{ name: string }>`
    select d.name from search_documents d where d.area_id = ${tx.area} and d.shelf_id = ${base.shelf}::uuid and d.editions @> ${base.latest}::int and d.about->>'source' = ${source} order by d.name`).map(({ name }) => name)
}
