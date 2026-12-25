/**
 * What the upload of a recorded meeting asks before anything is stored (DRD-14): that recordings are on for the
 * organisation, that somebody can write them down here, that the person says everyone in the recording agreed, and that
 * not too many wait already. While recordings are off, their types are refused as any unknown type is.
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeUploadBody } from '@nexgile/platform-client'
import { isKnowledgeRecordingType, KNOWLEDGE_RECORDINGS_WAITING_MAX } from '@nexgile/platform-client/schemas/knowledge-recordings'
import { ApiError } from '../../http/errors.ts'
import { KNOWLEDGE_CONTENT_TYPES } from '../limits.ts'
import { waitingRecordings } from './store.ts'

export interface RecordingUploads {
  /** The switch `specs.knowledge_recordings` for the organisation. */
  enabled(orgId: string): boolean
  /** Whether recordings can be written down here at all: the speech models are there. */
  isReady(): Promise<boolean>
}

type UploadFile = KnowledgeUploadBody['files'][number]

export const mediaTypeOf = (file: Pick<UploadFile, 'contentType'>) => file.contentType.split(';')[0]!.trim().toLowerCase()

/** Throws when a file of the upload is a recording that cannot be taken. `file` is the position of the first one, so that whoever uploads can send the others. */
export async function checkRecordings(recordings: RecordingUploads | undefined, orgId: string, files: readonly UploadFile[]): Promise<void> {
  const mine = files.filter((f) => isKnowledgeRecordingType(mediaTypeOf(f)))
  if (mine.length === 0) return
  const file = files.indexOf(mine[0]!)
  if (!recordings?.enabled(orgId)) throw new ApiError('unsupported_media_type', undefined, { details: { accepted: [...KNOWLEDGE_CONTENT_TYPES], file } })
  if (!(await recordings.isReady())) throw new ApiError('unsupported_media_type', 'Recordings cannot be written down here at the moment.', { details: { reason: 'cannot_write_down_here', file } })
  const unsaid = mine.find((f) => f.recordingAgreed !== true)
  if (unsaid) throw new ApiError('recording_not_agreed', undefined, { details: { name: unsaid.name } })
}

/** Throws when `adds` more recordings would be too many that wait. The caller holds the lock of the organisation's knowledge. */
export async function checkWaiting(tx: OrgTx, adds: number, onLimit?: (limit: string) => void): Promise<void> {
  if (adds === 0 || (await waitingRecordings(tx)) + adds <= KNOWLEDGE_RECORDINGS_WAITING_MAX) return
  onLimit?.('knowledge_recordings_waiting')
  throw new ApiError('limit_reached', `At most ${KNOWLEDGE_RECORDINGS_WAITING_MAX} recordings may wait to be written down.`, {
    details: { limit: 'knowledge_recordings_waiting', max: KNOWLEDGE_RECORDINGS_WAITING_MAX },
  })
}
