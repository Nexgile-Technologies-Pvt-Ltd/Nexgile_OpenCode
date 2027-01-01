/** What tests share that kill the real program in the middle of its work. */
import { type AddressInfo, connect, createServer, type Server, type Socket } from 'node:net'

/** The way of the programs to the database of the platform, which a test can close. */
export function doorTo(url: string) {
  const { hostname, port } = new URL(url)
  const sockets = new Set<Socket>()
  let server: Server | undefined
  let at = 0
  const open = () => new Promise<void>((done) => {
    server = createServer((socket) => {
      const database = connect(Number(port), hostname)
      for (const [one, other] of [[socket, database], [database, socket]] as const) {
        sockets.add(one)
        one.pipe(other)
        one.on('error', () => other.destroy()).on('close', () => { sockets.delete(one); other.destroy() })
      }
    }).listen(at, '127.0.0.1', () => { at = (server!.address() as AddressInfo).port; done() })
  })
  const close = () => new Promise<void>((done) => {
    server?.close(() => done())
    for (const socket of sockets) socket.destroy()
  })
  return { open, close, url: () => Object.assign(new URL(url), { hostname: '127.0.0.1', port: String(at) }).href }
}

/** The same numbers in each run (mulberry32). */
export function numbersFrom(seed: number): () => number {
  let at = seed
  return () => {
    at = (at + 0x6d2b79f5) | 0
    let t = Math.imul(at ^ (at >>> 15), 1 | at)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export async function comesAbout(what: () => Promise<boolean>, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(50)) if (await what()) return true
  return false
}
