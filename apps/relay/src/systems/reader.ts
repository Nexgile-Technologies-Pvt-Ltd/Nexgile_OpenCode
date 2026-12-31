/** MCH-12 (#2337): reads a stream piece by piece: up to a sign, so many bytes, or what there is. No more is taken from the stream than somebody reads. */
import type { Duplex } from 'node:stream'

const AHEAD_BYTES = 256 * 1024

/** The other side sent more than fits before what was looked for came. */
export class TooLong extends Error {
  override readonly name = 'TooLong'
}

export class Reader {
  private kept: Buffer = Buffer.alloc(0)
  private hasEnded = false
  private failure: Error | null = null
  private wake: (() => void) | null = null
  private readonly onData = (chunk: Buffer) => {
    this.kept = this.kept.length === 0 ? chunk : Buffer.concat([this.kept, chunk])
    if (this.kept.length >= AHEAD_BYTES) this.stream.pause()
    this.wake?.()
  }
  private readonly onEnd = () => {
    this.hasEnded = true
    this.wake?.()
  }
  private readonly onError = (err: Error) => {
    this.failure = err
    this.wake?.()
  }

  constructor(private readonly stream: Duplex) {
    stream.on('data', this.onData).on('end', this.onEnd).on('close', this.onEnd).on('error', this.onError)
  }

  /** Bytes that came and that nobody took yet. */
  get waiting(): number {
    return this.kept.length
  }

  /** Until there is something new; false: nothing comes any more. */
  private async more(): Promise<boolean> {
    if (this.failure) throw this.failure
    if (this.hasEnded) return false
    const before = this.kept.length
    const woken = new Promise<void>((resolve) => (this.wake = resolve))
    this.stream.resume()
    await woken
    this.wake = null
    if (this.kept.length === before && this.failure) throw this.failure as Error
    return this.kept.length > before || !this.hasEnded
  }

  private cut(n: number): Buffer {
    const part = this.kept.subarray(0, n)
    this.kept = this.kept.subarray(n)
    return part
  }

  /** What is there, or comes next; null: the end. */
  async some(max = AHEAD_BYTES): Promise<Buffer | null> {
    while (this.kept.length === 0) if (!(await this.more())) return null
    return this.cut(Math.min(max, this.kept.length))
  }

  /** Exactly so many; null: it ended before. */
  async exactly(n: number): Promise<Buffer | null> {
    while (this.kept.length < n) if (!(await this.more())) return null
    return this.cut(n)
  }

  /** Up to and with `sign`; null: it ended before. */
  async until(sign: string, max: number): Promise<Buffer | null> {
    let from = 0
    for (;;) {
      const at = this.kept.indexOf(sign, from, 'latin1')
      if (at >= 0 && at + sign.length <= max) return this.cut(at + sign.length)
      if (at >= 0 || this.kept.length >= max) throw new TooLong('The line or the head is too long.')
      from = Math.max(0, this.kept.length - sign.length + 1)
      if (!(await this.more())) return null
    }
  }

  /** Looks without taking; null: it ended before. */
  async peek(n: number): Promise<Buffer | null> {
    while (this.kept.length < n) if (!(await this.more())) return null
    return this.kept.subarray(0, n)
  }

  /** The stream as it was, with what was read ahead put back. */
  release(): Duplex {
    this.stream.pause()
    this.stream.off('data', this.onData).off('end', this.onEnd).off('close', this.onEnd).off('error', this.onError)
    if (this.kept.length > 0) this.stream.unshift(this.kept)
    this.kept = Buffer.alloc(0)
    return this.stream
  }
}

/** Written, and there is room for more. */
export function write(stream: Duplex, bytes: Uint8Array | string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (stream.destroyed) return reject(new Error('The connection is closed.'))
    const done = (err?: Error | null) => {
      stream.off('close', closed)
      if (err) reject(err)
      else resolve()
    }
    const closed = () => done(new Error('The connection is closed.'))
    stream.once('close', closed)
    stream.write(bytes, done)
  })
}
