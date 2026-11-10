/**
 * THR-03: the files a project chat message carries (**Attach files**). The app sends paths the
 * person picked; only absolute paths of files that exist are kept, each once, at most
 * `MAX_ATTACHED_FILES`. Anything else is refused, so a message never names a file that is not there.
 */

import { statSync } from 'node:fs'
import { isAbsolute } from 'node:path'

export const MAX_ATTACHED_FILES = 20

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
