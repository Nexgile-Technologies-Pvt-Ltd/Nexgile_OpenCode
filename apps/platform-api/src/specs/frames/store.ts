/**
 * DSI-5 (#1099): the files in Figma that projects chose, the frames of them that sources name, and what each frame held
 * (`figma_files`, `figma_frames`, `figma_frame_versions`, `requirement_source_frames`; migration 0256).
 *
 * - **A frame gets a new version only when it shows something else** than its newest one (`frameDifferences`). The newest
 *   one stays as it was read, so many small steps add up to a difference.
 * - **Each source is compared with the version it rests on**, not with the one before. A frame that was changed back is
 *   the same again, and one that is back in the file is no longer gone.
 * - **Kept** are the newest version and those that a source rests on, also one that was taken away: an older version of
 *   the document lists it.
 *
 * Locks, always in this order: the frame's row, the source's row.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import { figmaPlaceOf, figmaUrlOf, FIGMA_LIMITS, REQUIREMENT_SOURCE_LIMITS, type FigmaFile, type FigmaFileState, type FrameDifference, type FrameSourceState, type FrameVersion, type RequirementSourceFrame } from '@nexgile/platform-client'
import { frameDifferences, sizeOf, type FrameContent } from './content.ts'
import { nameOrder } from '../../text-search/name-order.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!UUID.test(id)) throw new TypeError('figma_frames: not an id')
  return `{${ids.join(',')}}`
}

/** Figma is asked once a day whether a file changed; its webhook, where there is one, says so sooner. */
export const ASK_EVERY_MS = 24 * 3_600_000
const iso = (at: Date | null) => at?.toISOString() ?? null
const cutChars = (text: string, max: number) => Array.from(text).slice(0, max).join('')

// ── files ────────────────────────────────────────────────────────────────────

export interface FileRow {
  id: string
  projectId: string
  connectionId: string | null
  connectionName: string | null
  connectionState: string | null
  key: string
  name: string
  fileVersion: string | null
  askedAt: Date | null
  dueAt: Date | null
  waitUntil: Date | null
  failures: number
  problem: string | null
  /** Figma's webhook of this file, made for this project or another one of the organisation. */
  hears: boolean
  removedAt: Date | null
  createdAt: Date
  /** Frames that sources name. */
  frames: number
}

/** A source of a frame that still counts, for a statement with `figma_frames` as `f`. */
const isNamed = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`exists (
  select 1 from requirement_source_frames n join requirement_sources r on r.id = n.source_id and r.org_id = n.org_id join spec_documents d on d.id = r.document_id and d.org_id = r.org_id
  where n.org_id = f.org_id and n.frame_id = f.id and r.removed_at is null and d.deleted_at is null)`

const FILE_COLUMNS = (tx: OrgTx) => tx.fragment`
  m.id, m.project_id as "projectId", m.connection_id as "connectionId", c.name as "connectionName", c.state as "connectionState", m.file_key as key, m.name, m.file_version as "fileVersion",
  m.asked_at as "askedAt", m.due_at as "dueAt", m.wait_until as "waitUntil", m.failures, m.problem,
  exists (select 1 from figma_files h where h.org_id = m.org_id and h.file_key = m.file_key and h.hook_id is not null) as hears, m.removed_at as "removedAt", m.created_at as "createdAt",
  (select count(*)::int from figma_frames f where f.org_id = m.org_id and f.file_id = m.id and ${isNamed(tx)}) as frames`

/** The files of a project; those that were taken off it are left out. */
export async function filesOfProject(tx: OrgTx, projectId: string): Promise<FileRow[]> {
  return tx.named('specs.figma.files')<FileRow>`
    select ${FILE_COLUMNS(tx)} from figma_files m left join knowledge_connections c on c.id = m.connection_id and c.org_id = m.org_id
    where m.org_id = ${tx.orgId} and m.project_id = ${projectId} and m.removed_at is null order by ${nameOrder(tx, tx.fragment`m.name`)}, m.id`
}

