/**
 * Files larger than one runner message, through object storage (WEB-14 step 6, SHW-8).
 *
 * A file the browser picks travels to the workspace's runner through PLT-17's storage, never through the gateway:
 * `send-file.ts` hashes it in a worker, sends it in parts of which only the missing ones go again after a cut, and asks
 * the runner to import it (`file:importTransfer`). How far it is stays in this browser (`kept-uploads.ts`), so the same
 * file chosen again, after a failure or a reload, goes on where it was.
 *
 * An upload that is given up (Cancel, a file that is refused for good) is cancelled on the platform
 * (`fileTransfers.cancel`, best effort): its stored parts go, and it stops counting toward the person's 4 uploads in
 * flight at once instead of after an hour.
 *
 * Downloads go the other way: the runner streams the file (`file:exportTransfer`) or a folder as one .zip file (`file:exportFolder`) to storage, the platform signs a URL
 * (`objects.downloadUrl`, `attachment` disposition) and a hidden link saves it, so the page never holds the bytes. A
 * preview up to `WORKSPACE_PREVIEW_MAX_BYTES` (a PDF) reads the signed URL into memory instead.
 *
 * Failures are `LargeFileError`s whose `reason` says what the person reads (`transfer-notices.ts`); names and URLs are
 * never logged or reported, only codes, phases and sizes rounded to 1 MB.
 */
import {
  createIdempotencyKey,
  WORKSPACE_PREVIEW_MAX_BYTES,
  WORKSPACE_UPLOAD_MAX_BYTES,
  type PlatformClient,
} from '@nexgile/platform-client'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { FileGone } from './file-gone'
import { hashInWorker } from './hash'
import type { KeptUpload, UploadKeeper } from './kept-uploads'
import { LargeFileError, largeFileFailure, type PlatformWorkspace, type UploadPhase } from './large-file-error'
import { onBackAgain } from './patient'
import { createPlaces, PauseGate, sendFile, type Places } from './send-file'
import { abortError, xhrGetBytes, type UploadFile } from './signed-request'

export { LargeFileError, largeFileFailure, transferContentType, transferFileName, type LargeFileFailure, type PlatformWorkspace, type UploadPhase } from './large-file-error'

/** Large files that are on their way at the same time. */
export const FILES_AT_ONCE = 3
/** How long the page waits for a cancel before it reports the failure anyway. */
export const CANCEL_WAIT_MS = 10_000

export interface UploadProgress {
  phase: UploadPhase
  /** 0 to 100 while hashing and uploading */
  percent?: number
}

export interface LargeFilesDeps {
  /** The platform's client (`platform`, cookie mode) */
  platform: Pick<PlatformClient, 'call'>
  /** The organisation and platform workspace the page shows */
  target(): PlatformWorkspace | null
  /** The runner's id of that workspace (the RPC calls' first argument) */
  runnerWorkspaceId(): string | null
  /** A call to the runner */
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  /** SHA-256 of the file (default: in a worker) */
  hash?: (file: UploadFile, options: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void }) => Promise<string>
  /** What this browser keeps of uploads that are not finished; without it each one begins anew */
  keeper?: () => UploadKeeper | null
  /** The places that all large files of the page share (default: its own) */
  places?: Places
  onBackAgain?: typeof onBackAgain
  /** A preview's GET of the signed URL (default: `xhrGetBytes`) */
  getBytes?: (url: string, options: { signal?: AbortSignal }) => Promise<Uint8Array>
  /** Follows a signed URL so the browser saves the file (`WebPage.downloadUrl`) */
  downloadUrl(url: string): void
  /** A new `Idempotency-Key` (default: a random UUID) */
  newKey?: () => string
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  now?: () => number
}

export interface UploadOptions {
  /** Aborted: the upload is given up and nothing of it stays */
  signal?: AbortSignal
  /** Pause and Go on */
  gate?: PauseGate
  onProgress?: (progress: UploadProgress) => void
  /** Nothing gets through (`line`), it waits for other uploads (`busy`), or it goes on again (null) */
  onWait?: (why: UploadWait | null) => void
}

export type UploadWait = 'line' | 'busy'

export interface UploadResult {
  /** The file's path on the runner (`.nexgile/uploads/<uuid>/<name>`) */
  path: string
  sha256: string
}

export interface LargeFiles {
  /** Whether this page has the platform behind it (a development runner has not) */
  available(): boolean
  uploadLarge(file: UploadFile & { lastModified?: number }, options?: UploadOptions): Promise<UploadResult>
  downloadLarge(path: string, options?: { signal?: AbortSignal }): Promise<void>
  /** A folder as one .zip file (`cloud.folder_download`); answers some names of what is not in it */
  downloadFolder(path: string): Promise<{ left: string[] }>
  /** A file over one message's limit read into memory, up to `WORKSPACE_PREVIEW_MAX_BYTES` (a PDF preview) */
  readLarge(path: string, options?: { signal?: AbortSignal }): Promise<Uint8Array>
}

interface ExportAnswer {
  transferId: string
  objectId: string
  sizeBytes: number
  /** Of a folder: some names of what is not in its .zip file */
  left?: string[]
}

/** After these the same file chosen again goes on where it was. */
const GOES_ON: ReadonlySet<LargeFileError['reason']> = new Set(['busy', 'storage_unavailable', 'out_of_space', 'stopped', 'failed'])

/** Ends an upload that is given up, so that it holds none of the person's places (best effort: the hour frees it anyway). */
export async function cancelUpload(platform: Pick<PlatformClient, 'call'>, target: PlatformWorkspace, transferId: string): Promise<void> {
  try {
    await platform.call('fileTransfers.cancel', { params: { orgId: target.orgId, workspaceId: target.workspaceId, transferId } }, { signal: AbortSignal.timeout(CANCEL_WAIT_MS) })
  } catch {
    // Nothing to tell the person: the upload was given up already
  }
}

