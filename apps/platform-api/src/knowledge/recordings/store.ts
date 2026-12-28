/**
 * What the database keeps of recordings (DRD-14): who said that everyone agreed, how far one is written down, and where the
 * recording itself is after its transcript took its place. All in the caller's transaction, which has locked the file where
 * it changes one; an object that goes is deleted there and purged by the caller after the commit.
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeFileRecording } from '@nexgile/platform-client/schemas/knowledge-recordings'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import type { VersionRef } from '../page-store.ts'
import type { HeardLine, Stretch } from './write-down.ts'

export interface RecordingRow {
  version: number
  contentType: string
  sizeBytes: number
  agreedBy: string | null
  agreedAt: Date
  seconds: number | null
  doneSeconds: number
  finishedAt: Date | null
  objectId: string | null
  deletedAt: Date | null
}

/** Somebody said that everyone in the recording agreed; the row is written with the version. */
export async function insertRecording(tx: OrgTx, at: VersionRef, r: { contentType: string; sizeBytes: number; agreedBy: string }): Promise<void> {
  await tx.named('knowledge.recordings.insert')`
    insert into knowledge_recordings (org_id, file_id, version, content_type, size_bytes, agreed_by)
    values (${tx.orgId}, ${at.fileId}, ${at.version}, ${r.contentType}, ${r.sizeBytes}, ${r.agreedBy})`
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  r.version, r.content_type as "contentType", r.size_bytes::float8 as "sizeBytes", r.agreed_by as "agreedBy", r.agreed_at as "agreedAt", r.seconds,
  r.done_seconds as "doneSeconds", r.finished_at as "finishedAt", r.object_id as "objectId", r.deleted_at as "deletedAt"`

export async function recordingOf(tx: OrgTx, at: VersionRef): Promise<RecordingRow | null> {
  const [row] = await tx.named('knowledge.recordings.get')<RecordingRow>`
    select ${COLUMNS(tx)} from knowledge_recordings r where r.file_id = ${at.fileId} and r.version = ${at.version} and r.org_id = ${tx.orgId}`
  return row ?? null
}

/** Whether the text of the version was written down from a recording: people and agents are told so (the note `transcribed`). */
export async function isTranscribed(tx: OrgTx, at: VersionRef): Promise<boolean> {
  const rows = await tx.named('knowledge.recordings.is_transcribed')`
    select 1 from knowledge_recordings where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId} and finished_at is not null`
  return rows.length > 0
}

/** Recordings of the organisation that wait to be written down. The caller holds the organisation's lock. */
export async function waitingRecordings(tx: OrgTx): Promise<number> {
  const [row] = await tx.openPrivateAreas(() => tx.readFilesAs('platform', () => tx.named('knowledge.recordings.count_waiting')<{ n: number }>`
    select count(*)::int as n from knowledge_recordings r join knowledge_files f on f.id = r.file_id and f.org_id = r.org_id and f.current_version = r.version
    where r.org_id = ${tx.orgId} and r.finished_at is null and r.deleted_at is null and f.status in ('uploading', 'processing')`))
  return row?.n ?? 0
}

export async function partsOf(tx: OrgTx, at: VersionRef): Promise<{ toSeconds: number; lines: HeardLine[] }[]> {
  return tx.named('knowledge.recordings.parts')<{ toSeconds: number; lines: HeardLine[] }>`
    select to_seconds as "toSeconds", lines from knowledge_recording_parts where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId} order by part`
}

/** Keeps a stretch; false when another run got there first. The caller holds the file's lock. */
export async function savePart(tx: OrgTx, at: VersionRef, stretch: Stretch): Promise<boolean> {
  const next = await tx.named('knowledge.recordings.progress')`
    update knowledge_recordings set seconds = ${stretch.seconds}, done_seconds = ${stretch.to}
    where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId} and done_seconds = ${stretch.from} and finished_at is null returning version`
  if (next.length === 0) return false
  await tx.named('knowledge.recordings.part')`
    insert into knowledge_recording_parts (org_id, file_id, version, part, from_seconds, to_seconds, lines)
    select ${tx.orgId}, ${at.fileId}, ${at.version}, coalesce(max(part), 0) + 1, ${stretch.from}, ${stretch.to}, (${{ lines: stretch.lines }}::jsonb) -> 'lines'
    from knowledge_recording_parts where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId}`
  return true
}

/** The parts of a recording that failed go: a further try starts at the beginning. */
export async function forgetRecordingParts(tx: OrgTx, at: VersionRef): Promise<void> {
  await tx.named('knowledge.recordings.forget_parts')`
    delete from knowledge_recording_parts where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId}`
  await tx.named('knowledge.recordings.start_over')`
    update knowledge_recordings set done_seconds = 0 where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId} and finished_at is null`
}

/** The transcript took the recording's place. `keptObject`: where the recording is from now on, or null when it was deleted. */
export async function finishRecording(tx: OrgTx, at: VersionRef, keptObject: string | null): Promise<void> {
  await tx.named('knowledge.recordings.delete_parts')`
    delete from knowledge_recording_parts where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId}`
  await tx.named('knowledge.recordings.finish')`
    update knowledge_recordings set finished_at = now(), done_seconds = coalesce(seconds, done_seconds), object_id = ${keptObject}::uuid,
      deleted_at = case when ${keptObject === null} then now() end
    where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId}`
}

/** A person named the speakers, which made the version `to`: the recording goes with the text that people read. */
export async function moveRecording(tx: OrgTx, fileId: string, from: number, to: number): Promise<void> {
  await tx.named('knowledge.recordings.move')`
    update knowledge_recordings set version = ${to} where file_id = ${fileId} and version = ${from} and org_id = ${tx.orgId}`
}

/**
 * Deletes the recordings that are kept of a file, or of one of its versions, and answers their objects, which the caller
 * purges. A recording says out loud what its transcript says, so it goes whenever that does: with the file, with a version
 * that is removed, and when values of the text are hidden or refused.
 */
export async function releaseRecordings(tx: OrgTx, objects: Pick<ObjectsService, 'delete'>, fileId: string, version?: number): Promise<string[]> {
  const of = version === undefined ? tx.fragment`` : tx.fragment`and version = ${version}`
  const rows = await tx.named('knowledge.recordings.kept')<{ objectId: string }>`
    select object_id as "objectId" from knowledge_recordings where file_id = ${fileId} and org_id = ${tx.orgId} and object_id is not null ${of} for update`
  if (rows.length === 0) return []
  await tx.named('knowledge.recordings.release')`
    update knowledge_recordings set object_id = null, deleted_at = now() where file_id = ${fileId} and org_id = ${tx.orgId} and object_id is not null ${of}`
  for (const { objectId } of rows) await objects.delete(tx, tx.orgId, objectId)
  return rows.map((r) => r.objectId)
}

/** Nobody wrote the recording down: the version loses its bytes, which are deleted. Answers its object, or null when it had none. */
export async function deleteWaiting(tx: OrgTx, objects: Pick<ObjectsService, 'delete'>, at: VersionRef): Promise<string | null> {
  const [row] = await tx.named('knowledge.recordings.waiting_object')<{ objectId: string | null }>`
    select v.object_id as "objectId" from knowledge_versions v join knowledge_recordings r on r.file_id = v.file_id and r.version = v.version and r.org_id = v.org_id
    where v.file_id = ${at.fileId} and v.version = ${at.version} and v.org_id = ${tx.orgId} and r.finished_at is null and r.deleted_at is null for update`
  if (!row) return null
  await tx.named('knowledge.recordings.deleted')`update knowledge_recordings set deleted_at = now() where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId}`
  await tx.named('knowledge.recordings.delete_parts')`delete from knowledge_recording_parts where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId}`
  if (!row.objectId) return null
  // the version's row would go with its object
  await tx.named('knowledge.recordings.forget_object')`update knowledge_versions set object_id = null where file_id = ${at.fileId} and version = ${at.version} and org_id = ${tx.orgId}`
  await objects.delete(tx, tx.orgId, row.objectId)
  return row.objectId
}

/** Whether the organisation keeps a recording after its transcript was made (`settings.specs.keepRecordings`); no until an owner or admin says so. */
export async function keepsRecordings(tx: OrgTx): Promise<boolean> {
  const [row] = await tx.named('knowledge.keep_recordings')<{ enabled: unknown }>`
    select settings->'specs'->'keepRecordings' as enabled from organizations where id = ${tx.orgId} and deleted_at is null`
  return row?.enabled === true
}

/** What `recordingJson` needs, as one column of a query of the files `f`. */
export const RECORDING_COLUMN = (tx: OrgTx) => tx.fragment`
  (select jsonb_build_object('seconds', r.seconds, 'doneSeconds', r.done_seconds, 'isWritten', r.finished_at is not null, 'isKept', r.deleted_at is null and (r.object_id is not null or r.finished_at is null),
      'agreedBy', r.agreed_by, 'agreedAt', r.agreed_at)
    from knowledge_recordings r where r.org_id = f.org_id and r.file_id = f.id and r.version = f.current_version) as recording`

export interface RecordingColumn {
  recording: { seconds: number | null; doneSeconds: number; isWritten: boolean; isKept: boolean; agreedBy: string | null; agreedAt: string } | null
}

export function recordingJson({ recording: r }: RecordingColumn): KnowledgeFileRecording | null {
  if (!r) return null
  return { state: r.isWritten ? 'written' : 'waiting', seconds: r.seconds, doneSeconds: r.doneSeconds, isKept: r.isKept, agreedBy: r.agreedBy, agreedAt: new Date(r.agreedAt).toISOString() }
}
