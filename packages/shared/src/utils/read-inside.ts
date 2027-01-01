/**
 * The text of a file of a folder that somebody else may write into: a repository, whose files the app reads into what an agent is told without asking.
 * `isOutside` judges the real place of the open file, not its name. So a link that leads out of the folder gives nothing, also when a command of the agent puts
 * it there between the look and the reading: the program may read more than the agent, and in the cloud its own files hold the secrets of the workspace. A
 * link to another file of the folder (`CLAUDE.md` -> `AGENTS.md`) is followed.
 */
import { closeSync, constants, fstatSync, openSync, readlinkSync, readSync, realpathSync } from 'node:fs'

export function readInside(path: string, isOutside: (place: string) => boolean, maxBytes: number): string | null {
  let file: number | undefined
  try {
    // A pipe under this name would hold the program until somebody writes into it
    file = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
    if (!fstatSync(file).isFile()) return null
    if (isOutside(process.platform === 'linux' ? readlinkSync(`/proc/self/fd/${file}`) : realpathSync.native(path))) return null
    const bytes = Buffer.alloc(Math.min(maxBytes, fstatSync(file).size))
    let length = 0
    for (let read = -1; read !== 0 && length < bytes.length; length += read) read = readSync(file, bytes, length, bytes.length - length, null)
    return bytes.toString('utf-8', 0, length)
  } catch {
    return null
  } finally {
    if (file !== undefined) closeSync(file)
  }
}
