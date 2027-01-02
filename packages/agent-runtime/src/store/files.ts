/**
 * Files that somebody hands in to begin a run with (FIL-1), those that a program of an agent writes (SBX-3), and those that the Runtime writes from data
 * (FIL-4). The bytes lie in the object store, encrypted, in the parts in which they came (`../files`). Here are the rows: who gave a file, how much of it has arrived, what a look into it found, and the run that began with it.
 */
import type { AiMark } from '@nexgile/agent-spec/ai-mark'
import type { InformationClass } from '@nexgile/agent-spec/classes'
import type { OpenedMark } from '../contracts/index.ts'
import type { ReadingLevel } from '@nexgile/agent-spec/schema'
import { classFile, type ClassSaid } from './classes.ts'
import { all, one, pageSize, partOf, rowsOfEach, sqlOf, type AreaTx } from './internal.ts'
import { addLinkOfFile, type LinkOfFile, linkOf } from './linked-files.ts'
import { runFamily } from './run-family.ts'

/** `coming`: parts of it are here. `waiting`: all of it is, and nobody has looked at it yet. `gone`: only its bytes are left, and they go next. */
export type FileState = 'coming' | 'waiting' | 'ready' | 'refused' | 'gone'
/** Who gave it: a person, a program with an access key, an event that came to a start, the answer of a system behind a connection, an agent that has had it written, or a workflow with a step that writes it. */
export type FileGiver = { kind: 'person' | 'api' | 'event' | 'connection' | 'agent' | 'workflow'; id: string }
/**
 * `virus`: the program for viruses found one. `two_kinds`: it is one kind of file for one program, and another kind for the next one. `changed`: it is not the
 * file that its sender named with a digest. `not_looked_at`: nobody could look for viruses, and the area takes no file without. `not_taken`: that program refuses
 * it. `lost`: the object store does not have what arrived. `only_whole`, `not_given` and `too_large`: of a file that was handed in as a link, when its system gives
 * no parts of it, does not give it at all (`finding` says why, as `LinkedWhy`), or when no reader takes one of this kind that is so large. `does_not_fit`: what a step or an agent wanted to write is not in the shape of the package. Of such a
 * one, the bytes stay: people look at them (`Draft` of ../written-files), and nobody else gets them.
 */
export type FileRefusal = 'virus' | 'two_kinds' | 'changed' | 'not_looked_at' | 'not_taken' | 'lost' | 'only_whole' | 'not_given' | 'too_large' | 'does_not_fit'

/** A file that somebody made up, for a try or a test: only what stands in it was said, and nobody made a PDF for it. `nothing`: nobody can read anything in it. */
export type ToldFile = 'text' | 'nothing'

export interface FilePart {
  name: string
  size: number
}

/** A file and the field of the input in which it stands, with what the field says of its pages that are pictures (BLD-4). */
export interface FileOfField {
  id: string
  field: string
  reading?: ReadingLevel | undefined
}

export interface FileRow {
  id: string
  state: FileState
  name: string
  type: string
  size: number
  received: number
  digest: string | null
  hasPassword: boolean
  /** Null: the bytes are the file, as somebody sent it. */
  told: ToldFile | null
  /** The class that whoever gave it has said (GRD-3). It counts from the look on. */
  stated: InformationClass | null
  parts: FilePart[]
  dataKey: { ciphertext: Uint8Array; keyId: string } | null
  givenBy: FileGiver
  why: FileRefusal | null
  /** What the program for viruses calls what it found. */
  finding: string | null
  /** The program that looked for viruses. Null: nobody did. */
  lookedBy: string | null
  addedAt: Date
  /** An unused one goes then. Null: a run has begun with it. */
  until: Date | null
  runId: string | null
  caseId: string | null
  /** Of the input of its run, such as `invoice` or `papers.2`. */
  field: string | null
  /** What the field or the knowledge base of the file says about it. Null: nothing, so the setting of the area counts. */
  reading: ReadingLevel | null
  /** Of one that an agent made: the step, and the program (`code.asked`). */
  step: string | null
  requestKey: string | null
  /** The file that has taken its place, because the same step has written one with this name once more, or because it is the next version. */
  newer: string | null
  /** Of one that the Runtime has written from data: how many had this name in the case, with it. */
  version: number | null
  /** The template of the package that was filled. */
  template: string | null
  /** Of a PDF: the file that it was made of. */
  madeFrom: string | null
  /** How much is in one that the Runtime has written, by `pages`, `sheets`, `rows` and `slides`, and what was taken out of a page of HTML: `script_out`. Null: nobody has counted it. */
  holds: FileCount[] | null
  /** Of a picture that a model has made: which one, and how large the picture is, in dots. */
  drawn: DrawnBy | null
  /** Null: it is as every other file. */
  opened: OpenedMark | null
  /** Words of a model stand in it, and it says so itself. Null: it does not say it. */
  aiMark: AiMark | null
  /** Null: nobody has handed it in as a link. */
  link: LinkOfFile | null
  /** Of one that opens only with a password, and that was opened here: what whoever reads it gets. Null: it has no lock, or still has it. */
  unlocked: UnlockedFile | null
}

