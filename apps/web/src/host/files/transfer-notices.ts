/**
 * The notices of large transfers (WEB-14 step 6).
 *
 * - An upload's notice: the file's name, its phase (hashing, uploading, checking, importing) with a
 *   percentage, **Pause** (SHW-8) and **Cancel** until the runner starts writing it. A failure replaces
 *   the notice in place with the reason: out of space, too large, switched off. While a notice with
 *   Retry is up the pick waits for the person: Retry goes on where the file was, closing the notice
 *   leaves it out.
 * - A download's notice: "Preparing…" while the runner copies the file to storage, then the
 *   browser's own download takes over; a failure says why, with Retry.
 *
 * Failures note a breadcrumb `file_transfer_failed` with `area: 'files'`, the direction, the phase,
 * the code and the size rounded to 1 MB, never the file's name.
 */
import { i18n } from '@nexgile/shared/i18n'
import { WORKSPACE_DOWNLOAD_MAX_BYTES, WORKSPACE_FOLDER_MAX_FILES } from '@nexgile/platform-client'
import { formatAttachmentBytes } from '@nexgile/shared/protocol'
import { binarySize } from '@/lib/binary-size'
import { formatList, formatNumber } from '../../format'
import type { WebPage } from '../methods/types'
import { largeFileFailure, LargeFileError, type LargeFiles, type UploadProgress, type UploadWait } from './large-files'
import { fileNameOf } from './open-file'
import { sizeMb, type FileBreadcrumb } from './read-limits'
import { PauseGate } from './send-file'
import type { UploadFile } from './signed-request'

/** Failures the person can try again from the notice. */
const RETRYABLE = new Set<LargeFileError['reason']>(['busy', 'storage_unavailable', 'stopped', 'failed'])

export interface UploadNoticeDeps {
  page: Pick<WebPage, 'toast' | 'dismissToast'>
  breadcrumb(crumb: FileBreadcrumb): void
  /** Ids for the notices (a test passes its own) */
  newId?: () => string
}

let lastId = 0
const nextId = () => `upload-${Date.now().toString(36)}-${(lastId += 1)}`

/** The words of a phase. */
export function uploadPhaseText(progress: UploadProgress): string {
  const percent = Math.max(0, Math.min(100, Math.round(progress.percent ?? 0)))
  if (progress.phase === 'hashing') return i18n.t('web.files.upload.hashing', { percent })
  if (progress.phase === 'uploading') return i18n.t('web.files.upload.uploading', { percent })
  if (progress.phase === 'checking') return i18n.t('web.files.upload.checking')
  return i18n.t('web.files.upload.importing')
}

/** What the person reads for a failure. */
export function uploadFailureText(failure: LargeFileError, name: string): string {
  switch (failure.reason) {
    case 'too_large':
      return i18n.t('web.files.upload.tooLarge', { name, limit: binarySize(failure.detail.limit ?? 0) })
    case 'busy':
      return typeof failure.detail.retryAfterSeconds === 'number' && failure.detail.retryAfterSeconds > 0
        ? i18n.t('web.files.upload.busy', { name, count: Math.ceil(failure.detail.retryAfterSeconds) })
        : i18n.t('web.files.upload.busySoon', { name })
    case 'storage_unavailable':
      return i18n.t('web.files.upload.storageUnavailable', { name })
    case 'disabled':
      return i18n.t('web.flags.disabled')
    case 'out_of_space':
      return i18n.t('web.files.upload.outOfSpace', { name })
    case 'rejected':
      return i18n.t('web.files.upload.rejected', { name })
    case 'stopped':
      return i18n.t('web.files.upload.stopped', { name })
    case 'cancelled':
      return i18n.t('web.files.upload.cancelled', { name })
    case 'forbidden':
      return i18n.t('web.files.upload.forbidden', { name })
    case 'folder_gone':
      return i18n.t('web.files.upload.folderGone', { name })
    case 'folder_closed':
      return i18n.t('web.files.upload.folderClosed', { name })
    case 'bad_name':
      return i18n.t('web.files.upload.badName', { name })
    default:
      return failure.detail.code === 'file_gone' ? i18n.t('web.files.upload.fileGone', { name }) : i18n.t('web.files.upload.failed', { name })
  }
}

