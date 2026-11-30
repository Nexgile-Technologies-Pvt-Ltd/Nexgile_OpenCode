/**
 * A WebSocket client over a plain TCP or TLS socket (RFC 6455, client side), for the gateway probe
 * (scripts/gateway-probe.ts) and the gateway's tests (PLT-08). Unlike Bun's `WebSocket`, it reads the HTTP answer of a
 * refused upgrade (status, headers, body), sends any header (Origin, Cookie, Sec-Fetch-Site), sends what a browser
 * never would (a frame over the size limit, binary, not JSON), and can stop reading (`pause`) so the server's queue
 * grows. It answers pings unless `autoPong` is false. `wss://` checks the server's certificate with the default CAs
 * (`NODE_EXTRA_CA_CERTS` adds one); the check is never turned off.
 */
import { connect, type Socket } from 'node:net'
import { connect as connectTls } from 'node:tls'

export interface RefusedUpgrade {
  refused: true
  status: number
  headers: Record<string, string>
  body: string
}

export interface WsClose {
  code: number
  reason: string
}

export interface RawWsOptions {
  headers?: Record<string, string>
  /** Answer pings (default true). */
  autoPong?: boolean
  timeoutMs?: number
}

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

export class RawWs {
  readonly refused = false as const
  /** Text messages received, in order. */
  readonly messages: string[] = []
  closed: WsClose | null = null
  pings = 0
  autoPong: boolean
  /** Called with each text message as it arrives (the benchmark's latency samples). */
  onMessage: ((text: string) => void) | null = null
  /** Messages `next` and `until` have handed out. */
  private taken = 0
  private buffer: Buffer = Buffer.alloc(0)
  private fragments: Buffer[] = []
  private waiters: Array<() => void> = []

  private constructor(
    private readonly socket: Socket,
    rest: Buffer,
    autoPong: boolean,
  ) {
    this.autoPong = autoPong
    socket.on('data', (chunk: Buffer) => this.onData(chunk))
    socket.on('close', () => {
      this.closed ??= { code: 1006, reason: '' }
      this.wake()
    })
    socket.on('error', () => {
      this.closed ??= { code: 1006, reason: '' }
      this.wake()
    })
    if (rest.length > 0) this.onData(rest)
  }

  /** Upgrade `url` (ws:// or wss://host[:port]/path): a RawWs on 101, else the HTTP answer. */
  static open(url: string, options: RawWsOptions = {}): Promise<RawWs | RefusedUpgrade> {
    const u = new URL(url)
    const key = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64')
    const lines = [
      `GET ${u.pathname}${u.search} HTTP/1.1`,
      `Host: ${u.host}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Key: ${key}`,
      'Sec-WebSocket-Version: 13',
      ...Object.entries(options.headers ?? {}).map(([k, v]) => `${k}: ${v}`),
    ]
    return new Promise((resolve, reject) => {
      const secure = u.protocol === 'wss:'
      const port = Number(u.port || (secure ? 443 : 80))
      const socket: Socket = secure ? connectTls({ host: u.hostname, port, servername: u.hostname }) : connect({ host: u.hostname, port })
      let head = Buffer.alloc(0)
      const timer = setTimeout(() => {
        socket.destroy()
        reject(new Error(`no upgrade answer from ${u.pathname} in time`))
      }, options.timeoutMs ?? 10_000)
      const onData = (chunk: Buffer) => {
        head = Buffer.concat([head, chunk])
        const end = head.indexOf('\r\n\r\n')
        if (end < 0) return
        const [statusLine, ...headerLines] = head.subarray(0, end).toString('latin1').split('\r\n')
        const status = Number(statusLine!.split(' ')[1])
        const headers: Record<string, string> = {}
        for (const line of headerLines) {
          const i = line.indexOf(':')
          if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim()
        }
        const rest = head.subarray(end + 4)
        if (status === 101) {
          socket.off('data', onData)
          clearTimeout(timer)
          const accept = new Bun.CryptoHasher('sha1').update(key + GUID).digest('base64')
          if (headers['sec-websocket-accept'] !== accept) {
            socket.destroy()
            reject(new Error('bad Sec-WebSocket-Accept'))
            return
          }
          resolve(new RawWs(socket, Buffer.from(rest), options.autoPong ?? true))
          return
        }
        const length = Number(headers['content-length'] ?? '0')
        if (rest.length < length) return
        socket.off('data', onData)
        clearTimeout(timer)
        socket.destroy()
        resolve({ refused: true, status, headers, body: rest.subarray(0, length).toString('utf8') })
      }
      socket.on('data', onData)
      socket.on(secure ? 'secureConnect' : 'connect', () => socket.write(`${lines.join('\r\n')}\r\n\r\n`))
      socket.on('error', (err) => {
        clearTimeout(timer)
        reject(err)
      })
    })
  }

  send(text: string): void {
    this.frame(0x1, Buffer.from(text, 'utf8'))
  }

  sendBinary(data: Uint8Array): void {
    this.frame(0x2, Buffer.from(data))
  }

  sendJson(value: unknown): void {
    this.send(JSON.stringify(value))
  }

