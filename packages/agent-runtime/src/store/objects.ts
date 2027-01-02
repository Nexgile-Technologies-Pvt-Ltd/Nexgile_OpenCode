/**
 * The object store: bytes that are too big for a row, and archives of releases. A folder is for one machine; a bucket of S3 or
 * a container of Azure is for a Runtime of several machines (`buckets.ts`). Rows keep the digest and the size (`values.ts`).
 *
 * A key is `<area>/<kind>/<id>/<sha256>`, so an area cannot name the bytes of another one, the same bytes are written
 * once for a run, and what belongs to a run is deleted with its folder.
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, readdir, readFile, rm, stat } from 'node:fs/promises'
import ownPaths, { dirname, join, resolve, sep } from 'node:path'
import { takePlace } from '../own-process/take-place.ts'
import { StoreError } from './errors.ts'

export interface ObjectStore {
  readonly kind: 'folder' | 's3' | 'azure'
  /** Writes the bytes, whole or not at all. Writing the same key again is no harm. `digest`: their SHA-256 in hex, from whoever has counted it already. */
  put(key: string, bytes: Uint8Array, digest?: string): Promise<void>
  /** The bytes, or null when nothing is there. They are a copy of their own: whoever asked can change them, or give their memory back. */
  get(key: string): Promise<Uint8Array | null>
  /** Deletes one. When it is not there, that is fine. */
  delete(key: string): Promise<void>
  /** Deletes everything whose key begins with `prefix`, which ends in `/`. Returns how many. It can be run again after a stop. */
  deleteUnder(prefix: string): Promise<number>
  /** Throws when bytes cannot be written and read now; for the health check. */
  check(): Promise<void>
}

const PART = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/

/** `key` itself, when it is a key: at least two parts, no empty one and none that begins with a dot. */
export function assertKey(key: string): string {
  const parts = key.split('/')
  if (parts.length < 2 || !parts.every((part) => PART.test(part))) throw new TypeError(`not a key of the object store: ${JSON.stringify(key.slice(0, 200))}`)
  return key
}

export function assertPrefix(prefix: string): string {
  if (!prefix.endsWith('/')) throw new TypeError('a prefix of the object store ends with a slash')
  for (const part of prefix.slice(0, -1).split('/')) if (!PART.test(part)) throw new TypeError(`not a prefix of the object store: ${JSON.stringify(prefix.slice(0, 200))}`)
  return prefix
}

export function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex')
}

const CHECK_KEY = 'health/check'

export async function checkByWriting(store: ObjectStore): Promise<void> {
  const bytes = new TextEncoder().encode(randomUUID())
  await store.put(CHECK_KEY, bytes)
  // another program may have written its own since: only that something can be read counts
  if ((await store.get(CHECK_KEY)) === null) throw new StoreError('unreachable', `The object store (${store.kind}) does not give back what was written.`, { objectStore: 'does not give back what was written' })
}

const errorCode = (err: unknown): unknown => (err as { code?: unknown } | null)?.code

function folderAway(what: 'written' | 'read' | 'changed', err: unknown): StoreError {
  const why = String(errorCode(err) ?? 'unknown error')
  return new StoreError('unreachable', `The folder of the object store cannot be ${what} (${why}).`, { cause: err, objectStore: why })
}

/** The disk is full, or what this user may have of it. */
const NO_ROOM: ReadonlySet<unknown> = new Set(['ENOSPC', 'EDQUOT'])
/** What Windows and some shared disks say to a wish that they cannot fulfil for a folder. PostgreSQL goes on there too. */
const NOT_FOR_FOLDERS: ReadonlySet<unknown> = new Set(['EISDIR', 'EINVAL', 'EBADF', 'EPERM', 'EACCES', 'ENOTSUP'])

const FOLDER_WENT: ReadonlySet<unknown> = new Set(['ENOENT', 'EEXIST'])
/** How often something is written again when its folder is deleted meanwhile. */
const MOST_TRIES = 5

/** Waits until the names in a folder are on the disk. */
async function syncNames(folder: string): Promise<void> {
  try {
    const opened = await open(folder, 'r')
    try {
      await opened.sync()
    } finally {
      await opened.close()
    }
  } catch (err) {
    if (!NOT_FOR_FOLDERS.has(errorCode(err))) throw err
  }
}

/**
 * The folders whose names have to be on the disk for a file in `folder`: this one, and those above it up to the one that was there before. `made` is the first
 * folder that `mkdir` has made, in its own words: Windows can say it in the long form, `\\?\D:\objects`. The way up ends at the top of the disk in any case.
 */