/** Who has taken the lock off a file. `secret`: a password that the area has written down, by its name. `agent`: in a step of a run. */
export type UnlockedBy = { kind: 'secret'; name: string } | { kind: 'person' | 'api'; id: string } | { kind: 'agent'; step: string }
/** The open file beside the one that came. Its parts lie with those of the file, under the same key. */
export interface UnlockedFile extends Pick<FileRow, 'parts' | 'size' | 'type'> {
  digest: string
  /** An archive in which a file has another password. */
  isPartly: boolean
  at: string
  by: UnlockedBy
}
/** Somebody has to type in a password before anybody reads it, or before anybody reads all of it. */
export const isLocked = ({ hasPassword, unlocked, told, state }: Pick<FileRow, 'hasPassword' | 'unlocked' | 'told' | 'state'>): boolean => state === 'ready' && told === null && (unlocked?.isPartly ?? hasPassword)
/** What is read of a file here. What goes out to others, or is saved by a person, is the file as it came. */
export const asOpened = (file: FileRow): FileRow => {
  if (file.unlocked === null) return file
  const { parts, size, digest, type, isPartly } = file.unlocked
  return { ...file, parts, size, digest, type, hasPassword: isPartly }
}

export interface DrawnBy {
  connection: string
  model: string
  width: number
  height: number
}

/** What a page of HTML can lose before it is a file (`OutKind` of the package format). */
export const OUT_OF_PAGE = ['script_out', 'frame_out', 'form_out', 'style_out', 'picture_out', 'address_out', 'link_out', 'other_out'] as const
export interface FileCount {
  what: 'pages' | 'sheets' | 'rows' | 'slides' | (typeof OUT_OF_PAGE)[number]
  count: number
}

interface Row extends Omit<FileRow, 'parts' | 'dataKey' | 'givenBy' | 'holds' | 'drawn' | 'opened' | 'aiMark' | 'link' | 'unlocked'> {
  unlocked: string | null
  aiWords: AiMark['share'] | null
  aiNumber: string | null
  link: string | null
  parts: string
  holds: string | null
  drawn: string | null
  opened: string | null
  dataKey: Uint8Array | null
  keyId: string | null
  givenAs: FileGiver['kind']
  giver: string
}
const partsOf = (parts: Array<[string, number]>): FilePart[] => parts.map(([name, size]) => ({ name, size }))
const openOf = ({ parts, ...of }: Omit<UnlockedFile, 'parts'> & { parts: Array<[string, number]> }): UnlockedFile => ({ ...of, parts: partsOf(parts) })
const fromRow = ({ parts, unlocked, holds, drawn, opened, aiWords, aiNumber, link, dataKey, keyId, givenAs, giver, ...row }: Row): FileRow => ({
  ...row,
  holds: holds === null ? null : (JSON.parse(holds) as FileCount[]),
  drawn: drawn === null ? null : (JSON.parse(drawn) as DrawnBy),
  link: link === null ? null : (JSON.parse(link) as LinkOfFile),
  opened: opened === null ? null : (JSON.parse(opened) as OpenedMark),
  aiMark: aiWords === null || aiNumber === null ? null : { share: aiWords, file: aiNumber },
  parts: partsOf(JSON.parse(parts) as Array<[string, number]>),
  unlocked: unlocked === null ? null : openOf(JSON.parse(unlocked) as Parameters<typeof openOf>[0]),
  dataKey: dataKey && keyId !== null ? { ciphertext: new Uint8Array(dataKey), keyId } : null,
  givenBy: { kind: givenAs, id: giver },
})

const columnsOf = (tx: AreaTx) => partOf(tx)`
  id, state, name, type, size::float8 as size, received::float8 as received, digest, has_password as "hasPassword", told, class_stated as stated, parts::text as parts, data_key as "dataKey", key_id as "keyId",
  given_as as "givenAs", given_by as giver, why, finding, looked_by as "lookedBy", added_at as "addedAt", until, run_id as "runId", case_id as "caseId", field, coalesce(reading, (select b.reading from knowledge_bases b where b.area_id = ${tx.area} and b.id = base_id)) as reading, step, request_key as "requestKey", newer, version, template, made_from as "madeFrom", holds::text as holds, drawn::text as drawn, opened::text as opened, ai_words as "aiWords", ai_mark as "aiNumber", unlocked::text as unlocked, ${linkOf(tx)} as link`

