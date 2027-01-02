/**
 * Files larger than one gateway message, between a person's browser and the workspace (WEB-14 step 5). The bytes go
 * through object storage and PLT-15's internal API; the gateway carries only the two calls below.
 *
 * - `file:importTransfer(workspaceId, { transferId, dir: 'uploads' } | { transferId, folder }) => { path, size, sha256 }`
 *   (editor): the browser put the file in object storage and it passed `storage.verify`. The runner reads it piece by
 *   piece (`GET …/file-transfers/:id/content?offset=n`, at most `TRANSFER_PART_BYTES` each), writes it to a hidden
 *   temporary file in `<workspace root>/.nexgile/uploads/<transfer id>/` while hashing it, checks the size and the
 *   SHA-256 against the ones the platform declares, gives it its name there (WEB-02's rules, `uploadFileName`) or, with
 *   `folder`, in that folder of the workspace (SHW-8, `files-place.ts`: never over a file that is there), and reports
 *   `POST …/claimed`, after which the platform deletes the object. Anything that fails removes what it wrote, so no
 *   partial file stays. A full volume (`ENOSPC`, `EDQUOT`, no room for the whole file, or RUN-09's watcher at 95%)
 *   answers `DISK_FULL` with `reason: 'disk_full'`.
 *   Asked again for the same transfer, because the page lost its line or the runner stopped in the middle (SHW-8), it
 *   joins the import that runs, or answers what the finished one answered: one transfer is one file. For that each
 *   import is written down in `recordsDir` before the file gets its name and after the platform knows it; `settle()`
 *   ends at the start of a runner what the last one left half done.
 * - `file:transferRoom(workspaceId) => { freeBytes, maxBytes }` (viewer): how much the volume still takes, and the largest
 *   file, so that the page can say it before a byte is sent (SHW-8). `freeBytes` is null when it cannot be read.
 * - `file:exportTransfer(workspaceId, { path }) => { transferId, objectId, sizeBytes }` (viewer): a regular file inside
 *   the workspace's folders (`validateFilePath` here, RUN-10's confinement override before it), at most
 *   `WORKSPACE_DOWNLOAD_MAX_BYTES` (else `TRANSFER_TOO_LARGE`). The runner creates a download for the person who asked
 *   (`principal.sub`, or the person a platform caller acts for), sends parts 1..n with `PUT …/parts/:n` (each with its
 *   own SHA-256), then `POST …/complete` with the whole file's SHA-256; the browser then asks PLT-17 for a signed URL.
 *
 * - `file:exportFolder(workspaceId, { path }) => { transferId, objectId, sizeBytes, left }` (viewer, `cloud.folder_download`): the same for a folder, as one
 *   .zip file that is made while it is sent (`folder-zip.ts`).
 *
 * Why parts and not one streamed request each way: platform-api (Bun 1.3.10) reads a request body off the socket
 * before its handler does, so one 2 GiB request could sit in its memory; `TRANSFER_PART_BYTES` bounds every request.
 *
 * At most `running` transfers (2) at a time per runner; up to `waiting` (8) more wait their turn, and one past that
 * answers `HANDLER_ERROR` with `reason: 'busy'`. Every platform call is retried on a 5xx answer or a network error
 * (each one is idempotent: a piece is read again, a part replaces itself, `claimed` and `complete` answer the same
 * again, and `create` carries an Idempotency-Key). A refusal's `data.reason` names the cause for the web app's
 * message; no answer, log line or error carries a file name, a path or the bytes.
 */
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile as fsCopyFile, link as fsLink, mkdir as fsMkdir, open as fsOpen, readdir as fsReaddir, readFile as fsReadFile, realpath as fsRealpath, rename as fsRename, rm as fsRm, stat as fsStat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { WORKSPACE_DOWNLOAD_MAX_BYTES, WORKSPACE_UPLOAD_MAX_BYTES } from '@nexgile/platform-client/schemas/file-transfers'
import {
  CONTENT_SHA256_HEADER,
  RunnerTransferClaimedResponse,
  RunnerTransferCompleteResponse,
  RunnerTransferCreateResponse,
  TRANSFER_CONTENT_TYPE,
  TRANSFER_NAME_HEADER,
  TRANSFER_PART_BYTES,
  TRANSFER_PART_TIMEOUT_SECONDS,
  TRANSFER_SIZE_HEADER,
  transferPartLength,
} from '@nexgile/platform-client/internal'
import type { HandlerDeps } from '@nexgile/server-core/handlers'
import { getWorkbenchAllowedDirs } from '@nexgile/server-core/handlers/rpc/workbench'
import { allowedFolder, holdFolder, withAllowedFile } from '@nexgile/server-core/handlers/allowed-files'
import { folderFileName, openFolder, placeNew } from '@nexgile/server-core/handlers/rpc/files-place'
import { uploadFileName, WORKSPACE_UPLOADS_DIR } from '@nexgile/server-core/handlers/rpc/files-upload'
import { NEW_FILE } from '@nexgile/shared/utils/open-place'
import type { RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { CodedError, RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { z } from 'zod'
import { atomicWriteJson } from './atomic-json.ts'
import { isInside } from './config.ts'
import { DISK_FULL_MESSAGE } from './disk-watch.ts'
import { planZip, readZip } from './folder-zip.ts'
import { logEvent } from './log.ts'
import { errorCode, INTERNAL_RUNNER_PREFIX } from './platform-api.ts'

/** Transfers that move bytes at once on one runner. */
export const TRANSFERS_RUNNING = 2
/** Transfers that wait for one of those; one more answers `busy`. */
export const TRANSFERS_WAITING = 8

/** How the name of a file that is still being written starts. */
const HALF_FILE = '.import-'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SHA256 = /^[0-9a-f]{64}$/

/** What `file:importTransfer` answers. */
export interface ImportedTransfer {
  path: string
  size: number
  sha256: string
}

/** What `file:transferRoom` answers. */
export interface TransferRoom {
  /** Bytes that the volume still takes before it counts as full; null when it cannot be read */
  freeBytes: number | null
  /** The largest file that this runner takes */
  maxBytes: number
}

/** One import, as it is written down: `named` before the file gets its name, `done` once the platform knows about it. */
interface ImportRecord extends ImportedTransfer {
  state: 'named' | 'done'
  at: string
}

/** How long a finished import is remembered: longer than a transfer lives on the platform. */
export const IMPORT_REMEMBERED_MS = 3 * 24 * 60 * 60_000

/** What `file:exportTransfer` answers. */
export interface ExportedTransfer {
  transferId: string
  objectId: string
  sizeBytes: number
}

/** What `file:exportFolder` answers. */
export interface ExportedFolder extends ExportedTransfer {
  /** Some names of what is not in the .zip file */
  left: string[]
}

/** An open file being written (an import's temporary file). */
export interface TransferWriteHandle {
  write(bytes: Uint8Array): Promise<void>
  close(): Promise<void>
}

/** An open file being read (an export's source). */
export interface TransferReadHandle {
  /** Reads up to `length` bytes at `position` into `into`; answers how many it read. */
  read(into: Uint8Array, length: number, position: number): Promise<number>
  size(): Promise<number>
  close(): Promise<void>
}

/** The file operations a transfer uses (a test passes a write that fails with `ENOSPC`). */
export interface TransferFileSystem {
  mkdir(path: string): Promise<unknown>
  realpath(path: string): Promise<string>
  /** Creates `path` (it must not exist) for writing. */
  create(path: string): Promise<TransferWriteHandle>
  openRead(path: string): Promise<TransferReadHandle>
  stat(path: string): Promise<{ isFile(): boolean; size: number }>
  rename(from: string, to: string): Promise<void>
  /** Gives `from` a second name, `to`; fails with `EEXIST` when that name is taken. */
  link(from: string, to: string): Promise<void>
  /** Removes a folder and what is in it; a missing one is fine. */
  removeFolder(path: string): Promise<void>
}

export const nodeTransferFileSystem: TransferFileSystem = {
  mkdir: path => fsMkdir(path, { recursive: true }),
  realpath: path => fsRealpath(path),
  async create(path) {
    const handle = await fsOpen(path, NEW_FILE, 0o644)
    return {
      async write(bytes) {
        let done = 0
        while (done < bytes.length) {
          const { bytesWritten } = await handle.write(bytes, done, bytes.length - done)
          done += bytesWritten
        }
      },
      close: () => handle.close(),
    }
  },
  async openRead(path) {
    const handle = await fsOpen(path, 'r')
    return {
      async read(into, length, position) {
        let done = 0
        while (done < length) {
          const { bytesRead } = await handle.read(into, done, length - done, position + done)
          if (bytesRead === 0) break
          done += bytesRead
        }
        return done
      },
      size: async () => (await handle.stat()).size,
      close: () => handle.close(),
    }
  },
  stat: path => fsStat(path),
  rename: (from, to) => fsRename(from, to),
  async link(from, to) {
    try {
      await fsLink(from, to)
    } catch (error) {
      // Another file system below the workspace, or one without hard links
      if (!['EXDEV', 'EPERM', 'ENOTSUP', 'EOPNOTSUPP'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      try {
        await fsCopyFile(from, to, constants.COPYFILE_EXCL)
      } catch (copying) {
        if ((copying as NodeJS.ErrnoException).code !== 'EEXIST') await fsRm(to, { force: true }).catch(() => {})
        throw copying
      }
    }
  },
  removeFolder: path => fsRm(path, { recursive: true, force: true }),
}

export interface FileTransferOptions {
  /** platform-api's internal listener (`NEXGILE_PLATFORM_URL`). */
  baseUrl: string
  /** The runner's current session token (`nrs_…`, RUN-04). */
  token: () => string
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  /** RUN-09's watcher: true while the volume is full. */
  diskFull?: () => boolean
  /** Bytes that the volume still takes, null when unknown (`DiskWatch.room`). */
  room?: () => number | null
  /** Where imports are written down, outside the workspace's folders; without it they are remembered only while the runner runs. */
  recordsDir?: string
  /** The engine workspace's folder (default: `getWorkspaceByNameOrId(id).rootPath`). */
  workspaceRoot?: (workspaceId: string) => string | null
  fs?: TransferFileSystem
  running?: number
  waiting?: number
  /** Retries after the first attempt of each call (default 3). */
  retries?: number
  /** First backoff (default 500 ms), doubled per retry, with ±50% jitter. */
  backoffMs?: number
  sleep?: (ms: number) => Promise<void>
  /** Per attempt of a piece or a part (default `TRANSFER_PART_TIMEOUT_SECONDS`). */
  partTimeoutMs?: number
  /** Per attempt of `create`, `claimed` and `complete` (default 60 s: `complete` joins up to 410 parts). */
  callTimeoutMs?: number
  /** Default: `TRANSFER_PART_BYTES`; tests use smaller pieces. */
  partBytes?: number
}

export interface FileTransfers {
  importUpload(ctx: RequestContext, deps: Pick<HandlerDeps, 'sessionManager'>, workspaceId: unknown, request: unknown): Promise<ImportedTransfer>
  room(ctx: RequestContext, workspaceId: unknown): TransferRoom
  /** Ends what a runner that stopped in the middle left: half files go, and a file that has its name is reported. */
  settle(workspaceId: string): Promise<void>
  exportFile(ctx: RequestContext, deps: Pick<HandlerDeps, 'sessionManager'>, workspaceId: unknown, request: unknown): Promise<ExportedTransfer>
  exportFolder(ctx: RequestContext, deps: Pick<HandlerDeps, 'sessionManager'>, workspaceId: unknown, request: unknown): Promise<ExportedFolder>
  /** Transfers moving bytes now, and waiting. */
  load(): { running: number; waiting: number }
  /** Stops every transfer (the runner is stopping): each fails, and an import removes its folder. */
  stop(): void
}

/** Why a transfer failed, for the web app's words (`data.reason`) and the log. */
class TransferFailure extends CodedError {}

const fail = (code: ConstructorParameters<typeof CodedError>[0], reason: string, message: string, data: Record<string, string | number | boolean> = {}) =>
  new TransferFailure(code, message, { reason, ...data })

/** A platform answer that was not ok, or no answer. */
class PlatformCallError extends Error {
  constructor(readonly status: number | null, readonly code: string | undefined, message: string) {
    super(message)
    this.name = 'PlatformCallError'
  }
}

/** A platform refusal as the caller sees it: never the platform's message, only the reason and status. */
function platformFailure(error: PlatformCallError, direction: 'import' | 'export'): TransferFailure {
  const status = error.status
  if (status === null || status >= 500) {
    return fail('HANDLER_ERROR', 'platform_unavailable', 'The cloud service did not answer; try again in a minute.', status === null ? {} : { status })
  }
  if (error.code === 'checksum_mismatch') {
    return fail('TRANSFER_VERIFICATION_FAILED', 'checksum_mismatch', direction === 'import'
      ? 'The file that arrived is not the one uploaded; upload it again.'
      : 'A part of the file changed on the way; download it again.')
  }
  if (status === 404) return fail('HANDLER_ERROR', 'transfer_not_found', 'This transfer is not known to the workspace.', { status })
  if (status === 429) return fail('HANDLER_ERROR', 'rate_limited', 'Too many transfers at once; try again in a minute.', { status })
  if (status === 413) return fail('TRANSFER_TOO_LARGE', 'too_large', 'The file is larger than a transfer may be.', { status, limit: WORKSPACE_DOWNLOAD_MAX_BYTES })
  const reason = error.code && /^[a-z0-9_]{1,64}$/.test(error.code) ? error.code : `status_${status}`
  return fail('HANDLER_ERROR', reason, `The cloud service refused the transfer (${reason}).`, { status })
}

function isDiskFullError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === 'ENOSPC' || code === 'EDQUOT'
}

const diskFull = () => fail('DISK_FULL', 'disk_full', DISK_FULL_MESSAGE)

/** At most `running` at once, `waiting` more in line; one past that is refused as busy. */
function createQueue(running: number, waiting: number) {
  let active = 0
  const line: Array<() => void> = []
  return {
    load: () => ({ running: active, waiting: line.length }),
    async run<T>(work: () => Promise<T>): Promise<T> {
      if (active >= running) {
        if (line.length >= waiting) {
          throw fail('HANDLER_ERROR', 'busy', `This workspace is moving ${running} files and has ${waiting} more waiting; try again when one finishes.`)
        }
        await new Promise<void>(resolve => line.push(resolve))
      } else {
        active++
      }
      try {
        return await work()
      } finally {
        // Hand the slot to the next in line, or give it back
        const next = line.shift()
        if (next) next()
        else active--
      }
    },
  }
}

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {})

/** The workspace named must be the caller's (as WEB-02's upload checks). */
function checkWorkspace(ctx: RequestContext, workspaceId: unknown): string {
  if (typeof workspaceId !== 'string' || !workspaceId) throw fail('HANDLER_ERROR', 'bad_request', 'A transfer needs its workspace.')
  if (ctx.workspaceId && ctx.workspaceId !== workspaceId) throw fail('HANDLER_ERROR', 'bad_request', 'Transfers go only to the workspace this window shows.')
  return workspaceId
}

/** The person a download is for: a person's own call, or the person a platform service acts for. */
function requester(ctx: RequestContext): string {
  const p = ctx.principal
  const sub = p?.kind === 'platform' ? p.actingFor?.sub : p?.sub
  if (!sub || !UUID.test(sub)) throw fail('HANDLER_ERROR', 'no_person', 'A download is made for a person; this call has none.')
  return sub
}

/** The name a download is saved under: the file's own, its last 255 characters (the extension stays). */
export function exportFileName(path: string): string {
  const name = basename(path)
  return name.length > 255 ? name.slice(-255) : name
}

function decodeName(header: string | null): string {
  if (!header) return 'upload'
  try {
    return decodeURIComponent(header) || 'upload'
  } catch {
    return 'upload'
  }
}

export function createFileTransfers(opts: FileTransferOptions): FileTransfers {
  const baseUrl = opts.baseUrl.replace(/\/+$/, '')
  const doFetch = opts.fetch ?? ((url, init) => fetch(url, init))
  const fs = opts.fs ?? nodeTransferFileSystem
  const retries = opts.retries ?? 3
  const backoffMs = opts.backoffMs ?? 500
  const sleep = opts.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)))
  const partTimeoutMs = opts.partTimeoutMs ?? TRANSFER_PART_TIMEOUT_SECONDS * 1000
  const callTimeoutMs = opts.callTimeoutMs ?? 60_000
  const partBytes = opts.partBytes ?? TRANSFER_PART_BYTES
  const workspaceRoot = opts.workspaceRoot ?? ((id: string) => getWorkspaceByNameOrId(id)?.rootPath ?? null)
  const queue = createQueue(opts.running ?? TRANSFERS_RUNNING, opts.waiting ?? TRANSFERS_WAITING)
  const stopping = new AbortController()

  /** One call to `/internal/v1/runner/<route>`, retried on 5xx and network errors; answers the ok response. */
  async function call(method: 'GET' | 'POST' | 'PUT', route: string, init: { body?: Uint8Array | string; headers?: Record<string, string>; timeoutMs: number }): Promise<Response> {
    const path = `${INTERNAL_RUNNER_PREFIX}${route}`
    let last: PlatformCallError | null = null
    for (let attempt = 1; attempt <= retries + 1; attempt++) {
      if (stopping.signal.aborted) throw fail('HANDLER_ERROR', 'runner_stopping', 'The workspace is stopping; try again once it runs.')
      let response: Response
      try {
        response = await doFetch(`${baseUrl}${path}`, {
          method,
          headers: { authorization: `Bearer ${opts.token()}`, ...init.headers },
          ...(init.body !== undefined ? { body: init.body } : {}),
          signal: AbortSignal.any([AbortSignal.timeout(init.timeoutMs), stopping.signal]),
        })
      } catch (error) {
        if (stopping.signal.aborted) throw fail('HANDLER_ERROR', 'runner_stopping', 'The workspace is stopping; try again once it runs.')
        const reason = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network'
        logEvent('runner.platform_call', { route: `${method} ${routeForLog(path)}`, status: reason, attempt }, 'warn')
        last = new PlatformCallError(null, reason, reason)
        if (attempt <= retries) { await sleep(backoff(attempt)); continue }
        throw last
      }
      if (response.ok) return response
      const code = await errorCode(response)
      logEvent('runner.platform_call', { route: `${method} ${routeForLog(path)}`, status: response.status, attempt, ...(code ? { code } : {}) }, 'warn')
      last = new PlatformCallError(response.status, code, `${response.status}${code ? ` ${code}` : ''}`)
      if (response.status >= 500 && attempt <= retries) { await sleep(backoff(attempt)); continue }
      throw last
    }
    throw last ?? new PlatformCallError(null, undefined, 'no attempt made')
  }

  async function json<T>(method: 'POST', route: string, body: unknown, schema: z.ZodType<T>, headers: Record<string, string> = {}): Promise<T> {
    const response = await call(method, route, {
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', accept: 'application/json', ...headers },
      timeoutMs: callTimeoutMs,
    })
    const parsed = schema.safeParse(await response.json().catch(() => undefined))
    if (!parsed.success) throw new PlatformCallError(response.status, 'invalid_answer', 'the answer does not match the schema')
    return parsed.data
  }

  /**
   * One piece of an upload from `offset`, with the answer's headers. A body that breaks off after the headers (a
   * dropped connection) is asked for again, like an answer that never came.
   */
  async function piece(transferId: string, offset: number): Promise<{ headers: Headers; bytes: Uint8Array }> {
    const route = `file-transfers/${transferId}/content${offset > 0 ? `?offset=${offset}` : ''}`
    for (let attempt = 1; ; attempt++) {
      const response = await call('GET', route, { headers: { accept: TRANSFER_CONTENT_TYPE }, timeoutMs: partTimeoutMs })
      try {
        const bytes = new Uint8Array(await response.arrayBuffer())
        const declared = response.headers.get('content-length')
        if (declared !== null && Number(declared) !== bytes.length) throw new Error('the answer is shorter than its Content-Length')
        return { headers: response.headers, bytes }
      } catch (error) {
        if (stopping.signal.aborted) throw fail('HANDLER_ERROR', 'runner_stopping', 'The workspace is stopping; try again once it runs.')
        const reason = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'body_broke_off'
        logEvent('runner.platform_call', { route: `GET ${routeForLog(`${INTERNAL_RUNNER_PREFIX}${route}`)}`, status: reason, attempt }, 'warn')
        if (attempt > retries) throw new PlatformCallError(null, reason, reason)
        await sleep(backoff(attempt))
      }
    }
  }

  function backoff(attempt: number): number {
    return Math.round(backoffMs * 2 ** (attempt - 1) * (0.5 + Math.random()))
  }

  function finish(direction: 'import' | 'export', transferId: string, started: number, bytes: number, error?: unknown): void {
    const ms = Math.round(performance.now() - started)
    if (!error) {
      logEvent('runner.file_transfer', { direction, outcome: 'ok', transferId, bytes, ms })
      return
    }
    const reason = error instanceof CodedError ? String(error.data?.reason ?? error.code) : 'error'
    logEvent('runner.file_transfer', { direction, outcome: 'failed', transferId, bytes, ms, reason }, 'warn')
  }

  // ---- what was imported ----

  const remembered = new Map<string, ImportRecord>()
  /** The imports that run, by transfer: whoever asks again waits for the same one. */
  const importing = new Map<string, Promise<ImportedTransfer>>()
  const recordFile = (transferId: string) => (opts.recordsDir ? join(opts.recordsDir, `${transferId}.json`) : null)

  async function readRecord(transferId: string): Promise<ImportRecord | null> {
    const kept = remembered.get(transferId)
    if (kept) return kept
    const file = recordFile(transferId)
    if (!file) return null
    try {
      const r = record(JSON.parse(await fsReadFile(file, 'utf8')))
      if ((r.state !== 'named' && r.state !== 'done') || typeof r.path !== 'string' || typeof r.size !== 'number' || typeof r.sha256 !== 'string') return null
      return { state: r.state, path: r.path, size: r.size, sha256: r.sha256, at: typeof r.at === 'string' ? r.at : '' }
    } catch {
      return null
    }
  }

  function writeRecord(transferId: string, imported: ImportedTransfer, state: ImportRecord['state']): void {
    const entry: ImportRecord = { state, path: imported.path, size: imported.size, sha256: imported.sha256, at: new Date().toISOString() }
    remembered.set(transferId, entry)
    const file = recordFile(transferId)
    if (file) atomicWriteJson(file, entry)
  }

  async function forgetRecord(transferId: string): Promise<void> {
    remembered.delete(transferId)
    const file = recordFile(transferId)
    if (file) await fsRm(file, { force: true }).catch(() => {})
  }

  /** Whether the file of a record stands where the record says, whole. */
  async function isThere(entry: ImportedTransfer): Promise<boolean> {
    const file = await fs.openRead(entry.path).catch(() => null)
    if (!file) return false
    try {
      if ((await file.size()) !== entry.size) return false
      const hash = createHash('sha256')
      const buffer = new Uint8Array(1024 * 1024)
      for (let at = 0; at < entry.size;) {
        const read = await file.read(buffer, Math.min(buffer.length, entry.size - at), at)
        if (read === 0) return false
        hash.update(buffer.subarray(0, read))
        at += read
      }
      return hash.digest('hex') === entry.sha256
    } catch {
      return false
    } finally {
      await file.close().catch(() => {})
    }
  }

  const claim = (transferId: string, imported: ImportedTransfer) =>
    json('POST', `file-transfers/${transferId}/claimed`, { workspacePath: imported.path, sha256: imported.sha256 }, RunnerTransferClaimedResponse)

  /** What an earlier import of this transfer made, once the platform knows about it; null when there is nothing whole. */
  async function finished(transferId: string): Promise<ImportedTransfer | null> {
    const entry = await readRecord(transferId)
    if (!entry) return null
    const imported = { path: entry.path, size: entry.size, sha256: entry.sha256 }
    if (entry.state === 'done') return imported
    if (!(await isThere(entry))) {
      await forgetRecord(transferId)
      return null
    }
    try {
      await claim(transferId, imported)
    } catch (error) {
      if (error instanceof PlatformCallError && error.status !== null && error.status < 500) {
        // The platform does not know this transfer any more: a file that nobody is told about does not stay
        await fsRm(entry.path, { force: true }).catch(() => {})
        await forgetRecord(transferId)
      }
      throw error instanceof PlatformCallError ? platformFailure(error, 'import') : error
    }
    writeRecord(transferId, imported, 'done')
    return imported
  }

  /** Whether a folder below the workspace's root really is there, not a link to somewhere else. */
  async function isOurs(root: string, folder: string): Promise<boolean> {
    const [realRoot, realFolder] = await Promise.all([fs.realpath(root), fs.realpath(folder)])
    return isInside(realFolder, realRoot)
  }

  async function settle(workspaceId: string): Promise<void> {
    const root = workspaceRoot(workspaceId)
    if (!root) return
    const uploads = join(root, WORKSPACE_UPLOADS_DIR)
    let left = 0
    const ours = await isOurs(root, uploads).catch(() => false)
    for (const entry of ours ? await fsReaddir(uploads, { withFileTypes: true }).catch(() => []) : []) {
      if (!entry.isDirectory() || importing.has(entry.name)) continue
      const folder = join(uploads, entry.name)
      if (!(await fsReaddir(folder).catch(() => [])).some(name => name.startsWith(HALF_FILE))) continue
      await fs.removeFolder(folder).catch(() => {})
      left++
    }
    let reported = 0
    for (const name of opts.recordsDir ? await fsReaddir(opts.recordsDir).catch(() => []) : []) {
      const transferId = name.replace(/\.json$/, '')
      if (!UUID.test(transferId) || importing.has(transferId)) continue
      const entry = await readRecord(transferId)
      if (!entry || Date.now() - Date.parse(entry.at || '0') > IMPORT_REMEMBERED_MS) {
        await forgetRecord(transferId)
        continue
      }
      if (entry.state !== 'named') continue
      const work = finished(transferId).then(done => { if (!done) throw fail('HANDLER_ERROR', 'not_found', 'The file is not there any more.'); return done }).finally(() => importing.delete(transferId))
      importing.set(transferId, work)
      if (await work.catch(() => null)) reported++
    }
    if (left > 0 || reported > 0) logEvent('runner.file_transfers_settled', { halfFilesRemoved: left, reported })
  }

  function room(ctx: RequestContext, workspaceId: unknown): TransferRoom {
    checkWorkspace(ctx, workspaceId)
    return { freeBytes: opts.diskFull?.() ? 0 : opts.room?.() ?? null, maxBytes: WORKSPACE_UPLOAD_MAX_BYTES }
  }

  async function importUpload(ctx: RequestContext, deps: Pick<HandlerDeps, 'sessionManager'>, workspaceIdArg: unknown, requestArg: unknown): Promise<ImportedTransfer> {
    const workspaceId = checkWorkspace(ctx, workspaceIdArg)
    const request = record(requestArg)
    const transferId = request.transferId
    if (typeof transferId !== 'string' || !UUID.test(transferId)) throw fail('HANDLER_ERROR', 'bad_request', 'An import needs its transfer id.')
    const toFolder = request.folder !== undefined
    if (toFolder ? request.dir !== undefined : request.dir !== undefined && request.dir !== 'uploads') throw fail('HANDLER_ERROR', 'bad_request', 'An import goes to the uploads or to one folder of the workspace.')
    const root = workspaceRoot(workspaceId)
    if (!root) throw fail('HANDLER_ERROR', 'workspace_not_found', 'The workspace is not on this runner.')
    const running = importing.get(transferId)
    if (running) return running
    // The folder as the workspace's own (RUN-10's override has already kept the runner's own out)
    const target = toFolder ? () => openFolder(request.folder, getWorkbenchAllowedDirs(deps as HandlerDeps, workspaceId)) : null
    const work = (async () => {
      const before = await finished(transferId)
      if (before) return before
      if (opts.diskFull?.()) throw diskFull()
      await target?.()
      return queue.run(() => importOnce(root, transferId, target))
    })().finally(() => importing.delete(transferId))
    importing.set(transferId, work)
    return work
  }

  /** Fetches, checks, names and reports one upload. `target` answers the folder it is added to, null for the uploads. */
  async function importOnce(root: string, transferId: string, target: (() => Promise<string>) | null): Promise<ImportedTransfer> {
    const started = performance.now()
    const uploads = join(root, WORKSPACE_UPLOADS_DIR)
    const folder = join(uploads, transferId)
    let written = 0
    let made = false
    let placed: string | null = null
    let held: { at: string; close: () => Promise<void> } | null = null
    try {
      let current = await piece(transferId, 0)
      const size = Number(current.headers.get(TRANSFER_SIZE_HEADER) ?? NaN)
      const sha256 = (current.headers.get(CONTENT_SHA256_HEADER) ?? '').toLowerCase()
      if (!Number.isSafeInteger(size) || size < 0 || !SHA256.test(sha256)) {
        throw fail('TRANSFER_VERIFICATION_FAILED', 'bad_answer', 'The cloud service did not say the upload\'s size and hash.')
      }
      if (size > WORKSPACE_UPLOAD_MAX_BYTES) {
        throw fail('TRANSFER_TOO_LARGE', 'too_large', 'The upload is larger than a workspace takes.', { size, limit: WORKSPACE_UPLOAD_MAX_BYTES })
      }
      const free = opts.room?.() ?? null
      if (free !== null && size > free) throw diskFull()
      const given = decodeName(current.headers.get(TRANSFER_NAME_HEADER))
      const name = target ? folderFileName(given) : uploadFileName(given)
      const path = join(folder, name)
      if (!isInside(path, uploads)) throw fail('HANDLER_ERROR', 'bad_name', 'The upload\'s name would leave the uploads folder.')
      // `.nexgile` or `uploads` made a link to somewhere else must not carry the file out of the workspace
      await fs.mkdir(uploads)
      if (!(await isOurs(root, uploads))) throw fail('HANDLER_ERROR', 'outside_workspace', 'The uploads folder leads outside the workspace.')
      // What a runner that stopped in the middle left of the same transfer
      await fs.removeFolder(folder)
      made = true
      await fs.mkdir(folder)
      const realRoot = await fs.realpath(root)
      // A large file is minutes on its way: it goes into this folder, also when a link stands in its place by then
      held = await holdFolder(folder, place => {
        if (!isInside(place, realRoot)) throw fail('HANDLER_ERROR', 'outside_workspace', 'The uploads folder leads outside the workspace.')
      })
      const temporary = join(held.at, `${HALF_FILE}${randomUUID()}.part`)

      const hash = createHash('sha256')
      const file = await fs.create(temporary)
      try {
        for (;;) {
          const expected = Math.min(partBytes, size - written)
          const { headers, bytes } = current
          const sameFile = headers.get(TRANSFER_SIZE_HEADER) === String(size) && (headers.get(CONTENT_SHA256_HEADER) ?? '').toLowerCase() === sha256
          if (!sameFile || bytes.length !== expected) throw fail('TRANSFER_VERIFICATION_FAILED', 'short_piece', 'A piece of the upload did not arrive whole; import it again.')
          if (opts.diskFull?.()) throw diskFull()
          await file.write(bytes)
          hash.update(bytes)
          written += bytes.length
          if (written >= size) break
          current = await piece(transferId, written)
        }
      } finally {
        await file.close().catch(() => {})
      }
      const got = hash.digest('hex')
      if (got !== sha256) throw fail('TRANSFER_VERIFICATION_FAILED', 'checksum_mismatch', 'The file that arrived is not the one uploaded; upload it again.')
      let imported: ImportedTransfer
      if (target) {
        // The folder is looked at again: a large file is minutes on its way
        const real = await target()
        placed = await placeNew(real, name, async (at, free) => {
          writeRecord(transferId, { path: free, size, sha256 }, 'named')
          await fs.link(temporary, at)
        })
        imported = { path: placed, size, sha256 }
        await fs.removeFolder(folder).catch(() => {})
      } else {
        imported = { path, size, sha256 }
        writeRecord(transferId, imported, 'named')
        await fs.rename(temporary, join(held.at, name))
      }
      await claim(transferId, imported)
      writeRecord(transferId, imported, 'done')
      finish('import', transferId, started, written)
      return imported
    } catch (error) {
      // Nothing of a failed import stays: not the temporary file, not the named one before a refused claim
      if (made) await fs.removeFolder(folder).catch(() => {})
      if (placed) await fsRm(placed, { force: true }).catch(() => {})
      if (made) await forgetRecord(transferId)
      const failure = isDiskFullError(error) ? diskFull()
        : error instanceof PlatformCallError ? platformFailure(error, 'import')
        : error instanceof CodedError ? error
        : fail('HANDLER_ERROR', 'write_failed', `Could not write the upload${(error as NodeJS.ErrnoException)?.code ? ` (${(error as NodeJS.ErrnoException).code})` : ''}.`)
      finish('import', transferId, started, written, failure)
      throw failure
    } finally {
      await held?.close()
    }
  }

  async function exportFile(ctx: RequestContext, deps: Pick<HandlerDeps, 'sessionManager'>, workspaceIdArg: unknown, requestArg: unknown): Promise<ExportedTransfer> {
    const workspaceId = checkWorkspace(ctx, workspaceIdArg)
    const requested = record(requestArg).path
    if (typeof requested !== 'string' || !requested) throw fail('HANDLER_ERROR', 'bad_request', 'An export needs the file\'s path.')
    // The workspace's folders as the editor opens them (RUN-10's override has already kept the runner's own out)
    return withAllowedFile(requested, getWorkbenchAllowedDirs(deps as HandlerDeps, workspaceId), (path, readFrom) => exportAllowed(requester(ctx), path, readFrom)).catch((error: NodeJS.ErrnoException) => {
      throw ['ENOENT', 'ENOTDIR'].includes(error.code ?? '') ? fail('HANDLER_ERROR', 'not_found', 'The file is not there any more.') : error
    })
  }

  /** `readFrom`: a path that stays the file that was allowed. */
  async function exportAllowed(requestedBy: string, path: string, readFrom: string): Promise<ExportedTransfer> {
    let info: { isFile(): boolean; size: number }
    try {
      info = await fs.stat(readFrom)
    } catch {
      throw fail('HANDLER_ERROR', 'not_found', 'The file is not there any more.')
    }
    if (!info.isFile()) throw fail('HANDLER_ERROR', 'not_a_file', 'Only a file can be downloaded.')
    if (info.size > WORKSPACE_DOWNLOAD_MAX_BYTES) {
      throw fail('TRANSFER_TOO_LARGE', 'too_large', 'The file is larger than a download may be.', { size: info.size, limit: WORKSPACE_DOWNLOAD_MAX_BYTES })
    }

    return send(requestedBy, exportFileName(path), info.size, () => fs.openRead(readFrom).catch(() => {
      throw fail('HANDLER_ERROR', 'not_found', 'The file is not there any more.')
    }))
  }

  /** A folder as one .zip file (`folder-zip.ts`), and some names of what is not in it. */
  async function exportFolder(ctx: RequestContext, deps: Pick<HandlerDeps, 'sessionManager'>, workspaceIdArg: unknown, requestArg: unknown): Promise<ExportedFolder> {
    const workspaceId = checkWorkspace(ctx, workspaceIdArg)
    const requested = record(requestArg).path
    if (typeof requested !== 'string' || !requested) throw fail('HANDLER_ERROR', 'bad_request', 'An export needs the folder\'s path.')
    const requestedBy = requester(ctx)
    const { folder, open } = await allowedFolder(requested, getWorkbenchAllowedDirs(deps as HandlerDeps, workspaceId))
    const zip = await planZip(folder, open).catch((error: NodeJS.ErrnoException) => {
      throw error.code === 'ENOENT' ? fail('HANDLER_ERROR', 'not_found', 'The folder is not there any more.')
        : error.code === 'ENOTDIR' ? fail('HANDLER_ERROR', 'not_a_folder', 'Only a folder can be downloaded as a .zip file.') : error
    })
    return { ...await send(requestedBy, exportFileName(`${basename(folder)}.zip`), zip.sizeBytes, async () => readZip(zip, open)), left: zip.left }
  }

  /** Sends the bytes of a file to object storage, as a download for this person. */
  function send(requestedBy: string, fileName: string, size: number, openSource: () => Promise<TransferReadHandle>): Promise<ExportedTransfer> {
    return queue.run(async () => {
      const started = performance.now()
      let transferId = 'none'
      let sent = 0
      const file = await openSource()
      try {
        const created = await json('POST', 'file-transfers', { direction: 'download', fileName, sizeBytes: size, requestedBy }, RunnerTransferCreateResponse, { 'idempotency-key': randomUUID() })
        transferId = created.id
        const whole = createHash('sha256')
        const buffer = new Uint8Array(Math.min(created.partBytes, Math.max(size, 1)))
        for (let part = 1; part <= created.partCount; part++) {
          const length = transferPartLength(size, part, created.partBytes)
          const read = length > 0 ? await file.read(buffer, length, (part - 1) * created.partBytes) : 0
          if (read !== length) throw fail('HANDLER_ERROR', 'file_changed', 'The file changed while it was being sent; download it again.')
          const bytes = buffer.subarray(0, length)
          whole.update(bytes)
          await call('PUT', `file-transfers/${transferId}/parts/${part}`, {
            body: bytes,
            headers: { 'content-type': TRANSFER_CONTENT_TYPE, accept: 'application/json', [CONTENT_SHA256_HEADER]: createHash('sha256').update(bytes).digest('hex') },
            timeoutMs: partTimeoutMs,
          }).then(r => r.body?.cancel())
          sent += length
        }
        if ((await file.size()) !== size) throw fail('HANDLER_ERROR', 'file_changed', 'The file changed while it was being sent; download it again.')
        const done = await json('POST', `file-transfers/${transferId}/complete`, { sha256: whole.digest('hex') }, RunnerTransferCompleteResponse)
        finish('export', transferId, started, sent)
        return { transferId, objectId: done.objectId, sizeBytes: size }
      } catch (error) {
        const failure = error instanceof PlatformCallError ? platformFailure(error, 'export')
          : error instanceof CodedError ? error
          : fail('HANDLER_ERROR', 'read_failed', `Could not read the file${(error as NodeJS.ErrnoException)?.code ? ` (${(error as NodeJS.ErrnoException).code})` : ''}.`)
        finish('export', transferId, started, sent, failure)
        throw failure
      } finally {
        await file.close().catch(() => {})
      }
    })
  }

  return {
    importUpload,
    room,
    settle,
    exportFile,
    exportFolder,
    load: queue.load,
    stop: () => stopping.abort(),
  }
}

