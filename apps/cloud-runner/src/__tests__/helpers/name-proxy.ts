import { createServer, request as httpRequest, type Server } from 'node:http'
import { connect as netConnect } from 'node:net'

/**
 * The upstream proxy the runner and the sandboxes' egress proxies use (HTTP_PROXY): it sends requests for `name` to
 * 127.0.0.1:`port` and refuses every other host, and records each host:port it was asked for.
 */
export async function startNameProxy(name: string, port: number): Promise<{ url: string; asked: string[]; close(): Promise<void> }> {
  const asked: string[] = []
  const server: Server = createServer((req, res) => {
    let target: URL
    try {
      target = new URL(req.url ?? '')
    } catch {
      res.writeHead(400).end()
      return
    }
    asked.push(target.host)
    if (target.hostname !== name) {
      res.writeHead(403).end()
      return
    }
    const up = httpRequest({ host: '127.0.0.1', port, method: req.method, path: `${target.pathname}${target.search}`, headers: req.headers }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(res)
    })
    up.on('error', () => res.writeHead(502).end())
    req.pipe(up)
  })
  server.on('connect', (req, socket) => {
    const host = req.url ?? ''
    asked.push(host)
    if (host.split(':')[0] !== name) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
      return
    }
    const up = netConnect(port, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      up.pipe(socket)
      socket.pipe(up)
    })
    up.on('error', () => socket.destroy())
    socket.on('error', () => up.destroy())
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port: own } = server.address() as { port: number }
  return { url: `http://127.0.0.1:${own}`, asked, close: () => new Promise<void>(resolve => server.close(() => resolve())) }
}
