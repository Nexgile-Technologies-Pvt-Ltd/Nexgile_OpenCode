/** Reading the uploaded file piece by piece (RPO-17): up to 2 GB of it are in object storage, and only a window here. */
import { ArchiveError } from './failure.ts'

export interface ArchiveSource {
  size: number
  /** Exactly these bytes of the file. */
  read(at: number, length: number): Promise<Uint8Array>
}

export const WINDOW_BYTES = 8 * 1024 * 1024

/** The file as the reader of a zip asks for it: small pieces, most of them one after the other. */
export class Window {
  private bytes = Buffer.alloc(0)
  private from = 0

  constructor(
    private readonly source: ArchiveSource,
    private readonly windowBytes = WINDOW_BYTES,
  ) {}

  get size(): number {
    return this.source.size
  }

  /** A view that holds until the next call. Beyond the end of the file: `cut_off`. */
  async at(at: number, length: number): Promise<Buffer> {
    if (!Number.isSafeInteger(at) || at < 0 || at + length > this.source.size) throw new ArchiveError('cut_off')
    if (at < this.from || at + length > this.from + this.bytes.length) {
      const wanted = Math.min(Math.max(length, this.windowBytes), this.source.size - at)
      // released first: with a large file both would be here at once
      this.bytes = Buffer.alloc(0)
      const read = await this.source.read(at, wanted)
      if (read.byteLength !== wanted) throw new Error('the storage gave fewer bytes than asked for')
      this.bytes = Buffer.from(read.buffer as ArrayBuffer, read.byteOffset, read.byteLength)
      this.from = at
    }
    return this.bytes.subarray(at - this.from, at - this.from + length)
  }
}

/** The file from its start to its end. */
export async function* windows(source: ArchiveSource, windowBytes = WINDOW_BYTES): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < source.size; at += windowBytes) yield await source.read(at, Math.min(windowBytes, source.size - at))
}

/** Bytes that come in pieces, read in the pieces that are needed. */
export class Pieces {
  private waiting: Buffer[] = []
  private have = 0

  constructor(private readonly from: AsyncIterator<Uint8Array>) {}

  /** `length` bytes; null when there is nothing any more. Fewer than asked for: `cut_off`. */
  async take(length: number): Promise<Buffer | null> {
    while (this.have < length) {
      const { done, value } = await this.from.next()
      if (done) {
        if (this.have === 0) return null
        throw new ArchiveError('cut_off')
      }
      if (value.byteLength === 0) continue
      this.waiting.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
      this.have += value.byteLength
    }
    const out: Buffer[] = []
    for (let left = length; left > 0; ) {
      const first = this.waiting[0]!
      if (first.length <= left) {
        out.push(first)
        this.waiting.shift()
        left -= first.length
      } else {
        out.push(first.subarray(0, left))
        this.waiting[0] = first.subarray(left)
        left = 0
      }
    }
    this.have -= length
    return out.length === 1 ? out[0]! : Buffer.concat(out, length)
  }

  /** `seen`: asked after each piece with how much was skipped. */
  async skip(length: number, seen?: (skipped: number) => void): Promise<void> {
    for (let left = length; left > 0; ) {
      const piece = Math.min(left, 1024 * 1024)
      if (!(await this.take(piece))) throw new ArchiveError('cut_off')
      left -= piece
      seen?.(length - left)
    }
  }

  /** Everything that is left, thrown away; its length. */
  async rest(maxBytes: number): Promise<number> {
    let length = this.have
    this.waiting = []
    this.have = 0
    for (;;) {
      const { done, value } = await this.from.next()
      if (done) return length
      length += value.byteLength
      if (length > maxBytes) throw new ArchiveError('too_large')
    }
  }
}
