/**
 * Files larger than one runner message, through object storage (WEB-14 step 6).
 *
 * A file the browser picks travels to the workspace's runner through PLT-17's storage, never through
 * the gateway: the page hashes it (`hash.ts`, in a worker), asks the platform for an upload
 * (`fileTransfers.create`, one `Idempotency-Key` per picked file), PUTs it to the signed URL with
 * `XMLHttpRequest` (upload progress; `fetch` has none for request bodies in Firefox and WebKit), calls
 * `objects.complete`, polls `objects.get` each second for up to 2 minutes until storage checked it,
 * then asks the runner to import it (`file:importTransfer`). A signed URL refused with 403 (it
 * expired) starts again once with a new create and a new key.
 *
 * An upload the page gives up on after its create (Cancel, a failed PUT, a refused copy, a failed
 * import, the expired URL it started again from) is cancelled on the platform
 * (`fileTransfers.cancel`, best effort): its stored copy goes, and it stops counting toward the
 * person's 4 uploads in flight at once instead of after an hour.
 *
 * Downloads go the other way: the runner streams the file to storage (`file:exportTransfer`), the
 * platform signs a URL (`objects.downloadUrl`, `attachment` disposition) and a hidden link saves it,
 * so the page never holds the bytes. A preview up to `WORKSPACE_PREVIEW_MAX_BYTES` (a PDF) reads the
 * signed URL into memory instead.
 *
 * Failures are `LargeFileError`s whose `reason` says what the person reads (`upload-notice.ts`);
 * names and URLs are never logged or reported, only codes, phases and sizes rounded to 1 MB.
 */
import {
  createIdempotencyKey,
  isPlatformApiError,
  WORKSPACE_DOWNLOAD_MAX_BYTES,
  WORKSPACE_PREVIEW_MAX_BYTES,
  WORKSPACE_UPLOAD_MAX_BYTES,
  type PlatformClient,
} from '@nexgile/platform-client'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { hashInWorker } from './hash'

/** How long the page waits for storage to check an upload. */
export const VERIFY_WAIT_MS = 2 * 60_000
/** How often it asks. */
export const VERIFY_POLL_MS = 1_000
/** How long the page waits for a cancel before it reports the failure anyway. */
export const CANCEL_WAIT_MS = 10_000

/** The phases an upload reports (the notice's words). */
export type UploadPhase = 'hashing' | 'uploading' | 'importing'

export interface UploadProgress {
  phase: UploadPhase
  /** 0 to 100 while hashing and uploading */
  percent?: number
}

/**
 * Why a large file did not make it, as the person is told:
 * - `too_large`: over the limit (`limit` in bytes), refused before the first byte;
 * - `busy`: too many transfers at once (the platform's 429 with `retryAfterSeconds`, or the runner's queue);
 * - `storage_unavailable`: storage or the platform could not take it now (503, or the PUT got no answer);
 * - `disabled`: uploads are switched off (OPS-16's `cloud.uploads`);
 * - `out_of_space`: the workspace's disk is full (the runner's `DISK_FULL`);
 * - `rejected`: the stored copy is not the file (storage's check or the runner's hash);
 * - `stopped`: the workspace is not running;
 * - `cancelled`: the person cancelled it;
 * - `failed`: anything else.
 */
export type LargeFileFailure = 'too_large' | 'busy' | 'storage_unavailable' | 'disabled' | 'out_of_space' | 'rejected' | 'stopped' | 'cancelled' | 'failed'

export class LargeFileError extends Error {
  constructor(
    readonly reason: LargeFileFailure,
    message: string,
    readonly detail: {
      /** The platform's request id (for support) */
      requestId?: string
      /** The transfer, once created (support follows it by this id too) */
      transferId?: string
      retryAfterSeconds?: number
      /** The limit a too-large file broke */
      limit?: number
      /** The platform's or the runner's error code */
      code?: string
      /** Where it failed */
      phase?: UploadPhase | 'export' | 'link' | 'read'
    } = {},
  ) {
    super(message)
    this.name = 'LargeFileError'
  }

  /** The code a breadcrumb notes: the platform's or the runner's, else the reason */
  get code(): string {
    return this.detail.code ?? this.reason
  }
}

