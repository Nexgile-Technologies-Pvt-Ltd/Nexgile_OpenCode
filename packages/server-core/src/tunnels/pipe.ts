/**
 * One end of a connection between a person's computer and a workspace (CLI-4, docs/cloud/ssh.md): the bytes of a stream as messages of a WebSocket line, and back.
 * The `nexgile` program has one end and the runner of the workspace the other one; what they say is in `@nexgile/platform-client/tunnel-line`.
 *
 * - **What is said goes out at once**, also a single key: nothing is collected.
 * - **Never more than one window is under way.** The stream is not read while the other end has not taken what was sent; and what came in counts as taken when the
 *   stream here has written it. So a slow reader slows the writer down, wherever they are, and nobody between them has to keep more than that.
 * - **An end** goes over by itself: `end` says that this side has no more to say, and the other direction goes on.
 */
import type { Duplex } from 'node:stream'
import { LineSays, readTunnelText, TUNNEL_LINE } from '@nexgile/platform-client/tunnel-line'

/** The most that one message carries: a key that somebody presses does not wait long behind a file that is copied. */
const MESSAGE_BYTES = 64 * 1024

export type PipeEnd =
  /** Both sides have said everything, and it is written. */
  | 'done'
  /** The stream here is gone before that. */
  | 'broken'
  /** The other end does not keep to the rules. */
  | 'protocol'

export interface TunnelPipeOptions {
  stream: Duplex
  send(message: string | Buffer): void
  /** Once. The stream is closed then, and whoever has the line closes it. */
  onEnd(why: PipeEnd): void
  /** Each time that bytes went out or came in. */
  onBytes?(sent: number, taken: number): void
  windowBytes?: number
}

export class TunnelPipe {
  private readonly window: number
  /** Read from the stream, and not sent yet: the window is full. */
  private readonly waiting: Buffer[] = []
  /** Sent, and not taken by the other end. */
  private underWay = 0
  /** Came in, and is not written yet. */
  private unwritten = 0
  /** Written, and the other end does not know. */
  private untold = 0
  private hasReadAll = false
  private hasSaidEnd = false
  private hasHeardEnd = false
  private isLineClosed = false
  private isWritten = false
  private isOver = false

  constructor(private readonly o: TunnelPipeOptions) {
    this.window = o.windowBytes ?? TUNNEL_LINE.windowBytes
    const { stream } = o
    stream.on('data', (chunk: Buffer) => {
      this.waiting.push(chunk)
      this.sendMore()
    })
    stream.on('end', () => {
      this.hasReadAll = true
      this.sendMore()
    })
    stream.on('error', () => this.finish('broken'))
    stream.on('close', () => this.finish(this.isDone() ? 'done' : 'broken'))
  }

  /** A message of the other end. */
  hear(message: string | Buffer): void {
    if (this.isOver) return
    if (typeof message !== 'string') return this.write(message)
    const said = readTunnelText(LineSays, message)
    if (said?.t === 'took' && said.bytes <= this.underWay) {
      this.underWay -= said.bytes
      return this.sendMore()
    }
    if (said?.t !== 'end' || this.hasHeardEnd) return this.finish('protocol')
    this.hasHeardEnd = true
    this.o.stream.end(() => {
      this.isWritten = true
      if (this.isDone() || this.isLineClosed) this.finish('done')
    })
  }

  /** The line is gone: so is the stream. */
  close(): void {
    this.isOver = true
    this.o.stream.destroy()
  }

  /** The other end closed the line. What it had said until its `end` is still written, however slowly that is read here; without an `end` it broke off. */
  lineClosed(): void {
    if (this.isOver) return
    this.isLineClosed = true
    if (!this.hasHeardEnd) this.finish('broken')
    else if (this.isWritten) this.finish('done')
  }

  private isDone(): boolean {
    return this.hasSaidEnd && this.isWritten
  }

  private sendMore(): void {
    const { stream, send, onBytes } = this.o
    if (this.isOver) return
    while (this.waiting.length > 0 && this.underWay < this.window) {
      const [chunk] = this.waiting as [Buffer]
      const part = chunk.subarray(0, Math.min(MESSAGE_BYTES, this.window - this.underWay))
      if (part.length === chunk.length) this.waiting.shift()
      else this.waiting[0] = chunk.subarray(part.length)
      this.underWay += part.length
      send(part)
      onBytes?.(part.length, 0)
    }
    if (this.waiting.length > 0) stream.pause()
    else if (this.hasReadAll) {
      if (this.hasSaidEnd) return
      this.hasSaidEnd = true
      send(JSON.stringify({ t: 'end' } satisfies LineSays))
      if (this.isDone()) this.finish('done')
    } else if (stream.isPaused()) stream.resume()
  }

  private write(bytes: Buffer): void {
    this.unwritten += bytes.length
    if (this.hasHeardEnd || bytes.length > TUNNEL_LINE.frameBytes || this.unwritten + this.untold > this.window) return this.finish('protocol')
    this.o.stream.write(bytes, (error) => {
      if (error || this.isOver) return
      this.unwritten -= bytes.length
      this.untold += bytes.length
      this.o.onBytes?.(0, bytes.length)
      if (this.untold < this.window / 8) return
      this.o.send(JSON.stringify({ t: 'took', bytes: this.untold } satisfies LineSays))
      this.untold = 0
    })
  }

  private finish(why: PipeEnd): void {
    if (this.isOver) return
    this.isOver = true
    this.o.stream.destroy()
    this.o.onEnd(why)
  }
}
