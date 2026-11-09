/**
 * `#folder <path>`: a folder's file list and the contents of its text files, within a budget.
 */

import { basename, join } from 'node:path'
import type { ResolvedChatContext } from '@nexgile/shared/protocol'
import { isDirectory, listFiles, readTextFile, resolveUserPath } from './files'

export interface FolderContextOptions {
  /** Most files listed */
  maxFiles?: number
  /** Most characters of file contents in total */
  maxContentChars?: number
  /** Most bytes read from one file */
  maxFileBytes?: number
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

  const listing = await listFiles(dir, maxFiles)
  const lines: string[] = []
  lines.push(`Folder: ${dir}`)
  lines.push(`Files: ${listing.files.length}${listing.truncated ? '+ (list cut)' : ''}${listing.gitAware ? ' (ignored files left out)' : ''}`)
  lines.push('')
  lines.push(...listing.files)

  let used = 0
  const skipped: string[] = []
  const contents: string[] = []
  for (const file of listing.files) {
    if (used >= maxContentChars) {
      skipped.push(file)
      continue
    }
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