/** The organisation and the platform's id of the workspace the page shows (WEB-05's connection). */
export interface PlatformWorkspace {
  orgId: string
  workspaceId: string
}

/** A picked file as an upload reads it: a browser `File`. */
export interface UploadFile {
  name: string
  size: number
  type?: string
  slice(start?: number, end?: number): Blob
}

/** What a PUT to a signed URL failed with: the HTTP status, 0 when no answer came. */
export class SignedPutError extends Error {
  constructor(readonly status: number) {
    super(status ? `Storage answered ${status}` : 'Storage did not answer')
    this.name = 'SignedPutError'
  }
}

export interface PutOptions {
  signal?: AbortSignal
  onProgress?: (sent: number, total: number) => void
  /** Whoever asks waits for the network itself and says so: a file without an answer is not sent again here. */
  isOnce?: boolean
}

/** A minimal `XMLHttpRequest` (a test passes its own). */
export interface XhrLike {
  open(method: string, url: string): void
  setRequestHeader(name: string, value: string): void
  send(body?: unknown): void
  abort(): void
  status: number
  response: unknown
  responseType: XMLHttpRequestResponseType
  upload: { onprogress: ((event: { loaded: number; total: number; lengthComputable: boolean }) => void) | null }
  onprogress: ((event: { loaded: number; total: number; lengthComputable: boolean }) => void) | null
  onload: (() => void) | null
  onerror: (() => void) | null
  onabort: (() => void) | null
  ontimeout: (() => void) | null
}

/** Headers a page may not set (the browser sets them itself). */
const BROWSER_HEADERS = new Set(['content-length', 'host', 'connection', 'accept-encoding', 'origin', 'referer', 'cookie'])

function abortError(signal: AbortSignal | undefined): unknown {
  return signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError')
}

/** Runs one request with `XMLHttpRequest`, aborting it with the signal. */
function xhrRequest<T>(
  makeXhr: () => XhrLike,
  setup: (xhr: XhrLike) => void,
  body: unknown,
  signal: AbortSignal | undefined,
  answer: (xhr: XhrLike) => T,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError(signal))
      return
    }
    const xhr = makeXhr()
    const onAbort = () => xhr.abort()
    const done = (fn: () => void) => {
      signal?.removeEventListener('abort', onAbort)
      fn()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    setup(xhr)
    xhr.onload = () => done(() => (xhr.status >= 200 && xhr.status < 300 ? resolve(answer(xhr)) : reject(new SignedPutError(xhr.status))))
    xhr.onerror = () => done(() => reject(new SignedPutError(0)))
    xhr.ontimeout = () => done(() => reject(new SignedPutError(0)))
    xhr.onabort = () => done(() => reject(abortError(signal)))
    xhr.send(body)
  })
}

const browserXhr = (): XhrLike => new XMLHttpRequest() as unknown as XhrLike

/** How long after a PUT that got no answer the file is sent again. */
const PUT_AGAIN_AFTER_MS = [1_000, 3_000]
/** How long the file waits for the network of the machine to come back before it is sent again. */
const NETWORK_WAIT_MS = 30_000

/** Waits `ms`, and while the browser knows that there is no network, at most `NETWORK_WAIT_MS` more; ends at once with the signal. */
async function untilAgain(ms: number, signal?: AbortSignal): Promise<void> {
  await defaultSleep(ms, signal)
  for (let waited = 0; waited < NETWORK_WAIT_MS && typeof navigator !== 'undefined' && navigator.onLine === false; waited += 500) await defaultSleep(500, signal)
}

/**
 * PUTs a file to a signed URL with the signed headers, reporting upload progress. A laptop that goes from one network to another loses the
 * request that is under way, and a file on a slow line is under way for minutes: without an answer it is sent again, to the same address,
 * which takes the same bytes a second time. What storage refuses is told at once.
 */
