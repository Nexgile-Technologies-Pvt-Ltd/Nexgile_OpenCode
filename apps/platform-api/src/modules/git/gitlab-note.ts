/** PRQ-3: a comment on a merge request of GitLab that asks something of us, for platform-api and for the relay. Pure. */
import { askedOf, objectOf, type AskingComment } from './ref-updates.ts'

export const GITLAB_NOTE_EVENT = 'Note Hook'

/** The comment of a merge request that asks something of us; null for any other event (https://docs.gitlab.com/user/project/integrations/webhook_events/#comment-on-a-merge-request). */
export function askingNoteOf(event: string, payload: unknown): (AskingComment & { mergeRequest: number }) | null {
  const [note, mr] = [objectOf(objectOf(payload)?.object_attributes), objectOf(objectOf(payload)?.merge_request)]
  if (event !== GITLAB_NOTE_EVENT || note?.noteable_type !== 'MergeRequest') return null
  const asks = askedOf(note.note)
  const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0
  return asks && isNumber(note.id) && isNumber(mr?.iid) ? { id: note.id, mergeRequest: mr.iid, asks, ...(note.action === 'update' ? { edited: true as const } : {}) } : null
}
