/** The way to a made-up system under its real name: a proxy that leads the named hosts to a server of this machine, and refuses every other one. */
import type { Server } from 'node:http'
import { connect, type Socket } from 'node:net'

const HOST = '127.0.0.1'
const MOST_REFUSED = 2_000

/** `door`: the port where a line with TLS ends. */
export function leadsTo(server: Server, hosts: readonly string[], door: () => number): { /** What somebody wanted and was refused. */ refused: string[]; close(): void } {
  const refused: string[] = []
  const lines = new Set<Socket>()
  server.on('connect', (request, socket) => {
    const line = socket as Socket
    lines.add(line)
    line.on('close', () => lines.delete(line))
    line.on('error', () => line.destroy())
    const [host = '', at] = (request.url ?? '').toLowerCase().split(/:(?=\d+$)/) as [string, string?]
    if (!hosts.includes(host) || at !== '443') {
      refused.push((request.url ?? '').slice(0, 300))
      if (refused.length > MOST_REFUSED) refused.shift()
      return void line.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
    }
    const onwards = connect(door(), HOST, () => {
      line.write('HTTP/1.1 200 Connection established\r\n\r\n')
      line.pipe(onwards).pipe(line)
    })
    onwards.on('error', () => line.destroy())
    onwards.on('close', () => line.destroy())
    line.on('close', () => onwards.destroy())
  })
  return { refused, close: () => { for (const line of lines) line.destroy() } }
}
