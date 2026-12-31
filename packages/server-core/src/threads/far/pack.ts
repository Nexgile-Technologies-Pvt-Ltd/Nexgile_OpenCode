/**
 * Files on their way between a workspace and the machine of one of its threads (MCH-2): one compressed file that holds many, each with a
 * line that says what it is. It is written to the disk, sent in parts, put together again and checked before anything of it is placed, so
 * a line that breaks leaves nothing half there.
 *
 * Inside the gzip stream, for each entry: the length of its line (4 bytes, big endian), the line (JSON), and its bytes (`size` of the line).
 */
import { createHash } from 'crypto'
import { chmodSync, closeSync, createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readSync, renameSync, rmSync, statSync, writeSync } from 'fs'
import { dirname, join } from 'path'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { createGunzip, createGzip } from 'zlib'
import { FILE_PART_BYTES } from './protocol'

/** The line of one file. What else it says is its reader's. */
export interface PackHead { size: number; mode?: number }

/** A file that goes into a pack: from the disk, or its text. */
export type PackEntry<H extends object> = { head: H } & ({ file: string } | { text: string })

export interface Pack { file: string; bytes: number; parts: number; digest: string }

const CHUNK = 256 * 1024
/** A line longer than this is no line. */
const MAX_LINE = 1024 * 1024

/** Writes `entries` into `file`. A file that is gone by now is left out, one that changes size meanwhile is as long as it was. */
export async function writePack<H extends object>(file: string, entries: Iterable<PackEntry<H>>): Promise<Pack> {
  mkdirSync(dirname(file), { recursive: true })
  await pipeline(Readable.from(bytesOf(entries), { objectMode: false }), createGzip({ level: 6 }), createWriteStream(file, { mode: 0o600 }))
  return { file, ...await measure(file) }
}

export async function measure(file: string): Promise<Omit<Pack, 'file'>> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  const bytes = statSync(file).size
  return { bytes, parts: Math.max(1, Math.ceil(bytes / FILE_PART_BYTES)), digest: hash.digest('hex') }
}

function* bytesOf<H extends object>(entries: Iterable<PackEntry<H>>): Generator<Buffer> {
  for (const entry of entries) {
    if ('text' in entry) {
      const data = Buffer.from(entry.text, 'utf-8')
      yield lineOf({ ...entry.head, size: data.length })
      if (data.length) yield data
      continue
    }
    let fd: number
    let size: number
    let mode: number
    try {
      const is = statSync(entry.file)
      if (!is.isFile()) continue
      ;({ size, mode } = is)
      fd = openSync(entry.file, 'r')
    } catch {
      continue
    }
    try {
      yield lineOf({ ...entry.head, size, ...(mode & 0o111 ? { mode: 0o755 } : {}) })
      for (let left = size; left > 0;) {
        const chunk = Buffer.alloc(Math.min(CHUNK, left))
        const read = readSync(fd, chunk, 0, chunk.length, null)
        // It was cut meanwhile: the rest is nothing, so that the next entry is found
        yield read > 0 ? chunk.subarray(0, read) : chunk
        left -= read > 0 ? read : chunk.length
      }
    } finally {
      closeSync(fd)
    }
  }
}

function lineOf(head: object): Buffer {
  const line = Buffer.from(JSON.stringify(head), 'utf-8')
  const length = Buffer.alloc(4)
  length.writeUInt32BE(line.length)
  return Buffer.concat([length, line])
}

/**
 * Reads a pack. `place` says where each file goes (its folder is made; it is there whole or not at all), 'text' to be given it as text, or
 * null to pass over it. `placed` is told of each when it is there.
 */
