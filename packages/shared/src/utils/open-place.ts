/**
 * Opens a file or looks into a folder, and knows where it is then. Another program, a command of the agent before all, can put a link on the way at any moment and take
 * it away again, so no second look at the path says what was opened. Linux says it of what is open. macOS opens no path with a link on it when it is asked to. Windows
 * has neither: there, and for the names in a folder of a Mac, the way itself must have been the same the whole time. A folder in which a name was made, taken away or
 * renamed shows it in the time of its last change.
 */
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readlinkSync, realpathSync, type BigIntStats, type Mode } from 'node:fs'
import { type FileHandle, open } from 'node:fs/promises'
import { dirname } from 'node:path'
import { realPlace } from './file-place.ts'

/** No link at the end of the path, and on macOS (`O_NOFOLLOW_ANY`) none anywhere on it. */
export const NO_LINKS = process.platform === 'darwin' ? 0x2000_0000 : (constants.O_NOFOLLOW ?? 0)

const { O_APPEND, O_CREAT, O_EXCL, O_RDONLY, O_RDWR, O_TRUNC, O_WRONLY } = constants
/** What the words of Node stand for. */
const WORDS: Readonly<Record<string, number>> = {
  r: O_RDONLY, 'r+': O_RDWR, w: O_TRUNC | O_CREAT | O_WRONLY, wx: O_TRUNC | O_CREAT | O_WRONLY | O_EXCL, a: O_APPEND | O_CREAT | O_WRONLY, ax: O_APPEND | O_CREAT | O_WRONLY | O_EXCL,
}
const numberOf = (flags: string | number): number => {
  const number = typeof flags === 'number' ? flags : WORDS[flags]
  if (number === undefined) throw new TypeError(`Not a way to open a file: ${flags}`)
  return number
}
/** The same, and no link may be on the way. Windows has no number for that, and there the word stays one: a number made no new file with some versions of Bun. */
const withoutLinks = (flags: string | number): string | number => (NO_LINKS === 0 ? flags : numberOf(flags) | NO_LINKS)

/** For a new file at a real place. Node and Bun take a number here as well, which their types do not say. */
export const NEW_FILE = (process.platform === 'darwin' ? withoutLinks('wx') : 'wx') as string

/** Throws what the caller says of a place where nothing may be opened. */
export type MayOpen = (place: string) => void

/** How often a path is tried again that leads to another place each time. */
const TURNS = 20
const again = (path: string) => Object.assign(new Error(`The path ${path} leads to another place each time it is looked at.`), { code: 'EAGAIN' })

/** Where an open file is, as Linux says it. It adds a word to the name of one that was taken away since, as an app does that saves a file by putting a new one in its place. */
export const placeOnLinux = (fd: number): string => readlinkSync(`/proc/self/fd/${fd}`).replace(/ \(deleted\)$/, '')

/** The same file, whether its path was asked or it was open. Windows has the number of a disk in 32 and in 64 bits, and which one comes depends on how it is asked. */
export const isSameFile = (one: BigIntStats, other: BigIntStats): boolean =>
  one.ino === other.ino && (process.platform === 'win32' ? BigInt.asUintN(32, one.dev) === BigInt.asUintN(32, other.dev) : one.dev === other.dev)

/** Each folder on the way to `real`, with its number and the time of its last change; null when a link is on the way or something is missing. */
function steps(real: string, isBack: boolean): string | null {
  const way = [real]
  for (let at = real; dirname(at) !== at; at = dirname(at)) way.unshift(dirname(at))
  if (isBack) way.reverse()
  const said: string[] = []
  for (const at of way) {
    let stats: BigIntStats | undefined
    try {
      stats = lstatSync(at, { bigint: true, throwIfNoEntry: false })
    } catch {
      // A folder above that this program may not look at is none that a command of the agent writes into
      said.push('closed')
      continue
    }
    if (!stats || stats.isSymbolicLink()) return null
    // What changes in the last one does not change the way to it
    said.push(`${stats.dev}:${stats.ino}${at === real ? '' : `:${stats.ctimeNs}`}`)
  }
  return (isBack ? said.reverse() : said).join(' ')
}

