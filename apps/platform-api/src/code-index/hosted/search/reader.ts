/**
 * The files of the code index as a thread reads them (WIS-1): sealed on the disk, opened piece by piece. The pieces that were used last stay in memory up to a limit,
 * over all files of the thread.
 */
import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import type { PortableSource } from '@nexgile/shared/codebase-index/portable'
import { openSegment, sealedSize, SEGMENT_BYTES, segmentAt, segmentsOf } from '../seal.ts'
import type { LocalFile, ThreadProblem } from './messages.ts'

export class FileProblem extends Error {
  constructor(readonly problem: ThreadProblem) {
    super(`code index: ${problem}`)
    this.name = 'FileProblem'
  }
}

/** The open pieces, the one that was used longest ago first. */
export class Pieces {
  private readonly pieces = new Map<string, Buffer>()
  bytes = 0

  constructor(public maxBytes: number) {}

  get(key: string): Buffer | undefined {
    const piece = this.pieces.get(key)
    if (piece) {
      this.pieces.delete(key)
      this.pieces.set(key, piece)
    }
    return piece
  }

  put(key: string, piece: Buffer): void {
    this.pieces.set(key, piece)
    this.bytes += piece.length
    this.shrink()
  }

  shrink(): void {
    for (const [key, piece] of this.pieces) {
      if (this.bytes <= this.maxBytes) return
      this.pieces.delete(key)
      this.bytes -= piece.length
    }
  }

  forget(fileId: string): void {
    for (const [key, piece] of this.pieces) {
      if (!key.startsWith(`${fileId}:`)) continue
      this.pieces.delete(key)
      this.bytes -= piece.length
    }
  }
}

/** One sealed file. It is read at once and not in the background: a thread has nothing else to do. */
export class SealedFile implements PortableSource {
  private readonly fd: number
  readonly size: number

  constructor(private readonly file: LocalFile, private readonly pieces: Pieces) {
    this.size = file.size
    try {
      this.fd = openSync(file.path, 'r')
    } catch (error) {
      throw new FileProblem((error as NodeJS.ErrnoException).code === 'ENOENT' ? 'gone' : 'failed')
    }
    if (fstatSync(this.fd).size !== sealedSize(file.size)) {
      closeSync(this.fd)
      throw new FileProblem('broken')
    }
  }

  async read(from: number, length: number): Promise<Uint8Array> {
    return this.readNow(from, length)
  }

  readNow(from: number, length: number): Uint8Array {
    if (from < 0 || length < 0 || from + length > this.size) throw new FileProblem('broken')
    if (length === 0) return new Uint8Array(0)
    const first = Math.floor(from / SEGMENT_BYTES)
    const last = Math.floor((from + length - 1) / SEGMENT_BYTES)
    if (first === last) return this.piece(first).subarray(from - first * SEGMENT_BYTES, from - first * SEGMENT_BYTES + length)
    const out = Buffer.allocUnsafe(length)
    let at = 0
    for (let segment = first; segment <= last; segment++) {
      const start = segment === first ? from - first * SEGMENT_BYTES : 0
      at += this.piece(segment).copy(out, at, start, Math.min(SEGMENT_BYTES, start + length - at))
    }
    return out
  }

  /** The whole file, piece by piece, past the memory of the pieces. */
  *whole(): Generator<Buffer> {
    for (let segment = 0; segment < segmentsOf(this.size); segment++) yield this.open(segment)
  }

  close(): void {
    closeSync(this.fd)
    this.pieces.forget(this.file.id)
  }

  private piece(segment: number): Buffer {
    const key = `${this.file.id}:${segment}`
    const held = this.pieces.get(key)
    if (held) return held
    const piece = this.open(segment)
    this.pieces.put(key, piece)
    return piece
  }

  private open(segment: number): Buffer {
    const { from, length } = segmentAt(this.size, segment)
    const sealed = Buffer.allocUnsafe(length)
    for (let at = 0; at < length;) {
      const n = readSync(this.fd, sealed, at, length - at, from + at)
      if (n === 0) throw new FileProblem('broken')
      at += n
    }
    try {
      return openSegment(this.file.key, this.size, segment, sealed)
    } catch {
      throw new FileProblem('broken')
    }
  }
}
