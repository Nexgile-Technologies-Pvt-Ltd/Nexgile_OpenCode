/**
 * Calls of the emulator's own service (`lib/emulator_controller.proto` in its archive) over HTTP/2: its picture, touches, keys,
 * the clipboard, how it is held and where it is. Only what is needed of gRPC (https://github.com/grpc/grpc/blob/master/doc/PROTOCOL-HTTP2.md).
 */
import { connect, constants, type ClientHttp2Session, type ClientHttp2Stream } from 'node:http2'
import type { Duplex } from 'node:stream'
import { encode, Message, type Fields } from './protobuf.ts'

const SERVICE = '/android.emulation.control.EmulatorController/'
const HEAD_BYTES = 5
/** A raw picture of a phone is a few megabytes, and more than the window of HTTP/2 lets through at once by default. */
const WINDOW_BYTES = 16 << 20

export class EmulatorService {
  private session: ClientHttp2Session | null = null

  constructor(private readonly open: () => Promise<Duplex>) {}

  private async connected(): Promise<ClientHttp2Session> {
    if (this.session && !this.session.closed && !this.session.destroyed) return this.session
    const socket = await this.open()
    const session = connect('http://emulator', { createConnection: () => socket, settings: { initialWindowSize: WINDOW_BYTES } })
    this.session = session
    session.on('error', () => session.destroy())
    session.on('close', () => { if (this.session === session) this.session = null })
    session.once('connect', () => { try { session.setLocalWindowSize(WINDOW_BYTES) } catch { /* it goes on with the usual one */ } })
    return session
  }

  private async begin(method: string, request: Fields): Promise<ClientHttp2Stream> {
    const session = await this.connected()
    const body = encode(request)
    const head = Buffer.alloc(HEAD_BYTES)
    head.writeUInt32BE(body.length, 1)
    const stream = session.request({
      [constants.HTTP2_HEADER_METHOD]: 'POST', [constants.HTTP2_HEADER_PATH]: `${SERVICE}${method}`, te: 'trailers', 'content-type': 'application/grpc',
    })
    stream.end(Buffer.concat([head, body]))
    return stream
  }

  /** One question, one answer. */
  async call(method: string, request: Fields = {}, limitMs = 10_000): Promise<Message> {
    const stream = await this.begin(method, request)
    return new Promise((resolve, reject) => {
      let answer: Message | null = null
      const timer = setTimeout(() => stream.close(constants.NGHTTP2_CANCEL), limitMs)
      this.read(stream, (message) => { answer = message }, (error) => {
        clearTimeout(timer)
        if (error) reject(error)
        else if (answer) resolve(answer)
        else reject(new Error(`The phone did not answer ${method}.`))
      })
    })
  }

  /** Answers one after another, until `stop` or the end of the emulator. */
  async stream(method: string, request: Fields, onMessage: (message: Message) => void, onEnd: (error: Error | null) => void): Promise<{ stop: () => void }> {
    const stream = await this.begin(method, request)
    let isStopped = false
    this.read(stream, (message) => { if (!isStopped) onMessage(message) }, (error) => { if (!isStopped) onEnd(error) })
    return {
      stop: () => {
        isStopped = true
        stream.close(constants.NGHTTP2_CANCEL)
      },
    }
  }

  private read(stream: ClientHttp2Stream, onMessage: (message: Message) => void, onEnd: (error: Error | null) => void): void {
    let parts: Buffer[] = []
    let have = 0
    let status = ''
    let said = ''
    let isOver = false
    const over = (error: Error | null) => {
      if (isOver) return
      isOver = true
      onEnd(error)
    }
    const headers = (all: Record<string, unknown>) => {
      if (all['grpc-status'] !== undefined) status = String(all['grpc-status'])
      if (all['grpc-message'] !== undefined) said = String(all['grpc-message'])
    }
    stream.on('response', headers)
    stream.on('trailers', headers)
    stream.on('data', (chunk: Buffer) => {
      parts.push(chunk)
      have += chunk.length
      if (have < HEAD_BYTES) return
      // Joined only once a whole message is there: a picture comes in hundreds of pieces
      const head = parts[0]!.length >= HEAD_BYTES ? parts[0]! : Buffer.concat(parts)
      let needed = HEAD_BYTES + head.readUInt32BE(1)
      if (have < needed) return
      let all = parts.length === 1 ? parts[0]! : Buffer.concat(parts)
      while (all.length >= HEAD_BYTES && all.length >= (needed = HEAD_BYTES + all.readUInt32BE(1))) {
        try {
          onMessage(new Message(all.subarray(HEAD_BYTES, needed)))
        } catch (error) {
          over(error as Error)
          stream.close(constants.NGHTTP2_CANCEL)
          return
        }
        all = all.subarray(needed)
      }
      parts = all.length > 0 ? [all] : []
      have = all.length
    })
    stream.on('error', error => over(error))
    stream.on('close', () => over(status === '' ? new Error('The phone went away.') : status === '0' ? null : new Error(`The phone refused this: ${decodeURIComponent(said) || `status ${status}`}`)))
  }

  close(): void {
    this.session?.destroy()
    this.session = null
  }
}
