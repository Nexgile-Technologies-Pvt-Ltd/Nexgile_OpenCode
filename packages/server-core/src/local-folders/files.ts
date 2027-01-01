/**
 * What a chat in the cloud does with files of this computer (CLI-7), and nothing outside the folders that the person picked.
 *
 * `paths.ts` looks at the letters of a path. Here the disk is asked: where the path really leads, with all links on its way; that it is a file and has no second
 * name elsewhere; and, once the file is open, that it is still the one that was looked at.
 *
 * A file is changed in one step: the new content goes into a file beside it, and that one takes its place. Whoever ends the app in between has the old file or the new one.
 */
import { createHash, randomBytes } from 'node:crypto'
import { constants, type BigIntStats, type Dirent, linkSync, renameSync } from 'node:fs'
import { type FileHandle, lstat, mkdir, open, opendir, readdir, readlink, realpath, rm } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { COMPUTER_LIMITS } from '@nexgile/platform-client/schemas/computers'
import type { ComputerDo, ComputerNo, ComputerSaid } from '@nexgile/platform-client/computer-line'
import { isIn, liesIn, readAsked } from './paths'

/** The computer says no, and why. */
export class ComputerRefusal extends Error {
  constructor(readonly why: ComputerNo, readonly words?: string) {
    super(words ?? why)
  }
}
const no = (why: ComputerNo, words?: string) => new ComputerRefusal(why, words)

export interface SharedFolder {
  /** As the person picked it. The chat sees this one. */
  path: string
  /** Where it was then, without the links on the way. When it leads elsewhere now it is not the folder that was picked. */
  real: string
  write: boolean
}

/** A change of a file that is about to happen: the file beside it, where it goes, and what will be said of it. */
export interface BegunWrite { temp: string; real: string; said: Extract<ComputerSaid, { did: 'write' }> }

export interface LocalFilesOptions {
  folders: readonly SharedFolder[]
  home: string
  /** Keys and settings that nobody reaches, whatever was picked. */
  places: readonly string[]
  platform?: NodeJS.Platform
}

type Did<D extends ComputerSaid['did']> = Extract<ComputerSaid, { did: D }>
type Asks<D extends ComputerDo['do']> = Extract<ComputerDo, { do: D }>
interface Found { /** For the chat */ path: string; real: string; folder: SharedFolder; stats: BigIntStats | null }

const LIST_MOST = 1_000
const SEARCH = { files: 20_000, matches: 200, textBytes: 2 * 1024 * 1024, ms: 20_000, textChars: 300, skip: new Set(['.git', 'node_modules', '.hg', '.svn']) }
/** As many letters of a text come at once. */
const LINES_BYTES = 2 * 1024 * 1024
/** No link at the end of the path; on macOS (`O_NOFOLLOW_ANY`) none anywhere on it. */
const NOT_FOLLOWED = process.platform === 'darwin' ? 0x2000_0000 : (constants.O_NOFOLLOW ?? 0)
const NOT_WAITED = constants.O_NONBLOCK ?? 0

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException | null)?.code ?? ''
/** The same file, whether its path was asked or it was open. Windows has the number of a disk in 32 and in 64 bits, and which one comes depends on how it is asked. */
const isSame = (a: BigIntStats, b: BigIntStats): boolean => a.ino === b.ino && (process.platform === 'win32' ? BigInt.asUintN(32, a.dev) === BigInt.asUintN(32, b.dev) : a.dev === b.dev)
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** What the system said, as a reason. */
export function reasonOf(error: unknown): ComputerRefusal {
  if (error instanceof ComputerRefusal) return error
  switch (codeOf(error)) {
    case 'ENOENT': return no('not_there')
    case 'ENOTDIR': return no('not_a_folder')
    case 'EISDIR': return no('not_a_file')
    case 'ELOOP': return no('outside', 'It is a link.')
    case 'EACCES': case 'EPERM': return no('failed', 'The system of the computer does not let the app do this.')
    case 'EBUSY': case 'ETXTBSY': return no('locked', 'Another program has the file open.')
    case 'ENOSPC': case 'EDQUOT': return no('no_room')
    case 'ENAMETOOLONG': return no('outside', 'The name is too long for this computer.')
    case 'EROFS': return no('read_only', 'The disk can only be read.')
    default: return no('failed', codeOf(error) || undefined)
  }
}

