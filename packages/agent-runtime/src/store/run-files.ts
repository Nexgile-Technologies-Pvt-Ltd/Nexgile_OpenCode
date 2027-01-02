/**
 * The runs that a filter finds, as a file that somebody saves (SEE-2, #2195). What goes into it is written down at one moment, and then a program writes
 * its lines, 1,000 rows at a time. Each part is there once, however often a program was killed: the parts that are written say where it goes on.
 */
import type { Json } from '../contracts/index.ts'
import type { Encrypted, TakeOptions } from './encrypted.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { withOwnPlan } from './run-facts.ts'
import { type RowsAsked, rowsByLot, rowsInOrder } from './run-rows.ts'

export const RUN_FILE_STATES = ['waiting', 'working', 'done', 'failed'] as const
export type RunFileState = (typeof RUN_FILE_STATES)[number]
/** Whose it is: nobody else opens it. */
export interface RunFileOwner {
  kind: 'person' | 'access_key'
  id: string
}
/** Only so many rows go into a file, drawn by lot with this word. Whoever has the word and all rows draws the same ones again. */
export interface LotAsked {
  count: number
  word: string
}
export interface RunFileLot extends LotAsked {
  /** Out of so many. Null: nobody has drawn yet. */
  of: number | null
  /** SHA-256 of the numbers of all of them, in order, each with the end of its line. */
  digest: string | null
}
export interface RunFileRow {
  id: string
  owner: RunFileOwner
  askedAt: Date
  /** As the caller of this file wrote it. */
  asked: Json
  state: RunFileState
  /** So many go into it. Null: nobody has looked yet. */
  rows: number | null
  /** The filter finds more than a file can have. */
  isCut: boolean
  /** Null: all rows go into it. */
  lot: RunFileLot | null
  parts: number
  written: number
  bytes: number
  endedAt: Date | null
  /** Nobody opens it after that. */
  endsAt: Date | null
  takes: number
  /** The key of its parts. */
  key: Encrypted
}

const columns = (tx: AreaTx) => partOf(tx)`
  id, made_for_kind, made_for, asked_at as "askedAt", asked, state, rows, is_cut as "isCut", lot::text as lot, parts, written, bytes::float8 as bytes, ended_at as "endedAt", ends_at as "endsAt", takes, ciphertext, key_id`
type Raw = Omit<RunFileRow, 'owner' | 'key' | 'lot'> & { lot: string | null; made_for_kind: RunFileOwner['kind']; made_for: string; ciphertext: Uint8Array; key_id: string }
const toRow = ({ made_for_kind: kind, made_for: id, ciphertext, key_id: keyId, lot, ...row }: Raw): RunFileRow => ({ ...row, lot: lot === null ? null : { of: null, digest: null, ...(JSON.parse(lot) as LotAsked) }, owner: { kind, id }, key: { ciphertext: new Uint8Array(ciphertext), keyId } })

/** Each person or program can have so many on their way at once, and so many in all, of lists and of draws by lot. */
export const MOST_RUN_FILES = { open: 3, kept: 20 } as const

/** Asks for a file. `too_many`: so many of the same person or program are on their way already. The oldest ones go when there would be more than they can keep. */
export async function addRunFile(tx: AreaTx, { id, owner, askedAt, asked, key, lot }: Pick<RunFileRow, 'id' | 'owner' | 'askedAt' | 'asked' | 'key'> & { lot?: LotAsked | undefined }): Promise<'added' | 'too_many'> {
  const sql = sqlOf(tx)
  // two requests at once count one after the other
  await sql`select pg_advisory_xact_lock(hashtextextended(${`run_files ${tx.area} ${owner.kind} ${owner.id}`}, 0))`
  const [{ open }] = (await sql<{ open: number }>`select count(*)::int as open from run_files where area_id = ${tx.area} and made_for_kind = ${owner.kind} and made_for = ${owner.id} and state in ('waiting', 'working')`) as [{ open: number }]
  if (open >= MOST_RUN_FILES.open) return 'too_many'
  await sql`
    delete from run_files where area_id = ${tx.area} and id in (
      select id from run_files where area_id = ${tx.area} and made_for_kind = ${owner.kind} and made_for = ${owner.id} and state in ('done', 'failed') and (lot is null) = ${!lot} order by asked_at desc, id desc offset ${MOST_RUN_FILES.kept - 1 - open})`
  await sql`
    insert into run_files (area_id, id, made_for_kind, made_for, asked_at, asked, lot, ciphertext, key_id)
    values (${tx.area}, ${id}, ${owner.kind}, ${owner.id}, ${askedAt}, ${JSON.stringify(asked)}::text::jsonb, ${lot ? JSON.stringify(lot) : null}::text::jsonb, ${key.ciphertext}, ${key.keyId})`
  return 'added'
}

