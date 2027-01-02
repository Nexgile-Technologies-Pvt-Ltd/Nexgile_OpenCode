/**
 * One attachment upload from the browser (SPC-17): the editor's pasted, dropped and inserted images, the comment
 * composer's **Attach** and the work item's **Attachments** section all call `uploadAttachment`.
 *
 * The file is hashed (WEB-14's `hashInWorker`), the create route checks the right, the limits and the quota and answers
 * a signed `PUT` (one `Idempotency-Key` per file, kept for its retries), the bytes go to storage with
 * `XMLHttpRequest` (upload progress), `objects.complete` hands them to PLT-17's verification, and `…/info` is read every
 * second until the server's inspection made the attachment `ready` or refused it, for at most
 * `ATTACHMENT_LIMITS.pollSeconds` (then "Still checking this file"; `waitUntilReady` waits again without sending the
 * file again).
 *
 * Every failure is an `AttachmentUploadError` whose `reason` names the sentence the person reads
 * (`attachmentFailureKey`); a failure worth trying again (storage or the network) says so with `retryable`. Names and
 * URLs are never reported. While a file is on its way the browser asks before the tab goes (`host/files/on-their-way.ts`).
 */
import {
  ATTACHMENT_HTML_TYPE,
  ATTACHMENT_LIMITS,
  attachmentMaxBytes,
  createIdempotencyKey,
  isAttachmentEmbedType,
  isAttachmentImageType,
  isAttachmentVideoType,
  isDocumentAttachmentType,
  isPlatformApiError,
  withoutBidiControls,
  type AttachmentSummary,
  type AttachmentTargetType,
  type PlatformClient,
} from '@nexgile/platform-client'
import { FileGone } from '../../../host/files/file-gone'
import { hashInWorker } from '../../../host/files/hash'
import { sendsFile } from '../../../host/files/on-their-way'
import { PhotoUnreadable } from '../../../host/files/photos'
import { SignedPutError, xhrPut, type UploadFile } from '../../../host/files/signed-request'
import { isPickTooLarge, pickedToSend, pickedType } from './picked'

/** What the person is told: `specs.editor.attachments.<reason>` (`attachmentFailureKey`). */
export type AttachmentFailure =
  | 'quotaExceeded'
  | 'uploadsPaused'
  | 'tooLarge'
  | 'typeNotAllowed'
  | 'empty'
  | 'secretFound'
  | 'imageTooLarge'
  | 'limitReached'
  | 'rateLimited'
  | 'noAccess'
  | 'stillChecking'
  | 'runCompleted'
  | 'uploadFailed'
  | 'fileGone'
  | 'photoUnreadable'
  | 'cancelled'

export class AttachmentUploadError extends Error {
  constructor(
    readonly reason: AttachmentFailure,
    readonly detail: { code?: string; requestId?: string; rule?: string; retryAfterSeconds?: number; attachmentId?: string } = {},
  ) {
    super(`attachment upload failed: ${reason}${detail.code ? ` (${detail.code})` : ''}`)
    this.name = 'AttachmentUploadError'
  }

  /** Storage or the network failed, or the check took too long: the same file may go through on a retry. */
  get retryable(): boolean {
    return this.reason === 'uploadFailed' || this.reason === 'stillChecking' || this.reason === 'rateLimited'
  }
}

const FAILURE_KEYS: Record<AttachmentFailure, string> = {
  quotaExceeded: 'specs.editor.attachments.quotaExceeded',
  uploadsPaused: 'specs.editor.attachments.uploadsPaused',
  tooLarge: 'specs.editor.attachments.tooLarge',
  typeNotAllowed: 'specs.editor.attachments.typeNotAllowed',
  empty: 'specs.editor.attachments.empty',
  secretFound: 'specs.editor.attachments.secretFound',
  imageTooLarge: 'specs.editor.attachments.imageTooLarge',
  limitReached: 'specs.editor.attachments.limitReached',
  rateLimited: 'specs.editor.attachments.rateLimited',
  noAccess: 'specs.editor.attachments.noAccess',
  stillChecking: 'specs.editor.attachments.stillChecking',
  runCompleted: 'specs.editor.attachments.runCompleted',
  uploadFailed: 'specs.editor.attachments.uploadFailed',
  fileGone: 'specs.project.errors.fileGone',
  photoUnreadable: 'specs.project.errors.photoUnreadable',
  cancelled: 'specs.editor.attachments.cancelled',
}

