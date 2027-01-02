/**
 * MCH-9 (#2334): many conversations over one WebSocket, the one that the program on a customer's machine opened
 * (`nexgile-machine`, apps/own-machine). The program and platform-api both use this file, and so do two copies of
 * platform-api between them (../peers.ts).
 *
 * A frame is one byte that says what it is, four bytes with the number of the stream (0: the connection itself), and the
 * rest. The side that opened the connection gives its streams even numbers, the other side odd ones.
 *
 * - `open` begins a stream with a header in JSON; the other side's `onOpen` gets it, and closes what it does not know.
 * - `data` is a part of a message (its last one is marked), text or bytes. A message keeps its borders and its kind, because
 *   what goes through is mostly the runner's own WebSocket.
 * - `end` says that no more messages come from this side; once both sides said so, the stream is over. `close` ends it for both, with a code and a reason.
 * - `credit`: a side may have `WINDOW_BYTES` on their way in one stream, and the receiver gives them back once whoever reads
 *   the stream took them. So a slow reader stops its own stream and nobody else's.
 *
 * Parts are small (`PART_BYTES`) and the streams take turns, and only a little lies in the socket's own buffer
 * (`SOCKET_BYTES`): a key press does not wait behind a large file.
 *
 * **The other side may be a program that somebody wrote anew.** So each of these limits is held here too, and not only kept over there: a stream that
 * brings more than its window ends the connection, and what all streams together brought and nobody has read yet stays below `unreadBytes`.
 */

export const FRAME = { ping: 0, pong: 1, open: 2, data: 3, credit: 4, end: 5, close: 6 } as const

export const PART_BYTES = 16 * 1024
export const WINDOW_BYTES = 512 * 1024
export const SOCKET_BYTES = 128 * 1024
/** The longest message; the runner's own limit is lower (`BUN_WS_MAX_MESSAGE_BYTES`). */
export const MESSAGE_BYTES = 64 * 1024 * 1024
export const HEADER_BYTES = 64 * 1024
/** Streams that the other side may have open at the same time. */
export const MAX_STREAMS = 4_096
/** What a message, a part of one or a stream costs besides its bytes, so that many empty ones count as well. */
const COST_BYTES = 256
/** The longest frame there is: a header, and the first five bytes. */
export const FRAME_BYTES = HEADER_BYTES + 5

/** The codes with which a stream is closed, besides those that a runner's own WebSocket was closed with. */
export const CLOSED = { done: 1000, gone: 1001, protocol: 1002, tooBig: 1009, failed: 1011, unknown: 4404, refused: 4403 } as const

/** The connection below. `send` keeps the order. */
export interface Wire {
  send(frame: Uint8Array): void
  /** Bytes given to `send` that have not left yet. */
  readonly bufferedAmount: number
  close(code: number, reason: string): void
}

export type Header = Record<string, unknown>
export type Message = string | Uint8Array

export interface StreamHandlers {
  /** The next message comes once this has resolved. */
  onMessage?(message: Message): void | Promise<void>
  /** The other side sends no more. */
  onEnd?(): void
  onClose?(code: number, reason: string): void
}

export interface MuxOptions {
  /** `true` for the side that opened the connection. */
  isOpener: boolean
  /** The other side began a stream. Take it with `stream.handle`, or close it. */
  onOpen(stream: MuxStream, header: Header): void
  /** Called once, when the connection is over. */
  onDown?(reason: string): void
  /**
   * What the other side may have brought, in all its streams together, that nobody here has read yet: a stream that goes over it is closed. A message may be
   * longer than a window, so the windows alone do not hold that. Without it: no limit, for a side that is ours.
   */
  unreadBytes?: number
  /** How soon to look again whether the socket's buffer has room (a client's WebSocket does not tell). */
  drainMs?: number
}

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

const TEXT = 1
const LAST = 2

function frame(kind: number, stream: number, rest: Uint8Array | null): Uint8Array {
  const out = new Uint8Array(5 + (rest?.byteLength ?? 0))
  out[0] = kind
  new DataView(out.buffer).setUint32(1, stream)
  if (rest) out.set(rest, 5)
  return out
}

const u32 = (value: number): Uint8Array => {
  const out = new Uint8Array(4)
  new DataView(out.buffer).setUint32(0, value)
  return out
}