/** Those of a person or a program that can still be opened, the newest first. */
export async function listRunFiles(tx: AreaTx, owner: RunFileOwner, now: Date): Promise<RunFileRow[]> {
  return (await sqlOf(tx)<Raw>`
    select ${columns(tx)} from run_files where area_id = ${tx.area} and made_for_kind = ${owner.kind} and made_for = ${owner.id} and (ends_at is null or ends_at > ${now}) order by asked_at desc, id desc`).map(toRow)
}

/** Null: there is none, its time is over, or it is somebody else's. */
export async function getRunFile(tx: AreaTx, id: string, owner: RunFileOwner, now: Date): Promise<RunFileRow | null> {
  const row = one(await sqlOf(tx)<Raw>`
    select ${columns(tx)} from run_files where area_id = ${tx.area} and id = ${id}::text::uuid and made_for_kind = ${owner.kind} and made_for = ${owner.id} and (ends_at is null or ends_at > ${now})`)
  return row && toRow(row)
}

/** The lines of one part, encrypted. Null: there is no such part, or it is not written. */
export async function readRunFilePart(tx: AreaTx, id: string, number: number): Promise<Uint8Array | null> {
  const row = one(await sqlOf(tx)<{ body: Uint8Array | null }>`select body from run_file_parts where area_id = ${tx.area} and file_id = ${id}::text::uuid and number = ${number}`)
  return row?.body ? new Uint8Array(row.body) : null
}

/** False: it was gone, or it is somebody else's. A program that works on it stops with its next part. */
export async function deleteRunFile(tx: AreaTx, id: string, owner: RunFileOwner): Promise<boolean> {
  return (await sqlOf(tx)`delete from run_files where area_id = ${tx.area} and id = ${id}::text::uuid and made_for_kind = ${owner.kind} and made_for = ${owner.id} returning id`).length > 0
}

// --- For the program that makes them ----------------------------------------------------------------------------------------------------------

/** One program works on a file, until its time is over. `takes` is its number, so that a program which comes back late changes nothing any more. */
export interface RunFileTake {
  id: string
  program: string
  takes: number
}

/** The oldest one on which nobody works, or whose program has said nothing for too long. */
export async function takeRunFile(tx: AreaTx, { program, now, until }: { program: string; now: Date; until: Date }): Promise<RunFileRow | null> {
  const row = one(await sqlOf(tx)<Raw>`
    update run_files set state = 'working', program = ${program}, taken_until = ${until}, takes = takes + 1 where area_id = ${tx.area} and id = (
      select id from run_files where area_id = ${tx.area} and state in ('waiting', 'working') and (state = 'waiting' or taken_until <= ${now}) order by asked_at, id limit 1 for no key update skip locked)
    returning ${columns(tx)}`)
  return row && toRow(row)
}

/** Writes down which rows go into the file, as they are at this moment: the first ones in the order that is asked for, or those that the lot falls on. Null: somebody else has the file, or it is gone. */
export async function planRunFile(tx: AreaTx, { id, program, takes }: RunFileTake, asked: Pick<RowsAsked, 'by' | 'sort' | 'isRising' | 'finder' | 'until'>, { most, perPart }: { most: number; perPart: number }): Promise<{ rows: number; isCut: boolean; lot: RunFileLot | null } | null> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const mine = one(await sql<{ lot: string | null }>`select lot::text as lot from run_files where area_id = ${tx.area} and id = ${id}::text::uuid and state = 'working' and program = ${program} and takes = ${takes} for no key update`)
  if (!mine) return null
  const lot = mine.lot === null ? null : (JSON.parse(mine.lot) as LotAsked)
  const last = lot ? lot.count : most
  const [found] = await withOwnPlan(tx, asked.finder, () => sql<{ rows: number; digest: string | null }>`
    with every_row as materialized (${lot ? rowsByLot(tx, asked, lot.word) : rowsInOrder(tx, asked, most + 1)}),
    kept as (
      insert into run_file_parts (area_id, file_id, number, keys)
      select ${tx.area}, ${id}::text::uuid, ((place - 1) / ${perPart})::int, jsonb_agg(key order by place) from every_row where place <= ${last} group by 3
    ) select count(*)::int as rows, ${lot ? part`encode(sha256(convert_to(coalesce(string_agg(key || E'\n', '' order by key collate "C"), ''), 'UTF8')), 'hex')` : part`null`} as digest from every_row`)
  const [rows, isCut] = [Math.min(found!.rows, last), !lot && found!.rows > most]
  const drawn = lot && { ...lot, of: found!.rows, digest: found!.digest }
  // a file without rows still has its headings
  if (rows === 0) await sql`insert into run_file_parts (area_id, file_id, number, keys) values (${tx.area}, ${id}::text::uuid, 0, '[]')`
  await sql`update run_files set rows = ${rows}, is_cut = ${isCut}, lot = ${drawn ? JSON.stringify(drawn) : null}::text::jsonb where area_id = ${tx.area} and id = ${id}::text::uuid`
  return { rows, isCut, lot: drawn }
}

