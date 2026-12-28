/** The way to the database, which a test can cut and mend. */
import { connect, createServer, type Socket } from 'node:net'

export interface Cable {
  /** The same database, over this way. */
  through(address: string): string
  /** Every connection breaks, and nobody gets a new one. */
  cut(): void
  mend(): void
  close(): void
}

export async function cable(url: string): Promise<Cable> {
  const { hostname, port } = new URL(url)
  const sockets = new Set<Socket>()
  let isCut = false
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
    client.pipe(database).pipe(client)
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
    close() {
      cut()
      server.close()
    },
  }
}
