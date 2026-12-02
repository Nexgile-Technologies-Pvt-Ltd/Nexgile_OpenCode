/**
 * One read limit for every file read the web host makes (WEB-09 step 2).
 *
 * A file comes from the runner inside one WebSocket answer, as base64 inside JSON, and a message
 * over the gateway's limit ends the connection (PLT-08). So the web host asks `file:stat` first
 * and reads only what one answer carries: `maxAttachmentBytes` of the handshake's
 * `maxMessageBytes` (70%, about 11.7 MB on the 16 MiB gateway), the composer's attachment limit.
 * Over it, `readFileBinary`, `readFileDataUrl` and `readFile` reject with `HostFileTooLargeError`
 * (`code: 'file_too_large'`, the size and the limit), which the preview overlays show as their
 * too-large state (`fileTooLargeOf`, `@nexgile/ui`'s `OverlayLoadError`) and the file opener as a
 * notice, and no request carries the file. WEB-14 raises it with transfers over HTTP.
 *
 * A file that grows between the stat and the read is refused by the runner itself
 * (`TRANSFER_TOO_LARGE`, server-core's answer-size check), which is answered the same way.
 * A runner without `file:stat` (older) is read as before. The desktop is not touched: only the web
 * host wraps these methods.
 *
 * With the platform behind the page (WEB-14), a file over the limit can still be downloaded through
 * object storage (`large-files.ts`): the error then says so (`downloadable`, up to
 * `WORKSPACE_DOWNLOAD_MAX_BYTES`), and `readFileBinary` (the PDF preview) reads a file up to
 * `WORKSPACE_PREVIEW_MAX_BYTES` that way instead of refusing it; above that the preview keeps the
 * too-large state, with that limit, and Download.
 *
 * Observability: a `file_too_large` breadcrumb (kind and size in MB) and a `file_read_failed` one
 * (the RPC error code) with `area: 'files'`, never a path or a file name.
 */
import { WORKSPACE_DOWNLOAD_MAX_BYTES, WORKSPACE_PREVIEW_MAX_BYTES } from '@nexgile/platform-client'
import { i18n } from '@nexgile/shared/i18n'
import {
  DEFAULT_MAX_MESSAGE_BYTES,
  FILE_TOO_LARGE,
  formatAttachmentBytes,
  maxAttachmentBytes,
  type FileStat,
  type FileTooLargeDetail,
} from '@nexgile/shared/protocol'

/** What a too-large file was going to be used for (the breadcrumb's `kind`). */
export type FileUse = 'preview' | 'download' | 'export'

/** The most one read carries, from the runner's message limit (the default before a handshake). */
export function readLimitBytes(maxMessageBytes: number | undefined): number {
  const limit = typeof maxMessageBytes === 'number' && Number.isFinite(maxMessageBytes) && maxMessageBytes > 0 ? maxMessageBytes : DEFAULT_MAX_MESSAGE_BYTES
  return maxAttachmentBytes(limit)
}

const MESSAGE_KEYS: Record<FileUse, string> = {
  preview: 'web.files.tooLargeToPreview',
  download: 'web.files.tooLargeToDownload',
  export: 'web.files.exportTooLarge',
}

export class HostFileTooLargeError extends Error implements FileTooLargeDetail {
  readonly code = FILE_TOO_LARGE
  constructor(
    readonly size: number,
    readonly limit: number,
    readonly use: FileUse,
    /** Whether it can still be downloaded another way (WEB-14) */
    readonly downloadable = false,
  ) {
    super(i18n.t(MESSAGE_KEYS[use], { size: formatAttachmentBytes(size), limit: formatAttachmentBytes(limit) }))
    this.name = 'HostFileTooLargeError'
  }
}

/** A breadcrumb for the crash reporter (only codes and rounded sizes). */
export interface FileBreadcrumb {
  message: 'file_too_large' | 'file_read_failed' | 'file_transfer_failed'
  data: Record<string, string | number>
}

export const errorCodeOf = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && code ? code : 'unknown'
}

/** Rounded to whole MB (1,000,000 bytes), so a breadcrumb never tells a file by its size. */
export const sizeMb = (bytes: number): number => Math.round(bytes / 1_000_000)

