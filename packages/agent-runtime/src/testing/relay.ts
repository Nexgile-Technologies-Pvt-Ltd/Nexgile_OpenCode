/** Stands between the Runtime and a program, for a test that cuts the way between them or lets no answer come back. */
import { type AddressInfo, connect, createServer, type Socket } from 'node:net'

export interface Relay {
  readonly port: number
  /** Every connection ends now. New ones are taken. */
  cut(): void
  /** From now on what is asked arrives, and no answer comes back. Resolves with the next thing that is asked. */
  silent(): Promise<void>
  /** Answers come back again, over new connections. */
  again(): void
  close(): Promise<void>
}

export async function startRelay(to: { host: string; port: number }): Promise<Relay> {
  const sockets = new Set<Socket>()
  let heard: (() => void) | null = null
  const know = (socket: Socket, end: () => void): Socket => sockets.add(socket) && socket.on('error', () => {}).on('close', () => { sockets.delete(socket); end() })
  const server = createServer((near) => {
    const far = connect({ ...to, noDelay: true })
    know(near, () => far.destroy())
    know(far, () => near.destroy())
    near.on('data', (bytes) => {
      far.write(bytes)
      heard?.()
    })
    far.on('data', (bytes) => {
      if (heard === null) near.write(bytes)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const cut = (): void => { for (const socket of sockets) socket.destroy() }
  return {
    port: (server.address() as AddressInfo).port,
    cut,
    silent: () => new Promise((resolve) => { heard = resolve }),
    again: () => { heard = null },
    close: () => new Promise((resolve) => {
      server.close(() => resolve())
      cut()
    }),
  }
}