export function isText(bytes: Uint8Array): boolean {
  if (bytes.subarray(0, 65_536).includes(0)) return false
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return true
  } catch {
    return false
  }
}

/** Where a path leads, with all links on its way. What is not there yet has a place as well: the one where it would be made. */
async function leadsTo(path: string, hops = 0): Promise<string> {
  const real = await realpath(path).catch(() => null)
  if (real) return real
  const link = hops < 40 ? await readlink(path).catch(() => null) : null
  if (dirname(path) === path) return path
  const around = await leadsTo(dirname(path), hops + 1)
  return link ? leadsTo(resolve(around, link), hops + 1) : join(around, basename(path))
}

/** The places, and where they really are: `~/.ssh`, or single files of it, can be links into another folder. One that is not there yet counts as its folder would hold it. */
export async function withReal(places: readonly string[]): Promise<string[]> {
  const real = await Promise.all(places.map(async (place) => {
    // links to single files are a habit of `~/.ssh` and its like. Nobody looks into `~/Library`: macOS would ask the person whether the app may
    const files = /[\\/]\./.test(place) ? await readdir(place, { withFileTypes: true }).catch(() => []) : []
    const linked = await Promise.all(files.filter((one) => one.isSymbolicLink()).map(async (one) => {
      const leads = await leadsTo(join(place, one.name))
      // a folder that the app's own settings link to is somebody's project
      return (await lstat(leads).catch(() => null))?.isDirectory() ? [] : [leads]
    }))
    return [await leadsTo(place), ...linked.flat()]
  }))
  return [...new Set([...places, ...real.flat()])]
}

export class LocalFiles {
  private readonly platform: NodeJS.Platform
  private places: readonly string[]

  constructor(private readonly o: LocalFilesOptions) {
    this.platform = o.platform ?? process.platform
    this.places = o.places
  }

  private touchesPrivate(real: string): boolean {
    return liesIn(real, this.places, this.platform)
  }

  /** The folder at its place, or why not. */
  private async folderThere(folder: SharedFolder): Promise<void> {
    let real: string
    try {
      real = await realpath(folder.path)
    } catch (error) {
      if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR') throw no('not_there', `The folder ${folder.path} is not there any more: it was moved, or its drive is not connected.`)
      throw reasonOf(error)
    }
    if (real !== folder.real) throw no('not_there', `The folder ${folder.path} leads to another place than when the person picked it. They have to pick it again.`)
  }

  /** Where a path leads. `stats` is null when there is nothing yet; then its nearest folder that is there lies inside. */
  async find(asked: string): Promise<Found> {
    const read = readAsked(asked, this.o.folders.map((one) => one.path), this.platform, this.o.home)
    if ('no' in read) throw no(read.no, read.words)
    const picked = this.o.folders.find((one) => one.path === read.folder)!
    await this.folderThere(picked)
    // each time, as somebody can make such a link while a folder is open to the cloud
    this.places = await withReal(this.o.places)
    const missing: string[] = []
    let at = read.path
    let real = ''
    while (!real) {
      try {
        real = await realpath(at)
      } catch (error) {
        if (codeOf(error) !== 'ENOENT' && codeOf(error) !== 'ENOTDIR') throw reasonOf(error)
        // a link to something that is not there could make it anywhere
        const itself = await lstat(at).catch(() => null)
        if (itself?.isSymbolicLink()) throw no('outside', 'It is a link that leads nowhere.')
        if (at === picked.path) throw no('not_there')
        missing.unshift(at.slice(dirname(at).length).replace(/^[\\/]/, ''))
        at = dirname(at)
      }
    }
    // of the folders that hold the place itself: a link from one picked folder to another has the rights of the other
    const folder = this.o.folders.filter((one) => isIn(real, one.real, this.platform)).sort((a, b) => b.real.length - a.real.length)[0]
    if (!folder) throw no('outside', 'It is a link that leads out of the folders that the person picked.')
    // `a.txt/b`, which Windows calls something that is not there
    if (missing.length > 0 && !(await lstat(real)).isDirectory()) throw no('not_a_folder')
    const whole = join(real, ...missing)
    if (this.touchesPrivate(whole)) throw no('outside', 'Keys and settings of this computer are never given.')
    const stats = missing.length > 0 ? null : await lstat(real, { bigint: true })
    return { path: read.path, real: whole, folder, stats }
  }