/** One file of a project, by its id or its key in Figma; one that was taken off the project only with `removed`. */
export async function findFile(tx: OrgTx, projectId: string, by: { id: string } | { key: string }, opts: { removed?: boolean; lock?: boolean } = {}): Promise<FileRow | null> {
  const [id, key] = 'id' in by ? [by.id, null] : [null, by.key]
  if (opts.lock) await tx.named('specs.figma.file_lock')`select 1 from figma_files where org_id = ${tx.orgId} and project_id = ${projectId} and (id = ${id}::uuid or file_key = ${key}::text) for update`
  const [row] = await tx.named('specs.figma.file')<FileRow>`
    select ${FILE_COLUMNS(tx)} from figma_files m left join knowledge_connections c on c.id = m.connection_id and c.org_id = m.org_id
    where m.org_id = ${tx.orgId} and m.project_id = ${projectId} and (m.id = ${id}::uuid or m.file_key = ${key}::text) and (${opts.removed ?? false} or m.removed_at is null)`
  return row ?? null
}

type StateFacts = Pick<FileRow, 'connectionId' | 'connectionState' | 'waitUntil' | 'problem'>
export function fileStateOf(row: StateFacts, now: Date): FigmaFileState {
  if (!row.connectionId) return 'disconnected'
  if (row.connectionState === 'paused') return 'paused'
  if (row.waitUntil && row.waitUntil > now) return 'waiting'
  if (row.problem === 'file_closed') return 'closed'
  return row.problem && row.problem !== 'too_many_requests' ? 'failing' : 'followed'
}

export function fileJson(row: FileRow, now: Date): FigmaFile {
  const state = fileStateOf(row, now)
  return {
    id: row.id,
    name: row.name,
    url: figmaUrlOf({ key: row.key, node: null }),
    connection: row.connectionId ? { id: row.connectionId, name: row.connectionName ?? '' } : null,
    state,
    problem: row.connectionId ? row.problem : null,
    waitUntil: state === 'waiting' ? iso(row.waitUntil) : null,
    askedAt: iso(row.askedAt),
    nextAskAt: state === 'paused' || state === 'disconnected' ? null : state === 'waiting' ? iso(row.waitUntil) : iso(row.dueAt),
    hears: row.connectionId !== null && row.hears,
    frames: row.frames,
    createdAt: row.createdAt.toISOString(),
  }
}

