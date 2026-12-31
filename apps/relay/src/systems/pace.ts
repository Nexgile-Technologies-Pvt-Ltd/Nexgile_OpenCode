/** MCH-12 (#2337): a stream that is counted, and held to so many bytes in a second together with the others of the same system. */
import { Duplex } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'

/** A bucket that all connections of one system draw from. It never holds more than a second's worth. */
export class Pace {
  private next = 0

  constructor(
    private readonly bytesPerSecond: number,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** How long to wait before these bytes go on. */
  take(bytes: number): number {
    const at = this.now()
    const begin = Math.max(this.next, at - 1000)
    this.next = begin + (bytes / this.bytesPerSecond) * 1000
    return Math.max(0, begin - at)
  }
}

export class PacedStream extends Duplex {
  /** From the program, and to it. */
  bytesUp = 0
  bytesDown = 0

  constructor(
    private readonly inner: Duplex,
    private readonly pace: Pace | null,
  ) {
    super({ allowHalfOpen: true })
    inner.on('data', (chunk: Buffer) => {
      this.bytesUp += chunk.length
      const wait = this.pace?.take(chunk.length) ?? 0
      if (this.push(chunk) && wait === 0) return
      inner.pause()
      if (wait > 0) void sleep(wait).then(() => inner.resume())
    })
    inner.on('end', () => this.push(null))
    inner.on('error', (err) => this.destroy(err))
    inner.on('close', () => {
      if (inner.readableEnded) return
      this.destroy()
    })
    inner.pause()
  }

  override _read(): void {
    this.inner.resume()
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error | null) => void): void {
    this.bytesDown += chunk.length
    const wait = this.pace?.take(chunk.length) ?? 0
    if (wait === 0) this.pass(chunk, done)
    else void sleep(wait).then(() => this.pass(chunk, done))
  }

  private pass(chunk: Buffer, done: (error?: Error | null) => void): void {
    if (this.inner.destroyed) return done(new Error('The connection is closed.'))
    this.inner.write(chunk, done)
  }

  override _final(done: (error?: Error | null) => void): void {
    this.inner.end(() => done())
  }

  override _destroy(error: Error | null, done: (error?: Error | null) => void): void {
    if (!this.inner.destroyed) this.inner.destroy()
    done(error)
  }
}
