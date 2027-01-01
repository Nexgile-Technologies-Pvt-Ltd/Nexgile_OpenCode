/**
 * A quick check, before a connection test, that a local model server is listening at all.
 *
 * Without it, testing a connection to a local server that isn't running (Ollama, LM Studio,
 * vLLM on localhost) waits for the provider SDK's retries and then reports only
 * "Connection error.". Only loopback addresses are probed: a remote host may be reachable
 * only through a proxy the agent uses and this process doesn't, so a failed direct request
 * there proves nothing. A server that accepts the connection counts as listening.
 */

import { connect } from 'node:net'

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0'])

export function isLoopbackUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase()
    return LOOPBACK_HOSTS.has(host) || host.startsWith('127.') || host.endsWith('.localhost')
  } catch {
    return false
  }
}

/**
 * Whether this answer to a connection says that nothing listens there. A computer without IPv6 has no `::1` at all, so
 * nothing can listen on it: in the desktop app's Node that is another word than "refused", and a stopped server on
 * `localhost` was not named there. Bun says "refused" for both.
 */
export const saysNobodyListens = (code: string | undefined): boolean => code === 'ECONNREFUSED' || code === 'EAFNOSUPPORT' || code === 'EADDRNOTAVAIL'

/** Resolves to true when nothing takes a TCP connection to host:port, false otherwise (open, timeout, other errors). */
function nobodyListens(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise(resolve => {
    const socket = connect({ host, port })
    const done = (refused: boolean) => { socket.destroy(); resolve(refused) }
    socket.setTimeout(timeoutMs, () => done(false))
    socket.once('connect', () => done(false))
    socket.once('error', (error: NodeJS.ErrnoException) => done(saysNobodyListens(error.code)))
  })
}

/**
 * Null when `baseUrl` is not a loopback address or something listens there; otherwise a
 * sentence that names the address. Only opens a TCP connection (no request is sent), and
 * gives up after `timeoutMs` without claiming anything.
 */
export async function probeLocalEndpoint(baseUrl: string | undefined, timeoutMs = 3000): Promise<string | null> {
  const url = baseUrl?.trim()
  if (!url || !isLoopbackUrl(url)) return null
  let hosts: string[]
  let port: number
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.replace(/^\[|\]$/g, '')
    // A name for this computer may be served on IPv4 or IPv6 only: refused means refused on both
    hosts = host === 'localhost' || host.endsWith('.localhost') || host === '0.0.0.0' ? ['127.0.0.1', '::1'] : [host]
    port = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80
  } catch {
    return null
  }
  const refused = await Promise.all(hosts.map(host => nobodyListens(host, port, timeoutMs)))
  if (!refused.every(Boolean)) return null
  return `Cannot connect to ${url}: nothing is listening there (connection refused). Check the URL and make sure the server is running.`
}
