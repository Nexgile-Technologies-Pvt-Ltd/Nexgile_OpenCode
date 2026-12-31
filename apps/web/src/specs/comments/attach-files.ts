/**
 * Attaching files to a comment that was just posted (SPC-17): each file is uploaded with `uploadAttachment` to the
 * comment, one after the other (so they keep the order they were picked in and the comment's limit of 5 counts them
 * in that order). Returns the ready attachments and the files that did not go through, each with its reason.
 */
import type { AttachmentSummary, SpecCommentThread } from '@nexgile/platform-client'
import type { UploadFile } from '../../host/files/signed-request'
import { attachmentFailure, uploadAttachment, type AttachmentUploadDeps, type AttachmentUploadError } from '../editor/attachments/upload'

export interface CommentFilesResult {
  ready: AttachmentSummary[]
  failed: Array<{ file: UploadFile; error: AttachmentUploadError }>
}

export async function attachFilesToComment(
  deps: AttachmentUploadDeps,
  target: { orgId: string; projectId: string; commentId: string },
  files: readonly UploadFile[],
  upload: typeof uploadAttachment = uploadAttachment,
): Promise<CommentFilesResult> {
  const result: CommentFilesResult = { ready: [], failed: [] }
  for (const file of files) {
    try {
      result.ready.push(await upload(deps, { orgId: target.orgId, projectId: target.projectId, targetType: 'comment', targetId: target.commentId }, file))
    } catch (error) {
      result.failed.push({ file, error: attachmentFailure(error) })
    }
  }
  return result
}

/** The thread with `ready` added to the attachments of its comment `commentId`. */
export function withAttachments(thread: SpecCommentThread, commentId: string, ready: readonly AttachmentSummary[]): SpecCommentThread {
  if (ready.length === 0) return thread
  return {
    ...thread,
    comments: thread.comments.map((c) => {
      if (c.id !== commentId) return c
      const known = new Set((c.attachments ?? []).map((a) => a.id))
      return { ...c, attachments: [...(c.attachments ?? []), ...ready.filter((a) => !known.has(a.id))] }
    }),
  }
}

/** The reply this person just posted: their last comment of the thread the reply route answered. */
export function ownLastComment(thread: SpecCommentThread, userId: string): string | null {
  for (let i = thread.comments.length - 1; i >= 0; i -= 1) {
    const c = thread.comments[i]!
    if (c.authorUserId === userId && c.deletedAt === null) return c.id
  }
  return null
}