export interface LimitedReadDeps {
  stat(path: string): Promise<FileStat>
  /** Whether the runner answers `file:stat` (an older one does not: reads go as before) */
  canStat(): boolean
  readBinary(path: string): Promise<Uint8Array>
  readDataUrl(path: string): Promise<string>
  readText(path: string): Promise<string>
  /** The handshake's `maxMessageBytes` */
  maxMessageBytes(): number | undefined
  breadcrumb(crumb: FileBreadcrumb): void
  /**
   * WEB-14's transfers through object storage, when the page has the platform behind it: a read of
   * a larger file into memory (up to `WORKSPACE_PREVIEW_MAX_BYTES`), and whether a large file can be
   * downloaded
   */
  large?: () => { readLarge(path: string): Promise<Uint8Array> } | undefined
}

export interface LimitedReads {
  readFileBinary(path: string): Promise<Uint8Array>
  readFileDataUrl(path: string): Promise<string>
  readFile(path: string): Promise<string>
  /** The read limit now */
  limit(): number
  /** The file's stat, or null when the runner cannot say (no size check, nothing noted) */
  stat(path: string): Promise<FileStat | null>
  /**
   * The file's stat when one read carries it; rejects with `HostFileTooLargeError` over the limit
   * (null when the runner cannot say: read it as before).
   */
  check(path: string, use: FileUse): Promise<FileStat | null>
  /**
   * Runs a read after `check` (or after the `checked` stat the caller already has), mapping the
   * runner's own too-large answer and noting failures.
   */
  read<T>(path: string, use: FileUse, read: () => Promise<T>, checked?: FileStat | null): Promise<T>
}

export function createLimitedReads(deps: LimitedReadDeps): LimitedReads {
  const limit = () => readLimitBytes(deps.maxMessageBytes())

  const tooLarge = (size: number, use: FileUse, shownLimit = limit()) => {
    const error = new HostFileTooLargeError(size, shownLimit, use, deps.large?.() !== undefined && size <= WORKSPACE_DOWNLOAD_MAX_BYTES)
    deps.breadcrumb({ message: 'file_too_large', data: { area: 'files', kind: use, sizeMb: sizeMb(size) } })
    return error
  }

  const check = async (path: string, use: FileUse): Promise<FileStat | null> => {
    if (!deps.canStat()) return null
    const found = await deps.stat(path)
    if (found.kind === 'file' && found.size > limit()) throw tooLarge(found.size, use)
    return found
  }

  const read = async <T>(path: string, use: FileUse, run: () => Promise<T>, checked?: FileStat | null): Promise<T> => {
    let found: FileStat | null
    try {
      found = checked !== undefined ? checked : await check(path, use)
    } catch (error) {
      if (!(error instanceof HostFileTooLargeError)) deps.breadcrumb({ message: 'file_read_failed', data: { area: 'files', code: errorCodeOf(error) } })
      throw error
    }
    try {
      return await run()
    } catch (error) {
      // It grew past the limit after the stat: the runner refused to send it
      if (errorCodeOf(error) === 'TRANSFER_TOO_LARGE') throw tooLarge(Math.max(found?.size ?? 0, limit() + 1), use)
      deps.breadcrumb({ message: 'file_read_failed', data: { area: 'files', code: errorCodeOf(error) } })
      throw error
    }
  }

  // A preview over the limit through object storage (WEB-14), up to its own limit
  const readFileBinary = async (path: string): Promise<Uint8Array> => {
    const large = deps.large?.()
    if (!large || !deps.canStat()) return read(path, 'preview', () => deps.readBinary(path))
    let found: FileStat
    try {
      found = await deps.stat(path)
    } catch {
      // `read` asks again and notes the failure
      return read(path, 'preview', () => deps.readBinary(path))
    }
    if (found.kind !== 'file' || found.size <= limit()) return read(path, 'preview', () => deps.readBinary(path), found)
    if (found.size > WORKSPACE_PREVIEW_MAX_BYTES) throw tooLarge(found.size, 'preview', WORKSPACE_PREVIEW_MAX_BYTES)
    try {
      return await large.readLarge(path)
    } catch (error) {
      deps.breadcrumb({ message: 'file_transfer_failed', data: { area: 'files', direction: 'download', phase: 'read', code: errorCodeOf(error), sizeMb: sizeMb(found.size) } })
      throw error
    }
  }

  return {
    limit,
    stat: path => (deps.canStat() ? deps.stat(path) : Promise.resolve(null)),
    check,
    read,
    readFileBinary,
    readFileDataUrl: path => read(path, 'preview', () => deps.readDataUrl(path)),
    readFile: path => read(path, 'preview', () => deps.readText(path)),
  }
}