  /** The file open for reading, and looked at once more. */
  private async openFile(found: Found): Promise<{ file: FileHandle; stats: BigIntStats }> {
    const { stats: before, real } = found
    if (!before) throw no('not_there')
    if (!before.isFile()) throw no('not_a_file', before.isDirectory() ? 'It is a folder.' : undefined)
    const file = await open(real, constants.O_RDONLY | NOT_FOLLOWED | NOT_WAITED).catch((error: unknown) => { throw reasonOf(error) })
    try {
      const stats = await file.stat({ bigint: true })
      if (!stats.isFile()) throw no('not_a_file')
      if (stats.nlink > 1n) throw no('linked', 'The file has a second name (a hard link), which may be outside of the picked folder.')
      if (!isSame(stats, before) || (await placeOf(file, real, stats)) !== real) throw no('changed')
      return { file, stats }
    } catch (error) {
      await file.close()
      throw reasonOf(error)
    }
  }

  async list({ path }: Asks<'list'>, signal: AbortSignal): Promise<Did<'list'>> {
    const found = await this.find(path)
    if (!found.stats) throw no('not_there')
    if (!found.stats.isDirectory()) throw no('not_a_folder')
    const names: Dirent[] = []
    let isMore = false
    const held = await holdFolder(found.real)
    try {
      for await (const one of await opendir(held.path)) {
        signal.throwIfAborted()
        // enough to sort; the rest is said to be there
        if (names.length >= LIST_MOST * 20) {
          isMore = true
          break
        }
        names.push(one)
      }
      names.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || (a.name < b.name ? -1 : 1))
      const shown = names.slice(0, LIST_MOST)
      const entries = await Promise.all(shown.map(async (one) => {
        const kind = one.isDirectory() ? 'folder' as const : one.isFile() ? 'file' as const : one.isSymbolicLink() ? 'link' as const : 'other' as const
        const stats = kind === 'file' || kind === 'folder' ? await lstat(join(held.path, one.name)).catch(() => null) : null
        return { name: one.name, kind, ...(stats && kind === 'file' ? { bytes: stats.size } : {}), ...(stats ? { changedAt: new Date(Math.round(stats.mtimeMs)).toISOString() } : {}) }
      }))
      await held.isStill()
      return { did: 'list', path: found.path, entries, isMore: isMore || names.length > shown.length }
    } catch (error) {
      signal.throwIfAborted()
      throw reasonOf(error)
    } finally {
      await held.close()
    }
  }

  async read({ path, from, lines }: Asks<'read'>, signal: AbortSignal): Promise<{ said: Did<'read'>; content: Buffer }> {
    const found = await this.find(path)
    const { file, stats } = await this.openFile(found)
    try {
      const bytes = Number(stats.size)
      const changedAt = new Date(Number(stats.mtimeMs)).toISOString()
      if (from !== undefined || lines !== undefined) {
        const part = await readLines(file, from ?? 1, lines ?? 2_000, signal)
        return { content: part.content, said: { did: 'read', path: found.path, bytes, isText: true, changedAt, version: null, lines: { from: from ?? 1, count: part.count, isMore: part.isMore } } }
      }
      if (bytes > COMPUTER_LIMITS.readBytes) throw no('too_large', `The file has ${bytes} bytes, and at most ${COMPUTER_LIMITS.readBytes} come at once. Of a text, ask for lines.`)
      const content = await file.readFile()
      signal.throwIfAborted()
      const after = await file.stat({ bigint: true })
      if (after.mtimeNs !== stats.mtimeNs || after.size !== stats.size || BigInt(content.length) !== stats.size) throw no('changed', 'Another program is writing the file at this moment.')
      return { content, said: { did: 'read', path: found.path, bytes, isText: isText(content), changedAt, version: sha256(content) } }
    } catch (error) {
      signal.throwIfAborted()
      throw reasonOf(error)
    } finally {
      await file.close()
    }
  }

  async search({ path, words, where }: Asks<'search'>, signal: AbortSignal): Promise<Did<'search'>> {
    const roots = path === undefined
      ? await Promise.all(this.o.folders.map((one) => this.find(one.path).catch((error: unknown) => { if (this.o.folders.length === 1) throw error; return null })))
      : [await this.find(path)]
    const wanted = words.normalize('NFC').toLowerCase()
    const matches: Did<'search'>['matches'] = []
    const until = performance.now() + SEARCH.ms
    const seen = new Set<string>()
    let looked = 0
    let isMore = false
    const isFull = () => (isMore ||= matches.length >= SEARCH.matches || looked >= SEARCH.files || performance.now() > until)
    for (const root of roots) {
      if (!root) continue
      if (!root.stats) throw no('not_there')
      if (!root.stats.isDirectory()) throw no('not_a_folder')
      const rest: string[] = ['']
      while (rest.length > 0 && !isFull()) {
        const inside = rest.shift()!
        const real = join(root.real, inside)
        // one picked folder can lie in another
        if (seen.has(real)) continue
        seen.add(real)
        const held = await holdFolder(real).catch(() => null)
        if (!held) continue
        const found: Dirent[] = []
        try {
          for await (const one of await opendir(held.path)) found.push(one)
          await held.isStill()
        } catch {
          continue
        } finally {
          await held.close()
        }
        found.sort((a, b) => (a.name < b.name ? -1 : 1))
        for (const one of found) {
          signal.throwIfAborted()
          if (isFull()) break
          const its = join(inside, one.name)
          const shown = join(root.path, its)
          const isNamed = one.name.normalize('NFC').toLowerCase().includes(wanted)
          if (this.touchesPrivate(join(real, one.name))) continue
          if (one.isDirectory()) {
            if (isNamed) matches.push({ path: shown })
            if (!SEARCH.skip.has(one.name)) rest.push(its)
            continue
          }
          if (!one.isFile()) continue
          looked++
          if (isNamed) matches.push({ path: shown })
          if (where === 'both') await this.searchIn(join(real, one.name), shown, wanted, matches)
        }
      }
    }
    return { did: 'search', matches, isMore, looked }
  }

  private async searchIn(real: string, shown: string, wanted: string, matches: Did<'search'>['matches']): Promise<void> {
    let file: FileHandle
    try {
      file = await open(real, constants.O_RDONLY | NOT_FOLLOWED | NOT_WAITED)
    } catch {
      return
    }
    try {
      const stats = await file.stat({ bigint: true })
      if (!stats.isFile() || stats.nlink > 1n || stats.size > SEARCH.textBytes || stats.size === 0n || (await placeOf(file, real, stats)) !== real) return
      const bytes = await file.readFile()
      if (!isText(bytes)) return
      const text = bytes.toString('utf8')
      if (!text.normalize('NFC').toLowerCase().includes(wanted)) return
      let line = 0
      for (const one of text.split('\n')) {
        line++
        const at = one.normalize('NFC').toLowerCase().indexOf(wanted)
        if (at < 0) continue
        const begin = Math.max(0, at - 80)
        matches.push({ path: shown, line, text: one.slice(begin, begin + SEARCH.textChars).trim() })
        if (matches.length >= SEARCH.matches) return
      }
    } catch {
      // it went away, or cannot be read: it has no match
    } finally {
      await file.close()
    }
  }

  /** What is there now where a chat wants to write; throws when it is not what the chat knows. */
  async lookBeforeWrite(found: Found, expects: string | null): Promise<BigIntStats | null> {
    if (!found.folder.write) throw no('read_only', `The person let the cloud only read in ${found.folder.path}.`)
    if (!found.stats) {
      if (expects !== null) throw no('not_there', 'The file is not there any more.')
      return null
    }
    if (!found.stats.isFile()) throw no('not_a_file', found.stats.isDirectory() ? 'It is a folder.' : undefined)
    if (expects === null) throw no('exists', 'There is a file with this name. Read it first, or take another name.')
    const { file, stats } = await this.openFile(found)
    try {
      const hash = createHash('sha256')
      for await (const part of file.createReadStream({ autoClose: false })) hash.update(part as Buffer)
      if (hash.digest('hex') !== expects) throw no('changed', 'The file has another content than the one that was read. Read it again.')
      return stats
    } catch (error) {
      throw reasonOf(error)
    } finally {
      await file.close().catch(() => {})
    }
  }

  /**
   * The new content takes the place of the old one in one step, or nothing happens. `noted` keeps what is about to happen, so that the next start of the app can see
   * whether it did when this one ends before its time (`whatBecame`). After `signal` nothing changes any more. `judged`: the place that the rules and the person were
   * asked about. A link on the way may lead elsewhere by now.
   */
  async write({ path, expects }: Asks<'write'>, content: Buffer, signal: AbortSignal, noted: (begun: BegunWrite) => void | Promise<void> = () => {}, judged?: string): Promise<Did<'write'>> {
    const found = await this.find(path)
    if (judged !== undefined && found.real !== judged) throw no('changed', 'The path leads to another place by now. Look at the folder again.')
    const before = await this.lookBeforeWrite(found, expects)
    const folder = dirname(found.real)
    signal.throwIfAborted()
    await mkdir(folder, { recursive: true }).catch((error: unknown) => { throw reasonOf(error) })
    if ((await realpath(folder)) !== folder) throw no('changed')
    const temp = join(folder, `.nexgile-${randomBytes(8).toString('hex')}.tmp`)
    const said: Did<'write'> = { did: 'write', path: found.path, bytes: content.length, version: sha256(content), isNew: before === null }
    await noted({ temp, real: found.real, said })
    try {
      const file = await open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOT_FOLLOWED, before ? Number(before.mode & 0o777n) : 0o666)
      try {
        if ((await placeOf(file, temp, await file.stat({ bigint: true }))) !== temp) throw no('changed')
        // the mask of the program does not count for a file that was there before
        if (before && this.platform !== 'win32') await file.chmod(Number(before.mode & 0o777n)).catch(() => {})
        await file.writeFile(content)
        await file.sync()
      } finally {
        await file.close()
      }
      // the last look, and then without a pause in which Stop could be pressed
      const now = await lstat(found.real, { bigint: true }).catch(() => null)
      if (before ? !now || now.ino !== before.ino || now.mtimeNs !== before.mtimeNs || now.size !== before.size : now !== null) throw no(before ? 'changed' : 'exists', 'Somebody changed the file at this moment. Read it again.')
      await this.put(temp, found.real, before === null, signal)
      await syncFolder(folder)
      return said
    } catch (error) {
      await rm(temp, { force: true }).catch(() => {})
      signal.throwIfAborted()
      throw reasonOf(error)
    }
  }

  private async put(temp: string, target: string, isNew: boolean, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    if (isNew) {
      try {
        // refuses when there is a file by now, which a rename would not
        linkSync(temp, target)
        await rm(temp, { force: true })
        return
      } catch (error) {
        if (codeOf(error) === 'EEXIST') throw no('exists')
        // the disk knows no second names: FAT, some network drives
        signal.throwIfAborted()
        if (await lstat(target).catch(() => null)) throw no('exists')
      }
    }
    for (let turn = 0; ; turn++) {
      signal.throwIfAborted()
      try {
        renameSync(temp, target)
        return
      } catch (error) {
        // Windows: another program has the file open, often only for a moment
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(codeOf(error)) || turn >= 5) throw this.platform === 'win32' && codeOf(error) !== 'ENOSPC' ? no('locked', 'Another program has the file open.') : reasonOf(error)
        await new Promise((resolve) => setTimeout(resolve, 100 * (turn + 1)))
      }
    }
  }

  /** Whether each picked folder is at its place now. */
  async there(): Promise<boolean[]> {
    return Promise.all(this.o.folders.map((one) => this.folderThere(one).then(() => true, () => false)))
  }

  /** The folder in which a command runs. */
  async folderFor(asked: string | undefined): Promise<Found> {
    const found = await this.find(asked ?? this.o.folders[0]!.path)
    if (!found.stats) throw no('not_there')
    if (!found.stats.isDirectory()) throw no('not_a_folder')
    return found
  }
}