/** The i18n key of a failure. */
export function attachmentFailureKey(reason: AttachmentFailure): string {
  return FAILURE_KEYS[reason]
}

/**
 * The i18n key of a failure to upload `file` into a document (EDT-3): a prototype or a video too large says its own
 * limit (5 MB, 100 MB), and a file a document does not take, or whose bytes are not its type, says what a document
 * takes; anything else as `attachmentFailureKey`.
 */
export function uploadFailureKey(reason: AttachmentFailure, file: Pick<UploadFile, 'name'> & { type?: string }): string {
  const type = pickedType(file)
  if (reason === 'tooLarge' && type === ATTACHMENT_HTML_TYPE) return 'specs.editor.embeds.tooLargeHtml'
  if (reason === 'tooLarge' && isAttachmentVideoType(type)) return 'specs.editor.embeds.tooLargeVideo'
  if (reason === 'typeNotAllowed') return 'specs.editor.embeds.typeNotAllowed'
  return FAILURE_KEYS[reason]
}

/**
 * The i18n key of a failure to add `file` to a test result (TST-4.3): evidence may be a recording of up to 100 MB too,
 * so a refused kind and a video too large say so; anything else as `attachmentFailureKey`.
 */
export function evidenceFailureKey(reason: AttachmentFailure, file: Pick<UploadFile, 'name'>): string {
  if (reason === 'typeNotAllowed') return 'specs.tests.execution.typeNotAllowed'
  if (reason === 'tooLarge' && isAttachmentVideoType(pickedType({ name: file.name }))) return 'specs.editor.embeds.tooLargeVideo'
  return FAILURE_KEYS[reason]
}

/** The reason an error of a step of the upload is shown with. */
export function attachmentFailure(error: unknown, signal?: AbortSignal): AttachmentUploadError {
  if (error instanceof AttachmentUploadError) return error
  if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) return new AttachmentUploadError('cancelled')
  if (error instanceof FileGone) return new AttachmentUploadError('fileGone')
  if (error instanceof PhotoUnreadable) return new AttachmentUploadError('photoUnreadable')
  if (error instanceof SignedPutError) return new AttachmentUploadError('uploadFailed', { code: `storage_${error.status}` })
  if (!isPlatformApiError(error)) return new AttachmentUploadError('uploadFailed')
  const detail = {
    code: error.code,
    ...(error.requestId ? { requestId: error.requestId } : {}),
    ...(error.retryAfterSeconds !== undefined ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
  }
  const details = (error.details ?? {}) as { rule?: unknown; attachmentId?: unknown }
  switch (error.code) {
    case 'quota_exceeded':
      return new AttachmentUploadError('quotaExceeded', detail)
    case 'feature_disabled':
      return new AttachmentUploadError('uploadsPaused', detail)
    case 'payload_too_large':
      return new AttachmentUploadError('tooLarge', detail)
    case 'unsupported_media_type':
    case 'type_not_allowed':
      return new AttachmentUploadError('typeNotAllowed', detail)
    case 'secret_in_attachment':
      return new AttachmentUploadError('secretFound', { ...detail, ...(typeof details.rule === 'string' ? { rule: details.rule } : {}) })
    case 'image_too_large':
      return new AttachmentUploadError('imageTooLarge', detail)
    case 'limit_reached':
      return new AttachmentUploadError('limitReached', detail)
    case 'rate_limited':
      return new AttachmentUploadError('rateLimited', detail)
    case 'run_completed':
      // TST-3.2: evidence of a run that ended meanwhile (its results are locked)
      return new AttachmentUploadError('runCompleted', detail)
    case 'forbidden':
    case 'not_found':
      return new AttachmentUploadError('noAccess', detail)
    default:
      // 0 (no answer), 5xx, `conflict` (`upload_rejected`: the stored copy is not the file), anything else
      return new AttachmentUploadError('uploadFailed', detail)
  }
}