export async function xhrPut(url: string, headers: Record<string, string>, file: UploadFile, options: PutOptions = {}, makeXhr: () => XhrLike = browserXhr, wait: typeof untilAgain = untilAgain): Promise<void> {
  const { signal, onProgress } = options
  for (let tryNo = 0; ; tryNo++) {
    try {
      return await xhrRequest(makeXhr, xhr => {
        xhr.open('PUT', url)
        for (const [name, value] of Object.entries(headers)) {
          if (!BROWSER_HEADERS.has(name.toLowerCase())) xhr.setRequestHeader(name, value)
        }
        xhr.upload.onprogress = event => onProgress?.(event.loaded, event.lengthComputable ? event.total : file.size)
      }, file, signal, () => undefined)
    } catch (error) {
      const again = PUT_AGAIN_AFTER_MS[tryNo]
      if (options.isOnce || again === undefined || !(error instanceof SignedPutError) || error.status !== 0) throw error
      await wait(again, signal)
    }
  }
}

/** GETs a signed URL into memory (a preview), with no cookies. */
export function xhrGetBytes(url: string, options: { signal?: AbortSignal } = {}, makeXhr: () => XhrLike = browserXhr): Promise<Uint8Array> {
  return xhrRequest(makeXhr, xhr => {
    xhr.open('GET', url)
    xhr.responseType = 'arraybuffer'
  }, null, options.signal, xhr => new Uint8Array(xhr.response as ArrayBuffer))
}

/** A media type the create route takes: the browser's `File.type` without parameters, else octet-stream. */
export function transferContentType(type: string | undefined): string {
  const bare = String(type ?? '').split(';')[0]!.trim().toLowerCase()
  return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/.test(bare) ? bare : 'application/octet-stream'
}

/** The name the create route takes: at most 255 characters (the end, which has the extension). */
export function transferFileName(name: string): string {
  const trimmed = String(name ?? '').trim()
  if (!trimmed) return 'upload'
  return trimmed.length > 255 ? trimmed.slice(-255) : trimmed
}

const percentOf = (done: number, total: number): number => (total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : 100)

/** The runner error's code and `data.reason`. */
function rpcFailure(error: unknown): { code?: string; reason?: string } {
  const e = error as { code?: unknown; data?: { reason?: unknown } } | null
  return {
    code: typeof e?.code === 'string' ? e.code : undefined,
    reason: typeof e?.data?.reason === 'string' ? e.data.reason : undefined,
  }
}

function isAbort(error: unknown, signal: AbortSignal | undefined): boolean {
  if (signal?.aborted) return true
  return (error as { name?: unknown } | null)?.name === 'AbortError'
}

/** Maps any failure of a step to what the person is told. */
export function largeFileFailure(error: unknown, phase: NonNullable<LargeFileError['detail']['phase']>, signal?: AbortSignal): LargeFileError {
  if (error instanceof LargeFileError) return error
  const message = error instanceof Error ? error.message : String(error)
  if (isAbort(error, signal)) return new LargeFileError('cancelled', 'Cancelled', { phase })
  if (isPlatformApiError(error)) {
    const detail = { requestId: error.requestId, code: error.code, phase }
    switch (error.code) {
      case 'rate_limited':
        return new LargeFileError('busy', message, { ...detail, retryAfterSeconds: error.retryAfterSeconds })
      case 'unavailable':
      case 'internal':
      case 'network':
      case 'timeout':
        return new LargeFileError('storage_unavailable', message, detail)
      case 'feature_disabled':
        return new LargeFileError('disabled', message, detail)
      case 'payload_too_large': {
        const max = (error.details as { maxBytes?: unknown } | undefined)?.maxBytes
        return new LargeFileError('too_large', message, { ...detail, limit: typeof max === 'number' ? max : WORKSPACE_UPLOAD_MAX_BYTES })
      }
      case 'conflict':
        return new LargeFileError(error.reason === 'workspace_not_running' ? 'stopped' : 'failed', message, { ...detail, code: error.reason ?? error.code })
      default:
        return new LargeFileError('failed', message, detail)
    }
  }
  if (error instanceof SignedPutError) {
    return new LargeFileError(error.status === 0 || error.status >= 500 ? 'storage_unavailable' : 'failed', message, { code: `storage_${error.status}`, phase })
  }
  const { code, reason } = rpcFailure(error)
  if (code === 'DISK_FULL' || reason === 'disk_full') return new LargeFileError('out_of_space', message, { code, phase })
  if (code === 'TRANSFER_VERIFICATION_FAILED' || reason === 'checksum_mismatch') return new LargeFileError('rejected', message, { code, phase })
  if (code === 'TRANSFER_TOO_LARGE') return new LargeFileError('too_large', message, { code, phase, limit: phase === 'export' ? WORKSPACE_DOWNLOAD_MAX_BYTES : WORKSPACE_UPLOAD_MAX_BYTES })
  if (reason === 'busy' || reason === 'rate_limited') return new LargeFileError('busy', message, { code: reason, phase })
  if (reason === 'platform_unavailable') return new LargeFileError('storage_unavailable', message, { code: reason, phase })
  return new LargeFileError('failed', message, { code: reason ?? code, phase })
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
  /** The PUT to the signed URL (default: `xhrPut`) */
  put?: (url: string, headers: Record<string, string>, file: UploadFile, options: PutOptions) => Promise<void>
  /** A preview's GET of the signed URL (default: `xhrGetBytes`) */
  getBytes?: (url: string, options: { signal?: AbortSignal }) => Promise<Uint8Array>
  /** Follows a signed URL so the browser saves the file (`WebPage.downloadUrl`) */
  downloadUrl(url: string): void
  /** A new `Idempotency-Key` (default: a random UUID) */
  newKey?: () => string
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  now?: () => number
}

