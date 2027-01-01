/**
 * A file that a person adds to a folder of the workspace, from the Explorer in the browser (SHW-8). It gets the name it
 * had on the person's computer; where that name is taken it becomes `name (2).ext`, so nothing is ever overwritten. The
 * folder has to be one of the workspace's own, and neither Git's own folder nor the app's settings (`.git`, `.nexgile`):
 * what stands there runs or decides something, and is not a place for a file that was dropped on a tree.
 *
 * Used by `file:uploadToWorkspace` (files that fit in one message) and by the cloud runner's `file:importTransfer` (larger
 * ones), so both follow the same rules.
 */
import { realpath, stat } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, normalize, sep } from 'node:path'
import { CodedError } from '@nexgile/shared/protocol'
import { holdFolder } from '../allowed-files'
import { isSensitivePath, validateFilePath } from '../utils'

/** The longest name that a file system keeps, in bytes. */
export const FOLDER_NAME_MAX_BYTES = 255
/** How many names are tried when a name is taken: `a.txt`, `a (2).txt`, … */
const NAMES_TRIED = 999
/** Folders that no added file goes into, whatever is below them. */
const CLOSED_FOLDERS = new Set(['.git', '.nexgile'])
/** Control characters, separators, and characters that make a name read differently than it is. */
// eslint-disable-next-line no-control-regex
const NOT_IN_A_NAME = /[\\/\u0000-\u001f\u007f\u202A-\u202E\u2066-\u2069]/g

export type PlaceErrorCode = 'bad_folder' | 'closed_folder' | 'bad_name' | 'too_many_names'

/** A folder or a name that no file is written to; `reason` is what the page chooses its words by. */
export class PlaceError extends CodedError {
  constructor(readonly reason: PlaceErrorCode, message: string) {
    super('HANDLER_ERROR', message, { reason })
    this.name = 'PlaceError'
  }
}

const bytesOf = (text: string) => Buffer.byteLength(text, 'utf8')

/** `name` with `mark` before its extension, its first part cut so that the whole fits a file system. */
function fitted(name: string, mark: string): string {
  const cut = extname(name)
  const extension = bytesOf(cut) <= 32 ? cut : ''
  let first = [...(extension ? name.slice(0, -extension.length) : name)]
  while (first.length > 1 && bytesOf(first.join('') + mark + extension) > FOLDER_NAME_MAX_BYTES) first = first.slice(0, -1)
  return first.join('') + mark + extension
}

/** The name an added file gets: its own, without separators, control characters and marks that turn the direction of the text. */
export function folderFileName(raw: string): string {
  const given = basename(raw.replace(/\\/g, '/')).replace(NOT_IN_A_NAME, '').trim()
  // Far too long to be a name: its start and its extension are enough to cut the rest from
  const name = given.length > 1000 ? given.slice(0, 900) + extname(given).slice(0, 32) : given
  if (!name || name === '.' || name === '..' || CLOSED_FOLDERS.has(name.toLowerCase())) throw new PlaceError('bad_name', 'A file with this name is not added')
  return fitted(name, '')
}

/** The folder's real path, when files may be added to it. */
export async function openFolder(folder: unknown, allowedDirs: string[]): Promise<string> {
  if (typeof folder !== 'string' || !isAbsolute(folder)) throw new PlaceError('bad_folder', 'A file is added to a folder of the workspace')
  await validateFilePath(folder, allowedDirs)
  const real = await realpath(normalize(folder)).catch(() => null)
  if (!real || !(await stat(real)).isDirectory()) throw new PlaceError('bad_folder', 'The folder is not there any more')
  // Reading is allowed in a few more places (the home folder, the temporary one); a file is only added to the workspace's own
  const own = await Promise.all(allowedDirs.map(dir => realpath(dir).catch(() => dir)))
  if (!own.some(dir => real === dir || real.startsWith(dir.endsWith(sep) ? dir : dir + sep))) throw new PlaceError('bad_folder', 'A file is added to a folder of the workspace')
  if (real.split(sep).some(part => CLOSED_FOLDERS.has(part.toLowerCase()))) throw new PlaceError('closed_folder', 'Files are not added to this folder')
  return real
}

/**
 * Finds the first free name for `name` in `folder` (its real path, from `openFolder`) and puts the file there. `put` makes the file by the path `at`,
 * which leads into this folder also when a link stands in its place by now, and fails with `EEXIST` when the name is taken (a `link` or a write with
 * `wx`), so two files of the same name that arrive together both stay.
 */
export async function placeNew(folder: string, name: string, put: (at: string, path: string) => Promise<void>): Promise<string> {
  const held = await holdFolder(folder, place => {
    if (place !== folder) throw new PlaceError('bad_folder', 'The folder is not there any more')
  })
  try {
    for (let n = 1; n <= NAMES_TRIED; n++) {
      const as = n === 1 ? name : fitted(name, ` (${n})`)
      const path = join(folder, as)
      if (isSensitivePath(path)) throw new PlaceError('bad_name', 'A file with this name is not added')
      try {
        await put(join(held.at, as), path)
        return path
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
  } finally {
    await held.close()
  }
  throw new PlaceError('too_many_names', 'Too many files have this name')
}