/**
 * Where a file that is open really is: between the look at its path and its opening somebody may have put a link on the way, and taken it away again. Linux says it. macOS
 * opened no path with a link on it. On Windows the path is asked once more, and has to be the same file.
 */
async function placeOf(file: FileHandle, path: string, stats: BigIntStats): Promise<string | null> {
  if (process.platform === 'linux') {
    const place = await readlink(`/proc/self/fd/${file.fd}`).catch(() => null)
    if (place) return place
  }
  const [now, real] = [await lstat(path, { bigint: true }), await realpath(path)]
  return isSame(now, stats) ? real : null
}

interface HeldFolder { /** Under this name it stays the same folder. */ path: string; isStill(): Promise<void>; close(): Promise<void> }

/** As `placeOf`, for reading what is in a folder. */
async function holdFolder(real: string): Promise<HeldFolder> {
  if (process.platform === 'linux') {
    const file = await open(real, constants.O_RDONLY | constants.O_DIRECTORY | NOT_FOLLOWED)
    const path = `/proc/self/fd/${file.fd}`
    const place = await readlink(path).catch(() => null)
    if (place === real) return { path, isStill: async () => {}, close: () => file.close() }
    await file.close()
    if (place) throw no('changed')
  }
  const before = await lstat(real, { bigint: true })
  return {
    path: real, close: async () => {},
    async isStill() {
      const now = await lstat(real, { bigint: true })
      if (!isSame(now, before) || (await realpath(real)) !== real) throw no('changed')
    },
  }
}

