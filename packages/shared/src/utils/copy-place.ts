/**
 * Copies a file, or a folder with all that is in it, out of a folder in which a command of the agent writes at the same moment, or into one. `cpSync` looks what is under a
 * name and then opens that name once more. A command that puts a link there in between had the file behind it copied, out of a place that no command may read, and the copy
 * lay where it could read it: 2 of 100 tries against a program that swaps the two all the time. Here each folder is open while it is copied, and what is in it is opened from
 * there and never through a link. Where no name leads to what is open (`open-place.ts`), each thing is asked where it is.
 */
import {
  chmodSync, closeSync, constants, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readlinkSync, readSync, rmSync, symlinkSync, writeSync, type Stats,
} from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { isAt, type MayOpen, namesOnSameWay, NEW_FILE, NO_LINKS, openPlaced } from './open-place.ts'

export interface CopyPlacedOptions {
  recursive?: boolean
  /** What is there already is written over. Without it, it stays, or `errorOnExist` throws. */
  force?: boolean
  errorOnExist?: boolean
  /** A link keeps its text. Without it, the copy leads to where the link led. */
  verbatimSymlinks?: boolean
  /** Of both paths as the caller named them. What gets false is left out. */
  filter?: (from: string, to: string) => boolean
}

const IS_LINUX = process.platform === 'linux'
const FOLDER = constants.O_RDONLY | (constants.O_DIRECTORY ?? 0)
/** No link, and a pipe that took the place of a file does not hold the whole program. */
const FILE = constants.O_RDONLY | NO_LINKS | (constants.O_NONBLOCK ?? 0)
/** How often a name is looked at again that is another thing each time. */
const TURNS = 20
const PIECE = 1 << 20

/** A folder: `at` leads into it as it is now, `said` is how the caller names it. */
interface Folder {
  at: string
  said: string
  fd: number | null
}

const fault = (code: string, words: string, path: string) => Object.assign(new Error(`${code}: ${words}, copy '${path}'`), { code, path, syscall: 'copy' })
const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code
const closed = ({ fd }: Folder): void => { if (fd !== null) closeSync(fd) }
const looked = (path: string): Stats | undefined => lstatSync(path, { throwIfNoEntry: false })

/** The folder at `path` that the caller named, and `place` where it really is. */
function folderAt(path: string, mayOpen: MayOpen): { folder: Folder; place: string } {
  let place = ''
  const fd = openPlaced(path, FOLDER, (at) => {
    mayOpen(at)
    place = at
  })
  if (IS_LINUX) return { folder: { at: `/proc/self/fd/${fd}`, said: path, fd }, place }
  closeSync(fd)
  return { folder: { at: place, said: path, fd: null }, place }
}

/** The folder `name` in `parent`. Throws ELOOP or ENOTDIR when it is none any more. */
function folderIn(parent: Folder, name: string): Folder {
  const [at, said] = [join(parent.at, name), join(parent.said, name)]
  if (!IS_LINUX) return { at, said, fd: null }
  const fd = openSync(at, FOLDER | NO_LINKS)
  return { at: `/proc/self/fd/${fd}`, said, fd }
}

/** What an error says of a folder that is open is a number: the caller's own name for it instead. */
function inWords(error: unknown, ...folders: Folder[]): unknown {
  if (!(error instanceof Error)) return error
  const named = (text: string): string => folders.reduce((words, { at, said }) => (at === said ? words : words.replaceAll(`${at}/`, `${said}/`)), text)
  const { path } = error as NodeJS.ErrnoException
  error.message = named(error.message)
  if (typeof path === 'string') (error as NodeJS.ErrnoException).path = named(path)
  return error
}

/** As `cpSync(from, to, options)`. `mayRead` and `mayWrite` throw what the caller says of a place where nothing may be read or written. */
export function copyPlaced(from: string, to: string, options: CopyPlacedOptions, mayRead: MayOpen, mayWrite: MayOpen): void {
  const [source, target] = [resolve(from), resolve(to)]
  const inside: MayOpen = (at) => mayRead(join(at, basename(source)))
  const out = folderAt(dirname(source), inside)
  try {
    makeFolders(dirname(target), mayWrite)
    const into = folderAt(dirname(target), (at) => mayWrite(join(at, basename(target))))
    try {
      if (`${join(into.place, basename(target))}${sep}`.startsWith(`${join(out.place, basename(source))}${sep}`) && looked(join(out.folder.at, basename(source)))?.isDirectory()) {
        throw fault('ERR_FS_CP_EINVAL', 'a folder cannot be copied into itself', to)
      }
      if (!looked(join(out.folder.at, basename(source)))) throw fault('ENOENT', 'no such file or directory', from)
      new Copy(options, mayRead).entry(out.folder, basename(source), into.folder, basename(target))
    } finally {
      closed(into.folder)
    }
  } finally {
    closed(out.folder)
  }
}