export interface NewFile extends Pick<FileRow, 'id' | 'name' | 'type' | 'size' | 'digest' | 'givenBy' | 'addedAt'> {
  told?: ToldFile | null
  stated?: InformationClass | undefined
  /** Null: its bytes stay where they are. */
  dataKey: FileRow['dataKey']
  /** It is one that somebody has handed in as a link. The Runtime gets it, or looks at it over there. */
  link?: LinkOfFile
  until: Date
}

/** What one giver may have here that no run has begun with. */
export interface MostUnused {
  files: number
  bytes: number
}

/** False: the giver has too many unused files here already. */
export async function addFile(tx: AreaTx, f: NewFile, most: MostUnused): Promise<boolean> {
  const sql = sqlOf(tx)
  // one after the other, or many at the same moment would all still fit
  await sql`select pg_advisory_xact_lock(hashtextextended(${`files:${tx.area}:${f.givenBy.id}`}, 0))`
  const [held] = await sql<{ files: number; bytes: number }>`
    select count(*)::int as files, coalesce(sum(size) filter (where data_key is not null), 0)::float8 as bytes from files where area_id = ${tx.area} and given_by = ${f.givenBy.id} and run_id is null and base_id is null and state in ('coming', 'waiting', 'ready')`
  if (held!.files >= most.files || held!.bytes + (f.dataKey ? f.size : 0) > most.bytes) return false
  await sql`
    insert into files (area_id, id, state, name, type, size, digest, told, class_stated, data_key, key_id, given_as, given_by, added_at, until)
    values (${tx.area}, ${f.id}, ${f.link ? 'waiting' : 'coming'}, ${f.name}, ${f.type}, ${f.size}, ${f.digest}, ${f.told ?? null}, ${f.stated ?? null}, ${f.dataKey?.ciphertext ?? null}, ${f.dataKey?.keyId ?? null}, ${f.givenBy.kind}, ${f.givenBy.id}, ${f.addedAt}, ${f.until})`
  if (f.link) await addLinkOfFile(tx, f.id, f.link)
  return true
}

/** Not one that is gone. */
export async function getFile(tx: AreaTx, id: string): Promise<FileRow | null> {
  const row = one(await sqlOf(tx)<Row>`select ${columnsOf(tx)} from files where area_id = ${tx.area} and id = ${id} and state <> 'gone'`)
  return row && fromRow(row)
}

export async function getFiles(tx: AreaTx, ids: readonly string[]): Promise<Map<string, FileRow>> {
  if (ids.length === 0) return new Map()
  const rows = await sqlOf(tx)<Row>`select ${columnsOf(tx)} from files where area_id = ${tx.area} and id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)) and state <> 'gone'`
  return new Map(rows.map((row) => [row.id, fromRow(row)]))
}

/** The next part, which begins where the last one ended. Null: it does not begin there any more, because somebody else sends the file too. */
export async function addFilePart(tx: AreaTx, { id, from, part, until }: { id: string; from: number; part: FilePart; until: Date }): Promise<FileRow | null> {
  const row = one(await sqlOf(tx)<Row>`
    update files set parts = parts || ${JSON.stringify([[part.name, part.size]])}::text::jsonb, received = received + ${part.size}, state = case when received + ${part.size} = size then 'waiting' else state end, until = ${until}
    where area_id = ${tx.area} and id = ${id} and state = 'coming' and received = ${from} and received + ${part.size} <= size
    returning ${columnsOf(tx)}`)
  return row && fromRow(row)
}

/** The next part of a file that the Runtime gets by itself while it looks at it. Null: it does not begin there any more, or the file is not there any more. */
export async function addPartOfLink(tx: AreaTx, { id, from, part }: { id: string; from: number; part: FilePart }): Promise<FileRow | null> {
  const row = one(await sqlOf(tx)<Row>`
    update files set parts = parts || ${JSON.stringify([[part.name, part.size]])}::text::jsonb, received = received + ${part.size}
    where area_id = ${tx.area} and id = ${id} and state = 'waiting' and received = ${from} and received + ${part.size} <= size
    returning ${columnsOf(tx)}`)
  return row && fromRow(row)
}