/** What goes into the file, the first row first: the ids of runs, or those of cases. Empty: nobody has looked yet, or there is nothing. */
export async function readRunFileKeys(tx: AreaTx, id: string): Promise<string[]> {
  return (await sqlOf(tx)<{ keys: string }>`select keys::text as keys from run_file_parts where area_id = ${tx.area} and file_id = ${id}::text::uuid order by number`).flatMap(({ keys }) => JSON.parse(keys) as string[])
}

/** The first part that is not written. Null: there is none any more. */
export async function nextRunFilePart(tx: AreaTx, id: string): Promise<{ number: number; keys: string[] } | null> {
  const row = one(await sqlOf(tx)<{ number: number; keys: string }>`select number, keys::text as keys from run_file_parts where area_id = ${tx.area} and file_id = ${id}::text::uuid and body is null order by number limit 1`)
  return row && { number: row.number, keys: JSON.parse(row.keys) as string[] }
}

/** Keeps the lines of a part, once. False: somebody else has the file now, or it is gone. */
export async function putRunFilePart(tx: AreaTx, { id, program, takes }: RunFileTake, { number, body, rows, bytes, until }: { number: number; body: Uint8Array; rows: number; bytes: number; until: Date }): Promise<boolean> {
  const kept = await sqlOf(tx)`
    with mine as (
      update run_files set parts = parts + 1, written = written + ${rows}, bytes = bytes + ${bytes}, taken_until = ${until}
      where area_id = ${tx.area} and id = ${id}::text::uuid and state = 'working' and program = ${program} and takes = ${takes} and parts = ${number} returning id
    ) update run_file_parts p set body = ${body} from mine where p.area_id = ${tx.area} and p.file_id = mine.id and p.number = ${number} and p.body is null returning p.number`
  return kept.length > 0
}

/** The file is ready, or cannot be made. False: somebody else has it now, or it is gone. */
export async function endRunFile(tx: AreaTx, { id, program, takes }: RunFileTake, { state, at, endsAt }: { state: 'done' | 'failed'; at: Date; endsAt: Date }): Promise<boolean> {
  return (await sqlOf(tx)`
    update run_files set state = ${state}, ended_at = ${at}, ends_at = ${endsAt}, taken_until = null
    where area_id = ${tx.area} and id = ${id}::text::uuid and state = 'working' and program = ${program} and takes = ${takes} returning id`).length > 0
}

/** Gives a file back to whoever comes next, after something went wrong. */
export async function leaveRunFile(tx: AreaTx, { id, program, takes }: RunFileTake): Promise<void> {
  await sqlOf(tx)`update run_files set state = 'waiting', taken_until = null where area_id = ${tx.area} and id = ${id}::text::uuid and state = 'working' and program = ${program} and takes = ${takes}`
}

/** Those whose time is over. */
export async function deleteOldRunFiles(tx: AreaTx, now: Date): Promise<number> {
  return (await sqlOf(tx)`delete from run_files where area_id = ${tx.area} and ends_at <= ${now} returning id`).length
}

/** When the data of a case or the record of a run is deleted, the files that name it go too. Whoever needs one makes it again. */
export async function forgetRunFiles(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`
    delete from run_files where area_id = ${tx.area} and exists (select 1 from run_file_parts p where p.area_id = ${tx.area} and p.file_id = run_files.id and p.keys ?| (
      select array_agg(name) from (select id as name from runs where area_id = ${tx.area} and id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))
        union select case_id from runs where area_id = ${tx.area} and id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))) named))`
}

export async function takeRunFileKeys(tx: AreaTx, { keys, after, limit }: TakeOptions & { after: string | null }): Promise<Array<Encrypted & { id: string }>> {
  const rows = all(await sqlOf(tx)<Encrypted & { id: string }>`
    select id, ciphertext, key_id as "keyId" from run_files where area_id = ${tx.area} and (${after}::text is null or id > ${after}::text::uuid) and key_id in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb))
    order by id limit ${limit} for no key update skip locked`)
  return rows.map((row) => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) }))
}

export async function putRunFileKey(tx: AreaTx, { id, ciphertext, keyId }: Encrypted & { id: string }): Promise<void> {
  await sqlOf(tx)`update run_files set ciphertext = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and id = ${id}::text::uuid`
}