/** The reference support follows a failure by: the platform's request id, else the transfer's id. */
export function uploadReference(failure: LargeFileError): string | undefined {
  const id = failure.detail.requestId ?? failure.detail.transferId
  return id ? i18n.t('web.files.upload.reference', { id }) : undefined
}

/**
 * Uploads one large file with its notice. Resolves with the file's path on the runner, or null
 * when it was not added (the notice says why); never rejects.
 */
export async function uploadWithNotice(file: UploadFile, large: Pick<LargeFiles, 'uploadLarge'>, deps: UploadNoticeDeps): Promise<string | null> {
  const { page } = deps
  const newId = deps.newId ?? nextId
  for (;;) {
    // Each attempt has its own notice: one being closed is never brought back by the next
    const id = newId()
    const controller = new AbortController()
    const gate = new PauseGate()
    let now: UploadProgress = { phase: 'hashing', percent: 0 }
    let waits: UploadWait | null = null
    let ours = false
    let hidden = false
    let shown = ''
    const show = (progress: UploadProgress) => {
      now = progress
      const text = gate.paused ? i18n.t('web.files.upload.paused', { percent: Math.round(progress.percent ?? 0) })
        : waits ? i18n.t(waits === 'line' ? 'web.files.upload.lineGone' : 'web.files.upload.waits') : uploadPhaseText(progress)
      const cancellable = progress.phase !== 'importing'
      const key = `${text}|${cancellable}`
      if (hidden || key === shown) return
      shown = key
      page.toast({
        id,
        message: file.name,
        description: text,
        sticky: true,
        ...(cancellable ? {
          action: {
            label: i18n.t(gate.paused ? 'web.files.upload.goOn' : 'web.files.upload.pause'),
            keepOpen: true,
            onClick: () => {
              if (gate.paused) gate.goOn()
              else gate.pause()
              show(now)
            },
          },
          secondaryAction: { label: i18n.t('web.files.upload.cancel'), onClick: () => controller.abort() },
        } : {}),
        // Closed by the person: the upload goes on, and its result still shows
        onDismiss: () => {
          if (!ours) hidden = true
        },
      })
    }
    let failure: LargeFileError
    try {
      const { path } = await large.uploadLarge(file, {
        signal: controller.signal,
        gate,
        onProgress: show,
        onWait: (why) => {
          waits = why
          show(now)
        },
      })
      ours = true
      page.dismissToast(id)
      return path
    } catch (error) {
      ours = true
      failure = largeFileFailure(error, 'uploading', controller.signal)
    }
    if (failure.reason === 'cancelled') {
      // Cancel's click is closing the progress notice: the answer is a notice of its own
      page.dismissToast(id)
      page.toast({ message: uploadFailureText(failure, file.name) })
      return null
    }
    deps.breadcrumb({
      message: 'file_transfer_failed',
      data: { area: 'files', direction: 'upload', phase: failure.detail.phase ?? 'unknown', code: failure.code, sizeMb: sizeMb(file.size) },
    })
    const notice = { id, kind: 'error' as const, message: uploadFailureText(failure, file.name), description: uploadReference(failure), sticky: true }
    if (!RETRYABLE.has(failure.reason)) {
      page.toast(notice)
      return null
    }
    const choice = await new Promise<'retry' | 'close'>(resolve => {
      page.toast({ ...notice, action: { label: i18n.t('web.files.retry'), onClick: () => resolve('retry') }, onDismiss: () => resolve('close') })
    })
    if (choice === 'close') return null
  }
}

