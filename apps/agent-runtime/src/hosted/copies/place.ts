/**
 * Where the copies of a hosted Runtime lie (RDY-7): a bucket in the second place of its region, or a folder of this computer for development and tests. Everything in it is sealed (`sealed.ts`), and the names say
 * nothing of the customer:
 *
 *     base/<copy>/data     a whole copy of the database, as pg_basebackup makes it
 *     base/<copy>/about    what it is, and the counts of its moment
 *     log/<line>/<name>    the log of the database since then, piece by piece
 *     files/<name>/<sum>   each file of the Runtime, in each of its versions
 *     gone/<name>          since when a file is not there any more
 *
 * This machine writes and reads them, and cannot delete one: that does the platform, when their time is over.
 */
import { createReadStream } from 'node:fs'
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Bucket, type Listed } from '../bucket.ts'
import { inFolder } from '../export.ts'
import type { Spec } from '../settings.ts'

export interface CopyPlace {
  /** A small one. Whole or not at all. */
  put(name: string, bytes: Uint8Array): Promise<void>
  /** Of any size. Nothing of it is there when it does not come to its end. */
  write(name: string, pieces: AsyncIterable<Uint8Array>): Promise<void>
  /** Null: there is none. */
  get(name: string): Promise<Uint8Array | null>
  stream(name: string): AsyncIterable<Uint8Array>
  /** In the order of the names. */
  list(prefix: string): AsyncIterable<Listed>
}

export class FolderPlace implements CopyPlace {
  constructor(private readonly folder: string) {}

  async put(name: string, bytes: Uint8Array): Promise<void> {
    await this.write(name, (async function* () {
      yield bytes
    })())
  }

  async write(name: string, pieces: AsyncIterable<Uint8Array>): Promise<void> {
    const file = join(this.folder, name)
    // two programs can write the same one at the same time
    const half = join(this.folder, '.half', Bun.randomUUIDv7())
    await mkdir(dirname(file), { recursive: true })
    await mkdir(dirname(half), { recursive: true })
    const out = await open(half, 'w', 0o600)
    try {
      for await (const piece of pieces) await out.writeFile(piece)
      await out.sync()
      await out.close()
      await rename(half, file)
    } catch (err) {
      await out.close().catch(() => {})
      await rm(half, { force: true })
      throw err
    }
  }

  get = (name: string): Promise<Uint8Array | null> =>
    readFile(join(this.folder, name)).catch((err: unknown) => {
      if ((err as { code?: unknown }).code === 'ENOENT') return null
      throw err
    })

  stream = (name: string): AsyncIterable<Uint8Array> => createReadStream(join(this.folder, name))

  async *list(prefix: string): AsyncGenerator<Listed> {
    // a prefix ends with a whole part of the name
    for await (const { path, bytes, at } of inFolder(join(this.folder, prefix)).list()) yield { key: `${prefix}${path}`, bytes, at }
  }
}

export class BucketPlace implements CopyPlace {
  constructor(private readonly bucket: Bucket) {}
  put = (name: string, bytes: Uint8Array): Promise<void> => this.bucket.put(name, new Uint8Array(bytes))
  write = (name: string, pieces: AsyncIterable<Uint8Array>): Promise<void> => this.bucket.write(name, pieces)
  get = (name: string): Promise<Uint8Array | null> => this.bucket.get(name)
  stream = (name: string): AsyncIterable<Uint8Array> => this.bucket.stream(name)
  list = (prefix: string): AsyncIterable<Listed> => this.bucket.list(prefix)
}

export const placeOf = (place: NonNullable<Spec['copies']>['place']): CopyPlace => ('folder' in place ? new FolderPlace(place.folder) : new BucketPlace(new Bucket(place.bucket)))
