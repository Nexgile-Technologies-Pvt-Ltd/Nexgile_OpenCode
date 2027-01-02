/**
 * `file:uploadToWorkspace` (WEB-02 step 4): a file the person picked in the browser, written into
 * the workspace so the shared screens can go on with a real path (project files, the workbench,
 * a project chat). The desktop never calls it: its file dialogs answer with local paths.
 *
 * Each upload gets a folder of its own, `<workspace root>/.nexgile/uploads/<uuid>/<name>`, so two
 * files with the same name never overwrite each other. The name follows `sanitizeAssetFilename`
 * (no path separators or control characters, no leading dot) and keeps its last 120 characters,
 * extension included. Empty files, contents that decode to nothing and files over the limit are
 * refused before anything is written; a write that fails part way removes what it wrote.
 *
 * With `folder` the file goes into that folder of the workspace instead, under its own name (SHW-8,
 * `files-place.ts`); there an empty file is a file like any other.
 *
 * Uploads stay until the person deletes them or the workspace goes (PLT-07, OPS-07): chats refer to
 * their files by path, so nothing sweeps them. A project's Library copies the file and gives the
 * upload up (`projects/workspace-uploads.ts`).
 */
import { mkdir as fsMkdir, realpath as fsRealpath, rm as fsRm, stat as fsStat, writeFile as fsWriteFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, isAbsolute, join, relative, sep } from 'node:path'
import { sanitizeAssetFilename, WORKSPACE_UPLOADS_DIR } from '@nexgile/shared/projects'
import { CodedError } from '@nexgile/shared/protocol'
import { NEW_FILE } from '@nexgile/shared/utils/open-place'
import { holdFolder } from '../allowed-files'
import { folderFileName, openFolder, placeNew } from './files-place'

/** The uploads folder, relative to the workspace root (RUN-10's `readUserAttachment` override reads only here). */
export { WORKSPACE_UPLOADS_DIR }

/** The longest file name kept (its end, so the extension stays). */
export const UPLOAD_NAME_MAX_CHARS = 120

/** What the tab sends for one file. */
export interface WorkspaceUploadInput {
  name: string
  /** The file's bytes, base64 */
  base64: string
  lastModified?: number
  /** A folder of the workspace that the file is added to (SHW-8); without it the file goes to the uploads */
  folder?: string
}

export type WorkspaceUploadErrorCode = 'bad_input' | 'empty' | 'too_large' | 'outside_workspace' | 'write_failed'

/** A refused or failed upload; `code` says which, the message is for logs and the error toast. */
export class WorkspaceUploadError extends Error {
  constructor(readonly code: WorkspaceUploadErrorCode, message: string, readonly cause?: unknown) {
    super(message)
    this.name = 'WorkspaceUploadError'
  }
}

/** The file operations an upload uses (a test passes a write that fails). */
export interface UploadFileSystem {
  mkdir(path: string, options: { recursive: true }): Promise<unknown>
  writeFile(path: string, data: Uint8Array, options: { flag: string }): Promise<void>
  rm(path: string, options: { recursive?: boolean; force: true }): Promise<void>
  realpath(path: string): Promise<string>
}

const nodeFileSystem: UploadFileSystem = {
  mkdir: (path, options) => fsMkdir(path, options),
  writeFile: (path, data, options) => fsWriteFile(path, data, options),
  rm: (path, options) => fsRm(path, options),
  realpath: path => fsRealpath(path),
}

export interface WriteUploadOptions {
  /** The most bytes one file may have (after decoding) */
  maxBytes: number
  fs?: UploadFileSystem
  /** The upload's folder name */
  folderName?: () => string
}

/** Characters that make a name read differently than it is: `invoice_\u202Egnp.exe` shows as "invoice_exe.png". */
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g

/** The name an upload is written under (the rules of `sanitizeAssetFilename`, its last 120 characters), without bidirectional controls. */
export function uploadFileName(raw: string): string {
  const name = raw.replace(BIDI_CONTROLS, '')
  // sanitizeAssetFilename keeps a name's first 255 characters: hand it the end of a longer one
  return sanitizeAssetFilename(name.length > 255 ? name.slice(-255) : name).slice(-UPLOAD_NAME_MAX_CHARS)
}

function isInside(child: string, parent: string): boolean {
  const rel = relative(parent, child)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) && !rel.split(sep).includes('..')
}

function readInput(input: unknown): WorkspaceUploadInput {
  if (!input || typeof input !== 'object') throw new WorkspaceUploadError('bad_input', 'An upload needs a name and its contents')
  const { name, base64, lastModified } = input as Record<string, unknown>
  if (typeof name !== 'string') throw new WorkspaceUploadError('bad_input', 'An upload needs a file name')
  if (typeof base64 !== 'string') throw new WorkspaceUploadError('bad_input', 'An upload needs its contents')
  return { name, base64, ...(typeof lastModified === 'number' ? { lastModified } : {}) }
}

