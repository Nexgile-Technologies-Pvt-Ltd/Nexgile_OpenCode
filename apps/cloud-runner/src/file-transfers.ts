/**
 * Files larger than one gateway message, between a person's browser and the workspace (WEB-14 step 5). The bytes go
 * through object storage and PLT-15's internal API; the gateway carries only the two calls below.
 *
 * - `file:importTransfer(workspaceId, { transferId, dir: 'uploads' }) => { path, size, sha256 }` (editor): the browser
 *   put the file in object storage and it passed `storage.verify`. The runner reads it piece by piece
 *   (`GET …/file-transfers/:id/content?offset=n`, at most `TRANSFER_PART_BYTES` each), writes it to a hidden temporary
 *   file in `<workspace root>/.nexgile/uploads/<uuid>/` while hashing it, checks the size and the SHA-256 against the
 *   ones the platform declares, renames it to its name (WEB-02's rules, `uploadFileName`), and reports
 *   `POST …/claimed`, after which the platform deletes the object. Anything that fails removes the folder, so no
 *   partial file stays. A full volume (`ENOSPC`, `EDQUOT`, or RUN-09's watcher at 95%) answers `DISK_FULL` with
 *   `reason: 'disk_full'`.
 * - `file:exportTransfer(workspaceId, { path }) => { transferId, objectId, sizeBytes }` (viewer): a regular file inside
 *   the workspace's folders (`validateFilePath` here, RUN-10's confinement override before it), at most
 *   `WORKSPACE_DOWNLOAD_MAX_BYTES` (else `TRANSFER_TOO_LARGE`). The runner creates a download for the person who asked
 *   (`principal.sub`, or the person a platform caller acts for), sends parts 1..n with `PUT …/parts/:n` (each with its
 *   own SHA-256), then `POST …/complete` with the whole file's SHA-256; the browser then asks PLT-17 for a signed URL.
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
import { mkdir as fsMkdir, open as fsOpen, realpath as fsRealpath, rename as fsRename, rm as fsRm, stat as fsStat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { WORKSPACE_DOWNLOAD_MAX_BYTES, WORKSPACE_UPLOAD_MAX_BYTES } from '@nexgile/platform-client'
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
import { validateFilePath, type HandlerDeps } from '@nexgile/server-core/handlers'
import { getWorkbenchAllowedDirs } from '@nexgile/server-core/handlers/rpc/workbench'
import { uploadFileName, WORKSPACE_UPLOADS_DIR } from '@nexgile/server-core/handlers/rpc/files-upload'
import type { RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { CodedError, RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { z } from 'zod'
import { isInside } from './config.ts'
import { DISK_FULL_MESSAGE } from './disk-watch.ts'
import { logEvent } from './log.ts'
import { errorCode, INTERNAL_RUNNER_PREFIX } from './platform-api.ts'

/** Transfers that move bytes at once on one runner. */
export const TRANSFERS_RUNNING = 2
/** Transfers that wait for one of those; one more answers `busy`. */
export const TRANSFERS_WAITING = 8

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SHA256 = /^[0-9a-f]{64}$/

/** What `file:importTransfer` answers. */
export interface ImportedTransfer {
  path: string
  size: number
  sha256: string
}

/** What `file:exportTransfer` answers. */
export interface ExportedTransfer {
  transferId: string
  objectId: string
  sizeBytes: number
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
  /** Removes a folder and what is in it; a missing one is fine. */
  removeFolder(path: string): Promise<void>
}