export function foldersWithNames(folder: string, made: string | undefined, { dirname, toNamespacedPath }: Pick<typeof ownPaths, 'dirname' | 'toNamespacedPath'> = ownPaths): string[] {
  const folders = [folder]
  if (made === undefined) return folders
  const before = toNamespacedPath(dirname(made))
  for (let at = folder; toNamespacedPath(at) !== before && dirname(at) !== at; folders.push(at)) at = dirname(at)
  return folders
}

/** In the folder of the values: the files that are being written. No key begins with a dot, so nobody finds one as a value. */
export const MAKING_FOLDER = '.making'
const TIDY_MS = 60 * 60_000
/** What a program that was killed has left. A day is longer than any file takes, and than the clocks of machines that share a disk lie apart. */
const LEFT_AFTER_MS = 24 * 60 * 60_000

/** A folder on this machine, or on a disk that several machines share. */
export class FolderObjects implements ObjectStore {
  readonly kind = 'folder'
  private readonly root: string
  private readonly making: string
  private tidiedAt = -Infinity

  /** `keepNames` waits until the names in a folder are on the disk. A test looks which ones it is asked for. */
  constructor(
    folder: string,
    private readonly keepNames: (folder: string) => Promise<void> = syncNames,
  ) {
    this.root = resolve(folder)
    this.making = join(this.root, MAKING_FOLDER)
  }

  private pathOf(key: string): string {
    return join(this.root, ...key.split('/'))
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    const path = this.pathOf(assertKey(key))
    for (let tries = 1; ; tries++) {
      try {
        return await this.write(path, bytes)
      } catch (err) {
        if (NO_ROOM.has(errorCode(err))) throw new StoreError('full', 'The disk of the object store is full. Nothing was written.', { cause: err, objectStore: String(errorCode(err)) })
        // `deleteUnder` took the folder away between two of the steps, or while it was made
        if (!FOLDER_WENT.has(errorCode(err)) || tries === MOST_TRIES) throw folderAway('written', err)
      }
    }
  }

  private async write(path: string, bytes: Uint8Array): Promise<void> {
    // a reader never sees half a file, and the bytes are on the disk before a row names them
    const making = join(this.making, randomUUID())
    try {
      const made = await mkdir(dirname(path), { recursive: true })
      await mkdir(this.making, { recursive: true })
      const file = await open(making, 'wx')
      try {
        await file.writeFile(bytes)
        await file.sync()
      } finally {
        await file.close()
      }
      await takePlace(making, path)
      // a loss of power takes away a name that only the memory knows, also that of a new folder, and the bytes with it
      for (const folder of foldersWithNames(dirname(path), made)) await this.keepNames(folder)
    } catch (err) {
      await rm(making, { force: true }).catch(() => {})
      throw err
    }
    void this.tidy()
  }

  /** Nobody knows the files of a program that was killed while it wrote them, so nothing else would ever delete them. */
  private async tidy(): Promise<void> {
    const now = Date.now()
    if (now - this.tidiedAt < TIDY_MS) return
    this.tidiedAt = now
    for (const name of await readdir(this.making).catch(() => [])) {
      const path = join(this.making, name)
      const at = await stat(path).then(({ mtimeMs }) => mtimeMs, () => now)
      if (now - at > LEFT_AFTER_MS) await rm(path, { force: true }).catch(() => {})
    }
  }

  async get(key: string): Promise<Uint8Array | null> {
    try {
      const { buffer, byteOffset, byteLength } = await readFile(this.pathOf(assertKey(key)))
      return new Uint8Array(buffer, byteOffset, byteLength)
    } catch (err) {
      if (errorCode(err) === 'ENOENT') return null
      if (err instanceof TypeError) throw err
      throw folderAway('read', err)
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await rm(this.pathOf(assertKey(key)), { force: true })
    } catch (err) {
      if (err instanceof TypeError) throw err
      throw folderAway('changed', err)
    }
  }

  async deleteUnder(prefix: string): Promise<number> {
    const folder = join(this.root, ...assertPrefix(prefix).slice(0, -1).split('/'))
    if (!folder.startsWith(this.root + sep)) throw new TypeError('a prefix of the object store stays inside it')
    let count = 0
    const walk = async (dir: string): Promise<void> => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) await walk(join(dir, entry.name))
        // before 2027 a file had this name while it was written
        else if (!entry.name.endsWith('.part')) count++
      }
    }
    try {
      if (!(await stat(folder)).isDirectory()) return 0
      await walk(folder)
      await rm(folder, { recursive: true, force: true })
      return count
    } catch (err) {
      if (errorCode(err) === 'ENOENT') return count
      throw folderAway('changed', err)
    }
  }

  check(): Promise<void> {
    return checkByWriting(this)
  }
}