async function syncFolder(folder: string): Promise<void> {
  // Windows opens no folder for this
  const handle = await open(folder, 'r').catch(() => null)
  await handle?.sync().catch(() => {})
  await handle?.close().catch(() => {})
}

/** Lines of a text of any size, without reading more of it than needed. */
async function readLines(file: FileHandle, from: number, count: number, signal: AbortSignal): Promise<{ content: Buffer; count: number; isMore: boolean }> {
  const parts: Buffer[] = []
  let line = 1
  let size = 0
  let got = 0
  let isFirst = true
  const buffer = Buffer.alloc(256 * 1024)
  for (let at = 0; ;) {
    signal.throwIfAborted()
    const { bytesRead } = await file.read(buffer, 0, buffer.length, at)
    if (bytesRead === 0) {
      const last = parts.at(-1)
      // a last line without an end
      if (last && last[last.length - 1] !== 10) got++
      return { content: Buffer.concat(parts), count: got, isMore: false }
    }
    const read = buffer.subarray(0, bytesRead)
    if (isFirst && read.includes(0)) throw no('not_text')
    isFirst = false
    at += bytesRead
    let begin = 0
    while (begin < read.length) {
      const end = read.indexOf(10, begin)
      const until = end < 0 ? read.length : end + 1
      if (line >= from) {
        if (size + until - begin > LINES_BYTES) {
          if (got === 0) throw no('too_large', 'One line of this file is too long.')
          return { content: wholeLines(Buffer.concat(parts)), count: got, isMore: true }
        }
        parts.push(Buffer.from(read.subarray(begin, until)))
        size += until - begin
        if (end >= 0) got++
      }
      if (end >= 0) line++
      begin = until
      if (got >= count) return { content: Buffer.concat(parts), count: got, isMore: begin < read.length || (await file.read(Buffer.alloc(1), 0, 1, at)).bytesRead > 0 }
    }
  }
}

/** Without the beginning of a line that does not fit any more. */
const wholeLines = (bytes: Buffer): Buffer => bytes.subarray(0, bytes.lastIndexOf(10) + 1)

/** Of a change that the app began before it ended: whether the new content is there. What was left beside the file goes; only names that this file makes. */
export async function whatBecame({ temp, real, said }: BegunWrite): Promise<BegunWrite['said'] | null> {
  if (/[\\/]\.nexgile-[0-9a-f]{16}\.tmp$/.test(temp)) await rm(temp, { force: true }).catch(() => {})
  const file = await open(real, constants.O_RDONLY | NOT_FOLLOWED | NOT_WAITED).catch(() => null)
  if (!file) return null
  try {
    const stats = await file.stat()
    return stats.isFile() && stats.size === said.bytes && sha256(await file.readFile()) === said.version ? said : null
  } catch {
    return null
  } finally {
    await file.close()
  }
}

/** For the list of what was done: short, from the picked folder on. */
export function shownIn(folders: readonly SharedFolder[], path: string): string {
  const folder = folders.find((one) => path === one.path || path.startsWith(one.path + sep))
  return folder && path !== folder.path ? relative(folder.path, path) : path
}

