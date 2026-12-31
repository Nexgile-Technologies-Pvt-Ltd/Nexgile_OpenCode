/**
 * What a request sends when a file is in it (docs/agents/http.md#files). The bytes are read while they are sent, so a file of 100 MB never lies in
 * the memory as a whole. The same body can be read again: for its signature, and when the request goes once more.
 */
import { createHash } from 'node:crypto'
import type { SentFile } from '../../contracts/index.ts'
import { FileLost } from '../../files/parts.ts'
import { CallFailure } from '../failure.ts'

/** A text as it is, or a file: its bytes, or all of it as Base64. `escaped`: as Base64 in a form of single values, where "+", "/" and "=" mean something. */
export type BodyPiece = string | Uint8Array | { file: Pick<SentFile, 'name' | 'size' | 'read'>; as: 'bytes' | 'base64' | 'escaped' }

/** One that is here already, and leaves as one part. */
const isWhole = (piece: BodyPiece): piece is string | Uint8Array => typeof piece === 'string' || piece instanceof Uint8Array

/** So much of a text of Base64 leaves at once. Every three bytes are four signs. */
const AT_ONCE = 3 * 64 * 1024

export class FileBody {
  private measured: { size: number; digest: string } | null = null

  constructor(private readonly pieces: readonly BodyPiece[]) {}

  /** In bytes, for `Content-Length`: old systems take nothing without it. Null: only whoever has read all of it knows. */
  get size(): number | null {
    if (this.measured) return this.measured.size
    let size = 0
    for (const piece of this.pieces) {
      if (typeof piece === 'string') size += Buffer.byteLength(piece, 'utf8')
      else if (piece instanceof Uint8Array) size += piece.length
      else if (piece.as === 'bytes') size += piece.file.size
      else if (piece.as === 'base64') size += Math.ceil(piece.file.size / 3) * 4
      else return null
    }
    return size
  }

  /** SHA-256 in hexadecimal digits, for a signature over what is sent. Only after `measure`. */
  get digest(): string {
    if (!this.measured) throw new TypeError('Nobody has read this body yet.')
    return this.measured.digest
  }

  /** Reads all of it once, for its size and its digest. */
  async measure(signal: AbortSignal): Promise<void> {
    if (this.measured) return
    const digest = createHash('sha256')
    let size = 0
    for await (const bytes of this.read(signal)) {
      digest.update(bytes)
      size += bytes.length
    }
    this.measured = { size, digest: digest.digest('hex') }
  }

  /**
   * For `fetch`, which takes the next part only when the last one has left. The first bytes of the first file are here before anything leaves, so a
   * request with a file that is gone is never begun. `end`: nobody reads on, when the request has not even left.
   */
  async leaving(signal: AbortSignal): Promise<{ bytes: ReadableStream<Uint8Array>; end(): void }> {
    const parts = this.read(signal)
    const early: Array<IteratorResult<Uint8Array, void>> = []
    for (let left = this.pieces.findIndex((piece) => !isWhole(piece)) + 1; left > 0; left--) early.push(await parts.next())
    const end = async () => void (await parts.return(undefined))
    const bytes = new ReadableStream<Uint8Array>({
      async pull(controller: ReadableStreamDefaultController<Uint8Array>) {
        const { done, value } = early.shift() ?? (await parts.next())
        if (done) controller.close()
        else controller.enqueue(value!)
      },
      cancel: end,
    }, { highWaterMark: 0 })
    return { bytes, end: () => void end().catch(() => {}) }
  }

  async *read(signal: AbortSignal): AsyncGenerator<Uint8Array> {
    for (const piece of this.pieces) {
      if (typeof piece === 'string') yield Buffer.from(piece, 'utf8')
      else if (piece instanceof Uint8Array) yield piece
      else if (piece.as === 'bytes') yield* readFile(piece.file, signal)
      else for await (const text of base64Of(piece.file, signal)) yield Buffer.from(piece.as === 'escaped' ? text.replaceAll(/[+/=]/g, encodeURIComponent) : text, 'latin1')
    }
  }
}

/** Its bytes. When they cannot be read to the end, the request has not arrived as a whole, so nobody over there has done anything with it. */
export async function* readFile(file: Pick<SentFile, 'name' | 'size' | 'read'>, signal: AbortSignal): AsyncGenerator<Uint8Array> {
  const lost = (): CallFailure => new CallFailure('not_sent', 'file_lost', `The bytes of the file "${file.name}" are gone here, so it cannot be sent.`)
  let size = 0
  try {
    for await (const bytes of file.read(signal)) {
      size += bytes.length
      yield bytes
    }
  } catch (error) {
    // a function of the catalogue hands on a file that says it already
    if (error instanceof CallFailure) throw error
    if (error instanceof FileLost) throw lost()
    signal.throwIfAborted()
    throw new CallFailure('not_sent', 'file_not_read', `The file "${file.name}" could not be read here just now, so it was not sent.`, true)
  }
  // a shorter one would arrive as a file that nobody can open
  if (size !== file.size) throw lost()
}

async function* base64Of(file: Pick<SentFile, 'name' | 'size' | 'read'>, signal: AbortSignal): AsyncGenerator<string> {
  let rest = Buffer.alloc(0)
  for await (const bytes of readFile(file, signal)) {
    const all = rest.length === 0 ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) : Buffer.concat([rest, bytes])
    const whole = all.length - (all.length % 3)
    for (let at = 0; at < whole; at += AT_ONCE) yield all.toString('base64', at, Math.min(at + AT_ONCE, whole))
    rest = Buffer.from(all.subarray(whole))
  }
  if (rest.length > 0) yield rest.toString('base64')
}

/** As browsers write it: https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#multipart-form-data */
export const inQuotes = (text: string): string => text.replace(/\r\n|\r|\n/g, '%0D%0A').replaceAll('"', '%22')
