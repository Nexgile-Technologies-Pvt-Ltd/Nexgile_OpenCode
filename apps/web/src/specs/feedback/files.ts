/**
 * Files of a feedback item, added on its page (SAG-05): who may add one, and the upload of one file.
 *
 * The sender may add files for an hour after sending, people who may triage at any time; the server decides, this only
 * says whether the button shows. The upload goes as an attachment's does (`uploadAttachment`): hashed, sent to storage
 * with a signed `PUT`, completed, then the item is read every second until the server's look at the bytes made the
 * file `ready` or refused it. Every failure is an `AttachmentUploadError`; `fileFailureKey` names its sentence, which
 * for a feedback item says what an item takes.
 */
import {
  ATTACHMENT_LIMITS,
  createIdempotencyKey,
  FEEDBACK_ATTACHMENT_LIMITS,
  FEEDBACK_ATTACHMENT_TYPES,
  type AttachmentRefusal,
  type FeedbackAttachment,
  type FeedbackItem,
  type PlatformClient,
} from '@nexgile/platform-client'
import { hashInWorker } from '../../host/files/hash'
import { photoEndings } from '../../host/files/photos'
import { xhrPut, type UploadFile } from '../../host/files/signed-request'
import { attachmentFailure, attachmentFailureKey, attachmentName, AttachmentUploadError, type AttachmentFailure, type UploadProgressEvent } from '../editor/attachments/upload'
import { isPickTooLarge, pickedToSend, pickedType } from '../editor/attachments/picked'

/** What the file picker offers. */
export const FEEDBACK_FILE_ACCEPT = [...FEEDBACK_ATTACHMENT_TYPES, '.log', '.txt', '.csv', '.md', '.json'].join(',') + photoEndings()

/** Whether this person sent the item in the app (or through their MCP client). */
export function sentByMe(item: Pick<FeedbackItem, 'submitter'>, me: string): boolean {
  const s = item.submitter
  return me !== '' && (s.kind === 'member' || s.kind === 'mcp_client') && s.userId === me
}

/** Whether the page offers **Add files**: its sender within the hour, or someone who may triage. */
export function mayAddFiles(item: Pick<FeedbackItem, 'submitter' | 'createdAt'>, me: string, canTriage: boolean, now: number): boolean {
  if (canTriage) return true
  return sentByMe(item, me) && now - Date.parse(item.createdAt) <= FEEDBACK_ATTACHMENT_LIMITS.submitterWindowHours * 3_600_000
}

/** The type a file is sent as: any other text (a log, a CSV or Markdown file) goes as plain text. */
export function feedbackFileType(file: Pick<UploadFile, 'name' | 'type'>): string {
  const type = pickedType(file)
  return type === 'text/csv' || type === 'text/markdown' ? 'text/plain' : type
}

const REFUSAL_REASONS: Record<AttachmentRefusal, AttachmentFailure> = {
  type_not_allowed: 'typeNotAllowed',
  secret_in_attachment: 'secretFound',
  image_too_large: 'imageTooLarge',
  upload_rejected: 'uploadFailed',
}

/** Why the server refused a file, as the reason of a failed upload. */
export function refusalReason(refusal: AttachmentRefusal | null): AttachmentFailure {
  return refusal ? REFUSAL_REASONS[refusal] : 'typeNotAllowed'
}

/** The i18n key of a failure to add a file to an item. */
export function fileFailureKey(reason: AttachmentFailure): string {
  if (reason === 'typeNotAllowed') return 'specs.feedback.files.typeNotAllowed'
  if (reason === 'noAccess') return 'specs.feedback.files.notAllowed'
  return attachmentFailureKey(reason)
}

export interface FeedbackFileDeps {
  client: Pick<PlatformClient, 'call'>
  /** SHA-256 hex of the file (tests pass their own). */
  hash?: (file: UploadFile) => Promise<string>
  put?: typeof xhrPut
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

/** Uploads `picked` to the item and waits until the server looked at it; the item's files then, or an `AttachmentUploadError`. */
export async function uploadFeedbackFile(
  deps: FeedbackFileDeps,
  target: { orgId: string; itemId: string },
  picked: UploadFile,
  options: { idempotencyKey: string; signal: AbortSignal; onStarted?: (attachmentId: string) => void; onProgress?: (event: UploadProgressEvent) => void },
): Promise<FeedbackAttachment[]> {
  const { signal, onProgress } = options
  let contentType = feedbackFileType(picked)
  // refused here, before any byte is read (the server would answer the same)
  if (!(FEEDBACK_ATTACHMENT_TYPES as readonly string[]).includes(contentType)) throw new AttachmentUploadError('typeNotAllowed')
  if (picked.size === 0) throw new AttachmentUploadError('empty')
  if (isPickTooLarge(picked, FEEDBACK_ATTACHMENT_LIMITS.maxBytes)) throw new AttachmentUploadError('tooLarge')
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const now = deps.now ?? Date.now
  const { orgId, itemId } = target
  try {
    const file = await pickedToSend(picked, FEEDBACK_ATTACHMENT_LIMITS.maxBytes)
    contentType = feedbackFileType(file)
    if (signal.aborted) throw new AttachmentUploadError('cancelled')
    if (file.size > FEEDBACK_ATTACHMENT_LIMITS.maxBytes) throw new AttachmentUploadError('tooLarge')
    const sha256 = await (deps.hash ?? ((f: UploadFile) => hashInWorker(f, { signal })))(file)
    const { attachment, upload } = await deps.client.call(
      'specs.feedback.addAttachment',
      { params: { orgId, itemId }, body: { name: attachmentName(file.name, contentType), contentType, sizeBytes: file.size, sha256 } },
      { idempotencyKey: options.idempotencyKey, signal },
    )
    options.onStarted?.(attachment.id)
    onProgress?.({ phase: 'uploading', percent: 0 })
    await (deps.put ?? xhrPut)(upload.url, upload.headers, file, {
      signal,
      onProgress: (sent, total) => onProgress?.({ phase: 'uploading', percent: total > 0 ? Math.min(100, Math.round((sent / total) * 100)) : 0 }),
    })
    await deps.client.call('specs.feedback.completeAttachment', { params: { orgId, itemId, attachmentId: attachment.id } }, { idempotencyKey: createIdempotencyKey(), signal })
    onProgress?.({ phase: 'checking' })
    const until = now() + ATTACHMENT_LIMITS.pollSeconds * 1000
    for (;;) {
      const { item } = await deps.client.call('specs.feedback.get', { params: { orgId, itemId } }, { signal })
      const seen = item.attachments.find((a) => a.id === attachment.id)
      if (seen?.status === 'refused') throw new AttachmentUploadError(refusalReason(seen.refuseReason), seen.refuseReason ? { code: seen.refuseReason } : {})
      if (seen?.status === 'ready') return item.attachments
      if (now() >= until) throw new AttachmentUploadError('stillChecking', { attachmentId: attachment.id })
      await sleep(1000)
      if (signal.aborted) throw new AttachmentUploadError('cancelled')
    }
  } catch (error) {
    throw attachmentFailure(error, signal)
  }
}
