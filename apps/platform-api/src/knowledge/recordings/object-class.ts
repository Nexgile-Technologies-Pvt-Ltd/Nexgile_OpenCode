/**
 * PLT-17's `knowledge_recording` object class (DRD-14): a recorded meeting, from its upload until its transcript takes its
 * place, and after that where the organisation keeps recordings. A class of its own, so that nothing else that takes
 * knowledge files (a source's push, a sync, an email's attachments, a chat) takes a recording. Whether it may be uploaded
 * now is the upload route's to say (`uploads.ts`).
 *
 * Nobody reads a recording that is not written down: nothing could look for personal data in it yet. After that, whoever may
 * read the transcript may also hear the recording, and only while they may read the transcript.
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_RECORDING_CONTENT_TYPES } from '@nexgile/platform-client/schemas/knowledge-recordings'
import type { RequestContext } from '../../http/context.ts'
import type { ObjectClassSpec, ObjectRow } from '../../modules/storage/classes.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../config.ts'
import { knowledgeObjectReady, knowledgeObjectRejected, mayReadFileOf } from '../object-class.ts'
import { versionIsOpen } from '../personal-data/store.ts'

/** The object of the recording that is kept beside the transcript `version`, when people may read that. */
export async function keptRecording(tx: OrgTx, fileId: string, version: number): Promise<string | null> {
  const [row] = await tx.named('knowledge.recordings.object')<{ objectId: string; state: string | null; version: number; currentVersion: number; fileStatus: string; contentType: string }>`
    select r.object_id as "objectId", v.personal_data as state, v.version, v.content_type as "contentType", f.current_version as "currentVersion", f.status as "fileStatus"
    from knowledge_recordings r join knowledge_versions v on v.file_id = r.file_id and v.version = r.version and v.org_id = r.org_id
      join knowledge_files f on f.id = r.file_id and f.org_id = r.org_id and f.status <> 'deleted'
    where r.file_id = ${fileId} and r.version = ${version} and r.org_id = ${tx.orgId} and r.object_id is not null and r.finished_at is not null`
  return row && versionIsOpen(tx.orgId, row) ? row.objectId : null
}

export async function canReadRecordingObject(ctx: Pick<RequestContext, 'principal' | 'org'>, object: ObjectRow): Promise<boolean> {
  const at = await mayReadFileOf(ctx, object)
  if (!at) return false
  const [row] = await at.tx.named('knowledge.recordings.version_of')<{ version: number }>`select version from knowledge_recordings where object_id = ${object.id} and org_id = ${at.tx.orgId}`
  return row !== undefined && (await keptRecording(at.tx, at.fileId, row.version)) === object.id
}

export const KNOWLEDGE_RECORDING_OBJECT_CLASS: ObjectClassSpec = {
  bucket: 'objects',
  owner: 'DRD-14',
  maxBytes: DEFAULT_KNOWLEDGE_CONFIG.recordingMaxBytes,
  contentTypes: KNOWLEDGE_RECORDING_CONTENT_TYPES,
  uploadedBy: 'browser',
  retentionDays: null,
  countsTowardQuota: true,
  canRead: canReadRecordingObject,
  onReady: knowledgeObjectReady,
  onRejected: knowledgeObjectRejected,
}
