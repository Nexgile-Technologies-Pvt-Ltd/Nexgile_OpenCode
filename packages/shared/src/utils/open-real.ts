/**
 * The file at `path`, open for reading; null when there is none, or when it is not a plain file at just this place. `path` has no link on its way: it came from
 * `realpath`, and somebody judged it. A command of the agent works beside the program that reads for it, and can put a link to another file there at any moment,
 * also in the place of a folder on the way, and the program may read more than the agent. So it is the open file that says where it is.
 */
import { constants } from 'node:fs'
import { type FileHandle, open, readlink, realpath } from 'node:fs/promises'

export async function openReal(path: string): Promise<FileHandle | null> {
  // A pipe under this name would hold the program until somebody writes into it
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)).catch(() => null)
  if (!file) return null
  const place = await (process.platform === 'linux' ? readlink(`/proc/self/fd/${file.fd}`) : realpath(path)).catch(() => null)
  if (place === path && (await file.stat()).isFile()) return file
  await file.close()
  return null
}
