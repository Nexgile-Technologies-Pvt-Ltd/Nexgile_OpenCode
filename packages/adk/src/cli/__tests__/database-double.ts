/** A PostgreSQL that lets nobody in: it answers every hello with one error. The real ones: `apps/agent-runtime/src/__tests__/command-line-map*`. */
import { createServer, type AddressInfo, type Socket } from 'node:net'

export interface Listening {
  address: string
  close(): void
}

/** One that says nothing to anybody, and hangs up after a second. */
export const startSilent = (onAsked: () => void): Promise<Listening> =>
  listen((socket) => {
    onAsked()
    setTimeout(() => socket.destroy(), 1_000)
  })

export async function startRefusing(code: string, message: string): Promise<Listening> {
  const fields = Buffer.from(`SFATAL\0VFATAL\0C${code}\0M${message}\0\0`)
  const size = Buffer.alloc(4)
  size.writeInt32BE(fields.length + 4)
  return listen((socket) => socket.once('data', () => socket.end(Buffer.concat([Buffer.from('E'), size, fields]))))
}

async function listen(onSocket: (socket: Socket) => void): Promise<Listening> {
  const server = createServer((socket) => {
    socket.on('error', () => {})
    onSocket(socket)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { address: `postgres://mia:hidden-word@127.0.0.1:${(server.address() as AddressInfo).port}/orders`, close: () => server.close() }
}
