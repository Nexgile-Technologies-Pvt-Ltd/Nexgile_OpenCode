/**
 * The folder that the bridge in a sandbox follows (`@nexgile/shared/sandbox` bridge-script.ts): a file for each open port, and a socket that leads to them.
 * The phones of the workspace (`phone/ports.ts`) and the servers of a chat (`chat-ports.ts`) are reached through such folders.
 */
import { readdirSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'

const LINE_BYTES = 32
const LINE_MS = 1_000

/** Both ways until both sides have ended. What a side sent before it closed still reaches the other one, also when that one reads slowly. */
export function joinBoth(a: Duplex, b: Duplex): void {
  a.pipe(b)
  b.pipe(a)
  a.on('error', () => b.destroy()).on('close', () => { if (!b.writableEnded) b.destroy() })
  b.on('error', () => a.destroy()).on('close', () => { if (!a.writableEnded) a.destroy() })
}

/** A socket at which `PORT <n>\n` is answered with `OK\n` and the bytes of a connection to that port. */
export function servePorts(path: string, connect: (port: number) => Promise<Duplex | null>, join: (client: net.Socket, port: number, upstream: Duplex, rest: Buffer) => void): net.Server {
  const server = net.createServer({ allowHalfOpen: true }, (client) => {
    client.on('error', () => client.destroy())
    let head = Buffer.alloc(0)
    const timer = setTimeout(() => client.destroy(), LINE_MS)
    const onData = (chunk: Buffer) => {
      head = Buffer.concat([head, chunk])
      const end = head.indexOf(10)
      if (end === -1 && head.length < LINE_BYTES) return
      clearTimeout(timer)
      client.off('data', onData).pause()
      const port = Number(/^PORT (\d{1,5})$/.exec(head.toString('latin1', 0, Math.max(0, end)))?.[1])
      const rest = head.subarray(end + 1)
      void (port > 0 ? connect(port) : Promise.resolve(null)).catch(() => null).then((upstream) => {
        if (!upstream || client.destroyed) {
          upstream?.destroy()
          client.end('ERR\n')
          return
        }
        client.write('OK\n')
        join(client, port, upstream, rest)
      })
    }
    client.on('data', onData)
  })
  rmSync(path, { force: true })
  server.on('error', () => undefined)
  server.listen(path)
  return server
}

/** A file for each port, and no other. */
export function writePorts(folder: string, ports: readonly number[]): Set<number> {
  const wanted = new Set(ports.filter(port => port > 0 && port < 65536))
  for (const name of readdirSync(folder)) if (/^\d+$/.test(name) && !wanted.has(Number(name))) rmSync(join(folder, name), { force: true })
  for (const port of wanted) writeFileSync(join(folder, String(port)), '', { flag: 'a' })
  return wanted
}