/**
 * A name the create route takes: control characters and line breaks become spaces, the characters that turn a name
 * around (SEC-013) go, at most 200 characters keeping
 * the extension, and `image.<ext>` (from the type) for a pasted image the browser left unnamed.
 */
export function attachmentName(name: string, contentType: string): string {
  let clean = withoutBidiControls(name).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim()
  if (!clean) clean = `${isAttachmentImageType(contentType) ? 'image' : 'file'}.${EXTENSIONS[contentType] ?? 'bin'}`
  if (clean.length <= ATTACHMENT_LIMITS.nameChars) return clean
  const ext = /\.[A-Za-z0-9]{1,10}$/.exec(clean)?.[0] ?? ''
  // an emoji stays whole or goes
  return `${clean.slice(0, ATTACHMENT_LIMITS.nameChars - ext.length).replace(/[\uD800-\uDBFF]$/, '')}${ext}`
}

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/csv': 'csv',
  'application/json': 'json',
  'text/html': 'html',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
}

export interface UploadTarget {
  orgId: string
  projectId: string
  targetType: AttachmentTargetType
  targetId: string
}

export interface UploadProgressEvent {
  phase: 'hashing' | 'uploading' | 'checking'
  /** 0 to 100 while uploading. */
  percent?: number
}

export interface AttachmentUploadDeps {
  client: Pick<PlatformClient, 'call'>
  /** SHA-256 hex of the file (tests pass their own). */
  hash?: (file: UploadFile) => Promise<string>
  put?: typeof xhrPut
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

export interface UploadOptions {
  signal?: AbortSignal
  onProgress?: (event: UploadProgressEvent) => void
  /** Kept for the retries of one file, so a retried create answers the same attachment. */
  idempotencyKey?: string
  /** The platform knows of it, by this id: from now on it can be deleted there. */
  onStarted?: (attachmentId: string) => void
  /** EDT-3's **Replace**: only a prototype or a video is taken. */
  embedOnly?: boolean
}

const POLL_MS = 1000

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'))
      },
      { once: true },
    )
  })

/**
 * Uploads `picked` to `target` and waits until it is ready; the ready attachment, or an `AttachmentUploadError`. A photo goes as the server takes it,
 * and without the place where it was taken (`host/files/photos.ts`).
 */
