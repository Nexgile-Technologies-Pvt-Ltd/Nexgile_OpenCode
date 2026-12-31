/**
 * MCH-12 (#2337): the relay's side of TLS over a stream, with a limit on what lies between. Bun's `TLSSocket` over a stream that is no
 * socket takes all that is written to it and reads all that comes, however slow the other end is: a download of gigabytes would lie in
 * memory. So a write is done here once the stream below took it, and what nobody reads is not taken from the stream below.
 */
import { Duplex } from 'node:stream'
import { TLSSocket } from 'node:tls'
import type { Leaf } from './authority.ts'

export class SecuredStream extends Duplex {
  private readonly tls: TLSSocket

  constructor(
    private readonly below: Duplex,
    leaf: Leaf,
    protocols: string[],
  ) {
    super({ allowHalfOpen: true })
    this.tls = new TLSSocket(below as never, { isServer: true, key: leaf.key, cert: leaf.cert, ALPNProtocols: protocols } as never)
    this.tls.on('data', (chunk: Buffer) => {
      if (this.push(chunk)) return
      this.tls.pause()
      below.pause()
    })
    this.tls.on('end', () => this.push(null))
    this.tls.on('error', (err: Error) => this.destroy(err))
    this.tls.on('close', () => {
      if (!this.readableEnded && !this.destroyed) this.push(null)
    })
    below.once('close', () => {
      if (!this.destroyed && !this.writableFinished) this.destroy()
    })
  }

  override _read(): void {
    this.below.resume()
    this.tls.resume()
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error | null) => void): void {
    this.tls.write(chunk, (err) => {
      if (err) return done(err)
      this.whenTaken(done)
    })
  }

  /** Until the stream below has room again, or is gone. */
  private whenTaken(done: (error?: Error | null) => void): void {
    const { below } = this
    if (below.destroyed) return done(new Error('The connection is closed.'))
    if (!below.writableNeedDrain) return done()
    const over = () => {
      below.off('drain', over).off('close', over)
      if (below.destroyed) done(new Error('The connection is closed.'))
      else done()
    }
    below.once('drain', over).once('close', over)
  }

  override _final(done: (error?: Error | null) => void): void {
    this.tls.end(() => {
      // what was written last leaves the stream below first
      if (this.below.writableFinished || this.below.destroyed) return done()
      const over = () => {
        this.below.off('finish', over).off('close', over)
        done()
      }
      this.below.once('finish', over).once('close', over)
    })
  }

  override _destroy(error: Error | null, done: (error?: Error | null) => void): void {
    this.tls.destroy()
    if (!this.below.destroyed) this.below.destroy()
    done(error)
  }
}