export function createLargeFiles(deps: LargeFilesDeps): LargeFiles {
  const hash = deps.hash ?? ((file, options) => hashInWorker(file, options))
  const getBytes = deps.getBytes ?? ((url, options) => xhrGetBytes(url, options))
  const newKey = deps.newKey ?? createIdempotencyKey
  const now = deps.now ?? Date.now
  const places = deps.places ?? createPlaces(FILES_AT_ONCE)
  /** The kept uploads that this page sends right now. */
  const busy = new Set<string>()

  const where = (): { target: PlatformWorkspace; runnerWorkspaceId: string } => {
    const target = deps.target()
    const runnerWorkspaceId = deps.runnerWorkspaceId()
    if (!target || !runnerWorkspaceId) throw new LargeFileError('failed', 'This page has no cloud workspace for large files', { code: 'no_platform' })
    return { target, runnerWorkspaceId }
  }

  const uploadLarge: LargeFiles['uploadLarge'] = async (file, options = {}) => {
    if (file.size > WORKSPACE_UPLOAD_MAX_BYTES) throw new LargeFileError('too_large', 'The file is over the upload limit', { limit: WORKSPACE_UPLOAD_MAX_BYTES, phase: 'hashing' })
    const { target, runnerWorkspaceId } = where()
    const signal = options.signal ?? new AbortController().signal
    const keeper = deps.keeper?.() ?? null
    const isSame = (one: KeptUpload) => one.folder === null && one.name === file.name && one.size === file.size && one.lastModified === (file.lastModified ?? 0) && !busy.has(one.id)
    const before = (await keeper?.list().catch(() => []))?.find(isSame)
    const kept = { id: before?.id ?? newKey(), folder: null, name: file.name, type: file.type ?? '', size: file.size, lastModified: file.lastModified ?? 0, job: before?.job ?? { key: newKey(), sha256: null, transferId: null, objectId: null }, isPaused: false, at: before?.at ?? now() }
    busy.add(kept.id)
    try {
      const sent = await sendFile({ platform: deps.platform, target, runnerWorkspaceId, invoke: deps.invoke, hash, places, newKey, onBackAgain: deps.onBackAgain ?? onBackAgain, ...(deps.sleep && { sleep: deps.sleep }), now }, file, kept.job, {
        folder: null,
        signal,
        gate: options.gate ?? new PauseGate(),
        // Its name and size are not enough to know that it is the file of before
        ...(before && { isChosenAgain: true }),
        onJob: (job) => {
          kept.job = job
          void keeper?.put(kept).catch(() => undefined)
        },
        onProgress: ({ phase, percent }) => options.onProgress?.({ phase, ...(percent !== undefined && { percent }) }),
        onLine: (goneSince) => options.onWait?.(goneSince === null ? null : 'line'),
        onBusy: (until) => options.onWait?.(until === null ? null : 'busy'),
        onPlace: (isWaiting) => options.onWait?.(isWaiting ? 'busy' : null),
      })
      await keeper?.forget(kept.id).catch(() => undefined)
      return sent
    } catch (error) {
      const failure = error instanceof FileGone ? new LargeFileError('failed', error.message, { code: 'file_gone' }) : largeFileFailure(error, 'uploading', signal)
      if (!keeper || !GOES_ON.has(failure.reason)) {
        await keeper?.forget(kept.id).catch(() => undefined)
        if (kept.job.transferId) await cancelUpload(deps.platform, target, kept.job.transferId)
      }
      throw failure
    } finally {
      busy.delete(kept.id)
    }
  }

  /** The runner streams the file to storage; the platform signs a URL for it. */
  const exportAndSign = async (path: string, signal: AbortSignal | undefined, channel: string = RPC_CHANNELS.file.EXPORT_TRANSFER): Promise<{ url: string; sizeBytes: number; left?: string[] }> => {
    const { target, runnerWorkspaceId } = where()
    let exported: ExportAnswer
    try {
      exported = (await deps.invoke(channel, runnerWorkspaceId, { path })) as ExportAnswer
    } catch (error) {
      throw largeFileFailure(error, 'export', signal)
    }
    if (signal?.aborted) throw largeFileFailure(abortError(signal), 'export', signal)
    try {
      const link = await deps.platform.call('objects.downloadUrl', { params: { orgId: target.orgId, objectId: exported.objectId } }, { signal })
      return { url: link.url, sizeBytes: exported.sizeBytes, left: exported.left }
    } catch (error) {
      throw largeFileFailure(error, 'link', signal)
    }
  }

  return {
    available: () => deps.target() !== null && deps.runnerWorkspaceId() !== null,
    uploadLarge,
    downloadLarge: async (path, options = {}) => {
      const { url } = await exportAndSign(path, options.signal)
      deps.downloadUrl(url)
    },
    downloadFolder: async (path) => {
      const { url, left = [] } = await exportAndSign(path, undefined, RPC_CHANNELS.file.EXPORT_FOLDER)
      deps.downloadUrl(url)
      return { left }
    },
    readLarge: async (path, options = {}) => {
      const { url, sizeBytes } = await exportAndSign(path, options.signal)
      if (sizeBytes > WORKSPACE_PREVIEW_MAX_BYTES) throw new LargeFileError('too_large', 'The file is over the preview limit', { limit: WORKSPACE_PREVIEW_MAX_BYTES, phase: 'read' })
      try {
        return await getBytes(url, { signal: options.signal })
      } catch (error) {
        throw largeFileFailure(error, 'read', options.signal)
      }
    },
  }
}
