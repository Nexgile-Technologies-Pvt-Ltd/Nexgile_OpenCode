/**
 * A WebSocket client (RFC 6455) over a stream someone else opened: what the cloud runner uses to reach a debugged
 * program's V8 inspector through the program's own inbound socket (RUN-13, RUN-17), where there is no TCP connection
 * to give `ws`. It does what the inspector needs and no more: the opening handshake, text and binary messages
 * (fragmented or not, any length up to {@link MAX_MESSAGE_BYTES}), ping and pong, and the closing handshake. Frames it
 * sends are masked, as a client's must be; no extension is offered.
 */

import { createHash, randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { Duplex } from 'node:stream'

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
/** The largest message it takes; a bigger one closes the connection (1009). Inspector replies are far smaller. */
export const MAX_MESSAGE_BYTES = 64 * 1024 * 1024
/** The largest handshake answer it reads before giving up. */
const MAX_HANDSHAKE_BYTES = 16 * 1024
/** How long `close()` waits for the server's close frame before cutting the stream. */
const CLOSE_WAIT_MS = 1000

const OP_CONTINUATION = 0x0
const OP_TEXT = 0x1
const OP_BINARY = 0x2
const OP_CLOSE = 0x8
const OP_PING = 0x9
const OP_PONG = 0xa

/** One frame as the client sends it: FIN set, masked. */
export function encodeClientFrame(opcode: number, payload: Buffer, mask: Buffer = randomBytes(4)): Buffer {
  const length = payload.length
  const header = length < 126 ? Buffer.alloc(2) : length < 0x10000 ? Buffer.alloc(4) : Buffer.alloc(10)
  header[0] = 0x80 | opcode
  if (length < 126) header[1] = 0x80 | length
  else if (length < 0x10000) {
    header[1] = 0x80 | 126
    header.writeUInt16BE(length, 2)
  } else {
    header[1] = 0x80 | 127
    header.writeBigUInt64BE(BigInt(length), 2)
  }
  const masked = Buffer.alloc(length)
  for (let i = 0; i < length; i++) masked[i] = payload[i]! ^ mask[i % 4]!
  return Buffer.concat([header, mask, masked])
}

/** The `Sec-WebSocket-Accept` value a server must answer for this key. */
export function acceptFor(key: string): string {
  return createHash('sha1').update(key + GUID).digest('base64')
}

export class StreamWebSocket extends EventEmitter {
  /** Settles once the server accepted the upgrade (or rejects with why not). */
  readonly opened: Promise<void>
  private readonly key = randomBytes(16).toString('base64')
  private buffer: Buffer = Buffer.alloc(0)
  private handshakeDone = false
  private fragments: Buffer[] = []
  private fragmentBytes = 0
  private fragmentOpcode = 0
  private closeSent = false
  private finished = false
  private resolveOpen!: () => void
  private rejectOpen!: (error: Error) => void

  constructor(url: string, private readonly stream: Duplex) {
    super()
    this.opened = new Promise((resolve, reject) => {
      this.resolveOpen = resolve
      this.rejectOpen = reject
    })
    // Nobody may be listening for 'error' yet; the open promise reports a failure before the handshake
    this.opened.catch(() => {})
    const target = new URL(url)
    const host = target.host
    const path = `${target.pathname || '/'}${target.search}`
    stream.on('data', (chunk: Buffer) => this.receive(chunk))
    stream.on('error', (error: Error) => this.fail(error))
    stream.on('close', () => this.finish())
    stream.on('end', () => this.finish())
    stream.write([
      `GET ${path} HTTP/1.1`,
      `Host: ${host}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Key: ${this.key}`,
      'Sec-WebSocket-Version: 13',
      '',
      '',
    ].join('\r\n'))
  }

  send(text: string): void {
    if (!this.handshakeDone || this.closeSent || this.finished) throw new Error('The WebSocket is not open')
    this.stream.write(encodeClientFrame(OP_TEXT, Buffer.from(text, 'utf8')))
  }

  /** The closing handshake: a close frame, then the stream ends once the server answers (or after a second). */
  close(code = 1000): void {
    if (this.finished) return
    if (!this.handshakeDone) {
      this.terminate()
      return
    }
    this.sendClose(code)
    setTimeout(() => this.terminate(), CLOSE_WAIT_MS).unref?.()
  }

  /** Cuts the stream at once. */
  terminate(): void {
    this.stream.destroy()
    this.finish()
  }

  private sendClose(code: number): void {
    if (this.closeSent || this.finished) return
    this.closeSent = true
    const payload = Buffer.alloc(2)
    payload.writeUInt16BE(code, 0)
    try {
      this.stream.write(encodeClientFrame(OP_CLOSE, payload))
    } catch { /* the stream is gone */ }
  }

  private fail(error: Error): void {
    if (this.finished) return
    if (!this.handshakeDone) this.rejectOpen(error)
    else if (this.listenerCount('error') > 0) this.emit('error', error)
    this.terminate()
  }

  private finish(): void {
    if (this.finished) return
    this.finished = true
    if (!this.handshakeDone) this.rejectOpen(new Error('The connection closed before the WebSocket opened'))
    this.emit('close')
  }

  private receive(chunk: Buffer): void {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk])
    if (!this.handshakeDone && !this.readHandshake()) return
    while (!this.finished && this.readFrame()) { /* one frame each turn */ }
  }

  /** Reads the server's answer to the upgrade; false while it is incomplete or once it failed. */
  private readHandshake(): boolean {
    const end = this.buffer.indexOf('\r\n\r\n')
    if (end === -1) {
      if (this.buffer.length > MAX_HANDSHAKE_BYTES) this.fail(new Error('The WebSocket handshake answer is too long'))
      return false
    }
    const head = this.buffer.subarray(0, end).toString('latin1')
    this.buffer = this.buffer.subarray(end + 4)
    const [status, ...lines] = head.split('\r\n')
    const headers = new Map(lines.map(line => {
      const colon = line.indexOf(':')
      return [line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()] as const
    }))
    if (!/^HTTP\/1\.1 101\b/.test(status ?? '')) {
      this.fail(new Error(`The inspector refused the WebSocket upgrade: ${status ?? 'no answer'}`))
      return false
    }
    if (headers.get('sec-websocket-accept') !== acceptFor(this.key)) {
      this.fail(new Error('The WebSocket handshake answer has the wrong Sec-WebSocket-Accept'))
      return false
    }
    this.handshakeDone = true
    this.resolveOpen()
    this.emit('open')
    return true
  }

  /** Reads one whole frame from the buffer; false when it holds no whole frame. */
  private readFrame(): boolean {
    const buffer = this.buffer
    if (buffer.length < 2) return false
    const fin = (buffer[0]! & 0x80) !== 0
    const opcode = buffer[0]! & 0x0f
    const masked = (buffer[1]! & 0x80) !== 0
    let length = buffer[1]! & 0x7f
    let offset = 2
    if (length === 126) {
      if (buffer.length < 4) return false
      length = buffer.readUInt16BE(2)
      offset = 4
    } else if (length === 127) {
      if (buffer.length < 10) return false
      const big = buffer.readBigUInt64BE(2)
      if (big > BigInt(MAX_MESSAGE_BYTES)) {
        this.protocolError(1009, 'The inspector sent a message larger than the debugger takes')
        return false
      }
      length = Number(big)
      offset = 10
    }
    const maskBytes = masked ? 4 : 0
    if (buffer.length < offset + maskBytes + length) return false
    let payload = Buffer.from(buffer.subarray(offset + maskBytes, offset + maskBytes + length))
    if (masked) {
      const mask = buffer.subarray(offset, offset + 4)
      for (let i = 0; i < payload.length; i++) payload[i] = payload[i]! ^ mask[i % 4]!
    }
    this.buffer = buffer.subarray(offset + maskBytes + length)

    switch (opcode) {
      case OP_PING:
        if (!this.closeSent) this.stream.write(encodeClientFrame(OP_PONG, payload))
        return true
      case OP_PONG:
        return true
      case OP_CLOSE:
        // Answer with the same code, then the stream ends
        this.sendClose(payload.length >= 2 ? payload.readUInt16BE(0) : 1000)
        this.stream.end()
        this.finish()
        return false
      case OP_TEXT:
      case OP_BINARY:
        if (this.fragments.length > 0) {
          this.protocolError(1002, 'The inspector started a message inside another')
          return false
        }
        if (fin) {
          this.deliver(opcode, payload)
          return true
        }
        this.fragmentOpcode = opcode
        this.fragments = [payload]
        this.fragmentBytes = payload.length
        return true
      case OP_CONTINUATION:
        if (this.fragments.length === 0) {
          this.protocolError(1002, 'The inspector continued a message it never started')
          return false
        }
        this.fragmentBytes += payload.length
        if (this.fragmentBytes > MAX_MESSAGE_BYTES) {
          this.protocolError(1009, 'The inspector sent a message larger than the debugger takes')
          return false
        }
        this.fragments.push(payload)
        if (fin) {
          payload = Buffer.concat(this.fragments)
          this.fragments = []
          this.fragmentBytes = 0
          this.deliver(this.fragmentOpcode, payload)
        }
        return true
      default:
        this.protocolError(1002, `The inspector sent an unknown frame (opcode ${opcode})`)
        return false
    }
  }

  private deliver(opcode: number, payload: Buffer): void {
    this.emit('message', opcode === OP_TEXT ? payload.toString('utf8') : payload)
  }

  private protocolError(code: number, message: string): void {
    this.sendClose(code)
    this.fail(new Error(message))
  }
}
