/**
 * The bytes of a file in the object store: parts of at most 1 MB, each encrypted with the key of the file and bound to its place in it. So a file
 * is never whole in the memory, and one that arrives over a slow line goes on where it stopped. The key of the file is encrypted with a key of the
 * Runtime: whoever has a copy of the object store, or of the database, or of both, reads nothing.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { Readable } from '@nexgile/agent-spec/file-kinds'
import { giveBack } from '../bytes/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import { decryptLarge, encryptLarge, type RuntimeKeys } from '../record/case-keys.ts'
import { openSecret, sealSecret, type SealedSecret } from '../secrets/stored.ts'
import type { FilePart, FileRow, ObjectStore } from '../store/index.ts'
import { assertKey } from '../store/objects.ts'
import { folderOfFile } from './folder.ts'

export const PART_BYTES = 1024 * 1024
/**
 * What has one owner is given back at once (`giveBack`): the pieces that come in, what is encrypted of them, and a part that was looked at. Of the
 * others, the Runtime does not know when somebody is done with them. Bun frees those only when it tidies up, and does that far too late when many files
 * move at once. So after each of so many bytes it does it now. Nothing else goes on meanwhile: 20 to 50 ms in a quiet program, 200 ms in one with much
 * work. So it takes at most a twentieth of the time, unless very many bytes wait for it.
 */
const TIDY_BYTES = 64 * 1024 * 1024
const TIDY_BYTES_AT_ONCE = 256 * 1024 * 1024
const TIDY_REST = 20

/** Says after each part of a file whether it is time to tidy up. `now`: in milliseconds. */
export class Tidying {
  private moved = 0
  private restsUntil = 0
  constructor(private readonly tidyUp: () => void, private readonly now: () => number = () => performance.now()) {}

  after(bytes: number): void {
    this.moved += bytes
    if (this.moved < TIDY_BYTES) return
    const began = this.now()
    if (began < this.restsUntil && this.moved < TIDY_BYTES_AT_ONCE) return
    this.moved = 0
    this.tidyUp()
    const ended = this.now()
    this.restsUntil = ended + (ended - began) * (TIDY_REST - 1)
  }
}
const tidying = new Tidying(() => Bun.gc(true))

const KEY_BYTES = 32

export const newFileKey = (keys: RuntimeKeys, areaId: string, id: string): SealedSecret => sealSecret(keys, ['file', areaId, id], randomBytes(KEY_BYTES).toString('base64'))
/** Opens the bytes of this file, and what was read on its pages when it belongs to no case. */
export const keyOf = (keys: RuntimeKeys, areaId: string, id: string, sealed: SealedSecret): Uint8Array => new Uint8Array(Buffer.from(openSecret(keys, ['file', areaId, id], sealed), 'base64'))

const placeOf = (areaId: string, id: string, at: number): string => `file ${canonicalJson([areaId, id, at])}`

/** Where the bytes of a file are. */
export type Bytes = Pick<FileRow, 'id' | 'parts' | 'size' | 'dataKey'>

/** The bytes of a file are gone from the object store, or are other ones than those that arrived. */
export class FileLost extends Error {
  override readonly name = 'FileLost'
}

export class FileParts {
  constructor(private readonly deps: { objects: ObjectStore; keys: RuntimeKeys }) {}

  /**
   * Writes the part that begins at `at`. Its name is the digest of what is written, as everywhere in the object store. The same bytes are never
   * encrypted the same way twice, so two that send the same file do not write over each other's part.
   */
  async write(areaId: string, { id, dataKey }: Pick<FileRow, 'id' | 'dataKey'>, at: number, bytes: Uint8Array): Promise<FilePart> {
    const { objects, keys } = this.deps
    const sealed = await encryptLarge(keyOf(keys, areaId, id, dataKey!), placeOf(areaId, id, at), bytes)
    const name = Buffer.from(await crypto.subtle.digest('SHA-256', sealed)).toString('hex')
    await objects.put(assertKey(`${folderOfFile(areaId, id)}${name}`), sealed, name)
    giveBack(sealed)
    return { name, size: bytes.length }
  }

