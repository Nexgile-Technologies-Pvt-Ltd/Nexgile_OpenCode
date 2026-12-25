/** The line between a Runtime and Studio, which a test can cut: a port of this machine that hands every byte on to an address. */
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { once } from 'node:events'

export interface Line {
  /** Studio's address for whoever is at the other end of the line. */
  address: string
  /** Every open connection breaks, and nobody answers any more. */
  cut(): Promise<void>
  /** The same address works again. */
  mend(): Promise<void>
  end(): Promise<void>
}

export async function startLine(to: string): Promise<Line> {
  const { protocol, hostname, port } = new URL(to)
  if (protocol !== 'http:') throw new Error('The line needs an http address of this machine')
  const open = new Set<Socket>()
  let server: Server
  const listen = async (own: number): Promise<number> => {
    server = createServer((here) => {
      const there = connect({ host: hostname, port: Number(port) })
      for (const [socket, other] of [[here, there], [there, here]] as const) {
        open.add(socket)
        socket.once('close', () => {
          open.delete(socket)
          other.destroy()
        })
        // whoever hears of it sees the closed connection
        socket.on('error', () => {})
        socket.pipe(other)
      }
    })
    server.listen(own, '127.0.0.1')
    await once(server, 'listening')
    return (server.address() as AddressInfo).port
  }
  const own = await listen(0)
  const cut = async (): Promise<void> => {
    if (!server.listening) return
    const closed = once(server, 'close')
    server.close()
    for (const socket of open) socket.destroy()
    await closed
  }
  return {
    address: `http://127.0.0.1:${own}`,
    cut,
    mend: async () => void (server.listening || (await listen(own))),
    end: cut,
  }
}
