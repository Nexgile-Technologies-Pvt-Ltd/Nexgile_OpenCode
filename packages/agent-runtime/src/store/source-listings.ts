/**
 * What a document system has, as its listings have said it (KBS-8): the files and pages of a source with their versions, and how far a listing is. The rows are those of the pages of a
 * website (`knowledge-sources.ts`), so that a reading ends in the same way: `there` says what the system has now, and the other columns what the base has of it.
 *
 * A listing is written page by page, with the place where it goes on, in one transaction. So a program that is killed has written a page of it with its place, or nothing. Once a listing is
 * over, the next one of the source begins behind it, also when nothing of it has come into the base yet: `there` keeps what is still to be read.
 */
import type { JsonObject } from '../contracts/json.ts'
import type { Encrypted, TakeOptions } from './encrypted.ts'
import { all, type AreaTx, one, partOf, sqlOf } from './internal.ts'
import type { BaseRow } from './knowledge-bases.ts'
import { words } from './knowledge-rows.ts'
import { type HeldReading, holdReading, unlessLeftOut } from './knowledge-sources.ts'
import { saveableJson } from './saveable.ts'

/** A file or a page as its system names it. */
export interface FileThere {
  /** Its id there, which it keeps when it is renamed or moved. */
  id: string
  /** With its extension. */
  name: string
  /** What people read as its title. */
  title: string
  /** The folder that it is in. Null: `folders` says where it is. */
  parent: string | null
  folders: string[] | null
  url: string | null
  /** Changes with its content. Null: the system does not say, so its bytes have to be read each time. */
  version: string | null
  /** When it was changed, as ISO 8601. */
  at: string | null
  type: string
  size: number | null
  /** The page to which it is attached. */
  attachedTo: string | null
  /** The system says already that it cannot be read, and why. */
  leftOut: string | null
}

/** A text that is stored encrypted. */
export interface SealedMarker {
  bytes: Uint8Array
  keyId: string
}
export interface ListingRow {
  /** Names this listing, and is greater than that of each one before. */
  listing: string
  /** Where it goes on. Null: at its beginning. */
  marker: SealedMarker | null
  isListed: boolean
  isFull: boolean
}

const WRITTEN_AT_ONCE = 1_000
const markerIn = ({ bytes, keyId }: { bytes: Uint8Array | null; keyId: string | null }): SealedMarker | null => (bytes === null || keyId === null ? null : { bytes, keyId })

/** Where the next listing of a source begins. Null: with everything that is there. */
export async function markerOfSource(tx: AreaTx, source: string): Promise<SealedMarker | null> {
  const row = one(await sqlOf(tx)<{ bytes: Uint8Array | null; keyId: string | null }>`select s.marker as bytes, s.marker_key as "keyId" from knowledge_sources s where s.area_id = ${tx.area} and s.id = ${source}::uuid`)
  return row && markerIn(row)
}

/** Null: this reading has not begun to list yet. */
export async function getListing(tx: AreaTx, source: string, number: number): Promise<ListingRow | null> {
  const row = one(await sqlOf(tx)<{ listing: string | null; bytes: Uint8Array | null; keyId: string | null; isListed: boolean; isFull: boolean }>`
    select r.listing::text as listing, r.marker as bytes, r.marker_key as "keyId", r.is_listed as "isListed", r.is_full as "isFull" from knowledge_readings r where r.area_id = ${tx.area} and r.source_id = ${source}::uuid and r.number = ${number}`)
  return row?.listing ? { listing: row.listing, marker: markerIn(row), isListed: row.isListed, isFull: row.isFull } : null
}

/** A place where a listing goes on, for another key (`../keys`). `number`: of this reading. 0: of the source itself, and -1: where things were when its last listing began (`source-news.ts`). */
export interface EncryptedMarker extends Encrypted {
  source: string
  number: number
}