  /** Close with a code (the server answers with its close frame). */
  close(code = 1000, reason = ''): void {
    const r = Buffer.from(reason, 'utf8')
    const payload = Buffer.alloc(2 + r.length)
    payload.writeUInt16BE(code, 0)
    r.copy(payload, 2)
    this.frame(0x8, payload)
  }

  /** Drop the TCP connection without a close frame. */
  destroy(): void {
    this.socket.destroy()
  }

  /** Stop reading from the socket (the server's sends queue up). */
  pause(): void {
    this.socket.pause()
  }

  resume(): void {
    this.socket.resume()
  }

  /** Bytes read and not yet parsed, plus the socket's own receive state (for the slow-reader test). */
  get bytesRead(): number {
    return this.socket.bytesRead
  }

  /** The next text message not taken yet (JSON-parsed), waiting up to `timeoutMs`; throws on a close or the timeout. */
  async next(timeoutMs = 5_000): Promise<any> {
    const deadline = Date.now() + timeoutMs
    while (this.messages.length <= this.taken) {
      if (this.closed) throw new Error(`closed ${this.closed.code} ${this.closed.reason} while waiting for a message`)
      if (!(await this.waitFor(deadline))) throw new Error('no message in time')
    }
    return JSON.parse(this.messages[this.taken++]!)
  }

  /** The first message (from now on, or among those received) that `pred` accepts. */
  async until(pred: (m: any) => boolean, timeoutMs = 5_000): Promise<any> {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      while (this.taken < this.messages.length) {
        const m = JSON.parse(this.messages[this.taken++]!)
        if (pred(m)) return m
      }
      if (this.closed) throw new Error(`closed ${this.closed.code} ${this.closed.reason} while waiting`)
      if (!(await this.waitFor(deadline))) throw new Error('no matching message in time')
    }
  }

  /** The close, waiting up to `timeoutMs` (null when the connection is still open then). */
  async waitClose(timeoutMs = 5_000): Promise<WsClose | null> {
    const deadline = Date.now() + timeoutMs
    while (!this.closed) if (!(await this.waitFor(deadline))) return null
    return this.closed
  }

  private waitFor(deadline: number): Promise<boolean> {
    const left = deadline - Date.now()
    if (left <= 0) return Promise.resolve(false)
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== done)
        resolve(false)
      }, left)
      const done = () => {
        clearTimeout(t)
        resolve(true)
      }
      this.waiters.push(done)
    })
  }

  private wake(): void {
    const ws = this.waiters
    this.waiters = []
    for (const w of ws) w()
  }

  private frame(opcode: number, payload: Buffer): void {
    if (this.socket.destroyed) return
    const mask = Buffer.from(crypto.getRandomValues(new Uint8Array(4)))
    const len = payload.length
    const header = len < 126 ? Buffer.alloc(2) : len < 65536 ? Buffer.alloc(4) : Buffer.alloc(10)
    header[0] = 0x80 | opcode
    if (len < 126) header[1] = 0x80 | len
    else if (len < 65536) {
      header[1] = 0x80 | 126
      header.writeUInt16BE(len, 2)
    } else {
      header[1] = 0x80 | 127
      header.writeBigUInt64BE(BigInt(len), 2)
    }
    const masked = Buffer.alloc(len)
    for (let i = 0; i < len; i++) masked[i] = payload[i]! ^ mask[i % 4]!
    this.socket.write(Buffer.concat([header, mask, masked]))
  }

  private onData(chunk: Buffer): void {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk])
    for (;;) {
      const b = this.buffer
      if (b.length < 2) break
      const fin = (b[0]! & 0x80) !== 0
      const opcode = b[0]! & 0x0f
      let len = b[1]! & 0x7f
      let offset = 2
      if (len === 126) {
        if (b.length < 4) break
        len = b.readUInt16BE(2)
        offset = 4
      } else if (len === 127) {
        if (b.length < 10) break
        len = Number(b.readBigUInt64BE(2))
        offset = 10
      }
      if (b.length < offset + len) break
      const payload = b.subarray(offset, offset + len)
      this.buffer = b.subarray(offset + len)
      this.onFrame(fin, opcode, Buffer.from(payload))
    }
    this.wake()
  }

  private onFrame(fin: boolean, opcode: number, payload: Buffer): void {
    if (opcode === 0x9) {
      this.pings++
      if (this.autoPong) this.frame(0xa, payload)
      return
    }
    if (opcode === 0xa) return
    if (opcode === 0x8) {
      const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005
      this.closed ??= { code, reason: payload.subarray(2).toString('utf8') }
      this.socket.end()
      return
    }
    if (opcode === 0x0 || opcode === 0x1 || opcode === 0x2) {
      this.fragments.push(payload)
      if (!fin) return
      const whole = Buffer.concat(this.fragments)
      this.fragments = []
      const text = whole.toString('utf8')
      this.messages.push(text)
      this.onMessage?.(text)
    }
  }
}

export function isRefused(x: RawWs | RefusedUpgrade): x is RefusedUpgrade {
  return x.refused === true
}