/** The way to a real path as it is now, for `isSameWay`. Null: it is no real path. */
export const wayTo = (real: string): string | null => steps(real, false)
/** Whether the way was the same the whole time since `wayTo`: what was done by this path meanwhile was done at this place. */
export const isSameWay = (real: string, way: string | null): boolean => way !== null && steps(real, true) === way

/** Whether the file that `stats` are of is the one at the real path `place`. */
export function isAt(place: string, stats: BigIntStats): boolean {
  const way = wayTo(place)
  const found = lstatSync(place, { bigint: true, throwIfNoEntry: false })
  return found !== undefined && isSameFile(found, stats) && isSameWay(place, way)
}

const isLinkThere = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ELOOP'

/** As `openSync(path, flags, mode)`, when `mayOpen` lets the place of the open file through. */
export function openPlaced(path: string, flags: string | number, mayOpen: MayOpen, mode?: Mode): number {
  for (let turn = 0; turn < TURNS; turn++) {
    const place = process.platform === 'linux' ? null : numberOf(flags) & O_CREAT ? realPlace(path) : realpathSync.native(path)
    if (place !== null) mayOpen(place)
    let fd: number
    try {
      fd = openSync(place ?? path, place === null ? flags : withoutLinks(flags), mode)
    } catch (error) {
      if (place !== null && isLinkThere(error)) continue
      throw error
    }
    try {
      if (place === null) mayOpen(placeOnLinux(fd))
      if (process.platform !== 'win32' || isAt(place!, fstatSync(fd, { bigint: true }))) return fd
    } catch (error) {
      closeSync(fd)
      throw error
    }
    closeSync(fd)
  }
  throw again(path)
}

/** The same with the functions of `node:fs/promises`. */
export async function openPlacedFile(path: string, flags: string | number, mayOpen: MayOpen, mode?: Mode): Promise<FileHandle> {
  for (let turn = 0; turn < TURNS; turn++) {
    const place = process.platform === 'linux' ? null : numberOf(flags) & O_CREAT ? realPlace(path) : realpathSync.native(path)
    if (place !== null) mayOpen(place)
    let file: FileHandle
    try {
      file = await open(place ?? path, place === null ? flags : withoutLinks(flags), mode)
    } catch (error) {
      if (place !== null && isLinkThere(error)) continue
      throw error
    }
    try {
      if (place === null) mayOpen(placeOnLinux(file.fd))
      if (process.platform !== 'win32' || isAt(place!, await file.stat({ bigint: true }))) return file
    } catch (error) {
      await file.close()
      throw error
    }
    await file.close()
  }
  throw again(path)
}

/** The names in the folder at `path`, when `mayOpen` lets its place through. */
export function namesPlaced(path: string, mayOpen: MayOpen): string[] {
  if (process.platform === 'linux') {
    const fd = openPlaced(path, O_RDONLY | constants.O_DIRECTORY, mayOpen)
    try {
      return readdirSync(`/proc/self/fd/${fd}`)
    } finally {
      closeSync(fd)
    }
  }
  return namesOnSameWay(path, mayOpen)
}

/** Where no name leads to a folder that is open. */
export function namesOnSameWay(path: string, mayOpen: MayOpen): string[] {
  for (let turn = 0; turn < TURNS; turn++) {
    const place = realpathSync.native(path)
    mayOpen(place)
    const way = wayTo(place)
    if (way === null) continue
    let names: string[]
    try {
      names = readdirSync(place)
    } catch (error) {
      if (isSameWay(place, way)) throw error
      continue
    }
    if (isSameWay(place, way)) return names
  }
  throw again(path)
}
