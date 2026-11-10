/**
 * `#folder <path>`: a folder's file list and the contents of its text files, within a budget.
 */

import { realpathSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import type { ResolvedChatContext } from '@nexgile/shared/protocol'
import { gitTopLevel, isDirectory, listFiles, readTextFile, resolveUserPath } from './files'
import { ignoredFilesNote, ignoredTargetMessage, type ContextIgnore } from './ignore'

export interface FolderContextOptions {
  /** Most files listed */
  maxFiles?: number
  /** Most characters of file contents in total */
  maxContentChars?: number
  /** Most bytes read from one file */
  maxFileBytes?: number
  /** The agent ignore files: excluded files are neither listed nor read */
  ignore?: ContextIgnore
}

export async function resolveFolderContext(
  argument: string | undefined,
  baseDir: string | undefined,
  options: FolderContextOptions = {},
): Promise<ResolvedChatContext> {
  if (!argument?.trim()) throw new Error('Add a folder after #folder, for example #folder src')
  const maxFiles = options.maxFiles ?? 2000
  const maxContentChars = options.maxContentChars ?? 120_000
  const maxFileBytes = options.maxFileBytes ?? 32 * 1024

  const dir = resolveUserPath(argument, baseDir)
  if (!(await isDirectory(dir))) throw new Error(`Folder not found: ${dir}`)

  // The folder's own repository may have its own ignore files (a folder outside the session's).
  const top = options.ignore ? await gitTopLevel(dir) : null
  const ignore = options.ignore && top ? options.ignore.withRoot(top) : options.ignore
  const folderMatch = ignore?.checkRead(dir, true)
  if (folderMatch) throw new Error(ignoredTargetMessage(`#folder ${argument.trim()}`, folderMatch))

  // A folder reached through a link is checked at its real place too (`linked-secret` -> `secret`).
  const realDir = ignore ? realPathOr(dir) : dir
  const excluded = ignore
    ? (path: string, isDir: boolean) => ignore.check(path, isDir) !== null
      || (realDir !== dir && ignore.check(join(realDir, relative(dir, path)), isDir) !== null)
    : undefined
  const listing = await listFiles(dir, maxFiles, excluded)
  if (listing.files.length === 0 && listing.excluded > 0) {
    // `secret/**` excludes everything inside the folder but not the folder itself.
    throw new Error(`Everything in #folder ${argument.trim()} is excluded by the agent ignore files, so nothing was added. Files they exclude are never sent to the model.`)
  }
  const lines: string[] = []
  lines.push(`Folder: ${dir}`)
  lines.push(`Files: ${listing.files.length}${listing.truncated ? '+ (list cut)' : ''}${listing.gitAware ? ' (ignored files left out)' : ''}`)
  lines.push('')
  lines.push(...listing.files)
  if (listing.excluded > 0) lines.push(ignoredFilesNote(listing.excluded))

  let used = 0
  const skipped: string[] = []
  const contents: string[] = []
  for (const file of listing.files) {
    if (used >= maxContentChars) {
      skipped.push(file)
      continue
    }
    // By its real path too: a link in the folder may point at an ignored file.
    if (ignore && (ignore.checkRead(join(dir, file), false) || excluded?.(join(dir, file), false))) continue
    const read = await readTextFile(join(dir, file), maxFileBytes)
    if (!read) continue // binary or unreadable
    const room = maxContentChars - used
    const text = read.text.length > room ? read.text.slice(0, room) : read.text
    const cut = read.cut || text.length < read.text.length
    contents.push(`--- ${file}${cut ? ' (cut)' : ''} ---\n${text}`)
    used += text.length
  }
  if (contents.length > 0) {
    lines.push('', ...contents)
  }
  if (skipped.length > 0) {
    lines.push('', `[Contents of ${skipped.length} more file(s) left out to keep the prompt small; read them by path if needed.]`)
  }

  const name = basename(dir) || dir
  return {
    label: `${name}/ (${listing.files.length}${listing.truncated ? '+' : ''} ${listing.files.length === 1 && !listing.truncated ? 'file' : 'files'})`,
    body: lines.join('\n'),
    attrs: { path: dir },
  }
}

function realPathOr(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return path
  }
}