/** The file ends with what is here: its sender could not say how large it is. Null: it is over already, or empty. */
export async function endFile(tx: AreaTx, id: string): Promise<FileRow | null> {
  const row = one(await sqlOf(tx)<Row>`update files set size = received, state = 'waiting' where area_id = ${tx.area} and id = ${id} and state = 'coming' and received > 0 returning ${columnsOf(tx)}`)
  return row && fromRow(row)
}

/** Takes the look at a file until `busyUntil`. Null: somebody else has it, or there is nothing to look at. */
export async function takeLook(tx: AreaTx, id: string, now: Date, busyUntil: Date): Promise<FileRow | null> {
  const row = one(await sqlOf(tx)<Row>`
    update files set busy_until = ${busyUntil} where area_id = ${tx.area} and id = ${id} and state = 'waiting' and (busy_until is null or busy_until <= ${now}) returning ${columnsOf(tx)}`)
  return row && fromRow(row)
}

/** False: the look is not ours any more, or the file is not there any more. */
export async function keepLook(tx: AreaTx, id: string, busyUntil: Date): Promise<boolean> {
  return (await sqlOf(tx)`update files set busy_until = ${busyUntil} where area_id = ${tx.area} and id = ${id} and state = 'waiting' returning id`).length > 0
}

/** Nobody could look now. The next one who asks for the file tries it again. */
export async function letGoOfLook(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`update files set busy_until = null where area_id = ${tx.area} and id = ${id} and state = 'waiting'`
}

export type FileFound = { digest: string | null; type: string; hasPassword: boolean; lookedBy: string | null; at: Date } & ({ state: 'ready'; /** The class that it has (GRD-3). Left out: none. */ ofClass?: ClassSaid } | { state: 'refused'; why: FileRefusal; finding: string | null })

/** What the look found. A refused file keeps its row for the sender, and loses its bytes and the key to them. Null: somebody else has ended it. */
export async function endLook(tx: AreaTx, id: string, found: FileFound): Promise<FileRow | null> {
  const [why, finding] = found.state === 'refused' ? [found.why, found.finding] : [null, null]
  const row = one(await sqlOf(tx)<Row>`
    update files set state = ${found.state}, digest = ${found.digest}, type = ${found.type}, has_password = ${found.hasPassword}, looked_by = ${found.lookedBy}, looked_at = ${found.at}, busy_until = null, why = ${why}, finding = ${finding},
      parts = case when ${found.state} = 'refused' then '[]'::jsonb else parts end, data_key = case when ${found.state} = 'refused' then null else data_key end, key_id = case when ${found.state} = 'refused' then null else key_id end
    where area_id = ${tx.area} and id = ${id} and state = 'waiting' returning ${columnsOf(tx)}`)
  if (row && found.state === 'ready' && found.ofClass) await classFile(tx, id, found.ofClass)
  return row && fromRow(row)
}

/** Whichever of the two tables has the file: how much is read on its pages that are pictures. False: it does not say `was` any more, or it is gone. */
export async function setFileReading(tx: AreaTx, { fileId, was, level }: { fileId: string; was: ReadingLevel | null; level: ReadingLevel }): Promise<boolean> {
  const sql = sqlOf(tx)
  const of = await sql`update files set reading = ${level} where area_id = ${tx.area} and id = ${fileId} and state = 'ready' and base_id is null and reading is not distinct from ${was} and ${level} is distinct from ${was} returning id`
  if (of.length > 0) return true
  return (await sql`update question_files set reading = ${level} where area_id = ${tx.area} and id = ${fileId} and state <> 'gone' and reading is not distinct from ${was} and ${level} is distinct from ${was} returning id`).length > 0
}
/** What somebody has said for the file. Null: nobody has. Undefined: there is no such file. */
export async function readingOfFile(tx: AreaTx, fileId: string): Promise<ReadingLevel | null | undefined> {
  return one(await sqlOf(tx)<{ reading: ReadingLevel | null }>`
    select reading from files where area_id = ${tx.area} and id = ${fileId} and state = 'ready' and base_id is null
    union all select reading from question_files where area_id = ${tx.area} and id = ${fileId} and state <> 'gone'`)?.reading
}