/**
 * Writes one upload under `<root>/.nexgile/uploads/<uuid>/` and answers its absolute path and size.
 * Throws `WorkspaceUploadError`; nothing stays behind when it does.
 */
export async function writeWorkspaceUpload(root: string, input: unknown, options: WriteUploadOptions): Promise<{ path: string; bytes: number }> {
  const fs = options.fs ?? nodeFileSystem
  const { name, base64 } = readInput(input)
  // Refuse a body far over the limit before decoding it (4 base64 characters carry 3 bytes)
  if (base64.length > Math.ceil(options.maxBytes / 3) * 4 + 4) {
    throw new WorkspaceUploadError('too_large', `The file is larger than ${options.maxBytes} bytes`)
  }
  if (base64.length === 0) throw new WorkspaceUploadError('empty', 'The file is empty')
  const bytes = Buffer.from(base64, 'base64')
  if (bytes.length === 0) throw new WorkspaceUploadError('empty', 'The file\'s contents decode to nothing')
  if (bytes.length > options.maxBytes) throw new WorkspaceUploadError('too_large', `The file is larger than ${options.maxBytes} bytes`)

  const uploads = join(root, WORKSPACE_UPLOADS_DIR)
  const folder = join(uploads, (options.folderName ?? randomUUID)())
  const path = join(folder, uploadFileName(name))
  if (!isInside(path, uploads)) throw new WorkspaceUploadError('outside_workspace', 'The upload would land outside the workspace')

  try {
    await fs.mkdir(folder, { recursive: true })
  } catch (error) {
    throw new WorkspaceUploadError('write_failed', `Could not make the upload folder: ${(error as Error).message}`, error)
  }
  try {
    // `.nexgile` or `uploads` made a link to somewhere else must not carry the file out of the workspace
    const realRoot = await fs.realpath(root)
    const held = await holdFolder(folder, place => {
      if (!isInside(place, realRoot)) throw new WorkspaceUploadError('outside_workspace', 'The uploads folder leads outside the workspace')
    })
    try {
      await fs.writeFile(join(held.at, basename(path)), bytes, { flag: NEW_FILE })
    } finally {
      await held.close()
    }
  } catch (error) {
    // A write that failed part way (ENOSPC, EIO) leaves no file and no empty folder
    await fs.rm(folder, { recursive: true, force: true }).catch(() => {})
    if (error instanceof WorkspaceUploadError) throw error
    const code = (error as NodeJS.ErrnoException).code
    throw new WorkspaceUploadError('write_failed', `Could not write the upload${code ? ` (${code})` : ''}`, error)
  }
  return { path, bytes: bytes.length }
}

/**
 * Adds one file to a folder of the workspace, under its own name or the next free one (`files-place.ts`), and answers its
 * path and size. A write that fails part way leaves nothing behind.
 */
export async function addFileToFolder(input: unknown, options: { maxBytes: number; allowedDirs: string[] }): Promise<{ path: string; bytes: number }> {
  const { name, base64 } = readInput(input)
  if (base64.length > Math.ceil(options.maxBytes / 3) * 4 + 4) throw new WorkspaceUploadError('too_large', `The file is larger than ${options.maxBytes} bytes`)
  const bytes = Buffer.from(base64, 'base64')
  if (bytes.length === 0 && base64.length > 0) throw new WorkspaceUploadError('bad_input', 'The file\'s contents decode to nothing')
  if (bytes.length > options.maxBytes) throw new WorkspaceUploadError('too_large', `The file is larger than ${options.maxBytes} bytes`)
  const folder = await openFolder((input as { folder?: unknown }).folder, options.allowedDirs)
  const path = await placeNew(folder, folderFileName(name), async target => {
    try {
      await fsWriteFile(target, bytes, { flag: NEW_FILE })
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'EEXIST') throw error
      await fsRm(target, { force: true }).catch(() => {})
      if (code === 'ENOSPC' || code === 'EDQUOT') throw new CodedError('DISK_FULL', 'The disk has no room for the file', { reason: 'disk_full' })
      throw new WorkspaceUploadError('write_failed', `Could not write the file${code ? ` (${code})` : ''}`, error)
    }
  })
  return { path, bytes: bytes.length }
}

/**
 * A file that lies in the uploads of this workspace already; null for every other place. A file that is too large for one message goes there in parts, and the
 * message then names it.
 */
export async function uploadedFile(root: string, path: unknown): Promise<{ path: string; size: number } | null> {
  if (typeof path !== 'string' || !isAbsolute(path)) return null
  try {
    const uploads = await fsRealpath(join(root, WORKSPACE_UPLOADS_DIR))
    const real = await fsRealpath(path)
    const info = await fsStat(real)
    return real.startsWith(uploads + sep) && info.isFile() ? { path: real, size: info.size } : null
  } catch {
    return null
  }
}