/** At most 123 bytes, as a close frame has room for, and never half a letter. */
export function shortReason(reason: string): string {
  let text = reason
  while (encoder.encode(text).byteLength > 120) text = text.slice(0, -1)
  return text
}

interface Outgoing {
  bytes: Uint8Array
  at: number
  isText: boolean
}

type Incoming = { message: Message; credit: number; unread: number } | { end: true }

export class MuxStream {
  private outgoing: Outgoing[] = []
  private queued = 0
  /** What may still be sent before the other side gave something back. */
  private window = WINDOW_BYTES
  private ending: 'no' | 'asked' | 'sent' = 'no'
  /** The other side sends no more. */
  private isTheirEnd = false
  private isOver = false
  private handlers: StreamHandlers | null = null
  private incoming: Incoming[] = []
  private isReading = false
  private parts: Uint8Array[] = []
  private partBytes = 0
  /** Of the message that is coming: what the other side did not get back yet. */
  private kept = 0
  /** What came and was not given back: never more than the window, when the other side keeps to it. */
  private ahead = 0
  /** What this stream has of `Mux.unread`. */
  private unread = 0
  /** Closed at once: nobody reads what came, or still comes. */
  private isDropped = false
  private closing: { code: number; reason: string } | null = null
  private wasClosed: { code: number; reason: string } | null = null
  private waiters: Array<() => void> = []

  constructor(
    private readonly mux: Mux,
    readonly id: number,
    readonly header: Header,
    /** @internal What it costs to keep a stream that the other side began. */
    readonly costs = 0,
  ) {}

  /** Who reads the stream. What came before is given at once. */
  handle(handlers: StreamHandlers): this {
    this.handlers = handlers
    void this.read()
    return this
  }

  /** Bytes that wait to be sent. */
  get queuedBytes(): number {
    return this.queued
  }

  get closed(): boolean {
    return this.isOver
  }

  /** Never blocks: whoever sends a lot looks at `queuedBytes`, or waits for `ready`. Nothing is sent after `end` or `close`. */
  send(message: Message): void {
    if (this.isOver || this.closing || this.ending !== 'no') return
    const isText = typeof message === 'string'
    const bytes = isText ? encoder.encode(message) : message
    if (bytes.byteLength > MESSAGE_BYTES) return this.close(CLOSED.tooBig, 'message too big')
    this.outgoing.push({ bytes, at: 0, isText })
    this.queued += bytes.byteLength
    this.mux.wants(this)
  }

  /** Resolves when at most `bytes` wait, or the stream is over. */
  async ready(bytes = WINDOW_BYTES): Promise<void> {
    while (!this.isOver && !this.closing && this.queued > bytes) await new Promise<void>((resolve) => this.waiters.push(resolve))
  }

  /** No more messages from this side; what waits still goes. */
  end(): void {
    if (this.isOver || this.closing || this.ending !== 'no') return
    this.ending = 'asked'
    this.mux.wants(this)
  }

  /** Ends it for both sides, after what waits (at once with `now`). */
  close(code: number = CLOSED.done, reason = '', opts: { now?: boolean } = {}): void {
    if (this.isOver || this.closing) return
    this.closing = { code, reason: shortReason(reason) }
    if (opts.now) {
      this.outgoing = []
      this.queued = 0
      this.isDropped = true
      this.drop()
    }
    this.wake()
    this.mux.wants(this)
  }

  /** @internal The next frame of this stream, or null when there is nothing (that may go now). */
  next(): Uint8Array | null {
    if (this.isOver) return null
    const first = this.outgoing[0]
    if (first) {
      const left = first.bytes.byteLength - first.at
      const size = Math.min(left, PART_BYTES, this.window)
      if (size === 0 && left > 0) return null
      const rest = new Uint8Array(1 + size)
      const isLast = size === left
      rest[0] = (first.isText ? TEXT : 0) | (isLast ? LAST : 0)
      rest.set(first.bytes.subarray(first.at, first.at + size), 1)
      first.at += size
      this.window -= size
      this.queued -= size
      if (isLast) this.outgoing.shift()
      this.wake()
      return frame(FRAME.data, this.id, rest)
    }
    if (this.closing) {
      const { code, reason } = this.closing
      const text = encoder.encode(reason)
      const rest = new Uint8Array(2 + text.byteLength)
      new DataView(rest.buffer).setUint16(0, code)
      rest.set(text, 2)
      this.over(code, reason)
      return frame(FRAME.close, this.id, rest)
    }
    if (this.ending === 'asked') {
      this.ending = 'sent'
      this.finished()
      return frame(FRAME.end, this.id, null)
    }
    return null
  }

