/**
 * The network between a machine and the platform, for the tests of MCH-9: a listener that passes bytes on to one of the copies of platform-api, as a load
 * balancer does, and that can be cut as when somebody pulls the cable: nothing arrives any more, and nobody is told.
 */
import type { Socket, TCPSocketListener } from 'bun'

interface Side {
  other: Socket<Side> | null
  waiting: Uint8Array[]
  isClosed: boolean
}

export class TestNetwork {
  private readonly server: TCPSocketListener<Side>
  private readonly sockets = new Set<Socket<Side>>()
  private turn = 0
  private isCut = false
  /** Connections that came, also those into a cut cable. */
  came = 0
  targets: number[] = []

  constructor() {
    this.server = Bun.listen<Side>({
      hostname: '127.0.0.1',
      port: 0,
      socket: {
        open: (socket) => {
          this.came++
          socket.data = { other: null, waiting: [], isClosed: false }
          this.sockets.add(socket)
          if (this.isCut) return
          const port = this.targets[this.turn++ % this.targets.length]
          if (port === undefined) return void socket.end()
          void Bun.connect<Side>({
            hostname: '127.0.0.1',
            port,
            socket: {
              open: (up) => {
                up.data = { other: socket, waiting: [], isClosed: false }
                socket.data.other = up
                this.sockets.add(up)
                for (const part of socket.data.waiting.splice(0)) this.write(up, part)
              },
              data: (up, part) => this.pass(up, part),
              drain: (up) => this.flush(up),
              close: (up) => this.closed(up),
              error: (up) => this.closed(up),
            },
          }).catch(() => socket.end())
        },
        data: (socket, part) => this.pass(socket, part),
        drain: (socket) => this.flush(socket),
        close: (socket) => this.closed(socket),
        error: (socket) => this.closed(socket),
      },
    })
  }

  get port(): number {
    return this.server.port
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}`
  }

  private pass(from: Socket<Side>, part: Uint8Array): void {
    // on a cut cable the bytes are gone, and so is the connection when the cable is in again: neither side knows
    if (this.isCut || !this.sockets.has(from)) return
    const { other } = from.data
    if (other) this.write(other, part.slice())
    else from.data.waiting.push(part.slice())
  }

  private write(to: Socket<Side>, part: Uint8Array): void {
    if (to.data.waiting.length > 0) return void to.data.waiting.push(part)
    const sent = to.write(part)
    if (sent >= 0 && sent < part.byteLength) to.data.waiting.push(part.subarray(sent))
  }

  private flush(to: Socket<Side>): void {
    for (let part = to.data?.waiting.shift(); part; part = to.data.waiting.shift()) {
      const sent = to.write(part)
      if (sent < part.byteLength) return void to.data.waiting.unshift(part.subarray(Math.max(sent, 0)))
    }
  }

  private closed(socket: Socket<Side>): void {
    if (!socket.data) return
    this.sockets.delete(socket)
    socket.data.isClosed = true
    if (!this.isCut) socket.data.other?.end()
  }

  /** The cable is out. What was open stays open on both sides and carries nothing, also when the cable is in again. */
  cut(): void {
    this.isCut = true
    this.sockets.clear()
  }

  mend(): void {
    this.isCut = false
  }

  close(): void {
    this.server.stop(true)
  }
}