/** What a download's failure says. */
export function downloadFailureText(failure: LargeFileError, name: string): string {
  switch (failure.reason) {
    case 'too_large':
      if (failure.detail.code === 'too_many_files') return i18n.t('web.files.folder.tooMany', { max: formatNumber(WORKSPACE_FOLDER_MAX_FILES) })
      if (failure.detail.code === 'folder_too_large') return i18n.t('web.files.folder.tooLarge', { limit: binarySize(WORKSPACE_DOWNLOAD_MAX_BYTES) })
      return i18n.t('web.files.tooLargeToDownload', { limit: formatAttachmentBytes(failure.detail.limit ?? WORKSPACE_DOWNLOAD_MAX_BYTES) })
    case 'busy':
      return typeof failure.detail.retryAfterSeconds === 'number' && failure.detail.retryAfterSeconds > 0
        ? i18n.t('web.files.download.busy', { name, count: Math.ceil(failure.detail.retryAfterSeconds) })
        : i18n.t('web.files.download.busySoon', { name })
    case 'storage_unavailable':
      return i18n.t('web.files.download.storageUnavailable', { name })
    case 'disabled':
      return i18n.t('web.flags.disabled')
    default:
      return i18n.t('web.files.downloadFailed', { name })
  }
}

/**
 * Downloads a file over one message's limit through storage, with its notice; never rejects. A file
 * over `WORKSPACE_DOWNLOAD_MAX_BYTES` is refused before the runner is asked.
 */
export async function downloadWithNotice(path: string, size: number, large: Pick<LargeFiles, 'downloadLarge'>, deps: UploadNoticeDeps): Promise<void> {
  const { page } = deps
  const name = fileNameOf(path)
  if (size > WORKSPACE_DOWNLOAD_MAX_BYTES) {
    page.toast({ kind: 'error', message: i18n.t('web.files.tooLargeToDownload', { limit: formatAttachmentBytes(WORKSPACE_DOWNLOAD_MAX_BYTES) }), description: `${path} (${formatAttachmentBytes(size)})` })
    return
  }
  await whileItIsMade(name, deps, { sizeMb: sizeMb(size) }, () => large.downloadLarge(path), () => downloadWithNotice(path, size, large, deps))
}

/**
 * Downloads a folder as one .zip file, with its notice; never rejects. What is not in the file (`.git`, `node_modules`, links) is said when it is there.
 */
export async function downloadFolderWithNotice(path: string, large: Pick<LargeFiles, 'downloadFolder'>, deps: UploadNoticeDeps): Promise<void> {
  const name = `${fileNameOf(path)}.zip`
  await whileItIsMade(name, deps, { folder: true }, async () => {
    const { left } = await large.downloadFolder(path)
    if (left.length > 0) deps.page.toast({ message: i18n.t('web.files.folder.without', { name }), description: formatList(left), sticky: true })
  }, () => downloadFolderWithNotice(path, large, deps))
}

/** The notice of a download from the press until the browser has it, or why it did not come. */
async function whileItIsMade(name: string, deps: UploadNoticeDeps, about: Record<string, string | number | boolean>, download: () => Promise<void>, again: () => Promise<void>): Promise<void> {
  const { page } = deps
  const id = (deps.newId ?? nextId)()
  page.toast({ id, message: name, description: i18n.t('web.files.download.preparing'), sticky: true })
  try {
    await download()
    page.dismissToast(id)
  } catch (error) {
    const failure = largeFileFailure(error, 'export')
    deps.breadcrumb({
      message: 'file_transfer_failed',
      data: { area: 'files', direction: 'download', phase: failure.detail.phase ?? 'unknown', code: failure.code, ...about },
    })
    const retryable = failure.reason !== 'too_large' && failure.reason !== 'disabled'
    page.toast({
      id,
      kind: 'error',
      message: downloadFailureText(failure, name),
      description: uploadReference(failure),
      sticky: true,
      ...(retryable ? { action: { label: i18n.t('web.files.retry'), onClick: () => { void again() } } } : {}),
    })
  }
}
