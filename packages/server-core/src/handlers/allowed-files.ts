/**
 * Files that a person opens or saves by their path. `validateFilePath` judges a path, and the file is opened after that. In the cloud a command of a chat
 * works beside the runner and can put a link to a file of the runner there in between, also in the place of a folder on the way, and the runner may read and
 * write more than the command. So the open file says where it is, and that place is judged before a byte is read or changed.
 */
import { constants } from 'node:fs'
import { type FileHandle, open, readFile, readlink, realpath } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { isClosedInCloud } from '@nexgile/shared/agent/cloud-path-guard'
import { isSandboxForced } from '@nexgile/shared/sandbox/settings'
import { type FileAttachment, readFileAttachment } from '@nexgile/shared/utils'
import { judgeOfPlaces, type PlaceJudge, validateFilePath } from './utils'

/**
 * Judges what somebody opens in a page. In the cloud the home folder is the runner's own, and the runner refuses a page every path in it before it calls us
 * (`confinedPathOverride`): the open file must not lie there either.
 */
export const judgeForPage = (additionalAllowedDirs?: string[]): Promise<PlaceJudge> => judgeOfPlaces(additionalAllowedDirs, { isHomeAllowed: !isSandboxForced() })

/** A pipe under the name would hold the program until somebody writes into it. */
const NO_WAITING = constants.O_NONBLOCK ?? 0
const DELETED = ' (deleted)'

/** Only Linux tells it of the open file, and only there somebody works beside us who may do less: the cloud's runner. */
async function placeOf(file: FileHandle, path: string): Promise<string> {
  if (process.platform !== 'linux') return realpath(path)
  const place = await readlink(`/proc/self/fd/${file.fd}`)
  return place.endsWith(DELETED) && (await file.stat()).nlink === 0 ? place.slice(0, -DELETED.length) : place
}

/** A path that stays this file, whatever somebody puts in its place meanwhile. */
const pathOf = (file: FileHandle, path: string): string => (process.platform === 'linux' ? `/proc/self/fd/${file.fd}` : path)

/** The file at `path`, open, when `judge` lets its real place through. The caller closes it. */
export async function openJudged(path: string, judge: PlaceJudge, flags: number = constants.O_RDONLY): Promise<FileHandle> {
  const file = await open(path, flags | NO_WAITING)
  try {
    judge(await placeOf(file, path))
    return file
  } catch (error) {
    await file.close()
    throw error
  }
}

/** A folder that `judge` let through, and a path to it that stays this folder, whatever somebody puts in its place meanwhile. The caller closes it. */
export async function holdFolder(folder: string, judge: PlaceJudge): Promise<{ at: string; close: () => Promise<void> }> {
  if (process.platform !== 'linux') {
    judge(await realpath(folder))
    return { at: folder, close: async () => {} }
  }
  const held = await openJudged(folder, judge, constants.O_RDONLY | constants.O_DIRECTORY)
  return { at: pathOf(held, folder), close: () => held.close() }
}

/** A new file, open to be written; `EEXIST` when something has the name, also a link that leads nowhere. Its folder is there. */
export async function makeJudged(path: string, judge: PlaceJudge): Promise<FileHandle> {
  const folder = await holdFolder(dirname(path), place => judge(join(place, basename(path))))
  try {
    return await open(join(folder.at, basename(path)), 'wx')
  } finally {
    await folder.close()
  }
}

/**
 * Calls `use` with the path as they named it, for a file that the caller may open (`validateFilePath`), and with a path to read it by, which stays this
 * file, whatever somebody puts in its place meanwhile.
 */
export async function withAllowedFile<T>(
  filePath: string, additionalAllowedDirs: string[] | undefined, use: (path: string, readFrom: string) => T | Promise<T>, judgeFor: typeof judgeOfPlaces = judgeForPage,
): Promise<T> {
  const path = await validateFilePath(filePath, additionalAllowedDirs)
  const file = await openJudged(path, await judgeFor(additionalAllowedDirs))
  try {
    return await use(path, pathOf(file, path))
  } finally {
    await file.close()
  }
}

/** Puts `bytes` in the place of what the open file held. */
export async function overwrite(file: FileHandle, bytes: Uint8Array): Promise<void> {
  await file.truncate(0)
  for (let done = 0; done < bytes.length;) done += (await file.write(bytes, done, bytes.length - done, done)).bytesWritten
}

/** What is in a file that the caller may open, and the path as they named it. */
export const readAllowedFile = (filePath: string, additionalAllowedDirs?: string[]): Promise<{ path: string; bytes: Buffer }> =>
  withAllowedFile(filePath, additionalAllowedDirs, async (path, readFrom) => ({ path, bytes: await readFile(readFrom) }))

/** A file that the caller may open, as an attachment; null when there is none. An agent's own may lie in the home folder (`judgeOfPlaces`). */
export async function readAllowedAttachment(filePath: string, additionalAllowedDirs?: string[], judgeFor: typeof judgeOfPlaces = judgeForPage): Promise<FileAttachment | null> {
  try {
    return await withAllowedFile(filePath, additionalAllowedDirs, readFileAttachment, judgeFor)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

/** An attachment again that a message has already: whoever sent the message said where its file is. Null when it is gone, or one that the runner keeps. */
export async function readStoredAttachment(storedPath: string): Promise<FileAttachment | null> {
  const file = await openJudged(storedPath, (place) => {
    if (isClosedInCloud(place)) throw new Error('Access denied')
  }).catch(() => null)
  if (!file) return null
  try {
    return readFileAttachment(storedPath, pathOf(file, storedPath))
  } finally {
    await file.close()
  }
}
