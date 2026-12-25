/**
 * The object store: bytes that are too big for a row, and archives of releases. Two forms: a folder, for one machine, and a
 * bucket that speaks S3, for a Runtime of several machines. Rows keep the digest and the size (`values.ts`).
 *
 * A key is `<area>/<kind>/<id>/<sha256>`, so an area cannot name the bytes of another one, the same bytes are written
 * once for a run, and what belongs to a run is deleted with its folder.
 */
import { S3Client } from 'bun'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { StoreError } from './errors.ts'

export interface ObjectStore {
  readonly kind: 'folder' | 's3'
  /** Writes the bytes, whole or not at all. Writing the same key again is no harm. */
  put(key: string, bytes: Uint8Array): Promise<void>
  /** The bytes, or null when nothing is there. */
  get(key: string): Promise<Uint8Array | null>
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

function assertPrefix(prefix: string): string {
  if (!prefix.endsWith('/')) throw new TypeError('a prefix of the object store ends with a slash')
  for (const part of prefix.slice(0, -1).split('/')) if (!PART.test(part)) throw new TypeError(`not a prefix of the object store: ${JSON.stringify(prefix.slice(0, 200))}`)
  return prefix
}

export function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex')
}

const CHECK_KEY = 'health/check'

async function checkByWriting(store: ObjectStore): Promise<void> {
  const bytes = new TextEncoder().encode(randomUUID())
  await store.put(CHECK_KEY, bytes)
  // another program may have written its own since: only that something can be read counts
  if ((await store.get(CHECK_KEY)) === null) throw new StoreError('unreachable', `The object store (${store.kind}) does not give back what was written.`)
}

const errorCode = (err: unknown): unknown => (err as { code?: unknown } | null)?.code

/** A folder on this machine, or on a disk that several machines share. */
export class FolderObjects implements ObjectStore {
  readonly kind = 'folder'
  private readonly root: string

  constructor(folder: string) {
    this.root = resolve(folder)
  }

  private pathOf(key: string): string {
    return join(this.root, ...key.split('/'))
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    const path = this.pathOf(assertKey(key))
    // a reader never sees half a file, and the bytes are on the disk before a row names them
    const making = `${path}.${randomUUID()}.part`
    try {
      await mkdir(dirname(path), { recursive: true })
      const file = await open(making, 'wx')
      try {
        await file.writeFile(bytes)
        await file.sync()
      } finally {
        await file.close()
      }
      await rename(making, path)
    } catch (err) {
      await rm(making, { force: true }).catch(() => {})
      if (errorCode(err) === 'ENOSPC') throw new StoreError('full', 'The disk of the object store is full. Nothing was written.', { cause: err })
      throw new StoreError('unreachable', `The folder of the object store cannot be written (${String(errorCode(err) ?? 'unknown error')}).`, { cause: err })
    }
  }

  async get(key: string): Promise<Uint8Array | null> {
    try {
      return new Uint8Array(await readFile(this.pathOf(assertKey(key))))
    } catch (err) {
      if (errorCode(err) === 'ENOENT') return null
      if (err instanceof TypeError) throw err
      throw new StoreError('unreachable', `The folder of the object store cannot be read (${String(errorCode(err) ?? 'unknown error')}).`, { cause: err })
    }
  }

  async deleteUnder(prefix: string): Promise<number> {
    const folder = join(this.root, ...assertPrefix(prefix).slice(0, -1).split('/'))
    if (!folder.startsWith(this.root + sep)) throw new TypeError('a prefix of the object store stays inside it')
    let count = 0
    const walk = async (dir: string): Promise<void> => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) await walk(join(dir, entry.name))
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
      throw new StoreError('unreachable', `The folder of the object store cannot be changed (${String(errorCode(err) ?? 'unknown error')}).`, { cause: err })
    }
  }

  check(): Promise<void> {
    return checkByWriting(this)
  }
}

export interface S3ObjectsOptions {
  bucket: string
  /** Without it Amazon's own address for the region. */
  endpoint?: string
  region?: string
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
  /** A folder in the bucket, when it is shared with something else. */
  prefix?: string
}

/** A bucket of a service that speaks S3. */
export class S3Objects implements ObjectStore {
  readonly kind = 's3'
  private readonly client: S3Client
  private readonly prefix: string

  constructor(options: S3ObjectsOptions) {
    const { prefix, ...client } = options
    this.prefix = prefix ? assertPrefix(prefix.endsWith('/') ? prefix : `${prefix}/`) : ''
    this.client = new S3Client(client)
  }

  /** The service's error, without the signed address that Bun puts into some of them. */
  private problem(err: unknown, what: string): StoreError {
    const code = errorCode(err)
    return new StoreError('unreachable', `The object store (S3) refused ${what}${typeof code === 'string' && /^[A-Za-z0-9_]{1,60}$/.test(code) ? `: ${code}` : ''}.`, { cause: err })
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    const at = this.prefix + assertKey(key)
    try {
      await this.client.write(at, bytes, { type: 'application/octet-stream', retry: 3 })
    } catch (err) {
      throw this.problem(err, 'to write')
    }
  }

  async get(key: string): Promise<Uint8Array | null> {
    const at = this.prefix + assertKey(key)
    try {
      return new Uint8Array(await this.client.file(at).arrayBuffer())
    } catch (err) {
      if (errorCode(err) === 'NoSuchKey' || errorCode(err) === 'ERR_S3_FILE_NOT_FOUND') return null
      throw this.problem(err, 'to read')
    }
  }

  async deleteUnder(prefix: string): Promise<number> {
    const under = this.prefix + assertPrefix(prefix)
    let count = 0
    try {
      for (;;) {
        // always the first page: what it named is gone in the next round
        const page = await this.client.list({ prefix: under, maxKeys: 1000 })
        const keys = (page.contents ?? []).map((object) => object.key)
        if (keys.length === 0) return count
        await Promise.all(keys.map((key) => this.client.delete(key)))
        count += keys.length
      }
    } catch (err) {
      throw this.problem(err, 'to delete')
    }
  }

  check(): Promise<void> {
    return checkByWriting(this)
  }
}
