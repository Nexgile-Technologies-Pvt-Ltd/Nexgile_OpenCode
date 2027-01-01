/**
 * The one file that carries a chat (CLI-5): its entries one after another, then what they are, then where that begins.
 * What they are comes last, since a size and a checksum are only known once a file was read, and a file that somebody
 * writes meanwhile must not have two answers. Every entry is checked when it is read.
 *
 *   NXMOVE1\n | bytes of the entries | JSON | length of the JSON (8 bytes) | NXMOVE1\n
 */
import { createHash, type Hash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import { Readable } from 'node:stream'
import type { PackEntry } from '@nexgile/shared/chat-moves/types'
import { readProjectPieces } from '@nexgile/shared/agent/project-files'

const MAGIC = Buffer.from('NXMOVE1\n', 'latin1')
const TAIL_BYTES = 8 + MAGIC.length
const MANIFEST_BYTES = 64 * 1024 * 1024

export class PackFileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PackFileError'
  }
}

export class TooLargeError extends Error {
  constructor(readonly limit: number) {
    super(`More than ${limit} bytes`)
    this.name = 'TooLargeError'
  }
}

export class PackWriter {
  private readonly entries: PackEntry[] = []
  private position = MAGIC.length
  private constructor(private readonly file: FileHandle, readonly path: string, private readonly limit: number) {}

  static async create(path: string, limit = Number.POSITIVE_INFINITY): Promise<PackWriter> {
    // 0600: a chat and changed files, in a folder that other accounts of the computer may read
    const file = await open(path, 'wx', 0o600)
    await file.writeFile(MAGIC)
    return new PackWriter(file, path, limit)
  }

  get bytes(): number { return this.position }

  async add(name: string, content: Buffer | string | AsyncIterable<Buffer>): Promise<PackEntry> {
    const hash = createHash('sha256')
    const from = this.position
    const write = async (chunk: Buffer) => {
      if (this.position + chunk.length > this.limit) throw new TooLargeError(this.limit)
      hash.update(chunk)
      await this.file.write(chunk, 0, chunk.length, this.position)
      this.position += chunk.length
    }
    if (typeof content === 'string') await write(Buffer.from(content, 'utf8'))
    else if (Buffer.isBuffer(content)) await write(content)
    else for await (const chunk of content) await write(chunk)
    const entry = { name, size: this.position - from, sha256: hash.digest('hex') }
    this.entries.push(entry)
    return entry
  }

  addFile(name: string, path: string): Promise<PackEntry> {
    return this.add(name, readProjectPieces(path))
  }

  /** Writes what the entries are and closes the file. Answers its size. */
  async finish(manifest: object): Promise<number> {
    const text = Buffer.from(JSON.stringify({ manifest, entries: this.entries }), 'utf8')
    if (text.length > MANIFEST_BYTES) throw new TooLargeError(MANIFEST_BYTES)
    const length = Buffer.alloc(8)
    length.writeBigUInt64BE(BigInt(text.length))
    await this.file.write(Buffer.concat([text, length, MAGIC]), 0, text.length + TAIL_BYTES, this.position)
    await this.file.sync()
    await this.file.close()
    return this.position + text.length + TAIL_BYTES
  }

  async close(): Promise<void> {
    await this.file.close().catch(() => {})
  }
}

interface Placed extends PackEntry { at: number }

export class PackReader {
  private constructor(readonly path: string, readonly manifest: unknown, private readonly entries: ReadonlyMap<string, Placed>) {}

  static async open(path: string): Promise<PackReader> {
    const file = await open(path, 'r')
    try {
      const { size } = await file.stat()
      const read = async (at: number, length: number) => {
        const bytes = Buffer.alloc(length)
        const { bytesRead } = await file.read(bytes, 0, length, at)
        if (bytesRead !== length) throw new PackFileError('The file is cut off.')
        return bytes
      }
      if (size < MAGIC.length + TAIL_BYTES || !(await read(0, MAGIC.length)).equals(MAGIC)) throw new PackFileError('This is not a chat that moved.')
      const tail = await read(size - TAIL_BYTES, TAIL_BYTES)
      if (!tail.subarray(8).equals(MAGIC)) throw new PackFileError('The file is cut off.')
      const length = Number(tail.readBigUInt64BE(0))
      const at = size - TAIL_BYTES - length
      if (length > MANIFEST_BYTES || at < MAGIC.length) throw new PackFileError('The file is damaged.')
      let parsed: { manifest?: unknown; entries?: unknown }
      try {
        parsed = JSON.parse((await read(at, length)).toString('utf8'))
      } catch (error) {
        if (error instanceof PackFileError) throw error
        throw new PackFileError('The file is damaged.')
      }
      const entries = new Map<string, Placed>()
      let next = MAGIC.length
      for (const entry of Array.isArray(parsed.entries) ? parsed.entries as PackEntry[] : []) {
        if (typeof entry?.name !== 'string' || !Number.isSafeInteger(entry.size) || entry.size < 0 || !/^[0-9a-f]{64}$/.test(entry.sha256) || entries.has(entry.name)) {
          throw new PackFileError('The file is damaged.')
        }
        entries.set(entry.name, { name: entry.name, size: entry.size, sha256: entry.sha256, at: next })
        next += entry.size
      }
      // To the byte: nothing stands between the entries and what they are that no entry names
      if (next !== at) throw new PackFileError('The file is damaged.')
      return new PackReader(path, parsed.manifest, entries)
    } finally {
      await file.close()
    }
  }

  has(name: string): boolean { return this.entries.has(name) }
  names(): string[] { return [...this.entries.keys()] }

  private entry(name: string): Placed {
    const entry = this.entries.get(name)
    if (!entry) throw new PackFileError('A part of the file is missing.')
    return entry
  }

  size(name: string): number { return this.entry(name).size }
  sha256(name: string): string { return this.entry(name).sha256 }

  /** Reads the entry to its end. Throws when a byte is not what it was. */
  async check(name: string): Promise<void> {
    for await (const _ of this.stream(name));
  }

  /** The entry as a stream, which fails at its end when a byte is not what it was. */
  stream(name: string): Readable {
    const { at, size, sha256 } = this.entry(name)
    const source = size === 0 ? null : createReadStream(this.path, { start: at, end: at + size - 1 })
    return checked(source, createHash('sha256'), sha256)
  }

  async bytes(name: string): Promise<Buffer> {
    const chunks: Buffer[] = []
    for await (const chunk of this.stream(name)) chunks.push(chunk as Buffer)
    return Buffer.concat(chunks)
  }

  async text(name: string): Promise<string> {
    return (await this.bytes(name)).toString('utf8')
  }
}

function checked(source: Readable | null, hash: Hash, sha256: string): Readable {
  return Readable.from((async function* () {
    if (source) for await (const chunk of source) {
      hash.update(chunk as Buffer)
      yield chunk as Buffer
    }
    if (hash.digest('hex') !== sha256) throw new PackFileError('A part of the file is not what was sent.')
  })(), { objectMode: false })
}
