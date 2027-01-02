/**
 * MCH-11 (#2336): the door of a workspace to Nexgile on a machine without containers (../doors.ts says what goes through). There the door is no socket in a folder but a port
 * on this machine's own address, which changes whenever this program starts again. So a keeper reads in a file where it is, for each connection anew, and the
 * gateway of its workspace has one port that stays (`relay`), to which it leads the platform's name.
 *
 * Every program on the machine can call a port. What comes through is checked by the platform as on every other way: without the runner's own token it gets nothing.
 */
import { readFileSync } from 'node:fs'
import { createConnection, createServer, type Server } from 'node:net'

export interface Relay {
  port: number
  stop(): void
}

const portIn = (file: string): number | null => {
  try {
    const port = Number(readFileSync(file, 'utf8'))
    return Number.isInteger(port) && port > 0 && port < 65_536 ? port : null
  } catch {
    return null
  }
}

/** Leads each connection to the port that stands in `file` at that moment. While nobody is there it is closed at once, and the runner tries again by itself. */
export async function relay(file: string): Promise<Relay> {
  const server: Server = createServer({ allowHalfOpen: true }, (inward) => {
    const port = portIn(file)
    if (port === null) return void inward.destroy()
    const outward = createConnection({ host: '127.0.0.1', port, allowHalfOpen: true })
    inward.on('error', () => outward.destroy())
    outward.on('error', () => inward.destroy())
    inward.on('close', () => outward.destroy())
    outward.on('close', () => inward.destroy())
    inward.pipe(outward)
    outward.pipe(inward)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return { port: (server.address() as { port: number }).port, stop: () => void server.close() }
}

/** Ports that nobody uses now, all different. */
export async function freePorts(count: number): Promise<number[]> {
  const servers = await Promise.all(
    Array.from({ length: count }, () => new Promise<Server>((resolve, reject) => {
      const server = createServer()
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => resolve(server))
    })),
  )
  const ports = servers.map((server) => (server.address() as { port: number }).port)
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))))
  return ports
}
