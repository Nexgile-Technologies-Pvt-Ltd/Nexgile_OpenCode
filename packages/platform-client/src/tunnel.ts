/**
 * MCH-12 (#2337): one connection of a program in a workspace to a system in the company's network, over two WebSockets: from the
 * workspace's gateway to platform-api, and from the relay to platform-api, which passes on what comes. Both ends speak this.
 *
 * - **A binary message is bytes** of the program or of the system, at most `TUNNEL_LIMITS.messageBytes`.
 * - **A text message is a word** (`TunnelWord`). `ready`: the system answered, and what was written goes to it. `credit`: whoever sends
 *   this has read so many bytes, so the other end may send as many more. `end`: nothing more is written from this side. `failed`: it
 *   cannot go on, with a sentence for the person when the platform has one. `count`: the requests so far, which the relay tells the
 *   platform and nobody else. `elsewhere`: this process of the platform does not have the other end; ask once more. `beat`: nothing, so that nothing on
 *   the way takes the line for dead.
 *
 * **Nobody holds more than a window** (`windowBytes`): a WebSocket cannot be made to wait, so an end sends no more than the other one
 * said it has room for. An end that sends more all the same is cut off.
 */
import { Duplex } from 'node:stream'
import { z } from 'zod'

export const TUNNEL_LIMITS = {
  messageBytes: 256 * 1024,
  /** How far an end may be ahead of the other one's reading. */
  windowBytes: 4 * 1024 * 1024,
  /** What was read is told once it is this much. */
  creditBytes: 512 * 1024,
  /** Nothing is heard for so long: the line is dead. Each end says something at least every `beatMs`. */
  beatMs: 20_000,
  silentMs: 70_000,
  /** The most that a WebSocket takes as one message, with room for a word. */
  maxPayloadBytes: 300 * 1024,
} as const

const Code = z.string().max(60).regex(/^[a-z][a-z0-9_]{0,59}$/)
export const TunnelWord = z.discriminatedUnion('t', [
  z.object({ t: z.literal('ready') }),
  z.object({ t: z.literal('credit'), n: z.number().int().min(1).max(TUNNEL_LIMITS.windowBytes) }),
  z.object({ t: z.literal('end') }),
  z.object({ t: z.literal('failed'), code: Code, note: z.string().max(500).optional() }),
  z.object({ t: z.literal('count'), requests: z.number().int().min(0) }),
  z.object({ t: z.literal('elsewhere') }),
  z.object({ t: z.literal('beat') }),
])
export type TunnelWord = z.infer<typeof TunnelWord>

/** A word that came; null: it is none that is known here. */
export function tunnelWordOf(text: string): TunnelWord | null {
  try {
    return TunnelWord.safeParse(JSON.parse(text)).data ?? null
  } catch {
    return null
  }
}

/** The other end, or something on the way, said why it does not go on. `note`: for the person who waits. */
export class TunnelFailed extends Error {
  override readonly name = 'TunnelFailed'
  constructor(
    readonly code: string,
    readonly note: string | null = null,
  ) {
    super(note ?? `The connection to the system ended (${code}).`)
  }
}

/** What carries the messages: a WebSocket of either side. */
export interface TunnelCarrier {
  send(message: string | Uint8Array): void
  /** After what was sent. */
  close(): void
}

/** One end of the connection, as a stream. What comes over the carrier is given to `heard`, and its end to `lost`. */
export class TunnelStream extends Duplex {
  /** How much may be sent now. */
  private room: number = TUNNEL_LIMITS.windowBytes
  /** What waits for room, and whom to tell once it went. */
  private held: { rest: Uint8Array; done: (error?: Error | null) => void } | null = null
  /** What came and was not read yet, as the stream counts it. */
  private unread = 0
  /** What was read and not told yet. */
  private untold = 0
  private hasEnded = false
  private beat: ReturnType<typeof setInterval> | null = null
  private heardAt = Date.now()
  /** Settled by `ready`, or with why it is not. */
  readonly opened: Promise<void>
  private settle!: { resolve(): void; reject(error: Error): void }

