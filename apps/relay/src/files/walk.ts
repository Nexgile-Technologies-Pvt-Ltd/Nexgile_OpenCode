/**
 * SRC-10 (#913): the files below a folder, in one fixed order, some at a time. Nothing of a walk is kept between two calls: the last path
 * of one is where the next goes on, also after a restart or when files came and went meanwhile.
 *
 * Links and junctions are not followed, so nothing outside the folder is read. What an office program or a system leaves beside
 * the files is no file of anybody's. A folder that the account may not open is skipped, as if it were not there; when the file
 * server does not answer the walk ends with an error, because a file that was not seen would count as deleted.
 */
import { lstat, readdir } from 'node:fs/promises'
import { join, toNamespacedPath } from 'node:path'
import { ConnectorError } from '../../../platform-api/src/knowledge/connectors/connector.ts'

export interface Walked {
  /** From the folder, with `/`. */
  path: string
  size: number
  modifiedAt: Date
  /** `numberOf` it. */
  number: string | null
}

/** Not there any more, or not for us. */
const MISSING = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'])
const LEFT_BEHIND = /^(?:~\$.*|\.~lock\..*#|\.DS_Store|\._.*|Thumbs\.db|desktop\.ini|.*\.tmp)$/i
const NO_FOLDERS = /^(?:\$RECYCLE\.BIN|System Volume Information|~snapshot|\.snapshot|\.Trash.*|lost\+found)$/i

/** The path as the file system takes it; Windows reads longer ones than 260 characters only in this form. */
export const onDisk = (root: string, path: string): string => toNamespacedPath(join(root, ...path.split('/')))
export const codeOf = (err: unknown): string => String((err as NodeJS.ErrnoException | null)?.code ?? '')
export const isMissing = (err: unknown): boolean => MISSING.has(codeOf(err))

/** The file system's own id, with the moment the file was made: some give the id of a deleted file to a new one. */
export const numberOf = (info: { ino: bigint; birthtimeNs: bigint }): string | null => (info.ino > 0n ? `${info.ino}:${info.birthtimeNs}` : null)

interface Child {
  name: string
  folder: boolean
}

/** The entries of a folder in the order of their names: one with a `/` after a folder's keeps the order of the paths. */
async function childrenOf(root: string, folder: string): Promise<Child[]> {
  let found
  try {
    found = await readdir(folder === '' ? toNamespacedPath(root) : onDisk(root, folder), { withFileTypes: true })
  } catch (err) {
    if (folder !== '' && isMissing(err)) return []
    throw new ConnectorError('unavailable')
  }
  return found
    .flatMap((e): Child[] => (e.isDirectory() ? (NO_FOLDERS.test(e.name) ? [] : [{ name: e.name, folder: true }]) : e.isFile() && !LEFT_BEHIND.test(e.name) ? [{ name: e.name, folder: false }] : []))
    .sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : 1))
}
const sortKey = (c: Child) => (c.folder ? `${c.name}/` : c.name)

/**
 * Up to `limit` files after `after` (a path), and whether there are more. `isLeftOut`: folders that are not read. `deadline`: ends the
 * walk early, once it has something.
 */
export async function walk(root: string, after: string | null, opts: { limit: number; isLeftOut(folder: string): boolean; deadline: number; signal: AbortSignal; now(): number }): Promise<{ files: Walked[]; last: string | null; more: boolean; empty: boolean }> {
  const files: Walked[] = []
  let last = after
  let more = false
  let empty = false

  /** False: enough for now. */
  async function into(folder: string, from: string | null): Promise<boolean> {
    const children = await childrenOf(root, folder)
    if (folder === '') empty = children.length === 0
    for (const child of children) {
      const path = folder === '' ? child.name : `${folder}/${child.name}`
      if (child.folder) {
        // what is in it comes before `from`, unless `from` is in it
        if (from !== null && `${path}/` <= from && !from.startsWith(`${path}/`)) continue
        if (opts.isLeftOut(path)) continue
        opts.signal.throwIfAborted()
        if (!(await into(path, from !== null && from.startsWith(`${path}/`) ? from : null))) return false
        continue
      }
      if (from !== null && path <= from) continue
      if (files.length >= opts.limit || (files.length > 0 && opts.now() > opts.deadline)) {
        more = true
        return false
      }
      last = path
      let info
      try {
        info = await lstat(onDisk(root, path), { bigint: true })
      } catch (err) {
        if (isMissing(err)) continue
        throw new ConnectorError('unavailable')
      }
      if (!info.isFile()) continue
      files.push({ path, size: Number(info.size), modifiedAt: new Date(Number(info.mtimeMs)), number: numberOf(info) })
    }
    return true
  }
  await into('', after)
  return { files, last, more, empty }
}
