/** The way to the database, which a test can cut and mend. */
import { connect, createServer, type Socket } from 'node:net'

export interface Cable {
  /** The same database, over this way. */
  through(address: string): string
  /** Every connection breaks, and nobody gets a new one. */
  cut(): void
  mend(): void
  /**
   * Every connection breaks once, at the `count`-th thing that the program says from now on, and new ones come at once. `isHeard`: the database still does
   * that one, and its answer is what gets lost. Returns what takes it back, and says how many things were said.
   */
  breakAt(count: number, isHeard: boolean): () => { said: number }
  close(): void
}

/** `onSaid`: what a program says on one of its connections, as it comes. */
export async function cable(url: string, onSaid?: (connection: Socket, said: Buffer) => void): Promise<Cable> {
  const { hostname, port } = new URL(url)
  const sockets = new Set<Socket>()
  let isCut = false
  let breaks: { at: number; said: number; isHeard: boolean; isOver: boolean } | null = null
  const breakNow = (one: NonNullable<typeof breaks>): void => {
    one.isOver = true
    for (const socket of sockets) socket.destroy()
  }
  const server = createServer((client) => {
    if (isCut) return void client.destroy()
    const database = connect(Number(port || 5432), hostname)
    for (const [one, other] of [[client, database], [database, client]] as const) {
      sockets.add(one)
      one.on('error', () => {}).on('close', () => {
        sockets.delete(one)
        other.destroy()
      })
    }
    let last: typeof breaks = null
    client.on('data', (said: Buffer) => {
      onSaid?.(client, said)
      if (breaks && !breaks.isOver && ++breaks.said === breaks.at) {
        if (!breaks.isHeard) return breakNow(breaks)
        last = breaks
      }
      if (!database.write(said)) client.pause()
    })
    database.on('data', (answer: Buffer) => {
      if (last && last === breaks) return breakNow(last)
      if (!client.write(answer)) database.pause()
    })
    client.on('drain', () => database.resume())
    database.on('drain', () => client.resume())
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port: own } = server.address() as { port: number }
  const cut = (): void => {
    isCut = true
    for (const socket of sockets) socket.destroy()
  }
  return {
    through(address) {
      const changed = new URL(address)
      changed.host = `127.0.0.1:${own}`
      return changed.toString()
    },
    cut,
    mend: () => void (isCut = false),
    breakAt(count, isHeard) {
      const mine = { at: count, said: 0, isHeard, isOver: false }
      breaks = mine
      return () => {
        if (breaks === mine) breaks = null
        return { said: mine.said }
      }
    },
    close() {
      cut()
      server.close()
    },
  }
}