export async function takeMarkers(tx: AreaTx, { keys, limit, after }: TakeOptions & { after: Pick<EncryptedMarker, 'source' | 'number'> | null }): Promise<EncryptedMarker[]> {
  const sql = sqlOf(tx)
  const { source, number } = after ?? { source: '00000000-0000-0000-0000-000000000000', number: 0 }
  const names = words(tx, keys)
  const ofSources = await sql<EncryptedMarker>`
    select s.id::text as source, 0 as number, s.marker as ciphertext, s.marker_key as "keyId" from knowledge_sources s
    where s.area_id = ${tx.area} and (s.id, 0) > (${source}::uuid, ${number}::int) and s.marker_key = any(${names}) order by s.id limit ${limit} for update skip locked`
  const ofReadings = await sql<EncryptedMarker>`
    select r.source_id::text as source, r.number, r.marker as ciphertext, r.marker_key as "keyId" from knowledge_readings r
    where r.area_id = ${tx.area} and (r.source_id, r.number) > (${source}::uuid, ${number}::int) and r.marker_key = any(${names}) order by r.source_id, r.number limit ${limit} for update skip locked`
  const ofNews = await sql<EncryptedMarker>`
    select n.source_id::text as source, -1 as number, n.mark as ciphertext, n.mark_key as "keyId" from knowledge_source_news n
    where n.area_id = ${tx.area} and (n.source_id, -1) > (${source}::uuid, ${number}::int) and n.mark_key = any(${names}) order by n.source_id limit ${limit} for update skip locked`
  return [...ofSources, ...ofReadings, ...ofNews].toSorted((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : a.number - b.number)).slice(0, limit).map((row) => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) }))
}

export async function putMarker(tx: AreaTx, { source, number, ciphertext, keyId }: EncryptedMarker): Promise<void> {
  if (number === -1) await sqlOf(tx)`update knowledge_source_news set mark = ${ciphertext}, mark_key = ${keyId} where area_id = ${tx.area} and source_id = ${source}::uuid and mark is not null`
  else if (number === 0) await sqlOf(tx)`update knowledge_sources set marker = ${ciphertext}, marker_key = ${keyId} where area_id = ${tx.area} and id = ${source}::uuid and marker is not null`
  else await sqlOf(tx)`update knowledge_readings set marker = ${ciphertext}, marker_key = ${keyId} where area_id = ${tx.area} and source_id = ${source}::uuid and number = ${number} and marker is not null`
}

/** False: another program has the reading now, or it is over. */
export async function beginListing(tx: AreaTx, held: HeldReading, { listing, marker, isFull }: Pick<ListingRow, 'listing' | 'marker' | 'isFull'>, until: Date): Promise<boolean> {
  if (!(await holdReading(tx, held, until))) return false
  await sqlOf(tx)`
    update knowledge_readings set listing = ${listing}::uuid, marker = ${marker?.bytes ?? null}, marker_key = ${marker?.keyId ?? null}, is_full = ${isFull}, is_listed = false
    where area_id = ${tx.area} and source_id = ${held.source}::uuid and number = ${held.number}`
  return true
}

export interface ListedPart {
  listing: string
  /** The same address twice: the later one counts. */
  files: ReadonlyArray<{ address: string; there: FileThere }>
  /** Addresses that are gone. */
  gone: readonly string[]
  /** Where the listing goes on, or, after the last part, where the next one begins. Null: the system cannot say what changes, so the next one lists everything. */
  marker: SealedMarker | null
  isLast: boolean
}