/** As `mkdirSync(path, { recursive: true })`, each folder in the one above as that is now. */
function makeFolders(path: string, mayWrite: MayOpen): void {
  if (looked(path)) return
  makeFolders(dirname(path), mayWrite)
  const { folder } = folderAt(dirname(path), (at) => mayWrite(join(at, basename(path))))
  try {
    mkdirSync(join(folder.at, basename(path)))
  } catch (error) {
    if (codeOf(error) !== 'EEXIST') throw inWords(error, folder)
  } finally {
    closed(folder)
  }
}

/** What is in one open file, into another one. */
export function copyOpen(source: number, target: number, piece: Buffer = Buffer.allocUnsafe(PIECE)): void {
  for (let read = readSync(source, piece, 0, piece.length, null); read > 0; read = readSync(source, piece, 0, piece.length, null)) {
    for (let written = 0; written < read; ) written += writeSync(target, piece, written, read - written)
  }
}

class Copy {
  private readonly piece = Buffer.allocUnsafe(PIECE)
  constructor(private readonly options: CopyPlacedOptions, private readonly mayRead: MayOpen) {}

  /** What is called `name` in `out`, as `as` in `into`. What was taken away meanwhile was not there. */
  entry(out: Folder, name: string, into: Folder, as: string): void {
    if (this.options.filter && !this.options.filter(join(out.said, name), join(into.said, as))) return
    for (let turn = 0; turn < TURNS; turn++) {
      const from = join(out.at, name)
      try {
        const stats = looked(from)
        if (!stats) return
        if (stats.isSymbolicLink()) return this.link(orChanged(() => readlinkSync(from)), out, into, as)
        if (stats.isDirectory()) return this.folder(out, name, stats.mode, into, as)
        if (stats.isFile()) return this.file(from, into, as)
        throw fault('EINVAL', 'only files, folders and links can be copied', join(out.said, name))
      } catch (error) {
        // Another thing lies there than a moment ago
        if (error instanceof Changed) continue
        throw inWords(error, out, into)
      }
    }
    throw fault('EAGAIN', 'it is another thing each time it is looked at', join(out.said, name))
  }

  private folder(out: Folder, name: string, mode: number, into: Folder, as: string): void {
    if (!this.options.recursive) throw fault('ERR_FS_EISDIR', 'a folder is copied with "recursive" only', join(out.said, name))
    const from = orChanged(() => folderIn(out, name))
    try {
      const names = orChanged(() => (IS_LINUX ? readdirSync(from.at) : namesOnSameWay(from.at, this.mayRead)))
      const at = join(into.at, as)
      const there = looked(at)
      if (there && !there.isDirectory()) throw fault('ERR_FS_CP_DIR_TO_NON_DIR', 'there is a file in the place of a folder', join(into.said, as))
      // Open for this program until everything is in it
      if (!there) mkdirSync(at, 0o700)
      const to = folderIn(into, as)
      try {
        for (const each of names) this.entry(from, each, to, each)
        if (!there) {
          if (to.fd === null) chmodSync(at, mode & 0o777)
          else fchmodSync(to.fd, mode & 0o777)
        }
      } finally {
        closed(to)
      }
    } finally {
      closed(from)
    }
  }

  private file(from: string, into: Folder, as: string): void {
    const source = orChanged(() => openSync(from, FILE))
    try {
      const stats = fstatSync(source)
      if (!stats.isFile() || !isHere(from, source)) throw new Changed()
      if (!this.hasRoom(into, as)) return
      const at = join(into.at, as)
      const target = openSync(at, NEW_FILE, 0o600)
      try {
        if (!isHere(at, target)) throw fault('EAGAIN', 'the folder is another one now', join(into.said, as))
        copyOpen(source, target, this.piece)
        fchmodSync(target, stats.mode & 0o777)
      } finally {
        closeSync(target)
      }
    } finally {
      closeSync(source)
    }
  }

  private link(text: string, out: Folder, into: Folder, as: string): void {
    if (this.hasRoom(into, as)) symlinkSync(this.options.verbatimSymlinks ? text : resolve(out.said, text), join(into.at, as))
  }

  /** Whether `as` is free now for a file or a link. */
  private hasRoom(into: Folder, as: string): boolean {
    const at = join(into.at, as)
    const there = looked(at)
    if (!there) return true
    if (this.options.force === false) {
      if (this.options.errorOnExist) throw fault('ERR_FS_CP_EEXIST', 'it is there already', join(into.said, as))
      return false
    }
    if (there.isDirectory()) throw fault('ERR_FS_CP_NON_DIR_TO_DIR', 'there is a folder in the place of a file', join(into.said, as))
    rmSync(at, { force: true })
    return true
  }
}

/** Under this name lies another thing than a moment ago. */
class Changed extends Error {}

function orChanged<T>(open: () => T): T {
  try {
    return open()
  } catch (error) {
    if (['ELOOP', 'ENOTDIR', 'ENOENT', 'EISDIR', 'ENXIO', 'EINVAL'].includes(codeOf(error) ?? '')) throw new Changed()
    throw error
  }
}

/** Linux and macOS opened it through no link. Windows has no word for that, and is asked. */
const isHere = (at: string, fd: number): boolean => process.platform !== 'win32' || isAt(at, fstatSync(fd, { bigint: true }))
