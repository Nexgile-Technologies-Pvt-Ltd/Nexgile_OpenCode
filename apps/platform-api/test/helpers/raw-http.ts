/**
 * A raw HTTP/1.1 client on one TCP connection, for tests that need control fetch does not give: reuse of one
 * keep-alive connection (shutdown drains), and request bodies written chunk by chunk without Content-Length.
 */
import { connect, type Socket } from 'node:net'

export interface RawResponse {
  status: number
  headers: Record<string, string>
  body: string
}

export class RawHttpConnection {
  private buffer = Buffer.alloc(0)
  private waiters: Array<() => void> = []
  private closedFlag = false

  private constructor(private readonly socket: Socket) {
    socket.on('data', (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk])
      this.wake()
    })
    socket.on('close', () => {
      this.closedFlag = true
      this.wake()
    })
    socket.on('error', () => {
      this.closedFlag = true
      this.wake()
    })
  }

  static open(port: number, host = '127.0.0.1'): Promise<RawHttpConnection> {
    return new Promise((resolve, reject) => {
      const socket = connect({ port, host }, () => resolve(new RawHttpConnection(socket)))
      socket.once('error', reject)
    })
  }

  get closed(): boolean {
    return this.closedFlag
  }

  write(data: string | Buffer): void {
    this.socket.write(data)
  }

  /** Send a request without a body (or with a short one) and read the answer. */
  async request(method: string, path: string, headers: Record<string, string> = {}, body = ''): Promise<RawResponse> {
    const lines = [`${method} ${path} HTTP/1.1`, 'Host: 127.0.0.1', 'Connection: keep-alive']
    for (const [k, v] of Object.entries(headers)) lines.push(`${k}: ${v}`)
    if (body) lines.push(`Content-Length: ${Buffer.byteLength(body)}`)
    this.write(`${lines.join('\r\n')}\r\n\r\n${body}`)
    return this.readResponse()
  }

  /** Read one response from the connection. */
  async readResponse(timeoutMs = 5000): Promise<RawResponse> {
    const deadline = Date.now() + timeoutMs
    const headEnd = await this.waitFor(() => {
      const i = this.buffer.indexOf('\r\n\r\n')
      return i >= 0 ? i : null
    }, deadline)
    const head = this.buffer.subarray(0, headEnd).toString('latin1').split('\r\n')
    const status = Number(head[0]?.split(' ')[1])
    const headers: Record<string, string> = {}
    for (const line of head.slice(1)) {
      const i = line.indexOf(':')
      headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim()
    }
    let offset = headEnd + 4
    let body: Buffer
    if (headers['transfer-encoding']?.includes('chunked')) {
      const parts: Buffer[] = []
      for (;;) {
        const lineEnd = await this.waitFor(() => {
          const i = this.buffer.indexOf('\r\n', offset)
          return i >= 0 ? i : null
        }, deadline)
        const size = parseInt(this.buffer.subarray(offset, lineEnd).toString('latin1'), 16)
        offset = lineEnd + 2
        await this.waitFor(() => (this.buffer.length >= offset + size + 2 ? true : null), deadline)
        if (size === 0) {
          offset += 2
          break
        }
        parts.push(this.buffer.subarray(offset, offset + size))
        offset += size + 2
      }
      body = Buffer.concat(parts)
    } else {
      const length = Number(headers['content-length'] ?? 0)
      await this.waitFor(() => (this.buffer.length >= offset + length ? true : null), deadline)
      body = this.buffer.subarray(offset, offset + length)
      offset += length
    }
    this.buffer = this.buffer.subarray(offset)
    return { status, headers, body: body.toString('utf8') }
  }

  /** True once the server has closed the connection, false if it is still open after `timeoutMs`. */
  async waitClosed(timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs
    while (!this.closedFlag && Date.now() < deadline) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, deadline - Date.now())
        this.waiters.push(() => {
          clearTimeout(timer)
          resolve()
        })
      })
    }
    return this.closedFlag
  }

  close(): void {
    this.socket.destroy()
  }

  private wake(): void {
    const waiters = this.waiters
    this.waiters = []
    for (const w of waiters) w()
  }

  private async waitFor<T>(check: () => T | null, deadline: number): Promise<T> {
    for (;;) {
      const value = check()
      if (value !== null) return value
      if (this.closedFlag) throw new Error('connection closed before the response was complete')
      const left = deadline - Date.now()
      if (left <= 0) throw new Error('timed out waiting for the response')
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left)
        this.waiters.push(() => {
          clearTimeout(timer)
          resolve()
        })
      })
    }
  }
}
