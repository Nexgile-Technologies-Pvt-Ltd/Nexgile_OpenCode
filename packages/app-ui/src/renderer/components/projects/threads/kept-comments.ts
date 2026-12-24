/**
 * The comments of a thread's review that wait for **Send all comments** (THR-11). They stay with their thread while the
 * review is closed (Esc, Back to its chat, another thread) and are forgotten when the window reloads.
 */
import type { ReviewComment } from '@nexgile/shared/threads/review'

export interface KeptComment {
  id: string
  comment: ReviewComment
  /** Why it could not go yet. */
  error?: string
}

const ofThreads = new Map<string, readonly KeptComment[]>()
const keyOf = (workspaceId: string, projectSlug: string, threadId: string) => JSON.stringify([workspaceId, projectSlug, threadId])

export function keptComments(workspaceId: string, projectSlug: string, threadId: string): KeptComment[] {
  return [...(ofThreads.get(keyOf(workspaceId, projectSlug, threadId)) ?? [])]
}

export function keepComments(workspaceId: string, projectSlug: string, threadId: string, comments: readonly KeptComment[]): void {
  const key = keyOf(workspaceId, projectSlug, threadId)
  if (comments.length > 0) ofThreads.set(key, comments)
  else ofThreads.delete(key)
}