/** So many wrong passwords in a row, and nobody tries another one for a while: a program that guesses finds a birthday in a minute. */
export const MOST_WRONG_PASSWORDS = 5
/** One more password is tried. False: too many were wrong since `since`. */
export async function takeLockTry(tx: AreaTx, id: string, { at, since }: { at: Date; since: Date }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update files set lock_tries = case when lock_tried_at > ${since} then lock_tries else 0 end + 1, lock_tried_at = ${at}
    where area_id = ${tx.area} and id = ${id} and state = 'ready' and (lock_tries < ${MOST_WRONG_PASSWORDS} or lock_tried_at <= ${since}) returning id`
  return rows.length > 0
}

/** Keeps the open file beside the one that came. `was`: the digest of the open one of before, when there is one. False: somebody else was faster, or the file is gone. */
export async function keepUnlocked(tx: AreaTx, id: string, was: string | null, { parts, ...open }: UnlockedFile): Promise<boolean> {
  const kept = JSON.stringify({ ...open, parts: parts.map(({ name, size }) => [name, size]) })
  const rows = await sqlOf(tx)`
    update files set unlocked = ${kept}::text::jsonb, lock_tries = 0, lock_tried_at = null
    where area_id = ${tx.area} and id = ${id} and state = 'ready' and has_password and unlocked ->> 'digest' is not distinct from ${was} returning id`
  return rows.length > 0
}
/** It was taken for one that needs a password, and it opens without. */
export async function needsNoPassword(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`update files set has_password = false where area_id = ${tx.area} and id = ${id} and state = 'ready' and unlocked is null`
}

/** From now on the files belong to this run and to its case. False: one of them is not there any more, or another run has begun with it. */
export async function giveFilesToRun(tx: AreaTx, files: readonly FileOfField[], { runId, caseId }: { runId: string; caseId: string }): Promise<boolean> {
  if (files.length === 0) return true
  // by their ids, so that two starts with the same files do not wait for each other
  const inOrder = files.toSorted((one, other) => (one.id < other.id ? -1 : 1))
  const rows = await sqlOf(tx)`
    update files f set run_id = ${runId}, case_id = ${caseId}, field = n.field, reading = n.reading, until = null
    from jsonb_to_recordset(${JSON.stringify(inOrder)}::text::jsonb) as n (id text, field text, reading text)
    where f.area_id = ${tx.area} and f.id = n.id and f.state = 'ready' and f.run_id is null and f.base_id is null returning f.id`
  return rows.length === files.length
}

/** The first file with these bytes, this name and this place that came to the run from this connection. */
export async function findCameFile(tx: AreaTx, { runId, connection, field, name, digest }: { runId: string; connection: string; field: string; name: string; digest: string }): Promise<string | null> {
  const row = one(await sqlOf(tx)<{ id: string }>`
    select id from files where area_id = ${tx.area} and run_id = ${runId} and given_as = 'connection' and given_by = ${connection} and field = ${field} and name = ${name} and digest = ${digest} and state = 'ready'
    order by added_at, id limit 1`)
  return row?.id ?? null
}

export interface MadeFile extends Pick<FileRow, 'id' | 'name' | 'type' | 'size' | 'hasPassword' | 'lookedBy' | 'givenBy' | 'addedAt'> {
  digest: string
  parts: FilePart[]
  dataKey: NonNullable<FileRow['dataKey']>
  runId: string
  caseId: string
  step: string
  requestKey: string
  /** Left out: it is as every other file. */
  opened?: OpenedMark | null
}

/** Adds a file that an agent has made, whose bytes are there. It takes the place of the last one with this name in the same step. The same file again changes nothing. */
export async function addMadeFile(tx: AreaTx, f: MadeFile): Promise<void> {
  if (await insertMade(tx, f)) await sqlOf(tx)`update files set newer = ${f.id} where area_id = ${tx.area} and run_id = ${f.runId} and step = ${f.step} and name = ${f.name} and id <> ${f.id} and newer is null`
}

/** False: it was there before. */
async function insertMade(tx: AreaTx, f: MadeFile, why: FileRefusal | null = null): Promise<boolean> {
  const rows = await sqlOf(tx)`
    insert into files (area_id, id, state, why, name, type, size, received, digest, has_password, parts, data_key, key_id, given_as, given_by, looked_by, looked_at, added_at, run_id, case_id, step, request_key, opened)
    values (${tx.area}, ${f.id}, ${why === null ? 'ready' : 'refused'}, ${why}, ${f.name}, ${f.type}, ${f.size}, ${f.size}, ${f.digest}, ${f.hasPassword}, ${JSON.stringify(f.parts.map(({ name, size }) => [name, size]))}::text::jsonb, ${f.dataKey.ciphertext}, ${f.dataKey.keyId},
      ${f.givenBy.kind}, ${f.givenBy.id}, ${f.lookedBy}, ${f.addedAt}, ${f.addedAt}, ${f.runId}, ${f.caseId}, ${f.step}, ${f.requestKey},
      ${(f.opened ?? null) && JSON.stringify(f.opened)}::text::jsonb)
    on conflict do nothing returning id`
  return rows.length > 0
}

export interface WrittenFile extends MadeFile {
  template: string | null
  madeFrom: string | null
  holds: readonly FileCount[] | null
  /** Of a PDF that stands in for a real one in a try. */
  told: ToldFile | null
  /** Of a picture that a model has made. */
  drawn?: DrawnBy | null
  /** What the bytes say about themselves. Left out: nothing. */
  aiMark?: AiMark | null
}
/** What one case may have of files that the Runtime has written, with all of their versions. */
export interface MostWritten {
  files: number
  bytes: number
}
/** `isNew`: false when the last version of this name already says the same, byte for byte, or when this one is here. */
export type VersionKept = { kind: 'kept'; file: FileRow; isNew: boolean } | { kind: 'too_many' }

/** The last version of a name in a case. */
export async function lastWritten(tx: AreaTx, { caseId, name }: { caseId: string; name: string }): Promise<FileRow | null> {
  const row = one(await sqlOf(tx)<Row>`select ${columnsOf(tx)} from files where area_id = ${tx.area} and case_id = ${caseId} and name = ${name} and version is not null and state <> 'gone' order by version desc limit 1`)
  return row ? fromRow(row) : null
}

/** The pictures that were kept for one call of an agent's tool, in the order in which they came. */
export async function listDrawn(tx: AreaTx, { runId, step, requestKey }: { runId: string; step: string; requestKey: string }): Promise<FileRow[]> {
  return all(await sqlOf(tx)<Row>`
    select ${columnsOf(tx)} from files where area_id = ${tx.area} and run_id = ${runId} and step = ${step} and request_key = ${requestKey} and drawn is not null and state = 'ready' order by length(name), name`).map(fromRow)
}

/** Adds a file that the Runtime has written, whose bytes are there, as the next version of its name in this case. */
export async function addWrittenFile(tx: AreaTx, f: WrittenFile, most: MostWritten): Promise<VersionKept> {
  const sql = sqlOf(tx)
  // steps side by side can write the same name, and all of them count for what a case may have
  await sql`select pg_advisory_xact_lock(hashtextextended(${`versions:${tx.area}:${f.caseId}`}, 0))`
  const known = await getFile(tx, f.id)
  if (known) return { kind: 'kept', file: known, isNew: false }
  const last = await lastWritten(tx, f)
  if (last?.digest === f.digest && last.state === 'ready' && JSON.stringify(last.opened) === JSON.stringify(f.opened ?? null)) return { kind: 'kept', file: last, isNew: false }
  const held = one(await sql<{ files: number; bytes: number }>`
    select count(*)::int as files, coalesce(sum(size), 0)::float8 as bytes from files where area_id = ${tx.area} and case_id = ${f.caseId} and version is not null and state <> 'gone'`)!
  if (held.files >= most.files || held.bytes + f.size > most.bytes) return { kind: 'too_many' }
  await addMadeFile(tx, f)
  await sql`update files set version = ${(last?.version ?? 0) + 1}, template = ${f.template}, made_from = ${f.madeFrom}, told = ${f.told}, holds = ${f.holds && JSON.stringify(f.holds)}::text::jsonb,
    drawn = ${(f.drawn ?? null) && JSON.stringify(f.drawn)}::text::jsonb, ai_words = ${f.aiMark?.share ?? null}, ai_mark = ${f.aiMark?.file ?? null} where area_id = ${tx.area} and id = ${f.id}`
  if (last) await sql`update files set newer = ${f.id} where area_id = ${tx.area} and id = ${last.id}`
  await dropUnfit(tx, f)
  return { kind: 'kept', file: (await getFile(tx, f.id))!, isNew: true }
}

/** Adds what came of a file that was not written, because it does not fit its shape. Its bytes are there. The last one of this step and name goes, and a version that was written before stays the newest one. */
export async function addUnfit(tx: AreaTx, f: MadeFile): Promise<void> {
  if (await insertMade(tx, f, 'does_not_fit')) await dropUnfit(tx, f)
}

/** Somebody has written it once more: what did not fit before goes. */
const dropUnfit = async (tx: AreaTx, { id, runId, step, name }: Pick<MadeFile, 'id' | 'runId' | 'step' | 'name'>): Promise<void> =>
  void (await sqlOf(tx)`
    update files set state = 'gone', name = '[deleted]', digest = null, data_key = null, key_id = null, finding = null
    where area_id = ${tx.area} and run_id = ${runId} and step = ${step} and name = ${name} and id <> ${id} and state = 'refused' and why = 'does_not_fit'`)

/** How many pages a written file has, once somebody has counted them. What it holds beside them stays. */
export async function keepPages(tx: AreaTx, { id, pages }: { id: string; pages: number }): Promise<void> {
  const counted: FileCount[] = [{ what: 'pages', count: pages }]
  await sqlOf(tx)`update files set holds = ${JSON.stringify(counted)}::text::jsonb || coalesce(holds, '[]') where area_id = ${tx.area} and id = ${id} and version is not null and not coalesce(holds, '[]') @> '[{"what": "pages"}]'`
}

/** All versions of a name in a case, the oldest first. */
export async function listWritten(tx: AreaTx, { caseId, name }: { caseId: string; name: string }): Promise<FileRow[]> {
  return all(await sqlOf(tx)<Row>`select ${columnsOf(tx)} from files where area_id = ${tx.area} and case_id = ${caseId} and name = ${name} and version is not null and state <> 'gone' order by version`).map(fromRow)
}

/** The PDFs that were made of this file, the newest first. */
export async function listPrintsOf(tx: AreaTx, id: string): Promise<FileRow[]> {
  return all(await sqlOf(tx)<Row>`select ${columnsOf(tx)} from files where area_id = ${tx.area} and made_from = ${id} and state = 'ready' order by added_at desc, id`).map(fromRow)
}

/** The file in whose place this one is now. */
export async function replacedBy(tx: AreaTx, { id, runId }: { id: string; runId: string }): Promise<string | null> {
  return one(await sqlOf(tx)<{ id: string }>`select id from files where area_id = ${tx.area} and run_id = ${runId} and newer = ${id} order by added_at desc, id limit 1`)?.id ?? null
}

/** How many files the programs of a step have made, without those that a newer one has replaced. */
export async function countMadeFiles(tx: AreaTx, { runId, step }: { runId: string; step: string }): Promise<number> {
  return one(await sqlOf(tx)<{ count: number }>`select count(*)::int as count from files where area_id = ${tx.area} and run_id = ${runId} and step = ${step} and newer is null`)!.count
}

/** What agents have made in these runs and what the Runtime has written there, the oldest first, without those in whose place the same run has put a newer one, and without what does not fit its shape. */
export async function listMadeFiles(tx: AreaTx, runIds: readonly string[]): Promise<FileRow[]> {
  if (runIds.length === 0) return []
  return all(await sqlOf(tx)<Row>`
    select ${columnsOf(tx)} from files where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))) and step is not null and state = 'ready'
      and not exists (select 1 from files n where n.area_id = ${tx.area} and n.id = files.newer and n.run_id = files.run_id)
    order by added_at, id`).map(fromRow)
}

/** Those of these runs that have given an answer in a conversation of this person: the files that an agent has made for it are theirs too. */
export async function runsForTalksOf(tx: AreaTx, { runIds, personId }: { runIds: readonly string[]; personId: string }): Promise<Set<string>> {
  if (runIds.length === 0) return new Set()
  const rows = await sqlOf(tx)<{ id: string }>`
    select t.run_id as id from conversation_turns t join conversations c on c.area_id = t.area_id and c.id = t.conversation_id
    where t.area_id = ${tx.area} and t.run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))) and t.answered is not null and c.person_id = ${personId}`
  return new Set(rows.map(({ id }) => id))
}

/** The number under which a program of an agent was kept with its files. Null: there is no such program, or nothing of it was kept. */
export async function receiptOfProgram(tx: AreaTx, { runId, requestKey }: { runId: string; requestKey: string }): Promise<string | null> {
  return one(await sqlOf(tx)<{ receipt: string }>`select details->>'receipt' as receipt from run_events where area_id = ${tx.area} and run_id = ${runId} and type = 'code.kept' and details->>'requestKey' = ${requestKey} order by number desc limit 1`)?.receipt ?? null
}

/**
 * Where the record says that each of these files was made: in its own run, and in every other one of the case that has written the same once more. The
 * first place in each run. Its own is missing until the record says it.
 */
export async function placesOfMadeFiles(tx: AreaTx, files: ReadonlyArray<{ id: string; caseId: string }>): Promise<Map<string, Array<{ runId: string; number: number }>>> {
  if (files.length === 0) return new Map()
  const rows = await sqlOf(tx)<{ of: string; runId: string; number: number }>`
    select f.id as of, made.run_id as "runId", made.number from (select distinct id, "caseId" from jsonb_to_recordset(${JSON.stringify(files.map(({ id, caseId }) => ({ id, caseId })))}::text::jsonb) f (id text, "caseId" text)) f cross join lateral (
      select e.run_id, min(e.number)::int as number from runs r join run_events e on e.area_id = r.area_id and e.run_id = r.id
      where r.area_id = ${tx.area} and r.case_id = f."caseId" and e.type in ('file.made', 'file.written', 'file.not_written') and e.details->>'file' = f.id group by e.run_id) made
    order by made.run_id`
  return rowsOfEach(rows)
}

/** The files with which the runs of a case began, the oldest first. */
export async function listFilesOfRuns(tx: AreaTx, runIds: readonly string[]): Promise<FileRow[]> {
  return all(await sqlOf(tx)<Row>`
    select ${columnsOf(tx)} from files where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)) and state <> 'gone' order by added_at, id`).map(fromRow)
}

/**
 * What a person who decides something in this run may look at: the files with which it began and those that its agents have made, the oldest first. Of one that another run has started,
 * those of that run which its own input names, so a package can keep a file from an approver. An input so large that it lies in the object store names none.
 * Versions that have a newer one are here too: `filesShown` leaves out those of which nobody asks.
 */
export async function listFilesBehind(tx: AreaTx, runId: string): Promise<FileRow[]> {
  return all(await sqlOf(tx)<Row>`
    with recursive ${runFamily(tx, runId)}
    select ${columnsOf(tx)} from files where area_id = ${tx.area} and run_id in (select id from family) and state = 'ready'
      and (run_id = ${runId} and step is not null or exists (select 1 from runs r where r.area_id = ${tx.area} and r.id = ${runId} and (r.parent_run_id is null or strpos(r.input::text, files.id) > 0)))
    order by added_at, id`).map(fromRow)
}

/** The files with which the runs of a case began and those that their agents and steps have made, the oldest first. `all`: with the versions that have a newer one. */
export async function listGivenFilesOfCase(tx: AreaTx, caseId: string, { all: withAll = false }: { all?: boolean } = {}): Promise<FileRow[]> {
  return all(await sqlOf(tx)<Row>`
    select ${columnsOf(tx)} from files where area_id = ${tx.area} and run_id in (select id from runs where area_id = ${tx.area} and case_id = ${caseId}) and state <> 'gone' and (newer is null or ${withAll} and version is not null) order by added_at, id`).map(fromRow)
}

/** Nobody can use an unused file from now on. False: there is no such file, or a run or a knowledge base has it. */
export async function dropFile(tx: AreaTx, id: string): Promise<boolean> {
  return (await sqlOf(tx)`update files set state = 'gone', name = '[deleted]', digest = null, data_key = null, key_id = null, finding = null where area_id = ${tx.area} and id = ${id} and run_id is null and base_id is null and state <> 'gone' returning id`).length > 0
}

/** The same for those whose time is over. How many. */
export async function dropOldFiles(tx: AreaTx, now: Date): Promise<number> {
  return (await sqlOf(tx)`update files set state = 'gone', name = '[deleted]', digest = null, data_key = null, key_id = null, finding = null where area_id = ${tx.area} and until <= ${now} and run_id is null and base_id is null and state <> 'gone' returning id`).length
}

/** Files whose bytes have to go, after the file `after`. */
export async function listGoneFiles(tx: AreaTx, page: { after?: string; limit?: number } = {}): Promise<string[]> {
  const rows = await sqlOf(tx)<{ id: string }>`select id from files where area_id = ${tx.area} and state = 'gone' and id > ${page.after ?? ''} order by id limit ${pageSize(page.limit, 1000, 200)}`
  return rows.map(({ id }) => id)
}

/** The keys of files that one of these keys has encrypted, in the order of the files. */
export async function takeFileKeys(tx: AreaTx, { keys, limit, after }: { keys: readonly string[]; limit: number; after: string }): Promise<Array<{ id: string; ciphertext: Uint8Array; keyId: string }>> {
  const rows = await sqlOf(tx)<{ id: string; ciphertext: Uint8Array; keyId: string }>`
    select id, data_key as ciphertext, key_id as "keyId" from files where area_id = ${tx.area} and id > ${after} and key_id in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb))
    order by id limit ${limit} for update skip locked`
  return rows.map((row) => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) }))
}

/** In place of the one that `takeFileKeys` gave in this transaction. */
export async function putFileKey(tx: AreaTx, { id, ciphertext, keyId }: { id: string; ciphertext: Uint8Array; keyId: string }): Promise<void> {
  await sqlOf(tx)`update files set data_key = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and id = ${id} and data_key is not null`
}

/** After its bytes have gone. */
export async function forgetFile(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`delete from files where area_id = ${tx.area} and id = ${id} and state = 'gone'`
}