/** One part of a listing. What is new has no line in the report before the reading ends. False: another program has the reading now, or it is over. */
export async function saveListed(tx: AreaTx, held: HeldReading, { listing, files, gone, marker, isLast }: ListedPart, until: Date): Promise<boolean> {
  const sql = sqlOf(tx)
  const { source, number } = held
  // the source before its reading, as everybody holds them who takes it away
  if (isLast) await sql`select 1 from knowledge_sources where area_id = ${tx.area} and id = ${source}::uuid for no key update`
  if (!(await holdReading(tx, held, until))) return false
  const rows = [...new Map(files.map((file) => [file.address, file])).values()]
  for (let at = 0; at < rows.length; at += WRITTEN_AT_ONCE)
    await sql`
      insert into knowledge_source_pages as p (area_id, source_id, address, depth, reading, turn, there, listed)
      select ${tx.area}, ${source}::uuid, g.address, 0, 0, 1, g.there, ${listing}::uuid
      from rows from (jsonb_to_recordset(${saveableJson(rows.slice(at, at + WRITTEN_AT_ONCE))}::text::jsonb) as (address text, there jsonb)) with ordinality as g (address, there, n) order by g.n
      on conflict (area_id, source_id, address) do update set there = excluded.there, listed = excluded.listed where p.listed is null or p.listed <= excluded.listed`
  if (gone.length > 0) await sql`update knowledge_source_pages set there = null, listed = ${listing}::uuid where area_id = ${tx.area} and source_id = ${source}::uuid and address = any(${words(tx, gone)})`
  await sql`
    update knowledge_readings set marker = ${marker?.bytes ?? null}, marker_key = ${marker?.keyId ?? null}, is_listed = ${isLast}, rests = 0 where area_id = ${tx.area} and source_id = ${source}::uuid and number = ${number}`
  if (isLast) {
    // what a full listing has not seen is gone
    await sql`
      update knowledge_source_pages p set there = null from knowledge_readings r
      where r.area_id = ${tx.area} and r.source_id = ${source}::uuid and r.number = ${number} and r.is_full and p.area_id = r.area_id and p.source_id = r.source_id and p.there is not null and p.listed is distinct from r.listing`
    await sql`update knowledge_sources set marker = ${marker?.bytes ?? null}, marker_key = ${marker?.keyId ?? null} where area_id = ${tx.area} and id = ${source}::uuid`
  }
  return true
}

/** Everything that is there now, wherever it is. */
export async function filesThere(tx: AreaTx, source: string): Promise<Array<{ address: string; there: FileThere }>> {
  const rows = all(await sqlOf(tx)<{ address: string; there: string }>`select p.address, p.there::text as there from knowledge_source_pages p where p.area_id = ${tx.area} and p.source_id = ${source}::uuid and p.there is not null order by p.place`)
  return rows.map(({ address, there }) => ({ address, there: JSON.parse(there) as FileThere }))
}

export interface WantedFile {
  address: string
  title: string
  url: string | null
  /** The names of its folders, for people. */
  folder: string | null
  /** Null: its bytes are to be read. `same`: the base has them. `other`: they cannot be read (`why`). */
  said: 'same' | 'other' | null
  why: string | null
  /** Of what is there now. */
  mark: string
  /** Others may read it now than before: whatever was asked of it counts for nothing. */
  isSharedAnew: boolean
}

/** What this reading is about: the files that the source takes, each with what is known of it without its bytes. False: another program has the reading now. */
export async function wantFiles(tx: AreaTx, held: HeldReading, files: readonly WantedFile[], { isCut }: { /** There are more than it takes. */ isCut: boolean }, until: Date): Promise<boolean> {
  const { source, number } = held
  if (!(await holdReading(tx, held, until))) return false
  if (isCut) await sqlOf(tx)`update knowledge_readings set is_cut = true where area_id = ${tx.area} and source_id = ${source}::uuid and number = ${number}`
  for (let at = 0; at < files.length; at += WRITTEN_AT_ONCE)
    await sqlOf(tx)`
      update knowledge_source_pages p set reading = ${number}, linked = ${number}, turn = 1, title = g.title, url = g.url, folder = g.folder, said = g.said, why = g.why, status = null, leads_to = null, canonical = null, digest = null,
        asked = case when g.said is null then null else ${number}::int end, mark = case when g.said = 'same' then g.mark else p.mark end,
        readers_at = case when g."isSharedAnew" and p.readers_at is not null then 'epoch' else p.readers_at end
      from jsonb_to_recordset(${saveableJson(files.slice(at, at + WRITTEN_AT_ONCE))}::text::jsonb) as g (address text, title text, url text, folder text, said text, why text, mark text, "isSharedAnew" boolean)
      where p.area_id = ${tx.area} and p.source_id = ${source}::uuid and p.address = g.address`
  return true
}

