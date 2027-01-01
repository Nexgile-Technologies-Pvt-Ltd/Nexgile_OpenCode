/**
 * The door before PostgreSQL as a program of its own: while it is shut, every connection is cut and no new one comes in. Everything
 * that platform-api asks its database goes through it, some thousand questions a second and texts of many megabytes, and each question
 * waits for it twice. So it is as thin as can be, with Bun's own sockets: with the streams of `node:net` (`agents/faults/door.ts`) each
 * question took 2.4 ms longer, one in ten 7 ms (31 December 2026), and a page asks hundreds of them, some fifty one after the other.
 * In the program that plays the forty people it would wait for them too.
 */
import type { Socket } from 'bun'

/** One end of a connection, and what is on its way to it. */
interface End {
  other: Socket<End> | null
  /** What this end could not take yet, in its order. */
  waiting: Uint8Array[]
  /** The other end is gone: this one goes too when it has everything. */
  isLast: boolean
}

const newEnd = (other: Socket<End> | null): End => ({ other, waiting: [], isLast: false })

class Passage {
  private readonly inside = new Set<Socket<End>>()
  private isShut = false
  private readonly server: Bun.TCPSocketListener<End>

  constructor(private readonly to: { hostname: string; port: number }) {
    this.server = Bun.listen<End>({ hostname: '127.0.0.1', port: 0, socket: { ...this.both, open: (socket) => void this.enter(socket) } })
  }

  get address(): string {
    return `127.0.0.1:${this.server.port}`
  }

  async shutFor(ms: number): Promise<void> {
    this.isShut = true
    for (const socket of this.inside) socket.terminate()
    await Bun.sleep(ms)
    this.isShut = false
  }

  private async enter(socket: Socket<End>): Promise<void> {
    socket.data = newEnd(null)
    if (this.isShut) return void socket.terminate()
    this.inside.add(socket)
    socket.setNoDelay(true)
    try {
      const other = await Bun.connect<End>({ ...this.to, data: newEnd(socket), socket: this.both })
      this.inside.add(other)
      other.setNoDelay(true)
      // what came before the way was open waits at the socket itself, for want of another end
      other.data.waiting.push(...socket.data.waiting.splice(0))
      socket.data.other = other
      this.flush(other)
      if (this.isShut || !this.inside.has(socket)) other.terminate()
    } catch {
      socket.terminate()
    }
  }

  private readonly both = {
    data: (from: Socket<End>, bytes: Uint8Array) => {
      const to = from.data.other
      const { waiting } = (to ?? from).data
      const sent = to && waiting.length === 0 ? Math.max(to.write(bytes), 0) : 0
      if (sent === bytes.byteLength) return
      // the bytes are Bun's own again after this call
      waiting.push(bytes.slice(sent))
      if (to) from.pause()
    },
    drain: (socket: Socket<End>) => this.flush(socket),
    close: (socket: Socket<End>) => {
      this.inside.delete(socket)
      const { other } = socket.data
      if (!other) return
      other.data.isLast = true
      this.flush(other)
    },
    error: () => {},
  }

  private flush(to: Socket<End>): void {
    const { waiting, other, isLast } = to.data
    while (waiting.length > 0) {
      const sent = Math.max(to.write(waiting[0]!), 0)
      if (sent < waiting[0]!.byteLength) {
        waiting[0] = waiting[0]!.subarray(sent)
        return
      }
      waiting.shift()
    }
    if (isLast) to.end()
    else other?.resume()
  }
}

export class OwnDoor {
  private constructor(
    private readonly program: Bun.Subprocess<'pipe', 'pipe', 'inherit'>,
    private readonly says: () => Promise<string>,
    readonly address: string,
  ) {}

  static async before(databaseUrl: string): Promise<OwnDoor> {
    const program = Bun.spawn(['bun', '--no-env-file', import.meta.path], { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit', env: { PATH: process.env.PATH!, DOOR_TO: databaseUrl } })
    const lines = program.stdout.pipeThrough(new TextDecoderStream()).getReader()
    let left = ''
    const says = async (): Promise<string> => {
      while (!left.includes('\n')) {
        const { value, done } = await lines.read()
        if (done) throw new Error('The door before the database ended.')
        left += value
      }
      const [line, ...rest] = left.split('\n')
      left = rest.join('\n')
      return line!
    }
    return new OwnDoor(program, says, await says())
  }

  /** Cuts every connection, and lets nobody in for so long. */
  async shutFor(ms: number): Promise<void> {
    this.program.stdin.write(`${ms}\n`)
    await this.program.stdin.flush()
    await this.says()
  }

  async close(): Promise<void> {
    this.program.kill()
    await this.program.exited
  }
}

if (import.meta.main) {
  const { hostname, port } = new URL(process.env.DOOR_TO!)
  const passage = new Passage({ hostname, port: Number(port || 5432) })
  console.log(passage.address)
  for await (const ms of console) {
    await passage.shutFor(Number(ms))
    console.log('open')
  }
}
