/**
 * The way to each source of the made-up company, as a program of its own (PRV-4, #2479): what its network and its machine do to whoever asks it. It is away, or asleep, it is slow, it
 * sends one row each second, or it is gone in the middle of an answer. Nothing else of the walk waits for it, and the sources themselves stay whole.
 */
import { connect, createServer, type Server, type Socket } from 'node:net'

export type Way =
  | { is: 'open' }
  /** Every connection is cut, and nobody comes in. */
  | { is: 'shut' }
  /** It takes connections and says nothing. When it wakes up it goes on with what it was asked. */
  | { is: 'asleep' }
  /** Each piece of an answer comes so much later. */
  | { is: 'slow'; ms: number }
  /** An answer comes in so many bytes a second. */
  | { is: 'trickles'; bytes: number }
  /** Each connection is cut when so many bytes more came out of it. */
  | { is: 'cut'; afterBytes: number }

const OPEN: Way = { is: 'open' }

class Door {
  way: Way = OPEN
  private readonly lines = new Set<{ client: Socket; source: Socket; left: number }>()
  private changes: Array<() => void> = []
  private readonly server: Server

  constructor(private readonly to: { host: string; port: number }) {
    this.server = createServer((client) => this.enter(client))
  }

  async listen(): Promise<number> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve))
    return (this.server.address() as { port: number }).port
  }

  becomes(way: Way): void {
    this.way = way
    for (const line of this.lines) {
      line.left = way.is === 'cut' ? way.afterBytes : Infinity
      if (way.is === 'shut') { line.client.destroy(); line.source.destroy() }
    }
    for (const tell of this.changes.splice(0)) tell()
  }

  private enter(client: Socket): void {
    client.on('error', () => undefined)
    if (this.way.is === 'shut') return void client.destroy()
    const source = connect(this.to)
    source.on('error', () => undefined)
    for (const socket of [client, source]) socket.setNoDelay(true)
    const line = { client, source, left: this.way.is === 'cut' ? this.way.afterBytes : Infinity }
    this.lines.add(line)
    const ends = () => { this.lines.delete(line); client.destroy(); source.destroy() }
    void this.carry(client, source, async () => [Infinity]).finally(ends)
    void this.carry(source, client, (bytes) => this.answers(line, bytes)).finally(ends)
  }

  /** `pieces`: of how many bytes each, one after the other. Nothing goes either way while it sleeps. */
  private async carry(from: Socket, to: Socket, pieces: (bytes: number) => Promise<number[]>): Promise<void> {
    try {
      for await (const some of from as AsyncIterable<Buffer>) {
        for (let at = 0; at < some.length; ) {
          while (this.way.is === 'asleep') await new Promise<void>((resolve) => this.changes.push(resolve))
          const [most] = await pieces(some.length - at)
          const piece = some.subarray(at, at + Math.min(most!, some.length - at))
          at += piece.length
          if (to.destroyed || piece.length === 0) return
          if (!to.write(piece)) await new Promise<void>((resolve) => { to.once('drain', resolve); to.once('close', resolve) })
        }
      }
    } catch { /* one end is gone */ }
  }

  private async answers(line: { left: number }, bytes: number): Promise<number[]> {
    const { way } = this
    if (way.is === 'slow') await Bun.sleep(way.ms)
    if (way.is === 'trickles') { await Bun.sleep(1_000); return [way.bytes] }
    const most = Math.min(bytes, line.left)
    line.left -= most
    return [most]
  }
}

export type DoorAt = { host: string; port: number }

/** The doors, from the side of the walk. */
export class Doors<Name extends string> {
  private constructor(private readonly program: Bun.Subprocess<'pipe', 'pipe', 'inherit'>, private readonly hears: () => Promise<string>, readonly at: Readonly<Record<Name, DoorAt>>) {}

  static async before<Name extends string>(sources: Readonly<Record<Name, DoorAt>>): Promise<Doors<Name>> {
    const program = Bun.spawn(['bun', '--no-env-file', import.meta.path], { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit', env: { PATH: process.env.PATH!, DOORS_TO: JSON.stringify(sources) } })
    const lines = program.stdout.pipeThrough(new TextDecoderStream()).getReader()
    let left = ''
    const hears = async (): Promise<string> => {
      while (!left.includes('\n')) {
        const { value, done } = await lines.read()
        if (done) throw new Error('The program with the doors before the sources ended.')
        left += value
      }
      const end = left.indexOf('\n')
      const line = left.slice(0, end)
      left = left.slice(end + 1)
      return line
    }
    return new Doors(program, hears, JSON.parse(await hears()) as Record<Name, DoorAt>)
  }

  private turn: Promise<unknown> = Promise.resolve()
  /** From now on, for everybody who asks this one. */
  becomes(name: Name, way: Way): Promise<void> {
    const said = this.turn.then(async () => {
      this.program.stdin.write(`${JSON.stringify({ name, way })}\n`)
      await this.program.stdin.flush()
      await this.hears()
    })
    this.turn = said.catch(() => undefined)
    return said
  }

  async close(): Promise<void> {
    this.program.kill()
    await this.program.exited
  }
}

if (import.meta.main) {
  const doors = new Map(Object.entries(JSON.parse(process.env.DOORS_TO!) as Record<string, DoorAt>).map(([name, to]) => [name, new Door(to)]))
  const at: Record<string, DoorAt> = {}
  for (const [name, door] of doors) at[name] = { host: '127.0.0.1', port: await door.listen() }
  console.log(JSON.stringify(at))
  for await (const line of console) {
    const { name, way } = JSON.parse(line) as { name: string; way: Way }
    doors.get(name)!.becomes(way)
    console.log('so')
  }
}