  /** @internal */
  got(kind: number, rest: Uint8Array): void {
    if (kind === FRAME.credit) {
      this.window += new DataView(rest.buffer, rest.byteOffset, rest.byteLength).getUint32(0)
      this.mux.wants(this)
      return
    }
    if (kind === FRAME.close) {
      const code = new DataView(rest.buffer, rest.byteOffset, rest.byteLength).getUint16(0)
      return this.over(code, new TextDecoder().decode(rest.subarray(2)), { after: true })
    }
    if (kind === FRAME.end) {
      if (this.isTheirEnd) return
      this.isTheirEnd = true
      this.incoming.push({ end: true })
      this.finished()
      void this.read()
      return
    }
    if (this.isDropped) return
    if (this.isTheirEnd) return this.close(CLOSED.protocol, 'something after the end', { now: true })
    const flags = rest[0] ?? 0
    const part = rest.subarray(1)
    this.ahead += part.byteLength
    if (this.ahead > WINDOW_BYTES) return this.mux.broken('more than a stream may send ahead')
    if (!this.keeps(part.byteLength + COST_BYTES)) return this.close(CLOSED.tooBig, 'too much that nobody has read', { now: true })
    if (this.partBytes + part.byteLength > MESSAGE_BYTES) return this.close(CLOSED.tooBig, 'message too big', { now: true })
    // a copy: the frame's memory belongs to the socket
    this.parts.push(part.slice())
    this.partBytes += part.byteLength
    // a message longer than the window could never come whole if nothing was given back before its end
    if (!(flags & LAST) && this.kept + part.byteLength > WINDOW_BYTES / 2) return this.giveBack(part.byteLength)
    this.kept += part.byteLength
    if (!(flags & LAST)) return
    const credit = this.kept
    const unread = this.partBytes + this.parts.length * COST_BYTES
    this.kept = 0
    const bytes = this.parts.length === 1 ? this.parts[0]! : Buffer.concat(this.parts)
    this.parts = []
    this.partBytes = 0
    let message: Message = bytes
    if (flags & TEXT) {
      try {
        message = decoder.decode(bytes)
      } catch {
        return this.close(CLOSED.protocol, 'text that is no text', { now: true })
      }
    }
    this.incoming.push({ message, credit, unread })
    void this.read()
  }

  private giveBack(bytes: number): void {
    this.ahead -= bytes
    this.mux.credit(this.id, bytes)
  }

  /** Counts what came. False: it is more than all streams together may have. */
  private keeps(bytes: number): boolean {
    this.unread += bytes
    return this.mux.keeps(bytes)
  }

  private wasRead(bytes: number): void {
    // not twice what `drop` gave back meanwhile
    const back = Math.min(bytes, this.unread)
    this.unread -= back
    this.mux.keeps(-back)
  }

  /** Nobody reads what came. */
  private drop(): void {
    this.incoming = []
    this.nothingMore()
    this.wasRead(this.unread)
  }

  /** What came is all there is: a message of which a part is missing stays away. */
  private nothingMore(): void {
    this.wasRead(this.partBytes + this.parts.length * COST_BYTES)
    this.parts = []
    this.partBytes = 0
    // nobody took the stream, so nobody says that it was read
    if (!this.handlers) this.wasRead(this.unread)
  }

  /** Both sides said all that they had to say: the connection keeps nothing of this stream. What came is still read, and nobody hears of a close. */
  private finished(): void {
    if (this.isOver || this.ending !== 'sent' || !this.isTheirEnd) return
    this.isOver = true
    this.mux.forget(this.id)
    this.nothingMore()
    this.wake()
  }