export interface UploadResult {
  /** The file's path on the runner (`.nexgile/uploads/<uuid>/<name>`) */
  path: string
  sha256: string
}

export interface LargeFiles {
  /** Whether this page has the platform behind it (a development runner has not) */
  available(): boolean
  uploadLarge(file: UploadFile, options?: { signal?: AbortSignal; onProgress?: (progress: UploadProgress) => void }): Promise<UploadResult>
  downloadLarge(path: string, options?: { signal?: AbortSignal }): Promise<void>
  /** A file over one message's limit read into memory, up to `WORKSPACE_PREVIEW_MAX_BYTES` (a PDF preview) */
  readLarge(path: string, options?: { signal?: AbortSignal }): Promise<Uint8Array>
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError(signal))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortError(signal))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

interface ExportAnswer {
  transferId: string
  objectId: string
  sizeBytes: number
}

export function createLargeFiles(deps: LargeFilesDeps): LargeFiles {
  const hash = deps.hash ?? ((file, options) => hashInWorker(file, options))
  const put = deps.put ?? ((url, headers, file, options) => xhrPut(url, headers, file, options))
  const getBytes = deps.getBytes ?? ((url, options) => xhrGetBytes(url, options))
  const newKey = deps.newKey ?? createIdempotencyKey
  const sleep = deps.sleep ?? defaultSleep
  const now = deps.now ?? Date.now

  const where = (): { target: PlatformWorkspace; runnerWorkspaceId: string } => {
    const target = deps.target()
    const runnerWorkspaceId = deps.runnerWorkspaceId()
    if (!target || !runnerWorkspaceId) throw new LargeFileError('failed', 'This page has no cloud workspace for large files', { code: 'no_platform' })
    return { target, runnerWorkspaceId }
  }

  /** Waits for storage's check of the upload: `ready`, or the reason it is not. */
  const waitUntilStored = async (target: PlatformWorkspace, objectId: string, signal: AbortSignal | undefined): Promise<void> => {
    const deadline = now() + VERIFY_WAIT_MS
    for (;;) {
      const object = await deps.platform.call('objects.get', { params: { orgId: target.orgId, objectId } }, { signal })
      if (object.state === 'ready') return
      if (object.state === 'rejected' || object.state === 'deleting') throw new LargeFileError('rejected', 'Storage refused the uploaded copy', { code: `object_${object.state}`, phase: 'uploading' })
      if (now() >= deadline) throw new LargeFileError('failed', 'Storage did not check the upload in time', { code: 'verify_timeout', phase: 'uploading' })
      await sleep(VERIFY_POLL_MS, signal)
    }
  }

  /** Ends an upload the page gave up on, so it holds none of the person's places (best effort: the hour frees it anyway). */
  const cancelTransfer = async (target: PlatformWorkspace, transferId: string): Promise<void> => {
    try {
      await deps.platform.call('fileTransfers.cancel', { params: { orgId: target.orgId, workspaceId: target.workspaceId, transferId } }, { signal: AbortSignal.timeout(CANCEL_WAIT_MS) })
    } catch {
      // Nothing to tell the person: the upload already failed for its own reason
    }
  }

  const uploadLarge: LargeFiles['uploadLarge'] = async (file, options = {}) => {
    const { signal, onProgress } = options
    if (file.size > WORKSPACE_UPLOAD_MAX_BYTES) throw new LargeFileError('too_large', 'The file is over the upload limit', { limit: WORKSPACE_UPLOAD_MAX_BYTES, phase: 'hashing' })
    const { target, runnerWorkspaceId } = where()
    let phase: UploadPhase = 'hashing'
    let transferId: string | undefined
    try {
      onProgress?.({ phase, percent: 0 })
      const sha256 = await hash(file, { signal, onProgress: (done, total) => onProgress?.({ phase: 'hashing', percent: percentOf(done, total) }) })
      if (signal?.aborted) throw abortError(signal)

      phase = 'uploading'
      let objectId = ''
      // A signed URL that expired (403) starts again once, with a new create and a new key
      for (let attempt = 0; ; attempt++) {
        const created = await deps.platform.call(
          'fileTransfers.create',
          {
            params: { orgId: target.orgId, workspaceId: target.workspaceId },
            body: { fileName: transferFileName(file.name), contentType: transferContentType(file.type), sizeBytes: file.size, sha256 },
          },
          { signal, idempotencyKey: newKey() },
        )
        objectId = created.objectId
        transferId = created.transfer.id
        onProgress?.({ phase, percent: 0 })
        try {
          await put(created.upload.url, created.upload.headers, file, { signal, onProgress: (sent, total) => onProgress?.({ phase: 'uploading', percent: percentOf(sent, total) }) })
          break
        } catch (error) {
          if (error instanceof SignedPutError && error.status === 403 && attempt === 0 && !signal?.aborted) {
            await cancelTransfer(target, transferId)
            continue
          }
          throw error
        }
      }
      onProgress?.({ phase, percent: 100 })
      await deps.platform.call('objects.complete', { params: { orgId: target.orgId, objectId } }, { signal, idempotencyKey: createIdempotencyKey() })
      await waitUntilStored(target, objectId, signal)
      if (signal?.aborted) throw abortError(signal)

      // From here the runner writes the file: the import is not cancelled half way
      phase = 'importing'
      onProgress?.({ phase })
      const imported = (await deps.invoke(RPC_CHANNELS.file.IMPORT_TRANSFER, runnerWorkspaceId, { transferId: transferId as string, dir: 'uploads' })) as { path?: unknown; sha256?: unknown }
      if (typeof imported?.path !== 'string') throw new LargeFileError('failed', 'The runner did not say where it wrote the file', { code: 'bad_answer', phase })
      if (imported.sha256 !== sha256) throw new LargeFileError('rejected', 'The runner\'s copy is not the file', { code: 'checksum_mismatch', phase })
      return { path: imported.path, sha256 }
    } catch (error) {
      const failure = largeFileFailure(error, phase, signal)
      if (transferId) {
        failure.detail.transferId = transferId
        await cancelTransfer(target, transferId)
      }
      throw failure
    }
  }

  /** The runner streams the file to storage; the platform signs a URL for it. */
  const exportAndSign = async (path: string, signal: AbortSignal | undefined): Promise<{ url: string; sizeBytes: number }> => {
    const { target, runnerWorkspaceId } = where()
    let exported: ExportAnswer
    try {
      exported = (await deps.invoke(RPC_CHANNELS.file.EXPORT_TRANSFER, runnerWorkspaceId, { path })) as ExportAnswer
    } catch (error) {
      throw largeFileFailure(error, 'export', signal)
    }
    if (signal?.aborted) throw largeFileFailure(abortError(signal), 'export', signal)
    try {
      const link = await deps.platform.call('objects.downloadUrl', { params: { orgId: target.orgId, objectId: exported.objectId } }, { signal })
      return { url: link.url, sizeBytes: exported.sizeBytes }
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