export async function readPack<H extends object>(
  file: string,
  place: (head: H & PackHead) => string | 'text' | null,
  placed: (head: H & PackHead, text?: string) => void | Promise<void> = () => {},
): Promise<number> {
  const source = createReadStream(file)
  const reader = new Bytes(source.pipe(createGunzip()))
  source.on('error', error => reader.fail(error))
  let count = 0
  for (;;) {
    const length = await reader.take(4, true)
    if (!length) return count
    const lineLength = length.readUInt32BE(0)
    if (lineLength > MAX_LINE) throw new Error('This is no pack of files')
    const head = JSON.parse((await reader.take(lineLength))!.toString('utf-8')) as H & PackHead
    if (!Number.isSafeInteger(head.size) || head.size < 0) throw new Error('This is no pack of files')
    const to = place(head)
    if (to === 'text') {
      const parts: Buffer[] = []
      for (let left = head.size; left > 0;) {
        const chunk = (await reader.take(Math.min(CHUNK, left)))!
        parts.push(chunk)
        left -= chunk.length
      }
      await placed(head, Buffer.concat(parts).toString('utf-8'))
    } else if (to === null) {
      for (let left = head.size; left > 0;) left -= (await reader.take(Math.min(CHUNK, left)))!.length
      continue
    } else {
      mkdirSync(dirname(to), { recursive: true })
      const half = `${to}.arriving`
      const fd = openSync(half, 'w', 0o644)
      try {
        for (let left = head.size; left > 0;) {
          const chunk = (await reader.take(Math.min(CHUNK, left)))!
          writeSync(fd, chunk)
          left -= chunk.length
        }
      } catch (error) {
        closeSync(fd)
        rmSync(half, { force: true })
        throw error
      }
      closeSync(fd)
      if (head.mode) chmodSync(half, head.mode & 0o777)
      renameSync(half, to)
      await placed(head)
    }
    count++
  }
}

/** Exactly so many bytes of a stream at a time. */
class Bytes {
  private readonly source: AsyncIterator<Buffer>
  private rest: Buffer = Buffer.alloc(0)
  private error: Error | null = null

  constructor(private readonly stream: Readable) {
    this.source = stream[Symbol.asyncIterator]() as AsyncIterator<Buffer>
  }

  fail(error: Error): void {
    this.error = error
    this.stream.destroy(error)
  }

  /** `mayEnd`: null when nothing follows. */
  async take(count: number, mayEnd = false): Promise<Buffer | null> {
    const parts: Buffer[] = []
    let has = 0
    while (has < count) {
      if (!this.rest.length) {
        const next = await this.source.next()
        if (next.done) {
          if (this.error) throw this.error
          if (mayEnd && has === 0) return null
          throw new Error('The pack of files ends too early')
        }
        this.rest = next.value
      }
      const part = this.rest.subarray(0, count - has)
      parts.push(part)
      has += part.length
      this.rest = this.rest.subarray(part.length)
    }
    return parts.length === 1 ? parts[0]! : Buffer.concat(parts, count)
  }
}

/** One part of a pack, as text for the line. */
export function partOf(file: string, part: number): string {
  const fd = openSync(file, 'r')
  try {
    const size = statSync(file).size
    const from = part * FILE_PART_BYTES
    const chunk = Buffer.alloc(Math.max(0, Math.min(FILE_PART_BYTES, size - from)))
    let has = 0
    while (has < chunk.length) {
      const read = readSync(fd, chunk, has, chunk.length - has, from + has)
      if (read === 0) break
      has += read
    }
    return chunk.subarray(0, has).toString('base64')
  } finally {
    closeSync(fd)
  }
}

/** The parts of a pack that arrive one after another. A part that came already is passed over, and a pack is whole only with its digest. */
export class ArrivingPack {
  constructor(private readonly dir: string) {}

  /** The whole pack's file, once its last part is here. */
  async take(input: { id: string; part: number; parts: number; digest: string; data: string }): Promise<string | null> {
    if (!/^[0-9a-zA-Z-]{1,64}$/.test(input.id)) throw new Error('This is no name of a pack')
    const file = join(this.dir, `${input.id}.pack`)
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const has = existsSync(file) ? statSync(file).size : 0
    const from = input.part * FILE_PART_BYTES
    if (has < from) throw new Error('A part of the pack is missing')
    if (has === from) {
      const fd = openSync(file, input.part === 0 ? 'w' : 'a', 0o600)
      try {
        writeSync(fd, Buffer.from(input.data, 'base64'))
      } finally {
        closeSync(fd)
      }
    }
    if (input.part < input.parts - 1) return null
    const { digest } = await measure(file)
    if (digest === input.digest) return file
    rmSync(file, { force: true })
    throw new Error('The pack of files did not arrive whole')
  }

  drop(id: string): void {
    rmSync(join(this.dir, `${id}.pack`), { force: true })
  }
}
