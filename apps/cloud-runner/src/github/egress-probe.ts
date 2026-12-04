/**
 * Why the network gateway refused a Git host (RUN-19, for RUN-03's checkout status): Git only says "CONNECT tunnel
 * failed, response 403" or "The requested URL returned error: 403", so after such a failure the runner asks the
 * gateway itself, with a `CONNECT host:port` of its own, and reads RUN-09's `X-Nexgile-Egress-Reason` from the
 * refusal (`not_allowed`, `private_address`, `limit`...). Nothing is sent to the host: a CONNECT the gateway allows is
 * closed at once. No proxy in the environment (or the host in `NO_PROXY`) means no answer.
 */
import net from 'node:net'

export const EGRESS_PROBE_TIMEOUT_MS = 3_000
const REASON = /^x-nexgile-egress-reason:\s*([a-z_]{1,40})\s*$/im

/** The proxy Git and Bun use for this URL (`HTTPS_PROXY` for https, `HTTP_PROXY` for http), unless `NO_PROXY` names its host. */
export function proxyFor(target: URL, env: NodeJS.ProcessEnv): URL | null {
  const raw = target.protocol === 'https:' ? (env.HTTPS_PROXY ?? env.https_proxy) : (env.HTTP_PROXY ?? env.http_proxy)
  if (!raw) return null
  const host = target.hostname.toLowerCase()
  const noProxy = (env.NO_PROXY ?? env.no_proxy ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
  if (noProxy.some(n => n === '*' || host === n.replace(/^\./, '') || host.endsWith(n.startsWith('.') ? n : `.${n}`))) return null
  try {
    const proxy = new URL(raw.includes('://') ? raw : `http://${raw}`)
    return proxy.protocol === 'http:' ? proxy : null
  } catch {
    return null
  }
}

/** The gateway's reason for refusing the URL's host and port, or null (allowed, no proxy, no answer in time). */
export function egressRefusal(url: string, env: NodeJS.ProcessEnv = process.env, timeoutMs = EGRESS_PROBE_TIMEOUT_MS): Promise<string | null> {
  let target: URL
  try {
    target = new URL(url)
  } catch {
    return Promise.resolve(null)
  }
  const proxy = proxyFor(target, env)
  if (!proxy) return Promise.resolve(null)
  const port = target.port || (target.protocol === 'https:' ? '443' : '80')
  const authority = `${target.hostname}:${port}`
  const auth = proxy.username ? `Proxy-Authorization: Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64')}\r\n` : ''
  return new Promise(resolve => {
    let head = ''
    let done = false
    const socket = net.connect({ host: proxy.hostname, port: Number(proxy.port || 80) })
    const finish = (reason: string | null) => {
      if (done) return
      done = true
      clearTimeout(timer)
      socket.destroy()
      resolve(reason)
    }
    const timer = setTimeout(() => finish(null), timeoutMs)
    socket.on('connect', () => socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n${auth}\r\n`))
    socket.on('data', (chunk: Buffer) => {
      head += chunk.toString('latin1')
      const end = head.indexOf('\r\n\r\n')
      if (end < 0 && head.length < 8192) return
      const headers = end < 0 ? head : head.slice(0, end)
      const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(headers)?.[1] ?? 0)
      finish(status >= 200 && status < 300 ? null : (REASON.exec(headers)?.[1] ?? null))
    })
    socket.on('error', () => finish(null))
    socket.on('close', () => finish(null))
  })
}