export async function readyOnlyOf(tx: OrgTx, projectId: string): Promise<boolean> {
  const [row] = await tx.named('specs.figma.ready_only')<{ readyOnly: boolean }>`select figma_ready_only as "readyOnly" from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  return row?.readyOnly ?? false
}

/** Whether this frame is the only one of its file that was read: then the file is as read as the frame, which saves one of Figma's few calls. */
export async function isFirstReading(tx: OrgTx, fileId: string, frameId: string, facts: { name: string; version: string }, askedAt: Date): Promise<boolean> {
  const rows = await tx.named('specs.figma.first_reading')`
    update figma_files m set name = ${facts.name}, file_version = ${facts.version}, asked_at = ${askedAt}, updated_at = ${askedAt}
    where m.org_id = ${tx.orgId} and m.id = ${fileId} and not exists (select 1 from figma_frames f where f.org_id = m.org_id and f.file_id = m.id and f.id <> ${frameId} and f.version > 0) returning m.id`
  return rows.length > 0
}

/** Has the file asked for at the next run, when a source names a frame of it. */
export async function askSoon(tx: OrgTx, fileIds: readonly string[], now: Date): Promise<void> {
  if (fileIds.length === 0) return
  await tx.named('specs.figma.ask_soon')`
    update figma_files m set due_at = ${now}, updated_at = ${now} where m.org_id = ${tx.orgId} and m.id = any(${uuidArray(fileIds)}::uuid[]) and m.removed_at is null and m.connection_id is not null
      and exists (select 1 from figma_frames f where f.org_id = m.org_id and f.file_id = m.id and ${isNamed(tx)})`
}

/** The same for the files of the frames that these sources name: they count again, and nobody followed them while they did not. */
export async function askForSources(tx: OrgTx, sourceIds: readonly string[], now: Date): Promise<void> {
  const files = await tx.named('specs.figma.files_of_sources')<{ id: string }>`
    select distinct f.file_id as id from requirement_source_frames s join figma_frames f on f.id = s.frame_id and f.org_id = s.org_id where s.org_id = ${tx.orgId} and s.source_id = any(${uuidArray(sourceIds)}::uuid[])`
  await askSoon(tx, files.map((f) => f.id), now)
}

/**
 * Files that nobody asks for, since no source named a frame of them for a while, and one does again: its document was brought back, whichever way.
 * Of every organisation; answers how many.
 */
export async function askAgain(tx: Tx, now: Date): Promise<number> {
  const rows = await tx.named('specs.figma.ask_again')`
    update figma_files m set due_at = ${now}, updated_at = ${now} where m.due_at is null and m.removed_at is null and m.connection_id is not null
      and exists (select 1 from figma_frames f where f.org_id = m.org_id and f.file_id = m.id and ${isNamed(tx)}) returning 1`
  return rows.length
}

// ── frames ───────────────────────────────────────────────────────────────────

export interface FrameRow {
  id: string
  projectId: string
  fileId: string
  node: string
  name: string
  state: 'waiting' | 'here' | 'gone'
  version: number
  ready: boolean | null
}

const FRAME_COLUMNS = (tx: OrgTx) => tx.fragment`f.id, f.project_id as "projectId", f.file_id as "fileId", f.node_id as node, f.name, f.state, f.version, f.ready`

export async function findFrame(tx: OrgTx, fileId: string, node: string): Promise<FrameRow | null> {
  const [row] = await tx.named('specs.figma.frame')<FrameRow>`select ${FRAME_COLUMNS(tx)} from figma_frames f where f.org_id = ${tx.orgId} and f.file_id = ${fileId} and f.node_id = ${node}`
  return row ?? null
}

/** The row of a frame that somebody names, made when there is none; null when the file has as many as it may have. */
export async function frameToName(tx: OrgTx, file: Pick<FileRow, 'id' | 'projectId'>, node: string, now: Date): Promise<FrameRow | null> {
  const there = await findFrame(tx, file.id, node)
  if (there) return there
  // one at a time in a file, so that the limit holds
  await tx.named('specs.figma.frame_lock')`select 1 from figma_files where org_id = ${tx.orgId} and id = ${file.id} for no key update`
  const [count] = await tx.named('specs.figma.frame_count')<{ n: number }>`select count(*)::int as n from figma_frames f where f.org_id = ${tx.orgId} and f.file_id = ${file.id} and ${isNamed(tx)}`
  if ((count?.n ?? 0) >= FIGMA_LIMITS.framesPerFile) return null
  await tx.named('specs.figma.frame_new')`
    insert into figma_frames (id, org_id, project_id, file_id, node_id, name, created_at) values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${file.projectId}, ${file.id}, ${node}, 'Frame', ${now})
    on conflict (org_id, file_id, node_id) do nothing`
  return findFrame(tx, file.id, node)
}

/** The frames of these files that sources name: they are what Figma is asked for. */
export async function namedFrames(tx: OrgTx, fileIds: readonly string[]): Promise<FrameRow[]> {
  if (fileIds.length === 0) return []
  return tx.named('specs.figma.named_frames')<FrameRow>`
    select ${FRAME_COLUMNS(tx)} from figma_frames f where f.org_id = ${tx.orgId} and f.file_id = any(${uuidArray(fileIds)}::uuid[]) and ${isNamed(tx)} order by f.id`
}

async function contentsOf(tx: OrgTx, frameId: string, versions: readonly number[]): Promise<Map<number, FrameContent>> {
  if (versions.length === 0) return new Map()
  const rows = await tx.named('specs.figma.contents')<{ version: number; content: FrameContent }>`
    select version, content from figma_frame_versions where org_id = ${tx.orgId} and frame_id = ${frameId} and version = any(${`{${[...new Set(versions)].join(',')}}`}::int[])`
  return new Map(rows.map((r) => [r.version, r.content]))
}

interface SourceState {
  id: string
  seen: number | null
  state: 'same' | 'changed' | 'gone'
  now: number | null
}

/** What a reading came to for the sources that name the frame. */
export interface Followed {
  /** Of the frame: another version than before, or the first one. */
  isNew: boolean
  changed: number
  gone: number
  /** Changed or gone before, and as it was again. */
  same: number
}

/**
 * The file of a frame, locked before the frame. Who names a frame changes the file as well, and who reads the frames of a file ends with the file: the other way
 * round, two sources that are named in one step and a reading wait for each other.
 */
async function holdFileOf(tx: OrgTx, frameId: string): Promise<void> {
  await tx.named('specs.figma.file_of_frame')`
    select 1 from figma_files where org_id = ${tx.orgId} and id = (select file_id from figma_frames where org_id = ${tx.orgId} and id = ${frameId}) for no key update`
}

/**
 * Stores what a frame shows, and what became of each source that names it. `now`: when Figma was asked; what was asked
 * before the last reading that is stored says nothing new.
 */
export async function storeFrame(tx: OrgTx, frameId: string, read: { content: FrameContent; ready: boolean } | 'gone', now: Date): Promise<Followed> {
  const out: Followed = { isNew: false, changed: 0, gone: 0, same: 0 }
  await holdFileOf(tx, frameId)
  const [frame] = await tx.named('specs.figma.frame_to_store')<{ state: FrameRow['state']; version: number; readAt: Date | null }>`select state, version, read_at as "readAt" from figma_frames where org_id = ${tx.orgId} and id = ${frameId} for update`
  if (!frame || (frame.readAt && frame.readAt > now)) return out
  const sources = await tx.named('specs.figma.frame_sources')<SourceState>`
    select source_id as id, seen_version as seen, state, now_version as now from requirement_source_frames where org_id = ${tx.orgId} and frame_id = ${frameId} order by source_id for update`

  if (read === 'gone') {
    await tx.named('specs.figma.frame_gone')`update figma_frames set state = 'gone', read_at = ${now} where org_id = ${tx.orgId} and id = ${frameId}`
    await noPictureComes(tx, frameId, null)
    const gone = sources.filter((s) => s.state !== 'gone').map((s) => s.id)
    out.gone = gone.length
    if (gone.length > 0) {
      await tx.named('specs.figma.sources_gone')`
        update requirement_source_frames set state = 'gone', now_version = null, differences = null, difference_count = 0, changed_at = ${now}, told_at = null
        where org_id = ${tx.orgId} and source_id = any(${uuidArray(gone)}::uuid[])`
    }
    return out
  }

  const newest = frame.version > 0 ? (await contentsOf(tx, frameId, [frame.version])).get(frame.version) : undefined
  let { version } = frame
  if (!newest || frameDifferences(newest, read.content).length > 0) {
    version += 1
    out.isNew = true
    const { width, height } = sizeOf(read.content)
    await tx.named('specs.figma.version_new')`
      insert into figma_frame_versions (frame_id, version, org_id, content, width, height, read_at) values (${frameId}, ${version}, ${tx.orgId}, ${JSON.stringify(read.content)}::text::jsonb, ${width}, ${height}, ${now})`
    await noPictureComes(tx, frameId, version)
  } else if (frame.state !== 'here') {
    // it is there again, or still, as it was: a picture that did not come before can be made now
    await tx.named('specs.figma.picture_again')`
      update figma_frame_versions set picture = 'waiting' where org_id = ${tx.orgId} and frame_id = ${frameId} and version = ${version} and picture = 'none'`
  }
  await tx.named('specs.figma.frame_here')`
    update figma_frames set state = 'here', version = ${version}, name = ${read.content.name}, ready = ${read.ready}, read_at = ${now} where org_id = ${tx.orgId} and id = ${frameId}`

  // a source rests on what the frame showed when it was named first, or when somebody confirmed it
  const first = sources.filter((s) => s.seen === null).map((s) => s.id)
  if (first.length > 0) await settle(tx, first, version)
  const others = sources.filter((s) => s.seen !== null && !(s.state === 'same' && s.seen === version) && !(s.state === 'changed' && s.now === version))
  const before = await contentsOf(tx, frameId, others.map((s) => s.seen!))
  for (const [seen, group] of Map.groupBy(others, (s) => s.seen!)) {
    const was = before.get(seen)
    const differences = seen === version ? [] : was ? frameDifferences(was, read.content) : []
    if (differences.length === 0) {
      const back = group.filter((s) => s.state !== 'same').map((s) => s.id)
      out.same += back.length
      if (back.length > 0) await settle(tx, back, seen)
      continue
    }
    out.changed += group.length
    await tx.named('specs.figma.sources_changed')`
      update requirement_source_frames set state = 'changed', now_version = ${version}, differences = ${JSON.stringify(differences.slice(0, FIGMA_LIMITS.differences))}::text::jsonb, difference_count = ${differences.length}, changed_at = ${now}, told_at = null
      where org_id = ${tx.orgId} and source_id = any(${uuidArray(group.map((s) => s.id))}::uuid[])`
  }
  if (out.isNew) await dropOldVersions(tx, frameId)
  return out
}

/** These sources rest on this version from now on, and nothing is open with them. */
async function settle(tx: OrgTx, sourceIds: readonly string[], version: number): Promise<void> {
  await tx.named('specs.figma.sources_settle')`
    update requirement_source_frames set seen_version = ${version}, state = 'same', now_version = null, differences = null, difference_count = 0, changed_at = null, told_at = null
    where org_id = ${tx.orgId} and source_id = any(${uuidArray(sourceIds)}::uuid[])`
}

/** A version that is not the newest and that no source rests on is not kept; its picture goes with the next sweep. */
async function dropOldVersions(tx: OrgTx, frameId: string): Promise<void> {
  await tx.named('specs.figma.versions_drop')`
    delete from figma_frame_versions v using figma_frames f where v.org_id = ${tx.orgId} and v.frame_id = ${frameId} and f.id = v.frame_id and f.org_id = v.org_id and v.version <> f.version
      and not exists (select 1 from requirement_source_frames s where s.org_id = v.org_id and s.frame_id = v.frame_id and v.version in (s.seen_version, s.now_version))`
}

/** Figma draws a frame as it is now: a version that another one follows, or whose frame was deleted, gets no picture any more. */
async function noPictureComes(tx: OrgTx, frameId: string, newest: number | null): Promise<void> {
  await tx.named('specs.figma.picture_too_late')`
    update figma_frame_versions set picture = 'none' where org_id = ${tx.orgId} and frame_id = ${frameId} and version is distinct from ${newest}::integer and picture = 'waiting'`
}

/**
 * The file moved on, and only the frames `read` were looked at, since sources name no other, or did not when the reading began. What the others show is not known
 * any more: they wait, so that one that is named again is read, although the file is the same by then.
 */
export async function readLater(tx: OrgTx, fileId: string, read: readonly string[], askedAt: Date): Promise<void> {
  await tx.named('specs.figma.frames_unread')`
    update figma_frames set state = 'waiting' where org_id = ${tx.orgId} and file_id = ${fileId} and id <> all(${uuidArray(read)}::uuid[]) and state <> 'waiting' and read_at < ${askedAt}`
}

/** The newest versions of these frames whose pictures were not made yet. */
export async function picturesToMake(tx: OrgTx, frameIds: readonly string[]): Promise<Array<{ frameId: string; node: string; version: number; width: number; height: number }>> {
  if (frameIds.length === 0) return []
  return tx.named('specs.figma.pictures_to_make')`
    select f.id as "frameId", f.node_id as node, v.version, v.width, v.height from figma_frames f join figma_frame_versions v on v.frame_id = f.id and v.org_id = f.org_id and v.version = f.version
    where f.org_id = ${tx.orgId} and f.id = any(${uuidArray(frameIds)}::uuid[]) and f.state = 'here' and v.picture = 'waiting' order by f.id`
}

/** Keeps the picture of a version, or notes that there is none; false when the version is gone meanwhile. */
export async function storePicture(tx: OrgTx, frameId: string, version: number, pictureId: string | null): Promise<boolean> {
  const rows = await tx.named('specs.figma.picture_store')`
    update figma_frame_versions set picture = ${pictureId ? 'here' : 'none'}, picture_id = ${pictureId} where org_id = ${tx.orgId} and frame_id = ${frameId} and version = ${version} and picture = 'waiting' returning 1`
  return rows.length > 0
}

/** The stored picture of a version of a frame of the project. */
export async function pictureOf(tx: OrgTx, projectId: string, frameId: string, version: number): Promise<string | null> {
  const [row] = await tx.named('specs.figma.picture')<{ id: string | null }>`
    select v.picture_id as id from figma_frame_versions v join figma_frames f on f.id = v.frame_id and f.org_id = v.org_id
    where v.org_id = ${tx.orgId} and v.frame_id = ${frameId} and v.version = ${version} and f.project_id = ${projectId} and v.picture = 'here'`
  return row?.id ?? null
}

// ── the sources that name a frame ────────────────────────────────────────────

/** What the row of a new source of the kind `frame` stores beside its place: what the frame shows now is what it rests on. */
export async function insertSourceFrame(tx: OrgTx, sourceId: string, projectId: string, frameId: string, now: Date): Promise<void> {
  await holdFileOf(tx, frameId)
  const [frame] = await tx.named('specs.figma.frame_to_rest_on')<{ state: FrameRow['state']; version: number; fileId: string; drawn: boolean }>`
    select f.state, f.version, f.file_id as "fileId", coalesce((select v.picture <> 'waiting' from figma_frame_versions v where v.org_id = f.org_id and v.frame_id = f.id and v.version = f.version), false) as drawn
    from figma_frames f where f.org_id = ${tx.orgId} and f.id = ${frameId} for share`
  if (!frame) throw new Error('figma_frames: the frame of a new source is gone')
  const isGone = frame.state === 'gone'
  await tx.named('specs.figma.source_new')`
    insert into requirement_source_frames (source_id, org_id, project_id, frame_id, seen_version, state, changed_at)
    values (${sourceId}, ${tx.orgId}, ${projectId}, ${frameId}, ${frame.version > 0 && frame.state !== 'waiting' ? frame.version : null}, ${isGone ? 'gone' : 'same'}, ${isGone ? now : null})`
  // it was not read yet, or not since the file moved on, or its picture is missing: now; otherwise with the next question
  const due = frame.state === 'here' && frame.drawn ? new Date(now.getTime() + ASK_EVERY_MS) : now
  await tx.named('specs.figma.file_due')`
    update figma_files set due_at = least(due_at, ${due}), updated_at = ${now} where org_id = ${tx.orgId} and id = ${frame.fileId} and connection_id is not null and removed_at is null`
}

/** The row of the frame at an address, when its file is one of the project's. */
export async function frameAt(tx: OrgTx, projectId: string, url: string, now: Date): Promise<string | null> {
  const place = figmaPlaceOf(url)
  const file = place?.node ? await findFile(tx, projectId, { key: place.key }) : null
  return file ? ((await frameToName(tx, file, place!.node!, now))?.id ?? null) : null
}

/** A file was chosen: sources that name a frame of it by the address only (imported ones, and those whose copy was deleted) get it. */
export async function adoptSources(tx: OrgTx, file: Pick<FileRow, 'id' | 'projectId' | 'key'>, now: Date): Promise<number> {
  const sources = await tx.named('specs.figma.sources_without')<{ id: string; url: string }>`
    select r.id, r.url from requirement_sources r where r.org_id = ${tx.orgId} and r.project_id = ${file.projectId} and r.kind = 'frame' and r.removed_at is null
      and starts_with(r.url, ${`${figmaUrlOf({ key: file.key, node: null })}?`}) and not exists (select 1 from requirement_source_frames s where s.org_id = r.org_id and s.source_id = r.id) order by r.id`
  let adopted = 0
  for (const { id, url } of sources) {
    const node = figmaPlaceOf(url)?.node
    const frame = node ? await frameToName(tx, file, node, now) : null
    if (!frame) continue
    await tx.named('specs.figma.source_adopt')`update requirement_sources set ref_id = ${frame.id} where org_id = ${tx.orgId} and id = ${id}`
    await insertSourceFrame(tx, id, file.projectId, frame.id, now)
    adopted++
  }
  return adopted
}

interface SourceFrameRow {
  sourceId: string
  frameId: string
  node: string
  frameName: string
  frameState: FrameRow['state']
  ready: boolean | null
  key: string
  fileName: string
  connectionId: string | null
  connectionState: string | null
  waitUntil: Date | null
  problem: string | null
  state: 'same' | 'changed' | 'gone'
  changedAt: Date | null
  differences: FrameDifference[] | null
  differenceCount: number
  seen: VersionRow | null
  now: VersionRow | null
}
interface VersionRow {
  version: number
  readAt: string
  width: number
  height: number
  picture: FrameVersion['picture']
}

const versionJson = (v: VersionRow | null): FrameVersion | null => v && { version: v.version, readAt: new Date(v.readAt).toISOString(), width: v.width, height: v.height, picture: v.picture }

export interface ShownFrame {
  /** Of the file and of the frame, as they are called now. */
  name: string
  url: string
  frame: RequirementSourceFrame
}

/** The frames that these sources name. With `shown` false (the kill switch) no change is said. A picture that nobody fetches any more is not awaited. */
export async function framesOf(tx: OrgTx, sourceIds: readonly string[], shown: boolean, now: Date): Promise<Map<string, ShownFrame>> {
  if (sourceIds.length === 0) return new Map()
  const rows = await tx.named('specs.figma.of_sources')<SourceFrameRow>`
    select s.source_id as "sourceId", f.id as "frameId", f.node_id as node, f.name as "frameName", f.state as "frameState", f.ready, m.file_key as key, m.name as "fileName", m.connection_id as "connectionId", c.state as "connectionState",
      m.wait_until as "waitUntil", m.problem, s.state, s.changed_at as "changedAt", s.differences, s.difference_count as "differenceCount",
      case when a.version is null then null else jsonb_build_object('version', a.version, 'readAt', a.read_at, 'width', a.width, 'height', a.height, 'picture', case when a.picture_id is null and (a.picture = 'here' or m.connection_id is null) then 'none' else a.picture end) end as seen,
      case when b.version is null then null else jsonb_build_object('version', b.version, 'readAt', b.read_at, 'width', b.width, 'height', b.height, 'picture', case when b.picture_id is null and (b.picture = 'here' or m.connection_id is null) then 'none' else b.picture end) end as now
    from requirement_source_frames s join figma_frames f on f.id = s.frame_id and f.org_id = s.org_id join figma_files m on m.id = f.file_id and m.org_id = f.org_id
      left join knowledge_connections c on c.id = m.connection_id and c.org_id = m.org_id
      left join figma_frame_versions a on a.org_id = s.org_id and a.frame_id = s.frame_id and a.version = s.seen_version
      left join figma_frame_versions b on b.org_id = s.org_id and b.frame_id = s.frame_id and b.version = s.now_version
    where s.org_id = ${tx.orgId} and s.source_id = any(${uuidArray(sourceIds)}::uuid[])`
  return new Map(
    rows.map((r): [string, ShownFrame] => {
      const isOpen = shown && r.state !== 'same'
      const state: FrameSourceState = isOpen ? r.state : r.seen ? 'same' : 'waiting'
      const fileState = fileStateOf(r, now)
      return [
        r.sourceId,
        {
          name: frameLabel(r.fileName, r.seen || r.frameState === 'here' ? r.frameName : null),
          url: figmaUrlOf({ key: r.key, node: r.node }),
          frame: {
            frameId: r.frameId,
            fileName: r.fileName,
            fileState,
            state,
            ready: r.ready,
            seen: versionJson(r.seen),
            now: state === 'changed' ? versionJson(r.now) : null,
            changedAt: isOpen ? iso(r.changedAt) : null,
            differences: state === 'changed' ? (r.differences ?? []) : [],
            differenceCount: state === 'changed' ? r.differenceCount : 0,
            waitUntil: fileState === 'waiting' ? iso(r.waitUntil) : null,
          },
        },
      ]
    }),
  )
}

/** `Checkout / Pay`: how a source calls its frame. */
export const frameLabel = (fileName: string, frameName: string | null): string => cutChars(frameName ? `${fileName} / ${frameName}` : fileName, REQUIREMENT_SOURCE_LIMITS.labelChars)

/** The frame of a source, before the source itself: whoever stores what a frame shows now has the frame and then asks for the sources that name it. */
export async function lockFrameOf(tx: OrgTx, sourceId: string): Promise<string | null> {
  const [of] = await tx.named('specs.figma.source_frame')<{ frameId: string }>`select frame_id as "frameId" from requirement_source_frames where org_id = ${tx.orgId} and source_id = ${sourceId}`
  if (of) await tx.named('specs.figma.confirm_lock')`select 1 from figma_frames where org_id = ${tx.orgId} and id = ${of.frameId} for no key update`
  return of?.frameId ?? null
}

/**
 * "Still right": what the frame shows now takes the place of what the source rested on. `again`: it changed since the
 * person looked; `as_it_was`: there is nothing to say, or somebody said it already; `gone`: it shows nothing any more.
 */
export async function takeFrameOfNow(tx: OrgTx, sourceId: string, changedAt: Date): Promise<'taken' | 'again' | 'as_it_was' | 'gone'> {
  const frameId = await lockFrameOf(tx, sourceId)
  if (!frameId) return 'as_it_was'
  const [row] = await tx.named('specs.figma.confirm')<{ state: 'same' | 'changed' | 'gone'; now: number | null; changedAt: Date | null }>`
    select state, now_version as now, changed_at as "changedAt" from requirement_source_frames where org_id = ${tx.orgId} and source_id = ${sourceId} for update`
  if (!row || row.state === 'same') return 'as_it_was'
  if (row.changedAt!.getTime() !== changedAt.getTime()) return 'again'
  if (row.now === null) return 'gone'
  await settle(tx, [sourceId], row.now)
  await dropOldVersions(tx, frameId)
  return 'taken'
}
