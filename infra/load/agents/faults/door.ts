/**
 * A door before PostgreSQL. While it is shut, every connection is cut and no new one comes in: that is what a Runtime sees of a server that
 * starts again, and it needs no rights on the server.
 */
import { connect, createServer, type Server, type Socket } from 'node:net'

export class Door {
  private readonly inside = new Set<Socket>()
  private isShut = false

  private constructor(
    private readonly server: Server,
    readonly address: string,
  ) {}

  static async before(databaseUrl: string): Promise<Door> {
    const { hostname, port } = new URL(databaseUrl)
    const made: { door?: Door } = {}
    const server = createServer((socket) => made.door!.enter(socket, () => connect(Number(port || 5432), hostname)))
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
    return (made.door = new Door(server, `127.0.0.1:${(server.address() as { port: number }).port}`))
  }

  private enter(socket: Socket, further: () => Socket): void {
    if (this.isShut) {
      socket.destroy()
      return
    }
    const other = further()
    for (const [one, another] of [[socket, other], [other, socket]] as const) {
      this.inside.add(one)
      one.setNoDelay(true)
      one.on('error', () => {})
      one.on('close', () => {
        this.inside.delete(one)
        another.destroy()
      })
      one.pipe(another)
    }
  }

  async shutFor(ms: number, meanwhile: () => Promise<unknown> = async () => {}): Promise<void> {
    this.isShut = true
    for (const socket of this.inside) socket.destroy()
    try {
      await Promise.all([Bun.sleep(ms), meanwhile()])
    } finally {
      this.isShut = false
    }
  }

  async close(): Promise<void> {
    this.isShut = true
    for (const socket of this.inside) socket.destroy()
    await new Promise((resolve) => this.server.close(resolve))
  }
}