export async function uploadAttachment(deps: AttachmentUploadDeps, target: UploadTarget, picked: UploadFile, options: UploadOptions = {}): Promise<AttachmentSummary> {
  const { signal, onProgress } = options
  let contentType = pickedType(picked)
  // refused here, before any byte is read (the server would answer the same)
  if (options.embedOnly && !isAttachmentEmbedType(contentType)) throw new AttachmentUploadError('typeNotAllowed')
  // a document takes prototypes and videos, an execution's evidence videos (TST-3.2), a screen of a program without source
  // pictures and videos only (DBR-10), any other target neither
  const refused =
    target.targetType === 'document'
      ? !isDocumentAttachmentType(contentType)
      : target.targetType === 'test_execution'
        ? contentType === ATTACHMENT_HTML_TYPE
        : target.targetType === 'program_screen'
          ? !isAttachmentImageType(contentType) && !isAttachmentVideoType(contentType)
          : isAttachmentEmbedType(contentType)
  if (refused) throw new AttachmentUploadError('typeNotAllowed')
  if (isPickTooLarge(picked)) throw new AttachmentUploadError('tooLarge')
  if (picked.size === 0) throw new AttachmentUploadError('empty')
  const sleep = deps.sleep ?? ((ms: number) => defaultSleep(ms, signal))
  const now = deps.now ?? Date.now
  let attachmentId: string | undefined
  const over = sendsFile()
  try {
    onProgress?.({ phase: 'hashing' })
    const file = await pickedToSend(picked)
    contentType = pickedType(file)
    if (signal?.aborted) throw new AttachmentUploadError('cancelled')
    if (file.size > attachmentMaxBytes(contentType)) throw new AttachmentUploadError('tooLarge')
    const sha256 = await (deps.hash ?? ((f: UploadFile) => hashInWorker(f, signal ? { signal } : {})))(file)
    const created = await deps.client.call(
      'specs.attachments.create',
      {
        params: { orgId: target.orgId, projectId: target.projectId },
        body: { targetType: target.targetType, targetId: target.targetId, name: attachmentName(file.name, contentType), contentType, sizeBytes: file.size, sha256 },
      },
      { idempotencyKey: options.idempotencyKey ?? createIdempotencyKey(), ...(signal ? { signal } : {}) },
    )
    attachmentId = created.attachment.id
    options.onStarted?.(attachmentId)
    onProgress?.({ phase: 'uploading', percent: 0 })
    await (deps.put ?? xhrPut)(created.upload.url, created.upload.headers, file, {
      ...(signal ? { signal } : {}),
      onProgress: (sent, total) => onProgress?.({ phase: 'uploading', percent: total > 0 ? Math.min(100, Math.round((sent / total) * 100)) : 0 }),
    })
    await deps.client.call('objects.complete', { params: { orgId: target.orgId, objectId: created.objectId } }, { idempotencyKey: createIdempotencyKey(), ...(signal ? { signal } : {}) })
    return await pollUntilReady(deps, target.orgId, attachmentId, { sleep, now, ...(signal ? { signal } : {}), ...(onProgress ? { onProgress } : {}) })
  } catch (error) {
    const failure = attachmentFailure(error, signal)
    if (attachmentId && !failure.detail.attachmentId) failure.detail.attachmentId = attachmentId
    throw failure
  } finally {
    over()
  }
}

async function pollUntilReady(
  deps: AttachmentUploadDeps,
  orgId: string,
  attachmentId: string,
  opts: { sleep: (ms: number) => Promise<void>; now: () => number; signal?: AbortSignal; onProgress?: (event: UploadProgressEvent) => void },
): Promise<AttachmentSummary> {
  opts.onProgress?.({ phase: 'checking' })
  const until = opts.now() + ATTACHMENT_LIMITS.pollSeconds * 1000
  for (;;) {
    const info = await deps.client.call('specs.attachments.info', { params: { orgId, attachmentId } }, opts.signal ? { signal: opts.signal } : {})
    if (info.status === 'ready') return info
    if (opts.now() >= until) throw new AttachmentUploadError('stillChecking', { attachmentId })
    await opts.sleep(POLL_MS)
  }
}

/**
 * Waits again for an upload that was still being checked ("Still checking this file", then Retry): `…/info` every
 * second for at most `ATTACHMENT_LIMITS.pollSeconds`, without sending the file again.
 */
export async function waitUntilReady(deps: AttachmentUploadDeps, orgId: string, attachmentId: string, options: Pick<UploadOptions, 'signal' | 'onProgress'> = {}): Promise<AttachmentSummary> {
  const { signal, onProgress } = options
  try {
    return await pollUntilReady(deps, orgId, attachmentId, {
      sleep: deps.sleep ?? ((ms: number) => defaultSleep(ms, signal)),
      now: deps.now ?? Date.now,
      ...(signal ? { signal } : {}),
      ...(onProgress ? { onProgress } : {}),
    })
  } catch (error) {
    const failure = attachmentFailure(error, signal)
    if (!failure.detail.attachmentId) failure.detail.attachmentId = attachmentId
    throw failure
  }
}