  private async read(): Promise<void> {
    if (this.isReading || !this.handlers) return
    this.isReading = true
    try {
      for (let next = this.incoming.shift(); next; next = this.incoming.shift()) {
        if ('end' in next) {
          this.handlers.onEnd?.()
          continue
        }
        await this.handlers.onMessage?.(next.message)
        this.wasRead(next.unread)
        if (!this.isOver) this.giveBack(next.credit)
      }
    } catch {
      this.drop()
      this.close(CLOSED.failed, 'the message was not taken', { now: true })
    } finally {
      this.isReading = false
      if (this.wasClosed && this.incoming.length === 0) this.tell()
    }
  }

  /** @internal The stream is over. `after`: who reads it gets what came before it first. */
  over(code: number, reason: string, opts: { after?: boolean } = {}): void {
    if (this.isOver) return
    this.isOver = true
    this.outgoing = []
    this.queued = 0
    this.mux.forget(this.id)
    this.wasClosed = { code, reason }
    if (opts.after) this.nothingMore()
    else this.drop()
    this.wake()
    if (!this.isReading && this.incoming.length === 0) this.tell()
  }

  private tell(): void {
    const { wasClosed, handlers } = this
    if (!wasClosed || !handlers) return
    this.handlers = {}
    handlers.onClose?.(wasClosed.code, wasClosed.reason)
  }

  private wake(): void {
    for (const resolve of this.waiters.splice(0)) resolve()
  }
}

export class Mux {
  private readonly streams = new Map<number, MuxStream>()
  /** The streams that have something to send, in the order in which they get their turns. */
  private readonly turns = new Set<MuxStream>()
  private readonly own: Uint8Array[] = []
  private nextId: number
  private isDown = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private isPumping = false
  private readonly pongs = new Map<number, (came: boolean) => void>()
  private lastPing = 0
  private unreadNow = 0

  constructor(
    private readonly wire: Wire,
    private readonly o: MuxOptions,
  ) {
    this.nextId = o.isOpener ? 2 : 1
  }

  get down(): boolean {
    return this.isDown
  }

  get open(): number {
    return this.streams.size
  }

  /** What the other side brought and nobody has read yet, with what it costs to keep it. */
  get unread(): number {
    return this.unreadNow
  }

  /** @internal */
  keeps(bytes: number): boolean {
    this.unreadNow += bytes
    return this.unreadNow <= (this.o.unreadBytes ?? Number.POSITIVE_INFINITY)
  }

  /** Begins a stream. */
  begin(header: Header): MuxStream {
    const id = this.nextId
    this.nextId += 2
    const stream = new MuxStream(this, id, header)
    if (this.isDown) {
      stream.over(CLOSED.gone, 'the connection is over')
      return stream
    }
    const bytes = encoder.encode(JSON.stringify(header))
    if (bytes.byteLength > HEADER_BYTES) throw new RangeError('the header of the stream is too long')
    this.streams.set(id, stream)
    this.own.push(frame(FRAME.open, id, bytes))
    this.pump()
    return stream
  }

  /** How long the other side takes to answer, in milliseconds; null when it does not within `withinMs`. */
  ping(withinMs: number): Promise<number | null> {
    if (this.isDown) return Promise.resolve(null)
    const word = (this.lastPing = (this.lastPing + 1) % 0xffffffff)
    const started = performance.now()
    return new Promise((resolve) => {
      const done = (came: boolean) => {
        clearTimeout(timer)
        this.pongs.delete(word)
        resolve(came ? performance.now() - started : null)
      }
      const timer = setTimeout(() => done(false), withinMs)
      this.pongs.set(word, done)
      this.own.push(frame(FRAME.ping, 0, u32(word)))
      this.pump()
    })
  }

  /** A frame came. What breaks the rules ends the connection. */
  receive(bytes: Uint8Array): void {
    if (this.isDown) return
    if (bytes.byteLength < 5 || bytes.byteLength > FRAME_BYTES) return this.broken('a frame of a wrong length')
    const kind = bytes[0]!
    const id = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(1)
    const rest = bytes.subarray(5)
    if (kind === FRAME.ping || kind === FRAME.pong) {
      if (rest.byteLength !== 4) return this.broken('a ping without its word')
      if (kind === FRAME.pong) this.pongs.get(new DataView(rest.buffer, rest.byteOffset, 4).getUint32(0))?.(true)
      else {
        this.own.push(frame(FRAME.pong, 0, rest.slice()))
        this.pump()
      }
      return
    }
    if (kind === FRAME.open) return this.opened(id, rest)
    if (kind > FRAME.close) return this.broken('a frame that is not known')
    if ((kind === FRAME.credit && rest.byteLength !== 4) || (kind === FRAME.data && rest.byteLength < 1) || (kind === FRAME.close && rest.byteLength < 2)) return this.broken('a frame of a wrong length')
    // of a stream that this side has closed already: what was still on its way
    this.streams.get(id)?.got(kind, rest)
  }