export interface FileToRead {
  address: string
  there: FileThere
  /** The mark of what the base has of it, when this source has brought that. */
  brought: string | null
}
/** The next files of which the bytes are to be read. */
export async function filesToRead(tx: AreaTx, source: string, number: number, limit: number): Promise<FileToRead[]> {
  const rows = all(await sqlOf(tx)<Omit<FileToRead, 'there'> & { there: string }>`
    select p.address, p.there::text as there, case when p.result in ('new', 'changed', 'same', 'missing') then p.brought end as brought from knowledge_source_pages p
    where p.area_id = ${tx.area} and p.source_id = ${source}::uuid and p.reading = ${number} and p.asked is distinct from ${number} and p.there is not null order by p.place limit ${limit}`)
  return rows.map(({ there, ...row }) => ({ ...row, there: JSON.parse(there) as FileThere }))
}

export type ReadOfFile =
  /** `file`: with its bytes, as somebody has brought it. */
  | { said: 'page'; file: string; mark: string; version: string | null; changedOn: Date | null; marks: readonly string[]; about: JsonObject }
  /** The bytes that came are those that the base has: the system had no version for them. */
  | { said: 'same'; mark: string }
  /** `gone`: it is not there any more, although the listing has named it. `broken`: it may come the next time. */
  | { said: 'gone' | 'closed' | 'other' | 'broken'; why: string }

export async function saveFileRead(tx: AreaTx, held: HeldReading, address: string, read: ReadOfFile, until: Date): Promise<boolean> {
  const { source, number } = held
  if (!(await holdReading(tx, held, until))) return false
  const part = partOf(tx)
  const now =
    read.said === 'page' ? part`, why = null, mark = ${read.mark}, etag = ${read.version}, changed_on = ${read.changedOn}, file_id = ${read.file}, marks = ${unlessLeftOut(tx, words(tx, read.marks), part`'{}'`)}, about = ${unlessLeftOut(tx, part`${saveableJson(read.about)}::text::jsonb`)}`
    : read.said === 'same' ? part`, why = null, mark = ${read.mark}`
    : part`, why = ${read.why}`
  await sqlOf(tx)`update knowledge_source_pages p set asked = ${number}, said = ${read.said} ${now} where p.area_id = ${tx.area} and p.source_id = ${source}::uuid and p.address = ${address}`
  // an answer ends the row of those that the system did not give
  if (read.said !== 'broken') await sqlOf(tx)`update knowledge_readings set rests = 0 where area_id = ${tx.area} and source_id = ${source}::uuid and number = ${number} and rests > 0`
  return true
}

/** From now on a right that was asked before the reading began is asked again before an answer. */
export async function rightsFrom(tx: AreaTx, source: string, at: Date): Promise<void> {
  await sqlOf(tx)`update knowledge_sources set rights_from = greatest(rights_from, ${at}) where area_id = ${tx.area} and id = ${source}::uuid`
}

/** A document that was only moved keeps its text, and leads to its new place. How many there were. */
export async function setAddresses(tx: AreaTx, base: Pick<BaseRow, 'id' | 'shelf'>, source: string): Promise<number> {
  const moved = await sqlOf(tx)`
    update search_documents d set about = jsonb_set(d.about, '{address}', to_jsonb(p.url)) from knowledge_source_pages p
    where d.area_id = ${tx.area} and d.shelf_id = ${base.shelf}::uuid and d.about->>'source' = ${source} and p.area_id = d.area_id and p.source_id = ${source}::uuid and p.address = d.name and p.there is not null and p.url is not null
      and d.about->>'address' is distinct from p.url returning d.id`
  return moved.length
}
