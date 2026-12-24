/**
 * THR-03: the files a project chat message carries (**Attach files**). The app sends paths the
 * person picked; only absolute paths of files that exist are kept, each once, at most
 * `MAX_ATTACHED_FILES`. Anything else is refused, so a message never names a file that is not there.
 *
 * A file pasted into the box with no path of its own (a screenshot) is first written under the
 * project's threads folder (`pasted/`, `savePastedFile`) and attached by that path. A message too long for the
 * coordinator's wake is written there as well (`keepWholeMessage`), so the coordinator reads the rest of it.
 */

import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { sanitizeAssetFilename } from '@nexgile/shared/projects'

export const MAX_ATTACHED_FILES = 20
/** The most one pasted file may weigh. */
export const MAX_PASTED_FILE_BYTES = 25 * 1024 * 1024
/** Where pasted files go, inside the project's threads folder. */
export const PASTED_FILES_DIR = 'pasted'

/**
 * Writes a file pasted into the project chat's box (its contents as base64) to the project's
 * threads folder and returns its path, a name of its own so pastes never overwrite each other.
 */
export function savePastedFile(threadsPath: string, name: unknown, base64: unknown): string {
  if (typeof base64 !== 'string' || base64.length === 0) throw new Error('A pasted file needs its contents')
  const bytes = Buffer.from(base64, 'base64')
  if (bytes.length === 0) throw new Error('The pasted file is empty')
  if (bytes.length > MAX_PASTED_FILE_BYTES) throw new Error('A pasted file takes at most 25 MB')
  // Its last 80 characters (the extension kept): the folder's path plus a long name can pass
  // Windows' 260-character limit.
  const safe = sanitizeAssetFilename(typeof name === 'string' ? name : '').slice(-80) || 'pasted-file'
  const dir = join(threadsPath, PASTED_FILES_DIR)
  mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const path = join(dir, `${stamp}-${randomUUID().slice(0, 6)}-${safe}`)
  writeFileSync(path, bytes)
  return path
}

/** The file that holds the whole text of one message of the project chat. */
function wholeMessageFile(threadsPath: string, entryId: string): string {
  return join(threadsPath, PASTED_FILES_DIR, `message-${sanitizeAssetFilename(entryId)}.txt`)
}

/** Writes a message's whole text to its file (once; again after an edit) and returns the path. */
export function keepWholeMessage(threadsPath: string, entryId: string, text: string): string {
  const path = wholeMessageFile(threadsPath, entryId)
  let kept: string | undefined
  try { kept = readFileSync(path, 'utf-8') } catch { /* not written yet */ }
  if (kept !== text) {
    mkdirSync(join(threadsPath, PASTED_FILES_DIR), { recursive: true })
    writeFileSync(path, text)
  }
  return path
}

/** The message was edited or deleted: its old words go from the disk as they go from the chat. */
export function forgetWholeMessage(threadsPath: string, entryId: string): void {
  rmSync(wholeMessageFile(threadsPath, entryId), { force: true })
}

export function attachedFilesOf(files: unknown): string[] {
  if (files === undefined || files === null) return []
  if (!Array.isArray(files)) throw new Error('Attached files must be a list of paths')
  const kept: string[] = []
  for (const file of files) {
    if (typeof file !== 'string' || !isAbsolute(file)) throw new Error(`Not a file path: ${String(file)}`)
    let isFile = false
    try { isFile = statSync(file).isFile() } catch { /* missing */ }
    if (!isFile) throw new Error(`The attached file is not there: ${file}`)
    if (!kept.includes(file)) kept.push(file)
  }
  if (kept.length > MAX_ATTACHED_FILES) throw new Error(`At most ${MAX_ATTACHED_FILES} files can be attached to a message`)
  return kept
}