  constructor(
    private readonly carrier: TunnelCarrier,
    private readonly onWord: (word: TunnelWord) => void = () => undefined,
  ) {
    super({ allowHalfOpen: true, readableHighWaterMark: TUNNEL_LIMITS.messageBytes, writableHighWaterMark: TUNNEL_LIMITS.messageBytes })
    this.opened = new Promise((resolve, reject) => (this.settle = { resolve, reject }))
    // whoever does not wait for it hears of a failure by the stream
    this.opened.catch(() => undefined)
    this.beat = setInterval(() => {
      if (Date.now() - this.heardAt > TUNNEL_LIMITS.silentMs) this.destroy(new TunnelFailed('cut'))
      else this.say({ t: 'beat' })
    }, TUNNEL_LIMITS.beatMs)
    this.beat.unref?.()
  }

  say(word: TunnelWord): void {
    if (!this.destroyed) this.carrier.send(JSON.stringify(word))
  }

  /** A message came. */
  heard(message: string | Uint8Array): void {
    if (this.destroyed) return
    this.heardAt = Date.now()
    if (typeof message !== 'string') return this.came(message)
    const word = tunnelWordOf(message)
    if (!word) return
    if (word.t === 'credit') {
      this.room = Math.min(this.room + word.n, TUNNEL_LIMITS.windowBytes)
      this.sendHeld()
    } else if (word.t === 'ready') this.settle.resolve()
    else if (word.t === 'end') this.finish()
    else if (word.t === 'failed') this.destroy(new TunnelFailed(word.code, word.note ?? null))
    this.onWord(word)
  }

  /** The carrier is gone. After the end of both sides that is no failure. */
  lost(): void {
    if (this.destroyed) return
    if (this.hasEnded) this.destroy()
    else this.destroy(new TunnelFailed('cut'))
  }

  private finish(): void {
    if (this.hasEnded) return
    this.hasEnded = true
    this.push(null)
  }

  private came(bytes: Uint8Array): void {
    if (this.hasEnded || bytes.byteLength === 0) return
    this.unread += bytes.byteLength
    // it was told how much there is room for
    if (this.unread + this.untold > TUNNEL_LIMITS.windowBytes) return void this.destroy(new TunnelFailed('too_much'))
    this.push(bytes)
    this.tellRead()
  }

  /** What left the stream's own store was read. */
  private tellRead(): void {
    const read = this.unread - this.readableLength
    if (read <= 0) return
    this.unread -= read
    this.untold += read
    if (this.untold < TUNNEL_LIMITS.creditBytes) return
    const n = this.untold
    this.untold = 0
    this.say({ t: 'credit', n })
  }

  override _read(): void {
    // called while the bytes are being taken out: they count once they are out
    queueMicrotask(() => this.tellRead())
  }

  override _write(chunk: Uint8Array, _encoding: BufferEncoding, done: (error?: Error | null) => void): void {
    this.held = { rest: chunk, done }
    this.sendHeld()
  }

  private sendHeld(): void {
    while (this.held && this.room > 0) {
      const { rest, done } = this.held
      const part = rest.subarray(0, Math.min(rest.byteLength, this.room, TUNNEL_LIMITS.messageBytes))
      if (part.byteLength > 0) this.carrier.send(part)
      this.room -= part.byteLength
      if (part.byteLength < rest.byteLength) {
        this.held.rest = rest.subarray(part.byteLength)
        continue
      }
      this.held = null
      done()
    }
  }

  override _final(done: (error?: Error | null) => void): void {
    this.say({ t: 'end' })
    done()
  }

  override _destroy(error: Error | null, done: (error?: Error | null) => void): void {
    if (this.beat) clearInterval(this.beat)
    const held = this.held
    this.held = null
    this.settle.reject(error ?? new TunnelFailed('cut'))
    // the other end hears why, unless it said so itself
    if (error && !(error instanceof TunnelFailed)) this.carrier.send(JSON.stringify({ t: 'failed', code: 'cut' } satisfies TunnelWord))
    this.carrier.close()
    held?.done(error ?? new TunnelFailed('cut'))
    done(error)
  }
}