  /** One part after the other. Whoever is done with one can give its memory back before it takes the next (`giveBack`). Throws `FileLost`. */
  async *read(areaId: string, file: Bytes, signal?: AbortSignal): AsyncGenerator<Uint8Array> {
    let at = 0
    for (const part of file.parts) {
      signal?.throwIfAborted()
      const bytes = await this.part(areaId, file, part, at)
      yield bytes
      if (bytes.length > 0) tidying.after(part.size)
      at += part.size
    }
  }

  /** The whole file. Null: its bytes are lost. */
  async whole(areaId: string, file: Bytes & Pick<FileRow, 'digest'>): Promise<Uint8Array | null> {
    const all = new Uint8Array(file.size)
    let at = 0
    try {
      for await (const bytes of this.read(areaId, file)) {
        all.set(bytes, at)
        at += bytes.length
        giveBack(bytes)
      }
    } catch (error) {
      if (error instanceof FileLost) return null
      throw error
    }
    return at === file.size && createHash('sha256').update(all).digest('hex') === file.digest ? all : null
  }

  /** One part after the other, and at the end nothing more when all of them together are not the file. Throws `FileLost`, also then: whoever uses them has to wait for the end. */
  async *proven(areaId: string, file: Bytes & Pick<FileRow, 'digest'>, signal?: AbortSignal): AsyncGenerator<Uint8Array> {
    const hash = createHash('sha256')
    let size = 0
    for await (const bytes of this.read(areaId, file, signal)) {
      hash.update(bytes)
      size += bytes.length
      yield bytes
    }
    if (size !== file.size || hash.digest('hex') !== file.digest) throw new FileLost(`The bytes of the file ${file.id} are not all there.`)
  }

  /** For whoever looks at a few places of it. The last parts stay at hand. */
  readable(areaId: string, file: Bytes): Readable {
    const starts: number[] = []
    let end = 0
    for (const { size } of file.parts) {
      starts.push(end)
      end += size
    }
    const near = new Map<number, Uint8Array>()
    const partAt = async (index: number): Promise<Uint8Array> => {
      const known = near.get(index)
      if (known) return known
      const bytes = await this.part(areaId, file, file.parts[index]!, starts[index]!)
      tidying.after(bytes.length)
      if (near.size === 2) near.delete(near.keys().next().value!)
      near.set(index, bytes)
      return bytes
    }
    return {
      size: file.size,
      async read(from, to) {
        const [first, last] = [Math.max(0, from), Math.min(to, file.size)]
        const found: Uint8Array[] = []
        for (const [index, start] of starts.entries()) {
          const size = file.parts[index]!.size
          if (start + size > first && start < last) found.push((await partAt(index)).subarray(Math.max(0, first - start), last - start))
        }
        return found.length === 1 ? found[0]! : new Uint8Array(Buffer.concat(found))
      },
    }
  }

  private async part(areaId: string, { id, dataKey }: Bytes, { name, size }: FilePart, at: number): Promise<Uint8Array> {
    const sealed = dataKey && (await this.deps.objects.get(assertKey(`${folderOfFile(areaId, id)}${name}`)))
    if (!sealed) throw new FileLost(`The object store has no bytes for a part of the file ${id}.`)
    const key = keyOf(this.deps.keys, areaId, id, dataKey)
    let bytes: Uint8Array
    try {
      bytes = await decryptLarge(key, placeOf(areaId, id, at), sealed)
    } catch {
      throw new FileLost(`The bytes of the file ${id} were changed in the object store.`)
    } finally {
      giveBack(sealed)
    }
    if (bytes.length !== size) throw new FileLost(`The bytes of the file ${id} were changed in the object store.`)
    tidying.after(size)
    return bytes
  }
}
