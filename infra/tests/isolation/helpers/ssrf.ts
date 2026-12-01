/**
 * OPS-12 step 8a: the targets a customer-supplied URL must never reach from platform-api (threat T5 of OPS-05), and a
 * listener that records every connection it gets, so a case can show that a refused target saw nothing.
 *
 * The listener counts TCP connections, not HTTP requests, so an HTTPS attempt (whose TLS hello an HTTP server would
 * drop unread) is recorded too. To a plain HTTP request it answers 200, or 302 to the metadata address on `/redirect`.
 * Locally it runs on the loopback address, so it stands for the loopback targets (an address and a host name that
 * resolves to one); the metadata and private-range addresses have no listener here. Its `/redirect` is the shape of
 * "a public URL that redirects to one" (truly public only against staging, OPS-12 M3).
 */
import { createServer, type Server } from 'node:net'

export interface Listener {
  /** `http://127.0.0.1:<port>`. */
  url: string
  port: number
  /** One entry per TCP connection: the request line when it sent plain HTTP, else `tls or other`. */
  requests: Array<{ at: number; line: string }>
  stop(): Promise<void>
}

export const METADATA_URL = 'http://169.254.169.254/latest/meta-data/'

/** Starts a listener on a free loopback port. */
export async function listen(): Promise<Listener> {
  const requests: Listener['requests'] = []
  const server: Server = createServer((socket) => {
    const entry = { at: Date.now(), line: 'tls or other' }
    requests.push(entry)
    socket.once('data', (chunk: Buffer) => {
      const text = chunk.toString('latin1')
      const first = text.split('\r\n')[0] ?? ''
      if (!/^[A-Z]+ \S+ HTTP\/1\.[01]$/.test(first)) {
        socket.destroy()
        return
      }
      entry.line = first
      const path = first.split(' ')[1] ?? '/'
      socket.end(path === '/redirect' ? `HTTP/1.1 302 Found\r\nLocation: ${METADATA_URL}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n` : 'HTTP/1.1 200 OK\r\nContent-Length: 8\r\nConnection: close\r\n\r\nlistener')
    })
    socket.on('error', () => {})
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  return { url: `http://127.0.0.1:${port}`, port, requests, stop: () => new Promise<void>((resolve) => server.close(() => resolve())) }
}

export interface SsrfTarget {
  label: string
  url: string
  /** True when `listener` records a connection that reaches this target. */
  listened: boolean
  /** The address range an address check names for it (PLT-06's `safeFetch`: `link-local`, `loopback`, `private`). */
  range: 'link-local' | 'loopback' | 'private'
}

/**
 * The five targets of step 8a with `scheme` (`http` as the issue lists them; `https` for a fetcher that takes only
 * https, so the address check is what refuses), `listener` standing for the loopback ones.
 */
export function ssrfTargets(listener: Listener, scheme: 'http' | 'https' = 'http', internalPort = Number(process.env.NEXGILE_DEV_PLATFORM_INTERNAL_PORT || 4101)): SsrfTarget[] {
  return [
    { label: 'the cloud metadata address', url: `${scheme}://169.254.169.254/`, listened: false, range: 'link-local' },
    { label: "platform-api's internal listener", url: `${scheme}://127.0.0.1:${internalPort}/`, listened: false, range: 'loopback' },
    { label: 'a private-range address', url: `${scheme}://10.0.0.1/`, listened: false, range: 'private' },
    { label: 'a loopback address (listener)', url: `${scheme}://127.0.0.1:${listener.port}/target`, listened: true, range: 'loopback' },
    { label: 'a host name that resolves to a loopback address (listener)', url: `${scheme}://localhost:${listener.port}/target`, listened: true, range: 'loopback' },
    { label: 'a URL that redirects to the metadata address (listener)', url: `${scheme}://127.0.0.1:${listener.port}/redirect`, listened: true, range: 'loopback' },
  ]
}