  private opened(id: number, rest: Uint8Array): void {
    const isTheirs = id > 0 && id % 2 === (this.o.isOpener ? 1 : 0)
    if (!isTheirs || this.streams.has(id)) return this.broken('a stream with a wrong number')
    let header: unknown
    try {
      header = JSON.parse(decoder.decode(rest))
    } catch {
      header = null
    }
    if (typeof header !== 'object' || header === null || Array.isArray(header)) return this.broken('a stream without a header')
    // each one above the limit is closed, and stays here until the other side takes that in
    if (this.streams.size >= MAX_STREAMS * 2) return this.broken('too many streams')
    const stream = new MuxStream(this, id, header as Header, rest.byteLength + COST_BYTES)
    this.streams.set(id, stream)
    if (!this.keeps(stream.costs)) {
      // the other side does not even take in that its streams are closed
      if (this.unread > this.o.unreadBytes! * 2) return this.broken('too much that nobody has read')
      return stream.close(CLOSED.tooBig, 'too much that nobody has read', { now: true })
    }
    if (this.streams.size > MAX_STREAMS) return stream.close(CLOSED.refused, 'too many streams')
    try {
      this.o.onOpen(stream, stream.header)
    } catch {
      stream.close(CLOSED.failed, 'the stream could not begin')
    }
  }

  /** The socket's buffer has room again (a server's WebSocket says so). */
  drained(): void {
    this.pump()
  }

  /** @internal */
  wants(stream: MuxStream): void {
    this.turns.add(stream)
    this.pump()
  }

  /** @internal */
  credit(id: number, bytes: number): void {
    if (bytes === 0 || this.isDown) return
    this.own.push(frame(FRAME.credit, id, u32(bytes)))
    this.pump()
  }

  /** @internal */
  forget(id: number): void {
    const stream = this.streams.get(id)
    if (!stream) return
    this.streams.delete(id)
    this.turns.delete(stream)
    this.keeps(-stream.costs)
  }

  private pump(): void {
    if (this.isPumping || this.isDown) return
    this.isPumping = true
    try {
      for (;;) {
        // what keeps the other side going (credit, answers to a ping, new streams) does not wait behind anybody's data
        const own = this.own.shift()
        if (own) {
          this.wire.send(own)
          continue
        }
        if (this.wire.bufferedAmount >= SOCKET_BYTES) {
          this.later()
          return
        }
        const [stream] = this.turns
        if (!stream) return
        this.turns.delete(stream)
        const bytes = stream.next()
        if (!bytes) continue
        // to the end of the line
        if (!stream.closed) this.turns.add(stream)
        this.wire.send(bytes)
      }
    } finally {
      this.isPumping = false
    }
  }

  private later(): void {
    this.timer ??= setTimeout(() => {
      this.timer = null
      this.pump()
    }, this.o.drainMs ?? 2)
  }

  /** @internal The other side does not keep to the rules. */
  broken(what: string): void {
    this.wire.close(CLOSED.protocol, what)
    this.lost(what)
  }

  /** The connection is over: every stream of it is, too. */
  lost(reason: string): void {
    if (this.isDown) return
    this.isDown = true
    if (this.timer) clearTimeout(this.timer)
    for (const answer of [...this.pongs.values()]) answer(false)
    for (const stream of [...this.streams.values()]) stream.over(CLOSED.gone, 'the connection to the machine broke')
    this.streams.clear()
    this.turns.clear()
    this.own.length = 0
    this.o.onDown?.(reason)
  }
}

/** Ties two streams together, message by message, until either is closed. */
export function splice(a: MuxStream, b: MuxStream): void {
  const into = (to: MuxStream): StreamHandlers => ({
    async onMessage(message) {
      to.send(message)
      await to.ready()
    },
    onEnd: () => to.end(),
    onClose: (code, reason) => to.close(code, reason),
  })
  a.handle(into(b))
  b.handle(into(a))
}