export const nodeTransferFileSystem: TransferFileSystem = {
  mkdir: path => fsMkdir(path, { recursive: true }),
  realpath: path => fsRealpath(path),
  async create(path) {
    const handle = await fsOpen(path, 'wx', 0o644)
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
  /** The engine workspace's folder (default: `getWorkspaceByNameOrId(id).rootPath`). */
  workspaceRoot?: (workspaceId: string) => string | null
  fs?: TransferFileSystem
  /** An upload's folder name (default a random UUID). */
  folderName?: () => string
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
  importUpload(ctx: RequestContext, workspaceId: unknown, request: unknown): Promise<ImportedTransfer>
  exportFile(ctx: RequestContext, deps: Pick<HandlerDeps, 'sessionManager'>, workspaceId: unknown, request: unknown): Promise<ExportedTransfer>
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
  const folderName = opts.folderName ?? randomUUID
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

  async function importUpload(ctx: RequestContext, workspaceIdArg: unknown, requestArg: unknown): Promise<ImportedTransfer> {
    const workspaceId = checkWorkspace(ctx, workspaceIdArg)
    const request = record(requestArg)
    const transferId = request.transferId
    if (typeof transferId !== 'string' || !UUID.test(transferId)) throw fail('HANDLER_ERROR', 'bad_request', 'An import needs its transfer id.')
    if (request.dir !== undefined && request.dir !== 'uploads') throw fail('HANDLER_ERROR', 'bad_request', 'An import goes to the uploads folder only.')
    const root = workspaceRoot(workspaceId)
    if (!root) throw fail('HANDLER_ERROR', 'workspace_not_found', 'The workspace is not on this runner.')
    if (opts.diskFull?.()) throw diskFull()

    return queue.run(async () => {
      const started = performance.now()
      const uploads = join(root, WORKSPACE_UPLOADS_DIR)
      const folder = join(uploads, folderName())
      let written = 0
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
        const name = uploadFileName(decodeName(current.headers.get(TRANSFER_NAME_HEADER)))
        const path = join(folder, name)
        const temporary = join(folder, `.import-${randomUUID()}.part`)
        if (!isInside(path, uploads)) throw fail('HANDLER_ERROR', 'bad_name', 'The upload\'s name would leave the uploads folder.')
        await fs.mkdir(folder)
        // `.nexgile` or `uploads` made a link to somewhere else must not carry the file out of the workspace
        const [realRoot, realFolder] = await Promise.all([fs.realpath(root), fs.realpath(folder)])
        if (!isInside(realFolder, realRoot)) throw fail('HANDLER_ERROR', 'outside_workspace', 'The uploads folder leads outside the workspace.')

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
        await fs.rename(temporary, path)
        await json('POST', `file-transfers/${transferId}/claimed`, { workspacePath: path, sha256 }, RunnerTransferClaimedResponse)
        finish('import', transferId, started, written)
        return { path, size, sha256 }
      } catch (error) {
        // Nothing of a failed import stays: not the temporary file, not the renamed one before a refused claim
        await fs.removeFolder(folder).catch(() => {})
        const failure = isDiskFullError(error) ? diskFull()
          : error instanceof PlatformCallError ? platformFailure(error, 'import')
          : error instanceof CodedError ? error
          : fail('HANDLER_ERROR', 'write_failed', `Could not write the upload${(error as NodeJS.ErrnoException)?.code ? ` (${(error as NodeJS.ErrnoException).code})` : ''}.`)
        finish('import', transferId, started, written, failure)
        throw failure
      }
    })
  }

  async function exportFile(ctx: RequestContext, deps: Pick<HandlerDeps, 'sessionManager'>, workspaceIdArg: unknown, requestArg: unknown): Promise<ExportedTransfer> {
    const workspaceId = checkWorkspace(ctx, workspaceIdArg)
    const requested = record(requestArg).path
    if (typeof requested !== 'string' || !requested) throw fail('HANDLER_ERROR', 'bad_request', 'An export needs the file\'s path.')
    // The workspace's folders as the editor opens them (RUN-10's override has already kept the runner's own out)
    const path = await validateFilePath(requested, getWorkbenchAllowedDirs(deps as HandlerDeps, workspaceId))
    let info: { isFile(): boolean; size: number }
    try {
      info = await fs.stat(path)
    } catch {
      throw fail('HANDLER_ERROR', 'not_found', 'The file is not there any more.')
    }
    if (!info.isFile()) throw fail('HANDLER_ERROR', 'not_a_file', 'Only a file can be downloaded.')
    if (info.size > WORKSPACE_DOWNLOAD_MAX_BYTES) {
      throw fail('TRANSFER_TOO_LARGE', 'too_large', 'The file is larger than a download may be.', { size: info.size, limit: WORKSPACE_DOWNLOAD_MAX_BYTES })
    }
    const requestedBy = requester(ctx)

    return queue.run(async () => {
      const started = performance.now()
      let transferId = 'none'
      let sent = 0
      const file = await fs.openRead(path).catch(() => {
        throw fail('HANDLER_ERROR', 'not_found', 'The file is not there any more.')
      })
      try {
        const size = info.size
        const created = await json('POST', 'file-transfers', { direction: 'download', fileName: exportFileName(path), sizeBytes: size, requestedBy }, RunnerTransferCreateResponse, { 'idempotency-key': randomUUID() })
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
    exportFile,
    load: queue.load,
    stop: () => stopping.abort(),
  }
}

/** A route without its transfer id or query, for a log line (`…/file-transfers/:id/parts/:n`). */
function routeForLog(path: string): string {
  return path.split('?')[0]!.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id').replace(/\/parts\/\d+$/, '/parts/:n')
}

/**
 * The two channels. Without the platform (a dev runner without `NEXGILE_PLATFORM_URL`) both answer
 * `CAPABILITY_UNAVAILABLE`: large files need object storage.
 */
export function registerFileTransferHandlers(server: RpcServer, deps: Pick<HandlerDeps, 'sessionManager'>, transfers: FileTransfers | null): void {
  const unavailable = () => new CodedError('CAPABILITY_UNAVAILABLE', 'Large files need the cloud service; this runner has none.')
  server.handle(RPC_CHANNELS.file.IMPORT_TRANSFER, async (ctx, workspaceId: unknown, request: unknown) => {
    if (!transfers) throw unavailable()
    return transfers.importUpload(ctx, workspaceId, request)
  })
  server.handle(RPC_CHANNELS.file.EXPORT_TRANSFER, async (ctx, workspaceId: unknown, request: unknown) => {
    if (!transfers) throw unavailable()
    return transfers.exportFile(ctx, deps, workspaceId, request)
  })
}