/** A route without its transfer id or query, for a log line (`…/file-transfers/:id/parts/:n`). */
function routeForLog(path: string): string {
  return path.split('?')[0]!.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id').replace(/\/parts\/\d+$/, '/parts/:n')
}

/**
 * The channels. Without the platform (a dev runner without `NEXGILE_PLATFORM_URL`) each answers `CAPABILITY_UNAVAILABLE`:
 * large files need object storage.
 */
export function registerFileTransferHandlers(server: RpcServer, deps: Pick<HandlerDeps, 'sessionManager'>, transfers: FileTransfers | null): void {
  const unavailable = () => new CodedError('CAPABILITY_UNAVAILABLE', 'Large files need the cloud service; this runner has none.')
  server.handle(RPC_CHANNELS.file.IMPORT_TRANSFER, async (ctx, workspaceId: unknown, request: unknown) => {
    if (!transfers) throw unavailable()
    return transfers.importUpload(ctx, deps, workspaceId, request)
  })
  server.handle(RPC_CHANNELS.file.TRANSFER_ROOM, (ctx, workspaceId: unknown) => {
    if (!transfers) throw unavailable()
    return transfers.room(ctx, workspaceId)
  })
  server.handle(RPC_CHANNELS.file.EXPORT_TRANSFER, async (ctx, workspaceId: unknown, request: unknown) => {
    if (!transfers) throw unavailable()
    return transfers.exportFile(ctx, deps, workspaceId, request)
  })
  server.handle(RPC_CHANNELS.file.EXPORT_FOLDER, async (ctx, workspaceId: unknown, request: unknown) => {
    if (!transfers) throw unavailable()
    return transfers.exportFolder(ctx, deps, workspaceId, request)
  })
}
